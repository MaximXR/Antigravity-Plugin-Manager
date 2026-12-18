'use strict';

/**
 * @local/ai-artifact-core
 * Shared Source of Truth (SSOT) for cross-harness AI artifacts:
 * - SKILL.md YAML frontmatter parsing, validation (kebab-case), and surgical mark editing
 *   (`disable-model-invocation`, `user-invocable`)
 * - Atomic file & JSON persistence
 * - Multi-tier (`project -> global -> base`) switch & MCP exposure mode (`lazy`/`brief`/`eager`) resolution
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SOURCE_KINDS = new Set(['store', 'skills']);
const KIND_DEFAULT_ON = Object.freeze({ set: false, skill: true });
const MCP_MODES = new Set(['lazy', 'brief', 'eager']);
const DEFAULT_GLOBAL_MCP_MODE = 'brief';
const DEDICATED_MCP_FILES = new Set(['mcp_config.json', '.mcp.json', 'mcp.json']);

const SKILL_MARKS = [
  { key: 'disable-model-invocation', mark: 'model', off: true },
  { key: 'user-invocable', mark: 'user', off: false },
];

const LEGACY_MARK_PAIRS = [
  ['disableModelInvocation', 'disable-model-invocation'],
  ['modelInvocable', 'disable-model-invocation'],
  ['userInvocable', 'user-invocable'],
];

const SKILL_MARK_KEYS = new Set([
  ...SKILL_MARKS.map((entry) => entry.key),
  ...LEGACY_MARK_PAIRS.map(([key]) => key),
]);

function canonicalPath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch (_) {
    return path.resolve(String(targetPath));
  }
}

function writeFileAtomicSync(filePath, content) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EACCES' || renameErr.code === 'EBUSY')) {
        fs.writeFileSync(filePath, content, 'utf8');
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch (_) {}
      } else {
        throw renameErr;
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {}
    throw err;
  }
}

function writeJsonAtomicSync(filePath, value) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  writeFileAtomicSync(filePath, text);
}

function frontmatterBoolean(value) {
  if (value === undefined) return undefined;
  const text = String(value).trim().toLowerCase();
  if (text === 'true' || text === 'yes' || text === 'on' || text === '1') return true;
  if (text === 'false' || text === 'no' || text === 'off' || text === '0') return false;
  return null;
}

function parseFrontmatter(text) {
  if (typeof text !== 'string') return undefined;
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (match === null) return undefined;
  const lines = match[1].split(/\r?\n/);
  const data = {};
  for (let index = 0; index < lines.length; index += 1) {
    const entry = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(lines[index]);
    if (entry === null) continue;
    const key = entry[1];
    let value = entry[2].trim();
    const block = /^([>|])[-+]?\d*$/.exec(value);
    if (block !== null) {
      const parts = [];
      for (let next = index + 1; next < lines.length; next += 1) {
        if (lines[next].trim() === '') {
          parts.push('');
          continue;
        }
        if (!/^\s/.test(lines[next])) break;
        parts.push(lines[next].trim());
        index = next;
      }
      data[key] = (block[1] === '>' ? parts.join(' ') : parts.join('\n')).trim();
      continue;
    }
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(["\\nrt])/g, (_m, ch) => {
        if (ch === 'n') return '\n';
        if (ch === 'r') return '\r';
        if (ch === 't') return '\t';
        return ch;
      });
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1).replace(/''/g, "'");
    }
    data[key] = value;
  }
  return data;
}

function stripFrontmatter(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();
}

/**
 * Single Source of Truth validator for `SKILL.md` text across Antigravity & DSH.
 */
function inspectSkillText(text, options = {}) {
  const allowLegacyKeys = options.allowLegacyKeys !== false;
  const data = parseFrontmatter(text);
  if (data === undefined) {
    return { ok: false, reason: 'нет YAML-frontmatter (--- … ---) в начале файла' };
  }
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (!name || !description) {
    return { ok: false, reason: 'во frontmatter нужны непустые name и description' };
  }
  if (!SKILL_NAME_PATTERN.test(name)) {
    return {
      ok: false,
      name,
      kebabInvalid: true,
      reason: `имя «${name}» не подходит: нужен kebab-case (a-z, 0-9 и дефис), поэтому навык отброшен`,
    };
  }
  if (!allowLegacyKeys) {
    const legacy = LEGACY_MARK_PAIRS.find(([key]) => Object.hasOwn(data, key));
    if (legacy !== undefined) {
      return {
        ok: false,
        name,
        reason: `поле «${legacy[0]}» не поддерживается: пишите «${legacy[1]}» — иначе навык отброшен`,
      };
    }
  }
  const hidden = frontmatterBoolean(data['disable-model-invocation']);
  const manual = frontmatterBoolean(data['user-invocable']);
  if (hidden === null) {
    return { ok: false, name, reason: 'disable-model-invocation должен быть boolean' };
  }
  if (manual === null) {
    return { ok: false, name, reason: 'user-invocable должен быть boolean' };
  }

  let note;
  if (hidden === true && manual === false) {
    note = 'скрыт и от модели (disable-model-invocation), и из ручного вызова (user-invocable: false)';
  } else if (hidden === true) {
    note = 'виден только для ручного вызова (disable-model-invocation)';
  } else if (manual === false) {
    note = 'скрыт из ручного вызова (user-invocable: false)';
  }

  return {
    ok: true,
    name,
    description,
    hidden,
    manual,
    note,
    modelInvocable: hidden !== true,
    userInvocable: manual !== false,
  };
}

/**
 * Surgical frontmatter updater for `disable-model-invocation` and `user-invocable` in `SKILL.md`.
 * If `options.relaxNameValidation === true`, allows updating marks even on legacy non-kebab skill names
 * while still validating frontmatter structure and boolean grammar.
 */
function writeSkillMarks(file, patch, options = {}) {
  const rawText = fs.readFileSync(file, 'utf8');
  const hasBom = rawText.startsWith('\uFEFF');
  const text = hasBom ? rawText.slice(1) : rawText;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') {
    throw new Error(`${file}: первая строка должна быть ---`);
  }
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      end = index;
      break;
    }
  }
  if (end === -1) {
    throw new Error(`${file}: frontmatter не закрыт строкой ---`);
  }

  let before = inspectSkillText(text, { allowLegacyKeys: true });
  if (!before.ok) {
    if (options.relaxNameValidation && before.kebabInvalid) {
      const fm = parseFrontmatter(text) || {};
      const hidden = frontmatterBoolean(fm['disable-model-invocation']);
      const manual = frontmatterBoolean(fm['user-invocable']);
      if (hidden === null || manual === null) {
        throw new Error(`${file}: правка отклонена — некорректное boolean значение меток`);
      }
      before = {
        ok: true,
        name: before.name,
        modelInvocable: hidden !== true,
        userInvocable: manual !== false,
      };
    } else {
      throw new Error(`${file}: правка отклонена — ${before.reason}`);
    }
  }

  const target = {
    model: patch.model === undefined ? before.modelInvocable : Boolean(patch.model),
    user: patch.user === undefined ? before.userInvocable : Boolean(patch.user),
  };

  const kept = lines.slice(1, end).filter((line) => {
    const match = /^([A-Za-z][A-Za-z0-9_-]*)\s*:/.exec(line);
    const key = match ? match[1] : undefined;
    return key === undefined || !SKILL_MARK_KEYS.has(key);
  });
  const added = [];
  for (const entry of SKILL_MARKS) {
    if (target[entry.mark] === false) {
      added.push(`${entry.key}: ${entry.off}`);
    }
  }
  const candidateBody = [...lines.slice(0, 1), ...kept, ...added, ...lines.slice(end)].join(eol);
  const candidate = hasBom ? `\uFEFF${candidateBody}` : candidateBody;

  const check = inspectSkillText(candidateBody, { allowLegacyKeys: false });
  if (!check.ok && !(options.relaxNameValidation && check.kebabInvalid)) {
    throw new Error(`${file}: правка отклонена — ${check.reason}`);
  }

  const changed = candidate !== rawText;
  if (changed) {
    writeFileAtomicSync(file, candidate);
  }
  return {
    file,
    changed,
    name: check.name || before.name,
    modelInvocable: target.model,
    userInvocable: target.user,
  };
}

function normalizeMcpMode(raw) {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase();
  return MCP_MODES.has(cleaned) ? cleaned : undefined;
}

function modeMap(raw) {
  const map = new Map();
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof key !== 'string' || !key.trim()) continue;
      const mode = normalizeMcpMode(value);
      if (mode !== undefined) map.set(key.trim(), mode);
    }
  }
  return map;
}

function writeModeMap(raw, change) {
  const map = modeMap(raw);
  if (change !== undefined && typeof change.id === 'string' && change.id.trim()) {
    const id = change.id.trim();
    const wanted = id.toLowerCase();
    for (const existingKey of [...map.keys()]) {
      if (existingKey.toLowerCase() === wanted) map.delete(existingKey);
    }
    const mode = normalizeMcpMode(change.value);
    if (mode !== undefined) {
      map.set(id, mode);
    }
  }
  return Object.fromEntries(map);
}

function sourceRows(raw, canonicalizeFn = canonicalPath) {
  const rows = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    if (typeof item.path !== 'string' || !item.path.trim()) continue;
    const resolvedPath = canonicalizeFn(item.path.trim());
    if (rows.some((row) => row.path.toLowerCase() === resolvedPath.toLowerCase())) continue;
    const kind = SOURCE_KINDS.has(item.kind) ? item.kind : 'store';
    const newStatus =
      item.newStatus === 'on' || item.newStatus === true
        ? true
        : item.newStatus === 'off' || item.newStatus === false
          ? false
          : undefined;
    rows.push({
      path: resolvedPath,
      kind,
      newStatus,
      effectiveNewStatus:
        newStatus !== undefined ? newStatus : KIND_DEFAULT_ON[kind === 'skills' ? 'skill' : 'set'],
    });
  }
  return rows;
}

function sourceDocument(rows, canonicalizeFn = canonicalPath) {
  return sourceRows(rows, canonicalizeFn).map((row) => ({
    path: row.path,
    kind: row.kind,
    ...(row.newStatus === undefined ? {} : { newStatus: row.newStatus ? 'on' : 'off' }),
  }));
}

function triMap(raw) {
  const map = new Map();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) map.set(item.trim(), true);
    }
  } else if (raw !== null && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof key !== 'string' || !key.trim()) continue;
      if (value === true || value === false) map.set(key.trim(), value);
    }
  }
  return map;
}

function writeTri(raw, change) {
  const map = triMap(raw);
  if (change !== undefined && typeof change.id === 'string' && change.id.trim()) {
    const id = change.id.trim();
    const wanted = id.toLowerCase();
    for (const existingKey of [...map.keys()]) {
      if (existingKey.toLowerCase() === wanted) map.delete(existingKey);
    }
    if (change.value !== null && change.value !== undefined) {
      map.set(id, change.value === true);
    }
  }
  return Object.fromEntries(map);
}

function summarizeSetConfigMcpMode(serverDefs) {
  if (!Array.isArray(serverDefs) || serverDefs.length === 0) {
    return { mode: undefined, eagerTools: [] };
  }
  const eagerTools = [];
  for (const srv of serverDefs) {
    for (const name of srv.eagerTools || []) {
      if (!eagerTools.includes(name)) eagerTools.push(name);
    }
  }
  const declared = serverDefs.map((srv) => (srv.forceAllToolsEager ? 'eager' : srv.declaredMode));
  if (declared.every((m) => m === 'eager')) return { mode: 'eager', eagerTools };
  if (declared.every((m) => m === 'brief')) return { mode: 'brief', eagerTools };
  if (declared.every((m) => m === 'lazy')) return { mode: 'lazy', eagerTools };
  if (eagerTools.length > 0 || declared.some(Boolean)) return { mode: 'per-tool', eagerTools };
  return { mode: undefined, eagerTools: [] };
}

function buildMcpModeView({
  projectModes,
  globalModes,
  defaultMode = DEFAULT_GLOBAL_MCP_MODE,
  sets,
}) {
  const resolvedDefault = normalizeMcpMode(defaultMode) || DEFAULT_GLOBAL_MCP_MODE;
  const view = {};
  const projByLower = new Map();
  for (const [k, v] of projectModes || []) projByLower.set(String(k).toLowerCase(), v);
  const globByLower = new Map();
  for (const [k, v] of globalModes || []) globByLower.set(String(k).toLowerCase(), v);

  for (const entry of sets || []) {
    if (!Array.isArray(entry.servers) || entry.servers.length === 0) continue;
    const key = String(entry.id).toLowerCase();
    const project = projByLower.get(key);
    const global = globByLower.get(key);
    const cfgSummary = entry.mcpConfigMode || summarizeSetConfigMcpMode(entry.serverDefs);
    const fileMode = cfgSummary.mode;
    const baseMode = fileMode !== undefined ? fileMode : resolvedDefault;
    const globalEffective = global !== undefined ? global : baseMode;
    const effective = project !== undefined ? project : globalEffective;
    const source =
      project !== undefined
        ? 'project'
        : global !== undefined
          ? 'global'
          : fileMode !== undefined
            ? 'file'
            : 'default';
    view[key] = {
      project,
      global,
      fileMode,
      eagerTools: cfgSummary.eagerTools || [],
      defaultMode: resolvedDefault,
      globalEffective,
      effective,
      source,
    };
  }
  return view;
}

function buildSwitchView({ project, global, bases, kindDefault, names }) {
  const view = {};
  const put = (name, patch) => {
    const key = String(name).toLowerCase();
    view[key] = { ...(view[key] || { project: undefined, global: undefined }), ...patch };
  };
  for (const [name, value] of global) put(name, { global: value });
  for (const [name, value] of project) put(name, { project: value });
  for (const name of names) put(name, {});
  for (const [key, entry] of Object.entries(view)) {
    const base = (bases && bases.get(key)) || { value: kindDefault, source: 'kind' };
    const globalOn = entry.global === undefined ? base.value : entry.global;
    entry.fallback = base.value;
    entry.baseSource = base.source;
    if (base.fileDisabled !== undefined) entry.fileDisabled = base.fileDisabled;
    entry.globalOn = globalOn;
    entry.defaultOn = globalOn;
    entry.effective = entry.project === undefined ? globalOn : entry.project;
  }
  return view;
}

function escapeYamlDoubleQuoted(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function parseGitHubRepoUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim();
  const ghMatch = trimmed.match(/(?:github\.com[/:]|git@github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (!ghMatch) return null;
  const owner = ghMatch[1];
  const repo = ghMatch[2];
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return null;
  }
  return {
    owner,
    repo,
    label: `${owner}/${repo}`,
    repoUrl: trimmed,
    cleanUrl: `https://github.com/${owner}/${repo}`,
  };
}

function isSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

function stripEagerToolFlags(srv) {
  if (srv.tools && typeof srv.tools === 'object' && !Array.isArray(srv.tools)) {
    const cleanedTools = {};
    for (const [tKey, tVal] of Object.entries(srv.tools)) {
      if (tVal && typeof tVal === 'object' && !Array.isArray(tVal)) {
        const copy = { ...tVal };
        delete copy.eager;
        if (Object.keys(copy).length > 0) cleanedTools[tKey] = copy;
      }
    }
    if (Object.keys(cleanedTools).length > 0) srv.tools = cleanedTools;
    else delete srv.tools;
  }
}

function applyMcpModeToServerContainer(currentDoc, mode, fileName = 'mcp_config.json') {
  const current = currentDoc && typeof currentDoc === 'object' && !Array.isArray(currentDoc) ? currentDoc : {};
  const containerKey =
    current.mcpServers && typeof current.mcpServers === 'object' && !Array.isArray(current.mcpServers)
      ? 'mcpServers'
      : current.servers && typeof current.servers === 'object' && !Array.isArray(current.servers)
        ? 'servers'
        : undefined;
  if (!containerKey) {
    throw new Error(`${fileName}: отсутствует объект mcpServers`);
  }

  const nextContainer = {};
  let changed = false;
  for (const [srvKey, rawSrv] of Object.entries(current[containerKey])) {
    if (rawSrv === null || typeof rawSrv !== 'object' || Array.isArray(rawSrv)) {
      nextContainer[srvKey] = rawSrv;
      continue;
    }
    const srv = { ...rawSrv };
    const beforeJson = JSON.stringify(srv);
    delete srv.forceAllToolsEager;
    delete srv.loadingMode;

    if (mode === 'eager') {
      srv.force_all_tools_eager = true;
      delete srv.mode;
    } else if (mode === 'brief') {
      delete srv.force_all_tools_eager;
      srv.mode = 'brief';
      stripEagerToolFlags(srv);
    } else if (mode === 'lazy' || mode === 'auto' || mode === null || mode === undefined) {
      delete srv.force_all_tools_eager;
      delete srv.mode;
      stripEagerToolFlags(srv);
    } else {
      throw new Error(`неизвестный режим MCP: ${String(mode)}`);
    }

    if (JSON.stringify(srv) !== beforeJson) changed = true;
    nextContainer[srvKey] = srv;
  }

  return {
    changed,
    containerKey,
    nextDoc: changed ? { ...current, [containerKey]: nextContainer } : current,
  };
}

const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

function normalizeMcpServerName(raw) {
  const cleaned = String(raw ?? '').trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  const candidate = cleaned.slice(0, 32);
  return SERVER_NAME_PATTERN.test(candidate) ? candidate : undefined;
}

function expandMcpPluginRoot(text, setDir) {
  if (typeof text !== 'string' || !setDir) return text;
  return text.replace(/\$\{(?:CLAUDE_PLUGIN_ROOT|CURSOR_PLUGIN_ROOT|PLUGIN_ROOT|PLUGIN_DIR|PLUGIN_DATA)\}/g, setDir);
}

function expandMcpStringMap(raw, setDir) {
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = expandMcpPluginRoot(String(value), setDir);
    }
  }
  return out;
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function mcpServerPoolKey(config) {
  if (!config || typeof config !== 'object') return '';
  const identity = config.transport === 'streamable-http'
    ? {
        serverName: config.serverName,
        transport: 'streamable-http',
        url: config.url,
        headers: config.headers || {},
      }
    : {
        serverName: config.serverName,
        transport: 'stdio',
        command: config.command,
        args: config.args || [],
        env: config.env || {},
        cwd: config.cwd || '',
      };
  return `${config.serverName}:${crypto.createHash('sha256').update(stableStringify(identity)).digest('hex').slice(0, 16)}`;
}

function toMcpClientConfig(serverName, raw, setDir = '') {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const timeout = Number(raw.toolCallTimeoutMs);
  const url = raw.url !== undefined ? raw.url : (raw.serverUrl !== undefined ? raw.serverUrl : raw.httpUrl);
  if (typeof url === 'string' && url.trim()) {
    const config = { serverName, transport: 'streamable-http', url: expandMcpPluginRoot(url.trim(), setDir) };
    if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
      config.headers = expandMcpStringMap(raw.headers, setDir);
    }
    if (Number.isFinite(timeout) && timeout > 0) config.toolCallTimeoutMs = timeout;
    return config;
  }
  if (typeof raw.command === 'string' && raw.command.trim()) {
    const config = { serverName, transport: 'stdio', command: expandMcpPluginRoot(raw.command.trim(), setDir) };
    if (Array.isArray(raw.args)) config.args = raw.args.map((arg) => expandMcpPluginRoot(String(arg), setDir));
    else if (typeof raw.args === 'string' && raw.args.trim()) config.args = [expandMcpPluginRoot(raw.args.trim(), setDir)];
    if (raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)) config.env = expandMcpStringMap(raw.env, setDir);
    if (typeof raw.cwd === 'string' && raw.cwd.trim()) config.cwd = expandMcpPluginRoot(raw.cwd.trim(), setDir);
    if (Number.isFinite(timeout) && timeout > 0) config.toolCallTimeoutMs = timeout;
    return config;
  }
  return undefined;
}

function parseMcpServerMap(raw, candidateLabel = 'mcp_config.json', setDir = '') {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { file: candidateLabel, servers: [], problems: [`${candidateLabel}: mcpServers must be an object`] };
  }
  const servers = [];
  const problems = [];
  const used = new Set();
  for (const [key, value] of Object.entries(raw)) {
    if (value !== null && typeof value === 'object' && value.enabled === false) continue;
    let serverName = normalizeMcpServerName(key);
    if (serverName === undefined) {
      problems.push(`${candidateLabel}: "${key}" is not a usable server name`);
      continue;
    }
    if (used.has(serverName)) {
      const base = serverName.slice(0, 28);
      let suffix = 2;
      while (used.has(`${base}-${suffix}`)) suffix += 1;
      serverName = `${base}-${suffix}`;
    }
    const config = toMcpClientConfig(serverName, value, setDir);
    if (config === undefined) {
      problems.push(`${candidateLabel}: "${key}" names neither command nor url`);
      continue;
    }
    const disabledTools = Array.isArray(value && value.disabledTools)
      ? value.disabledTools.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim())
      : [];
    const forceAllToolsEager = Boolean(value && (value.force_all_tools_eager === true || value.forceAllToolsEager === true));
    const declaredMode = normalizeMcpMode(value && (value.mode !== undefined ? value.mode : value.loadingMode));
    const eagerTools = [];
    const lazyTools = [];
    if (value && value.tools !== null && typeof value.tools === 'object' && !Array.isArray(value.tools)) {
      for (const [toolName, toolCfg] of Object.entries(value.tools)) {
        if (!toolName.trim() || toolCfg === null || typeof toolCfg !== 'object') continue;
        if (toolCfg.eager === true) eagerTools.push(toolName.trim());
        else if (toolCfg.eager === false) lazyTools.push(toolName.trim());
      }
      eagerTools.sort();
      lazyTools.sort();
    }
    used.add(serverName);
    servers.push({
      name: serverName,
      rawConfig: value,
      config,
      poolKey: mcpServerPoolKey(config),
      disabledTools,
      forceAllToolsEager,
      declaredMode,
      eagerTools,
      lazyTools,
    });
  }
  return { file: candidateLabel, servers, problems };
}

function defaultReadJsonSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function isInsideDir(childPath, parentDir) {
  const parentCanon = canonicalPath(parentDir);
  const childCanon = canonicalPath(childPath);
  const rel = path.relative(parentCanon, childCanon);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function firstNonEmptyText(...values) {
  for (const val of values) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function readSetMcpServers(setDir, readJsonFn = defaultReadJsonSafe) {
  for (const candidate of DEDICATED_MCP_FILES) {
    const p = path.join(setDir, candidate);
    if (!fs.existsSync(p)) continue;
    const doc = readJsonFn(p);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return {
        file: candidate,
        canWriteMcpFile: true,
        servers: [],
        problems: [`${candidate} is not a JSON object`],
        mcpConfigMode: 'none',
      };
    }
    const raw = doc.mcpServers !== undefined ? doc.mcpServers : (doc.servers !== undefined ? doc.servers : {});
    const parsed = parseMcpServerMap(raw, candidate, setDir);
    return {
      file: candidate,
      canWriteMcpFile: true,
      servers: parsed.servers,
      problems: parsed.problems,
      mcpConfigMode: summarizeSetConfigMcpMode(parsed.servers),
    };
  }

  const manifestCandidates = [
    'plugin.json',
    path.join('.claude-plugin', 'plugin.json'),
    path.join('.cursor-plugin', 'plugin.json'),
    'gemini-extension.json',
  ];
  for (const candidate of manifestCandidates) {
    const p = path.join(setDir, candidate);
    if (!fs.existsSync(p)) continue;
    const doc = readJsonFn(p);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.mcpServers === undefined) continue;
    if (typeof doc.mcpServers === 'string' && doc.mcpServers.trim()) {
      const refPath = path.resolve(setDir, doc.mcpServers.trim());
      if (!isInsideDir(refPath, setDir) || !fs.existsSync(refPath)) continue;
      const refDoc = readJsonFn(refPath);
      if (!refDoc || typeof refDoc !== 'object' || Array.isArray(refDoc)) {
        return {
          file: candidate,
          canWriteMcpFile: false,
          servers: [],
          problems: [`${candidate}: referenced MCP file is not a JSON object`],
          mcpConfigMode: 'none',
        };
      }
      const relFile = path.relative(setDir, refPath);
      const isDedicated = DEDICATED_MCP_FILES.has(relFile);
      const raw = refDoc.mcpServers !== undefined ? refDoc.mcpServers : (refDoc.servers !== undefined ? refDoc.servers : {});
      const parsed = parseMcpServerMap(raw, candidate, setDir);
      return {
        file: isDedicated ? relFile : candidate,
        canWriteMcpFile: isDedicated,
        servers: parsed.servers,
        problems: parsed.problems,
        mcpConfigMode: summarizeSetConfigMcpMode(parsed.servers),
      };
    }
    const parsed = parseMcpServerMap(doc.mcpServers, candidate, setDir);
    return {
      file: candidate,
      canWriteMcpFile: false,
      servers: parsed.servers,
      problems: parsed.problems,
      mcpConfigMode: summarizeSetConfigMcpMode(parsed.servers),
    };
  }

  return { file: undefined, canWriteMcpFile: false, servers: [], problems: [], mcpConfigMode: 'none' };
}

function readSetManifestMeta(setDir, fallbackId = '', readJsonFn = defaultReadJsonSafe) {
  const readObj = (relPath) => {
    const p = path.join(setDir, relPath);
    if (!fs.existsSync(p)) return {};
    const doc = readJsonFn(p);
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
  };

  const pluginJson = readObj('plugin.json');
  const cursorJson = readObj(path.join('.cursor-plugin', 'plugin.json'));
  const claudeJson = readObj(path.join('.claude-plugin', 'plugin.json'));
  const geminiJson = readObj('gemini-extension.json');
  const serverJson = readObj('server.json');
  const packageJson = readObj('package.json');

  const selfDisabled = typeof pluginJson.disabled === 'boolean'
    ? (pluginJson.disabled ? true : undefined)
    : ([packageJson, cursorJson, claudeJson, geminiJson].some((m) => m.disabled === true || m.enabled === false) ? true : undefined);

  let author = '';
  for (const m of [pluginJson, cursorJson, claudeJson, geminiJson, packageJson]) {
    if (!m.author) continue;
    const str = typeof m.author === 'object' ? String(m.author.name || '').trim() : String(m.author).trim();
    if (str) { author = str; break; }
  }

  let repository = null;
  for (const m of [pluginJson, cursorJson, claudeJson, geminiJson, packageJson]) {
    if (m.repository) { repository = m.repository; break; }
    if (m.homepage) { repository = m.homepage; break; }
  }

  return {
    title: firstNonEmptyText(
      pluginJson.displayName,
      pluginJson.title,
      cursorJson.displayName,
      cursorJson.title,
      claudeJson.displayName,
      claudeJson.title,
      packageJson.meta && packageJson.meta.title,
      geminiJson.displayName,
      geminiJson.title,
      pluginJson.name,
      geminiJson.name,
      cursorJson.name,
      claudeJson.name,
      serverJson.title,
      fallbackId
    ),
    description: firstNonEmptyText(
      pluginJson.description,
      geminiJson.description,
      cursorJson.description,
      claudeJson.description,
      packageJson.meta && packageJson.meta.description,
      packageJson.description,
      serverJson.description
    ),
    version: firstNonEmptyText(
      pluginJson.version,
      cursorJson.version,
      claudeJson.version,
      geminiJson.version,
      packageJson.version,
      serverJson.version
    ),
    author,
    repository,
    selfDisabled,
  };
}

exports.SKILL_NAME_PATTERN = SKILL_NAME_PATTERN;
exports.SOURCE_KINDS = SOURCE_KINDS;
exports.KIND_DEFAULT_ON = KIND_DEFAULT_ON;
exports.MCP_MODES = MCP_MODES;
exports.DEFAULT_GLOBAL_MCP_MODE = DEFAULT_GLOBAL_MCP_MODE;
exports.DEDICATED_MCP_FILES = DEDICATED_MCP_FILES;
exports.canonicalPath = canonicalPath;
exports.writeFileAtomicSync = writeFileAtomicSync;
exports.writeJsonAtomicSync = writeJsonAtomicSync;
exports.escapeYamlDoubleQuoted = escapeYamlDoubleQuoted;
exports.parseGitHubRepoUrl = parseGitHubRepoUrl;
exports.isSafeHttpUrl = isSafeHttpUrl;
exports.applyMcpModeToServerContainer = applyMcpModeToServerContainer;
exports.normalizeMcpServerName = normalizeMcpServerName;
exports.mcpServerPoolKey = mcpServerPoolKey;
exports.toMcpClientConfig = toMcpClientConfig;
exports.parseMcpServerMap = parseMcpServerMap;
exports.readSetMcpServers = readSetMcpServers;
exports.readSetManifestMeta = readSetManifestMeta;
exports.frontmatterBoolean = frontmatterBoolean;
exports.parseFrontmatter = parseFrontmatter;
exports.stripFrontmatter = stripFrontmatter;
exports.inspectSkillText = inspectSkillText;
exports.writeSkillMarks = writeSkillMarks;
exports.normalizeMcpMode = normalizeMcpMode;
exports.modeMap = modeMap;
exports.writeModeMap = writeModeMap;
exports.sourceRows = sourceRows;
exports.sourceDocument = sourceDocument;
exports.triMap = triMap;
exports.writeTri = writeTri;
exports.summarizeSetConfigMcpMode = summarizeSetConfigMcpMode;
exports.buildMcpModeView = buildMcpModeView;
exports.buildSwitchView = buildSwitchView;

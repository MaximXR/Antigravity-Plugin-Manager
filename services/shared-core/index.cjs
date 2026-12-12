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
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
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

exports.SKILL_NAME_PATTERN = SKILL_NAME_PATTERN;
exports.SOURCE_KINDS = SOURCE_KINDS;
exports.KIND_DEFAULT_ON = KIND_DEFAULT_ON;
exports.MCP_MODES = MCP_MODES;
exports.DEFAULT_GLOBAL_MCP_MODE = DEFAULT_GLOBAL_MCP_MODE;
exports.DEDICATED_MCP_FILES = DEDICATED_MCP_FILES;
exports.canonicalPath = canonicalPath;
exports.writeFileAtomicSync = writeFileAtomicSync;
exports.writeJsonAtomicSync = writeJsonAtomicSync;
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

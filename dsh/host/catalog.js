/**
 * Source folder definitions, multi-IDE MCP server resolution, store catalog builder,
 * and 3-tier switch resolution (`project -> global -> base`) for `@maximxr/dsh-project-sets`.
 */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { serverPoolKey } from './mcp-pool.js';
import { readSkillRoot } from './skills.js';
import { canonical, directoriesOf, fileStamp, firstText, isInside, markdownFiles, readJson, readJsonMutableObject, writeJsonAtomic } from './util.js';
import { artifactCore } from './vendor.js';

export const MANIFEST_VERSION = 2;
export const SOURCES_VERSION = 1;
export const {
  SOURCE_KINDS,
  KIND_DEFAULT_ON,
  MCP_MODES,
  DEFAULT_GLOBAL_MCP_MODE,
  DEDICATED_MCP_FILES,
  normalizeMcpMode,
  modeMap,
  writeModeMap,
  triMap,
  writeTri,
  summarizeSetConfigMcpMode,
  buildMcpModeView,
  buildSwitchView,
} = artifactCore;

const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export function sourceRows(raw) {
  return artifactCore.sourceRows(raw, canonical);
}

export function sourceDocument(rows) {
  return artifactCore.sourceDocument(rows, canonical);
}

export function indexSourcesByPath(sources) {
  const map = new Map();
  for (const row of sources) {
    map.set(row.path.toLowerCase(), row);
  }
  return map;
}

function normalizeServerName(raw) {
  const cleaned = String(raw).trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  const candidate = cleaned.slice(0, 32);
  return SERVER_NAME_PATTERN.test(candidate) ? candidate : undefined;
}

function expandPluginRoot(text, setDir) {
  if (typeof text !== 'string' || !setDir) return text;
  return text.replace(/\$\{(?:CLAUDE_PLUGIN_ROOT|CURSOR_PLUGIN_ROOT|PLUGIN_ROOT|PLUGIN_DIR|PLUGIN_DATA)\}/g, setDir);
}

function stringMap(raw, setDir) {
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = expandPluginRoot(String(value), setDir);
    }
  }
  return out;
}

export function toMcpClientConfig(serverName, raw, setDir) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const timeout = Number(raw.toolCallTimeoutMs);
  const url = raw.url ?? raw.serverUrl ?? raw.httpUrl;
  if (typeof url === 'string' && url.trim()) {
    const config = { serverName, transport: 'streamable-http', url: expandPluginRoot(url.trim(), setDir) };
    if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
      config.headers = stringMap(raw.headers, setDir);
    }
    if (Number.isFinite(timeout) && timeout > 0) config.toolCallTimeoutMs = timeout;
    return config;
  }
  if (typeof raw.command === 'string' && raw.command.trim()) {
    const config = { serverName, transport: 'stdio', command: expandPluginRoot(raw.command.trim(), setDir) };
    if (Array.isArray(raw.args)) config.args = raw.args.map(arg => expandPluginRoot(String(arg), setDir));
    else if (typeof raw.args === 'string' && raw.args.trim()) config.args = [expandPluginRoot(raw.args.trim(), setDir)];
    if (raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)) config.env = stringMap(raw.env, setDir);
    if (typeof raw.cwd === 'string' && raw.cwd.trim()) config.cwd = expandPluginRoot(raw.cwd.trim(), setDir);
    if (Number.isFinite(timeout) && timeout > 0) config.toolCallTimeoutMs = timeout;
    return config;
  }
  return undefined;
}

function parseServerMap(raw, candidateLabel, setDir) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { file: candidateLabel, servers: [], problems: [`${candidateLabel}: mcpServers must be an object`] };
  }
  const servers = [];
  const problems = [];
  const used = new Set();
  for (const [key, value] of Object.entries(raw)) {
    if (value !== null && typeof value === 'object' && value.enabled === false) continue;
    let serverName = normalizeServerName(key);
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
    const disabledTools = Array.isArray(value?.disabledTools)
      ? value.disabledTools.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim())
      : [];
    const forceAllToolsEager = value?.force_all_tools_eager === true || value?.forceAllToolsEager === true;
    const declaredMode = normalizeMcpMode(value?.mode ?? value?.loadingMode);
    const eagerTools = [];
    const lazyTools = [];
    if (value?.tools !== null && typeof value?.tools === 'object' && !Array.isArray(value.tools)) {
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
      config,
      disabledTools,
      forceAllToolsEager,
      declaredMode,
      eagerTools,
      lazyTools,
      poolKey: serverPoolKey(config),
    });
  }
  return { file: candidateLabel, servers, problems };
}

export function readSetServers(setDir) {
  for (const candidate of ['mcp_config.json', '.mcp.json', 'mcp.json']) {
    const path = join(setDir, candidate);
    if (!existsSync(path)) continue;
    const document = readJson(path);
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      return { file: candidate, servers: [], problems: [`${candidate} is not a JSON object`] };
    }
    const raw = document.mcpServers ?? document.servers ?? {};
    return parseServerMap(raw, candidate, setDir);
  }

  const manifestCandidates = [
    'plugin.json',
    join('.claude-plugin', 'plugin.json'),
    join('.cursor-plugin', 'plugin.json'),
    'gemini-extension.json',
  ];
  for (const candidate of manifestCandidates) {
    const path = join(setDir, candidate);
    if (!existsSync(path)) continue;
    const document = readJson(path);
    if (document === null || typeof document !== 'object' || Array.isArray(document)) continue;
    if (document.mcpServers === undefined) continue;
    if (typeof document.mcpServers === 'string' && document.mcpServers.trim()) {
      const refPath = resolve(setDir, document.mcpServers.trim());
      if (!isInside(refPath, setDir) || !existsSync(refPath)) continue;
      const refDoc = readJson(refPath);
      if (refDoc === null || typeof refDoc !== 'object' || Array.isArray(refDoc)) {
        return { file: candidate, servers: [], problems: [`${candidate}: referenced MCP file is not a JSON object`] };
      }
      return parseServerMap(refDoc.mcpServers ?? refDoc.servers ?? {}, candidate, setDir);
    }
    return parseServerMap(document.mcpServers, candidate, setDir);
  }

  return { file: undefined, servers: [], problems: [] };
}

export function sourceMismatch(path, kind) {
  const parent = dirname(path);
  if (kind === 'skills') {
    return existsSync(join(path, 'SKILL.md'))
      ? `это папка одного навыка, а подключается папка, в которой лежат папки навыков: выберите ${parent}`
      : undefined;
  }
  const manifest = readJson(join(path, 'package.json'));
  const looksLikeOneSet = existsSync(join(path, 'plugin.json'))
    || existsSync(join(path, '.cursor-plugin', 'plugin.json'))
    || existsSync(join(path, '.claude-plugin', 'plugin.json'))
    || existsSync(join(path, 'gemini-extension.json'))
    || existsSync(join(path, 'mcp_config.json'))
    || existsSync(join(path, '.mcp.json'))
    || existsSync(join(path, 'mcp.json'))
    || existsSync(join(path, 'skills'))
    || existsSync(join(path, 'rules'))
    || (manifest !== null && typeof manifest === 'object' && manifest.dsh !== undefined);
  return looksLikeOneSet
    ? `это папка одного плагина, а подключается папка, в которой лежат папки плагинов: выберите ${parent}`
    : undefined;
}

export function computeRulesSignature(setDir, ruleFiles) {
  if (!Array.isArray(ruleFiles) || ruleFiles.length === 0) return '';
  return ruleFiles
    .map(file => `${file}:${fileStamp(join(setDir, 'rules', file)) ?? ''}`)
    .join('\u0000');
}

export function scanStoreCatalog(storeRoots, skillCache, visitedSkillKeys) {
  const sets = [];
  const seen = new Set();
  const readObj = filePath => {
    const doc = readJson(filePath);
    return doc !== null && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
  };

  for (const storeDir of storeRoots) {
    for (const entry of directoriesOf(storeDir)) {
      const id = entry.toLowerCase();
      if (seen.has(id)) continue;
      const dir = join(storeDir, entry);
      const pluginJson = readObj(join(dir, 'plugin.json'));
      const cursorJson = readObj(join(dir, '.cursor-plugin', 'plugin.json'));
      const claudeJson = readObj(join(dir, '.claude-plugin', 'plugin.json'));
      const geminiJson = readObj(join(dir, 'gemini-extension.json'));
      const serverJson = readObj(join(dir, 'server.json'));
      const packageJson = readObj(join(dir, 'package.json'));

      const selfDisabled = typeof pluginJson.disabled === 'boolean'
        ? (pluginJson.disabled ? true : undefined)
        : ([packageJson, cursorJson, claudeJson, geminiJson].some(m => m.disabled === true) ? true : undefined);

      const serverInfo = readSetServers(dir);
      const skillRoot = readSkillRoot(join(dir, 'skills'), skillCache, visitedSkillKeys);
      const rules = markdownFiles(join(dir, 'rules'));

      const mutedSkills = skillRoot.entries.filter(e => e.hidden === true && e.manual === false).length;
      const halfSkills = skillRoot.entries.filter(e => e.hidden === true || e.manual === false).length - mutedSkills;

      seen.add(id);
      sets.push({
        id: entry,
        title: firstText(
          pluginJson.displayName,
          pluginJson.title,
          cursorJson.displayName,
          cursorJson.title,
          claudeJson.displayName,
          claudeJson.title,
          packageJson.meta?.title,
          geminiJson.displayName,
          geminiJson.title,
          pluginJson.name,
          geminiJson.name,
          cursorJson.name,
          claudeJson.name,
          serverJson.title,
          entry,
        ),
        description: firstText(
          pluginJson.description,
          geminiJson.description,
          cursorJson.description,
          claudeJson.description,
          packageJson.meta?.description,
          packageJson.description,
          serverJson.description,
        ),
        path: dir,
        store: storeDir,
        selfDisabled,
        rules,
        rulesSignature: computeRulesSignature(dir, rules),
        skills: skillRoot.usable,
        skillsTotal: skillRoot.total,
        skillProblems: skillRoot.entries.filter(item => item.problem !== undefined).map(item => `${item.name}: ${item.problem}`),
        skillNotes: skillRoot.entries.filter(item => item.problem === undefined && item.note !== undefined).map(item => `${item.name}: ${item.note}`),
        skillRoot: skillRoot.total > 0 ? join(dir, 'skills') : undefined,
        skillEntries: skillRoot.entries,
        mutedSkills,
        halfSkills,
        servers: serverInfo.servers.map(server => server.name),
        serverDefs: serverInfo.servers,
        mcpConfigFile: serverInfo.file,
        mcpConfigMode: summarizeSetConfigMcpMode(serverInfo.servers),
        problems: serverInfo.problems,
      });
    }
  }
  sets.sort((left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id));
  return sets;
}

export function resolveToolExposureMode(serverDef, rawToolName, setEffectiveMode, defaultMode = DEFAULT_GLOBAL_MCP_MODE) {
  const fallback = normalizeMcpMode(defaultMode) ?? DEFAULT_GLOBAL_MCP_MODE;
  if (setEffectiveMode === 'eager' || setEffectiveMode === 'brief' || setEffectiveMode === 'lazy') {
    return setEffectiveMode;
  }
  if (serverDef?.forceAllToolsEager === true) return 'eager';
  if (normalizeMcpMode(serverDef?.declaredMode)) return serverDef.declaredMode;
  if (Array.isArray(serverDef?.eagerTools) && serverDef.eagerTools.includes(rawToolName)) return 'eager';
  if (Array.isArray(serverDef?.lazyTools) && serverDef.lazyTools.includes(rawToolName)) return 'lazy';
  return fallback;
}

export function writeSetMcpConfigMode(setDir, mcpConfigFile, mode) {
  const fileName = DEDICATED_MCP_FILES.has(mcpConfigFile) ? mcpConfigFile : 'mcp_config.json';
  const targetPath = join(setDir, fileName);
  if (!existsSync(targetPath)) {
    throw new Error(`файл ${targetPath} не найден (режим файла можно записать только в выделенный mcp_config.json / .mcp.json / mcp.json)`);
  }
  const current = readJsonMutableObject(targetPath);
  const containerKey = current.mcpServers && typeof current.mcpServers === 'object' && !Array.isArray(current.mcpServers)
    ? 'mcpServers'
    : (current.servers && typeof current.servers === 'object' && !Array.isArray(current.servers) ? 'servers' : undefined);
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
    } else if (mode === 'lazy' || mode === 'auto' || mode === null || mode === undefined) {
      delete srv.force_all_tools_eager;
      delete srv.mode;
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
    } else {
      throw new Error(`неизвестный режим MCP: ${String(mode)}`);
    }

    if (JSON.stringify(srv) !== beforeJson) changed = true;
    nextContainer[srvKey] = srv;
  }

  if (changed) {
    const nextDoc = { ...current, [containerKey]: nextContainer };
    writeJsonAtomic(targetPath, nextDoc);
  }

  const verified = readSetServers(setDir);
  if (verified.problems.length > 0) {
    throw new Error(`${fileName} после записи содержит проблемы: ${verified.problems.join('; ')}`);
  }
  return { changed, file: targetPath, summary: summarizeSetConfigMcpMode(verified.servers) };
}

const SET_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const WINDOWS_RESERVED_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

function normalizeStringRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k ?? '').trim();
    if (!key) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[key] = String(v);
    }
  }
  return out;
}

export function createMcpSetFiles({
  storeDir,
  setId,
  description = '',
  serverName,
  transport = 'streamable-http',
  url = '',
  headers,
  command = '',
  args,
  env,
  cwd = '',
  mode = DEFAULT_GLOBAL_MCP_MODE,
}) {
  const cleanId = typeof setId === 'string' ? setId.trim() : '';
  if (!SET_ID_PATTERN.test(cleanId) || cleanId === '.' || cleanId === '..' || WINDOWS_RESERVED_NAMES.has(cleanId.toLowerCase())) {
    const err = new Error('Некорректный ID набора: используйте 1–64 латинские буквы, цифры, точка, _ или -');
    err.statusCode = 400;
    throw err;
  }
  const cleanStore = canonical(String(storeDir ?? '').trim());
  if (!cleanStore || !existsSync(cleanStore)) {
    const err = new Error(`Папка хранилища не найдена: ${storeDir}`);
    err.statusCode = 400;
    throw err;
  }

  const setDir = resolve(cleanStore, cleanId);
  if (!isInside(setDir, cleanStore) || setDir.toLowerCase() === cleanStore.toLowerCase()) {
    const err = new Error('Недопустимый путь набора вне папки хранилища');
    err.statusCode = 400;
    throw err;
  }

  const existedBefore = existsSync(setDir);
  if (existedBefore) {
    let entries = [];
    try { entries = readdirSync(setDir); } catch {}
    if (entries.length > 0) {
      const err = new Error(`Набор «${cleanId}» уже существует в ${setDir}`);
      err.statusCode = 409;
      throw err;
    }
  }

  const srvName = normalizeServerName(serverName || cleanId);
  if (!srvName) {
    const err = new Error('Некорректное имя MCP-сервера (допустимы латинские буквы, цифры, _ и -)');
    err.statusCode = 400;
    throw err;
  }

  const kind = transport === 'stdio' ? 'stdio' : 'streamable-http';
  const serverEntry = {};
  if (kind === 'streamable-http') {
    const cleanUrl = typeof url === 'string' ? url.trim() : '';
    let parsedUrl;
    try {
      parsedUrl = new URL(cleanUrl);
    } catch {
      const err = new Error('Укажите корректный URL облачного MCP-сервера (https://... или http://...)');
      err.statusCode = 400;
      throw err;
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      const err = new Error('URL облачного MCP-сервера должен начинаться с http:// или https://');
      err.statusCode = 400;
      throw err;
    }
    serverEntry.url = cleanUrl;
    const cleanHeaders = normalizeStringRecord(headers);
    if (Object.keys(cleanHeaders).length > 0) serverEntry.headers = cleanHeaders;
  } else {
    const cleanCmd = typeof command === 'string' ? command.trim() : '';
    if (!cleanCmd) {
      const err = new Error('Укажите команду запуска локального MCP-сервера (например npx, uvx или python)');
      err.statusCode = 400;
      throw err;
    }
    serverEntry.command = cleanCmd;
    serverEntry.args = Array.isArray(args)
      ? args.map(a => String(a).trim()).filter(Boolean)
      : (typeof args === 'string' && args.trim() ? [args.trim()] : []);
    const cleanEnv = normalizeStringRecord(env);
    if (Object.keys(cleanEnv).length > 0) serverEntry.env = cleanEnv;
    if (typeof cwd === 'string' && cwd.trim()) serverEntry.cwd = cwd.trim();
  }

  const normalizedMode = normalizeMcpMode(mode) ?? DEFAULT_GLOBAL_MCP_MODE;
  if (normalizedMode === 'eager') serverEntry.force_all_tools_eager = true;
  else if (normalizedMode === 'lazy') serverEntry.mode = 'lazy';
  else serverEntry.mode = 'brief';

  const cleanDesc = typeof description === 'string' ? description.trim() : '';
  const pluginDoc = {
    name: cleanId,
    ...(cleanDesc ? { description: cleanDesc } : {}),
    version: '1.0.0',
    disabled: false,
  };
  const mcpDoc = {
    mcpServers: {
      [srvName]: serverEntry,
    },
  };

  const pluginPath = join(setDir, 'plugin.json');
  const mcpPath = join(setDir, 'mcp_config.json');

  try {
    writeJsonAtomic(pluginPath, pluginDoc);
    writeJsonAtomic(mcpPath, mcpDoc);

    const verifiedPlugin = readJson(pluginPath);
    const verifiedServers = readSetServers(setDir);
    if (
      verifiedPlugin?.name !== cleanId
      || verifiedServers.problems.length > 0
      || verifiedServers.servers.length !== 1
    ) {
      throw new Error(
        verifiedServers.problems[0] ?? `не удалось проверить созданные файлы в ${setDir}`,
      );
    }
  } catch (error) {
    if (!existedBefore) {
      try { rmSync(setDir, { recursive: true, force: true }); } catch {}
    }
    throw error;
  }

  return {
    setId: cleanId,
    setDir,
    serverName: srvName,
    transport: kind,
    mode: normalizedMode,
    files: [pluginPath, mcpPath],
    pluginDoc,
    mcpDoc,
  };
}

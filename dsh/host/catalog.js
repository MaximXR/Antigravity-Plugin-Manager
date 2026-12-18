/**
 * Source folder definitions, multi-IDE MCP server resolution, store catalog builder,
 * and 3-tier switch resolution (`project -> global -> base`) for `@maximxr/dsh-project-sets`.
 */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readSkillRoot } from './skills.js';
import { canonical, directoriesOf, fileStamp, isInside, markdownFiles, readJson, readJsonMutableObject, writeJsonAtomic } from './util.js';
import { artifactCore } from './vendor.js';

export const MANIFEST_VERSION = 2;
export const SOURCES_VERSION = 1;
export const {
  SOURCE_KINDS,
  KIND_DEFAULT_ON,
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
  normalizeMcpServerName,
  toMcpClientConfig,
} = artifactCore;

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

export function readSetServers(setDir) {
  return artifactCore.readSetMcpServers(setDir, readJson);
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

  for (const storeDir of storeRoots) {
    for (const entry of directoriesOf(storeDir)) {
      const id = entry.toLowerCase();
      if (seen.has(id)) continue;
      const dir = join(storeDir, entry);
      const meta = artifactCore.readSetManifestMeta(dir, entry, readJson);
      const serverInfo = readSetServers(dir);
      const skillRoot = readSkillRoot(join(dir, 'skills'), skillCache, visitedSkillKeys);
      const rules = markdownFiles(join(dir, 'rules'));

      const mutedSkills = skillRoot.entries.filter(e => e.hidden === true && e.manual === false).length;
      const halfSkills = skillRoot.entries.filter(e => e.hidden === true || e.manual === false).length - mutedSkills;

      seen.add(id);
      sets.push({
        id: entry,
        title: meta.title,
        description: meta.description,
        path: dir,
        store: storeDir,
        selfDisabled: meta.selfDisabled,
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
        mcpConfigMode: serverInfo.mcpConfigMode,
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
  const { changed, nextDoc } = artifactCore.applyMcpModeToServerContainer(current, mode, fileName);

  if (changed) {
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

  const srvName = normalizeMcpServerName(serverName || cleanId);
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

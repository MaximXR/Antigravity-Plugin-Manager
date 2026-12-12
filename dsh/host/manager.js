/**
 * Core `ProjectSets` Host manager: store discovery, race-free manifest/global
 * persistence, per-Agent rule/skill/MCP reconciliation, and safe `preStep` wrapping.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_GLOBAL_MCP_MODE,
  KIND_DEFAULT_ON,
  MANIFEST_VERSION,
  SOURCES_VERSION,
  buildMcpModeView,
  buildSwitchView,
  computeRulesSignature,
  createMcpSetFiles,
  indexSourcesByPath,
  modeMap,
  normalizeMcpMode,
  scanStoreCatalog,
  sourceDocument,
  sourceRows,
  triMap,
  writeModeMap,
  writeSetMcpConfigMode,
  writeTri,
} from './catalog.js';
import { SharedMcpPool } from './mcp-pool.js';
import { AgentMcpRouter, MCP_CATALOG_SOURCE_KIND, inspectChatBadge, inspectChatTools } from './mcp-router.js';
import {
  buildSnapshot,
  handleSkillMarksMutation,
  handleSourcesMutation,
  readRequestBody,
  registerProjectSetsRoutes,
  runFolderPicker,
} from './routes.js';
import { readSkillRoot, toSkillRegistration } from './skills.js';
import {
  ancestors,
  canonical,
  fileCacheKey,
  fileStamp,
  getService,
  isInside,
  messageOf,
  readJson,
  readJsonMutableObject,
  sameStringArray,
  setBoundedMap,
  settleWithin,
  stripFrontmatter,
  writeJsonAtomic,
} from './util.js';

const RULES_PLUGIN = {
  name: 'project-sets-rules',
  inject: ['systemPrompt'],
  apply(ctx, config) {
    for (const section of config?.sections ?? []) ctx.systemPrompt.section(section);
  },
};

const SKILLS_PLUGIN = {
  name: 'project-sets-skills',
  inject: ['skills'],
  apply(ctx, config) {
    for (const skill of config?.skills ?? []) ctx.skills.register(skill);
  },
};

async function disposeFiber(record, budgetMs = 15_000) {
  const disposal = record.fiber !== undefined
    ? Promise.resolve(record.fiber?.dispose?.())
    : record.promise.then(fiber => fiber?.dispose?.(), () => undefined);
  await settleWithin(Promise.resolve(disposal).catch(() => undefined), budgetMs);
  record.fiber = undefined;
}

function liveAgents(ctx) {
  const service = getService(ctx, 'agents');
  try {
    return service?.list?.() ?? [];
  } catch {
    return [];
  }
}

function setNeedsReconcile(mounted, entry) {
  if (mounted.rulesSignature !== entry.rulesSignature) return true;
  const next = entry.serverDefs ?? [];
  if (mounted.mcp.length !== next.length) return true;
  for (let i = 0; i < next.length; i += 1) {
    const cur = mounted.mcp[i];
    const desired = next[i];
    if (cur.name !== desired.name || cur.poolKey !== desired.poolKey) return true;
    if (!sameStringArray(cur.server?.disabledTools, desired.disabledTools)) return true;
  }
  return false;
}

export class ProjectSets {
  constructor(ctx, settings) {
    this.ctx = ctx;
    this.settings = settings;
    this.catalog = [];
    this.agents = new Map();
    this.chains = new Map();
    this.mcpPool = new SharedMcpPool(ctx, {
      startupTimeoutMs: settings.mountTimeoutMs,
      defaultToolCallTimeoutMs: settings.toolCallTimeoutMs,
      idleTimeoutMs: settings.mcpIdleTimeoutMs,
      resolveRuntime: settings.resolveMcpRuntime,
    });
    this.rescanChain = Promise.resolve();
    this.skillCache = new Map();
    this.ruleCache = new Map();
    this.canonicalCache = new Map();

    ctx.effect(() => () => this.disposeAll(), 'project-sets: cleanup');

    ctx.on('agent/created', payload => this.onAgentCreated(payload));
    ctx.on('agent/disposed', payload => {
      const sessionId = payload?.agent?.session?.id;
      if (sessionId !== undefined) void this.releaseAgent(sessionId);
    });
    if (settings.enableMcpRouter === true) {
      ctx.on('agent/pre-step', async (payload, next) => {
        const decision = typeof next === 'function' ? await next() : payload;
        const sessionId = payload?.agent?.session?.id;
        const state = sessionId !== undefined ? this.agents.get(sessionId) : undefined;
        if (!state?.router || state.unmounted) return decision;
        return state.router.applyPreStepDecision(decision);
      });
      ctx.on('session/event', (session, event) => {
        if (event?.type !== 'compaction/end') return;
        const sessionId = session?.id;
        const state = sessionId !== undefined ? this.agents.get(sessionId) : undefined;
        if (!state?.router || state.unmounted) return;
        state.router.unlockForRebuild('compaction');
        if (state.inPreStep) {
          state.compactedDuringPreStep = true;
          return;
        }
        const pending = this.queueSync(sessionId, () => this.syncAgent(state.agent, { force: true })).finally(() => {
          if (state.pendingCompactSync === pending) state.pendingCompactSync = undefined;
        });
        state.pendingCompactSync = pending;
      });
    }

    this.injectRoutes();
    void this.rescan();
  }

  fallbackDefaultMcpMode() {
    return normalizeMcpMode(this.settings.defaultMcpMode) ?? DEFAULT_GLOBAL_MCP_MODE;
  }

  normalizeUiPrefs(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {
      showLiveIndicators: typeof src.showLiveIndicators === 'boolean' ? src.showLiveIndicators : true,
      showHeaderButton: typeof src.showHeaderButton === 'boolean' ? src.showHeaderButton : true,
      showModelMenuOption: typeof src.showModelMenuOption === 'boolean' ? src.showModelMenuOption : true,
      showSidebarMenuItem: typeof src.showSidebarMenuItem === 'boolean' ? src.showSidebarMenuItem : true,
      autoRebuild24h: typeof src.autoRebuild24h === 'boolean' ? src.autoRebuild24h : true,
    };
    if (src.panelTheme === 'native') out.panelTheme = 'native';
    if (src.panelView === 'classic') out.panelView = 'classic';
    return out;
  }

  readGlobal() {
    const path = this.settings.globalFile;
    const defaultMcpMode = this.fallbackDefaultMcpMode();
    const defaultUi = this.normalizeUiPrefs(undefined);
    const empty = { path, sets: new Map(), skills: new Map(), mcpModes: new Map(), defaultMcpMode, ui: defaultUi, error: undefined };
    if (path === undefined || !existsSync(path)) return empty;
    const document = readJson(path);
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      return { ...empty, error: `${path}: файл не является JSON-объектом` };
    }
    return {
      path,
      sets: triMap(document.sets),
      skills: triMap(document.skills),
      mcpModes: modeMap(document.mcpModes),
      defaultMcpMode: normalizeMcpMode(document.defaultMcpMode) ?? defaultMcpMode,
      ui: this.normalizeUiPrefs(document.ui),
      error: undefined,
    };
  }

  writeUiPrefs(patch) {
    const path = this.settings.globalFile;
    if (path === undefined) throw new Error(`global switches file is unavailable: no state directory (${this.stateHint()})`);
    const current = readJsonMutableObject(path);
    const prevUi = this.normalizeUiPrefs(current.ui);
    const incoming = patch && typeof patch === 'object' ? patch : {};
    const panelTheme = incoming.panelTheme === 'native' || incoming.panelTheme === 'dsh'
      ? incoming.panelTheme
      : (prevUi.panelTheme === 'native' ? 'native' : 'dsh');
    const panelView = incoming.panelView === 'classic' || incoming.panelView === 'unified'
      ? incoming.panelView
      : (prevUi.panelView === 'classic' ? 'classic' : 'unified');
    const nextUi = {
      showLiveIndicators: typeof incoming.showLiveIndicators === 'boolean' ? incoming.showLiveIndicators : prevUi.showLiveIndicators,
      showHeaderButton: typeof incoming.showHeaderButton === 'boolean' ? incoming.showHeaderButton : prevUi.showHeaderButton,
      showModelMenuOption: typeof incoming.showModelMenuOption === 'boolean' ? incoming.showModelMenuOption : prevUi.showModelMenuOption,
      showSidebarMenuItem: typeof incoming.showSidebarMenuItem === 'boolean' ? incoming.showSidebarMenuItem : prevUi.showSidebarMenuItem,
      autoRebuild24h: typeof incoming.autoRebuild24h === 'boolean' ? incoming.autoRebuild24h : prevUi.autoRebuild24h,
      ...(panelTheme === 'native' ? { panelTheme: 'native' } : {}),
      ...(panelView === 'classic' ? { panelView: 'classic' } : {}),
    };
    const sparse = {};
    if (nextUi.showLiveIndicators !== true) sparse.showLiveIndicators = false;
    if (nextUi.showHeaderButton !== true) sparse.showHeaderButton = false;
    if (nextUi.showModelMenuOption !== true) sparse.showModelMenuOption = false;
    if (nextUi.showSidebarMenuItem !== true) sparse.showSidebarMenuItem = false;
    if (nextUi.autoRebuild24h !== true) sparse.autoRebuild24h = false;
    if (panelTheme === 'native') sparse.panelTheme = 'native';
    if (panelView === 'classic') sparse.panelView = 'classic';

    current.version = SOURCES_VERSION;
    if (Object.keys(sparse).length > 0) current.ui = sparse;
    else delete current.ui;
    writeJsonAtomic(path, current);

    const verified = this.readGlobal();
    if (
      verified.ui.showLiveIndicators !== nextUi.showLiveIndicators
      || verified.ui.showHeaderButton !== nextUi.showHeaderButton
      || verified.ui.showModelMenuOption !== nextUi.showModelMenuOption
      || verified.ui.showSidebarMenuItem !== nextUi.showSidebarMenuItem
      || verified.ui.autoRebuild24h !== nextUi.autoRebuild24h
      || (verified.ui.panelTheme ?? 'dsh') !== panelTheme
      || (verified.ui.panelView ?? 'unified') !== panelView
    ) {
      throw new Error(`настройки интерфейса не сохранились в ${path}`);
    }
    return verified;
  }

  writeDefaultMcpMode(rawMode) {
    const path = this.settings.globalFile;
    if (path === undefined) throw new Error(`global switches file is unavailable: no state directory (${this.stateHint()})`);
    const fallback = this.fallbackDefaultMcpMode();
    const mode = normalizeMcpMode(rawMode) ?? fallback;
    const current = readJsonMutableObject(path);
    current.version = SOURCES_VERSION;
    if (mode === fallback) delete current.defaultMcpMode;
    else current.defaultMcpMode = mode;
    writeJsonAtomic(path, current);

    const verified = this.readGlobal();
    if (verified.defaultMcpMode !== mode) {
      throw new Error(`режим MCP по умолчанию не сохранился в ${path}`);
    }
    return verified;
  }

  writeMcpMode(scope, project, setId, rawMode) {
    const normalizedMode = rawMode === 'auto' || rawMode === null || rawMode === undefined
      ? undefined
      : normalizeMcpMode(rawMode);
    if (rawMode !== 'auto' && rawMode !== null && rawMode !== undefined && normalizedMode === undefined) {
      throw new Error(`неизвестный режим MCP: ${String(rawMode)}`);
    }

    if (scope === 'global') {
      const path = this.settings.globalFile;
      if (path === undefined) throw new Error(`global switches file is unavailable: no state directory (${this.stateHint()})`);
      const current = readJsonMutableObject(path);
      current.version = SOURCES_VERSION;
      const nextModes = writeModeMap(current.mcpModes, { id: setId, value: normalizedMode });
      if (Object.keys(nextModes).length > 0) current.mcpModes = nextModes;
      else delete current.mcpModes;
      writeJsonAtomic(path, current);

      const verified = this.readGlobal();
      const foundKey = [...verified.mcpModes.keys()].find(k => k.toLowerCase() === String(setId).trim().toLowerCase());
      const storedVal = foundKey === undefined ? undefined : verified.mcpModes.get(foundKey);
      if (storedVal !== normalizedMode) {
        throw new Error(`глобальный режим MCP не сохранился в ${path}`);
      }
      return verified;
    }

    const path = this.manifestPath(project);
    const document = readJsonMutableObject(path);
    document.version = MANIFEST_VERSION;
    if (document.sets === undefined) document.sets = {};
    const nextModes = writeModeMap(document.mcpModes, { id: setId, value: normalizedMode });
    if (Object.keys(nextModes).length > 0) document.mcpModes = nextModes;
    else delete document.mcpModes;
    writeJsonAtomic(path, document);

    const verifiedDoc = readJson(path);
    const parsedModes = modeMap(verifiedDoc?.mcpModes);
    const foundKey = [...parsedModes.keys()].find(k => k.toLowerCase() === String(setId).trim().toLowerCase());
    const storedVal = foundKey === undefined ? undefined : parsedModes.get(foundKey);
    if (storedVal !== normalizedMode) {
      throw new Error(`проектный режим MCP не сохранился в ${path}`);
    }
    return verifiedDoc;
  }

  writeGlobal(kind, id, value) {
    const path = this.settings.globalFile;
    if (path === undefined) throw new Error(`global switches file is unavailable: no state directory (${this.stateHint()})`);
    const current = readJsonMutableObject(path);
    const normalizedVal = value === null || value === undefined ? null : value === true;
    const change = { id, value: normalizedVal };
    current.version = SOURCES_VERSION;
    if (kind === 'skill') current.skills = writeTri(current.skills, change);
    else current.sets = writeTri(current.sets, change);
    writeJsonAtomic(path, current);

    const verified = this.readGlobal();
    const map = kind === 'skill' ? verified.skills : verified.sets;
    const foundKey = [...map.keys()].find(k => k.toLowerCase() === String(id).trim().toLowerCase());
    const storedVal = foundKey === undefined ? null : map.get(foundKey);
    if (storedVal !== normalizedVal) {
      throw new Error(`переключатель не сохранился в ${path}`);
    }
    return verified;
  }

  stampDiscovered(shared) {
    const sources = shared?.sources ?? this.readSources().sources;
    const sourceByPath = shared?.sourceByPath ?? indexSourcesByPath(sources);
    const skills = shared?.skills ?? this.skillInventory(sources);
    const folderStatus = (kind, path) => {
      const row = sourceByPath.get(String(path ?? '').toLowerCase());
      if (row?.newStatus !== undefined) return row.newStatus;
      return KIND_DEFAULT_ON[kind] === true;
    };

    const freshGlobal = this.readGlobal();
    const seenSets = new Set([...freshGlobal.sets.keys()].map(k => k.toLowerCase()));
    const seenSkills = new Set([...freshGlobal.skills.keys()].map(k => k.toLowerCase()));
    let stamped = 0;

    for (const entry of this.catalog) {
      const lower = entry.id.toLowerCase();
      if (seenSets.has(lower)) continue;
      seenSets.add(lower);
      const status = entry.selfDisabled === true ? false : folderStatus('set', entry.store);
      freshGlobal.sets.set(entry.id, status);
      shared?.global?.sets?.set?.(entry.id, status);
      stamped += 1;
    }

    for (const row of skills) {
      const lower = row.name.toLowerCase();
      if (row.problem !== undefined || seenSkills.has(lower)) continue;
      seenSkills.add(lower);
      const status = folderStatus('skill', row.root);
      freshGlobal.skills.set(row.name, status);
      shared?.global?.skills?.set?.(row.name, status);
      stamped += 1;
    }

    if (stamped === 0) return 0;
    const path = this.settings.globalFile;
    if (path === undefined) return 0;
    const current = readJsonMutableObject(path);
    current.version = SOURCES_VERSION;
    current.sets = Object.fromEntries(freshGlobal.sets);
    current.skills = Object.fromEntries(freshGlobal.skills);
    writeJsonAtomic(path, current);
    return stamped;
  }

  readSources() {
    const path = this.settings.sourcesFile;
    const seed = () => sourceRows(this.settings.storeDirs.map(dir => ({ path: dir, kind: 'store' })));
    if (path === undefined || !existsSync(path)) {
      return { path, sources: seed(), exists: false, error: undefined };
    }
    const document = readJson(path);
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      return { path, sources: seed(), exists: true, error: `${path}: файл не является JSON-объектом` };
    }
    return { path, sources: sourceRows(document.sources), exists: true, error: undefined };
  }

  writeSources(next) {
    const path = this.settings.sourcesFile;
    if (path === undefined) throw new Error(`sources file is unavailable: no state directory (${this.stateHint()})`);
    const current = readJsonMutableObject(path);
    current.version = SOURCES_VERSION;
    current.sources = sourceDocument(next);
    writeJsonAtomic(path, current);
    return this.readSources();
  }

  storeRoots(sourcesList) {
    return (sourcesList ?? this.readSources().sources).filter(row => row.kind === 'store').map(row => row.path);
  }

  skillRoots(sourcesList) {
    return (sourcesList ?? this.readSources().sources).filter(row => row.kind === 'skills').map(row => row.path);
  }

  skillInventory(sourcesList, visitedSkillKeys) {
    const rows = [];
    const seen = new Set();
    for (const root of this.skillRoots(sourcesList)) {
      for (const entry of readSkillRoot(root, this.skillCache, visitedSkillKeys).entries) {
        const name = typeof entry.name === 'string' ? entry.name : '';
        const key = name.toLowerCase();
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        rows.push({ name, root, problem: entry.problem, note: entry.note, entry });
      }
    }
    rows.sort((left, right) => left.name.localeCompare(right.name) || left.root.localeCompare(right.root));
    return rows;
  }

  refreshCatalog(sourcesList, visitedSkillKeys) {
    this.catalog = scanStoreCatalog(this.storeRoots(sourcesList), this.skillCache, visitedSkillKeys);
    return this.catalog;
  }

  setById(id) {
    if (typeof id !== 'string' || !id.trim()) return undefined;
    const wanted = id.trim().toLowerCase();
    return this.catalog.find(entry => entry.id.toLowerCase() === wanted);
  }

  canonicalCached(path) {
    const key = String(path);
    const cached = this.canonicalCache.get(key);
    if (cached !== undefined) return cached;
    const resolved = canonical(key);
    setBoundedMap(this.canonicalCache, key, resolved, 256);
    return resolved;
  }

  workspaceEntries() {
    const registry = getService(this.ctx, 'workspaceRegistry');
    let list = [];
    try {
      list = registry?.list?.() ?? [];
    } catch {
      list = [];
    }
    const out = [];
    for (const workspace of list) {
      if (typeof workspace?.path !== 'string' || !workspace.path.trim()) continue;
      const rawPath = workspace.path.trim();
      out.push({ rawPath, canonicalPath: this.canonicalCached(rawPath) });
    }
    return out;
  }

  workspacePaths() {
    const seen = new Set();
    const out = [];
    for (const entry of this.workspaceEntries()) {
      const k = entry.canonicalPath.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(entry.canonicalPath);
    }
    return out;
  }

  resolveProject(cwd) {
    const start = this.canonicalCached(cwd);
    let best;
    for (const workspace of this.workspacePaths()) {
      if (!isInside(start, workspace)) continue;
      if (best === undefined || workspace.length > best.length) best = workspace;
    }
    if (best !== undefined) return best;
    const chain = ancestors(start);
    for (const candidate of chain) {
      if (existsSync(join(candidate, this.settings.manifestName))) return candidate;
    }
    for (const candidate of chain) {
      if (existsSync(join(candidate, '.git'))) return candidate;
    }
    return start;
  }

  manifestPath(project) {
    return join(project, this.settings.manifestName);
  }

  prepareManifestContext(sourcesDoc, globalDoc, skillsList) {
    const sourcesData = sourcesDoc ?? this.readSources();
    const sources = sourcesData.sources;
    const sourceByPath = indexSourcesByPath(sources);
    const global = globalDoc ?? this.readGlobal();
    const skills = skillsList ?? this.skillInventory(sources);
    const catalogIds = new Set(this.catalog.map(entry => entry.id.toLowerCase()));
    const catalogNames = this.catalog.map(entry => entry.id);
    const baseFor = (kind, folder, selfDisabled) => {
      if (selfDisabled === true) return { value: false, source: 'file', fileDisabled: true };
      const row = sourceByPath.get(String(folder ?? '').toLowerCase());
      if (row?.newStatus !== undefined) return { value: row.newStatus, source: 'folder' };
      return { value: KIND_DEFAULT_ON[kind] === true, source: 'kind' };
    };
    const setBases = new Map();
    for (const entry of this.catalog) {
      setBases.set(entry.id.toLowerCase(), baseFor('set', entry.store, entry.selfDisabled));
    }
    const skillBases = new Map();
    const defaultNames = [];
    const knownSkills = new Set();
    for (const row of skills) {
      knownSkills.add(row.name.toLowerCase());
      if (row.problem !== undefined) continue;
      defaultNames.push(row.name);
      skillBases.set(row.name.toLowerCase(), baseFor('skill', row.root, undefined));
    }
    return {
      sourcesData,
      sources,
      sourceByPath,
      global,
      skills,
      catalogIds,
      catalogNames,
      setBases,
      skillBases,
      defaultNames,
      knownSkills,
    };
  }

  readManifest(project, inventory, shared) {
    const path = this.manifestPath(project);
    const context = shared ?? this.prepareManifestContext(undefined, undefined, inventory);
    const global = context.global;
    const exists = existsSync(path);
    let document = {};
    let error;
    if (exists) {
      const parsed = readJson(path);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) error = 'manifest is not a JSON object';
      else document = parsed;
    }
    const overrides = triMap(document.sets);
    const skillOverrides = triMap(document.skills);
    const projectMcpModes = modeMap(document.mcpModes);
    const liveGlobalSets = new Map();
    for (const [k, v] of global.sets) {
      if (context.catalogIds.has(k.toLowerCase())) liveGlobalSets.set(k, v);
    }
    const liveGlobalSkills = new Map();
    for (const [k, v] of global.skills) {
      if (context.knownSkills.has(k.toLowerCase())) liveGlobalSkills.set(k, v);
    }
    const liveGlobalMcpModes = new Map();
    for (const [k, v] of global.mcpModes ?? []) {
      if (context.catalogIds.has(k.toLowerCase())) liveGlobalMcpModes.set(k, v);
    }
    const view = {
      set: buildSwitchView({
        project: overrides,
        global: liveGlobalSets,
        bases: context.setBases,
        kindDefault: KIND_DEFAULT_ON.set,
        names: context.catalogNames,
      }),
      skill: buildSwitchView({
        project: skillOverrides,
        global: liveGlobalSkills,
        bases: context.skillBases,
        kindDefault: KIND_DEFAULT_ON.skill,
        names: context.defaultNames,
      }),
      mcpMode: buildMcpModeView({
        projectModes: projectMcpModes,
        globalModes: liveGlobalMcpModes,
        defaultMode: global.defaultMcpMode,
        sets: this.catalog,
      }),
    };
    const ids = Object.entries(view.set).filter(([, item]) => item.effective).map(([key]) => key);
    const skillNames = Object.entries(view.skill).filter(([, item]) => item.effective).map(([key]) => key);
    const unknown = ids.filter(id => !context.catalogIds.has(id.toLowerCase()));
    const unknownSkills = skillNames.filter(name => !context.knownSkills.has(name.toLowerCase()));
    return {
      ids,
      skillNames,
      overrides,
      skillOverrides,
      projectMcpModes,
      setView: view.set,
      skillView: view.skill,
      mcpModeView: view.mcpMode,
      exists,
      unknown,
      unknownSkills,
      path,
      ...(error === undefined ? {} : { error }),
    };
  }

  writeManifest(project, kind, id, value) {
    const path = this.manifestPath(project);
    const document = readJsonMutableObject(path);
    const normalizedVal = value === null || value === undefined ? null : value === true;
    document.version = MANIFEST_VERSION;
    document.sets = writeTri(document.sets, kind === 'set' ? { id, value: normalizedVal } : undefined);
    if (kind === 'skill' || document.skills !== undefined) {
      document.skills = writeTri(document.skills, kind === 'skill' ? { id, value: normalizedVal } : undefined);
    }
    writeJsonAtomic(path, document);

    const verifiedDoc = readJson(path);
    const section = kind === 'skill' ? triMap(verifiedDoc?.skills) : triMap(verifiedDoc?.sets);
    const foundKey = [...section.keys()].find(k => k.toLowerCase() === String(id).trim().toLowerCase());
    const storedVal = foundKey === undefined ? null : section.get(foundKey);
    if (storedVal !== normalizedVal) {
      throw new Error(`переключатель проекта не сохранился в ${path}`);
    }
  }

  queueSync(sessionId, job) {
    const previous = this.chains.get(sessionId) ?? Promise.resolve();
    const next = previous.then(job, job);
    const tail = next.catch(() => undefined).finally(() => {
      if (this.chains.get(sessionId) === tail && !this.agents.has(sessionId)) {
        this.chains.delete(sessionId);
      }
    });
    this.chains.set(sessionId, tail);
    return next;
  }

  onAgentCreated(payload) {
    const agent = payload?.agent;
    if (agent === undefined) return undefined;
    return this.queueSync(agent.session.id, () => this.syncAgent(agent).catch(error => {
      this.ctx.logger?.warn?.(`project-sets: mount failed for ${agent.session.id}: ${messageOf(error)}`);
    }));
  }

  agentDirectory(agent) {
    const header = agent.session?.header ?? agent.session;
    const anchored = header?.cwd ?? header?.directory;
    if (typeof anchored === 'string' && anchored.trim()) return anchored;
    const service = getService(this.ctx, 'workingDirectory');
    try {
      const directory = service?.get?.(agent.session);
      if (typeof directory === 'string' && directory) return directory;
    } catch {}
    return process.cwd();
  }

  async syncAgent(agent, options = {}, shared) {
    const sessionId = agent.session.id;
    const project = this.resolveProject(this.agentDirectory(agent));
    let state = this.agents.get(sessionId);
    if (state === undefined || state.project !== project) {
      if (state !== undefined) await this.unmountAll(state);
      state = {
        sessionId,
        agent,
        project,
        sets: new Map(),
        router: undefined,
        skillDirs: [],
        unifiedSkills: undefined,
        setSkillNames: [],
        bareSkillNames: [],
        bareErrors: [],
        mcpActivated: this.settings.awaitMcp === true,
        pendingActivation: undefined,
        pendingCompactSync: undefined,
        inPreStep: false,
        compactedDuringPreStep: false,
        preStepWrapped: false,
        hadOwnPreStep: false,
        origPreStep: undefined,
        wrappedPreStep: undefined,
        unmounted: false,
        disposeAgentEffect: undefined,
      };
      if (this.settings.enableMcpRouter === true) {
        state.router = new AgentMcpRouter(this, agent, state);
      }
      this.agents.set(sessionId, state);
      this.wrapAgentPreStep(agent, state);
      try {
        state.disposeAgentEffect = agent.ctx.effect(
          () => () => { void this.releaseAgent(sessionId); },
          'project-sets: agent mounts',
        );
      } catch (error) {
        this.ctx.logger?.warn?.(`project-sets: cannot own ${sessionId}'s mounts: ${messageOf(error)}`);
      }
      if (state.router !== undefined) {
        await state.router.ensureMounted().catch(error => {
          this.ctx.logger?.warn?.(`project-sets: router mount failed for ${sessionId}: ${messageOf(error)}`);
        });
      }
    } else if (state.agent !== agent) {
      this.unwrapAgentPreStep(state);
      state.agent = agent;
      if (state.router !== undefined) state.router.agent = agent;
      state.unmounted = false;
      this.wrapAgentPreStep(agent, state);
    }

    const context = shared ?? this.prepareManifestContext();
    const inventory = context.skills;
    const manifest = this.readManifest(project, inventory, context);
    const enabled = manifest.ids.map(id => this.setById(id)).filter(Boolean);

    for (const [key, mounted] of [...state.sets]) {
      if (enabled.some(entry => entry.id.toLowerCase() === key)) continue;
      await this.unmountSet(mounted);
      state.sets.delete(key);
    }

    const taken = new Set();
    for (const mounted of state.sets.values()) {
      for (const server of mounted.servers) taken.add(server);
    }

    for (const entry of enabled) {
      const key = entry.id.toLowerCase();
      const existing = state.sets.get(key);
      if (existing !== undefined) {
        const changed = options.force === true || setNeedsReconcile(existing, entry);
        if (!changed) continue;
        for (const server of existing.servers) taken.delete(server);
        const mounted = await this.reconcileSet(agent, entry, taken, existing, state);
        for (const server of mounted.servers) taken.add(server);
        state.sets.set(key, mounted);
      } else {
        const mounted = await this.mountSet(agent, entry, taken, state);
        for (const server of mounted.servers) taken.add(server);
        state.sets.set(key, mounted);
      }
    }

    await this.syncUnifiedSkills(agent, state, enabled, manifest, inventory);
    state.router?.refreshBindings();
    return state;
  }

  createManagedBinding(_agent, setId, server, router) {
    if (!router) return this.mcpPool.createBinding(server);
    return this.mcpPool.createBinding(server, {
      isToolNativeEager: (rawName, publicName) => router.shouldExposeToolNatively(setId, server, rawName, publicName),
      shouldExposeResources: binding => router.shouldExposeServerResources(setId, server, binding),
      getPromptInstructions: binding => router.resolveServerPromptInstructions(setId, server, binding),
      onToolsChanged: () => router.syncHeldTools(),
    });
  }

  wrapAgentPreStep(agent, state) {
    if (typeof agent?.preStep !== 'function' || state.preStepWrapped === true) return;
    const hadOwn = Object.prototype.hasOwnProperty.call(agent, 'preStep');
    const orig = agent.preStep;
    const manager = this;
    const wrappedFn = async function (...args) {
      if (state.unmounted) return orig.apply(this, args);

      if (state.pendingCompactSync !== undefined) {
        await state.pendingCompactSync;
      }
      await manager.ensureAgentActiveMounts(agent, state);
      if (state.router?.maybeAutoRebuildAfterIdle?.() === true) {
        await manager.queueSync(state.sessionId, () => manager.syncAgent(agent, { force: true }));
      }
      state.router?.captureBaselineAndLock();

      state.inPreStep = true;
      state.compactedDuringPreStep = false;
      let preResult;
      try {
        preResult = await orig.apply(this, args);
      } finally {
        state.inPreStep = false;
      }

      if (state.compactedDuringPreStep) {
        state.compactedDuringPreStep = false;
        await manager.queueSync(state.sessionId, () => manager.syncAgent(agent, { force: true }));
        state.router?.captureBaselineAndLock();

        const signal = agent?.phase?.abort?.signal;
        if (
          !signal?.aborted
          && preResult?.kind === 'enter'
          && preResult.selection !== undefined
          && typeof agent?.loopCtx?.tools?.resolve === 'function'
          && typeof agent?.loopCtx?.systemPrompt?.assemble === 'function'
        ) {
          let freshToolSet;
          try {
            freshToolSet = await agent.loopCtx.tools.resolve({
              agent,
              modelSelection: preResult.selection,
              signal,
            });
            const freshAssembly = await agent.loopCtx.systemPrompt.assemble({
              agent,
              scope: agent,
              ...(signal !== undefined ? { signal } : {}),
              modelSelection: preResult.selection,
              toolSet: freshToolSet,
            });
            try { preResult.toolSet?.dispose?.(); } catch {}
            preResult.toolSet = freshToolSet;
            preResult.assembly = freshAssembly;
            freshToolSet = undefined;
          } catch (err) {
            if (freshToolSet !== undefined) {
              try { freshToolSet.dispose?.(); } catch {}
            }
            if (signal?.aborted) throw err;
            manager.ctx?.logger?.warn?.(
              `[project-sets] post-compaction assembly refresh skipped for ${state.sessionId}: ${messageOf(err)}`,
            );
          }
          if (state.router !== undefined) {
            const cleanedMessages = Array.isArray(preResult.messages)
              ? preResult.messages.filter(m => m?.source?.kind !== MCP_CATALOG_SOURCE_KIND)
              : [];
            const refreshed = state.router.applyPreStepDecision({
              kind: 'enter',
              messages: cleanedMessages,
            });
            preResult.messages = refreshed.messages;
          }
        }
      }

      return preResult;
    };
    state.hadOwnPreStep = hadOwn;
    state.origPreStep = orig;
    state.wrappedPreStep = wrappedFn;
    state.preStepWrapped = true;
    state.unmounted = false;
    agent.preStep = wrappedFn;
  }

  unwrapAgentPreStep(state) {
    state.unmounted = true;
    if (!state.agent || !state.preStepWrapped) return;
    if (state.agent.preStep === state.wrappedPreStep) {
      if (state.hadOwnPreStep) state.agent.preStep = state.origPreStep;
      else delete state.agent.preStep;
    }
    state.preStepWrapped = false;
    state.wrappedPreStep = undefined;
    state.origPreStep = undefined;
  }

  async ensureAgentActiveMounts(agent, state) {
    let needsWork = false;
    for (const mounted of state.sets.values()) {
      for (const record of mounted.mcp) {
        if (
          record.deferred
          || record.binding === undefined
          || record.binding.fiber === undefined
          || record.binding.entry.status !== 'connected'
        ) {
          needsWork = true;
          break;
        }
      }
      if (needsWork) break;
    }
    if (!needsWork && state.pendingActivation === undefined) {
      state.mcpActivated = true;
      return;
    }

    const abortSignal = agent?.phase?.abort?.signal;
    state.mcpActivated = true;

    if (state.pendingActivation === undefined) {
      const activation = (async () => {
        if (state.router !== undefined && state.router.fiber === undefined) {
          await state.router.ensureMounted().catch(() => undefined);
        }
        const tasks = [];
        for (const mounted of state.sets.values()) {
          for (const record of mounted.mcp) {
            if (record.deferred || record.binding === undefined) {
              record.deferred = false;
              const binding = this.createManagedBinding(agent, mounted.id, record.server, state.router);
              record.binding = binding;
              tasks.push(this.connectBinding(agent, binding, abortSignal));
            } else if (record.binding.fiber === undefined || record.binding.entry.status !== 'connected') {
              tasks.push(this.connectBinding(agent, record.binding, abortSignal));
            }
          }
        }
        if (tasks.length > 0) {
          await settleWithin(Promise.allSettled(tasks), this.settings.mountTimeoutMs, abortSignal);
        }
      })().finally(() => {
        if (state.pendingActivation === activation) state.pendingActivation = undefined;
      });
      state.pendingActivation = activation;
    }

    if (state.pendingActivation !== undefined) {
      await settleWithin(state.pendingActivation, this.settings.mountTimeoutMs, abortSignal);
    }
  }

  async connectBinding(agent, binding, signal) {
    await binding.mountInto(agent);
    if (binding.disposed) return;
    await binding.entry.ensureConnected(this.settings.mountTimeoutMs, signal);
  }

  async mountRules(agent, entry, mounted, state) {
    mounted.rulesSignature = entry.rulesSignature ?? computeRulesSignature(entry.path, entry.rules);
    mounted.renderedRules = [];
    mounted.registeredRuleSectionNames = [];
    mounted.registeredRuleSections = [];
    mounted.hotRules = [];
    if (entry.rules.length === 0) return;
    const sections = [];
    const routerLocked = Boolean(state?.router?.locked);
    for (const file of entry.rules) {
      const rulePath = join(entry.path, 'rules', file);
      const cacheKey = fileCacheKey(rulePath);
      try {
        const stamp = fileStamp(rulePath);
        const cached = stamp !== undefined ? this.ruleCache.get(cacheKey) : undefined;
        let text;
        if (cached !== undefined && cached.stamp === stamp) {
          text = cached.text;
        } else {
          text = stripFrontmatter(readFileSync(rulePath, 'utf8'));
          if (stamp !== undefined) {
            setBoundedMap(this.ruleCache, cacheKey, { stamp, text });
          }
        }
        if (!text) continue;
        const secName = `project-set:${entry.id}:${file}`;
        if (routerLocked) {
          const lockedSec = state.router.lockedRuleSections.get(secName);
          if (lockedSec !== undefined) {
            sections.push({
              name: secName,
              order: lockedSec.order,
              text: lockedSec.text,
              interpolate: false,
            });
            if (lockedSec.text !== text) {
              mounted.hotRules.push({ file, text });
            }
          } else {
            mounted.hotRules.push({ file, text });
          }
        } else {
          sections.push({
            name: secName,
            order: this.settings.rulesSectionOrder,
            text,
            interpolate: false,
          });
        }
        mounted.rules.push(file);
      } catch (error) {
        this.ruleCache.delete(cacheKey);
        mounted.errors.push(`rules/${file}: ${messageOf(error)}`);
      }
    }
    if (sections.length > 0) {
      try {
        mounted.fibers.push(await agent.ctx.plugin(RULES_PLUGIN, { sections }));
        mounted.registeredRuleSections = sections;
        mounted.registeredRuleSectionNames = sections.map(s => s.name);
        mounted.renderedRules = sections.map(s => s.text);
      } catch (error) {
        mounted.rules = [];
        mounted.errors.push(`rules section registration failed: ${messageOf(error)}`);
      }
    }
  }

  async reconcileSet(agent, entry, taken, existing, state) {
    for (const fiber of existing.fibers) {
      try { await fiber?.dispose?.(); } catch {}
    }
    existing.fibers = [];
    existing.rules = [];
    existing.description = entry.description;
    existing.errors = [...entry.problems];
    existing.skillsDir = entry.skillRoot;
    await this.mountRules(agent, entry, existing, state);

    const serverDefs = entry.serverDefs ?? [];
    const previousByName = new Map(existing.mcp.map(rec => [rec.name, rec]));
    const nextMcp = [];
    const nextServers = [];
    const waitTasks = [];
    const warmTasks = [];

    for (const server of serverDefs) {
      if (taken.has(server.name)) {
        existing.errors.push(`MCP "${server.name}" is already provided by another enabled set`);
        continue;
      }
      const prev = previousByName.get(server.name);
      const sameSpec = prev !== undefined
        && prev.poolKey === server.poolKey
        && sameStringArray(prev.server?.disabledTools, server.disabledTools);

      if (sameSpec) {
        previousByName.delete(server.name);
        prev.server = server;
        nextMcp.push(prev);
        nextServers.push(server.name);
        if (!prev.deferred && prev.binding && prev.binding.entry.status === 'error') {
          waitTasks.push(prev.binding.entry.ensureConnected(this.settings.mountTimeoutMs, undefined, { force: true }).catch(() => undefined));
        }
        continue;
      }

      const record = this.attachServerRecord(agent, entry.id, server, state, waitTasks, warmTasks);
      nextMcp.push(record);
      nextServers.push(server.name);
    }

    for (const stale of previousByName.values()) {
      if (stale.binding) await stale.binding.dispose();
    }

    existing.mcp = nextMcp;
    existing.servers = nextServers;

    if (warmTasks.length > 0) {
      await settleWithin(Promise.allSettled(warmTasks), 2000);
    }
    if (this.settings.awaitMcp && waitTasks.length > 0) {
      await settleWithin(Promise.allSettled(waitTasks), this.settings.mountTimeoutMs);
    }
    return existing;
  }

  attachServerRecord(agent, setId, server, state, waitTasks, warmTasks) {
    const existingEntry = this.mcpPool.peek(server.config);
    const alreadyWarm = existingEntry !== undefined && existingEntry.status === 'connected';
    const mountImmediately = alreadyWarm || this.settings.awaitMcp === true || state?.mcpActivated === true;

    if (mountImmediately) {
      const binding = this.createManagedBinding(agent, setId, server, state?.router);
      const record = {
        name: server.name,
        poolKey: server.poolKey,
        server,
        binding,
        deferred: false,
      };
      if (alreadyWarm) {
        const p = binding.mountInto(agent).catch(() => undefined);
        if (warmTasks) warmTasks.push(p);
        if (waitTasks) waitTasks.push(p);
      } else {
        const p = this.connectBinding(agent, binding).catch(() => undefined);
        if (waitTasks) waitTasks.push(p);
      }
      return record;
    }

    return {
      name: server.name,
      poolKey: server.poolKey,
      server,
      binding: undefined,
      deferred: true,
    };
  }

  async mountSet(agent, entry, taken, state) {
    const mounted = {
      id: entry.id,
      title: entry.title,
      description: entry.description,
      path: entry.path,
      rules: [],
      renderedRules: [],
      registeredRuleSections: [],
      registeredRuleSectionNames: [],
      hotRules: [],
      rulesSignature: '',
      skillsDir: entry.skillRoot,
      servers: [],
      fibers: [],
      mcp: [],
      errors: [...entry.problems],
    };

    await this.mountRules(agent, entry, mounted, state);

    const serverDefs = entry.serverDefs ?? [];
    if (serverDefs.length > 0) {
      const waitTasks = [];
      const warmTasks = [];
      for (const server of serverDefs) {
        if (taken.has(server.name)) {
          mounted.errors.push(`MCP "${server.name}" is already provided by another enabled set`);
          continue;
        }
        const record = this.attachServerRecord(agent, entry.id, server, state, waitTasks, warmTasks);
        mounted.mcp.push(record);
        mounted.servers.push(server.name);
      }
      if (warmTasks.length > 0) {
        await settleWithin(Promise.allSettled(warmTasks), 2000);
      }
      if (this.settings.awaitMcp && waitTasks.length > 0) {
        await settleWithin(Promise.allSettled(waitTasks), this.settings.mountTimeoutMs);
      }
    }

    return mounted;
  }

  async unmountSet(mounted) {
    for (const fiber of mounted.fibers) {
      try { await fiber?.dispose?.(); } catch {}
    }
    mounted.fibers = [];
    for (const record of mounted.mcp) {
      if (record.binding !== undefined) {
        await record.binding.dispose();
        record.binding = undefined;
      }
    }
    mounted.mcp = [];
  }

  async syncUnifiedSkills(agent, state, enabledSets, manifest, cachedInventory) {
    const skillDirs = enabledSets.map(entry => entry.skillRoot).filter(Boolean);
    const bareWanted = [...new Set((manifest.skillNames ?? []).map(name => String(name).toLowerCase()))].sort();

    const inventory = new Map();
    for (const row of (cachedInventory ?? this.skillInventory())) {
      if (row.problem === undefined) inventory.set(row.name.toLowerCase(), row);
    }

    const registrations = [];
    const seenNames = new Set();
    const setSkillNames = [];
    const bareSkillNames = [];
    const bareErrors = [];
    const sigParts = [];

    for (const name of bareWanted) {
      const row = inventory.get(name);
      const reg = row === undefined ? undefined : toSkillRegistration(row.entry);
      if (reg === undefined) {
        bareErrors.push(`навык «${name}» не найден среди подключённых папок скиллов`);
        continue;
      }
      const key = reg.name.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      registrations.push(reg);
      bareSkillNames.push(reg.name);
      const stamp = row?.entry?.stamp ?? fileStamp(reg.path) ?? '';
      sigParts.push(`b:${reg.name}:${reg.path}:${stamp}:${reg.invocation.modelInvocable}:${reg.invocation.userInvocable}`);
    }

    for (const entry of enabledSets) {
      for (const item of (entry.skillEntries ?? [])) {
        const reg = toSkillRegistration(item);
        if (reg === undefined) continue;
        const key = reg.name.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);
        registrations.push(reg);
        setSkillNames.push(reg.name);
        const stamp = item.stamp ?? fileStamp(reg.path) ?? '';
        sigParts.push(`s:${reg.name}:${reg.path}:${stamp}:${reg.invocation.modelInvocable}:${reg.invocation.userInvocable}`);
      }
    }

    state.skillDirs = skillDirs;
    state.setSkillNames = setSkillNames;
    state.bareSkillNames = bareSkillNames;
    state.bareErrors = bareErrors;

    const signature = sigParts.join('\u0000');
    if (state.unifiedSkills !== undefined && state.unifiedSkills.signature === signature) return;

    if (state.unifiedSkills !== undefined) {
      await disposeFiber(state.unifiedSkills);
      state.unifiedSkills = undefined;
    }

    if (registrations.length === 0) return;

    const promise = agent.ctx.plugin(SKILLS_PLUGIN, { skills: registrations });
    const record = {
      signature,
      promise,
      fiber: undefined,
      error: undefined,
    };
    promise.then(
      fiber => { record.fiber = fiber; },
      error => {
        record.error = messageOf(error);
        bareErrors.push(`регистрация навыков не удалась: ${record.error}`);
      },
    );
    state.unifiedSkills = record;
    await settleWithin(promise, 2000);
  }

  async unmountAll(state) {
    this.unwrapAgentPreStep(state);
    if (typeof state.disposeAgentEffect === 'function') {
      const disposeEffect = state.disposeAgentEffect;
      state.disposeAgentEffect = undefined;
      try { disposeEffect(); } catch {}
    }

    state.skillDirs = [];
    state.setSkillNames = [];
    state.bareSkillNames = [];
    if (state.unifiedSkills !== undefined) {
      const skillsRec = state.unifiedSkills;
      state.unifiedSkills = undefined;
      await disposeFiber(skillsRec);
    }
    for (const mounted of state.sets.values()) {
      await this.unmountSet(mounted);
    }
    state.sets.clear();
    if (state.router !== undefined) {
      const router = state.router;
      state.router = undefined;
      await router.dispose();
    }
  }

  async releaseAgent(sessionId) {
    const state = this.agents.get(sessionId);
    this.agents.delete(sessionId);
    this.chains.delete(sessionId);
    if (state === undefined) return;
    try {
      await this.unmountAll(state);
    } catch (error) {
      this.ctx.logger?.warn?.(`project-sets: release failed for ${sessionId}: ${messageOf(error)}`);
    }
  }

  async disposeAll() {
    const ids = [...this.agents.keys()];
    await Promise.allSettled(ids.map(sessionId => this.releaseAgent(sessionId)));
    this.chains.clear();
    await this.mcpPool.disposeAll();
  }

  rescan(options = {}) {
    const run = async () => {
      this.canonicalCache.clear();
      const visitedSkillKeys = new Set();
      const sourcesData = this.readSources();
      this.refreshCatalog(sourcesData.sources, visitedSkillKeys);
      const skillsList = this.skillInventory(sourcesData.sources, visitedSkillKeys);

      for (const key of [...this.skillCache.keys()]) {
        if (!visitedSkillKeys.has(key)) this.skillCache.delete(key);
      }
      const validRuleKeys = new Set();
      for (const entry of this.catalog) {
        for (const file of entry.rules) {
          validRuleKeys.add(fileCacheKey(join(entry.path, 'rules', file)));
        }
      }
      for (const key of [...this.ruleCache.keys()]) {
        if (!validRuleKeys.has(key)) this.ruleCache.delete(key);
      }

      const shared = this.prepareManifestContext(sourcesData, undefined, skillsList);
      this.stampDiscovered(shared);
      const agents = liveAgents(this.ctx);
      const live = new Set(agents.map(agent => agent.session.id));
      for (const id of [...this.agents.keys()]) {
        if (!live.has(id)) await this.releaseAgent(id);
      }
      for (const agent of agents) {
        try {
          await this.queueSync(agent.session.id, () => this.syncAgent(agent, options, shared));
        } catch (error) {
          this.ctx.logger?.warn?.(`project-sets: sync failed for ${agent.session.id}: ${messageOf(error)}`);
        }
      }
      return shared;
    };
    const next = this.rescanChain.then(run, run);
    this.rescanChain = next.catch(() => undefined);
    return next;
  }

  injectRoutes() {
    registerProjectSetsRoutes(this);
  }

  stateHint() {
    const state = this.settings.state;
    return `state dir ${state.dir ?? '—'}; checked ${state.tried.join(', ')}`;
  }

  snapshot(sharedContext) {
    return buildSnapshot(this, sharedContext);
  }

  handleState(response) {
    this.send(response, 200, { ok: true, ...this.snapshot() });
  }

  async handleRescan(request, response) {
    try {
      const body = await readRequestBody(request);
      const shared = await this.rescan({ force: body?.force === true });
      this.send(response, 200, { ok: true, ...this.snapshot(shared) });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handleMcpRestart(request, response) {
    try {
      const body = await readRequestBody(request);
      const target = typeof body?.server === 'string' && body.server.trim() ? body.server.trim() : undefined;
      const results = await this.mcpPool.restart(target);
      this.send(response, 200, { ok: true, results, ...this.snapshot() });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handleSetEnabled(request, response) {
    try {
      const body = await readRequestBody(request);
      const scope = body?.scope === 'global' ? 'global' : 'project';
      const project = typeof body.project === 'string' ? body.project.trim() : '';
      const kind = body?.kind === 'skill' ? 'skill' : 'set';
      const raw = kind === 'skill'
        ? (typeof body.skill === 'string' ? body.skill.trim() : '')
        : (typeof body.setId === 'string' ? body.setId.trim() : '');
      if (!raw || (scope === 'project' && !project)) {
        this.send(response, 400, { ok: false, error: 'setId (or skill) is required, and project for the project scope' });
        return;
      }
      let id = raw;
      if (kind === 'set') {
        const known = this.setById(raw);
        if (known === undefined) {
          this.send(response, 404, { ok: false, error: `unknown set: ${raw}` });
          return;
        }
        id = known.id;
      } else {
        const known = this.skillInventory().find(row => row.name.toLowerCase() === raw.toLowerCase());
        if (known === undefined) {
          this.send(response, 404, { ok: false, error: `unknown skill: ${raw}` });
          return;
        }
        id = known.name;
      }
      const value = body?.enabled === null || body?.enabled === undefined ? null : body.enabled === true;
      if (scope === 'global') this.writeGlobal(kind, id, value);
      else this.writeManifest(canonical(project), kind, id, value);
      const shared = await this.rescan();
      this.send(response, 200, { ok: true, ...this.snapshot(shared) });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handleSkillMarks(request, response) {
    return handleSkillMarksMutation(this, request, response);
  }

  async handleSources(request, response) {
    return handleSourcesMutation(this, request, response);
  }

  async handleMcpMode(request, response) {
    try {
      const body = await readRequestBody(request);
      const scope = body?.scope === 'default'
        ? 'default'
        : (body?.scope === 'global' ? 'global' : 'project');

      if (scope === 'default') {
        this.writeDefaultMcpMode(body?.mode);
        const shared = await this.rescan();
        this.send(response, 200, { ok: true, ...this.snapshot(shared) });
        return;
      }

      const rawSetId = typeof body?.setId === 'string' ? body.setId.trim() : '';
      const project = typeof body?.project === 'string' ? body.project.trim() : '';
      if (!rawSetId || (scope === 'project' && !project && body?.writeFile !== true)) {
        this.send(response, 400, { ok: false, error: 'setId is required (and project for project scope)' });
        return;
      }
      const known = this.setById(rawSetId);
      if (known === undefined) {
        this.send(response, 404, { ok: false, error: `unknown set: ${rawSetId}` });
        return;
      }

      let fileResult;
      if (body?.writeFile === true) {
        fileResult = writeSetMcpConfigMode(known.path, known.mcpConfigFile, body?.mode);
      } else if (scope === 'global') {
        this.writeMcpMode('global', null, known.id, body?.mode);
      } else {
        this.writeMcpMode('project', canonical(project), known.id, body?.mode);
      }

      const shared = await this.rescan();
      this.send(response, 200, {
        ok: true,
        ...(fileResult === undefined ? {} : { fileResult }),
        ...this.snapshot(shared),
      });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handleRebuildCache(request, response) {
    try {
      const body = await readRequestBody(request);
      const wantedSid = typeof body?.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : '';
      const wantedProject = typeof body?.project === 'string' && body.project.trim()
        ? this.canonicalCached(body.project.trim())
        : '';

      const targets = [];
      for (const state of this.agents.values()) {
        if (wantedSid) {
          if (state.sessionId === wantedSid) targets.push(state);
        } else if (wantedProject) {
          if (state.project.toLowerCase() === wantedProject.toLowerCase()) targets.push(state);
        } else {
          targets.push(state);
        }
      }

      let rebuiltCount = 0;
      for (const state of targets) {
        if (!state.router || state.unmounted) continue;
        state.router.unlockForRebuild('manual');
        await this.queueSync(state.sessionId, () => this.syncAgent(state.agent, { force: true }));
        rebuiltCount += 1;
      }

      this.send(response, 200, { ok: true, rebuiltCount, ...this.snapshot() });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handleChatTools(request, response) {
    try {
      const parsedUrl = new URL(request?.url ?? '/api/project-sets/chat-tools', 'http://localhost');
      const sessionId = parsedUrl.searchParams.get('sessionId') ?? '';
      const project = parsedUrl.searchParams.get('project') ?? '';
      const probe = parsedUrl.searchParams.get('probe') === '1';
      const inspection = await inspectChatTools(this, { sessionId, project, probe });
      this.send(response, 200, { ok: true, ...inspection });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  handleBadge(request, response) {
    try {
      const parsedUrl = new URL(request?.url ?? '/api/project-sets/badge', 'http://localhost');
      const sessionId = parsedUrl.searchParams.get('sessionId') ?? '';
      const badge = inspectChatBadge(this, sessionId);
      this.send(response, 200, { ok: true, ...badge });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handleUiPrefs(request, response) {
    try {
      const body = await readRequestBody(request);
      const verified = this.writeUiPrefs(body);
      this.send(response, 200, { ok: true, ui: verified.ui, ...this.snapshot() });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handleCreateMcpSet(request, response) {
    try {
      const body = await readRequestBody(request);
      const stores = this.readSources().sources
        .filter(row => row.kind === 'store')
        .map(row => this.canonicalCached(row.path));
      if (stores.length === 0) {
        this.send(response, 400, { ok: false, error: 'Не подключена ни одна папка-хранилище типа «плагины»' });
        return;
      }

      const rawStore = typeof body?.storeDir === 'string' && body.storeDir.trim()
        ? this.canonicalCached(body.storeDir.trim())
        : stores[0];
      const matchedStore = stores.find(s => s.toLowerCase() === rawStore.toLowerCase());
      if (matchedStore === undefined) {
        this.send(response, 400, { ok: false, error: `Указанная папка не входит в подключённые хранилища плагинов: ${rawStore}` });
        return;
      }

      const wantedId = typeof body?.setId === 'string' ? body.setId.trim() : '';
      if (wantedId && this.setById(wantedId) !== undefined) {
        this.send(response, 409, { ok: false, error: `Набор с ID «${wantedId}» уже загружен из другого хранилища` });
        return;
      }

      const created = createMcpSetFiles({
        storeDir: matchedStore,
        setId: body?.setId,
        description: body?.description,
        serverName: body?.serverName,
        transport: body?.transport,
        url: body?.url,
        headers: body?.headers,
        command: body?.command,
        args: body?.args,
        env: body?.env,
        cwd: body?.cwd,
        mode: body?.mode,
      });

      const activation = body?.activation === 'global' || body?.activation === 'project' || body?.activation === 'none'
        ? body.activation
        : (typeof body?.project === 'string' && body.project.trim() ? 'project' : 'global');
      const projectPath = typeof body?.project === 'string' ? body.project.trim() : '';

      if (activation === 'global') {
        this.writeGlobal('set', created.setId, true);
      } else if (activation === 'project') {
        if (!projectPath) {
          this.send(response, 400, { ok: false, error: 'Не выбран проект для включения набора на уровне проекта' });
          return;
        }
        this.writeGlobal('set', created.setId, false);
        this.writeManifest(canonical(projectPath), 'set', created.setId, true);
      } else {
        this.writeGlobal('set', created.setId, false);
      }

      const shared = await this.rescan();
      this.send(response, 200, { ok: true, created, ...this.snapshot(shared) });
    } catch (error) {
      this.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
    }
  }

  async handlePick(response) {
    const { status, payload } = await runFolderPicker(this.settings.allowFolderPicker);
    this.send(response, status, payload);
  }

  send(response, status, payload) {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify(payload));
  }
}

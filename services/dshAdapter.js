'use strict';

/**
 * dshAdapter.js — DeepSeek Harness (`@local/dsh-project-sets` & `@local/dsh-agents-rules`)
 * Profile Scanner & Mutator for AI Skill & Plugin Manager Desktop.
 *
 * Uses `@local/ai-artifact-core` (`./shared-core/index.cjs`) so 3-tier resolution
 * (`project -> global -> base`), `SKILL.md` validation, and MCP exposure modes
 * (`lazy` / `brief` / `eager`) match the live DSH runtime 1:1 with zero drift.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const fsUtils = require('./fsUtils');
const scanners = require('./scanners');
const sharedCore = require('./shared-core/index.cjs');

const SOURCES_VERSION = 1;
const MANIFEST_VERSION = 2;

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return undefined;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (_) {
    return undefined;
  }
}

function readJsonMutable(filePath) {
  const doc = readJsonSafe(filePath);
  return doc && typeof doc === 'object' && !Array.isArray(doc) ? { ...doc } : {};
}

function looksLikeDshProfileDir(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  if (fs.existsSync(path.join(dir, 'cordis.yml'))) return true;
  if (fs.existsSync(path.join(dir, 'project-sets'))) return true;
  const pkg = readJsonSafe(path.join(dir, 'package.json'));
  return Boolean(pkg && typeof pkg === 'object' && pkg.dsh && pkg.dsh.profile);
}

/**
 * Resolve DSH home, active profile directory (default `web`), and `project-sets` state files.
 * Accepts optional `explicitPaths` from the live DSH Host (`manager.settings`).
 */
function resolveDshStatePaths(explicitPaths = null) {
  if (explicitPaths && typeof explicitPaths === 'object' && (explicitPaths.sourcesFile || explicitPaths.globalFile || explicitPaths.stateDir)) {
    const fallbackHome = path.join(os.homedir(), '.dsh');
    const stateDir = explicitPaths.stateDir
      || (explicitPaths.sourcesFile ? path.dirname(explicitPaths.sourcesFile) : '')
      || (explicitPaths.globalFile ? path.dirname(explicitPaths.globalFile) : path.join(fallbackHome, 'profiles', 'web', 'project-sets'));
    const profileDir = explicitPaths.profileDir || path.dirname(stateDir);
    const dshHome = explicitPaths.dshHome || fallbackHome;
    return {
      dshHome,
      profileDir,
      stateDir,
      sourcesFile: explicitPaths.sourcesFile || path.join(stateDir, 'sources.json'),
      globalFile: explicitPaths.globalFile || path.join(stateDir, 'global.json'),
    };
  }

  const envHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : '';
  const defaultHome = path.join(os.homedir(), '.dsh');
  const dshHome = envHome && fs.existsSync(envHome) ? envHome : defaultHome;

  let profileDir = null;
  const directProfile = typeof process.env.DSH_PROFILE_DIR === 'string' && process.env.DSH_PROFILE_DIR.trim()
    ? process.env.DSH_PROFILE_DIR.trim()
    : '';
  if (directProfile && looksLikeDshProfileDir(directProfile)) {
    profileDir = path.resolve(directProfile);
  } else {
    const profilesRoot = path.join(dshHome, 'profiles');
    const preferredName = (process.env.DSH_PROFILE || 'web').trim();
    const preferredCandidate = path.join(profilesRoot, preferredName);
    if (looksLikeDshProfileDir(preferredCandidate)) {
      profileDir = preferredCandidate;
    } else if (fs.existsSync(profilesRoot)) {
      try {
        const entries = fs.readdirSync(profilesRoot, { withFileTypes: true });
        for (const ent of entries) {
          if ((ent.isDirectory() || ent.isSymbolicLink()) && !ent.name.startsWith('.')) {
            const cand = path.join(profilesRoot, ent.name);
            if (looksLikeDshProfileDir(cand)) {
              profileDir = cand;
              break;
            }
          }
        }
      } catch (_) {}
    }
    if (!profileDir) {
      profileDir = preferredCandidate;
    }
  }

  const stateDir = path.join(profileDir, 'project-sets');
  return {
    dshHome,
    profileDir,
    stateDir,
    sourcesFile: path.join(stateDir, 'sources.json'),
    globalFile: path.join(stateDir, 'global.json'),
  };
}

function getProjectManifestPath(wsRoot) {
  return path.join(wsRoot, '.dsh', 'sets.json');
}

function readSetMcpDetails(setDir) {
  const candidates = ['mcp_config.json', '.mcp.json', 'mcp.json'];
  let mcpConfigFile = null;
  let rawServers = null;

  for (const name of candidates) {
    const p = path.join(setDir, name);
    if (!fs.existsSync(p)) continue;
    mcpConfigFile = name;
    const doc = readJsonSafe(p);
    if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
      rawServers = doc.mcpServers || doc.servers || {};
    }
    break;
  }

  if (!rawServers) {
    const manifestCandidates = [
      'plugin.json',
      path.join('.claude-plugin', 'plugin.json'),
      path.join('.cursor-plugin', 'plugin.json'),
      'gemini-extension.json',
    ];
    for (const rel of manifestCandidates) {
      const p = path.join(setDir, rel);
      if (!fs.existsSync(p)) continue;
      const doc = readJsonSafe(p);
      if (!doc || typeof doc !== 'object' || doc.mcpServers === undefined) continue;
      if (typeof doc.mcpServers === 'string' && doc.mcpServers.trim()) {
        const ref = path.resolve(setDir, doc.mcpServers.trim());
        if (fsUtils.isSameOrSubpathOf(ref, setDir) && fs.existsSync(ref)) {
          const refDoc = readJsonSafe(ref);
          if (refDoc && typeof refDoc === 'object') {
            rawServers = refDoc.mcpServers || refDoc.servers || {};
            mcpConfigFile = path.relative(setDir, ref);
          }
        }
      } else if (doc.mcpServers && typeof doc.mcpServers === 'object') {
        rawServers = doc.mcpServers;
        mcpConfigFile = rel;
      }
      break;
    }
  }

  const serverDefs = [];
  if (rawServers && typeof rawServers === 'object' && !Array.isArray(rawServers)) {
    for (const [key, val] of Object.entries(rawServers)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      if (val.enabled === false) continue;
      const forceAllToolsEager = val.force_all_tools_eager === true || val.forceAllToolsEager === true;
      const declaredMode = sharedCore.normalizeMcpMode(val.mode || val.loadingMode);
      const eagerTools = [];
      const lazyTools = [];
      if (val.tools && typeof val.tools === 'object' && !Array.isArray(val.tools)) {
        for (const [tName, tCfg] of Object.entries(val.tools)) {
          if (!tName.trim() || !tCfg || typeof tCfg !== 'object') continue;
          if (tCfg.eager === true) eagerTools.push(tName.trim());
          else if (tCfg.eager === false) lazyTools.push(tName.trim());
        }
      }
      serverDefs.push({
        name: key,
        rawConfig: val,
        forceAllToolsEager,
        declaredMode,
        eagerTools,
        lazyTools,
      });
    }
  }

  return {
    mcpConfigFile,
    canWriteMcpFile: Boolean(mcpConfigFile && sharedCore.DEDICATED_MCP_FILES.has(mcpConfigFile)),
    serverDefs,
    servers: serverDefs.map((s) => s.name),
    mcpConfigMode: sharedCore.summarizeSetConfigMcpMode(serverDefs),
  };
}

function scanDshRules(dshHome, validRoots, plugins) {
  const rules = [];
  const seenPaths = new Set();

  const pushRuleFile = (filePath, scopeType, parentName, parentEnabled, pluginId = null) => {
    if (!filePath || !fs.existsSync(filePath)) return;
    const norm = path.normalize(filePath).toLowerCase();
    if (seenPaths.has(norm)) return;
    seenPaths.add(norm);

    let raw = '';
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (_) {
      return;
    }
    const byteSize = Buffer.byteLength(raw, 'utf8');
    const isEmpty = raw.trim().length === 0;
    const fm = sharedCore.parseFrontmatter(raw);
    const fileName = path.basename(filePath);
    const isAgentsMd = fileName.toLowerCase() === 'agents.md';

    let trigger = 'always_on';
    if (!isAgentsMd && fm && typeof fm.trigger === 'string' && fm.trigger.trim()) {
      trigger = fm.trigger.trim().toLowerCase();
    }
    const body = sharedCore.stripFrontmatter(raw);
    const firstHeading = /^#{1,6}\s+(.+)$/m.exec(body);
    const displayName = (fm && fm.name) || (firstHeading ? firstHeading[1].trim() : fileName);
    const description = (fm && fm.description) || body.split(/\r?\n\r?\n/)[0] || '';

    const isNonAlwaysSkipped = !isAgentsMd && scopeType !== 'plugin' && trigger !== 'always_on';
    const isEnabled = !isEmpty && !isNonAlwaysSkipped && parentEnabled !== false;

    rules.push({
      id: `dsh-rule-${Buffer.from(norm).toString('base64url').slice(0, 22)}`,
      name: fileName,
      displayName,
      description: String(description).replace(/\s+/g, ' ').trim().slice(0, 260),
      physicalPath: filePath,
      byteSize,
      effectiveBytes: Buffer.byteLength(body, 'utf8'),
      isEmpty,
      activationMode: trigger,
      isSkippedByEngine: isNonAlwaysSkipped,
      dshSkippedNonAlways: isNonAlwaysSkipped,
      engineErrorText: isNonAlwaysSkipped
        ? 'В DSH (@local/dsh-agents-rules) загружаются только правила с trigger: always_on'
        : null,
      isGlobal: scopeType === 'global',
      isWorkspace: scopeType === 'workspace',
      isLocal: scopeType === 'workspace',
      isPlugin: scopeType === 'plugin',
      isProtected: isAgentsMd && scopeType === 'global',
      scopeActive: parentEnabled !== false,
      isEnabled,
      workspaceName: scopeType === 'workspace' ? parentName : '',
      pluginId: pluginId || null,
      pluginName: scopeType === 'plugin' ? parentName : null,
      sourceLabel: scopeType === 'global' ? '$DSH_HOME' : parentName,
    });
  };

  // 1. Workspace AGENTS.md & .agents/rules/*.md
  for (const wsRoot of validRoots) {
    const wsName = path.basename(wsRoot);
    pushRuleFile(path.join(wsRoot, 'AGENTS.md'), 'workspace', wsName, true);
    const wsRulesDir = path.join(wsRoot, '.agents', 'rules');
    if (fs.existsSync(wsRulesDir)) {
      const mdFiles = fsUtils.getMarkdownFilesRecursive(wsRulesDir);
      for (const f of mdFiles) {
        const filePath = typeof f === 'string' ? f : f.fullPath;
        pushRuleFile(filePath, 'workspace', wsName, true);
      }
    }
  }

  // 2. Global $DSH_HOME/AGENTS.md
  pushRuleFile(path.join(dshHome, 'AGENTS.md'), 'global', '$DSH_HOME', true);

  // 3. Set rules (<setDir>/rules/*.md)
  for (const p of plugins) {
    const rulesDir = path.join(p.physicalPath, 'rules');
    if (!fs.existsSync(rulesDir)) continue;
    try {
      const entries = fs.readdirSync(rulesDir, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
          pushRuleFile(path.join(rulesDir, ent.name), 'plugin', p.displayName || p.name, p.isEnabled, p.id);
        }
      }
    } catch (_) {}
  }

  return rules;
}

function scanDshMcpServers(plugins, livePool = []) {
  const poolByName = new Map();
  if (Array.isArray(livePool)) {
    for (const entry of livePool) {
      if (entry && entry.name) poolByName.set(String(entry.name).toLowerCase(), entry);
    }
  }
  const list = [];
  for (const p of plugins) {
    const defs = p._dshServerDefs || [];
    const modeInfo = p.dshMcpModeView || {};
    const mcpFile = path.join(p.physicalPath, p.mcpConfigFile || 'mcp_config.json');
    for (const srv of defs) {
      const raw = srv.rawConfig || {};
      const url = raw.url || raw.serverUrl || raw.httpUrl || '';
      const cmd = raw.command || '';
      const args = Array.isArray(raw.args) ? raw.args.join(' ') : (raw.args || '');
      const poolRow = poolByName.get(String(srv.name).toLowerCase()) || null;
      list.push({
        id: `dsh-mcp-${p.id}-${srv.name}`,
        name: srv.name,
        displayName: srv.name,
        command: url ? `HTTP: ${url}` : `${cmd} ${args}`.trim(),
        transport: url ? 'streamable-http' : 'stdio',
        physicalPath: mcpFile,
        isPlugin: true,
        pluginId: p.id,
        pluginName: p.displayName || p.name,
        enabled: true,
        isEnabled: Boolean(p.isEnabled),
        dshEffectiveMode: modeInfo.effective || 'brief',
        dshPoolStatus: poolRow ? poolRow.status : null,
        dshToolCount: poolRow ? (poolRow.toolCount || 0) : 0,
        dshConsumers: poolRow ? (poolRow.consumers || 0) : 0,
        dshPoolError: poolRow ? (poolRow.error || null) : null,
        dshPoolKey: poolRow ? (poolRow.key || srv.name) : srv.name,
      });
    }
  }
  return list;
}

/**
 * Full snapshot builder for `runtimeTarget === 'dsh'` in Desktop Manager and live DSH Host.
 */
function collectDshData(workspaceRoots = [], extraPayload = {}, explicitPaths = null) {
  const paths = resolveDshStatePaths(explicitPaths);
  const workspaceFolders = (workspaceRoots || [])
    .map((r) => {
      let fsPath = typeof r === 'string' ? r : (r.fsPath || (r.uri ? r.uri.fsPath : ''));
      if (fsPath && !path.isAbsolute(fsPath)) fsPath = path.resolve(fsPath);
      const name = typeof r === 'string' ? (path.basename(fsPath) || fsPath) : (r.name || path.basename(fsPath));
      return { name, fsPath };
    })
    .filter((w) => w.fsPath && w.fsPath !== '.' && w.fsPath !== '..' && fs.existsSync(w.fsPath));

  const validRoots = workspaceFolders.map((w) => w.fsPath);
  const primaryProject = validRoots[0] || null;

  const sourcesDoc = readJsonSafe(paths.sourcesFile);
  const sources = sharedCore.sourceRows(sourcesDoc && sourcesDoc.sources);

  const globalDoc = readJsonSafe(paths.globalFile) || {};
  const globalSets = sharedCore.triMap(globalDoc.sets);
  const globalSkills = sharedCore.triMap(globalDoc.skills);
  const globalMcpModes = sharedCore.modeMap(globalDoc.mcpModes);
  const defaultMcpMode = sharedCore.normalizeMcpMode(globalDoc.defaultMcpMode) || sharedCore.DEFAULT_GLOBAL_MCP_MODE;

  let projectSets = new Map();
  let projectSkills = new Map();
  let projectMcpModes = new Map();
  if (primaryProject) {
    const projDoc = readJsonSafe(getProjectManifestPath(primaryProject)) || {};
    projectSets = sharedCore.triMap(projDoc.sets);
    projectSkills = sharedCore.triMap(projDoc.skills);
    projectMcpModes = sharedCore.modeMap(projDoc.mcpModes);
  }

  // 1. Scan Sets (Plugins) from `kind === 'store'` sources
  const rawSets = [];
  const setBases = new Map();
  const seenSetIds = new Set();

  for (const src of sources) {
    if (src.kind !== 'store' || !fs.existsSync(src.path)) continue;
    const storeLabel = path.basename(src.path) || src.path;
    let entries = [];
    try {
      entries = fs.readdirSync(src.path, { withFileTypes: true });
    } catch (_) {}

    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
      const lowerId = ent.name.toLowerCase();
      if (seenSetIds.has(lowerId)) continue;
      seenSetIds.add(lowerId);

      const setDir = path.join(src.path, ent.name);
      const pInfo = fsUtils.readPluginInfo(setDir);
      const mcpInfo = readSetMcpDetails(setDir);
      const selfDisabled = pInfo.disabled === true;

      setBases.set(lowerId, {
        value: selfDisabled ? false : src.effectiveNewStatus,
        source: selfDisabled ? 'file' : (src.newStatus !== undefined ? 'folder' : 'kind'),
        ...(selfDisabled ? { fileDisabled: true } : {}),
      });

      rawSets.push({
        ...pInfo,
        id: ent.name,
        rawId: ent.name,
        physicalPath: setDir,
        source: 'configured',
        sourceLabel: storeLabel,
        storeDir: src.path,
        hasMcp: mcpInfo.servers.length > 0 || Boolean(pInfo.hasMcp),
        servers: mcpInfo.servers,
        serverDefs: mcpInfo.serverDefs,
        _dshServerDefs: mcpInfo.serverDefs,
        mcpConfigFile: mcpInfo.mcpConfigFile,
        canWriteMcpFile: mcpInfo.canWriteMcpFile,
        mcpConfigMode: mcpInfo.mcpConfigMode,
      });
    }
  }

  const catalogIds = new Set(rawSets.map((s) => s.id.toLowerCase()));
  const liveGlobalSets = new Map();
  for (const [k, v] of globalSets) {
    if (catalogIds.has(k.toLowerCase())) liveGlobalSets.set(k, v);
  }
  const liveGlobalMcpModes = new Map();
  for (const [k, v] of globalMcpModes) {
    if (catalogIds.has(k.toLowerCase())) liveGlobalMcpModes.set(k, v);
  }

  const setView = sharedCore.buildSwitchView({
    project: primaryProject ? projectSets : new Map(),
    global: liveGlobalSets,
    bases: setBases,
    kindDefault: sharedCore.KIND_DEFAULT_ON.set,
    names: rawSets.map((s) => s.id),
  });

  const mcpModeView = sharedCore.buildMcpModeView({
    projectModes: primaryProject ? projectMcpModes : new Map(),
    globalModes: liveGlobalMcpModes,
    defaultMode: defaultMcpMode,
    sets: rawSets,
  });

  const plugins = rawSets.map((p) => {
    const key = p.id.toLowerCase();
    const sw = setView[key] || { globalOn: false, effective: false, project: undefined };
    const projOverride = sw.project === true ? 'enabled' : (sw.project === false ? 'disabled' : 'none');
    const out = {
      ...p,
      isGloballyEnabled: Boolean(sw.globalOn),
      isEnabledForProject: sw.project === true,
      isExcludedInProject: sw.project === false,
      projectActive: sw.project === undefined ? null : sw.project,
      projectOverride: projOverride,
      isEnabled: Boolean(sw.effective),
      dshMcpModeView: mcpModeView[key] || null,
    };
    delete out.serverDefs;
    if (Array.isArray(out.skills)) {
      out.skills = out.skills.map((s) => ({
        ...s,
        isPlugin: true,
        pluginId: out.id,
        pluginName: out.displayName || out.name,
        isEnabled: out.isEnabled,
      }));
    }
    return out;
  });
  plugins.sort((a, b) => (a.displayName || a.name || a.id).localeCompare(b.displayName || b.name || b.id));

  // 2. Scan Standalone Skills from `kind === 'skills'` sources
  const rawSkills = [];
  const skillBases = new Map();
  const seenSkillKeys = new Set();

  for (const src of sources) {
    if (src.kind !== 'skills' || !fs.existsSync(src.path)) continue;
    const storeLabel = path.basename(src.path) || src.path;
    let entries = [];
    try {
      entries = fs.readdirSync(src.path, { withFileTypes: true });
    } catch (_) {}

    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
      const skillDir = path.join(src.path, ent.name);
      const skillMd = fsUtils.getSkillMdPath(skillDir);
      if (!skillMd) continue;

      const sInfo = fsUtils.readSkillInfo(skillDir);
      const dshKey = sInfo.name || ent.name;
      const lowerKey = dshKey.toLowerCase();
      if (seenSkillKeys.has(lowerKey)) continue;
      seenSkillKeys.add(lowerKey);

      skillBases.set(lowerKey, {
        value: src.effectiveNewStatus,
        source: src.newStatus !== undefined ? 'folder' : 'kind',
      });

      rawSkills.push({
        ...sInfo,
        id: dshKey,
        rawId: dshKey,
        physicalPath: skillDir,
        source: 'configured',
        sourceLabel: storeLabel,
      });
    }
  }

  const knownSkillIds = new Set(rawSkills.map((s) => s.id.toLowerCase()));
  const liveGlobalSkills = new Map();
  for (const [k, v] of globalSkills) {
    if (knownSkillIds.has(k.toLowerCase())) liveGlobalSkills.set(k, v);
  }

  const skillView = sharedCore.buildSwitchView({
    project: primaryProject ? projectSkills : new Map(),
    global: liveGlobalSkills,
    bases: skillBases,
    kindDefault: sharedCore.KIND_DEFAULT_ON.skill,
    names: rawSkills.map((s) => s.id),
  });

  const standaloneSkills = rawSkills.map((s) => {
    const key = s.id.toLowerCase();
    const sw = skillView[key] || { globalOn: true, effective: true, project: undefined };
    const projOverride = sw.project === true ? 'enabled' : (sw.project === false ? 'disabled' : 'none');
    const isRejectedByDsh = Boolean(s.kebabInvalid || s.skillValidationError);
    return {
      ...s,
      isSkippedByEngine: isRejectedByDsh,
      engineErrorText: s.kebabInvalid
        ? `Имя «${s.name}» не в kebab-case: DSH отбрасывает навык при загрузке`
        : s.skillValidationError,
      isGloballyEnabled: Boolean(sw.globalOn),
      isEnabledForProject: sw.project === true,
      isExcludedInProject: sw.project === false,
      projectActive: sw.project === undefined ? null : sw.project,
      projectOverride: projOverride,
      isEnabled: !isRejectedByDsh && Boolean(sw.effective),
    };
  });
  standaloneSkills.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  const pluginSkills = [];
  for (const p of plugins) {
    if (Array.isArray(p.skills)) {
      for (const s of p.skills) {
        pluginSkills.push({
          ...s,
          id: `plugin-${p.id}-${s.id}`,
          pluginId: p.id,
          pluginName: p.displayName || p.name,
          isPlugin: true,
          isEnabled: p.isEnabled,
        });
      }
    }
  }
  const skills = [...standaloneSkills, ...pluginSkills];

  // 3. Rules & MCP servers (Workflows & Hooks are N/A in DSH project-sets)
  const rules = scanDshRules(paths.dshHome, validRoots, plugins);
  const mcpServers = scanDshMcpServers(plugins, extraPayload && extraPayload.dshMcpPool);
  for (const p of plugins) {
    delete p._dshServerDefs;
  }
  const workflows = [];
  const hooks = [];

  const stats = scanners.getContextStats(plugins, skills, workflows, rules, mcpServers, hooks);

  const connectedFolders = sources.map((row) => {
    const fName = path.basename(row.path) || row.path;
    const isSkills = row.kind === 'skills';
    return {
      type: isSkills ? 'skill' : 'plugin',
      category: isSkills ? 'skills' : 'plugins',
      scope: 'global',
      sourceFile: paths.sourcesFile,
      configuredPath: row.path,
      path: row.path,
      physicalPath: row.path,
      exists: fs.existsSync(row.path),
      label: fName,
      folderName: fName,
      dshSourceKind: row.kind,
      dshNewStatus: row.effectiveNewStatus,
    };
  });

  return {
    command: 'init',
    runtimeTarget: 'dsh',
    dshStateInfo: {
      dshHome: paths.dshHome,
      profileDir: paths.profileDir,
      sourcesFile: paths.sourcesFile,
      globalFile: paths.globalFile,
      defaultMcpMode,
    },
    plugins,
    skills,
    workflows,
    rules,
    mcpServers,
    hooks,
    stats,
    connectedFolders,
    conflicts: [],
    workspaceFolders,
    liveContext: {
      available: true,
      runtimeTarget: 'dsh',
    },
    ...extraPayload,
  };
}

/**
 * Global set/skill switch mutation in `<profile>/project-sets/global.json`.
 */
function writeDshGlobalSwitch(kind, id, enable, explicitPaths = null) {
  const { globalFile } = resolveDshStatePaths(explicitPaths);
  const current = readJsonMutable(globalFile);
  const normalizedVal = enable === null || enable === undefined ? null : Boolean(enable);
  current.version = SOURCES_VERSION;
  if (kind === 'skill') {
    current.skills = sharedCore.writeTri(current.skills, { id, value: normalizedVal });
  } else {
    current.sets = sharedCore.writeTri(current.sets, { id, value: normalizedVal });
  }
  sharedCore.writeJsonAtomicSync(globalFile, current);
}

/**
 * Per-project set/skill switch mutation in `<wsRoot>/.dsh/sets.json`.
 */
function writeDshProjectSwitch(wsRoot, kind, id, action) {
  if (!wsRoot) throw new Error('Рабочая папка проекта не выбрана.');
  const manifestFile = getProjectManifestPath(wsRoot);
  const doc = readJsonMutable(manifestFile);
  const normalizedVal = action === 'enable' ? true : (action === 'disable' ? false : null);
  doc.version = MANIFEST_VERSION;
  doc.sets = sharedCore.writeTri(doc.sets, kind === 'set' ? { id, value: normalizedVal } : undefined);
  if (kind === 'skill' || doc.skills !== undefined) {
    doc.skills = sharedCore.writeTri(doc.skills, kind === 'skill' ? { id, value: normalizedVal } : undefined);
  }
  sharedCore.writeJsonAtomicSync(manifestFile, doc);
}

/**
 * Update MCP exposure mode (`auto` | `lazy` | `brief` | `eager`) in DSH `global.json`,
 * `<wsRoot>/.dsh/sets.json`, or directly inside `<physicalPath>/<mcpConfigFile>`.
 */
function writeDshMcpMode({ scope, wsRoot, setId, mode, writeToFile = false, physicalPath = null, mcpConfigFile = null, explicitPaths = null }) {
  if (writeToFile) {
    if (!physicalPath || !fs.existsSync(physicalPath)) {
      throw new Error('Папка набора не найдена на диске.');
    }
    const fileName = mcpConfigFile && sharedCore.DEDICATED_MCP_FILES.has(mcpConfigFile)
      ? mcpConfigFile
      : 'mcp_config.json';
    const targetPath = path.join(physicalPath, fileName);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Файл ${fileName} не найден в ${physicalPath}`);
    }
    const current = readJsonMutable(targetPath);
    const containerKey = current.mcpServers && typeof current.mcpServers === 'object' && !Array.isArray(current.mcpServers)
      ? 'mcpServers'
      : (current.servers && typeof current.servers === 'object' && !Array.isArray(current.servers) ? 'servers' : null);
    if (!containerKey) {
      throw new Error(`В ${fileName} отсутствует секция mcpServers.`);
    }
    const nextContainer = {};
    for (const [srvKey, rawSrv] of Object.entries(current[containerKey])) {
      if (!rawSrv || typeof rawSrv !== 'object' || Array.isArray(rawSrv)) {
        nextContainer[srvKey] = rawSrv;
        continue;
      }
      const srv = { ...rawSrv };
      delete srv.forceAllToolsEager;
      delete srv.loadingMode;
      if (mode === 'eager') {
        srv.force_all_tools_eager = true;
        delete srv.mode;
      } else if (mode === 'brief') {
        delete srv.force_all_tools_eager;
        srv.mode = 'brief';
      } else {
        delete srv.force_all_tools_eager;
        delete srv.mode;
      }
      if (mode === 'brief' || mode === 'lazy' || mode === 'auto' || !mode) {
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
      nextContainer[srvKey] = srv;
    }
    current[containerKey] = nextContainer;
    sharedCore.writeJsonAtomicSync(targetPath, current);
    return;
  }

  const normalizedMode = mode === 'auto' || mode === null || mode === undefined
    ? undefined
    : sharedCore.normalizeMcpMode(mode);

  if (scope === 'default') {
    const { globalFile } = resolveDshStatePaths(explicitPaths);
    const current = readJsonMutable(globalFile);
    current.version = SOURCES_VERSION;
    const resolved = normalizedMode || sharedCore.DEFAULT_GLOBAL_MCP_MODE;
    if (resolved === sharedCore.DEFAULT_GLOBAL_MCP_MODE) delete current.defaultMcpMode;
    else current.defaultMcpMode = resolved;
    sharedCore.writeJsonAtomicSync(globalFile, current);
    return;
  }

  if (scope === 'global') {
    const { globalFile } = resolveDshStatePaths(explicitPaths);
    const current = readJsonMutable(globalFile);
    current.version = SOURCES_VERSION;
    const nextModes = sharedCore.writeModeMap(current.mcpModes, { id: setId, value: normalizedMode });
    if (Object.keys(nextModes).length > 0) current.mcpModes = nextModes;
    else delete current.mcpModes;
    sharedCore.writeJsonAtomicSync(globalFile, current);
    return;
  }

  if (!wsRoot) throw new Error('Рабочая папка проекта не выбрана.');
  const manifestFile = getProjectManifestPath(wsRoot);
  const doc = readJsonMutable(manifestFile);
  doc.version = MANIFEST_VERSION;
  if (doc.sets === undefined) doc.sets = {};
  const nextModes = sharedCore.writeModeMap(doc.mcpModes, { id: setId, value: normalizedMode });
  if (Object.keys(nextModes).length > 0) doc.mcpModes = nextModes;
  else delete doc.mcpModes;
  sharedCore.writeJsonAtomicSync(manifestFile, doc);
}

/**
 * Connect / disconnect / replace / toggle newStatus for a store or skills directory in DSH `sources.json`.
 */
function addDshSourceFolder(folderPath, category = 'plugins', explicitPaths = null) {
  const { sourcesFile } = resolveDshStatePaths(explicitPaths);
  const resolved = sharedCore.canonicalPath(folderPath);
  const kind = category === 'skills' || category === 'skill' ? 'skills' : 'store';
  const doc = readJsonMutable(sourcesFile);
  const rows = sharedCore.sourceRows(doc.sources);
  if (!rows.some((r) => r.path.toLowerCase() === resolved.toLowerCase())) {
    rows.push({
      path: resolved,
      kind,
      newStatus: undefined,
      effectiveNewStatus: sharedCore.KIND_DEFAULT_ON[kind === 'skills' ? 'skill' : 'set'],
    });
  }
  sharedCore.writeJsonAtomicSync(sourcesFile, {
    version: SOURCES_VERSION,
    sources: sharedCore.sourceDocument(rows),
  });
}

function removeDshSourceFolder(folderPath, explicitPaths = null) {
  const { sourcesFile } = resolveDshStatePaths(explicitPaths);
  const targetNorm = path.resolve(String(folderPath)).toLowerCase();
  const targetCanon = sharedCore.canonicalPath(folderPath).toLowerCase();
  const doc = readJsonMutable(sourcesFile);
  const rows = sharedCore.sourceRows(doc.sources).filter((r) => {
    const rp = r.path.toLowerCase();
    return rp !== targetNorm && rp !== targetCanon;
  });
  sharedCore.writeJsonAtomicSync(sourcesFile, {
    version: SOURCES_VERSION,
    sources: sharedCore.sourceDocument(rows),
  });
}

function replaceDshSourceFolder(oldPath, newPath, explicitPaths = null) {
  const { sourcesFile } = resolveDshStatePaths(explicitPaths);
  const oldNorm = path.resolve(String(oldPath)).toLowerCase();
  const oldCanon = sharedCore.canonicalPath(oldPath).toLowerCase();
  const newCanon = sharedCore.canonicalPath(newPath);
  const doc = readJsonMutable(sourcesFile);
  const rows = sharedCore.sourceRows(doc.sources).map((r) => {
    const rp = r.path.toLowerCase();
    if (rp === oldNorm || rp === oldCanon) {
      return { ...r, path: newCanon };
    }
    return r;
  });
  sharedCore.writeJsonAtomicSync(sourcesFile, {
    version: SOURCES_VERSION,
    sources: sharedCore.sourceDocument(rows),
  });
}

function setDshSourceNewStatus(folderPath, enableNew, explicitPaths = null) {
  const { sourcesFile } = resolveDshStatePaths(explicitPaths);
  const targetCanon = sharedCore.canonicalPath(folderPath).toLowerCase();
  const doc = readJsonMutable(sourcesFile);
  const rows = sharedCore.sourceRows(doc.sources).map((r) => {
    if (r.path.toLowerCase() === targetCanon) {
      return { ...r, newStatus: Boolean(enableNew) };
    }
    return r;
  });
  sharedCore.writeJsonAtomicSync(sourcesFile, {
    version: SOURCES_VERSION,
    sources: sharedCore.sourceDocument(rows),
  });
}

module.exports = {
  resolveDshStatePaths,
  getProjectManifestPath,
  collectDshData,
  writeDshGlobalSwitch,
  writeDshProjectSwitch,
  writeDshMcpMode,
  addDshSourceFolder,
  removeDshSourceFolder,
  replaceDshSourceFolder,
  setDshSourceNewStatus,
};

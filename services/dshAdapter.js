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
const crypto = require('node:crypto');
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
  const pkg = readJsonSafe(path.join(dir, 'package.json'));
  return Boolean(pkg && typeof pkg === 'object' && pkg.dsh && pkg.dsh.profile);
}

const DSH_PLUGIN_CANDIDATES = ['@maximxr/dsh-project-sets', '@local/dsh-project-sets'];

/**
 * Check whether DeepSeek Harness and `@maximxr/dsh-project-sets` are installed in the resolved DSH profile.
 */
function detectDshInstallation(explicitPaths = null) {
  const paths = resolveDshStatePaths(explicitPaths);
  const dshWebUrl = process.env.DSH_WEB_URL || 'http://127.0.0.1:3080';
  if (explicitPaths && typeof explicitPaths === 'object' && (explicitPaths.sourcesFile || explicitPaths.globalFile || explicitPaths.stateDir)) {
    return {
      ...paths,
      dshInstalled: true,
      pluginInstalled: true,
      installedPackageName: '@maximxr/dsh-project-sets',
      dshWebUrl,
    };
  }

  const profilePkgPath = path.join(paths.profileDir, 'package.json');
  const hasCordisYml = fs.existsSync(path.join(paths.profileDir, 'cordis.yml'));
  const profilePkg = readJsonSafe(profilePkgPath);
  const hasProfilePkg = Boolean(profilePkg && typeof profilePkg === 'object');
  const dshInstalled = Boolean(fs.existsSync(paths.dshHome) && (hasCordisYml || hasProfilePkg));

  let pluginInstalled = false;
  let installedPackageName = null;
  if (dshInstalled) {
    if (hasProfilePkg) {
      const bundles = Array.isArray(profilePkg?.dsh?.profile?.bundles) ? profilePkg.dsh.profile.bundles : [];
      const deps = profilePkg?.dependencies && typeof profilePkg.dependencies === 'object' ? profilePkg.dependencies : {};
      for (const candidate of DSH_PLUGIN_CANDIDATES) {
        const modManifest = path.join(paths.profileDir, 'node_modules', ...candidate.split('/'), 'package.json');
        if ((bundles.includes(candidate) || deps[candidate] !== undefined) && fs.existsSync(modManifest)) {
          pluginInstalled = true;
          installedPackageName = candidate;
          break;
        }
      }
    } else if (hasCordisYml && (fs.existsSync(paths.sourcesFile) || fs.existsSync(paths.globalFile))) {
      pluginInstalled = true;
      installedPackageName = '@maximxr/dsh-project-sets';
    }
  }

  return {
    ...paths,
    dshInstalled,
    pluginInstalled,
    installedPackageName,
    dshWebUrl,
  };
}

/**
 * 1-Click installer of `@maximxr/dsh-project-sets` into the user's DeepSeek Harness profile (`profiles/web`).
 * Works both from the monorepo (`../dsh` junction) and from packaged Desktop (`resources/dsh-plugin` copy).
 */
function installDshPluginToProfile(options = {}) {
  const info = detectDshInstallation(options.explicitPaths || null);
  if (!info.dshInstalled) {
    throw new Error(`Профиль DeepSeek Harness не найден в ${info.profileDir}`);
  }

  const candidateSources = [];
  if (options.sourcePluginDir) candidateSources.push(path.resolve(options.sourcePluginDir));
  if (process.resourcesPath) candidateSources.push(path.join(process.resourcesPath, 'dsh-plugin'));
  candidateSources.push(path.resolve(__dirname, '..', 'dsh'));

  const srcDir = candidateSources.find((dir) => {
    try {
      return dir && !dir.includes('.asar') && fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'index.js'));
    } catch (_) {
      return false;
    }
  });

  if (!srcDir) {
    throw new Error('Дистрибутив плагина @maximxr/dsh-project-sets не найден в поставке приложения.');
  }

  const scopeDir = path.join(info.profileDir, 'node_modules', '@maximxr');
  fs.mkdirSync(scopeDir, { recursive: true });
  const targetModDir = path.join(scopeDir, 'dsh-project-sets');

  // Safely clean any previous junction or directory at targetModDir (never rmSync through a junction!)
  let targetExistsOrLink = false;
  try {
    const st = fs.lstatSync(targetModDir);
    targetExistsOrLink = true;
    if (st.isSymbolicLink()) {
      fs.unlinkSync(targetModDir);
    } else {
      fs.rmSync(targetModDir, { recursive: true, force: true });
    }
  } catch (_) {
    if (targetExistsOrLink && fs.existsSync(targetModDir)) {
      fs.rmSync(targetModDir, { recursive: true, force: true });
    }
  }

  // Also unlink stale `@local/dsh-project-sets` pointer if it is a broken symlink
  const oldLocalMod = path.join(info.profileDir, 'node_modules', '@local', 'dsh-project-sets');
  try {
    const oldSt = fs.lstatSync(oldLocalMod);
    if (oldSt.isSymbolicLink() && !fs.existsSync(oldLocalMod)) {
      fs.unlinkSync(oldLocalMod);
    }
  } catch (_) {}

  const isMonorepoSource = path.resolve(srcDir).toLowerCase() === path.resolve(__dirname, '..', 'dsh').toLowerCase()
    && fs.existsSync(path.resolve(__dirname, '..', 'services', 'shared-core', 'index.cjs'));

  let depSpec = 'file:./node_modules/@maximxr/dsh-project-sets';
  if (isMonorepoSource) {
    try {
      fs.symlinkSync(srcDir, targetModDir, 'junction');
      depSpec = `link:${srcDir.replace(/\\/g, '/')}`;
    } catch (_) {
      fs.cpSync(srcDir, targetModDir, { recursive: true });
    }
  } else {
    fs.cpSync(srcDir, targetModDir, { recursive: true });
  }

  const profilePkgPath = path.join(info.profileDir, 'package.json');
  const pkg = readJsonMutable(profilePkgPath);
  if (!pkg.name) pkg.name = 'dsh-profile-web';
  if (pkg.private === undefined) pkg.private = true;
  if (!pkg.dependencies || typeof pkg.dependencies !== 'object' || Array.isArray(pkg.dependencies)) {
    pkg.dependencies = {};
  }
  delete pkg.dependencies['@local/dsh-project-sets'];
  pkg.dependencies['@maximxr/dsh-project-sets'] = depSpec;

  if (!pkg.dsh || typeof pkg.dsh !== 'object') pkg.dsh = {};
  if (!pkg.dsh.profile || typeof pkg.dsh.profile !== 'object') pkg.dsh.profile = {};
  const rawBundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
  const nextBundles = rawBundles.filter((b) => b !== '@local/dsh-project-sets');
  if (!nextBundles.includes('@maximxr/dsh-project-sets')) {
    nextBundles.push('@maximxr/dsh-project-sets');
  }
  pkg.dsh.profile.bundles = nextBundles;

  sharedCore.writeJsonAtomicSync(profilePkgPath, pkg);
  if (!fs.existsSync(info.stateDir)) {
    fs.mkdirSync(info.stateDir, { recursive: true });
  }

  return {
    success: true,
    profileDir: info.profileDir,
    targetModDir,
    depSpec,
  };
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
  const dshHome = envHome ? path.resolve(envHome) : defaultHome;

  let profileDir = null;
  const directProfile = typeof process.env.DSH_PROFILE_DIR === 'string' && process.env.DSH_PROFILE_DIR.trim()
    ? process.env.DSH_PROFILE_DIR.trim()
    : '';
  if (directProfile) {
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

function getProjectManifestPath(wsRoot, manifestName = null) {
  const rel = (typeof manifestName === 'string' && manifestName.trim())
    ? manifestName.trim()
    : path.join('.dsh', 'sets.json');
  return path.join(wsRoot, rel);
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
      id: `dsh-rule-${crypto.createHash('sha256').update(norm).digest('base64url').slice(0, 22)}`,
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
  const poolByKey = new Map();
  const poolByName = new Map();
  if (Array.isArray(livePool)) {
    for (const entry of livePool) {
      if (!entry) continue;
      if (entry.key) poolByKey.set(String(entry.key), entry);
      if (entry.name && !poolByName.has(String(entry.name).toLowerCase())) {
        poolByName.set(String(entry.name).toLowerCase(), entry);
      }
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
      const computedKey = srv.poolKey || (srv.config ? sharedCore.mcpServerPoolKey(srv.config) : '');
      const poolRow = (computedKey ? poolByKey.get(computedKey) : null)
        || (!computedKey ? poolByName.get(String(srv.name).toLowerCase()) : null)
        || null;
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
        dshPoolKey: poolRow ? (poolRow.key || computedKey || srv.name) : (computedKey || srv.name),
      });
    }
  }
  return list;
}

/**
 * Full snapshot builder for `runtimeTarget === 'dsh'` in Desktop Manager and live DSH Host.
 */
function collectDshData(workspaceRoots = [], extraPayload = {}, explicitPaths = null) {
  const installInfo = detectDshInstallation(explicitPaths);
  const paths = installInfo;
  const isReadOnlyHost = Boolean(extraPayload && extraPayload.isDesktopHost && !extraPayload.isDshPluginHost);
  const workspaceFolders = (workspaceRoots || [])
    .map((r) => {
      let fsPath = typeof r === 'string' ? r : (r.fsPath || (r.uri ? r.uri.fsPath : ''));
      if (fsPath && !path.isAbsolute(fsPath)) fsPath = path.resolve(fsPath);
      const name = typeof r === 'string' ? (path.basename(fsPath) || fsPath) : (r.name || path.basename(fsPath));
      return { name, fsPath };
    })
    .filter((w) => w.fsPath && w.fsPath !== '.' && w.fsPath !== '..' && fs.existsSync(w.fsPath));

  if (isReadOnlyHost && (!installInfo.dshInstalled || !installInfo.pluginInstalled)) {
    return {
      command: 'init',
      runtimeTarget: 'dsh',
      dshStateInfo: {
        dshHome: paths.dshHome,
        profileDir: paths.profileDir,
        sourcesFile: paths.sourcesFile,
        globalFile: paths.globalFile,
        defaultMcpMode: sharedCore.DEFAULT_GLOBAL_MCP_MODE,
        dshInstalled: installInfo.dshInstalled,
        pluginInstalled: installInfo.pluginInstalled,
        installedPackageName: installInfo.installedPackageName,
        dshWebUrl: installInfo.dshWebUrl,
        isReadOnlyHost: true,
      },
      plugins: [],
      skills: [],
      workflows: [],
      rules: [],
      mcpServers: [],
      hooks: [],
      stats: scanners.getContextStats([], [], [], [], [], []),
      connectedFolders: [],
      conflicts: [],
      workspaceFolders,
      liveContext: { available: false, runtimeTarget: 'dsh' },
      ...extraPayload,
    };
  }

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
    const projDoc = readJsonSafe(getProjectManifestPath(primaryProject, explicitPaths && explicitPaths.manifestName)) || {};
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
      const baseInfo = fsUtils.readPluginInfo(setDir);
      const meta = sharedCore.readSetManifestMeta(setDir, ent.name, readJsonSafe);
      const mcpInfo = sharedCore.readSetMcpServers(setDir, readJsonSafe);
      const selfDisabled = meta.selfDisabled === true || baseInfo.disabled === true;
      const pInfo = {
        ...baseInfo,
        displayName: meta.title || baseInfo.displayName || ent.name,
        description: meta.description || baseInfo.description || '',
        version: meta.version || baseInfo.version || '',
        author: meta.author || baseInfo.author || '',
        repository: baseInfo.repository || meta.repository || null,
        disabled: selfDisabled,
      };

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
        servers: mcpInfo.servers.map((s) => s.name),
        serverDefs: mcpInfo.servers,
        _dshServerDefs: mcpInfo.servers,
        mcpConfigFile: mcpInfo.file || null,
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
      out.skills = out.skills.map((s) => {
        const isRejectedByDsh = Boolean(s.kebabInvalid || s.skillValidationError);
        return {
          ...s,
          isPlugin: true,
          pluginId: out.id,
          pluginName: out.displayName || out.name,
          isSkippedByEngine: isRejectedByDsh,
          engineErrorText: s.kebabInvalid
            ? `Имя «${s.name}» не в kebab-case: DSH отбрасывает навык при загрузке`
            : s.skillValidationError,
          isEnabled: !isRejectedByDsh && Boolean(out.isEnabled),
        };
      });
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
      const fullCandidate = path.join(src.path, ent.name);
      let isDirLike = ent.isDirectory();
      let isMdFile = ent.isFile() && ent.name.toLowerCase().endsWith('.md');
      if (!isDirLike && !isMdFile && ent.isSymbolicLink()) {
        try {
          const st = fs.statSync(fullCandidate);
          isDirLike = st.isDirectory();
          isMdFile = st.isFile() && ent.name.toLowerCase().endsWith('.md');
        } catch (_) {}
      }
      if (!isDirLike && !isMdFile) continue;
      if (isDirLike && !fsUtils.getSkillMdPath(fullCandidate)) continue;

      const sInfo = fsUtils.readSkillInfo(fullCandidate);
      const baseId = isMdFile ? path.basename(ent.name, path.extname(ent.name)) : ent.name;
      const dshKey = sInfo.name || baseId;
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
        physicalPath: fullCandidate,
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
          isEnabled: Boolean(s.isEnabled),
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
      dshInstalled: installInfo.dshInstalled,
      pluginInstalled: installInfo.pluginInstalled,
      installedPackageName: installInfo.installedPackageName,
      dshWebUrl: installInfo.dshWebUrl,
      isReadOnlyHost,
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
function writeDshProjectSwitch(wsRoot, kind, id, action, explicitPaths = null) {
  if (!wsRoot) throw new Error('Рабочая папка проекта не выбрана.');
  const manifestFile = getProjectManifestPath(wsRoot, explicitPaths && explicitPaths.manifestName);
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
    const { changed, nextDoc } = sharedCore.applyMcpModeToServerContainer(current, mode, fileName);
    if (changed) {
      sharedCore.writeJsonAtomicSync(targetPath, nextDoc);
    }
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
  const manifestFile = getProjectManifestPath(wsRoot, explicitPaths && explicitPaths.manifestName);
  const doc = readJsonMutable(manifestFile);
  doc.version = MANIFEST_VERSION;
  if (doc.sets === undefined) doc.sets = {};
  const nextModes = sharedCore.writeModeMap(doc.mcpModes, { id: setId, value: normalizedMode });
  if (Object.keys(nextModes).length > 0) doc.mcpModes = nextModes;
  else delete doc.mcpModes;
  sharedCore.writeJsonAtomicSync(manifestFile, doc);
}

/**
 * Connect a store or skills directory in DSH `sources.json` (used for standalone disk-fixture tests).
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

module.exports = {
  resolveDshStatePaths,
  detectDshInstallation,
  installDshPluginToProfile,
  getProjectManifestPath,
  collectDshData,
  writeDshGlobalSwitch,
  writeDshProjectSwitch,
  writeDshMcpMode,
  addDshSourceFolder,
};

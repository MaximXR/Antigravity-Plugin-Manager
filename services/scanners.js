let vscode;
try {
  vscode = require('vscode');
} catch (e) {
  vscode = require('./vscodeShim');
}
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const {
  logDebug,
  areDirsIdentical,
  areFilesIdentical,
  getSkillMdPath,
  parseFrontmatter,
  readPluginInfo,
  readSkillInfo,
  readWorkflowInfo,
  getBuiltinPath,
  getBuiltinPaths,
  getRuntimeTarget,
  isIdeRuntime,
  getAntigravityIdePath,
  getActivePluginsPath,
  getActiveSkillsPath,
  getActiveWorkflowsPath,
  getGlobalPluginsJsonPath,
  getGlobalSkillsJsonPath,
  getWorkspacePluginConfigPath,
  getWorkspaceSkillConfigPath,
  getConfigResolutionBaseDir,
  readJsonConfigFile,
  resolveJsonConfigPath,
  isPatternMatch,
  getAntigravityPluginConfigState,
  isAntigravityPluginGloballyEnabled,
  isPathInJsonConfigEntries,
  isNameExcludedInJsonConfig,
  getWorkspaceCustomizationDirs,
  getAncestorDirsUpToRepoRoot,
  inspectRuleFile,
  RULE_PER_FILE_BYTE_LIMIT,
  RULES_AGGREGATE_TOKEN_BUDGET,
  getMarkdownFilesRecursive
} = require('./fsUtils');
const engineOracle = require('./engineOracle');

// Scan conflicts between active and storage folders (legacy stub, no storage conflicts in native mode)
function scanConflicts() {
  return [];
}

function attachPluginActivationState(p, workspaceRoots = [], targetOverride = null) {
  const pluginDirName = p.rawId || p.id || path.basename(p.physicalPath);
  const ideMode = isIdeRuntime(targetOverride);

  // 1. Host-specific global activation rule:
  // - Antigravity IDE (v1.107 .vsix): ignores config.json plugins map; uses strictly plugin.json disabled + plugins.json exclude.
  // - Antigravity 2.0 Desktop / CLI agy: config.json plugins.<dir>.enabled wins over plugin.json disabled.
  const isManifestDisabled = p.disabled === true;
  const cfgState = getAntigravityPluginConfigState(pluginDirName, p.name);
  const isConfigExplicitlyDisabled = !ideMode && cfgState.hasExplicitState && cfgState.enabled === false;
  const effectiveManifestOrConfigEnabled = ideMode
    ? !isManifestDisabled
    : (cfgState.hasExplicitState ? !!cfgState.enabled : !isManifestDisabled);

  p.crossHostMismatch = !!(cfgState.hasExplicitState && (!!cfgState.enabled !== !isManifestDisabled));

  // Global exclude / include_only list in ~/.gemini/config/plugins.json
  const globalPluginsJson = getGlobalPluginsJsonPath();
  const isGloballyExcluded = isNameExcludedInJsonConfig(globalPluginsJson, pluginDirName, p.physicalPath) ||
                             (p.name && isNameExcludedInJsonConfig(globalPluginsJson, p.name, p.physicalPath)) ||
                             (p.id && isNameExcludedInJsonConfig(globalPluginsJson, p.id, p.physicalPath));
  const globalCfgData = fs.existsSync(globalPluginsJson) ? readJsonConfigFile(globalPluginsJson) : { exclude: [] };
  const isRootExcluded = isPatternMatch(pluginDirName, globalCfgData.exclude) ||
                         (p.name && isPatternMatch(p.name, globalCfgData.exclude));

  const isGloballyEnabled = effectiveManifestOrConfigEnabled && !isGloballyExcluded;
  p.isGloballyEnabled = isGloballyEnabled;
  p.isConfigDisabled = isConfigExplicitlyDisabled;

  // 2. Workspace project state from .agents/plugins.json
  let isEnabledForProject = false;
  let isExcludedInProject = false;
  let matchingWorkspace = null;

  const roots = Array.isArray(workspaceRoots) ? workspaceRoots : [];
  if (roots.length > 0) {
    for (const wsRoot of roots) {
      const wsConfigPath = getWorkspacePluginConfigPath(wsRoot);
      const wsRootConfigPath = path.join(wsRoot, 'plugins.json');
      
      const inEntries = isPathInJsonConfigEntries(wsConfigPath, p.physicalPath, pluginDirName) ||
                        isPathInJsonConfigEntries(wsRootConfigPath, p.physicalPath, pluginDirName);
      const isExcl = isNameExcludedInJsonConfig(wsConfigPath, pluginDirName, p.physicalPath) ||
                     isNameExcludedInJsonConfig(wsRootConfigPath, pluginDirName, p.physicalPath);

      if (inEntries) {
        isEnabledForProject = true;
        matchingWorkspace = path.basename(wsRoot);
      }
      if (isExcl) {
        isExcludedInProject = true;
      }
    }
  }

  p.isEnabledForProject = isEnabledForProject;
  p.isExcludedInProject = isExcludedInProject;
  p.projectWorkspaceName = matchingWorkspace;
  p.projectActive = isEnabledForProject ? true : (isExcludedInProject ? false : null);
  p.projectOverride = isEnabledForProject ? 'enabled' : (isExcludedInProject ? 'disabled' : 'none');

  // Local plugins inside workspace are active by default unless disabled or excluded
  if (p.isLocal) {
    p.isEnabled = !isExcludedInProject && effectiveManifestOrConfigEnabled;
  } else if (isEnabledForProject) {
    const isDefaultGlobalBlocked = !effectiveManifestOrConfigEnabled || isRootExcluded || (p.source === 'global' && p.isGloballyEnabled === false);
    p.isEnabled = !isDefaultGlobalBlocked;
    p.isDefaultGlobalBlocked = isDefaultGlobalBlocked;
  } else if (isExcludedInProject) {
    p.isEnabled = false;
  } else {
    p.isEnabled = isGloballyEnabled;
  }
}

function scanPluginsInDirectory(dirPath, source, sourceLabel, workspaceRoots = [], isLocal = false, workspaceName = '', includeOnly = null, exclude = null, targetOverride = null) {
  const plugins = [];
  if (!fs.existsSync(dirPath)) return plugins;

  try {
    const manifestPath = path.join(dirPath, 'plugin.json');
    if (fs.existsSync(manifestPath)) {
      const dirName = path.basename(dirPath);
      if (isPatternMatch(dirName, exclude)) return plugins;
      if (includeOnly && includeOnly.length > 0 && !isPatternMatch(dirName, includeOnly)) return plugins;

      const pInfo = readPluginInfo(dirPath);
      pInfo.id = isLocal ? `local-${workspaceName}-${dirName}` : dirName;
      pInfo.rawId = dirName;
      pInfo.physicalPath = dirPath;
      pInfo.isLocal = isLocal;
      pInfo.workspaceName = workspaceName;
      pInfo.source = source;
      pInfo.sourceLabel = sourceLabel;
      attachPluginActivationState(pInfo, workspaceRoots, targetOverride);
      plugins.push(pInfo);
      return plugins;
    }

    const items = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const item of items) {
      if (item.isDirectory()) {
        if (isPatternMatch(item.name, exclude)) continue;
        if (includeOnly && includeOnly.length > 0 && !isPatternMatch(item.name, includeOnly)) continue;

        const pDir = path.join(dirPath, item.name);
        if (fs.existsSync(path.join(pDir, 'plugin.json'))) {
          const pInfo = readPluginInfo(pDir);
          pInfo.id = isLocal ? `local-${workspaceName}-${item.name}` : item.name;
          pInfo.rawId = item.name;
          pInfo.physicalPath = pDir;
          pInfo.isLocal = isLocal;
          pInfo.workspaceName = workspaceName;
          pInfo.source = source;
          pInfo.sourceLabel = sourceLabel;
          attachPluginActivationState(pInfo, workspaceRoots, targetOverride);
          plugins.push(pInfo);
        }
      }
    }
  } catch (e) {
    logDebug(`Error scanning plugins in ${dirPath}: ${e.message}`);
  }
  return plugins;
}

// Scan global plugins: ~/.gemini/config/plugins and declared in ~/.gemini/config/plugins.json
function scanPlugins(activePath, workspaceRoots = [], targetOverride = null) {
  activePath = activePath || getActivePluginsPath();
  const plugins = [];
  const seenPaths = new Set();
  const seenNames = new Map();

  logDebug(`scanPlugins: activePath=${activePath}`);

  // 1. Scan default active folder
  if (!fs.existsSync(activePath)) {
    try { fs.mkdirSync(activePath, { recursive: true }); } catch (e) {}
  }

  const defaultPlugins = scanPluginsInDirectory(activePath, 'global', 'Global', workspaceRoots, false, '', null, null, targetOverride);
  for (const p of defaultPlugins) {
    const norm = path.normalize(p.physicalPath).toLowerCase();
    if (!seenPaths.has(norm)) {
      seenPaths.add(norm);
      const nameKey = String(p.name || p.id).toLowerCase();
      seenNames.set(nameKey, p.sourceLabel || 'Global');
      plugins.push(p);
    }
  }

  // 2. Scan external plugins from ~/.gemini/config/plugins.json
  // Do NOT filter out excluded plugins at directory scan time so disabled plugins remain visible in UI to re-enable.
  const globalPluginsJson = getGlobalPluginsJsonPath();
  if (fs.existsSync(globalPluginsJson)) {
    const configData = readJsonConfigFile(globalPluginsJson);
    const entries = configData.entries || [];

    for (const entry of entries) {
      const rawPath = typeof entry === 'string' ? entry : entry.path;
      if (!rawPath) continue;

      const resolved = resolveJsonConfigPath(rawPath, getConfigResolutionBaseDir(globalPluginsJson));
      if (!fs.existsSync(resolved)) continue;

      const repoFolderName = path.basename(resolved);
      const label = `plugins.json (${repoFolderName})`;

      const found = scanPluginsInDirectory(resolved, 'configured', label, workspaceRoots, false, '', null, null, targetOverride);
      for (const p of found) {
        const norm = path.normalize(p.physicalPath).toLowerCase();
        if (!seenPaths.has(norm)) {
          seenPaths.add(norm);
          const nameKey = String(p.name || p.id).toLowerCase();
          if (seenNames.has(nameKey)) {
            // Per Antigravity spec, duplicate plugin names are silently dropped in favor of the first discovered
            p.id = `${p.id}--${repoFolderName}`;
            p.isShadowedDuplicate = true;
            p.shadowedBy = seenNames.get(nameKey);
            p.isEnabled = false;
          } else {
            seenNames.set(nameKey, label);
          }
          plugins.push(p);
        }
      }
    }
  }

  plugins.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return plugins;
}

// Scan local workspace plugins: <wsRoot>/{.agents,.agent,_agents,_agent}/plugins/ and declared in plugins.json
function scanLocalPlugins(workspaceRoots = [], seenPaths = new Set(), targetOverride = null) {
  const localPlugins = [];
  if (!workspaceRoots || workspaceRoots.length === 0) return localPlugins;

  for (const wsRoot of workspaceRoots) {
    const wsName = path.basename(wsRoot);
    const customDirs = getWorkspaceCustomizationDirs(wsRoot);
    const checkDirs = customDirs.length > 0 ? customDirs : [path.join(wsRoot, '.agents')];

    // 1. Scan plugins folder in each customization directory
    for (const cDir of checkDirs) {
      const wsPluginsPath = path.join(cDir, 'plugins');
      if (fs.existsSync(wsPluginsPath)) {
        const found = scanPluginsInDirectory(wsPluginsPath, 'workspace', wsName, workspaceRoots, true, wsName, null, null, targetOverride);
        for (const p of found) {
          const norm = path.normalize(p.physicalPath).toLowerCase();
          if (!seenPaths.has(norm)) {
            seenPaths.add(norm);
            localPlugins.push(p);
          }
        }
      }
    }

    // 2. Custom entries in plugins.json
    const wsPluginsJson = getWorkspacePluginConfigPath(wsRoot);
    if (fs.existsSync(wsPluginsJson)) {
      const configData = readJsonConfigFile(wsPluginsJson);
      for (const entry of configData.entries || []) {
        const rawPath = typeof entry === 'string' ? entry : entry.path;
        if (!rawPath) continue;
        const resolved = resolveJsonConfigPath(rawPath, wsRoot);
        if (!fs.existsSync(resolved)) continue;

        const norm = path.normalize(resolved).toLowerCase();
        if (seenPaths.has(norm)) {
          continue; // Already scanned as global or earlier plugin!
        }

        // If plugin is inside workspace, consider it local; otherwise it's an imported plugin
        const isUnderWs = !path.relative(wsRoot, resolved).startsWith('..') && !path.isAbsolute(path.relative(wsRoot, resolved));
        const label = `${wsName} (plugins.json)`;
        const found = scanPluginsInDirectory(resolved, isUnderWs ? 'workspace' : 'imported', label, workspaceRoots, isUnderWs, wsName, null, null, targetOverride);
        for (const p of found) {
          const pNorm = path.normalize(p.physicalPath).toLowerCase();
          if (!seenPaths.has(pNorm)) {
            seenPaths.add(pNorm);
            localPlugins.push(p);
          }
        }
      }
    }
  }
  return localPlugins;
}

// Scan Built-in plugins strictly for the active host target:
// - IDE (.vsix): ~/.gemini/antigravity-ide/builtin/plugins (if present)
// - Desktop 2.0: ~/.gemini/antigravity/builtin/plugins (e.g. Swarm)
// Built-in plugins are read-only on disk (cannot be deleted, moved, or edited),
// while Antigravity 2.0 / CLI allows toggling them globally via ~/.gemini/config/config.json (plugins.<dirName>.enabled).
function scanBuiltinPlugins(workspaceRoots = [], targetOverride = null) {
  const builtinPlugins = [];
  const ideMode = isIdeRuntime(targetOverride);
  const activeBuiltinRoot = getBuiltinPath(targetOverride);
  const builtinPluginsDir = path.join(activeBuiltinRoot, 'plugins');
  if (!fs.existsSync(builtinPluginsDir)) return builtinPlugins;

  try {
    const items = fs.readdirSync(builtinPluginsDir, { withFileTypes: true });
    for (const item of items) {
      if (!item.isDirectory()) continue;
      const pDir = path.join(builtinPluginsDir, item.name);
      if (!fs.existsSync(path.join(pDir, 'plugin.json'))) continue;

      const pInfo = readPluginInfo(pDir);
      const dirName = item.name;
      pInfo.id = `builtin-plugin-${dirName}`;
      pInfo.rawId = dirName;
      pInfo.physicalPath = pDir;
      pInfo.isBuiltin = true;
      pInfo.isProtected = true;
      pInfo.isLocal = false;
      pInfo.workspaceName = '';
      pInfo.scope = 'builtin';
      pInfo.source = 'builtin';
      pInfo.sourceLabel = 'Built-in';

      const cfgState = getAntigravityPluginConfigState(dirName, pInfo.name);
      const enabled = ideMode
        ? !pInfo.disabled
        : (cfgState.hasExplicitState ? !!cfgState.enabled : !pInfo.disabled);

      pInfo.isGloballyEnabled = enabled;
      pInfo.isConfigDisabled = !ideMode && cfgState.hasExplicitState && cfgState.enabled === false;
      pInfo.isEnabled = enabled;
      pInfo.isEnabledForProject = false;
      pInfo.isExcludedInProject = false;
      pInfo.projectActive = null;
      pInfo.projectOverride = 'none';
      pInfo.canToggleGlobal = !ideMode;

      for (const sk of pInfo.skills || []) {
        sk.isBuiltin = true;
        sk.isProtected = true;
      }
      for (const rl of pInfo.rules || []) {
        rl.isBuiltin = true;
        rl.isProtected = true;
      }

      builtinPlugins.push(pInfo);
    }
  } catch (e) {
    logDebug(`Error scanning builtin plugins in ${builtinPluginsDir}: ${e.message}`);
  }

  builtinPlugins.sort((a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name));
  return builtinPlugins;
}

function attachSkillActivationState(s, workspaceRoots = []) {
  const skillDirName = s.rawId || s.id || path.basename(s.physicalPath);
  const skillName = s.name || skillDirName;
  const globalSkillsJson = getGlobalSkillsJsonPath();

  // 1. Global state from global skills.json exclude list
  const isGloballyExcluded = isNameExcludedInJsonConfig(globalSkillsJson, skillDirName, s.physicalPath) ||
                             isNameExcludedInJsonConfig(globalSkillsJson, skillName, s.physicalPath) ||
                             isNameExcludedInJsonConfig(globalSkillsJson, s.id, s.physicalPath);
  s.isGloballyExcluded = isGloballyExcluded;
  s.isGloballyEnabled = !isGloballyExcluded;

  // 2. Workspace project state
  let isEnabledForProject = false;
  let isExcludedInProject = false;
  let matchingWorkspace = null;

  if (workspaceRoots && workspaceRoots.length > 0) {
    for (const wsRoot of workspaceRoots) {
      const wsConfigPath = getWorkspaceSkillConfigPath(wsRoot);
      const wsRootConfigPath = path.join(wsRoot, 'skills.json');

      const inEntries = isPathInJsonConfigEntries(wsConfigPath, s.physicalPath, skillDirName) ||
                        isPathInJsonConfigEntries(wsConfigPath, s.physicalPath, skillName) ||
                        isPathInJsonConfigEntries(wsRootConfigPath, s.physicalPath, skillDirName) ||
                        isPathInJsonConfigEntries(wsRootConfigPath, s.physicalPath, skillName);
      const isExcl = isNameExcludedInJsonConfig(wsConfigPath, skillDirName, s.physicalPath) ||
                     isNameExcludedInJsonConfig(wsConfigPath, skillName, s.physicalPath) ||
                     isNameExcludedInJsonConfig(wsRootConfigPath, skillDirName, s.physicalPath) ||
                     isNameExcludedInJsonConfig(wsRootConfigPath, skillName, s.physicalPath);

      if (inEntries) {
        isEnabledForProject = true;
        matchingWorkspace = path.basename(wsRoot);
      }
      if (isExcl) {
        isExcludedInProject = true;
      }
    }
  }

  s.isEnabledForProject = isEnabledForProject;
  s.isExcludedInProject = isExcludedInProject;
  s.projectWorkspaceName = matchingWorkspace;
  s.isProjectExcluded = isExcludedInProject;
  s.isProjectExplicit = isEnabledForProject;
  s.projectActive = isEnabledForProject ? true : (isExcludedInProject ? false : null);
  s.projectOverride = isEnabledForProject ? 'enabled' : (isExcludedInProject ? 'disabled' : 'none');

  if (s.isLocal) {
    s.isEnabled = !isExcludedInProject;
  } else if (isEnabledForProject) {
    const isDefaultGlobalBlocked = s.source === 'global' && s.isGloballyEnabled === false;
    s.isEnabled = !isDefaultGlobalBlocked;
    s.isDefaultGlobalBlocked = isDefaultGlobalBlocked;
  } else if (isExcludedInProject) {
    s.isEnabled = false; // Excluded in project configuration
  } else {
    s.isEnabled = s.isGloballyEnabled;
  }
}

function scanSkillsInDirectory(dirPath, source, sourceLabel, workspaceRoots = [], isLocal = false, workspaceName = '', includeOnly = null, exclude = null) {
  const skills = [];
  if (!fs.existsSync(dirPath)) return skills;

  try {
    const selfSkillMd = getSkillMdPath(dirPath);
    if (selfSkillMd) {
      const dirName = path.basename(dirPath);
      if (isPatternMatch(dirName, exclude)) return skills;
      if (includeOnly && includeOnly.length > 0 && !isPatternMatch(dirName, includeOnly)) return skills;

      const sInfo = readSkillInfo(dirPath);
      sInfo.id = isLocal ? `local-${workspaceName}-${dirName}` : dirName;
      sInfo.rawId = dirName;
      sInfo.physicalPath = dirPath;
      sInfo.isLocal = isLocal;
      sInfo.workspaceName = workspaceName;
      sInfo.source = source;
      sInfo.sourceLabel = sourceLabel;
      attachSkillActivationState(sInfo, workspaceRoots);
      skills.push(sInfo);
      return skills;
    }

    const items = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const item of items) {
      if (item.isDirectory()) {
        if (isPatternMatch(item.name, exclude)) continue;
        if (includeOnly && includeOnly.length > 0 && !isPatternMatch(item.name, includeOnly)) continue;

        const sDir = path.join(dirPath, item.name);
        if (getSkillMdPath(sDir)) {
          const sInfo = readSkillInfo(sDir);
          sInfo.id = isLocal ? `local-${workspaceName}-${item.name}` : item.name;
          sInfo.rawId = item.name;
          sInfo.physicalPath = sDir;
          sInfo.isLocal = isLocal;
          sInfo.workspaceName = workspaceName;
          sInfo.source = source;
          sInfo.sourceLabel = sourceLabel;
          attachSkillActivationState(sInfo, workspaceRoots);
          skills.push(sInfo);
        }
      }
    }
  } catch (e) {
    logDebug(`Error scanning skills in ${dirPath}: ${e.message}`);
  }
  return skills;
}

// Scan global skills: ~/.gemini/config/skills and declared in ~/.gemini/config/skills.json
function scanSkills(activePath, workspaceRoots = []) {
  const skills = [];
  const seenPaths = new Set();

  logDebug(`scanSkills: activePath=${activePath}`);

  if (!fs.existsSync(activePath)) {
    try { fs.mkdirSync(activePath, { recursive: true }); } catch (e) {}
  }

  // 1. Scan default active skills folder
  const defaultSkills = scanSkillsInDirectory(activePath, 'global', 'Global', workspaceRoots, false, '');
  for (const s of defaultSkills) {
    const norm = path.normalize(s.physicalPath).toLowerCase();
    if (!seenPaths.has(norm)) {
      seenPaths.add(norm);
      skills.push(s);
    }
  }

  // 2. Scan external skills from ~/.gemini/config/skills.json
  const globalSkillsJson = getGlobalSkillsJsonPath();
  if (fs.existsSync(globalSkillsJson)) {
    const configData = readJsonConfigFile(globalSkillsJson);
    const entries = configData.entries || [];
    const topExclude = configData.exclude || [];
    const topIncludeOnly = configData.include_only || [];

    for (const entry of entries) {
      const rawPath = typeof entry === 'string' ? entry : entry.path;
      if (!rawPath) continue;

      const resolved = resolveJsonConfigPath(rawPath, path.dirname(globalSkillsJson));
      if (!fs.existsSync(resolved)) continue;

      const entryIncludeOnly = entry.include_only || (topIncludeOnly.length > 0 ? topIncludeOnly : null);
      const label = `skills.json (${path.basename(resolved)})`;

      const found = scanSkillsInDirectory(resolved, 'configured', label, workspaceRoots, false, '', entryIncludeOnly);
      for (const s of found) {
        const norm = path.normalize(s.physicalPath).toLowerCase();
        if (!seenPaths.has(norm)) {
          seenPaths.add(norm);
          skills.push(s);
        }
      }
    }
  }

  // 3. Scan Antigravity CLI-specific skill folders if present on disk (~/.gemini/antigravity-cli/skills & ~/.gemini/skills)
  const cliSkillDirs = [
    { dir: path.join(os.homedir(), '.gemini', 'antigravity-cli', 'skills'), label: 'CLI (~/.gemini/antigravity-cli/skills)' },
    { dir: path.join(os.homedir(), '.gemini', 'skills'), label: 'CLI Shared (~/.gemini/skills)' }
  ];
  for (const cliItem of cliSkillDirs) {
    if (fs.existsSync(cliItem.dir)) {
      const foundCli = scanSkillsInDirectory(cliItem.dir, 'cli', cliItem.label, workspaceRoots, false, '');
      for (const s of foundCli) {
        const norm = path.normalize(s.physicalPath).toLowerCase();
        if (!seenPaths.has(norm)) {
          seenPaths.add(norm);
          s.isCliOnly = true;
          // Per Antigravity spec, CLI-only skill folders ignore skills.json exclude lists
          s.isGloballyExcluded = false;
          s.isGloballyEnabled = true;
          s.isEnabled = true;
          skills.push(s);
        }
      }
    }
  }

  skills.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return skills;
}

// Scan local workspace skills: <wsRoot>/{.agents,.agent,_agents,_agent}/skills/ and declared in skills.json
function scanLocalSkills(workspaceRoots = [], seenPaths = new Set()) {
  const localSkills = [];
  if (!workspaceRoots || workspaceRoots.length === 0) return localSkills;

  for (const wsRoot of workspaceRoots) {
    const wsName = path.basename(wsRoot);
    const customDirs = getWorkspaceCustomizationDirs(wsRoot);
    const checkDirs = customDirs.length > 0 ? customDirs : [path.join(wsRoot, '.agents')];

    // 1. Scan skills in each customization directory
    for (const cDir of checkDirs) {
      const wsSkillsPath = path.join(cDir, 'skills');
      if (fs.existsSync(wsSkillsPath)) {
        const found = scanSkillsInDirectory(wsSkillsPath, 'workspace', wsName, workspaceRoots, true, wsName);
        for (const s of found) {
          const norm = path.normalize(s.physicalPath).toLowerCase();
          if (!seenPaths.has(norm)) {
            seenPaths.add(norm);
            localSkills.push(s);
          }
        }
      }
    }

    // 2. Custom entries in skills.json
    const wsSkillsJson = getWorkspaceSkillConfigPath(wsRoot);
    if (fs.existsSync(wsSkillsJson)) {
      const configData = readJsonConfigFile(wsSkillsJson);
      for (const entry of configData.entries || []) {
        const rawPath = typeof entry === 'string' ? entry : entry.path;
        if (!rawPath) continue;
        const resolved = resolveJsonConfigPath(rawPath, wsRoot);
        if (!fs.existsSync(resolved)) continue;

        const norm = path.normalize(resolved).toLowerCase();
        if (seenPaths.has(norm)) {
          continue; // Already scanned as global or builtin!
        }

        const isUnderWs = !path.relative(wsRoot, resolved).startsWith('..') && !path.isAbsolute(path.relative(wsRoot, resolved));
        const label = `${wsName} (skills.json)`;
        const found = scanSkillsInDirectory(resolved, isUnderWs ? 'workspace' : 'imported', label, workspaceRoots, isUnderWs, wsName, entry.include_only);
        for (const s of found) {
          const sNorm = path.normalize(s.physicalPath).toLowerCase();
          if (!seenPaths.has(sNorm)) {
            seenPaths.add(sNorm);
            localSkills.push(s);
          }
        }
      }
    }
  }
  return localSkills;
}

// Scan Built-in skills strictly for the active host target:
// - IDE (.vsix): ~/.gemini/antigravity-ide/builtin/skills
// - Desktop 2.0: ~/.gemini/antigravity/builtin/skills
function scanBuiltinSkills(targetOverride = null) {
  const builtinSkills = [];
  const activeBuiltinRoot = getBuiltinPath(targetOverride);
  const builtinSkillsDir = path.join(activeBuiltinRoot, 'skills');
  if (fs.existsSync(builtinSkillsDir)) {
    try {
      const items = fs.readdirSync(builtinSkillsDir, { withFileTypes: true });
      for (const item of items) {
        if (item.isDirectory()) {
          const skillDir = path.join(builtinSkillsDir, item.name);
          if (getSkillMdPath(skillDir)) {
            const skillInfo = readSkillInfo(skillDir);
            skillInfo.id = `builtin-${item.name}`;
            skillInfo.rawName = item.name;
            skillInfo.isEnabled = true;
            skillInfo.isBuiltin = true;
            skillInfo.isProtected = true;
            skillInfo.scope = 'builtin';
            skillInfo.source = 'builtin';
            skillInfo.sourceLabel = 'Built-in';
            skillInfo.physicalPath = skillDir;
            builtinSkills.push(skillInfo);
          }
        }
      }
    } catch (e) {
      logDebug(`Error scanning builtin skills in ${builtinSkillsDir}: ${e.message}`);
    }
  }
  return builtinSkills;
}

// Scan global workflows
function scanWorkflows(activePath) {
  const workflows = [];
  logDebug(`scanWorkflows: activePath=${activePath}`);

  if (!fs.existsSync(activePath)) {
    try { fs.mkdirSync(activePath, { recursive: true }); } catch (e) {}
    return workflows;
  }

  try {
    const items = fs.readdirSync(activePath, { withFileTypes: true });
    for (const item of items) {
      const activeItemPath = path.join(activePath, item.name);
      if (item.isFile() && item.name.endsWith('.md')) {
        const wfInfo = readWorkflowInfo(activeItemPath);
        wfInfo.id = item.name;
        wfInfo.isEnabled = true;
        wfInfo.physicalPath = activeItemPath;
        workflows.push(wfInfo);
      }
    }
  } catch (e) {
    logDebug(`Error scanning active workflows: ${e.message}`);
  }

  workflows.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return workflows;
}

// Scan local workspace workflows: <wsRoot>/{.agents,.agent,_agents,_agent}/workflows/
function scanLocalWorkflows(workspaceRoots = []) {
  const localWorkflows = [];
  const roots = (Array.isArray(workspaceRoots) && workspaceRoots.length > 0)
    ? workspaceRoots.map(r => (typeof r === 'string' ? r : (r.fsPath || (r.uri ? r.uri.fsPath : '')))).filter(Boolean)
    : (vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders.map(f => f.uri.fsPath) : []);

  if (roots.length === 0) return localWorkflows;
  const seenPaths = new Set();
  
  for (const wsRoot of roots) {
    const wsName = path.basename(wsRoot);
    const customDirs = getWorkspaceCustomizationDirs(wsRoot);
    const checkDirs = customDirs.length > 0 ? customDirs : [path.join(wsRoot, '.agents')];

    for (const cDir of checkDirs) {
      const wsWorkflowsPath = path.join(cDir, 'workflows');
      if (fs.existsSync(wsWorkflowsPath)) {
        try {
          const mdFiles = getMarkdownFilesRecursive(wsWorkflowsPath);
          for (const item of mdFiles) {
            const norm = path.normalize(item.fullPath).toLowerCase();
            if (seenPaths.has(norm)) continue;
            seenPaths.add(norm);

            const wfInfo = readWorkflowInfo(item.fullPath);
            const relNorm = item.relPath.replace(/\\/g, '/');
            wfInfo.id = `local-${wsName}-${relNorm.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
            wfInfo.isEnabled = true;
            wfInfo.isLocal = true;
            wfInfo.workspaceName = wsName;
            wfInfo.physicalPath = item.fullPath;
            localWorkflows.push(wfInfo);
          }
        } catch (e) {
          logDebug(`Error scanning local workflows in ${wsName}: ${e.message}`);
        }
      }
    }
  }
  return localWorkflows;
}

// Scan Built-in workflows from Antigravity IDE
function scanBuiltinWorkflows() {
  const builtinWorkflows = [];
  const dirsToCheck = [
    path.join(getBuiltinPath(), 'workflows'),
    path.join(getBuiltinPath(), 'global_workflows')
  ];
  for (const dir of dirsToCheck) {
    if (fs.existsSync(dir)) {
      try {
        const items = fs.readdirSync(dir, { withFileTypes: true });
        for (const item of items) {
          if (item.isFile() && item.name.endsWith('.md')) {
            const wfFile = path.join(dir, item.name);
            const wfInfo = readWorkflowInfo(wfFile);
            wfInfo.id = `builtin-${item.name}`;
            wfInfo.isEnabled = true;
            wfInfo.isBuiltin = true;
            wfInfo.isProtected = true;
            wfInfo.scope = 'builtin';
            wfInfo.source = 'builtin';
            wfInfo.sourceLabel = 'Built-in';
            wfInfo.physicalPath = wfFile;
            builtinWorkflows.push(wfInfo);
          }
        }
      } catch (e) {
        logDebug(`Error scanning builtin workflows: ${e.message}`);
      }
    }
  }
  return builtinWorkflows;
}

// Helper to match rule names/relative paths in rules.json include_only / exclude (supports with or without .md)
function matchesRuleManifestList(fileName, relPathNorm, patterns) {
  if (!Array.isArray(patterns) || patterns.length === 0) return false;
  const nameLower = String(fileName || '').toLowerCase();
  const stemLower = nameLower.endsWith('.md') ? nameLower.slice(0, -3) : nameLower;
  const relLower = String(relPathNorm || '').replace(/\\/g, '/').toLowerCase();
  const relStemLower = relLower.endsWith('.md') ? relLower.slice(0, -3) : relLower;

  return patterns.some((rawPat) => {
    const pat = String(rawPat || '').trim().replace(/\\/g, '/').toLowerCase();
    if (!pat) return false;
    const patStem = pat.endsWith('.md') ? pat.slice(0, -3) : pat;
    return (
      pat === nameLower ||
      patStem === stemLower ||
      pat === relLower ||
      patStem === relStemLower
    );
  });
}

// Parse rules.json discovery manifest (global or workspace) with inherits, entries, include_only, exclude
function parseRulesJsonManifest(rulesJsonPath, defaultBaseDir, visited = new Set()) {
  const registeredFiles = new Set();
  const excludedFiles = new Set();
  const topExcludePatterns = [];
  const externalRuleFiles = [];

  if (!rulesJsonPath || !fs.existsSync(rulesJsonPath)) {
    return {
      registeredFiles,
      externalRuleFiles,
      isExcluded(fullPath, fileName, relNorm) {
        return excludedFiles.has(path.normalize(fullPath).toLowerCase()) ||
               matchesRuleManifestList(fileName, relNorm, topExcludePatterns);
      }
    };
  }

  const normManifest = path.normalize(rulesJsonPath).toLowerCase();
  if (visited.has(normManifest)) {
    return {
      registeredFiles,
      externalRuleFiles,
      isExcluded: () => false
    };
  }
  visited.add(normManifest);

  const baseDir = defaultBaseDir || getConfigResolutionBaseDir(rulesJsonPath);
  const cfg = readJsonConfigFile(rulesJsonPath);

  if (Array.isArray(cfg.exclude)) {
    topExcludePatterns.push(...cfg.exclude);
  }

  // 1. Process inherits
  for (const inh of cfg.inherits || []) {
    const inhRaw = typeof inh === 'string' ? inh : inh.path;
    if (!inhRaw) continue;
    const resolvedManifest = resolveJsonConfigPath(inhRaw, baseDir);
    if (!fs.existsSync(resolvedManifest)) continue;
    const inhBase = getConfigResolutionBaseDir(resolvedManifest);
    const child = parseRulesJsonManifest(resolvedManifest, inhBase, visited);
    const inhInclude = (typeof inh === 'object' && Array.isArray(inh.include_only)) ? inh.include_only : null;
    const inhExclude = (typeof inh === 'object' && Array.isArray(inh.exclude)) ? inh.exclude : [];

    for (const f of child.externalRuleFiles) {
      if (matchesRuleManifestList(f.name, f.relPath, inhExclude)) continue;
      if (inhInclude && inhInclude.length > 0 && !matchesRuleManifestList(f.name, f.relPath, inhInclude)) continue;
      registeredFiles.add(path.normalize(f.fullPath).toLowerCase());
      externalRuleFiles.push(f);
    }
  }

  // 2. Process entries
  for (const ent of cfg.entries || []) {
    const entRaw = typeof ent === 'string' ? ent : ent.path;
    if (!entRaw) continue;
    const resolved = resolveJsonConfigPath(entRaw, baseDir);
    if (!fs.existsSync(resolved)) continue;

    const entInclude = (typeof ent === 'object' && Array.isArray(ent.include_only)) ? ent.include_only : null;
    const entExclude = (typeof ent === 'object' && Array.isArray(ent.exclude)) ? ent.exclude : [];

    try {
      const st = fs.statSync(resolved);
      if (st.isFile() && resolved.toLowerCase().endsWith('.md')) {
        const fName = path.basename(resolved);
        const normF = path.normalize(resolved).toLowerCase();
        if (matchesRuleManifestList(fName, fName, entExclude)) {
          excludedFiles.add(normF);
        } else {
          registeredFiles.add(normF);
          externalRuleFiles.push({
            fullPath: resolved,
            name: fName,
            relPath: fName,
            sourceLabel: `rules.json (${path.basename(path.dirname(resolved))})`
          });
        }
      } else if (st.isDirectory()) {
        const mdFiles = getMarkdownFilesRecursive(resolved);
        for (const item of mdFiles) {
          const relNorm = item.relPath.replace(/\\/g, '/');
          const isNested = relNorm.includes('/');
          const normF = path.normalize(item.fullPath).toLowerCase();

          if (matchesRuleManifestList(item.name, relNorm, entExclude)) {
            excludedFiles.add(normF);
            continue;
          }
          if (entInclude && entInclude.length > 0) {
            if (!matchesRuleManifestList(item.name, relNorm, entInclude)) continue;
            registeredFiles.add(normF);
            externalRuleFiles.push({
              fullPath: item.fullPath,
              name: item.name,
              relPath: relNorm,
              sourceLabel: `rules.json (${path.basename(resolved)})`
            });
          } else if (!isNested) {
            // Without include_only, entries scan 1 level deep per Antigravity spec
            registeredFiles.add(normF);
            externalRuleFiles.push({
              fullPath: item.fullPath,
              name: item.name,
              relPath: relNorm,
              sourceLabel: `rules.json (${path.basename(resolved)})`
            });
          }
        }
      }
    } catch (_) {}
  }

  return {
    registeredFiles,
    externalRuleFiles,
    isExcluded(fullPath, fileName, relNorm) {
      return excludedFiles.has(path.normalize(fullPath).toLowerCase()) ||
             matchesRuleManifestList(fileName, relNorm, topExcludePatterns);
    }
  };
}

// Scan all rules across Global (GEMINI.md, AGENTS.md, ~/.gemini/config/rules, rules.json), Builtin, Workspaces, and Plugins
function scanAllRules(workspaceRoots, plugins) {
  const allRules = [];
  const seenRulePaths = new Set();
  const homeDir = os.homedir();
  const geminiConfigDir = path.join(homeDir, '.gemini', 'config');
  const globalManifest = parseRulesJsonManifest(path.join(geminiConfigDir, 'rules.json'), geminiConfigDir);

  function buildRuleRecord(baseFields, inspected, scopeActive = true, isExcludedByManifest = false) {
    return {
      ...baseFields,
      description: inspected.description,
      isEmpty: inspected.isEmpty,
      rawBytes: inspected.rawBytes,
      effectiveBytes: inspected.effectiveBytes,
      loadedBytes: inspected.loadedBytes,
      truncatedBytes: inspected.truncatedBytes,
      loadedPercent: inspected.loadedPercent,
      isTruncated: inspected.isTruncated,
      trigger: inspected.trigger,
      invalidTriggerValue: inspected.invalidTriggerValue,
      activationMode: inspected.activationMode,
      globs: inspected.globs,
      isSkippedByEngine: Boolean(inspected.isSkippedByEngine),
      skipReason: inspected.skipReason || '',
      includedPaths: inspected.includedPaths || [],
      isExcludedByManifest,
      _scopeActive: Boolean(scopeActive)
    };
  }

  // 1A. Global standalone rules (~/.gemini/GEMINI.md, ~/.gemini/AGENTS.md, plus ~/.gemini/config/GEMINI.md & AGENTS.md if present)
  const globalStandaloneCandidates = [
    {
      id: 'global-gemini-md',
      name: 'GEMINI.md',
      displayName: 'GEMINI.md (Global)',
      fullPath: path.join(homeDir, '.gemini', 'GEMINI.md'),
      fallbackDesc: 'Global GEMINI.md rules for AI agents',
      emptyDesc: 'Empty global rule file (0 bytes — not injected into context)',
      isProtected: true
    },
    {
      id: 'global-agents-md',
      name: 'AGENTS.md',
      displayName: 'AGENTS.md (Global)',
      fullPath: path.join(homeDir, '.gemini', 'AGENTS.md'),
      fallbackDesc: 'Global AGENTS.md rules for AI agents',
      emptyDesc: 'Empty global rule file (0 bytes — not injected into context)',
      isProtected: true
    },
    {
      id: 'global-config-gemini-md',
      name: 'GEMINI.md',
      displayName: 'config/GEMINI.md (Global)',
      fullPath: path.join(geminiConfigDir, 'GEMINI.md'),
      fallbackDesc: 'Global config GEMINI.md rules for AI agents',
      emptyDesc: 'Empty global rule file (0 bytes — not injected into context)',
      isProtected: true
    },
    {
      id: 'global-config-agents-md',
      name: 'AGENTS.md',
      displayName: 'config/AGENTS.md (Global)',
      fullPath: path.join(geminiConfigDir, 'AGENTS.md'),
      fallbackDesc: 'Global config AGENTS.md rules for AI agents',
      emptyDesc: 'Empty global rule file (0 bytes — not injected into context)',
      isProtected: true
    }
  ];

  for (const cand of globalStandaloneCandidates) {
    if (fs.existsSync(cand.fullPath)) {
      const normKey = path.normalize(cand.fullPath).toLowerCase();
      if (seenRulePaths.has(normKey)) continue;
      seenRulePaths.add(normKey);

      const inspected = inspectRuleFile(cand.fullPath, {
        requireTrigger: false,
        fallbackDescription: cand.fallbackDesc
      });
      if (inspected.isEmpty) {
        inspected.description = cand.emptyDesc;
      }
      const isExcl = globalManifest.isExcluded(cand.fullPath, cand.name, cand.name);
      allRules.push(buildRuleRecord({
        id: cand.id,
        name: cand.name,
        displayName: cand.displayName,
        physicalPath: cand.fullPath,
        source: 'global',
        sourceLabel: 'Global',
        isGlobal: true,
        isProtected: cand.isProtected
      }, inspected, true, isExcl));
    }
  }

  // 1B. Global modular rules (~/.gemini/config/rules/*.md and ~/.gemini/config/rules.json)
  const globalRulesDir = path.join(geminiConfigDir, 'rules');
  if (fs.existsSync(globalRulesDir)) {
    try {
      const mdFiles = getMarkdownFilesRecursive(globalRulesDir);
      for (const item of mdFiles) {
        const normKey = path.normalize(item.fullPath).toLowerCase();
        if (seenRulePaths.has(normKey)) continue;
        seenRulePaths.add(normKey);

        const relNorm = item.relPath.replace(/\\/g, '/');
        const isNested = relNorm.includes('/');
        const isReg = globalManifest.registeredFiles.has(normKey);
        const isExcl = globalManifest.isExcluded(item.fullPath, item.name, relNorm);
        const inspected = inspectRuleFile(item.fullPath, {
          requireTrigger: true,
          isNestedDepth: isNested,
          registeredInManifest: isReg
        });
        allRules.push(buildRuleRecord({
          id: `global-rule-${relNorm.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
          name: item.name,
          displayName: item.relPath !== item.name ? `${relNorm} (Global)` : `${item.name} (Global)`,
          physicalPath: item.fullPath,
          source: 'global',
          sourceLabel: 'Global (~/.gemini/config/rules)',
          isGlobal: true,
          isProtected: false
        }, inspected, true, isExcl));
      }
    } catch (e) {
      logDebug(`Error scanning global modular rules: ${e.message}`);
    }
  }

  for (const ext of globalManifest.externalRuleFiles) {
    const normKey = path.normalize(ext.fullPath).toLowerCase();
    if (seenRulePaths.has(normKey)) continue;
    seenRulePaths.add(normKey);
    const isExcl = globalManifest.isExcluded(ext.fullPath, ext.name, ext.relPath);
    const inspected = inspectRuleFile(ext.fullPath, {
      requireTrigger: true,
      isNestedDepth: false,
      registeredInManifest: true
    });
    allRules.push(buildRuleRecord({
      id: `global-manifest-rule-${ext.relPath.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
      name: ext.name,
      displayName: `${ext.relPath} (Global)`,
      physicalPath: ext.fullPath,
      source: 'global',
      sourceLabel: ext.sourceLabel || 'Global (rules.json)',
      isGlobal: true,
      isProtected: false
    }, inspected, true, isExcl));
  }

  // 2. Builtin rules (if any in builtin/rules or antigravity-ide/rules)
  const builtinRulesDirs = [
    path.join(getBuiltinPath(), 'rules'),
    path.join(getAntigravityIdePath(), 'rules')
  ];
  for (const bDir of builtinRulesDirs) {
    if (fs.existsSync(bDir)) {
      try {
        const mdFiles = getMarkdownFilesRecursive(bDir);
        for (const item of mdFiles) {
          const normKey = path.normalize(item.fullPath).toLowerCase();
          if (seenRulePaths.has(normKey)) continue;
          seenRulePaths.add(normKey);

          const inspected = inspectRuleFile(item.fullPath, {
            requireTrigger: false,
            fallbackDescription: 'Built-in Antigravity rule'
          });
          allRules.push(buildRuleRecord({
            id: `builtin-${item.name}`,
            name: item.name,
            displayName: `${item.name} (Built-in)`,
            physicalPath: item.fullPath,
            source: 'builtin',
            sourceLabel: 'Built-in',
            isBuiltin: true,
            isProtected: true
          }, inspected, true, false));
        }
      } catch (e) {}
    }
  }

  // 3. Workspace project rules (walks up from wsRoot to git repository root per Antigravity spec)
  if (workspaceRoots && workspaceRoots.length > 0) {
    for (const wsRoot of workspaceRoots) {
      const wsName = path.basename(wsRoot);
      const ancestorDirs = getAncestorDirsUpToRepoRoot(wsRoot);

      for (const ancDir of ancestorDirs) {
        const ancLabel = path.normalize(ancDir).toLowerCase() === path.normalize(wsRoot).toLowerCase()
          ? wsName
          : `${wsName} ← ${path.basename(ancDir)}`;

        const customDirs = getWorkspaceCustomizationDirs(ancDir);
        const checkDirs = customDirs.length > 0 ? customDirs : [path.join(ancDir, '.agents')];

        // Collect all rules.json manifests at this ancestor level
        const levelManifests = [];
        for (const cDir of checkDirs) {
          const rJson = path.join(cDir, 'rules.json');
          if (fs.existsSync(rJson)) {
            levelManifests.push(parseRulesJsonManifest(rJson, ancDir));
          }
        }
        const rootRulesJson = path.join(ancDir, 'rules.json');
        if (fs.existsSync(rootRulesJson)) {
          levelManifests.push(parseRulesJsonManifest(rootRulesJson, ancDir));
        }

        const isRegisteredInWs = (normP) => levelManifests.some((m) => m.registeredFiles.has(normP));
        const isExcludedInWs = (fullP, fName, relN) =>
          globalManifest.isExcluded(fullP, fName, relN) ||
          levelManifests.some((m) => m.isExcluded(fullP, fName, relN));

        // 3A. Standalone root rule files (<dir>/AGENTS.md and <dir>/GEMINI.md)
        const rootRuleCandidates = ['AGENTS.md', 'GEMINI.md'];
        for (const rFile of rootRuleCandidates) {
          const fullP = path.join(ancDir, rFile);
          if (fs.existsSync(fullP)) {
            const normKey = path.normalize(fullP).toLowerCase();
            if (seenRulePaths.has(normKey)) continue;
            seenRulePaths.add(normKey);

            const inspected = inspectRuleFile(fullP, {
              requireTrigger: false,
              fallbackDescription: `Project rule in ${ancLabel}`
            });
            const isExcl = isExcludedInWs(fullP, rFile, rFile);
            allRules.push(buildRuleRecord({
              id: `ws-${ancLabel}-${rFile.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`,
              name: rFile,
              displayName: `${rFile} (${ancLabel})`,
              physicalPath: fullP,
              source: 'workspace',
              sourceLabel: ancLabel,
              workspaceName: wsName,
              isWorkspace: true,
              isGlobal: false,
              isProtected: false
            }, inspected, true, isExcl));
          }
        }

        // 3B. Customization directories (<dir>/.agents/AGENTS.md, GEMINI.md, and <dir>/.agents/rules/*.md)
        for (const cDir of checkDirs) {
          const baseFolder = path.basename(cDir);

          for (const rFile of rootRuleCandidates) {
            const cStandalone = path.join(cDir, rFile);
            if (fs.existsSync(cStandalone)) {
              const normKey = path.normalize(cStandalone).toLowerCase();
              if (seenRulePaths.has(normKey)) continue;
              seenRulePaths.add(normKey);

              const inspected = inspectRuleFile(cStandalone, {
                requireTrigger: false,
                fallbackDescription: `Project rule in ${ancLabel}/${baseFolder}`
              });
              const isExcl = isExcludedInWs(cStandalone, rFile, rFile);
              allRules.push(buildRuleRecord({
                id: `ws-${ancLabel}-${baseFolder}-${rFile.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`,
                name: rFile,
                displayName: `${baseFolder}/${rFile} (${ancLabel})`,
                physicalPath: cStandalone,
                source: 'workspace',
                sourceLabel: ancLabel,
                workspaceName: wsName,
                isWorkspace: true,
                isGlobal: false,
                isProtected: false
              }, inspected, true, isExcl));
            }
          }

          const wsRulesDir = path.join(cDir, 'rules');
          if (fs.existsSync(wsRulesDir)) {
            try {
              const mdFiles = getMarkdownFilesRecursive(wsRulesDir);
              for (const item of mdFiles) {
                const normKey = path.normalize(item.fullPath).toLowerCase();
                if (seenRulePaths.has(normKey)) continue;
                seenRulePaths.add(normKey);

                const relNorm = item.relPath.replace(/\\/g, '/');
                const isNested = relNorm.includes('/');
                const isReg = isRegisteredInWs(normKey);
                const isExcl = isExcludedInWs(item.fullPath, item.name, relNorm);
                const inspected = inspectRuleFile(item.fullPath, {
                  requireTrigger: true,
                  isNestedDepth: isNested,
                  registeredInManifest: isReg
                });

                allRules.push(buildRuleRecord({
                  id: `ws-${ancLabel}-${baseFolder}-${relNorm.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
                  name: item.name,
                  displayName: item.relPath !== item.name ? `${relNorm} (${ancLabel})` : `${item.name} (${ancLabel})`,
                  physicalPath: item.fullPath,
                  source: 'workspace',
                  sourceLabel: ancLabel,
                  workspaceName: wsName,
                  isWorkspace: true,
                  isGlobal: false,
                  isProtected: false
                }, inspected, true, isExcl));
              }
            } catch (e) {
              logDebug(`Error scanning rules in ${wsRulesDir}: ${e.message}`);
            }
          }
        }

        // 3C. External rules explicitly declared in workspace rules.json
        for (const m of levelManifests) {
          for (const ext of m.externalRuleFiles) {
            const normKey = path.normalize(ext.fullPath).toLowerCase();
            if (seenRulePaths.has(normKey)) continue;
            seenRulePaths.add(normKey);
            const isExcl = isExcludedInWs(ext.fullPath, ext.name, ext.relPath);
            const inspected = inspectRuleFile(ext.fullPath, {
              requireTrigger: true,
              isNestedDepth: false,
              registeredInManifest: true
            });
            allRules.push(buildRuleRecord({
              id: `ws-${ancLabel}-manifest-${ext.relPath.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
              name: ext.name,
              displayName: `${ext.relPath} (${ancLabel})`,
              physicalPath: ext.fullPath,
              source: 'workspace',
              sourceLabel: `${ancLabel} (rules.json)`,
              workspaceName: wsName,
              isWorkspace: true,
              isGlobal: false,
              isProtected: false
            }, inspected, true, isExcl));
          }
        }
      }
    }
  }

  // 4. Plugin rules (strictly exported from <plugin>/rules/)
  if (plugins && plugins.length > 0) {
    for (const p of plugins) {
      if (p.rules && p.rules.length > 0) {
        for (const r of p.rules) {
          const normKey = path.normalize(r.physicalPath).toLowerCase();
          if (seenRulePaths.has(normKey)) continue;
          seenRulePaths.add(normKey);

          const isExcl = globalManifest.isExcluded(r.physicalPath, r.name, r.id);
          allRules.push({
            id: `plugin-${p.id}-${r.id}`,
            name: r.name,
            displayName: r.displayName || r.name,
            description: r.description || '',
            physicalPath: r.physicalPath,
            source: 'plugin',
            sourceLabel: p.displayName || p.name,
            pluginId: p.id,
            pluginDisplayName: p.displayName || p.name,
            isPlugin: true,
            isGlobal: false,
            isProtected: Boolean(p.isBuiltin || p.isProtected),
            isEmpty: Boolean(r.isEmpty),
            rawBytes: r.rawBytes || 0,
            effectiveBytes: r.effectiveBytes || 0,
            loadedBytes: r.loadedBytes || 0,
            truncatedBytes: r.truncatedBytes || 0,
            loadedPercent: typeof r.loadedPercent === 'number' ? r.loadedPercent : 100,
            isTruncated: Boolean(r.isTruncated),
            trigger: r.trigger || '',
            invalidTriggerValue: r.invalidTriggerValue || '',
            activationMode: r.activationMode || 'always_on',
            globs: r.globs || '',
            isSkippedByEngine: Boolean(r.isSkippedByEngine),
            skipReason: r.skipReason || '',
            includedPaths: r.includedPaths || [],
            isExcludedByManifest: isExcl,
            _scopeActive: Boolean(p.isEnabled)
          });
        }
      }
    }
  }

  // 5. Link @[label](path) includes and finalize exact in-context window activation (`isEnabled`)
  const includedByActiveRule = new Map();
  const includedByAnyScopedRule = new Map();

  for (const r of allRules) {
    if (r.isEmpty || r.isSkippedByEngine || r.isExcludedByManifest) continue;
    if (Array.isArray(r.includedPaths) && r.includedPaths.length > 0) {
      for (const incP of r.includedPaths) {
        const incKey = path.normalize(incP).toLowerCase();
        if (!includedByAnyScopedRule.has(incKey)) {
          includedByAnyScopedRule.set(incKey, r.displayName || r.name);
        }
        if (r._scopeActive && r.activationMode !== 'manual') {
          includedByActiveRule.set(incKey, r.displayName || r.name);
        }
      }
    }
  }

  for (const r of allRules) {
    const normKey = path.normalize(r.physicalPath).toLowerCase();
    const scopeActive = Boolean(r._scopeActive);
    delete r._scopeActive;

    r.scopeActive = scopeActive;
    r.includedByRule = includedByActiveRule.get(normKey) || includedByAnyScopedRule.get(normKey) || '';
    r.isInlinedViaInclude = Boolean(scopeActive && includedByActiveRule.has(normKey));
    r.isManualOnly = r.activationMode === 'manual';

    if (!scopeActive || r.isEmpty || r.isSkippedByEngine || r.isExcludedByManifest) {
      r.isEnabled = false;
    } else if (r.activationMode === 'manual') {
      // Manual rules are never auto-loaded as standalone <RULE> blocks in the prompt window
      // (they require explicit @mention, or their body is already inlined inside an active parent rule)
      r.isEnabled = false;
    } else {
      r.isEnabled = true;
    }
  }

  allRules.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return allRules;
}

// Scan all MCP servers across Global, Built-in, Workspaces, and Plugins
function scanAllMcpServers(workspaceRoots, plugins) {
  const allMcp = [];

  function parseMcpFile(filePath, source, sourceLabel, isEnabled = true, pluginId = null, isProtected = false, isBuiltin = false) {
    if (!fs.existsSync(filePath)) return;
    try {
      const content = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (content && content.mcpServers && typeof content.mcpServers === 'object') {
        for (const [serverName, conf] of Object.entries(content.mcpServers)) {
          if (allMcp.some(m => m.name === serverName && m.physicalPath.toLowerCase() === filePath.toLowerCase())) {
            continue;
          }
          const isExplicitlyDisabled = conf.disabled === true || conf.enabled === false;
          const activeStatus = isEnabled && !isExplicitlyDisabled;
          allMcp.push({
            id: `${source}-${serverName}`,
            name: serverName,
            displayName: serverName,
            command: conf.command || '',
            args: Array.isArray(conf.args) ? conf.args : [],
            env: conf.env || {},
            serverUrl: conf.serverUrl || '',
            physicalPath: filePath,
            source: source,
            sourceLabel: sourceLabel,
            pluginId: pluginId,
            enabled: !isExplicitlyDisabled,
            isEnabled: activeStatus,
            isProtected: isProtected,
            isBuiltin: isBuiltin,
            isWorkspace: source === 'workspace',
            isPlugin: source === 'plugin'
          });
        }
      }
    } catch (e) {
      logDebug(`Error parsing MCP file ${filePath}: ${e.message}`);
    }
  }

  const homeDir = os.homedir();
  const ideMcpPath = path.join(getAntigravityIdePath(), 'mcp_config.json');
  const geminiConfigMcp = path.join(homeDir, '.gemini', 'config', 'mcp_config.json');
  const ideMode = isIdeRuntime();

  if (ideMode) {
    parseMcpFile(ideMcpPath, 'global', 'Global (IDE)', true, null, false, false);
    if (fs.existsSync(geminiConfigMcp) && geminiConfigMcp.toLowerCase() !== ideMcpPath.toLowerCase()) {
      parseMcpFile(geminiConfigMcp, 'global', 'Global', true, null, false, false);
    }
  } else {
    parseMcpFile(geminiConfigMcp, 'global', 'Global', true, null, false, false);
  }

  // 3. Builtin / System level (only if actually in active host's builtin folder)
  const builtinMcp = path.join(getBuiltinPath(), 'mcp_config.json');
  if (fs.existsSync(builtinMcp)) {
    parseMcpFile(builtinMcp, 'builtin', 'Built-in', true, null, true, true);
  }

  if (workspaceRoots && workspaceRoots.length > 0) {
    for (const wsRoot of workspaceRoots) {
      const wsName = path.basename(wsRoot);
      const customDirs = getWorkspaceCustomizationDirs(wsRoot);
      const checkDirs = customDirs.length > 0 ? customDirs : [path.join(wsRoot, '.agents')];
      for (const cDir of checkDirs) {
        parseMcpFile(path.join(cDir, 'mcp_config.json'), 'workspace', wsName, true, null, false, false);
      }
      parseMcpFile(path.join(wsRoot, 'mcp_config.json'), 'workspace', wsName, true, null, false, false);
    }
  }

  if (plugins && plugins.length > 0) {
    for (const p of plugins) {
      const pPath = p.physicalPath || '';
      if (pPath) {
        const primaryMcp = path.join(pPath, 'mcp_config.json');
        const altMcp = path.join(pPath, 'mcp.json');
        const targetMcpFile = fs.existsSync(primaryMcp) ? primaryMcp : (fs.existsSync(altMcp) ? altMcp : null);
        if (targetMcpFile) {
          parseMcpFile(targetMcpFile, 'plugin', p.displayName || p.name, p.isEnabled, p.id, Boolean(p.isBuiltin || p.isProtected), Boolean(p.isBuiltin));
        }
      }
    }
  }

  allMcp.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return allMcp;
}

// Scan all Hooks across Global, Builtin, Workspaces, and Plugins
function scanAllHooks(workspaceRoots, plugins) {
  const allHooks = [];

  function parseHooksFile(filePath, source, sourceLabel, isPluginEnabled = true, pluginId = null, isProtected = false, isBuiltin = false) {
    if (!fs.existsSync(filePath)) return;
    try {
      const content = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (content && typeof content === 'object') {
        for (const [hookName, hookData] of Object.entries(content)) {
          if (typeof hookData !== 'object' || hookData === null) continue;
          
          const events = [];
          ['PreToolUse', 'PostToolUse', 'PreInvocation', 'PostInvocation', 'Stop'].forEach(ev => {
            if (hookData[ev]) events.push(ev);
          });

          let cmd = '';
          for (const ev of events) {
            const arr = hookData[ev];
            if (Array.isArray(arr) && arr.length > 0) {
              const item = arr[0];
              if (item.command) cmd = item.command;
              else if (Array.isArray(item.hooks) && item.hooks.length > 0 && item.hooks[0].command) {
                cmd = item.hooks[0].command;
              }
              if (cmd) break;
            }
          }

          const isHookActive = hookData.enabled !== false;
          allHooks.push({
            id: `${source}-${hookName}`,
            name: hookName,
            displayName: hookName,
            command: cmd,
            events: events,
            enabled: isHookActive,
            isHookActive: isHookActive,
            isEnabled: isPluginEnabled && isHookActive,
            physicalPath: filePath,
            source: source,
            sourceLabel: sourceLabel,
            pluginId: pluginId,
            isProtected: isProtected,
            isBuiltin: isBuiltin,
            isWorkspace: source === 'workspace',
            isPlugin: source === 'plugin'
          });
        }
      }
    } catch (e) {
      logDebug(`Error parsing hooks file ${filePath}: ${e.message}`);
    }
  }

  const homeDir = os.homedir();
  parseHooksFile(path.join(homeDir, '.gemini', 'config', 'hooks.json'), 'global', 'Global', true, null, false, false);
  parseHooksFile(path.join(getBuiltinPath(), 'hooks.json'), 'builtin', 'Built-in', true, null, true, true);
  if (isIdeRuntime()) {
    parseHooksFile(path.join(getAntigravityIdePath(), 'hooks.json'), 'builtin', 'IDE Config', true, null, true, true);
  }

  if (workspaceRoots && workspaceRoots.length > 0) {
    for (const wsRoot of workspaceRoots) {
      const wsName = path.basename(wsRoot);
      const customDirs = getWorkspaceCustomizationDirs(wsRoot);
      const checkDirs = customDirs.length > 0 ? customDirs : [path.join(wsRoot, '.agents')];
      for (const cDir of checkDirs) {
        parseHooksFile(path.join(cDir, 'hooks.json'), 'workspace', wsName, true, null, false, false);
      }
      parseHooksFile(path.join(wsRoot, 'hooks.json'), 'workspace', wsName, true, null, false, false);
    }
  }

  if (plugins && plugins.length > 0) {
    for (const p of plugins) {
      const pPath = p.physicalPath || '';
      if (pPath) {
        parseHooksFile(path.join(pPath, 'hooks.json'), 'plugin', p.displayName || p.name, p.isEnabled, p.id, Boolean(p.isBuiltin || p.isProtected), Boolean(p.isBuiltin));
      }
    }
  }

  allHooks.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return allHooks;
}

// Compute statistics counts
function getContextStats(activePlugins, activeSkills, activeWorkflows, allRules, allMcp, allHooks) {
  let activePluginsCount = activePlugins.filter(p => p.isEnabled).length;
  let totalPluginsCount = activePlugins.length;

  let skillsCount = activeSkills.filter(s => s.isEnabled).length;
  let workflowsCount = activeWorkflows.filter(w => w.isEnabled).length;
  let rulesCount = (allRules || []).filter(r => r.isEnabled).length;
  let mcpCount = (allMcp || []).filter(m => m.isEnabled).length;
  let hooksCount = (allHooks || []).filter(h => h.isEnabled).length;

  return {
    activePlugins: activePluginsCount,
    totalPlugins: totalPluginsCount,
    skills: skillsCount,
    rules: rulesCount,
    workflows: workflowsCount,
    mcp: mcpCount,
    hooks: hooksCount
  };
}

// Collect all connected external folders from plugins.json and skills.json (global and workspaces)
function getConnectedFolders(workspaceRoots = []) {
  const list = [];
  const globalPluginsJson = getGlobalPluginsJsonPath();
  const globalSkillsJson = getGlobalSkillsJsonPath();

  if (fs.existsSync(globalPluginsJson)) {
    const data = readJsonConfigFile(globalPluginsJson);
    const normDefault = path.normalize(getActivePluginsPath()).toLowerCase();
    (data.entries || []).forEach(e => {
      const p = typeof e === 'string' ? e : e.path;
      if (p) {
        const resolved = resolveJsonConfigPath(p, path.dirname(globalPluginsJson));
        if (path.normalize(resolved).toLowerCase() === normDefault) {
          // Default global plugins folder is not an external repository chip
          return;
        }
        if (fs.existsSync(path.join(resolved, 'plugin.json')) || fs.existsSync(path.join(resolved, 'SKILL.md'))) {
          // Individual item override, not a repository folder
          return;
        }
        const fName = path.basename(resolved) || p;
        list.push({
          type: 'plugin',
          category: 'plugins',
          scope: 'global',
          sourceFile: globalPluginsJson,
          configuredPath: p,
          path: resolved,
          physicalPath: resolved,
          exists: fs.existsSync(resolved),
          label: fName,
          folderName: fName
        });
      }
    });
  }

  if (fs.existsSync(globalSkillsJson)) {
    const data = readJsonConfigFile(globalSkillsJson);
    (data.entries || []).forEach(e => {
      const p = typeof e === 'string' ? e : e.path;
      if (p) {
        const resolved = resolveJsonConfigPath(p, path.dirname(globalSkillsJson));
        if (fs.existsSync(path.join(resolved, 'plugin.json')) || fs.existsSync(path.join(resolved, 'SKILL.md'))) {
          // Individual item override, not a repository folder
          return;
        }
        const fName = path.basename(resolved) || p;
        list.push({
          type: 'skill',
          category: 'skills',
          scope: 'global',
          sourceFile: globalSkillsJson,
          configuredPath: p,
          path: resolved,
          physicalPath: resolved,
          exists: fs.existsSync(resolved),
          label: fName,
          folderName: fName
        });
      }
    });
  }

  if (workspaceRoots && workspaceRoots.length > 0) {
    for (const wsRoot of workspaceRoots) {
      const wsName = path.basename(wsRoot);
      const wsPluginsJson = getWorkspacePluginConfigPath(wsRoot);
      const wsSkillsJson = getWorkspaceSkillConfigPath(wsRoot);

      if (fs.existsSync(wsPluginsJson)) {
        const data = readJsonConfigFile(wsPluginsJson);
        (data.entries || []).forEach(e => {
          const p = typeof e === 'string' ? e : e.path;
          if (p) {
            const resolved = resolveJsonConfigPath(p, wsRoot);
            if (fs.existsSync(path.join(resolved, 'plugin.json')) || fs.existsSync(path.join(resolved, 'SKILL.md'))) {
              // Individual item override in workspace, not a repository folder
              return;
            }
            const fName = path.basename(resolved) || p;
            list.push({
              type: 'plugin',
              category: 'plugins',
              scope: 'workspace',
              workspaceName: wsName,
              workspaceRoot: wsRoot,
              sourceFile: wsPluginsJson,
              configuredPath: p,
              path: resolved,
              physicalPath: resolved,
              exists: fs.existsSync(resolved),
              label: `${wsName}: ${fName}`,
              folderName: fName
            });
          }
        });
      }

      if (fs.existsSync(wsSkillsJson)) {
        const data = readJsonConfigFile(wsSkillsJson);
        (data.entries || []).forEach(e => {
          const p = typeof e === 'string' ? e : e.path;
          if (p) {
            const resolved = resolveJsonConfigPath(p, wsRoot);
            if (fs.existsSync(path.join(resolved, 'plugin.json')) || fs.existsSync(path.join(resolved, 'SKILL.md'))) {
              // Individual item override in workspace, not a repository folder
              return;
            }
            const fName = path.basename(resolved) || p;
            list.push({
              type: 'skill',
              category: 'skills',
              scope: 'workspace',
              workspaceName: wsName,
              workspaceRoot: wsRoot,
              sourceFile: wsSkillsJson,
              configuredPath: p,
              path: resolved,
              physicalPath: resolved,
              exists: fs.existsSync(resolved),
              label: `${wsName}: ${fName}`,
              folderName: fName
            });
          }
        });
      }
    }
  }

  return list;
}

let _cachedLiveContext = null;
let _cachedCliPlugins = null;

function queryAgyCliPlugins(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && _cachedCliPlugins && (now - _cachedCliPlugins.timestamp < 5000)) {
    return _cachedCliPlugins.data;
  }
  const homeBin = path.join(os.homedir(), '.gemini', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy');
  const candidates = fs.existsSync(homeBin) ? [homeBin, 'agy'] : ['agy'];

  for (const bin of candidates) {
    try {
      const stdout = execFileSync(bin, ['plugin', 'list', '--json'], {
        encoding: 'utf8',
        timeout: 1800,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      const parsed = JSON.parse(stdout);
      if (Array.isArray(parsed)) {
        _cachedCliPlugins = { timestamp: now, data: parsed };
        return parsed;
      }
    } catch (_) {}
  }
  return null;
}

function collectConfigHealthWarnings(workspaceRoots = []) {
  const warnings = [];
  const checkConfig = (cfgPath, label) => {
    if (!cfgPath || !fs.existsSync(cfgPath)) return;
    const cfg = readJsonConfigFile(cfgPath);
    const baseDir = getConfigResolutionBaseDir(cfgPath);
    for (const entry of cfg.entries || []) {
      const rawP = typeof entry === 'string' ? entry : entry.path;
      if (!rawP) continue;
      const resolved = resolveJsonConfigPath(rawP, baseDir);
      if (!fs.existsSync(resolved)) {
        warnings.push({
          type: 'missing_path',
          scope: label,
          configPath: cfgPath,
          entryPath: rawP,
          resolvedPath: resolved
        });
        continue;
      }
      if (typeof entry === 'object' && Array.isArray(entry.exclude)) {
        for (const pat of entry.exclude) {
          const s = String(pat || '').trim();
          if (!s || /[*?^$\[\]()+|\\]/.test(s)) continue;
          if (!fs.existsSync(path.join(resolved, s))) {
            warnings.push({
              type: 'orphan_exclude',
              scope: label,
              configPath: cfgPath,
              entryPath: resolved,
              pattern: s
            });
          }
        }
      }
    }
  };

  checkConfig(getGlobalPluginsJsonPath(), 'Global plugins.json');
  checkConfig(getGlobalSkillsJsonPath(), 'Global skills.json');
  for (const wsRoot of workspaceRoots || []) {
    if (!wsRoot) continue;
    const wsName = path.basename(wsRoot);
    checkConfig(getWorkspacePluginConfigPath(wsRoot), `${wsName} plugins.json`);
    checkConfig(getWorkspaceSkillConfigPath(wsRoot), `${wsName} skills.json`);
  }
  return warnings;
}

function scanIdeLiveContext(forceRefresh = false, workspaceRoots = [], precomputedData = null, targetOverride = null) {
  try {
    const ideMode = isIdeRuntime(targetOverride);
    const targetKey = ideMode ? 'ide' : 'desktop';
    const now = Date.now();
    if (!forceRefresh && _cachedLiveContext && _cachedLiveContext.targetKey === targetKey && (now - (_cachedLiveContext.timestamp || 0) < 2000)) {
      return _cachedLiveContext.result;
    }

    let conversationId = null;
    let updatedAt = 0;
    let activeModel = null;
    let lastInputTokens = null;

    // 1A. Check brain/<uuid>/.system_generated/logs/transcript.jsonl for the active host
    const brainDir = ideMode
      ? path.join(os.homedir(), '.gemini', 'antigravity-ide', 'brain')
      : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');

    if (fs.existsSync(brainDir)) {
      try {
        const entries = fs.readdirSync(brainDir, { withFileTypes: true });
        let latestTranscript = null;
        for (const ent of entries) {
          if (!ent.isDirectory() || ent.name === 'tempmediaStorage') continue;
          const tPath = path.join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
          if (fs.existsSync(tPath)) {
            try {
              const st = fs.statSync(tPath);
              if (st.mtimeMs > updatedAt) {
                updatedAt = st.mtimeMs;
                conversationId = ent.name;
                latestTranscript = { path: tPath, size: st.size };
              }
            } catch (_) {}
          }
        }

        if (latestTranscript && latestTranscript.size > 0) {
          const readLen = Math.min(latestTranscript.size, 65536);
          let fd = null;
          try {
            fd = fs.openSync(latestTranscript.path, 'r');
            const buf = Buffer.alloc(readLen);
            fs.readSync(fd, buf, 0, readLen, Math.max(0, latestTranscript.size - readLen));
            const lines = buf.toString('utf8').split('\n').filter(Boolean);
            for (let i = lines.length - 1; i >= 0; i--) {
              try {
                const obj = JSON.parse(lines[i]);
                if (obj && obj.model && !activeModel) activeModel = obj.model;
                if (obj && typeof obj.input_tokens === 'number' && lastInputTokens === null) {
                  lastInputTokens = obj.input_tokens + (typeof obj.cache_read_tokens === 'number' ? obj.cache_read_tokens : 0);
                }
                if (activeModel && lastInputTokens !== null) break;
              } catch (_) {}
            }
          } finally {
            if (fd !== null) {
              try { fs.closeSync(fd); } catch (_) {}
            }
          }
        }
      } catch (_) {}
    }

    // 1B. In IDE mode, also inspect ~/.gemini/antigravity-ide/conversations/*.db if newer
    if (ideMode) {
      const ideConvDir = path.join(os.homedir(), '.gemini', 'antigravity-ide', 'conversations');
      if (fs.existsSync(ideConvDir)) {
        try {
          const files = fs.readdirSync(ideConvDir);
          for (const file of files) {
            if (!file.endsWith('.db') && !file.endsWith('.done')) continue;
            const fullP = path.join(ideConvDir, file);
            try {
              const st = fs.statSync(fullP);
              if (st.mtimeMs > updatedAt) {
                updatedAt = st.mtimeMs;
                conversationId = file.replace(/^\./, '').replace(/\.(db|done)$/, '');
              }
            } catch (_) {}
          }
        } catch (_) {}
      }
    }

    // 2. Gather deterministic active context for the target host
    let plugins = precomputedData && Array.isArray(precomputedData.plugins) ? precomputedData.plugins : null;
    let skills = precomputedData && Array.isArray(precomputedData.skills) ? precomputedData.skills : null;
    let rules = precomputedData && Array.isArray(precomputedData.rules) ? precomputedData.rules : null;
    let mcpServers = precomputedData && Array.isArray(precomputedData.mcpServers) ? precomputedData.mcpServers : null;

    if (!plugins || !skills) {
      const globalPlugins = scanPlugins(getActivePluginsPath(), workspaceRoots, targetKey);
      const builtinPlugins = scanBuiltinPlugins(workspaceRoots, targetKey);
      const seenP = new Set([
        ...globalPlugins.map(p => path.normalize(p.physicalPath).toLowerCase()),
        ...builtinPlugins.map(p => path.normalize(p.physicalPath).toLowerCase())
      ]);
      const localPlugins = scanLocalPlugins(workspaceRoots, seenP, targetKey);
      plugins = [...globalPlugins, ...localPlugins, ...builtinPlugins];

      const bSkills = scanBuiltinSkills(targetKey);
      const gSkills = scanSkills(getActiveSkillsPath(), workspaceRoots);
      const seenS = new Set([
        ...bSkills.map(s => path.normalize(s.physicalPath).toLowerCase()),
        ...gSkills.map(s => path.normalize(s.physicalPath).toLowerCase())
      ]);
      const lSkills = scanLocalSkills(workspaceRoots, seenS);
      const pSkills = [];
      for (const p of plugins) {
        for (const s of p.skills || []) {
          pSkills.push({ ...s, isPlugin: true, isEnabled: p.isEnabled });
        }
      }
      skills = [...gSkills, ...lSkills, ...bSkills, ...pSkills];
      rules = scanAllRules(workspaceRoots, plugins);
      mcpServers = scanAllMcpServers(workspaceRoots, plugins);
    }

    // Enrich with cached ground-truth verification from `agy` CLI (`plugin list --json` & `plugin validate --json`)
    const oracleResult = engineOracle.applyEngineOracleToData({ plugins, skills, rules, mcpServers }, targetKey);

    const cliPlugins = (!ideMode && forceRefresh)
      ? queryAgyCliPlugins(true)
      : (!ideMode && _cachedCliPlugins ? _cachedCliPlugins.data : null);
    const enabledPlugins = (plugins || []).filter(p => p.isEnabled);
    const activePlugins = enabledPlugins.map(p => p.rawId || p.id || p.name);

    const enabledSkills = (skills || []).filter(s => s.isEnabled && !s.isSkippedByEngine);
    const promptSkills = ideMode ? enabledSkills : enabledSkills.filter(s => !s.disableModelInvocation);
    const manualOnlySkills = ideMode ? [] : enabledSkills.filter(s => s.disableModelInvocation);

    const activeRules = (rules || []).filter(r => r.isEnabled);
    const alwaysOnActiveRules = activeRules.filter(r => !r.isBuiltin && (r.activationMode === 'always_on' || !r.activationMode));
    const rulesLoadedBytes = alwaysOnActiveRules.reduce((acc, r) => acc + (r.loadedBytes || 0), 0);
    const rulesEstimatedTokens = Math.ceil(rulesLoadedBytes / 4);
    const rulesOverBudget = rulesEstimatedTokens > RULES_AGGREGATE_TOKEN_BUDGET;
    const truncatedRulesCount = activeRules.filter(r => r.isTruncated).length;
    const skippedRulesCount = (rules || []).filter(r => r.isSkippedByEngine && r.scopeActive !== false).length;
    const manualRulesCount = (rules || []).filter(r => r.isManualOnly && r.scopeActive !== false).length;

    const activeMcp = (mcpServers || []).filter(m => m.isEnabled);
    const configWarnings = collectConfigHealthWarnings(workspaceRoots);

    // Flag plugins whose config.json (Desktop 2.0) and plugin.json (IDE) states diverge
    for (const p of plugins || []) {
      if (p.crossHostMismatch && p.source === 'global') {
        configWarnings.push({
          type: 'cross_host_mismatch',
          scope: 'IDE ↔ 2.0',
          pluginName: p.displayName || p.name || p.id
        });
      }
    }

    // Surface any toggle/scanner divergences against `agy` CLI engine
    for (const div of oracleResult.divergences || []) {
      configWarnings.push({
        type: div.type,
        scope: 'Scanner ↔ agy',
        pluginName: div.itemName,
        reason: div.reason
      });
    }

    if (rulesOverBudget) {
      configWarnings.push({
        type: 'rules_budget_exceeded',
        scope: 'Rules Budget',
        estimatedTokens: rulesEstimatedTokens,
        budgetTokens: RULES_AGGREGATE_TOKEN_BUDGET
      });
    }

    const result = {
      available: true,
      runtimeTarget: targetKey,
      conversationId: conversationId || null,
      updatedAt: updatedAt || now,
      activeModel,
      lastInputTokens,
      cliVerified: Boolean(oracleResult.cliAvailable || Array.isArray(cliPlugins)),
      activePlugins,
      skillsCount: promptSkills.length,
      manualOnlySkillsCount: manualOnlySkills.length,
      rulesCount: activeRules.length,
      rulesLoadedBytes,
      rulesEstimatedTokens,
      rulesTokenBudget: RULES_AGGREGATE_TOKEN_BUDGET,
      rulesPerFileByteLimit: RULE_PER_FILE_BYTE_LIMIT,
      rulesOverBudget,
      truncatedRulesCount,
      skippedRulesCount,
      manualRulesCount,
      mcpCount: activeMcp.length,
      skillsSample: promptSkills.slice(0, 12).map(s => s.name || s.id),
      engineDivergences: oracleResult.divergences || [],
      engineFindings: oracleResult.findings || [],
      configWarnings
    };

    _cachedLiveContext = {
      targetKey,
      timestamp: now,
      result
    };

    return result;
  } catch (err) {
    logDebug(`scanIdeLiveContext error: ${err.message}`);
    return { available: false, error: err.message };
  }
}

module.exports = {
  scanConflicts,
  scanPlugins,
  scanLocalPlugins,
  scanBuiltinPlugins,
  scanSkills,
  scanLocalSkills,
  scanBuiltinSkills,
  scanWorkflows,
  scanLocalWorkflows,
  scanBuiltinWorkflows,
  scanAllRules,
  scanAllMcpServers,
  scanAllHooks,
  getContextStats,
  getConnectedFolders,
  scanIdeLiveContext
};


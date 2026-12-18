let vscode;
try {
  vscode = require('vscode');
} catch (e) {
  vscode = require('./vscodeShim');
}
const path = require('path');
const fs = require('fs');
const os = require('os');
const { getTranslation } = require('../locales/translations');
const {
  logDebug,
  safeMoveDir,
  getAntigravityConfig,
  saveAntigravityConfig,
  setAntigravityPluginEnabled,
  removeAntigravityPluginFromConfig,
  setPluginManifestDisabled,
  getActivePluginsPath,
  getGlobalPluginsJsonPath,
  getGlobalSkillsJsonPath,
  getWorkspacePluginConfigPath,
  getWorkspaceSkillConfigPath,
  readJsonConfigFile,
  resolveJsonConfigPath,
  addEntryToJsonConfig,
  removeEntryFromJsonConfig,
  addExcludeToJsonConfig,
  removeExcludeFromJsonConfig,
  cleanupOrphanedExcludesInJsonConfig,
  ensureDefaultPluginsFolderInGlobalConfig,
  cleanupDefaultPluginsFolderInGlobalConfig,
  getBuiltinPath,
  getBuiltinPaths,
  getAntigravityIdePath,
  isIdeRuntime,
  isDshRuntime,
  isSubpathOf,
  isSameOrSubpathOf,
  getConfigResolutionBaseDir,
  getAntigravityPluginConfigState,
  getSkillMdPath,
  sharedArtifactCore
} = require('./fsUtils');

// Native toggle global plugin:
// For Default Global plugins (~/.gemini/config/plugins): Default Discovery ignores entry.exclude,
// so writes disabled to plugin.json (IDE), config.json (Desktop), and root exclude in plugins.json.
// For Connected Library plugins (E:\AI\plugins or any entries): MUST NOT set disabled in plugin.json
// or enabled: false in config.json (which act as universal machine-wide blacklists).
// Instead, toggles strictly via entry.exclude in plugins.json, allowing per-project overrides (Case C4)!
async function togglePluginGlobal(pluginId, enable, lang, physicalPath = null) {
  let targetDir = physicalPath;
  if ((!targetDir || !fs.existsSync(targetDir)) && pluginId && pluginId.startsWith('builtin-plugin-')) {
    const rawDirName = pluginId.slice('builtin-plugin-'.length);
    const candidateBuiltinDir = path.join(getBuiltinPath(), 'plugins', rawDirName);
    if (fs.existsSync(candidateBuiltinDir)) {
      targetDir = candidateBuiltinDir;
    }
  }

  const builtinDirs = getBuiltinPaths();
  const isBuiltinPluginPath = Boolean(
    targetDir && builtinDirs.some((bp) => isSubpathOf(targetDir, path.join(bp, 'plugins')))
  );

  if (isBuiltinPluginPath) {
    // Built-in plugins are read-only on disk; Antigravity 2.0 / CLI toggles them strictly via config.json
    if (isIdeRuntime()) {
      throw new Error(getTranslation('cannotModifyBuiltin', lang));
    }
    const builtinDirName = path.basename(targetDir);
    let builtinManifestName = null;
    try {
      const pJson = JSON.parse(fs.readFileSync(path.join(targetDir, 'plugin.json'), 'utf8'));
      if (pJson && pJson.name) builtinManifestName = pJson.name;
    } catch (_) {}
    setAntigravityPluginEnabled(builtinDirName, enable);
    if (builtinManifestName && builtinManifestName !== builtinDirName) {
      removeAntigravityPluginFromConfig(builtinManifestName);
    }
    if (pluginId && pluginId !== builtinDirName && pluginId !== builtinManifestName) {
      removeAntigravityPluginFromConfig(pluginId);
    }
    return;
  }

  if ((pluginId && String(pluginId).toLowerCase().startsWith('builtin-')) || isProtectedResource(targetDir)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }

  // 1. Resolve physical path of plugin directory
  const activePluginsPath = getActivePluginsPath();
  if (!targetDir || !fs.existsSync(targetDir)) {
    const defaultPath = path.join(activePluginsPath, pluginId);
    if (fs.existsSync(defaultPath)) {
      targetDir = defaultPath;
    }
  }

  if (!targetDir || !fs.existsSync(targetDir)) {
    const globalPluginsJson = getGlobalPluginsJsonPath();
    const cfg = readJsonConfigFile(globalPluginsJson);
    const baseDir = getConfigResolutionBaseDir(globalPluginsJson);
    if (cfg && cfg.entries) {
      for (const ent of cfg.entries) {
        const entPath = typeof ent === 'string' ? ent : ent.path;
        if (entPath) {
          const resolved = resolveJsonConfigPath(entPath, baseDir);
          const candidate = path.join(resolved, pluginId);
          if (fs.existsSync(candidate)) {
            targetDir = candidate;
            break;
          }
        }
      }
    }
  }

  const isDefaultGlobal = !!(targetDir && isSubpathOf(targetDir, activePluginsPath));
  const dirName = targetDir ? path.basename(targetDir) : pluginId;
  let manifestName = null;
  if (targetDir && fs.existsSync(targetDir)) {
    try {
      const pJson = JSON.parse(fs.readFileSync(path.join(targetDir, 'plugin.json'), 'utf8'));
      if (pJson.name) manifestName = pJson.name;
    } catch (_) {}
  }

  const globalPluginsJson = getGlobalPluginsJsonPath();
  const namesToSync = [...new Set([dirName, manifestName, pluginId].filter(Boolean))];

  if (isDefaultGlobal) {
    // 2. Standard Global: Write to plugin.json (Antigravity IDE source of truth)
    if (targetDir && fs.existsSync(targetDir)) {
      setPluginManifestDisabled(targetDir, !enable);
    }

    // 3. Write to config.json (Antigravity Desktop 2.0 / CLI, keyed by directory name)
    setAntigravityPluginEnabled(dirName, enable);
    if (manifestName && manifestName !== dirName) {
      removeAntigravityPluginFromConfig(manifestName);
    }
    if (pluginId && pluginId !== dirName && pluginId !== manifestName) {
      removeAntigravityPluginFromConfig(pluginId);
    }

    // 4. Sync with global plugins.json exclude list
    if (enable) {
      for (const n of namesToSync) {
        removeExcludeFromJsonConfig(globalPluginsJson, n, targetDir);
      }
    } else {
      addExcludeToJsonConfig(globalPluginsJson, dirName, targetDir);
    }
  } else {
    // Connected Library Plugin:
    // Keep plugin.json manifest clean (disabled: false) so projects can load it
    if (targetDir && fs.existsSync(targetDir)) {
      setPluginManifestDisabled(targetDir, false);
    }

    // Clean any machine-wide killswitch from config.json
    removeAntigravityPluginFromConfig(dirName);
    if (manifestName) removeAntigravityPluginFromConfig(manifestName);
    if (pluginId) removeAntigravityPluginFromConfig(pluginId);

    // Sync strictly via entry.exclude (by directory name per Antigravity json_configs spec)
    if (enable) {
      for (const n of namesToSync) {
        removeExcludeFromJsonConfig(globalPluginsJson, n, targetDir);
      }
    } else {
      addExcludeToJsonConfig(globalPluginsJson, dirName, targetDir);
    }
  }
  cleanupOrphanedExcludesInJsonConfig(globalPluginsJson);
}

// Toggle plugin for a specific project (or multiple project folders) via .agents/plugins.json
async function togglePluginProject(wsRootOrRoots, pluginPhysicalPath, pluginId, action, lang) {
  if ((pluginId && pluginId.startsWith('builtin-')) || isProtectedResource(pluginPhysicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!wsRootOrRoots || (Array.isArray(wsRootOrRoots) && wsRootOrRoots.length === 0)) {
    throw new Error(lang === 'ru' ? 'Нет открытой рабочей области.' : 'No open workspace folder.');
  }
  const roots = Array.isArray(wsRootOrRoots) ? wsRootOrRoots : [wsRootOrRoots];
  const activePluginsPath = getActivePluginsPath();
  const isDefaultGlobal = !!(pluginPhysicalPath && isSubpathOf(pluginPhysicalPath, activePluginsPath));
  const dirName = pluginPhysicalPath ? path.basename(pluginPhysicalPath) : pluginId;
  const idToUse = pluginId || dirName;

  // If enabling a Connected Library plugin for a project while config.json has a machine-wide enabled: false,
  // migrate that machine-wide block into global plugins.json entry.exclude so project override works!
  if ((action === 'enable' || action === true) && !isDefaultGlobal && pluginPhysicalPath) {
    const cfgState = getAntigravityPluginConfigState(dirName);
    if (cfgState.hasExplicitState && cfgState.enabled === false) {
      addExcludeToJsonConfig(getGlobalPluginsJsonPath(), dirName, pluginPhysicalPath);
      removeAntigravityPluginFromConfig(dirName);
    }
  }

  for (const wsRoot of roots) {
    if (!wsRoot) continue;
    const configPath = getWorkspacePluginConfigPath(wsRoot);

    if (action === 'enable' || action === true) {
      addEntryToJsonConfig(configPath, pluginPhysicalPath, {}, wsRoot);
      removeExcludeFromJsonConfig(configPath, idToUse, pluginPhysicalPath);
      removeExcludeFromJsonConfig(configPath, dirName, pluginPhysicalPath);
    } else if (action === 'disable' || action === false) {
      removeEntryFromJsonConfig(configPath, pluginPhysicalPath);
      addExcludeToJsonConfig(configPath, dirName, pluginPhysicalPath);
    } else if (action === 'reset' || action === 'default') {
      removeEntryFromJsonConfig(configPath, pluginPhysicalPath);
      removeExcludeFromJsonConfig(configPath, idToUse, pluginPhysicalPath);
      removeExcludeFromJsonConfig(configPath, dirName, pluginPhysicalPath);
    }
  }
}

// Helper to check if a path or resource is protected (strict directory boundary & exact system global rule paths)
function isProtectedResource(physicalPath) {
  if (!physicalPath) return false;
  const normTarget = path.normalize(path.resolve(physicalPath)).toLowerCase();
  const homeDir = os.homedir();
  const dshHome = process.env.DSH_HOME || path.join(homeDir, '.dsh');
  const protectedGlobalRules = [
    path.join(homeDir, '.gemini', 'GEMINI.md'),
    path.join(homeDir, '.gemini', 'AGENTS.md'),
    path.join(homeDir, '.gemini', 'config', 'GEMINI.md'),
    path.join(homeDir, '.gemini', 'config', 'AGENTS.md'),
    path.join(dshHome, 'AGENTS.md')
  ];
  if (protectedGlobalRules.some((p) => path.normalize(p).toLowerCase() === normTarget)) {
    return true;
  }
  const builtinDirs = [...getBuiltinPaths()];
  if (typeof getAntigravityIdePath === 'function') {
    builtinDirs.push(path.join(getAntigravityIdePath(), 'rules'));
  }
  if (builtinDirs.some((bp) => bp && isSameOrSubpathOf(physicalPath, bp))) {
    return true;
  }
  return false;
}

// Toggle skill globally via ~/.gemini/config/skills.json exclude list
async function toggleSkillGlobal(skillName, enable, lang, altName = null, physicalPath = null) {
  const lowerName = (skillName || '').toLowerCase();

  if (
    lowerName.startsWith('builtin-') ||
    isProtectedResource(physicalPath)
  ) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  const globalSkillsJson = getGlobalSkillsJsonPath();
  const dirName = physicalPath ? path.basename(physicalPath) : skillName;
  if (enable) {
    removeExcludeFromJsonConfig(globalSkillsJson, dirName, physicalPath);
    if (skillName && skillName !== dirName) removeExcludeFromJsonConfig(globalSkillsJson, skillName, physicalPath);
    if (altName) removeExcludeFromJsonConfig(globalSkillsJson, altName, physicalPath);
  } else {
    addExcludeToJsonConfig(globalSkillsJson, dirName, physicalPath);
  }
  cleanupOrphanedExcludesInJsonConfig(globalSkillsJson);
}

// Toggle skill for a project (or multiple project folders): 'enable' (add to entries), 'disable' (add to exclude), 'reset' (clear override)
async function toggleSkillProject(wsRootOrRoots, skillPhysicalPath, skillName, action, lang) {
  if (!wsRootOrRoots || (Array.isArray(wsRootOrRoots) && wsRootOrRoots.length === 0)) {
    throw new Error(lang === 'ru' ? 'Нет открытой рабочей области.' : 'No open workspace folder.');
  }
  const lowerName = String(skillName || '').toLowerCase();
  if (lowerName.startsWith('builtin-') || isProtectedResource(skillPhysicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  const roots = Array.isArray(wsRootOrRoots) ? wsRootOrRoots : [wsRootOrRoots];
  for (const wsRoot of roots) {
    if (!wsRoot) continue;
    const configPath = getWorkspaceSkillConfigPath(wsRoot);
    const dirName = skillPhysicalPath ? path.basename(skillPhysicalPath) : skillName;
    const nameToUse = skillName || dirName;

    if (action === 'enable' || action === 'include' || action === true) {
      addEntryToJsonConfig(configPath, skillPhysicalPath, {}, wsRoot);
      removeExcludeFromJsonConfig(configPath, nameToUse, skillPhysicalPath);
      removeExcludeFromJsonConfig(configPath, dirName, skillPhysicalPath);
    } else if (action === 'disable' || action === 'exclude' || action === false) {
      removeEntryFromJsonConfig(configPath, skillPhysicalPath);
      addExcludeToJsonConfig(configPath, dirName, skillPhysicalPath);
    } else if (action === 'reset' || action === 'default') {
      removeEntryFromJsonConfig(configPath, skillPhysicalPath);
      removeExcludeFromJsonConfig(configPath, nameToUse, skillPhysicalPath);
      removeExcludeFromJsonConfig(configPath, dirName, skillPhysicalPath);
    }
  }
}

// Connect an external folder to plugins.json or skills.json
async function connectFolder(arg1, arg2, arg3, arg4, arg5) {
  let category, folderPath, wsRoot, lang;
  if (arg1 === 'workspace' || arg1 === 'global') {
    // 5-arg signature: (targetType, category, folderPath, wsRoot, lang)
    category = arg2;
    folderPath = arg3;
    wsRoot = arg1 === 'workspace' ? arg4 : null;
    lang = arg5 || 'en';
  } else {
    // 4-arg signature: (category, folderPath, wsRoot, lang)
    category = arg1;
    folderPath = arg2;
    wsRoot = arg3 || null;
    lang = arg4 || 'en';
  }

  if (!folderPath || !fs.existsSync(folderPath)) {
    throw new Error(lang === 'ru' ? 'Указанная папка не существует.' : 'Selected folder does not exist.');
  }

  const isPlugin = category === 'plugin' || category === 'plugins';
  let configPath = '';
  if (wsRoot) {
    configPath = isPlugin ? getWorkspacePluginConfigPath(wsRoot) : getWorkspaceSkillConfigPath(wsRoot);
    addEntryToJsonConfig(configPath, folderPath, {}, wsRoot);
  } else {
    configPath = isPlugin ? getGlobalPluginsJsonPath() : getGlobalSkillsJsonPath();
    addEntryToJsonConfig(configPath, folderPath);
    if (isPlugin) {
      ensureDefaultPluginsFolderInGlobalConfig();
    }
  }
}

// Disconnect/remove an external folder from plugins.json or skills.json
async function disconnectFolder(sourceFile, configuredPath, lang) {
  if (!sourceFile || !fs.existsSync(sourceFile)) {
    throw new Error(lang === 'ru' ? 'Конфигурационный файл не найден.' : 'Config file not found.');
  }
  removeEntryFromJsonConfig(sourceFile, configuredPath);
  if (path.resolve(sourceFile).toLowerCase() === path.resolve(getGlobalPluginsJsonPath()).toLowerCase()) {
    cleanupDefaultPluginsFolderInGlobalConfig();
  }
}

// Backward-compatible generic toggle action (invokes native methods without file moving)
async function toggleItem(activePath, storagePath, itemId, enable, lang, category, physicalPath = null) {
  if (category === 'plugin') {
    await togglePluginGlobal(itemId, enable, lang, physicalPath);
    return;
  }
  if ((itemId && String(itemId).toLowerCase().startsWith('builtin-')) || isProtectedResource(physicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (category === 'skill') {
    await toggleSkillGlobal(itemId, enable, lang, null, physicalPath);
  }
}

function matchesArrayHookEntry(h, idx, hookName) {
  if (!h || typeof h !== 'object') return false;
  const effectiveName = h.name || h.id || `Hook ${idx + 1}`;
  return h.name === hookName || h.id === hookName || effectiveName === hookName;
}

// Toggle hook enabled flag directly in hooks.json
async function toggleHook(physicalPath, hookName, enabled, lang) {
  if (isProtectedResource(physicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!fs.existsSync(physicalPath)) {
    throw new Error(`File not found: ${physicalPath}`);
  }
  const content = JSON.parse(fs.readFileSync(physicalPath, 'utf8'));
  if (Array.isArray(content)) {
    const item = content.find((h, idx) => matchesArrayHookEntry(h, idx, hookName));
    if (item) item.enabled = enabled;
  } else if (content && Array.isArray(content.hooks)) {
    const item = content.hooks.find((h, idx) => matchesArrayHookEntry(h, idx, hookName));
    if (item) item.enabled = enabled;
  } else if (content && content[hookName]) {
    content[hookName].enabled = enabled;
  }
  sharedArtifactCore.writeJsonAtomicSync(physicalPath, content);
}

// Delete hook from hooks.json
async function deleteHook(physicalPath, hookName, lang) {
  if (isProtectedResource(physicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!fs.existsSync(physicalPath)) {
    throw new Error(`File not found: ${physicalPath}`);
  }
  let content = JSON.parse(fs.readFileSync(physicalPath, 'utf8'));
  if (Array.isArray(content)) {
    content = content.filter((h, idx) => !matchesArrayHookEntry(h, idx, hookName));
  } else if (content && Array.isArray(content.hooks)) {
    content.hooks = content.hooks.filter((h, idx) => !matchesArrayHookEntry(h, idx, hookName));
  } else if (content && content[hookName]) {
    delete content[hookName];
  }
  sharedArtifactCore.writeJsonAtomicSync(physicalPath, content);
}

// Toggle MCP server enabled/disabled
async function toggleMcpServer(physicalPath, serverName, enabled, lang) {
  if (isProtectedResource(physicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!fs.existsSync(physicalPath)) {
    throw new Error(`File not found: ${physicalPath}`);
  }
  const content = JSON.parse(fs.readFileSync(physicalPath, 'utf8'));
  const serversMap = content && (content.mcpServers || content.servers);
  if (serversMap && serversMap[serverName]) {
    if (enabled) {
      delete serversMap[serverName].disabled;
      if (serversMap[serverName].enabled === false) {
        delete serversMap[serverName].enabled;
      }
    } else {
      serversMap[serverName].disabled = true;
    }
    sharedArtifactCore.writeJsonAtomicSync(physicalPath, content);
  }
}

// Delete MCP server from mcp_config.json
async function deleteMcpServer(physicalPath, serverName, lang) {
  if (isProtectedResource(physicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!fs.existsSync(physicalPath)) {
    throw new Error(`File not found: ${physicalPath}`);
  }
  const content = JSON.parse(fs.readFileSync(physicalPath, 'utf8'));
  const serversMap = content && (content.mcpServers || content.servers);
  if (serversMap && serversMap[serverName]) {
    delete serversMap[serverName];
    sharedArtifactCore.writeJsonAtomicSync(physicalPath, content);
  }
}

// Move MCP server between mcp_config.json files
async function moveMcpServer(serverName, sourcePath, targetPath, lang, options = {}) {
  if (isProtectedResource(sourcePath) || isProtectedResource(targetPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source file not found: ${sourcePath}`);
  }
  if (path.resolve(sourcePath).toLowerCase() === path.resolve(targetPath).toLowerCase()) {
    const msg = getTranslation('alreadyInFolder', lang).replace('{itemId}', serverName);
    if (options && options.returnStatus) {
      return { success: false, alreadyInFolder: true, message: msg };
    }
    throw new Error(msg);
  }
  const srcContent = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  const srcServers = srcContent && (srcContent.mcpServers || srcContent.servers);
  if (!srcServers || !srcServers[serverName]) {
    throw new Error(`MCP server "${serverName}" not found in source.`);
  }
  const serverConfig = srcServers[serverName];

  // Target file
  let tgtContent = { mcpServers: {} };
  if (fs.existsSync(targetPath)) {
    const rawTgt = fs.readFileSync(targetPath, 'utf8');
    if (rawTgt.trim().length > 0) {
      try {
        tgtContent = JSON.parse(rawTgt);
      } catch (e) {
        throw new Error(`Invalid JSON in target file "${targetPath}": ${e.message}`);
      }
      if (!tgtContent || typeof tgtContent !== 'object' || Array.isArray(tgtContent)) {
        throw new Error(`Target file "${targetPath}" must contain a JSON object.`);
      }
      if (!tgtContent.mcpServers && !tgtContent.servers) tgtContent.mcpServers = {};
    }
  } else {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const tgtServers = tgtContent.mcpServers || tgtContent.servers;
  const overwrite = Boolean(options && options.overwrite);
  if (Object.prototype.hasOwnProperty.call(tgtServers, serverName) && !overwrite) {
    const msg = getTranslation('overwritePrompt', lang).replace('{itemId}', serverName);
    if (options && options.returnStatus) {
      return { success: false, conflict: true, filename: serverName, targetPath, message: msg };
    }
    throw new Error(msg);
  }

  tgtServers[serverName] = serverConfig;
  delete srcServers[serverName];

  sharedArtifactCore.writeJsonAtomicSync(targetPath, tgtContent);
  sharedArtifactCore.writeJsonAtomicSync(sourcePath, srcContent);
  return { success: true, targetPath, filename: serverName };
}

// Move hook between hooks.json files (supports object map, { hooks: [...] }, and [...] array formats)
async function moveHook(hookName, sourcePath, targetPath, lang, options = {}) {
  if (isProtectedResource(sourcePath) || isProtectedResource(targetPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source file not found: ${sourcePath}`);
  }
  if (path.resolve(sourcePath).toLowerCase() === path.resolve(targetPath).toLowerCase()) {
    const msg = getTranslation('alreadyInFolder', lang).replace('{itemId}', hookName);
    if (options && options.returnStatus) {
      return { success: false, alreadyInFolder: true, message: msg };
    }
    throw new Error(msg);
  }
  let srcContent = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  let hookConfig = null;
  let hookFromArray = false;

  if (Array.isArray(srcContent)) {
    const idx = srcContent.findIndex((h, i) => matchesArrayHookEntry(h, i, hookName));
    if (idx === -1) throw new Error(`Hook "${hookName}" not found in source.`);
    hookConfig = srcContent[idx];
    srcContent.splice(idx, 1);
    hookFromArray = true;
  } else if (srcContent && Array.isArray(srcContent.hooks)) {
    const idx = srcContent.hooks.findIndex((h, i) => matchesArrayHookEntry(h, i, hookName));
    if (idx === -1) throw new Error(`Hook "${hookName}" not found in source.`);
    hookConfig = srcContent.hooks[idx];
    srcContent.hooks.splice(idx, 1);
    hookFromArray = true;
  } else if (srcContent && srcContent[hookName]) {
    hookConfig = srcContent[hookName];
    delete srcContent[hookName];
  } else {
    throw new Error(`Hook "${hookName}" not found in source.`);
  }

  // Target file
  let tgtContent = hookFromArray ? { hooks: [] } : {};
  if (fs.existsSync(targetPath)) {
    const rawTgt = fs.readFileSync(targetPath, 'utf8');
    if (rawTgt.trim().length > 0) {
      try {
        tgtContent = JSON.parse(rawTgt);
      } catch (e) {
        throw new Error(`Invalid JSON in target file "${targetPath}": ${e.message}`);
      }
      if (!tgtContent || typeof tgtContent !== 'object') {
        throw new Error(`Target file "${targetPath}" must contain a JSON object or array.`);
      }
    }
  } else {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const overwrite = Boolean(options && options.overwrite);
  const existingIdxInArray = (arr) => arr.findIndex((h, i) => matchesArrayHookEntry(h, i, hookName));
  let hasCollision = false;
  if (Array.isArray(tgtContent)) {
    hasCollision = existingIdxInArray(tgtContent) !== -1;
  } else if (tgtContent && Array.isArray(tgtContent.hooks)) {
    hasCollision = existingIdxInArray(tgtContent.hooks) !== -1;
  } else {
    hasCollision = Object.prototype.hasOwnProperty.call(tgtContent, hookName);
  }

  if (hasCollision && !overwrite) {
    const msg = getTranslation('overwritePrompt', lang).replace('{itemId}', hookName);
    if (options && options.returnStatus) {
      return { success: false, conflict: true, filename: hookName, targetPath, message: msg };
    }
    throw new Error(msg);
  }

  if (Array.isArray(tgtContent)) {
    const itemToPush = (hookConfig && typeof hookConfig === 'object' && (hookConfig.name || hookConfig.id))
      ? hookConfig
      : { id: hookName, name: hookName, ...(hookConfig || {}) };
    const existingIdx = existingIdxInArray(tgtContent);
    if (existingIdx !== -1) tgtContent[existingIdx] = itemToPush;
    else tgtContent.push(itemToPush);
  } else if (tgtContent && Array.isArray(tgtContent.hooks)) {
    const itemToPush = (hookConfig && typeof hookConfig === 'object' && (hookConfig.name || hookConfig.id))
      ? hookConfig
      : { id: hookName, name: hookName, ...(hookConfig || {}) };
    const existingIdx = existingIdxInArray(tgtContent.hooks);
    if (existingIdx !== -1) tgtContent.hooks[existingIdx] = itemToPush;
    else tgtContent.hooks.push(itemToPush);
  } else {
    tgtContent[hookName] = hookConfig;
  }

  sharedArtifactCore.writeJsonAtomicSync(targetPath, tgtContent);
  sharedArtifactCore.writeJsonAtomicSync(sourcePath, srcContent);
  return { success: true, targetPath, filename: hookName };
}

const WINDOWS_RESERVED_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// Create new resource (plugin, skill, workflow, rule)
async function createItem(data, lang) {
  const {
    category,
    targetType,
    targetId,
    name,
    displayName,
    description,
    version,
    author,
    repository,
    createScripts,
    createExamples,
    createDocs,
    createResources,
    activePluginsPath,
    activeSkillsPath,
    activeWorkflowsPath
  } = data;

  const rawName = String(name || '').trim();
  const safeBaseName = path.basename(rawName);
  if (
    !rawName
    || rawName === '.'
    || rawName === '..'
    || /[\\/]/.test(rawName)
    || safeBaseName !== rawName
    || WINDOWS_RESERVED_DEVICE_RE.test(safeBaseName)
  ) {
    throw new Error(getTranslation('invalidPaths', lang));
  }

  let targetDir = '';
  let expectedBaseRoot = '';
  if (targetType === 'global') {
    if (category === 'skill') {
      expectedBaseRoot = activeSkillsPath;
      targetDir = activeSkillsPath ? path.join(activeSkillsPath, safeBaseName) : '';
    } else if (category === 'workflow') {
      expectedBaseRoot = activeWorkflowsPath;
      targetDir = activeWorkflowsPath || '';
    } else if (category === 'plugin') {
      expectedBaseRoot = activePluginsPath;
      targetDir = activePluginsPath ? path.join(activePluginsPath, safeBaseName) : '';
    } else if (category === 'rule') {
      throw new Error(lang === 'ru' 
        ? 'Создание глобальных правил заблокировано: система поддерживает только 2 глобальных системных файла правил (GEMINI.md и AGENTS.md).' 
        : 'Global rule creation is locked: only 2 system global rule files are supported (GEMINI.md and AGENTS.md).');
    }
  } else if (targetType === 'workspace') {
    const wsRoot = targetId;
    if (!wsRoot) throw new Error(getTranslation('invalidPaths', lang));
    expectedBaseRoot = wsRoot;
    if (category === 'plugin') targetDir = path.join(wsRoot, '.agents', 'plugins', safeBaseName);
    else if (category === 'skill') targetDir = path.join(wsRoot, '.agents', 'skills', safeBaseName);
    else if (category === 'workflow') targetDir = path.join(wsRoot, '.agents', 'workflows');
    else if (category === 'rule') targetDir = path.join(wsRoot, '.agents', 'rules');
  } else if (targetType === 'plugin') {
    let pluginDir = targetId;
    if (pluginDir && !path.isAbsolute(pluginDir)) {
      const candidateGlobal = activePluginsPath ? path.join(activePluginsPath, pluginDir) : '';
      if (candidateGlobal && fs.existsSync(candidateGlobal)) {
        pluginDir = candidateGlobal;
      }
    }
    if (!pluginDir || !path.isAbsolute(pluginDir) || !fs.existsSync(pluginDir)) {
      throw new Error(lang === 'ru' ? 'Целевая папка плагина не найдена.' : 'Target plugin folder not found.');
    }
    expectedBaseRoot = pluginDir;
    if (category === 'skill') targetDir = path.join(pluginDir, 'skills', safeBaseName);
    else if (category === 'rule') targetDir = path.join(pluginDir, 'rules');
  } else if (targetType === 'connected') {
    const parentDir = targetId;
    if (!parentDir) throw new Error(getTranslation('invalidPaths', lang));
    expectedBaseRoot = parentDir;
    if (category === 'plugin') targetDir = path.join(parentDir, safeBaseName);
    else if (category === 'skill') targetDir = path.join(parentDir, safeBaseName);
    else if (category === 'workflow') targetDir = path.join(parentDir, 'workflows');
    else if (category === 'rule') targetDir = path.join(parentDir, 'rules');
  }

  if (!targetDir || !expectedBaseRoot || !isSameOrSubpathOf(targetDir, expectedBaseRoot)) {
    throw new Error(getTranslation('invalidPaths', lang));
  }
  if (isProtectedResource(targetDir)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }

  const escapeYaml = sharedArtifactCore.escapeYamlDoubleQuoted;

  if (category === 'workflow') {
    const workflowFile = path.join(targetDir, `${safeBaseName}.md`);
    if (fs.existsSync(workflowFile)) {
      throw new Error(`File ${safeBaseName}.md already exists in destination.`);
    }
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const cleanTitle = displayName || safeBaseName;
    const nameField = displayName ? `name: "${escapeYaml(displayName)}"\n` : '';
    const content = `---
${nameField}description: "${escapeYaml(description || cleanTitle)}"
---

#### ${cleanTitle}

## Шаги / Steps
1. Шаг первый...
`;
    sharedArtifactCore.writeFileAtomicSync(workflowFile, content);
    vscode.window.showInformationMessage(`Workflow "${safeBaseName}" created successfully.`);
  } else if (category === 'rule') {
    const ruleFile = path.join(targetDir, `${safeBaseName}.md`);
    if (fs.existsSync(ruleFile)) {
      throw new Error(`File ${safeBaseName}.md already exists in destination.`);
    }
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const cleanTitle = displayName || safeBaseName;
    const content = `---
trigger: always_on
description: "${escapeYaml(description || cleanTitle)}"
---

# ${cleanTitle}

## Правила / Rules
- Описание правила...
`;
    sharedArtifactCore.writeFileAtomicSync(ruleFile, content);
    vscode.window.showInformationMessage(`Rule "${safeBaseName}" created successfully.`);
  } else {
    if (fs.existsSync(targetDir)) {
      throw new Error(`Folder "${safeBaseName}" already exists in destination.`);
    }
    fs.mkdirSync(targetDir, { recursive: true });
    if (category === 'plugin') {
      fs.mkdirSync(path.join(targetDir, 'skills'), { recursive: true });
      fs.mkdirSync(path.join(targetDir, 'rules'), { recursive: true });
      const manifest = {
        name: safeBaseName,
        displayName: displayName || safeBaseName,
        description: description || '',
        version: version || '1.0.0',
        author: author || ''
      };
      if (repository && typeof repository === 'string' && repository.trim()) {
        manifest.repository = repository.trim();
      }
      sharedArtifactCore.writeJsonAtomicSync(path.join(targetDir, 'plugin.json'), manifest);
      vscode.window.showInformationMessage(`Plugin "${safeBaseName}" created successfully.`);
    } else if (category === 'skill') {
      if (createScripts) fs.mkdirSync(path.join(targetDir, 'scripts'), { recursive: true });
      if (createExamples) fs.mkdirSync(path.join(targetDir, 'examples'), { recursive: true });
      if (createDocs) fs.mkdirSync(path.join(targetDir, 'docs'), { recursive: true });
      if (createResources) fs.mkdirSync(path.join(targetDir, 'resources'), { recursive: true });

      const cleanTitle = displayName || safeBaseName;
      const skillSlug = safeBaseName
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .replace(/-{2,}/g, '-') || 'new-skill';
      const skillDesc = (description && String(description).trim()) ? String(description).trim() : cleanTitle;
      const content = `---
name: ${skillSlug}
description: "${escapeYaml(skillDesc)}"
---

# ${cleanTitle}

## Когда использовать (When to use)
- Используй этот навык при...

## Как использовать (How to use)
1. Шаги...
`;
      sharedArtifactCore.writeFileAtomicSync(path.join(targetDir, 'SKILL.md'), content);
      vscode.window.showInformationMessage(`Skill "${safeBaseName}" created successfully.`);
    }
  }
}

// Delete item (with protection for built-in and global protected items; supports pre-confirmed Webview modal options)
async function deleteItem(category, itemId, displayName, physicalPath, lang, activeSkillsPath, options = {}) {
  // Builtin and protected checks
  const lowerId = String(itemId || '').toLowerCase();
  if (
    (lowerId && lowerId.startsWith('builtin-')) ||
    isProtectedResource(physicalPath)
  ) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }

  if (!physicalPath || !fs.existsSync(physicalPath)) {
    throw new Error(`File or folder not found: ${physicalPath}`);
  }

  const preConfirmed = Boolean(options && options.confirmed === true);

  if (category === 'plugin') {
    const optDeleteAll = lang === 'ru' ? 'Удалить всё' : 'Delete all';
    const optMoveSkills = lang === 'ru' ? 'Переместить вложенные навыки' : 'Move nested skills';
    
    const skillsDir = path.join(physicalPath, 'skills');
    const hasSkills = fs.existsSync(skillsDir) && fs.readdirSync(skillsDir).filter(f => {
      const p = path.join(skillsDir, f);
      try { return fs.statSync(p).isDirectory(); } catch (_) { return false; }
    }).length > 0;

    let choice = null;
    let moveTargetMode = null;

    if (preConfirmed) {
      if (hasSkills && (options.moveSkillsTo === 'global' || options.moveSkillsTo === 'workspace')) {
        choice = optMoveSkills;
        moveTargetMode = options.moveSkillsTo;
      } else {
        choice = optDeleteAll;
      }
    } else if (hasSkills) {
      choice = await vscode.window.showWarningMessage(
        lang === 'ru' 
          ? `Удалить плагин "${displayName || itemId}"? Внутри него есть вложенные навыки. Вы можете переместить их перед удалением.`
          : `Delete plugin "${displayName || itemId}"? It contains nested skills. You can move them before deleting.`,
        { modal: true },
        optDeleteAll,
        optMoveSkills
      );
    } else {
      choice = await vscode.window.showWarningMessage(
        lang === 'ru' 
          ? `Вы уверены, что хотите удалить плагин "${displayName || itemId}"?`
          : `Are you sure you want to delete plugin "${displayName || itemId}"?`,
        { modal: true },
        lang === 'ru' ? 'Да' : 'Yes'
      );
      if (choice === (lang === 'ru' ? 'Да' : 'Yes')) {
        choice = optDeleteAll;
      }
    }

    if (!choice) return false;

    if (choice === optMoveSkills) {
      if (!moveTargetMode) {
        const optGlobal = lang === 'ru' ? 'Глобальные навыки' : 'Global Skills';
        const optWorkspace = lang === 'ru' ? 'Навыки текущей рабочей области' : 'Workspace Skills';
        const destChoice = await vscode.window.showQuickPick(
          [
            { label: optGlobal, id: 'global' },
            { label: optWorkspace, id: 'workspace' }
          ],
          { placeHolder: lang === 'ru' ? 'Выберите назначение для вложенных навыков' : 'Select destination for nested skills' }
        );
        if (!destChoice) return false;
        moveTargetMode = destChoice.id;
      }

      let targetSkillsDir = '';
      if (moveTargetMode === 'global') {
        targetSkillsDir = activeSkillsPath;
      } else {
        const wsPath = (options && options.workspaceRoot) || (vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath);
        if (!wsPath) {
          throw new Error(lang === 'ru' ? 'Нет открытой рабочей области.' : 'No open workspace folder.');
        }
        targetSkillsDir = path.join(wsPath, '.agents', 'skills');
      }

      if (!fs.existsSync(targetSkillsDir)) {
        fs.mkdirSync(targetSkillsDir, { recursive: true });
      }

      const files = fs.readdirSync(skillsDir);
      for (const f of files) {
        const srcPath = path.join(skillsDir, f);
        if (fs.statSync(srcPath).isDirectory()) {
          let destPath = path.join(targetSkillsDir, f);
          let counter = 1;
          while (fs.existsSync(destPath)) {
            destPath = path.join(targetSkillsDir, `${f}-${counter}`);
            counter++;
          }
          safeMoveDir(srcPath, destPath);
        }
      }
      
      vscode.window.showInformationMessage(
        lang === 'ru' ? 'Вложенные навыки успешно перемещены.' : 'Nested skills moved successfully.'
      );
    }

    if (choice === optDeleteAll || choice === optMoveSkills) {
      const dirName = path.basename(physicalPath);
      fs.rmSync(physicalPath, { recursive: true, force: true });
      if (!(typeof isDshRuntime === 'function' && isDshRuntime())) {
        try {
          removeAntigravityPluginFromConfig(dirName);
          if (itemId && itemId !== dirName) removeAntigravityPluginFromConfig(itemId);
          removeExcludeFromJsonConfig(getGlobalPluginsJsonPath(), dirName, physicalPath);
        } catch (_) {}
      }
      vscode.window.showInformationMessage(
        lang === 'ru' ? `Плагин "${displayName || itemId}" успешно удален.` : `Plugin "${displayName || itemId}" deleted successfully.`
      );
      return true;
    }
    return false;
  } else {
    let shouldDelete = preConfirmed;
    if (!preConfirmed) {
      const confirmMsg = lang === 'ru'
        ? `Вы уверены, что хотите удалить ${category === 'skill' ? 'навык' : category === 'workflow' ? 'воркфлоу' : category === 'rule' ? 'правило' : 'хук'} "${displayName || itemId}"?`
        : `Are you sure you want to delete ${category === 'skill' ? 'skill' : category === 'workflow' ? 'workflow' : category === 'rule' ? 'rule' : 'hook'} "${displayName || itemId}"?`;
      const choice = await vscode.window.showWarningMessage(
        confirmMsg,
        { modal: true },
        lang === 'ru' ? 'Да' : 'Yes'
      );
      shouldDelete = choice === (lang === 'ru' ? 'Да' : 'Yes');
    }

    if (shouldDelete) {
      const dirName = path.basename(physicalPath);
      if (fs.statSync(physicalPath).isDirectory()) {
        fs.rmSync(physicalPath, { recursive: true, force: true });
      } else {
        fs.unlinkSync(physicalPath);
      }
      if (category === 'skill' && !(typeof isDshRuntime === 'function' && isDshRuntime())) {
        try {
          removeExcludeFromJsonConfig(getGlobalSkillsJsonPath(), dirName, physicalPath);
        } catch (_) {}
      }
      vscode.window.showInformationMessage(
        lang === 'ru' ? 'Ресурс успешно удален.' : 'Resource deleted successfully.'
      );
      return true;
    }
    return false;
  }
}

// Move item with protection checks for built-in skills and protected files
async function moveItem(physicalPath, targetDir, options = {}) {
  const lang = typeof options === 'string' ? options : (options && options.lang ? options.lang : 'en');
  const overwrite = typeof options === 'object' && options ? !!options.overwrite : false;
  const enableInWorkspaceRoot = typeof options === 'object' && options ? options.enableInWorkspaceRoot : null;
  const category = typeof options === 'object' && options ? options.category : null;

  if (!physicalPath || !targetDir) {
    return { success: false, message: 'Invalid paths' };
  }
  if (isProtectedResource(physicalPath)) {
    return { success: false, message: getTranslation('cannotModifyBuiltin', lang) };
  }
  if (!fs.existsSync(physicalPath)) {
    return { success: false, message: `Source file does not exist: ${physicalPath}` };
  }

  if (category === 'mcp') {
    const serverName = (options && options.itemId) || path.basename(physicalPath);
    const targetFile = targetDir.endsWith('.json') ? targetDir : path.join(targetDir, 'mcp_config.json');
    try {
      return await moveMcpServer(serverName, physicalPath, targetFile, lang, { overwrite, returnStatus: true });
    } catch (err) {
      return { success: false, message: err.message };
    }
  }

  if (category === 'hook') {
    const hookName = (options && options.itemId) || path.basename(physicalPath);
    const targetFile = targetDir.endsWith('.json') ? targetDir : path.join(targetDir, 'hooks.json');
    try {
      return await moveHook(hookName, physicalPath, targetFile, lang, { overwrite, returnStatus: true });
    } catch (err) {
      return { success: false, message: err.message };
    }
  }

  const filename = path.basename(physicalPath);
  const targetFile = path.join(targetDir, filename);

  if (path.resolve(physicalPath).toLowerCase() === path.resolve(targetFile).toLowerCase()) {
    return {
      success: false,
      alreadyInFolder: true,
      message: getTranslation('alreadyInFolder', lang).replace('{itemId}', filename)
    };
  }

  if (fs.existsSync(targetFile)) {
    if (!overwrite) {
      return {
        success: false,
        conflict: true,
        filename: filename,
        targetPath: targetFile,
        message: getTranslation('overwritePrompt', lang).replace('{itemId}', filename)
      };
    }
    // Overwrite confirmed: remove target first
    try {
      const stat = fs.statSync(targetFile);
      if (stat.isDirectory()) {
        fs.rmSync(targetFile, { recursive: true, force: true });
      } else {
        fs.unlinkSync(targetFile);
      }
    } catch (err) {
      return { success: false, message: `Failed to remove existing file: ${err.message}` };
    }
  }

  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  safeMoveDir(physicalPath, targetFile);

  // Synchronize configuration manifests (Antigravity runtimes only; DSH tracks via sources.json / global.json)
  if (!(typeof isDshRuntime === 'function' && isDshRuntime())) {
    try {
      const isSkill = category === 'skill' || (physicalPath.endsWith('.md') && physicalPath.toLowerCase().includes('skills'));
      const isPlugin = category === 'plugin' || fs.existsSync(path.join(targetFile, 'plugin.json'));

      if (isSkill) {
        const globalSkillsJson = getGlobalSkillsJsonPath();
        removeExcludeFromJsonConfig(globalSkillsJson, filename, physicalPath);
        if (enableInWorkspaceRoot) {
          await toggleSkillProject(enableInWorkspaceRoot, targetFile, filename, 'enable', lang);
        }
      } else if (isPlugin) {
        const globalPluginsJson = getGlobalPluginsJsonPath();
        setPluginManifestDisabled(targetFile, false);
        removeAntigravityPluginFromConfig(filename);
        removeExcludeFromJsonConfig(globalPluginsJson, filename, physicalPath);
        if (enableInWorkspaceRoot) {
          await togglePluginProject(enableInWorkspaceRoot, targetFile, filename, 'enable', lang);
        }
      }
    } catch (syncErr) {
      logDebug(`Error syncing configs after move: ${syncErr.message}`);
    }
  }

  return { success: true, targetPath: targetFile, filename: filename };
}

// Safely updates plugin.json metadata fields (displayName, version, author, repository, description)
async function savePluginMetadata(physicalPath, metadata = {}, lang = 'en') {
  if (isProtectedResource(physicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!physicalPath || !fs.existsSync(physicalPath)) {
    throw new Error(lang === 'ru' ? 'Папка плагина не найдена.' : 'Plugin folder not found.');
  }
  const pluginJsonPath = path.join(physicalPath, 'plugin.json');
  let data = {};
  if (fs.existsSync(pluginJsonPath)) {
    try {
      data = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
    } catch (e) {
      data = {};
    }
  }

  if (metadata.displayName !== undefined) data.displayName = String(metadata.displayName || '').trim();
  if (metadata.description !== undefined) data.description = String(metadata.description || '').trim();
  if (metadata.version !== undefined) data.version = String(metadata.version || '1.0.0').trim();
  if (metadata.author !== undefined) data.author = String(metadata.author || '').trim();
  if (metadata.repository !== undefined) {
    const repoStr = String(metadata.repository || '').trim();
    if (repoStr) {
      data.repository = repoStr;
    } else {
      delete data.repository;
    }
  }

  sharedArtifactCore.writeJsonAtomicSync(pluginJsonPath, data);
  return data;
}

// Surgical update of SKILL.md frontmatter marks (`disable-model-invocation`, `user-invocable`) via Shared Artifact Core
async function updateSkillFileMarks(physicalPath, patch = {}, lang = 'en') {
  if (isProtectedResource(physicalPath)) {
    throw new Error(getTranslation('cannotModifyBuiltin', lang));
  }
  if (!physicalPath || !fs.existsSync(physicalPath)) {
    throw new Error(lang === 'ru' ? 'Путь к навыку не найден.' : 'Skill path not found.');
  }
  let skillMdPath = physicalPath;
  try {
    if (fs.statSync(physicalPath).isDirectory()) {
      skillMdPath = getSkillMdPath(physicalPath);
    }
  } catch (_) {}
  if (!skillMdPath || !fs.existsSync(skillMdPath)) {
    throw new Error(lang === 'ru' ? 'Файл SKILL.md не найден.' : 'SKILL.md file not found.');
  }
  return sharedArtifactCore.writeSkillMarks(skillMdPath, patch, { relaxNameValidation: true });
}

module.exports = {
  toggleItem,
  togglePluginGlobal,
  togglePluginProject,
  toggleSkillGlobal,
  toggleSkillProject,
  connectFolder,
  disconnectFolder,
  toggleHook,
  toggleMcpServer,
  deleteHook,
  deleteMcpServer,
  moveMcpServer,
  moveHook,
  createItem,
  deleteItem,
  moveItem,
  isProtectedResource,
  savePluginMetadata,
  updateSkillFileMarks
};



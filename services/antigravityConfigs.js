'use strict';

let vscode;
try {
  vscode = require('vscode');
} catch (_) {
  vscode = require('./vscodeShim');
}

const fs = require('fs');
const os = require('os');
const path = require('path');
const sharedArtifactCore = require('./shared-core/index.cjs');
const fsUtils = require('./fsUtils');

function getAntigravityConfigPath() {
  return path.join(os.homedir(), '.gemini', 'config', 'config.json');
}

function getGlobalPluginsJsonPath() {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins.json');
}

function getGlobalSkillsJsonPath() {
  return path.join(os.homedir(), '.gemini', 'config', 'skills.json');
}

function getWorkspacePluginConfigPath(wsRoot) {
  if (!wsRoot) return '';
  const customDirs = fsUtils.getWorkspaceCustomizationDirs(wsRoot);
  for (const cDir of customDirs) {
    const pJson = path.join(cDir, 'plugins.json');
    if (fs.existsSync(pJson)) return pJson;
  }
  const rootJson = path.join(wsRoot, 'plugins.json');
  if (fs.existsSync(rootJson)) return rootJson;
  return path.join(wsRoot, '.agents', 'plugins.json');
}

function getWorkspaceSkillConfigPath(wsRoot) {
  if (!wsRoot) return '';
  const customDirs = fsUtils.getWorkspaceCustomizationDirs(wsRoot);
  for (const cDir of customDirs) {
    const sJson = path.join(cDir, 'skills.json');
    if (fs.existsSync(sJson)) return sJson;
  }
  const rootJson = path.join(wsRoot, 'skills.json');
  if (fs.existsSync(rootJson)) return rootJson;
  return path.join(wsRoot, '.agents', 'skills.json');
}

function getAntigravityConfig() {
  const cfgPath = getAntigravityConfigPath();
  if (fs.existsSync(cfgPath)) {
    try {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch (e) {
      fsUtils.logDebug(`Error reading config.json: ${e.message}`);
    }
  }
  return {};
}

function saveAntigravityConfig(config) {
  const cfgPath = getAntigravityConfigPath();
  try {
    sharedArtifactCore.writeJsonAtomicSync(cfgPath, config);
  } catch (e) {
    fsUtils.logDebug(`Error saving config.json: ${e.message}`);
    throw e;
  }
}

function setAntigravityPluginEnabled(pluginDirName, enabled) {
  const config = getAntigravityConfig();
  if (!config.plugins) config.plugins = {};
  if (!config.plugins[pluginDirName]) config.plugins[pluginDirName] = {};
  config.plugins[pluginDirName].enabled = !!enabled;
  saveAntigravityConfig(config);
}

function removeAntigravityPluginFromConfig(pluginDirName) {
  if (!pluginDirName) return;
  const config = getAntigravityConfig();
  if (!config.plugins || typeof config.plugins !== 'object') return;
  const lower = String(pluginDirName).toLowerCase();
  let changed = false;
  for (const key of Object.keys(config.plugins)) {
    if (key === pluginDirName || key.toLowerCase() === lower) {
      delete config.plugins[key];
      changed = true;
    }
  }
  if (changed) {
    saveAntigravityConfig(config);
  }
}

function setPluginManifestDisabled(pluginDir, disabled) {
  const manifestPath = path.join(pluginDir, 'plugin.json');
  if (!fs.existsSync(manifestPath)) return;
  try {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const data = JSON.parse(raw);
    data.disabled = !!disabled;
    sharedArtifactCore.writeJsonAtomicSync(manifestPath, data);
  } catch (e) {
    fsUtils.logDebug(`Error updating plugin.json in ${pluginDir}: ${e.message}`);
  }
}

// Per Antigravity spec (docs/plugins.md): config.json plugins.<dir>.enabled wins over plugin.json disabled.
function getAntigravityPluginConfigState(pluginDirName, altName = null) {
  const config = getAntigravityConfig();
  const pluginsMap = (config && config.plugins && typeof config.plugins === 'object') ? config.plugins : null;
  if (!pluginsMap) return { hasExplicitState: false, enabled: undefined };

  const lookupKey = (candidate) => {
    if (!candidate) return undefined;
    if (pluginsMap[candidate] && typeof pluginsMap[candidate].enabled === 'boolean') {
      return pluginsMap[candidate].enabled;
    }
    const lower = String(candidate).toLowerCase();
    for (const [k, v] of Object.entries(pluginsMap)) {
      if (k.toLowerCase() === lower && v && typeof v.enabled === 'boolean') {
        return v.enabled;
      }
    }
    return undefined;
  };

  let enabled = lookupKey(pluginDirName);
  if (enabled === undefined && altName && altName !== pluginDirName) {
    enabled = lookupKey(altName);
  }
  return {
    hasExplicitState: typeof enabled === 'boolean',
    enabled
  };
}

function normalizePathSeparators(p) {
  if (!p) return '';
  return p.replace(/\\/g, '/');
}

function resolveJsonConfigPath(rawPath, baseDir) {
  if (!rawPath) return '';
  let resolved = rawPath.trim();
  if (resolved === '~' || resolved.startsWith('~/') || resolved.startsWith('~\\')) {
    resolved = path.join(os.homedir(), resolved.slice(1));
  } else if (!path.isAbsolute(resolved) && baseDir) {
    resolved = path.resolve(baseDir, resolved);
  }
  return path.normalize(resolved);
}

function formatPathForConfig(fullPath, wsRoot = null) {
  const normFull = path.normalize(fullPath);
  if (wsRoot) {
    const normWs = path.normalize(wsRoot);
    const rel = path.relative(normWs, normFull);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
      return normalizePathSeparators(rel);
    }
  }
  const normHome = path.normalize(os.homedir());
  const relHome = path.relative(normHome, normFull);
  if (!relHome.startsWith('..') && !path.isAbsolute(relHome)) {
    return normalizePathSeparators('~/' + relHome);
  }
  return normalizePathSeparators(normFull);
}

function readJsonConfigFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { entries: [], inherits: [], exclude: [], include_only: [] };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(raw);
    const baseObj = (data && typeof data === 'object' && !Array.isArray(data)) ? { ...data } : {};
    return {
      ...baseObj,
      entries: Array.isArray(baseObj.entries) ? baseObj.entries : [],
      inherits: Array.isArray(baseObj.inherits) ? baseObj.inherits : [],
      exclude: Array.isArray(baseObj.exclude) ? baseObj.exclude : [],
      include_only: Array.isArray(baseObj.include_only) ? baseObj.include_only : []
    };
  } catch (e) {
    fsUtils.logDebug(`Error reading JSON config ${filePath}: ${e.message}`);
    return { entries: [], inherits: [], exclude: [], include_only: [] };
  }
}

function writeJsonConfigFile(filePath, data) {
  try {
    sharedArtifactCore.writeJsonAtomicSync(filePath, data);
  } catch (e) {
    fsUtils.logDebug(`Error writing JSON config ${filePath}: ${e.message}`);
    throw e;
  }
}

function isPatternMatch(name, patterns) {
  if (!name || !patterns || !Array.isArray(patterns) || patterns.length === 0) return false;
  const target = String(name).trim().toLowerCase();
  return patterns.some((pat) => {
    if (!pat) return false;
    const str = String(pat).trim();
    if (!str) return false;
    if (str.toLowerCase() === target) return true;
    const hasRegexTokens = /\.\*|\.\+|[\^$\[\]()+|\\]/.test(str);
    if (hasRegexTokens) {
      try {
        return new RegExp(`^(?:${str})$`, 'i').test(name);
      } catch (_) {}
    }
    if (str.includes('*') || str.includes('?')) {
      try {
        const regexStr = '^' + str.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&').replace(/\\\*/g, '.*').replace(/\\\?/g, '.') + '$';
        return new RegExp(regexStr, 'i').test(name);
      } catch (_) {
        return false;
      }
    }
    return false;
  });
}

function addEntryToJsonConfig(configPath, targetPath, options = {}, wsRoot = null) {
  const config = readJsonConfigFile(configPath);
  const baseDir = wsRoot || fsUtils.getConfigResolutionBaseDir(configPath);
  const formatted = formatPathForConfig(targetPath, wsRoot);
  const normTarget = path.normalize(targetPath).replace(/[\\/]+$/, '').toLowerCase();

  const existingIdx = config.entries.findIndex((entry) => {
    const entryP = typeof entry === 'string' ? entry : entry.path;
    const resolved = resolveJsonConfigPath(entryP, baseDir);
    return path.normalize(resolved).replace(/[\\/]+$/, '').toLowerCase() === normTarget;
  });

  if (existingIdx === -1) {
    config.entries.push({ path: formatted, ...options });
  } else if (typeof config.entries[existingIdx] === 'object') {
    config.entries[existingIdx] = { ...config.entries[existingIdx], path: formatted, ...options };
  }
  writeJsonConfigFile(configPath, config);
}

function removeEntryFromJsonConfig(configPath, targetPath) {
  if (!configPath || !targetPath || !fs.existsSync(configPath)) return;
  const config = readJsonConfigFile(configPath);
  if (!config.entries || !Array.isArray(config.entries)) return;

  const baseDir = fsUtils.getConfigResolutionBaseDir(configPath);
  const cleanTarget = String(targetPath).trim().replace(/[/\\]+$/, '');
  const normTarget = path.normalize(cleanTarget).toLowerCase();
  const resolvedTarget = path.normalize(resolveJsonConfigPath(cleanTarget, baseDir)).replace(/[/\\]+$/, '').toLowerCase();

  config.entries = config.entries.filter((entry) => {
    if (!entry) return false;
    const entryP = typeof entry === 'string' ? entry : entry.path;
    if (!entryP) return false;

    const cleanEntry = String(entryP).trim().replace(/[/\\]+$/, '');
    const normEntry = path.normalize(cleanEntry).toLowerCase();
    const resolvedEntry = path.normalize(resolveJsonConfigPath(cleanEntry, baseDir)).replace(/[/\\]+$/, '').toLowerCase();

    if (cleanEntry.toLowerCase() === cleanTarget.toLowerCase()) return false;
    if (normEntry === normTarget) return false;
    if (resolvedEntry === resolvedTarget) return false;
    if (resolvedEntry === normTarget) return false;
    if (normEntry === resolvedTarget) return false;

    return true;
  });

  writeJsonConfigFile(configPath, config);
}

function replaceEntryInJsonConfig(configPath, oldPath, newPath, wsRoot = null) {
  if (!configPath || !oldPath || !newPath || !fs.existsSync(configPath)) return;
  const config = readJsonConfigFile(configPath);
  if (!config.entries || !Array.isArray(config.entries)) return;

  const baseDir = wsRoot || fsUtils.getConfigResolutionBaseDir(configPath);
  const cleanOld = String(oldPath).trim().replace(/[/\\]+$/, '');
  const normOld = path.normalize(cleanOld).toLowerCase();
  const resolvedOld = path.normalize(resolveJsonConfigPath(cleanOld, baseDir)).replace(/[/\\]+$/, '').toLowerCase();

  const formattedNew = formatPathForConfig(newPath, wsRoot);

  config.entries = config.entries.map((entry) => {
    if (!entry) return entry;
    const entryP = typeof entry === 'string' ? entry : entry.path;
    if (!entryP) return entry;

    const cleanEntry = String(entryP).trim().replace(/[/\\]+$/, '');
    const normEntry = path.normalize(cleanEntry).toLowerCase();
    const resolvedEntry = path.normalize(resolveJsonConfigPath(cleanEntry, baseDir)).replace(/[/\\]+$/, '').toLowerCase();

    const isMatch = (
      cleanEntry.toLowerCase() === cleanOld.toLowerCase() ||
      normEntry === normOld ||
      resolvedEntry === resolvedOld ||
      resolvedEntry === normOld ||
      normEntry === resolvedOld
    );

    if (isMatch) {
      return typeof entry === 'string' ? formattedNew : { ...entry, path: formattedNew };
    }
    return entry;
  });

  writeJsonConfigFile(configPath, config);
}

function addExcludeToJsonConfig(configPath, pattern, targetPhysicalPath = null) {
  const config = readJsonConfigFile(configPath);
  const baseDir = fsUtils.getConfigResolutionBaseDir(configPath);
  let handledInEntry = false;
  if (targetPhysicalPath && config.entries && Array.isArray(config.entries)) {
    for (const entry of config.entries) {
      if (typeof entry === 'object' && entry.path) {
        const resolved = resolveJsonConfigPath(entry.path, baseDir);
        if (fsUtils.isSubpathOf(targetPhysicalPath, resolved)) {
          if (!entry.exclude) entry.exclude = [];
          const existsInEntry = entry.exclude.some((p) => String(p).toLowerCase() === String(pattern).toLowerCase());
          if (!existsInEntry) {
            entry.exclude.push(pattern);
          }
          handledInEntry = true;
        } else if (entry.exclude && Array.isArray(entry.exclude) && fs.existsSync(resolved)) {
          entry.exclude = entry.exclude.filter((p) => {
            if (String(p).toLowerCase() !== String(pattern).toLowerCase()) return true;
            return fs.existsSync(path.join(resolved, p));
          });
        }
      }
    }
  }

  if (!handledInEntry) {
    if (!config.exclude) config.exclude = [];
    const existsAtRoot = config.exclude.some((p) => String(p).toLowerCase() === String(pattern).toLowerCase());
    if (!existsAtRoot) {
      config.exclude.push(pattern);
    }
  } else if (config.exclude && Array.isArray(config.exclude)) {
    config.exclude = config.exclude.filter((p) => String(p).toLowerCase() !== String(pattern).toLowerCase());
  }

  writeJsonConfigFile(configPath, config);
}

function removeExcludeFromJsonConfig(configPath, pattern, targetPhysicalPath = null) {
  if (!configPath || !fs.existsSync(configPath)) return;
  const config = readJsonConfigFile(configPath);
  const baseDir = fsUtils.getConfigResolutionBaseDir(configPath);
  const lowerPattern = String(pattern || '').toLowerCase();

  if (config.exclude && Array.isArray(config.exclude)) {
    config.exclude = config.exclude.filter((p) => String(p).toLowerCase() !== lowerPattern);
  }
  if (config.entries && Array.isArray(config.entries)) {
    for (const entry of config.entries) {
      if (typeof entry === 'object' && entry.exclude && Array.isArray(entry.exclude)) {
        if (targetPhysicalPath && entry.path) {
          const resolved = resolveJsonConfigPath(entry.path, baseDir);
          if (fsUtils.isSameOrSubpathOf(targetPhysicalPath, resolved) || (fs.existsSync(resolved) && !fs.existsSync(path.join(resolved, pattern)))) {
            entry.exclude = entry.exclude.filter((p) => String(p).toLowerCase() !== lowerPattern);
          }
        } else {
          entry.exclude = entry.exclude.filter((p) => String(p).toLowerCase() !== lowerPattern);
        }
      }
    }
  }
  writeJsonConfigFile(configPath, config);
}

function cleanupOrphanedExcludesInJsonConfig(configPath) {
  if (!configPath || !fs.existsSync(configPath)) return false;
  const config = readJsonConfigFile(configPath);
  const baseDir = fsUtils.getConfigResolutionBaseDir(configPath);
  let modified = false;

  if (config.entries && Array.isArray(config.entries)) {
    for (const entry of config.entries) {
      if (typeof entry === 'object' && entry.path && Array.isArray(entry.exclude) && entry.exclude.length > 0) {
        const resolved = resolveJsonConfigPath(entry.path, baseDir);
        if (!fs.existsSync(resolved)) continue;
        const subDirsLower = new Set();
        try {
          const items = fs.readdirSync(resolved, { withFileTypes: true });
          for (const it of items) {
            let isDirLike = it.isDirectory();
            if (!isDirLike && it.isSymbolicLink()) {
              try {
                isDirLike = fs.statSync(path.join(resolved, it.name)).isDirectory();
              } catch (_) {}
            }
            if (isDirLike) {
              subDirsLower.add(it.name.toLowerCase());
              const pJsonPath = path.join(resolved, it.name, 'plugin.json');
              if (fs.existsSync(pJsonPath)) {
                try {
                  const pj = JSON.parse(fs.readFileSync(pJsonPath, 'utf8'));
                  if (pj && pj.name) subDirsLower.add(String(pj.name).toLowerCase());
                } catch (_) {}
              }
              const sMdPath = path.join(resolved, it.name, 'SKILL.md');
              if (fs.existsSync(sMdPath)) {
                try {
                  const fm = sharedArtifactCore.parseFrontmatter(fs.readFileSync(sMdPath, 'utf8'));
                  if (fm && fm.name) subDirsLower.add(String(fm.name).toLowerCase());
                } catch (_) {}
              }
            }
          }
        } catch (_) {
          continue;
        }

        const beforeLen = entry.exclude.length;
        entry.exclude = entry.exclude.filter((pat) => {
          const s = String(pat || '').trim();
          if (!s) return false;
          if (/[*?^$\[\]()+|\\]/.test(s)) return true;
          return subDirsLower.has(s.toLowerCase());
        });
        if (entry.exclude.length !== beforeLen) {
          modified = true;
        }
      }
    }
  }

  if (modified) {
    writeJsonConfigFile(configPath, config);
  }
  return modified;
}

function isPathInJsonConfigEntries(configPath, targetPath, itemName = '') {
  if (!fs.existsSync(configPath)) return false;
  const config = readJsonConfigFile(configPath);
  const baseDir = fsUtils.getConfigResolutionBaseDir(configPath);
  const normTarget = targetPath ? path.normalize(targetPath).replace(/[\\/]+$/, '').toLowerCase() : '';
  const targetParent = targetPath ? path.normalize(path.dirname(targetPath)).replace(/[\\/]+$/, '').toLowerCase() : '';
  const dirName = targetPath ? path.basename(targetPath) : itemName;
  const nameToMatch = (itemName || dirName || '').toLowerCase();

  return config.entries.some((entry) => {
    const entryP = typeof entry === 'string' ? entry : entry.path;
    if (!entryP) return false;
    const resolved = resolveJsonConfigPath(entryP, baseDir);
    if (!fs.existsSync(resolved)) return false;
    const normResolved = path.normalize(resolved).replace(/[\\/]+$/, '').toLowerCase();

    if (normTarget) {
      if (normResolved === normTarget) return true;
      if (targetParent && normResolved === targetParent) {
        if (isPatternMatch(dirName, config.exclude)) return false;
        if (typeof entry === 'object') {
          if (isPatternMatch(dirName, entry.exclude)) return false;
          if (Array.isArray(entry.include_only) && entry.include_only.length > 0 && !isPatternMatch(dirName, entry.include_only)) {
            return false;
          }
        }
        return true;
      }
      return false;
    }

    if (nameToMatch && path.basename(resolved).toLowerCase() === nameToMatch) return true;
    return false;
  });
}

function isNameExcludedInJsonConfig(configPath, name, targetPhysicalPath = null) {
  if (!fs.existsSync(configPath)) return false;
  const config = readJsonConfigFile(configPath);
  const baseDir = fsUtils.getConfigResolutionBaseDir(configPath);
  if (isPatternMatch(name, config.exclude)) return true;
  if (Array.isArray(config.include_only) && config.include_only.length > 0 && !isPatternMatch(name, config.include_only)) {
    return true;
  }

  if (config.entries && Array.isArray(config.entries)) {
    for (const entry of config.entries) {
      if (typeof entry === 'object') {
        if (targetPhysicalPath && entry.path) {
          const resolved = resolveJsonConfigPath(entry.path, baseDir);
          if (fsUtils.isSameOrSubpathOf(targetPhysicalPath, resolved)) {
            if (isPatternMatch(name, entry.exclude)) return true;
            if (Array.isArray(entry.include_only) && entry.include_only.length > 0 && !isPatternMatch(name, entry.include_only)) {
              return true;
            }
          }
        } else if (!targetPhysicalPath) {
          if (isPatternMatch(name, entry.exclude)) return true;
        }
      }
    }
  }
  return false;
}

function touchAntigravityConfigs(workspaceRoots = null) {
  try {
    const now = new Date();
    const paths = [
      getAntigravityConfigPath(),
      getGlobalPluginsJsonPath(),
      getGlobalSkillsJsonPath()
    ];
    if (Array.isArray(workspaceRoots) && workspaceRoots.length > 0) {
      for (const root of workspaceRoots) {
        const fsPath = typeof root === 'string' ? root : (root?.uri?.fsPath || root?.fsPath);
        if (fsPath) {
          paths.push(getWorkspacePluginConfigPath(fsPath));
          paths.push(getWorkspaceSkillConfigPath(fsPath));
        }
      }
    } else if (vscode.workspace && vscode.workspace.workspaceFolders) {
      for (const wf of vscode.workspace.workspaceFolders) {
        paths.push(getWorkspacePluginConfigPath(wf.uri.fsPath));
        paths.push(getWorkspaceSkillConfigPath(wf.uri.fsPath));
      }
    }
    for (const p of paths) {
      if (fs.existsSync(p)) {
        try {
          fs.utimesSync(p, now, now);
        } catch (_) {}
      }
    }
  } catch (e) {
    fsUtils.logDebug(`touchAntigravityConfigs error: ${e.message}`);
  }
}

function triggerIdeScannerFlush(workspaceRoots = null) {
  try {
    touchAntigravityConfigs();
    if (workspaceRoots && Array.isArray(workspaceRoots)) {
      const now = new Date();
      for (const root of workspaceRoots) {
        if (!root) continue;
        const p1 = getWorkspacePluginConfigPath(root);
        const p2 = getWorkspaceSkillConfigPath(root);
        if (fs.existsSync(p1)) { try { fs.utimesSync(p1, now, now); } catch (_) {} }
        if (fs.existsSync(p2)) { try { fs.utimesSync(p2, now, now); } catch (_) {} }
      }
    }
  } catch (e) {
    fsUtils.logDebug(`triggerIdeScannerFlush error: ${e.message}`);
  }
}

function ensureDefaultPluginsFolderInGlobalConfig() {
  try {
    const globalPluginsJson = getGlobalPluginsJsonPath();
    const defaultPluginsPath = fsUtils.getActivePluginsPath();
    if (!fs.existsSync(globalPluginsJson)) return;

    const data = readJsonConfigFile(globalPluginsJson);
    if (!data.entries || data.entries.length === 0) return;

    const normDefault = path.normalize(defaultPluginsPath).toLowerCase();
    const hasDefault = data.entries.some((e) => {
      const p = typeof e === 'string' ? e : e.path;
      if (!p) return false;
      const resolved = resolveJsonConfigPath(p, path.dirname(globalPluginsJson));
      return path.normalize(resolved).toLowerCase() === normDefault;
    });

    if (!hasDefault) {
      data.entries.unshift({ path: defaultPluginsPath.replace(/\\/g, '/') });
      sharedArtifactCore.writeJsonAtomicSync(globalPluginsJson, data);
      fsUtils.logDebug(`ensureDefaultPluginsFolderInGlobalConfig: added ${defaultPluginsPath} to plugins.json`);
    }
  } catch (e) {
    fsUtils.logDebug(`ensureDefaultPluginsFolderInGlobalConfig error: ${e.message}`);
  }
}

function cleanupDefaultPluginsFolderInGlobalConfig() {
  try {
    const globalPluginsJson = getGlobalPluginsJsonPath();
    const defaultPluginsPath = fsUtils.getActivePluginsPath();
    if (!fs.existsSync(globalPluginsJson)) return;

    const data = readJsonConfigFile(globalPluginsJson);
    if (!data.entries || data.entries.length === 0) return;

    const normDefault = path.normalize(defaultPluginsPath).toLowerCase();
    const otherEntries = data.entries.filter((e) => {
      const p = typeof e === 'string' ? e : e.path;
      if (!p) return false;
      const resolved = resolveJsonConfigPath(p, path.dirname(globalPluginsJson));
      return path.normalize(resolved).toLowerCase() !== normDefault;
    });

    if (otherEntries.length === 0) {
      data.entries = [];
      sharedArtifactCore.writeJsonAtomicSync(globalPluginsJson, data);
      fsUtils.logDebug('cleanupDefaultPluginsFolderInGlobalConfig: reset plugins.json entries to empty');
    }
  } catch (e) {
    fsUtils.logDebug(`cleanupDefaultPluginsFolderInGlobalConfig error: ${e.message}`);
  }
}

function pruneEmptyDirs(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        pruneEmptyDirs(path.join(dirPath, entry.name));
      }
    }
    if (fs.readdirSync(dirPath).length === 0) {
      fs.rmdirSync(dirPath);
    }
  } catch (_) {}
}

function migrateFromLegacyStorage(context) {
  try {
    const storagePath = fsUtils.getGlobalStoragePath(context);
    if (!fs.existsSync(storagePath)) return { migrated: 0 };

    fsUtils.logDebug(`Checking legacy storage for migration at ${storagePath}`);
    const activePluginsDir = fsUtils.getActivePluginsPath();
    const activeSkillsDir = fsUtils.getActiveSkillsPath();
    const activeWorkflowsDir = fsUtils.getActiveWorkflowsPath();

    if (!fs.existsSync(activePluginsDir)) fs.mkdirSync(activePluginsDir, { recursive: true });
    if (!fs.existsSync(activeSkillsDir)) fs.mkdirSync(activeSkillsDir, { recursive: true });
    if (!fs.existsSync(activeWorkflowsDir)) fs.mkdirSync(activeWorkflowsDir, { recursive: true });

    let migratedCount = 0;
    const disabledPlugins = [];

    const storagePluginsDir = path.join(storagePath, 'plugins');
    const pluginDirsToCheck = [];
    if (fs.existsSync(storagePluginsDir)) {
      pluginDirsToCheck.push(storagePluginsDir);
    }
    pluginDirsToCheck.push(storagePath);

    for (const sDir of pluginDirsToCheck) {
      if (!fs.existsSync(sDir)) continue;
      const entries = fs.readdirSync(sDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name !== 'plugins' && entry.name !== 'skills' && entry.name !== 'workflows') {
          const srcPath = path.join(sDir, entry.name);
          const destPath = path.join(activePluginsDir, entry.name);

          let isSymlink = false;
          try {
            isSymlink = fs.lstatSync(srcPath).isSymbolicLink();
          } catch (_) {}

          if (isSymlink) {
            try { fs.unlinkSync(srcPath); } catch (_) {}
            continue;
          }

          if (fs.existsSync(destPath)) {
            try {
              if (fs.lstatSync(destPath).isSymbolicLink()) {
                fs.unlinkSync(destPath);
              }
            } catch (_) {}
          }

          if (!fs.existsSync(destPath)) {
            fsUtils.safeMoveDir(srcPath, destPath);
            migratedCount++;
            disabledPlugins.push(entry.name);
          } else {
            fsUtils.mergeDirs(srcPath, destPath);
            try { fs.rmSync(srcPath, { recursive: true, force: true }); } catch (_) {}
            migratedCount++;
            disabledPlugins.push(entry.name);
          }
        }
      }
    }

    const storageSkillsDir = path.join(storagePath, 'skills');
    if (fs.existsSync(storageSkillsDir)) {
      const entries = fs.readdirSync(storageSkillsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const srcPath = path.join(storageSkillsDir, entry.name);
          const destPath = path.join(activeSkillsDir, entry.name);
          try {
            if (fs.existsSync(destPath) && fs.lstatSync(destPath).isSymbolicLink()) {
              fs.unlinkSync(destPath);
            }
          } catch (_) {}

          if (!fs.existsSync(destPath)) {
            fsUtils.safeMoveDir(srcPath, destPath);
            migratedCount++;
          } else {
            fsUtils.mergeDirs(srcPath, destPath);
            try { fs.rmSync(srcPath, { recursive: true, force: true }); } catch (_) {}
            migratedCount++;
          }
        }
      }
    }

    const storageWorkflowsDir = path.join(storagePath, 'workflows');
    if (fs.existsSync(storageWorkflowsDir)) {
      const entries = fs.readdirSync(storageWorkflowsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith('.md')) {
          const srcPath = path.join(storageWorkflowsDir, entry.name);
          const destPath = path.join(activeWorkflowsDir, entry.name);
          try {
            if (fs.existsSync(destPath) && fs.lstatSync(destPath).isSymbolicLink()) {
              fs.unlinkSync(destPath);
            }
          } catch (_) {}

          if (!fs.existsSync(destPath)) {
            fsUtils.safeMoveDir(srcPath, destPath);
            migratedCount++;
          } else {
            try { fs.unlinkSync(srcPath); } catch (_) {}
          }
        }
      }
    }

    if (disabledPlugins.length > 0) {
      const cfg = getAntigravityConfig();
      if (!cfg.plugins) cfg.plugins = {};
      for (const pName of disabledPlugins) {
        if (!cfg.plugins[pName]) {
          cfg.plugins[pName] = { enabled: false };
        }
      }
      saveAntigravityConfig(cfg);
    }

    try {
      if (fs.existsSync(activeSkillsDir)) {
        const sEntries = fs.readdirSync(activeSkillsDir, { withFileTypes: true });
        for (const s of sEntries) {
          if (s.isDirectory()) {
            const linkJson = path.join(activeSkillsDir, s.name, '.linked_files.json');
            if (fs.existsSync(linkJson)) {
              try { fs.unlinkSync(linkJson); } catch (_) {}
            }
          }
        }
      }
    } catch (_) {}

    pruneEmptyDirs(storagePath);

    return { migrated: migratedCount, disabledPlugins, migratedPlugins: disabledPlugins };
  } catch (err) {
    fsUtils.logDebug(`migrateFromLegacyStorage error: ${err.message}`);
    return { migrated: 0, error: err.message };
  }
}

module.exports = {
  getAntigravityConfigPath,
  getGlobalPluginsJsonPath,
  getGlobalSkillsJsonPath,
  getWorkspacePluginConfigPath,
  getWorkspaceSkillConfigPath,
  getAntigravityConfig,
  saveAntigravityConfig,
  setAntigravityPluginEnabled,
  removeAntigravityPluginFromConfig,
  setPluginManifestDisabled,
  getAntigravityPluginConfigState,
  resolveJsonConfigPath,
  formatPathForConfig,
  readJsonConfigFile,
  writeJsonConfigFile,
  isPatternMatch,
  addEntryToJsonConfig,
  removeEntryFromJsonConfig,
  replaceEntryInJsonConfig,
  addExcludeToJsonConfig,
  removeExcludeFromJsonConfig,
  cleanupOrphanedExcludesInJsonConfig,
  isPathInJsonConfigEntries,
  isNameExcludedInJsonConfig,
  touchAntigravityConfigs,
  triggerIdeScannerFlush,
  ensureDefaultPluginsFolderInGlobalConfig,
  cleanupDefaultPluginsFolderInGlobalConfig,
  migrateFromLegacyStorage
};

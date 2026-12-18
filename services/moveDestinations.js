'use strict';

const os = require('os');
const path = require('path');
const fsUtils = require('./fsUtils');

/**
 * Calculate available move destinations for a resource (Clean 3-Tier Move Architecture).
 */
function getMoveDestinations(moveMsg, workspaceRoots = [], lang = 'en') {
  if (!moveMsg) return { success: false, destinations: [] };
  const { itemId, category, sourcePluginId, physicalPath } = moveMsg;

  const builtinDirs = fsUtils.getBuiltinPaths();
  let isProtectedByActions = false;
  if (physicalPath) {
    try {
      const actions = require('./actions');
      isProtectedByActions = Boolean(actions.isProtectedResource && actions.isProtectedResource(physicalPath));
    } catch (_) {}
  }
  const isBuiltin = (itemId && String(itemId).toLowerCase().startsWith('builtin-')) ||
    isProtectedByActions ||
    (physicalPath && builtinDirs.some((bp) => fsUtils.isSameOrSubpathOf(physicalPath, bp)));

  if (isBuiltin) {
    return {
      success: false,
      isProtected: true,
      message: lang === 'ru' ? 'Встроенные системные компоненты нельзя перемещать.' : 'Built-in system components cannot be moved.',
      destinations: []
    };
  }

  const sourcePath = physicalPath || '';
  const currentParentDir = sourcePath ? path.normalize(path.dirname(sourcePath)).toLowerCase() : '';

  const destinations = [];
  const isDsh = typeof fsUtils.isDshRuntime === 'function' && fsUtils.isDshRuntime();
  let dshDataForMove = null;
  if (isDsh) {
    try {
      const dshAdapter = require('./dshAdapter');
      dshDataForMove = dshAdapter.collectDshData(workspaceRoots, {}, moveMsg.explicitDshPaths || null);
    } catch (_) {}
  }

  const activePluginsPath = fsUtils.getActivePluginsPath();
  const activeSkillsPath = fsUtils.getActiveSkillsPath();
  const activeWorkflowsPath = fsUtils.getActiveWorkflowsPath();

  // 1. Standard Global (~/.gemini/config/...) — Antigravity runtimes only (DSH uses connected sources.json libraries)
  let standardGlobalDir = '';
  if (!isDsh) {
    if (category === 'plugin') standardGlobalDir = activePluginsPath;
    else if (category === 'skill') standardGlobalDir = activeSkillsPath;
    else if (category === 'workflow') standardGlobalDir = activeWorkflowsPath;
  }

  const standardGlobalNorm = standardGlobalDir ? path.normalize(standardGlobalDir).toLowerCase() : '';
  const isAlreadyInStandardGlobal = standardGlobalNorm && currentParentDir === standardGlobalNorm;

  if (!isDsh && category !== 'rule' && !isAlreadyInStandardGlobal && standardGlobalDir) {
    destinations.push({
      id: 'global',
      type: 'global',
      label: lang === 'ru' ? 'Стандартный глобальный (~/.gemini)' : 'Standard Global (~/.gemini)',
      description: standardGlobalDir,
      icon: '🌐',
      targetParent: standardGlobalDir
    });
  }

  let scanners = null;
  try {
    scanners = require('./scanners');
  } catch (_) {}

  const validRoots = Array.isArray(workspaceRoots) ? workspaceRoots.filter(Boolean) : [];

  function collectDeduplicatedPlugins() {
    if (dshDataForMove && Array.isArray(dshDataForMove.plugins)) {
      return dshDataForMove.plugins;
    }
    if (!scanners) return [];
    const globalPlugins = scanners.scanPlugins ? scanners.scanPlugins(activePluginsPath, validRoots) : [];
    const seen = new Set(
      globalPlugins
        .filter((p) => p && p.physicalPath)
        .map((p) => path.normalize(p.physicalPath).toLowerCase())
    );
    const localPlugins = scanners.scanLocalPlugins ? scanners.scanLocalPlugins(validRoots, seen) : [];
    return [...globalPlugins, ...localPlugins];
  }

  // 1b. Dedicated handling for MCP servers (moves between mcp_config.json files)
  if (category === 'mcp') {
    if (!isDsh) {
      const globalMcp = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
      if (!sourcePath || path.resolve(sourcePath).toLowerCase() !== path.resolve(globalMcp).toLowerCase()) {
        destinations.push({
          id: 'global-mcp',
          type: 'global',
          label: lang === 'ru' ? 'Глобальный (mcp_config.json)' : 'Global (mcp_config.json)',
          description: globalMcp,
          icon: '🌐',
          targetParent: globalMcp
        });
      }
      validRoots.forEach((wsRoot) => {
        const wsMcp = path.join(wsRoot, '.agents', 'mcp_config.json');
        if (!sourcePath || path.resolve(sourcePath).toLowerCase() !== path.resolve(wsMcp).toLowerCase()) {
          destinations.push({
            id: 'workspace:' + wsRoot,
            type: 'workspace',
            label: `${lang === 'ru' ? 'Рабочий проект' : 'Workspace'}: ${path.basename(wsRoot)}`,
            description: wsMcp,
            icon: '💼',
            targetParent: wsMcp
          });
        }
      });
    }
    try {
      collectDeduplicatedPlugins().forEach((p) => {
        if (p && p.physicalPath && !p.isBuiltin && !p.isProtected) {
          const pMcp = path.join(p.physicalPath, p.dshMcpConfigFile || 'mcp_config.json');
          if (!sourcePath || path.resolve(sourcePath).toLowerCase() !== path.resolve(pMcp).toLowerCase()) {
            destinations.push({
              id: 'plugin:' + (p.id || p.name),
              type: 'plugin',
              label: `${lang === 'ru' ? 'В плагин' : 'Into plugin'}: ${p.displayName || p.name}`,
              description: pMcp,
              icon: '🔌',
              targetParent: pMcp
            });
          }
        }
      });
    } catch (_) {}
    return {
      success: true,
      itemId: itemId || '',
      sourcePath,
      currentParentDir,
      category,
      destinations,
      enableInWorkspaceRoot: moveMsg.enableInWorkspaceRoot || null
    };
  }

  // 1c. Dedicated handling for Hooks (moves between hooks.json files)
  if (category === 'hook') {
    if (!isDsh) {
      const globalHooks = path.join(os.homedir(), '.gemini', 'config', 'hooks.json');
      if (!sourcePath || path.resolve(sourcePath).toLowerCase() !== path.resolve(globalHooks).toLowerCase()) {
        destinations.push({
          id: 'global-hooks',
          type: 'global',
          label: lang === 'ru' ? 'Глобальный (hooks.json)' : 'Global (hooks.json)',
          description: globalHooks,
          icon: '🌐',
          targetParent: globalHooks
        });
      }
      validRoots.forEach((wsRoot) => {
        const wsHooks = path.join(wsRoot, '.agents', 'hooks.json');
        if (!sourcePath || path.resolve(sourcePath).toLowerCase() !== path.resolve(wsHooks).toLowerCase()) {
          destinations.push({
            id: 'workspace:' + wsRoot,
            type: 'workspace',
            label: `${lang === 'ru' ? 'Рабочий проект' : 'Workspace'}: ${path.basename(wsRoot)}`,
            description: wsHooks,
            icon: '💼',
            targetParent: wsHooks
          });
        }
      });
    }
    try {
      collectDeduplicatedPlugins().forEach((p) => {
        if (p && p.physicalPath && !p.isBuiltin && !p.isProtected) {
          const pHooks = path.join(p.physicalPath, 'hooks.json');
          if (!sourcePath || path.resolve(sourcePath).toLowerCase() !== path.resolve(pHooks).toLowerCase()) {
            destinations.push({
              id: 'plugin:' + (p.id || p.name),
              type: 'plugin',
              label: `${lang === 'ru' ? 'В плагин' : 'Into plugin'}: ${p.displayName || p.name}`,
              description: pHooks,
              icon: '🔌',
              targetParent: pHooks
            });
          }
        }
      });
    } catch (_) {}
    return {
      success: true,
      itemId: itemId || '',
      sourcePath,
      currentParentDir,
      category,
      destinations,
      enableInWorkspaceRoot: moveMsg.enableInWorkspaceRoot || null
    };
  }

  // 2. Connected custom folders (from plugins.json / skills.json or DSH sources.json)

  if (dshDataForMove && Array.isArray(dshDataForMove.connectedFolders)) {
    const relevantDshConnected = dshDataForMove.connectedFolders.filter((cf) => {
      if (category === 'plugin') return cf.type === 'plugin' || cf.category === 'plugins';
      if (category === 'skill') return cf.type === 'skill' || cf.category === 'skills';
      return false;
    });
    relevantDshConnected.forEach((cf) => {
      const cfNorm = path.normalize(cf.path).toLowerCase();
      if (currentParentDir !== cfNorm) {
        destinations.push({
          id: 'connected:' + cf.path,
          type: 'connected',
          label: `${lang === 'ru' ? 'Библиотека DSH' : 'DSH Library'}: ${path.basename(cf.path)}`,
          description: `🐋 Global (${cf.path})`,
          icon: '📚',
          targetParent: cf.path
        });
      }
    });
  } else if (scanners && typeof scanners.getConnectedFolders === 'function') {
    const connectedFolders = scanners.getConnectedFolders(workspaceRoots);
    const relevantConnected = connectedFolders.filter((cf) => {
      if (category === 'plugin') return cf.type === 'plugin' || cf.category === 'plugins';
      if (category === 'skill') return cf.type === 'skill' || cf.category === 'skills';
      return false;
    });

    relevantConnected.forEach((cf) => {
      const cfNorm = path.normalize(cf.path).toLowerCase();
      if (currentParentDir !== cfNorm) {
        const scopeLabel = cf.scope === 'global' ? 'Global' : (cf.workspaceName || 'Workspace');
        destinations.push({
          id: 'connected:' + cf.path,
          type: 'connected',
          label: `${lang === 'ru' ? 'Подключенная папка' : 'Connected folder'}: ${path.basename(cf.path)}`,
          description: `${cf.scope === 'global' ? '🌐' : '📁'} ${scopeLabel} (${cf.path})`,
          icon: '📚',
          targetParent: cf.path
        });
      }
    });
  }

  // 3. Workspace projects (from workspaceRoots; in DSH only .agents/rules is scanned)
  validRoots.forEach((wsRoot) => {
    let wsTargetParent = '';
    if (!isDsh) {
      if (category === 'plugin') wsTargetParent = path.join(wsRoot, '.agents', 'plugins');
      else if (category === 'skill') wsTargetParent = path.join(wsRoot, '.agents', 'skills');
      else if (category === 'workflow') wsTargetParent = path.join(wsRoot, '.agents', 'workflows');
      else if (category === 'rule') wsTargetParent = path.join(wsRoot, '.agents', 'rules');
    } else if (category === 'rule') {
      wsTargetParent = path.join(wsRoot, '.agents', 'rules');
    }

    if (wsTargetParent && currentParentDir !== path.normalize(wsTargetParent).toLowerCase()) {
      const wsName = path.basename(wsRoot);
      destinations.push({
        id: 'workspace:' + wsRoot,
        type: 'workspace',
        label: `${lang === 'ru' ? 'Рабочий проект' : 'Workspace Project'}: ${wsName}`,
        description: wsTargetParent,
        icon: '💼',
        targetParent: wsTargetParent,
        workspaceRoot: wsRoot
      });
    }
  });

  // 4. Inside plugins (for skills and rules)
  if ((scanners || dshDataForMove) && (category === 'skill' || category === 'rule')) {
    try {
      const allPlugins = collectDeduplicatedPlugins();
      const otherPlugins = allPlugins.filter((p) => p && !p.isBuiltin && !p.isProtected && p.id !== sourcePluginId && p.name !== sourcePluginId);

      otherPlugins.forEach((p) => {
        const pFolder = p.physicalPath || path.join(activePluginsPath, p.id);
        const pTargetParent = path.join(pFolder, category === 'skill' ? 'skills' : 'rules');
        if (currentParentDir !== path.normalize(pTargetParent).toLowerCase()) {
          destinations.push({
            id: 'plugin:' + (p.id || p.name),
            type: 'plugin',
            label: `${lang === 'ru' ? 'В плагин' : 'Into plugin'}: ${p.displayName || p.name}`,
            description: `ID: ${p.id} (${pTargetParent})`,
            icon: '🔌',
            targetParent: pTargetParent,
            pluginId: p.id
          });
        }
      });
    } catch (_) {}
  }

  return {
    success: true,
    itemId: itemId || (sourcePath ? path.basename(sourcePath) : ''),
    sourcePath,
    currentParentDir,
    category,
    destinations,
    enableInWorkspaceRoot: moveMsg.enableInWorkspaceRoot || null
  };
}

module.exports = {
  getMoveDestinations
};

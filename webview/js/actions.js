// Card and resource mutation actions
function togglePluginGlobal(pluginId, enable, physicalPath = null) {
  const plugin = pluginsData.find(p => p.id === pluginId || p.name === pluginId || (p.physicalPath && physicalPath && p.physicalPath === physicalPath));
  const count = (plugin && plugin.skillsCount) ? plugin.skillsCount : ((plugin && plugin.skills) ? plugin.skills.length : 1);
  const etaMs = calculatePluginSyncEta(pluginId, enable);
  setSyncingState(etaMs, enable ? count : 0);

  // Non-blocking: only show loader for this specific plugin, never lock other items
  trackItemLoading(pluginId);
  if (plugin && plugin.id && plugin.id !== pluginId) {
    trackItemLoading(plugin.id);
  }

  if (activePluginId && (activePluginId === pluginId || (plugin && activePluginId === plugin.id))) {
    const dSwitch = document.getElementById('detail-switch-container');
    const dLoader = document.getElementById('detail-loader');
    if (dSwitch && dLoader) {
      dSwitch.style.display = 'none';
      dLoader.style.display = 'block';
    }
  }
  vscode.postMessage({ command: 'togglePluginGlobal', id: pluginId, enable: enable, physicalPath: physicalPath, etaMs: etaMs, skillsCount: count });
}
window.togglePluginGlobal = togglePluginGlobal;

function togglePluginProject(workspaceRoot, pluginPath, pluginId, action) {
  const isEnabling = (action === 'enable' || action === true);
  const plugin = pluginsData.find(p => p.id === pluginId || p.name === pluginId);
  const count = (plugin && plugin.skillsCount) ? plugin.skillsCount : ((plugin && plugin.skills) ? plugin.skills.length : 1);
  const etaMs = calculatePluginSyncEta(pluginId, isEnabling);
  setSyncingState(etaMs, isEnabling ? count : 0);

  let effectiveWsRoot = workspaceRoot;
  let targetMode = multiRootTargetMode || 'primary';
  if (workspaceFoldersList && workspaceFoldersList.length > 1) {
    if (targetMode === 'specific' && multiRootSpecificFolder) {
      effectiveWsRoot = multiRootSpecificFolder;
    }
  }

  vscode.postMessage({
    command: 'togglePluginProject',
    workspaceRoot: effectiveWsRoot,
    targetMode: (workspaceFoldersList && workspaceFoldersList.length > 1) ? targetMode : undefined,
    pluginPath: pluginPath,
    id: pluginId,
    action: action,
    etaMs: etaMs,
    skillsCount: count
  });
}
window.togglePluginProject = togglePluginProject;

function toggleSkillGlobal(skillId, enable, altName = null, physicalPath = null) {
  setSyncingState(2100);
  // Non-blocking: only show loader for this specific skill, never lock other items
  trackItemLoading(skillId);
  vscode.postMessage({ command: 'toggleSkillGlobal', id: skillId, enable: enable, altName: altName || null, physicalPath: physicalPath || null });
}
window.toggleSkillGlobal = toggleSkillGlobal;

function toggleSkillProject(workspaceRoot, skillPath, skillId, action) {
  setSyncingState(2100);

  let effectiveWsRoot = workspaceRoot;
  let targetMode = multiRootTargetMode || 'primary';
  if (workspaceFoldersList && workspaceFoldersList.length > 1) {
    if (targetMode === 'specific' && multiRootSpecificFolder) {
      effectiveWsRoot = multiRootSpecificFolder;
    }
  }

  vscode.postMessage({
    command: 'toggleSkillProject',
    workspaceRoot: effectiveWsRoot,
    targetMode: (workspaceFoldersList && workspaceFoldersList.length > 1) ? targetMode : undefined,
    physicalPath: skillPath,
    id: skillId,
    action: action
  });
}
window.toggleSkillProject = toggleSkillProject;

function disconnectFolder(sourceFile, configuredPath) {
  setSyncingState(2100);
  vscode.postMessage({
    command: 'disconnectFolder',
    sourceFile: sourceFile,
    configuredPath: configuredPath
  });
}
window.disconnectFolder = disconnectFolder;

function toggleItem(category, itemId, enable, physicalPath = null) {
  setSyncingState(2100);
  if (category === 'plugin') {
    togglePluginGlobal(itemId, enable, physicalPath);
  } else if (category === 'skill') {
    toggleSkillGlobal(itemId, enable, null, physicalPath);
  } else {
    // Non-blocking: only show loader for this specific item, never lock other items
    trackItemLoading(itemId);
    vscode.postMessage({ command: 'toggle', category: category, id: itemId, enable: enable });
  }
}
window.toggleItem = toggleItem;

function openItemFolder(category, itemId, isEnabled, isLocal, physicalPath) {
  vscode.postMessage({
    command: 'openItemFolder',
    category: category,
    id: itemId,
    isEnabled: isEnabled,
    isLocal: !!isLocal,
    physicalPath: physicalPath || ''
  });
}
window.openItemFolder = openItemFolder;

function openFileInEditor(category, physicalPath, itemId) {
  vscode.postMessage({
    command: 'openFileInEditor',
    category: category,
    physicalPath: physicalPath,
    id: itemId
  });
}
window.openFileInEditor = openFileInEditor;

function toggleMcpServer(physicalPath, serverName, enable) {
  setSyncingState(2100);
  vscode.postMessage({
    command: 'toggleMcpServer',
    physicalPath: physicalPath,
    serverName: serverName,
    enable: enable
  });
}
window.toggleMcpServer = toggleMcpServer;

function moveItem(itemId, category, sourcePluginId, isEnabled, isLocal, physicalPath) {
  vscode.postMessage({
    command: 'requestMove',
    itemId: itemId,
    category: category,
    sourcePluginId: sourcePluginId,
    isEnabled: isEnabled,
    isLocal: !!isLocal,
    physicalPath: physicalPath || ''
  });
}
window.moveItem = moveItem;

function deleteItem(category, itemId, displayName, physicalPath) {
  setSyncingState(2100);
  vscode.postMessage({
    command: 'deleteItem',
    category: category,
    itemId: itemId,
    displayName: displayName || itemId,
    physicalPath: physicalPath || ''
  });
}
window.deleteItem = deleteItem;

function toggleHook(physicalPath, hookName, enable) {
  setSyncingState(2100);
  vscode.postMessage({
    command: 'toggleHook',
    physicalPath: physicalPath,
    hookName: hookName,
    enable: enable
  });
}
window.toggleHook = toggleHook;

function deleteHook(hookName, physicalPath) {
  setSyncingState(2100);
  vscode.postMessage({
    command: 'deleteHook',
    hookName: hookName,
    physicalPath: physicalPath
  });
}
window.deleteHook = deleteHook;

function deleteMcpServer(serverName, physicalPath) {
  setSyncingState(2100);
  vscode.postMessage({
    command: 'deleteMcpServer',
    serverName: serverName,
    physicalPath: physicalPath
  });
}
window.deleteMcpServer = deleteMcpServer;

function moveMcpServer(serverName, physicalPath) {
  moveItem(serverName, 'mcp', null, false, false, physicalPath);
}
window.moveMcpServer = moveMcpServer;

function moveHook(hookName, physicalPath) {
  moveItem(hookName, 'hook', null, false, false, physicalPath);
}
window.moveHook = moveHook;

function editMetadata(field) {
  if (!activePluginId) return;
  if (typeof enterHeroEditMode === 'function') {
    enterHeroEditMode(field);
    return;
  }
  if (typeof openEditPluginModal === 'function') {
    openEditPluginModal(activePluginId, field);
    return;
  }
}
window.editMetadata = editMetadata;

function openExternalUrl(url, event) {
  if (event) {
    event.stopPropagation();
    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
  }
  if (!url) return;
  const href = url.startsWith('http://') || url.startsWith('https://') ? url : `https://${url}`;
  vscode.postMessage({
    command: 'openExternalUrl',
    url: href
  });
}
window.openExternalUrl = openExternalUrl;

function toggleSkillFileMark(skillId, physicalPath, markName, checked) {
  if (!physicalPath) return;
  setSyncingState(1500);
  if (skillId) trackItemLoading(skillId);
  const patch = {};
  if (markName === 'model') patch.model = !!checked;
  if (markName === 'user') patch.user = !!checked;
  vscode.postMessage({
    command: 'updateSkillMarks',
    id: skillId || '',
    physicalPath: physicalPath,
    patch: patch
  });
}
window.toggleSkillFileMark = toggleSkillFileMark;

function setDshMcpMode(setId, scope, mode, writeToFile = false, physicalPath = '', mcpConfigFile = '') {
  setSyncingState(1500);
  vscode.postMessage({
    command: 'setDshMcpMode',
    setId: setId,
    scope: scope,
    mode: mode,
    writeToFile: !!writeToFile,
    physicalPath: physicalPath || '',
    mcpConfigFile: mcpConfigFile || '',
    workspaceRoot: getActiveWorkspaceRoot()
  });
}
window.setDshMcpMode = setDshMcpMode;

function toggleDshSourceNewStatus(folderPath, enableNew) {
  if (!folderPath) return;
  setSyncingState(1200);
  vscode.postMessage({
    command: 'setDshSourceNewStatus',
    folderPath: folderPath,
    enableNew: !!enableNew
  });
}
window.toggleDshSourceNewStatus = toggleDshSourceNewStatus;

function changeDshDefaultMcpMode(mode) {
  if (!mode) return;
  setDshMcpMode('*', 'default', mode, false);
}
window.changeDshDefaultMcpMode = changeDshDefaultMcpMode;

function openDshChatToolsModal(ev) {
  if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
  vscode.postMessage({ command: 'dshOpenChatTools' });
}
window.openDshChatToolsModal = openDshChatToolsModal;

function openDshCreateMcpModal(ev) {
  if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
  vscode.postMessage({ command: 'dshOpenCreateMcpModal' });
}
window.openDshCreateMcpModal = openDshCreateMcpModal;

function updateDshThemeButtonLabel() {
  const txtEl = document.getElementById('btn-dsh-theme-text');
  if (!txtEl) return;
  const cur = (typeof window !== 'undefined' && window.DSH_PANEL_THEME) || dshPanelTheme || 'dsh';
  txtEl.textContent = cur === 'native'
    ? t('dshThemeDarkBtn', 'Тема: Dark')
    : t('dshThemeAutoBtn', 'Тема: Авто DSH');
}
window.updateDshThemeButtonLabel = updateDshThemeButtonLabel;

function toggleDshPanelTheme(ev) {
  if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
  const cur = (typeof window !== 'undefined' && window.DSH_PANEL_THEME) || dshPanelTheme || 'dsh';
  const next = cur === 'native' ? 'dsh' : 'native';
  dshPanelTheme = next;
  if (typeof window !== 'undefined') window.DSH_PANEL_THEME = next;
  document.documentElement.setAttribute('data-dsh-theme', next);
  if (next === 'native') {
    document.documentElement.style.colorScheme = 'dark';
    document.documentElement.removeAttribute('data-dsh-light');
  }
  updateDshThemeButtonLabel();
  vscode.postMessage({ command: 'dshTogglePanelTheme', theme: next });
}
window.toggleDshPanelTheme = toggleDshPanelTheme;

function restartDshMcpServer(serverKey) {
  if (!serverKey) return;
  setSyncingState(1800);
  vscode.postMessage({ command: 'dshRestartMcp', server: serverKey });
}
window.restartDshMcpServer = restartDshMcpServer;

function openDshExternalUi() {
  vscode.postMessage({ command: 'openDshUi' });
}
window.openDshExternalUi = openDshExternalUi;

function installDshPluginFromDesktop(btnEl) {
  if (btnEl) {
    btnEl.disabled = true;
    const lbl = btnEl.querySelector('.dsh-install-btn-label');
    if (lbl) lbl.textContent = t('dshInstallingPluginBtn', '⏳ Установка плагина…');
    else btnEl.textContent = t('dshInstallingPluginBtn', '⏳ Установка плагина…');
  }
  const errEl = document.getElementById('dsh-setup-error-box');
  if (errEl) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  }
  vscode.postMessage({ command: 'installDshPlugin' });
}
window.installDshPluginFromDesktop = installDshPluginFromDesktop;

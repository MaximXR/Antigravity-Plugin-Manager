// Project selectors, workspace scopes, connected folders, and tab switching
let isConfigReposCollapsed = window.isConfigReposCollapsed || false;
function toggleConfigReposSection() {
  isConfigReposCollapsed = !isConfigReposCollapsed;
  window.isConfigReposCollapsed = isConfigReposCollapsed;
  const body = document.getElementById('config-repos-body');
  const chevron = document.getElementById('config-repos-chevron');
  if (body) body.classList.toggle('collapsed', isConfigReposCollapsed);
  if (chevron) chevron.classList.toggle('collapsed', isConfigReposCollapsed);
}
window.toggleConfigReposSection = toggleConfigReposSection;

function renderAntigravityProjectsSelector() {
  const container = document.getElementById('project-selector-container');
  const select = document.getElementById('antigravity-project-select');
  if (!container || !select) return;

  if (typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) {
    if (!dshStateInfo || !dshStateInfo.dshInstalled || !dshStateInfo.pluginInstalled) {
      container.style.display = 'none';
      return;
    }
  }

  const hasNative = antigravityProjectsList && antigravityProjectsList.length > 0;
  const hasCustom = customFoldersList && customFoldersList.length > 0;

  if (!isDesktopHost && !isDshPluginHost && !hasNative && !hasCustom) {
    container.style.display = 'none';
    return;
  }

  container.style.display = 'flex';

  let html = '';
  // 1. Option for "No project (Global context only)"
  const isNoneSel = !activeProjectId ? 'selected' : '';
  html += `<option value="" ${isNoneSel} style="background-color: #181825; color: #94a3b8;">${escapeHtml(t('noProjectGlobalOnly', '🌐 Без проекта (только глобальный контекст)'))}</option>`;

  // 2. Native Antigravity / DSH Projects group
  if (hasNative) {
    const groupTitle = activeRuntimeTarget === 'dsh'
      ? t('dshProjectsGroup', 'Рабочие проекты DSH')
      : t('antigravityProjectsGroup', 'Проекты Antigravity');
    html += `<optgroup label="${escapeHtml(groupTitle)}">`;
    antigravityProjectsList.forEach(p => {
      const isSel = p.id === activeProjectId ? 'selected' : '';
      const folderCount = p.folders ? p.folders.length : 1;
      const countTag = folderCount > 1 ? ` (${folderCount})` : '';
      html += `<option value="${escapeHtml(p.id)}" ${isSel} style="background-color: #181825; color: #f8fafc;">${escapeHtml(p.name)}${countTag}</option>`;
    });
    html += `</optgroup>`;
  }

  // 3. Custom Folders group
  if (hasCustom) {
    html += `<optgroup label="${escapeHtml(t('customFoldersGroup', 'Пользовательские папки'))}">`;
    customFoldersList.forEach(c => {
      const isSel = c.id === activeProjectId ? 'selected' : '';
      const displayPath = c.primaryPath || (c.folders && c.folders[0] ? c.folders[0].fsPath : '');
      const pathHint = displayPath ? ` (${displayPath})` : '';
      html += `<option value="${escapeHtml(c.id)}" ${isSel} title="${escapeHtml(displayPath)}" style="background-color: #181825; color: #a5b4fc;">📁 ${escapeHtml(c.name)}${escapeHtml(pathHint)} [${t('badgeCustomFolder', 'Пользовательская')}]</option>`;
    });
    html += `</optgroup>`;
  }

  // 4. Action: Choose custom folder
  html += `<option value="__browse_folder__" style="background-color: #1e1e2e; color: #38bdf8; font-weight: 600;">${escapeHtml(t('optChooseCustomFolder', '📂 + Выбрать другую папку...'))}</option>`;

  // 5. Action: Remove active custom folder if custom is currently active
  if (activeProjectId && activeProjectId.startsWith('custom:')) {
    html += `<option value="__remove_current_custom__" style="background-color: #1e1e2e; color: #f87171; font-weight: 500;">${escapeHtml(t('optRemoveCustomFolder', '✕ Убрать текущую папку из списка...'))}</option>`;
  }

  select.innerHTML = html;

  // Set tooltip on select element showing full path of active project
  let currentActivePath = '';
  if (activeProjectId) {
    if (activeProjectId.startsWith('custom:')) {
      const c = (customFoldersList || []).find(item => item.id === activeProjectId);
      if (c) currentActivePath = c.primaryPath || (c.folders && c.folders[0] ? c.folders[0].fsPath : '');
    } else {
      const p = (antigravityProjectsList || []).find(item => item.id === activeProjectId);
      if (p) currentActivePath = p.primaryPath || (p.folders && p.folders[0] ? p.folders[0].fsPath : '');
    }
  }
  select.title = currentActivePath || (activeProjectId || '');
}
window.renderAntigravityProjectsSelector = renderAntigravityProjectsSelector;

function switchAntigravityProject(projectId) {
  if (projectId === '__browse_folder__') {
    renderAntigravityProjectsSelector();
    vscode.postMessage({
      command: 'chooseCustomWorkspaceFolder'
    });
    return;
  }
  if (projectId === '__remove_current_custom__') {
    renderAntigravityProjectsSelector();
    removeCurrentCustomFolder();
    return;
  }

  activeProjectId = projectId || null;
  document.body.classList.add('loading');
  vscode.postMessage({
    command: 'switchAntigravityProject',
    projectId: activeProjectId
  });
}
window.switchAntigravityProject = switchAntigravityProject;

function refreshAntigravityProjects(btnEl) {
  if (btnEl) {
    const icon = btnEl.querySelector('.refresh-spin-icon');
    if (icon) icon.classList.add('rotating');
  }
  vscode.postMessage({
    command: 'refreshAntigravityProjects'
  });
}
window.refreshAntigravityProjects = refreshAntigravityProjects;

function changeMultiRootTargetMode(mode) {
  multiRootTargetMode = mode;
  const specificSelect = document.getElementById('multi-root-specific-folder-select');
  if (specificSelect) {
    specificSelect.style.display = mode === 'specific' ? 'inline-block' : 'none';
  }
}
window.changeMultiRootTargetMode = changeMultiRootTargetMode;

function changeMultiRootSpecificFolder(folderPath) {
  multiRootSpecificFolder = folderPath;
}
window.changeMultiRootSpecificFolder = changeMultiRootSpecificFolder;

function renderMultiRootTargetControls() {
  const row = document.getElementById('multi-root-target-row');
  const modeSelect = document.getElementById('multi-root-target-mode');
  const specSelect = document.getElementById('multi-root-specific-folder-select');
  if (!row) return;

  if (!workspaceFoldersList || workspaceFoldersList.length <= 1) {
    row.style.display = 'none';
    return;
  }

  row.style.display = 'flex';
  if (modeSelect) modeSelect.value = multiRootTargetMode;

  if (specSelect) {
    specSelect.style.display = multiRootTargetMode === 'specific' ? 'inline-block' : 'none';
    specSelect.innerHTML = workspaceFoldersList.map((w, idx) => {
      const isSel = (multiRootSpecificFolder ? w.fsPath === multiRootSpecificFolder : idx === 0) ? 'selected' : '';
      return `<option value="${escapeHtml(w.fsPath)}" ${isSel} style="background-color: #181825; color: #f8fafc;">${escapeHtml(w.name)}</option>`;
    }).join('');
    if (!multiRootSpecificFolder && workspaceFoldersList.length > 0) {
      multiRootSpecificFolder = workspaceFoldersList[0].fsPath;
    }
  }
}
window.renderMultiRootTargetControls = renderMultiRootTargetControls;

function renderWorkspaceSelector() {
  const blockEl = document.getElementById('workspace-scope-block');
  const titleLabelEl = document.getElementById('workspace-scope-title-label');
  const pathEl = document.getElementById('workspace-scope-path');
  const selectEl = document.getElementById('workspace-selector-select');
  const helpEl = document.getElementById('workspace-scope-help');
  const hintEl = document.getElementById('workspace-multi-hint');
  const removeCustomBtn = document.getElementById('btn-remove-custom-workspace');
  if (!blockEl) return;

  if (!workspaceFoldersList || workspaceFoldersList.length === 0) {
    blockEl.style.display = 'none';
    selectedWorkspaceRoot = null;
    if (pathEl) pathEl.style.display = 'none';
    if (removeCustomBtn) removeCustomBtn.style.display = 'none';
    renderMultiRootTargetControls();
    return;
  }

  blockEl.style.display = 'flex';
  const currentRoot = getActiveWorkspaceRoot();

  // Check if current workspace is a custom user folder
  const isCustomWorkspace = !!(activeProjectId && activeProjectId.startsWith('custom:')) ||
    (customFoldersList || []).some(c => c.id === activeProjectId || (currentRoot && normalizePathStr(c.primaryPath) === normalizePathStr(currentRoot)));

  if (removeCustomBtn) {
    removeCustomBtn.style.display = isCustomWorkspace ? 'inline-flex' : 'none';
  }

  if (workspaceFoldersList.length === 1) {
    const singleWs = workspaceFoldersList[0];
    selectedWorkspaceRoot = singleWs.fsPath;
    if (titleLabelEl) {
      titleLabelEl.textContent = `${t('storageScopeWorkspace', 'Рабочая область')}: ${singleWs.name}`;
    }
    if (pathEl) {
      pathEl.style.display = 'inline-block';
      pathEl.textContent = singleWs.fsPath;
      pathEl.title = `${t('clickToOpenFolder', 'Нажмите, чтобы открыть папку в проводнике')}: ${singleWs.fsPath}`;
    }
    if (selectEl) selectEl.style.display = 'none';
    if (helpEl) helpEl.style.display = 'none';
    if (hintEl) hintEl.style.display = 'none';
    renderMultiRootTargetControls();
    return;
  }

  // Multi-root workspace
  if (titleLabelEl) {
    titleLabelEl.textContent = `${t('storageScopeWorkspace', 'Рабочая область')}:`;
  }
  if (pathEl) {
    if (selectedWorkspaceRoot) {
      pathEl.style.display = 'inline-block';
      pathEl.textContent = selectedWorkspaceRoot;
      pathEl.title = `${t('clickToOpenFolder', 'Нажмите, чтобы открыть папку в проводнике')}: ${selectedWorkspaceRoot}`;
    } else {
      pathEl.style.display = 'none';
    }
  }
  if (helpEl) {
    helpEl.style.display = 'inline-block';
    helpEl.title = t('workspaceMultiRootTooltip', 'В мульти-проектах Antigravity IDE по умолчанию считывает контекст из первой (верхней) основной папки.');
  }
  if (hintEl) {
    hintEl.style.display = 'block';
    hintEl.textContent = `💡 ${t('workspaceSelectorHint', 'Antigravity IDE по умолчанию использует первую (верхнюю) папку как основную. Настройки будут применены к выбранному проекту.')}`;
  }

  if (selectEl) {
    selectEl.style.display = 'inline-block';
    selectEl.innerHTML = workspaceFoldersList.map((w, idx) => {
      const isSelected = w.fsPath === selectedWorkspaceRoot ? 'selected' : '';
      const isPrimary = idx === 0;
      const primaryTag = isPrimary ? ` [${t('workspacePrimaryTag', 'Основной')}]` : '';
      return `<option value="${escapeHtml(w.fsPath)}" ${isSelected} style="background-color: #181825; color: #f8fafc;">${escapeHtml(w.name)}${primaryTag}</option>`;
    }).join('');

    selectEl.onchange = (e) => {
      selectedWorkspaceRoot = e.target.value;
      if (pathEl) {
        pathEl.textContent = selectedWorkspaceRoot;
        pathEl.title = `${t('clickToOpenFolder', 'Нажмите, чтобы открыть папку в проводнике')}: ${selectedWorkspaceRoot}`;
      }
      renderConnectedFolders();
      renderCurrentTab();
    };
  }

  renderMultiRootTargetControls();
}
window.renderWorkspaceSelector = renderWorkspaceSelector;

function openProjectRootFolder() {
  const wsRoot = getActiveWorkspaceRoot();
  if (wsRoot) {
    vscode.postMessage({
      command: 'openFolder',
      path: wsRoot,
      folderPath: wsRoot
    });
  }
}
window.openProjectRootFolder = openProjectRootFolder;

function removeCurrentCustomFolder() {
  const currentWs = getActiveWorkspaceRoot();
  const customItem = (customFoldersList || []).find(c => c.id === activeProjectId || (currentWs && normalizePathStr(c.primaryPath) === normalizePathStr(currentWs)));
  const folderPath = customItem ? customItem.primaryPath : currentWs;
  if (!folderPath) return;

  const folderName = customItem ? customItem.name : folderPath.replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'folder';
  const confirmMsg = (t('removeCustomFolderConfirm', 'Убрать пользовательскую папку «{name}» из списка проектов?')).replace('{name}', folderName);

  if (typeof openDeleteConfirmModal === 'function') {
    openDeleteConfirmModal({
      kind: 'customFolder',
      category: 'folder',
      displayName: folderName,
      physicalPath: folderPath,
      customTitle: t('removeCustomFolderBtn', window.LANG === 'en' ? 'Remove Folder from List' : 'Убрать из списка'),
      customMessage: confirmMsg
    });
    return;
  }

  document.body.classList.add('loading');
  vscode.postMessage({
    command: 'removeCustomWorkspaceFolder',
    folderPath: folderPath
  });
}
window.removeCurrentCustomFolder = removeCurrentCustomFolder;

function renderConnectedFolders() {
  const globalContainer = document.getElementById('connected-repos-global-container');
  const globalChipsEl = document.getElementById('connected-repos-global-chips');
  const wsContainer = document.getElementById('connected-repos-workspace-container');
  const wsChipsEl = document.getElementById('connected-repos-workspace-chips');

  const globalList = (connectedFoldersList || []).filter(cf => cf.scope === 'global');
  const wsRoot = getActiveWorkspaceRoot();
  const wsList = (connectedFoldersList || []).filter(cf => {
    if (cf.scope !== 'workspace') return false;
    if (!wsRoot) return true;
    return !cf.workspaceRoot || normalizePathStr(cf.workspaceRoot) === normalizePathStr(wsRoot);
  });

  const isDshRO = typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode();
  const renderChipsHtml = (list) => {
    return list.map(cf => {
      const isPlugin = cf.type === 'plugin' || cf.type === 'plugins';
      const isMissing = cf.exists === false;
      const typeIcon = isPlugin ? '🔌' : '⚡';
      const typeLabel = isPlugin ? t('tabPlugins', 'Plugins') : t('tabSkills', 'Skills');
      const folderPath = cf.path || cf.physicalPath || cf.configuredPath || '';
      const folderName = cf.folderName || cf.label || (folderPath ? folderPath.replace(/\\/g, '/').split('/').filter(Boolean).pop() : '');

      if (isMissing) {
        const tooltip = `${t('folderNotFound', 'Папка не найдена')}: ${folderPath}`;
        return `
          <div class="repo-chip repo-chip-missing" title="${escapeHtml(tooltip)}">
            <span class="repo-chip-badge badge-missing">⚠️ ${t('folderNotFound', 'Не найдена')}</span>
            <span class="repo-chip-icon">${typeIcon}</span>
            <span class="repo-chip-name">${escapeHtml(folderName)}</span>
            <span class="repo-chip-path">${escapeHtml(folderPath)}</span>
            ${!isDshRO ? `
              <button class="repo-chip-replace-btn" title="${t('replaceFolderTitle', 'Выбрать новую папку для замены')}" onclick="event.stopPropagation(); replaceConnectedFolder('${escapeQuotes(cf.sourceFile || '')}', '${escapeQuotes(cf.configuredPath || folderPath)}', '${escapeQuotes(cf.workspaceRoot || '')}')">
                <span>↺ ${t('replaceFolder', 'Заменить')}</span>
              </button>
              <button class="repo-chip-disconnect" title="${t('disconnect', 'Disconnect')}" onclick="event.stopPropagation(); disconnectFolder('${escapeQuotes(cf.sourceFile || '')}', '${escapeQuotes(cf.configuredPath || folderPath)}')">×</button>
            ` : ''}
          </div>
        `;
      }

      const badgeClass = isPlugin ? 'badge-global' : 'badge-workspace';
      const chipTooltip = `${t('clickToOpenFolder', 'Click to open folder in File Explorer')}: ${folderPath} (${typeLabel})`;
      let dshNewPill = '';
      if (activeRuntimeTarget === 'dsh' && cf.dshNewStatus !== undefined) {
        const newStatusLabel = cf.dshNewStatus ? escapeHtml(t('dshFolderNewStatusOn', 'новые: вкл')) : escapeHtml(t('dshFolderNewStatusOff', 'новые: выкл'));
        dshNewPill = isDshRO
          ? `<span class="repo-chip-dsh-newstatus ${cf.dshNewStatus ? 'is-on' : ''} is-readonly">${newStatusLabel}</span>`
          : `<button type="button" class="repo-chip-dsh-newstatus ${cf.dshNewStatus ? 'is-on' : ''}" title="DSH newStatus" onclick="event.stopPropagation(); toggleDshSourceNewStatus('${escapeQuotes(folderPath)}', ${cf.dshNewStatus ? 'false' : 'true'})">${newStatusLabel}</button>`;
      }

      return `
        <div class="repo-chip" title="${escapeHtml(chipTooltip)}" onclick="openConnectedFolder('${escapeQuotes(folderPath)}')">
          <span class="repo-chip-badge ${badgeClass}">${typeLabel}</span>
          <span class="repo-chip-icon">${typeIcon}</span>
          <span class="repo-chip-name">${escapeHtml(folderName)}</span>
          <span class="repo-chip-path">${escapeHtml(folderPath)}</span>
          ${dshNewPill}
          ${!isDshRO ? `<button class="repo-chip-disconnect" title="${t('disconnect', 'Disconnect')}" onclick="event.stopPropagation(); disconnectFolder('${escapeQuotes(cf.sourceFile || '')}', '${escapeQuotes(cf.configuredPath || folderPath)}')">×</button>` : ''}
        </div>
      `;
    }).join('');
  };

  if (globalContainer && globalChipsEl) {
    if (globalList.length === 0) {
      globalContainer.style.display = 'none';
      globalChipsEl.innerHTML = '';
    } else {
      globalContainer.style.display = 'flex';
      globalChipsEl.innerHTML = renderChipsHtml(globalList);
    }
  }

  if (wsContainer && wsChipsEl) {
    if (wsList.length === 0) {
      wsContainer.style.display = 'none';
      wsChipsEl.innerHTML = '';
    } else {
      wsContainer.style.display = 'flex';
      wsChipsEl.innerHTML = renderChipsHtml(wsList);
    }
  }
}
window.renderConnectedFolders = renderConnectedFolders;

function openConnectedFolder(folderPath) {
  if (folderPath) {
    vscode.postMessage({ command: 'openFolder', path: folderPath });
  }
}
window.openConnectedFolder = openConnectedFolder;

function syncConfigReposMenuLayer() {
  const section = document.getElementById('config-repos-section');
  if (!section) return;
  const globalMenu = document.getElementById('connect-menu-global');
  const projectMenu = document.getElementById('connect-menu-project');
  const isOpen = Boolean(
    (globalMenu && globalMenu.style.display === 'block') ||
    (projectMenu && projectMenu.style.display === 'block')
  );
  section.classList.toggle('has-menu-open', isOpen);
}

function closeAllConnectMenus() {
  const gm = document.getElementById('connect-menu-global');
  const pm = document.getElementById('connect-menu-project');
  const wasOpen = Boolean(
    (gm && gm.style.display === 'block') ||
    (pm && pm.style.display === 'block')
  );
  if (gm) gm.style.display = 'none';
  if (pm) pm.style.display = 'none';
  syncConfigReposMenuLayer();
  return wasOpen;
}
window.closeAllConnectMenus = closeAllConnectMenus;

function toggleConnectMenu(scope, event) {
  if (event) event.stopPropagation();
  const globalMenu = document.getElementById('connect-menu-global');
  const projectMenu = document.getElementById('connect-menu-project');

  if (scope === 'global') {
    if (projectMenu) projectMenu.style.display = 'none';
    if (globalMenu) {
      globalMenu.style.display = globalMenu.style.display === 'block' ? 'none' : 'block';
    }
  } else {
    if (globalMenu) globalMenu.style.display = 'none';
    if (projectMenu) {
      projectMenu.style.display = projectMenu.style.display === 'block' ? 'none' : 'block';
    }
  }
  syncConfigReposMenuLayer();
}
window.toggleConnectMenu = toggleConnectMenu;

function triggerConnectFolder(type, scope) {
  closeAllConnectMenus();

  if (scope === 'workspace') {
    const wsRoot = getActiveWorkspaceRoot();
    vscode.postMessage({ command: 'connectFolder', type, scope: 'workspace', workspaceRoot: wsRoot });
  } else {
    vscode.postMessage({ command: 'connectFolder', type, scope: 'global' });
  }
}
window.triggerConnectFolder = triggerConnectFolder;

function replaceConnectedFolder(sourceFile, oldPath, wsRoot) {
  vscode.postMessage({
    command: 'replaceConnectedFolder',
    sourceFile,
    oldPath,
    workspaceRoot: wsRoot || getActiveWorkspaceRoot()
  });
}
window.replaceConnectedFolder = replaceConnectedFolder;

// Close connect menus on click outside
document.addEventListener('click', (e) => {
  if (!e.target.closest('.connect-dropdown-wrapper')) {
    closeAllConnectMenus();
  }
});

function triggerRefresh(btn) {
  document.querySelectorAll('.refresh-spin-icon').forEach(icon => icon.classList.add('rotating'));
  document.body.classList.add('loading');
  setSyncingState(1500);
  vscode.postMessage({ command: 'refresh' });
  setTimeout(() => {
    document.querySelectorAll('.refresh-spin-icon').forEach(icon => icon.classList.remove('rotating'));
    document.body.classList.remove('loading');
  }, 1200);
}
window.triggerRefresh = triggerRefresh;

function triggerSoftApply(event) {
  if (event) event.stopPropagation();
  if (syncCountdownInterval) {
    clearInterval(syncCountdownInterval);
    syncCountdownInterval = null;
  }
  if (syncHideTimeout) {
    clearTimeout(syncHideTimeout);
    syncHideTimeout = null;
  }
  syncRemainingMs = 0;
  currentSyncSkillsCount = 0;
  const badge = document.getElementById('sync-status-badge');
  const text = document.getElementById('sync-status-text');
  const strip = document.getElementById('sync-status-strip');
  const btn = document.getElementById('btn-sync-soft-apply');
  if (strip) strip.style.display = 'flex';
  if (badge) {
    badge.className = 'sync-status-badge syncing';
    badge.style.display = 'inline-flex';
    badge.style.opacity = '1';
  }
  if (text) text.textContent = t('syncFinalizing', 'IDE: синхр...');
  if (btn) btn.style.display = 'none';
  vscode.postMessage({ command: 'softApplyIde' });
}
window.triggerSoftApply = triggerSoftApply;

function scrollToStickyNav() {
  if (typeof window.scrollTo === 'function') {
    window.scrollTo(0, 0);
  }
}
window.scrollToStickyNav = scrollToStickyNav;

function switchTab(tabName) {
  currentTab = tabName;
  activePluginId = null; // Switching tabs exits plugin detail view
  
  // Update Tab button CSS classes
  document.getElementById('tab-btn-active')?.classList.toggle('active', tabName === 'active');
  document.getElementById('tab-btn-plugins')?.classList.toggle('active', tabName === 'plugins');
  document.getElementById('tab-btn-skills')?.classList.toggle('active', tabName === 'skills');
  document.getElementById('tab-btn-workflows')?.classList.toggle('active', tabName === 'workflows');
  document.getElementById('tab-btn-rules')?.classList.toggle('active', tabName === 'rules');
  document.getElementById('tab-btn-mcp')?.classList.toggle('active', tabName === 'mcp');
  document.getElementById('tab-btn-hooks')?.classList.toggle('active', tabName === 'hooks');
  
  // Update heading text
  if (tabName === 'active') {
    listSectionTitle.textContent = '⚡ ' + t('tabActive', 'Active Context');
  } else if (tabName === 'plugins') {
    listSectionTitle.textContent = t('tabPlugins', 'Plugins');
  } else if (tabName === 'skills') {
    listSectionTitle.textContent = t('tabSkills', 'Skills');
  } else if (tabName === 'workflows') {
    listSectionTitle.textContent = t('tabWorkflows', 'Workflows');
  } else if (tabName === 'rules') {
    listSectionTitle.textContent = t('tabRules', 'Rules');
  } else if (tabName === 'mcp') {
    listSectionTitle.textContent = t('tabMcp', 'MCP');
  } else if (tabName === 'hooks') {
    listSectionTitle.textContent = t('tabHooks', 'Hooks');
  }
  
  if (searchInput) searchInput.value = '';
  renderCurrentTab();
  scrollToStickyNav();
}
window.switchTab = switchTab;

function toggleEnvRailCollapsed() {
  isEnvRailCollapsed = !isEnvRailCollapsed;
  try {
    if (typeof localStorage !== 'undefined') {
      if (isEnvRailCollapsed) localStorage.removeItem('apm_env_rail_expanded');
      else localStorage.setItem('apm_env_rail_expanded', '1');
    }
  } catch (_) {}
  renderEnvironmentSidebar();
}
window.toggleEnvRailCollapsed = toggleEnvRailCollapsed;

function switchEnvironmentTarget(target) {
  if (!target || target === activeRuntimeTarget) return;
  activeRuntimeTarget = target;
  activePluginId = null;
  dshJustInstalledNotice = false;
  document.body.classList.add('loading');
  renderEnvironmentSidebar();
  vscode.postMessage({
    command: 'switchEnvironmentTarget',
    target: target
  });
}
window.switchEnvironmentTarget = switchEnvironmentTarget;

function renderEnvironmentSidebar() {
  const rail = document.getElementById('env-sidebar-rail');
  const noteStrip = document.getElementById('env-context-note-strip');
  const noteBadge = document.getElementById('env-context-note-badge');
  const noteText = document.getElementById('env-context-note-text');
  const openDshBtn = document.getElementById('btn-open-dsh-external');

  const isDsh = activeRuntimeTarget === 'dsh';
  const isDshRO = typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode();
  const dshInstalled = Boolean(dshStateInfo && dshStateInfo.dshInstalled);
  const dshPluginInstalled = Boolean(dshStateInfo && dshStateInfo.pluginInstalled);
  const dshReady = !isDshRO || (dshInstalled && dshPluginInstalled);

  if (!isDesktopHost) {
    if (rail) rail.style.display = 'none';
    if (noteStrip) noteStrip.style.display = 'none';
    if (openDshBtn) openDshBtn.style.display = 'none';
    document.body.classList.remove('has-env-rail');
  } else {
    document.body.classList.add('has-env-rail');
    if (rail) {
      rail.style.display = 'flex';
      rail.classList.toggle('collapsed', Boolean(isEnvRailCollapsed));
    }

    const toggleBtn = document.getElementById('btn-env-rail-toggle');
    if (toggleBtn) {
      const tip = isEnvRailCollapsed
        ? t('envExpandBtn', 'Развернуть панель сред')
        : t('envCollapseBtn', 'Свернуть панель сред');
      toggleBtn.setAttribute('aria-label', tip);
      toggleBtn.setAttribute('data-rail-tip', tip);
      toggleBtn.title = isEnvRailCollapsed ? '' : tip;
    }

    ['desktop', 'ide', 'dsh'].forEach((envKey) => {
      const btn = document.getElementById('env-btn-' + envKey);
      if (!btn) return;
      const isAct = activeRuntimeTarget === envKey;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });

    if (noteStrip && noteBadge && noteText) {
      noteStrip.style.display = (!activePluginId || isDshRO) ? 'flex' : 'none';
      noteStrip.classList.toggle('is-dsh', isDsh);
      if (isDshRO) {
        noteBadge.textContent = '🐋 ' + t('envTargetDsh', 'DeepSeek Harness') + ' · ' + t('dshReadOnlyBadge', 'Только просмотр');
        if (!dshInstalled) {
          noteText.textContent = t('dshNotInstalledTitle', 'Среда DeepSeek Harness не обнаружена');
        } else if (!dshPluginInstalled) {
          noteText.textContent = t('dshPluginMissingTitle', 'Плагин @maximxr/dsh-project-sets не установлен в DSH');
        } else if (dshJustInstalledNotice) {
          noteText.textContent = t('dshInstallDoneBanner', '✓ Плагин @maximxr/dsh-project-sets установлен! Перезапустите DeepSeek Harness.');
        } else {
          noteText.textContent = t('dshReadOnlyBannerText', 'Автообновляемый обзор состояния DSH. Переключение плагинов, навыков и режимов MCP выполняется прямо в интерфейсе DeepSeek Harness.');
        }
        if (openDshBtn) {
          openDshBtn.style.display = dshInstalled ? 'inline-flex' : 'none';
        }
      } else if (isDsh) {
        noteBadge.textContent = '🐋 ' + t('envTargetDsh', 'DeepSeek Harness');
        noteText.textContent = t('envDshActiveBanner', 'Среда DSH: управление project-sets (sources.json, global.json, .dsh/sets.json). В открытых чатах DSH префикс-кэш защищён до /compact или рескана.');
        if (openDshBtn) openDshBtn.style.display = 'none';
      } else if (activeRuntimeTarget === 'ide') {
        noteBadge.textContent = '💻 ' + t('envTargetIde', 'IDE Antigravity');
        noteText.textContent = t('envAgySharedNote', 'Подключённые библиотеки (plugins.json / skills.json) и проектные .agents/ общие для Antigravity 2.0 и IDE; встроенные плагины и config.json / plugin.json индивидуальны.');
        if (openDshBtn) openDshBtn.style.display = 'none';
      } else {
        noteBadge.textContent = '🪐 ' + t('envTargetDesktop', 'Antigravity 2.0');
        noteText.textContent = t('envAgySharedNote', 'Подключённые библиотеки (plugins.json / skills.json) и проектные .agents/ общие для Antigravity 2.0 и IDE; встроенные плагины и config.json / plugin.json индивидуальны.');
        if (openDshBtn) openDshBtn.style.display = 'none';
      }
    }
  }

  // Hide main tabs/toolbar/stats when Desktop DSH is not installed or plugin is missing
  const hideDshChrome = Boolean(isDshRO && !dshReady);
  const tabsLeftGroup = document.querySelector('.tabs-left-group');
  const navControlsRow = document.querySelector('.nav-controls-row');
  const navSearchRow = document.querySelector('.nav-search-row');
  const configReposSection = document.getElementById('config-repos-section');
  const statsBlock = document.getElementById('stats-block');
  if (tabsLeftGroup) tabsLeftGroup.style.display = hideDshChrome ? 'none' : '';
  if (navControlsRow) navControlsRow.style.display = hideDshChrome ? 'none' : '';
  if (navSearchRow) navSearchRow.style.display = hideDshChrome ? 'none' : '';
  if (configReposSection) configReposSection.style.display = hideDshChrome ? 'none' : '';
  if (statsBlock) statsBlock.style.display = hideDshChrome ? 'none' : '';

  // Adapt tabs & stat boxes for DSH (where Workflows & Hooks do not exist in project-sets)
  const wfTab = document.getElementById('tab-btn-workflows');
  const hkTab = document.getElementById('tab-btn-hooks');
  if (wfTab) wfTab.style.display = isDsh ? 'none' : '';
  if (hkTab) hkTab.style.display = isDsh ? 'none' : '';

  const wfStatBox = document.getElementById('val-workflows')?.closest('.stat-box');
  const hkStatBox = document.getElementById('val-hooks')?.closest('.stat-box');
  if (wfStatBox) wfStatBox.style.display = isDsh ? 'none' : '';
  if (hkStatBox) hkStatBox.style.display = isDsh ? 'none' : '';

  const liveBtn = document.getElementById('btn-live-context-toolbar');
  const softBtn = document.getElementById('btn-soft-apply-toolbar');
  const chkUpdatesBtn = document.getElementById('btn-check-updates');
  const globalConnectBtn = document.getElementById('btn-connect-menu-global');
  const projConnectBtn = document.getElementById('btn-connect-menu-project');
  const createModalBtn = document.getElementById('btn-open-create-modal');
  if (liveBtn) liveBtn.style.display = isDsh ? 'none' : 'inline-flex';
  if (softBtn) softBtn.style.display = isDsh ? 'none' : 'inline-flex';
  if (chkUpdatesBtn) chkUpdatesBtn.style.display = isDsh ? 'none' : 'inline-flex';
  if (globalConnectBtn) globalConnectBtn.style.display = isDshRO ? 'none' : '';
  if (projConnectBtn) projConnectBtn.style.display = isDsh ? 'none' : '';
  if (createModalBtn && isDshRO) createModalBtn.style.display = 'none';

  // DSH Default MCP mode selector & live DSH Plugin Host toolbar actions
  const dshDefMcpWrap = document.getElementById('dsh-default-mcp-wrap');
  const dshDefMcpSelect = document.getElementById('dsh-default-mcp-select');
  if (dshDefMcpWrap) dshDefMcpWrap.style.display = (isDsh && !isDshRO) ? 'inline-flex' : 'none';
  if (isDsh && !isDshRO && dshDefMcpSelect && dshStateInfo && dshStateInfo.defaultMcpMode) {
    dshDefMcpSelect.value = dshStateInfo.defaultMcpMode;
  }

  const dshCreateMcpBtn = document.getElementById('btn-dsh-create-mcp');
  const dshChatToolsBtn = document.getElementById('btn-dsh-chat-tools');
  const dshPendingBadge = document.getElementById('dsh-pending-cache-badge');
  const dshThemeBtn = document.getElementById('btn-dsh-theme-toggle');
  const showLiveDshBtns = Boolean(isDsh && isDshPluginHost);
  if (dshCreateMcpBtn) dshCreateMcpBtn.style.display = showLiveDshBtns ? 'inline-flex' : 'none';
  if (dshChatToolsBtn) dshChatToolsBtn.style.display = showLiveDshBtns ? 'inline-flex' : 'none';
  if (dshPendingBadge) {
    const pendingCnt = (showLiveDshBtns && dshLiveSession && dshLiveSession.pendingChangesCount) ? Number(dshLiveSession.pendingChangesCount) : 0;
    if (pendingCnt > 0) {
      dshPendingBadge.style.display = 'inline-block';
      dshPendingBadge.textContent = '⚡' + pendingCnt;
    } else {
      dshPendingBadge.style.display = 'none';
    }
  }
  if (dshThemeBtn) {
    dshThemeBtn.style.display = showLiveDshBtns ? 'inline-flex' : 'none';
    if (showLiveDshBtns && typeof updateDshThemeButtonLabel === 'function') {
      updateDshThemeButtonLabel();
    }
  }

  // Adapt quick-open config & folder button labels between Antigravity and DSH
  const cfgBtn = document.getElementById('btn-open-config-json');
  const plgBtn = document.getElementById('btn-open-plugins-json');
  const sklBtn = document.getElementById('btn-open-skills-json');
  const projPlgBtn = document.getElementById('btn-open-project-plugins-json');
  const projSklBtn = document.getElementById('btn-open-project-skills-json');
  const openActiveBtn = document.getElementById('btn-open-active');
  const openSkillsFolderBtn = document.getElementById('btn-open-skills-folder');
  const openProjAgentsBtn = document.getElementById('btn-open-project-agents-folder');
  if (cfgBtn) {
    cfgBtn.textContent = isDsh ? '⚙️ global.json' : ('⚙️ ' + t('openConfigJson', 'config.json'));
    cfgBtn.title = isDsh ? 'DSH project-sets global.json' : 'Antigravity native configuration (~/.gemini/config/config.json)';
  }
  if (plgBtn) {
    plgBtn.textContent = isDsh ? '🔌 sources.json' : ('🔌 ' + t('openPluginsJson', 'plugins.json'));
    plgBtn.title = isDsh ? 'DSH project-sets sources.json' : 'Plugins repositories (~/.gemini/config/plugins.json)';
  }
  if (sklBtn) sklBtn.style.display = isDsh ? 'none' : '';
  if (projPlgBtn) {
    projPlgBtn.textContent = isDsh ? '🔌 .dsh/sets.json' : ('🔌 ' + t('openPluginsJson', 'plugins.json'));
    projPlgBtn.title = isDsh ? 'Workspace DSH manifest (.dsh/sets.json)' : 'Workspace plugins repositories (.agents/plugins.json)';
  }
  if (projSklBtn) projSklBtn.style.display = isDsh ? 'none' : '';
  if (openActiveBtn) {
    openActiveBtn.textContent = isDsh
      ? ('📁 ' + (window.LANG === 'en' ? 'DSH State Folder' : 'Папка состояния DSH'))
      : ('📁 ' + t('openPluginsFolderBtn', 'Open Plugins folder'));
    openActiveBtn.title = isDsh
      ? ((dshStateInfo && dshStateInfo.stateDir) || '~/.dsh/profiles/web/project-sets')
      : '~/.gemini/config/plugins';
  }
  if (openSkillsFolderBtn) openSkillsFolderBtn.style.display = isDsh ? 'none' : '';
  if (openProjAgentsBtn) {
    openProjAgentsBtn.textContent = isDsh
      ? '📁 .dsh'
      : ('📁 ' + t('openAgentsFolderBtn', '.agents folder'));
    openProjAgentsBtn.title = isDsh ? 'Workspace .dsh folder' : 'Workspace .agents folder';
  }

  if (isDsh && (currentTab === 'workflows' || currentTab === 'hooks')) {
    switchTab('active');
  }
}
window.renderEnvironmentSidebar = renderEnvironmentSidebar;

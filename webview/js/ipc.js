// Listen to messages from backend (extension or desktop)
function handleIncomingMessage(message) {
  if (!message || !message.command) return;

  switch (message.command) {
    case 'syncStatus':
      handleSyncStatus(message);
      break;

    case 'init':
      // Set stats
      if (valPlugins && message.stats) valPlugins.textContent = message.stats.activePlugins + '/' + message.stats.totalPlugins;
      if (valSkills && message.stats) valSkills.textContent = message.stats.skills;
      if (valRules && message.stats) valRules.textContent = message.stats.rules;
      if (valWorkflows && message.stats) valWorkflows.textContent = message.stats.workflows;
      if (valMcp && message.stats) valMcp.textContent = message.stats.mcp !== undefined ? message.stats.mcp : 0;
      if (valHooks && message.stats) valHooks.textContent = message.stats.hooks !== undefined ? message.stats.hooks : 0;

      pluginsData = message.plugins || [];
      skillsData = message.skills || [];
      workflowsData = message.workflows || [];
      rulesData = message.rules || [];
      mcpData = message.mcpServers || [];
      hooksData = message.hooks || [];
      workspaceFoldersList = message.workspaceFolders || [];
      conflictsList = message.conflicts || [];
      connectedFoldersList = message.connectedFolders || [];
      if (message.isDshPluginHost !== undefined) {
        isDshPluginHost = Boolean(message.isDshPluginHost);
      }
      if (message.isDesktopHost !== undefined) {
        isDesktopHost = Boolean(message.isDesktopHost);
      }
      if (message.runtimeTarget) {
        activeRuntimeTarget = message.runtimeTarget;
      }
      dshStateInfo = message.dshStateInfo || null;
      dshLiveSession = message.dshLiveSession || null;
      if (message.dshPanelTheme) {
        dshPanelTheme = message.dshPanelTheme;
        window.DSH_PANEL_THEME = dshPanelTheme;
      }
      if (message.antigravityProjects !== undefined) {
        antigravityProjectsList = message.antigravityProjects || [];
        customFoldersList = message.customFolders || [];
        activeProjectId = message.activeProjectId;
      }
      if (message.liveContext) {
        window.currentLiveContext = message.liveContext;
        if (typeof updateEngineWarningToolbarBadge === 'function') {
          updateEngineWarningToolbarBadge();
        }
      }
      if (message.ruleByteLimit) {
        window.RULE_PER_FILE_BYTE_LIMIT = Number(message.ruleByteLimit);
      }
      if (message.updatesState) {
        updatesData = message.updatesState;
        updateToolbarBadge();
      } else if (message.updatesState === null) {
        updatesData = null;
        updateToolbarBadge();
      }
      if (typeof window.onCreateItemCommitted === 'function') {
        window.onCreateItemCommitted();
      }
      clearAllItemLoaders();
      
      try {
        try { if (typeof renderEnvironmentSidebar === 'function') renderEnvironmentSidebar(); } catch (e) { console.error('renderEnvironmentSidebar error:', e); }
        try { renderAntigravityProjectsSelector(); } catch (e) { console.error('renderAntigravityProjectsSelector error:', e); }
        try { renderConnectedFolders(); } catch (e) { console.error('renderConnectedFolders error:', e); }
        try { renderWorkspaceSelector(); } catch (e) { console.error('renderWorkspaceSelector error:', e); }
        try { renderCurrentTab(); } catch (e) { console.error('renderCurrentTab error:', e); }
        
        if (!hasScrolledToTabs) {
          hasScrolledToTabs = true;
          scrollToStickyNav();
        }
      } catch (renderErr) {
        console.error('Error rendering webview:', renderErr);
      } finally {
        document.body.classList.remove('loading');
        document.querySelectorAll('.refresh-spin-icon').forEach(icon => icon.classList.remove('rotating'));
      }
      break;

    case 'updatesChecked':
      document.querySelectorAll('.update-icon').forEach(icon => icon.classList.remove('rotating'));
      const chkBtnText = document.getElementById('btn-check-updates-text');
      if (chkBtnText) chkBtnText.textContent = t('checkUpdates', 'Check Updates');
      if (message.updatesState) {
        updatesData = message.updatesState;
        updateToolbarBadge();
        try { renderCurrentTab(); } catch (e) {}
        if (activePluginId) {
          try { renderPluginDetailsView(); } catch (e) {}
        }
      }
      break;

    case 'appUpdateAvailable':
      if (message.update && message.update.hasUpdate) {
        window.appUpdateData = message.update;
        if (typeof showAppUpdateBanner === 'function') {
          showAppUpdateBanner(message.update);
        }
      }
      break;

    case 'updateProgress':
      appendUpdateLog(message.message);
      break;

    case 'pluginUpdated':
      appendUpdateLog('✓ ' + (message.message || 'Updated successfully!'));
      if (message.updatesState) {
        updatesData = message.updatesState;
        updateToolbarBadge();
      }
      const btnConfirmEl = document.getElementById('btn-confirm-update');
      if (btnConfirmEl) {
        btnConfirmEl.textContent = '✓ ' + (window.LANG === 'ru' ? 'Обновлено' : 'Updated');
        btnConfirmEl.style.background = '#059669';
        btnConfirmEl.disabled = true;
      }
      setTimeout(() => {
        closePluginUpdateModal();
      }, 1400);
      break;

    case 'updateFailed':
      appendUpdateLog('❌ ' + (message.error || 'Update failed'));
      const btnConfErr = document.getElementById('btn-confirm-update');
      if (btnConfErr) {
        btnConfErr.textContent = t('updateNow', 'Update');
        btnConfErr.disabled = false;
      }
      const btnCancelErr = document.getElementById('btn-cancel-update');
      if (btnCancelErr) btnCancelErr.disabled = false;
      break;

    case 'liveContextData':
      window.currentLiveContext = message.data;
      if (typeof updateEngineWarningToolbarBadge === 'function') {
        updateEngineWarningToolbarBadge();
      }
      renderLiveContextModal();
      break;

    case 'moveTargetsResponse':
      if (typeof openMoveModal === 'function') {
        openMoveModal(message);
      }
      break;

    case 'customMoveFolderChosen':
      if (typeof onCustomMoveFolderChosen === 'function') {
        onCustomMoveFolderChosen(message.folderPath);
      }
      break;

    case 'moveConflict':
      if (typeof showMoveConflict === 'function') {
        showMoveConflict(message.message);
      }
      break;

    case 'moveComplete':
      if (typeof closeMoveModal === 'function') {
        closeMoveModal();
      }
      break;

    case 'dshPluginInstalled':
      dshJustInstalledNotice = true;
      try { if (typeof renderEnvironmentSidebar === 'function') renderEnvironmentSidebar(); } catch (_) {}
      try { if (typeof renderCurrentTab === 'function') renderCurrentTab(); } catch (_) {}
      break;

    case 'error': {
      document.body.classList.remove('loading');
      document.querySelectorAll('.refresh-spin-icon').forEach(icon => icon.classList.remove('rotating'));
      clearAllItemLoaders();
      const errText = message.message || t('operationFailed', 'Operation failed.');
      let handledInModal = false;

      const dshInstallBtn = document.getElementById('btn-dsh-install-plugin');
      if (dshInstallBtn) {
        dshInstallBtn.disabled = false;
        const lbl = dshInstallBtn.querySelector('.dsh-install-btn-label');
        if (lbl) lbl.textContent = t('dshInstallPluginBtn', '⚡ Установить плагин в профиль DSH');
      }
      const dshErrBox = document.getElementById('dsh-setup-error-box');
      if (dshErrBox && message.message) {
        dshErrBox.textContent = '❌ ' + message.message;
        dshErrBox.style.display = 'block';
        handledInModal = true;
      }

      const openMoveEl = document.getElementById('move-modal');
      if (openMoveEl && openMoveEl.style.display === 'flex' && typeof showMoveError === 'function') {
        showMoveError(errText);
        handledInModal = true;
      }

      const openCreateEl = document.getElementById('create-modal');
      if (openCreateEl && openCreateEl.style.display === 'flex' && typeof showCreateError === 'function') {
        if (typeof window.resetCreateModalPending === 'function') window.resetCreateModalPending();
        showCreateError(errText);
        handledInModal = true;
      }

      if (typeof cancelSyncingStateOnError === 'function') {
        cancelSyncingStateOnError(handledInModal ? '' : errText);
      }

      if (activePluginId) {
        const plugin = pluginsData.find(p => p.id === activePluginId);
        const heroToggle = document.getElementById('hero-plugin-toggle');
        if (heroToggle && plugin) {
          heroToggle.checked = Boolean(plugin.isGloballyEnabled);
          heroToggle.disabled = false;
        }
      }
      break;
    }
  }
}

window.addEventListener('message', event => {
  handleIncomingMessage(event.data);
});

if (window.desktopApi && typeof window.desktopApi.onMessage === 'function') {
  window.desktopApi.onMessage(msg => {
    handleIncomingMessage(msg);
  });
}

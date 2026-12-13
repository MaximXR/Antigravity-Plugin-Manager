// Module: pluginDetails.js - Plugin Details view, Hero card, sub-resource rendering

let activeEditingField = null;
let heroInlineListenersBound = false;

const HERO_FIELDS = {
  displayName: {
    viewId: 'hero-name-view',
    editBoxId: 'hero-edit-box-displayName',
    inputId: 'inline-edit-displayName',
    getValue: (p) => p.displayName || p.name || p.id || '',
    setValue: (p, val) => { p.displayName = val; },
    displayType: 'inline-flex'
  },
  version: {
    viewId: 'hero-ver-chip',
    editBoxId: 'hero-edit-box-version',
    inputId: 'inline-edit-version',
    getValue: (p) => p.version || '1.0.0',
    setValue: (p, val) => { p.version = val; },
    displayType: 'inline-flex'
  },
  author: {
    viewId: 'hero-author-container',
    addBtnId: 'hero-add-author-btn',
    editBoxId: 'hero-edit-box-author',
    inputId: 'inline-edit-author',
    getValue: (p) => p.author || '',
    setValue: (p, val) => { p.author = val; },
    displayType: 'inline-flex'
  },
  repository: {
    viewId: 'hero-repo-container',
    addBtnId: 'hero-add-repo-btn',
    editBoxId: 'hero-edit-box-repository',
    inputId: 'inline-edit-repository',
    getValue: (p) => {
      if (typeof p.repository === 'string') return p.repository;
      if (p.repository && p.repository.url) return p.repository.url;
      return '';
    },
    setValue: (p, val) => { p.repository = val; },
    displayType: 'inline-flex'
  },
  description: {
    viewId: 'hero-desc-box-view',
    editBoxId: 'hero-edit-box-description',
    inputId: 'inline-edit-description',
    getValue: (p) => p.description || '',
    setValue: (p, val) => { p.description = val; },
    displayType: 'flex'
  }
};

function normalizeFieldName(field) {
  if (!field) return 'displayName';
  if (field === 'name') return 'displayName';
  if (field === 'repo') return 'repository';
  if (field === 'desc') return 'description';
  return field;
}

function showHeroInlineError(msg) {
  const errorBox = document.getElementById('hero-inline-error');
  if (errorBox) {
    errorBox.textContent = msg;
    errorBox.style.display = 'block';
  }
}

function hideHeroInlineError() {
  const errorBox = document.getElementById('hero-inline-error');
  if (errorBox) {
    errorBox.textContent = '';
    errorBox.style.display = 'none';
  }
}

function openPluginDetails(pluginId) {
  if (activeEditingField) {
    const config = HERO_FIELDS[activeEditingField];
    if (config) {
      const editBox = document.getElementById(config.editBoxId);
      if (editBox) editBox.style.display = 'none';
      const viewEl = document.getElementById(config.viewId);
      if (viewEl) viewEl.style.display = config.displayType || 'inline-flex';
    }
    activeEditingField = null;
    hideHeroInlineError();
  }
  if (currentTab !== 'plugins') {
    previousTabBeforePluginDetails = currentTab;
  }
  currentTab = 'plugins';
  activePluginId = pluginId;
  const detailContainer = document.getElementById('detail-view');
  if (detailContainer) {
    detailContainer.classList.toggle('detailed-mode', isDetailedView);
  }
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  document.getElementById('tab-btn-plugins')?.classList.add('active');
  if (listSectionTitle) listSectionTitle.textContent = t('tabPlugins', 'Plugins');
  renderCurrentTab();
  if (typeof window.scrollTo === 'function') {
    window.scrollTo(0, 0);
  }
}
window.openPluginDetails = openPluginDetails;

function closePluginDetails() {
  if (typeof activeEditingField !== 'undefined' && activeEditingField) {
    const config = typeof HERO_FIELDS !== 'undefined' ? HERO_FIELDS[activeEditingField] : null;
    if (config) {
      const editBox = document.getElementById(config.editBoxId);
      if (editBox) editBox.style.display = 'none';
    }
    activeEditingField = null;
    if (typeof hideHeroInlineError === 'function') hideHeroInlineError();
  }
  activePluginId = null;
  if (searchInput) searchInput.value = '';
  if (previousTabBeforePluginDetails) {
    const prev = previousTabBeforePluginDetails;
    previousTabBeforePluginDetails = null;
    switchTab(prev);
  } else {
    renderCurrentTab();
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(0, 0);
    }
  }
}
window.closePluginDetails = closePluginDetails;

function renderPluginDetailsView() {
  const plugin = pluginsData.find(p => p.id === activePluginId || p.name === activePluginId);
  if (!plugin) {
    closePluginDetails();
    return;
  }

  const mainViewTop = document.getElementById('main-view-top');
  const mainNav = document.getElementById('main-nav-controls');
  const detailNav = document.getElementById('detail-nav-controls');
  const mainView = document.getElementById('main-view');
  const detailView = document.getElementById('detail-view');

  if (mainViewTop) mainViewTop.style.display = 'none';
  if (mainNav) mainNav.style.display = 'none';
  if (detailNav) detailNav.style.display = 'block';
  if (mainView) mainView.style.display = 'none';
  if (detailView) detailView.style.display = 'block';

  const pluginDisplayName = plugin.displayName || plugin.name || plugin.id;
  const rawId = plugin.rawId || plugin.name || plugin.id;
  const isBuiltinPlugin = Boolean(plugin.isBuiltin || plugin.source === 'builtin');
  const isDshRO = typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode();
  const isReadOnlyPlugin = isBuiltinPlugin || isDshRO;
  if (isReadOnlyPlugin && activeEditingField) {
    activeEditingField = null;
  }

  const noteStrip = document.getElementById('env-context-note-strip');
  if (noteStrip && isDesktopHost) {
    noteStrip.style.display = isDshRO ? 'flex' : 'none';
  }

  // Unified Header elements update
  const backBtn = document.getElementById('nav-btn-back');
  if (backBtn) backBtn.style.display = 'inline-flex';

  const listTitle = document.getElementById('list-section-title');
  if (listTitle) {
    listTitle.textContent = t('pluginDetails', 'Plugin Details') + ': ' + pluginDisplayName;
  }

  const btnGrouping = document.getElementById('btn-toggle-grouping');
  if (btnGrouping) btnGrouping.style.display = 'none';

  const btnCreateModal = document.getElementById('btn-open-create-modal');
  if (btnCreateModal) btnCreateModal.style.display = isReadOnlyPlugin ? 'none' : 'inline-flex';
  const detailCreateSkillBtn = document.getElementById('detail-btn-create-skill');
  if (detailCreateSkillBtn) detailCreateSkillBtn.style.display = isReadOnlyPlugin ? 'none' : 'flex';

  // Hide inline-edit pencils for read-only built-in or Desktop DSH plugins
  document.querySelectorAll('#plugin-hero-card .edit-icon-btn').forEach((btn) => {
    btn.style.display = isReadOnlyPlugin ? 'none' : '';
  });

  const btnCreateLabel = document.getElementById('btn-create-label');
  if (btnCreateLabel) btnCreateLabel.textContent = t('createSkill', 'Create Skill');

  if (searchInput) {
    searchInput.placeholder = t('searchPluginResources', 'Search plugin skills, rules, MCP...');
  }

  // Title in header
  const titleNameEl = document.getElementById('detail-plugin-title-name');
  if (titleNameEl) {
    titleNameEl.textContent = pluginDisplayName;
  }

  // Hero Display Name & ID
  const heroNameEl = document.getElementById('hero-display-name');
  if (heroNameEl) heroNameEl.textContent = pluginDisplayName;

  const isEditingDisplayName = activeEditingField === 'displayName';
  const heroNameView = document.getElementById('hero-name-view');
  const heroNameEditBox = document.getElementById('hero-edit-box-displayName');
  if (heroNameView) heroNameView.style.display = isEditingDisplayName ? 'none' : 'inline-flex';
  if (heroNameEditBox) heroNameEditBox.style.display = isEditingDisplayName ? 'inline-flex' : 'none';

  const heroCopyTitleBtn = document.getElementById('hero-copy-title-btn');
  if (heroCopyTitleBtn) {
    heroCopyTitleBtn.style.display = isEditingDisplayName ? 'none' : 'inline-flex';
    heroCopyTitleBtn.onclick = function() { copyText(this, rawId); };
  }

  const heroIdBadge = document.getElementById('hero-id-badge');
  const heroIdEl = document.getElementById('hero-id-text');
  const heroCopyIdBtn = document.getElementById('hero-copy-id-btn');
  const heroIdElEdit = document.getElementById('hero-id-text-edit');
  if (heroIdElEdit) {
    heroIdElEdit.textContent = 'id: ' + rawId;
  }

  // Only display the separate ID badge if displayName is distinct from the raw ID and not editing
  if (heroIdBadge) {
    if (!isEditingDisplayName && plugin.displayName && plugin.displayName !== rawId) {
      heroIdBadge.style.display = 'inline-flex';
      if (heroIdEl) heroIdEl.textContent = 'id: ' + rawId;
      if (heroCopyIdBtn) {
        heroCopyIdBtn.onclick = function() { copyText(this, rawId); };
      }
    } else {
      heroIdBadge.style.display = 'none';
    }
  }

  // Hero Version & Author
  const heroVerEl = document.getElementById('hero-version');
  if (heroVerEl) heroVerEl.textContent = 'v' + (plugin.version || '1.0.0');

  const isEditingVersion = activeEditingField === 'version';
  const heroVerChip = document.getElementById('hero-ver-chip');
  const heroVerEditBox = document.getElementById('hero-edit-box-version');
  if (heroVerChip) heroVerChip.style.display = isEditingVersion ? 'none' : 'inline-flex';
  if (heroVerEditBox) heroVerEditBox.style.display = isEditingVersion ? 'inline-flex' : 'none';

  const isEditingAuthor = activeEditingField === 'author';
  const heroAuthorContainer = document.getElementById('hero-author-container');
  const heroAuthorEl = document.getElementById('hero-author');
  const heroAddAuthorBtn = document.getElementById('hero-add-author-btn');
  const heroAuthorEditBox = document.getElementById('hero-edit-box-author');
  if (heroAuthorEditBox) heroAuthorEditBox.style.display = isEditingAuthor ? 'inline-flex' : 'none';

  if (heroAuthorContainer && heroAuthorEl) {
    if (isEditingAuthor) {
      heroAuthorContainer.style.display = 'none';
      if (heroAddAuthorBtn) heroAddAuthorBtn.style.display = 'none';
    } else if (plugin.author) {
      heroAuthorEl.textContent = plugin.author;
      heroAuthorContainer.style.display = 'inline-flex';
      if (heroAddAuthorBtn) heroAddAuthorBtn.style.display = 'none';
    } else {
      heroAuthorContainer.style.display = 'none';
      if (heroAddAuthorBtn) {
        heroAddAuthorBtn.style.display = isReadOnlyPlugin ? 'none' : 'inline-flex';
        heroAddAuthorBtn.onclick = (e) => {
          e.stopPropagation();
          startFieldEdit('author');
        };
      }
    }
  }

  // Hero GitHub Repository
  const isEditingRepo = activeEditingField === 'repository';
  const heroRepoContainer = document.getElementById('hero-repo-container');
  const heroRepoLink = document.getElementById('hero-repo-link');
  const heroRepoLinkText = document.getElementById('hero-repo-link-text');
  const heroAddRepoBtn = document.getElementById('hero-add-repo-btn');
  const heroRepoEditBox = document.getElementById('hero-edit-box-repository');
  if (heroRepoEditBox) heroRepoEditBox.style.display = isEditingRepo ? 'inline-flex' : 'none';

  const rawRepo = plugin.repository || '';
  let cleanRepoLabel = '';
  let repoHref = '';

  if (rawRepo) {
    if (typeof rawRepo === 'string') {
      repoHref = rawRepo.trim();
    } else if (typeof rawRepo === 'object' && rawRepo.url) {
      repoHref = String(rawRepo.url || '').trim();
    }
  }

  if (repoHref) {
    const ghMatch = repoHref.match(/(?:github\.com[/:]|git@github\.com:)([^/]+)\/([^/.]+)(?:\.git)?/i);
    if (ghMatch) {
      cleanRepoLabel = `${ghMatch[1]}/${ghMatch[2]}`;
    } else {
      cleanRepoLabel = repoHref.replace(/^https?:\/\//, '').replace(/\/$/, '');
    }
  }

  if (isEditingRepo) {
    if (heroRepoContainer) heroRepoContainer.style.display = 'none';
    if (heroAddRepoBtn) heroAddRepoBtn.style.display = 'none';
  } else if (cleanRepoLabel && repoHref) {
    if (heroRepoContainer) {
      heroRepoContainer.style.display = 'inline-flex';
      if (heroRepoLink) {
        if (heroRepoLinkText) {
          heroRepoLinkText.textContent = cleanRepoLabel;
        } else {
          heroRepoLink.textContent = cleanRepoLabel;
        }
        heroRepoLink.href = repoHref.startsWith('http') ? repoHref : `https://${repoHref}`;
        heroRepoLink.title = repoHref;
      }
    }
    if (heroAddRepoBtn) heroAddRepoBtn.style.display = 'none';
  } else {
    if (heroRepoContainer) heroRepoContainer.style.display = 'none';
    if (heroAddRepoBtn) {
      heroAddRepoBtn.style.display = isReadOnlyPlugin ? 'none' : 'inline-flex';
      heroAddRepoBtn.onclick = (e) => {
        e.stopPropagation();
        startFieldEdit('repository');
      };
    }
  }

  // Hero Scope Badge
  const scopeContainer = document.getElementById('hero-scope-badge');
  if (scopeContainer) {
    if (isBuiltinPlugin) {
      scopeContainer.innerHTML = `
        <div class="res-tag active res-builtin" style="font-size: 10px; padding: 2px 6px;">
          <span class="res-indicator"></span>
          <span>${t('badgeBuiltin', 'Built-in')}</span>
        </div>
      `;
    } else if (plugin.isLocal) {
      scopeContainer.innerHTML = `
        <div class="res-tag active res-local" style="font-size: 10px; padding: 2px 6px;">
          <span class="res-indicator"></span>
          <span>${t('badgeLocal', 'Local')} • ${escapeHtml(plugin.workspaceName || '')}</span>
        </div>
      `;
    } else if (plugin.source === 'configured' || plugin.sourceLabel) {
      scopeContainer.innerHTML = `
        <div class="res-tag active res-custom-repo" style="font-size: 10px; padding: 2px 6px; background: rgba(147, 51, 234, 0.15); color: #c084fc; border: 1px solid rgba(147, 51, 234, 0.3);">
          <span class="res-indicator" style="background: #c084fc;"></span>
          <span>📁 ${escapeHtml(plugin.sourceLabel || t('scopeCustomRepo', 'External Folder'))}</span>
        </div>
      `;
    } else {
      scopeContainer.innerHTML = `
        <div class="res-tag active res-global" style="font-size: 10px; padding: 2px 6px;">
          <span class="res-indicator"></span>
          <span>${t('scopeStandardGlobal', 'Global (~/.gemini)')}</span>
        </div>
      `;
    }
  }

  // Hero Status Badge
  const statusContainer = document.getElementById('hero-status-badge');
  if (statusContainer) {
    statusContainer.innerHTML = getStatusPillHtml(plugin, 'plugin');
  }

  // Global Toggle & Workspace Badge
  const heroSwitch = document.getElementById('hero-switch-container');
  const heroWsBadge = document.getElementById('hero-workspace-badge');
  const heroToggle = document.getElementById('hero-plugin-toggle');
  if (isDshRO || plugin.isLocal || (isBuiltinPlugin && plugin.canToggleGlobal === false)) {
    if (heroSwitch) heroSwitch.style.display = 'none';
    if (heroWsBadge) heroWsBadge.style.display = (!isDshRO && plugin.isLocal) ? 'block' : 'none';
  } else {
    if (heroSwitch) heroSwitch.style.display = 'flex';
    if (heroWsBadge) heroWsBadge.style.display = 'none';
    if (heroToggle) {
      heroToggle.disabled = false;
      heroToggle.checked = plugin.isGloballyEnabled;
      heroToggle.title = plugin.source === 'global' && (plugin.isEnabledForProject || plugin.projectOverride === 'enabled') ? t('tooltipPluginGlobalToggleProjectWarn', 'Внимание: плагин подключен к проекту. Глобальное отключение заблокирует его и в проекте!') : '';
      heroToggle.onchange = (e) => {
        togglePluginGlobal(plugin.id, e.target.checked, plugin.physicalPath);
      };
    }
  }

  // Project Override in Hero Card
  const heroProjContainer = document.getElementById('hero-project-override-container');
  if (heroProjContainer) {
    const activeWs = getActiveWorkspaceRoot();
    if (!isReadOnlyPlugin && activeWs && !plugin.isLocal && plugin.physicalPath) {
      heroProjContainer.style.display = 'block';
      const overrideState = plugin.projectOverride || (plugin.projectActive === true ? 'enabled' : (plugin.projectActive === false ? 'disabled' : 'none'));
      const isAuto = overrideState === 'none';
      const isForcedOn = overrideState === 'enabled';
      const isForcedOff = overrideState === 'disabled';
      heroProjContainer.innerHTML = `
        <div class="project-segmented-control" title="${t('tooltipProjectSegmented', 'Project override')}">
          <span class="project-seg-label">${t('projectPrefix', 'Проект:')}</span>
          <div class="project-seg-group">
            <button class="project-seg-btn ${isAuto ? 'active' : ''}" title="${t('tooltipSegAuto', 'Default: Inherits global status')}" onclick="togglePluginProject('${escapeQuotes(activeWs)}', '${escapeQuotes(plugin.physicalPath)}', '${escapeQuotes(plugin.id)}', 'reset')">${t('optAuto', 'По умолч.')}</button>
            <button class="project-seg-btn seg-on ${isForcedOn ? 'active' : ''}" title="${plugin.source === 'global' && !plugin.isGloballyEnabled ? t('tooltipPluginSegOnGlobalDisabledWarn', 'Внимание: плагин отключен глобально. Из-за ядра Antigravity в дефолтной папке проект не сможет его загрузить. Переместите в библиотеку [→]') : t('tooltipSegOn', 'Force enable for this project')}" onclick="togglePluginProject('${escapeQuotes(activeWs)}', '${escapeQuotes(plugin.physicalPath)}', '${escapeQuotes(plugin.id)}', 'enable')">✓ ${t('optOn', 'Вкл')}</button>
            <button class="project-seg-btn seg-off ${isForcedOff ? 'active' : ''}" title="${t('tooltipSegOff', 'Force disable for this project')}" onclick="togglePluginProject('${escapeQuotes(activeWs)}', '${escapeQuotes(plugin.physicalPath)}', '${escapeQuotes(plugin.id)}', 'disable')">✕ ${t('optOff', 'Выкл')}</button>
          </div>
        </div>
      `;
    } else {
      heroProjContainer.style.display = 'none';
      heroProjContainer.innerHTML = '';
    }
  }

  // Hero Update Container
  const heroUpdateBox = document.getElementById('hero-update-container');
  if (heroUpdateBox) {
    const uInfo = (!isDshRO && updatesData && updatesData.updates) ? updatesData.updates[plugin.id] : null;
    if (uInfo && uInfo.hasUpdate) {
      heroUpdateBox.style.display = 'block';
      heroUpdateBox.innerHTML = `
        <div class="hero-update-alert">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 16px;">🚀</span>
            <div>
              <div style="font-size: 12px; font-weight: 700; color: #93c5fd;">${t('updateAvailable', 'Update available')}: v${escapeHtml(uInfo.remoteVersion)}</div>
              <div style="font-size: 10px; color: var(--text-muted);">${t('currentVersion', 'Current')}: v${escapeHtml(plugin.version || '1.0.0')}</div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            ${uInfo.repoUrl ? `<a href="${escapeQuotes(uInfo.repoUrl)}" target="_blank" class="btn btn-secondary" style="padding: 3px 8px; font-size: 11px; height: 24px; text-decoration: none; display: inline-flex; align-items: center;">${t('viewChangelog', 'Changelog')} ↗</a>` : ''}
            <button class="btn" style="padding: 3px 10px; font-size: 11px; height: 24px; background: #2563eb; color: white; display: inline-flex; align-items: center; gap: 4px;" onclick="openPluginUpdateModal('${escapeQuotes(plugin.id)}', event)">
              <span>⚡ ${t('updateNow', 'Update')}</span>
            </button>
          </div>
        </div>
      `;
    } else {
      heroUpdateBox.style.display = 'none';
      heroUpdateBox.innerHTML = '';
    }
  }

  // Hero Actions Bar
  const btnHeroFolder = document.getElementById('btn-hero-open-folder');
  if (btnHeroFolder) {
    btnHeroFolder.onclick = () => {
      openItemFolder('plugin', plugin.id, plugin.isEnabled, plugin.isLocal, plugin.physicalPath);
    };
  }
  const btnHeroManifest = document.getElementById('btn-hero-open-manifest');
  if (btnHeroManifest) {
    btnHeroManifest.onclick = () => {
      openFileInEditor('plugin', plugin.physicalPath);
    };
  }
  const btnHeroMove = document.getElementById('btn-hero-move');
  if (btnHeroMove) {
    btnHeroMove.style.display = (isReadOnlyPlugin || plugin.isProtected) ? 'none' : 'inline-flex';
    btnHeroMove.onclick = () => {
      moveItem(plugin.id, 'plugin', null, plugin.isEnabled, plugin.isLocal, plugin.physicalPath);
    };
  }
  const btnHeroDelete = document.getElementById('btn-hero-delete');
  if (btnHeroDelete) {
    btnHeroDelete.style.display = (isReadOnlyPlugin || plugin.isProtected) ? 'none' : 'inline-flex';
    btnHeroDelete.onclick = () => {
      deleteItem('plugin', plugin.id, plugin.displayName, plugin.physicalPath);
    };
  }

  // Hero Path Strip
  const heroPathVal = document.getElementById('hero-path-value');
  if (heroPathVal) {
    heroPathVal.textContent = plugin.physicalPath || '';
    heroPathVal.onclick = () => {
      openItemFolder('plugin', plugin.id, plugin.isEnabled, plugin.isLocal, plugin.physicalPath);
    };
  }
  const heroCopyPathBtn = document.getElementById('hero-copy-path-btn');
  if (heroCopyPathBtn) {
    heroCopyPathBtn.onclick = (e) => {
      copyText(e.currentTarget, plugin.physicalPath || '');
    };
  }

  // Hero Description
  const isEditingDesc = activeEditingField === 'description';
  const heroDescBoxView = document.getElementById('hero-desc-box-view');
  const heroDescEditBox = document.getElementById('hero-edit-box-description');
  const heroDescEl = document.getElementById('hero-description');

  if (heroDescBoxView) heroDescBoxView.style.display = isEditingDesc ? 'none' : 'flex';
  if (heroDescEditBox) heroDescEditBox.style.display = isEditingDesc ? 'flex' : 'none';
  if (heroDescEl) {
    heroDescEl.textContent = plugin.description || t('noDescription', 'No description.');
  }

  const query = searchInput && typeof searchInput.value === 'string' ? searchInput.value.toLowerCase().trim() : '';

  // Render Skills
  let skillsList = plugin.skills || [];
  if (query) {
    skillsList = skillsList.filter(s =>
      String(s.displayName || '').toLowerCase().includes(query) ||
      String(s.name || '').toLowerCase().includes(query) ||
      (s.description && String(s.description).toLowerCase().includes(query))
    );
  }
  const hasSkills = skillsList.length > 0;
  document.getElementById('detail-skills-section').style.display = hasSkills ? 'block' : 'none';
  const skillsContainer = document.getElementById('detail-skills-list');
  const pluginRepoInfo = typeof resolveItemRepoUrl === 'function' ? resolveItemRepoUrl(plugin) : null;
  if (hasSkills) {
    skillsContainer.innerHTML = skillsList.map(s => {
      const sRepoInfo = (typeof resolveItemRepoUrl === 'function' ? resolveItemRepoUrl(s) : null) || pluginRepoInfo;
      return `
        <div class="glass-card plugin-card ${getCardStateClass(s)}">
          <div class="plugin-top">
            <div class="plugin-meta">
              <div class="plugin-name" style="margin-bottom: 4px; display: inline-flex; align-items: center; gap: 6px;" title="/${s.name}">
                <span class="slash-cmd ${s.userInvocable === false ? 'slash-cmd-muted' : ''}" style="font-size: 11px; padding: 2px 6px; font-weight: 700;">/${s.name}</span>
                <button class="copy-name-btn" onclick="copyText(this, '/${s.name}')" title="${t('copyName', 'Copy name')}">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                </button>
                ${s.displayName && s.displayName !== s.name ? `<span class="plugin-human-title" style="font-size: 11px; opacity: 0.85;">${escapeHtml(s.displayName)}</span>` : ''}
              </div>
              <div class="card-status-subrow">
                ${getStatusPillHtml(s, 'skill')}
                ${typeof getEngineAuxPillsHtml === 'function' ? getEngineAuxPillsHtml(s, 'skill') : ''}
              </div>
              <div class="plugin-desc" title="${escapeHtml(s.description)}">${escapeHtml(s.description)}</div>
            </div>
            
            <div class="card-right-group">
              <div class="card-actions-top">
                ${sRepoInfo ? `
                  <button class="card-action-btn" title="GitHub: ${escapeHtml(sRepoInfo.label)}" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(sRepoInfo.url)}', event)">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
                    </svg>
                  </button>
                ` : ''}
                <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('skill', '${escapeQuotes(s.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="16" y1="13" x2="8" y2="13"></line>
                    <line x1="16" y1="17" x2="8" y2="17"></line>
                    <polyline points="10 9 9 9 8 9"></polyline>
                  </svg>
                </button>
                <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('skill', '${s.id}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(s.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                  </svg>
                </button>
              </div>
              <div class="card-actions-middle">
                <span class="card-badge-status">${t('tabPlugins', 'Plugin')}</span>
              </div>
              <div class="card-actions-bottom">
                ${!isReadOnlyPlugin ? `
                  <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveItem('${s.id}', 'skill', '${plugin.id}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(s.physicalPath)}')">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <polyline points="17 8 21 12 17 16"></polyline>
                      <line x1="3" y1="12" x2="21" y2="12"></line>
                    </svg>
                  </button>
                  <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('skill', '${s.id}', '${escapeQuotes(s.displayName)}', '${escapeQuotes(s.physicalPath)}')">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                      <polyline points="3 6 5 6 21 6"></polyline>
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                  </button>
                ` : ''}
              </div>
            </div>
          </div>
          <div class="card-footer-tags">
            ${(plugin.isLocal || sRepoInfo) ? `
              <div class="resource-tags">
                ${plugin.isLocal ? `
                  <div class="res-tag active res-local" style="font-size: 10px; padding: 2px 5px;">
                    <span class="res-indicator"></span>
                    <span>${t('local', 'Local')} • ${escapeHtml(plugin.workspaceName)}</span>
                  </div>
                ` : ''}
                ${sRepoInfo ? `
                  <div class="res-tag active res-github clickable" style="font-size: 10px; padding: 2px 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; background: rgba(56, 189, 248, 0.12); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.25);" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(sRepoInfo.url)}', event)" title="GitHub: ${escapeQuotes(sRepoInfo.url)}">
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
                    </svg>
                    <span>${escapeHtml(sRepoInfo.label)}</span>
                    <span style="font-size: 9px; opacity: 0.85;">↗</span>
                  </div>
                ` : ''}
              </div>
            ` : ''}
            ${typeof renderSkillFileMarksRowHtml === 'function' ? renderSkillFileMarksRowHtml(s) : ''}
          </div>
        </div>
      `;
    }).join('');

    skillsContainer.classList.toggle('force-single-column', isDetailSingleColumn);
    skillsContainer.classList.toggle('detailed-mode', isDetailDetailedView);
    
    // Sync layout button text
    const layoutBtnText = document.getElementById('detail-layout-mode-text');
    const layoutBtnIcon = document.getElementById('detail-btn-toggle-layout')?.querySelector('svg');
    if (layoutBtnText && layoutBtnIcon) {
      if (isDetailSingleColumn) {
        layoutBtnText.textContent = t('twoColumns', '2 Columns');
        layoutBtnIcon.innerHTML = '<line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="18" x2="21" y2="18"></line>';
      } else {
        layoutBtnText.textContent = t('oneColumn', '1 Column');
        layoutBtnIcon.innerHTML = '<rect x="3" y="3" width="7" height="18" rx="1"></rect><rect x="14" y="3" width="7" height="18" rx="1"></rect>';
      }
    }

    // Sync view mode button text
    const viewBtnText = document.getElementById('detail-view-mode-text');
    if (viewBtnText) {
      viewBtnText.textContent = isDetailDetailedView ? t('compact', 'Compact') : t('detailed', 'Detailed');
    }
  } else {
    skillsContainer.innerHTML = `<div class="no-data">${t('noSkills', 'No skills found.')}</div>`;
  }

  // Render Rules
  let rulesList = [];
  if (rulesData && rulesData.length > 0) {
    rulesList = rulesData.filter(r => r.pluginId === plugin.id || r.pluginId === plugin.name);
  }
  if (rulesList.length === 0) {
    rulesList = (plugin.rules || []).map(r => ({
      ...r,
      isPlugin: true,
      pluginId: plugin.id,
      scopeActive: Boolean(plugin.isEnabled),
      isEnabled: Boolean(plugin.isEnabled && !r.isEmpty && !r.isSkippedByEngine && r.activationMode !== 'manual')
    }));
  }
  if (query) {
    rulesList = rulesList.filter(r =>
      String(r.displayName || '').toLowerCase().includes(query) ||
      String(r.name || '').toLowerCase().includes(query) ||
      (r.description && String(r.description).toLowerCase().includes(query))
    );
  }
  const hasRules = rulesList.length > 0;
  document.getElementById('detail-rules-section').style.display = hasRules ? 'block' : 'none';
  const rulesContainer = document.getElementById('detail-rules-list');
  if (hasRules) {
    rulesContainer.innerHTML = rulesList.map(r => {
      const rFileName = r.physicalPath ? r.physicalPath.split(/[\/\\]/).pop() : (r.name || r.displayName);
      const rTag = '@' + rFileName;
      return `
      <div class="resource-item">
        <div class="resource-info">
          <div class="resource-name" style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;" title="${escapeHtml(r.displayName)}">
            <span>${escapeHtml(r.displayName)}</span>
            <button class="copy-name-btn" onclick="copyText(this, '${escapeQuotes(rTag)}')" title="${t('copyRuleTag', 'Copy context tag (@rule)')}">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
            </button>
            ${getStatusPillHtml(r, 'rule')}
            ${typeof getEngineAuxPillsHtml === 'function' ? getEngineAuxPillsHtml(r, 'rule') : ''}
          </div>
          ${r.description ? `<div class="resource-desc" title="${escapeHtml(r.description)}">${escapeHtml(r.description)}</div>` : ''}
        </div>
        <div class="resource-actions">
          ${pluginRepoInfo ? `
            <button class="card-action-btn" title="GitHub: ${escapeHtml(pluginRepoInfo.label)}" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(pluginRepoInfo.url)}', event)">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
              </svg>
            </button>
          ` : ''}
          <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('rule', '${escapeQuotes(r.physicalPath)}')">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
              <line x1="16" y1="13" x2="8" y2="13"></line>
              <line x1="16" y1="17" x2="8" y2="17"></line>
              <polyline points="10 9 9 9 8 9"></polyline>
            </svg>
          </button>
          <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('rule', '${r.id}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(r.physicalPath)}')">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
          </button>
          ${!isReadOnlyPlugin ? `
            <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveItem('${r.id}', 'rule', '${plugin.id}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(r.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="17 8 21 12 17 16"></polyline>
                <line x1="3" y1="12" x2="21" y2="12"></line>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('rule', '${r.id}', '${escapeQuotes(r.displayName || r.id)}', '${escapeQuotes(r.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          ` : ''}
        </div>
      </div>
    `}).join('');
  }

  // Render Workflows
  let workflowsList = plugin.workflows || [];
  if (workflowsList.length === 0 && workflowsData && workflowsData.length > 0) {
    workflowsList = workflowsData.filter(w => w.pluginId === plugin.id || w.pluginId === plugin.name);
  }
  if (query) {
    workflowsList = workflowsList.filter(w =>
      String(w.displayName || '').toLowerCase().includes(query) ||
      String(w.name || '').toLowerCase().includes(query) ||
      (w.description && String(w.description).toLowerCase().includes(query))
    );
  }
  const hasWorkflows = workflowsList.length > 0;
  const workflowsSection = document.getElementById('detail-workflows-section');
  if (workflowsSection) {
    workflowsSection.style.display = hasWorkflows ? 'block' : 'none';
    const workflowsContainer = document.getElementById('detail-workflows-list');
    if (workflowsContainer && hasWorkflows) {
      workflowsContainer.innerHTML = workflowsList.map(w => {
        const isAct = plugin.isEnabled;
        return `
        <div class="resource-item">
          <div class="resource-info">
            <div class="resource-name" style="display: flex; align-items: center; gap: 6px;" title="${escapeHtml(w.displayName || w.name)}">
              <span style="width: 7px; height: 7px; border-radius: 50%; background: ${isAct ? '#34d399' : '#ef4444'}; box-shadow: 0 0 6px ${isAct ? 'rgba(52,211,153,0.6)' : 'rgba(239,68,68,0.6)'}; display: inline-block; flex-shrink: 0;"></span>
              <span class="slash-cmd" style="font-size: 11px; padding: 1px 5px; font-weight: 700;">/${escapeHtml(w.name || w.id)}</span>
              <span>${escapeHtml(w.displayName || w.name)}</span>
            </div>
            ${w.description ? `<div class="resource-desc" title="${escapeHtml(w.description)}">${escapeHtml(w.description)}</div>` : ''}
          </div>
          <div class="resource-actions">
            ${pluginRepoInfo ? `
              <button class="card-action-btn" title="GitHub: ${escapeHtml(pluginRepoInfo.label)}" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(pluginRepoInfo.url)}', event)">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
                </svg>
              </button>
            ` : ''}
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('workflow', '${escapeQuotes(w.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('workflow', '${w.id}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(w.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveItem('${w.id}', 'workflow', '${plugin.id}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(w.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="17 8 21 12 17 16"></polyline>
                <line x1="3" y1="12" x2="21" y2="12"></line>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('workflow', '${w.id}', '${escapeQuotes(w.displayName || w.id)}', '${escapeQuotes(w.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          </div>
        </div>
      `}).join('');
    }
  }

  // Render MCP Servers
  let mcpList = plugin.mcpServers || plugin.mcpList || [];
  if (mcpList.length === 0 && mcpData && mcpData.length > 0) {
    mcpList = mcpData.filter(m => m.pluginId === plugin.id || m.pluginId === plugin.name);
  }
  if (query) {
    mcpList = mcpList.filter(m =>
      String(m.name || '').toLowerCase().includes(query) ||
      String(m.command || '').toLowerCase().includes(query) ||
      (m.description && String(m.description).toLowerCase().includes(query))
    );
  }
  const hasMcp = mcpList.length > 0;
  const mcpSection = document.getElementById('detail-mcp-section');
  if (mcpSection) {
    mcpSection.style.display = hasMcp ? 'block' : 'none';
    const mcpContainer = document.getElementById('detail-mcp-list');
    if (mcpContainer && hasMcp) {
      mcpContainer.innerHTML = mcpList.map(m => {
        const isAct = plugin.isEnabled && (m.enabled !== false) && (!m.disabled);
        const cmdArgs = Array.isArray(m.args) ? m.args.join(' ') : (m.args || '');
        const fullCmd = (m.command || '') + (cmdArgs ? ' ' + cmdArgs : '');
        return `
        <div class="resource-item">
          <div class="resource-info">
            <div class="resource-name" style="display: flex; align-items: center; gap: 6px;" title="${escapeHtml(m.name)}">
              <span style="width: 7px; height: 7px; border-radius: 50%; background: ${isAct ? '#34d399' : '#ef4444'}; box-shadow: 0 0 6px ${isAct ? 'rgba(52,211,153,0.6)' : 'rgba(239,68,68,0.6)'}; display: inline-block; flex-shrink: 0;"></span>
              <span>${escapeHtml(m.name)}</span>
            </div>
            <div class="resource-desc" style="font-family: monospace;" title="${escapeHtml(fullCmd)}">${escapeHtml(fullCmd) || t('noCommand', 'No command')}</div>
          </div>
          <div class="resource-actions">
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('mcp', '${escapeQuotes(m.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('mcp', '${escapeQuotes(m.name)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(m.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
            </button>
            ${!isReadOnlyPlugin ? `
              <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveMcpServer('${escapeQuotes(m.name)}', '${escapeQuotes(m.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="17 8 21 12 17 16"></polyline>
                  <line x1="3" y1="12" x2="21" y2="12"></line>
                </svg>
              </button>
              <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteMcpServer('${escapeQuotes(m.name)}', '${escapeQuotes(m.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
              </button>
            ` : ''}
          </div>
        </div>
      `}).join('');
    }
  }

  // Render Hooks
  let hooksList = plugin.hooks || [];
  if (hooksList.length === 0 && hooksData && hooksData.length > 0) {
    hooksList = hooksData.filter(h => h.pluginId === plugin.id || h.pluginId === plugin.name);
  }
  if (query) {
    hooksList = hooksList.filter(h =>
      String(h.displayName || '').toLowerCase().includes(query) ||
      String(h.name || '').toLowerCase().includes(query) ||
      String(h.event || '').toLowerCase().includes(query) ||
      String(h.command || '').toLowerCase().includes(query)
    );
  }
  const hasHooks = hooksList.length > 0;
  const hooksSection = document.getElementById('detail-hooks-section');
  if (hooksSection) {
    hooksSection.style.display = hasHooks ? 'block' : 'none';
    const hooksContainer = document.getElementById('detail-hooks-list');
    if (hooksContainer && hasHooks) {
      hooksContainer.innerHTML = hooksList.map(h => {
        const isAct = plugin.isEnabled && (h.enabled !== false);
        return `
        <div class="resource-item">
          <div class="resource-info">
            <div class="resource-name" style="display: flex; align-items: center; gap: 6px;" title="${escapeHtml(h.displayName || h.name)}">
              <span style="width: 7px; height: 7px; border-radius: 50%; background: ${isAct ? '#34d399' : '#ef4444'}; box-shadow: 0 0 6px ${isAct ? 'rgba(52,211,153,0.6)' : 'rgba(239,68,68,0.6)'}; display: inline-block; flex-shrink: 0;"></span>
              <span>${escapeHtml(h.displayName || h.name)}</span>
              ${h.event ? `<span class="slash-cmd" style="font-size: 10px; padding: 1px 5px; font-weight: 600;">${escapeHtml(h.event)}</span>` : ''}
            </div>
            <div class="resource-desc">${escapeHtml(h.command || '') || (h.type === 'file' ? t('file', 'File') : 'JSON')}</div>
          </div>
          <div class="resource-actions">
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('hook', '${escapeQuotes(h.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('hook', '${h.id}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(h.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('hook', '${h.id}', '${escapeQuotes(h.displayName || h.id)}', '${escapeQuotes(h.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          </div>
        </div>
      `}).join('');
    }
  }

  // Render Sidecars
  let sidecarsList = plugin.sidecars || [];
  if (query) {
    sidecarsList = sidecarsList.filter((sc) =>
      String(sc.displayName || '').toLowerCase().includes(query) ||
      String(sc.name || '').toLowerCase().includes(query) ||
      String(sc.description || '').toLowerCase().includes(query)
    );
  }
  const hasSidecars = sidecarsList.length > 0;
  const sidecarsSection = document.getElementById('detail-sidecars-section');
  if (sidecarsSection) {
    sidecarsSection.style.display = hasSidecars ? 'block' : 'none';
    const sidecarsContainer = document.getElementById('detail-sidecars-list');
    if (sidecarsContainer && hasSidecars) {
      sidecarsContainer.innerHTML = sidecarsList.map((sc) => {
        const isAct = Boolean(plugin.isEnabled);
        return `
        <div class="resource-item">
          <div class="resource-info">
            <div class="resource-name" style="display: flex; align-items: center; gap: 6px;" title="${escapeHtml(sc.displayName || sc.name)}">
              <span style="width: 7px; height: 7px; border-radius: 50%; background: ${isAct ? '#34d399' : '#ef4444'}; box-shadow: 0 0 6px ${isAct ? 'rgba(52,211,153,0.6)' : 'rgba(239,68,68,0.6)'}; display: inline-block; flex-shrink: 0;"></span>
              <span>${escapeHtml(sc.displayName || sc.name)}</span>
              <span class="slash-cmd" style="font-size: 10px; padding: 1px 5px; font-weight: 600;">${escapeHtml(sc.id || sc.name)}</span>
              ${sc.hasWebUi ? `<span class="res-tag active res-mcp" style="font-size: 9px; padding: 1px 5px;">${escapeHtml(t('sidecarWebUiBadge', 'UI Panel'))}</span>` : ''}
            </div>
            <div class="resource-desc" title="${escapeHtml(sc.description || '')}">${escapeHtml(sc.description || sc.command || 'sidecar.json')}</div>
          </div>
          <div class="resource-actions">
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('mcp', '${escapeQuotes(sc.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('plugin', '${escapeQuotes(sc.id || sc.name)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(sc.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
            </button>
          </div>
        </div>
      `;
      }).join('');
    }
  }

  // Toggle empty state banner
  const hasAnyResources = hasSkills || hasRules || hasWorkflows || hasMcp || hasHooks || hasSidecars;
  const emptyBanner = document.getElementById('detail-no-resources');
  if (emptyBanner) {
    emptyBanner.style.display = hasAnyResources ? 'none' : 'block';
  }
}
window.renderPluginDetailsView = renderPluginDetailsView;

function startFieldEdit(fieldName) {
  if (typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) return;
  fieldName = normalizeFieldName(fieldName);
  const config = HERO_FIELDS[fieldName];
  if (!config) return;

  const plugin = pluginsData.find(p => p.id === activePluginId || p.name === activePluginId);
  if (!plugin || plugin.isBuiltin || plugin.isProtected) return;

  // If another field is currently being edited, silently apply it first
  if (activeEditingField && activeEditingField !== fieldName) {
    saveFieldEdit(activeEditingField, null, true);
  }

  activeEditingField = fieldName;
  hideHeroInlineError();

  // Hide view element and add-chip button if present
  const viewEl = document.getElementById(config.viewId);
  if (viewEl) viewEl.style.display = 'none';
  if (config.addBtnId) {
    const addBtn = document.getElementById(config.addBtnId);
    if (addBtn) addBtn.style.display = 'none';
  }
  if (fieldName === 'displayName') {
    const copyTitleBtn = document.getElementById('hero-copy-title-btn');
    if (copyTitleBtn) copyTitleBtn.style.display = 'none';
    const idBadge = document.getElementById('hero-id-badge');
    if (idBadge) idBadge.style.display = 'none';
  }

  // Show inline edit box
  const editBox = document.getElementById(config.editBoxId);
  if (editBox) {
    editBox.style.display = config.displayType || 'inline-flex';
  }

  // Populate input value and focus
  const inputEl = document.getElementById(config.inputId);
  if (inputEl) {
    inputEl.value = config.getValue(plugin);
    setTimeout(() => {
      inputEl.focus();
      inputEl.select();
    }, 40);
  }

  setupHeroInlineListeners();
}
window.startFieldEdit = startFieldEdit;

function clearFieldInput(fieldName, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  fieldName = normalizeFieldName(fieldName || activeEditingField);
  const config = HERO_FIELDS[fieldName];
  if (config) {
    const el = document.getElementById(config.inputId);
    if (el) {
      el.value = '';
      el.focus();
    }
  }
}
window.clearFieldInput = clearFieldInput;

function cancelFieldEdit(fieldName, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  if (!activeEditingField && !fieldName) {
    return;
  }
  fieldName = normalizeFieldName(fieldName || activeEditingField);
  const config = HERO_FIELDS[fieldName];

  hideHeroInlineError();

  if (config) {
    const editBox = document.getElementById(config.editBoxId);
    if (editBox) editBox.style.display = 'none';
    const viewEl = document.getElementById(config.viewId);
    if (viewEl) viewEl.style.display = config.displayType || 'inline-flex';
  }

  activeEditingField = null;
  if (activePluginId) {
    renderPluginDetailsView();
  }
}
window.cancelFieldEdit = cancelFieldEdit;

function saveFieldEdit(fieldName, event, silent = false) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  fieldName = normalizeFieldName(fieldName || activeEditingField);
  const config = HERO_FIELDS[fieldName];
  if (!config) {
    activeEditingField = null;
    return;
  }

  const plugin = pluginsData.find(p => p.id === activePluginId || p.name === activePluginId);
  if (!plugin) {
    cancelFieldEdit(fieldName);
    return;
  }

  hideHeroInlineError();

  const inputEl = document.getElementById(config.inputId);
  let val = inputEl ? inputEl.value.trim() : '';

  // Validation
  if (fieldName === 'displayName' && !val) {
    if (silent) {
      cancelFieldEdit(fieldName);
      return;
    }
    showHeroInlineError(t('validationFolderEmpty', 'Name cannot be empty.'));
    inputEl?.focus();
    return;
  }

  // Auto-normalize shorthand repository: "owner/repo" -> "https://github.com/owner/repo"
  if (fieldName === 'repository' && val && !val.startsWith('http://') && !val.startsWith('https://') && !val.startsWith('git@')) {
    const parts = val.split('/');
    if (parts.length === 2 && parts[0] && parts[1]) {
      val = `https://github.com/${parts[0]}/${parts[1]}`;
    }
  }

  const curVal = config.getValue(plugin);
  const hasChanged = val !== curVal;

  if (hasChanged) {
    config.setValue(plugin, val);

    let currentRepo = '';
    if (typeof plugin.repository === 'string') {
      currentRepo = plugin.repository;
    } else if (plugin.repository && plugin.repository.url) {
      currentRepo = plugin.repository.url;
    }

    setSyncingState(2000);
    vscode.postMessage({
      command: 'savePluginMetadata',
      id: plugin.id,
      physicalPath: plugin.physicalPath,
      metadata: {
        displayName: plugin.displayName || plugin.name || plugin.id || '',
        version: plugin.version || '1.0.0',
        author: plugin.author || '',
        repository: currentRepo,
        description: plugin.description || ''
      }
    });
  }

  const editBox = document.getElementById(config.editBoxId);
  if (editBox) editBox.style.display = 'none';
  const viewEl = document.getElementById(config.viewId);
  if (viewEl) viewEl.style.display = config.displayType || 'inline-flex';

  activeEditingField = null;
  renderPluginDetailsView();
}
window.saveFieldEdit = saveFieldEdit;

// Backward-compatibility wrappers
function enterHeroEditMode(field) {
  startFieldEdit(field || 'displayName');
}
window.enterHeroEditMode = enterHeroEditMode;

function exitHeroEditMode() {
  cancelFieldEdit();
}
window.exitHeroEditMode = exitHeroEditMode;

function saveHeroInlineEdit() {
  if (activeEditingField) {
    saveFieldEdit(activeEditingField);
  }
}
window.saveHeroInlineEdit = saveHeroInlineEdit;

function setupHeroInlineListeners() {
  if (heroInlineListenersBound) return;
  heroInlineListenersBound = true;

  // Single-line inputs: Enter saves, Escape cancels
  ['displayName', 'version', 'author', 'repository'].forEach(fieldName => {
    const cfg = HERO_FIELDS[fieldName];
    const el = document.getElementById(cfg.inputId);
    if (el) {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveFieldEdit(fieldName, e);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelFieldEdit(fieldName, e);
        }
      });
    }
  });

  // Description textarea: Ctrl+Enter / Meta+Enter saves, Escape cancels
  const descEl = document.getElementById('inline-edit-description');
  if (descEl) {
    descEl.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        saveFieldEdit('description', e);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelFieldEdit('description', e);
      }
    });
  }

  // Click-outside auto-apply: when clicking anywhere outside the active field's edit box
  document.addEventListener('pointerdown', (e) => {
    if (!activeEditingField) return;
    const cfg = HERO_FIELDS[activeEditingField];
    if (!cfg) return;

    const editBox = document.getElementById(cfg.editBoxId);
    // If the click is inside the active edit box, let it proceed normally
    if (editBox && editBox.contains(e.target)) {
      return;
    }

    saveFieldEdit(activeEditingField, null, true);
  });
}
window.setupHeroInlineListeners = setupHeroInlineListeners;


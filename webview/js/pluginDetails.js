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
  const mainView = document.getElementById('main-view');
  const detailView = document.getElementById('detail-view');

  if (mainViewTop) mainViewTop.style.display = 'none';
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

  const resolvedHeroRepo = typeof resolveItemRepoUrl === 'function' ? resolveItemRepoUrl(plugin) : null;
  const cleanRepoLabel = resolvedHeroRepo ? resolvedHeroRepo.label : '';
  const repoHref = resolvedHeroRepo ? resolvedHeroRepo.url : '';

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
      heroProjContainer.innerHTML = renderProjectOverrideControlHtml({
        activeWs,
        physicalPath: plugin.physicalPath,
        itemId: plugin.id,
        overrideState,
        onWarnTitle: plugin.source === 'global' && !plugin.isGloballyEnabled
          ? t('tooltipPluginSegOnGlobalDisabledWarn', 'Внимание: плагин отключен глобально. Из-за ядра Antigravity в дефолтной папке проект не сможет его загрузить. Переместите в библиотеку [→]')
          : t('tooltipSegOn', 'Force enable for this project'),
        fnName: 'togglePluginProject',
        stopProp: false
      });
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
            ${uInfo.repoUrl && /^https?:\/\//i.test(uInfo.repoUrl) ? `<a href="${escapeHtml(uInfo.repoUrl)}" target="_blank" onclick="openExternalUrl('${escapeQuotes(uInfo.repoUrl)}', event)" class="btn btn-secondary" style="padding: 3px 8px; font-size: 11px; height: 24px; text-decoration: none; display: inline-flex; align-items: center;">${t('viewChangelog', 'Changelog')} ↗</a>` : ''}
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
    skillsContainer.innerHTML = skillsList.map((s) => renderSkillCard(s, null, {
      inPluginDetail: true,
      parentPlugin: plugin,
      isReadOnlyPlugin,
      fallbackRepoInfo: pluginRepoInfo
    })).join('');
    skillsContainer.classList.toggle('force-single-column', isDetailSingleColumn);
    skillsContainer.classList.toggle('detailed-mode', isDetailDetailedView);
  } else {
    skillsContainer.innerHTML = `<div class="no-data">${t('noSkills', 'No skills found.')}</div>`;
  }

  const renderStatusDot = (isAct) => `<span style="width: 7px; height: 7px; border-radius: 50%; background: ${isAct ? '#34d399' : '#ef4444'}; box-shadow: 0 0 6px ${isAct ? 'rgba(52,211,153,0.6)' : 'rgba(239,68,68,0.6)'}; display: inline-block; flex-shrink: 0;"></span>`;
  const renderDetailRow = ({ titleAttr, titleHtml, descText = '', monoDesc = false, actionsHtml = '' }) => `
    <div class="resource-item">
      <div class="resource-info">
        <div class="resource-name" style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;" title="${escapeHtml(titleAttr || '')}">${titleHtml}</div>
        ${descText ? `<div class="resource-desc"${monoDesc ? ' style="font-family: monospace;"' : ''} title="${escapeHtml(descText)}">${escapeHtml(descText)}</div>` : ''}
      </div>
      <div class="resource-actions">${actionsHtml}</div>
    </div>
  `;
  const repoBtnHtml = pluginRepoInfo
    ? renderCardIconBtn('github', `GitHub: ${pluginRepoInfo.label}`, `event.stopPropagation(); openExternalUrl('${escapeQuotes(pluginRepoInfo.url)}', event)`)
    : '';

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
      return renderDetailRow({
        titleAttr: r.displayName,
        titleHtml: `<span>${escapeHtml(r.displayName)}</span>${renderCopyBtnHtml('@' + rFileName, t('copyRuleTag', 'Copy context tag (@rule)'))}${getStatusPillHtml(r, 'rule')}${typeof getEngineAuxPillsHtml === 'function' ? getEngineAuxPillsHtml(r, 'rule') : ''}`,
        descText: r.description || '',
        actionsHtml: [
          repoBtnHtml,
          renderCardIconBtn('editor', t('openInEditor', 'Open in Editor'), `openFileInEditor('rule', '${escapeQuotes(r.physicalPath)}')`),
          renderCardIconBtn('folder', t('openFolder', 'Open Folder'), `openItemFolder('rule', '${escapeQuotes(r.id)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(r.physicalPath)}')`),
          !isReadOnlyPlugin ? renderCardIconBtn('move', t('move', 'Move'), `moveItem('${escapeQuotes(r.id)}', 'rule', '${escapeQuotes(plugin.id)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(r.physicalPath)}')`) : '',
          !isReadOnlyPlugin ? renderCardIconBtn('trash', t('deleteBtn', 'Delete'), `deleteItem('rule', '${escapeQuotes(r.id)}', '${escapeQuotes(r.displayName || r.id)}', '${escapeQuotes(r.physicalPath)}')`) : ''
        ].join('')
      });
    }).join('');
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
      workflowsContainer.innerHTML = workflowsList.map(w => renderDetailRow({
        titleAttr: w.displayName || w.name,
        titleHtml: `${renderStatusDot(plugin.isEnabled)}<span class="slash-cmd" style="font-size: 11px; padding: 1px 5px; font-weight: 700;">/${escapeHtml(w.name || w.id)}</span><span>${escapeHtml(w.displayName || w.name)}</span>`,
        descText: w.description || '',
        actionsHtml: [
          repoBtnHtml,
          renderCardIconBtn('editor', t('openInEditor', 'Open in Editor'), `openFileInEditor('workflow', '${escapeQuotes(w.physicalPath)}')`),
          renderCardIconBtn('folder', t('openFolder', 'Open Folder'), `openItemFolder('workflow', '${escapeQuotes(w.id)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(w.physicalPath)}')`),
          !isReadOnlyPlugin ? renderCardIconBtn('move', t('move', 'Move'), `moveItem('${escapeQuotes(w.id)}', 'workflow', '${escapeQuotes(plugin.id)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(w.physicalPath)}')`) : '',
          !isReadOnlyPlugin ? renderCardIconBtn('trash', t('deleteBtn', 'Delete'), `deleteItem('workflow', '${escapeQuotes(w.id)}', '${escapeQuotes(w.displayName || w.id)}', '${escapeQuotes(w.physicalPath)}')`) : ''
        ].join('')
      })).join('');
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
        const fullCmd = ((m.command || '') + (cmdArgs ? ' ' + cmdArgs : '')).trim() || t('noCommand', 'No command');
        return renderDetailRow({
          titleAttr: m.name,
          titleHtml: `${renderStatusDot(isAct)}<span>${escapeHtml(m.name)}</span>`,
          descText: fullCmd,
          monoDesc: true,
          actionsHtml: [
            renderCardIconBtn('editor', t('openInEditor', 'Open in Editor'), `openFileInEditor('mcp', '${escapeQuotes(m.physicalPath)}')`),
            renderCardIconBtn('folder', t('openFolder', 'Open Folder'), `openItemFolder('mcp', '${escapeQuotes(m.name)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(m.physicalPath)}')`),
            !isReadOnlyPlugin ? renderCardIconBtn('move', t('move', 'Move'), `moveMcpServer('${escapeQuotes(m.name)}', '${escapeQuotes(m.physicalPath)}')`) : '',
            !isReadOnlyPlugin ? renderCardIconBtn('trash', t('deleteBtn', 'Delete'), `deleteMcpServer('${escapeQuotes(m.name)}', '${escapeQuotes(m.physicalPath)}')`) : ''
          ].join('')
        });
      }).join('');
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
      hooksContainer.innerHTML = hooksList.map(h => renderDetailRow({
        titleAttr: h.displayName || h.name,
        titleHtml: `${renderStatusDot(plugin.isEnabled && (h.enabled !== false))}<span>${escapeHtml(h.displayName || h.name)}</span>${h.event ? `<span class="slash-cmd" style="font-size: 10px; padding: 1px 5px; font-weight: 600;">${escapeHtml(h.event)}</span>` : ''}`,
        descText: h.command || (h.type === 'file' ? t('file', 'File') : 'JSON'),
        actionsHtml: [
          renderCardIconBtn('editor', t('openInEditor', 'Open in Editor'), `openFileInEditor('hook', '${escapeQuotes(h.physicalPath)}')`),
          renderCardIconBtn('folder', t('openFolder', 'Open Folder'), `openItemFolder('hook', '${escapeQuotes(h.id)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(h.physicalPath)}')`),
          !isReadOnlyPlugin ? renderCardIconBtn('trash', t('deleteBtn', 'Delete'), `deleteHook('${escapeQuotes(h.name || h.id)}', '${escapeQuotes(h.physicalPath)}')`) : ''
        ].join('')
      })).join('');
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
      sidecarsContainer.innerHTML = sidecarsList.map((sc) => renderDetailRow({
        titleAttr: sc.displayName || sc.name,
        titleHtml: `${renderStatusDot(Boolean(plugin.isEnabled))}<span>${escapeHtml(sc.displayName || sc.name)}</span><span class="slash-cmd" style="font-size: 10px; padding: 1px 5px; font-weight: 600;">${escapeHtml(sc.id || sc.name)}</span>${sc.hasWebUi ? `<span class="res-tag active res-mcp" style="font-size: 9px; padding: 1px 5px;">${escapeHtml(t('sidecarWebUiBadge', 'UI Panel'))}</span>` : ''}`,
        descText: sc.description || sc.command || 'sidecar.json',
        actionsHtml: [
          renderCardIconBtn('editor', t('openInEditor', 'Open in Editor'), `openFileInEditor('mcp', '${escapeQuotes(sc.physicalPath)}')`),
          renderCardIconBtn('folder', t('openFolder', 'Open Folder'), `openItemFolder('plugin', '${escapeQuotes(sc.id || sc.name)}', ${plugin.isEnabled}, ${plugin.isLocal ? 'true' : 'false'}, '${escapeQuotes(sc.physicalPath)}')`)
        ].join('')
      })).join('');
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

let openingHeroEditThisTick = false;

function startFieldEdit(fieldName) {
  if (typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) return;
  fieldName = normalizeFieldName(fieldName);
  const config = HERO_FIELDS[fieldName];
  if (!config) return;

  const plugin = pluginsData.find(p => p.id === activePluginId || p.name === activePluginId);
  if (!plugin || plugin.isBuiltin || plugin.isProtected) return;

  openingHeroEditThisTick = true;
  setTimeout(() => {
    openingHeroEditThisTick = false;
  }, 0);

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

  // Click-outside auto-apply: track pointerdown origin so drag-selecting inside input never closes it,
  // and commit on click (after target button's own onclick/onchange fires on intact DOM nodes).
  let pointerStartedInsideEditBox = false;
  document.addEventListener('pointerdown', (e) => {
    if (!activeEditingField) {
      pointerStartedInsideEditBox = false;
      return;
    }
    const cfg = HERO_FIELDS[activeEditingField];
    const editBox = cfg ? document.getElementById(cfg.editBoxId) : null;
    pointerStartedInsideEditBox = Boolean(editBox && editBox.contains(e.target));
  });

  document.addEventListener('click', (e) => {
    if (!activeEditingField || openingHeroEditThisTick) return;
    if (pointerStartedInsideEditBox) {
      pointerStartedInsideEditBox = false;
      return;
    }
    const cfg = HERO_FIELDS[activeEditingField];
    if (!cfg) return;

    const editBox = document.getElementById(cfg.editBoxId);
    if (editBox && editBox.contains(e.target)) {
      return;
    }

    saveFieldEdit(activeEditingField, null, true);
  });
}
window.setupHeroInlineListeners = setupHeroInlineListeners;


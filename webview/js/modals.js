// Module: modals.js - Modals for creation wizard, plugin updates, move, delete confirmation, and live context

// --- Creation Wizard Modal ---
const createModal = document.getElementById('create-modal');
const createCategorySelect = document.getElementById('create-category');
const createTargetSelect = document.getElementById('create-target');
const fieldFolderNameContainer = document.getElementById('field-folder-name-container');
const fieldDisplayNameContainer = document.getElementById('field-display-name-container');
const pluginFieldsContainer = document.getElementById('plugin-fields-container');
const skillFieldsContainer = document.getElementById('skill-fields-container');
const lblNameField = document.getElementById('lbl-name-field');
const createErrorMsg = document.getElementById('create-error-msg');
let createRequestInFlight = false;

function resetCreateModalPending() {
  createRequestInFlight = false;
  const submitBtn = createModal ? createModal.querySelector('button[onclick="submitCreate()"]') : null;
  if (submitBtn) submitBtn.disabled = false;
}
window.resetCreateModalPending = resetCreateModalPending;

function onCreateItemCommitted() {
  if (!createRequestInFlight) return;
  resetCreateModalPending();
  closeCreateModal();
}
window.onCreateItemCommitted = onCreateItemCommitted;

function openCreateModal(presetCategory = null, presetTargetType = null, presetTargetId = null) {
  resetCreateModalPending();
  if (createErrorMsg) {
    createErrorMsg.style.display = 'none';
    createErrorMsg.textContent = '';
  }
  
  const nameEl = document.getElementById('create-name');
  if (nameEl) nameEl.value = '';
  const dNameEl = document.getElementById('create-display-name');
  if (dNameEl) dNameEl.value = '';
  const descEl = document.getElementById('create-description');
  if (descEl) descEl.value = '';
  const verEl = document.getElementById('create-version');
  if (verEl) verEl.value = '1.0.0';
  const authEl = document.getElementById('create-author');
  if (authEl) authEl.value = '';
  const repoEl = document.getElementById('create-repository');
  if (repoEl) repoEl.value = '';
  
  const scEl = document.getElementById('create-scripts');
  if (scEl) scEl.checked = false;
  const exEl = document.getElementById('create-examples');
  if (exEl) exEl.checked = false;
  const docEl = document.getElementById('create-docs');
  if (docEl) docEl.checked = false;
  const resEl = document.getElementById('create-resources');
  if (resEl) resEl.checked = false;
  
  const isDsh = activeRuntimeTarget === 'dsh';
  if (createCategorySelect) {
    const wfOpt = createCategorySelect.querySelector('option[value="workflow"]');
    if (wfOpt) {
      wfOpt.hidden = isDsh;
      wfOpt.disabled = isDsh;
    }
  }
  let defaultCat = 'plugin';
  if (presetCategory && !(isDsh && presetCategory === 'workflow')) {
    defaultCat = presetCategory;
  } else if (currentTab === 'skills') {
    defaultCat = 'skill';
  } else if (currentTab === 'workflows' && !isDsh) {
    defaultCat = 'workflow';
  } else if (currentTab === 'rules') {
    defaultCat = 'rule';
  }
  if (createCategorySelect) {
    createCategorySelect.value = defaultCat;
  }
  
  handleCategoryChange();
  
  if (presetTargetType && createTargetSelect) {
    for (let i = 0; i < createTargetSelect.options.length; i++) {
      const opt = createTargetSelect.options[i];
      const isPluginMatch = presetTargetType === 'plugin' && (
        opt.getAttribute('data-id') === presetTargetId ||
        opt.getAttribute('data-plugin-id') === presetTargetId
      );
      const isWorkspaceMatch = presetTargetType === 'workspace' && opt.getAttribute('data-id') === presetTargetId;
      const isConnectedMatch = presetTargetType === 'connected' && opt.getAttribute('data-id') === presetTargetId;
      const isGlobalMatch = presetTargetType === 'global';
      
      if (opt.value === presetTargetType && (isGlobalMatch || isPluginMatch || isWorkspaceMatch || isConnectedMatch)) {
        createTargetSelect.selectedIndex = i;
        break;
      }
    }
  }
  
  if (createModal) createModal.style.display = 'flex';
}
window.openCreateModal = openCreateModal;

function closeCreateModal() {
  createRequestInFlight = false;
  const submitBtn = createModal ? createModal.querySelector('button[onclick="submitCreate()"]') : null;
  if (submitBtn) submitBtn.disabled = false;
  if (createModal) createModal.style.display = 'none';
}
window.closeCreateModal = closeCreateModal;

function handleCategoryChange() {
  if (!createCategorySelect || !createTargetSelect) return;
  const category = createCategorySelect.value;
  const isDsh = activeRuntimeTarget === 'dsh';
  createTargetSelect.replaceChildren();
  
  if (category !== 'rule' && !isDsh) {
    const globalOption = document.createElement('option');
    globalOption.value = 'global';
    globalOption.textContent = t('optGlobalOption', 'Global');
    createTargetSelect.appendChild(globalOption);
  }
  
  if (!isDsh || category === 'rule') {
    workspaceFoldersList.forEach(folder => {
      const opt = document.createElement('option');
      opt.value = 'workspace';
      opt.setAttribute('data-id', folder.fsPath);
      let optText = t('optWorkspace', 'Workspace: {name}').replace('{name}', folder.name);
      opt.textContent = optText;
      createTargetSelect.appendChild(opt);
    });
  }

  // Connected folders (from plugins.json / skills.json)
  const relevantConnected = (connectedFoldersList || []).filter(cf => {
    if (category === 'plugin') return cf.type === 'plugin' || cf.category === 'plugins';
    if (category === 'skill') return cf.type === 'skill' || cf.category === 'skills';
    return false;
  });

  const seenConnectedPaths = new Set();
  relevantConnected.forEach(cf => {
    const cfPath = cf.path || cf.physicalPath || '';
    const norm = normalizePathStr(cfPath);
    if (!norm || seenConnectedPaths.has(norm)) return;
    seenConnectedPaths.add(norm);

    const opt = document.createElement('option');
    opt.value = 'connected';
    opt.setAttribute('data-id', cfPath);
    const scopeLabel = cf.scope === 'global' ? t('scopeGlobalShort', 'Global') : (cf.workspaceName || t('scopeWorkspace', 'Workspace'));
    const folderName = cf.folderName || cf.label || (cfPath ? cfPath.replace(/\\/g, '/').split('/').filter(Boolean).pop() : '');
    opt.textContent = `📚 ${t('connectedFolder', 'Подключенная папка')}: ${folderName} (${scopeLabel})`;
    createTargetSelect.appendChild(opt);
  });
  
  if (category === 'skill' || category === 'rule') {
    pluginsData.forEach(p => {
      if (p.isBuiltin || p.isProtected) return;
      const opt = document.createElement('option');
      opt.value = 'plugin';
      opt.setAttribute('data-id', p.physicalPath || p.id);
      opt.setAttribute('data-plugin-id', p.id);
      let optText = t('optPlugin', 'Plugin: {name}').replace('{name}', p.displayName);
      opt.textContent = optText;
      createTargetSelect.appendChild(opt);
    });
  }
  
  const descLabel = document.getElementById('lbl-desc-field');
  if (descLabel) descLabel.innerHTML = t('labelDescription', 'Description');

  const pluginRepoContainer = document.getElementById('plugin-repo-container');
  
  if (category === 'plugin') {
    if (lblNameField) lblNameField.innerHTML = `${t('labelFolderName', 'Folder Name')} <span style="color: #ef4444;">*</span>`;
    if (fieldFolderNameContainer) fieldFolderNameContainer.style.display = 'flex';
    if (fieldDisplayNameContainer) fieldDisplayNameContainer.style.display = 'flex';
    if (pluginFieldsContainer) pluginFieldsContainer.style.display = 'grid';
    if (pluginRepoContainer) pluginRepoContainer.style.display = 'flex';
    if (skillFieldsContainer) skillFieldsContainer.style.display = 'none';
  } else if (category === 'skill') {
    if (lblNameField) lblNameField.innerHTML = `${t('labelFolderName', 'Folder Name')} <span style="color: #ef4444;">*</span>`;
    if (fieldFolderNameContainer) fieldFolderNameContainer.style.display = 'flex';
    if (fieldDisplayNameContainer) fieldDisplayNameContainer.style.display = 'flex';
    if (pluginFieldsContainer) pluginFieldsContainer.style.display = 'none';
    if (pluginRepoContainer) pluginRepoContainer.style.display = 'none';
    if (skillFieldsContainer) skillFieldsContainer.style.display = 'flex';
  } else if (category === 'workflow' || category === 'rule') {
    if (lblNameField) lblNameField.innerHTML = `${t('labelFileName', 'File Name')} <span style="color: #ef4444;">*</span>`;
    if (fieldFolderNameContainer) fieldFolderNameContainer.style.display = 'flex';
    if (fieldDisplayNameContainer) fieldDisplayNameContainer.style.display = 'none';
    if (pluginFieldsContainer) pluginFieldsContainer.style.display = 'none';
    if (pluginRepoContainer) pluginRepoContainer.style.display = 'none';
    if (skillFieldsContainer) skillFieldsContainer.style.display = 'none';
  }
}
window.handleCategoryChange = handleCategoryChange;

function submitCreate() {
  if (createErrorMsg) {
    createErrorMsg.style.display = 'none';
    createErrorMsg.textContent = '';
  }
  
  const category = createCategorySelect ? createCategorySelect.value : '';
  const targetOption = createTargetSelect ? createTargetSelect.options[createTargetSelect.selectedIndex] : null;
  if (!targetOption) {
    showCreateError(activeRuntimeTarget === 'dsh'
      ? (window.LANG === 'en'
          ? 'Connect a DSH plugins/skills folder first to create items.'
          : 'Сначала подключите библиотеку плагинов/навыков DSH для создания элемента.')
      : 'No destination selected.');
    return;
  }
  const targetType = targetOption.value;
  const targetId = targetOption.getAttribute('data-id') || '';
  
  const name = document.getElementById('create-name')?.value.trim() || '';
  const displayName = document.getElementById('create-display-name')?.value.trim() || '';
  const description = document.getElementById('create-description')?.value.trim() || '';
  const version = document.getElementById('create-version')?.value.trim() || '';
  const author = document.getElementById('create-author')?.value.trim() || '';
  const repository = document.getElementById('create-repository')?.value.trim() || '';
  const createScripts = !!document.getElementById('create-scripts')?.checked;
  const createExamples = !!document.getElementById('create-examples')?.checked;
  const createDocs = !!document.getElementById('create-docs')?.checked;
  const createResources = !!document.getElementById('create-resources')?.checked;
  
  if (!name) {
    if (category === 'workflow' || category === 'rule') {
      showCreateError(t('validationFileEmpty', 'File name cannot be empty.'));
    } else {
      showCreateError(t('validationFolderEmpty', 'Folder name cannot be empty.'));
    }
    return;
  }
  
  const nameRegex = /^[a-zA-Z0-9_\-]+$/;
  if (!nameRegex.test(name)) {
    showCreateError(t('validationFolderFormat', 'Name can only contain Latin letters, numbers, hyphens and underscores.'));
    return;
  }

  createRequestInFlight = true;
  const submitBtn = createModal ? createModal.querySelector('button[onclick="submitCreate()"]') : null;
  if (submitBtn) submitBtn.disabled = true;

  setSyncingState(2100);
  vscode.postMessage({
    command: 'createItem',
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
    createResources
  });
}
window.submitCreate = submitCreate;

function showCreateError(msg) {
  if (createErrorMsg) {
    createErrorMsg.textContent = msg;
    createErrorMsg.style.display = 'block';
  }
}
window.showCreateError = showCreateError;

function updateEngineWarningToolbarBadge() {
  const badge = document.getElementById('engine-warn-badge');
  if (!badge) return;
  const ctx = window.currentLiveContext;
  if (!ctx || !ctx.available) {
    badge.textContent = '';
    badge.style.display = 'none';
    return;
  }
  const divCount = Array.isArray(ctx.engineDivergences) ? ctx.engineDivergences.length : 0;
  const truncCount = typeof ctx.truncatedRulesCount === 'number' ? ctx.truncatedRulesCount : 0;
  const skipCount = typeof ctx.skippedRulesCount === 'number' ? ctx.skippedRulesCount : 0;
  const overBudget = ctx.rulesOverBudget ? 1 : 0;
  const activePluginErrors = Array.isArray(ctx.engineFindings)
    ? ctx.engineFindings.filter(f => f && f.isEnabled && f.severity === 'error').length
    : 0;

  const totalAlerts = divCount + truncCount + skipCount + overBudget + activePluginErrors;
  if (totalAlerts > 0) {
    badge.textContent = String(totalAlerts);
    badge.style.background = (divCount > 0 || overBudget > 0 || activePluginErrors > 0) ? '#dc2626' : '#d97706';
    badge.style.display = 'inline-block';
  } else {
    badge.textContent = '';
    badge.style.display = 'none';
  }
}
window.updateEngineWarningToolbarBadge = updateEngineWarningToolbarBadge;

// --- Live Context Modal Handlers ---
function openLiveContextModal(event) {
  if (event) event.stopPropagation();
  const modal = document.getElementById('live-context-modal');
  if (!modal) return;
  modal.style.display = 'flex';
  if (!window.currentLiveContext) {
    requestLiveContext();
  } else {
    renderLiveContextModal();
  }
}
window.openLiveContextModal = openLiveContextModal;

function closeLiveContextModal() {
  const modal = document.getElementById('live-context-modal');
  if (modal) modal.style.display = 'none';
}
window.closeLiveContextModal = closeLiveContextModal;

function requestLiveContext() {
  vscode.postMessage({ command: 'getIdeLiveContext' });
}
window.requestLiveContext = requestLiveContext;

function renderLiveContextModal() {
  const body = document.getElementById('live-context-body');
  if (!body) return;
  body.textContent = '';

  const ctx = window.currentLiveContext;
  if (!ctx || !ctx.available) {
    const emptyEl = document.createElement('div');
    emptyEl.style.cssText = 'text-align:center; padding: 24px; color: var(--text-muted);';
    emptyEl.textContent = t('liveContextNoData', 'Нет данных о недавних диалогах IDE');
    body.appendChild(emptyEl);
    return;
  }

  const dateStr = ctx.updatedAt ? new Date(ctx.updatedAt).toLocaleTimeString() : '—';
  const activePluginsSet = new Set((ctx.activePlugins || []).map(p => String(p).toLowerCase()));

  // Summary card
  const summaryCard = document.createElement('div');
  summaryCard.className = 'live-ctx-card';

  const headerMeta = document.createElement('div');
  headerMeta.className = 'live-ctx-header-meta';

  const convoSpan = document.createElement('span');
  convoSpan.textContent = `${t('liveContextActiveConvo', 'Активный диалог:')} `;
  const convoCode = document.createElement('code');
  convoCode.style.color = '#93c5fd';
  convoCode.textContent = ctx.conversationId ? `${ctx.conversationId.slice(0, 8)}...` : '—';
  convoSpan.appendChild(convoCode);
  headerMeta.appendChild(convoSpan);

  const updSpan = document.createElement('span');
  updSpan.textContent = `${t('liveContextLastUpdated', 'Обновлено:')} `;
  const updBold = document.createElement('b');
  updBold.textContent = dateStr;
  updSpan.appendChild(updBold);
  headerMeta.appendChild(updSpan);
  summaryCard.appendChild(headerMeta);

  const metricsRow = document.createElement('div');
  metricsRow.style.cssText = 'display: flex; flex-wrap: wrap; gap: 12px; font-size: 11.5px; color: var(--text-muted); margin-top: 4px;';

  const addMetric = (label, val, color) => {
    const item = document.createElement('span');
    item.textContent = `${label} `;
    const b = document.createElement('b');
    b.style.cssText = `color: ${color}; font-size: 13px;`;
    b.textContent = String(val);
    item.appendChild(b);
    metricsRow.appendChild(item);
  };

  addMetric(t('liveContextSkillsCount', 'Навыков в <skills>:'), ctx.skillsCount || 0, '#34d399');
  if (ctx.manualOnlySkillsCount > 0) {
    addMetric('Slash-only:', ctx.manualOnlySkillsCount, '#fbbf24');
  }
  if (typeof ctx.rulesCount === 'number') {
    addMetric('Правил:', ctx.rulesCount, '#60a5fa');
  }
  if (typeof ctx.rulesEstimatedTokens === 'number' && typeof ctx.rulesTokenBudget === 'number') {
    const kb = Math.round((ctx.rulesLoadedBytes || 0) / 1000);
    addMetric(
      t('liveCtxRulesBudget', 'Бюджет правил:'),
      `~${ctx.rulesEstimatedTokens.toLocaleString()} / ${ctx.rulesTokenBudget.toLocaleString()} ${t('liveCtxTokensUnit', 'ток.')} (${kb} KB)`,
      ctx.rulesOverBudget ? '#f87171' : '#34d399'
    );
  }
  if (ctx.truncatedRulesCount > 0) {
    addMetric(t('liveCtxTruncatedLabel', 'Обрезано (>24 КБ):'), ctx.truncatedRulesCount, '#fbbf24');
  }
  if (ctx.skippedRulesCount > 0) {
    addMetric(t('liveCtxSkippedLabel', 'Пропущено ядром:'), ctx.skippedRulesCount, '#f97316');
  }
  if (ctx.manualRulesCount > 0) {
    addMetric(t('liveCtxManualLabel', 'Вручную (@):'), ctx.manualRulesCount, '#a5b4fc');
  }
  if (typeof ctx.mcpCount === 'number') {
    addMetric('MCP:', ctx.mcpCount, '#c084fc');
  }
  if (typeof ctx.lastInputTokens === 'number') {
    addMetric('Input tokens:', ctx.lastInputTokens.toLocaleString(), '#e2e8f0');
  }
  if (ctx.runtimeTarget) {
    const hostBadge = document.createElement('span');
    hostBadge.style.cssText = 'color: #93c5fd; font-weight: 600;';
    hostBadge.textContent = ctx.runtimeTarget === 'ide' ? '⚡ Режим: Antigravity IDE' : '⚡ Режим: Antigravity 2.0';
    metricsRow.appendChild(hostBadge);
  }
  if (ctx.cliVerified) {
    const cliBadge = document.createElement('span');
    cliBadge.style.cssText = 'color: #34d399; font-weight: 600;';
    cliBadge.textContent = '✓ CLI agy';
    metricsRow.appendChild(cliBadge);
  }
  summaryCard.appendChild(metricsRow);
  body.appendChild(summaryCard);

  // Plugins block
  const pluginsSection = document.createElement('div');
  const pluginsTitle = document.createElement('div');
  pluginsTitle.style.cssText = 'font-weight: 600; font-size: 12px; margin-bottom: 8px; color: #f1f5f9;';
  pluginsTitle.textContent = t('liveContextActivePlugins', 'Плагины в промпте:');
  pluginsSection.appendChild(pluginsTitle);

  const pluginsWrap = document.createElement('div');
  pluginsWrap.style.cssText = 'display: flex; flex-wrap: wrap; gap: 6px;';

  const allPlugins = pluginsData || [];
  const managerActivePlugins = allPlugins.filter(p => p.isEnabled);

  if (managerActivePlugins.length === 0) {
    const noneEl = document.createElement('div');
    noneEl.style.cssText = 'color: var(--text-muted); font-size: 11px;';
    noneEl.textContent = '(Нет активных плагинов)';
    pluginsWrap.appendChild(noneEl);
  } else {
    managerActivePlugins.forEach(p => {
      const pid = String(p.rawId || p.id || '').toLowerCase();
      const isLive = activePluginsSet.has(pid);
      const tag = document.createElement('div');
      tag.className = `live-ctx-tag ${isLive ? 'in-context' : 'pending'}`;

      const nameSpan = document.createElement('span');
      nameSpan.textContent = p.displayName || p.name || p.id;
      tag.appendChild(nameSpan);

      const stSpan = document.createElement('span');
      stSpan.style.cssText = 'opacity: 0.8; font-size: 9.5px;';
      stSpan.textContent = `${isLive ? '✓' : '⏳'} ${isLive ? t('liveContextInPrompt', 'В контексте') : t('liveContextPending', 'Индексируется...')}`;
      tag.appendChild(stSpan);

      pluginsWrap.appendChild(tag);
    });
  }
  pluginsSection.appendChild(pluginsWrap);
  body.appendChild(pluginsSection);

  // Config health warnings block
  if (Array.isArray(ctx.configWarnings) && ctx.configWarnings.length > 0) {
    const warnBox = document.createElement('div');
    warnBox.style.cssText = 'margin-top: 12px; padding: 8px 10px; border-radius: 6px; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.35); font-size: 11px; color: #fcd34d;';

    const warnTitle = document.createElement('div');
    warnTitle.style.cssText = 'font-weight: 600; margin-bottom: 4px;';
    warnTitle.textContent = `⚠️ Найдены неактуальные записи в конфигах (${ctx.configWarnings.length}):`;
    warnBox.appendChild(warnTitle);

    ctx.configWarnings.forEach(w => {
      const row = document.createElement('div');
      row.style.cssText = 'margin-top: 2px; color: #fde68a; word-break: break-all;';
      if (w.type === 'missing_path') {
        row.textContent = `• [${w.scope}] Путь не найден: ${w.entryPath}`;
      } else if (w.type === 'orphan_exclude') {
        row.textContent = `• [${w.scope}] Устаревший exclude "${w.pattern}" в ${w.entryPath}`;
      } else if (w.type === 'cross_host_mismatch') {
        row.textContent = `• [${w.scope}] Статус "${w.pluginName}" отличается в config.json (2.0) и plugin.json (IDE) — переключите тумблер для синхронизации`;
      } else if (w.type === 'engine_toggle_mismatch' || w.type === 'engine_component_mismatch') {
        row.textContent = `• [⚡ ${w.scope}] Расхождение "${w.pluginName}": ${w.reason}`;
      } else if (w.type === 'rules_budget_exceeded') {
        row.textContent = `• [${w.scope}] Превышен общий бюджет правил: ~${w.estimatedTokens} / ${w.budgetTokens} токенов (крупные файлы будут понижены ядром до ссылок)`;
      } else {
        row.textContent = `• [${w.scope}] ${w.entryPath || w.pattern || ''}`;
      }
      warnBox.appendChild(row);
    });
    body.appendChild(warnBox);
  }

  // Native `agy plugin validate` findings block
  if (Array.isArray(ctx.engineFindings) && ctx.engineFindings.length > 0) {
    const valBox = document.createElement('div');
    valBox.style.cssText = 'margin-top: 4px; padding: 8px 10px; border-radius: 6px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.1); font-size: 11px; color: #cbd5e1;';

    const valTitle = document.createElement('div');
    valTitle.style.cssText = 'font-weight: 600; margin-bottom: 6px; color: #f1f5f9;';
    valTitle.textContent = `🔍 ${t('liveCtxValidatorTitle', 'Отчёт нативного валидатора (agy plugin validate)')} (${ctx.engineFindings.length}):`;
    valBox.appendChild(valTitle);

    const listWrap = document.createElement('div');
    listWrap.style.cssText = 'max-height: 150px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px;';

    // Show findings for enabled plugins first, then disabled plugins
    const sortedFindings = [...ctx.engineFindings].sort((a, b) => Number(Boolean(b.isEnabled)) - Number(Boolean(a.isEnabled)));
    sortedFindings.forEach(f => {
      const fRow = document.createElement('div');
      fRow.style.cssText = `line-height: 1.35; word-break: break-word; opacity: ${f.isEnabled ? '1' : '0.68'};`;
      const icon = f.severity === 'error' ? '❌' : '⚠️';
      const stateTag = f.isEnabled ? '[ON]' : '[OFF]';
      fRow.textContent = `${icon} ${stateTag} ${f.pluginName} → ${f.file}: ${f.message}`;
      listWrap.appendChild(fRow);
    });

    valBox.appendChild(listWrap);
    body.appendChild(valBox);
  }
}
window.renderLiveContextModal = renderLiveContextModal;

// --- Plugin Update Modal & Updates Checking ---

function updateToolbarBadge() {
  const badge = document.getElementById('update-count-badge');
  if (!badge) return;
  const count = updatesData
    ? (typeof updatesData.totalAvailableUpdates === 'number'
        ? updatesData.totalAvailableUpdates
        : (typeof updatesData.updatesCount === 'number' ? updatesData.updatesCount : 0))
    : 0;
  if (count > 0) {
    badge.textContent = String(count);
    badge.style.display = 'inline-block';
  } else {
    badge.textContent = '';
    badge.style.display = 'none';
  }
}
window.updateToolbarBadge = updateToolbarBadge;

function triggerCheckUpdates(btnEl) {
  const icons = document.querySelectorAll('.update-icon');
  icons.forEach(i => i.classList.add('rotating'));
  const chkBtnText = document.getElementById('btn-check-updates-text');
  if (chkBtnText) chkBtnText.textContent = t('checkingUpdates', 'Checking...');
  vscode.postMessage({ command: 'checkUpdates' });
}
window.triggerCheckUpdates = triggerCheckUpdates;

function openPluginUpdateModal(pluginId, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const modal = document.getElementById('plugin-update-modal');
  if (!modal) return;
  
  const p = (pluginsData || []).find(x => x.id === pluginId || x.rawId === pluginId || x.name === pluginId);
  if (!p) {
    console.warn(`Plugin with id ${pluginId} not found in pluginsData`);
    return;
  }
  targetUpdatePlugin = p;
  
  const uInfo = updatesData && updatesData.updates ? (updatesData.updates[pluginId] || (p && updatesData.updates[p.id]) || (p && updatesData.updates[p.name])) : null;
  const currentVer = p.version || '1.0.0';
  const newVer = uInfo && uInfo.remoteVersion ? uInfo.remoteVersion : currentVer;
  const resolvedRepo = (uInfo && uInfo.repoUrl && typeof uInfo.repoUrl === 'string' && /^https?:\/\//i.test(uInfo.repoUrl))
    ? { url: uInfo.repoUrl, label: uInfo.repoUrl.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '') }
    : (typeof resolveItemRepoUrl === 'function' ? resolveItemRepoUrl(p) : null);
  const repoUrl = resolvedRepo ? resolvedRepo.url : '';
  const repoLabel = resolvedRepo ? resolvedRepo.label : '';
  const isGit = !!(uInfo && uInfo.hasGitDir);
  
  const titleEl = document.getElementById('update-modal-title');
  if (titleEl) titleEl.textContent = `${t('updateModalTitle', 'Update Plugin')}: ${p.displayName || p.name || p.id}`;
  
  const subEl = document.getElementById('update-modal-subtitle');
  if (subEl) subEl.textContent = p.physicalPath || '';
  
  const bodyEl = document.getElementById('plugin-update-body');
  if (bodyEl) {
    const methodText = isGit 
      ? t('updateMethodGitPull', 'Git Pull (native)') 
      : t('updateMethodGitClone', 'Git Clone & Replace (creates .git)');

    bodyEl.innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(255,255,255,0.03); border: 1px solid var(--border-glass); border-radius: 8px; padding: 10px 14px;">
        <div>
          <div style="font-size: 11px; color: var(--text-muted);">${t('currentVersion', 'Current')}</div>
          <div style="font-size: 14px; font-weight: 700; color: #cbd5e1;">v${escapeHtml(currentVer)}</div>
        </div>
        <div style="font-size: 18px; color: var(--text-muted);">➔</div>
        <div>
          <div style="font-size: 11px; color: var(--text-muted);">${t('newVersion', 'New Version')}</div>
          <div style="font-size: 14px; font-weight: 700; color: #34d399;">v${escapeHtml(newVer)}</div>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 6px; background: rgba(0,0,0,0.2); border: 1px solid var(--border-glass); border-radius: 8px; padding: 10px 14px;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span style="color: var(--text-muted); font-size: 11px;">${t('repoUrl', 'Repository')}:</span>
          ${repoUrl ? `<a href="${escapeHtml(repoUrl)}" target="_blank" onclick="openExternalUrl('${escapeQuotes(repoUrl)}', event)" style="color: #60a5fa; text-decoration: none; font-size: 11px;">${escapeHtml(repoLabel)} ↗</a>` : `<span style="font-size: 11px; color: var(--text-muted);">—</span>`}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span style="color: var(--text-muted); font-size: 11px;">${t('updateMethod', 'Update method')}:</span>
          <span style="font-size: 11px; font-family: var(--font-mono, monospace); color: ${isGit ? '#34d399' : '#60a5fa'};">
            ${escapeHtml(methodText)}
          </span>
        </div>
      </div>

      <div id="plugin-update-log-box" style="display: none; background: #0b0f19; border: 1px solid #1e293b; border-radius: 8px; padding: 10px 12px; font-family: var(--font-mono, monospace); font-size: 11px; max-height: 140px; overflow-y: auto; white-space: pre-wrap; line-height: 1.4; color: #94a3b8;"></div>
    `;
  }
  
  const btnConfirm = document.getElementById('btn-confirm-update');
  if (btnConfirm) {
    const confirmLabel = t('btnConfirmUpdate', 'Update to v{version}').replace('{version}', newVer);
    btnConfirm.textContent = confirmLabel;
    btnConfirm.style.background = '#2563eb';
    btnConfirm.disabled = false;
  }
  const btnCancel = document.getElementById('btn-cancel-update');
  if (btnCancel) btnCancel.disabled = false;

  modal.style.display = 'flex';
}
window.openPluginUpdateModal = openPluginUpdateModal;

function closePluginUpdateModal() {
  const modal = document.getElementById('plugin-update-modal');
  if (modal) modal.style.display = 'none';
  targetUpdatePlugin = null;
}
window.closePluginUpdateModal = closePluginUpdateModal;

function appendUpdateLog(msg) {
  const logBox = document.getElementById('plugin-update-log-box');
  if (logBox) {
    logBox.style.display = 'block';
    const entry = document.createElement('div');
    entry.textContent = msg;
    logBox.appendChild(entry);
    logBox.scrollTop = logBox.scrollHeight;
  }
}
window.appendUpdateLog = appendUpdateLog;

function executePluginUpdate() {
  if (!targetUpdatePlugin) return;
  const btnConfirm = document.getElementById('btn-confirm-update');
  if (btnConfirm) {
    btnConfirm.disabled = true;
    btnConfirm.textContent = t('updatingPlugin', 'Updating...');
  }
  const btnCancel = document.getElementById('btn-cancel-update');
  if (btnCancel) btnCancel.disabled = true;

  appendUpdateLog(`Starting update for ${targetUpdatePlugin.id}...`);
  vscode.postMessage({
    command: 'updatePlugin',
    pluginId: targetUpdatePlugin.id,
    physicalPath: targetUpdatePlugin.physicalPath
  });
}
window.executePluginUpdate = executePluginUpdate;

// --- Move Resource Modal (Clean 3-Tier Architecture) ---
let currentMoveData = null;

function openMoveModal(msgData) {
  const modal = document.getElementById('move-modal');
  if (!modal) return;

  const data = msgData.data || msgData;
  currentMoveData = {
    itemId: data.itemId || '',
    category: data.category || '',
    sourcePath: data.sourcePath || '',
    destinations: data.destinations || [],
    enableInWorkspaceRoot: data.enableInWorkspaceRoot || null
  };

  const subtitleEl = document.getElementById('move-modal-subtitle');
  if (subtitleEl) {
    subtitleEl.textContent = `${currentMoveData.itemId} (${currentMoveData.category})`;
  }

  const currentPathEl = document.getElementById('move-current-path');
  if (currentPathEl) {
    currentPathEl.textContent = currentMoveData.sourcePath || '—';
  }

  const conflictBox = document.getElementById('move-conflict-box');
  if (conflictBox) conflictBox.style.display = 'none';

  const errorBox = document.getElementById('move-error-box');
  if (errorBox) errorBox.style.display = 'none';

  const customPathInput = document.getElementById('move-custom-path-input');
  if (customPathInput) customPathInput.value = '';

  const listEl = document.getElementById('move-destinations-list');
  if (listEl) {
    if (currentMoveData.destinations.length === 0) {
      listEl.innerHTML = `<div style="font-size: 11px; color: var(--text-muted); padding: 8px 4px;">${t('noDestinationsAvailable', 'No standard destinations available. Choose a custom folder below.')}</div>`;
    } else {
      listEl.innerHTML = currentMoveData.destinations.map((d, index) => {
        const isChecked = index === 0 ? 'checked' : '';
        return `
          <label style="display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; cursor: pointer; transition: background 0.15s ease;" onmouseover="this.style.background='rgba(255,255,255,0.05)'" onmouseout="this.style.background='rgba(255,255,255,0.02)'">
            <input type="radio" name="move-target-radio" value="${escapeHtml(d.targetParent)}" ${isChecked} style="margin-top: 2px;" onchange="onMoveTargetRadioChange()">
            <div style="display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0;">
              <span style="font-size: 12px; font-weight: 500; color: #f1f5f9;">${d.icon || '📁'} ${escapeHtml(d.label)}</span>
              <span style="font-size: 10px; color: var(--text-muted); word-break: break-all; font-family: monospace;">${escapeHtml(d.description || d.targetParent)}</span>
            </div>
          </label>
        `;
      }).join('');
    }
  }

  modal.style.display = 'flex';
}
window.openMoveModal = openMoveModal;

function closeMoveModal() {
  const modal = document.getElementById('move-modal');
  if (modal) modal.style.display = 'none';
  currentMoveData = null;
}
window.closeMoveModal = closeMoveModal;

function onMoveTargetRadioChange() {
  const conflictBox = document.getElementById('move-conflict-box');
  if (conflictBox) conflictBox.style.display = 'none';
  const errorBox = document.getElementById('move-error-box');
  if (errorBox) errorBox.style.display = 'none';
}
window.onMoveTargetRadioChange = onMoveTargetRadioChange;

function onMoveCustomPathInput() {
  const customRadio = document.getElementById('move-radio-custom');
  if (customRadio) customRadio.checked = true;
  onMoveTargetRadioChange();
}
window.onMoveCustomPathInput = onMoveCustomPathInput;

function requestBrowseCustomFolder() {
  vscode.postMessage({
    command: 'chooseCustomMoveFolder'
  });
}
window.requestBrowseCustomFolder = requestBrowseCustomFolder;

function onCustomMoveFolderChosen(folderPath) {
  if (!folderPath) return;
  const input = document.getElementById('move-custom-path-input');
  if (input) {
    input.value = folderPath;
  }
  const customRadio = document.getElementById('move-radio-custom');
  if (customRadio) {
    customRadio.checked = true;
  }
  onMoveTargetRadioChange();
}
window.onCustomMoveFolderChosen = onCustomMoveFolderChosen;

function showMoveConflict(msg) {
  const conflictBox = document.getElementById('move-conflict-box');
  const msgEl = document.getElementById('move-conflict-msg');
  if (conflictBox && msgEl) {
    msgEl.textContent = msg || t('moveConflictWarning', 'Target already exists. Overwrite?');
    const chk = document.getElementById('move-overwrite-checkbox');
    if (chk) chk.checked = true;
    conflictBox.style.display = 'flex';
  }
}
window.showMoveConflict = showMoveConflict;

function showMoveError(msg) {
  const errorBox = document.getElementById('move-error-box');
  if (errorBox) {
    errorBox.textContent = msg;
    errorBox.style.display = 'block';
  }
}
window.showMoveError = showMoveError;

function submitMoveItem() {
  if (!currentMoveData || !currentMoveData.sourcePath) return;

  const customRadio = document.getElementById('move-radio-custom');
  let selectedTargetDir = '';

  if (customRadio && customRadio.checked) {
    const customInput = document.getElementById('move-custom-path-input');
    selectedTargetDir = customInput ? customInput.value.trim() : '';
    if (!selectedTargetDir) {
      showMoveError(t('customFolderEmpty', 'Please specify or browse a destination folder.'));
      return;
    }
  } else {
    const checkedRadio = document.querySelector('input[name="move-target-radio"]:checked');
    if (checkedRadio) {
      selectedTargetDir = checkedRadio.value;
    }
  }

  if (!selectedTargetDir) {
    showMoveError(t('selectDestinationFolder', 'Please select a destination.'));
    return;
  }

  const overwriteCheckbox = document.getElementById('move-overwrite-checkbox');
  const isOverwrite = overwriteCheckbox ? overwriteCheckbox.checked : false;

  setSyncingState(2500);
  vscode.postMessage({
    command: 'executeMove',
    physicalPath: currentMoveData.sourcePath,
    targetDir: selectedTargetDir,
    overwrite: isOverwrite,
    category: currentMoveData.category,
    itemId: currentMoveData.itemId,
    enableInWorkspaceRoot: currentMoveData.enableInWorkspaceRoot
  });
}
window.submitMoveItem = submitMoveItem;

// --- Desktop Application Update Handlers ---
function showAppUpdateBanner(update) {
  if (!update || !update.hasUpdate) return;
  window.appUpdateData = update;
  const banner = document.getElementById('app-update-banner');
  if (!banner) return;

  const textEl = document.getElementById('app-update-banner-text');
  if (textEl) {
    const rawMsg = t('appUpdateAvailable', 'New desktop app version v{version} is available!');
    textEl.textContent = rawMsg.replace('{version}', update.remoteVersion);
  }

  const dlBtnText = document.getElementById('btn-app-update-download-text');
  if (dlBtnText) {
    const rawDl = t('appUpdateDownload', 'Download v{version}');
    dlBtnText.textContent = rawDl.replace('{version}', update.remoteVersion);
  }

  banner.style.display = 'flex';
}
window.showAppUpdateBanner = showAppUpdateBanner;

function dismissAppUpdateBanner() {
  const banner = document.getElementById('app-update-banner');
  if (banner) banner.style.display = 'none';
}
window.dismissAppUpdateBanner = dismissAppUpdateBanner;

function openAppUpdateModal() {
  const modal = document.getElementById('app-update-modal');
  if (!modal) return;
  const update = window.appUpdateData;
  if (!update) return;

  const curVerEl = document.getElementById('app-update-current-ver');
  if (curVerEl) curVerEl.textContent = `v${update.currentVersion}`;

  const newVerEl = document.getElementById('app-update-new-ver');
  if (newVerEl) newVerEl.textContent = `v${update.remoteVersion}`;

  const notesEl = document.getElementById('app-update-notes-body');
  if (notesEl) {
    notesEl.textContent = update.releaseNotes || update.releaseName || '(No release notes)';
  }

  const modalDlBtn = document.getElementById('btn-app-update-modal-download');
  if (modalDlBtn) {
    const rawDl = t('appUpdateDownload', 'Download v{version}');
    modalDlBtn.textContent = rawDl.replace('{version}', update.remoteVersion);
  }

  modal.style.display = 'flex';
}
window.openAppUpdateModal = openAppUpdateModal;

function closeAppUpdateModal() {
  const modal = document.getElementById('app-update-modal');
  if (modal) modal.style.display = 'none';
}
window.closeAppUpdateModal = closeAppUpdateModal;

function downloadAppUpdate() {
  const update = window.appUpdateData;
  if (!update) return;
  const targetUrl = update.downloadUrl || update.releaseUrl;
  if (targetUrl) {
    vscode.postMessage({ command: 'openExternalUrl', url: targetUrl });
  }
}
window.downloadAppUpdate = downloadAppUpdate;

function openAppUpdateReleasePage() {
  const update = window.appUpdateData;
  if (!update) return;
  const targetUrl = update.releaseUrl || update.downloadUrl;
  if (targetUrl) {
    vscode.postMessage({ command: 'openExternalUrl', url: targetUrl });
  }
}
window.openAppUpdateReleasePage = openAppUpdateReleasePage;

// --- Unified Delete Confirmation Modal ---
let pendingDeletePayload = null;

function openDeleteConfirmModal(payload) {
  const modal = document.getElementById('delete-confirm-modal');
  if (!modal || !payload) return;
  pendingDeletePayload = payload;

  const isRu = window.LANG !== 'en';
  const titleEl = document.getElementById('delete-confirm-title');
  const subtitleEl = document.getElementById('delete-confirm-subtitle');
  const msgEl = document.getElementById('delete-confirm-message');
  const pathEl = document.getElementById('delete-confirm-path-box');
  const nestedBox = document.getElementById('delete-confirm-nested-options');
  const nestedTitle = document.getElementById('delete-confirm-nested-title');
  const optAllLabel = document.getElementById('delete-opt-all-label');
  const optGlobalLabel = document.getElementById('delete-opt-global-label');
  const optWsRow = document.getElementById('delete-opt-workspace-row');
  const optWsLabel = document.getElementById('delete-opt-workspace-label');

  const categoryLabelsRu = {
    plugin: 'плагин',
    skill: 'навык',
    workflow: 'воркфлоу',
    rule: 'правило',
    hook: 'хук из hooks.json',
    mcp: 'MCP-сервер из конфигурации'
  };
  const categoryLabelsEn = {
    plugin: 'plugin',
    skill: 'skill',
    workflow: 'workflow',
    rule: 'rule',
    hook: 'hook entry from hooks.json',
    mcp: 'MCP server entry from config'
  };
  const catWord = (isRu ? categoryLabelsRu : categoryLabelsEn)[payload.category] || payload.category;
  const targetName = payload.displayName || payload.itemId || payload.hookName || payload.serverName || '';

  if (titleEl) {
    titleEl.textContent = payload.customTitle || (isRu ? 'Подтверждение удаления' : 'Confirm Deletion');
  }
  if (subtitleEl) {
    subtitleEl.textContent = targetName;
  }
  if (msgEl) {
    msgEl.textContent = payload.customMessage || (isRu
      ? `Вы действительно хотите безвозвратно удалить ${catWord} «${targetName}»?`
      : `Are you sure you want to permanently delete ${catWord} "${targetName}"?`);
  }
  if (pathEl) {
    pathEl.textContent = payload.physicalPath || '—';
    pathEl.style.display = payload.physicalPath ? 'block' : 'none';
  }

  let hasNestedSkills = false;
  if (payload.kind === 'item' && payload.category === 'plugin') {
    const plg = (pluginsData || []).find(p => p.id === payload.itemId || (payload.physicalPath && p.physicalPath === payload.physicalPath));
    hasNestedSkills = Boolean(plg && Array.isArray(plg.skills) && plg.skills.length > 0);
  }

  const radios = modal.querySelectorAll('input[name="delete-nested-skills-mode"]');
  radios.forEach(r => { r.checked = (r.value === 'delete_all'); });

  if (nestedBox) {
    if (hasNestedSkills) {
      nestedBox.style.display = 'flex';
      if (nestedTitle) {
        nestedTitle.textContent = isRu
          ? '⚠️ Внутри плагина есть вложенные навыки:'
          : '⚠️ This plugin contains nested skills:';
      }
      if (optAllLabel) {
        optAllLabel.textContent = isRu
          ? 'Удалить плагин целиком вместе со всеми навыками'
          : 'Delete entire plugin including nested skills';
      }
      if (optGlobalLabel) {
        const optGlobalRow = optGlobalLabel.closest('label');
        const isDsh = activeRuntimeTarget === 'dsh';
        const hasDshSkillLib = !isDsh || (connectedFoldersList || []).some(cf => cf && (cf.type === 'skill' || cf.category === 'skills'));
        if (optGlobalRow) optGlobalRow.style.display = hasDshSkillLib ? 'flex' : 'none';
        optGlobalLabel.textContent = isRu
          ? (isDsh ? 'Перенести навыки в библиотеку навыков DSH и удалить плагин' : 'Перенести навыки в глобальную папку и удалить плагин')
          : (isDsh ? 'Move nested skills to DSH skills library before deleting' : 'Move nested skills to Global skills before deleting');
      }
      const hasWs = activeRuntimeTarget !== 'dsh' && Array.isArray(workspaceFoldersList) && workspaceFoldersList.length > 0;
      if (optWsRow) {
        optWsRow.style.display = hasWs ? 'flex' : 'none';
      }
      if (optWsLabel) {
        optWsLabel.textContent = isRu
          ? 'Перенести навыки в текущий проект (.agents/skills) и удалить плагин'
          : 'Move nested skills to active Workspace (.agents/skills) before deleting';
      }
    } else {
      nestedBox.style.display = 'none';
    }
  }

  modal.style.display = 'flex';
}
window.openDeleteConfirmModal = openDeleteConfirmModal;

function closeDeleteConfirmModal() {
  const modal = document.getElementById('delete-confirm-modal');
  if (modal) modal.style.display = 'none';
  pendingDeletePayload = null;
}
window.closeDeleteConfirmModal = closeDeleteConfirmModal;

function confirmDeleteModalAction() {
  const payload = pendingDeletePayload;
  if (!payload) {
    closeDeleteConfirmModal();
    return;
  }
  const modal = document.getElementById('delete-confirm-modal');
  let moveSkillsTo = null;
  if (modal && payload.kind === 'item' && payload.category === 'plugin') {
    const selectedRadio = modal.querySelector('input[name="delete-nested-skills-mode"]:checked');
    if (selectedRadio && (selectedRadio.value === 'global' || selectedRadio.value === 'workspace')) {
      moveSkillsTo = selectedRadio.value;
    }
  }

  closeDeleteConfirmModal();
  setSyncingState(2100);

  if (payload.kind === 'customFolder') {
    vscode.postMessage({
      command: 'removeCustomWorkspaceFolder',
      folderPath: payload.physicalPath
    });
  } else if (payload.kind === 'hook') {
    vscode.postMessage({
      command: 'deleteHook',
      hookName: payload.hookName,
      physicalPath: payload.physicalPath
    });
  } else if (payload.kind === 'mcp') {
    vscode.postMessage({
      command: 'deleteMcpServer',
      serverName: payload.serverName,
      physicalPath: payload.physicalPath
    });
  } else {
    vscode.postMessage({
      command: 'deleteItem',
      category: payload.category,
      itemId: payload.itemId,
      id: payload.itemId,
      displayName: payload.displayName,
      physicalPath: payload.physicalPath,
      confirmed: true,
      moveSkillsTo: moveSkillsTo
    });
  }
}
window.confirmDeleteModalAction = confirmDeleteModalAction;



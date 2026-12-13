// Module: cards.js - Card renderers for plugins, rules, skills, workflows, MCP, hooks, and tab switching

function renderGroupedGrid(items, renderCardFn, emptyMessageKey, emptyMessageDefault) {
  if (!items || items.length === 0) {
    pluginListContainer.innerHTML = `<div class="no-data">${t(emptyMessageKey, emptyMessageDefault)}</div>`;
    return;
  }

  const builtin = [];
  const global = [];
  const plugins = [];
  const local = [];

  for (const item of items) {
    if (item.isBuiltin || item.source === 'builtin') {
      builtin.push(item);
    } else if (item.isLocal || item.isWorkspace) {
      local.push(item);
    } else if (item.isPlugin || item.pluginId || item.pluginName) {
      plugins.push(item);
    } else {
      global.push(item);
    }
  }

  const sortFn = (a, b) => {
    const nameA = String(a.displayName || a.name || a.id || '');
    const nameB = String(b.displayName || b.name || b.id || '');
    return nameA.localeCompare(nameB);
  };

  global.sort(sortFn);
  local.sort(sortFn);
  builtin.sort(sortFn);
  plugins.sort(sortFn);

  const groups = [];
  if (local.length > 0) groups.push({ key: 'local', title: t('groupWorkspace', 'Workspace / Local'), icon: '📁', items: local });
  if (global.length > 0) groups.push({ key: 'global', title: t('groupGlobal', 'Global'), icon: '🌐', items: global });
  if (builtin.length > 0) groups.push({ key: 'builtin', title: t('groupBuiltin', 'Built-in'), icon: '🔷', items: builtin });
  if (plugins.length > 0) groups.push({ key: 'plugin', title: t('groupPlugins', 'From Plugins'), icon: '🔌', items: plugins });

  let html = '';
  let globalIndex = 1;

  if (isGroupingEnabled) {
    for (const grp of groups) {
      html += `
        <div class="group-header">
          <div class="group-title"><span>${grp.icon}</span> <span>${grp.title}</span></div>
          <span class="group-badge">${grp.items.length}</span>
        </div>
      `;
      for (const item of grp.items) {
        html += renderCardFn(item, globalIndex++);
      }
    }
  } else {
    for (const grp of groups) {
      for (const item of grp.items) {
        html += renderCardFn(item, globalIndex++);
      }
    }
  }

  pluginListContainer.innerHTML = html;
}
window.renderGroupedGrid = renderGroupedGrid;

function getScopeBadgeHtml(item) {
  if (item.isBuiltin || item.source === 'builtin') {
    return `<div class="res-tag active res-builtin" style="font-size: 10px; padding: 2px 5px;" title="${escapeHtml(item.physicalPath || '')}"><span class="res-indicator"></span><span>${t('badgeBuiltin', 'Built-in')}</span></div>`;
  }
  if (item.isLocal || item.isWorkspace) {
    const wsName = item.workspaceName ? ` • ${escapeHtml(item.workspaceName)}` : '';
    return `<div class="res-tag active res-local" style="font-size: 10px; padding: 2px 5px;" title="${escapeHtml(item.physicalPath || '')}"><span class="res-indicator"></span><span>${t('badgeLocal', 'Local')}${wsName}</span></div>`;
  }
  if (item.isPlugin || item.pluginId || item.pluginName) {
    const pName = item.pluginDisplayName || item.pluginName || item.pluginId || '';
    const pId = item.pluginId || item.pluginName || '';
    return `<div class="res-tag active res-plugin clickable" style="font-size: 10px; padding: 2px 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;" onclick="event.stopPropagation(); openPluginDetails('${escapeQuotes(pId)}')" title="${t('openPluginDetails', 'Manage Plugin')}: ${escapeHtml(pName)} (${escapeHtml(item.physicalPath || '')})"><span class="res-indicator"></span><span>${t('badgePlugin', 'Plugin')}: ${escapeHtml(pName)}</span><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="opacity: 0.8;"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg></div>`;
  }
  if (item.source === 'configured' || item.sourceLabel) {
    return `<div class="res-tag active res-custom-repo" style="font-size: 10px; padding: 2px 6px; background: rgba(147, 51, 234, 0.15); color: #c084fc; border: 1px solid rgba(147, 51, 234, 0.3);" title="${escapeHtml(item.physicalPath || '')}"><span class="res-indicator" style="background: #c084fc;"></span><span>📁 ${escapeHtml(item.sourceLabel || t('scopeCustomRepo', 'External Folder'))}</span></div>`;
  }
  return `<div class="res-tag active res-global" style="font-size: 10px; padding: 2px 5px;" title="${escapeHtml(item.physicalPath || '')}"><span class="res-indicator"></span><span>${t('scopeStandardGlobal', 'Global (~/.gemini)')}</span></div>`;
}
window.getScopeBadgeHtml = getScopeBadgeHtml;

function resolveItemRepoUrl(item) {
  if (!item) return null;
  let raw = item.repository || item.repo || '';
  if (!raw && item.isPlugin && (item.pluginId || item.pluginName)) {
    const pId = item.pluginId || item.pluginName;
    const parentPlugin = (typeof pluginsData !== 'undefined' && Array.isArray(pluginsData))
      ? pluginsData.find(p => p.id === pId || p.name === pId)
      : null;
    if (parentPlugin && parentPlugin.repository) {
      raw = parentPlugin.repository;
    }
  }
  if (!raw) return null;
  let url = '';
  if (typeof raw === 'string') url = raw.trim();
  else if (typeof raw === 'object' && raw.url) url = String(raw.url || '').trim();
  if (!url) return null;

  if (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('git@')) {
    const parts = url.split('/');
    if (parts.length === 2 && parts[0] && parts[1]) {
      url = `https://github.com/${parts[0]}/${parts[1]}`;
    }
  }

  let label = url;
  const ghMatch = url.match(/(?:github\.com[/:]|git@github\.com:)([^/]+)\/([^/.]+)(?:\.git)?/i);
  if (ghMatch) {
    label = `${ghMatch[1]}/${ghMatch[2]}`;
  } else {
    label = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  }

  const href = url.startsWith('http') ? url : `https://${url}`;
  return { url: href, label: label };
}
window.resolveItemRepoUrl = resolveItemRepoUrl;

function getCardStateClass(item) {
  if (!item) return '';
  if (item.isDefaultGlobalBlocked) return 'card-state-blocked';
  if (item.engineMismatch || (item.isSkippedByEngine && item.scopeActive !== false)) return 'card-state-warning';
  if (item.isManualOnly && item.scopeActive !== false && !item.isEmpty) return 'card-state-manual';
  if (item.isEnabled) return 'card-state-active';
  return 'card-state-inactive';
}
window.getCardStateClass = getCardStateClass;

function getStatusPillHtml(item, category, currentWs) {
  let variant = 'inactive';
  let label = '';
  let tooltip = '';

  if (category === 'plugin') {
    if (item.isBuiltin || item.source === 'builtin') {
      if (item.isGloballyEnabled !== false && item.isEnabled !== false) {
        variant = 'active';
        label = t('statusActiveBuiltinPlugin', 'Вкл (встроенный)');
        tooltip = t('tooltipPluginBuiltinActive', 'Встроенный системный плагин Antigravity (только чтение на диске). Активен глобально; переключается через ~/.gemini/config/config.json.');
      } else {
        variant = 'inactive';
        label = t('statusDisabledBuiltinPlugin', 'Выкл (встроенный)');
        tooltip = t('tooltipPluginBuiltinDisabled', 'Встроенный системный плагин Antigravity (только чтение на диске). Отключен глобально в ~/.gemini/config/config.json.');
      }
    } else if (item.isLocal) {
      variant = 'active';
      label = t('statusActiveWs', 'Вкл (проект)');
      tooltip = t('tooltipPluginLocal', 'Локальный плагин проекта (активен в этом проекте)');
    } else {
      const override = item.projectOverride || (item.projectActive === true ? 'enabled' : (item.projectActive === false ? 'disabled' : 'none'));
      if (override === 'enabled') {
        const isDefaultGlobalBlocked = !!(item.isDefaultGlobalBlocked || (item.source === 'global' && item.isGloballyEnabled === false));
        if (isDefaultGlobalBlocked) {
          variant = 'inactive';
          label = t('statusBlockedWs', 'Заблокирован (ядро)');
          tooltip = t('tooltipPluginBlockedByRootExclude', 'Плагин подключен в .agents/plugins.json, но заблокирован ядром Antigravity из-за глобального отключения в ~/.gemini/config/plugins.json (или plugin.json). Переместите его в библиотеку [→] для работы в проекте.');
        } else {
          variant = 'active';
          label = t('statusActiveWs', 'Вкл (проект)');
          tooltip = t('tooltipPluginActiveWs', 'Плагин работает, так как принудительно включен на уровне этого проекта (хотя глобально выключен)');
        }
      } else if (override === 'disabled') {
        variant = 'inactive';
        label = t('statusDisabledWs', 'Выкл (проект)');
        tooltip = t('tooltipPluginDisabledWs', 'Плагин отключен для этого проекта, так как принудительно выключен на уровне проекта (хотя глобально включен)');
      } else {
        if (item.isGloballyEnabled !== false) {
          variant = 'active';
          label = t('statusActive', 'Включен');
          tooltip = t('tooltipPluginActiveGlobal', 'Плагин активен по умолчанию (включен глобально)');
        } else {
          variant = 'inactive';
          label = t('statusDisabled', 'Отключен');
          tooltip = t('tooltipPluginDisabledGlobal', 'Плагин отключен по умолчанию (выключен глобально)');
        }
      }
    }
    if (item.engineVerified && !item.engineMismatch) {
      tooltip += t('verifiedByAgySuffix', '\n✓ Сверено с нативным ядром Antigravity (agy)');
    }
  } else if (category === 'skill') {
    if (item.isSkippedByEngine) {
      variant = 'warning';
      label = t('statusSkippedEngine', 'Пропущен ядром');
      tooltip = item.engineErrorText || t('statusSkippedEngine', 'Пропущен ядром');
    } else if (item.isBuiltin) {
      variant = 'active';
      label = t('statusBuiltin', 'Встроенный');
      tooltip = t('tooltipSkillBuiltin', 'Встроенный системный навык IDE (всегда активен)');
    } else if (item.isPlugin) {
      if (item.isEnabled) {
        variant = 'active';
        label = t('statusActivePlugin', 'Вкл (плагин)');
        tooltip = t('tooltipSkillPluginActive', 'Навык активен, так как родительский плагин включен');
      } else {
        variant = 'inactive';
        label = t('statusDisabledPlugin', 'Выкл (плагин)');
        tooltip = t('tooltipSkillPluginDisabled', 'Навык отключен, так как родительский плагин отключен');
      }
    } else if (item.isLocal) {
      if (item.isEnabled !== false) {
        variant = 'active';
        label = t('statusActiveWs', 'Вкл (проект)');
        tooltip = t('tooltipSkillLocal', 'Локальный навык текущего проекта (активен)');
      } else {
        variant = 'inactive';
        label = t('statusDisabledWs', 'Выкл (проект)');
        tooltip = t('tooltipSkillDisabledWs', 'Навык отключен для этого проекта через exclude в .agents/skills.json');
      }
    } else {
      // Global skill
      const override = item.projectOverride || (item.projectActive === true ? 'enabled' : (item.projectActive === false ? 'disabled' : 'none'));
      if (override === 'enabled') {
        const isDefaultGlobalBlocked = !!(item.isDefaultGlobalBlocked || (item.source === 'global' && item.isGloballyEnabled === false));
        if (isDefaultGlobalBlocked) {
          variant = 'inactive';
          label = t('statusBlockedWs', 'Заблокирован (ядро)');
          tooltip = t('tooltipSkillBlockedByRootExclude', 'Навык подключен в .agents/skills.json, но заблокирован ядром Antigravity из-за глобального отключения в ~/.gemini/config/skills.json. Переместите его в библиотеку [→] для работы в проекте.');
        } else {
          variant = 'active';
          label = t('statusActiveWs', 'Вкл (проект)');
          tooltip = t('tooltipSkillActiveWs', 'Навык работает, так как принудительно подключен для этого проекта в .agents/skills.json');
        }
      } else if (override === 'disabled') {
        variant = 'inactive';
        label = t('statusDisabledWs', 'Выкл (проект)');
        tooltip = t('tooltipSkillDisabledWs', 'Навык отключен для этого проекта через exclude в .agents/skills.json');
      } else {
        if (item.isGloballyEnabled !== false) {
          variant = 'active';
          label = t('statusActive', 'Включен');
          tooltip = t('tooltipSkillActiveGlobal', 'Навык активен по умолчанию (включен глобально)');
        } else {
          variant = 'inactive';
          label = t('statusDisabled', 'Отключен');
          tooltip = t('tooltipSkillDisabledGlobal', 'Навык отключен глобально (в exclude в ~/.gemini/config/skills.json)');
        }
      }
    }
  } else if (category === 'rule') {
    if (item.isEmpty) {
      variant = 'inactive';
      label = t('statusEmptyRule', 'Пустой (0 Б)');
      tooltip = t('tooltipRuleEmpty', 'Файл правил пуст (0 байт) и не добавляется в контекст модели');
    } else if (item.isPlugin && item.scopeActive === false) {
      variant = 'inactive';
      label = t('statusDisabledPlugin', 'Выкл (плагин)');
      tooltip = t('tooltipRulePluginDisabled', 'Правило не действует, так как родительский плагин выключен');
    } else if (item.isExcludedByManifest) {
      variant = 'inactive';
      label = t('statusExcludedManifest', 'Исключён (rules.json)');
      tooltip = t('tooltipRuleExcludedManifest', 'Правило скрыто списком exclude в манифесте rules.json.');
    } else if (item.dshSkippedNonAlways) {
      variant = 'warning';
      label = t('dshRuleSkippedNonAlways', 'Пропущен в DSH (не always_on)');
      tooltip = t('dshRuleSkippedNonAlwaysTip', 'В DeepSeek Harness (@local/dsh-agents-rules) в контекст попадают только правила с trigger: always_on.');
    } else if (item.isSkippedByEngine) {
      variant = 'warning';
      if (item.skipReason === 'nested_depth') {
        label = t('statusSkippedDepth', 'Пропущен ядром (глубина > 1)');
        tooltip = t('tooltipRuleSkippedDepth', 'Ядро Antigravity сканирует папку rules/ только на 1 уровень вглубь. Переместите файл в корень rules/ или зарегистрируйте его в rules.json.');
      } else if (item.skipReason === 'missing_trigger' || item.skipReason === 'invalid_trigger') {
        label = t('statusSkippedTrigger', 'Отброшен ядром (нет trigger)');
        tooltip = t('tooltipRuleSkippedTrigger', 'Модульные правила в rules/ требуют YAML frontmatter с полем trigger: always_on | model_decision | glob | manual.');
      } else if (item.skipReason === 'missing_globs') {
        label = t('statusSkippedGlobs', 'Отброшен ядром (нет globs)');
        tooltip = t('tooltipRuleSkippedGlobs', 'Для trigger: glob в YAML frontmatter обязательно поле globs.');
      } else if (item.skipReason === 'missing_description') {
        label = t('statusSkippedDesc', 'Отброшен ядром (нет description)');
        tooltip = t('tooltipRuleSkippedDesc', 'Для trigger: model_decision в YAML frontmatter обязательно поле description.');
      } else {
        label = t('statusSkippedEngine', 'Пропущен ядром');
        tooltip = item.engineErrorText || t('statusSkippedEngine', 'Пропущен ядром');
      }
    } else if (item.activationMode === 'manual') {
      variant = 'manual';
      if (item.isInlinedViaInclude && item.includedByRule) {
        label = t('statusRuleInlined', 'Вшит через инклюд');
        tooltip = t('tooltipRuleInlined', 'Содержимое файла уже встраивается внутрь активного правила «{parent}» через @[label](path).').replace('{parent}', item.includedByRule);
      } else {
        label = t('statusRuleManual', 'По @тегу (manual)');
        tooltip = t('tooltipRuleManual', 'trigger: manual — ядро Antigravity не загружает этот файл в системный промпт автоматически; он подключается только вручную через @упоминание в чате.');
      }
    } else if (item.isPlugin) {
      variant = item.isEnabled ? 'active' : 'inactive';
      label = item.isEnabled ? t('statusActivePlugin', 'Вкл (плагин)') : t('statusDisabledPlugin', 'Выкл (плагин)');
      tooltip = item.isEnabled
        ? t('tooltipRulePluginActive', 'Правило активно, так как родительский плагин включен')
        : t('tooltipRulePluginDisabled', 'Правило не действует, так как родительский плагин выключен');
    } else if (item.isBuiltin) {
      variant = 'active';
      label = t('statusBuiltin', 'Встроенный');
      tooltip = t('builtinTooltip', 'Встроенный системный компонент (Только чтение)');
    } else if (item.isWorkspace) {
      variant = item.isEnabled !== false ? 'active' : 'inactive';
      label = variant === 'active' ? t('statusActiveWs', 'Вкл (проект)') : t('statusDisabled', 'Отключен');
      tooltip = t('tooltipRuleWs', 'Локальное правило текущего проекта (активно)');
    } else {
      variant = item.isEnabled !== false ? 'active' : 'inactive';
      label = variant === 'active' ? t('statusActive', 'Включен') : t('statusDisabled', 'Отключен');
      tooltip = t('tooltipRuleGlobal', 'Глобальное системное правило (всегда активно во всех проектах)');
    }
  } else if (category === 'workflow') {
    if (item.isBuiltin) {
      variant = 'active';
      label = t('statusBuiltin', 'Встроенный');
      tooltip = t('tooltipWorkflowBuiltin', 'Встроенный воркфлоу IDE (всегда активен)');
    } else if (item.isPlugin) {
      variant = item.isEnabled ? 'active' : 'inactive';
      label = item.isEnabled ? t('statusActivePlugin', 'Вкл (плагин)') : t('statusDisabledPlugin', 'Выкл (плагин)');
      tooltip = item.isEnabled ? t('tooltipWorkflowPluginActive', 'Воркфлоу активен, так как родительский плагин включен') : t('tooltipWorkflowPluginDisabled', 'Воркфлоу отключен, так как родительский плагин отключен');
    } else if (item.isLocal) {
      variant = 'active';
      label = t('statusActiveWs', 'Вкл (проект)');
      tooltip = t('tooltipWorkflowWs', 'Локальный воркфлоу проекта (активен)');
    } else {
      variant = item.isEnabled !== false ? 'active' : 'inactive';
      label = variant === 'active' ? t('statusActive', 'Включен') : t('statusDisabled', 'Отключен');
      tooltip = variant === 'active' ? t('tooltipWorkflowActive', 'Воркфлоу активен') : t('tooltipWorkflowDisabled', 'Воркфлоу отключен');
    }
  } else if (category === 'mcp') {
    if (item.isBuiltin) {
      variant = 'active';
      label = t('statusBuiltin', 'Встроенный');
      tooltip = t('tooltipMcpBuiltin', 'Встроенный системный MCP сервер IDE (всегда активен)');
    } else if (item.isPlugin) {
      variant = item.isEnabled ? 'active' : 'inactive';
      label = item.isEnabled ? t('statusActivePlugin', 'Вкл (плагин)') : t('statusDisabledPlugin', 'Выкл (плагин)');
      tooltip = item.isEnabled ? t('tooltipMcpPluginActive', 'MCP сервер активен, так как родительский плагин включен') : t('tooltipMcpPluginDisabled', 'MCP сервер отключен, так как родительский плагин отключен');
    } else {
      const isAct = item.enabled !== false;
      variant = isAct ? 'active' : 'inactive';
      label = isAct ? t('statusActive', 'Включен') : t('statusDisabled', 'Отключен');
      tooltip = isAct ? t('tooltipMcpActive', 'MCP сервер активен в конфигурации') : t('tooltipMcpDisabled', 'MCP сервер отключен в конфигурации (disabled: true)');
    }
  } else if (category === 'hook') {
    if (item.isProtected) {
      variant = 'active';
      label = t('statusBuiltin', 'Встроенный');
      tooltip = t('tooltipHookBuiltin', 'Встроенный системный хук IDE (всегда активен)');
    } else if (item.isPlugin) {
      variant = item.isEnabled ? 'active' : 'inactive';
      label = item.isEnabled ? t('statusActivePlugin', 'Вкл (плагин)') : t('statusDisabledPlugin', 'Выкл (плагин)');
      tooltip = item.isEnabled ? t('tooltipHookPluginActive', 'Хук активен, так как родительский плагин включен') : t('tooltipHookPluginDisabled', 'Хук отключен, так как родительский плагин отключен');
    } else {
      const isAct = item.enabled !== false;
      variant = isAct ? 'active' : 'inactive';
      label = isAct ? t('statusActive', 'Включен') : t('statusDisabled', 'Отключен');
      tooltip = isAct ? t('tooltipHookActive', 'Хук активен в hooks.json (enabled: true)') : t('tooltipHookDisabled', 'Хук отключен в hooks.json (enabled: false)');
    }
  }

  const dotClass = variant === 'active'
    ? 'dot-active'
    : (variant === 'warning' ? 'dot-warning' : (variant === 'manual' ? 'dot-manual' : 'dot-inactive'));

  return `
    <span class="card-status-pill ${variant}" title="${escapeQuotes(tooltip)}">
      <span class="status-dot ${dotClass}"></span>
      <span>${escapeHtml(label)}</span>
      <span class="status-help-q">?</span>
    </span>
  `;
}
window.getStatusPillHtml = getStatusPillHtml;

function getEngineAuxPillsHtml(item, category) {
  if (!item) return '';
  const pills = [];

  const makeAuxPill = (variant, icon, text, tip) => `
    <span class="card-status-pill aux-pill ${variant}" title="${escapeQuotes(tip)}">
      ${icon ? `<span>${icon}</span>` : ''}
      <span>${escapeHtml(text)}</span>
      <span class="status-help-q">?</span>
    </span>
  `;

  if (category === 'plugin') {
    if (item.engineMismatch) {
      const reasons = Array.isArray(item.engineMismatchReasons) && item.engineMismatchReasons.length > 0
        ? item.engineMismatchReasons.join(' • ')
        : 'agy CLI state differs';
      pills.push(makeAuxPill(
        'warning',
        '⚡',
        t('pillEngineMismatch', 'Расхождение с ядром'),
        t('tooltipEngineMismatchPrefix', 'Переключатель / сканер расходится с реальным ответом ядра Antigravity (agy): ') + reasons
      ));
    } else if ((item.engineErrorsCount || 0) > 0 || (item.engineWarningsCount || 0) > 0) {
      const hasErr = (item.engineErrorsCount || 0) > 0;
      const cnt = hasErr ? item.engineErrorsCount : item.engineWarningsCount;
      const findingsArr = item.engineFindings || [];
      const lines = findingsArr.map(f => `[${f.severity}] ${f.file}: ${f.message}`).join('\n');
      const hasContextImpactWarn = hasErr || findingsArr.some(f => !/doesn't match its folder/i.test(String(f.message || '')));
      pills.push(makeAuxPill(
        hasErr ? 'inactive' : (hasContextImpactWarn ? 'warning' : 'muted'),
        hasErr ? '❌' : (hasContextImpactWarn ? '✂️' : ''),
        (hasErr ? t('pillAgyErrors', 'agy: {count} ошиб.') : t('pillAgyFindings', 'agy: {count} замеч.')).replace('{count}', String(cnt)),
        lines
      ));
    }
  } else if (category === 'rule') {
    if (!item.isSkippedByEngine && !item.isEmpty) {
      if (item.activationMode === 'model_decision') {
        pills.push(makeAuxPill(
          'manual',
          '🧠',
          t('pillModeModelDecision', 'По решению ИИ'),
          t('tooltipModeModelDecision', 'trigger: model_decision — прогрессивное раскрытие: в промпте только путь и описание, полный текст агент читает по требованию.')
        ));
      } else if (item.activationMode === 'glob') {
        const gl = item.globs || '*';
        const shortGl = gl.length > 18 ? gl.slice(0, 16) + '…' : gl;
        pills.push(makeAuxPill(
          'manual',
          '🎯',
          t('pillModeGlob', 'glob: {globs}').replace('{globs}', shortGl),
          t('tooltipModeGlob', 'trigger: glob — активируется автоматически при работе с файлами по маске: {globs}').replace('{globs}', gl)
        ));
      }
    }
    if (item.isTruncated && item.effectiveBytes > 0) {
      const totalKb = Math.round(item.effectiveBytes / 1000);
      const cutKb = Math.max(1, Math.round((item.truncatedBytes || 0) / 1000));
      const pct = item.loadedPercent || Math.round((24000 / item.effectiveBytes) * 100);
      pills.push(makeAuxPill(
        'warning',
        '✂️',
        t('pillTruncated', '24 / {totalKb} КБ ({pct}%)').replace('{totalKb}', String(totalKb)).replace('{pct}', String(pct)),
        t('tooltipTruncatedRule', 'Превышен лимит ядра Antigravity (24 000 байт). Обрезано {cutKb} КБ.').replace('{cutKb}', String(cutKb))
      ));
    }
  } else if (category === 'skill') {
    if (item.isTruncated && item.bodyBytes > 0) {
      const totalKb = Math.round(item.bodyBytes / 1000);
      const cutKb = Math.max(1, Math.round((item.truncatedBytes || 0) / 1000));
      const pct = item.loadedPercent || Math.round((24000 / item.bodyBytes) * 100);
      pills.push(makeAuxPill(
        'warning',
        '✂️',
        t('pillTruncated', '24 / {totalKb} КБ ({pct}%)').replace('{totalKb}', String(totalKb)).replace('{pct}', String(pct)),
        t('tooltipTruncatedSkill', 'Тело SKILL.md превышает лимит ядра Antigravity (24 000 байт). Обрезано {cutKb} КБ.').replace('{cutKb}', String(cutKb))
      ));
    }
    if (item.disableModelInvocation && item.userInvocable === false) {
      pills.push(makeAuxPill(
        'inactive',
        '🔇',
        t('pillMutedInFile', 'Закрыт в файле'),
        t('tooltipMutedInFile', 'В SKILL.md стоят одновременно disable-model-invocation: true и user-invocable: false — навык скрыт и от модели, и из меню / во всех средах.')
      ));
    } else if (item.disableModelInvocation) {
      pills.push(makeAuxPill(
        'manual',
        '⌨️',
        t('pillSlashOnly', 'Только /slash'),
        t('tooltipSlashOnly', 'disable-model-invocation: true — вызывается только вручную через /команду.')
      ));
    } else if (item.userInvocable === false) {
      pills.push(makeAuxPill(
        'manual',
        '🤖',
        t('pillModelOnly', 'Только ИИ (без /)'),
        t('tooltipModelOnly', 'user-invocable: false — скрыт из меню ручного вызова /, но доступен для автовызова моделью.')
      ));
    }
    if (item.kebabInvalid && !item.isBuiltin) {
      pills.push(makeAuxPill(
        'warning',
        '⚠️',
        t('pillKebabWarn', 'имя не kebab-case'),
        t('tooltipKebabWarn', 'Строгие среды (например, DeepSeek Harness) отклоняют навыки с именем не в kebab-case (строчные a-z, 0-9 и дефис).')
      ));
    }
    if (item.isCliOnly) {
      pills.push(makeAuxPill(
        'manual',
        '💻',
        t('pillCliOnly', 'Только CLI'),
        t('tooltipCliOnly', 'Находится в папке навыков Antigravity CLI (~/.gemini/skills); загружается в CLI agy, но не читается в Antigravity 2.0 App.')
      ));
    }
    if (item.nameFolderMismatch && !item.isBuiltin) {
      const diskFolder = item.folderName || (item.physicalPath ? item.physicalPath.split(/[\/\\]/).pop() : (item.rawId || item.id || ''));
      const fmName = item.name || '';
      const tip = t('tooltipNameMismatch', 'Не страшно (инфо): имя во frontmatter («{name}») отличается от имени папки на диске («{folder}»). На работу навыка и контекстное окно это НЕ влияет.')
        .replace('{name}', fmName)
        .replace('{folder}', diskFolder);
      pills.push(makeAuxPill(
        'muted',
        '',
        t('pillNameMismatch', 'name ≠ папка'),
        tip
      ));
    }
  }

  return pills.join('');
}
window.getEngineAuxPillsHtml = getEngineAuxPillsHtml;

function renderDshMcpModeRowHtml(p) {
  if (activeRuntimeTarget !== 'dsh' || !p || !p.hasMcp || !p.dshMcpModeView) return '';
  const mv = p.dshMcpModeView;
  const modeLabelOf = (m) => {
    if (m === 'lazy') return t('dshMcpModeLazy', 'Lazy (только имена)');
    if (m === 'eager') return t('dshMcpModeEager', 'Полный (Eager)');
    if (m === 'per-tool') return 'per-tool';
    return t('dshMcpModeBrief', 'Кратко (визитка)');
  };
  if (typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) {
    return `
      <div class="dsh-mcp-mode-row is-readonly">
        <span class="dsh-mcp-mode-label">${t('dshMcpContextLabel', 'Контекст MCP:')}</span>
        <span class="res-tag active" style="font-size: 10px; padding: 2px 7px;">${escapeHtml(modeLabelOf(mv.effective || 'brief'))}</span>
      </div>
    `;
  }
  const baseStr = mv.fileMode ? ('файл: ' + modeLabelOf(mv.fileMode)) : modeLabelOf(mv.defaultMode || 'brief');
  const autoText = t('dshMcpModeAuto', 'Авто ({base})').replace('{base}', baseStr);
  const globalVal = mv.global || 'auto';
  const projVal = mv.project || 'auto';
  const hasWorkspace = workspaceFoldersList && workspaceFoldersList.length > 0;

  return `
    <div class="dsh-mcp-mode-row" onclick="event.stopPropagation();">
      <span class="dsh-mcp-mode-label">${t('dshMcpContextLabel', 'Контекст MCP:')}</span>
      <select class="dsh-mcp-mode-select" onchange="setDshMcpMode('${escapeQuotes(p.id)}', 'global', this.value, false, '${escapeQuotes(p.physicalPath || '')}', '${escapeQuotes(p.mcpConfigFile || '')}')">
        <option value="auto" ${globalVal === 'auto' ? 'selected' : ''}>${escapeHtml(autoText)}</option>
        <option value="brief" ${globalVal === 'brief' ? 'selected' : ''}>${escapeHtml(t('dshMcpModeBrief', 'Кратко (визитка)'))}</option>
        <option value="lazy" ${globalVal === 'lazy' ? 'selected' : ''}>${escapeHtml(t('dshMcpModeLazy', 'Lazy (только имена)'))}</option>
        <option value="eager" ${globalVal === 'eager' ? 'selected' : ''}>${escapeHtml(t('dshMcpModeEager', 'Полный (Eager)'))}</option>
      </select>
      ${hasWorkspace ? `
        <div class="project-segmented-control">
          <span class="project-seg-label">${t('projectPrefix', 'Проект:')}</span>
          <div class="project-seg-group">
            <button type="button" class="project-seg-btn ${projVal === 'auto' ? 'active' : ''}" onclick="setDshMcpMode('${escapeQuotes(p.id)}', 'project', 'auto', false)">${t('optAuto', 'По умолч.')}</button>
            <button type="button" class="project-seg-btn ${projVal === 'brief' ? 'active' : ''}" onclick="setDshMcpMode('${escapeQuotes(p.id)}', 'project', 'brief', false)">Brief</button>
            <button type="button" class="project-seg-btn ${projVal === 'lazy' ? 'active' : ''}" onclick="setDshMcpMode('${escapeQuotes(p.id)}', 'project', 'lazy', false)">Lazy</button>
            <button type="button" class="project-seg-btn ${projVal === 'eager' ? 'active' : ''}" onclick="setDshMcpMode('${escapeQuotes(p.id)}', 'project', 'eager', false)">Eager</button>
          </div>
        </div>
      ` : ''}
      ${p.canWriteMcpFile ? `
        <button type="button" class="dsh-mcp-save-file-btn" title="${escapeQuotes(t('dshMcpSaveToFileTip', 'Записать выбранный режим MCP прямо в mcp_config.json плагина'))}" onclick="setDshMcpMode('${escapeQuotes(p.id)}', 'file', '${escapeQuotes(mv.effective || 'brief')}', true, '${escapeQuotes(p.physicalPath || '')}', '${escapeQuotes(p.mcpConfigFile || '')}')">
          ${t('dshMcpSaveToFile', '💾 В файл')}
        </button>
      ` : ''}
    </div>
  `;
}
window.renderDshMcpModeRowHtml = renderDshMcpModeRowHtml;

function renderPluginCard(p, idx) {
  const skillsCount = p.skillsCount !== undefined ? p.skillsCount : (p.skills ? p.skills.length : 0);
  const rulesCount = p.rulesCount !== undefined ? p.rulesCount : (p.rules ? p.rules.length : 0);
  const hooksCount = p.hooksCount !== undefined ? p.hooksCount : (p.hooks ? p.hooks.length : 0);
  const sidecarsCount = p.sidecarsCount !== undefined ? p.sidecarsCount : (p.sidecars ? p.sidecars.length : 0);
  const hasSkills = skillsCount > 0;
  const hasRules = rulesCount > 0;
  const hasHooks = hooksCount > 0;
  const hasSidecars = sidecarsCount > 0;
  const isBuiltinPlugin = Boolean(p.isBuiltin || p.source === 'builtin');
  const isDshRO = typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode();

  let projectOverrideHtml = '';
  if (!isDshRO && workspaceFoldersList.length > 0 && !p.isLocal && !isBuiltinPlugin && p.physicalPath) {
    const currentWs = getActiveWorkspaceRoot();
    const overrideState = p.projectOverride || (p.projectActive === true ? 'enabled' : (p.projectActive === false ? 'disabled' : 'none'));
    const isAuto = overrideState === 'none';
    const isForcedOn = overrideState === 'enabled';
    const isForcedOff = overrideState === 'disabled';

    projectOverrideHtml = `
      <div class="project-segmented-control" title="${t('tooltipProjectSegmented', 'Project override: Default, Force On, or Force Off')}">
        <span class="project-seg-label">${t('projectPrefix', 'Проект:')}</span>
        <div class="project-seg-group">
          <button class="project-seg-btn ${isAuto ? 'active' : ''}" title="${t('tooltipSegAuto', 'Default: Inherits global status')}" onclick="event.stopPropagation(); togglePluginProject('${escapeQuotes(currentWs)}', '${escapeQuotes(p.physicalPath)}', '${escapeQuotes(p.id)}', 'reset')">${t('optAuto', 'По умолч.')}</button>
          <button class="project-seg-btn seg-on ${isForcedOn ? 'active' : ''}" title="${p.source === 'global' && !p.isGloballyEnabled ? t('tooltipPluginSegOnGlobalDisabledWarn', 'Внимание: плагин отключен глобально. Из-за ядра Antigravity в дефолтной папке проект не сможет его загрузить. Переместите в библиотеку [→]') : t('tooltipSegOn', 'Force enable for this project')}" onclick="event.stopPropagation(); togglePluginProject('${escapeQuotes(currentWs)}', '${escapeQuotes(p.physicalPath)}', '${escapeQuotes(p.id)}', 'enable')">✓ ${t('optOn', 'Вкл')}</button>
          <button class="project-seg-btn seg-off ${isForcedOff ? 'active' : ''}" title="${t('tooltipSegOff', 'Force disable for this project')}" onclick="event.stopPropagation(); togglePluginProject('${escapeQuotes(currentWs)}', '${escapeQuotes(p.physicalPath)}', '${escapeQuotes(p.id)}', 'disable')">✕ ${t('optOff', 'Выкл')}</button>
        </div>
      </div>
    `;
  }

  let scopeBadgeHtml = '';
  if (isBuiltinPlugin) {
    scopeBadgeHtml = `
      <div class="res-tag active res-builtin" style="font-size: 10px; padding: 2px 6px;" title="${escapeHtml(p.physicalPath || '')}">
        <span class="res-indicator"></span>
        <span>${t('badgeBuiltin', 'Built-in')}</span>
      </div>
    `;
  } else if (p.isLocal) {
    scopeBadgeHtml = `
      <div class="res-tag active res-local" style="font-size: 10px; padding: 2px 6px;" title="${escapeHtml(p.physicalPath || '')}">
        <span class="res-indicator"></span>
        <span>${t('badgeLocal', 'Local')} • ${escapeHtml(p.workspaceName || '')}</span>
      </div>
    `;
  } else if (p.source === 'configured' || p.sourceLabel) {
    scopeBadgeHtml = `
      <div class="res-tag active res-custom-repo" style="font-size: 10px; padding: 2px 6px; background: rgba(147, 51, 234, 0.15); color: #c084fc; border: 1px solid rgba(147, 51, 234, 0.3);" title="${escapeHtml(p.physicalPath || '')}">
        <span class="res-indicator" style="background: #c084fc;"></span>
        <span>📁 ${escapeHtml(p.sourceLabel || t('scopeCustomRepo', 'External Folder'))}</span>
      </div>
    `;
  } else {
    scopeBadgeHtml = `
      <div class="res-tag active res-global" style="font-size: 10px; padding: 2px 6px;" title="${escapeHtml(p.physicalPath || '')}">
        <span class="res-indicator"></span>
        <span>${t('scopeStandardGlobal', 'Global (~/.gemini)')}</span>
      </div>
    `;
  }
  const repoInfo = resolveItemRepoUrl(p);
  const updateInfo = updatesData && updatesData.updates ? updatesData.updates[p.id] : null;
  const hasUpdate = !isDshRO && updateInfo && updateInfo.hasUpdate;

  return `
    <div class="glass-card plugin-card ${getCardStateClass(p)}">
      <div class="plugin-top">
        <div class="plugin-meta">
          <div class="plugin-name" style="margin-bottom: 4px; display: inline-flex; align-items: center; gap: 6px;">
            <span class="card-index-num">#${idx}</span>
            <span class="plugin-title-text clickable" onclick="openPluginDetails('${escapeQuotes(p.id)}')" title="${t('openPluginDetails', 'Manage Plugin')}: ${escapeHtml(p.displayName)}" style="cursor: pointer; font-weight: 700;">${escapeHtml(p.displayName)}</span>
            <button class="copy-name-btn" onclick="copyText(this, '${escapeQuotes(p.name || p.displayName)}')" title="${t('copyName', 'Copy name')}">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
            </button>
          </div>
          
          <div class="card-status-subrow">
            ${getStatusPillHtml(p, 'plugin')}
            ${getEngineAuxPillsHtml(p, 'plugin')}
          </div>

          ${hasUpdate ? `
            <div class="plugin-update-banner">
              <span class="plugin-update-tag">🚀 v${escapeHtml(updateInfo.remoteVersion)} ${t('updateAvailable', 'Update available')}</span>
              <button class="btn-update-now" onclick="openPluginUpdateModal('${escapeQuotes(p.id)}', event)">
                ⚡ ${t('updateNow', 'Update')}
              </button>
              ${updateInfo.repoUrl ? `
                <a class="btn-update-changelog" href="${escapeQuotes(updateInfo.repoUrl)}" target="_blank" onclick="event.stopPropagation()">
                  ↗ ${t('viewChangelog', 'Changelog')}
                </a>
              ` : ''}
            </div>
          ` : ''}

          <div class="plugin-desc" id="desc-${p.id}" title="${escapeHtml(p.description || '')}">
            ${escapeHtml(p.description) || t('noDescription', 'No description.')}
          </div>
        </div>
        
        <div class="card-right-group">
          <div class="card-actions-top">
            <button class="card-action-btn" title="${t('openPluginJson', 'Open plugin.json')}" onclick="openFileInEditor('plugin', '${escapeQuotes(p.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('plugin', '${p.id}', ${p.isEnabled}, ${p.isLocal ? 'true' : 'false'}, '${escapeQuotes(p.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
            </button>
          </div>
          <div class="card-actions-middle">
            ${isDshRO ? `
              <span class="card-badge-status" title="${escapeQuotes(t('dshReadOnlyBannerText', ''))}">🔒 DSH</span>
            ` : (p.isLocal ? `
              <span class="card-badge-status">Workspace</span>
            ` : (isBuiltinPlugin && p.canToggleGlobal === false ? `
              <span class="card-badge-status">${t('badgeBuiltin', 'Built-in')}</span>
            ` : `
              <div id="switch-container-${p.id}">
                <label class="switch" title="${p.source === 'global' && (p.isEnabledForProject || p.projectOverride === 'enabled') ? t('tooltipPluginGlobalToggleProjectWarn', 'Внимание: плагин подключен к проекту. Глобальное отключение заблокирует его и в проекте!') : ''}">
                  <input type="checkbox" ${p.isGloballyEnabled ? 'checked' : ''} onchange="togglePluginGlobal('${escapeQuotes(p.id)}', this.checked, '${escapeQuotes(p.physicalPath || '')}')">
                  <span class="slider"></span>
                </label>
              </div>
              <div id="loader-${p.id}" style="display: none; padding-right: 6px;">
                <div class="spinner-small"></div>
              </div>
            `))}
          </div>
          <div class="card-actions-bottom">
            ${!isDshRO && !isBuiltinPlugin && !p.isProtected ? `
              <button class="card-action-btn plugin-move-btn" title="${t('move', 'Move')}" onclick="moveItem('${p.id}', 'plugin', null, ${p.isEnabled}, ${p.isLocal ? 'true' : 'false'}, '${escapeQuotes(p.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="17 8 21 12 17 16"></polyline>
                  <line x1="3" y1="12" x2="21" y2="12"></line>
                </svg>
              </button>
              <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('plugin', '${p.id}', '${escapeQuotes(p.displayName)}', '${escapeQuotes(p.physicalPath)}')">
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
        <div class="resource-tags">
          ${scopeBadgeHtml}
          ${hasSkills ? `
            <div class="res-tag active">
              <span class="res-indicator"></span>
              <span>${skillsCount} ${t('skillsCount', 'Skills')}</span>
            </div>
          ` : ''}
          ${hasRules ? `
            <div class="res-tag active">
              <span class="res-indicator"></span>
              <span>${rulesCount} ${t('rulesCount', 'Rules')}</span>
            </div>
          ` : ''}
          ${hasHooks ? `
            <div class="res-tag active res-hooks">
              <span class="res-indicator"></span>
              <span>${hooksCount} ${t('hooks', 'Hooks')}</span>
            </div>
          ` : ''}
          ${p.hasMcp ? `
            <div class="res-tag active res-mcp">
              <span class="res-indicator"></span>
              <span>MCP</span>
            </div>
          ` : ''}
          ${hasSidecars ? `
            <div class="res-tag active res-mcp">
              <span class="res-indicator"></span>
              <span>${sidecarsCount} ${t('sidecarsCount', 'Sidecars')}</span>
            </div>
          ` : ''}
          <div class="plugin-meta-chip">
            <span>v${escapeHtml(p.version || '1.0.0')}</span>
            ${p.author ? `<span>•</span> <span>${escapeHtml(p.author)}</span>` : ''}
          </div>
        </div>
        ${projectOverrideHtml ? `
          <div class="card-project-override-row">
            ${projectOverrideHtml}
          </div>
        ` : ''}
        ${renderDshMcpModeRowHtml(p)}
      </div>

      <div class="card-bottom-actions">
        <button class="btn btn-card-action btn-card-open-plugin" onclick="openPluginDetails('${escapeQuotes(p.id)}')" title="${t('openPluginDetails', 'Manage Plugin')}">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
            <polyline points="15 3 21 3 21 9"></polyline>
            <line x1="10" y1="14" x2="21" y2="3"></line>
          </svg>
          <span>${t('openPluginBtn', 'Открыть плагин')}</span>
        </button>
        ${repoInfo ? `
          <button class="btn btn-card-action btn-card-github" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(repoInfo.url)}', event)" title="GitHub: ${escapeHtml(repoInfo.label)} (${escapeQuotes(repoInfo.url)})">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
            </svg>
            <span>${t('openGithubBtn', 'Открыть GitHub')}</span>
            <span class="btn-external-arrow">↗</span>
          </button>
        ` : ''}
      </div>
    </div>
  `;
}
window.renderPluginCard = renderPluginCard;

function renderRuleCard(r, idx) {
  const scopeBadge = getScopeBadgeHtml(r);
  const repoInfo = resolveItemRepoUrl(r);
  const ruleFileName = r.physicalPath ? r.physicalPath.split(/[\/\\]/).pop() : (r.name || r.displayName);
  const ruleTag = '@' + ruleFileName;

  return `
    <div class="glass-card plugin-card ${getCardStateClass(r)}">
      <div class="plugin-top">
        <div class="plugin-meta">
          <div class="plugin-name" style="margin-bottom: 4px; display: inline-flex; align-items: center; gap: 6px;">
            <span class="card-index-num">#${idx}</span>
            <span class="plugin-title-text clickable" onclick="openFileInEditor('rule', '${escapeQuotes(r.physicalPath)}')" title="${escapeHtml(r.displayName || r.name)}" style="cursor: pointer; font-weight: 700;">${escapeHtml(r.displayName || r.name)}</span>
            <button class="copy-name-btn" onclick="copyText(this, '${escapeQuotes(ruleTag)}')" title="${t('copyRuleTag', 'Copy context tag (@rule)')}">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
            </button>
          </div>
          <div class="card-status-subrow">
            ${getStatusPillHtml(r, 'rule')}
            ${getEngineAuxPillsHtml(r, 'rule')}
          </div>
          <div class="plugin-desc" title="${escapeHtml(r.description || '')}">${escapeHtml(r.description || '') || t('noDescription', 'No description.')}</div>
        </div>
        
        <div class="card-right-group">
          <div class="card-actions-top">
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('rule', '${escapeQuotes(r.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            ${repoInfo ? `
              <button class="card-action-btn" title="GitHub: ${escapeHtml(repoInfo.label)}" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(repoInfo.url)}', event)">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
                </svg>
              </button>
            ` : ''}
            ${r.isPlugin ? `
              <button class="card-action-btn" title="${t('openPluginDetails', 'Manage Plugin')}: ${escapeHtml(r.pluginDisplayName || r.pluginName || r.pluginId)}" onclick="openPluginDetails('${escapeQuotes(r.pluginId || r.pluginName)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <line x1="10" y1="14" x2="21" y2="3"></line>
                </svg>
              </button>
            ` : `
              <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('rule', '${r.id}', true, ${r.isWorkspace ? 'true' : 'false'}, '${escapeQuotes(r.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                </svg>
              </button>
            `}
          </div>
          <div class="card-actions-middle">
            ${r.isProtected ? `
              <span class="card-badge-status">${t('protected', 'Protected')}</span>
            ` : (r.isPlugin ? `
              <span class="card-badge-status">${t('tabPlugins', 'Plugin')}</span>
            ` : (r.isWorkspace ? `
              <span class="card-badge-status">Workspace</span>
            ` : `
              <span class="card-badge-status">${t('badgeGlobal', 'Global')}</span>
            `))}
          </div>
          <div class="card-actions-bottom">
            ${!r.isProtected ? `
              ${r.isPlugin ? `
                <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('rule', '${r.id}', true, ${r.isWorkspace ? 'true' : 'false'}, '${escapeQuotes(r.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                  </svg>
                </button>
              ` : ''}
              ${!(typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) ? `
                <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveItem('${r.id}', 'rule', '${r.pluginId || ''}', true, ${r.isWorkspace ? 'true' : 'false'}, '${escapeQuotes(r.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="17 8 21 12 17 16"></polyline>
                    <line x1="3" y1="12" x2="21" y2="12"></line>
                  </svg>
                </button>
                ${!r.isPlugin ? `
                  <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('rule', '${r.id}', '${escapeQuotes(r.displayName || r.name)}', '${escapeQuotes(r.physicalPath)}')">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                      <polyline points="3 6 5 6 21 6"></polyline>
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                  </button>
                ` : ''}
              ` : ''}
            ` : ''}
          </div>
        </div>
      </div>
      <div class="card-footer-tags">
        <div class="resource-tags">
          ${scopeBadge}
          ${repoInfo ? `
            <a class="plugin-hero-repo-chip" href="${escapeQuotes(repoInfo.url)}" target="_blank" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(repoInfo.url)}', event);" style="text-decoration: none; font-size: 10px; padding: 1px 7px; display: inline-flex; align-items: center; gap: 4px;" title="${escapeQuotes(repoInfo.url)}">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
              </svg>
              <span>${escapeHtml(repoInfo.label)}</span>
              <span style="opacity: 0.8; font-size: 9px;">↗</span>
            </a>
          ` : ''}
        </div>
      </div>
    </div>
  `;
}
window.renderRuleCard = renderRuleCard;

function renderSkillFileMarksRowHtml(s) {
  if (!s || s.isBuiltin || s.isProtected || !s.physicalPath) return '';
  if (typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) return '';
  const modelChecked = !s.disableModelInvocation;
  const userChecked = s.userInvocable !== false;
  return `
    <div class="skill-file-marks-row" onclick="event.stopPropagation();">
      <span class="skill-file-marks-label">${t('skillFileMarksLabel', 'метки в файле:')}</span>
      <label class="skill-mark-toggle" title="${escapeQuotes(t('tooltipSkillMarkModel', 'disable-model-invocation: разрешает или скрывает автоматический вызов навыка моделью'))}">
        <input type="checkbox" ${modelChecked ? 'checked' : ''} onchange="toggleSkillFileMark('${escapeQuotes(s.id || s.name || '')}', '${escapeQuotes(s.physicalPath)}', 'model', this.checked)">
        <span class="skill-mark-track"></span>
        <span class="skill-mark-text">${t('skillMarkModel', 'модель')}</span>
      </label>
      <label class="skill-mark-toggle" title="${escapeQuotes(t('tooltipSkillMarkUser', 'user-invocable: разрешает или скрывает навык из меню ручного вызова /'))}">
        <input type="checkbox" ${userChecked ? 'checked' : ''} onchange="toggleSkillFileMark('${escapeQuotes(s.id || s.name || '')}', '${escapeQuotes(s.physicalPath)}', 'user', this.checked)">
        <span class="skill-mark-track"></span>
        <span class="skill-mark-text">${t('skillMarkUser', 'ручной вызов')}</span>
      </label>
    </div>
  `;
}
window.renderSkillFileMarksRowHtml = renderSkillFileMarksRowHtml;

function renderSkillCard(s, idx) {
  const scopeBadge = getScopeBadgeHtml(s);
  const repoInfo = resolveItemRepoUrl(s);
  const isDshRO = typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode();

  let skillProjectOverrideHtml = '';
  if (!isDshRO && workspaceFoldersList.length > 0 && !s.isLocal && !s.isBuiltin && !s.isPlugin && s.physicalPath) {
    const currentWs = getActiveWorkspaceRoot();
    const skillName = s.rawId || s.id || (s.name || '');
    const overrideState = s.projectOverride || (s.projectActive === true ? 'enabled' : (s.projectActive === false ? 'disabled' : 'none'));
    const isAuto = overrideState === 'none';
    const isForcedOn = overrideState === 'enabled';
    const isForcedOff = overrideState === 'disabled';

    skillProjectOverrideHtml = `
      <div class="project-segmented-control" title="${t('tooltipProjectSegmented', 'Project override: Default, Force On, or Force Off')}">
        <span class="project-seg-label">${t('projectPrefix', 'Проект:')}</span>
        <div class="project-seg-group">
          <button class="project-seg-btn ${isAuto ? 'active' : ''}" title="${t('tooltipSegAuto', 'Default: Inherits global status')}" onclick="event.stopPropagation(); toggleSkillProject('${escapeQuotes(currentWs)}', '${escapeQuotes(s.physicalPath)}', '${escapeQuotes(skillName)}', 'reset')">${t('optAuto', 'По умолч.')}</button>
          <button class="project-seg-btn seg-on ${isForcedOn ? 'active' : ''}" title="${s.source === 'global' && !s.isGloballyEnabled ? t('tooltipSegOnGlobalDisabledWarn', 'Внимание: навык отключен глобально. Из-за ядра Antigravity в дефолтной папке проект не сможет его загрузить. Переместите в библиотеку [→]') : t('tooltipSegOn', 'Force enable for this project')}" onclick="event.stopPropagation(); toggleSkillProject('${escapeQuotes(currentWs)}', '${escapeQuotes(s.physicalPath)}', '${escapeQuotes(skillName)}', 'enable')">✓ ${t('optOn', 'Вкл')}</button>
          <button class="project-seg-btn seg-off ${isForcedOff ? 'active' : ''}" title="${t('tooltipSegOff', 'Force disable for this project')}" onclick="event.stopPropagation(); toggleSkillProject('${escapeQuotes(currentWs)}', '${escapeQuotes(s.physicalPath)}', '${escapeQuotes(skillName)}', 'disable')">✕ ${t('optOff', 'Выкл')}</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="glass-card plugin-card ${getCardStateClass(s)}">
      <div class="plugin-top">
        <div class="plugin-meta">
          <div class="plugin-name" style="margin-bottom: 4px; display: inline-flex; align-items: center; gap: 6px;" title="/${s.name}">
            <span class="card-index-num">#${idx}</span>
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
            ${getEngineAuxPillsHtml(s, 'skill')}
          </div>
          <div class="plugin-desc" title="${escapeHtml(s.description)}">${escapeHtml(s.description)}</div>
        </div>
        
        <div class="card-right-group">
          <div class="card-actions-top">
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('skill', '${escapeQuotes(s.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            ${repoInfo ? `
              <button class="card-action-btn" title="GitHub: ${escapeHtml(repoInfo.label)}" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(repoInfo.url)}', event)">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
                </svg>
              </button>
            ` : ''}
            ${s.isPlugin ? `
              <button class="card-action-btn" title="${t('openPluginDetails', 'Manage Plugin')}: ${escapeHtml(s.pluginDisplayName || s.pluginName || s.pluginId)}" onclick="openPluginDetails('${escapeQuotes(s.pluginId || s.pluginName)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <line x1="10" y1="14" x2="21" y2="3"></line>
                </svg>
              </button>
            ` : `
              <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('skill', '${s.id}', ${s.isEnabled}, ${s.isLocal ? 'true' : 'false'}, '${escapeQuotes(s.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                </svg>
              </button>
            `}
          </div>
          <div class="card-actions-middle">
            ${s.isBuiltin ? `
              <span class="card-badge-status">${t('badgeBuiltin', 'Built-in')}</span>
            ` : (s.isPlugin ? `
              <span class="card-badge-status">${t('tabPlugins', 'Plugin')}</span>
            ` : (isDshRO ? `
              <span class="card-badge-status" title="${escapeQuotes(t('dshReadOnlyBannerText', ''))}">🔒 DSH</span>
            ` : (s.isLocal ? `
              <span class="card-badge-status">Workspace</span>
            ` : `
              <div id="switch-container-${s.id}">
                <label class="switch" title="${s.source === 'global' && (s.isEnabledForProject || s.projectOverride === 'enabled') ? t('tooltipGlobalToggleProjectWarn', 'Внимание: навык подключен к проекту. Глобальное отключение заблокирует его и в проекте!') : ''}">
                  <input type="checkbox" ${s.isGloballyEnabled ? 'checked' : ''} onchange="toggleSkillGlobal('${escapeQuotes(s.id)}', this.checked, '${escapeQuotes(s.name || '')}', '${escapeQuotes(s.physicalPath || '')}')">
                  <span class="slider"></span>
                </label>
              </div>
              <div id="loader-${s.id}" style="display: none; padding-right: 6px;">
                <div class="spinner-small"></div>
              </div>
            `)))}
          </div>
          <div class="card-actions-bottom">
            ${!s.isBuiltin ? `
              ${s.isPlugin ? `
                <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('skill', '${s.id}', ${s.isEnabled}, ${s.isLocal ? 'true' : 'false'}, '${escapeQuotes(s.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                  </svg>
                </button>
              ` : ''}
              ${!isDshRO ? `
                <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveItem('${s.id}', 'skill', '${s.pluginId || ''}', ${s.isEnabled ? 'true' : 'false'}, ${s.isLocal ? 'true' : 'false'}, '${escapeQuotes(s.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="17 8 21 12 17 16"></polyline>
                    <line x1="3" y1="12" x2="21" y2="12"></line>
                  </svg>
                </button>
                ${!s.isPlugin ? `
                  <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('skill', '${s.id}', '${escapeQuotes(s.displayName)}', '${escapeQuotes(s.physicalPath)}')">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                      <polyline points="3 6 5 6 21 6"></polyline>
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                  </button>
                ` : ''}
              ` : ''}
            ` : ''}
          </div>
        </div>
      </div>
      
      <div class="card-footer-tags">
        <div class="resource-tags">
          ${scopeBadge}
          ${repoInfo ? `
            <a class="plugin-hero-repo-chip" href="${escapeQuotes(repoInfo.url)}" target="_blank" onclick="event.stopPropagation(); openExternalUrl('${escapeQuotes(repoInfo.url)}', event);" style="text-decoration: none; font-size: 10px; padding: 1px 7px; display: inline-flex; align-items: center; gap: 4px;" title="${escapeQuotes(repoInfo.url)}">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
              </svg>
              <span>${escapeHtml(repoInfo.label)}</span>
              <span style="opacity: 0.8; font-size: 9px;">↗</span>
            </a>
          ` : ''}
        </div>
        ${skillProjectOverrideHtml ? `
          <div class="card-project-override-row">
            ${skillProjectOverrideHtml}
          </div>
        ` : ''}
        ${renderSkillFileMarksRowHtml(s)}
      </div>
    </div>
  `;
}
window.renderSkillCard = renderSkillCard;

function renderWorkflowCard(w, idx) {
  const scopeBadge = getScopeBadgeHtml(w);

  return `
    <div class="glass-card plugin-card ${getCardStateClass(w)}">
      <div class="plugin-top">
        <div class="plugin-meta">
          <div class="plugin-name" style="margin-bottom: 4px; display: inline-flex; align-items: center; gap: 6px;" title="/${w.name}">
            <span class="card-index-num">#${idx}</span>
            <span class="slash-cmd" style="font-size: 11px; padding: 2px 6px; font-weight: 700;">/${w.name}</span>
            <button class="copy-name-btn" onclick="copyText(this, '/${w.name}')" title="${t('copyName', 'Copy name')}">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
            </button>
            <span class="plugin-human-title" style="font-size: 11px; opacity: 0.85;">${escapeHtml(w.displayName)}</span>
          </div>
          <div class="card-status-subrow">
            ${getStatusPillHtml(w, 'workflow')}
          </div>
          <div class="plugin-desc" title="${escapeHtml(w.description)}">${escapeHtml(w.description)}</div>
        </div>
        
        <div class="card-right-group">
          <div class="card-actions-top">
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('workflow', '${escapeQuotes(w.physicalPath)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            ${w.isPlugin ? `
              <button class="card-action-btn" title="${t('openPluginDetails', 'Manage Plugin')}: ${escapeHtml(w.pluginDisplayName || w.pluginName || w.pluginId)}" onclick="openPluginDetails('${escapeQuotes(w.pluginId || w.pluginName)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <line x1="10" y1="14" x2="21" y2="3"></line>
                </svg>
              </button>
            ` : `
              <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('workflow', '${w.id}', ${w.isEnabled}, ${w.isLocal ? 'true' : 'false'}, '${escapeQuotes(w.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                </svg>
              </button>
            `}
          </div>
          <div class="card-actions-middle">
            ${w.isBuiltin ? `
              <span class="card-badge-status">${t('protected', 'Protected')}</span>
            ` : (w.isPlugin ? `
              <span class="card-badge-status">${t('tabPlugins', 'Plugin')}</span>
            ` : (w.isLocal ? `
              <span class="card-badge-status">Workspace</span>
            ` : `
              <div id="switch-container-${w.id}">
                <label class="switch">
                  <input type="checkbox" ${w.isEnabled ? 'checked' : ''} onchange="toggleItem('workflow', '${w.id}', this.checked)">
                  <span class="slider"></span>
                </label>
              </div>
              <div id="loader-${w.id}" style="display: none; padding-right: 6px;">
                <div class="spinner-small"></div>
              </div>
            `))}
          </div>
          <div class="card-actions-bottom">
            ${!w.isBuiltin ? `
              ${w.isPlugin ? `
                <button class="card-action-btn" title="${t('openFolder', 'Open Folder')}" onclick="openItemFolder('workflow', '${w.id}', ${w.isEnabled}, ${w.isLocal ? 'true' : 'false'}, '${escapeQuotes(w.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                  </svg>
                </button>
              ` : ''}
              <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveItem('${w.id}', 'workflow', '${w.pluginId || ''}', ${w.isEnabled ? 'true' : 'false'}, ${w.isLocal ? 'true' : 'false'}, '${escapeQuotes(w.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="17 8 21 12 17 16"></polyline>
                  <line x1="3" y1="12" x2="21" y2="12"></line>
                </svg>
              </button>
              ${!w.isPlugin ? `
                <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteItem('workflow', '${w.id}', '${escapeQuotes(w.displayName)}', '${escapeQuotes(w.physicalPath)}')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f87171" stroke-width="2">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                </button>
              ` : ''}
            ` : ''}
          </div>
        </div>
      </div>
      <div class="card-footer-tags">
        <div class="resource-tags">
          ${scopeBadge}
        </div>
      </div>
    </div>
  `;
}
window.renderWorkflowCard = renderWorkflowCard;

function renderMcpCard(m, idx) {
  const scopeBadge = getScopeBadgeHtml(m);
  const cmdArgs = (m.args || []).join(' ');
  const fullCmd = (m.command || '') + (cmdArgs ? ' ' + cmdArgs : '');
  let dshPoolBadgeHtml = '';
  let dshRestartBtnHtml = '';
  if (activeRuntimeTarget === 'dsh') {
    const modeTag = m.dshEffectiveMode
      ? `<span class="res-tag active" style="font-size: 10px; padding: 1px 6px; background: rgba(59, 130, 246, 0.14); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.3);">MCP: ${escapeHtml(m.dshEffectiveMode)}</span>`
      : '';
    let poolPill = '';
    if (isDshPluginHost) {
      if (m.dshPoolStatus === 'connected') {
        const lbl = t('dshPoolActive', 'Активен ({tools} инстр. · чатов: {chats})')
          .replace('{tools}', String(m.dshToolCount || 0))
          .replace('{chats}', String(m.dshConsumers || 0));
        poolPill = `<span class="res-tag active" style="font-size: 10px; padding: 1px 6px; background: rgba(16, 185, 129, 0.15); color: #6ee7b7; border: 1px solid rgba(52, 211, 153, 0.35);">● ${escapeHtml(lbl)}</span>`;
      } else if (m.dshPoolStatus === 'error' || m.dshPoolStatus === 'reconnecting') {
        poolPill = `<span class="res-tag active" style="font-size: 10px; padding: 1px 6px; background: rgba(239, 68, 68, 0.16); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.38);" title="${escapeHtml(m.dshPoolError || '')}">⚠ ${escapeHtml(t('dshPoolError', 'Ошибка MCP'))}</span>`;
      } else if (m.isEnabled) {
        poolPill = `<span class="res-tag" style="font-size: 10px; padding: 1px 6px;">⏳ ${escapeHtml(t('dshPoolDeferred', 'Отложен (старт на 1-м шаге)'))}</span>`;
      }
      if (m.dshPoolStatus) {
        dshRestartBtnHtml = `
          <button class="card-action-btn" title="${escapeHtml(t('dshRestartMcpTip', 'Перезапустить общий процесс MCP-сервера для всех чатов DSH'))}" onclick="restartDshMcpServer('${escapeQuotes(m.dshPoolKey || m.name)}')">
            ↻
          </button>
        `;
      }
    }
    if (modeTag || poolPill) {
      dshPoolBadgeHtml = `<div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 4px;">${modeTag}${poolPill}</div>`;
    }
  }

  return `
    <div class="glass-card plugin-card ${getCardStateClass(m)}">
      <div class="plugin-top">
        <div class="plugin-meta">
          <div class="plugin-name" style="margin-bottom: 4px; display: inline-flex; align-items: center; gap: 6px;">
            <span class="card-index-num">#${idx}</span>
            <span class="slash-cmd" style="font-size: 11px; padding: 2px 6px; font-weight: 700;">${escapeHtml(m.name)}</span>
            <button class="copy-name-btn" onclick="copyText(this, '${escapeQuotes(m.name)}')" title="${t('copyName', 'Copy name')}">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
            </button>
          </div>
          <div class="card-status-subrow">
            ${getStatusPillHtml(m, 'mcp')}
          </div>
          ${dshPoolBadgeHtml}
          <div class="plugin-desc" style="font-family: monospace; font-size: 11px;" title="${escapeHtml(fullCmd)}">
            ${escapeHtml(fullCmd) || t('noCommand', 'No command specified')}
          </div>
        </div>
        
        <div class="card-right-group">
          <div class="card-actions-top">
            ${dshRestartBtnHtml}
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('mcp', '${escapeQuotes(m.physicalPath)}', '${escapeQuotes(m.name)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            ${m.isPlugin ? `
              <button class="card-action-btn" title="${t('openPluginDetails', 'Manage Plugin')}: ${escapeHtml(m.sourceLabel || m.pluginId)}" onclick="openPluginDetails('${escapeQuotes(m.pluginId)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <line x1="10" y1="14" x2="21" y2="3"></line>
                </svg>
              </button>
            ` : ''}
          </div>
          <div class="card-actions-middle">
            ${m.isBuiltin ? `
              <span class="card-badge-status">${t('protected', 'Protected')}</span>
            ` : (m.isPlugin ? `
              <span class="card-badge-status">${t('tabPlugins', 'Plugin')}</span>
            ` : ((typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) ? `
              <span class="card-badge-status">🔒 DSH</span>
            ` : `
              <label class="switch">
                <input type="checkbox" ${m.enabled !== false ? 'checked' : ''} onchange="toggleMcpServer('${escapeQuotes(m.physicalPath)}', '${escapeQuotes(m.name)}', this.checked)">
                <span class="slider"></span>
              </label>
            `))}
          </div>
          <div class="card-actions-bottom">
            ${!m.isProtected && !m.isPlugin && !(typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode()) ? `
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
      </div>
      <div class="card-footer-tags">
        <div class="resource-tags">
          ${scopeBadge}
        </div>
      </div>
    </div>
  `;
}
window.renderMcpCard = renderMcpCard;

function renderHookCard(h, idx) {
  const scopeBadge = getScopeBadgeHtml(h);
  const eventBadge = h.event ? `<span class="slash-cmd" style="font-size: 11px; padding: 2px 6px; font-weight: 700;">${escapeHtml(h.event)}</span>` : '';

  return `
    <div class="glass-card plugin-card ${getCardStateClass(h)}">
      <div class="plugin-top">
        <div class="plugin-meta">
          <div class="plugin-name" style="margin-bottom: 4px; display: inline-flex; align-items: center; gap: 6px;">
            <span class="card-index-num">#${idx}</span>
            <span style="font-weight: 600;">${escapeHtml(h.name)}</span>
            ${eventBadge}
          </div>
          <div class="card-status-subrow">
            ${getStatusPillHtml(h, 'hook')}
          </div>
          <div class="plugin-desc" style="font-family: monospace; font-size: 11px;" title="${escapeHtml(h.command || '')}">
            ${escapeHtml(h.command || '') || t('noCommand', 'No command specified')}
          </div>
        </div>
        
        <div class="card-right-group">
          <div class="card-actions-top">
            <button class="card-action-btn" title="${t('openInEditor', 'Open in Editor')}" onclick="openFileInEditor('hook', '${escapeQuotes(h.physicalPath)}', '${escapeQuotes(h.name)}')">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </button>
            ${h.isPlugin ? `
              <button class="card-action-btn" title="${t('openPluginDetails', 'Manage Plugin')}: ${escapeHtml(h.sourceLabel || h.pluginId)}" onclick="openPluginDetails('${escapeQuotes(h.pluginId)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <line x1="10" y1="14" x2="21" y2="3"></line>
                </svg>
              </button>
            ` : ''}
          </div>
          <div class="card-actions-middle">
            ${h.isProtected ? `
              <span class="card-badge-status">${t('protected', 'Protected')}</span>
            ` : (h.isPlugin ? `
              <span class="card-badge-status">${t('tabPlugins', 'Plugin')}</span>
            ` : `
              <label class="switch">
                <input type="checkbox" ${h.enabled !== false ? 'checked' : ''} onchange="toggleHook('${escapeQuotes(h.physicalPath)}', '${escapeQuotes(h.name)}', this.checked)">
                <span class="slider"></span>
              </label>
            `)}
          </div>
          <div class="card-actions-bottom">
            ${!h.isProtected && !h.isPlugin ? `
              <button class="card-action-btn" title="${t('move', 'Move')}" onclick="moveHook('${escapeQuotes(h.name)}', '${escapeQuotes(h.physicalPath)}')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="17 8 21 12 17 16"></polyline>
                  <line x1="3" y1="12" x2="21" y2="12"></line>
                </svg>
              </button>
              <button class="card-action-btn" title="${t('deleteBtn', 'Delete')}" onclick="deleteHook('${escapeQuotes(h.name)}', '${escapeQuotes(h.physicalPath)}')">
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
        <div class="resource-tags">
          ${scopeBadge}
        </div>
      </div>
    </div>
  `;
}
window.renderHookCard = renderHookCard;

function renderDshDesktopSetupCardHtml() {
  const dshInstalled = Boolean(dshStateInfo && dshStateInfo.dshInstalled);
  const profileDir = (dshStateInfo && dshStateInfo.profileDir) || '~/.dsh/profiles/web';

  if (!dshInstalled) {
    return `
      <div class="dsh-setup-card is-missing-dsh">
        <div class="dsh-setup-icon" aria-hidden="true">🐋</div>
        <h3 class="dsh-setup-title">${escapeHtml(t('dshNotInstalledTitle', 'Среда DeepSeek Harness не обнаружена'))}</h3>
        <p class="dsh-setup-desc">${escapeHtml(t('dshNotInstalledDesc', 'На этом компьютере не найден профиль DeepSeek Harness (~/.dsh/profiles/web). Установите DeepSeek Harness, чтобы подключить плагин управления контекстом в 1 клик.'))}</p>
        <div class="dsh-setup-path-pill">${escapeHtml(profileDir)}</div>
      </div>
    `;
  }

  const desc = t('dshPluginMissingDesc', 'Профиль DeepSeek Harness обнаружен ({profileDir}), но плагин @maximxr/dsh-project-sets в нём ещё не подключён.')
    .replace('{profileDir}', profileDir);

  return `
    <div class="dsh-setup-card">
      <div class="dsh-setup-icon" aria-hidden="true">🐋</div>
      <h3 class="dsh-setup-title">${escapeHtml(t('dshPluginMissingTitle', 'Плагин @maximxr/dsh-project-sets не установлен в DSH'))}</h3>
      <p class="dsh-setup-desc">${escapeHtml(desc)}</p>
      <div class="dsh-setup-path-pill" title="${escapeQuotes(profileDir)}">${escapeHtml(profileDir)}</div>
      <div class="dsh-setup-actions">
        <button type="button" class="btn-dsh-install-primary" id="btn-dsh-install-plugin" onclick="installDshPluginFromDesktop(this)">
          <span class="dsh-install-btn-label">${escapeHtml(t('dshInstallPluginBtn', '⚡ Установить плагин в профиль DSH'))}</span>
        </button>
        <button type="button" class="btn btn-secondary" style="height: 34px; padding: 6px 14px; font-size: 12px;" onclick="openConnectedFolder('${escapeQuotes(profileDir)}')">
          <span>${escapeHtml(t('dshOpenProfileFolderBtn', '📁 Открыть папку профиля DSH'))}</span>
        </button>
      </div>
      <div id="dsh-setup-error-box" class="dsh-setup-error-box" style="display: none;"></div>
    </div>
  `;
}
window.renderDshDesktopSetupCardHtml = renderDshDesktopSetupCardHtml;

function renderCurrentTab() {
  if (activePluginId) {
    renderPluginDetailsView();
    return;
  }

  const isDshRO = typeof isDshReadOnlyMode === 'function' && isDshReadOnlyMode();
  const dshReady = !isDshRO || Boolean(dshStateInfo && dshStateInfo.dshInstalled && dshStateInfo.pluginInstalled);

  const mainViewTop = document.getElementById('main-view-top');
  const mainNav = document.getElementById('main-nav-controls');
  const detailNav = document.getElementById('detail-nav-controls');
  const mainView = document.getElementById('main-view');
  const detailView = document.getElementById('detail-view');
  const noteStrip = document.getElementById('env-context-note-strip');
  if (noteStrip && isDesktopHost) {
    noteStrip.style.display = 'flex';
  }

  if (isDshRO && !dshReady) {
    if (mainViewTop) mainViewTop.style.display = 'none';
    if (detailNav) detailNav.style.display = 'none';
    if (mainView) mainView.style.display = 'block';
    if (detailView) detailView.style.display = 'none';
    const btnCreateHidden = document.getElementById('btn-open-create-modal');
    if (btnCreateHidden) btnCreateHidden.style.display = 'none';
    if (pluginListContainer) {
      pluginListContainer.innerHTML = renderDshDesktopSetupCardHtml();
    }
    return;
  }

  if (mainViewTop) {
    mainViewTop.style.display = currentTab === 'active' ? 'block' : 'none';
  }
  const configBody = document.getElementById('config-repos-body');
  const configChevron = document.getElementById('config-repos-chevron');
  if (configBody) configBody.classList.toggle('collapsed', !!isConfigReposCollapsed);
  if (configChevron) configChevron.classList.toggle('collapsed', !!isConfigReposCollapsed);

  if (mainNav) mainNav.style.display = 'block';
  if (detailNav) detailNav.style.display = 'none';
  if (mainView) mainView.style.display = 'block';
  if (detailView) detailView.style.display = 'none';

  // Restore navigation header elements for main tab view
  const backBtn = document.getElementById('nav-btn-back');
  if (backBtn) backBtn.style.display = 'none';

  const btnGrouping = document.getElementById('btn-toggle-grouping');
  if (btnGrouping) btnGrouping.style.display = 'inline-flex';

  const btnCreateModal = document.getElementById('btn-open-create-modal');
  if (btnCreateModal) btnCreateModal.style.display = isDshRO ? 'none' : 'inline-flex';

  const btnCreateLabel = document.getElementById('btn-create-label');
  if (btnCreateLabel) btnCreateLabel.textContent = t('btnCreateNew', 'Create New');

  if (searchInput) {
    searchInput.placeholder = t('searchPlaceholder', 'Search by name or description...');
  }

  const query = searchInput ? searchInput.value.toLowerCase().trim() : '';

  if (currentTab === 'active') {
    renderActiveContextView(query);
    return;
  }

  if (currentTab === 'rules') {
    const filtered = rulesData.filter(r => 
      (r.displayName && String(r.displayName).toLowerCase().includes(query)) || 
      (r.name && String(r.name).toLowerCase().includes(query)) ||
      (r.description && String(r.description).toLowerCase().includes(query))
    );
    renderGroupedGrid(filtered, renderRuleCard, 'noRules', 'No rules found.');

  } else if (currentTab === 'skills') {
    const filtered = skillsData.filter(s => 
      String(s.displayName || '').toLowerCase().includes(query) || 
      String(s.name || '').toLowerCase().includes(query) ||
      (s.description && String(s.description).toLowerCase().includes(query))
    );
    renderGroupedGrid(filtered, renderSkillCard, 'noSkills', 'No skills found.');

  } else if (currentTab === 'plugins') {
    const filtered = pluginsData.filter(p => 
      String(p.displayName || '').toLowerCase().includes(query) || 
      String(p.name || '').toLowerCase().includes(query) ||
      (p.description && String(p.description).toLowerCase().includes(query))
    );

    renderGroupedGrid(filtered, renderPluginCard, 'noPlugins', 'No plugins found.');

  } else if (currentTab === 'workflows') {
    const filtered = workflowsData.filter(w => 
      String(w.displayName || '').toLowerCase().includes(query) || 
      String(w.name || '').toLowerCase().includes(query) ||
      (w.description && String(w.description).toLowerCase().includes(query))
    );
    renderGroupedGrid(filtered, renderWorkflowCard, 'noWorkflows', 'No workflows found.');

  } else if (currentTab === 'mcp') {
    const filtered = mcpData.filter(m => 
      (m.name && String(m.name).toLowerCase().includes(query)) || 
      (m.command && String(m.command).toLowerCase().includes(query)) ||
      (m.description && String(m.description).toLowerCase().includes(query))
    );
    renderGroupedGrid(filtered, renderMcpCard, 'noMcp', 'No MCP servers found.');

  } else if (currentTab === 'hooks') {
    const filtered = hooksData.filter(h => 
      (h.name && String(h.name).toLowerCase().includes(query)) || 
      (h.event && String(h.event).toLowerCase().includes(query)) ||
      (h.command && String(h.command).toLowerCase().includes(query))
    );
    renderGroupedGrid(filtered, renderHookCard, 'noHooks', 'No hooks found.');
  }
}
window.renderCurrentTab = renderCurrentTab;

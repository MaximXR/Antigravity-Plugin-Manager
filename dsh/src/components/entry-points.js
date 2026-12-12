/**
 * Configurable zero-overhead UI entry points for opening `ChatToolsModal`
 * + Plugin Settings Card (`plugins.bundle.config` & `plugins.row.config`):
 *
 * 1. Chat header button (`conversation.session.header.utilities`)
 * 2. Composer model dropdown option (`conversation.input.model.options`)
 * 3. Sidebar session context menu (`contextMenus` service + `sidebar.workspaces.session.menu.item` fallback)
 *
 * Performance modes (`showLiveIndicators` toggle on Plugin Settings card):
 * - When ON (default): fetches ONLY one ~120-byte `/badge?sessionId=...` for the single active chat
 *   (no polling, no cross-chat maps) to show 3 calm states matching DSH subagent indicators:
 *   ok (default neutral icon / green dot), pending changes (blue), broken/unapplied MCP (red).
 * - When OFF: strictly ZERO network requests until the user opens the modal or settings card.
 */
const psxContextMenuAttachedRef = { current: false };

function formatChatBadgeDisplay(badge) {
  if (!badge) return null;
  if (badge.status === 'error') {
    const isErr = (badge.errorCount ?? 0) > 0;
    const count = isErr ? badge.errorCount : (badge.legacyDeferredCount || badge.pendingCount || 1);
    return {
      status: 'error',
      btnClass: 'psx-header-btn-error',
      dotClass: 'psx-status-dot-error',
      valClass: 'psx-model-row-val-error',
      headerHint: isErr
        ? `Ошибка MCP (${count}) — нажмите для деталей`
        : `Не применено до /compact (${count}) — нет call_mcp_tool`,
      menuText: isErr ? `Ошибка · ${count}` : `Ждёт /compact · ${count}`,
    };
  }
  if (badge.status === 'pending') {
    const count = badge.pendingCount || 1;
    return {
      status: 'pending',
      btnClass: 'psx-header-btn-pending',
      dotClass: 'psx-status-dot-pending',
      valClass: 'psx-model-row-val-pending',
      headerHint: `Изменения до /compact (${count}) — работает в хвосте, кэш защищён`,
      menuText: `В хвосте · ${count}`,
    };
  }
  const sets = badge.activeSets || 0;
  return {
    status: 'ok',
    btnClass: '',
    dotClass: 'psx-status-dot-ok',
    valClass: '',
    headerHint: sets > 0 ? `Всё активно (наборов: ${sets})` : 'Всё активно (базовые инструменты)',
    menuText: sets > 0 ? `Активно · ${sets}` : 'Ок',
  };
}

/** 1. Chat header utility button (`conversation.session.header.utilities`). */
const HeaderToolsButton = memo(function HeaderToolsButton(props) {
  const ctx = props?.ctx;
  const ui = UiStore.useUiPrefs();
  const activeBadge = UiStore.useActiveBadge();
  const sid = resolveSlotSessionId(props, ctx);

  useEffect(() => {
    if (sid && ui.showHeaderButton && ui.showLiveIndicators) {
      void UiStore.fetchSessionBadge(sid, false);
    }
  }, [sid, ui.showHeaderButton, ui.showLiveIndicators]);

  if (!ui.showHeaderButton || !sid) return null;

  const badge = ui.showLiveIndicators && activeBadge?.sessionId === sid
    ? formatChatBadgeDisplay(activeBadge)
    : null;
  const titleText = badge
    ? `Инструменты и MCP этого чата (${badge.headerHint})`
    : 'Инструменты и MCP этого чата';

  return h('button', {
    type: 'button',
    className: `psx-header-btn${badge?.btnClass ? ` ${badge.btnClass}` : ''}`,
    title: titleText,
    'aria-label': titleText,
    'data-psx-status': badge ? badge.status : undefined,
    onClick: () => UiStore.openModal(ctx, sid, ''),
  }, createToolsIconSvg('psx-menu-icon', 16));
});

/** 2. Composer model dropdown row (`conversation.input.model.options`). */
const ModelMenuToolsOption = memo(function ModelMenuToolsOption(props) {
  const ctx = props?.ctx;
  const ui = UiStore.useUiPrefs();
  const activeBadge = UiStore.useActiveBadge();
  const sid = resolveSlotSessionId(props, ctx);

  useEffect(() => {
    if (sid && ui.showModelMenuOption && ui.showLiveIndicators) {
      void UiStore.fetchSessionBadge(sid, false);
    }
  }, [sid, ui.showModelMenuOption, ui.showLiveIndicators]);

  if (!ui.showModelMenuOption || !sid) return null;

  const badge = ui.showLiveIndicators && activeBadge?.sessionId === sid
    ? formatChatBadgeDisplay(activeBadge)
    : null;

  return h('div', { className: 'psx-model-top' },
    h('button', {
      type: 'button',
      role: 'menuitem',
      className: 'psx-model-row',
      onClick: () => {
        try { props?.dismiss?.(); } catch {}
        UiStore.openModal(ctx, sid, '');
      },
    },
      createMcpIconSvg('psx-menu-icon', 16),
      h('span', { className: 'psx-model-row-label' }, 'Инструменты и MCP чата'),
      badge && h('span', { className: `psx-model-row-val${badge.valClass ? ` ${badge.valClass}` : ''}` },
        h('span', { className: `psx-status-dot ${badge.dotClass}`, 'aria-hidden': 'true' }),
        h('span', null, badge.menuText)),
      h('span', { className: 'psx-model-row-chev' }, ICON_CHEVRON_RIGHT)),
    h('div', { className: 'psx-model-sep' }));
});

/** 3. Fallback sidebar context-menu row (`sidebar.workspaces.session.menu.item`) when `contextMenus` service is absent. */
function SidebarToolsWithOpenState({ ctx, sessionId, displayTitle, useMenuOpenState }) {
  const [, setMenuOpen] = useMenuOpenState();
  return h('button', {
    type: 'button',
    role: 'menuitem',
    className: 'psx-sidebar-item',
    onClick: () => {
      try { setMenuOpen(false); } catch {}
      UiStore.openModal(ctx, sessionId, displayTitle || '');
    },
  },
    createToolsIconSvg('psx-menu-icon', 16),
    h('span', null, 'Инструменты чата…'));
}

const SidebarToolsFallbackRow = memo(function SidebarToolsFallbackRow(props) {
  const ui = UiStore.useUiPrefs();
  if (psxContextMenuAttachedRef.current) return null;
  if (!ui.showSidebarMenuItem) return null;

  const sid = props?.sessionId;
  if (!sid) return null;

  if (typeof props.useMenuOpenState === 'function') {
    return h(SidebarToolsWithOpenState, {
      ctx: props.ctx,
      sessionId: sid,
      displayTitle: props?.displayTitle || '',
      useMenuOpenState: props.useMenuOpenState,
    });
  }

  return h('button', {
    type: 'button',
    role: 'menuitem',
    className: 'psx-sidebar-item',
    onClick: () => {
      try { props?.onClose?.(); } catch {}
      UiStore.openModal(props?.ctx, sid, props?.displayTitle || '');
    },
  },
    createToolsIconSvg('psx-menu-icon', 16),
    h('span', null, 'Инструменты чата…'));
});

/**
 * 4. Plugin Settings Card (`plugins.bundle.config` — visible immediately on Plugins -> Плагины проекта).
 * Ephemeral state: syncs once on mount and releases on unmount.
 */
function ProjectSetsSettingsCard({ ctx }) {
  const ui = UiStore.useUiPrefs();
  const [busyKey, setBusyKey] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    readState(ctrl?.signal)
      .then(payload => {
        if (payload?.global?.ui) {
          UiStore.applyUiPrefs({
            ...payload.global.ui,
            panelTheme: payload.global.ui.panelTheme || 'dsh',
            panelView: payload.global.ui.panelView || 'unified',
          });
        }
      })
      .catch(() => {});
    return () => ctrl?.abort();
  }, []);

  const toggleKey = useCallback(async key => {
    if (busyKey) return;
    setBusyKey(key);
    setErr('');
    try {
      await UiStore.saveUiPrefsPatch({ [key]: !ui[key] });
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyKey('');
    }
  }, [busyKey, ui]);

  const setChoiceKey = useCallback(async (key, val) => {
    if (busyKey) return;
    setBusyKey(key);
    setErr('');
    try {
      await UiStore.saveUiPrefsPatch({ [key]: val });
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyKey('');
    }
  }, [busyKey]);

  const rows = [
    {
      key: 'showLiveIndicators',
      title: 'Живая индикация статуса MCP в чате',
      desc: 'Один лёгкий запрос при открытии чата: обычный цвет — всё ок, синий — есть отложенные до /compact правки, красный — ошибка или неприменённый MCP. При выключении — строго 0 запросов до клика.',
    },
    {
      key: 'showHeaderButton',
      title: 'Кнопка в верхней шапке чата',
      desc: 'Иконка быстрого открытия окна «Инструменты и MCP чата» справа вверху активного диалога.',
    },
    {
      key: 'showModelMenuOption',
      title: 'Пункт в меню выбора модели',
      desc: 'Строка «Инструменты и MCP чата» над выбором модели у поля ввода.',
    },
    {
      key: 'showSidebarMenuItem',
      title: 'Пункт в контекстном меню чата (ПКМ в сайдбаре)',
      desc: 'Пункт «Инструменты чата…» при правом клике по любой сессии в боковой панели.',
    },
    {
      key: 'autoRebuild24h',
      title: 'Авто-пересборка кэша после 24ч простоя агента',
      desc: 'Если в чате есть отложенные изменения и агент не отвечал ≥ 24 часов (кэш гарантированно истёк), инструменты перенесутся автоматически перед шагом. Пока перестраивать нечего — время не проверяется.',
    },
  ];

  return h('div', { className: 'psx-settings-wrap' },
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' } },
      h('div', null,
        h('div', { className: 'psx-name' }, 'Кнопки быстрого вызова и интерфейс «Плагины проекта»'),
        h('div', { className: 'psx-desc' }, 'Все элементы работают лениво (0 фоновых таймеров и опросов).')),
      h('button', {
        type: 'button',
        className: 'psx-btn psx-btn-xs',
        onClick: () => UiStore.openProjectSetsPanel(ctx, 'all'),
      }, 'Открыть панель «Плагины проекта» ↗')),
    err ? h('div', { className: 'psx-error' }, `⚠ ${err}`) : null,
    ...rows.map(r => h('div', { className: 'psx-settings-row', key: r.key },
      h('div', { style: { minWidth: 0, flex: 1 } },
        h('div', { style: { fontSize: '13px', fontWeight: 500 } }, r.title),
        h('div', { className: 'psx-desc' }, r.desc)),
      h('label', { className: 'psx-switch' },
        h('input', {
          type: 'checkbox',
          role: 'switch',
          checked: Boolean(ui[r.key]),
          disabled: busyKey === r.key,
          'aria-label': r.title,
          onChange: () => { void toggleKey(r.key); },
        }),
        h('span', { className: 'psx-track' })))),
    h('div', { className: 'psx-settings-row', key: 'panelTheme' },
      h('div', { style: { minWidth: 0, flex: 1 } },
        h('div', { style: { fontSize: '13px', fontWeight: 500 } }, 'Тема оформления панели «Плагины проекта»'),
        h('div', { className: 'psx-desc' }, 'Автоматическая синхронизация с текущей темой DSH (светлой/тёмной) или фирменная тёмная палитра AI Plugin Manager.')),
      h('select', {
        className: 'psx-mode-select',
        value: ui.panelTheme || 'dsh',
        disabled: busyKey === 'panelTheme',
        'aria-label': 'Тема оформления панели',
        onChange: ev => { void setChoiceKey('panelTheme', ev.target.value); },
      },
        h('option', { value: 'dsh' }, 'Авто — тема DSH'),
        h('option', { value: 'native' }, 'Фирменная Dark'))),
    h('div', { className: 'psx-settings-row', key: 'panelView' },
      h('div', { style: { minWidth: 0, flex: 1 } },
        h('div', { style: { fontSize: '13px', fontWeight: 500 } }, 'Режим интерфейса панели'),
        h('div', { className: 'psx-desc' }, 'Единый расширенный интерфейс AI Plugin Manager (с открытием папок, перемещением, GitHub и редактором метаданных) или классический список.')),
      h('select', {
        className: 'psx-mode-select',
        value: ui.panelView || 'unified',
        disabled: busyKey === 'panelView',
        'aria-label': 'Режим интерфейса панели',
        onChange: ev => { void setChoiceKey('panelView', ev.target.value); },
      },
        h('option', { value: 'unified' }, 'Единый AI Plugin Manager'),
        h('option', { value: 'classic' }, 'Классический список DSH'))));
}

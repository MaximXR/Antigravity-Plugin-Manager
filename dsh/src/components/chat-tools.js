/**
 * On-demand Chat Tool & Prompt Context Inspector (`ChatToolsSection`)
 * for `@maximxr/dsh-project-sets`.
 *
 * Mounted ONLY when the user opens `ChatToolsModal` or selects the «Инструменты чата» tab
 * (ephemeral state -> GC on close/leave).
 * Zero ESM imports/exports (compiled into single factory scope by `build.mjs`).
 */
const TOOL_MODE_BADGES = {
  eager: { label: 'Полный (Eager) · request.tools', cls: 'psx-chip psx-chip-ok' },
  'eager-locked': { label: 'Полный · удержан до /compact', cls: 'psx-chip psx-chip-warn' },
  'hot-eager': { label: 'Горячий Eager · в хвосте до /compact', cls: 'psx-chip psx-chip-warn' },
  brief: { label: 'Кратко (Визитка) · в хвосте', cls: 'psx-chip psx-chip-ok' },
  lazy: { label: 'Lazy (Имена) · в хвосте', cls: 'psx-chip psx-chip-ok' },
  'held-disabled': { label: 'Выключен · удержан в кэше до /compact', cls: 'psx-chip psx-chip-off' },
  'legacy-deferred': { label: 'Ожидает /compact (нет call_mcp_tool)', cls: 'psx-chip psx-chip-warn' },
  dispatcher: { label: 'Диспетчер MCP · request.tools', cls: 'psx-chip' },
  'external-eager': { label: 'Внешний MCP · request.tools', cls: 'psx-chip psx-chip-warn' },
  builtin: { label: 'Штатный DSH · request.tools', cls: 'psx-chip' },
};

function classifyToolSectionGroup(item) {
  if (item.mode === 'legacy-deferred' || item.placement === 'deferred') return 'mcp-deferred';
  if (item.mode === 'dispatcher' || item.placement === 'tail') return 'mcp-tail';
  if (item.origin === 'project-set' || item.origin === 'external-mcp') return 'mcp-direct';
  return 'builtin-dsh';
}

const TOOL_SECTION_META = {
  'mcp-direct': {
    id: 'mcp-direct',
    title: 'MCP — Напрямую в request.tools (полный Eager, без call_mcp_tool)',
    desc: 'Полная JSON-схема загружена напрямую в верхний блок request.tools. Модель вызывает их нативно — к call_mcp_tool отношения не имеют.',
    accent: 'psx-group-accent-direct',
    isMcp: true,
  },
  'mcp-tail': {
    id: 'mcp-tail',
    title: 'MCP — Через диспетчер call_mcp_tool (хвост <system-reminder>)',
    desc: 'Единый диспетчер call_mcp_tool стоит в request.tools, а описания инструментов ниже передаются в хвосте <system-reminder> — они вызываются через call_mcp_tool.',
    accent: 'psx-group-accent-tail',
    isMcp: true,
  },
  'mcp-deferred': {
    id: 'mcp-deferred',
    title: 'MCP — Отложены до /compact (в старом чате ещё нет call_mcp_tool)',
    desc: 'Этот чат начался без call_mcp_tool, поэтому диспетчер не добавляется автоматически (иначе сбросится кэш). Инструменты включатся после /compact или по кнопке «Пересобрать кэш ⚠️».',
    accent: 'psx-group-accent-deferred',
    isMcp: true,
  },
  'builtin-dsh': {
    id: 'builtin-dsh',
    title: 'Штатные инструменты DSH (встроенные — НЕ MCP и без call_mcp_tool)',
    desc: 'Встроенные инструменты самого DeepSeek Harness в request.tools — к MCP-серверам и call_mcp_tool отношения не имеют.',
    accent: 'psx-group-accent-builtin',
    isMcp: false,
  },
};

const ORDERED_SECTION_KEYS = ['mcp-direct', 'mcp-tail', 'mcp-deferred', 'builtin-dsh'];

const ToolSectionHeader = memo(function ToolSectionHeader({ meta, count, tokens, bytes }) {
  return h('div', { className: 'psx-group-head' },
    h('div', { className: 'psx-group-top' },
      h('div', { className: 'psx-group-title-row' },
        meta.isMcp ? createMcpIconSvg('psx-menu-icon', 16) : null,
        h('span', { className: 'psx-group-title' }, meta.title)),
      h('span', { className: 'psx-group-meta' }, `${count} инстр. · ~${tokens} ток. (${formatBytesCompact(bytes)})`)),
    h('div', { className: 'psx-group-desc' }, meta.desc));
});

const ChatToolItemRow = memo(function ChatToolItemRow({ item }) {
  const [open, setOpen] = useState(false);
  const badge = TOOL_MODE_BADGES[item.mode] ?? { label: item.mode, cls: 'psx-chip' };
  const savedNote = (item.savedTokens ?? 0) > 0 ? ` · экономия −${item.savedTokens} ток.` : '';

  return h('div', { className: `psx-tool-row${item.mode === 'dispatcher' ? ' psx-tool-dispatcher' : ''}` },
    h('div', { className: 'psx-tool-head' },
      h('div', { className: 'psx-tool-main' },
        h('span', { className: 'psx-tool-name' }, item.name),
        h('span', { className: badge.cls }, badge.label),
        h('span', { className: 'psx-note' }, item.sourceLabel)),
      h('div', { className: 'psx-tool-right' },
        h('span', { className: 'psx-tool-metrics' },
          `~${item.tokens ?? 0} ток. (${formatBytesCompact(item.bytes)})${savedNote}`),
        h('button', {
          type: 'button',
          className: 'psx-btn psx-btn-xs psx-btn-preview',
          onClick: () => setOpen(v => !v),
        }, open ? '▾ Скрыть вид AI' : '▸ Как видит AI'))),
    open ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
      h('div', { className: 'psx-note' },
        item.placement === 'tail'
          ? 'Строка, передаваемая в хвосте <system-reminder>:'
          : 'JSON-декларация в верхнем блоке request.tools:'),
      h('pre', { className: 'psx-pre' }, item.preview || ''),
      item.fullSchemaPreview
        ? h('div', { className: 'psx-note' }, 'Полная схема при вызове call_mcp_tool(inspect_only: true):')
        : null,
      item.fullSchemaPreview
        ? h('pre', { className: 'psx-pre' }, item.fullSchemaPreview)
        : null) : null);
});

function ChatToolsSection({
  ctx,
  projectPath,
  liveSessions = [],
  activeSessionId,
  initialTitle = '',
  inModal = false,
  searchQuery = '',
  busyRebuild,
  onRebuildCache,
  onError,
  onNotice,
}) {
  const [chosenSession, setChosenSession] = useState(activeSessionId || '');
  const [modalSearch, setModalSearch] = useState('');
  const [report, setReport] = useState(undefined);
  const [loading, setLoading] = useState(false);
  const [probing, setProbing] = useState(false);
  const [kindFilter, setKindFilter] = useState('all');
  const [tailExpanded, setTailExpanded] = useState(false);
  const [turnSeq, setTurnSeq] = useState(0);

  // Follow active chat unless manually chosen (or pinned by modal)
  useEffect(() => {
    if (inModal && activeSessionId) {
      setChosenSession(activeSessionId);
      return;
    }
    if (activeSessionId && (!chosenSession || !liveSessions.some(s => s.sessionId === chosenSession))) {
      setChosenSession(activeSessionId);
    } else if (!chosenSession && liveSessions.length > 0) {
      setChosenSession(liveSessions[0].sessionId);
    }
  }, [inModal, activeSessionId, liveSessions, chosenSession]);

  // Subscribe to uiSession.sessionStatus so when a model step completes (locking cache), view updates automatically (0% idle CPU)
  useEffect(() => {
    const statusStore = service(ctx, 'uiSession')?.sessionStatus;
    if (typeof statusStore?.subscribe !== 'function') return undefined;
    let wasRunning = false;
    const unsub = statusStore.subscribe(() => {
      try {
        const snap = statusStore.getSnapshot?.();
        const sid = chosenSession || activeSessionId;
        const entry = sid && snap instanceof Map ? snap.get(sid) : undefined;
        const running = Boolean(entry?.running);
        if (wasRunning && !running) {
          setTurnSeq(n => n + 1);
        }
        wasRunning = running;
      } catch {}
    });
    return () => { try { unsub?.(); } catch {} };
  }, [ctx, chosenSession, activeSessionId]);

  const loadReport = useCallback(async (probe = false, signal) => {
    if (probe) setProbing(true);
    else setLoading(true);
    try {
      const res = await readChatTools({
        sessionId: chosenSession || activeSessionId || '',
        project: projectPath || '',
        probe,
        signal,
      });
      if (!signal?.aborted) {
        setReport(res);
        UiStore.refreshActiveBadge(res?.sessionId || chosenSession || activeSessionId || '');
        if (probe) onNotice?.('Схемы MCP подключены и проверены.');
      }
    } catch (err) {
      if (!signal?.aborted && err?.name !== 'AbortError') {
        onError?.(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (probe) setProbing(false);
      else setLoading(false);
    }
  }, [chosenSession, activeSessionId, projectPath, onError, onNotice]);

  useEffect(() => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    void loadReport(false, ctrl?.signal);
    return () => ctrl?.abort();
  }, [loadReport, turnSeq]);

  const items = report?.items ?? [];
  const effectiveQuery = inModal ? modalSearch : searchQuery;
  const q = String(effectiveQuery ?? '').trim().toLowerCase();

  const filteredItems = useMemo(() => items.filter(it => {
    if (kindFilter === 'mcp' && it.origin !== 'project-set' && it.origin !== 'external-mcp' && it.origin !== 'router') return false;
    if (kindFilter === 'tail' && it.placement !== 'tail' && it.mode !== 'dispatcher') return false;
    if (kindFilter === 'builtin' && it.origin !== 'builtin') return false;
    if (kindFilter === 'held' && it.mode !== 'held-disabled' && it.mode !== 'eager-locked' && it.mode !== 'hot-eager' && it.mode !== 'legacy-deferred') return false;
    if (q) {
      return String(it.name ?? '').toLowerCase().includes(q)
        || String(it.sourceLabel ?? '').toLowerCase().includes(q)
        || String(it.serverName ?? '').toLowerCase().includes(q);
    }
    return true;
  }), [items, kindFilter, q]);

  const groupedSections = useMemo(() => {
    const buckets = { 'mcp-direct': [], 'mcp-tail': [], 'mcp-deferred': [], 'builtin-dsh': [] };
    for (const it of filteredItems) {
      const gk = classifyToolSectionGroup(it);
      buckets[gk].push(it);
    }
    // Inside `mcp-tail`, place `call_mcp_tool` dispatcher row right at the top of the group
    buckets['mcp-tail'].sort((a, b) => {
      if (a.mode === 'dispatcher' && b.mode !== 'dispatcher') return -1;
      if (b.mode === 'dispatcher' && a.mode !== 'dispatcher') return 1;
      return 0;
    });
    const out = [];
    for (const key of ORDERED_SECTION_KEYS) {
      const list = buckets[key];
      if (list.length === 0) continue;
      let tokens = 0;
      let bytes = 0;
      for (const item of list) {
        tokens += Number(item.tokens) || 0;
        bytes += Number(item.bytes) || 0;
      }
      out.push({ key, meta: TOOL_SECTION_META[key], list, tokens, bytes });
    }
    return out;
  }, [filteredItems]);

  const sum = report?.summary;
  const targetSessionId = report?.sessionId ?? chosenSession ?? '';
  const liveRowTitle = liveSessions.find(s => s.sessionId === targetSessionId)?.title ?? '';
  const resolvedChatTitle = sessionTitleOf(
    ctx,
    targetSessionId,
    report?.sessionTitle || liveRowTitle || initialTitle || '',
  );
  const projectLabel = projectPath
    ? (projectPath.split(/[\\/]/).filter(Boolean).pop() ?? projectPath)
    : '';
  const hasDeferred = (report?.deferredServers?.length ?? 0) > 0;
  const pendingCount = report?.pendingChangesCount ?? 0;
  const hasNarrowToolFilter = kindFilter !== 'all' || (inModal && modalSearch.trim().length > 0);

  const catBtn = (id, label) => h('button', {
    key: id,
    type: 'button',
    className: `psx-filter-btn ${kindFilter === id ? 'active' : ''}`,
    onClick: () => setKindFilter(id),
  }, label);

  return h('div', { className: 'psx-section' },
    h('div', { className: 'psx-card' },
      h('div', { className: 'psx-row', style: { alignItems: 'center', flexWrap: 'wrap' } },
        h('div', { className: 'psx-body' },
          h('div', { className: 'psx-title-row' },
            createMcpIconSvg('psx-menu-icon', 16),
            h('span', { className: 'psx-name' }, 'Состояние контекста и кэша'),
            report ? h('span', {
              className: `psx-pill ${report.cacheLocked ? 'psx-pill-on' : 'psx-pill-idle'}`,
              title: report.cacheLocked
                ? 'Чат уже отправлял запросы к модели: верхний блок request.tools и contents[0] заморожены ради 99% кэша Google. Новые плагины до /compact подключаются через хвост.'
                : 'До первого сообщения в чате (или сразу после /compact): все изменения применяются напрямую без расхода кэша.',
            }, h('span', { className: 'psx-dot' }), report.cacheLocked ? 'Кэш защищён (заморожен)' : 'Чистый старт (до 1-го шага)') : null),
          !inModal ? (
            report?.hasLiveSession || targetSessionId
              ? h('div', { className: 'psx-chat-identity' },
                  h('div', { className: 'psx-chat-title-line' },
                    h('span', { className: 'psx-chat-title' },
                      resolvedChatTitle || 'Новый чат (без названия)'),
                    targetSessionId ? h('span', {
                      className: 'psx-chat-uuid',
                      title: targetSessionId,
                    }, `#${shortSessionId(targetSessionId)}`) : null),
                  projectLabel ? h('div', { className: 'psx-chat-project', title: projectPath },
                    'Проект: ',
                    h('span', { className: 'psx-chat-project-name' }, projectLabel)) : null)
              : h('div', { className: 'psx-desc' },
                  'Открытых чатов в этом проекте сейчас нет — показан предварительный расчёт для нового чата.')
          ) : null),
        !inModal && liveSessions.length > 1 ? h('select', {
          className: 'psx-mode-select',
          value: chosenSession,
          'aria-label': 'Выбор открытого чата',
          title: 'Выберите открытый чат проекта для просмотра его инструментов',
          onChange: ev => setChosenSession(ev.target.value),
        }, ...liveSessions.map(s => h('option', {
          key: s.sessionId,
          value: s.sessionId,
        }, formatSessionOptionLabel(ctx, s.sessionId, s.title)))) : null,
        hasDeferred ? h('button', {
          type: 'button',
          className: 'psx-btn psx-btn-xs psx-btn-probe',
          disabled: probing || loading,
          title: 'Запустить отложенные MCP-серверы проекта, чтобы сразу увидеть их точные схемы и размер в токенах',
          onClick: () => { void loadReport(true); },
        }, probing ? 'Подключаю…' : '⚡ Проверить схемы MCP') : null,
        h('button', {
          type: 'button',
          className: 'psx-btn psx-btn-xs psx-btn-refresh-tools',
          disabled: loading || probing,
          onClick: () => { void loadReport(false); },
        }, loading ? 'Обновляю…' : '↻ Обновить срез'),
        report?.hasLiveSession ? h('button', {
          type: 'button',
          className: 'psx-btn psx-btn-xs psx-btn-rebuild',
          disabled: Boolean(busyRebuild) || pendingCount === 0,
          title: pendingCount === 0
            ? 'Все инструменты уже на своих местах — перестраивать нечего.'
            : 'Поставить отложенные схемы и call_mcp_tool на родные места прямо сейчас. '
              + 'ВНИМАНИЕ: на следующем сообщении в уже длинном чате это 1 раз пересчитает префикс-кэш Google (после /compact пересборка происходит бесплатно и автоматически).',
          onClick: () => onRebuildCache(targetSessionId),
        }, busyRebuild ? 'Пересобираю…' : '🔄 Пересобрать кэш ⚠️') : null),

      sum ? h('div', { className: 'psx-kpi-grid' },
        h('div', { className: 'psx-kpi-col' },
          h('span', { className: 'psx-kpi-label' }, '1. Верхний блок request.tools'),
          h('span', { className: 'psx-kpi-val' },
            `~${sum.requestTools.tokens} ток. · ${sum.requestTools.totalCount} инстр.`),
          h('span', { className: 'psx-kpi-sub' },
            `Штатных DSH: ${sum.requestTools.builtinCount} (~${sum.requestTools.builtinTokens} ток.) · MCP: ${sum.requestTools.mcpCount} (~${sum.requestTools.mcpTokens} ток.)`)),
        h('div', { className: 'psx-kpi-col' },
          h('span', { className: 'psx-kpi-label' }, '2. Хвост чата (<system-reminder>)'),
          h('span', { className: 'psx-kpi-val' },
            `~${sum.tailCatalog.tokens} ток. · ${sum.tailCatalog.toolCount} инстр.`),
          sum.savedTokensEstimate > 0
            ? h('span', { className: 'psx-kpi-saved' }, `Экономия контекста: ~${sum.savedTokensEstimate} ток.`)
            : h('span', { className: 'psx-kpi-sub' }, `${formatBytesCompact(sum.tailCatalog.bytes)} (0 лишних токенов на следующих шагах)`)),
        h('div', { className: 'psx-kpi-col' },
          h('span', { className: 'psx-kpi-label' }, '3. Правила и инструкции в contents[0]'),
          h('span', { className: 'psx-kpi-val' },
            `~${sum.systemPrompt.tokens} ток. · ${sum.systemPrompt.sectionCount} секц.`),
          h('span', { className: 'psx-kpi-sub' }, `${formatBytesCompact(sum.systemPrompt.bytes)} (от наборов проекта)`))) : null,

      pendingCount > 0 ? h('div', { className: 'psx-row' },
        h('div', { className: 'psx-body' },
          h('div', { className: 'psx-warn' },
            `Сейчас удержано ради кэша до /compact (${pendingCount}) — после /compact применится автоматически:`),
          ...(report?.pendingReasons ?? []).map((txt, i) => h('div', { className: 'psx-note', key: `pr-${i}` }, `• ${txt}`)))) : null,

      hasDeferred ? h('div', { className: 'psx-row' },
        h('div', { className: 'psx-note' },
          `Ещё не запускались (${report.deferredServers.length}): `
          + report.deferredServers.map(d => `${d.serverName} (${MCP_MODE_NAMES[d.effectiveMode] ?? d.effectiveMode})`).join(', ')
          + ' — нажмите «⚡ Проверить схемы MCP» выше, чтобы увидеть их инструменты до первого сообщения.')) : null,

      sum?.tailCatalog?.renderedText ? h('div', { className: 'psx-row', style: { flexDirection: 'column', gap: '8px' } },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px', flexWrap: 'wrap' } },
          h('span', { className: 'psx-note' },
            `Сводный блок <system-reminder> в хвосте диалога (~${sum.tailCatalog.tokens} ток., досылается 1 раз только при изменении):`),
          h('button', {
            type: 'button',
            className: 'psx-btn psx-btn-xs psx-btn-preview',
            onClick: () => setTailExpanded(v => !v),
          }, tailExpanded ? '▾ Скрыть блок' : '▸ Показать блок')),
        tailExpanded ? h('pre', { className: 'psx-pre', style: { width: '100%', boxSizing: 'border-box' } }, sum.tailCatalog.renderedText) : null) : null),

    h('div', { className: 'psx-card' },
      h('div', { className: 'psx-row', style: { alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' } },
        h('span', { className: 'psx-name' }, `Инструменты (${filteredItems.length} из ${items.length})`),
        h('div', { className: 'psx-filters', role: 'group', 'aria-label': 'Фильтр типа инструментов' },
          catBtn('all', 'Все'),
          catBtn('mcp', 'MCP'),
          catBtn('tail', 'В хвосте (Lazy/Кратко)'),
          catBtn('held', 'Отложенные до /compact'),
          catBtn('builtin', 'Штатные DSH')),
        inModal ? h('div', { className: 'psx-search-wrap', style: { maxWidth: '240px', marginLeft: 0 } },
          h('input', {
            className: 'psx-search-input',
            type: 'text',
            value: modalSearch,
            placeholder: 'Поиск инструмента…',
            'aria-label': 'Поиск инструмента чата',
            onChange: ev => setModalSearch(ev.target.value),
          }),
          h('button', {
            type: 'button',
            className: `psx-search-clear ${modalSearch ? 'visible' : ''}`,
            tabIndex: modalSearch ? 0 : -1,
            'aria-label': 'Очистить поиск',
            onClick: () => setModalSearch(''),
          }, '✕')) : null)),

    ...(groupedSections.length > 0
      ? groupedSections.flatMap((sec, secIdx) => {
          const prevIsMcp = secIdx > 0 && groupedSections[secIdx - 1].meta.isMcp;
          const showMcpBuiltinDivider = !sec.meta.isMcp && prevIsMcp;
          const nodesOut = [];
          if (showMcpBuiltinDivider) {
            nodesOut.push(
              h('div', { className: 'psx-zone-divider', key: `sep:${sec.key}` },
                h('span', { className: 'psx-zone-line', 'aria-hidden': 'true' }),
                h('span', { className: 'psx-zone-label' }, 'Ниже — встроенные инструменты DSH (не MCP и без call_mcp_tool)'),
                h('span', { className: 'psx-zone-line', 'aria-hidden': 'true' })),
            );
          }
          nodesOut.push(
            h('div', { className: `psx-card psx-group-card ${sec.meta.accent}`, key: `card:${sec.key}` },
              h(ToolSectionHeader, {
                meta: sec.meta,
                count: sec.list.length,
                tokens: sec.tokens,
                bytes: sec.bytes,
              }),
              ...sec.list.map(item => h(ChatToolItemRow, { key: `${item.placement}:${item.name}`, item }))),
          );
          return nodesOut;
        })
      : [h('div', { className: 'psx-card', key: 'empty-card' },
          h('div', { className: 'psx-empty', key: 'empty-tools' },
            h('span', null, loading ? 'Загружаю список инструментов…' : 'По выбранному фильтру инструментов нет.'),
            !loading && hasNarrowToolFilter && items.length > 0 ? h('button', {
              type: 'button',
              className: 'psx-btn psx-btn-xs',
              onClick: () => {
                setKindFilter('all');
                if (inModal) setModalSearch('');
              },
            }, `Показать все (${items.length})`) : null))]));
}

/**
 * Lazy Per-Chat Tools & MCP Inspector Modal (`shell.overlay`).
 * Closed state = `return null` (0 DOM nodes, 0 listeners, 0 network requests).
 */
function ChatToolsModal({ ctx }) {
  const target = UiStore.useModalTarget();
  if (!target) return null;
  return h(ChatToolsModalContent, { key: target.sessionId || target.projectPath || 'preview', ctx, target });
}

function ChatToolsModalContent({ ctx, target }) {
  const [busyRebuild, setBusyRebuild] = useState(false);
  const [modalError, setModalError] = useState('');
  const [modalNotice, setModalNotice] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);
  const pointerDownOnBackdropRef = useRef(false);

  const dismiss = useCallback(() => {
    if (busyRebuild) return;
    UiStore.closeModal();
  }, [busyRebuild]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onKeyDown = ev => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dismiss]);

  const handleRebuild = useCallback(async sessionId => {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      const ok = window.confirm(
        'Пересобрать нативные схемы инструментов прямо сейчас?\n\n'
        + '⚠️ В уже идущем длинном чате это 1 раз обнулит префикс-кэш Google на следующем сообщении.\n'
        + 'При команде /compact пересборка происходит автоматически и бесплатно.',
      );
      if (!ok) return;
    }
    setBusyRebuild(true);
    setModalError('');
    setModalNotice('');
    try {
      const payload = await rebuildMcpCache({
        ...(sessionId ? { sessionId } : {}),
        ...(target.projectPath ? { project: target.projectPath } : {}),
      });
      setModalNotice(`Кэш схем разблокирован и пересобран (обновлено чатов: ${payload.rebuiltCount ?? 0}).`);
      UiStore.refreshActiveBadge(sessionId || target.sessionId);
      setReloadSeq(n => n + 1);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyRebuild(false);
    }
  }, [target.projectPath, target.sessionId]);

  const liveTitle = sessionTitleOf(ctx, target.sessionId, target.displayTitle || '');
  const projectLabel = target.projectPath
    ? (target.projectPath.split(/[\\/]/).filter(Boolean).pop() ?? target.projectPath)
    : '';

  return h('div', {
    className: 'psx-modal-backdrop',
    onPointerDown: ev => {
      pointerDownOnBackdropRef.current = ev.target === ev.currentTarget;
    },
    onMouseDown: ev => {
      pointerDownOnBackdropRef.current = ev.target === ev.currentTarget;
    },
    onClick: ev => {
      const startedOnBackdrop = pointerDownOnBackdropRef.current;
      pointerDownOnBackdropRef.current = false;
      if (startedOnBackdrop && ev.target === ev.currentTarget) dismiss();
    },
  },
    h('div', {
      className: 'psx-modal-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Инструменты и MCP чата',
      onClick: ev => ev.stopPropagation(),
    },
      h('div', { className: 'psx-modal-head' },
        h('div', { className: 'psx-modal-head-main' },
          h('div', { className: 'psx-modal-kicker' },
            createMcpIconSvg('psx-menu-icon', 14),
            h('span', null, 'Инструменты и MCP чата')),
          h('div', { className: 'psx-modal-chat-row' },
            h('span', { className: 'psx-modal-chat-title' },
              liveTitle || (target.sessionId ? 'Новый чат (без названия)' : 'Предварительный расчёт для нового чата')),
            target.sessionId ? h('span', { className: 'psx-chat-uuid', title: target.sessionId },
              `#${shortSessionId(target.sessionId)}`) : null),
          projectLabel ? h('div', { className: 'psx-modal-project-line', title: target.projectPath },
            'Проект: ',
            h('span', { className: 'psx-chat-project-name' }, projectLabel)) : null),
        h('div', { className: 'psx-modal-head-actions' },
          h('button', {
            type: 'button',
            className: 'psx-btn psx-btn-xs',
            title: 'Открыть полную панель «Плагины проекта» для переключения наборов и режимов MCP',
            onClick: () => UiStore.openProjectSetsPanel(ctx, 'sets'),
          }, 'Плагины проекта ↗'),
          h('button', {
            type: 'button',
            className: 'psx-modal-close',
            'aria-label': 'Закрыть',
            title: 'Закрыть (Esc)',
            onClick: dismiss,
          }, '✕'))),
      h('div', { className: 'psx-modal-body' },
        modalError ? h('div', { className: 'psx-error' }, `⚠ ${modalError}`) : null,
        modalNotice ? h('div', { className: 'psx-ok' }, `✓ ${modalNotice}`) : null,
        h(ChatToolsSection, {
          key: `${target.sessionId || target.projectPath || 'preview'}:${reloadSeq}`,
          ctx,
          projectPath: target.projectPath,
          liveSessions: [],
          activeSessionId: target.sessionId || '',
          initialTitle: liveTitle,
          inModal: true,
          busyRebuild,
          onRebuildCache: handleRebuild,
          onError: msg => setModalError(msg),
          onNotice: msg => setModalNotice(msg),
        })),
      h('div', { className: 'psx-modal-foot' },
        h('button', {
          type: 'button',
          className: 'psx-btn',
          onClick: dismiss,
        }, 'Закрыть'))));
}

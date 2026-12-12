/**
 * Strictly Lazy ("Dead Plugin") UI Store for `@maximxr/dsh-project-sets`.
 *
 * Invariants (`plugin-optimization-principles.md` & `dsh-notes`):
 * - Holds ONLY `uiPrefs`, 1 single `activeBadge` for the currently viewed chat (never a map of all chats),
 *   and `modalTarget` (`null` when closed -> `ChatToolsModal` returns `null`).
 * - When `showLiveIndicators` is OFF: strictly ZERO network requests until user opens modal/panel.
 * - `localStorage` read ONCE at module init; key is deleted when all values match `DEFAULT_UI_PREFS`.
 */
const UiStore = (() => {
  function normalizeUiPrefs(raw, fallback = DEFAULT_UI_PREFS) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      showLiveIndicators: typeof src.showLiveIndicators === 'boolean' ? src.showLiveIndicators : fallback.showLiveIndicators,
      showHeaderButton: typeof src.showHeaderButton === 'boolean' ? src.showHeaderButton : fallback.showHeaderButton,
      showModelMenuOption: typeof src.showModelMenuOption === 'boolean' ? src.showModelMenuOption : fallback.showModelMenuOption,
      showSidebarMenuItem: typeof src.showSidebarMenuItem === 'boolean' ? src.showSidebarMenuItem : fallback.showSidebarMenuItem,
      autoRebuild24h: typeof src.autoRebuild24h === 'boolean' ? src.autoRebuild24h : fallback.autoRebuild24h,
      panelTheme: src.panelTheme === 'native' || src.panelTheme === 'dsh'
        ? src.panelTheme
        : (fallback.panelTheme === 'native' ? 'native' : 'dsh'),
      panelView: src.panelView === 'classic' || src.panelView === 'unified'
        ? src.panelView
        : (fallback.panelView === 'classic' ? 'classic' : 'unified'),
    };
  }

  function sameUiPrefs(a, b) {
    return a.showLiveIndicators === b.showLiveIndicators
      && a.showHeaderButton === b.showHeaderButton
      && a.showModelMenuOption === b.showModelMenuOption
      && a.showSidebarMenuItem === b.showSidebarMenuItem
      && a.autoRebuild24h === b.autoRebuild24h
      && a.panelTheme === b.panelTheme
      && a.panelView === b.panelView;
  }

  function sameBadge(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.sessionId === b.sessionId
      && a.hasLiveSession === b.hasLiveSession
      && a.status === b.status
      && a.activeSets === b.activeSets
      && a.activeMcpServers === b.activeMcpServers
      && a.pendingCount === b.pendingCount
      && a.errorCount === b.errorCount
      && a.legacyDeferredCount === b.legacyDeferredCount;
  }

  function readLocalUiPrefs() {
    try {
      if (typeof document === 'undefined' || typeof localStorage === 'undefined') return { ...DEFAULT_UI_PREFS };
      const raw = localStorage.getItem(UI_PREFS_LS_KEY);
      if (!raw) return { ...DEFAULT_UI_PREFS };
      return normalizeUiPrefs(JSON.parse(raw), DEFAULT_UI_PREFS);
    } catch {
      return { ...DEFAULT_UI_PREFS };
    }
  }

  function writeLocalUiPrefs(prefs) {
    try {
      if (typeof document === 'undefined' || typeof localStorage === 'undefined') return;
      const sparse = {};
      if (prefs.showLiveIndicators !== DEFAULT_UI_PREFS.showLiveIndicators) sparse.showLiveIndicators = prefs.showLiveIndicators;
      if (prefs.showHeaderButton !== DEFAULT_UI_PREFS.showHeaderButton) sparse.showHeaderButton = prefs.showHeaderButton;
      if (prefs.showModelMenuOption !== DEFAULT_UI_PREFS.showModelMenuOption) sparse.showModelMenuOption = prefs.showModelMenuOption;
      if (prefs.showSidebarMenuItem !== DEFAULT_UI_PREFS.showSidebarMenuItem) sparse.showSidebarMenuItem = prefs.showSidebarMenuItem;
      if (prefs.autoRebuild24h !== DEFAULT_UI_PREFS.autoRebuild24h) sparse.autoRebuild24h = prefs.autoRebuild24h;
      if (prefs.panelTheme !== DEFAULT_UI_PREFS.panelTheme) sparse.panelTheme = prefs.panelTheme;
      if (prefs.panelView !== DEFAULT_UI_PREFS.panelView) sparse.panelView = prefs.panelView;
      if (Object.keys(sparse).length === 0) localStorage.removeItem(UI_PREFS_LS_KEY);
      else localStorage.setItem(UI_PREFS_LS_KEY, JSON.stringify(sparse));
    } catch {}
  }

  let uiPrefs = readLocalUiPrefs();
  let activeBadge = null;
  let badgeInFlightSid = '';
  let badgeInFlight = null;
  let modalTarget = null;
  let pendingPanelTab = '';
  const uiListeners = new Set();
  const badgeListeners = new Set();
  const modalListeners = new Set();

  function emit(listeners) {
    for (const fn of listeners) {
      try { fn(); } catch {}
    }
  }

  function setActiveBadge(next) {
    if (sameBadge(activeBadge, next)) return;
    activeBadge = next;
    emit(badgeListeners);
  }

  function applyUiPrefs(raw) {
    const next = normalizeUiPrefs(raw, uiPrefs);
    if (sameUiPrefs(uiPrefs, next)) return uiPrefs;
    const prevIndicators = uiPrefs.showLiveIndicators;
    uiPrefs = next;
    writeLocalUiPrefs(uiPrefs);
    if (prevIndicators && !uiPrefs.showLiveIndicators) {
      setActiveBadge(null);
    }
    emit(uiListeners);
    return uiPrefs;
  }

  function syncFromStorage() {
    const next = readLocalUiPrefs();
    if (!sameUiPrefs(uiPrefs, next)) {
      const prevIndicators = uiPrefs.showLiveIndicators;
      uiPrefs = next;
      if (prevIndicators && !uiPrefs.showLiveIndicators) {
        setActiveBadge(null);
      }
      emit(uiListeners);
    }
  }

  async function fetchSessionBadge(sessionId, force = false) {
    const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!sid || !uiPrefs.showLiveIndicators) return null;
    if (!force && activeBadge && activeBadge.sessionId === sid) return activeBadge;
    if (!force && badgeInFlight && badgeInFlightSid === sid) return badgeInFlight;
    if (typeof fetch !== 'function') return null;

    badgeInFlightSid = sid;
    const req = (async () => {
      try {
        const data = await readChatBadge(sid);
        if (!data || !uiPrefs.showLiveIndicators) return null;
        const badge = {
          sessionId: data.sessionId || sid,
          hasLiveSession: Boolean(data.hasLiveSession),
          status: data.status === 'error' || data.status === 'pending' ? data.status : 'ok',
          activeSets: Number(data.activeSets) || 0,
          activeMcpServers: Number(data.activeMcpServers) || 0,
          pendingCount: Number(data.pendingCount) || 0,
          errorCount: Number(data.errorCount) || 0,
          legacyDeferredCount: Number(data.legacyDeferredCount) || 0,
        };
        setActiveBadge(badge);
        return badge;
      } catch {
        return null;
      } finally {
        if (badgeInFlight === req) {
          badgeInFlight = null;
          badgeInFlightSid = '';
        }
      }
    })();
    badgeInFlight = req;
    return req;
  }

  function refreshActiveBadge(sidHint = '') {
    if (!uiPrefs.showLiveIndicators) return;
    const sid = (typeof sidHint === 'string' && sidHint.trim()) || activeBadge?.sessionId || '';
    if (sid) void fetchSessionBadge(sid, true);
  }

  async function saveUiPrefsPatch(patch) {
    const optimistic = normalizeUiPrefs(patch, uiPrefs);
    applyUiPrefs(optimistic);
    const payload = await writeUiPrefsRequest(optimistic);
    if (payload?.ui) applyUiPrefs({ ...payload.ui, panelTheme: payload.ui.panelTheme || 'dsh', panelView: payload.ui.panelView || 'unified' });
    return payload;
  }

  function openModal(ctx, sessionId, displayTitle = '', projectPathHint = '') {
    const sid = String(sessionId ?? '').trim() || currentSessionId(ctx) || '';
    const projectPath = projectPathHint || projectPathForSession(ctx, sid) || currentProjectPath(ctx) || '';
    if (!sid && !projectPath) return;
    const resolvedTitle = sid ? (displayTitle || sessionTitleOf(ctx, sid, '')) : (displayTitle || '');
    modalTarget = { sessionId: sid, displayTitle: resolvedTitle, projectPath };
    emit(modalListeners);
  }

  function closeModal() {
    if (modalTarget === null) return;
    modalTarget = null;
    emit(modalListeners);
  }

  function openProjectSetsPanel(ctx, initialTab = '') {
    closeModal();
    if (initialTab) pendingPanelTab = initialTab;
    try {
      const layout = service(ctx, 'layout');
      if (typeof layout?.selectPanel === 'function') {
        layout.selectPanel(PANEL_ID);
      }
    } catch {}
  }

  function consumePendingPanelTab() {
    const tab = pendingPanelTab;
    pendingPanelTab = '';
    return tab;
  }

  function useStoreSlice(getSnap, listeners) {
    if (typeof React.useSyncExternalStore === 'function') {
      return React.useSyncExternalStore(
        cb => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
        getSnap,
        getSnap,
      );
    }
    const [val, setVal] = useState(getSnap());
    useEffect(() => {
      const fn = () => setVal(getSnap());
      listeners.add(fn);
      return () => listeners.delete(fn);
    }, []);
    return val;
  }

  return {
    getUi: () => uiPrefs,
    getActiveBadge: () => activeBadge,
    applyUiPrefs,
    syncFromStorage,
    fetchSessionBadge,
    refreshActiveBadge,
    saveUiPrefsPatch,
    openModal,
    closeModal,
    openProjectSetsPanel,
    consumePendingPanelTab,
    useUiPrefs: () => useStoreSlice(() => uiPrefs, uiListeners),
    useActiveBadge: () => useStoreSlice(() => activeBadge, badgeListeners),
    useModalTarget: () => useStoreSlice(() => modalTarget, modalListeners),
    reset() {
      activeBadge = null;
      badgeInFlight = null;
      badgeInFlightSid = '';
      modalTarget = null;
      pendingPanelTab = '';
      uiListeners.clear();
      badgeListeners.clear();
      modalListeners.clear();
    },
  };
})();

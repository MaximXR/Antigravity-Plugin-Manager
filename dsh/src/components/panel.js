/**
 * Main `ProjectsPanel` page component for `@maximxr/dsh-project-sets`.
 *
 * Supports:
 * 1. `UnifiedWebviewPanel` (default in browser): mounts the full-featured shared `webview/` UI
 *    of Antigravity Plugin Manager inside DSH's `main` slot (`<iframe srcDoc>` + RPC bridge),
 *    with live DSH CSS token theme syncing (`Авто — тема DSH` <-> `Фирменная Dark`),
 *    `ChatToolsModal`, `CreateMcpModal`, OS Explorer/file openers, and active chat auto-follow.
 * 2. `ClassicProjectsPanel`: compact native React list view (also used in Node SSR tests).
 */
const CUSTOM_FOLDERS_LS_KEY = 'dsh.project-sets.custom-folders';

function readStoredCustomFolders() {
  try {
    if (typeof document === 'undefined' || typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_FOLDERS_LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

function writeStoredCustomFolders(list) {
  try {
    if (typeof document === 'undefined' || typeof localStorage === 'undefined') return;
    const clean = Array.isArray(list) ? list.filter(x => typeof x === 'string' && x.trim()) : [];
    if (clean.length === 0) localStorage.removeItem(CUSTOM_FOLDERS_LS_KEY);
    else localStorage.setItem(CUSTOM_FOLDERS_LS_KEY, JSON.stringify(clean));
  } catch {}
}

function detectDshThemePayload(themeMode) {
  const mode = themeMode === 'native' ? 'native' : 'dsh';
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return { __apmDshThemeSync: true, theme: mode, isLight: false, vars: {} };
  }
  const rootEl = document.documentElement;
  const cs = getComputedStyle(rootEl);
  const bodyCs = document.body ? getComputedStyle(document.body) : cs;

  const pick = prop => (cs.getPropertyValue(prop) || bodyCs.getPropertyValue(prop) || '').trim();
  const bgBase = pick('--dsw-alias-bg-base') || bodyCs.backgroundColor || '';
  const vars = {
    '--dsh-bg-base': bgBase,
    '--dsh-bg-layer-1': pick('--dsw-alias-bg-layer-1'),
    '--dsh-bg-layer-2': pick('--dsw-alias-bg-layer-2'),
    '--dsh-border-l1': pick('--dsw-alias-border-l1'),
    '--dsh-border-l2': pick('--dsw-alias-border-l2'),
    '--dsh-label-primary': pick('--dsw-alias-label-primary'),
    '--dsh-label-secondary': pick('--dsw-alias-label-secondary'),
    '--dsh-brand-primary': pick('--dsw-alias-brand-primary'),
  };

  let isLight = false;
  const dataTheme = String(rootEl.getAttribute('data-theme') || rootEl.getAttribute('data-color-mode') || '').toLowerCase();
  if (dataTheme.includes('light')) {
    isLight = true;
  } else if (dataTheme.includes('dark')) {
    isLight = false;
  } else {
    const sampleColor = bodyCs.backgroundColor || cs.backgroundColor || bgBase;
    if (sampleColor.startsWith('#')) {
      const hex = sampleColor.slice(1).trim();
      const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex;
      if (full.length >= 6) {
        const r = Number.parseInt(full.slice(0, 2), 16);
        const g = Number.parseInt(full.slice(2, 4), 16);
        const b = Number.parseInt(full.slice(4, 6), 16);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
          isLight = (0.299 * r + 0.587 * g + 0.114 * b) > 150;
        }
      }
    } else {
      const nums = sampleColor.match(/\d+(?:\.\d+)?/g);
      if (nums && nums.length >= 3) {
        const r = Number(nums[0]);
        const g = Number(nums[1]);
        const b = Number(nums[2]);
        const a = nums.length >= 4 ? Number(nums[3]) : 1;
        if (a > 0.1) {
          isLight = (0.299 * r + 0.587 * g + 0.114 * b) > 150;
        }
      }
    }
  }

  return { __apmDshThemeSync: true, theme: mode, isLight, vars };
}

function UnifiedWebviewPanel(props) {
  const ctx = props.ctx ?? props.host?.ctx;
  const ui = UiStore.useUiPrefs();
  const iframeRef = useRef(null);
  const [bundleHtml, setBundleHtml] = useState('');
  const [bundleErr, setBundleErr] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createMeta, setCreateMeta] = useState({ storeDirs: [], projectPath: '', defaultMcpMode: 'brief' });
  const [toastMsg, setToastMsg] = useState('');

  const bundleLangRef = useRef(activeLangOf(ctx));
  const customFoldersRef = useRef(readStoredCustomFolders());
  const selectedProjectIdRef = useRef(undefined);
  const userPickedProjectRef = useRef(false);
  const activeProjectPathRef = useRef('');
  const liveSessionIdRef = useRef('');
  const storeDirsRef = useRef([]);
  const defaultMcpModeRef = useRef('brief');
  const iframeReadyRef = useRef(false);

  const syncThemeToIframe = useCallback(themeOverride => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      const mode = themeOverride || UiStore.getUi().panelTheme || 'dsh';
      win.postMessage(detectDshThemePayload(mode), '*');
    } catch {}
  }, []);

  const loadBundle = useCallback(async (wantedLang, wantedTheme, signal) => {
    setBundleErr('');
    try {
      const res = await readWebviewBundle({
        lang: wantedLang || activeLangOf(ctx),
        theme: wantedTheme || UiStore.getUi().panelTheme || 'dsh',
        signal,
      });
      if (signal?.aborted) return;
      bundleLangRef.current = res.lang || wantedLang || 'ru';
      if (res.panelTheme) {
        UiStore.applyUiPrefs({ panelTheme: res.panelTheme });
      }
      iframeReadyRef.current = false;
      setBundleHtml(res.html || '');
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') return;
      setBundleErr(err instanceof Error ? err.message : String(err));
    }
  }, [ctx]);

  useEffect(() => {
    UiStore.consumePendingPanelTab();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    void loadBundle(activeLangOf(ctx), UiStore.getUi().panelTheme, ctrl?.signal);
    return () => ctrl?.abort();
  }, [ctx, loadBundle]);

  // Keep iframe theme synced whenever `ui.panelTheme` or DSH host root theme attributes change
  useEffect(() => {
    syncThemeToIframe(ui.panelTheme);
  }, [ui.panelTheme, syncThemeToIframe]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return undefined;
    const obs = new MutationObserver(() => syncThemeToIframe());
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode'],
    });
    let mql = null;
    const onMedia = () => syncThemeToIframe();
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        mql = window.matchMedia('(prefers-color-scheme: light)');
        mql.addEventListener?.('change', onMedia);
      } catch {}
    }
    return () => {
      obs.disconnect();
      try { mql?.removeEventListener?.('change', onMedia); } catch {}
    };
  }, [syncThemeToIframe]);

  const dispatchRpc = useCallback(async message => {
    const res = await sendWebviewRpc({
      message,
      lang: bundleLangRef.current,
      clientWorkspaces: allClientWorkspacePaths(ctx),
      customFolders: customFoldersRef.current,
      selectedProjectId: selectedProjectIdRef.current,
      activeProjectPath: currentProjectPath(ctx) || activeProjectPathRef.current || '',
      activeSessionId: currentSessionId(ctx) || '',
    });

    if (res?.addedCustomFolder) {
      const next = [...customFoldersRef.current];
      if (!next.some(p => samePath(p, res.addedCustomFolder))) {
        next.push(res.addedCustomFolder);
        customFoldersRef.current = next;
        writeStoredCustomFolders(next);
      }
    }
    if (res?.removedCustomFolder) {
      const next = customFoldersRef.current.filter(p => !samePath(p, res.removedCustomFolder));
      customFoldersRef.current = next;
      writeStoredCustomFolders(next);
    }
    if (res?.selectedProjectId !== undefined) {
      selectedProjectIdRef.current = res.selectedProjectId;
    }

    const win = iframeRef.current?.contentWindow;
    for (const evPayload of res?.events ?? []) {
      if (evPayload?.command === 'init') {
        iframeReadyRef.current = true;
        selectedProjectIdRef.current = evPayload.activeProjectId ?? '';
        activeProjectPathRef.current = evPayload.workspaceFolders?.[0]?.fsPath || '';
        liveSessionIdRef.current = evPayload.dshLiveSession?.sessionId || '';
        storeDirsRef.current = (evPayload.connectedFolders?.globalPlugins || [])
          .map(f => f?.path)
          .filter(Boolean);
        defaultMcpModeRef.current = evPayload.dshDefaultMcpMode || 'brief';
      }
      try {
        win?.postMessage({ __apmDshFromHost: true, payload: evPayload }, '*');
      } catch {}
    }

    const activeSid = currentSessionId(ctx) || liveSessionIdRef.current || '';
    if (activeSid && message?.command !== 'init' && message?.command !== 'ready') {
      UiStore.refreshActiveBadge(activeSid);
    }
    return res;
  }, [ctx]);

  // Listen for RPC messages from the sandboxed Unified Webview iframe (`ev.source` verified!)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;

    const onMessage = ev => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data;
      if (!data || data.__apmDshRpc !== true || !data.payload || typeof data.payload !== 'object') return;
      const msg = data.payload;
      const cmd = String(msg.command || '');

      if (cmd === 'dshOpenChatTools') {
        const sid = currentSessionId(ctx) || liveSessionIdRef.current || '';
        const proj = activeProjectPathRef.current || currentProjectPath(ctx) || '';
        UiStore.openModal(ctx, sid, '', proj);
        return;
      }

      if (cmd === 'dshOpenCreateMcpModal') {
        const proj = activeProjectPathRef.current || currentProjectPath(ctx) || '';
        setCreateMeta({
          storeDirs: storeDirsRef.current,
          projectPath: proj,
          defaultMcpMode: defaultMcpModeRef.current,
        });
        setCreateOpen(true);
        void readState()
          .then(snap => {
            const dirs = (snap?.sources ?? []).filter(r => r.kind === 'store').map(r => r.path);
            storeDirsRef.current = dirs;
            defaultMcpModeRef.current = snap?.global?.defaultMcpMode ?? 'brief';
            setCreateMeta(prev => ({
              ...prev,
              storeDirs: dirs,
              defaultMcpMode: defaultMcpModeRef.current,
            }));
          })
          .catch(() => {});
        return;
      }

      if (cmd === 'dshTogglePanelTheme') {
        const nextTheme = msg.theme === 'native' ? 'native' : 'dsh';
        syncThemeToIframe(nextTheme);
        void UiStore.saveUiPrefsPatch({ panelTheme: nextTheme }).catch(() => {});
        return;
      }

      if (cmd === 'changeLanguage') {
        const nextLang = msg.language === 'en' ? 'en' : 'ru';
        void loadBundle(nextLang, UiStore.getUi().panelTheme);
        return;
      }

      if (cmd === 'switchAntigravityProject') {
        userPickedProjectRef.current = Boolean(msg.projectId);
        selectedProjectIdRef.current = msg.projectId ?? '';
      } else if (cmd === 'chooseCustomWorkspaceFolder') {
        userPickedProjectRef.current = true;
      } else if (cmd === 'removeCustomWorkspaceFolder' || cmd === 'removeCustomFolder') {
        userPickedProjectRef.current = false;
      }

      void dispatchRpc(msg).catch(err => {
        try {
          iframeRef.current?.contentWindow?.postMessage({
            __apmDshFromHost: true,
            payload: { command: 'error', message: err instanceof Error ? err.message : String(err) },
          }, '*');
        } catch {}
      });
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [ctx, dispatchRpc, loadBundle, syncThemeToIframe]);

  // Auto-follow active chat / workspace switches in DSH unless the user explicitly picked a project
  useEffect(() => {
    let prevSession = currentSessionId(ctx);
    let prevProject = currentProjectPath(ctx);
    let prevWorkspaces = workspacePathsKey(ctx);
    const follow = () => {
      const nextSession = currentSessionId(ctx);
      const nextProject = currentProjectPath(ctx);
      const nextWorkspaces = workspacePathsKey(ctx);
      if (nextSession === prevSession && nextProject === prevProject && nextWorkspaces === prevWorkspaces) return;
      prevSession = nextSession;
      prevProject = nextProject;
      prevWorkspaces = nextWorkspaces;
      if (!iframeReadyRef.current) return;
      if (!userPickedProjectRef.current && nextProject) {
        selectedProjectIdRef.current = undefined;
      }
      void dispatchRpc({ command: 'init' }).catch(() => {});
    };
    const cleanups = [];
    for (const name of ['sessions', 'workspaces']) {
      try {
        const target = service(ctx, name);
        if (typeof target?.list?.subscribe === 'function') cleanups.push(target.list.subscribe(follow));
      } catch {}
    }
    return () => {
      for (const dispose of cleanups) {
        try { dispose(); } catch {}
      }
    };
  }, [ctx, dispatchRpc]);

  if (bundleErr) {
    return h('div', { className: 'psx-unified-host' },
      h('div', { className: 'psx-unified-loading', style: { flexDirection: 'column', gap: '12px' } },
        h('div', { className: 'psx-error' }, `⚠ Не удалось загрузить интерфейс панели: ${bundleErr}`),
        h('div', { style: { display: 'flex', gap: '8px' } },
          h('button', {
            type: 'button',
            className: 'psx-btn',
            onClick: () => { void loadBundle(bundleLangRef.current, ui.panelTheme); },
          }, '↻ Повторить'),
          h('button', {
            type: 'button',
            className: 'psx-btn',
            onClick: () => { void UiStore.saveUiPrefsPatch({ panelView: 'classic' }); },
          }, 'Открыть классический вид'))));
  }

  return h('div', { className: 'psx-unified-host' },
    bundleHtml
      ? h('iframe', {
          ref: iframeRef,
          className: 'psx-unified-iframe',
          title: panelTitleOf(ctx),
          srcDoc: bundleHtml,
          onLoad: () => syncThemeToIframe(),
        })
      : h('div', { className: 'psx-unified-loading' }, 'Загружаю панель управления контекстом…'),
    h(CreateMcpModal, {
      open: createOpen,
      storeDirs: createMeta.storeDirs,
      projectPath: createMeta.projectPath,
      defaultMcpMode: createMeta.defaultMcpMode,
      onCreated: payload => {
        setCreateOpen(false);
        const info = payload?.created;
        setToastMsg(info
          ? `Набор «${info.setId}» создан (${info.setDir}) и подключён.`
          : 'Новый MCP-набор создан и подключён.');
        void dispatchRpc({ command: 'init' }).catch(() => {});
      },
      onClose: () => setCreateOpen(false),
    }),
    toastMsg ? h('div', { className: 'psx-toast-layer', role: 'status', 'aria-live': 'polite' },
      h('div', { className: 'psx-ok psx-banner' },
        h('span', null, `✓ ${toastMsg}`),
        h('button', {
          className: 'psx-toast-close',
          type: 'button',
          'aria-label': 'Закрыть',
          onClick: () => setToastMsg(''),
        }, '✕'))) : null);
}

function ClassicProjectsPanel(props) {
  const ctx = props.ctx ?? props.host?.ctx;
  const host = props.host;
  const [data, setData] = useState(undefined);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fetched, setFetched] = useState('');
  const [tick, setTick] = useState(0);
  const [activeTab, setActiveTab] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [createOpen, setCreateOpen] = useState(false);
  const selectedRef = useRef('');
  const userPickedRef = useRef(false);

  const commitPayload = useCallback(payload => {
    setData(payload);
    if (payload?.global?.ui) UiStore.applyUiPrefs(payload.global.ui);
    UiStore.refreshActiveBadge(currentSessionId(ctx) || '');
    setError('');
    setFetched(formatSnapshotTime(ctx));
  }, [ctx]);

  useEffect(() => {
    const pendingTab = UiStore.consumePendingPanelTab();
    if (pendingTab) setActiveTab(pendingTab);
  }, []);

  const refresh = useCallback(async signal => {
    try {
      const payload = await readState(signal);
      if (signal?.aborted) return undefined;
      commitPayload(payload);
      return payload;
    } catch (reason) {
      if (signal?.aborted || reason?.name === 'AbortError') return undefined;
      setError(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    }
  }, [commitPayload]);

  // Follow active Session (including switching chats inside the SAME project) and workspace list
  useEffect(() => {
    let prevSession = currentSessionId(ctx);
    let prevProject = currentProjectPath(ctx);
    let prevWorkspaces = workspacePathsKey(ctx);
    const follow = () => {
      const nextSession = currentSessionId(ctx);
      const nextProject = currentProjectPath(ctx);
      const nextWorkspaces = workspacePathsKey(ctx);
      if (nextSession === prevSession && nextProject === prevProject && nextWorkspaces === prevWorkspaces) return;
      prevSession = nextSession;
      prevProject = nextProject;
      prevWorkspaces = nextWorkspaces;
      setTick(value => value + 1);
    };
    const cleanups = [];
    for (const name of ['sessions', 'workspaces']) {
      try {
        const target = service(ctx, name);
        if (typeof target?.list?.subscribe === 'function') cleanups.push(target.list.subscribe(follow));
      } catch {}
    }
    return () => {
      for (const dispose of cleanups) {
        try { dispose(); } catch {}
      }
    };
  }, [ctx]);

  useEffect(() => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    void refresh(controller?.signal);
    return () => controller?.abort();
  }, [refresh, tick]);

  const rereadAndRemount = useCallback(async () => {
    setBusy('*');
    try {
      const payload = await rescan();
      commitPayload(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  // Adopt the on-screen project (junction- and session-aware) until the user picks one manually
  useEffect(() => {
    const projects = data?.projects ?? [];
    const activeSid = currentSessionId(ctx);
    const current = host?.currentProjectPath?.() || currentProjectPath(ctx);
    const matched = projects.find(item => projectMatches(item, current, activeSid));
    const matchCurrent = matched?.path ?? current;
    const selectedStillExists = selectedRef.current !== '' && projects.some(item => samePath(item.path, selectedRef.current));
    if (userPickedRef.current === true && selectedStillExists) return;
    const target = matchCurrent || (!selectedStillExists ? (projects[0]?.path ?? '') : selectedRef.current);
    if (target && target !== selectedRef.current) {
      selectedRef.current = target;
      setSelected(target);
    }
  }, [ctx, data, host, tick]);

  const project = useMemo(() => {
    if (!data) return undefined;
    const projects = data.projects ?? [];
    const activeSid = currentSessionId(ctx);
    return projects.find(item => projectMatches(item, selected, undefined))
      ?? projects.find(item => projectMatches(item, selectedRef.current, undefined))
      ?? (selected === '' && selectedRef.current === ''
        ? (projects.find(item => projectMatches(item, '', activeSid)) ?? projects[0])
        : undefined);
  }, [ctx, data, selected]);

  const live = useMemo(() => {
    if (!data?.live || !project?.path) return undefined;
    const candidates = data.live.filter(item => samePath(item.project, project.path));
    if (candidates.length === 0) return undefined;
    const activeSid = currentSessionId(ctx);
    if (activeSid) {
      const exact = candidates.find(item => item.sessionId === activeSid);
      if (exact) return exact;
    }
    return candidates.find(item => (item.sets ?? []).some(s => (s.mcp ?? []).some(m => m.status && m.status !== 'deferred')))
      ?? candidates[0];
  }, [ctx, data, project, tick]);

  const setProject = useCallback(async (id, value, kind) => {
    if (!project) return;
    setBusy(`${kind}:${id}`);
    try {
      const payload = await writeEnabled(project.path, id, value, kind, 'project');
      commitPayload(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [project, commitPayload]);

  const setGlobal = useCallback(async (id, value, kind) => {
    setBusy(`${kind}:${id}`);
    try {
      const payload = await writeEnabled(null, id, value, kind, 'global');
      commitPayload(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  const addSource = useCallback(async kind => {
    setBusy(`add:${kind}`);
    setNotice('');
    try {
      const path = await pickFolder();
      if (!path) {
        setError('Папка не выбрана: диалог закрыт без выбора.');
        return;
      }
      const payload = await writeSource('add', path, kind);
      commitPayload(payload);
      setNotice(describeSource(payload, kind, path));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  const removeSource = useCallback(async path => {
    setBusy(`remove:${path}`);
    setNotice('');
    try {
      const payload = await writeSource('remove', path);
      commitPayload(payload);
      setNotice(`Папка убрана из списка сканирования: ${path}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  const setFolderStatus = useCallback(async (path, value) => {
    setBusy(`folder:${path}`);
    setNotice('');
    try {
      const payload = await writeFolderStatus(path, value);
      commitPayload(payload);
      setNotice(`Папка ${path}: найденные плагины получат статус «${value === 'on' ? 'включён' : 'выключен'}». Уже найденные не тронуты.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  const setMarks = useCallback(async (name, patch) => {
    setBusy(`marks:${name}`);
    setNotice('');
    try {
      const payload = await writeMarks(name, patch);
      commitPayload(payload);
      const model = payload.marks?.modelInvocable === false ? 'выключена' : 'включена';
      const human = payload.marks?.userInvocable === false ? 'выключен' : 'включён';
      setNotice(`${name}: в файле теперь модель ${model}, /вызов ${human}${payload.changed ? '' : ' — правка не требовалась'}. ${payload.file ?? ''}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  const onSetProject = useCallback((id, value) => { void setProject(id, value, 'set'); }, [setProject]);
  const onSetGlobal = useCallback((id, value) => { void setGlobal(id, value, 'set'); }, [setGlobal]);
  const onSkillProject = useCallback((name, value) => { void setProject(name, value, 'skill'); }, [setProject]);
  const onSkillGlobal = useCallback((name, value) => { void setGlobal(name, value, 'skill'); }, [setGlobal]);
  const onSkillMarks = useCallback((name, patch) => { void setMarks(name, patch); }, [setMarks]);

  const onRestartMcp = useCallback(async (serverKey, serverLabel) => {
    setBusy(`mcp:${serverKey}`);
    setNotice('');
    try {
      const payload = await restartMcpServer(serverKey);
      commitPayload(payload);
      const failed = (payload.results ?? []).filter(item => !item.ok);
      if (failed.length > 0) {
        setError(failed.map(item => `${item.name}: ${item.error}`).join('; '));
      } else {
        setNotice(`MCP «${serverLabel || serverKey}» перезапущен (единый процесс).`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  const onMcpMode = useCallback(async (setId, scope, mode, writeFile = false) => {
    if (scope === 'project' && !project && !writeFile) return;
    setBusy(`mcpmode:${setId}`);
    setNotice('');
    try {
      const payload = await writeMcpModeRequest({
        scope,
        project: project?.path,
        setId,
        mode,
        ...(writeFile ? { writeFile: true } : {}),
      });
      commitPayload(payload);
      if (writeFile) {
        const fr = payload.fileResult;
        const modeLabel = MCP_MODE_NAMES[mode] ?? mode;
        setNotice(`${setId}: режим «${modeLabel}» записан в ${fr?.file ?? 'mcp_config.json'}${fr?.changed === false ? ' (файл уже был в этом состоянии)' : ''}.`);
      } else {
        const modeLabel = mode === 'auto' ? 'Авто (по конфигу)' : (MCP_MODE_NAMES[mode] ?? mode);
        setNotice(`${setId}: режим MCP (${scope === 'global' ? 'глобально' : 'для проекта'}) → «${modeLabel}». Активные чаты сохранили кэш.`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [project, commitPayload]);

  const onDefaultMcpMode = useCallback(async mode => {
    setBusy('mcpmode:*');
    setNotice('');
    try {
      const payload = await writeMcpModeRequest({ scope: 'default', mode });
      commitPayload(payload);
      setNotice(`Режим MCP по умолчанию (для плагинов без пометки в mcp_config.json): «${MCP_MODE_NAMES[mode] ?? mode}».`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [commitPayload]);

  const onRebuildCache = useCallback(async targetSessionId => {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      const ok = window.confirm(
        'Пересобрать нативные схемы инструментов прямо сейчас?\n\n'
        + '⚠️ В уже идущем длинном чате это 1 раз обнулит префикс-кэш Google на следующем сообщении (может потратить ~5–10% 5-часовой квоты на контексте 400k+).\n\n'
        + 'Если не к спеху — при команде /compact пересборка произойдёт автоматически и бесплатно.',
      );
      if (!ok) return;
    }
    setBusy('rebuild-cache');
    setNotice('');
    try {
      const payload = await rebuildMcpCache({
        ...(targetSessionId ? { sessionId: targetSessionId } : {}),
        ...(project?.path ? { project: project.path } : {}),
      });
      commitPayload(payload);
      setNotice(`Кэш схем инструментов разблокирован и пересобран (обновлено чатов: ${payload.rebuiltCount ?? 0}).`);
      setTick(v => v + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy('');
    }
  }, [project, commitPayload]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchesQuery = (...fields) => {
    if (!normalizedQuery) return true;
    return fields.some(val => typeof val === 'string' && val.toLowerCase().includes(normalizedQuery));
  };
  const matchesStatus = (effective, hasProblem) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'active') return effective === true && !hasProblem;
    if (statusFilter === 'inactive') return effective !== true && !hasProblem;
    if (statusFilter === 'issues') return Boolean(hasProblem);
    return true;
  };

  const allSets = data?.sets ?? [];
  const allSkills = data?.skills ?? [];
  const allSources = data?.sources ?? [];
  const poolRows = data?.mcpPool ?? [];

  const filteredSets = useMemo(() => {
    if (!project) return allSets;
    return allSets.filter(entry => {
      const view = project.setView?.[entry.id.toLowerCase()];
      const liveSet = live?.sets?.find(item => item.id.toLowerCase() === entry.id.toLowerCase());
      const { hasFilterIssue } = evaluateSetHealth(entry, liveSet);
      return matchesStatus(view?.effective, hasFilterIssue)
        && matchesQuery(entry.id, entry.title, entry.description, entry.path, ...(entry.servers ?? []));
    });
  }, [allSets, project, live, statusFilter, normalizedQuery]);

  const filteredSkills = useMemo(() => {
    if (!project) return allSkills;
    return allSkills.filter(row => {
      const view = project.skillView?.[row.name.toLowerCase()];
      const reach = channelVerdict(row);
      const hasProblem = row.problem !== undefined || reach.channels === 0;
      return matchesStatus(view?.effective, hasProblem)
        && matchesQuery(row.name, row.description, row.file, row.root);
    });
  }, [allSkills, project, statusFilter, normalizedQuery]);

  const resetFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setActiveTab('all');
  }, []);

  const hasNarrowFilter = normalizedQuery.length > 0 || statusFilter !== 'all';

  const tabBtn = (id, label, count) => h('button', {
    key: id,
    type: 'button',
    role: 'tab',
    'aria-selected': activeTab === id,
    className: `psx-tab ${activeTab === id ? 'active' : ''}`,
    onClick: () => setActiveTab(id),
  }, label, count !== undefined ? h('span', { className: 'psx-tab-count' }, `(${count})`) : null);

  const filterBtn = (id, label) => h('button', {
    key: id,
    type: 'button',
    className: `psx-filter-btn ${statusFilter === id ? 'active' : ''}`,
    onClick: () => setStatusFilter(id),
  }, label);

  const head = h('div', { className: 'psx-head' },
    h('div', { className: 'psx-head-row' },
      h('div', { className: 'psx-head-main' },
        h('h2', { className: 'psx-title' }, 'Плагины проекта'),
        h('div', { className: 'psx-sub' }, 'Правила, скиллы и общие MCP-серверы подключаются только чатам выбранного проекта.')),
      h('div', { className: 'psx-head-actions' },
        typeof document !== 'undefined' ? h('button', {
          className: 'psx-btn psx-btn-xs',
          type: 'button',
          title: 'Переключить на расширенный единый интерфейс AI Plugin Manager',
          onClick: () => { void UiStore.saveUiPrefsPatch({ panelView: 'unified' }); },
        }, '✨ Единый UI') : null,
        h('select', {
          className: 'psx-select',
          value: project?.path ?? selected,
          'aria-label': 'Проект',
          title: 'Проект, для которого показаны переключатели',
          onChange: event => {
            userPickedRef.current = Boolean(event.target.value);
            selectedRef.current = event.target.value;
            setSelected(event.target.value);
          },
        },
          h('option', { value: '' }, '— выберите проект —'),
          ...(data?.projects ?? []).map(item => h('option', { key: item.path, value: item.path }, `${item.title} — ${item.path}`))),
        h('button', {
          className: 'psx-btn psx-btn-rescan',
          type: 'button',
          disabled: busy === '*',
          title: 'Перечитать папки хранилищ — появятся новые плагины и правки навыков, сделанные в IDE. '
            + 'Затем заново подключаются наборы (MCP-серверы, правила, навыки) — во всех открытых чатах, не только в этом проекте.',
          onClick: () => { void rereadAndRemount(); },
        }, busy === '*' ? 'Перечитываю…' : 'Перечитать и переподключить'))),
    data ? h('div', { className: 'psx-nav-bar' },
      h('div', { className: 'psx-tabs', role: 'tablist' },
        tabBtn('all', 'Все', allSets.length + allSkills.length),
        tabBtn('sets', 'Наборы', allSets.length),
        tabBtn('skills', 'Навыки', allSkills.length),
        tabBtn('sources', 'Хранилища и MCP', allSources.length + poolRows.length),
        tabBtn('chat-tools', 'Инструменты чата', (live?.pendingChangesCount ?? 0) > 0 ? `⚡${live.pendingChangesCount}` : undefined)),
      h('span', { className: 'psx-nav-divider', 'aria-hidden': true }),
      activeTab !== 'chat-tools' ? h('div', { className: 'psx-filters', role: 'group', 'aria-label': 'Фильтр состояния' },
        filterBtn('all', 'Все'),
        filterBtn('active', 'Активные'),
        filterBtn('inactive', 'Выключенные'),
        filterBtn('issues', 'Проблемы')) : null,
      h('div', { className: 'psx-search-wrap' },
        h('input', {
          className: 'psx-search-input',
          type: 'text',
          value: searchQuery,
          placeholder: activeTab === 'chat-tools' ? 'Поиск инструмента или MCP…' : 'Поиск по имени или пути…',
          'aria-label': 'Поиск плагинов и навыков',
          onChange: event => setSearchQuery(event.target.value),
        }),
        h('button', {
          type: 'button',
          className: `psx-search-clear ${searchQuery ? 'visible' : ''}`,
          tabIndex: searchQuery ? 0 : -1,
          'aria-label': 'Очистить поиск',
          title: 'Очистить поиск',
          onClick: () => setSearchQuery(''),
        }, '✕'))) : null);

  const showSources = activeTab === 'all' || activeTab === 'sources';
  const showSets = activeTab === 'all' || activeTab === 'sets';
  const showLive = activeTab === 'all' || activeTab === 'sources';
  const showSkills = activeTab === 'all' || activeTab === 'skills';
  const showChatTools = activeTab === 'chat-tools';

  const body = [];
  if (!data) {
    body.push(h('div', { className: 'psx-empty', key: 'loading' }, 'Загружаю…'));
  } else if (!project) {
    body.push(h('div', { className: 'psx-empty', key: 'noproject' },
      'Откройте чат внутри проекта или выберите проект в выпадающем списке сверху.'));
  } else {
    if (data.moduleError) {
      body.push(h('div', { className: 'psx-error', key: 'modules' },
        `Штатная среда MCP не найдена: ${data.moduleError}`));
    }
    if (project.error) {
      body.push(h('div', { className: 'psx-error', key: 'manifest' }, `Манифест: ${project.error}`));
    }
    if ((project.unknown?.length ?? 0) > 0) {
      body.push(h('div', { className: 'psx-warn', key: 'unknown-sets' },
        `В манифесте проекта указаны неизвестные наборы (${project.unknown.length}): ${project.unknown.join(', ')}.`));
    }
    if (showChatTools) {
      const projLiveList = (data.live ?? []).filter(item => samePath(item.project, project.path));
      const activeSid = currentSessionId(ctx) ?? live?.sessionId ?? '';
      const activeLiveTitle = projLiveList.find(s => s.sessionId === activeSid)?.title ?? '';
      body.push(h(ChatToolsSection, {
        key: 'chat-tools',
        ctx,
        projectPath: project.path,
        liveSessions: projLiveList,
        activeSessionId: activeSid,
        initialTitle: sessionTitleOf(ctx, activeSid, activeLiveTitle),
        searchQuery,
        busyRebuild: busy === 'rebuild-cache',
        onRebuildCache,
        onError: msg => setError(msg),
        onNotice: msg => setNotice(msg),
      }));
    }

    if (showSets) {
      const defaultMcpMode = data.global?.defaultMcpMode ?? 'brief';
      const rows = filteredSets.map((entry, index) => h(SetRow, {
        key: entry.id,
        entry,
        index: index + 1,
        view: project.setView?.[entry.id.toLowerCase()],
        mcpModeView: project.mcpModeView?.[entry.id.toLowerCase()],
        busy: busy === `set:${entry.id}`,
        modeBusy: busy === `mcpmode:${entry.id}` || busy === 'mcpmode:*',
        onProject: onSetProject,
        onGlobal: onSetGlobal,
        onMcpMode,
        live: live?.sets?.find(item => item.id.toLowerCase() === entry.id.toLowerCase()),
      }));
      body.push(h('div', { className: 'psx-section', key: 'sets' },
        h('div', { className: 'psx-section-head' },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '12px', flexWrap: 'wrap' } },
            h('div', { className: 'psx-name' }, 'Наборы из хранилищ'),
            h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
              h('button', {
                type: 'button',
                className: 'psx-btn psx-btn-xs psx-btn-add',
                title: 'Создать новый набор (plugin.json + mcp_config.json) для облачного URL или локального MCP-сервера',
                onClick: () => setCreateOpen(true),
              }, '+ Добавить MCP'),
              h('label', {
                className: 'psx-default-mode-bar',
                title: 'Какой режим применять к MCP-наборам, у которых в mcp_config.json не указано eager/mode',
              },
                h('span', null, 'MCP без конфига по умолч.:'),
                h('select', {
                  className: 'psx-mode-select',
                  value: defaultMcpMode,
                  disabled: busy === 'mcpmode:*',
                  'aria-label': 'Режим MCP по умолчанию',
                  onChange: ev => { void onDefaultMcpMode(ev.target.value); },
                },
                  h('option', { value: 'brief' }, 'Кратко (визитка ~45 ток.)'),
                  h('option', { value: 'lazy' }, 'Lazy (только имена ~10 ток.)'),
                  h('option', { value: 'eager' }, 'Полный (Eager в tools)'))))),
          h('div', { className: 'psx-desc' },
            'Набор включается вручную — он может принести правила и MCP-серверы. При включении/выключении посреди чата префикс-кэш защищён (до /compact изменения идут в хвост через call_mcp_tool).')),
        ...(rows.length > 0
          ? rows
          : [h('div', { className: 'psx-empty', key: 'empty-sets' },
              h('span', null, allSets.length === 0 ? 'В центральных папках наборы не найдены.' : 'По текущему фильтру наборов не найдено.'),
              hasNarrowFilter ? h('button', { className: 'psx-btn psx-btn-xs', type: 'button', onClick: resetFilters }, 'Сбросить фильтры') : null)])));
    }

    if (showLive) {
      const bareCount = (live?.bareSkills ?? []).length;
      const liveText = live
        ? `Подключено в этом проекте: наборов ${live.sets.length}, скилл-папок ${live.skills.length}, отдельных навыков ${bareCount}`
        : 'В этом проекте пока нет открытых чатов — набор применится, как только чат откроется.';
      const details = [];
      if (bareCount > 0) details.push(h('div', { className: 'psx-note', key: 'live-bare' }, `навыки: ${live.bareSkills.join(', ')}`));
      if (live) {
        const mountedBare = new Set((live.bareSkills ?? []).map(n => String(n).toLowerCase()));
        const unknownBare = new Set((project.unknownSkills ?? []).map(n => String(n).toLowerCase()));
        const missingBare = (project.skills ?? []).filter(n => {
          const key = String(n).toLowerCase();
          return !mountedBare.has(key) && !unknownBare.has(key);
        });
        if (missingBare.length > 0) {
          details.push(h('div', { className: 'psx-warn', key: 'live-missing-bare' },
            `В открытом чате не смонтированы (${missingBare.length}): ${missingBare.join(', ')} — нажмите «Перечитать и переподключить» (или перезапустите DSH, если хост обновился).`));
        }
      }
      for (const text of live?.bareErrors ?? []) details.push(h('div', { className: 'psx-error', key: `bare-err-${text}` }, explain(text)));
      if (live?.sets?.length) {
        details.push(h('div', { className: 'psx-note', key: 'live-sets' }, live.sets.map(item => item.id).join(', ')));
        const servers = live.sets.flatMap(item => item.mcp.map(record => {
          const extra = record.status === 'active' && record.toolCount > 0
            ? ` · ${record.toolCount} инстр.` : '';
          return `${record.name} (${record.status}${extra})`;
        }));
        if (servers.length > 0) details.push(h('div', { className: 'psx-note', key: 'live-mcp' }, `MCP в проекте: ${servers.join(', ')}`));
        for (const item of live.sets) {
          for (const text of item.errors) details.push(h('div', { className: 'psx-error', key: `err-${item.id}-${text}` }, `${item.id}: ${explain(text)}`));
          for (const record of item.mcp) {
            if ((record.status === 'error' || record.status === 'reconnecting') && record.error) {
              details.push(h('div', { className: 'psx-error', key: `mcperr-${record.name}` }, `${record.name}: ${explain(record.error)}`));
            }
          }
        }
      }
      if (poolRows.length > 0) {
        details.push(h('div', { className: 'psx-note', key: 'pool-head' },
          `Общий пул MCP на весь DSH (1 процесс на сервер): запущено ${poolRows.length}`));
        for (const srv of poolRows) {
          const chipClass = srv.status === 'connected' ? 'psx-chip psx-chip-ok'
            : (srv.status === 'error' || srv.status === 'reconnecting') ? 'psx-chip psx-chip-warn' : 'psx-chip';
          const targetKey = srv.key || srv.name;
          const restarting = busy === `mcp:${targetKey}`;
          details.push(h('div', { className: 'psx-pool-row', key: `pool-${targetKey}` },
            h('div', { className: 'psx-pool-info' },
              h('span', { className: chipClass }, `${srv.name}: ${srv.status}`),
              h('span', { className: 'psx-note' }, `инструментов: ${srv.toolCount ?? 0} · чатов: ${srv.consumers ?? 0}`),
              srv.error ? h('span', { className: 'psx-error' }, explain(srv.error)) : null),
            h('button', {
              className: 'psx-btn psx-btn-xs psx-btn-restart',
              type: 'button',
              disabled: restarting || busy === '*',
              title: `Перезапустить единый процесс MCP «${srv.name}» для всех чатов`,
              onClick: () => { void onRestartMcp(targetKey, srv.name); },
            }, restarting ? 'Перезапуск…' : '↻ Перезапустить')));
        }
      }
      if ((live?.pendingChangesCount ?? 0) > 0) {
        details.push(h('div', { className: 'psx-pool-row', key: 'live-pending-rebuild' },
          h('span', { className: 'psx-warn' },
            `🔒 Кэш чата защищён: отложено до /compact изменений — ${live.pendingChangesCount} (активны в хвосте без потери квоты)`),
          h('button', {
            className: 'psx-btn psx-btn-xs psx-btn-rebuild',
            type: 'button',
            disabled: busy === 'rebuild-cache',
            title: 'Принудительно пересобрать request.tools прямо сейчас (⚠️ на следующем сообщении в длинном чате 1 раз пересчитается кэш)',
            onClick: () => { void onRebuildCache(live.sessionId); },
          }, busy === 'rebuild-cache' ? 'Пересобираю…' : '🔄 Пересобрать кэш ⚠️')));
      }
      if (live?.skillError) details.push(h('div', { className: 'psx-error', key: 'live-skill-err' }, explain(live.skillError)));
      body.push(h('div', { className: 'psx-live', key: 'live' }, h('div', { className: 'psx-note' }, liveText), ...details));
      body.push(h('div', { className: 'psx-note', key: 'fetched' },
        `Снимок состояния: ${fetched || '—'}. Файлы навыков могли измениться из IDE — нажмите «Перечитать и переподключить», чтобы увидеть их здесь.`));

      body.push(h('div', { className: 'psx-note', key: 'manifest' },
        `Список хранится в проекте: ${project.manifestPath}${project.exists ? '' : ' (файл появится после первого переключения)'}`));
      body.push(h('div', { className: 'psx-note', key: 'hint' },
        'Изменение подхватывают новые чаты сразу; уже открытые — при следующем запросе. MCP-инструменты видны модели как mcp__<сервер>__<инструмент>.'));
    }
  }

  if (data && showSources) {
    const sourceRowNodes = allSources.map(row => h('div', { className: 'psx-row', key: `src:${row.kind}:${row.path}` },
      h('span', { className: 'psx-chip' }, row.kind === 'skills' ? 'скиллы' : 'плагины'),
      h('div', { className: 'psx-body' }, h('div', { className: 'psx-path' }, row.path)),
      h(FolderStatusSwitch, {
        row,
        busy: busy === `folder:${row.path}`,
        onChange: value => { void setFolderStatus(row.path, value); },
      }),
      h('button', {
        className: 'psx-btn',
        type: 'button',
        disabled: busy === `remove:${row.path}`,
        title: 'Убрать папку из списка сканирования',
        onClick: () => { void removeSource(row.path); },
      }, 'Убрать')));
    body.unshift(h('div', { className: 'psx-card', key: 'sources' },
      h('div', { className: 'psx-row' },
        h('div', { className: 'psx-body' },
          h('div', { className: 'psx-name' }, 'Хранилища'),
          h('div', { className: 'psx-desc' },
            'Папки только для сканирования: переключатели — на плагинах и навыках внутри. Тумблер у папки задаёт статус, который получит НАЙДЕННЫЙ в ней плагин; уже найденные он не трогает.')),
        h('button', {
          className: 'psx-btn psx-btn-add',
          type: 'button',
          disabled: busy === 'add:store',
          onClick: () => { void addSource('store'); },
        }, busy === 'add:store' ? 'Открываю…' : '+ с плагинами'),
        h('button', {
          className: 'psx-btn psx-btn-add',
          type: 'button',
          disabled: busy === 'add:skills',
          onClick: () => { void addSource('skills'); },
        }, busy === 'add:skills' ? 'Открываю…' : '+ со скиллами'),
        !project ? h('button', {
          className: 'psx-btn psx-btn-add',
          type: 'button',
          onClick: () => setCreateOpen(true),
        }, '+ Добавить MCP') : null),
      ...(sourceRowNodes.length > 0 ? sourceRowNodes : [h('div', { className: 'psx-empty', key: 'nosrc' }, 'Папки не подключены.')]),
      data.sourcesError ? h('div', { className: 'psx-error', style: { padding: '8px 14px' } }, data.sourcesError) : null,
      data.global?.error ? h('div', { className: 'psx-error', style: { padding: '8px 14px' } }, data.global.error) : null,
      data.stateWarning ? h('div', { className: 'psx-error', style: { padding: '8px 14px' } }, data.stateWarning) : null,
      data.sourcesPath
        ? h('div', { className: 'psx-note', style: { padding: '8px 14px', borderTop: '1px solid var(--dsw-alias-border-l1)' } },
            `Список папок: ${data.sourcesPath}${data.global?.path ? `; переключатели: ${data.global.path}` : ''}${data.stateSource ? ` (профиль найден через ${data.stateSource})` : ''}`)
        : null));
  }

  if (data && project && showSkills && (allSkills.length > 0 || activeTab === 'skills')) {
    const skillCards = filteredSkills.map((row, index) => h(SkillRow, {
      key: `skill:${row.root}:${row.name}`,
      row,
      index: index + 1,
      view: project.skillView?.[row.name.toLowerCase()],
      switchBusy: busy === `skill:${row.name}`,
      marksBusy: busy === `marks:${row.name}`,
      onProject: onSkillProject,
      onGlobal: onSkillGlobal,
      onMarks: onSkillMarks,
    }));
    body.push(h('div', { className: 'psx-section', key: 'skills' },
      h('div', { className: 'psx-section-head' },
        h('div', { className: 'psx-name' }, 'Отдельные навыки'),
        h('div', { className: 'psx-desc' },
          'Навыки из папок, подключённых как «скиллы». Включены сами: зелёная полоска слева — итог, навык работает в этом проекте. Переключатель и «Проект:» действуют только в DSH, а метки в файле пишутся в SKILL.md и их видят все программы, включая IDE.')),
      ...(skillCards.length > 0
        ? skillCards
        : [h('div', { className: 'psx-empty', key: 'empty-skills' },
            h('span', null, allSkills.length === 0 ? 'В подключённых папках отдельные навыки не найдены.' : 'По текущему фильтру навыков не найдено.'),
            hasNarrowFilter ? h('button', { className: 'psx-btn psx-btn-xs', type: 'button', onClick: resetFilters }, 'Сбросить фильтры') : null)])));
  }

  const toasts = (error || notice) ? h('div', { className: 'psx-toast-layer', role: 'status', 'aria-live': 'polite' },
    error ? h('div', { className: 'psx-error psx-banner' },
      h('span', null, `⚠ ${error}`),
      h('button', { className: 'psx-toast-close', type: 'button', 'aria-label': 'Закрыть', onClick: () => setError('') }, '✕')) : null,
    notice ? h('div', { className: 'psx-ok psx-banner' },
      h('span', null, `✓ ${notice}`),
      h('button', { className: 'psx-toast-close', type: 'button', 'aria-label': 'Закрыть', onClick: () => setNotice('') }, '✕')) : null) : null;

  const storeDirs = allSources.filter(r => r.kind === 'store').map(r => r.path);

  return h('div', { className: 'psx-root' },
    head,
    h('div', { className: 'psx-content' }, ...body),
    h(CreateMcpModal, {
      open: createOpen,
      storeDirs,
      projectPath: project?.path ?? '',
      defaultMcpMode: data?.global?.defaultMcpMode ?? 'brief',
      onCreated: payload => {
        commitPayload(payload);
        setCreateOpen(false);
        const info = payload?.created;
        setNotice(info
          ? `Набор «${info.setId}» создан (${info.setDir}) и подключён.`
          : 'Новый MCP-набор создан и подключён.');
      },
      onClose: () => setCreateOpen(false),
    }),
    toasts);
}

function BrowserProjectsPanel(props) {
  const ui = UiStore.useUiPrefs();
  if (ui.panelView === 'classic') {
    return h(ClassicProjectsPanel, props);
  }
  return h(UnifiedWebviewPanel, props);
}

function ProjectsPanel(props) {
  if (props?.forceUnified === true) {
    return h(UnifiedWebviewPanel, props);
  }
  if (typeof document === 'undefined' || props?.forceClassic === true) {
    return h(ClassicProjectsPanel, props);
  }
  return h(BrowserProjectsPanel, props);
}

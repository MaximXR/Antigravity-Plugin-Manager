/**
 * Main `ProjectsPanel` page component for `@maximxr/dsh-project-sets`.
 *
 * Mounts the shared `webview/` UI of AI Skill & Plugin Manager directly inside
 * DSH's `main` slot (`<iframe srcDoc>` + RPC bridge `/api/project-sets/rpc`),
 * with live DSH CSS token theme syncing (`Авто — тема DSH` <-> `Фирменная Dark`),
 * `ChatToolsModal`, `CreateMcpModal`, OS Explorer/file openers, and active chat auto-follow.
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

  const bodyEl = document.body;
  let isLight = false;
  const colorScheme = String(rootEl.style?.colorScheme || cs.colorScheme || '').trim().toLowerCase();
  const dataTheme = String(
    rootEl.getAttribute('data-theme')
    || rootEl.getAttribute('data-color-mode')
    || bodyEl?.getAttribute('data-theme')
    || '',
  ).toLowerCase();
  if (colorScheme === 'light') {
    isLight = true;
  } else if (colorScheme === 'dark') {
    isLight = false;
  } else if (bodyEl && bodyEl.hasAttribute('data-ds-dark-theme')) {
    isLight = false;
  } else if (rootEl.hasAttribute('data-ds-theme-source') && bodyEl && !bodyEl.hasAttribute('data-ds-dark-theme')) {
    isLight = true;
  } else if (dataTheme.includes('light')) {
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

function ProjectsPanel(props) {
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
  const rpcSeqRef = useRef(0);
  const latestInitSeqRef = useRef(0);
  const bundleSeqRef = useRef(0);

  const syncThemeToIframe = useCallback(themeOverride => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      const mode = themeOverride || UiStore.getUi().panelTheme || 'dsh';
      win.postMessage(detectDshThemePayload(mode), '*');
    } catch {}
  }, []);

  const loadBundle = useCallback(async (wantedLang, wantedTheme, signal) => {
    const seq = ++bundleSeqRef.current;
    setBundleErr('');
    try {
      const res = await readWebviewBundle({
        lang: wantedLang || activeLangOf(ctx),
        theme: wantedTheme || UiStore.getUi().panelTheme || 'dsh',
        signal,
      });
      if (signal?.aborted || seq !== bundleSeqRef.current) return;
      bundleLangRef.current = res.lang || wantedLang || 'ru';
      if (res.panelTheme) {
        UiStore.applyUiPrefs({ panelTheme: res.panelTheme });
      }
      iframeReadyRef.current = false;
      setBundleHtml(res.html || '');
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError' || seq !== bundleSeqRef.current) return;
      setBundleErr(err instanceof Error ? err.message : String(err));
    }
  }, [ctx]);

  useEffect(() => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    void loadBundle(activeLangOf(ctx), UiStore.getUi().panelTheme, ctrl?.signal);
    return () => ctrl?.abort();
  }, [ctx, loadBundle]);

  useEffect(() => {
    syncThemeToIframe(ui.panelTheme);
  }, [ui.panelTheme, syncThemeToIframe]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return undefined;
    let rafId = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          syncThemeToIframe();
        });
      } else {
        syncThemeToIframe();
      }
    };
    const obs = new MutationObserver(scheduleSync);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode', 'data-ds-theme-source'],
    });
    if (document.body) {
      obs.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme', 'data-ds-dark-theme'],
      });
    }
    const offTheme = typeof ctx?.on === 'function' ? ctx.on('theme/change', scheduleSync) : undefined;
    let mql = null;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        mql = window.matchMedia('(prefers-color-scheme: light)');
        mql.addEventListener?.('change', scheduleSync);
      } catch {}
    }
    return () => {
      obs.disconnect();
      try { offTheme?.(); } catch {}
      if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      try { mql?.removeEventListener?.('change', scheduleSync); } catch {}
    };
  }, [ctx, syncThemeToIframe]);

  const dispatchRpc = useCallback(async message => {
    const reqSeq = ++rpcSeqRef.current;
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
    const isStaleInit = reqSeq < latestInitSeqRef.current;
    if (!isStaleInit && res?.selectedProjectId !== undefined) {
      selectedProjectIdRef.current = res.selectedProjectId;
    }

    const win = iframeRef.current?.contentWindow;
    for (const evPayload of res?.events ?? []) {
      if (evPayload?.command === 'init') {
        if (reqSeq < latestInitSeqRef.current) continue;
        latestInitSeqRef.current = reqSeq;
        iframeReadyRef.current = true;
        selectedProjectIdRef.current = evPayload.activeProjectId ?? '';
        activeProjectPathRef.current = evPayload.workspaceFolders?.[0]?.fsPath || '';
        liveSessionIdRef.current = evPayload.dshLiveSession?.sessionId || '';
        const connectedList = Array.isArray(evPayload.connectedFolders)
          ? evPayload.connectedFolders
          : (evPayload.connectedFolders?.globalPlugins || []);
        storeDirsRef.current = connectedList
          .filter(f => f && (f.category === 'plugins' || f.type === 'plugin' || f.kind === 'store'))
          .map(f => f.path || f.physicalPath)
          .filter(Boolean);
        defaultMcpModeRef.current = evPayload.dshStateInfo?.defaultMcpMode || evPayload.dshDefaultMcpMode || 'brief';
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

      if (cmd === 'ready') {
        syncThemeToIframe();
      }

      if (cmd === 'switchAntigravityProject') {
        userPickedProjectRef.current = true;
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
      if (!userPickedProjectRef.current) {
        selectedProjectIdRef.current = nextProject ? undefined : '';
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
        h('button', {
          type: 'button',
          className: 'psx-btn',
          onClick: () => { void loadBundle(bundleLangRef.current, ui.panelTheme); },
        }, '↻ Повторить')));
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

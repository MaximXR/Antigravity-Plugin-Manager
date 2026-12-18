/**
 * Client `apply(ctx)` entrypoint for `@maximxr/dsh-project-sets`.
 *
 * Registers:
 * - Main panel (`main`) + Sidebar icon (`sidebar.panellist`)
 * - Lazy Chat Tools Modal (`shell.overlay`, closed = `null`)
 * - 3 configurable zero-overhead entry points:
 *   1. Chat header utility button (`conversation.session.header.utilities`)
 *   2. Composer model menu option (`conversation.input.model.options`)
 *   3. Sidebar session context menu (`contextMenus` + `sidebar.workspaces.session.menu.item` fallback)
 * - Plugin Settings card (`plugins.bundle.config` + `plugins.row.config`)
 */
function apply(ctx) {
  psxContextMenuAttachedRef.current = false;
  const logWarn = (where, err) => {
    try {
      console?.warn?.(`project-sets: ${where}:`, err);
    } catch {}
  };

  // 1. Scoped stylesheet
  if (typeof document !== 'undefined' && document.head) {
    const mountStyle = () => {
      if (typeof document.head.querySelectorAll === 'function') {
        for (const stale of document.head.querySelectorAll('style[data-project-sets-css="true"]')) {
          stale.remove();
        }
      }
      const style = document.createElement('style');
      style.setAttribute('data-plugin', PACKAGE_NAME);
      style.setAttribute('data-project-sets-css', 'true');
      style.textContent = STYLE;
      document.head.appendChild(style);
      return () => {
        if (style.parentNode) style.remove();
      };
    };
    if (typeof ctx.effect === 'function') ctx.effect(mountStyle, 'project-sets: styles');
    else mountStyle();
  }

  // 2. Main panel + sidebar button
  try {
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      label: () => panelTitleOf(ctx),
      inject: () => ({ ctx }),
    }, props => h(PanelBoundary, null, h(ProjectsPanel, props))));
  } catch (reason) {
    logWarn('main panel registration failed', reason);
  }

  try {
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 41,
      label: () => panelTitleOf(ctx),
    }, PanelIcon));
  } catch (reason) {
    logWarn('sidebar entry registration failed', reason);
  }

  // 3. Lazy Chat Tools Modal (`shell.overlay`, returns null when closed)
  let overlayDisposeFallback = null;
  const registerOverlayModal = () => {
    if (typeof ctx?.slots?.inject === 'function') {
      try {
        ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: 'project-sets-chat-tools-modal', order: 745 },
          () => h(ChatToolsModal, { ctx }),
        ));
        return;
      } catch (err) {
        if (typeof ctx?.slots?.register !== 'function') logWarn('shell.overlay inject', err);
      }
    }
    if (typeof ctx?.slots?.register === 'function') {
      try {
        overlayDisposeFallback = ctx.slots.register(
          { name: 'shell.overlay', id: 'project-sets-chat-tools-modal', order: 745 },
          () => h(ChatToolsModal, { ctx }),
        );
      } catch (err) {
        logWarn('shell.overlay register', err);
      }
    }
  };
  registerOverlayModal();

  // 4. Configurable entry points + Plugin Settings Card
  if (typeof ctx?.slots?.inject === 'function') {
    try {
      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register(
        { name: 'conversation.session.header.utilities', id: 'project-sets-tools-header', order: 96 },
        props => h(HeaderToolsButton, { ...props, ctx }),
      ));
    } catch (err) {
      logWarn('conversation.session.header.utilities', err);
    }

    try {
      ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register(
        { name: 'conversation.input.model.options', id: 'project-sets-tools-model-opt', order: -110 },
        props => h(ModelMenuToolsOption, { ...props, ctx }),
      ));
    } catch (err) {
      logWarn('conversation.input.model.options', err);
    }

    try {
      ctx.slots.inject('contextMenu.icon', function* () {
        yield ctx.slots.register(
          { name: 'contextMenu.icon', key: 'project-sets.tools' },
          () => createToolsIconSvg('psx-menu-icon', 16),
        );
      });
    } catch (err) {
      logWarn('contextMenu.icon', err);
    }

    try {
      ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register(
        { name: 'sidebar.workspaces.session.menu.item', id: 'project-sets-tools-sidebar-fallback', order: 475 },
        props => h(SidebarToolsFallbackRow, { ...props, ctx }),
      ));
    } catch (err) {
      logWarn('sidebar.workspaces.session.menu.item', err);
    }

    try {
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
        { name: 'plugins.bundle.config', key: PACKAGE_NAME },
        props => h(ProjectSetsSettingsCard, { ...props, ctx }),
      ));
      ctx.slots.inject('plugins.row.config', () => ctx.slots.register(
        { name: 'plugins.row.config', key: `${PACKAGE_NAME}#project-sets` },
        props => h(ProjectSetsSettingsCard, { ...props, ctx }),
      ));
    } catch (err) {
      logWarn('plugins.bundle.config', err);
    }
  }

  // 5. Official `contextMenus` service registration (`target: 'session'`)
  const registerContextMenuOn = (scopeCtx, cmService) => {
    if (!cmService || typeof cmService.register !== 'function' || psxContextMenuAttachedRef.current) return false;
    try {
      const mount = () => {
        const dispose = cmService.register({
          id: 'project-sets.session.tools',
          target: 'session',
          order: 475,
          resolve: ({ sessionId, displayTitle }) => {
            if (!sessionId || !UiStore.getUi().showSidebarMenuItem) return [];
            return [{
              id: 'project-sets-session-tools',
              label: 'Инструменты чата…',
              icon: { key: 'project-sets.tools' },
              run: () => UiStore.openModal(ctx, sessionId, displayTitle || ''),
            }];
          },
        });
        psxContextMenuAttachedRef.current = true;
        return () => {
          psxContextMenuAttachedRef.current = false;
          try { dispose?.(); } catch {}
        };
      };
      if (typeof scopeCtx?.effect === 'function') {
        scopeCtx.effect(mount, 'project-sets: contextMenus');
      } else {
        mount();
      }
      return true;
    } catch (err) {
      logWarn('contextMenus.register', err);
      return false;
    }
  };

  const cmImmediate = service(ctx, 'contextMenus');
  if (!registerContextMenuOn(ctx, cmImmediate) && typeof ctx?.inject === 'function') {
    try {
      ctx.inject(['contextMenus'], scope => {
        const cm = service(scope, 'contextMenus');
        if (cm) registerContextMenuOn(scope, cm);
      });
    } catch (err) {
      logWarn('ctx.inject(contextMenus)', err);
    }
  }

  // 6. Native SSOT subscription (`uiSession.sessionStatus`) to refresh the active chat badge
  // right after a turn/compaction finishes (0 polling, 0 DOM scanning).
  // Supports both DSH v0.3.0-rc.2+ (`@deepseek-ai/dsh-client-ui-session-status` dotted service)
  // and legacy `uiSession.sessionStatus` field without triggering uninjected Cordis Proxy traps.
  let statusAttached = false;
  let unsubStatusFallback = null;
  const registerSessionStatusOn = (scopeCtx, statusStore) => {
    if (!statusStore || typeof statusStore.subscribe !== 'function' || statusAttached) return false;
    try {
      const mount = () => {
        psxSessionStatusStoreRef.current = statusStore;
        let wasRunningSid = '';
        const unsub = statusStore.subscribe(() => {
          try {
            if (!UiStore.getUi().showLiveIndicators) return;
            const sid = currentSessionId(ctx) || UiStore.getActiveBadge()?.sessionId || '';
            if (!sid) return;
            const snap = statusStore.getSnapshot?.();
            const entry = snap instanceof Map ? snap.get(sid) : undefined;
            const running = Boolean(entry?.running);
            if (running) {
              wasRunningSid = sid;
            } else if (wasRunningSid === sid) {
              wasRunningSid = '';
              UiStore.refreshActiveBadge(sid);
            }
          } catch {}
        });
        statusAttached = true;
        return () => {
          statusAttached = false;
          if (psxSessionStatusStoreRef.current === statusStore) {
            psxSessionStatusStoreRef.current = null;
          }
          try { unsub?.(); } catch {}
        };
      };
      if (typeof scopeCtx?.effect === 'function') {
        scopeCtx.effect(mount, 'project-sets: uiSession.sessionStatus');
      } else {
        unsubStatusFallback = mount();
      }
      return true;
    } catch (err) {
      logWarn('uiSession.sessionStatus.subscribe', err);
      return false;
    }
  };

  if (!registerSessionStatusOn(ctx, sessionStatusOf(ctx)) && typeof ctx?.inject === 'function') {
    try {
      ctx.inject(['uiSession.sessionStatus'], scope => {
        const store = sessionStatusOf(scope);
        if (store) registerSessionStatusOn(scope, store);
      });
    } catch (err) {
      logWarn('ctx.inject(uiSession.sessionStatus)', err);
    }
  }

  // 7. Cross-tab sync of UI entry-point prefs + clean unmount
  let onStorage = null;
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    onStorage = ev => {
      if (!ev || ev.key === UI_PREFS_LS_KEY) UiStore.syncFromStorage();
    };
    window.addEventListener('storage', onStorage);
  }

  if (typeof ctx?.effect === 'function') {
    ctx.effect(() => () => {
      if (typeof overlayDisposeFallback === 'function') {
        try { overlayDisposeFallback(); } catch {}
        overlayDisposeFallback = null;
      }
      if (typeof unsubStatusFallback === 'function') {
        try { unsubStatusFallback(); } catch {}
        unsubStatusFallback = null;
      }
      if (onStorage && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        try { window.removeEventListener('storage', onStorage); } catch {}
      }
      psxContextMenuAttachedRef.current = false;
      psxSessionStatusStoreRef.current = null;
      UiStore.reset();
    }, 'project-sets: client ui lifecycle');
  }
}

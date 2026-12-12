/**
 * Hydrated Shared `webview/` Bundle & IPC-over-HTTP RPC Bridge for `@maximxr/dsh-project-sets`.
 *
 * Mounts the exact same `webview/` UI used by Antigravity Plugin Manager IDE & Desktop
 * directly inside DeepSeek Harness (`main` slot iframe), bridged to the live `ProjectSets`
 * Host manager so every toggle, file mark, MCP mode, folder connection, move, creation,
 * or metadata edit immediately reconciles live DSH chats & `SharedMcpPool`.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { sourceMismatch } from './catalog.js';
import { harnessHomeOf } from './profile.js';
import { readRequestBody, runFolderPicker } from './routes.js';
import { canonical, fileCacheKey, invalidateJsonCache, messageOf } from './util.js';
import { loadSharedModule, resolveSharedRoot } from './vendor.js';

function getSharedServices() {
  const fsUtils = loadSharedModule(join('services', 'fsUtils.js'));
  const dshAdapter = loadSharedModule(join('services', 'dshAdapter.js'));
  const actions = loadSharedModule(join('services', 'actions.js'));
  const updater = loadSharedModule(join('services', 'updater.js'));
  const vscodeShim = loadSharedModule(join('services', 'vscodeShim.js'));
  const translationsMod = loadSharedModule(join('locales', 'translations.js'));
  return { fsUtils, dshAdapter, actions, updater, vscodeShim, translations: translationsMod?.translations || {} };
}

function explicitPathsForManager(manager) {
  return {
    dshHome: harnessHomeOf(manager.ctx),
    profileDir: manager.settings.state?.profileDir || manager.settings.state?.dir,
    stateDir: manager.settings.state?.dir,
    sourcesFile: manager.settings.sourcesFile,
    globalFile: manager.settings.globalFile,
  };
}

/**
 * Safely open a local folder/file in Windows Explorer / default app, or an http(s) URL
 * in the default browser, passing paths strictly via environment variable (`shell: false`)
 * so zero shell metacharacter injection is possible.
 */
function openLocalTargetOnHost(targetPath, revealOnly = false) {
  if (process.platform !== 'win32' || typeof targetPath !== 'string' || !targetPath.trim()) return;
  const resolved = resolve(targetPath.trim());
  if (!existsSync(resolved)) return;
  try {
    const info = statSync(resolved);
    if (revealOnly && info.isFile()) {
      execFile('explorer.exe', [`/select,${resolved}`], { shell: false, windowsHide: false }, () => {});
      return;
    }
    if (info.isDirectory()) {
      execFile('explorer.exe', [resolved], { shell: false, windowsHide: false }, () => {});
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Invoke-Item -LiteralPath $env:APM_OPEN_TARGET'],
      {
        shell: false,
        windowsHide: true,
        env: { ...process.env, APM_OPEN_TARGET: resolved },
      },
      () => {},
    );
  } catch {
    /* non-fatal UI convenience */
  }
}

function openExternalHttpUrlOnHost(rawUrl) {
  if (process.platform !== 'win32' || typeof rawUrl !== 'string' || !rawUrl.trim()) return;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
  try {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process $env:APM_OPEN_URL'],
      {
        shell: false,
        windowsHide: true,
        env: { ...process.env, APM_OPEN_URL: parsed.href },
      },
      () => {},
    );
  } catch {
    /* non-fatal */
  }
}

/**
 * Build hydrated HTML string for `<iframe srcDoc={html}>` inside DSH's `main` panel.
 */
export function buildHydratedDshWebviewBundle(manager, { lang = 'ru', theme = '' } = {}) {
  const { fsUtils, translations } = getSharedServices();
  const sharedRoot = resolveSharedRoot();
  const webviewDir = join(sharedRoot, 'webview');

  const activeLang = lang === 'en' ? 'en' : 'ru';
  const globalCfg = manager.readGlobal();
  const panelTheme = theme === 'native' || theme === 'dsh'
    ? theme
    : (globalCfg.ui?.panelTheme === 'native' ? 'native' : 'dsh');

  let html = readFileSync(join(webviewDir, 'index.html'), 'utf8');
  const css = readFileSync(join(webviewDir, 'style.css'), 'utf8');
  const js = fsUtils.getWebviewScript(webviewDir);

  html = fsUtils.hydrateWebviewHtml(html, activeLang, activeLang);
  if (panelTheme === 'dsh') {
    html = html.replace('<html ', '<html data-dsh-theme="dsh" ');
  } else {
    html = html.replace('<html ', '<html data-dsh-theme="native" ');
  }

  const dict = translations[activeLang] || translations.ru || translations.en || {};

  const bridgeScript = `
<script>
window.LANG = ${JSON.stringify(activeLang)};
window.I18N = ${JSON.stringify(dict)};
window.IS_DSH_PLUGIN_HOST = true;
window.DSH_PANEL_THEME = ${JSON.stringify(panelTheme)};
(function() {
  const listeners = [];
  window.desktopApi = {
    isDshPluginBridge: true,
    postMessage: function(msg) {
      try {
        window.parent.postMessage({ __apmDshRpc: true, payload: msg }, '*');
      } catch (e) {}
    },
    onMessage: function(cb) {
      if (typeof cb === 'function') listeners.push(cb);
    }
  };
  window.acquireVsCodeApi = function() {
    return window.desktopApi;
  };
  window.addEventListener('message', function(ev) {
    const data = ev && ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.__apmDshThemeSync) {
      const root = document.documentElement;
      const mode = data.theme === 'native' ? 'native' : 'dsh';
      window.DSH_PANEL_THEME = mode;
      root.setAttribute('data-dsh-theme', mode);
      if (mode === 'dsh' && data.vars && typeof data.vars === 'object') {
        root.style.colorScheme = data.isLight ? 'light' : 'dark';
        if (data.isLight) root.setAttribute('data-dsh-light', '1');
        else root.removeAttribute('data-dsh-light');
        Object.keys(data.vars).forEach(function(k) {
          if (data.vars[k]) root.style.setProperty(k, data.vars[k]);
        });
      } else {
        root.style.colorScheme = 'dark';
        root.removeAttribute('data-dsh-light');
      }
      if (typeof window.updateDshThemeButtonLabel === 'function') {
        window.updateDshThemeButtonLabel();
      }
      return;
    }
    if (data.__apmDshFromHost && data.payload) {
      for (let i = 0; i < listeners.length; i++) {
        try { listeners[i](data.payload); } catch (e) { console.error(e); }
      }
    }
  });
})();
</script>
`;

  html = html.replace('<!-- INJECT_STYLE -->', `<style>\n${css}\n</style>`);
  html = html.replace('<!-- INJECT_SCRIPT -->', `${bridgeScript}\n<script>\n${js}\n</script>`);

  return {
    ok: true,
    lang: activeLang,
    panelTheme,
    html,
  };
}

/**
 * Assemble the `init` payload expected by `webview/js/ipc.js`, enriched with live DSH
 * workspaces, live chat pending cache counters, and `SharedMcpPool` server statuses.
 */
export function buildDshWebviewInitPayload(manager, options = {}) {
  const { fsUtils, dshAdapter } = getSharedServices();
  fsUtils.setRuntimeTarget('dsh');

  const explicitPaths = explicitPathsForManager(manager);
  const snap = manager.snapshot();

  const knownProjects = [];
  const seenPaths = new Set();

  const pushProj = (rawP, isNativeDsh = true) => {
    if (typeof rawP !== 'string' || !rawP.trim()) return;
    const canon = canonical(rawP.trim());
    const key = canon.toLowerCase();
    if (seenPaths.has(key) || !existsSync(canon)) return;
    seenPaths.add(key);
    const name = basename(canon) || canon;
    knownProjects.push({
      id: isNativeDsh ? `dsh:${key}` : `custom:${key}`,
      name,
      isNativeDsh,
      primaryPath: canon,
      folders: [{ name, fsPath: canon }],
    });
  };

  for (const p of snap.projects ?? []) {
    pushProj(p.path, true);
  }
  if (Array.isArray(options.clientWorkspaces)) {
    for (const p of options.clientWorkspaces) pushProj(p, true);
  }
  if (Array.isArray(options.customFolders)) {
    for (const p of options.customFolders) pushProj(p, false);
  }
  if (options.activeProjectPath) {
    pushProj(options.activeProjectPath, false);
  }

  let selectedProj = null;
  if (typeof options.selectedProjectId === 'string') {
    if (options.selectedProjectId === '' || options.selectedProjectId === '__none__') {
      selectedProj = null;
    } else {
      selectedProj = knownProjects.find(p => p.id === options.selectedProjectId) || null;
      if (!selectedProj && options.selectedProjectId.startsWith('custom:')) {
        const rawCustom = options.selectedProjectId.slice('custom:'.length);
        pushProj(rawCustom, false);
        selectedProj = knownProjects.find(p => p.primaryPath.toLowerCase() === canonical(rawCustom).toLowerCase()) || null;
      }
    }
  } else if (options.activeProjectPath) {
    const wantedCanon = canonical(options.activeProjectPath).toLowerCase();
    selectedProj = knownProjects.find(p => p.primaryPath.toLowerCase() === wantedCanon) || knownProjects[0] || null;
  } else {
    selectedProj = knownProjects[0] || null;
  }

  const activeRoots = selectedProj ? [selectedProj.primaryPath] : [];
  const activeSid = typeof options.activeSessionId === 'string' ? options.activeSessionId.trim() : '';

  // Find live chat info for selected project / active session
  const projectLives = selectedProj
    ? (snap.live ?? []).filter(l => String(l.project || '').toLowerCase() === selectedProj.primaryPath.toLowerCase())
    : (snap.live ?? []);
  const matchedLive = (activeSid && projectLives.find(l => l.sessionId === activeSid))
    || projectLives[0]
    || null;

  const antigravityProjects = knownProjects.filter(p => p.isNativeDsh);
  const customFolders = knownProjects.filter(p => !p.isNativeDsh);

  const data = dshAdapter.collectDshData(
    activeRoots,
    {
      isDesktopHost: false,
      isDshPluginHost: true,
      runtimeTarget: 'dsh',
      antigravityProjects,
      customFolders,
      activeProjectId: selectedProj ? selectedProj.id : null,
      storagePath: explicitPaths.stateDir,
      dshMcpPool: snap.mcpPool || [],
      dshLiveSession: matchedLive
        ? {
            sessionId: matchedLive.sessionId,
            title: matchedLive.title || '',
            cacheLocked: Boolean(matchedLive.cacheLocked),
            pendingChangesCount: Number(matchedLive.pendingChangesCount) || 0,
            pendingReasons: matchedLive.pendingReasons || [],
          }
        : null,
      dshPanelTheme: snap.global?.ui?.panelTheme === 'native' ? 'native' : 'dsh',
    },
    explicitPaths,
  );

  return data;
}

export async function handleWebviewBundleRoute(manager, request, response) {
  try {
    const parsedUrl = new URL(request?.url ?? '/api/project-sets/webview-bundle', 'http://localhost');
    const lang = parsedUrl.searchParams.get('lang') || 'ru';
    const theme = parsedUrl.searchParams.get('theme') || '';
    const bundle = buildHydratedDshWebviewBundle(manager, { lang, theme });
    manager.send(response, 200, bundle);
  } catch (error) {
    manager.send(response, 500, { ok: false, error: messageOf(error) });
  }
}

export async function handleWebviewRpcRoute(manager, request, response) {
  const { fsUtils, dshAdapter, actions, updater, vscodeShim } = getSharedServices();
  const explicitPaths = explicitPathsForManager(manager);

  try {
    const body = await readRequestBody(request);
    const message = body?.message && typeof body.message === 'object' ? body.message : {};
    const cmd = String(message.command || '');
    const lang = body?.lang === 'en' ? 'en' : 'ru';
    const clientWorkspaces = Array.isArray(body?.clientWorkspaces) ? body.clientWorkspaces : [];
    const customFolders = Array.isArray(body?.customFolders) ? body.customFolders : [];
    let selectedProjectId = body?.selectedProjectId;
    const activeProjectPath = typeof body?.activeProjectPath === 'string' ? body.activeProjectPath : '';
    const activeSessionId = typeof body?.activeSessionId === 'string' ? body.activeSessionId : '';

    fsUtils.setRuntimeTarget('dsh');

    const resolveSelectedRoots = () => {
      if (typeof message.workspaceRoot === 'string' && message.workspaceRoot.trim()) {
        return [canonical(message.workspaceRoot.trim())];
      }
      if (typeof selectedProjectId === 'string' && selectedProjectId.includes(':')) {
        const p = selectedProjectId.slice(selectedProjectId.indexOf(':') + 1);
        if (p && existsSync(p)) return [canonical(p)];
      }
      if (activeProjectPath && existsSync(activeProjectPath)) {
        return [canonical(activeProjectPath)];
      }
      return [];
    };

    const currentRoots = resolveSelectedRoots();
    vscodeShim._setState({
      activeLanguage: lang,
      workspaceFolders: currentRoots,
    });

    const events = [];
    let extraMeta = {};

    const syncAfterDiskMutation = async (force = false) => {
      invalidateJsonCache();
      await manager.rescan({ force });
    };

    switch (cmd) {
      case 'clientError': {
        manager.ctx?.logger?.warn?.(`[project-sets webview] ${message.error || ''}`);
        return manager.send(response, 200, { ok: true, events: [] });
      }

      case 'init':
      case 'ready':
      case 'refreshAntigravityProjects': {
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'refresh':
      case 'dshRescan': {
        await syncAfterDiskMutation(true);
        events.push({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'switchAntigravityProject': {
        selectedProjectId = message.projectId ?? '';
        extraMeta.selectedProjectId = selectedProjectId;
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'chooseCustomWorkspaceFolder': {
        const picked = await runFolderPicker(manager.settings.allowFolderPicker);
        const folderPath = picked.payload?.ok && picked.payload?.path ? canonical(picked.payload.path) : '';
        if (folderPath && existsSync(folderPath)) {
          if (!customFolders.some(p => canonical(p).toLowerCase() === folderPath.toLowerCase())) {
            customFolders.push(folderPath);
          }
          selectedProjectId = `custom:${folderPath.toLowerCase()}`;
          extraMeta.addedCustomFolder = folderPath;
          extraMeta.selectedProjectId = selectedProjectId;
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'removeCustomWorkspaceFolder':
      case 'removeCustomFolder': {
        const folderToRemove = message.folderPath || message.path || '';
        const filteredCustom = folderToRemove
          ? customFolders.filter(p => canonical(p).toLowerCase() !== canonical(folderToRemove).toLowerCase())
          : customFolders;
        selectedProjectId = undefined;
        extraMeta.removedCustomFolder = folderToRemove;
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders: filteredCustom,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'togglePluginGlobal': {
        const known = manager.setById(message.id);
        const setId = known ? known.id : String(message.id || '').trim();
        if (setId) {
          manager.writeGlobal('set', setId, Boolean(message.enable));
          await manager.rescan();
        }
        events.push({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'togglePluginProject': {
        const roots = resolveSelectedRoots();
        const rawId = message.id || message.pluginId || '';
        const known = manager.setById(rawId);
        const setId = known ? known.id : String(rawId).trim();
        const action = message.action !== undefined ? message.action : (message.enable ? 'enable' : 'disable');
        const triVal = action === 'enable' ? true : (action === 'disable' ? false : null);
        for (const root of roots) {
          manager.writeManifest(canonical(root), 'set', setId, triVal);
        }
        await manager.rescan();
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'toggleSkillGlobal': {
        const rawSkill = String(message.altName || message.id || '').trim();
        const inv = manager.skillInventory().find(r => r.name.toLowerCase() === rawSkill.toLowerCase());
        const skillId = inv ? inv.name : rawSkill;
        if (skillId) {
          manager.writeGlobal('skill', skillId, Boolean(message.enable));
          await manager.rescan();
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'toggleSkillProject': {
        const roots = resolveSelectedRoots();
        const rawSkill = String(message.id || message.skillName || '').trim();
        const inv = manager.skillInventory().find(r => r.name.toLowerCase() === rawSkill.toLowerCase());
        const skillId = inv ? inv.name : rawSkill;
        const action = message.action !== undefined ? message.action : (message.enable ? 'enable' : 'disable');
        const triVal = action === 'enable' ? true : (action === 'disable' ? false : null);
        for (const root of roots) {
          manager.writeManifest(canonical(root), 'skill', skillId, triVal);
        }
        await manager.rescan();
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'updateSkillMarks': {
        await actions.updateSkillFileMarks(message.physicalPath, message.patch || {}, lang);
        if (message.physicalPath) {
          const skMd = fsUtils.getSkillMdPath(message.physicalPath) || message.physicalPath;
          manager.skillCache.delete(fileCacheKey(skMd));
        } else {
          manager.skillCache.clear();
        }
        await syncAfterDiskMutation(false);
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'setDshMcpMode': {
        const root = currentRoots[0] || null;
        dshAdapter.writeDshMcpMode({
          scope: message.scope,
          wsRoot: root,
          setId: message.setId,
          mode: message.mode,
          writeToFile: Boolean(message.writeToFile),
          physicalPath: message.physicalPath,
          mcpConfigFile: message.mcpConfigFile,
          explicitPaths,
        });
        await syncAfterDiskMutation(false);
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'setDshSourceNewStatus': {
        if (message.folderPath) {
          dshAdapter.setDshSourceNewStatus(message.folderPath, message.enableNew, explicitPaths);
          await syncAfterDiskMutation(false);
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'connectFolder':
      case 'addCustomFolder': {
        let folderPath = typeof message.folderPath === 'string' ? message.folderPath.trim() : '';
        const configType = message.type || 'plugins';
        if (!folderPath) {
          const picked = await runFolderPicker(manager.settings.allowFolderPicker);
          if (picked.payload?.ok && picked.payload?.path) {
            folderPath = picked.payload.path;
          }
        }
        if (folderPath && existsSync(folderPath)) {
          const canonFolder = canonical(folderPath);
          const kind = configType === 'skills' || configType === 'skill' ? 'skills' : 'store';
          const mismatch = sourceMismatch(canonFolder, kind);
          if (mismatch) {
            events.push({ command: 'error', message: mismatch });
          } else {
            dshAdapter.addDshSourceFolder(canonFolder, configType, explicitPaths);
            await syncAfterDiskMutation(false);
          }
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'disconnectFolder': {
        const configuredPath = message.configuredPath || message.folderPath || message.path || '';
        if (configuredPath) {
          dshAdapter.removeDshSourceFolder(configuredPath, explicitPaths);
          await syncAfterDiskMutation(false);
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'replaceConnectedFolder': {
        const oldPath = message.oldPath || '';
        if (oldPath) {
          const picked = await runFolderPicker(manager.settings.allowFolderPicker);
          if (picked.payload?.ok && picked.payload?.path && existsSync(picked.payload.path)) {
            dshAdapter.replaceDshSourceFolder(oldPath, picked.payload.path, explicitPaths);
            await syncAfterDiskMutation(false);
          }
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'createItem': {
        const sources = manager.readSources().sources;
        const firstStore = sources.find(s => s.kind === 'store')?.path || fsUtils.getActivePluginsPath();
        const firstSkillRoot = sources.find(s => s.kind === 'skills')?.path || fsUtils.getActiveSkillsPath();
        await actions.createItem({
          ...message,
          activePluginsPath: firstStore,
          activeSkillsPath: firstSkillRoot,
          activeWorkflowsPath: fsUtils.getActiveWorkflowsPath(),
        }, lang);
        await syncAfterDiskMutation(true);
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'deleteItem': {
        const sources = manager.readSources().sources;
        const firstSkillRoot = sources.find(s => s.kind === 'skills')?.path || fsUtils.getActiveSkillsPath();
        await actions.deleteItem(
          message.category,
          message.id,
          message.displayName || message.id,
          message.physicalPath,
          lang,
          firstSkillRoot,
        );
        await syncAfterDiskMutation(true);
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'requestMove':
      case 'requestMoveTargets': {
        if (message.targetDir && message.physicalPath) {
          const moveRes = await actions.moveItem(message.physicalPath, message.targetDir, {
            lang,
            overwrite: Boolean(message.overwrite),
            category: message.category,
            itemId: message.itemId,
            enableInWorkspaceRoot: message.enableInWorkspaceRoot,
          });
          if (!moveRes.success) {
            if (moveRes.conflict) {
              events.push({
                command: 'moveConflict',
                conflict: true,
                message: moveRes.message,
                filename: moveRes.filename,
                targetPath: moveRes.targetPath,
              });
              return manager.send(response, 200, { ok: true, events });
            }
            events.push({ command: 'error', message: moveRes.message || 'Cannot move resource' });
          } else {
            await syncAfterDiskMutation(true);
            events.push({ command: 'moveComplete', filename: moveRes.filename });
          }
          events.push(buildDshWebviewInitPayload(manager, {
            clientWorkspaces,
            customFolders,
            selectedProjectId,
            activeProjectPath,
            activeSessionId,
          }));
        } else {
          const targetRes = fsUtils.getMoveDestinations(
            { ...message, explicitDshPaths: explicitPaths },
            currentRoots,
            lang,
          );
          if (!targetRes.success && targetRes.isProtected) {
            events.push({ command: 'error', message: targetRes.message });
          } else {
            events.push({ command: 'moveTargetsResponse', data: targetRes });
          }
        }
        break;
      }

      case 'chooseCustomMoveFolder': {
        const picked = await runFolderPicker(manager.settings.allowFolderPicker);
        if (picked.payload?.ok && picked.payload?.path) {
          events.push({
            command: 'customMoveFolderChosen',
            folderPath: canonical(picked.payload.path),
          });
        }
        break;
      }

      case 'executeMove':
      case 'moveItem': {
        if (message.targetDir && message.physicalPath) {
          const moveRes = await actions.moveItem(message.physicalPath, message.targetDir, {
            lang,
            overwrite: Boolean(message.overwrite),
            category: message.category,
            itemId: message.itemId,
            enableInWorkspaceRoot: message.enableInWorkspaceRoot,
          });
          if (!moveRes.success) {
            if (moveRes.conflict) {
              events.push({
                command: 'moveConflict',
                conflict: true,
                message: moveRes.message,
                filename: moveRes.filename,
                targetPath: moveRes.targetPath,
              });
              return manager.send(response, 200, { ok: true, events });
            }
            events.push({ command: 'error', message: moveRes.message || 'Failed to move resource' });
          } else {
            await syncAfterDiskMutation(true);
            events.push({ command: 'moveComplete', filename: moveRes.filename });
          }
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'savePluginMetadata': {
        if (message.physicalPath) {
          await actions.savePluginMetadata(message.physicalPath, message.metadata || {}, lang);
          await syncAfterDiskMutation(false);
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'editPluginMetadata': {
        const val = message.value !== undefined ? message.value : message.currentValue;
        if (message.physicalPath) {
          fsUtils.writePluginMetaField(message.physicalPath, message.field, val);
          await syncAfterDiskMutation(false);
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'checkUpdates': {
        const data = buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        });
        const results = await updater.checkAllUpdates((data.plugins || []).filter(p => !p.isBuiltin), lang);
        const updatesMap = {};
        for (const u of results || []) {
          if (u && u.id) updatesMap[u.id] = u;
        }
        events.push({
          command: 'updatesChecked',
          results,
          updatesState: { results: updatesMap, lastChecked: Date.now() },
          hasUpdates: (results || []).some(u => u && u.hasUpdate),
        });
        break;
      }

      case 'updatePlugin': {
        const result = await updater.updatePlugin(message.pluginId, message.physicalPath, progress => {
          events.push({
            command: 'updateProgress',
            pluginId: message.pluginId,
            message: progress?.detail || progress?.message || '',
            ...progress,
          });
        });
        await syncAfterDiskMutation(true);
        if (result?.success) {
          events.push({ command: 'pluginUpdated', pluginId: message.pluginId, message: result.message });
        } else {
          events.push({ command: 'updateFailed', pluginId: message.pluginId, error: result?.message || 'Update failed' });
        }
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'dshRestartMcp': {
        const target = typeof message.server === 'string' && message.server.trim() ? message.server.trim() : undefined;
        const results = await manager.mcpPool.restart(target);
        extraMeta.mcpRestartResults = results;
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'dshRebuildCache': {
        const wantedSid = typeof message.sessionId === 'string' && message.sessionId.trim()
          ? message.sessionId.trim()
          : activeSessionId;
        const wantedProj = currentRoots[0] || '';
        let rebuiltCount = 0;
        for (const state of manager.agents.values()) {
          if (wantedSid ? state.sessionId !== wantedSid : (wantedProj && state.project.toLowerCase() !== wantedProj.toLowerCase())) {
            continue;
          }
          if (!state.router || state.unmounted) continue;
          state.router.unlockForRebuild('manual');
          await manager.queueSync(state.sessionId, () => manager.syncAgent(state.agent, { force: true }));
          rebuiltCount += 1;
        }
        extraMeta.rebuiltCount = rebuiltCount;
        events.push(buildDshWebviewInitPayload(manager, {
          clientWorkspaces,
          customFolders,
          selectedProjectId,
          activeProjectPath,
          activeSessionId,
        }));
        break;
      }

      case 'dshSavePanelTheme': {
        const nextTheme = message.theme === 'native' ? 'native' : 'dsh';
        manager.writeUiPrefs({ panelTheme: nextTheme });
        extraMeta.panelTheme = nextTheme;
        break;
      }

      case 'changeLanguage': {
        extraMeta.reloadLang = message.language === 'en' ? 'en' : 'ru';
        break;
      }

      // ── Local OS Explorer / File / Browser Openers ──
      case 'openItemFolder': {
        if (message.physicalPath) openLocalTargetOnHost(message.physicalPath, true);
        break;
      }
      case 'openFolder': {
        const folder = message.folderPath || message.path;
        if (folder) openLocalTargetOnHost(folder, false);
        break;
      }
      case 'openActive':
      case 'openActiveFolder':
      case 'openActivePluginsFolder':
      case 'openActiveSkills':
      case 'openActiveSkillsFolder': {
        if (explicitPaths.stateDir) {
          if (!existsSync(explicitPaths.stateDir)) mkdirSync(explicitPaths.stateDir, { recursive: true });
          openLocalTargetOnHost(explicitPaths.stateDir, false);
        }
        break;
      }
      case 'openAgentsFolder':
      case 'openProjectAgentsFolder': {
        const root = currentRoots[0];
        if (root) {
          const dshDir = join(root, '.dsh');
          if (!existsSync(dshDir)) mkdirSync(dshDir, { recursive: true });
          openLocalTargetOnHost(dshDir, false);
        }
        break;
      }
      case 'openFile':
      case 'openFileInEditor': {
        let targetPath = message.physicalPath || message.filePath || message.file || '';
        if (targetPath && existsSync(targetPath)) {
          if (statSync(targetPath).isDirectory()) {
            const skillMd = join(targetPath, 'SKILL.md');
            const plugJson = join(targetPath, 'plugin.json');
            if (existsSync(skillMd)) targetPath = skillMd;
            else if (existsSync(plugJson)) targetPath = plugJson;
          }
          openLocalTargetOnHost(targetPath, false);
        }
        break;
      }
      case 'openConfigJson':
      case 'openConfigFile': {
        if (explicitPaths.globalFile) {
          if (!existsSync(explicitPaths.globalFile)) {
            manager.writeGlobal('set', '__noop__', null);
          }
          openLocalTargetOnHost(explicitPaths.globalFile, false);
        }
        break;
      }
      case 'openPluginsJson':
      case 'openPluginsConfigFile':
      case 'openSkillsJson':
      case 'openSkillsConfigFile':
      case 'openProjectConfigFile': {
        const root = message.workspaceRoot ? canonical(message.workspaceRoot) : null;
        if (root) {
          const manifestFile = dshAdapter.getProjectManifestPath(root);
          if (existsSync(manifestFile)) openLocalTargetOnHost(manifestFile, false);
          else openLocalTargetOnHost(root, false);
        } else if (explicitPaths.sourcesFile && existsSync(explicitPaths.sourcesFile)) {
          openLocalTargetOnHost(explicitPaths.sourcesFile, false);
        }
        break;
      }
      case 'openExternalUrl': {
        if (message.url) openExternalHttpUrlOnHost(message.url);
        break;
      }

      default:
        break;
    }

    manager.send(response, 200, { ok: true, events, ...extraMeta });
  } catch (error) {
    manager.send(response, error?.statusCode ?? 500, {
      ok: false,
      error: messageOf(error),
      events: [{ command: 'error', message: messageOf(error) }],
    });
  }
}

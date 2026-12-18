/**
 * Hydrated Shared `webview/` Bundle & IPC-over-HTTP RPC Bridge for `@maximxr/dsh-project-sets`.
 *
 * Mounts the exact same `webview/` UI used by Antigravity Plugin Manager IDE & Desktop
 * directly inside DeepSeek Harness (`main` slot iframe), bridged to the live `ProjectSets`
 * Host manager so every toggle, file mark, MCP mode, folder connection, move, creation,
 * or metadata edit immediately reconciles live DSH chats & `SharedMcpPool`.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { sourceMismatch, writeSetMcpConfigMode } from './catalog.js';
import { harnessHomeOf } from './profile.js';
import { canonical, fileCacheKey, invalidateJsonCache, messageOf, readRequestBody, runFolderPicker } from './util.js';
import { loadSharedModule, resolveSharedRoot } from './vendor.js';

function getSharedServices() {
  const fsUtils = loadSharedModule(join('services', 'fsUtils.js'));
  const hostController = loadSharedModule(join('services', 'hostController.js'));
  const dshAdapter = loadSharedModule(join('services', 'dshAdapter.js'));
  const actions = loadSharedModule(join('services', 'actions.js'));
  const vscodeShim = loadSharedModule(join('services', 'vscodeShim.js'));
  return { fsUtils, hostController, dshAdapter, actions, vscodeShim };
}

function explicitPathsForManager(manager) {
  return {
    dshHome: harnessHomeOf(manager.ctx),
    profileDir: manager.settings.state?.profileDir || manager.settings.state?.dir,
    stateDir: manager.settings.state?.dir,
    sourcesFile: manager.settings.sourcesFile,
    globalFile: manager.settings.globalFile,
    manifestName: manager.settings.manifestName,
  };
}

/**
 * Safely open a local folder/file in Windows Explorer / default app, or an http(s) URL
 * in the default browser, passing paths strictly via environment variable (`shell: false`)
 * so zero shell metacharacter injection is possible.
 */
function openLocalTargetOnHost(targetPath, revealOnly = false) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return;
  const resolved = resolve(targetPath.trim());
  if (!existsSync(resolved)) return;
  try {
    const info = statSync(resolved);
    if (process.platform === 'darwin') {
      const args = (revealOnly && info.isFile()) ? ['-R', resolved] : [resolved];
      execFile('open', args, { shell: false }, () => {});
      return;
    }
    if (process.platform !== 'win32') {
      const linuxTarget = (revealOnly && info.isFile()) ? dirname(resolved) : resolved;
      execFile('xdg-open', [linuxTarget], { shell: false }, () => {});
      return;
    }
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
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
  try {
    if (process.platform === 'darwin') {
      execFile('open', [parsed.href], { shell: false }, () => {});
      return;
    }
    if (process.platform !== 'win32') {
      execFile('xdg-open', [parsed.href], { shell: false }, () => {});
      return;
    }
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
  const { hostController } = getSharedServices();
  const sharedRoot = resolveSharedRoot();
  const webviewDir = join(sharedRoot, 'webview');

  const activeLang = lang === 'en' ? 'en' : 'ru';
  const globalCfg = manager.readGlobal();
  const panelTheme = theme === 'native' || theme === 'dsh'
    ? theme
    : (globalCfg.ui?.panelTheme === 'native' ? 'native' : 'dsh');

  const extraBridgeScript = `window.IS_DSH_PLUGIN_HOST = true;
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
    if (ev && ev.source && ev.source !== window.parent) return;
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
          else root.style.removeProperty(k);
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
})();`;

  const html = hostController.composeHydratedWebviewHtml({
    webviewDir,
    lang: activeLang,
    configLang: activeLang,
    htmlTransform: h => h.replace('<html ', `<html data-dsh-theme="${panelTheme}" `),
    extraBridgeScript,
  });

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
export function buildDshWebviewInitPayload(manager, options = {}, precomputedShared = undefined) {
  const { fsUtils, dshAdapter } = getSharedServices();
  fsUtils.setRuntimeTarget('dsh');

  const explicitPaths = explicitPathsForManager(manager);
  const snap = manager.snapshot(precomputedShared);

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
  const { fsUtils, hostController, dshAdapter, actions, vscodeShim } = getSharedServices();
  const explicitPaths = explicitPathsForManager(manager);

  try {
    const body = await readRequestBody(request);
    const message = body?.message && typeof body.message === 'object' ? body.message : {};
    const cmd = String(message.command || '');
    const lang = body?.lang === 'en' ? 'en' : 'ru';
    const clientWorkspaces = Array.isArray(body?.clientWorkspaces) ? body.clientWorkspaces : [];
    let activeCustomFolders = Array.isArray(body?.customFolders) ? [...body.customFolders] : [];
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
      return manager.rescan({ force });
    };

    const buildCurrentInit = (shared = undefined) => buildDshWebviewInitPayload(
      manager,
      {
        clientWorkspaces,
        customFolders: activeCustomFolders,
        selectedProjectId,
        activeProjectPath,
        activeSessionId,
      },
      shared,
    );
    const pushInit = (shared = undefined) => {
      events.push(buildCurrentInit(shared));
    };

    switch (cmd) {
      case 'init':
      case 'ready':
      case 'refreshAntigravityProjects': {
        pushInit();
        break;
      }

      case 'refresh': {
        const shared = await syncAfterDiskMutation(true);
        events.push({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
        pushInit(shared);
        break;
      }

      case 'switchAntigravityProject': {
        selectedProjectId = message.projectId ?? '';
        extraMeta.selectedProjectId = selectedProjectId;
        pushInit();
        break;
      }

      case 'chooseCustomWorkspaceFolder': {
        const picked = await runFolderPicker(manager.settings.allowFolderPicker);
        const folderPath = picked.payload?.ok && picked.payload?.path ? canonical(picked.payload.path) : '';
        if (folderPath && existsSync(folderPath)) {
          if (!activeCustomFolders.some(p => canonical(p).toLowerCase() === folderPath.toLowerCase())) {
            activeCustomFolders.push(folderPath);
          }
          selectedProjectId = `custom:${folderPath.toLowerCase()}`;
          extraMeta.addedCustomFolder = folderPath;
          extraMeta.selectedProjectId = selectedProjectId;
        }
        pushInit();
        break;
      }

      case 'removeCustomWorkspaceFolder':
      case 'removeCustomFolder': {
        const folderToRemove = message.folderPath || message.path || '';
        if (folderToRemove) {
          const canonTarget = canonical(folderToRemove).toLowerCase();
          activeCustomFolders = activeCustomFolders.filter(p => canonical(p).toLowerCase() !== canonTarget);
        }
        selectedProjectId = undefined;
        extraMeta.removedCustomFolder = folderToRemove;
        pushInit();
        break;
      }

      case 'togglePluginGlobal': {
        const known = manager.setById(message.id);
        const setId = known ? known.id : String(message.id || '').trim();
        let shared;
        if (setId) {
          manager.writeGlobal('set', setId, Boolean(message.enable));
          shared = await manager.rescan();
        }
        events.push({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
        pushInit(shared);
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
        const shared = await manager.rescan();
        pushInit(shared);
        break;
      }

      case 'toggleSkillGlobal': {
        const rawSkill = String(message.altName || message.id || '').trim();
        const inv = manager.skillInventory().find(r => r.name.toLowerCase() === rawSkill.toLowerCase());
        const skillId = inv ? inv.name : rawSkill;
        let shared;
        if (skillId) {
          manager.writeGlobal('skill', skillId, Boolean(message.enable));
          shared = await manager.rescan();
        }
        pushInit(shared);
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
        const shared = await manager.rescan();
        pushInit(shared);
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
        const shared = await syncAfterDiskMutation(false);
        pushInit(shared);
        break;
      }

      case 'setDshMcpMode': {
        const root = currentRoots[0] || null;
        if (message.writeToFile) {
          const known = message.setId ? manager.setById(message.setId) : undefined;
          const setDir = message.physicalPath || known?.path;
          const cfgFile = message.mcpConfigFile || known?.mcpConfigFile;
          if (!setDir) throw new Error('Папка набора не найдена на диске.');
          writeSetMcpConfigMode(setDir, cfgFile, message.mode);
        } else if (message.scope === 'default') {
          manager.writeDefaultMcpMode(message.mode);
        } else if (message.scope === 'global') {
          const known = message.setId ? manager.setById(message.setId) : undefined;
          manager.writeMcpMode('global', null, known ? known.id : message.setId, message.mode);
        } else {
          if (!root) throw new Error('Рабочая папка проекта не выбрана.');
          const known = message.setId ? manager.setById(message.setId) : undefined;
          manager.writeMcpMode('project', canonical(root), known ? known.id : message.setId, message.mode);
        }
        const shared = await syncAfterDiskMutation(false);
        pushInit(shared);
        break;
      }

      case 'setDshSourceNewStatus': {
        let shared;
        if (message.folderPath) {
          const canonTarget = canonical(message.folderPath);
          const current = manager.readSources().sources;
          const target = current.find(row => row.path.toLowerCase() === canonTarget.toLowerCase());
          if (target) {
            const nextVal = message.enableNew === null || message.enableNew === undefined
              ? undefined
              : Boolean(message.enableNew);
            manager.writeSources(current.map(row => (row === target ? { ...row, newStatus: nextVal } : row)));
            shared = await syncAfterDiskMutation(false);
          }
        }
        pushInit(shared);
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
        let shared;
        if (folderPath && existsSync(folderPath)) {
          const canonFolder = canonical(folderPath);
          const kind = configType === 'skills' || configType === 'skill' ? 'skills' : 'store';
          const mismatch = sourceMismatch(canonFolder, kind);
          if (mismatch) {
            events.push({ command: 'error', message: mismatch });
          } else {
            const current = manager.readSources().sources.filter(
              row => row.path.toLowerCase() !== canonFolder.toLowerCase(),
            );
            manager.writeSources([...current, { path: canonFolder, kind }]);
            shared = await syncAfterDiskMutation(false);
          }
        }
        pushInit(shared);
        break;
      }

      case 'disconnectFolder': {
        const configuredPath = message.configuredPath || message.folderPath || message.path || '';
        let shared;
        if (configuredPath) {
          const canonTarget = canonical(configuredPath).toLowerCase();
          const current = manager.readSources().sources.filter(
            row => row.path.toLowerCase() !== canonTarget && row.path.toLowerCase() !== String(configuredPath).trim().toLowerCase(),
          );
          manager.writeSources(current);
          shared = await syncAfterDiskMutation(false);
        }
        pushInit(shared);
        break;
      }

      case 'replaceConnectedFolder': {
        const oldPath = message.oldPath || '';
        let shared;
        if (oldPath) {
          const picked = await runFolderPicker(manager.settings.allowFolderPicker);
          if (picked.payload?.ok && picked.payload?.path && existsSync(picked.payload.path)) {
            const canonNew = canonical(picked.payload.path);
            const canonOld = canonical(oldPath).toLowerCase();
            const current = manager.readSources().sources;
            const existingRow = current.find(
              row => row.path.toLowerCase() === canonOld || row.path.toLowerCase() === String(oldPath).trim().toLowerCase(),
            );
            const kind = existingRow ? existingRow.kind : 'store';
            const mismatch = sourceMismatch(canonNew, kind);
            if (mismatch) {
              events.push({ command: 'error', message: mismatch });
            } else {
              const nextRows = current.map(row => (row === existingRow ? { ...row, path: canonNew } : row));
              manager.writeSources(nextRows);
              shared = await syncAfterDiskMutation(false);
            }
          }
        }
        pushInit(shared);
        break;
      }

      case 'createItem': {
        if (message.category === 'workflow') {
          throw new Error(lang === 'en'
            ? 'Workflows are not supported in DeepSeek Harness.'
            : 'Сценарии (Workflows) не поддерживаются в среде DeepSeek Harness.');
        }
        const sources = manager.readSources().sources;
        const firstStore = sources.find(s => s.kind === 'store')?.path || '';
        const firstSkillRoot = sources.find(s => s.kind === 'skills')?.path || '';
        if (message.targetType === 'global') {
          if (message.category === 'plugin' && !firstStore) {
            throw new Error(lang === 'en'
              ? 'Connect a DSH plugins library folder first.'
              : 'Сначала подключите папку-хранилище плагинов DSH.');
          }
          if (message.category === 'skill' && !firstSkillRoot) {
            throw new Error(lang === 'en'
              ? 'Connect a DSH skills library folder first.'
              : 'Сначала подключите папку навыков DSH.');
          }
        }
        if (message.targetType === 'workspace' && message.category !== 'rule') {
          throw new Error(lang === 'en'
            ? 'In DeepSeek Harness, plugins and skills live in connected DSH libraries.'
            : 'В DeepSeek Harness плагины и навыки создаются в подключённых библиотеках DSH.');
        }
        await actions.createItem({
          ...message,
          activePluginsPath: firstStore,
          activeSkillsPath: firstSkillRoot,
          activeWorkflowsPath: '',
        }, lang);
        const shared = await syncAfterDiskMutation(true);
        pushInit(shared);
        break;
      }

      case 'deleteItem': {
        const sources = manager.readSources().sources;
        const firstSkillRoot = sources.find(s => s.kind === 'skills')?.path || '';
        if (message.moveSkillsTo === 'global' && !firstSkillRoot) {
          throw new Error(lang === 'en'
            ? 'No DSH skills library connected to rescue nested skills.'
            : 'Не подключена библиотека навыков DSH для переноса вложенных навыков.');
        }
        if (message.moveSkillsTo === 'workspace') {
          throw new Error(lang === 'en'
            ? 'Workspace .agents/skills is not scanned by DeepSeek Harness; rescue to a DSH skills library instead.'
            : 'Папка .agents/skills не сканируется DeepSeek Harness; используйте библиотеку навыков DSH.');
        }
        const delId = message.itemId || message.id;
        const deleted = await actions.deleteItem(
          message.category,
          delId,
          message.displayName || delId,
          message.physicalPath,
          lang,
          firstSkillRoot,
          {
            confirmed: Boolean(message.confirmed),
            moveSkillsTo: message.moveSkillsTo || null,
            workspaceRoot: currentRoots[0] || null,
          },
        );
        const shared = deleted ? await syncAfterDiskMutation(true) : undefined;
        pushInit(shared);
        break;
      }

      case 'dshSavePanelTheme': {
        const nextTheme = message.theme === 'native' ? 'native' : 'dsh';
        manager.writeUiPrefs({ panelTheme: nextTheme });
        extraMeta.panelTheme = nextTheme;
        break;
      }

      case 'dshRestartMcp': {
        const target = typeof message.server === 'string' && message.server.trim() ? message.server.trim() : undefined;
        const results = await manager.mcpPool.restart(target);
        extraMeta.mcpRestartResults = results;
        pushInit();
        break;
      }

      default: {
        let lastShared;
        const commonOut = await hostController.dispatchCommonWebviewCommand(message, {
          target: 'dsh',
          readOnly: false,
          lang,
          workspaceRoots: currentRoots,
          explicitDshPaths: explicitPaths,
          deferUpdateInit: true,
          sendEvent: ev => events.push(ev),
          refreshState: async ({ immediate = false, skipFlush = false, emitBeforeInit = null, deferInitToCaller = false } = {}) => {
            lastShared = skipFlush ? undefined : await syncAfterDiskMutation(Boolean(immediate));
            if (emitBeforeInit) events.push(emitBeforeInit);
            if (!deferInitToCaller) pushInit(lastShared);
          },
          collectPluginsForUpdates: () => (buildCurrentInit(lastShared).plugins || []).filter(p => !p.isBuiltin),
          afterPluginUpdated: () => pushInit(lastShared),
          pickFolder: async () => {
            const picked = await runFolderPicker(manager.settings.allowFolderPicker);
            return (picked.payload?.ok && picked.payload?.path) ? canonical(picked.payload.path) : null;
          },
          openFolder: (dirPath, { revealItem } = {}) => openLocalTargetOnHost(dirPath, Boolean(revealItem)),
          openFile: filePath => {
            if (filePath && existsSync(filePath)) openLocalTargetOnHost(filePath, false);
          },
          openExternalUrl: url => openExternalHttpUrlOnHost(url),
          ensureFileBeforeOpen: (kind, filePath, root) => {
            if (existsSync(filePath)) return;
            if (kind === 'global') manager.writeGlobal('set', '__noop__', null);
            else if (kind === 'manifest' && root) manager.writeManifest(root, 'set', '__noop__', null);
            else if (kind === 'sources') manager.writeSources(manager.readSources().sources);
          },
        });
        if (commonOut?.shortCircuit) {
          return manager.send(response, 200, { ok: true, events });
        }
        break;
      }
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

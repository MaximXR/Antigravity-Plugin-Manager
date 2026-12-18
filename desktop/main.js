/**
 * main.js — Electron Main Process (Monorepo Desktop Target)
 * Antigravity Plugin Manager Desktop
 *
 * Architecture:
 * - Application lifecycle & Single Instance Lock
 * - BrowserWindow creation with Glassmorphism styling and secure isolation
 * - HTML hydration & asset inlining (getHtmlContent)
 * - Multi-scope resource aggregator (collectAllData)
 * - IPC message router for all commands from DESKTOP_SPEC.md & extensions
 * - Native Windows Explorer and System File integrations
 * - Headless smoke test engine (--smoke-test)
 * - Projects Scanner & Watcher integration (services/projects.js)
 */

const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeTheme } = require('electron');

// Force native dark theme across all Chromium internal popups, menus, and selects
if (nativeTheme) {
  nativeTheme.themeSource = 'dark';
}
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

// Monorepo & packaged app.asar unified path/service resolver
const appPaths = require('./appPaths');
const resolveService = appPaths.requireService;

const fsUtils = resolveService('fsUtils');
const hostController = resolveService('hostController');
const dshAdapter = resolveService('dshAdapter');
const scanners = resolveService('scanners');
const engineOracle = resolveService('engineOracle');
const actions = resolveService('actions');
const updater = resolveService('updater');
const vscodeShim = resolveService('vscodeShim');
const projectsService = require('./services/projects');

const { translations, getTranslation } = appPaths.requireLocales();

// Configuration persistence paths
const CONFIG_FILE = path.join(os.homedir(), '.gemini', 'antigravity_desktop_config.json');

// Global state
let mainWindow = null;
let tray = null;
let isQuitting = false;
let activeLanguage = loadActiveLanguage();
let activeEnvTarget = loadActiveEnvTarget();
if (typeof fsUtils.setRuntimeTarget === 'function') {
  fsUtils.setRuntimeTarget(activeEnvTarget);
}

let appVersion = '1.2.22';
try {
  const pkg = require('./package.json');
  if (pkg && pkg.version) appVersion = pkg.version;
} catch (_) {}
let appUpdateState = null;

let currentProjectId = null;
let workspaceRoots = [];

function loadSavedProjectSelection() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const content = fs.readFileSync(CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(content);
      if (parsed && parsed.lastProjectId !== undefined) {
        return parsed.lastProjectId;
      }
    }
  } catch (e) {}
  return undefined;
}

function saveSavedProjectSelection(projectId) {
  try {
    let existing = {};
    if (fs.existsSync(CONFIG_FILE)) {
      try { existing = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (_) {}
    }
    existing.lastProjectId = projectId;
    fsUtils.sharedArtifactCore.writeJsonAtomicSync(CONFIG_FILE, existing);
  } catch (e) {}
}

function initDesktopWorkspace() {
  // 1. Check CLI arguments for an explicit user directory path
  const args = process.argv.slice(1);
  const appRoot = path.resolve(__dirname, '..');
  const desktopRoot = path.resolve(__dirname);

  for (const arg of args) {
    const trimmed = (arg || '').trim();
    if (!trimmed || trimmed.startsWith('-') || trimmed === '.' || trimmed === '..' || trimmed.includes('node_modules') || trimmed.endsWith('.js')) {
      continue;
    }
    const abs = path.resolve(trimmed);
    if (abs === desktopRoot || abs === appRoot) {
      continue;
    }
    if (fs.existsSync(abs)) {
      try {
        if (fs.statSync(abs).isDirectory()) {
          projectsService.addCustomFolder(abs);
          currentProjectId = 'custom:' + abs.toLowerCase();
          workspaceRoots = [abs];
          saveSavedProjectSelection(currentProjectId);
          return;
        }
      } catch (_) {}
    }
  }

  // 2. Check saved project preference from CONFIG_FILE
  const savedProjId = loadSavedProjectSelection();
  if (savedProjId !== undefined) {
    if (savedProjId === null || savedProjId === '' || savedProjId === '__none__') {
      currentProjectId = null;
      workspaceRoots = [];
      return;
    }
    if (savedProjId.startsWith('custom:')) {
      const targetPath = savedProjId.replace('custom:', '').trim();
      if (targetPath && targetPath !== '.' && targetPath !== '..' && path.isAbsolute(targetPath) && fs.existsSync(targetPath)) {
        const abs = path.resolve(targetPath);
        currentProjectId = 'custom:' + abs.toLowerCase();
        workspaceRoots = [abs];
        return;
      } else {
        // Clear corrupted / dot custom selection
        saveSavedProjectSelection(null);
        currentProjectId = null;
        workspaceRoots = [];
      }
    } else {
      const pData = projectsService.getAntigravityProjects();
      const match = pData.projects.find((p) => p.id === savedProjId);
      if (match && match.folders && match.folders.length > 0) {
        currentProjectId = match.id;
        workspaceRoots = match.folders.map((f) => f.fsPath);
        return;
      }
    }
  }

  // 3. Fallback to active project from app_storage.json if first run
  const pData = projectsService.getAntigravityProjects();
  const activeProj = pData.projects.find((p) => p.isActive);
  if (activeProj && activeProj.folders && activeProj.folders.length > 0) {
    currentProjectId = activeProj.id;
    workspaceRoots = activeProj.folders.map((f) => f.fsPath);
    saveSavedProjectSelection(currentProjectId);
  }
}

initDesktopWorkspace();

const resolveWebviewPath = appPaths.resolveWebviewPath;
const resolveResourcePath = appPaths.resolveResourcePath;

// Setup background filesystem watcher on Antigravity projects & DSH Read-Only state
let projectsWatcher = null;
let dshWatchers = [];
let dshWatchTimer = null;

function disposeDshWatchers() {
  if (dshWatchTimer) {
    clearTimeout(dshWatchTimer);
    dshWatchTimer = null;
  }
  while (dshWatchers.length > 0) {
    const w = dshWatchers.pop();
    try { w.close(); } catch (_) {}
  }
}

function refreshDshWatchers() {
  disposeDshWatchers();
  if (activeEnvTarget !== 'dsh') return;
  const triggerDshPush = () => {
    if (dshWatchTimer) clearTimeout(dshWatchTimer);
    dshWatchTimer = setTimeout(() => {
      dshWatchTimer = null;
      if (activeEnvTarget === 'dsh' && mainWindow && !mainWindow.isDestroyed()) {
        try {
          const data = collectAllData(workspaceRoots);
          mainWindow.webContents.send('from-backend', data);
        } catch (_) {}
      }
    }, 150);
  };

  try {
    const info = dshAdapter.detectDshInstallation();
    const dirsToWatch = new Set();
    let needsRootDshCreateWatcher = false;
    if (info.profileDir && fs.existsSync(info.profileDir)) dirsToWatch.add(info.profileDir);
    if (info.stateDir && fs.existsSync(info.stateDir)) dirsToWatch.add(info.stateDir);
    if (workspaceRoots && workspaceRoots[0] && fs.existsSync(workspaceRoots[0])) {
      const projDshDir = path.join(workspaceRoots[0], '.dsh');
      if (fs.existsSync(projDshDir)) {
        dirsToWatch.add(projDshDir);
      } else {
        needsRootDshCreateWatcher = true;
      }
    }
    for (const dir of dirsToWatch) {
      try {
        const watcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
          const f = String(filename || '').toLowerCase();
          if (f === 'project-sets') {
            refreshDshWatchers();
          }
          if (!f || f.endsWith('.json') || f === 'project-sets') {
            triggerDshPush();
          }
        });
        watcher.on('error', () => {});
        dshWatchers.push(watcher);
      } catch (_) {}
    }
    if (needsRootDshCreateWatcher) {
      try {
        const rootWatcher = fs.watch(workspaceRoots[0], { persistent: false }, (_eventType, filename) => {
          if (String(filename || '').toLowerCase() === '.dsh') {
            refreshDshWatchers();
            triggerDshPush();
          }
        });
        rootWatcher.on('error', () => {});
        dshWatchers.push(rootWatcher);
      } catch (_) {}
    }
  } catch (_) {}
}

try {
  projectsWatcher = projectsService.watchAntigravityProjects(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const data = collectAllData(workspaceRoots);
      mainWindow.webContents.send('from-backend', data);
    }
  });
} catch (_) {}

// Intercept before-quit to permit clean application exit
app.on('before-quit', () => {
  isQuitting = true;
  disposeDshWatchers();
  if (projectsWatcher && typeof projectsWatcher.dispose === 'function') {
    projectsWatcher.dispose();
  }
});

// Sync initial state with vscodeShim for services
vscodeShim._setState({
  activeLanguage,
  workspaceFolders: workspaceRoots
});

/**
 * Load persisted language preference
 */
function resolveAutoDesktopLocale() {
  try {
    const sys = typeof app.getLocale === 'function' ? String(app.getLocale() || '').toLowerCase() : '';
    if (sys.startsWith('en')) return 'en';
    if (sys.startsWith('ru')) return 'ru';
  } catch (_) {}
  return 'ru';
}

function loadActiveLanguage() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const content = fs.readFileSync(CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(content);
      if (parsed && parsed.language) {
        if (parsed.language === 'auto') return resolveAutoDesktopLocale();
        return String(parsed.language).toLowerCase().split('-')[0] || 'ru';
      }
    }
  } catch (e) {}
  return resolveAutoDesktopLocale();
}

/**
 * Save persisted language preference
 */
function saveActiveLanguage(lang) {
  try {
    let existing = {};
    if (fs.existsSync(CONFIG_FILE)) {
      try { existing = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (_) {}
    }
    existing.language = lang;
    fsUtils.sharedArtifactCore.writeJsonAtomicSync(CONFIG_FILE, existing);
  } catch (e) {}
}

function loadActiveEnvTarget() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      if (parsed && (parsed.envTarget === 'desktop' || parsed.envTarget === 'ide' || parsed.envTarget === 'dsh')) {
        return parsed.envTarget;
      }
    }
  } catch (_) {}
  return 'desktop';
}

function saveActiveEnvTarget(target) {
  try {
    let existing = {};
    if (fs.existsSync(CONFIG_FILE)) {
      try { existing = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (_) {}
    }
    existing.envTarget = target;
    fsUtils.sharedArtifactCore.writeJsonAtomicSync(CONFIG_FILE, existing);
  } catch (_) {}
}

/**
 * Collect all data across global and workspace scopes via Unified Host Controller
 */
function collectAllData(roots = workspaceRoots, targetOverride = null) {
  const target = targetOverride || activeEnvTarget || 'desktop';
  if (typeof fsUtils.setRuntimeTarget === 'function') {
    fsUtils.setRuntimeTarget(target);
  }
  const storagePath = fsUtils.getDefaultStoragePath();
  const antigravityProjectsData = projectsService.getAntigravityProjects();

  if (target === 'dsh') {
    return dshAdapter.collectDshData(roots, {
      isDesktopHost: true,
      runtimeTarget: 'dsh',
      antigravityProjects: antigravityProjectsData.projects,
      customFolders: antigravityProjectsData.customFolders || [],
      activeProjectId: currentProjectId,
      storagePath,
      updatesState: null
    });
  }

  return hostController.collectAntigravityData(roots, {
    target,
    updatesState: null,
    extraPayload: {
      command: 'init',
      isDesktopHost: true,
      runtimeTarget: target,
      antigravityProjects: antigravityProjectsData.projects,
      customFolders: antigravityProjectsData.customFolders || [],
      activeProjectId: currentProjectId,
      storagePath
    }
  });
}

/**
 * Hydrate webview/index.html with localization dictionary, scripts, and styles
 */
function getHtmlContent(lang = activeLanguage) {
  return hostController.composeHydratedWebviewHtml({
    webviewDir: resolveWebviewPath(''),
    lang,
    configLang: activeLanguage,
    extraBridgeScript: `if (typeof acquireVsCodeApi === 'undefined') {
  window.acquireVsCodeApi = function() {
    return window.desktopApi || {
      postMessage: function(msg) {
        if (window.desktopApi && window.desktopApi.postMessage) {
          window.desktopApi.postMessage(msg);
        }
      }
    };
  };
}`
  });
}

/**
 * Loads hydrated HTML into a BrowserWindow
 */
function loadHydratedHtml(win, lang = activeLanguage) {
  const html = getHtmlContent(lang);
  const tempDir = (app && typeof app.getPath === 'function') ? app.getPath('temp') : os.tmpdir();
  const renderedPath = path.join(tempDir, 'antigravity_desktop_index.render.html');
  fs.writeFileSync(renderedPath, html, 'utf8');
  win.loadFile(renderedPath);
}

/**
 * Open folder or file in Windows Explorer
 */
async function openPathInExplorer(targetPath) {
  if (!targetPath) return;
  try {
    if (fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      if (stat.isFile()) {
        shell.showItemInFolder(targetPath);
      } else {
        await shell.openPath(targetPath);
      }
    } else {
      if (mainWindow) {
        dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: activeLanguage === 'ru' ? 'Папка не найдена' : 'Folder Not Found',
          message: activeLanguage === 'ru'
            ? `Папка не существует на диске:\n${targetPath}`
            : `Folder does not exist on disk:\n${targetPath}`
        });
      }
    }
  } catch (e) {
    if (mainWindow) {
      dialog.showMessageBox(mainWindow, {
        type: 'error',
        title: 'Error',
        message: e.message
      });
    }
  }
}

/**
 * Open file in default system application
 */
async function openFileInDefaultApp(filePath) {
  if (!filePath) return;
  try {
    const resolved = path.resolve(String(filePath));
    if (fs.existsSync(resolved)) {
      const err = await shell.openPath(resolved);
      if (err) {
        fsUtils.logDebug(`openFile shell.openPath error: ${err}`);
      }
    }
  } catch (e) {
    fsUtils.logDebug(`openFile error: ${e.message}`);
  }
}

/**
 * Create the main Electron application window
 */
function createMainWindow() {
  mainWindow = new BrowserWindow({
    show: false,
    width: 1280,
    height: 860,
    minWidth: 800,
    minHeight: 600,
    title: 'AI Skill & Plugin Manager Desktop',
    backgroundColor: '#1e1e2e',
    icon: resolveResourcePath('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('console-message', (_event, level, msg, line, src) => {
    if (level >= 2 || (typeof msg === 'string' && msg.includes('Error'))) {
      fsUtils.logDebug(`[RENDERER CONSOLE] (${src}:${line}) [lvl:${level}] ${msg}`);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (fsUtils.sharedArtifactCore.isSafeHttpUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file:') && !url.startsWith('data:')) {
      event.preventDefault();
      if (fsUtils.sharedArtifactCore.isSafeHttpUrl(url)) {
        shell.openExternal(url);
      }
    }
  });

  loadHydratedHtml(mainWindow, activeLanguage);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (!mainWindow.isVisible()) {
      mainWindow.show();
      mainWindow.focus();
    }
    if (appUpdateState && appUpdateState.hasUpdate) {
      mainWindow.webContents.send('from-backend', {
        command: 'appUpdateAvailable',
        update: appUpdateState
      });
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      return false;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/**
 * Builds the context menu for system tray
 */
function buildTrayMenu() {
  const isRu = activeLanguage === 'ru';
  const menuItems = [];

  if (appUpdateState && appUpdateState.hasUpdate) {
    menuItems.push({
      label: `✨ ${isRu ? 'Доступно обновление' : 'Update available'}: v${appUpdateState.remoteVersion}`,
      click: () => {
        const targetUrl = appUpdateState.downloadUrl || appUpdateState.releaseUrl;
        if (fsUtils.sharedArtifactCore.isSafeHttpUrl(targetUrl)) {
          shell.openExternal(targetUrl);
        }
      }
    });
    menuItems.push({ type: 'separator' });
  }

  menuItems.push({
    label: isRu ? 'Показать окно' : 'Show Window',
    click: () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      } else {
        createMainWindow();
      }
    }
  });

  menuItems.push({
    label: isRu ? 'Обновить данные' : 'Refresh Data',
    click: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const data = collectAllData(workspaceRoots);
        mainWindow.webContents.send('from-backend', data);
      }
    }
  });

  menuItems.push({
    label: isRu ? 'Проверить обновления приложения...' : 'Check for app updates...',
    click: async () => {
      await checkForDesktopAppUpdates(true);
    }
  });

  menuItems.push({ type: 'separator' });
  menuItems.push({
    label: isRu ? 'Выход' : 'Exit',
    click: () => {
      isQuitting = true;
      app.quit();
    }
  });

  return Menu.buildFromTemplate(menuItems);
}

function updateTrayMenu() {
  if (tray && !tray.isDestroyed()) {
    tray.setContextMenu(buildTrayMenu());
  }
}

/**
 * Checks for a new version of the Desktop app on GitHub.
 * If isManual is true, displays user dialogs.
 */
async function checkForDesktopAppUpdates(isManual = false) {
  try {
    fsUtils.logDebug(`[APP UPDATE] Checking updates (current: v${appVersion}, manual: ${isManual})...`);
    const res = await updater.checkAppUpdate(appVersion);
    if (res && res.hasUpdate) {
      appUpdateState = res;
      updateTrayMenu();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('from-backend', {
          command: 'appUpdateAvailable',
          update: res
        });
      }
      if (isManual && mainWindow && !mainWindow.isDestroyed()) {
        const isRu = activeLanguage === 'ru';
        dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: isRu ? 'Обновление приложения' : 'Application Update',
          message: isRu
            ? `Доступна новая версия AI Skill & Plugin Manager Desktop v${res.remoteVersion}!\n\nСкачать обновление сейчас?`
            : `A new version of AI Skill & Plugin Manager Desktop v${res.remoteVersion} is available!\n\nDownload update now?`,
          buttons: [isRu ? 'Скачать' : 'Download', isRu ? 'Позже' : 'Later'],
          defaultId: 0
        }).then(({ response }) => {
          if (response === 0) {
            shell.openExternal(res.downloadUrl || res.releaseUrl);
          }
        });
      }
    } else if (isManual && mainWindow && !mainWindow.isDestroyed()) {
      const isRu = activeLanguage === 'ru';
      dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: isRu ? 'Обновление приложения' : 'Application Update',
        message: isRu
          ? `У вас установлена самая актуальная версия v${appVersion}.`
          : `You are using the latest version v${appVersion}.`,
        buttons: ['OK']
      });
    }
    return res;
  } catch (e) {
    fsUtils.logDebug(`[APP UPDATE] Check error: ${e.message}`);
    if (isManual && mainWindow && !mainWindow.isDestroyed()) {
      const isRu = activeLanguage === 'ru';
      dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: isRu ? 'Проверка обновлений' : 'Check for Updates',
        message: isRu
          ? `Не удалось проверить обновления: ${e.message}`
          : `Failed to check for updates: ${e.message}`,
        buttons: ['OK']
      });
    }
    return null;
  }
}

/**
 * Initialize system tray icon with context menu
 */
function createTray() {
  const iconPath = resolveResourcePath('icon.png');
  if (!fs.existsSync(iconPath)) return;

  try {
    tray = new Tray(iconPath);
    tray.setToolTip('AI Skill & Plugin Manager Desktop');
    tray.setContextMenu(buildTrayMenu());

    tray.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) {
          if (mainWindow.isFocused()) {
            mainWindow.hide();
          } else {
            mainWindow.focus();
          }
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
      } else {
        createMainWindow();
      }
    });
  } catch (e) {
    fsUtils.logDebug(`createTray error: ${e.message}`);
  }
}

/**
 * Headless smoke test harness (--smoke-test)
 */
async function runHeadlessSmokeTest() {
  console.log('[SMOKE TEST] Initializing Headless Test Harness...');
  try {
    const data = collectAllData([]);
    console.log(`[SMOKE TEST] collectAllData: ${data.plugins.length} plugins, ${data.skills.length} skills, ${data.rules.length} rules, ${data.hooks.length} hooks`);
    const html = getHtmlContent('ru');
    if (!html || html.length < 500) {
      throw new Error('Generated HTML content is empty or incomplete');
    }
    console.log('[SMOKE TEST] HTML compilation verified successfully');

    const smokeWin = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });

    const rendererErrors = [];
    smokeWin.webContents.on('console-message', (event, level, msg, line, src) => {
      if (level >= 3 || (typeof msg === 'string' && (msg.includes('SyntaxError') || msg.includes('ReferenceError') || msg.includes('TypeError')))) {
        rendererErrors.push(`${msg} (${src}:${line})`);
      }
    });

    const tempDir = app.getPath('temp');
    const smokeFile = path.join(tempDir, 'antigravity_smoke_test.html');
    fs.writeFileSync(smokeFile, html, 'utf8');

    await smokeWin.loadFile(smokeFile);
    smokeWin.webContents.send('from-backend', data);
    await new Promise((r) => setTimeout(r, 600));

    if (rendererErrors.length > 0) {
      throw new Error('Renderer JavaScript errors detected:\n' + rendererErrors.join('\n'));
    }

    console.log('[SMOKE TEST] Headless BrowserWindow, webview assets and renderer IPC executed without errors');
    smokeWin.destroy();
    console.log('[SMOKE TEST PASSED]');
    app.exit(0);
  } catch (err) {
    console.error(`[SMOKE TEST FAILED]: ${err.message}`);
    app.exit(1);
  }
}

const isSmokeTest = process.argv.includes('--smoke-test');

if (isSmokeTest) {
  const tempDir = path.join(os.tmpdir(), 'antigravity-smoke-userdata-' + Date.now());
  try { fs.mkdirSync(tempDir, { recursive: true }); } catch (_) {}
  app.setPath('userData', tempDir);

  app.whenReady().then(async () => {
    await runHeadlessSmokeTest();
  });
} else {
  // Single instance lock
  const gotTheLock = app.requestSingleInstanceLock();

  if (!gotTheLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });

    app.whenReady().then(async () => {
      createMainWindow();
      createTray();
      refreshDshWatchers();

      setTimeout(() => {
        scheduleDesktopOracleRefresh(false, 200);
      }, 900);

      setTimeout(async () => {
        await checkForDesktopAppUpdates(false);
      }, 3500);

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createMainWindow();
        }
      });
    });
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit();
  }
});

let desktopOracleTimer = null;

function scheduleDesktopOracleRefresh(force = false, delayMs = 600) {
  if (isSmokeTest || activeEnvTarget === 'dsh') return;
  if (desktopOracleTimer) {
    clearTimeout(desktopOracleTimer);
    desktopOracleTimer = null;
  }
  if (force) {
    engineOracle.invalidateEngineOracleCache();
  }
  desktopOracleTimer = setTimeout(async () => {
    desktopOracleTimer = null;
    if (activeEnvTarget === 'dsh') return;
    try {
      const targetKey = activeEnvTarget === 'ide' ? 'ide' : 'desktop';
      const res = await hostController.refreshAntigravityOracleAsync(workspaceRoots, targetKey, { force });
      if (res && res.updated && mainWindow && !mainWindow.isDestroyed()) {
        const freshData = collectAllData(workspaceRoots);
        mainWindow.webContents.send('from-backend', freshData);
      }
    } catch (e) {
      fsUtils.logDebug(`scheduleDesktopOracleRefresh error: ${e.message}`);
    }
  }, delayMs);
}

/**
 * IPC Message Router (Listening on 'to-backend', responding on 'from-backend')
 */
ipcMain.on('to-backend', async (event, message) => {
  if (!message || typeof message !== 'object') return;
  const cmd = message.command;

  const mutatingCommands = new Set([
    'toggle', 'togglePluginGlobal', 'togglePluginProject',
    'toggleSkillGlobal', 'toggleSkillProject', 'toggleHook', 'toggleMcpServer',
    'createItem', 'deleteItem', 'deleteHook', 'deleteMcpServer',
    'executeMove', 'moveItem', 'connectFolder', 'disconnectFolder',
    'replaceConnectedFolder', 'savePluginMetadata',
    'updatePlugin', 'softApplyIde', 'switchAntigravityProject'
  ]);
  if (mutatingCommands.has(cmd)) {
    engineOracle.invalidateEngineOracleCache();
    scheduleDesktopOracleRefresh(true, 750);
  }

  try {
    switch (cmd) {
      case 'init':
      case 'ready':
      case 'refresh': {
        const data = collectAllData(workspaceRoots);
        event.sender.send('from-backend', data);
        if (appUpdateState && appUpdateState.hasUpdate) {
          event.sender.send('from-backend', {
            command: 'appUpdateAvailable',
            update: appUpdateState
          });
        }
        scheduleDesktopOracleRefresh(cmd === 'refresh', cmd === 'refresh' ? 100 : 500);
        break;
      }

      case 'refreshAntigravityProjects': {
        event.sender.send('from-backend', collectAllData(workspaceRoots));
        break;
      }

      case 'switchEnvironmentTarget': {
        const nextTarget = message.target;
        if (nextTarget === 'desktop' || nextTarget === 'ide' || nextTarget === 'dsh') {
          activeEnvTarget = nextTarget;
          saveActiveEnvTarget(activeEnvTarget);
          fsUtils.setRuntimeTarget(activeEnvTarget);
          refreshDshWatchers();
        }
        event.sender.send('from-backend', collectAllData(workspaceRoots));
        if (activeEnvTarget !== 'dsh') {
          scheduleDesktopOracleRefresh(false, 200);
        }
        break;
      }

      case 'installDshPlugin': {
        const installRes = dshAdapter.installDshPluginToProfile();
        refreshDshWatchers();
        event.sender.send('from-backend', collectAllData(workspaceRoots));
        event.sender.send('from-backend', {
          command: 'dshPluginInstalled',
          profileDir: installRes.profileDir
        });
        break;
      }

      case 'openDshUi': {
        const info = dshAdapter.detectDshInstallation();
        await shell.openExternal(info.dshWebUrl || 'http://127.0.0.1:3080');
        break;
      }

      case 'changeLanguage': {
        if (message.language) {
          activeLanguage = message.language === 'auto'
            ? resolveAutoDesktopLocale()
            : (String(message.language).toLowerCase().split('-')[0] || 'ru');
          saveActiveLanguage(message.language === 'auto' ? 'auto' : activeLanguage);
          vscodeShim._setState({ activeLanguage });
          updateTrayMenu();
          if (mainWindow && !mainWindow.isDestroyed()) {
            loadHydratedHtml(mainWindow, activeLanguage);
          }
        }
        break;
      }

      case 'switchAntigravityProject': {
        const pId = message.projectId;
        if (!pId || pId === '__none__' || pId === '') {
          currentProjectId = null;
          workspaceRoots = [];
          saveSavedProjectSelection(null);
          vscodeShim._setState({ workspaceFolders: [] });
        } else if (pId.startsWith('custom:')) {
          const targetPath = pId.replace('custom:', '').trim();
          if (targetPath && targetPath !== '.' && targetPath !== '..' && path.isAbsolute(targetPath) && fs.existsSync(targetPath)) {
            const abs = path.resolve(targetPath);
            currentProjectId = 'custom:' + abs.toLowerCase();
            workspaceRoots = [abs];
            saveSavedProjectSelection(currentProjectId);
            vscodeShim._setState({ workspaceFolders: workspaceRoots });
          } else {
            projectsService.removeCustomFolder(targetPath);
            currentProjectId = null;
            workspaceRoots = [];
            saveSavedProjectSelection(null);
            vscodeShim._setState({ workspaceFolders: [] });
          }
        } else {
          currentProjectId = pId;
          projectsService.setAntigravityActiveProject(currentProjectId);
          const pData = projectsService.getAntigravityProjects();
          const targetProj = pData.projects.find((p) => p.id === currentProjectId);
          workspaceRoots = (targetProj && targetProj.folders && targetProj.folders.length > 0)
            ? targetProj.folders.map((f) => f.fsPath)
            : [];
          saveSavedProjectSelection(currentProjectId);
          vscodeShim._setState({ workspaceFolders: workspaceRoots });
        }
        refreshDshWatchers();
        event.sender.send('from-backend', collectAllData(workspaceRoots));
        break;
      }

      case 'chooseCustomWorkspaceFolder': {
        if (mainWindow) {
          const res = await dialog.showOpenDialog(mainWindow, {
            properties: ['openDirectory'],
            title: activeLanguage === 'ru' ? 'Выберите пользовательскую рабочую папку' : 'Select Custom Workspace Folder'
          });
          if (!res.canceled && res.filePaths && res.filePaths[0]) {
            const selectedFolder = path.resolve(res.filePaths[0]);
            projectsService.addCustomFolder(selectedFolder);
            currentProjectId = 'custom:' + selectedFolder.toLowerCase();
            workspaceRoots = [selectedFolder];
            saveSavedProjectSelection(currentProjectId);
            vscodeShim._setState({ workspaceFolders: workspaceRoots });
            refreshDshWatchers();
          }
        }
        event.sender.send('from-backend', collectAllData(workspaceRoots));
        break;
      }

      case 'removeCustomWorkspaceFolder':
      case 'removeCustomFolder': {
        const folderToRemove = message.folderPath || message.path || (message.projectId && message.projectId.startsWith('custom:') ? message.projectId.replace('custom:', '') : '');
        if (folderToRemove) {
          projectsService.removeCustomFolder(folderToRemove);
          const normToRemove = path.resolve(folderToRemove).toLowerCase();
          const currentNorm = currentProjectId && currentProjectId.startsWith('custom:')
            ? path.resolve(currentProjectId.replace('custom:', '')).toLowerCase()
            : null;
          if (currentNorm === normToRemove) {
            currentProjectId = null;
            workspaceRoots = [];
            saveSavedProjectSelection(null);
            vscodeShim._setState({ workspaceFolders: [] });
          }
          refreshDshWatchers();
        }
        event.sender.send('from-backend', collectAllData(workspaceRoots));
        break;
      }

      case 'checkAppUpdate': {
        const appUp = await checkForDesktopAppUpdates(true);
        if (appUp && appUp.hasUpdate) {
          event.sender.send('from-backend', {
            command: 'appUpdateAvailable',
            update: appUp
          });
        }
        break;
      }

      default: {
        await hostController.dispatchCommonWebviewCommand(message, {
          target: activeEnvTarget === 'dsh' ? 'dsh' : (activeEnvTarget === 'ide' ? 'ide' : 'desktop'),
          readOnly: activeEnvTarget === 'dsh',
          lang: activeLanguage,
          workspaceRoots,
          emitStartingProgress: true,
          skipAsyncOracle: isSmokeTest || activeEnvTarget === 'dsh',
          sendEvent: (ev) => event.sender.send('from-backend', ev),
          refreshState: async ({ skipFlush = false, emitBeforeInit = null, emitSyncedBeforeInit = false, deferInitToCaller = false } = {}) => {
            if (!skipFlush && activeEnvTarget !== 'dsh') {
              await fsUtils.triggerIdeScannerFlush(workspaceRoots);
            }
            if (emitSyncedBeforeInit) {
              event.sender.send('from-backend', { command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
            }
            if (emitBeforeInit) {
              event.sender.send('from-backend', emitBeforeInit);
            }
            if (!deferInitToCaller) {
              event.sender.send('from-backend', collectAllData(workspaceRoots));
            }
          },
          collectPluginsForUpdates: () => (collectAllData(workspaceRoots).plugins || []).filter((p) => !p.isBuiltin),
          afterCheckUpdates: () => checkForDesktopAppUpdates(false),
          onAsyncOracleRefreshed: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              const refreshedData = collectAllData(workspaceRoots);
              mainWindow.webContents.send('from-backend', refreshedData);
              mainWindow.webContents.send('from-backend', {
                command: 'liveContextData',
                data: scanners.scanIdeLiveContext(true, workspaceRoots, refreshedData)
              });
            }
          },
          pickFolder: async ({ title, purpose }) => {
            if (!mainWindow) return null;
            const properties = purpose === 'move' ? ['openDirectory', 'createDirectory'] : ['openDirectory'];
            const res = await dialog.showOpenDialog(mainWindow, { title, properties });
            return (!res.canceled && res.filePaths && res.filePaths[0]) ? res.filePaths[0] : null;
          },
          openFolder: (dirPath) => openPathInExplorer(dirPath),
          openFile: (filePath) => openFileInDefaultApp(filePath),
          openExternalUrl: (url) => shell.openExternal(url)
        });
        break;
      }
    }
  } catch (err) {
    fsUtils.logDebug(`IPC Handler error [${cmd}]: ${err.message}`);
    event.sender.send('from-backend', {
      command: 'error',
      message: err.message
    });
    try {
      event.sender.send('from-backend', {
        command: 'init',
        ...collectAllData(workspaceRoots)
      });
    } catch (_) {}
  }
});

module.exports = {
  collectAllData,
  getHtmlContent
};

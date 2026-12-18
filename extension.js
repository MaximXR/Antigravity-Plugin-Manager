const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { getTranslation } = require('./locales/translations');
const {
  logDebug,
  getActiveLanguage,
  getActivePluginsPath,
  getActiveSkillsPath,
  getActiveWorkflowsPath,
  setRuntimeTarget,
  cleanupOrphanedExcludesInJsonConfig,
  getAntigravityConfigPath,
  getGlobalPluginsJsonPath,
  getGlobalSkillsJsonPath,
  touchAntigravityConfigs,
  ensureDefaultPluginsFolderInGlobalConfig,
  migrateFromLegacyStorage
} = require('./services/fsUtils');
const {
  scanPlugins,
  scanLocalPlugins,
  scanIdeLiveContext
} = require('./services/scanners');
const engineOracle = require('./services/engineOracle');
const hostController = require('./services/hostController');
const { checkAllUpdates } = require('./services/updater');

setRuntimeTarget('ide');

let activePanel = undefined;
let sidebarProvider = undefined;

// Centralized helper to get current workspace roots
function getWorkspaceRoots() {
  return vscode.workspace.workspaceFolders 
    ? vscode.workspace.workspaceFolders.map(folder => folder.uri.fsPath) 
    : [];
}

// Centralized context data collector via Unified Host Controller
function collectAllData(context) {
  const workspaceFoldersInput = vscode.workspace.workspaceFolders
    ? vscode.workspace.workspaceFolders.map(folder => ({ name: folder.name, fsPath: folder.uri.fsPath }))
    : [];
  const cachedUpdates = context && context.globalState
    ? context.globalState.get('antigravity-plugin-manager.updatesState')
    : null;
  return hostController.collectAntigravityData(workspaceFoldersInput, {
    target: 'ide',
    preserveNonExistentWorkspaces: true,
    updatesState: cachedUpdates
  });
}

class PluginManagerViewProvider {
  constructor(context, statusBarItem) {
    this._context = context;
    this._statusBarItem = statusBarItem;
    this._view = undefined;
  }

  resolveWebviewView(webviewView, context, token) {
    this._view = webviewView;
    sidebarProvider = this;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.file(this._context.extensionPath)]
    };

    const activeLang = getActiveLanguage();
    webviewView.webview.html = getHtmlContentShared(webviewView.webview, this._context, activeLang);

    setupWebviewMessagingShared(webviewView.webview, this._context, this._statusBarItem, () => {
      const data = collectAllData(this._context);
      this.sendInitialData(data);
      sendPanelData(this._context, data);
      updateStatusBarItem(this._statusBarItem, this._context, data);
    });

    this.sendInitialData();
  }

  sendInitialData(precomputedData = null) {
    if (!this._view) return null;
    const data = precomputedData || collectAllData(this._context);
    this._view.webview.postMessage({
      command: 'init',
      ...data
    });
    return data;
  }
}

function sendPanelData(context, precomputedData = null) {
  if (!activePanel) return null;
  const data = precomputedData || collectAllData(context);
  activePanel.webview.postMessage({
    command: 'init',
    ...data
  });
  return data;
}

function updateStatusBarItem(statusBarItem, context, precomputedData = null) {
  if (!statusBarItem) return;

  const config = vscode.workspace.getConfiguration('antigravity-plugin-manager');
  const showSkills = config.get('statusBar.showSkills', true);
  const showRules = config.get('statusBar.showRules', true);
  const format = config.get('statusBar.format', 'icons');
  const iconSet = config.get('statusBar.iconSet', 'extensions_book');
  const lang = getActiveLanguage();

  let iconPlugin = '$(extensions)';
  let iconSkill = '📖';
  let iconRule = '📜';

  if (iconSet === 'extensions_tabs') {
    iconPlugin = '$(extensions)';
    iconSkill = '📑';
    iconRule = '📜';
  } else if (iconSet === 'extensions_notebook') {
    iconPlugin = '$(extensions)';
    iconSkill = '📓';
    iconRule = '📜';
  } else if (iconSet === 'codicons') {
    iconPlugin = '$(extensions)';
    iconSkill = '$(book)';
    iconRule = '$(law)';
  } else if (iconSet === 'plug_book') {
    iconPlugin = '🔌';
    iconSkill = '📖';
    iconRule = '📜';
  } else if (iconSet === 'puzzle_lightbulb') {
    iconPlugin = '🧩';
    iconSkill = '💡';
    iconRule = '📜';
  } else {
    // 'extensions_book' (default)
    iconPlugin = '$(extensions)';
    iconSkill = '📖';
    iconRule = '📜';
  }

  const data = precomputedData || collectAllData(context);
  const plugins = data.plugins || [];
  const activePlugins = plugins.filter(p => p.isEnabled);
  const activePluginsCount = activePlugins.length;
  const totalPluginsCount = plugins.length;

  // 2. Skills
  let activeSkillsCount = 0;
  let totalSkillsCount = 0;
  let activeSkills = [];
  if (showSkills) {
    const allSkills = data.skills || [];
    activeSkills = allSkills.filter(s => s.isEnabled);
    activeSkillsCount = activeSkills.length;
    totalSkillsCount = allSkills.length;
  }

  // 3. Rules
  let activeRulesCount = 0;
  let totalRulesCount = 0;
  let activeRules = [];
  if (showRules) {
    const allRules = data.rules || [];
    activeRules = allRules.filter(r => r.isEnabled);
    activeRulesCount = activeRules.length;
    totalRulesCount = allRules.length;
  }

  // Format parts (icons only, full words, or compact numbers)
  const parts = [];
  const txtPlugins = lang === 'ru' ? 'Плагины' : 'Plugins';
  const txtSkills = lang === 'ru' ? 'Навыки' : 'Skills';
  const txtRules = lang === 'ru' ? 'Правила' : 'Rules';

  if (format === 'detailed') {
    parts.push(`${txtPlugins}: ${activePluginsCount}/${totalPluginsCount}`);
    if (showSkills) parts.push(`${txtSkills}: ${activeSkillsCount}/${totalSkillsCount}`);
    if (showRules) parts.push(`${txtRules}: ${activeRulesCount}/${totalRulesCount}`);
  } else if (format === 'compact') {
    parts.push(`${activePluginsCount}/${totalPluginsCount}`);
    if (showSkills) parts.push(`${activeSkillsCount}/${totalSkillsCount}`);
    if (showRules) parts.push(`${activeRulesCount}/${totalRulesCount}`);
  } else {
    // 'icons' (default) or legacy 'short'
    parts.push(`${iconPlugin} ${activePluginsCount}/${totalPluginsCount}`);
    if (showSkills) parts.push(`${iconSkill} ${activeSkillsCount}/${totalSkillsCount}`);
    if (showRules) parts.push(`${iconRule} ${activeRulesCount}/${totalRulesCount}`);
  }

  statusBarItem.text = parts.join(' | ');

  // Rich Markdown Tooltip
  const md = new vscode.MarkdownString('', true);
  md.isTrusted = true;
  md.supportThemeIcons = true;
  const titleContext = lang === 'ru' ? 'Контекст Antigravity' : 'Antigravity Context';
  md.appendMarkdown(`### ${iconPlugin} ${titleContext}\n\n`);

  const titlePlugins = lang === 'ru' ? 'Плагины' : 'Plugins';
  const noPluginsText = lang === 'ru' ? '*(Нет активных плагинов)*' : '*(No active plugins)*';
  md.appendMarkdown(`**${iconPlugin} ${titlePlugins} (${activePluginsCount}/${totalPluginsCount}):**\n`);
  if (activePlugins.length > 0) {
    for (const p of activePlugins) {
      md.appendMarkdown(`- $(check) **${p.displayName || p.name}** ${p.version ? '`v' + p.version + '`' : ''}\n`);
    }
  } else {
    md.appendMarkdown(`- ${noPluginsText}\n`);
  }

  if (showSkills) {
    const titleSkills = lang === 'ru' ? 'Навыки' : 'Skills';
    const noSkillsText = lang === 'ru' ? '*(Нет активных навыков)*' : '*(No active skills)*';
    md.appendMarkdown(`\n**${iconSkill} ${titleSkills} (${activeSkillsCount}/${totalSkillsCount}):**\n`);
    if (activeSkills.length > 0) {
      const displaySkills = activeSkills.slice(0, 15);
      for (const s of displaySkills) {
        md.appendMarkdown(`- ${iconSkill} \`/${s.name}\`${s.displayName && s.displayName !== s.name ? ' — ' + s.displayName : ''}\n`);
      }
      if (activeSkills.length > 15) {
        const moreText = lang === 'ru' ? `*...и еще ${activeSkills.length - 15}*` : `*...and ${activeSkills.length - 15} more*`;
        md.appendMarkdown(`- ${moreText}\n`);
      }
    } else {
      md.appendMarkdown(`- ${noSkillsText}\n`);
    }
  }

  if (showRules) {
    const titleRules = lang === 'ru' ? 'Правила' : 'Rules';
    const noRulesText = lang === 'ru' ? '*(Нет активных правил)*' : '*(No active rules)*';
    md.appendMarkdown(`\n**${iconRule} ${titleRules} (${activeRulesCount}/${totalRulesCount}):**\n`);
    if (activeRules.length > 0) {
      for (const r of activeRules) {
        md.appendMarkdown(`- ${iconRule} \`@${r.displayName || r.name}\`\n`);
      }
    } else {
      md.appendMarkdown(`- ${noRulesText}\n`);
    }
  }

  const clickHelp = lang === 'ru' ? '*Нажмите, чтобы открыть Antigravity Plugin Manager*' : '*Click to open Antigravity Plugin Manager*';
  md.appendMarkdown(`\n---\n${clickHelp}`);
  statusBarItem.tooltip = md;
}

async function revealOrOpenFolder(folderPath) {
  if (!folderPath) return;
  let target = folderPath;
  try {
    if (fs.existsSync(target)) {
      const stat = fs.statSync(target);
      if (!stat.isDirectory()) {
        target = path.dirname(target);
      }
    }
  } catch (e) {
    // keep target as is
  }

  // 1. Try native vscode.env.openExternal (opens directly INSIDE the directory in OS file manager)
  try {
    const success = await vscode.env.openExternal(vscode.Uri.file(target));
    if (success) return;
  } catch (err) {
    logDebug(`revealOrOpenFolder openExternal failed: ${err.message}`);
  }

  // 2. Direct OS file manager launch (navigates directly into the target directory)
  try {
    const { spawn } = require('child_process');
    if (process.platform === 'win32') {
      const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
      return;
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [target], { detached: true, stdio: 'ignore' });
      child.unref();
      return;
    } else {
      const child = spawn('xdg-open', [target], { detached: true, stdio: 'ignore' });
      child.unref();
      return;
    }
  } catch (err2) {
    logDebug(`revealOrOpenFolder OS spawn failed: ${err2.message}`);
  }

  // 3. Fallback to revealFileInOS if other methods fail
  try {
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(target));
  } catch (e) {
    vscode.window.showErrorMessage('Failed to open folder: ' + e.message);
  }
}

async function triggerIdeScannerFlush() {
  try {
    touchAntigravityConfigs();
    await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
  } catch (e) {
    logDebug(`triggerIdeScannerFlush error: ${e.message}`);
  }
}

let ideFlushTimer = null;
let ideFlushSettledTimer = null;
let engineOracleTimer = null;

function scheduleEngineOracleVerification(context, statusBarItem, force = false, delayMs = 700) {
  if (engineOracleTimer) {
    clearTimeout(engineOracleTimer);
    engineOracleTimer = null;
  }
  if (force) {
    engineOracle.invalidateEngineOracleCache();
  }
  engineOracleTimer = setTimeout(async () => {
    engineOracleTimer = null;
    try {
      const res = await hostController.refreshAntigravityOracleAsync(getWorkspaceRoots(), 'ide', { force });
      if (res && res.updated) {
        const fresh = collectAllData(context);
        if (sidebarProvider) sidebarProvider.sendInitialData(fresh);
        sendPanelData(context, fresh);
        updateStatusBarItem(statusBarItem, context, fresh);
      }
    } catch (e) {
      logDebug(`scheduleEngineOracleVerification error: ${e.message}`);
    }
  }, delayMs);
}

function broadcastSyncStatus(state, etaMs = 0, skillsCount = 0) {
  const msg = {
    command: 'syncStatus',
    state,
    etaMs,
    skillsCount
  };
  if (activePanel) {
    activePanel.webview.postMessage(msg);
  }
  if (sidebarProvider && sidebarProvider._view) {
    sidebarProvider._view.webview.postMessage(msg);
  }
}

function broadcastToAllWebviews(msg) {
  if (activePanel) {
    activePanel.webview.postMessage(msg);
  }
  if (sidebarProvider && sidebarProvider._view) {
    sidebarProvider._view.webview.postMessage(msg);
  }
}

function scheduleIdeScannerFlush(delayMs = 600, customEtaMs = 0, skillsCount = 0) {
  if (ideFlushTimer) {
    clearTimeout(ideFlushTimer);
    ideFlushTimer = null;
  }
  if (ideFlushSettledTimer) {
    clearTimeout(ideFlushSettledTimer);
    ideFlushSettledTimer = null;
  }

  const indexingSettleMs = customEtaMs > 0 ? Math.max(1500, customEtaMs - delayMs) : 1500;
  const totalEtaMs = delayMs + indexingSettleMs;
  broadcastSyncStatus('syncing', totalEtaMs, skillsCount);

  ideFlushTimer = setTimeout(async () => {
    ideFlushTimer = null;
    await triggerIdeScannerFlush();

    ideFlushSettledTimer = setTimeout(() => {
      ideFlushSettledTimer = null;
      broadcastSyncStatus('synced');
    }, indexingSettleMs);
  }, delayMs);
}

async function immediateIdeScannerFlush() {
  if (ideFlushTimer) {
    clearTimeout(ideFlushTimer);
    ideFlushTimer = null;
  }
  if (ideFlushSettledTimer) {
    clearTimeout(ideFlushSettledTimer);
    ideFlushSettledTimer = null;
  }

  const indexingSettleMs = 1500;
  broadcastSyncStatus('syncing', indexingSettleMs);

  await triggerIdeScannerFlush();

  ideFlushSettledTimer = setTimeout(() => {
    ideFlushSettledTimer = null;
    broadcastSyncStatus('synced');
  }, indexingSettleMs);
}

async function openFileInVsCodeEditor(targetPath) {
  if (!targetPath || !fs.existsSync(targetPath)) {
    vscode.window.showWarningMessage('File does not exist: ' + (targetPath || ''));
    return;
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
  const extConfig = vscode.workspace.getConfiguration('antigravity-plugin-manager');
  const openColumnPref = extConfig.get('editorOpenColumn', 'active');
  let targetViewColumn = vscode.ViewColumn.Active;
  if (openColumnPref === 'beside' && activePanel && activePanel.viewColumn) {
    targetViewColumn = vscode.ViewColumn.Beside;
  } else if (activePanel && activePanel.viewColumn) {
    targetViewColumn = activePanel.viewColumn;
  }
  await vscode.window.showTextDocument(doc, { viewColumn: targetViewColumn, preview: false });
}

function setupWebviewMessagingShared(webview, context, statusBarItem, onUpdate) {
  const notifyAndUpdate = async (isImmediate = false, etaMs = 0, skillsCount = 0) => {
    engineOracle.invalidateEngineOracleCache();
    onUpdate();
    scheduleEngineOracleVerification(context, statusBarItem, isImmediate, isImmediate ? 150 : 800);
    if (isImmediate) {
      await immediateIdeScannerFlush();
    } else {
      scheduleIdeScannerFlush(600, etaMs, skillsCount);
    }
  };

  webview.onDidReceiveMessage(async (message) => {
    if (!message || typeof message !== 'object') return;
    const lang = getActiveLanguage();
    logDebug(`setupWebviewMessagingShared: Received command '${message.command}'`);

    switch (message.command) {
      case 'changeLanguage':
        try {
          await vscode.workspace.getConfiguration('antigravity-plugin-manager').update('language', message.language, vscode.ConfigurationTarget.Global);
        } catch (e) {
          vscode.window.showErrorMessage('Failed to change language: ' + e.message);
        }
        return;

      case 'ready':
        onUpdate();
        scheduleEngineOracleVerification(context, statusBarItem, false, 400);
        return;

      case 'refresh':
        await notifyAndUpdate(true);
        return;

      default:
        break;
    }

    try {
      await hostController.dispatchCommonWebviewCommand(message, {
        target: 'ide',
        lang,
        workspaceRoots: getWorkspaceRoots(),
        updateContext: context,
        requireMatchedPlugin: true,
        sendEvent: (ev) => webview.postMessage(ev),
        broadcastEvent: (ev) => broadcastToAllWebviews(ev),
        refreshState: async ({ immediate = false, etaMs = 0, skillsCount = 0, skipFlush = false, emitBeforeInit = null } = {}) => {
          if (skipFlush) {
            onUpdate();
            if (emitBeforeInit) webview.postMessage(emitBeforeInit);
            return;
          }
          await notifyAndUpdate(immediate, etaMs, skillsCount);
          if (emitBeforeInit) webview.postMessage(emitBeforeInit);
        },
        collectPluginsForUpdates: () => {
          const roots = getWorkspaceRoots();
          return [...scanPlugins(getActivePluginsPath(), roots), ...scanLocalPlugins(roots)];
        },
        afterCheckUpdates: (updatesState) => {
          if (updatesState && updatesState.totalAvailableUpdates > 0) {
            vscode.window.showInformationMessage(getTranslation('updatesFound', lang).replace('{count}', updatesState.totalAvailableUpdates));
          } else {
            vscode.window.showInformationMessage(getTranslation('allUpToDate', lang));
          }
        },
        withUpdateProgress: (title, fn) => vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title, cancellable: false },
          (progress) => fn((msg) => progress.report({ message: msg }))
        ),
        afterPluginUpdated: (targetTitle, newVersion) => {
          const successMsg = getTranslation('updateSuccess', lang).replace('{name}', targetTitle).replace('{version}', newVersion || '');
          const softBtn = getTranslation('softApplyBtn', lang);
          vscode.window.showInformationMessage(successMsg, softBtn).then((sel) => {
            if (sel === softBtn) vscode.commands.executeCommand('antigravity-plugin-manager.softApply');
          });
        },
        restartLanguageServer: async () => {
          if (ideFlushTimer) { clearTimeout(ideFlushTimer); ideFlushTimer = null; }
          if (ideFlushSettledTimer) { clearTimeout(ideFlushSettledTimer); ideFlushSettledTimer = null; }
          try {
            await vscode.commands.executeCommand('antigravity.restartLanguageServer');
            logDebug('softApplyIde: antigravity.restartLanguageServer executed successfully');
          } catch (cmdErr) {
            logDebug(`softApplyIde: command error or unavailable: ${cmdErr.message}`);
            await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
          }
          broadcastSyncStatus('synced');
          vscode.window.setStatusBarMessage(getTranslation('softApplySuccess', lang), 4000);
        },
        onAsyncOracleRefreshed: () => {
          const refreshedCtx = scanIdeLiveContext(true, getWorkspaceRoots());
          webview.postMessage({ command: 'liveContextData', data: refreshedCtx });
          onUpdate();
        },
        pickFolder: async ({ title, openLabel }) => {
          const uris = await vscode.window.showOpenDialog({
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            title,
            openLabel
          });
          return uris && uris[0] ? uris[0].fsPath : null;
        },
        pickConnectConfigType: async () => {
          const pick = await vscode.window.showQuickPick([
            { label: `$(extensions) ${getTranslation('typePlugins', lang)}`, value: 'plugins' },
            { label: `$(zap) ${getTranslation('typeSkills', lang)}`, value: 'skills' }
          ], { placeHolder: getTranslation('selectConfigType', lang) });
          return pick ? pick.value : null;
        },
        openFolder: async (dirPath) => {
          if (dirPath && fs.existsSync(dirPath)) {
            await revealOrOpenFolder(dirPath);
          } else {
            vscode.window.showWarningMessage(
              lang === 'ru'
                ? `Папка не существует на диске: ${dirPath || ''}`
                : `Folder does not exist on disk: ${dirPath || ''}`
            );
          }
        },
        openFile: (filePath) => openFileInVsCodeEditor(filePath),
        openExternalUrl: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
        promptChoice: (warnMsg, buttons) => vscode.window.showWarningMessage(warnMsg, { modal: true }, ...buttons),
        notifyInfo: (msg) => vscode.window.showInformationMessage(msg),
        notifyWarn: (msg) => vscode.window.showWarningMessage(msg),
        notifyError: (msg) => vscode.window.showErrorMessage(msg)
      });
    } catch (err) {
      logDebug(`IPC Handler error [${message.command}]: ${err.message}`);
      vscode.window.showErrorMessage(err.message);
      webview.postMessage({ command: 'error', message: err.message });
      onUpdate();
    }
  });
}

function openPluginManagerPanel(context, statusBarItem) {
  const lang = getActiveLanguage();
  if (activePanel) {
    activePanel.reveal(vscode.ViewColumn.One);
    sendPanelData(context);
    return;
  }

  activePanel = vscode.window.createWebviewPanel(
    'antigravity-plugin-manager-panel',
    getTranslation('title', lang),
    vscode.ViewColumn.One,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.file(context.extensionPath)]
    }
  );

  activePanel.webview.html = getHtmlContentShared(activePanel.webview, context, lang);

  setupWebviewMessagingShared(activePanel.webview, context, statusBarItem, () => {
    const data = collectAllData(context);
    sendPanelData(context, data);
    if (sidebarProvider) sidebarProvider.sendInitialData(data);
    updateStatusBarItem(statusBarItem, context, data);
  });

  activePanel.onDidDispose(() => {
    activePanel = undefined;
  }, null, context.subscriptions);

  sendPanelData(context);
}

function activate(context) {
  const isAntigravity = vscode.env.appName === 'Antigravity IDE' || (vscode.env.appName && vscode.env.appName.includes('Antigravity'));
  if (!isAntigravity) {
    vscode.window.showErrorMessage('Antigravity Plugin Manager is designed exclusively for Antigravity IDE and is not supported in standard VS Code.');
    return;
  }

  logDebug('Antigravity Plugin Manager activating...');

  const activePluginsPath = getActivePluginsPath();
  const activeSkillsPath = getActiveSkillsPath();
  const activeWorkflowsPath = getActiveWorkflowsPath();

  [
    activePluginsPath, activeSkillsPath, activeWorkflowsPath
  ].forEach(p => {
    if (!fs.existsSync(p)) {
      try { fs.mkdirSync(p, { recursive: true }); } catch (e) {}
    }
  });

  // Automatic migration from legacy storage/junctions to native config
  try {
    const migration = migrateFromLegacyStorage(context);
    if (migration && migration.migratedPlugins && migration.migratedPlugins.length > 0) {
      const msg = getActiveLanguage() === 'ru'
        ? `Миграция завершена: ${migration.migratedPlugins.length} плагинов перемещены из storage в ~/.gemini/config/plugins/ и отключены в config.json.`
        : `Migration complete: ${migration.migratedPlugins.length} plugins migrated from storage to ~/.gemini/config/plugins/ and disabled in config.json.`;
      vscode.window.showInformationMessage(msg);
    }
  } catch (migErr) {
    logDebug('Migration error: ' + migErr.message);
  }

  // Ensure default plugins folder is preserved in config if external repos exist
  ensureDefaultPluginsFolderInGlobalConfig();

  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 101);
  statusBarItem.command = 'antigravity-plugin-manager.open';
  updateStatusBarItem(statusBarItem, context);
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  const provider = new PluginManagerViewProvider(context, statusBarItem);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('antigravity-plugin-manager.view', provider)
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('antigravity-plugin-manager.open', () => {
      openPluginManagerPanel(context, statusBarItem);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('antigravity-plugin-manager.refresh', async () => {
      await immediateIdeScannerFlush();
      const data = collectAllData(context);
      if (provider) provider.sendInitialData(data);
      sendPanelData(context, data);
      updateStatusBarItem(statusBarItem, context, data);
      vscode.window.showInformationMessage(getActiveLanguage() === 'ru' ? 'Список обновлен' : 'List refreshed');
    }),
    vscode.commands.registerCommand('antigravity-plugin-manager.softApply', async () => {
      if (ideFlushTimer) {
        clearTimeout(ideFlushTimer);
        ideFlushTimer = null;
      }
      if (ideFlushSettledTimer) {
        clearTimeout(ideFlushSettledTimer);
        ideFlushSettledTimer = null;
      }
      ensureDefaultPluginsFolderInGlobalConfig();
      touchAntigravityConfigs();
      try {
        await vscode.commands.executeCommand('antigravity.restartLanguageServer');
      } catch (e) {
        await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
      }
      broadcastSyncStatus('synced');
      const lang = getActiveLanguage();
      vscode.window.setStatusBarMessage(getTranslation('softApplySuccess', lang), 4000);
      if (provider) provider.sendInitialData();
      sendPanelData(context);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('antigravity-plugin-manager.refreshStatusBar', () => {
      updateStatusBarItem(statusBarItem, context);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('antigravity-plugin-manager.openConfigJson', () => {
      const cfgPath = getAntigravityConfigPath();
      if (fs.existsSync(cfgPath)) {
        vscode.workspace.openTextDocument(vscode.Uri.file(cfgPath)).then(doc => vscode.window.showTextDocument(doc));
      } else {
        vscode.window.showWarningMessage('Config file does not exist: ' + cfgPath);
      }
    }),
    vscode.commands.registerCommand('antigravity-plugin-manager.openPluginsJson', () => {
      const pJsonPath = getGlobalPluginsJsonPath();
      if (!fs.existsSync(pJsonPath)) {
        fs.mkdirSync(path.dirname(pJsonPath), { recursive: true });
        fs.writeFileSync(pJsonPath, JSON.stringify({ entries: [] }, null, 2), 'utf8');
      }
      vscode.workspace.openTextDocument(vscode.Uri.file(pJsonPath)).then(doc => vscode.window.showTextDocument(doc));
    }),
    vscode.commands.registerCommand('antigravity-plugin-manager.openSkillsJson', () => {
      const sJsonPath = getGlobalSkillsJsonPath();
      if (!fs.existsSync(sJsonPath)) {
        fs.mkdirSync(path.dirname(sJsonPath), { recursive: true });
        fs.writeFileSync(sJsonPath, JSON.stringify({ entries: [], exclude: [] }, null, 2), 'utf8');
      }
      vscode.workspace.openTextDocument(vscode.Uri.file(sJsonPath)).then(doc => vscode.window.showTextDocument(doc));
    }),
    vscode.commands.registerCommand('antigravity-plugin-manager.checkUpdates', async () => {
      const workspaceRoots = getWorkspaceRoots();
      const plugins = scanPlugins(getActivePluginsPath(), workspaceRoots);
      const localPlugins = scanLocalPlugins(workspaceRoots);
      const allPlugins = [...plugins, ...localPlugins];
      try {
        const updatesState = await checkAllUpdates(allPlugins, context);
        broadcastToAllWebviews({ command: 'updatesChecked', updatesState });
        const lang = getActiveLanguage();
        if (updatesState.totalAvailableUpdates > 0) {
          vscode.window.showInformationMessage(
            getTranslation('updatesFound', lang).replace('{count}', updatesState.totalAvailableUpdates)
          );
        } else {
          vscode.window.showInformationMessage(getTranslation('allUpToDate', lang));
        }
      } catch (err) {
        vscode.window.showErrorMessage(`Update check failed: ${err.message}`);
      }
    })
  );

  // Background Auto-check on Startup / Scheduled Interval
  function scheduleBackgroundUpdateCheck() {
    const config = vscode.workspace.getConfiguration('antigravity-plugin-manager');
    const autoCheckMode = config.get('updates.autoCheck', 'daily');
    if (autoCheckMode === 'never') return;

    const cached = context.globalState.get('antigravity-plugin-manager.updatesState');
    const lastCheck = cached && cached.lastCheckedAt ? cached.lastCheckedAt : 0;
    const now = Date.now();

    let intervalMs = 24 * 60 * 60 * 1000; // daily
    if (autoCheckMode === 'hourly') intervalMs = 60 * 60 * 1000;
    else if (autoCheckMode === 'weekly') intervalMs = 7 * 24 * 60 * 60 * 1000;
    else if (autoCheckMode === 'startup') intervalMs = 0; // always on startup

    if (now - lastCheck >= intervalMs) {
      setTimeout(async () => {
        try {
          const workspaceRoots = getWorkspaceRoots();
          const plugins = scanPlugins(getActivePluginsPath(), workspaceRoots);
          const localPlugins = scanLocalPlugins(workspaceRoots);
          const allPlugins = [...plugins, ...localPlugins];
          const updates = await checkAllUpdates(allPlugins, context);
          broadcastToAllWebviews({ command: 'updatesChecked', updatesState: updates });
          if (updates.totalAvailableUpdates > 0) {
            const curLang = getActiveLanguage();
            vscode.window.showInformationMessage(
              curLang === 'ru'
                ? `Antigravity: доступно обновлений плагинов: ${updates.totalAvailableUpdates}!`
                : `Antigravity: ${updates.totalAvailableUpdates} plugin update(s) available!`
            );
          }
        } catch (e) {
          logDebug(`Background update check error: ${e.message}`);
        }
      }, 3500);
    }
  }
  scheduleBackgroundUpdateCheck();

  vscode.workspace.onDidChangeConfiguration(e => {
    const activeLang = getActiveLanguage();
    if (e.affectsConfiguration('antigravity-plugin-manager.language') ||
        e.affectsConfiguration('antigravity-plugin-manager.editorOpenColumn')) {
      if (activePanel) {
        activePanel.webview.html = getHtmlContentShared(activePanel.webview, context, activeLang);
        sendPanelData(context);
      }
      if (provider && provider._view) {
        provider._view.webview.html = getHtmlContentShared(provider._view.webview, context, activeLang);
        provider.sendInitialData();
      }
    }
    if (e.affectsConfiguration('antigravity-plugin-manager.statusBar') ||
        e.affectsConfiguration('antigravity-plugin-manager.language')) {
      updateStatusBarItem(statusBarItem, context);
    }
  }, null, context.subscriptions);

  logDebug('Antigravity Plugin Manager activated successfully.');
}

function deactivate() {
  logDebug('Antigravity Plugin Manager deactivated.');
}

function getHtmlContentShared(webview, context, lang) {
  const extPath = context && context.extensionPath ? context.extensionPath : __dirname;
  const configLang = vscode.workspace.getConfiguration('antigravity-plugin-manager').get('language', 'auto');
  return hostController.composeHydratedWebviewHtml({
    webviewDir: path.join(extPath, 'webview'),
    lang,
    configLang
  });
}

module.exports = {
  activate,
  deactivate
};

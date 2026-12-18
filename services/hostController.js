'use strict';

/**
 * services/hostController.js
 * Unified Host Controller shared across all 3 host targets:
 *   1. Antigravity IDE Extension (`extension.js`)
 *   2. AI Skill & Plugin Manager Desktop (`desktop/main.js`)
 *   3. DeepSeek Harness Plugin RPC (`dsh/host/webview-rpc.js`)
 *
 * Centralizes data collection, HTML hydration, async Engine Oracle refreshes,
 * 3-Tier Move dispatching, and ~38 shared Webview <-> Backend IPC commands.
 */

const fs = require('fs');
const path = require('path');
const fsUtils = require('./fsUtils');
const webviewAssembler = require('./webviewAssembler');
const moveDestinations = require('./moveDestinations');
const scanners = require('./scanners');
const actions = require('./actions');
const engineOracle = require('./engineOracle');
const updater = require('./updater');
const dshAdapter = require('./dshAdapter');

let translationsModule;
try {
  translationsModule = require('../locales/translations');
} catch (_) {
  try {
    translationsModule = require('./locales/translations');
  } catch (__) {}
}
const translations = (translationsModule && translationsModule.translations) || {};
const getTranslation = (translationsModule && translationsModule.getTranslation)
  || ((key, lang = 'en') => ((translations[lang] || translations.en || {})[key] || key));

const READ_ONLY_BLOCKED_COMMANDS = new Set([
  'togglePluginGlobal',
  'togglePluginProject',
  'toggleSkillGlobal',
  'toggleSkillProject',
  'updateSkillMarks',
  'toggleMcpServer',
  'deleteMcpServer',
  'toggleHook',
  'deleteHook',
  'createItem',
  'deleteItem',
  'requestMove',
  'requestMoveTargets',
  'executeMove',
  'moveItem',
  'savePluginMetadata',
  'connectFolder',
  'addCustomFolder',
  'disconnectFolder',
  'replaceConnectedFolder',
  'softApplyIde',
  'updatePlugin'
]);

function normalizeWorkspaceFolders(workspaceRoots = [], preserveNonExistent = false) {
  const workspaceFolders = (workspaceRoots || [])
    .map((r) => {
      let fsPath = typeof r === 'string' ? r : (r && (r.fsPath || (r.uri && r.uri.fsPath))) || '';
      if (fsPath && !path.isAbsolute(fsPath)) {
        fsPath = path.resolve(fsPath);
      }
      const name = typeof r === 'string'
        ? (path.basename(fsPath) || fsPath)
        : ((r && r.name) || path.basename(fsPath) || fsPath);
      return { name, fsPath };
    })
    .filter((w) => {
      if (!w.fsPath || w.fsPath === '.' || w.fsPath === '..') return false;
      return preserveNonExistent ? true : fs.existsSync(w.fsPath);
    });

  const validRoots = workspaceFolders.map((w) => w.fsPath).filter(Boolean);
  return { workspaceFolders, validRoots };
}

function collectAntigravityData(workspaceRoots = [], options = {}) {
  const target = options.target === 'ide' ? 'ide' : 'desktop';
  const preserveNonExistent = Boolean(options.preserveNonExistentWorkspaces);
  const { workspaceFolders, validRoots } = normalizeWorkspaceFolders(workspaceRoots, preserveNonExistent);

  const activePluginsPath = fsUtils.getActivePluginsPath();
  const activeSkillsPath = fsUtils.getActiveSkillsPath();
  const activeWorkflowsPath = fsUtils.getActiveWorkflowsPath();

  // 1. Plugins
  const globalPlugins = scanners.scanPlugins(activePluginsPath, validRoots, target);
  const builtinPlugins = scanners.scanBuiltinPlugins(validRoots, target);
  const seenPluginPaths = new Set([
    ...globalPlugins.map((p) => path.normalize(p.physicalPath).toLowerCase()),
    ...builtinPlugins.map((p) => path.normalize(p.physicalPath).toLowerCase())
  ]);
  const localPlugins = scanners.scanLocalPlugins(validRoots, seenPluginPaths, target);
  localPlugins.sort((a, b) => (a.displayName || a.name || '').localeCompare(b.displayName || b.name || ''));
  const plugins = [...globalPlugins, ...localPlugins, ...builtinPlugins];

  // 2. Skills
  const builtinSkills = scanners.scanBuiltinSkills(target);
  const globalSkills = scanners.scanSkills(activeSkillsPath, validRoots);
  const seenSkillPaths = new Set([
    ...builtinSkills.map((s) => path.normalize(s.physicalPath).toLowerCase()),
    ...globalSkills.map((s) => path.normalize(s.physicalPath).toLowerCase())
  ]);
  const localSkills = scanners.scanLocalSkills(validRoots, seenSkillPaths);
  localSkills.sort((a, b) => (a.displayName || a.name || '').localeCompare(b.displayName || b.name || ''));
  const pluginSkills = [];
  for (const p of plugins) {
    if (Array.isArray(p.skills) && p.skills.length > 0) {
      p.skills = p.skills.map((s) => ({
        ...s,
        pluginId: p.id,
        pluginName: p.displayName || p.name,
        isPlugin: true,
        isEnabled: Boolean(p.isEnabled)
      }));
      for (const s of p.skills) {
        pluginSkills.push({ ...s, id: `plugin-${p.id}-${s.id}` });
      }
    }
  }
  const skills = [...globalSkills, ...localSkills, ...builtinSkills, ...pluginSkills];

  // 3. Workflows
  const builtinWorkflows = scanners.scanBuiltinWorkflows(target);
  const globalWorkflows = scanners.scanWorkflows(activeWorkflowsPath);
  const localWorkflows = scanners.scanLocalWorkflows(validRoots);
  localWorkflows.sort((a, b) => (a.displayName || a.name || '').localeCompare(b.displayName || b.name || ''));
  const pluginWorkflows = [];
  for (const p of plugins) {
    if (Array.isArray(p.workflows) && p.workflows.length > 0) {
      p.workflows = p.workflows.map((w) => ({
        ...w,
        pluginId: p.id,
        pluginName: p.displayName || p.name,
        isPlugin: true,
        isEnabled: Boolean(p.isEnabled)
      }));
      for (const w of p.workflows) {
        pluginWorkflows.push({ ...w, id: `plugin-${p.id}-${w.id}` });
      }
    }
  }
  const workflows = [...globalWorkflows, ...localWorkflows, ...builtinWorkflows, ...pluginWorkflows];

  // 4. Rules, MCP servers, hooks
  const rules = scanners.scanAllRules(validRoots, plugins, target);
  const mcpServers = scanners.scanAllMcpServers(validRoots, plugins, target);
  const hooks = scanners.scanAllHooks(validRoots, plugins, target);

  try {
    engineOracle.applyEngineOracleToData({ plugins, skills, rules, mcpServers }, target);
  } catch (e) {
    fsUtils.logDebug(`applyEngineOracleToData (${target}) error: ${e.message}`);
  }

  const stats = scanners.getContextStats(plugins, skills, workflows, rules, mcpServers, hooks);
  const connectedFolders = scanners.getConnectedFolders(validRoots);

  let liveContext = { available: false };
  try {
    liveContext = scanners.scanIdeLiveContext(false, validRoots, { plugins, skills, rules, mcpServers }, target);
  } catch (e) {
    fsUtils.logDebug(`scanIdeLiveContext (${target}) error: ${e.message}`);
  }

  return {
    plugins,
    skills,
    workflows,
    rules,
    mcpServers,
    hooks,
    stats,
    connectedFolders,
    conflicts: [],
    workspaceFolders,
    liveContext,
    ruleByteLimit: fsUtils.RULE_PER_FILE_BYTE_LIMIT,
    updatesState: options.updatesState !== undefined ? options.updatesState : null,
    ...(options.extraPayload || {})
  };
}

async function refreshAntigravityOracleAsync(workspaceRoots = [], target = 'desktop', options = {}) {
  const targetKey = target === 'ide' ? 'ide' : 'desktop';
  const { validRoots } = normalizeWorkspaceFolders(workspaceRoots);
  const gPlugins = scanners.scanPlugins(fsUtils.getActivePluginsPath(), validRoots, targetKey);
  const bPlugins = scanners.scanBuiltinPlugins(validRoots, targetKey);
  const seen = new Set([
    ...gPlugins.map((p) => path.normalize(p.physicalPath).toLowerCase()),
    ...bPlugins.map((p) => path.normalize(p.physicalPath).toLowerCase())
  ]);
  const lPlugins = scanners.scanLocalPlugins(validRoots, seen, targetKey);
  return engineOracle.refreshEngineOracleAsync([...gPlugins, ...lPlugins, ...bPlugins], options);
}

function composeHydratedWebviewHtml({
  webviewDir,
  lang = 'ru',
  configLang = 'auto',
  htmlTransform = null,
  extraBridgeScript = ''
}) {
  const htmlPath = path.join(webviewDir, 'index.html');
  const cssPath = path.join(webviewDir, 'style.css');

  let html = fs.readFileSync(htmlPath, 'utf8');
  const css = fs.readFileSync(cssPath, 'utf8');
  const js = webviewAssembler.getWebviewScript(webviewDir);

  html = webviewAssembler.hydrateWebviewHtml(html, lang, configLang);
  if (typeof htmlTransform === 'function') {
    html = htmlTransform(html);
  }

  const langKey = String(lang || 'ru').toLowerCase().split('-')[0] || 'ru';
  const dict = translations[langKey] || translations.en || translations.ru || {};
  const safeDictJson = JSON.stringify(dict).replace(/<\//g, '<\\/');
  const ruleLimit = Number(fsUtils.RULE_PER_FILE_BYTE_LIMIT) || 24000;
  const headScript = `<script>\nwindow.LANG = ${JSON.stringify(langKey)};\nwindow.I18N = ${safeDictJson};\nwindow.RULE_PER_FILE_BYTE_LIMIT = ${ruleLimit};\n${extraBridgeScript}\n</script>`;

  html = html.replace('<!-- INJECT_STYLE -->', () => `<style>\n${css}\n</style>`);
  html = html.replace('<!-- INJECT_SCRIPT -->', () => `${headScript}\n<script>\n${js}\n</script>`);
  return html;
}

async function dispatchMoveCommand(message, { workspaceRoots = [], lang = 'en', explicitDshPaths = null } = {}) {
  const cmd = String((message && message.command) || '');
  const isExecuteOnly = cmd === 'executeMove' || cmd === 'moveItem';

  if (message && message.targetDir && message.physicalPath) {
    const moveRes = await actions.moveItem(message.physicalPath, message.targetDir, {
      lang,
      overwrite: Boolean(message.overwrite),
      category: message.category,
      itemId: message.itemId,
      enableInWorkspaceRoot: message.enableInWorkspaceRoot
    });

    if (!moveRes.success) {
      if (moveRes.conflict) {
        return {
          kind: 'conflict',
          event: {
            command: 'moveConflict',
            conflict: true,
            message: moveRes.message,
            filename: moveRes.filename,
            targetPath: moveRes.targetPath
          }
        };
      }
      const errMsg = moveRes.message || 'Failed to move resource';
      return {
        kind: 'error',
        message: errMsg,
        event: { command: 'error', message: errMsg }
      };
    }

    return {
      kind: 'moved',
      filename: moveRes.filename,
      targetPath: moveRes.targetPath,
      event: {
        command: 'moveComplete',
        filename: moveRes.filename
      }
    };
  }

  if (isExecuteOnly) {
    return { kind: 'noop' };
  }

  const movePayload = explicitDshPaths ? { ...message, explicitDshPaths } : message;
  const targetRes = moveDestinations.getMoveDestinations(movePayload, workspaceRoots, lang);
  if (!targetRes.success && targetRes.isProtected) {
    return {
      kind: 'error',
      isProtected: true,
      message: targetRes.message,
      event: { command: 'error', message: targetRes.message }
    };
  }

  return {
    kind: 'targets',
    data: targetRes,
    event: {
      command: 'moveTargetsResponse',
      ...targetRes,
      data: targetRes
    }
  };
}

function resolveTargetWorkspaceRoots(message, workspaceRoots = []) {
  if (message && message.targetMode === 'all' && workspaceRoots.length > 0) {
    return workspaceRoots;
  }
  if (message && message.workspaceRoot) {
    return [message.workspaceRoot];
  }
  return workspaceRoots.length > 0 ? [workspaceRoots[0]] : [];
}

async function confirmAntigravityGlobalDisable(kind, itemName, physicalPath, workspaceRoots, lang, promptChoice) {
  if (typeof promptChoice !== 'function') return true;
  const isPlugin = kind === 'plugin';
  let connectedWsName = null;
  for (const wsRoot of workspaceRoots) {
    const wsCfg = isPlugin ? fsUtils.getWorkspacePluginConfigPath(wsRoot) : fsUtils.getWorkspaceSkillConfigPath(wsRoot);
    const wsRootCfg = path.join(wsRoot, isPlugin ? 'plugins.json' : 'skills.json');
    if (fsUtils.isPathInJsonConfigEntries(wsCfg, physicalPath, itemName) ||
        fsUtils.isPathInJsonConfigEntries(wsRootCfg, physicalPath, itemName)) {
      connectedWsName = path.basename(wsRoot);
      break;
    }
  }
  if (!connectedWsName) return true;

  const defaultRoot = isPlugin ? fsUtils.getActivePluginsPath() : fsUtils.getActiveSkillsPath();
  const isDefaultGlobal = Boolean(physicalPath && fsUtils.isSubpathOf(physicalPath, defaultRoot));
  let warnMsg;
  if (isDefaultGlobal) {
    warnMsg = getTranslation(isPlugin ? 'warnPluginDisableGlobalWhileInProject' : 'warnSkillDisableGlobalWhileInProject', lang)
      .replace(isPlugin ? '{plugin}' : '{skill}', itemName)
      .replace('{project}', connectedWsName);
  } else if (lang === 'ru') {
    warnMsg = `${isPlugin ? 'Плагин' : 'Навык'} "${itemName}" подключен к проекту "${connectedWsName}".\n\nПри глобальном отключении он останется активным в проекте "${connectedWsName}", но будет отключен по умолчанию для остальных проектов.\n\nОтключить глобально?`;
  } else {
    warnMsg = `${isPlugin ? 'Plugin' : 'Skill'} "${itemName}" is connected to project "${connectedWsName}".\n\nDisabling globally will keep it active in "${connectedWsName}", but disabled by default for other projects.\n\nDisable globally?`;
  }
  const btnDisable = (isPlugin && getTranslation('btnDisablePluginGlobally', lang)) || getTranslation('btnDisableGlobally', lang);
  const choice = await promptChoice(warnMsg, [btnDisable]);
  return choice === btnDisable;
}

async function guardDefaultGlobalEnableInProject(kind, itemName, physicalPath, wsRoot, workspaceRoots, lang, host) {
  if (typeof host.promptChoice !== 'function' || !physicalPath) return 'proceed';
  const isPlugin = kind === 'plugin';
  const defaultRoot = isPlugin ? fsUtils.getActivePluginsPath() : fsUtils.getActiveSkillsPath();
  if (!fsUtils.isSubpathOf(physicalPath, defaultRoot)) return 'proceed';

  let isGloballyBlocked = false;
  if (isPlugin && fs.existsSync(physicalPath)) {
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(physicalPath, 'plugin.json'), 'utf8'));
      if (pj.disabled === true) isGloballyBlocked = true;
    } catch (_) {}
  }
  const globalJson = isPlugin ? fsUtils.getGlobalPluginsJsonPath() : fsUtils.getGlobalSkillsJsonPath();
  if (fsUtils.isNameExcludedInJsonConfig(globalJson, itemName, physicalPath)) {
    isGloballyBlocked = true;
  }
  if (!isGloballyBlocked) return 'proceed';

  const warnMsg = getTranslation(isPlugin ? 'warnPluginEnableInProjectGlobalExcluded' : 'warnSkillEnableInProjectGlobalExcluded', lang)
    .replace(isPlugin ? '{plugin}' : '{skill}', itemName);
  const btnMove = getTranslation('btnMoveToLibrary', lang);
  const btnAnyway = getTranslation('btnEnableAnyway', lang);
  const choice = await host.promptChoice(warnMsg, [btnMove, btnAnyway]);
  if (choice === btnMove) {
    const moveOut = await dispatchMoveCommand({
      command: 'requestMove',
      itemId: itemName,
      category: kind,
      sourcePluginId: null,
      isEnabled: false,
      isLocal: false,
      physicalPath,
      enableInWorkspaceRoot: wsRoot
    }, { workspaceRoots, lang });
    if (moveOut.kind === 'error') {
      host.notifyWarn?.(moveOut.message);
      host.sendEvent(moveOut.event);
    } else if (moveOut.kind === 'targets') {
      host.sendEvent({ command: 'moveTargetsResponse', data: moveOut.data });
    }
    return 'moved_prompt';
  }
  return choice === btnAnyway ? 'proceed' : 'cancel';
}

function ensureJsonConfigTemplate(filePath, isSkills = false) {
  if (!filePath || fs.existsSync(filePath)) return;
  const template = isSkills ? { entries: [], exclude: [] } : { entries: [] };
  fsUtils.sharedArtifactCore.writeFileAtomicSync(filePath, JSON.stringify(template, null, 2) + '\n');
}

async function dispatchOpenTargetCommand(cmd, message, host) {
  const isDsh = host.target === 'dsh';
  const workspaceRoots = host.workspaceRoots || [];
  const dshPaths = isDsh ? (host.explicitDshPaths || dshAdapter.resolveDshStatePaths()) : null;

  switch (cmd) {
    case 'openExternalUrl': {
      if (fsUtils.sharedArtifactCore.isSafeHttpUrl(message.url)) {
        await host.openExternalUrl?.(message.url);
      }
      return true;
    }

    case 'openFolder': {
      const folder = message.folderPath || message.path;
      if (folder) {
        await host.openFolder?.(folder, { revealItem: false });
      }
      return true;
    }

    case 'openItemFolder': {
      let target = message.physicalPath || '';
      if (!target && !isDsh && message.id) {
        if (message.category === 'skill') target = path.join(fsUtils.getActiveSkillsPath(), message.id);
        else if (message.category === 'workflow') target = fsUtils.getActiveWorkflowsPath();
        else target = path.join(fsUtils.getActivePluginsPath(), message.id);
      }
      if (target) {
        await host.openFolder?.(target, { revealItem: true });
      }
      return true;
    }

    case 'openFile':
    case 'openFileInEditor': {
      let targetPath = message.physicalPath || message.filePath || message.file || '';
      if (!targetPath && !isDsh && message.id) {
        if (message.category === 'workflow') {
          const wf = path.join(fsUtils.getActiveWorkflowsPath(), message.id.endsWith('.md') ? message.id : `${message.id}.md`);
          if (fs.existsSync(wf)) targetPath = wf;
        } else if (message.category === 'skill') {
          const sk = path.join(fsUtils.getActiveSkillsPath(), message.id, 'SKILL.md');
          if (fs.existsSync(sk)) targetPath = sk;
        }
      }
      if (targetPath && fs.existsSync(targetPath)) {
        try {
          if (fs.statSync(targetPath).isDirectory()) {
            const skillMd = path.join(targetPath, 'SKILL.md');
            const pluginJson = path.join(targetPath, 'plugin.json');
            if (fs.existsSync(skillMd)) targetPath = skillMd;
            else if (fs.existsSync(pluginJson)) targetPath = pluginJson;
          }
        } catch (_) {}
      }
      if (targetPath) {
        await host.openFile?.(targetPath);
      }
      return true;
    }

    case 'openActive':
    case 'openActiveFolder':
    case 'openActivePluginsFolder':
    case 'openActiveSkills':
    case 'openActiveSkillsFolder': {
      if (isDsh) {
        const stateDir = dshPaths && dshPaths.stateDir;
        if (stateDir) {
          if (!host.readOnly && !fs.existsSync(stateDir)) fs.mkdirSync(stateDir, { recursive: true });
          const dirToOpen = fs.existsSync(stateDir) ? stateDir : (dshPaths.profileDir || stateDir);
          await host.openFolder?.(dirToOpen, { revealItem: false });
        }
        return true;
      }
      const isSkills = cmd.includes('Skills');
      const dir = isSkills ? fsUtils.getActiveSkillsPath() : fsUtils.getActivePluginsPath();
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      await host.openFolder?.(dir, { revealItem: false });
      return true;
    }

    case 'openAgentsFolder':
    case 'openProjectAgentsFolder': {
      const root = message.workspaceRoot || workspaceRoots[0] || null;
      if (!root) {
        host.notifyWarn?.('No open workspace found.');
        return true;
      }
      if (isDsh) {
        const dshDir = path.join(root, '.dsh');
        if (!host.readOnly && !fs.existsSync(dshDir)) fs.mkdirSync(dshDir, { recursive: true });
        await host.openFolder?.(fs.existsSync(dshDir) ? dshDir : root, { revealItem: false });
      } else {
        const agentsDir = path.join(root, '.agents');
        if (!fs.existsSync(agentsDir)) fs.mkdirSync(agentsDir, { recursive: true });
        await host.openFolder?.(agentsDir, { revealItem: false });
      }
      return true;
    }

    case 'openConfigJson':
    case 'openConfigFile': {
      if (isDsh) {
        const cfgFile = dshPaths && dshPaths.globalFile;
        if (cfgFile) {
          await host.ensureFileBeforeOpen?.('global', cfgFile);
          await host.openFile?.(cfgFile);
        }
      } else {
        await host.openFile?.(fsUtils.getAntigravityConfigPath());
      }
      return true;
    }

    case 'openPluginsJson':
    case 'openPluginsConfigFile':
    case 'openSkillsJson':
    case 'openSkillsConfigFile':
    case 'openProjectConfigFile': {
      const isSkills = cmd.includes('Skills') || message.type === 'skills';
      const root = cmd === 'openProjectConfigFile'
        ? (message.workspaceRoot || workspaceRoots[0] || null)
        : (message.workspaceRoot || null);
      if (cmd === 'openProjectConfigFile' && !root) return true;

      if (isDsh) {
        if (root) {
          const manifestFile = dshAdapter.getProjectManifestPath(root, dshPaths && dshPaths.manifestName);
          await host.ensureFileBeforeOpen?.('manifest', manifestFile, root);
          if (fs.existsSync(manifestFile)) await host.openFile?.(manifestFile);
          else await host.openFolder?.(root, { revealItem: false });
        } else if (dshPaths && dshPaths.sourcesFile) {
          await host.ensureFileBeforeOpen?.('sources', dshPaths.sourcesFile);
          await host.openFile?.(dshPaths.sourcesFile);
        }
        return true;
      }

      const targetJson = root
        ? (isSkills ? fsUtils.getWorkspaceSkillConfigPath(root) : fsUtils.getWorkspacePluginConfigPath(root))
        : (isSkills ? fsUtils.getGlobalSkillsJsonPath() : fsUtils.getGlobalPluginsJsonPath());
      ensureJsonConfigTemplate(targetJson, isSkills);
      await host.openFile?.(targetJson);
      return true;
    }

    default:
      return false;
  }
}

/**
 * Unified Webview -> Backend IPC Command Dispatcher.
 * Returns `{ handled: true }` when processed, `{ handled: false }` for host-exclusive commands.
 */
async function dispatchCommonWebviewCommand(message, host) {
  const cmd = String((message && message.command) || '');
  if (!cmd) return { handled: false };

  const lang = host.lang || 'ru';
  const workspaceRoots = host.workspaceRoots || [];
  const sendEvent = (ev) => host.sendEvent(ev);
  const broadcast = (ev) => (host.broadcastEvent ? host.broadcastEvent(ev) : host.sendEvent(ev));

  if (cmd === 'clientError') {
    fsUtils.logDebug(`[Webview Client Error] ${message.error || ''} at ${message.source || ''}:${message.lineno || ''}`);
    return { handled: true };
  }

  if (await dispatchOpenTargetCommand(cmd, message, host)) {
    return { handled: true };
  }

  if (host.readOnly && READ_ONLY_BLOCKED_COMMANDS.has(cmd)) {
    return { handled: true, ignoredReadOnly: true };
  }

  switch (cmd) {
    case 'chooseCustomMoveFolder': {
      if (typeof host.pickFolder === 'function') {
        const folderPath = await host.pickFolder({
          purpose: 'move',
          title: lang === 'ru' ? 'Выберите папку назначения' : 'Select Destination Folder',
          openLabel: lang === 'ru' ? 'Выбрать папку назначения' : 'Select Destination Folder'
        });
        if (folderPath) {
          sendEvent({ command: 'customMoveFolderChosen', folderPath });
        }
      }
      return { handled: true };
    }

    case 'requestMove':
    case 'requestMoveTargets':
    case 'executeMove':
    case 'moveItem': {
      const moveOut = await dispatchMoveCommand(message, {
        workspaceRoots,
        lang,
        explicitDshPaths: host.explicitDshPaths || null
      });
      if (moveOut.kind === 'conflict') {
        sendEvent(moveOut.event);
        return { handled: true, shortCircuit: true };
      }
      if (moveOut.kind === 'targets') {
        sendEvent({ command: 'moveTargetsResponse', data: moveOut.data });
        return { handled: true };
      }
      if (moveOut.kind === 'error') {
        if (moveOut.isProtected) host.notifyWarn?.(moveOut.message);
        else host.notifyError?.(moveOut.message);
        sendEvent(moveOut.event);
        if (!moveOut.isProtected) {
          await host.refreshState?.({ immediate: false, skipFlush: true });
        }
        return { handled: true };
      }
      if (moveOut.kind === 'moved') {
        await host.refreshState?.({ immediate: true, emitBeforeInit: moveOut.event });
        host.notifyInfo?.(getTranslation('moveSuccess', lang).replace('{itemId}', moveOut.filename));
      }
      return { handled: true };
    }

    case 'savePluginMetadata': {
      const pluginDir = message.physicalPath || (message.id ? path.join(fsUtils.getActivePluginsPath(), message.id) : '');
      if (pluginDir) {
        await actions.savePluginMetadata(pluginDir, message.metadata || {}, lang);
      }
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'toggleMcpServer': {
      const isEnabled = message.enable !== undefined ? message.enable : message.enabled;
      await actions.toggleMcpServer(message.physicalPath, message.serverName, Boolean(isEnabled), lang);
      await host.refreshState?.({ immediate: host.target === 'dsh' });
      return { handled: true };
    }

    case 'deleteMcpServer': {
      if (typeof host.promptChoice === 'function') {
        const delLabel = lang === 'ru' ? 'Удалить' : 'Delete';
        const msg = lang === 'ru' ? `Удалить MCP сервер "${message.serverName}"?` : `Delete MCP server "${message.serverName}"?`;
        if ((await host.promptChoice(msg, [delLabel])) !== delLabel) return { handled: true };
      }
      await actions.deleteMcpServer(message.physicalPath, message.serverName, lang);
      host.notifyInfo?.(lang === 'ru' ? 'MCP сервер успешно удален.' : 'MCP server deleted successfully.');
      await host.refreshState?.({ immediate: host.target === 'dsh' });
      return { handled: true };
    }

    case 'toggleHook': {
      const isEnabled = message.enable !== undefined ? message.enable : message.enabled;
      await actions.toggleHook(message.physicalPath, message.hookName, Boolean(isEnabled), lang);
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'deleteHook': {
      if (typeof host.promptChoice === 'function') {
        const delLabel = lang === 'ru' ? 'Удалить' : 'Delete';
        const msg = lang === 'ru' ? `Удалить хук "${message.hookName}"?` : `Delete hook "${message.hookName}"?`;
        if ((await host.promptChoice(msg, [delLabel])) !== delLabel) return { handled: true };
      }
      await actions.deleteHook(message.physicalPath, message.hookName, lang);
      host.notifyInfo?.(lang === 'ru' ? 'Хук успешно удален.' : 'Hook deleted successfully.');
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'checkUpdates': {
      try {
        const plugins = typeof host.collectPluginsForUpdates === 'function'
          ? await host.collectPluginsForUpdates()
          : [];
        const updatesState = await updater.checkAllUpdates(plugins, host.updateContext);
        await host.afterCheckUpdates?.(updatesState);
        broadcast({
          command: 'updatesChecked',
          updatesState,
          hasUpdates: Boolean(updatesState && updatesState.totalAvailableUpdates > 0)
        });
      } catch (err) {
        fsUtils.logDebug(`checkUpdates error: ${err.message}`);
        broadcast({ command: 'updatesChecked', error: err.message });
        host.notifyError?.(getTranslation('updateError', lang).replace('{error}', err.message));
      }
      return { handled: true };
    }

    case 'updatePlugin': {
      const plugins = typeof host.collectPluginsForUpdates === 'function'
        ? await host.collectPluginsForUpdates()
        : [];
      const targetPlugin = plugins.find(
        (p) => p.id === message.pluginId || p.name === message.pluginId || (message.physicalPath && p.physicalPath === message.physicalPath)
      ) || (host.requireMatchedPlugin ? null : { id: message.pluginId, physicalPath: message.physicalPath });

      if (!targetPlugin) {
        throw new Error(`Plugin not found: ${message.pluginId}`);
      }
      const targetTitle = targetPlugin.displayName || targetPlugin.name || message.pluginId;
      const runUpdateFlow = async (reportProgress) => {
        try {
          if (host.emitStartingProgress) {
            broadcast({ command: 'updateProgress', pluginId: message.pluginId, message: 'Starting update...' });
          }
          const result = await updater.updatePlugin(targetPlugin, (progMsg) => {
            const text = typeof progMsg === 'string' ? progMsg : ((progMsg && (progMsg.detail || progMsg.message)) || '');
            reportProgress?.(text);
            broadcast({ command: 'updateProgress', pluginId: targetPlugin.id || message.pluginId, message: text });
          });
          await host.refreshState?.({ immediate: true, deferInitToCaller: Boolean(host.deferUpdateInit) });
          const refreshedPlugins = typeof host.collectPluginsForUpdates === 'function'
            ? await host.collectPluginsForUpdates()
            : [];
          const newUpdates = await updater.checkAllUpdates(refreshedPlugins, host.updateContext);
          broadcast({
            command: 'pluginUpdated',
            pluginId: targetPlugin.id || message.pluginId,
            newVersion: result && result.newVersion,
            message: result && result.message,
            updatesState: newUpdates
          });
          await host.afterPluginUpdated?.(targetTitle, result && result.newVersion);
        } catch (updateErr) {
          fsUtils.logDebug(`updatePlugin error: ${updateErr.message}`);
          host.notifyError?.(getTranslation('updateError', lang).replace('{error}', updateErr.message));
          broadcast({
            command: 'updateFailed',
            pluginId: targetPlugin.id || message.pluginId,
            error: updateErr.message
          });
        }
      };

      if (typeof host.withUpdateProgress === 'function') {
        host.withUpdateProgress(`${getTranslation('updatingPlugin', lang)} (${targetTitle})`, runUpdateFlow);
      } else {
        await runUpdateFlow(null);
      }
      return { handled: true };
    }

    default:
      break;
  }

  // Below commands belong strictly to Antigravity ('ide' / 'desktop') runtime; DSH handles its own store/global/sets manifests.
  if (host.target === 'dsh') {
    return { handled: false };
  }

  switch (cmd) {
    case 'togglePluginGlobal': {
      if (!message.enable) {
        const ok = await confirmAntigravityGlobalDisable('plugin', message.id, message.physicalPath, workspaceRoots, lang, host.promptChoice);
        if (!ok) {
          broadcast({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
          await host.refreshState?.({ skipFlush: true });
          return { handled: true };
        }
      }
      await actions.togglePluginGlobal(message.id, message.enable, lang, message.physicalPath);
      await host.refreshState?.({
        immediate: false,
        etaMs: message.etaMs,
        skillsCount: message.skillsCount,
        emitSyncedBeforeInit: host.target === 'desktop'
      });
      return { handled: true };
    }

    case 'togglePluginProject': {
      const targetRoots = resolveTargetWorkspaceRoots(message, workspaceRoots);
      const pluginPhysicalPath = message.pluginPath || message.physicalPath;
      const pluginName = message.id || message.pluginId;
      const action = message.action !== undefined ? message.action : message.enable;

      if (action === 'enable' || action === true) {
        const gate = await guardDefaultGlobalEnableInProject('plugin', pluginName, pluginPhysicalPath, targetRoots[0], workspaceRoots, lang, host);
        if (gate === 'moved_prompt') return { handled: true };
        if (gate === 'cancel') {
          broadcast({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
          await host.refreshState?.({ skipFlush: true });
          return { handled: true };
        }
      }

      if (targetRoots.length > 0 || host.target === 'ide') {
        await actions.togglePluginProject(targetRoots, pluginPhysicalPath, pluginName, action, lang);
        await host.refreshState?.({ immediate: false, etaMs: message.etaMs, skillsCount: message.skillsCount });
      } else {
        await host.refreshState?.({ skipFlush: true });
      }
      return { handled: true };
    }

    case 'toggleSkillGlobal': {
      if (!message.enable) {
        const skillName = message.altName || message.id;
        const ok = await confirmAntigravityGlobalDisable('skill', skillName, message.physicalPath, workspaceRoots, lang, host.promptChoice);
        if (!ok) {
          broadcast({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
          await host.refreshState?.({ skipFlush: true });
          return { handled: true };
        }
      }
      await actions.toggleSkillGlobal(message.id, message.enable, lang, message.altName, message.physicalPath);
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'toggleSkillProject': {
      const targetRoots = resolveTargetWorkspaceRoots(message, workspaceRoots);
      const skillPhysicalPath = message.physicalPath || message.skillPath;
      const skillName = message.id || message.skillName;
      const action = message.action !== undefined ? message.action : message.enable;

      if (action === 'enable' || action === true) {
        const gate = await guardDefaultGlobalEnableInProject('skill', skillName, skillPhysicalPath, targetRoots[0], workspaceRoots, lang, host);
        if (gate === 'moved_prompt') return { handled: true };
        if (gate === 'cancel') {
          broadcast({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
          await host.refreshState?.({ skipFlush: true });
          return { handled: true };
        }
      }

      if (targetRoots.length > 0 || host.target === 'ide') {
        await actions.toggleSkillProject(targetRoots, skillPhysicalPath, skillName, action, lang);
        await host.refreshState?.({ immediate: false });
      } else {
        await host.refreshState?.({ skipFlush: true });
      }
      return { handled: true };
    }

    case 'updateSkillMarks': {
      await actions.updateSkillFileMarks(message.physicalPath, message.patch || {}, lang);
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'createItem': {
      await actions.createItem({
        ...message,
        activePluginsPath: fsUtils.getActivePluginsPath(),
        activeSkillsPath: fsUtils.getActiveSkillsPath(),
        activeWorkflowsPath: fsUtils.getActiveWorkflowsPath()
      }, lang);
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'deleteItem': {
      const delId = message.itemId || message.id;
      const deleted = await actions.deleteItem(
        message.category,
        delId,
        message.displayName || delId,
        message.physicalPath,
        lang,
        fsUtils.getActiveSkillsPath(),
        {
          confirmed: Boolean(message.confirmed),
          moveSkillsTo: message.moveSkillsTo || null,
          workspaceRoot: workspaceRoots[0] || null
        }
      );
      await host.refreshState?.({ immediate: false, skipFlush: !deleted });
      return { handled: true };
    }

    case 'connectFolder':
    case 'addCustomFolder': {
      let configType = message.type || (typeof host.pickConnectConfigType === 'function' ? await host.pickConnectConfigType() : 'plugins');
      if (!configType) return { handled: true };

      const isWorkspace = message.scope === 'workspace' || Boolean(message.workspaceRoot);
      let folderPath = message.folderPath;
      if (!folderPath && typeof host.pickFolder === 'function') {
        folderPath = await host.pickFolder({
          purpose: 'connect',
          configType,
          isWorkspace,
          title: configType === 'plugins'
            ? (lang === 'ru' ? 'Выберите внешнюю папку с плагинами' : 'Select External Plugins Folder')
            : (lang === 'ru' ? 'Выберите внешнюю папку с навыками' : 'Select External Skills Folder'),
          openLabel: configType === 'plugins'
            ? getTranslation('btnConnectPluginsFolder', lang)
            : getTranslation('btnConnectSkillsFolder', lang)
        });
      }
      if (!folderPath || !fs.existsSync(folderPath)) return { handled: true };

      if (isWorkspace) {
        const roots = resolveTargetWorkspaceRoots(message, workspaceRoots);
        for (const root of roots) {
          await actions.connectFolder('workspace', configType, folderPath, root, lang);
        }
        host.notifyInfo?.(getTranslation('folderConnectedSuccess', lang).replace('{config}', `Workspace ${configType}.json`));
      } else {
        await actions.connectFolder('global', configType, folderPath, null, lang);
        host.notifyInfo?.(getTranslation('folderConnectedSuccess', lang).replace('{config}', `Global ${configType}.json`));
      }
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'disconnectFolder': {
      const configuredPath = message.configuredPath || message.folderPath || message.path || '';
      let sourceFile = message.sourceFile;
      if (!sourceFile) {
        const isPlugins = message.type === 'plugins' || message.type === 'plugin';
        sourceFile = message.workspaceRoot
          ? (isPlugins ? fsUtils.getWorkspacePluginConfigPath(message.workspaceRoot) : fsUtils.getWorkspaceSkillConfigPath(message.workspaceRoot))
          : (isPlugins ? fsUtils.getGlobalPluginsJsonPath() : fsUtils.getGlobalSkillsJsonPath());
      }
      if (!sourceFile || !configuredPath) return { handled: true };

      if (typeof host.promptChoice === 'function') {
        const folderDisplayName = path.basename(configuredPath) || configuredPath;
        const detectedType = message.type || (sourceFile.includes('plugins') ? getTranslation('typePlugins', lang) : getTranslation('typeSkills', lang));
        const confirmMsg = getTranslation('disconnectFolderConfirm', lang)
          .replace('{folder}', folderDisplayName)
          .replace('{type}', detectedType);
        const btnDisconnect = getTranslation('disconnect', lang);
        if ((await host.promptChoice(confirmMsg, [btnDisconnect])) !== btnDisconnect) return { handled: true };
      }

      await actions.disconnectFolder(sourceFile, configuredPath, lang);
      host.notifyInfo?.(getTranslation('folderDisconnectedSuccess', lang));
      await host.refreshState?.({ immediate: false });
      return { handled: true };
    }

    case 'replaceConnectedFolder': {
      const { sourceFile, oldPath, workspaceRoot } = message;
      if (!sourceFile || !oldPath || typeof host.pickFolder !== 'function') return { handled: true };
      const newFolder = await host.pickFolder({
        purpose: 'replace',
        title: lang === 'ru' ? 'Выберите новую папку для замены' : 'Select replacement folder',
        openLabel: lang === 'ru' ? 'Выбрать эту папку' : 'Select this folder'
      });
      if (newFolder) {
        fsUtils.replaceEntryInJsonConfig(sourceFile, oldPath, newFolder, workspaceRoot);
        host.notifyInfo?.(lang === 'ru' ? 'Путь к папке успешно обновлен.' : 'Folder path successfully updated.');
        await host.refreshState?.({ immediate: false });
      }
      return { handled: true };
    }

    case 'softApplyIde': {
      fsUtils.ensureDefaultPluginsFolderInGlobalConfig();
      fsUtils.cleanupOrphanedExcludesInJsonConfig(fsUtils.getGlobalPluginsJsonPath());
      fsUtils.cleanupOrphanedExcludesInJsonConfig(fsUtils.getGlobalSkillsJsonPath());
      fsUtils.touchAntigravityConfigs(workspaceRoots);
      await host.restartLanguageServer?.();
      broadcast({ command: 'syncStatus', state: 'synced', etaMs: 0, skillsCount: 0 });
      await host.refreshState?.({ skipFlush: true });
      return { handled: true };
    }

    case 'getIdeLiveContext': {
      const liveCtx = scanners.scanIdeLiveContext(true, workspaceRoots);
      sendEvent({ command: 'liveContextData', data: liveCtx });
      if (!host.skipAsyncOracle) {
        const targetKey = host.target === 'ide' ? 'ide' : 'desktop';
        refreshAntigravityOracleAsync(workspaceRoots, targetKey, { force: true }).then((res) => {
          if (res) {
            host.onAsyncOracleRefreshed?.();
          }
        }).catch(() => {});
      }
      return { handled: true };
    }

    default:
      return { handled: false };
  }
}

module.exports = {
  normalizeWorkspaceFolders,
  collectAntigravityData,
  refreshAntigravityOracleAsync,
  composeHydratedWebviewHtml,
  dispatchMoveCommand,
  dispatchCommonWebviewCommand
};

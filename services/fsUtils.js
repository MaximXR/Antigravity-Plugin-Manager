let vscode;
let _detectedRuntimeTarget = 'desktop';
try {
  vscode = require('vscode');
  _detectedRuntimeTarget = 'ide';
} catch (e) {
  vscode = require('./vscodeShim');
  _detectedRuntimeTarget = 'desktop';
}
let _runtimeTargetOverride = null;

function getRuntimeTarget() {
  return _runtimeTargetOverride || _detectedRuntimeTarget;
}

function setRuntimeTarget(target) {
  if (target === 'ide' || target === 'desktop' || target === 'dsh' || target === null) {
    _runtimeTargetOverride = target;
  }
}

function isIdeRuntime(targetOverride = null) {
  const t = targetOverride || getRuntimeTarget();
  return t === 'ide';
}

function isDshRuntime(targetOverride = null) {
  const t = targetOverride || getRuntimeTarget();
  return t === 'dsh';
}
const path = require('path');
const fs = require('fs');
const os = require('os');
const sharedArtifactCore = require('./shared-core/index.cjs');

// Helper to log errors or debug info
function logDebug(message) {
  try {
    const logDir = path.join(os.homedir(), '.gemini', 'antigravity-ide');
    const logPath = path.join(logDir, 'plugin_manager_debug.log');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch (e) {}
}

// Helper to check language setting
function getActiveLanguage() {
  const configLang = vscode.workspace.getConfiguration('antigravity-plugin-manager').get('language', 'auto');
  const raw = (configLang && configLang !== 'auto') ? configLang : (vscode.env.language || 'en');
  return String(raw || 'en').toLowerCase().split('-')[0] || 'en';
}

// System Paths
function getActivePluginsPath() {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins');
}

function getActiveSkillsPath() {
  return path.join(os.homedir(), '.gemini', 'config', 'skills');
}

function getActiveWorkflowsPath() {
  return path.join(os.homedir(), '.gemini', 'config', 'global_workflows');
}

function getDefaultStoragePath() {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins_storage');
}

function getGlobalStoragePath(context) {
  let configPath = vscode.workspace.getConfiguration('antigravity-plugin-manager').get('storagePath');
  if (configPath) {
    return path.resolve(configPath);
  }
  if (context && context.globalState) {
    let statePath = context.globalState.get('storagePath');
    if (statePath) {
      return path.resolve(statePath);
    }
  }
  return getDefaultStoragePath();
}

function getBuiltinPaths(targetOverride = null) {
  const home = os.homedir();
  const ideBuiltin = path.join(home, '.gemini', 'antigravity-ide', 'builtin');
  const appBuiltin = path.join(home, '.gemini', 'antigravity', 'builtin');
  const candidates = isIdeRuntime(targetOverride)
    ? [ideBuiltin, appBuiltin]
    : [appBuiltin, ideBuiltin];
  const existing = candidates.filter(p => fs.existsSync(p));
  return existing.length > 0 ? existing : [candidates[0]];
}

function getBuiltinPath(targetOverride = null) {
  return getBuiltinPaths(targetOverride)[0];
}

function getAntigravityIdePath() {
  return path.join(os.homedir(), '.gemini', 'antigravity-ide');
}

// Strict directory boundary helpers (prevents E:\AI\plugins matching E:\AI\plugins-corp)
function isSubpathOf(childPath, parentPath) {
  if (!childPath || !parentPath) return false;
  const normChild = path.normalize(String(childPath).trim()).replace(/[\\/]+$/, '').toLowerCase();
  const normParent = path.normalize(String(parentPath).trim()).replace(/[\\/]+$/, '').toLowerCase();
  if (!normChild || !normParent || normChild === normParent) return false;
  const sep = path.sep.toLowerCase();
  return normChild.startsWith(normParent + sep);
}

function isSameOrSubpathOf(targetPath, parentPath) {
  if (!targetPath || !parentPath) return false;
  const normTarget = path.normalize(String(targetPath).trim()).replace(/[\\/]+$/, '').toLowerCase();
  const normParent = path.normalize(String(parentPath).trim()).replace(/[\\/]+$/, '').toLowerCase();
  if (!normTarget || !normParent) return false;
  if (normTarget === normParent) return true;
  const sep = path.sep.toLowerCase();
  return normTarget.startsWith(normParent + sep);
}

// Per Antigravity spec, relative paths in .agents/plugins.json or .agents/skills.json
// resolve against the workspace root (parent of .agents), not inside .agents itself.
function getConfigResolutionBaseDir(configPath) {
  if (!configPath) return '';
  const dir = path.dirname(configPath);
  const base = path.basename(dir).toLowerCase();
  if (base === '.agents' || base === '.agent' || base === '_agents' || base === '_agent') {
    return path.dirname(dir);
  }
  return dir;
}

// Recursive directory copier (fallback for EXDEV cross-drive movement)
function moveDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (let entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      moveDirRecursive(srcPath, destPath);
    } else {
      try {
        fs.renameSync(srcPath, destPath);
      } catch (err) {
        fs.copyFileSync(srcPath, destPath);
        fs.unlinkSync(srcPath);
      }
    }
  }
  fs.rmdirSync(src);
}

// Safe move directory supporting cross-drive operation
function safeMoveDir(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      const stat = fs.statSync(src);
      if (stat.isDirectory()) {
        moveDirRecursive(src, dest);
      } else {
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
      }
    } else {
      throw err;
    }
  }
}

function mergeDirs(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      mergeDirs(srcPath, destPath);
    } else {
      if (fs.existsSync(destPath)) {
        const srcStat = fs.statSync(srcPath);
        const destStat = fs.statSync(destPath);
        if (srcStat.mtimeMs > destStat.mtimeMs) {
          try {
            fs.unlinkSync(destPath);
            fs.copyFileSync(srcPath, destPath);
          } catch (e) {
            logDebug(`Merge copy file error: ${e.message}`);
          }
        }
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }
}

function parseFrontmatter(content) {
  if (!content || typeof content !== 'string') return {};
  const cleanHead = content.replace(/^\uFEFF?(?:\s*<!--[\s\S]*?-->\s*)+/, '');
  const parsed = sharedArtifactCore.parseFrontmatter(cleanHead) || sharedArtifactCore.parseFrontmatter(content);
  if (!parsed) return {};
  const result = {};
  for (const [k, v] of Object.entries(parsed)) {
    result[k] = typeof v === 'string'
      ? v.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim()
      : v;
  }
  return result;
}

const HOOK_EVENT_KEYS = ['PreToolUse', 'PostToolUse', 'PreInvocation', 'PostInvocation', 'Stop'];

function extractHooksEntries(data, hooksJsonPath = '') {
  const entries = [];
  if (!data || typeof data !== 'object') return entries;

  const list = Array.isArray(data)
    ? data
    : (Array.isArray(data.hooks) ? data.hooks : null);

  if (list) {
    list.forEach((h, idx) => {
      if (!h || typeof h !== 'object') return;
      const hookName = h.name || h.id || `Hook ${idx + 1}`;
      const events = Array.isArray(h.events)
        ? h.events
        : (h.event ? [h.event] : HOOK_EVENT_KEYS.filter((ev) => Boolean(h[ev])));
      entries.push({
        id: h.id || hookName || `hook-${idx}`,
        name: hookName,
        description: h.description || '',
        command: h.command || '',
        event: h.event || (events[0] || ''),
        events,
        enabled: h.enabled !== false,
        physicalPath: hooksJsonPath
      });
    });
    return entries;
  }

  for (const [hookName, hookData] of Object.entries(data)) {
    if (hookName === '$schema' || hookName === 'version') continue;
    if (!hookData || typeof hookData !== 'object' || Array.isArray(hookData)) continue;
    const events = Array.isArray(hookData.events)
      ? hookData.events
      : (hookData.event ? [hookData.event] : HOOK_EVENT_KEYS.filter((ev) => Boolean(hookData[ev])));
    let cmd = hookData.command || '';
    if (!cmd) {
      for (const ev of events) {
        const arr = hookData[ev];
        if (Array.isArray(arr) && arr.length > 0) {
          const item = arr[0];
          if (item && item.command) cmd = item.command;
          else if (item && Array.isArray(item.hooks) && item.hooks.length > 0 && item.hooks[0].command) {
            cmd = item.hooks[0].command;
          }
          if (cmd) break;
        }
      }
    }
    entries.push({
      id: hookData.id || hookName,
      name: hookName,
      description: hookData.description || '',
      command: cmd,
      event: hookData.event || (events[0] || ''),
      events,
      enabled: hookData.enabled !== false,
      physicalPath: hooksJsonPath
    });
  }
  return entries;
}

function getSkillMdPath(skillDir) {
  const standard = path.join(skillDir, 'SKILL.md');
  if (fs.existsSync(standard)) return standard;
  const lowercase = path.join(skillDir, 'skill.md');
  if (fs.existsSync(lowercase)) return lowercase;
  return null;
}

// Antigravity customization folder discovery (.agents, .agent, _agents, _agent)
function getWorkspaceCustomizationDirs(wsRoot) {
  if (!wsRoot) return [];
  const candidates = ['.agents', '.agent', '_agents', '_agent'];
  const found = [];
  for (const c of candidates) {
    const fullP = path.join(wsRoot, c);
    try {
      if (fs.existsSync(fullP) && fs.statSync(fullP).isDirectory()) {
        found.push(fullP);
      }
    } catch (_) {}
  }
  return found;
}

// Walk from workspace folder up to git repository root (inclusive), ordered from repo root -> workspace folder
function getAncestorDirsUpToRepoRoot(wsRoot) {
  if (!wsRoot || !fs.existsSync(wsRoot)) return [];
  const chain = [];
  let curr = path.resolve(wsRoot);
  let foundGit = false;
  while (curr) {
    chain.push(curr);
    if (fs.existsSync(path.join(curr, '.git'))) {
      foundGit = true;
      break;
    }
    const parent = path.dirname(curr);
    if (!parent || parent === curr) break;
    curr = parent;
  }
  // Per Antigravity spec: if the workspace folder isn't inside a repository, check only the workspace folder
  if (!foundGit) {
    return [path.resolve(wsRoot)];
  }
  return chain;
}

const RULE_PER_FILE_BYTE_LIMIT = 24000;
const RULES_AGGREGATE_TOKEN_BUDGET = 20000;
const VALID_RULE_TRIGGERS = new Set(['always_on', 'model_decision', 'glob', 'manual']);

/**
 * Inspects a rule Markdown file using exact Antigravity 2.0 loader semantics:
 * - Expands @[label](path) file includes (stripping included frontmatter) to compute effective byte size
 * - Checks the 24,000-byte per-file truncation cap
 * - Validates YAML frontmatter trigger modes (always_on, model_decision, glob, manual)
 * - Detects 1-level scan depth skips when nested in subdirectories without rules.json registration
 */
function inspectRuleFile(filePath, options = {}) {
  const {
    requireTrigger = false,
    isNestedDepth = false,
    registeredInManifest = false,
    fallbackDescription = ''
  } = options;

  const baseName = path.basename(filePath);
  const baseLower = baseName.toLowerCase();
  const isStandaloneAgentFile = baseLower === 'agents.md' || baseLower === 'gemini.md';

  let content = '';
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (_) {}

  const isEmpty = content.trim().length === 0;
  const rawBytes = Buffer.byteLength(content, 'utf8');
  const includedPaths = [];

  // Expand @[label](path) includes (1 level) for accurate 24,000-byte cap calculation
  let expandedContent = content;
  if (!isEmpty && content.includes('@[')) {
    const ruleDir = path.dirname(filePath);
    expandedContent = content.replace(/@\[([^\]]*)\]\(([^)]+)\)/g, (fullMatch, _label, rawTarget) => {
      const target = String(rawTarget || '').trim();
      if (!target || /^https?:\/\//i.test(target)) return fullMatch;
      let resolvedInc = target;
      if (target === '~' || target.startsWith('~/') || target.startsWith('~\\')) {
        resolvedInc = path.join(os.homedir(), target.slice(1));
      } else if (!path.isAbsolute(target)) {
        resolvedInc = path.resolve(ruleDir, target);
      }
      try {
        if (
          fs.existsSync(resolvedInc) &&
          path.normalize(resolvedInc).toLowerCase() !== path.normalize(filePath).toLowerCase() &&
          fs.statSync(resolvedInc).isFile()
        ) {
          includedPaths.push(path.normalize(resolvedInc));
          const incRaw = fs.readFileSync(resolvedInc, 'utf8');
          const incBody = incRaw.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
          return incBody;
        }
      } catch (_) {}
      return fullMatch;
    });
  }

  const effectiveBytes = isEmpty ? 0 : Buffer.byteLength(expandedContent, 'utf8');
  const isTruncated = !isEmpty && effectiveBytes > RULE_PER_FILE_BYTE_LIMIT;
  const loadedBytes = isEmpty ? 0 : Math.min(effectiveBytes, RULE_PER_FILE_BYTE_LIMIT);
  const truncatedBytes = isTruncated ? (effectiveBytes - RULE_PER_FILE_BYTE_LIMIT) : 0;
  const loadedPercent = (!isEmpty && effectiveBytes > 0)
    ? Math.max(1, Math.min(100, Math.round((loadedBytes / effectiveBytes) * 100)))
    : 100;

  const fm = parseFrontmatter(content);
  const rawTrigger = fm.trigger ? String(fm.trigger).trim() : '';
  const globs = fm.globs ? String(fm.globs).trim() : (fm.glob ? String(fm.glob).trim() : '');

  let isSkippedByEngine = false;
  let skipReason = '';
  let activationMode = 'always_on';

  if (isNestedDepth && !registeredInManifest) {
    isSkippedByEngine = true;
    skipReason = 'nested_depth';
  }

  if (isStandaloneAgentFile) {
    if (rawTrigger && VALID_RULE_TRIGGERS.has(rawTrigger)) {
      activationMode = rawTrigger;
    } else {
      activationMode = 'always_on';
    }
  } else if (requireTrigger) {
    if (!rawTrigger) {
      if (!isSkippedByEngine) {
        isSkippedByEngine = true;
        skipReason = 'missing_trigger';
      }
      activationMode = 'none';
    } else if (!VALID_RULE_TRIGGERS.has(rawTrigger)) {
      if (!isSkippedByEngine) {
        isSkippedByEngine = true;
        skipReason = 'invalid_trigger';
      }
      activationMode = 'none';
    } else {
      activationMode = rawTrigger;
      if (rawTrigger === 'glob' && !globs && !isSkippedByEngine) {
        isSkippedByEngine = true;
        skipReason = 'missing_globs';
      } else if (rawTrigger === 'model_decision' && !fm.description && !isSkippedByEngine) {
        isSkippedByEngine = true;
        skipReason = 'missing_description';
      }
    }
  } else if (rawTrigger && VALID_RULE_TRIGGERS.has(rawTrigger)) {
    activationMode = rawTrigger;
  }

  let description = '';
  if (isEmpty) {
    description = 'Empty rule file (0 bytes — not injected into context)';
  } else if (fm.description) {
    description = fm.description;
  } else if (fallbackDescription) {
    description = fallbackDescription;
  } else {
    const cleanBody = content
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/^\s*---\r?\n[\s\S]*?\r?\n---/, '');
    const lines = cleanBody
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('---'));
    if (lines.length > 0) {
      description = lines[0].slice(0, 150);
    }
  }

  return {
    isEmpty,
    rawBytes,
    effectiveBytes,
    loadedBytes,
    truncatedBytes,
    loadedPercent,
    isTruncated,
    trigger: rawTrigger,
    invalidTriggerValue: (rawTrigger && !VALID_RULE_TRIGGERS.has(rawTrigger)) ? rawTrigger : '',
    activationMode,
    globs,
    isSkippedByEngine,
    skipReason,
    includedPaths,
    description
  };
}

// Recursive Markdown file collector (for rules with subdirectories)
function getMarkdownFilesRecursive(dirPath, baseDir = dirPath) {
  const mdFiles = [];
  if (!fs.existsSync(dirPath)) return mdFiles;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullP = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        mdFiles.push(...getMarkdownFilesRecursive(fullP, baseDir));
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        mdFiles.push({
          fullPath: fullP,
          name: entry.name,
          relPath: path.relative(baseDir, fullP)
        });
      }
    }
  } catch (e) {
    logDebug(`getMarkdownFilesRecursive error in ${dirPath}: ${e.message}`);
  }
  return mdFiles;
}

function readPluginInfo(pluginDir) {
  const name = path.basename(pluginDir);
  const pluginJsonPath = path.join(pluginDir, 'plugin.json');
  let info = {
    id: name,
    name: name,
    displayName: name,
    description: '',
    version: '1.0.0',
    author: '',
    disabled: false
  };

  if (fs.existsSync(pluginJsonPath)) {
    try {
      const content = fs.readFileSync(pluginJsonPath, 'utf8');
      const data = JSON.parse(content);
      info.displayName = String(data.displayName || data.name || name);
      info.name = String(data.name || name);
      info.description = String(data.description || '');
      info.version = String(data.version || '1.0.0');
      info.author = (typeof data.author === 'object' && data.author !== null) 
        ? String(data.author.name || '') 
        : String(data.author || '');
      info.disabled = data.disabled === true;
      info.repository = data.repository || '';
      info.homepage = data.homepage || '';
    } catch (e) {
      logDebug(`Error parsing plugin.json for ${name}: ${e.message}`);
    }
  }

  // Scan skills in plugin (supports both skills/<name>/SKILL.md and root skills/SKILL.md; deduplicates duplicate skill names per plugin like agy loader)
  const skills = [];
  const seenPluginSkillNames = new Set();
  const skillsPath = path.join(pluginDir, 'skills');
  if (fs.existsSync(skillsPath)) {
    try {
      if (getSkillMdPath(skillsPath)) {
        const rootSkillInfo = readSkillInfo(skillsPath);
        rootSkillInfo.id = rootSkillInfo.name && rootSkillInfo.name !== 'skills' ? rootSkillInfo.name : name;
        rootSkillInfo.physicalPath = skillsPath;
        seenPluginSkillNames.add(String(rootSkillInfo.name || rootSkillInfo.id).toLowerCase());
        skills.push(rootSkillInfo);
      }
      const entries = fs.readdirSync(skillsPath, { withFileTypes: true });
      for (const entry of entries) {
        let isDirLike = entry.isDirectory();
        if (!isDirLike && entry.isSymbolicLink()) {
          try {
            isDirLike = fs.statSync(path.join(skillsPath, entry.name)).isDirectory();
          } catch (_) {}
        }
        if (isDirLike) {
          const sPath = path.join(skillsPath, entry.name);
          if (getSkillMdPath(sPath)) {
            const sInfo = readSkillInfo(sPath);
            sInfo.id = entry.name;
            sInfo.physicalPath = sPath;
            const skillNameKey = String(sInfo.name || sInfo.id).toLowerCase();
            if (seenPluginSkillNames.has(skillNameKey)) {
              continue;
            }
            seenPluginSkillNames.add(skillNameKey);
            skills.push(sInfo);
          }
        }
      }
    } catch (e) {
      logDebug(`Error scanning skills in plugin ${name}: ${e.message}`);
    }
  }
  skills.sort((a, b) => a.displayName.localeCompare(b.displayName));
  
  // Scan rules in plugin (strictly inside rules/ subdirectory per Antigravity plugin spec;
  // plugin-root AGENTS.md / GEMINI.md are repository dev instructions and are NOT exported by Antigravity)
  const rules = [];
  const rulesPath = path.join(pluginDir, 'rules');
  if (fs.existsSync(rulesPath)) {
    try {
      const mdFiles = getMarkdownFilesRecursive(rulesPath);
      for (const item of mdFiles) {
        const relNorm = item.relPath.replace(/\\/g, '/');
        const isNested = relNorm.includes('/');
        const inspected = inspectRuleFile(item.fullPath, {
          requireTrigger: true,
          isNestedDepth: isNested,
          registeredInManifest: false
        });
        rules.push({
          id: relNorm,
          name: item.name,
          displayName: item.relPath !== item.name ? item.relPath : item.name,
          description: inspected.description,
          isEmpty: inspected.isEmpty,
          rawBytes: inspected.rawBytes,
          effectiveBytes: inspected.effectiveBytes,
          loadedBytes: inspected.loadedBytes,
          truncatedBytes: inspected.truncatedBytes,
          loadedPercent: inspected.loadedPercent,
          isTruncated: inspected.isTruncated,
          trigger: inspected.trigger,
          invalidTriggerValue: inspected.invalidTriggerValue,
          activationMode: inspected.activationMode,
          globs: inspected.globs,
          isSkippedByEngine: inspected.isSkippedByEngine,
          skipReason: inspected.skipReason,
          includedPaths: inspected.includedPaths,
          physicalPath: item.fullPath
        });
      }
    } catch (e) {
      logDebug(`Error scanning rules in plugin ${name}: ${e.message}`);
    }
  }

  rules.sort((a, b) => a.displayName.localeCompare(b.displayName));

  // Scan hooks in plugin (supports array, { hooks: [...] }, and named event map)
  const hooks = [];
  const hooksJsonPath = path.join(pluginDir, 'hooks.json');
  if (fs.existsSync(hooksJsonPath)) {
    try {
      const content = fs.readFileSync(hooksJsonPath, 'utf8');
      const data = JSON.parse(content);
      hooks.push(...extractHooksEntries(data, hooksJsonPath));
    } catch (e) {
      logDebug(`Error scanning hooks in plugin ${name}: ${e.message}`);
    }
  }

  // Scan MCP servers in plugin (supports mcp_config.json, .mcp.json, and mcp.json via shared-core DEDICATED_MCP_FILES)
  const mcpServers = [];
  const mcpConfigCandidates = [...sharedArtifactCore.DEDICATED_MCP_FILES].map((f) => path.join(pluginDir, f));
  const mcpConfigPath = mcpConfigCandidates.find((p) => fs.existsSync(p));
  if (mcpConfigPath) {
    try {
      const content = fs.readFileSync(mcpConfigPath, 'utf8');
      const data = JSON.parse(content);
      const serversObj = (data && typeof data === 'object' && !Array.isArray(data))
        ? (data.mcpServers || data.servers || data)
        : null;
      if (serversObj && typeof serversObj === 'object' && !Array.isArray(serversObj)) {
        for (const [sName, sCfg] of Object.entries(serversObj)) {
          if (sName === '$schema') continue;
          if (sCfg && typeof sCfg === 'object' && !Array.isArray(sCfg)) {
            mcpServers.push({
              name: sName,
              command: sCfg.command || '',
              args: Array.isArray(sCfg.args) ? sCfg.args : [],
              env: sCfg.env || {},
              serverUrl: sCfg.serverUrl || sCfg.url || sCfg.httpUrl || '',
              disabled: sCfg.disabled === true,
              enabled: sCfg.enabled !== false && sCfg.disabled !== true,
              description: sCfg.description || '',
              physicalPath: mcpConfigPath
            });
          }
        }
      }
    } catch (e) {
      logDebug(`Error scanning MCP servers in plugin ${name}: ${e.message}`);
    }
  }

  // Scan workflows in plugin
  const workflows = [];
  const workflowsPath = path.join(pluginDir, 'workflows');
  if (fs.existsSync(workflowsPath)) {
    try {
      const entries = fs.readdirSync(workflowsPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith('.md')) {
          const wPath = path.join(workflowsPath, entry.name);
          const wInfo = readWorkflowInfo(wPath);
          wInfo.id = entry.name;
          wInfo.physicalPath = wPath;
          workflows.push(wInfo);
        }
      }
    } catch (e) {
      logDebug(`Error scanning workflows in plugin ${name}: ${e.message}`);
    }
  }
  workflows.sort((a, b) => a.displayName.localeCompare(b.displayName));

  // Scan UI & background sidecars in plugin (sidecars/<id>/sidecar.json)
  const sidecars = [];
  const sidecarsPath = path.join(pluginDir, 'sidecars');
  if (fs.existsSync(sidecarsPath)) {
    try {
      const entries = fs.readdirSync(sidecarsPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const scJsonPath = path.join(sidecarsPath, entry.name, 'sidecar.json');
          if (fs.existsSync(scJsonPath)) {
            let scData = {};
            try {
              scData = JSON.parse(fs.readFileSync(scJsonPath, 'utf8'));
            } catch (_) {}
            const uiViews = scData.ui_config && Array.isArray(scData.ui_config.views) ? scData.ui_config.views : [];
            sidecars.push({
              id: entry.name,
              name: entry.name,
              displayName: String(scData.display_name || (scData.ui_config && scData.ui_config.display_name) || entry.name),
              description: String(scData.description || ''),
              command: String(scData.command || scData.builtin || ''),
              args: Array.isArray(scData.args) ? scData.args : [],
              hasWebUi: Boolean(scData.has_web_ui || uiViews.length > 0),
              restartPolicy: String(scData.restart_policy || ''),
              physicalPath: scJsonPath
            });
          }
        }
      }
    } catch (e) {
      logDebug(`Error scanning sidecars in plugin ${name}: ${e.message}`);
    }
  }
  sidecars.sort((a, b) => a.displayName.localeCompare(b.displayName));

  info.skills = skills;
  info.skillsCount = skills.length;
  info.rules = rules;
  info.rulesCount = rules.length;
  info.workflows = workflows;
  info.workflowsCount = workflows.length;
  info.hooks = hooks;
  info.hooksCount = hooks.length;
  info.mcpServers = mcpServers;
  info.mcpList = mcpServers;
  info.hasMcp = mcpServers.length > 0;
  info.sidecars = sidecars;
  info.sidecarsCount = sidecars.length;
  info.hasSidecars = sidecars.length > 0;

  return info;
}

function readSkillInfo(skillDir) {
  let isDirectMdFile = false;
  if (skillDir && skillDir.toLowerCase().endsWith('.md') && fs.existsSync(skillDir)) {
    try {
      isDirectMdFile = fs.statSync(skillDir).isFile();
    } catch (_) {}
  }
  const name = isDirectMdFile ? path.basename(skillDir, path.extname(skillDir)) : path.basename(skillDir);
  let displayName = name;
  let description = '';
  let resolvedName = name;
  let disableModelInvocation = false;
  let userInvocable = true;
  let bodyBytes = 0;
  let isTruncated = false;
  let loadedBytes = 0;
  let truncatedBytes = 0;
  let loadedPercent = 100;
  let nameFolderMismatch = false;
  const skillMdPath = isDirectMdFile ? skillDir : getSkillMdPath(skillDir);
  if (skillMdPath) {
    try {
      const content = fs.readFileSync(skillMdPath, 'utf8');
      const bodyOnly = content.replace(/^(?:\s*<!--[\s\S]*?-->\s*)*---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
      bodyBytes = Buffer.byteLength(bodyOnly, 'utf8');
      isTruncated = bodyBytes > RULE_PER_FILE_BYTE_LIMIT;
      loadedBytes = Math.min(bodyBytes, RULE_PER_FILE_BYTE_LIMIT);
      truncatedBytes = isTruncated ? (bodyBytes - RULE_PER_FILE_BYTE_LIMIT) : 0;
      loadedPercent = bodyBytes > 0 ? Math.max(1, Math.min(100, Math.round((loadedBytes / bodyBytes) * 100))) : 100;

      const titleMatch = content.match(/^#{1,6}\s+(.+)$/m);
      if (titleMatch) {
        displayName = titleMatch[1].replace(/<!--[\s\S]*?-->/g, '').trim();
      }
      
      const fm = parseFrontmatter(content);
      const inspected = sharedArtifactCore.inspectSkillText(content, { allowLegacyKeys: false });
      if (fm.name) {
        resolvedName = fm.name.trim();
        nameFolderMismatch = resolvedName !== name;
      }
      if (inspected && inspected.hidden === true) {
        disableModelInvocation = true;
      } else if (String(fm['disable-model-invocation'] || '').trim().toLowerCase() === 'true') {
        disableModelInvocation = true;
      }
      if (inspected && inspected.manual === false) {
        userInvocable = false;
      } else if (String(fm['user-invocable'] || '').trim().toLowerCase() === 'false') {
        userInvocable = false;
      }
      var kebabInvalid = Boolean(inspected && inspected.kebabInvalid);
      var skillValidationError = (inspected && !inspected.ok && !inspected.kebabInvalid) ? inspected.reason : null;
      if (fm.description) {
        description = fm.description.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();
      } else {
        const cleanContent = content
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/^(?:\s*<!--[\s\S]*?-->\s*)*---\r?\n[\s\S]*?\r?\n---/, '')
          .replace(/^#{1,6}\s+.+$/gm, '')
          .trim();
        const firstParagraph = cleanContent.split(/\r?\n\r?\n/)[0] || '';
        description = firstParagraph.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();
      }
    } catch (e) {
      logDebug(`Error parsing SKILL.md for ${name}: ${e.message}`);
    }
  }
  return {
    id: name,
    folderName: name,
    name: resolvedName,
    displayName,
    description: description || 'No description provided.',
    disableModelInvocation,
    modelInvocable: !disableModelInvocation,
    userInvocable,
    kebabInvalid: Boolean(typeof kebabInvalid !== 'undefined' && kebabInvalid),
    skillValidationError: typeof skillValidationError !== 'undefined' ? skillValidationError : null,
    skillMdPath: skillMdPath || null,
    bodyBytes,
    loadedBytes,
    truncatedBytes,
    loadedPercent,
    isTruncated,
    nameFolderMismatch
  };
}

function readWorkflowInfo(workflowPath) {
  const name = path.basename(workflowPath);
  let displayName = name;
  let description = '';
  let resolvedName = path.basename(workflowPath, path.extname(workflowPath));

  if (fs.existsSync(workflowPath)) {
    try {
      const content = fs.readFileSync(workflowPath, 'utf8');
      const titleMatch = content.match(/^#{1,6}\s+(.+)$/m);
      if (titleMatch) displayName = titleMatch[1].trim();

      const fm = parseFrontmatter(content);
      if (fm.name) {
        resolvedName = fm.name.trim();
      }
      if (fm.description) {
        description = fm.description.replace(/\s+/g, ' ').trim();
      } else {
        const cleanContent = sharedArtifactCore.stripFrontmatter(content).replace(/^#{1,6}\s+.+$/gm, '').trim();
        const firstParagraph = cleanContent.split(/\r?\n\r?\n/)[0] || '';
        description = firstParagraph.replace(/\s+/g, ' ').trim();
      }
    } catch (e) {
      logDebug(`Error parsing workflow for ${name}: ${e.message}`);
    }
  }
  return {
    id: name,
    name: resolvedName,
    displayName,
    description: description || 'No description provided.'
  };
}

// Export core path, runtime, and artifact-inspection primitives first so extracted
// submodules (`antigravityConfigs`, `moveDestinations`) can safely require `./fsUtils`
// without circular CommonJS initialization gaps.
Object.assign(exports, {
  logDebug,
  getActiveLanguage,
  getActivePluginsPath,
  getActiveSkillsPath,
  getActiveWorkflowsPath,
  getDefaultStoragePath,
  getGlobalStoragePath,
  getBuiltinPath,
  getBuiltinPaths,
  getRuntimeTarget,
  setRuntimeTarget,
  isIdeRuntime,
  isDshRuntime,
  sharedArtifactCore,
  getAntigravityIdePath,
  isSubpathOf,
  isSameOrSubpathOf,
  getConfigResolutionBaseDir,
  safeMoveDir,
  mergeDirs,
  parseFrontmatter,
  extractHooksEntries,
  getSkillMdPath,
  readPluginInfo,
  readSkillInfo,
  readWorkflowInfo,
  getWorkspaceCustomizationDirs,
  getAncestorDirsUpToRepoRoot,
  inspectRuleFile,
  RULE_PER_FILE_BYTE_LIMIT,
  RULES_AGGREGATE_TOKEN_BUDGET,
  getMarkdownFilesRecursive
});

Object.assign(
  exports,
  require('./webviewAssembler'),
  require('./antigravityConfigs'),
  require('./moveDestinations')
);


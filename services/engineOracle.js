const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { isIdeRuntime, logDebug } = require('./fsUtils');

// In-memory ground-truth caches from official Antigravity CLI (`agy`)
let _agyBinaryChecked = false;
let _agyBinaryPath = null;

let _pluginListCache = {
  timestamp: 0,
  byPath: new Map(),
  byName: new Map(),
  raw: null
};

// Map<normPhysicalPath, { signature: string, report: object, timestamp: number }>
const _pluginValidateCache = new Map();

let _refreshInFlight = null;

function resolveAgyBinary() {
  const homeBin = path.join(os.homedir(), '.gemini', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy');
  if (fs.existsSync(homeBin)) {
    _agyBinaryChecked = true;
    _agyBinaryPath = homeBin;
    return homeBin;
  }
  if (_agyBinaryChecked) return _agyBinaryPath;
  _agyBinaryChecked = true;
  _agyBinaryPath = process.platform === 'win32' ? 'agy.exe' : 'agy';
  return _agyBinaryPath;
}

function normKey(p) {
  if (!p) return '';
  return path.normalize(String(p).trim()).replace(/[\\/]+$/, '').toLowerCase();
}

function computePluginMtimeSignature(pluginDir) {
  if (!pluginDir || !fs.existsSync(pluginDir)) return 'missing';
  const parts = [];
  const candidates = [
    pluginDir,
    path.join(pluginDir, 'plugin.json'),
    path.join(pluginDir, 'mcp_config.json'),
    path.join(pluginDir, '.mcp.json'),
    path.join(pluginDir, 'mcp.json'),
    path.join(pluginDir, 'hooks.json'),
    path.join(pluginDir, 'AGENTS.md'),
    path.join(pluginDir, 'GEMINI.md'),
    path.join(pluginDir, 'rules'),
    path.join(pluginDir, 'skills'),
    path.join(pluginDir, 'skills', 'SKILL.md'),
    path.join(pluginDir, 'sidecars')
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        const st = fs.statSync(c);
        parts.push(`${path.basename(c)}:${Math.floor(st.mtimeMs)}:${st.size}`);
      }
    } catch (_) {}
  }
  // Also include child mtimes of rules/, skills/, and sidecars/ one level deep for instant edit detection
  for (const sub of ['rules', 'skills', 'sidecars']) {
    const subDir = path.join(pluginDir, sub);
    try {
      if (fs.existsSync(subDir)) {
        const entries = fs.readdirSync(subDir, { withFileTypes: true });
        for (const ent of entries) {
          const fullP = path.join(subDir, ent.name);
          let targetP = fullP;
          if (ent.isDirectory()) {
            if (sub === 'skills' && fs.existsSync(path.join(fullP, 'SKILL.md'))) {
              targetP = path.join(fullP, 'SKILL.md');
            } else if (sub === 'sidecars' && fs.existsSync(path.join(fullP, 'sidecar.json'))) {
              targetP = path.join(fullP, 'sidecar.json');
            }
          }
          const st = fs.statSync(targetP);
          parts.push(`${sub}/${ent.name}:${Math.floor(st.mtimeMs)}:${st.size}`);
        }
      }
    } catch (_) {}
  }
  return parts.join('|');
}

function execAgyJson(args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const bin = resolveAgyBinary();
    if (!bin) return resolve(null);

    execFile(
      bin,
      args,
      {
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true
      },
      (err, stdout) => {
        // Note: `agy plugin validate --json` exits with code 1 when a plugin has error findings,
        // while still emitting a valid JSON report on stdout.
        const rawOut = typeof stdout === 'string' ? stdout.trim() : '';
        if (!rawOut) {
          if (err) logDebug(`execAgyJson(${args.join(' ')}) failed with no stdout: ${err.message}`);
          return resolve(null);
        }
        try {
          const parsed = JSON.parse(rawOut);
          resolve(parsed);
        } catch (parseErr) {
          logDebug(`execAgyJson(${args.join(' ')}) JSON parse error: ${parseErr.message}`);
          resolve(null);
        }
      }
    );
  });
}

async function refreshEngineOracleAsync(plugins = [], options = {}) {
  const force = options.force === true;
  if (_refreshInFlight && !force) {
    return _refreshInFlight;
  }
  const prevInFlight = _refreshInFlight;

  const runTask = async () => {
    if (force && prevInFlight) {
      try {
        await prevInFlight;
      } catch (_) {}
    }
    const now = Date.now();
    let updated = false;

    // 1. Refresh `agy plugin list --json` if forced or older than 8 seconds
    if (force || !_pluginListCache.raw || (now - _pluginListCache.timestamp > 8000)) {
      const listJson = await execAgyJson(['plugin', 'list', '--json'], 6500);
      if (Array.isArray(listJson)) {
        const byPath = new Map();
        const byName = new Map();
        for (const item of listJson) {
          if (item && item.path) {
            byPath.set(normKey(item.path), item);
          }
          if (item && item.name) {
            byName.set(String(item.name).toLowerCase(), item);
          }
        }
        _pluginListCache = {
          timestamp: Date.now(),
          byPath,
          byName,
          raw: listJson
        };
        updated = true;
      }
    }

    // 2. Validate plugins via `agy plugin validate <dir> --json` (cached by mtime signature)
    const toValidate = [];
    for (const p of plugins || []) {
      if (!p || !p.physicalPath || !fs.existsSync(p.physicalPath)) continue;
      const key = normKey(p.physicalPath);
      const sig = computePluginMtimeSignature(p.physicalPath);
      const cached = _pluginValidateCache.get(key);
      if (force || !cached || cached.signature !== sig) {
        toValidate.push({ key, physicalPath: p.physicalPath, sig });
      }
    }

    // Run validations in bounded batches of 4 to avoid process spawn storms
    const BATCH_SIZE = 4;
    for (let i = 0; i < toValidate.length; i += BATCH_SIZE) {
      const batch = toValidate.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (item) => {
          const report = await execAgyJson(['plugin', 'validate', item.physicalPath, '--json'], 5000);
          if (report && typeof report === 'object') {
            _pluginValidateCache.set(item.key, {
              signature: item.sig,
              report,
              timestamp: Date.now()
            });
            updated = true;
          }
        })
      );
    }

    return {
      updated,
      cliAvailable: Array.isArray(_pluginListCache.raw) || _pluginValidateCache.size > 0,
      validatedPluginsCount: _pluginValidateCache.size
    };
  };

  const currentTask = runTask().finally(() => {
    if (_refreshInFlight === currentTask) {
      _refreshInFlight = null;
    }
  });
  _refreshInFlight = currentTask;

  return currentTask;
}

function invalidateEngineOracleCache() {
  _pluginListCache.timestamp = 0;
}

function hasCachedOracleData() {
  return Array.isArray(_pluginListCache.raw) || _pluginValidateCache.size > 0;
}

/**
 * Synchronously enriches scanned plugins, skills, and rules with cached ground-truth
 * verification from `agy` CLI (`plugin list --json` and `plugin validate --json`).
 * Returns a summary object of detected divergences and findings.
 */
function applyEngineOracleToData(data, targetOverride = null) {
  const ideMode = isIdeRuntime(targetOverride);
  const plugins = (data && Array.isArray(data.plugins)) ? data.plugins : [];
  const skills = (data && Array.isArray(data.skills)) ? data.skills : [];
  const rules = (data && Array.isArray(data.rules)) ? data.rules : [];

  const divergences = [];
  const engineFindingsSummary = [];
  const cliAvailable = hasCachedOracleData();

  const pluginMapById = new Map();
  for (const p of plugins) {
    pluginMapById.set(p.id, p);
    if (p.physicalPath) {
      pluginMapById.set(normKey(p.physicalPath), p);
    }
  }

  for (const p of plugins) {
    if (!p || !p.physicalPath) continue;
    const key = normKey(p.physicalPath);
    const cliEntry = _pluginListCache.byPath.get(key) || null;
    const valCached = _pluginValidateCache.get(key) || null;
    const valReport = valCached ? valCached.report : null;

    p.engineVerified = Boolean(cliEntry || valReport);
    p.engineMismatch = false;
    p.engineMismatchReasons = [];
    p.engineFindings = [];
    p.engineErrorsCount = 0;
    p.engineWarningsCount = 0;

    // A. Compare global ON/OFF toggle state against `agy plugin list --json` (for plugins in default global root)
    if (cliEntry && !ideMode && !p.isLocal && !p.isShadowedDuplicate && p.projectOverride === 'none') {
      const cliEnabled = Boolean(cliEntry.enabled);
      const managerEnabled = Boolean(p.isEnabled);
      p.engineActualEnabled = cliEnabled;
      if (cliEnabled !== managerEnabled) {
        p.engineMismatch = true;
        const msg = `Toggle=${managerEnabled ? 'ON' : 'OFF'}, agy engine=${cliEnabled ? 'ON' : 'OFF'}`;
        p.engineMismatchReasons.push(msg);
        divergences.push({
          type: 'engine_toggle_mismatch',
          category: 'plugin',
          itemId: p.id,
          itemName: p.displayName || p.name || p.id,
          managerState: managerEnabled,
          engineState: cliEnabled,
          reason: msg
        });
      }
    }

    // B. Inspect `agy plugin validate --json` components & findings
    if (valReport) {
      const findings = Array.isArray(valReport.findings) ? valReport.findings : [];
      // Keep errors and warnings (skip cosmetic missing-logo notes and marketplace-only 'no version:' warnings on read-only built-in plugins)
      const actionableFindings = findings.filter((f) => {
        if (!f || (f.severity !== 'error' && f.severity !== 'warning')) return false;
        if (p.isBuiltin && f.severity === 'warning' && String(f.message || '').startsWith('no version:')) {
          return false;
        }
        return true;
      });
      p.engineFindings = actionableFindings;
      p.engineErrorsCount = actionableFindings.filter((f) => f.severity === 'error').length;
      p.engineWarningsCount = actionableFindings.filter((f) => f.severity === 'warning').length;

      for (const f of actionableFindings) {
        engineFindingsSummary.push({
          pluginId: p.id,
          pluginName: p.displayName || p.name || p.id,
          isEnabled: Boolean(p.isEnabled),
          severity: f.severity,
          file: f.file || 'plugin.json',
          message: f.message || ''
        });
      }

      if (valReport.components && typeof valReport.components === 'object') {
        const comp = valReport.components;
        p.engineComponents = comp;

        // Compare our scanner's non-skipped counts against the native loader's component counts
        const ourValidRulesCount = (p.rules || []).filter((r) => !r.isSkippedByEngine).length;
        const ourSkillsCount = (p.skills || []).length;
        const ourMcpCount = (p.mcpServers || []).length;
        const ourSidecarsCount = (p.sidecars || []).length;

        const countDiffs = [];
        if (typeof comp.rules === 'number' && comp.rules !== ourValidRulesCount) {
          countDiffs.push(`rules: scanner=${ourValidRulesCount} vs agy=${comp.rules}`);
        }
        if (typeof comp.skills === 'number' && comp.skills !== ourSkillsCount) {
          countDiffs.push(`skills: scanner=${ourSkillsCount} vs agy=${comp.skills}`);
        }
        if (typeof comp.mcpServers === 'number' && comp.mcpServers !== ourMcpCount) {
          countDiffs.push(`mcp: scanner=${ourMcpCount} vs agy=${comp.mcpServers}`);
        }
        if (typeof comp.sidecars === 'number' && comp.sidecars !== ourSidecarsCount) {
          countDiffs.push(`sidecars: scanner=${ourSidecarsCount} vs agy=${comp.sidecars}`);
        }

        if (countDiffs.length > 0) {
          p.engineMismatch = true;
          const diffStr = countDiffs.join(', ');
          p.engineMismatchReasons.push(diffStr);
          divergences.push({
            type: 'engine_component_mismatch',
            category: 'plugin',
            itemId: p.id,
            itemName: p.displayName || p.name || p.id,
            reason: diffStr
          });
        }
      }
    }
  }

  // C. Propagate plugin-level findings down to individual plugin rules and plugin skills (including nested parent.rules / parent.skills)
  const isSkipFinding = (f) =>
    f.severity === 'error' ||
    /^(skipped|never loaded):/i.test(String(f.message || '').trim());

  const applyRuleFindings = (r, parent) => {
    const relFromPlugin = path.relative(parent.physicalPath, r.physicalPath).replace(/\\/g, '/').toLowerCase();
    const matched = (parent.engineFindings || []).filter((f) => String(f.file || '').replace(/\\/g, '/').toLowerCase() === relFromPlugin);
    if (matched.length > 0) {
      r.engineFindings = matched;
      if (matched.some(isSkipFinding)) {
        r.isSkippedByEngine = true;
        r.skipReason = r.skipReason || 'engine_validate_error';
        r.engineErrorText = matched.map((f) => f.message).join('; ');
        r.isEnabled = false;
      }
    }
  };

  const applySkillFindings = (s, parent) => {
    const relDirFromPlugin = path.relative(parent.physicalPath, s.physicalPath).replace(/\\/g, '/').toLowerCase();
    const matched = (parent.engineFindings || []).filter((f) => {
      const fNorm = String(f.file || '').replace(/\\/g, '/').toLowerCase();
      return fNorm === relDirFromPlugin || fNorm.startsWith(relDirFromPlugin + '/');
    });
    if (matched.length > 0) {
      s.engineFindings = matched;
      if (matched.some(isSkipFinding)) {
        s.isSkippedByEngine = true;
        s.engineErrorText = matched.map((f) => f.message).join('; ');
        s.isEnabled = false;
      }
    }
  };

  for (const p of plugins) {
    if (!p || !p.physicalPath || !Array.isArray(p.engineFindings) || p.engineFindings.length === 0) continue;
    for (const r of p.rules || []) {
      if (r && r.physicalPath) applyRuleFindings(r, p);
    }
    for (const s of p.skills || []) {
      if (s && s.physicalPath) applySkillFindings(s, p);
    }
  }

  for (const r of rules) {
    if (!r || !r.isPlugin || !r.pluginId) continue;
    const parent = pluginMapById.get(r.pluginId);
    if (!parent || !parent.physicalPath) continue;
    applyRuleFindings(r, parent);
  }

  for (const s of skills) {
    if (!s || !s.isPlugin || !s.pluginId) continue;
    const parent = pluginMapById.get(s.pluginId);
    if (!parent || !parent.physicalPath) continue;
    applySkillFindings(s, parent);
  }

  return {
    cliAvailable,
    divergences,
    findings: engineFindingsSummary,
    lastListTimestamp: _pluginListCache.timestamp
  };
}

// Test injection helper for deterministic unit testing without spawning external binaries
function _injectMockOracleCache({ listItems = null, validateReports = null } = {}) {
  if (Array.isArray(listItems)) {
    const byPath = new Map();
    const byName = new Map();
    for (const item of listItems) {
      if (item && item.path) byPath.set(normKey(item.path), item);
      if (item && item.name) byName.set(String(item.name).toLowerCase(), item);
    }
    _pluginListCache = {
      timestamp: Date.now(),
      byPath,
      byName,
      raw: listItems
    };
  }
  if (validateReports && typeof validateReports === 'object') {
    for (const [pPath, report] of Object.entries(validateReports)) {
      _pluginValidateCache.set(normKey(pPath), {
        signature: computePluginMtimeSignature(pPath),
        report,
        timestamp: Date.now()
      });
    }
  }
}

function _clearAllOracleCaches() {
  _pluginListCache = { timestamp: 0, byPath: new Map(), byName: new Map(), raw: null };
  _pluginValidateCache.clear();
}

module.exports = {
  resolveAgyBinary,
  refreshEngineOracleAsync,
  invalidateEngineOracleCache,
  hasCachedOracleData,
  applyEngineOracleToData,
  _injectMockOracleCache,
  _clearAllOracleCaches
};

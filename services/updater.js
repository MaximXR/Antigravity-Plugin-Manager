/**
 * services/updater.js
 * Plugin Update Engine for Antigravity Plugin Manager
 * Supports checking updates via GitHub raw manifest and applying updates via git pull or git clone.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const os = require('os');
const { execFile } = require('child_process');
const { triggerIdeScannerFlush } = require('./fsUtils');
const sharedArtifactCore = require('./shared-core/index.cjs');

/**
 * Parses GitHub repository info from plugin manifest or .git config
 * Returns { owner, repo, repoUrl, cleanUrl } or null
 */
function parsePluginRepo(plugin) {
  let rawUrl = '';

  // 1. From plugin manifest
  if (typeof plugin.repository === 'string') {
    rawUrl = plugin.repository;
  } else if (plugin.repository && typeof plugin.repository.url === 'string') {
    rawUrl = plugin.repository.url;
  } else if (typeof plugin.homepage === 'string' && plugin.homepage.includes('github.com')) {
    rawUrl = plugin.homepage;
  }

  // 1b. Fallback: read directly from plugin.json if physicalPath exists
  if (!rawUrl && plugin.physicalPath) {
    const pjPath = path.join(plugin.physicalPath, 'plugin.json');
    if (fs.existsSync(pjPath)) {
      try {
        const pj = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
        if (typeof pj.repository === 'string') rawUrl = pj.repository;
        else if (pj.repository && typeof pj.repository.url === 'string') rawUrl = pj.repository.url;
        else if (typeof pj.homepage === 'string' && pj.homepage.includes('github.com')) rawUrl = pj.homepage;
      } catch (_) {}
    }
  }

  // 2. From .git directory if present
  if (!rawUrl && plugin.physicalPath) {
    const gitDir = path.join(plugin.physicalPath, '.git');
    if (fs.existsSync(gitDir)) {
      try {
        const configPath = path.join(gitDir, 'config');
        if (fs.existsSync(configPath)) {
          const configContent = fs.readFileSync(configPath, 'utf8');
          const match = configContent.match(/url\s*=\s*(.+)/);
          if (match && match[1]) {
            rawUrl = match[1].trim();
          }
        }
      } catch (e) {
        // ignore
      }
    }
  }

  if (!rawUrl) return null;

  return sharedArtifactCore.parseGitHubRepoUrl(rawUrl);
}

/**
 * Semver comparison helper
 * Returns 1 if vA > vB, -1 if vA < vB, 0 if equal
 */
function compareSemver(vA, vB) {
  if (!vA && !vB) return 0;
  if (!vA) return -1;
  if (!vB) return 1;

  // Clean leading 'v' and strip SemVer 2.0.0 build metadata (+build...)
  const cleanA = String(vA).replace(/^[vV]/, '').trim().split('+')[0];
  const cleanB = String(vB).replace(/^[vV]/, '').trim().split('+')[0];

  if (cleanA === cleanB) return 0;

  const parseSemver = (verStr) => {
    const dashIdx = verStr.indexOf('-');
    const coreStr = dashIdx === -1 ? verStr : verStr.slice(0, dashIdx);
    const preStr = dashIdx === -1 ? '' : verStr.slice(dashIdx + 1);
    const coreParts = coreStr.split('.').map((p) => {
      const n = parseInt(p, 10);
      return Number.isNaN(n) ? 0 : n;
    });
    const preParts = preStr ? preStr.split('.').map((p) => (/^\d+$/.test(p) ? parseInt(p, 10) : p)) : [];
    return { coreParts, preParts };
  };

  const parsedA = parseSemver(cleanA);
  const parsedB = parseSemver(cleanB);

  const coreLen = Math.max(3, parsedA.coreParts.length, parsedB.coreParts.length);
  for (let i = 0; i < coreLen; i++) {
    const a = parsedA.coreParts[i] || 0;
    const b = parsedB.coreParts[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }

  // SemVer 2.0.0 §11: normal version has higher precedence than a pre-release version (1.2.28 > 1.2.28-dev)
  const hasPreA = parsedA.preParts.length > 0;
  const hasPreB = parsedB.preParts.length > 0;
  if (!hasPreA && !hasPreB) return 0;
  if (!hasPreA && hasPreB) return 1;
  if (hasPreA && !hasPreB) return -1;

  const preLen = Math.max(parsedA.preParts.length, parsedB.preParts.length);
  for (let i = 0; i < preLen; i++) {
    const a = parsedA.preParts[i];
    const b = parsedB.preParts[i];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNum = typeof a === 'number';
    const bNum = typeof b === 'number';
    if (aNum && bNum) {
      if (a > b) return 1;
      if (a < b) return -1;
    } else if (aNum !== bNum) {
      // Numeric identifiers always have lower precedence than non-numeric identifiers
      return aNum ? -1 : 1;
    } else {
      const strA = String(a);
      const strB = String(b);
      if (strA > strB) return 1;
      if (strA < strB) return -1;
    }
  }

  return 0;
}

/**
 * Performs a lightweight HTTPS GET request with timeout and redirect following
 */
function fetchHttpsJson(url, timeoutMs = 7000, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    let parsedTarget;
    try {
      parsedTarget = new URL(url);
    } catch (_) {
      return reject(new Error('Invalid HTTPS URL'));
    }
    if (parsedTarget.protocol !== 'https:') {
      return reject(new Error(`Unsupported protocol: ${parsedTarget.protocol}`));
    }

    const client = https.get(parsedTarget.toString(), {
      headers: {
        'User-Agent': 'Antigravity-Plugin-Manager'
      },
      timeout: timeoutMs
    }, (res) => {
      // Handle redirects (301, 302, 307, 308) safely
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (maxRedirects <= 0) {
          return reject(new Error('Too many HTTPS redirects'));
        }
        let nextUrl;
        try {
          nextUrl = new URL(res.headers.location, parsedTarget);
        } catch (_) {
          return reject(new Error('Invalid redirect Location header'));
        }
        if (nextUrl.protocol !== 'https:') {
          return reject(new Error(`Unsafe redirect protocol: ${nextUrl.protocol}`));
        }
        return resolve(fetchHttpsJson(nextUrl.toString(), timeoutMs, maxRedirects - 1));
      }

      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }

      let rawData = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { rawData += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(rawData);
          resolve(parsed);
        } catch (e) {
          reject(new Error(`Invalid JSON: ${e.message}`));
        }
      });
    });

    client.on('timeout', () => {
      client.destroy();
      reject(new Error('Request timeout'));
    });

    client.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Checks if a plugin has an update available on GitHub
 */
async function checkPluginUpdate(plugin) {
  const repoInfo = parsePluginRepo(plugin);
  if (!repoInfo) {
    return {
      pluginId: plugin.id,
      pluginName: plugin.displayName || plugin.name,
      hasUpdate: false,
      isUpdatable: false,
      reason: 'noRepository'
    };
  }

  const rawManifestUrl = `https://raw.githubusercontent.com/${repoInfo.owner}/${repoInfo.repo}/HEAD/plugin.json`;

  try {
    const remoteManifest = await fetchHttpsJson(rawManifestUrl);
    const localVersion = plugin.version || '0.0.0';
    const remoteVersion = remoteManifest.version || '0.0.0';

    const isNewer = compareSemver(remoteVersion, localVersion) > 0;

    return {
      pluginId: plugin.id,
      pluginName: plugin.displayName || plugin.name,
      isUpdatable: true,
      hasUpdate: isNewer,
      localVersion,
      remoteVersion,
      remoteDescription: remoteManifest.description || '',
      repoUrl: repoInfo.cleanUrl,
      owner: repoInfo.owner,
      repo: repoInfo.repo,
      checkedAt: Date.now()
    };
  } catch (err) {
    return {
      pluginId: plugin.id,
      pluginName: plugin.displayName || plugin.name,
      isUpdatable: true,
      hasUpdate: false,
      error: err.message,
      repoUrl: repoInfo.cleanUrl,
      checkedAt: Date.now()
    };
  }
}

/**
 * Checks updates for all given plugins in parallel
 */
async function checkAllUpdates(plugins, context) {
  const checkPromises = plugins.map(p => checkPluginUpdate(p));
  const results = await Promise.all(checkPromises);

  const updatesMap = {};
  let totalAvailableUpdates = 0;

  for (const res of results) {
    updatesMap[res.pluginId] = res;
    if (res.hasUpdate) {
      totalAvailableUpdates++;
    }
  }

  const statePayload = {
    lastCheckedAt: Date.now(),
    updates: updatesMap,
    totalAvailableUpdates
  };

  // Cache in globalState if available
  if (context && context.globalState) {
    try {
      await context.globalState.update('antigravity-plugin-manager.updatesState', statePayload);
    } catch (e) {
      // ignore
    }
  }

  return statePayload;
}

/**
 * Helper to execute a binary safely without shell interpolation
 */
function execFilePromise(file, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { ...options, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error(stderr ? stderr.trim() : (stdout ? stdout.trim() : err.message)));
      }
      resolve(stdout ? stdout.trim() : '');
    });
  });
}

/**
 * Recursively copies a directory with Windows read-only permission resilience
 */
function copyDirRecursiveSync(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveSync(srcPath, destPath);
    } else {
      try {
        if (fs.existsSync(destPath)) {
          try { fs.chmodSync(destPath, 0o666); } catch (_) {}
        }
        fs.copyFileSync(srcPath, destPath);
      } catch (e) {
        try {
          fs.chmodSync(destPath, 0o666);
          fs.unlinkSync(destPath);
          fs.copyFileSync(srcPath, destPath);
        } catch (_) {}
      }
    }
  }
}

function safeRemoveDirSync(dir) {
  if (!fs.existsSync(dir)) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch (e) {
    try {
      const makeWritable = (p) => {
        if (!fs.existsSync(p)) return;
        let lst;
        try {
          lst = fs.lstatSync(p);
        } catch (_) {
          return;
        }
        if (lst.isSymbolicLink()) return;
        try { fs.chmodSync(p, 0o666); } catch (_) {}
        if (lst.isDirectory()) {
          for (const c of fs.readdirSync(p)) makeWritable(path.join(p, c));
        }
      };
      makeWritable(dir);
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {}
  }
}

/**
 * Updates a plugin using git pull (if .git exists) or git clone --depth 1.
 * Accepts either `(pluginObj, onProgress)` or legacy `(pluginId, physicalPath, onProgress)`.
 */
async function updatePlugin(pluginOrId, physicalPathOrProgress = () => {}, maybeProgress = null) {
  let plugin = pluginOrId;
  let onProgress = typeof physicalPathOrProgress === 'function' ? physicalPathOrProgress : () => {};
  if (typeof pluginOrId === 'string') {
    plugin = {
      id: pluginOrId,
      physicalPath: typeof physicalPathOrProgress === 'string' ? physicalPathOrProgress : ''
    };
    onProgress = typeof maybeProgress === 'function' ? maybeProgress : () => {};
  }

  if (!plugin || !plugin.physicalPath) {
    throw new Error('Plugin path not found.');
  }

  const targetDir = plugin.physicalPath;
  if (!fs.existsSync(targetDir)) {
    throw new Error(`Directory ${targetDir} does not exist.`);
  }

  const repoInfo = parsePluginRepo(plugin);
  if (!repoInfo) {
    throw new Error('Plugin does not have a valid Git/GitHub repository configured.');
  }

  // Preserve local disabled state from current manifest
  let localDisabled = null;
  const manifestPath = path.join(targetDir, 'plugin.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (typeof parsed.disabled === 'boolean') {
        localDisabled = parsed.disabled;
      }
    } catch (e) {
      // ignore
    }
  }

  const gitDir = path.join(targetDir, '.git');
  const hasGit = fs.existsSync(gitDir);

  if (hasGit) {
    // Mode A: Native git pull (shell-free)
    onProgress(`Running "git pull" in ${targetDir}...`);
    try {
      const pullOutput = await execFilePromise('git', ['pull'], { cwd: targetDir });
      onProgress(`Git pull output: ${pullOutput || 'Already up to date.'}`);
    } catch (err) {
      throw new Error(`Git pull failed: ${err.message}`);
    }
  } else {
    // Mode B: Fast git clone to temp dir, then copy files and preserve .git
    const safeId = String(plugin.id || 'plg').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 64) || 'plg';
    const tempPrefix = path.join(os.tmpdir(), `agy-plugin-update-${safeId}-${Date.now()}`);
    onProgress(`Cloning latest version from ${repoInfo.cleanUrl} (depth 1)...`);

    try {
      await execFilePromise('git', ['clone', '--depth', '1', '--', repoInfo.cleanUrl, tempPrefix]);
      onProgress(`Cloned successfully. Updating plugin files in ${targetDir}...`);

      // Remove stale files from targetDir after successful clone so deleted upstream files do not linger
      for (const existingEntry of fs.readdirSync(targetDir)) {
        safeRemoveDirSync(path.join(targetDir, existingEntry));
      }
      // Copy all freshly cloned files including .git
      copyDirRecursiveSync(tempPrefix, targetDir);

      // Clean up temp dir
      safeRemoveDirSync(tempPrefix);
    } catch (err) {
      // Cleanup temp on error
      safeRemoveDirSync(tempPrefix);
      throw new Error(`Clone & update failed: ${err.message}`);
    }
  }

  // Restore preserved local "disabled" setting atomically
  if (localDisabled !== null && fs.existsSync(manifestPath)) {
    try {
      const updatedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      updatedManifest.disabled = localDisabled;
      sharedArtifactCore.writeJsonAtomicSync(manifestPath, updatedManifest);
      onProgress(`Restored local activation state (disabled: ${localDisabled}).`);
    } catch (e) {
      // ignore
    }
  }

  // Trigger Language Server scanner flush
  triggerIdeScannerFlush();
  onProgress('Plugin update completed successfully! Antigravity scanner notified.');

  // Read final new version
  let newVersion = '1.0.0';
  if (fs.existsSync(manifestPath)) {
    try {
      const finalManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      newVersion = finalManifest.version || newVersion;
    } catch (e) {}
  }

  return {
    success: true,
    newVersion,
    message: `Plugin updated successfully to v${newVersion}!`
  };
}

/**
 * Checks for a new release of the Desktop application itself on GitHub.
 * Returns {
 *   hasUpdate: boolean,
 *   currentVersion: string,
 *   remoteVersion: string,
 *   releaseName: string,
 *   releaseUrl: string,
 *   downloadUrl: string,
 *   assetName: string,
 *   releaseNotes: string,
 *   publishedAt: string,
 *   error?: string
 * }
 */
async function checkAppUpdate(currentVersion, repo = 'MaximXR/Antigravity-Plugin-Manager', options = {}) {
  const cleanCurrent = String(currentVersion || '0.0.0').replace(/^[vV]/, '').trim();
  const repoSlug = repo.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
  const fetchJson = (options && typeof options.fetchJson === 'function') ? options.fetchJson : fetchHttpsJson;

  let releaseData = null;
  let remoteVersion = null;
  let releaseUrl = `https://github.com/${repoSlug}/releases`;
  let downloadUrl = releaseUrl;
  let assetName = '';
  let releaseNotes = '';
  let releaseName = '';
  let publishedAt = '';

  // 1. Try GitHub Releases API first
  try {
    const apiUrl = `https://api.github.com/repos/${repoSlug}/releases/latest`;
    releaseData = await fetchJson(apiUrl, 7000);
    if (releaseData && releaseData.tag_name) {
      remoteVersion = String(releaseData.tag_name).replace(/^[vV]/, '').trim();
      releaseUrl = releaseData.html_url || releaseUrl;
      releaseName = releaseData.name || releaseData.tag_name;
      releaseNotes = releaseData.body || '';
      publishedAt = releaseData.published_at || '';

      // Look for Windows zip or exe asset
      if (Array.isArray(releaseData.assets) && releaseData.assets.length > 0) {
        const zipAsset = releaseData.assets.find(a => typeof a.name === 'string' && a.name.endsWith('-win.zip'));
        const exeAsset = releaseData.assets.find(a => typeof a.name === 'string' && a.name.endsWith('.exe'));
        const targetAsset = zipAsset || exeAsset;
        if (targetAsset) {
          downloadUrl = targetAsset.browser_download_url;
          assetName = targetAsset.name;
        }
      }
    }
  } catch (apiErr) {
    // API failed (e.g. rate limit, 404, offline)
    // 2. Fallback to raw desktop/package.json or package.json on master
    try {
      const rawPkgUrl = `https://raw.githubusercontent.com/${repoSlug}/master/desktop/package.json`;
      const rawPkg = await fetchJson(rawPkgUrl, 7000);
      if (rawPkg && rawPkg.version) {
        remoteVersion = String(rawPkg.version).replace(/^[vV]/, '').trim();
      }
    } catch (_) {
      try {
        const rootPkgUrl = `https://raw.githubusercontent.com/${repoSlug}/master/package.json`;
        const rootPkg = await fetchJson(rootPkgUrl, 7000);
        if (rootPkg && rootPkg.version) {
          remoteVersion = String(rootPkg.version).replace(/^[vV]/, '').trim();
        }
      } catch (rawErr) {}
    }
  }

  if (!remoteVersion) {
    return {
      hasUpdate: false,
      currentVersion: cleanCurrent,
      remoteVersion: cleanCurrent,
      releaseName: `v${cleanCurrent}`,
      releaseUrl,
      downloadUrl,
      assetName: '',
      releaseNotes: '',
      publishedAt: '',
      error: 'Unable to check for updates'
    };
  }

  const hasUpdate = compareSemver(remoteVersion, cleanCurrent) > 0;

  return {
    hasUpdate,
    currentVersion: cleanCurrent,
    remoteVersion,
    releaseName: releaseName || `v${remoteVersion}`,
    releaseUrl,
    downloadUrl: downloadUrl || releaseUrl,
    assetName,
    releaseNotes,
    publishedAt
  };
}

module.exports = {
  parsePluginRepo,
  compareSemver,
  checkPluginUpdate,
  checkAllUpdates,
  checkAppUpdate,
  updatePlugin
};


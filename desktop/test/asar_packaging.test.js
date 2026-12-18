'use strict';

/**
 * asar_packaging.test.js — Architectural Anti-Regression Guardrails:
 *  1. Simulates packaged `app.asar` merged folder topology outside the monorepo and verifies
 *     every Desktop & shared service module loads cleanly in an isolated Node process (<150ms).
 *  2. Verifies `desktop/package.json` `build.extraResources` (`dsh-plugin`) covers all published
 *     entries in `dsh/package.json` `files[]`.
 *  3. Verifies zero duplicate `case '...'` labels exist in any IPC switch router across
 *     `extension.js`, `desktop/main.js`, and `dsh/host/webview-rpc.js`.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const DESKTOP_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..');

function findDuplicateSwitchCases(sourceText, fileLabel) {
  // Scan top-level IPC command switch blocks for duplicate string `case '...'` labels
  const duplicates = [];
  const lines = sourceText.split(/\r?\n/);
  let inSwitch = false;
  let braceDepth = 0;
  let switchDepth = 0;
  let seenCases = new Map();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    if (!inSwitch && /\bswitch\s*\(\s*(?:cmd|command|message\.command)\s*\)/.test(trimmed)) {
      inSwitch = true;
      switchDepth = braceDepth;
      seenCases = new Map();
    }

    if (inSwitch && braceDepth === switchDepth + 1) {
      const caseMatch = trimmed.match(/^case\s+['"]([^'"]+)['"]\s*:/);
      if (caseMatch) {
        const label = caseMatch[1];
        if (seenCases.has(label)) {
          duplicates.push(`${fileLabel}:${i + 1} duplicates case '${label}' (first at line ${seenCases.get(label)})`);
        } else {
          seenCases.set(label, i + 1);
        }
      }
    }

    for (const ch of trimmed) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') {
        braceDepth -= 1;
        if (inSwitch && braceDepth <= switchDepth) {
          inSwitch = false;
        }
      }
    }
  }
  return duplicates;
}

describe('Packaging, Module Topology & IPC Router Integrity Suite', () => {
  it('loads all Desktop and shared services inside a simulated packaged app.asar layout outside the monorepo', () => {
    const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'apm-asar-sim-'));
    const asarDir = path.join(tempBase, 'resources', 'app.asar');
    fs.mkdirSync(asarDir, { recursive: true });

    try {
      // Materialize exact electron-builder `build.files` topology
      for (const file of ['main.js', 'appPaths.js', 'preload.js', 'package.json']) {
        fs.copyFileSync(path.join(DESKTOP_ROOT, file), path.join(asarDir, file));
      }
      fs.cpSync(path.join(REPO_ROOT, 'services'), path.join(asarDir, 'services'), { recursive: true });
      fs.cpSync(path.join(DESKTOP_ROOT, 'services'), path.join(asarDir, 'services'), { recursive: true });
      fs.cpSync(path.join(REPO_ROOT, 'locales'), path.join(asarDir, 'locales'), { recursive: true });
      fs.cpSync(path.join(REPO_ROOT, 'webview'), path.join(asarDir, 'webview'), { recursive: true });
      fs.mkdirSync(path.join(asarDir, 'resources'), { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, 'resources', 'icon.png'), path.join(asarDir, 'resources', 'icon.png'));

      const probeScript = [
        "const path = require('path');",
        "const appPaths = require('./appPaths');",
        "if (!appPaths.SERVICES_DIR.startsWith(__dirname)) throw new Error('SERVICES_DIR escaped app.asar: ' + appPaths.SERVICES_DIR);",
        "if (!appPaths.WEBVIEW_DIR.startsWith(__dirname)) throw new Error('WEBVIEW_DIR escaped app.asar: ' + appPaths.WEBVIEW_DIR);",
        "if (!appPaths.LOCALES_DIR.startsWith(__dirname)) throw new Error('LOCALES_DIR escaped app.asar: ' + appPaths.LOCALES_DIR);",
        "if (!appPaths.RESOURCES_DIR.startsWith(__dirname)) throw new Error('RESOURCES_DIR escaped app.asar: ' + appPaths.RESOURCES_DIR);",
        "const projects = require('./services/projects');",
        "const fsUtils = appPaths.requireService('fsUtils');",
        "const hostController = appPaths.requireService('hostController');",
        "const dshAdapter = appPaths.requireService('dshAdapter');",
        "const scanners = appPaths.requireService('scanners');",
        "const actions = appPaths.requireService('actions');",
        "const updater = appPaths.requireService('updater');",
        "const locales = appPaths.requireLocales();",
        "const html = hostController.composeHydratedWebviewHtml({ webviewDir: appPaths.WEBVIEW_DIR, lang: 'ru', configLang: 'ru' });",
        "if (!html || html.length < 1000) throw new Error('Hydrated HTML too short');",
        "if (typeof projects.getCustomFolders !== 'function') throw new Error('projects.getCustomFolders missing');",
        "if (typeof dshAdapter.detectDshInstallation !== 'function') throw new Error('dshAdapter.detectDshInstallation missing');",
        "if (!locales.translations || !locales.translations.ru) throw new Error('locales missing');",
        "console.log('ASAR_SIM_OK');",
      ].join('\n');

      fs.writeFileSync(path.join(asarDir, '_probe.js'), probeScript, 'utf8');
      const out = execFileSync(process.execPath, ['_probe.js'], {
        cwd: asarDir,
        encoding: 'utf8',
        timeout: 10000,
      });
      assert.ok(out.includes('ASAR_SIM_OK'), `Unexpected probe output: ${out}`);
    } finally {
      fs.rmSync(tempBase, { recursive: true, force: true });
    }
  });

  it('keeps desktop/package.json extraResources (dsh-plugin) synchronized with dsh/package.json files[]', () => {
    const desktopPkg = JSON.parse(fs.readFileSync(path.join(DESKTOP_ROOT, 'package.json'), 'utf8'));
    const dshPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'dsh', 'package.json'), 'utf8'));

    assert.ok(Array.isArray(desktopPkg.build.files) && desktopPkg.build.files.includes('appPaths.js'));

    const extraDsh = (desktopPkg.build.extraResources || []).find((entry) => entry.to === 'dsh-plugin');
    assert.ok(extraDsh, 'desktop/package.json must declare extraResources for dsh-plugin');

    const normalizePattern = (pat) => String(pat)
      .replace(/\/\*\*$/, '/**/*')
      .replace(/\/\*\.([a-z0-9]+)$/i, '/**/*');

    const covered = new Set((extraDsh.filter || []).map(normalizePattern));
    for (const filePattern of dshPkg.files || []) {
      const normalized = normalizePattern(filePattern);
      assert.ok(
        covered.has(normalized) || (extraDsh.filter || []).includes(filePattern),
        `dsh/package.json files entry "${filePattern}" is missing from desktop/package.json extraResources.filter`,
      );
    }
  });

  it('has zero duplicate case labels in IPC command routers across IDE, Desktop, and DSH', () => {
    const routers = [
      ['extension.js', path.join(REPO_ROOT, 'extension.js')],
      ['desktop/main.js', path.join(DESKTOP_ROOT, 'main.js')],
      ['dsh/host/webview-rpc.js', path.join(REPO_ROOT, 'dsh', 'host', 'webview-rpc.js')],
    ];
    const allDuplicates = [];
    for (const [label, filePath] of routers) {
      const text = fs.readFileSync(filePath, 'utf8');
      allDuplicates.push(...findDuplicateSwitchCases(text, label));
    }
    assert.deepStrictEqual(allDuplicates, []);
  });

  it('prevents MCP/hook self-move deletion, malformed target overwrite, and createItem path traversal', async () => {
    const actions = require('../../services/actions');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apm-safety-guards-'));

    try {
      // 1. Self-move on mcp_config.json MUST NOT delete the server
      const mcpFile = path.join(tmpDir, 'mcp_config.json');
      fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { demoSrv: { command: 'node', args: ['a.js'] } } }, null, 2), 'utf8');
      const selfMoveRes = await actions.moveItem(mcpFile, tmpDir, { category: 'mcp', itemId: 'demoSrv', lang: 'en' });
      assert.strictEqual(selfMoveRes.success, false);
      assert.strictEqual(selfMoveRes.alreadyInFolder, true);
      const preservedMcp = JSON.parse(fs.readFileSync(mcpFile, 'utf8'));
      assert.ok(preservedMcp.mcpServers && preservedMcp.mcpServers.demoSrv, 'MCP server must remain intact on self-move');

      // 2. Malformed target mcp_config.json MUST NOT be wiped
      const brokenTargetDir = path.join(tmpDir, 'broken-target');
      fs.mkdirSync(brokenTargetDir, { recursive: true });
      const brokenMcpFile = path.join(brokenTargetDir, 'mcp_config.json');
      const brokenText = '{ "mcpServers": { "importantExisting": { "command": "python" }, }';
      fs.writeFileSync(brokenMcpFile, brokenText, 'utf8');
      const brokenMoveRes = await actions.moveItem(mcpFile, brokenMcpFile, { category: 'mcp', itemId: 'demoSrv', lang: 'en' });
      assert.strictEqual(brokenMoveRes.success, false);
      assert.strictEqual(fs.readFileSync(brokenMcpFile, 'utf8'), brokenText, 'Malformed target JSON must not be wiped');

      // 3. Collision in valid target mcp_config.json returns conflict: true when overwrite is false
      const validTargetFile = path.join(tmpDir, 'other_mcp.json');
      fs.writeFileSync(validTargetFile, JSON.stringify({ mcpServers: { demoSrv: { command: 'old' } } }), 'utf8');
      const collisionRes = await actions.moveItem(mcpFile, validTargetFile, { category: 'mcp', itemId: 'demoSrv', overwrite: false, lang: 'en' });
      assert.strictEqual(collisionRes.success, false);
      assert.strictEqual(collisionRes.conflict, true);

      // 4. Path traversal and reserved Windows device names in createItem MUST be rejected
      const storeRoot = path.join(tmpDir, 'store');
      fs.mkdirSync(storeRoot, { recursive: true });
      for (const badName of ['../../escaped', 'nested/sub-skill', 'CON', '..']) {
        let threw = false;
        try {
          await actions.createItem({
            category: 'skill',
            targetType: 'global',
            name: badName,
            activePluginsPath: storeRoot,
            activeSkillsPath: storeRoot,
            activeWorkflowsPath: storeRoot,
          }, 'en');
        } catch (_) {
          threw = true;
        }
        assert.strictEqual(threw, true, `createItem must reject unsafe name: ${badName}`);
      }
      assert.strictEqual(fs.existsSync(path.resolve(storeRoot, '../../escaped')), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('escapes untrusted single/double quotes and object repositories in Webview card renderers without XSS breakout', () => {
    const vm = require('vm');
    const stateCode = fs.readFileSync(path.join(REPO_ROOT, 'webview', 'js', 'state.js'), 'utf8');
    const cardsCode = fs.readFileSync(path.join(REPO_ROOT, 'webview', 'js', 'cards.js'), 'utf8');
    const sandbox = {
      console,
      URL,
      document: {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
      },
      navigator: { clipboard: { writeText: async () => {} } },
    };
    sandbox.window = sandbox;
    sandbox.window.I18N = {};
    sandbox.window.LANG = 'en';
    vm.createContext(sandbox);
    vm.runInContext(stateCode + '\n' + cardsCode, sandbox);

    const maliciousId = "evil');deleteItem('plugin','victim','', 'C:/x');//\"<img onerror=alert(1)>";
    const pluginHtml = sandbox.renderPluginCard({
      id: maliciousId,
      name: 'demo',
      displayName: 'Demo',
      physicalPath: "C:\\Client's Project\\demo",
      isEnabled: true,
      isGloballyEnabled: true,
      repository: { type: 'git', url: 'https://github.com/MaximXR/Antigravity-Plugin-Manager.git' },
    }, 1);
    const skillHtml = sandbox.renderSkillCard({
      id: maliciousId,
      name: 'safe-skill',
      displayName: 'Safe Skill',
      description: 'Desc',
      physicalPath: "C:\\Client's Project\\skills\\safe-skill",
      isEnabled: true,
      isGloballyEnabled: true,
    }, 1);
    const ruleHtml = sandbox.renderRuleCard({
      id: maliciousId,
      name: 'rule.md',
      displayName: 'rule.md',
      description: 'Rule desc',
      physicalPath: "C:\\Client's Project\\rules\\rule.md",
      isEnabled: true,
      isWorkspace: true,
    }, 1);

    for (const html of [pluginHtml, skillHtml, ruleHtml]) {
      assert.ok(!html.includes("evil');deleteItem"), 'Unescaped single quote broke out of onclick handler!');
      assert.ok(!html.includes('<img onerror='), 'Unescaped HTML tag injected into card output!');
    }
    assert.ok(pluginHtml.includes('https://github.com/MaximXR/Antigravity-Plugin-Manager'));
    assert.strictEqual(sandbox.resolveItemRepoUrl({ repository: 'javascript:alert(1)' }), null);
  });
});

'use strict';

/**
 * arch_guard.test.js — Anti-Bloat & Single-Source-of-Truth Architectural Guardrails:
 *  1. Zero orphaned CSS classes/IDs in `webview/style.css`.
 *  2. Zero re-duplication of shared IPC commands in `extension.js` / `desktop/main.js`
 *     and zero duplicate `case '...'` labels in `services/hostController.js`.
 *  3. Hard line-count ceilings on compacted modules & `AGENTS.md` so bloat cannot return.
 *  4. Zero UTF-8 BOM (`\uFEFF`) across JSON/JS/Markdown files and zero absolute drive/file://
 *     links in `AGENTS.md` & `docs/ARCHITECTURE_HISTORY.md`.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DESKTOP_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..');

function extractSwitchCases(sourceText) {
  const cases = [];
  const lines = sourceText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
    const m = trimmed.match(/^case\s+['"]([^'"]+)['"]\s*:/);
    if (m) cases.push({ label: m[1], line: i + 1 });
  }
  return cases;
}

describe('Architectural Anti-Bloat & SSOT Guard Suite', () => {
  it('has zero unused CSS classes or IDs in webview/style.css', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'webview', 'style.css'), 'utf8');
    const corpusFiles = [
      path.join(REPO_ROOT, 'webview', 'index.html'),
      path.join(REPO_ROOT, 'services', 'webviewAssembler.js'),
      path.join(REPO_ROOT, 'services', 'hostController.js'),
      path.join(REPO_ROOT, 'dsh', 'host', 'webview-rpc.js'),
      ...fs.readdirSync(path.join(REPO_ROOT, 'webview', 'js')).map((f) => path.join(REPO_ROOT, 'webview', 'js', f))
    ];
    const corpus = corpusFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

    const classSet = new Set();
    const idSet = new Set();
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of noComments.matchAll(/([.#][a-zA-Z_][a-zA-Z0-9_-]*)\s*(?=[,{:\s.>+\[~)])/g)) {
      const tok = m[1];
      if (tok.startsWith('.')) classSet.add(tok.slice(1));
      else idSet.add(tok.slice(1));
    }

    const deadSelectors = [];
    for (const cls of classSet) {
      if (!corpus.includes(cls)) {
        const dashIdx = cls.lastIndexOf('-');
        const prefix = dashIdx > 0 ? cls.slice(0, dashIdx + 1) : '';
        if (prefix && corpus.includes(prefix + '${')) continue;
        deadSelectors.push('.' + cls);
      }
    }
    for (const id of idSet) {
      if (!corpus.includes(id)) deadSelectors.push('#' + id);
    }

    assert.deepStrictEqual(
      deadSelectors,
      [],
      `Orphaned CSS selectors detected in webview/style.css (remove or wire in DOM): ${deadSelectors.join(', ')}`
    );
  });

  it('prevents shared IPC commands from being re-duplicated in extension.js or desktop/main.js', () => {
    const sharedOnlyCommands = new Set([
      'clientError',
      'openConfigJson',
      'openPluginsJson',
      'openSkillsJson',
      'openAgentsFolder',
      'openFileInEditor',
      'openFile',
      'openItemFolder',
      'openFolder',
      'openExternalUrl',
      'openActive',
      'openActiveSkills',
      'toggleHook',
      'deleteHook',
      'toggleMcpServer',
      'deleteMcpServer',
      'chooseCustomMoveFolder',
      'savePluginMetadata',
      'softApplyIde',
      'getIdeLiveContext',
      'checkUpdates',
      'updatePlugin',
      'togglePluginGlobal',
      'togglePluginProject',
      'toggleSkillGlobal',
      'toggleSkillProject',
      'createItem',
      'deleteItem',
      'connectFolder',
      'disconnectFolder',
      'replaceConnectedFolder'
    ]);

    for (const [label, filePath] of [
      ['extension.js', path.join(REPO_ROOT, 'extension.js')],
      ['desktop/main.js', path.join(DESKTOP_ROOT, 'main.js')]
    ]) {
      const cases = extractSwitchCases(fs.readFileSync(filePath, 'utf8'));
      const leaked = cases.filter((c) => sharedOnlyCommands.has(c.label)).map((c) => `${label}:${c.line} case '${c.label}'`);
      assert.deepStrictEqual(
        leaked,
        [],
        `Shared IPC commands must live solely in services/hostController.js, not duplicated in hosts: ${leaked.join(', ')}`
      );
    }

    // Also verify services/hostController.js has zero duplicate case labels within each switch
    const controllerText = fs.readFileSync(path.join(REPO_ROOT, 'services', 'hostController.js'), 'utf8');
    const seenInController = new Map();
    const dupController = [];
    for (const c of extractSwitchCases(controllerText)) {
      if (seenInController.has(c.label)) {
        dupController.push(`hostController.js:${c.line} duplicates case '${c.label}' (first at ${seenInController.get(c.label)})`);
      } else {
        seenInController.set(c.label, c.line);
      }
    }
    assert.deepStrictEqual(dupController, []);
  });

  it('enforces module line-count ceilings to prevent spaghetti regression', () => {
    const budgets = [
      ['AGENTS.md', 140],
      ['extension.js', 950],
      ['desktop/main.js', 1150],
      ['dsh/host/webview-rpc.js', 800],
      ['webview/style.css', 3700],
      ['webview/js/cards.js', 1450],
      ['webview/js/pluginDetails.js', 1050]
    ];

    const violations = [];
    for (const [rel, maxLines] of budgets) {
      const full = path.join(REPO_ROOT, rel);
      const count = fs.readFileSync(full, 'utf8').split(/\r?\n/).length;
      if (count > maxLines) {
        violations.push(`${rel} has ${count} lines (budget: <= ${maxLines})`);
      }
    }
    assert.deepStrictEqual(violations, [], `File size budget exceeded — extract or deduplicate into SSOT:\n${violations.join('\n')}`);
  });

  it('enforces UTF-8 without BOM and portable root-relative paths in AGENTS.md', () => {
    const checkDirs = ['.', 'services', 'services/shared-core', 'webview', 'webview/js', 'locales', 'desktop', 'dsh/host'];
    const bomFiles = [];
    for (const dir of checkDirs) {
      const fullDir = path.join(REPO_ROOT, dir);
      if (!fs.existsSync(fullDir)) continue;
      for (const f of fs.readdirSync(fullDir)) {
        const fullPath = path.join(fullDir, f);
        if (!fs.statSync(fullPath).isFile() || !/\.(js|cjs|mjs|json|md|css|html)$/.test(f)) continue;
        const buf = fs.readFileSync(fullPath);
        if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
          bomFiles.push(path.relative(REPO_ROOT, fullPath));
        }
      }
    }
    assert.deepStrictEqual(bomFiles, [], `UTF-8 BOM detected (breaks Go JSON/config parsers): ${bomFiles.join(', ')}`);

    for (const mdRel of ['AGENTS.md', 'docs/ARCHITECTURE_HISTORY.md']) {
      const text = fs.readFileSync(path.join(REPO_ROOT, mdRel), 'utf8');
      // Strip the prose rule warning itself (`file:///`, `E:/...`) before checking links/paths
      const scrubbed = text.replace(/`file:\/\/\/`/g, '').replace(/`[A-Za-z]:\/\.\.\.`/g, '');
      assert.ok(!/file:\/\/\//i.test(scrubbed), `${mdRel} contains forbidden file:/// URI`);
      assert.ok(!/\b[A-Za-z]:[\\/][A-Za-z0-9_]/i.test(scrubbed), `${mdRel} contains forbidden Windows drive path`);
    }
  });
});

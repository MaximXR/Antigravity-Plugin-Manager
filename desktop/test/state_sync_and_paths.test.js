/**
 * state_sync_and_paths.test.js — Regression Suite for Antigravity State Precedence & Path Boundaries
 *
 * Prevents regressions for:
 * 1. Sibling directory prefix collisions (e.g. E:\AI\plugins vs E:\AI\plugins-corp)
 * 2. config.json plugins.<dir>.enabled precedence over plugin.json disabled
 * 3. Dead/non-existent paths in .agents/skills.json & .agents/plugins.json falsely matching by basename
 * 4. Relative path resolution from workspace root for .agents/*.json
 * 5. Orphaned exclude cleanup and SKILL.md disable-model-invocation parsing
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const fsUtils = require('../../services/fsUtils');
const scanners = require('../../services/scanners');
const actions = require('../../services/actions');
const engineOracle = require('../../services/engineOracle');

describe('State Sync, Config Precedence & Path Boundary Suite', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-test-statesync-'));
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (_) {}
    }
  });

  test('isSubpathOf and isNameExcludedInJsonConfig enforce strict directory separator boundaries (plugins vs plugins-corp)', () => {
    const dirPlugins = path.join(tmpDir, 'plugins');
    const dirPluginsCorp = path.join(tmpDir, 'plugins-corp');
    const nextjsPluginDir = path.join(dirPluginsCorp, 'site-nextjs-plugin');
    const figmaPluginDir = path.join(dirPluginsCorp, 'Figma');

    fs.mkdirSync(nextjsPluginDir, { recursive: true });
    fs.mkdirSync(figmaPluginDir, { recursive: true });
    fs.mkdirSync(dirPlugins, { recursive: true });

    assert.strictEqual(fsUtils.isSubpathOf(nextjsPluginDir, dirPlugins), false, 'plugins-corp child MUST NOT match plugins');
    assert.strictEqual(fsUtils.isSubpathOf(nextjsPluginDir, dirPluginsCorp), true, 'plugins-corp child MUST match plugins-corp');

    const pluginsJsonPath = path.join(tmpDir, 'plugins.json');
    fsUtils.writeJsonConfigFile(pluginsJsonPath, {
      entries: [
        { path: dirPlugins, exclude: ['site-nextjs-plugin', 'Figma'] },
        { path: dirPluginsCorp, exclude: ['Figma'] }
      ],
      exclude: []
    });

    // Before toggling: site-nextjs-plugin is NOT in plugins-corp exclude, so it MUST NOT be reported excluded!
    const excludedBefore = fsUtils.isNameExcludedInJsonConfig(pluginsJsonPath, 'site-nextjs-plugin', nextjsPluginDir);
    assert.strictEqual(excludedBefore, false, 'site-nextjs-plugin in plugins-corp must NOT inherit exclude from sibling plugins folder');

    // Figma IS in plugins-corp exclude
    const figmaExcluded = fsUtils.isNameExcludedInJsonConfig(pluginsJsonPath, 'Figma', figmaPluginDir);
    assert.strictEqual(figmaExcluded, true, 'Figma in plugins-corp must be reported excluded');

    // Adding exclude for nextjsPluginDir adds to plugins-corp AND cleans ghost exclude from plugins
    fsUtils.addExcludeToJsonConfig(pluginsJsonPath, 'site-nextjs-plugin', nextjsPluginDir);
    const updatedCfg = fsUtils.readJsonConfigFile(pluginsJsonPath);

    const entryPlain = updatedCfg.entries.find(e => path.normalize(e.path) === path.normalize(dirPlugins));
    const entryCorp = updatedCfg.entries.find(e => path.normalize(e.path) === path.normalize(dirPluginsCorp));

    assert.ok(!entryPlain.exclude.includes('site-nextjs-plugin'), 'Ghost exclude in sibling plugins folder must be cleaned');
    assert.ok(entryCorp.exclude.includes('site-nextjs-plugin'), 'Exclude must be added to plugins-corp');
    assert.strictEqual(fsUtils.isNameExcludedInJsonConfig(pluginsJsonPath, 'site-nextjs-plugin', nextjsPluginDir), true);
  });

  test('cleanupOrphanedExcludesInJsonConfig removes non-existent literal excludes while keeping regex patterns and real folders', () => {
    const repoDir = path.join(tmpDir, 'repo');
    fs.mkdirSync(path.join(repoDir, 'real-plugin'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'real-plugin', 'plugin.json'), JSON.stringify({ name: 'real-plugin' }));

    const cfgPath = path.join(tmpDir, 'plugins.json');
    fsUtils.writeJsonConfigFile(cfgPath, {
      entries: [
        {
          path: repoDir,
          exclude: ['real-plugin', 'deleted-ghost-plugin', 'experimental-.*']
        }
      ]
    });

    const changed = fsUtils.cleanupOrphanedExcludesInJsonConfig(cfgPath);
    assert.strictEqual(changed, true);

    const after = fsUtils.readJsonConfigFile(cfgPath);
    assert.deepStrictEqual(after.entries[0].exclude, ['real-plugin', 'experimental-.*']);
  });

  test('isPathInJsonConfigEntries ignores non-existent paths and resolves relative paths against workspace root (parent of .agents)', () => {
    const wsRoot = path.join(tmpDir, 'my-workspace');
    const agentsDir = path.join(wsRoot, '.agents');
    const realGlobalSkill = path.join(tmpDir, 'skills', 'publish_open_vsx');
    const localTeamSkill = path.join(wsRoot, 'tools', 'skills', 'team_linter');

    fs.mkdirSync(agentsDir, { recursive: true });
    fs.mkdirSync(realGlobalSkill, { recursive: true });
    fs.mkdirSync(localTeamSkill, { recursive: true });

    const wsSkillsJson = path.join(agentsDir, 'skills.json');
    fsUtils.writeJsonConfigFile(wsSkillsJson, {
      entries: [
        // Dead path sharing basename 'publish_open_vsx'
        { path: path.join(tmpDir, 'skills-global-deleted', 'publish_open_vsx') },
        // Workspace-relative path (relative to wsRoot, NOT .agents!)
        { path: 'tools/skills/team_linter' }
      ]
    });

    // Dead entry MUST NOT match realGlobalSkill by basename
    const deadMatch = fsUtils.isPathInJsonConfigEntries(wsSkillsJson, realGlobalSkill, 'publish_open_vsx');
    assert.strictEqual(deadMatch, false, 'Non-existent entry in .agents/skills.json must NOT falsely match another skill by basename');

    // Workspace-relative path MUST resolve against wsRoot
    const relMatch = fsUtils.isPathInJsonConfigEntries(wsSkillsJson, localTeamSkill, 'team_linter');
    assert.strictEqual(relMatch, true, 'Relative path in .agents/skills.json must resolve against workspace root');
  });

  test('isPatternMatch supports Antigravity regex patterns as well as wildcards, and readSkillInfo parses disable-model-invocation', () => {
    assert.strictEqual(fsUtils.isPatternMatch('experimental-alpha', ['experimental-.*']), true);
    assert.strictEqual(fsUtils.isPatternMatch('prod-alpha', ['experimental-.*']), false);
    assert.strictEqual(fsUtils.isPatternMatch('my-skill', ['my-*']), true);

    const skillDir = path.join(tmpDir, 'manual-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), [
      '---',
      'name: manual-skill',
      'description: "Slash-only skill"',
      'disable-model-invocation: true',
      'user-invocable: false',
      '---',
      '# Manual Skill'
    ].join('\n'), 'utf8');

    const info = fsUtils.readSkillInfo(skillDir);
    assert.strictEqual(info.name, 'manual-skill');
    assert.strictEqual(info.disableModelInvocation, true);
    assert.strictEqual(info.userInvocable, false);
  });

  test('config.json plugins.<dir>.enabled overrides plugin.json disabled state in scanner', () => {
    const cfgPath = fsUtils.getAntigravityConfigPath();
    let backupCfg = null;
    if (fs.existsSync(cfgPath)) {
      backupCfg = fs.readFileSync(cfgPath, 'utf8');
    }

    try {
      const testPluginRoot = path.join(tmpDir, 'test-plugins');
      const pGenomics = path.join(testPluginRoot, 'mock-genomics-test');
      const pShippedOff = path.join(testPluginRoot, 'mock-shipped-off-test');
      fs.mkdirSync(pGenomics, { recursive: true });
      fs.mkdirSync(pShippedOff, { recursive: true });

      // mock-genomics-test has NO disabled in plugin.json, but enabled: false in config.json
      fs.writeFileSync(path.join(pGenomics, 'plugin.json'), JSON.stringify({
        name: 'mock-genomics-test',
        displayName: 'Mock Genomics'
      }), 'utf8');

      // mock-shipped-off-test has disabled: true in plugin.json, but enabled: true in config.json
      fs.writeFileSync(path.join(pShippedOff, 'plugin.json'), JSON.stringify({
        name: 'mock-shipped-off-test',
        displayName: 'Mock Shipped Off',
        disabled: true
      }), 'utf8');

      const currentCfg = fsUtils.getAntigravityConfig();
      if (!currentCfg.plugins) currentCfg.plugins = {};
      currentCfg.plugins['mock-genomics-test'] = { enabled: false };
      currentCfg.plugins['mock-shipped-off-test'] = { enabled: true };
      fsUtils.saveAntigravityConfig(currentCfg);

      // 1. Desktop 2.0 mode: config.json wins over plugin.json
      fsUtils.setRuntimeTarget('desktop');
      const scannedDesktop = scanners.scanPlugins(testPluginRoot, []);
      const foundGenomicsDesktop = scannedDesktop.find(p => p.rawId === 'mock-genomics-test');
      const foundShippedOffDesktop = scannedDesktop.find(p => p.rawId === 'mock-shipped-off-test');

      assert.ok(foundGenomicsDesktop, 'Should scan mock-genomics-test in desktop mode');
      assert.strictEqual(foundGenomicsDesktop.isEnabled, false, 'Desktop 2.0: config.json enabled:false must mark plugin disabled even without plugin.json disabled:true');
      assert.strictEqual(foundGenomicsDesktop.crossHostMismatch, true, 'Should detect mismatch between config.json and plugin.json');

      assert.ok(foundShippedOffDesktop, 'Should scan mock-shipped-off-test in desktop mode');
      assert.strictEqual(foundShippedOffDesktop.isEnabled, true, 'Desktop 2.0: config.json enabled:true must override plugin.json disabled:true');

      // 2. Antigravity IDE (.vsix) mode: ignores config.json, uses plugin.json disabled + plugins.json exclude
      fsUtils.setRuntimeTarget('ide');
      const scannedIde = scanners.scanPlugins(testPluginRoot, []);
      const foundGenomicsIde = scannedIde.find(p => p.rawId === 'mock-genomics-test');
      const foundShippedOffIde = scannedIde.find(p => p.rawId === 'mock-shipped-off-test');

      assert.strictEqual(foundGenomicsIde.isEnabled, true, 'IDE (.vsix): ignores config.json enabled:false when plugin.json is not disabled');
      assert.strictEqual(foundGenomicsIde.crossHostMismatch, true, 'IDE (.vsix): flags crossHostMismatch when config.json differs from plugin.json');
      assert.strictEqual(foundShippedOffIde.isEnabled, false, 'IDE (.vsix): respects plugin.json disabled:true regardless of config.json');
    } finally {
      fsUtils.setRuntimeTarget(null);
      if (backupCfg !== null) {
        fs.writeFileSync(cfgPath, backupCfg, 'utf8');
      }
    }
  });

  test('getBuiltinPath switches active builtin root by host target (ide vs desktop) while protecting both roots', () => {
    const ideBuiltin = path.join(os.homedir(), '.gemini', 'antigravity-ide', 'builtin');
    const appBuiltin = path.join(os.homedir(), '.gemini', 'antigravity', 'builtin');

    try {
      if (fs.existsSync(ideBuiltin) && fs.existsSync(appBuiltin)) {
        assert.strictEqual(
          path.normalize(fsUtils.getBuiltinPath('ide')).toLowerCase(),
          path.normalize(ideBuiltin).toLowerCase(),
          'IDE target must resolve to ~/.gemini/antigravity-ide/builtin'
        );
        assert.strictEqual(
          path.normalize(fsUtils.getBuiltinPath('desktop')).toLowerCase(),
          path.normalize(appBuiltin).toLowerCase(),
          'Desktop target must resolve to ~/.gemini/antigravity/builtin'
        );

        // Both builtin roots must remain protected against moves in either runtime mode
        fsUtils.setRuntimeTarget('ide');
        const moveAppInIde = fsUtils.getMoveDestinations({
          itemId: 'test',
          category: 'skill',
          physicalPath: path.join(appBuiltin, 'skills', 'plugin')
        }, [], 'en');
        assert.strictEqual(moveAppInIde.isProtected, true, 'Desktop builtin skills must stay protected even in IDE mode');

        fsUtils.setRuntimeTarget('desktop');
        const moveIdeInDesktop = fsUtils.getMoveDestinations({
          itemId: 'test',
          category: 'skill',
          physicalPath: path.join(ideBuiltin, 'skills', 'agy-customizations')
        }, [], 'en');
        assert.strictEqual(moveIdeInDesktop.isProtected, true, 'IDE builtin skills must stay protected even in Desktop mode');
      }
    } finally {
      fsUtils.setRuntimeTarget(null);
    }
  });

  test('readPluginInfo and scanAllRules ignore plugin-root AGENTS.md/GEMINI.md while scanning plugin rules/ and stripping YAML frontmatter', () => {
    const pluginsRoot = path.join(tmpDir, 'plugins-lib');
    const wordstatLikeDir = path.join(pluginsRoot, 'wordstat-like');
    const archPluginDir = path.join(pluginsRoot, 'nextjs-arch-like');
    const consumerWorkspace = path.join(tmpDir, 'consumer-app');

    fs.mkdirSync(path.join(wordstatLikeDir, 'rules'), { recursive: true });
    fs.mkdirSync(path.join(archPluginDir, 'rules', 'sub'), { recursive: true });
    fs.mkdirSync(consumerWorkspace, { recursive: true });

    // 1. Plugin with root AGENTS.md & GEMINI.md (repo dev docs) and empty rules/ directory
    fs.writeFileSync(path.join(wordstatLikeDir, 'plugin.json'), JSON.stringify({ name: 'wordstat-like' }), 'utf8');
    fs.writeFileSync(path.join(wordstatLikeDir, 'AGENTS.md'), '# Repo Dev Instructions\nOnly for developing wordstat itself.\n', 'utf8');
    fs.writeFileSync(path.join(wordstatLikeDir, 'GEMINI.md'), '# Repo Gemini Notes\nInternal repo note.\n', 'utf8');

    // 2. Plugin with exported rules inside rules/ (including frontmatter without description and an empty 0-byte rule)
    fs.writeFileSync(path.join(archPluginDir, 'plugin.json'), JSON.stringify({ name: 'nextjs-arch-like' }), 'utf8');
    fs.writeFileSync(path.join(archPluginDir, 'AGENTS.md'), '# Internal Plugin Repo AGENTS\nShould NOT be exported.\n', 'utf8');
    fs.writeFileSync(
      path.join(archPluginDir, 'rules', 'AGENTS.md'),
      '---\ntrigger: always_on\n---\n\n# Exported Architecture Rules\nAlways follow clean architecture principles.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(archPluginDir, 'rules', 'sub', 'EMPTY.md'),
      '   \n  ',
      'utf8'
    );

    const wordstatInfo = fsUtils.readPluginInfo(wordstatLikeDir);
    assert.strictEqual(wordstatInfo.rules.length, 0, 'Plugin-root AGENTS.md and GEMINI.md MUST NOT be treated as exported plugin rules');

    const archInfo = fsUtils.readPluginInfo(archPluginDir);
    assert.strictEqual(archInfo.rules.length, 2, 'Only markdown files inside <plugin>/rules/ must be scanned as plugin rules');
    const exportedMain = archInfo.rules.find(r => r.name === 'AGENTS.md');
    const exportedEmpty = archInfo.rules.find(r => r.name === 'EMPTY.md');
    assert.ok(exportedMain, 'rules/AGENTS.md must be discovered');
    assert.strictEqual(exportedMain.description, 'Always follow clean architecture principles.', 'Fallback description must skip YAML frontmatter lines like trigger: always_on');
    assert.strictEqual(exportedMain.isEmpty, false);
    assert.ok(exportedEmpty && exportedEmpty.isEmpty === true, 'Whitespace-only rule file must be flagged as isEmpty');

    // 3. In a consumer workspace, wordstat-like contributes 0 rules; archPlugin contributes 1 active + 1 empty inactive rule
    wordstatInfo.isEnabled = true;
    archInfo.isEnabled = true;
    const consumerRules = scanners.scanAllRules([consumerWorkspace], [wordstatInfo, archInfo]);
    const pluginRulesInConsumer = consumerRules.filter(r => r.isPlugin);
    assert.strictEqual(pluginRulesInConsumer.length, 2);
    assert.strictEqual(pluginRulesInConsumer.some(r => r.pluginId === 'wordstat-like'), false, 'wordstat-like root AGENTS.md must not appear in consumer project rules');
    assert.strictEqual(pluginRulesInConsumer.find(r => r.name === 'AGENTS.md').isEnabled, true);
    assert.strictEqual(pluginRulesInConsumer.find(r => r.name === 'EMPTY.md').isEnabled, false, 'Empty 0-byte plugin rule must not count as active');

    // 4. When wordstat-like folder ITSELF is opened as the active workspace, its root AGENTS.md & GEMINI.md ARE active workspace rules
    const selfWorkspaceRules = scanners.scanAllRules([wordstatLikeDir], [wordstatInfo]);
    const wsRules = selfWorkspaceRules.filter(r => r.isWorkspace);
    assert.strictEqual(wsRules.length, 2, 'When plugin repo itself is opened as workspace, its root AGENTS.md/GEMINI.md load as workspace rules');
  });

  test('Antigravity 2.0 rule semantics: 24KB cap, @[label](path) include expansion, 1-level scan depth, rules.json, and trigger modes', () => {
    const wsDir = path.join(tmpDir, 'semantics-workspace');
    const wsRulesDir = path.join(wsDir, '.agents', 'rules');
    const nestedDir = path.join(wsRulesDir, 'frontend');
    fs.mkdirSync(nestedDir, { recursive: true });

    // 1. Oversized root AGENTS.md (> 24,000 bytes)
    const bigBody = '# Root Rule\n' + 'A'.repeat(30000);
    fs.writeFileSync(path.join(wsDir, 'AGENTS.md'), bigBody, 'utf8');

    // 2. Modular rule WITHOUT trigger -> skipped by engine (`missing_trigger`)
    fs.writeFileSync(path.join(wsRulesDir, 'no-trigger.md'), '# Missing Trigger\nSome instructions\n', 'utf8');

    // 3. Modular rule WITH `trigger: manual` + another `always_on` rule including it via @[label](path)
    const manualBody = '---\ntrigger: manual\n---\n# Manual Spec\n' + 'B'.repeat(5000);
    fs.writeFileSync(path.join(wsRulesDir, 'manual-spec.md'), manualBody, 'utf8');

    const parentWithInclude = [
      '---',
      'trigger: always_on',
      'description: "Parent rule with include"',
      '---',
      '# Parent Rule',
      '@[Manual Spec](manual-spec.md)'
    ].join('\n');
    fs.writeFileSync(path.join(wsRulesDir, 'parent.md'), parentWithInclude, 'utf8');

    // 4. Standalone manual rule (not included anywhere)
    fs.writeFileSync(path.join(wsRulesDir, 'checklist.md'), '---\ntrigger: manual\ndescription: "Release checklist"\n---\n# Checklist\n', 'utf8');

    // 5. Nested rule in .agents/rules/frontend/react.md (skipped until registered in rules.json)
    fs.writeFileSync(path.join(nestedDir, 'react.md'), '---\ntrigger: always_on\ndescription: "React rules"\n---\n# React\n', 'utf8');

    const rulesBeforeManifest = scanners.scanAllRules([wsDir], []).filter(r => r.isWorkspace);
    const rootRule = rulesBeforeManifest.find(r => r.name === 'AGENTS.md');
    const noTrigRule = rulesBeforeManifest.find(r => r.name === 'no-trigger.md');
    const manualIncRule = rulesBeforeManifest.find(r => r.name === 'manual-spec.md');
    const parentRule = rulesBeforeManifest.find(r => r.name === 'parent.md');
    const checklistRule = rulesBeforeManifest.find(r => r.name === 'checklist.md');
    const nestedRuleBefore = rulesBeforeManifest.find(r => r.name === 'react.md');

    assert.strictEqual(rootRule.isTruncated, true, '30KB AGENTS.md must be flagged isTruncated');
    assert.strictEqual(rootRule.loadedBytes, 24000, 'Loaded bytes must be capped at 24,000');
    assert.ok(rootRule.truncatedBytes > 6000);
    assert.strictEqual(rootRule.isEnabled, true);

    assert.strictEqual(noTrigRule.isSkippedByEngine, true, 'Modular rule without trigger must be skipped');
    assert.strictEqual(noTrigRule.skipReason, 'missing_trigger');
    assert.strictEqual(noTrigRule.isEnabled, false);

    assert.ok(parentRule.effectiveBytes > 5000, 'Parent rule effectiveBytes must account for expanded @[label](path) include');
    assert.strictEqual(parentRule.isEnabled, true);

    assert.strictEqual(manualIncRule.isManualOnly, true);
    assert.strictEqual(manualIncRule.isInlinedViaInclude, true, 'manual-spec.md must be marked as inlined via parent.md');
    assert.strictEqual(manualIncRule.isEnabled, false, 'Inlined manual rule must not double-count as a separate active rule');

    assert.strictEqual(checklistRule.isManualOnly, true);
    assert.strictEqual(checklistRule.isInlinedViaInclude, false);
    assert.strictEqual(checklistRule.isEnabled, false, 'Manual @mention-only rule must not count as auto-loaded in context');

    assert.strictEqual(nestedRuleBefore.isSkippedByEngine, true, 'Nested rule >1 level deep must be skipped without rules.json');
    assert.strictEqual(nestedRuleBefore.skipReason, 'nested_depth');
    assert.strictEqual(nestedRuleBefore.isEnabled, false);

    // 6. Register nested rule in .agents/rules.json -> must now become active!
    fs.writeFileSync(path.join(wsDir, '.agents', 'rules.json'), JSON.stringify({
      entries: [
        { path: '.agents/rules', include_only: ['frontend/react.md'] }
      ]
    }, null, 2), 'utf8');

    const rulesAfterManifest = scanners.scanAllRules([wsDir], []).filter(r => r.isWorkspace);
    const nestedRuleAfter = rulesAfterManifest.find(r => r.name === 'react.md');
    assert.strictEqual(nestedRuleAfter.isSkippedByEngine, false, 'Nested rule registered in rules.json must NOT be skipped');
    assert.strictEqual(nestedRuleAfter.isEnabled, true, 'Nested rule registered in rules.json must become active');
  });

  test('engineOracle detects switch-vs-engine toggle mismatches and component count divergences', () => {
    try {
      engineOracle._clearAllOracleCaches();
      const pDir = path.join(tmpDir, 'oracle-test-plugin');
      fs.mkdirSync(path.join(pDir, 'rules'), { recursive: true });
      fs.writeFileSync(path.join(pDir, 'plugin.json'), JSON.stringify({ name: 'oracle-test-plugin' }), 'utf8');
      fs.writeFileSync(path.join(pDir, 'rules', 'AGENTS.md'), '# Exported Rule\n', 'utf8');

      const pInfo = fsUtils.readPluginInfo(pDir);
      pInfo.id = 'oracle-test-plugin';
      pInfo.physicalPath = pDir;
      pInfo.isLocal = false;
      pInfo.projectOverride = 'none';
      pInfo.isEnabled = true; // Manager switch thinks ON

      // Simulate agy engine reporting enabled: false AND 0 rules loaded (future engine scanner change!)
      engineOracle._injectMockOracleCache({
        listItems: [
          { name: 'oracle-test-plugin', path: pDir, enabled: false, rules: [], skills: [] }
        ],
        validateReports: {
          [pDir]: {
            name: 'oracle-test-plugin',
            components: { rules: 0, skills: 0, mcpServers: 0, hooks: 0, agents: 0, sidecars: 0 },
            findings: [
              { severity: 'error', file: 'rules/AGENTS.md', message: 'simulated engine rejection' }
            ]
          }
        }
      });

      const rules = scanners.scanAllRules([], [pInfo]);
      const summary = engineOracle.applyEngineOracleToData({ plugins: [pInfo], skills: [], rules, mcpServers: [] }, 'desktop');

      assert.strictEqual(pInfo.engineVerified, true);
      assert.strictEqual(pInfo.engineMismatch, true, 'Must flag engineMismatch when toggle or component counts diverge from agy');
      assert.ok(summary.divergences.length >= 1, 'Must record divergence details');
      assert.strictEqual(pInfo.engineErrorsCount, 1);

      const childRule = rules.find(r => r.pluginId === 'oracle-test-plugin');
      assert.strictEqual(childRule.isSkippedByEngine, true, 'Error finding from agy plugin validate must mark rule as skipped');
      assert.strictEqual(childRule.isEnabled, false);
    } finally {
      engineOracle._clearAllOracleCaches();
    }
  });

  test('Built-in plugins (Swarm) & sidecars: discovered in builtin/plugins, toggled strictly via config.json, read-only on disk', async () => {
    const origHome = os.homedir;
    const prevTarget = fsUtils.getRuntimeTarget();
    try {
      os.homedir = () => tmpDir;
      fsUtils.setRuntimeTarget('desktop');
      engineOracle._clearAllOracleCaches();

      const swarmDir = path.join(tmpDir, '.gemini', 'antigravity', 'builtin', 'plugins', 'swarm');
      const sidecarDir = path.join(swarmDir, 'sidecars', 'swarm_board');
      const cfgDir = path.join(tmpDir, '.gemini', 'config');
      fs.mkdirSync(sidecarDir, { recursive: true });
      fs.mkdirSync(cfgDir, { recursive: true });

      const originalManifest = JSON.stringify({
        name: 'swarm',
        displayName: 'Swarm',
        description: 'Unlock the power of agent swarms.',
        logo: 'assets/logo.svg'
      }, null, 2);
      const manifestPath = path.join(swarmDir, 'plugin.json');
      fs.writeFileSync(manifestPath, originalManifest, 'utf8');
      fs.writeFileSync(path.join(sidecarDir, 'sidecar.json'), JSON.stringify({
        command: 'node',
        args: ['main.mjs'],
        display_name: 'Swarm',
        description: 'Live view of the native swarm board.',
        has_web_ui: true
      }, null, 2), 'utf8');
      fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ plugins: {} }, null, 2), 'utf8');

      // 1. Discovery + sidecars count
      const bPluginsInitial = scanners.scanBuiltinPlugins([], 'desktop');
      assert.strictEqual(bPluginsInitial.length, 1, 'Must discover built-in Swarm plugin');
      const swarm = bPluginsInitial[0];
      assert.strictEqual(swarm.id, 'builtin-plugin-swarm');
      assert.strictEqual(swarm.rawId, 'swarm');
      assert.strictEqual(swarm.isBuiltin, true);
      assert.strictEqual(swarm.isProtected, true);
      assert.strictEqual(swarm.isEnabled, true, 'Swarm must be enabled by default');
      assert.strictEqual(swarm.sidecarsCount, 1, 'Must scan sidecars/swarm_board/sidecar.json');
      assert.strictEqual(swarm.sidecars[0].displayName, 'Swarm');
      assert.strictEqual(swarm.sidecars[0].hasWebUi, true);

      // 2. Toggle OFF via generic toggleItem (as invoked by Desktop IPC) -> updates config.json ONLY
      await actions.toggleItem(null, null, swarm.id, false, 'ru', 'plugin', swarmDir);
      const diskManifestAfterDisable = fs.readFileSync(manifestPath, 'utf8');
      assert.strictEqual(diskManifestAfterDisable, originalManifest, 'Built-in plugin.json MUST remain untouched on disk');

      const cfgAfterDisable = JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
      assert.strictEqual(cfgAfterDisable.plugins.swarm.enabled, false, 'config.json must store plugins.swarm.enabled = false');

      const bPluginsDisabled = scanners.scanBuiltinPlugins([], 'desktop');
      assert.strictEqual(bPluginsDisabled[0].isEnabled, false);
      assert.strictEqual(bPluginsDisabled[0].isGloballyEnabled, false);

      // 3. Toggle ON -> restores enabled = true
      await actions.toggleItem(null, null, swarm.id, true, 'ru', 'plugin', swarmDir);
      const bPluginsReenabled = scanners.scanBuiltinPlugins([], 'desktop');
      assert.strictEqual(bPluginsReenabled[0].isEnabled, true);

      // 4. Read-only guards block move, delete, and metadata editing
      const moveRes = fsUtils.getMoveDestinations({ itemId: swarm.id, category: 'plugin', physicalPath: swarmDir }, [], 'ru');
      assert.strictEqual(moveRes.success, false);
      assert.strictEqual(moveRes.isProtected, true);

      let deleteBlocked = false;
      try {
        await actions.deleteItem('plugin', swarm.id, 'Swarm', swarmDir, 'ru', '');
      } catch (_) {
        deleteBlocked = true;
      }
      assert.strictEqual(deleteBlocked, true, 'deleteItem must block built-in plugins');

      let editBlocked = false;
      try {
        await actions.savePluginMetadata(swarmDir, { displayName: 'Hacked' }, 'ru');
      } catch (_) {
        editBlocked = true;
      }
      assert.strictEqual(editBlocked, true, 'savePluginMetadata must block built-in plugins');

      // 5. engineOracle verifies sidecars count parity and suppresses marketplace 'no version:' noise on built-ins
      engineOracle._injectMockOracleCache({
        listItems: [],
        validateReports: {
          [swarmDir]: {
            name: 'swarm',
            components: { rules: 0, skills: 0, mcpServers: 0, hooks: 0, agents: 0, sidecars: 1 },
            findings: [
              { severity: 'warning', file: 'plugin.json', message: 'no version: the plugin marketplace in Antigravity doesn\'t list a plugin without one.' }
            ]
          }
        }
      });
      const pCheck = bPluginsReenabled[0];
      const oracleSummary = engineOracle.applyEngineOracleToData({ plugins: [pCheck], skills: [], rules: [], mcpServers: [] }, 'desktop');
      assert.strictEqual(pCheck.engineVerified, true);
      assert.strictEqual(pCheck.engineMismatch, false);
      assert.strictEqual(oracleSummary.divergences.length, 0);
      assert.strictEqual(pCheck.engineWarningsCount, 0, 'Marketplace no-version warning must be suppressed for read-only built-in plugins');
    } finally {
      engineOracle._clearAllOracleCaches();
      fsUtils.setRuntimeTarget(prevTarget);
      os.homedir = origHome;
    }
  });
});

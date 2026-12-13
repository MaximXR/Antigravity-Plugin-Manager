'use strict';

/**
 * multi_env_and_shared_core.test.js — E2E Verification Suite for:
 * 1. Shared Artifact Core (`@local/ai-artifact-core` / `services/shared-core/index.cjs`)
 * 2. SKILL.md frontmatter marks (`disable-model-invocation` & `user-invocable`) via `actions.updateSkillFileMarks`
 * 3. DeepSeek Harness Profile Adapter (`services/dshAdapter.js`) 3-tier resolution & MCP exposure modes
 * 4. Left Environment Sidebar Rail HTML Hydration (`desktop` / `ide` / `dsh`)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sharedCore = require('../../services/shared-core/index.cjs');
const fsUtils = require('../../services/fsUtils');
const actions = require('../../services/actions');
const dshAdapter = require('../../services/dshAdapter');

describe('Multi-Environment & Shared Artifact Core Suite', () => {
  let tempRoot = null;
  let prevDshHome = undefined;
  let prevDshProfileDir = undefined;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'apm-multienv-test-'));
    prevDshHome = process.env.DSH_HOME;
    prevDshProfileDir = process.env.DSH_PROFILE_DIR;
  });

  afterEach(() => {
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    if (prevDshProfileDir === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = prevDshProfileDir;
    fsUtils.setRuntimeTarget('desktop');
    if (tempRoot && fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true });
      } catch (_) {}
    }
  });

  it('surgically updates SKILL.md disable-model-invocation & user-invocable marks while preserving body', async () => {
    const skillDir = path.join(tempRoot, 'sample-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    const skillMd = path.join(skillDir, 'SKILL.md');
    fs.writeFileSync(
      skillMd,
      [
        '---',
        'name: sample-skill',
        'description: Cross-harness skill mark test',
        '---',
        '',
        '# Sample Skill Body',
        'Keep this markdown intact.'
      ].join('\r\n'),
      'utf8'
    );

    const res1 = await actions.updateSkillFileMarks(skillDir, { model: false }, 'ru');
    assert.strictEqual(res1.changed, true);
    assert.strictEqual(res1.modelInvocable, false);
    assert.strictEqual(res1.userInvocable, true);

    const info1 = fsUtils.readSkillInfo(skillDir);
    assert.strictEqual(info1.disableModelInvocation, true);
    assert.strictEqual(info1.userInvocable, true);
    assert.strictEqual(info1.kebabInvalid, false);

    const res2 = await actions.updateSkillFileMarks(skillDir, { user: false }, 'ru');
    assert.strictEqual(res2.modelInvocable, false);
    assert.strictEqual(res2.userInvocable, false);

    const rawAfterBoth = fs.readFileSync(skillMd, 'utf8');
    assert.ok(rawAfterBoth.includes('disable-model-invocation: true'));
    assert.ok(rawAfterBoth.includes('user-invocable: false'));
    assert.ok(rawAfterBoth.includes('# Sample Skill Body\r\nKeep this markdown intact.'));

    // Restore defaults -> marks should be cleanly removed from frontmatter
    await actions.updateSkillFileMarks(skillDir, { model: true, user: true }, 'ru');
    const rawRestored = fs.readFileSync(skillMd, 'utf8');
    assert.ok(!rawRestored.includes('disable-model-invocation'));
    assert.ok(!rawRestored.includes('user-invocable'));
  });

  it('detects non-kebab skill names while still allowing surgical mark toggles', async () => {
    const skillDir = path.join(tempRoot, 'Bad_Name');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: Bad_Name\ndescription: Non-kebab test\n---\n# Body\n',
      'utf8'
    );
    const info = fsUtils.readSkillInfo(skillDir);
    assert.strictEqual(info.kebabInvalid, true);

    const patched = await actions.updateSkillFileMarks(skillDir, { user: false }, 'en');
    assert.strictEqual(patched.userInvocable, false);
  });

  it('scans and mutates isolated DSH profile (sources.json, global.json, .dsh/sets.json, MCP modes, rules)', () => {
    const dshHome = path.join(tempRoot, 'dsh-home');
    const profileDir = path.join(dshHome, 'profiles', 'web');
    const storeDir = path.join(tempRoot, 'store-plugins');
    const skillsDir = path.join(tempRoot, 'store-skills');
    const projectDir = path.join(tempRoot, 'my-project');

    fs.mkdirSync(path.join(profileDir, 'project-sets'), { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'cordis.yml'), 'plugins: {}\n', 'utf8');
    fs.writeFileSync(path.join(dshHome, 'AGENTS.md'), '# Global DSH Rule\n', 'utf8');

    // Create 1 MCP set + 1 standalone skill + 2 project rules (always_on vs model_decision)
    const demoSetDir = path.join(storeDir, 'demo-mcp');
    fs.mkdirSync(demoSetDir, { recursive: true });
    fs.writeFileSync(
      path.join(demoSetDir, 'plugin.json'),
      JSON.stringify({ name: 'demo-mcp', displayName: 'Demo MCP Set', description: 'Test set' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(demoSetDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { demo: { command: 'node', args: ['srv.js'] } } }, null, 2),
      'utf8'
    );

    const demoSkillDir = path.join(skillsDir, 'folder_with_underscore');
    fs.mkdirSync(demoSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(demoSkillDir, 'SKILL.md'),
      '---\nname: clean-kebab-skill\ndescription: Skill keyed by frontmatter name\n---\n# Instructions\n',
      'utf8'
    );

    fs.mkdirSync(path.join(projectDir, '.agents', 'rules'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, '.agents', 'rules', 'always.md'),
      '---\ntrigger: always_on\n---\n# Active in DSH\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(projectDir, '.agents', 'rules', 'ondemand.md'),
      '---\ntrigger: model_decision\ndescription: Ignored in DSH\n---\n# Skipped in DSH\n',
      'utf8'
    );

    process.env.DSH_HOME = dshHome;
    process.env.DSH_PROFILE_DIR = profileDir;

    dshAdapter.addDshSourceFolder(storeDir, 'plugins');
    dshAdapter.addDshSourceFolder(skillsDir, 'skills');

    let snap = dshAdapter.collectDshData([projectDir]);
    assert.strictEqual(snap.plugins.length, 1);
    assert.strictEqual(snap.plugins[0].isEnabled, false); // Sets default OFF
    assert.strictEqual(snap.skills.length, 1);
    assert.strictEqual(snap.skills[0].id, 'clean-kebab-skill');
    assert.strictEqual(snap.skills[0].isEnabled, true); // Skills default ON

    // Verify always_on vs model_decision rule filtering in DSH
    const alwaysRule = snap.rules.find((r) => r.name === 'always.md');
    const skippedRule = snap.rules.find((r) => r.name === 'ondemand.md');
    assert.ok(alwaysRule && alwaysRule.isEnabled === true);
    assert.ok(skippedRule && skippedRule.isEnabled === false && skippedRule.dshSkippedNonAlways === true);

    // Enable set globally, then override OFF in project, then force ON in project
    dshAdapter.writeDshGlobalSwitch('set', 'demo-mcp', true);
    snap = dshAdapter.collectDshData([projectDir]);
    assert.strictEqual(snap.plugins[0].isEnabled, true);

    dshAdapter.writeDshProjectSwitch(projectDir, 'set', 'demo-mcp', 'disable');
    snap = dshAdapter.collectDshData([projectDir]);
    assert.strictEqual(snap.plugins[0].isGloballyEnabled, true);
    assert.strictEqual(snap.plugins[0].isEnabled, false);
    assert.strictEqual(snap.plugins[0].projectOverride, 'disabled');

    // Test MCP exposure mode overrides & saving directly to mcp_config.json
    dshAdapter.writeDshMcpMode({ scope: 'global', wsRoot: projectDir, setId: 'demo-mcp', mode: 'lazy' });
    snap = dshAdapter.collectDshData([projectDir]);
    assert.strictEqual(snap.plugins[0].dshMcpModeView.effective, 'lazy');

    dshAdapter.writeDshMcpMode({
      scope: 'file',
      wsRoot: projectDir,
      setId: 'demo-mcp',
      mode: 'eager',
      writeToFile: true,
      physicalPath: demoSetDir,
      mcpConfigFile: 'mcp_config.json'
    });
    const savedMcp = JSON.parse(fs.readFileSync(path.join(demoSetDir, 'mcp_config.json'), 'utf8'));
    assert.strictEqual(savedMcp.mcpServers.demo.force_all_tools_eager, true);
  });

  it('detects missing DSH / missing plugin in Desktop Read-Only mode and installs @maximxr/dsh-project-sets in 1 click', () => {
    const missingHome = path.join(tempRoot, 'non-existent-dsh');
    process.env.DSH_HOME = missingHome;
    delete process.env.DSH_PROFILE_DIR;

    // Case 1: DeepSeek Harness is not installed on the PC
    const infoMissing = dshAdapter.detectDshInstallation();
    assert.strictEqual(infoMissing.dshInstalled, false);
    assert.strictEqual(infoMissing.pluginInstalled, false);

    const snapMissing = dshAdapter.collectDshData([], { isDesktopHost: true });
    assert.strictEqual(snapMissing.plugins.length, 0);
    assert.strictEqual(snapMissing.dshStateInfo.dshInstalled, false);
    assert.strictEqual(snapMissing.dshStateInfo.pluginInstalled, false);
    assert.strictEqual(snapMissing.dshStateInfo.isReadOnlyHost, true);

    // Case 2: DSH profile exists, even with leftover project-sets/sources.json, but plugin is NOT installed in package.json
    const profileDir = path.join(missingHome, 'profiles', 'web');
    const storeDir = path.join(tempRoot, 'ro-store');
    fs.mkdirSync(path.join(profileDir, 'project-sets'), { recursive: true });
    fs.mkdirSync(path.join(storeDir, 'sample-set'), { recursive: true });
    fs.writeFileSync(
      path.join(storeDir, 'sample-set', 'plugin.json'),
      JSON.stringify({ name: 'sample-set', displayName: 'Sample Set' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(profileDir, 'package.json'),
      JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: [] } } }, null, 2),
      'utf8'
    );
    dshAdapter.addDshSourceFolder(storeDir, 'plugins');

    const infoNoPlugin = dshAdapter.detectDshInstallation();
    assert.strictEqual(infoNoPlugin.dshInstalled, true);
    assert.strictEqual(infoNoPlugin.pluginInstalled, false);

    const snapNoPlugin = dshAdapter.collectDshData([], { isDesktopHost: true });
    assert.strictEqual(snapNoPlugin.plugins.length, 0);
    assert.strictEqual(snapNoPlugin.dshStateInfo.dshInstalled, true);
    assert.strictEqual(snapNoPlugin.dshStateInfo.pluginInstalled, false);

    // Case 3: 1-Click install of @maximxr/dsh-project-sets into the DSH profile
    const installRes = dshAdapter.installDshPluginToProfile();
    assert.strictEqual(installRes.success, true);

    const infoInstalled = dshAdapter.detectDshInstallation();
    assert.strictEqual(infoInstalled.dshInstalled, true);
    assert.strictEqual(infoInstalled.pluginInstalled, true);
    assert.strictEqual(infoInstalled.installedPackageName, '@maximxr/dsh-project-sets');

    const profilePkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
    assert.ok(profilePkg.dsh.profile.bundles.includes('@maximxr/dsh-project-sets'));
    assert.ok(profilePkg.dependencies['@maximxr/dsh-project-sets']);

    // Now Desktop Read-Only view sees the configured DSH sets, while live DSH host remains interactive
    const snapDesktopRo = dshAdapter.collectDshData([], { isDesktopHost: true });
    assert.strictEqual(snapDesktopRo.plugins.length, 1);
    assert.strictEqual(snapDesktopRo.plugins[0].id, 'sample-set');
    assert.strictEqual(snapDesktopRo.dshStateInfo.isReadOnlyHost, true);

    const snapLiveDsh = dshAdapter.collectDshData([], { isDshPluginHost: true });
    assert.strictEqual(snapLiveDsh.plugins.length, 1);
    assert.strictEqual(snapLiveDsh.dshStateInfo.isReadOnlyHost, false);
  });

  it('hydrates Left Environment Sidebar Rail in index.html without unreplaced placeholders', () => {
    const rawHtml = fs.readFileSync(path.join(__dirname, '..', '..', 'webview', 'index.html'), 'utf8');
    for (const lang of ['en', 'ru']) {
      const hydrated = fsUtils.hydrateWebviewHtml(rawHtml, lang, 'auto');
      assert.ok(hydrated.includes('id="env-sidebar-rail"'));
      assert.ok(hydrated.includes('id="env-btn-desktop"'));
      assert.ok(hydrated.includes('id="env-btn-ide"'));
      assert.ok(hydrated.includes('id="env-btn-dsh"'));
      const leftover = hydrated.match(/\{\{[a-zA-Z0-9_.]+\}\}/g);
      assert.strictEqual(leftover, null, `Leftover tokens for lang=${lang}: ${leftover}`);
    }
  });
});

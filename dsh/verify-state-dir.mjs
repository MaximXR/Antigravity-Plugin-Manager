/**
 * Verify `@maximxr/dsh-project-sets` profile/state resolution, 3-tier switch view,
 * race-free `stampDiscovered`, surgical `SKILL.md` mark editing, multi-IDE MCP
 * discovery, standalone `vendor/` bundle loading, Unified Webview RPC bridge,
 * and fail-closed HTTP authorization.
 *
 * Imports directly from `./host/*` (0 temporary `.probe.mjs` files in the plugin folder).
 *
 * Run: node dsh/verify-state-dir.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { syncVendor } from './build.mjs';
import { createMcpSetFiles, readSetServers, sourceMismatch, writeSetMcpConfigMode, writeTri } from './host/catalog.js';
import { ProjectSets } from './host/manager.js';
import { harnessHomeOf, ownName, profileDirFromPath, resolveProfileDir, stateDirOf } from './host/profile.js';
import { rejectUnauthorized } from './host/routes.js';
import { readSkillRoot, writeSkillMarks } from './host/skills.js';
import { loadSharedModule, resolveSharedRoot } from './host/vendor.js';
import { buildHydratedDshWebviewBundle, handleWebviewRpcRoute } from './host/webview-rpc.js';

const here = dirname(fileURLToPath(import.meta.url));
syncVendor();

const tempEnvFixtures = [];
let profileDir = join(harnessHomeOf({}), 'profiles', 'web');
if (!existsSync(join(profileDir, 'cordis.yml'))) {
  const synthHome = mkdtempSync(join(tmpdir(), 'dsh-synth-home-'));
  tempEnvFixtures.push(synthHome);
  process.env.DSH_HOME = synthHome;
  profileDir = join(synthHome, 'profiles', 'web');
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'cordis.yml'), 'plugins: {}\n', 'utf8');
}

let realPluginsDir = 'E:\\AI\\plugins';
let realSkillsDir = 'E:\\AI\\skills';
if (!existsSync(realPluginsDir) || !existsSync(realSkillsDir)) {
  const synthLib = mkdtempSync(join(tmpdir(), 'dsh-synth-lib-'));
  tempEnvFixtures.push(synthLib);
  realPluginsDir = join(synthLib, 'plugins');
  realSkillsDir = join(synthLib, 'skills');
  for (const id of ['biz', 'duckduckgo', 'file-operations', 'wordstat']) {
    mkdirSync(join(realPluginsDir, id), { recursive: true });
    writeFileSync(join(realPluginsDir, id, 'plugin.json'), JSON.stringify({ name: id, description: `Set ${id}` }), 'utf8');
  }
  writeFileSync(join(realPluginsDir, 'file-operations', 'mcp_config.json'), JSON.stringify({
    mcpServers: { 'file-operations': { command: 'node', args: ['srv.js'], tools: { move_file: { eager: true } } } }
  }), 'utf8');
  writeFileSync(join(realPluginsDir, 'wordstat', 'mcp_config.json'), JSON.stringify({
    mcpServers: { wordstat: { command: 'node', args: ['ws.js'] } }
  }), 'utf8');
  const synthSkills = ['ai-architect', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9'];
  for (const sName of synthSkills) {
    mkdirSync(join(realSkillsDir, sName), { recursive: true });
    writeFileSync(join(realSkillsDir, sName, 'SKILL.md'), `---\nname: ${sName}\ndescription: Skill ${sName}\n---\nBody\n`, 'utf8');
  }
}

const results = [];
const check = (label, run) => {
  try {
    run();
    results.push(['ok', label]);
  } catch (error) {
    results.push(['FAIL', `${label}: ${error?.message || String(error)}`]);
  }
};
const checkAsync = async (label, run) => {
  try {
    await run();
    results.push(['ok', label]);
  } catch (error) {
    results.push(['FAIL', `${label}: ${error?.message || String(error)}`]);
  }
};

const url = path => pathToFileURL(path).href;
const profileUrl = url(profileDir + '\\');

check('ownName() reads this package manifest', () => {
  assert.equal(ownName(), '@maximxr/dsh-project-sets');
});

check('standalone vendor/ directory contains self-contained CommonJS services, locales, and webview', () => {
  const vendorRoot = resolveSharedRoot({ preferVendor: true });
  assert.equal(vendorRoot, join(here, 'vendor'));
  assert.equal(existsSync(join(vendorRoot, 'package.json')), true);
  assert.equal(existsSync(join(vendorRoot, 'services', 'shared-core', 'index.cjs')), true);
  assert.equal(existsSync(join(vendorRoot, 'services', 'dshAdapter.js')), true);
  assert.equal(existsSync(join(vendorRoot, 'webview', 'index.html')), true);

  const vendoredCore = loadSharedModule(join('services', 'shared-core', 'index.cjs'), { preferVendor: true });
  assert.equal(typeof vendoredCore.parseFrontmatter, 'function');
  assert.equal(typeof vendoredCore.writeSkillMarks, 'function');
  assert.equal(typeof vendoredCore.buildSwitchView, 'function');
});

check('ctx.baseUrl anchored at the profile root (or cordis.yml file) resolves directly', () => {
  const foundDir = resolveProfileDir({ baseUrl: profileUrl });
  assert.equal(foundDir.dir, profileDir);
  assert.equal(foundDir.source, 'ctx.baseUrl');

  const foundFile = resolveProfileDir({ baseUrl: url(join(profileDir, 'cordis.yml')) });
  assert.equal(foundFile.dir, profileDir);
});

check('bundle patch baseUrl (linked package dir) walks up to the profile', () => {
  const linked = `${profileDir}\\node_modules\\@maximxr\\dsh-project-sets\\`;
  const found = resolveProfileDir({ baseUrl: url(linked) });
  assert.equal(found.dir, profileDir);
  assert.equal(found.source, 'ctx.baseUrl');
});

check('a workspace baseUrl is not mistaken for a profile', () => {
  assert.equal(profileDirFromPath(here), undefined);
});

check('stateDirOf() places the state inside the profile', () => {
  const state = stateDirOf({ baseUrl: profileUrl });
  assert.equal(state.dir, join(profileDir, 'project-sets'));
  assert.equal(state.profileDir, profileDir);
  assert.equal(state.degraded, false);
});

check('harnessHomeOf() survives a context without the provided service', () => {
  const home = harnessHomeOf({});
  assert.equal(typeof home, 'string');
  assert.ok(home.length > 0);
});

check('with no context at all the state dir is still defined', () => {
  const state = stateDirOf({});
  assert.equal(typeof state.dir, 'string');
  assert.ok(state.dir.length > 0);
  if (!process.env.DSH_PROFILE_DIR && !process.env.DSH_PROFILE) {
    const expectedHomeProfile = join(harnessHomeOf({}), 'profiles', 'web');
    assert.equal(state.source, 'profiles: web');
    assert.equal(state.dir, join(expectedHomeProfile, 'project-sets'));
    assert.equal(state.degraded, false);
  }
});

check('a real store folder is accepted as a store source', () => {
  assert.equal(sourceMismatch(realPluginsDir, 'store'), undefined);
  assert.equal(sourceMismatch(realSkillsDir, 'skills'), undefined);
});

check('one plugin folder is refused as a store source, naming the parent', () => {
  const one = join(realPluginsDir, 'biz');
  const mismatch = sourceMismatch(one, 'store');
  assert.ok(mismatch !== undefined);
  assert.ok(mismatch.includes(realPluginsDir));
});

check('a real skills folder yields its skills', () => {
  const root = readSkillRoot(realSkillsDir);
  assert.ok(root.entries.length > 0);
});

function stubContext() {
  const disposers = [];
  return {
    baseUrl: profileUrl,
    logger: { warn() {}, error() {} },
    get: () => undefined,
    on: () => undefined,
    inject: () => undefined,
    effect: callback => {
      const disposer = callback();
      if (typeof disposer === 'function') disposers.push(disposer);
      return disposer;
    },
    disposeAll: () => { for (const disposer of disposers.splice(0)) disposer(); },
  };
}

const tempDir = mkdtempSync(join(tmpdir(), 'dsh-project-sets-'));
const manager = new ProjectSets(stubContext(), {
  storeDirs: [tempDir],
  mountTimeoutMs: 8000,
  rulesSectionOrder: 50,
  manifestName: join('.dsh', 'sets.json'),
  state: stateDirOf({ baseUrl: profileUrl }),
  sourcesFile: join(tempDir, 'sources.json'),
  globalFile: join(tempDir, 'global.json'),
  allowFolderPicker: false,
});

check('writeSources() writes the connected folder to disk and populates effectiveNewStatus', () => {
  const payload = manager.writeSources([{ path: realSkillsDir, kind: 'skills' }]);
  assert.equal(payload.sources.length, 1);
  assert.equal(payload.sources[0].kind, 'skills');
  assert.equal(payload.sources[0].effectiveNewStatus, true);
  const onDisk = JSON.parse(readFileSync(join(tempDir, 'sources.json'), 'utf8'));
  assert.equal(onDisk.version, 1);
  assert.equal(onDisk.sources[0].path, realSkillsDir);
});

check('writeGlobal() and readGlobal() round-trip and verify disk state', () => {
  manager.writeGlobal('skill', 'github', false);
  manager.writeGlobal('set', 'biz', true);
  const global = manager.readGlobal();
  assert.deepEqual(Object.fromEntries(global.skills), { github: false });
  assert.deepEqual(Object.fromEntries(global.sets), { biz: true });
});

check('skillInventory() sees the skills of the connected folder', () => {
  const rows = manager.skillInventory();
  assert.ok(rows.length >= 9);
  assert.equal(rows.filter(row => row.problem === undefined).length, rows.length);
  assert.ok(rows.some(row => row.name === 'ai-architect'));
});

manager.ctx.disposeAll();
rmSync(tempDir, { recursive: true, force: true });

const skillsRoot = mkdtempSync(join(tmpdir(), 'dsh-skills-'));
const writeSkill = (folder, lines) => {
  const dir = join(skillsRoot, folder);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'SKILL.md');
  writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
};
const alphaFile = writeSkill('alpha', ['---', 'name: alpha', 'description: Первый навык', '---', '', 'Тело первого.', '']);
const betaFile = writeSkill('beta', ['---', 'name: beta', 'description: >', '  Свёрнутое', '  описание', '---', '', 'Тело второго.', '']);
writeSkill('broken', ['---', 'name: broken_name', 'description: Ломаное имя', '---', '', 'Тело.', '']);

const managers = [];
function makeManager(sources) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-state-'));
  writeFileSync(join(dir, 'sources.json'), JSON.stringify({ version: 1, sources }, null, 2), 'utf8');
  const ctx = stubContext();
  const instance = new ProjectSets(ctx, {
    storeDirs: [],
    mountTimeoutMs: 8000,
    rulesSectionOrder: 50,
    manifestName: join('.dsh', 'sets.json'),
    state: { dir, profileDir: dir, source: 'test', degraded: false, tried: [] },
    sourcesFile: join(dir, 'sources.json'),
    globalFile: join(dir, 'global.json'),
    allowFolderPicker: false,
  });
  managers.push({ ctx, dir });
  return { manager: instance, ctx, dir };
}

const skillsSource = makeManager([{ path: skillsRoot, kind: 'skills' }]);
const projectA = mkdtempSync(join(tmpdir(), 'dsh-project-a-'));
const projectB = mkdtempSync(join(tmpdir(), 'dsh-project-b-'));
const projectC = mkdtempSync(join(tmpdir(), 'dsh-project-c-'));

check('a connected skills folder is on by default, broken files stay out', () => {
  const manifest = skillsSource.manager.readManifest(projectA);
  assert.deepEqual([...manifest.skillNames].sort(), ['alpha', 'beta']);
  assert.deepEqual(manifest.unknownSkills, []);
});

check('the project answer turns a default-on skill off', () => {
  skillsSource.manager.writeManifest(projectA, 'skill', 'alpha', false);
  assert.deepEqual([...skillsSource.manager.readManifest(projectA).skillNames], ['beta']);
});

check('a global answer covers a project that says nothing, and loses to the project', () => {
  skillsSource.manager.writeGlobal('skill', 'beta', false);
  assert.deepEqual([...skillsSource.manager.readManifest(projectB).skillNames], ['alpha']);
  skillsSource.manager.writeManifest(projectB, 'skill', 'beta', true);
  assert.deepEqual([...skillsSource.manager.readManifest(projectB).skillNames].sort(), ['alpha', 'beta']);
});

check('the view names the level that decided, so the panel cannot lie', () => {
  const view = skillsSource.manager.readManifest(projectA).skillView;
  assert.deepEqual(view.alpha,
    { project: false, global: undefined, fallback: true, baseSource: 'kind', globalOn: true, defaultOn: true, effective: false });
  assert.deepEqual(view.beta,
    { project: undefined, global: false, fallback: true, baseSource: 'kind', globalOn: false, defaultOn: false, effective: false });
  const fresh = makeManager([{ path: skillsRoot, kind: 'skills' }]);
  assert.deepEqual(fresh.manager.readManifest(projectC).skillView.alpha,
    { project: undefined, global: undefined, fallback: true, baseSource: 'kind', globalOn: true, defaultOn: true, effective: true });
});

check('every view entry carries exactly the fields the panel reads', () => {
  const baseKeys = ['baseSource', 'defaultOn', 'effective', 'fallback', 'global', 'globalOn', 'project'];
  const view = skillsSource.manager.readManifest(projectA).skillView;
  for (const entry of Object.values(view)) {
    assert.deepEqual(Object.keys(entry).filter(key => key !== 'fileDisabled').sort(), baseKeys);
    assert.equal(entry.globalOn, entry.defaultOn);
    assert.equal(entry.effective, entry.project === undefined ? entry.globalOn : entry.project);
  }
});

check('a folded YAML description is read as its text, not as ">"', () => {
  const row = skillsSource.manager.skillInventory().find(item => item.name === 'beta');
  assert.equal(row.entry.description, 'Свёрнутое описание');
});

const storeSource = makeManager([{ path: realPluginsDir, kind: 'store' }]);
await storeSource.manager.rescan();

check('sets in a store stay off until switched on', () => {
  assert.deepEqual(storeSource.manager.readManifest(projectA).ids, []);
  storeSource.manager.writeManifest(projectA, 'set', 'biz', true);
  assert.deepEqual(storeSource.manager.readManifest(projectA).ids, ['biz']);
});

check('every set found in a store carries a stamped status', () => {
  const manifest = storeSource.manager.readManifest(projectB);
  const stamped = Object.fromEntries(storeSource.manager.readGlobal().sets);
  assert.deepEqual(Object.keys(stamped).sort(), ['biz', 'duckduckgo', 'file-operations', 'wordstat']);
  assert.equal(stamped.biz, false);
  assert.deepEqual(manifest.setView.biz, {
    project: undefined, global: false, fallback: false, baseSource: 'kind',
    globalOn: false, defaultOn: false, effective: false,
  });
});

const setStore = mkdtempSync(join(tmpdir(), 'dsh-store-'));
const writeSetSkill = (setId, name, marks) => {
  const dir = join(setStore, setId, 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'),
    ['---', `name: ${name}`, `description: Навык ${name}`, ...marks, '---', '', 'Тело.', ''].join('\n'), 'utf8');
};
writeSetSkill('demo', 'muted', ['disable-model-invocation: true', 'user-invocable: false']);
writeSetSkill('demo', 'half', ['disable-model-invocation: true']);
writeSetSkill('demo', 'open', []);
const setSource = makeManager([{ path: setStore, kind: 'store' }]);
await setSource.manager.rescan();

check('a set counts the skills its own files closed to everyone or to one channel', () => {
  const entry = setSource.manager.catalog.find(item => item.id === 'demo');
  assert.ok(entry !== undefined);
  assert.equal(entry.skillsTotal, 3);
  assert.equal(entry.skills, 3);
  assert.equal(entry.mutedSkills, 1);
  assert.equal(entry.halfSkills, 1);
});

check('the panel projection carries those counters and omits dead payload fields', () => {
  const snap = setSource.manager.snapshot();
  const row = snap.sets.find(item => item.id === 'demo');
  assert.equal(row.mutedSkills, 1);
  assert.equal(row.halfSkills, 1);
  assert.equal(snap.profileDir, undefined, 'dead profileDir omitted');
  assert.equal(snap.storeDirs, undefined, 'dead storeDirs omitted');
  assert.equal(snap.global.sets, undefined, 'redundant global.sets omitted');
});

const refusingDir = join(setStore, 'refusing');
mkdirSync(refusingDir, { recursive: true });
writeFileSync(join(refusingDir, 'plugin.json'), JSON.stringify({ name: 'refusing', disabled: true }), 'utf8');

check('the folder list keeps the status chosen for what it discovers', () => {
  const m = makeManager([{ path: skillsRoot, kind: 'skills' }]);
  m.manager.writeSources([{ path: skillsRoot, kind: 'skills', newStatus: 'off' }]);
  const onDisk = JSON.parse(readFileSync(join(m.dir, 'sources.json'), 'utf8'));
  assert.deepEqual(onDisk.sources[0], { path: skillsRoot, kind: 'skills', newStatus: 'off' });
  assert.equal(m.manager.readSources().sources[0].newStatus, false);
});

function fakeRequest(body) {
  const text = JSON.stringify(body);
  return (async function* stream() { yield Buffer.from(text, 'utf8'); })();
}

function fakeResponse() {
  const record = { status: 0, payload: undefined };
  return {
    record,
    writeHead: status => { record.status = status; },
    end: text => { record.payload = JSON.parse(text); },
  };
}

const folderRoute = makeManager([{ path: skillsRoot, kind: 'skills' }]);
const readBack = () => JSON.parse(readFileSync(join(folderRoute.dir, 'sources.json'), 'utf8')).sources[0];
const routeOn = fakeResponse();
await folderRoute.manager.handleSources(fakeRequest({ action: 'status', path: skillsRoot, value: 'on' }), routeOn);
const diskAfterOn = readBack();
const routeOff = fakeResponse();
await folderRoute.manager.handleSources(fakeRequest({ action: 'status', path: skillsRoot, value: 'off' }), routeOff);
const diskAfterOff = readBack();
const routeRow = response => response.record.payload.sources
  .find(item => item.path.toLowerCase() === skillsRoot.toLowerCase());

check('the folder switch answers with the status it actually stored', () => {
  assert.equal(routeOn.record.status, 200);
  assert.equal(routeOn.record.payload.ok, true);
  assert.equal(routeRow(routeOn).newStatus, true);
  assert.equal(diskAfterOn.newStatus, 'on');
  assert.equal(routeOff.record.payload.ok, true);
  assert.equal(routeRow(routeOff).newStatus, false);
  assert.equal(diskAfterOff.newStatus, 'off');
  assert.equal(diskAfterOff.kind, 'skills');
});

check('no member of ProjectSets is defined twice', () => {
  const source = readFileSync(join(here, 'host', 'manager.js'), 'utf8');
  const body = source.slice(source.indexOf('export class ProjectSets {'));
  const names = [...body.matchAll(/^ {2}(?:async )?([A-Za-z_$][\w$]*)\(/gm)].map(match => match[1]);
  const twice = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
  assert.deepEqual(twice, []);
  assert.equal(names.filter(name => name === 'handleSources').length, 1);
});

const discovering = makeManager([{ path: setStore, kind: 'store', newStatus: 'on' }]);
await discovering.manager.rescan();

check('a plugin found in a folder is stamped with that folder status, once', () => {
  const global = Object.fromEntries(discovering.manager.readGlobal().sets);
  assert.equal(global.demo, true);
  assert.equal(global.refusing, false);
  const manifest = discovering.manager.readManifest(projectC);
  assert.ok(manifest.ids.includes('demo'));
  assert.equal(manifest.setView.demo.global, true);
  assert.equal(manifest.setView.demo.baseSource, 'folder');
});

check('stampDiscovered() merges onto fresh disk state and never overwrites concurrent writeGlobal()', () => {
  const staleShared = discovering.manager.prepareManifestContext();
  discovering.manager.writeGlobal('set', 'demo', false);
  mkdirSync(join(setStore, 'latecomer'), { recursive: true });
  writeFileSync(join(setStore, 'latecomer', 'plugin.json'), JSON.stringify({ name: 'latecomer' }), 'utf8');
  discovering.manager.refreshCatalog();
  discovering.manager.stampDiscovered(staleShared);

  const after = Object.fromEntries(discovering.manager.readGlobal().sets);
  assert.equal(after.demo, false, 'concurrent user writeGlobal(demo=false) MUST NOT be overwritten by stale shared snapshot');
  assert.equal(after.latecomer, true, 'newly discovered set still stamped cleanly');
  rmSync(join(setStore, 'latecomer'), { recursive: true, force: true });
  discovering.manager.refreshCatalog();
});

check('changing the folder switch never touches what is already found', () => {
  discovering.manager.writeGlobal('set', 'demo', false);
  discovering.manager.writeSources([{ path: setStore, kind: 'store', newStatus: 'off' }]);
  assert.equal(discovering.manager.readManifest(projectC).setView.demo.effective, false);
  discovering.manager.stampDiscovered();
  assert.equal(discovering.manager.readManifest(projectC).setView.demo.effective, false);
  discovering.manager.writeSources([{ path: setStore, kind: 'store', newStatus: 'on' }]);
  discovering.manager.stampDiscovered();
  assert.equal(discovering.manager.readManifest(projectC).setView.demo.effective, false);
  assert.equal(discovering.manager.readGlobal().sets.get('demo'), false);
});

check('a forgotten status is re-stamped by the next scan', () => {
  discovering.manager.writeGlobal('set', 'demo', null);
  assert.equal(discovering.manager.readGlobal().sets.has('demo'), false);
  assert.equal(discovering.manager.stampDiscovered(), 1);
  assert.equal(discovering.manager.readGlobal().sets.get('demo'), true);
});

check('an explicit switch still outranks the file veto', () => {
  discovering.manager.writeManifest(projectC, 'set', 'refusing', true);
  assert.equal(discovering.manager.readManifest(projectC).setView.refusing.effective, true);
  discovering.manager.writeManifest(projectC, 'set', 'refusing', false);
  assert.equal(discovering.manager.readManifest(projectC).setView.refusing.effective, false);
  assert.equal(discovering.manager.readGlobal().sets.get('refusing'), false);
});

const statuses = makeManager([{ path: skillsRoot, kind: 'skills' }]);

check('an explicit status is kept even when it equals the kind default', () => {
  statuses.manager.writeGlobal('skill', 'alpha', true);
  assert.deepEqual(Object.fromEntries(statuses.manager.readGlobal().skills), { alpha: true });
  statuses.manager.writeGlobal('set', 'biz', false);
  assert.deepEqual(Object.fromEntries(statuses.manager.readGlobal().sets), { biz: false });
  statuses.manager.writeGlobal('skill', 'alpha', false);
  assert.deepEqual(Object.fromEntries(statuses.manager.readGlobal().skills), { alpha: false });
});

check('the skills of a connected folder are stamped on sight', () => {
  const m = makeManager([{ path: skillsRoot, kind: 'skills' }]);
  m.manager.writeGlobal('skill', 'beta', false);
  assert.equal(m.manager.stampDiscovered(), 1);
  const skills = Object.fromEntries(m.manager.readGlobal().skills);
  assert.equal(skills.alpha, true);
  assert.equal(skills.beta, false);
});

const bodyAfterFrontmatter = text => text.slice(text.indexOf('\n---', 3));

check('writeSkillMarks() writes disable-model-invocation and keeps the body', () => {
  const before = readFileSync(alphaFile, 'utf8');
  const result = writeSkillMarks(alphaFile, { model: false });
  assert.equal(result.changed, true);
  assert.equal(result.modelInvocable, false);
  assert.equal(result.userInvocable, true);
  const after = readFileSync(alphaFile, 'utf8');
  assert.match(after, /^disable-model-invocation: true$/m);
  assert.equal(bodyAfterFrontmatter(after), bodyAfterFrontmatter(before));
});

check('the same state is not written twice', () => {
  assert.equal(writeSkillMarks(alphaFile, { model: false }).changed, false);
});

check('a default mark is removed, not written as true', () => {
  const result = writeSkillMarks(alphaFile, { model: true });
  assert.equal(result.modelInvocable, true);
  assert.doesNotMatch(readFileSync(alphaFile, 'utf8'), /disable-model-invocation/);
});

check('user-invocable: false is written and removed the same way', () => {
  writeSkillMarks(betaFile, { user: false });
  assert.match(readFileSync(betaFile, 'utf8'), /^user-invocable: false$/m);
  assert.equal(writeSkillMarks(betaFile, { user: true }).userInvocable, true);
  assert.doesNotMatch(readFileSync(betaFile, 'utf8'), /user-invocable/);
});

check('the legacy camelCase spelling is replaced by the canonical one', () => {
  const legacyFile = writeSkill('legacy', ['---', 'name: legacy', 'description: Старое поле', 'disableModelInvocation: true', '---', '', 'Тело.', '']);
  const result = writeSkillMarks(legacyFile, { model: false });
  assert.equal(result.modelInvocable, false);
  const after = readFileSync(legacyFile, 'utf8');
  assert.doesNotMatch(after, /disableModelInvocation/);
  assert.match(after, /^disable-model-invocation: true$/m);
});

check('both marks live in one file: setting one never erases the other', () => {
  const both = writeSkill('both', ['---', 'name: both', 'description: Оба флага', '---', '', 'Тело.', '']);
  writeSkillMarks(both, { model: false });
  const second = writeSkillMarks(both, { user: false });
  assert.equal(second.modelInvocable, false);
  assert.equal(second.userInvocable, false);
  const cleared = writeSkillMarks(both, { model: true });
  assert.equal(cleared.modelInvocable, true);
  assert.equal(cleared.userInvocable, false);
  const after = readFileSync(both, 'utf8');
  assert.doesNotMatch(after, /disable-model-invocation/);
  assert.match(after, /^user-invocable: false$/m);
});

check('an unpatchable file is refused and left untouched', () => {
  const brokenFront = writeSkill('nofront', ['---', 'name: nofront', '---', '', 'Без описания.', '']);
  const before = readFileSync(brokenFront, 'utf8');
  assert.throws(() => writeSkillMarks(brokenFront, { model: false }), /правка отклонена/);
  assert.equal(readFileSync(brokenFront, 'utf8'), before);
});

await checkAsync('the parse cache notices a patched file and sweeps deleted files on rescan', async () => {
  writeSkillMarks(alphaFile, { model: false });
  const row = skillsSource.manager.skillInventory().find(item => item.name === 'alpha');
  assert.match(row.note ?? '', /ручного вызова/);

  const ephemeral = writeSkill('ephemeral-sweep', ['---', 'name: ephemeral-sweep', 'description: Temp', '---', 'Body']);
  await skillsSource.manager.rescan();
  assert.ok(skillsSource.manager.skillCache.size > 0);
  const sizeBefore = skillsSource.manager.skillCache.size;
  rmSync(dirname(ephemeral), { recursive: true, force: true });
  await skillsSource.manager.rescan();
  assert.equal(skillsSource.manager.skillCache.size, sizeBefore - 1, 'deleted skill file swept from skillCache');
});

check('writeTri() clears and replaces keys case-insensitively without leaving duplicates', () => {
  const cleared = writeTri({ GitHub: false, Biz: true }, { id: 'github', value: null });
  assert.deepEqual(cleared, { Biz: true });
  const replaced = writeTri({ GitHub: false }, { id: 'github', value: true });
  assert.deepEqual(replaced, { github: true });
});

check('readSetServers() deduplicates >28-char colliding server names cleanly', () => {
  const longSetDir = mkdtempSync(join(tmpdir(), 'dsh-long-srv-'));
  const longBase = 'a'.repeat(30);
  writeFileSync(join(longSetDir, 'mcp_config.json'), JSON.stringify({
    mcpServers: {
      [`${longBase}!1`]: { command: 'node', args: ['1.js'] },
      [`${longBase}!2`]: { command: 'node', args: ['2.js'] },
      [`${longBase}!3`]: { command: 'node', args: ['3.js'] },
    },
  }));
  const info = readSetServers(longSetDir);
  rmSync(longSetDir, { recursive: true, force: true });
  const names = info.servers.map(s => s.name);
  assert.equal(new Set(names).size, 3);
});

const badJsonRes = fakeResponse();
const badJsonStream = (async function* () { yield Buffer.from('{broken-json', 'utf8'); })();
await folderRoute.manager.handleMcpRestart(badJsonStream, badJsonRes);

check('handleMcpRestart() rejects malformed JSON with 400 and rejectUnauthorized fails closed in runtime', () => {
  assert.equal(badJsonRes.record.status, 400);
  assert.equal(badJsonRes.record.payload.ok, false);

  let status = 0;
  const closed = rejectUnauthorized(
    { fiber: { runtime: {} }, get: () => undefined },
    {},
    { writeHead(s) { status = s; }, end() {} },
    true,
  );
  assert.equal(closed, true);
  assert.equal(status, 503);
});

const rawMultiStore = mkdtempSync(join(tmpdir(), 'dsh-multi-ide-'));
const rawFigmaDir = join(rawMultiStore, 'Figma');
mkdirSync(join(rawFigmaDir, '.cursor-plugin'), { recursive: true });
mkdirSync(join(rawFigmaDir, '.claude-plugin'), { recursive: true });
writeFileSync(join(rawFigmaDir, '.cursor-plugin', 'plugin.json'), JSON.stringify({
  name: 'figma',
  displayName: 'Figma',
  description: 'Plugin that includes the Figma MCP server and Skills for common workflows',
  mcpServers: './.mcp.json',
}));
writeFileSync(join(rawFigmaDir, '.claude-plugin', 'plugin.json'), JSON.stringify({
  name: 'figma',
  description: 'Plugin that includes the Figma MCP server and Skills for common workflows',
}));
writeFileSync(join(rawFigmaDir, 'gemini-extension.json'), JSON.stringify({
  name: 'Figma',
  description: 'Integrate Figma into your workflow',
  mcpServers: { figma: { httpUrl: 'https://mcp.figma.com/mcp' } },
}));
writeFileSync(join(rawFigmaDir, '.mcp.json'), JSON.stringify({
  mcpServers: {
    figma: {
      type: 'http',
      url: 'https://mcp.figma.com/mcp',
      headers: { 'X-Figma-Plugin-Bundle': 'figma_prod@2_2_157' },
    },
  },
}));
const claudeOnlyDir = join(rawMultiStore, 'claude-only');
mkdirSync(join(claudeOnlyDir, '.claude-plugin'), { recursive: true });
writeFileSync(join(claudeOnlyDir, '.claude-plugin', 'plugin.json'), JSON.stringify({
  name: 'claude-only',
  description: 'Inline MCP inside .claude-plugin/plugin.json',
  mcpServers: {
    helper: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/index.js', '${PLUGIN_DATA}'] },
  },
}));
const multiManager = makeManager([{ path: rawMultiStore, kind: 'store' }]);
await multiManager.manager.rescan();

check('a raw downloaded plugin without root plugin.json or mcp_config.json works out of the box', () => {
  const figma = multiManager.manager.setById('Figma');
  assert.ok(figma !== undefined);
  assert.equal(figma.title, 'Figma');
  assert.equal(figma.description, 'Integrate Figma into your workflow');
  assert.deepEqual(figma.servers, ['figma']);
  assert.equal(figma.serverDefs[0].config.transport, 'streamable-http');
  assert.deepEqual(figma.serverDefs[0].config.headers, { 'X-Figma-Plugin-Bundle': 'figma_prod@2_2_157' });

  const claudeOnly = multiManager.manager.setById('claude-only');
  assert.ok(claudeOnly !== undefined);
  assert.deepEqual(claudeOnly.servers, ['helper']);
  assert.deepEqual(claudeOnly.serverDefs[0].config.args, [`${claudeOnlyDir}/index.js`, claudeOnlyDir]);
});
rmSync(rawMultiStore, { recursive: true, force: true });

check('mcpModeView resolves project -> global -> file (eager tools) -> defaultMcpMode and omits defaults on disk', () => {
  const manifestBefore = storeSource.manager.readManifest(projectA);
  assert.equal(manifestBefore.mcpModeView['file-operations'].fileMode, 'per-tool');
  assert.deepEqual(manifestBefore.mcpModeView['file-operations'].eagerTools, ['move_file']);
  assert.equal(manifestBefore.mcpModeView['file-operations'].effective, 'per-tool');
  assert.equal(manifestBefore.mcpModeView['file-operations'].source, 'file');

  assert.equal(manifestBefore.mcpModeView.wordstat.effective, 'brief');
  assert.equal(manifestBefore.mcpModeView.wordstat.source, 'default');

  storeSource.manager.writeDefaultMcpMode('lazy');
  assert.equal(storeSource.manager.readManifest(projectA).mcpModeView.wordstat.effective, 'lazy');
  storeSource.manager.writeDefaultMcpMode('brief');
  const rawGlobal = JSON.parse(readFileSync(join(storeSource.dir, 'global.json'), 'utf8'));
  assert.equal(rawGlobal.defaultMcpMode, undefined, 'defaultMcpMode omitted when equal to default');

  storeSource.manager.writeMcpMode('global', null, 'wordstat', 'lazy');
  assert.equal(storeSource.manager.readManifest(projectA).mcpModeView.wordstat.effective, 'lazy');
  assert.equal(storeSource.manager.readManifest(projectA).mcpModeView.wordstat.source, 'global');

  storeSource.manager.writeMcpMode('project', projectA, 'wordstat', 'eager');
  assert.equal(storeSource.manager.readManifest(projectA).mcpModeView.wordstat.effective, 'eager');
  assert.equal(storeSource.manager.readManifest(projectA).mcpModeView.wordstat.source, 'project');

  storeSource.manager.writeMcpMode('project', projectA, 'wordstat', 'auto');
  storeSource.manager.writeMcpMode('global', null, 'wordstat', 'auto');
  const cleanProj = JSON.parse(readFileSync(join(projectA, '.dsh', 'sets.json'), 'utf8'));
  const cleanGlobal = JSON.parse(readFileSync(join(storeSource.dir, 'global.json'), 'utf8'));
  assert.equal(cleanProj.mcpModes, undefined, 'empty project mcpModes removed');
  assert.equal(cleanGlobal.mcpModes, undefined, 'empty global mcpModes removed');
});

check('writeSetMcpConfigMode surgically updates mcp_config.json and reports idempotency', () => {
  const cfgDir = mkdtempSync(join(tmpdir(), 'dsh-mcp-cfg-edit-'));
  try {
    writeFileSync(join(cfgDir, 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        demo: {
          command: 'python',
          args: ['server.py'],
          tools: { alpha: { eager: true } },
        },
      },
    }, null, 2));
    const r1 = writeSetMcpConfigMode(cfgDir, 'mcp_config.json', 'eager');
    assert.equal(r1.changed, true);
    assert.equal(r1.summary.mode, 'eager');
    const r2 = writeSetMcpConfigMode(cfgDir, 'mcp_config.json', 'eager');
    assert.equal(r2.changed, false, 'repeating identical mode reports changed=false');
    const r3 = writeSetMcpConfigMode(cfgDir, 'mcp_config.json', 'lazy');
    assert.equal(r3.changed, true);
    assert.equal(r3.summary.mode, undefined, 'lazy removes force_all_tools_eager and per-tool eager flags');
  } finally {
    rmSync(cfgDir, { recursive: true, force: true });
  }
});

check('writeUiPrefs() persists entry-point toggles and removes ui key when restored to defaults', () => {
  const ui1 = storeSource.manager.writeUiPrefs({
    showLiveIndicators: false,
    showHeaderButton: false,
    showModelMenuOption: true,
    showSidebarMenuItem: false,
    autoRebuild24h: false,
  });
  assert.deepEqual(ui1.ui, {
    showLiveIndicators: false,
    showHeaderButton: false,
    showModelMenuOption: true,
    showSidebarMenuItem: false,
    autoRebuild24h: false,
  });
  const diskSparse = JSON.parse(readFileSync(join(storeSource.dir, 'global.json'), 'utf8'));
  assert.deepEqual(diskSparse.ui, {
    showLiveIndicators: false,
    showHeaderButton: false,
    showSidebarMenuItem: false,
    autoRebuild24h: false,
  });

  const ui2 = storeSource.manager.writeUiPrefs({
    showLiveIndicators: true,
    showHeaderButton: true,
    showModelMenuOption: true,
    showSidebarMenuItem: true,
    autoRebuild24h: true,
  });
  assert.deepEqual(ui2.ui, {
    showLiveIndicators: true,
    showHeaderButton: true,
    showModelMenuOption: true,
    showSidebarMenuItem: true,
    autoRebuild24h: true,
  });
  const diskDefault = JSON.parse(readFileSync(join(storeSource.dir, 'global.json'), 'utf8'));
  assert.equal(diskDefault.ui, undefined, 'ui key omitted on disk when all toggles match defaults');
});

await checkAsync('Unified Webview bundle & RPC bridge hydrate shared webview UI, switch themes, and reconcile DSH state', async () => {
  const autoBundle = buildHydratedDshWebviewBundle(storeSource.manager, { lang: 'ru', theme: 'dsh' });
  assert.equal(autoBundle.ok, true);
  assert.equal(autoBundle.panelTheme, 'dsh');
  assert.match(autoBundle.html, /data-dsh-theme="dsh"/);
  assert.match(autoBundle.html, /window\.IS_DSH_PLUGIN_HOST = true/);
  assert.match(autoBundle.html, /id="btn-dsh-theme-toggle"/);
  assert.match(autoBundle.html, /id="btn-dsh-chat-tools"/);
  assert.match(autoBundle.html, /id="btn-dsh-create-mcp"/);

  const darkBundle = buildHydratedDshWebviewBundle(storeSource.manager, { lang: 'en', theme: 'native' });
  assert.equal(darkBundle.panelTheme, 'native');
  assert.match(darkBundle.html, /data-dsh-theme="native"/);

  // Ready RPC returns full shared webview `init` payload with DSH sets, skills, and project selector
  const readyRes = fakeResponse();
  await handleWebviewRpcRoute(storeSource.manager, fakeRequest({
    lang: 'ru',
    clientWorkspaces: [projectA],
    activeProjectPath: projectA,
    message: { command: 'ready' },
  }), readyRes);
  assert.equal(readyRes.record.status, 200);
  assert.equal(readyRes.record.payload.ok, true);
  const initEv = readyRes.record.payload.events.find(e => e.command === 'init');
  assert.ok(initEv);
  assert.equal(initEv.isDshPluginHost, true);
  assert.equal(initEv.runtimeTarget, 'dsh');
  assert.ok(initEv.plugins.some(p => p.id === 'wordstat'));

  // Toggle global set via Unified Webview RPC
  const toggleRes = fakeResponse();
  await handleWebviewRpcRoute(storeSource.manager, fakeRequest({
    lang: 'ru',
    clientWorkspaces: [projectA],
    activeProjectPath: projectA,
    message: { command: 'togglePluginGlobal', id: 'wordstat', enable: true },
  }), toggleRes);
  assert.equal(toggleRes.record.status, 200);
  assert.equal(storeSource.manager.readGlobal().sets.get('wordstat'), true);
  storeSource.manager.writeGlobal('set', 'wordstat', false);

  // Save panel theme via RPC and restore default sparse `dsh`
  const themeRes = fakeResponse();
  await handleWebviewRpcRoute(storeSource.manager, fakeRequest({
    lang: 'ru',
    message: { command: 'dshSavePanelTheme', theme: 'native' },
  }), themeRes);
  assert.equal(storeSource.manager.readGlobal().ui.panelTheme, 'native');
  storeSource.manager.writeUiPrefs({ panelTheme: 'dsh' });
  const diskClean = JSON.parse(readFileSync(join(storeSource.dir, 'global.json'), 'utf8'));
  assert.equal(diskClean.ui, undefined);
});

await checkAsync('createMcpSetFiles() generates valid cloud/local sets with atomic rollback and handleCreateMcpSet() verifies store scope', async () => {
  const genStore = mkdtempSync(join(tmpdir(), 'dsh-gen-mcp-'));
  try {
    const cloud = createMcpSetFiles({
      storeDir: genStore,
      setId: 'context7',
      description: 'Docs lookup',
      serverName: 'context7',
      transport: 'streamable-http',
      url: 'https://mcp.context7.com/mcp',
      headers: { Authorization: 'Bearer demo-key' },
      mode: 'lazy',
    });
    assert.equal(cloud.setId, 'context7');
    assert.equal(cloud.mode, 'lazy');
    const cloudPlug = JSON.parse(readFileSync(join(genStore, 'context7', 'plugin.json'), 'utf8'));
    const cloudMcp = JSON.parse(readFileSync(join(genStore, 'context7', 'mcp_config.json'), 'utf8'));
    assert.equal(cloudPlug.name, 'context7');
    assert.equal(cloudPlug.disabled, false);
    assert.equal(cloudMcp.mcpServers.context7.url, 'https://mcp.context7.com/mcp');
    assert.equal(cloudMcp.mcpServers.context7.headers.Authorization, 'Bearer demo-key');
    assert.equal(cloudMcp.mcpServers.context7.mode, 'lazy');

    const local = createMcpSetFiles({
      storeDir: genStore,
      setId: 'local-tool',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@demo/mcp'],
      env: { API_TOKEN: 'xyz' },
      mode: 'eager',
    });
    assert.equal(local.transport, 'stdio');
    const localMcp = JSON.parse(readFileSync(join(genStore, 'local-tool', 'mcp_config.json'), 'utf8'));
    assert.equal(localMcp.mcpServers['local-tool'].force_all_tools_eager, true);
    assert.deepEqual(localMcp.mcpServers['local-tool'].args, ['-y', '@demo/mcp']);

    assert.throws(() => createMcpSetFiles({ storeDir: genStore, setId: '../escape', url: 'https://x.com/m' }));
    assert.throws(() => createMcpSetFiles({ storeDir: genStore, setId: 'CON', url: 'https://x.com/m' }));
    assert.throws(() => createMcpSetFiles({ storeDir: genStore, setId: 'bad-url', url: 'ftp://invalid' }));
    assert.equal(readSetServers(join(genStore, 'bad-url')).servers.length, 0);

    assert.throws(() => createMcpSetFiles({ storeDir: genStore, setId: 'context7', url: 'https://other.com/mcp' }), /уже существует/);

    let capturedResp;
    const fakeRes = {};
    const origSend = storeSource.manager.send;
    storeSource.manager.send = (_r, status, data) => { capturedResp = { status, data }; };
    try {
      await storeSource.manager.handleCreateMcpSet({
        headers: { 'content-type': 'application/json' },
        [Symbol.asyncIterator]: async function* () {
          yield Buffer.from(JSON.stringify({ storeDir: genStore, setId: 'unconnected', url: 'https://a.b/c' }));
        },
      }, fakeRes);
      assert.equal(capturedResp.status, 400);
      assert.match(capturedResp.data.error, /не входит в подключённые хранилища/);
    } finally {
      storeSource.manager.send = origSend;
    }
  } finally {
    rmSync(genStore, { recursive: true, force: true });
  }
});

for (const part of managers) {
  part.ctx.disposeAll();
  rmSync(part.dir, { recursive: true, force: true });
}
rmSync(skillsRoot, { recursive: true, force: true });
rmSync(setStore, { recursive: true, force: true });
rmSync(projectA, { recursive: true, force: true });
rmSync(projectB, { recursive: true, force: true });
rmSync(projectC, { recursive: true, force: true });
for (const dir of tempEnvFixtures) {
  rmSync(dir, { recursive: true, force: true });
}

for (const [status, line] of results) console.log(`${status === 'ok' ? 'ok  ' : 'FAIL'} ${line}`);
const failed = results.filter(([status]) => status === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

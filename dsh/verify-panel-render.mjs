/**
 * Auto-build and render `@maximxr/dsh-project-sets` Web panel in Node, verifying
 * Unified Webview host container, Classic cards, strips, pills, switches, toast layer,
 * unknown-set warnings, theme/view settings, and CSS tokens.
 *
 * Imports `client.js` from `os.tmpdir()` (0 `.probe.mjs` files in the plugin folder).
 *
 * Run: node dsh/verify-panel-render.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from './build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
build();

const projectPath = 'E:\\User\\Documents\\deepseek-harness\\default-workspace';

const view = (project, global, effective, extra = {}) => ({
  project,
  global,
  fallback: true,
  baseSource: 'kind',
  globalOn: global === undefined ? true : global,
  defaultOn: global === undefined ? true : global,
  effective,
  ...extra,
});

const snapshot = {
  ok: true,
  projects: [{
    path: projectPath,
    rawPaths: [projectPath],
    sessionIds: ['s1'],
    title: 'default-workspace',
    manifestPath: join(projectPath, '.dsh', 'sets.json'),
    exists: true,
    skills: ['github'],
    setView: {
      biz: { project: true, global: undefined, fallback: true, baseSource: 'folder', globalOn: true, defaultOn: true, effective: true },
      wordstat: { project: undefined, global: undefined, fallback: false, baseSource: 'kind', globalOn: false, defaultOn: false, effective: false },
      'blocked-set': { project: true, global: undefined, fallback: false, baseSource: 'kind', globalOn: false, defaultOn: false, effective: true },
      'self-disabled': {
        project: undefined, global: undefined, fallback: false, baseSource: 'file',
        fileDisabled: true, globalOn: false, defaultOn: false, effective: false,
      },
    },
    skillView: {
      github: view(undefined, undefined, true),
      'publish-open-vsx': view(true, false, true),
      'test-skill-disabled': view(false, undefined, false),
      'half-closed': view(undefined, undefined, true),
      'dead-file': view(undefined, undefined, true),
      'dead-but-off': view(false, undefined, false),
    },
    unknown: ['ghost-set'],
    unknownSkills: [],
  }],
  skills: [
    { name: 'github', root: 'E:\\AI\\skills', file: 'E:\\AI\\skills\\github\\SKILL.md',
      description: 'Сохранить изменения и залить код', modelInvocable: true, userInvocable: true },
    { name: 'publish-open-vsx', root: 'E:\\AI\\skills', file: 'E:\\AI\\skills\\publish_open_vsx\\SKILL.md',
      description: 'Сборка и публикация расширений VS Code', modelInvocable: true, userInvocable: true },
    { name: 'test-skill-disabled', root: 'E:\\AI\\skills', file: 'E:\\AI\\skills\\test_skill_disabled\\SKILL.md',
      description: 'Тестовый навык для модели', modelInvocable: false, userInvocable: true,
      note: 'виден только для ручного вызова (disable-model-invocation)' },
    { name: 'broken-name', root: 'E:\\AI\\skills', file: 'E:\\AI\\skills\\broken\\SKILL.md',
      description: '', modelInvocable: true, userInvocable: true, problem: 'имя «broken_name» не подходит' },
    { name: 'half-closed', root: 'E:\\AI\\skills', file: 'E:\\AI\\skills\\half_closed\\SKILL.md',
      description: 'Только для ручного вызова', modelInvocable: false, userInvocable: true,
      note: 'виден только для ручного вызова (disable-model-invocation)' },
    { name: 'dead-file', root: 'E:\\AI\\skills', file: 'E:\\AI\\skills\\dead_file\\SKILL.md',
      description: 'Закрыт для всех', modelInvocable: false, userInvocable: false,
      note: 'скрыт и от модели (disable-model-invocation), и из ручного вызова (user-invocable: false)' },
    { name: 'dead-but-off', root: 'E:\\AI\\skills', file: 'E:\\AI\\skills\\dead_but_off\\SKILL.md',
      description: 'Закрыт для всех и выключен в проекте', modelInvocable: false, userInvocable: false },
  ],
  sets: [
    { id: 'biz', title: 'biz', description: 'Бизнес-набор', path: 'E:\\AI\\plugins\\biz', store: 'E:\\AI\\plugins',
      rules: 1, skills: 2, skillsTotal: 2, skillProblems: [], skillNotes: [], servers: [], problems: [],
      mutedSkills: 1, halfSkills: 1 },
    { id: 'wordstat', title: 'wordstat', description: 'Вордстат', path: 'E:\\AI\\plugins\\wordstat', store: 'E:\\AI\\plugins',
      rules: 0, skills: 0, skillsTotal: 1, skillProblems: [], skillNotes: ['один навык отброшен'], servers: [], problems: [],
      mutedSkills: 0, halfSkills: 0 },
    { id: 'blocked-set', title: 'blocked-set', description: 'Набор с ошибкой', path: 'E:\\AI\\plugins\\blocked', store: 'E:\\AI\\plugins',
      rules: 0, skills: 0, skillsTotal: 0, skillProblems: [], skillNotes: [], servers: [], problems: ['mcp_config.json: не JSON'],
      mutedSkills: 0, halfSkills: 0 },
    { id: 'self-disabled', title: 'self-disabled', description: 'Сам себя выключил', path: 'E:\\AI\\plugins-external\\science', store: 'E:\\AI\\plugins-external',
      rules: 0, skills: 0, skillsTotal: 0, skillProblems: [], skillNotes: [], servers: [], problems: [],
      mutedSkills: 0, halfSkills: 0, selfDisabled: true },
  ],
  sources: [
    { path: 'E:\\AI\\skills', kind: 'skills', effectiveNewStatus: true },
    { path: 'E:\\AI\\plugins', kind: 'store', newStatus: true, effectiveNewStatus: true },
    { path: 'E:\\AI\\plugins-external', kind: 'store', newStatus: false, effectiveNewStatus: false },
  ],
  sourcesPath: 'C:\\Users\\sss77\\.dsh\\profiles\\web\\project-sets\\sources.json',
  stateSource: 'ctx.baseUrl',
  global: { path: 'C:\\Users\\sss77\\.dsh\\profiles\\web\\project-sets\\global.json', error: 'global.json: тест ошибки' },
  live: [{ sessionId: 's1', project: projectPath, skills: [], bareSkills: ['github'], bareErrors: [], sets: [] }],
};

let captured;
globalThis.window = { __ModuleLoader__: { load: entry => { captured = entry; } } };
const clientSource = readFileSync(join(here, 'client.js'), 'utf8');
const tmpDir = mkdtempSync(join(tmpdir(), 'psx-panel-probe-'));
try {
  const probeFile = join(tmpDir, 'client.mjs');
  writeFileSync(probeFile, clientSource, 'utf8');
  await import(pathToFileURL(probeFile).href);
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
assert.ok(captured !== undefined, 'the bundle must register itself on window.__ModuleLoader__');
assert.equal(captured.id, '@maximxr/dsh-project-sets');

let stateIndex = 0;
let refIndex = 0;
let overrideUseState = null;
let overrideUseMemo = null;
let overrideUseEffect = null;
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: initial => (overrideUseState ? overrideUseState(initial) : [stateIndex++ === 0 ? snapshot : initial, () => {}]),
  useCallback: fn => fn,
  useEffect: (fn, deps) => (overrideUseEffect ? overrideUseEffect(fn, deps) : undefined),
  useMemo: fn => (overrideUseMemo ? overrideUseMemo(fn) : fn()),
  useRef: () => ({ current: refIndex++ === 0 ? projectPath : '' }),
  memo: fn => fn,
  Component: class { constructor(props) { this.props = props; } },
};

const module = captured.factory(specifier => {
  if (specifier === 'react') return React;
  throw new Error(`unexpected require: ${specifier}`);
});
assert.equal(typeof module.apply, 'function');

let renderMain;
let sidebarDecl;
const registeredSlots = new Map();
const ctx = {
  get: name => {
    if (name === 'sessions') {
      return {
        list: {
          getSnapshot: () => ({
            byId: {
              'session-demo-123': {
                id: 'session-demo-123',
                title: 'Тестовый чат проекта',
                retainedBy: { mainView: 1 },
              },
            },
          }),
        },
      };
    }
    if (name === 'workspaces') {
      return {
        list: {
          getSnapshot: () => ({
            items: [{ path: projectPath, sessionIds: ['session-demo-123'] }],
          }),
        },
      };
    }
    return undefined;
  },
  slots: {
    inject: (_name, callback) => {
      const res = callback();
      if (res && typeof res.next === 'function') {
        while (!res.next().done) {}
      }
    },
    register: (declaration, renderFn) => {
      if (declaration.name === 'main') renderMain = renderFn;
      if (declaration.name === 'sidebar.panellist') sidebarDecl = declaration;
      const key = declaration.id ? `${declaration.name}:${declaration.id}` : `${declaration.name}:${declaration.key ?? ''}`;
      registeredSlots.set(key, { declaration, renderFn });
      return () => {};
    },
  },
};
module.apply(ctx);
assert.equal(typeof renderMain, 'function');
assert.equal(typeof sidebarDecl?.label, 'function', 'sidebar label must be a reactive function');

function render(node) {
  if (node === null || node === undefined || node === false || node === true) return [];
  if (Array.isArray(node)) return node.flatMap(render);
  if (typeof node === 'string' || typeof node === 'number') return [{ text: String(node) }];
  const { type, props, children } = node;
  if (typeof type === 'function') {
    const full = { ...props, children };
    if (typeof type.prototype?.render === 'function') return render(new type(full).render());
    return render(type(full));
  }
  if (typeof type === 'string') {
    return [{ tag: type, props: props ?? {}, children: (children ?? []).flatMap(render) }];
  }
  return (children ?? []).flatMap(render);
}

const tree = render(renderMain({ ctx }));

const nodes = [];
(function walk(list) {
  for (const node of list) {
    nodes.push(node);
    if (node.children) walk(node.children);
  }
})(tree);

const hasClass = (node, name) => typeof node.props?.className === 'string'
  && node.props.className.split(/\s+/).includes(name);
const textOf = node => (node.text !== undefined ? node.text : (node.children ?? []).map(textOf).join(''));
const cards = nodes.filter(node => hasClass(node, 'psx-item'));
const cardFor = name => cards.find(card => textOf(card).includes(`/${name}`) || textOf(card).includes(name));
const inCard = (card, className) => (function find(list) {
  for (const node of list) {
    if (typeof node.props?.className === 'string' && node.props.className.includes(className)) return node;
    if (node.children) { const hit = find(node.children); if (hit) return hit; }
  }
  return undefined;
})(card.children);
const pillOf = card => inCard(card, 'psx-pill');

const results = [];
const toneOf = card => (card.props.className.match(/psx-item-tone-(\w+)/) ?? [])[1];
const reachOf = card => {
  const node = inCard(card, 'psx-reach');
  return { text: textOf(node).trim(), tone: (node?.props?.className?.match(/psx-reach-(\w+)/) ?? [])[1] };
};

const check = async (label, run) => {
  try {
    await run();
    results.push(['ok', label]);
  } catch (error) {
    results.push(['FAIL', `${label}: ${error?.message || String(error)}`]);
  }
};

await check('every item renders as its own card', () => {
  assert.equal(cards.length, 11);
});

await check('a skill that is on shows the green strip', () => {
  const card = cardFor('github');
  assert.equal(toneOf(card), 'on');
  assert.equal(pillOf(card).children.map(child => child.text).join(''), 'Включён (по умолчанию)');
  assert.equal(reachOf(card).text, 'итог: модель + /');
  assert.equal(reachOf(card).tone, 'idle');
});

await check('one file mark left open is yellow, and the chip names the channel left', () => {
  const card = cardFor('half-closed');
  assert.equal(toneOf(card), 'warn');
  assert.equal(reachOf(card).text, 'итог: только /');
  assert.equal(reachOf(card).tone, 'warn');
});

await check('both marks shut the card to text only, without contradictory duplicate note', () => {
  const card = cardFor('dead-file');
  assert.equal(toneOf(card), undefined);
  assert.equal(reachOf(card).text, 'итог: никому');
  assert.equal(reachOf(card).tone, 'off');
  assert.match(textOf(card), /Файл закрыт для всех/);
  assert.doesNotMatch(textOf(card), /виден только для ручного вызова/);
});

await check('a shut file on a switched-off item keeps the red chip but no strip', () => {
  const card = cardFor('dead-but-off');
  assert.equal(toneOf(card), undefined);
  assert.match(card.props.className, /psx-off/);
  assert.equal(reachOf(card).text, 'итог: никому');
});

await check('the /name chip is struck through when the file closes that channel', () => {
  const card = cardFor('dead-file');
  const slash = inCard(card, 'psx-slash');
  assert.match(slash.props.className, /psx-slash-off/);
});

await check('the global switch is on with no record anywhere, and the strip is green', () => {
  const card = cardFor('github');
  const input = (function findSwitch(list) {
    for (const node of list) {
      if (node.tag === 'input' && node.props.type === 'checkbox') return node;
      if (node.children) { const hit = findSwitch(node.children); if (hit) return hit; }
    }
    return undefined;
  })(card.children);
  assert.equal(input.props.checked, true);
  assert.equal(input.props.role, 'switch');
});

await check('a project answer overrides the global level, and the pill says so', () => {
  const card = cardFor('publish-open-vsx');
  assert.equal(toneOf(card), 'on');
  assert.equal(pillOf(card).children.map(child => child.text).join(''), 'Вкл (проект)');
});

await check('a skill forced off in the project loses the strip and says «Выкл (проект)»', () => {
  const card = cardFor('test-skill-disabled');
  assert.equal(toneOf(card), undefined);
  assert.equal(pillOf(card).children.map(child => child.text).join(''), 'Выкл (проект)');
});

await check('the file marks follow the frontmatter', () => {
  const card = cardFor('test-skill-disabled');
  const inputs = [];
  (function collect(list) {
    for (const node of list) {
      if (node.tag === 'input' && node.props.type === 'checkbox') inputs.push(node);
      if (node.children) collect(node.children);
    }
  })(card.children);
  assert.equal(inputs.length, 3);
  assert.equal(inputs[0].props.checked, true);
  assert.equal(inputs[1].props.checked, false);
  assert.equal(inputs[2].props.checked, true);
});

await check('a skill that cannot load is called out, without a strip', () => {
  const card = cardFor('broken-name');
  assert.equal(toneOf(card), undefined);
  assert.equal(pillOf(card).children.map(child => child.text).join(''), 'Не загрузится');
});

await check('a set keeps its own default: off, no strip, switch empty', () => {
  const off = cards.find(card => textOf(card).includes('wordstat'));
  assert.equal(toneOf(off), undefined);
  assert.equal(inCard(off, 'psx-seg').children.length, 2);
});

await check('a set forced on in the project turns green, and reports its muted skills', () => {
  const on = cards.find(card => textOf(card).includes('biz'));
  assert.equal(toneOf(on), 'on');
  assert.equal(pillOf(on).children.map(child => child.text).join(''), 'Вкл (проект)');
  assert.match(textOf(on), /закрыто для всех: 1/);
});

await check('a set that is on but broken gets no strip, only its error line', () => {
  const card = cards.find(item => textOf(item).includes('blocked-set'));
  assert.equal(toneOf(card), undefined);
  assert.match(textOf(card), /не JSON/);
});

await check('both controls are labelled: «глобально» and «Проект:»', () => {
  assert.match(textOf(cardFor('github')), /глобально/);
  assert.match(textOf(cardFor('github')), /Проект:/);
  assert.match(textOf(cardFor('github')), /По умолч\./);
});

await check('every connected folder carries the switch for what it will discover', () => {
  const switches = nodes.filter(node => hasClass(node, 'psx-switch'));
  const folders = switches.filter(node => textOf(node).includes('новые:'));
  assert.equal(folders.length, 3);
  assert.deepEqual(folders.map(textOf), ['новые: включать', 'новые: включать', 'новые: выключать']);
});

await check('the folder switch wording follows its own state', () => {
  snapshot.sources[2].newStatus = true;
  stateIndex = 0;
  refIndex = 0;
  const fresh = render(renderMain({ ctx }));
  const all = (function walk(list) {
    return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
  })(fresh);
  const labels = all.filter(node => hasClass(node, 'psx-switch'))
    .map(textOf).filter(text => text.includes('новые:'));
  assert.deepEqual(labels, ['новые: включать', 'новые: включать', 'новые: включать']);
  snapshot.sources[2].newStatus = false;
});

await check('a set that disables itself in plugin.json is named as such', () => {
  const card = cards.find(item => textOf(item).includes('self-disabled'));
  assert.equal(pillOf(card).children.map(child => child.text).join(''), 'Отключён (файлом)');
});

await check('the head keeps controls beside the title and tabs carry role="tab"', () => {
  const row = nodes.find(node => hasClass(node, 'psx-head-row'));
  const main = nodes.find(node => hasClass(node, 'psx-head-main'));
  const actions = nodes.find(node => hasClass(node, 'psx-head-actions'));
  assert.ok(row && main && actions);
  const tabs = nodes.filter(node => hasClass(node, 'psx-tab'));
  assert.equal(tabs.length, 5);
  assert.equal(tabs[0].props.role, 'tab');
  assert.equal(tabs[0].props['aria-selected'], true);
  assert.match(textOf(tabs[4]), /Инструменты чата/);
});

await check('MCP sets render mode controls (глобально, Проект: Lazy/Кратко/Полный, 💾 В файл, итог)', () => {
  snapshot.sets[1].servers = ['wordstat'];
  snapshot.sets[1].mcpConfigFile = 'mcp_config.json';
  snapshot.projects[0].mcpModeView = {
    wordstat: {
      project: undefined,
      global: undefined,
      fileMode: undefined,
      eagerTools: [],
      defaultMode: 'brief',
      globalEffective: 'brief',
      effective: 'brief',
      source: 'default',
    },
  };
  snapshot.live[0].pendingChangesCount = 2;
  snapshot.live[0].pendingReasons = ['mcp__wordstat__get_volume: горячий Eager'];
  stateIndex = 0;
  refIndex = 0;
  const fresh = render(renderMain({ ctx }));
  const all = (function walk(list) {
    return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
  })(fresh);
  const wsCard = all.filter(node => hasClass(node, 'psx-item')).find(card => textOf(card).includes('wordstat'));
  const wsText = textOf(wsCard);
  assert.match(wsText, /Контекст MCP:/);
  assert.match(wsText, /💾 В файл/);
  assert.match(wsText, /итог: Кратко \(визитка\) \(умолч\.\)/);
  const fullPanelText = fresh.map(textOf).join(' ');
  assert.match(fullPanelText, /Пересобрать кэш ⚠️/);
  snapshot.sets[1].servers = [];
  snapshot.live[0].pendingChangesCount = 0;
});

await check('CSS uses pure theme tokens (zero rgba(), border-l2 cards, .psx-root > .psx-content, .psx-unified-host)', () => {
  const codeOnly = clientSource.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/rgba\s*\(/.test(codeOnly), 'zero hardcoded rgba() in client.js');
  assert.match(codeOnly, /\.psx-root > \.psx-content\s*\{/);
  assert.match(codeOnly, /\.psx-unified-host\s*\{/);
  assert.ok(!codeOnly.includes('.psx-root > div'), '.psx-root > div must not stretch .psx-toast-layer');
  assert.ok(!codeOnly.includes('optgroup'), 'dead optgroup rule removed');
});

await check('UnifiedWebviewPanel renders normal-flow .psx-unified-host iframe shell when mounted', () => {
  try {
    let emptyStrCalls = 0;
    overrideUseState = init => {
      if (init === '') {
        emptyStrCalls += 1;
        return [emptyStrCalls === 1 ? '<!DOCTYPE html><html><body>Unified UI</body></html>' : '', () => {}];
      }
      return [init, () => {}];
    };
    const unifiedTree = render(renderMain({ ctx, forceUnified: true }));
    const unifiedAll = (function walk(list) {
      return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
    })(unifiedTree);
    const hostNode = unifiedAll.find(n => hasClass(n, 'psx-unified-host'));
    const iframeNode = unifiedAll.find(n => n.tag === 'iframe' && hasClass(n, 'psx-unified-iframe'));
    assert.ok(hostNode, 'normal-flow .psx-unified-host container rendered');
    assert.ok(iframeNode, 'sandboxed srcDoc iframe rendered inside .psx-unified-host');
    assert.match(iframeNode.props.srcDoc, /Unified UI/);
  } finally {
    overrideUseState = null;
  }
});

await check('global.error and project.unknown warnings are surfaced in UI instead of swallowed', () => {
  const fullText = tree.map(textOf).join(' ');
  assert.match(fullText, /global\.json: тест ошибки/);
  assert.match(fullText, /ghost-set/);
});

await check('an enabled set whose shared MCP server is in error/reconnecting state loses the green strip', () => {
  snapshot.live[0].sets = [{
    id: 'biz',
    errors: [],
    mcp: [{ name: 'biz-mcp', status: 'reconnecting', error: 'spawn python ENOENT' }],
  }];
  stateIndex = 0;
  refIndex = 0;
  const fresh = render(renderMain({ ctx }));
  const all = (function walk(list) {
    return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
  })(fresh);
  const bizCard = all.filter(node => hasClass(node, 'psx-item')).find(card => textOf(card).includes('biz'));
  assert.equal(toneOf(bizCard), undefined);
  assert.match(textOf(bizCard), /MCP biz-mcp: spawn python ENOENT/);
  snapshot.live[0].sets = [];
});

await check('lazy ChatToolsModal renders null when closed; header/model/settings entry points open modal with real chat title', () => {
  const modalEntry = registeredSlots.get('shell.overlay:project-sets-chat-tools-modal');
  const headerEntry = registeredSlots.get('conversation.session.header.utilities:project-sets-tools-header');
  const modelOptEntry = registeredSlots.get('conversation.input.model.options:project-sets-tools-model-opt');
  const settingsEntry = registeredSlots.get('plugins.bundle.config:@maximxr/dsh-project-sets');
  assert.ok(modalEntry && headerEntry && modelOptEntry && settingsEntry);

  stateIndex = 10;
  refIndex = 0;
  assert.deepEqual(render(modalEntry.renderFn()), []);

  stateIndex = 10;
  const modelMenuTree = render(modelOptEntry.renderFn({ sessionId: 'session-demo-123' }));
  assert.match(modelMenuTree.map(textOf).join(' '), /Инструменты и MCP чата/);

  stateIndex = 10;
  const hdrNodes = render(headerEntry.renderFn({ sessionId: 'session-demo-123' }));
  const hdrBtn = hdrNodes.find(n => n.tag === 'button');
  assert.ok(hdrBtn);
  hdrBtn.props.onClick();

  stateIndex = 10;
  refIndex = 0;
  const openModalTree = render(modalEntry.renderFn());
  const modalText = openModalTree.map(textOf).join(' ');
  assert.match(modalText, /Инструменты и MCP чата/);
  assert.match(modalText, /Тестовый чат проекта/);
  assert.match(modalText, /Плагины проекта ↗/);

  const allModalNodes = (function walk(list) {
    return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
  })(openModalTree);
  const closeBtn = allModalNodes.find(n => n.tag === 'button' && n.props['aria-label'] === 'Закрыть');
  assert.ok(closeBtn);
  closeBtn.props.onClick();
  stateIndex = 10;
  assert.deepEqual(render(modalEntry.renderFn()), []);

  stateIndex = 10;
  const settingsTree = render(settingsEntry.renderFn({}));
  const settingsText = settingsTree.map(textOf).join(' ');
  assert.match(settingsText, /Живая индикация статуса MCP в чате/);
  assert.match(settingsText, /Кнопка в верхней шапке чата/);
  assert.match(settingsText, /Пункт в меню выбора модели/);
  assert.match(settingsText, /Пункт в контекстном меню чата/);
  assert.match(settingsText, /Авто-пересборка кэша после 24ч простоя агента/);
  assert.match(settingsText, /Тема оформления панели/);
  assert.match(settingsText, /Режим интерфейса панели/);
});

await check('official MCP icon (viewBox 0 0 24 24 fill from zonalogo), z-index 2000/3000 layers, distinct chat vs project header, separate group cards & zone divider', () => {
  const codeOnly = clientSource.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(codeOnly.includes("viewBox: '0 0 24 24'") && codeOnly.includes("fill: 'currentColor'"), 'official Model Context Protocol SVG fill icon present');
  assert.ok(codeOnly.includes('M15.688,2.343C14.69,1.371'), 'exact Model Context Protocol path from zonalogo SVG present');
  assert.ok(codeOnly.includes('z-index:2000;') && codeOnly.includes('z-index:3000;'), 'modal uses z-index 2000 and toasts use z-index 3000');
  assert.ok(!codeOnly.includes('99998') && !codeOnly.includes('100010'), 'no z-index escalation');
  assert.ok(codeOnly.includes('psx-modal-chat-title') && codeOnly.includes('psx-modal-project-line'));
  assert.ok(codeOnly.includes('psx-group-card') && codeOnly.includes('psx-zone-divider'));

  const modalEntry = registeredSlots.get('shell.overlay:project-sets-chat-tools-modal');
  const headerEntry = registeredSlots.get('conversation.session.header.utilities:project-sets-tools-header');
  stateIndex = 10;
  const hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-demo-123' })).find(n => n.tag === 'button');
  hdrBtn.props.onClick();

  const fakeReport = {
    sessionId: 'session-demo-123',
    sessionTitle: 'Тестовый чат проекта',
    project: projectPath,
    hasLiveSession: true,
    cacheLocked: true,
    pendingChangesCount: 0,
    pendingReasons: [],
    deferredServers: [],
    summary: {
      requestTools: { totalCount: 3, builtinCount: 1, mcpCount: 2, bytes: 300, tokens: 80, builtinBytes: 100, builtinTokens: 25, mcpBytes: 200, mcpTokens: 55 },
      tailCatalog: { toolCount: 1, bytes: 60, tokens: 16, renderedText: '<system-reminder>...</system-reminder>' },
      systemPrompt: { sectionCount: 0, bytes: 0, tokens: 0 },
      savedTokensEstimate: 100,
    },
    items: [
      { name: 'read', origin: 'builtin', mode: 'builtin', placement: 'request.tools', sourceLabel: 'Штатный DSH', tokens: 25, bytes: 100, preview: '{}' },
      { name: 'mcp__wordstat__get_volume', origin: 'project-set', mode: 'brief', placement: 'tail', sourceLabel: 'Набор: wordstat', tokens: 16, bytes: 60, preview: 'get_volume' },
      { name: 'mcp__file-operations__move_file', origin: 'project-set', mode: 'eager', placement: 'request.tools', sourceLabel: 'Набор: file-operations', tokens: 35, bytes: 130, preview: '{}' },
      { name: 'call_mcp_tool', origin: 'router', mode: 'dispatcher', placement: 'request.tools', sourceLabel: 'Диспетчер Lazy MCP', tokens: 20, bytes: 70, preview: '{}' },
    ],
  };
  try {
    overrideUseState = init => {
      if (init === undefined) return [fakeReport, () => {}];
      return [init, () => {}];
    };
    overrideUseMemo = fn => fn();
    const modalTree = render(modalEntry.renderFn());
    const modalAll = (function walk(list) {
      return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
    })(modalTree);

    const chatTitleNode = modalAll.find(n => hasClass(n, 'psx-modal-chat-title'));
    const projectLineNode = modalAll.find(n => hasClass(n, 'psx-modal-project-line'));
    assert.ok(chatTitleNode && projectLineNode);
    assert.match(textOf(chatTitleNode), /Тестовый чат проекта/);
    assert.match(textOf(projectLineNode), /Проект:/);

    const groupCards = modalAll.filter(n => hasClass(n, 'psx-group-card'));
    assert.equal(groupCards.length, 3, 'each semantic group renders in its own separate card');
    const zoneDividers = modalAll.filter(n => hasClass(n, 'psx-zone-divider')).map(textOf);
    assert.equal(zoneDividers.length, 1);
    assert.match(zoneDividers[0], /Ниже — встроенные инструменты DSH/);

    const groupHeaders = modalAll.filter(n => hasClass(n, 'psx-group-head')).map(textOf);
    assert.equal(groupHeaders.length, 3);
    assert.match(groupHeaders[0], /MCP — Напрямую в request\.tools/);
    assert.match(groupHeaders[1], /MCP — Через диспетчер call_mcp_tool/);
    assert.match(groupHeaders[2], /Штатные инструменты DSH/);

    const toolNamesInDom = modalAll.filter(n => hasClass(n, 'psx-tool-name')).map(textOf);
    assert.deepEqual(toolNamesInDom, [
      'mcp__file-operations__move_file',
      'call_mcp_tool',
      'mcp__wordstat__get_volume',
      'read',
    ]);

    const rebuildBtnZero = modalAll.find(n => n.tag === 'button' && hasClass(n, 'psx-btn-rebuild'));
    assert.ok(rebuildBtnZero);
    assert.equal(rebuildBtnZero.props.disabled, true, 'Пересобрать кэш button disabled when pendingChangesCount === 0');

    const modelOptEntry = registeredSlots.get('conversation.input.model.options:project-sets-tools-model-opt');
    assert.ok(modelOptEntry.declaration.order < -100, 'slot order precedes dsh-subagent-policy-backfill (-100)');
    assert.ok(codeOnly.includes('.psx-model-top { order:-20;'), 'CSS flex order precedes dsh-subagent-policy-backfill (-10)');

    const backdrop = modalAll.find(n => hasClass(n, 'psx-modal-backdrop'));
    backdrop.props.onPointerDown({ target: {}, currentTarget: backdrop });
    backdrop.props.onClick({ target: backdrop, currentTarget: backdrop });
    assert.equal(render(modalEntry.renderFn()).length > 0, true, 'backdrop release without backdrop pointerDown must NOT close');

    backdrop.props.onPointerDown({ target: backdrop, currentTarget: backdrop });
    backdrop.props.onClick({ target: backdrop, currentTarget: backdrop });
    assert.deepEqual(render(modalEntry.renderFn()), [], 'pointerDown + click on backdrop closes modal');
  } finally {
    overrideUseState = null;
    overrideUseMemo = null;
  }
});

await check('pendingChangesCount > 0 enables Rebuild button and legacy-deferred tools render in dedicated group', () => {
  const modalEntry = registeredSlots.get('shell.overlay:project-sets-chat-tools-modal');
  const headerEntry = registeredSlots.get('conversation.session.header.utilities:project-sets-tools-header');
  stateIndex = 10;
  const hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-demo-123' })).find(n => n.tag === 'button');
  hdrBtn.props.onClick();

  const legacyReport = {
    sessionId: 'session-demo-123',
    sessionTitle: 'Старый чат без call_mcp_tool',
    project: projectPath,
    hasLiveSession: true,
    cacheLocked: true,
    hasCallMcpTool: false,
    pendingChangesCount: 1,
    pendingReasons: ['Диспетчер call_mcp_tool и 1 MCP-инстр. отложены до /compact'],
    deferredServers: [],
    summary: {
      requestTools: { totalCount: 1, builtinCount: 1, mcpCount: 0, bytes: 100, tokens: 25, builtinBytes: 100, builtinTokens: 25, mcpBytes: 0, mcpTokens: 0 },
      tailCatalog: { toolCount: 0, bytes: 0, tokens: 0, renderedText: '' },
      systemPrompt: { sectionCount: 0, bytes: 0, tokens: 0 },
      savedTokensEstimate: 0,
    },
    items: [
      { name: 'read', origin: 'builtin', mode: 'builtin', placement: 'request.tools', sourceLabel: 'Штатный DSH', tokens: 25, bytes: 100, preview: '{}' },
      { name: 'mcp__wordstat__get_volume', origin: 'project-set', mode: 'legacy-deferred', placement: 'deferred', sourceLabel: 'Набор: wordstat', tokens: 16, bytes: 60, preview: 'get_volume' },
    ],
  };

  try {
    overrideUseState = init => (init === undefined ? [legacyReport, () => {}] : [init, () => {}]);
    overrideUseMemo = fn => fn();
    const modalTree = render(modalEntry.renderFn());
    const modalAll = (function walk(list) {
      return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
    })(modalTree);

    const rebuildBtnActive = modalAll.find(n => n.tag === 'button' && hasClass(n, 'psx-btn-rebuild'));
    assert.ok(rebuildBtnActive);
    assert.equal(rebuildBtnActive.props.disabled, false, 'Пересобрать кэш button enabled when pendingChangesCount > 0');

    const groupHeaders = modalAll.filter(n => hasClass(n, 'psx-group-head')).map(textOf);
    assert.match(groupHeaders[0], /MCP — Отложены до \/compact/);
    assert.match(groupHeaders[1], /Штатные инструменты DSH/);

    modalAll.find(n => n.tag === 'button' && n.props['aria-label'] === 'Закрыть').props.onClick();
  } finally {
    overrideUseState = null;
    overrideUseMemo = null;
  }
});

await check('CreateMcpModal returns null when closed and renders Cloud/Stdio + JSON quick-paste generator when open', () => {
  const codeOnly = clientSource.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(codeOnly.includes('+ Добавить MCP'), '+ Добавить MCP button present in panel');
  assert.ok(codeOnly.includes('psx-btn-create-mcp'), 'CreateMcpModal styles present');

  const btnAddMcp = nodes.find(n => n.tag === 'button' && textOf(n).includes('+ Добавить MCP'));
  assert.ok(btnAddMcp, '+ Добавить MCP button rendered in Sets header');

  try {
    let idx = 0;
    overrideUseState = init => {
      if (idx++ === 0) return [snapshot, () => {}];
      if (init === false) return [true, () => {}];
      if (init === 'streamable-http') return ['streamable-http', () => {}];
      return [init, () => {}];
    };
    overrideUseMemo = fn => fn();
    const openPanelTree = render(renderMain({ ctx }));
    const openAll = (function walk(list) {
      return list.flatMap(node => (node.children ? [node, ...walk(node.children)] : [node]));
    })(openPanelTree);
    const modalText = openAll.map(textOf).join(' ');
    assert.match(modalText, /Подключить новый MCP/);
    assert.match(modalText, /Облачный \(HTTP \/ SSE URL\)/);
    assert.match(modalText, /Локальный \(Stdio команда\)/);
    assert.match(modalText, /Создаю…/);

    idx = 0;
    let boolSeq = 0;
    overrideUseState = init => {
      if (idx++ === 0) return [snapshot, () => {}];
      if (init === false) {
        boolSeq += 1;
        return [boolSeq === 1, () => {}];
      }
      if (init === 'streamable-http') return ['streamable-http', () => {}];
      return [init, () => {}];
    };
    const cleanTree = render(renderMain({ ctx }));
    const cleanText = cleanTree.map(textOf).join(' ');
    assert.match(cleanText, /Создать и подключить/);
  } finally {
    overrideUseState = null;
    overrideUseMemo = null;
  }
});

await check('live entry-point indicators render 3 states (ok neutral/green, pending blue, error red) and stop fetching when disabled', async () => {
  const codeOnly = clientSource.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(codeOnly.includes('.psx-header-btn-pending { color:var(--dsw-alias-state-business-primary);'));
  assert.ok(codeOnly.includes('.psx-header-btn-error { color:var(--dsw-alias-state-error-primary);'));
  assert.ok(codeOnly.includes('.psx-status-dot-ok { background:var(--dsw-alias-state-success-primary);'));
  assert.ok(codeOnly.includes('.psx-status-dot-pending { background:var(--dsw-alias-state-business-primary);'));
  assert.ok(codeOnly.includes('.psx-status-dot-error { background:var(--dsw-alias-state-error-primary);'));

  const headerEntry = registeredSlots.get('conversation.session.header.utilities:project-sets-tools-header');
  const modelOptEntry = registeredSlots.get('conversation.input.model.options:project-sets-tools-model-opt');

  const origFetch = globalThis.fetch;
  let mockBadge = { ok: true, sessionId: 'session-demo-123', hasLiveSession: true, status: 'ok', activeSets: 3, activeMcpServers: 2, pendingCount: 0, errorCount: 0, legacyDeferredCount: 0 };
  let fetchCount = 0;

  try {
    globalThis.fetch = async url => {
      if (String(url).includes('/api/project-sets/badge')) {
        fetchCount += 1;
        return { ok: true, status: 200, json: async () => mockBadge };
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    };

    stateIndex = 10;
    overrideUseEffect = fn => { fn(); };
    render(headerEntry.renderFn({ sessionId: 'session-demo-123' }));
    await new Promise(r => setTimeout(r, 10));
    assert.equal(fetchCount, 1);

    overrideUseEffect = null;
    let hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-demo-123' })).find(n => n.tag === 'button');
    assert.equal(hdrBtn.props['data-psx-status'], 'ok');
    assert.equal(hasClass(hdrBtn, 'psx-header-btn-pending'), false);
    assert.equal(hasClass(hdrBtn, 'psx-header-btn-error'), false);
    let menuTree = render(modelOptEntry.renderFn({ sessionId: 'session-demo-123' }));
    let menuAll = (function walk(l) { return l.flatMap(n => (n.children ? [n, ...walk(n.children)] : [n])); })(menuTree);
    assert.ok(menuAll.some(n => hasClass(n, 'psx-status-dot-ok')));
    assert.match(menuTree.map(textOf).join(' '), /Активно · 3/);

    mockBadge = { ok: true, sessionId: 'session-pending-1', hasLiveSession: true, status: 'pending', activeSets: 3, activeMcpServers: 2, pendingCount: 2, errorCount: 0, legacyDeferredCount: 0 };
    overrideUseEffect = fn => { fn(); };
    render(headerEntry.renderFn({ sessionId: 'session-pending-1' }));
    await new Promise(r => setTimeout(r, 10));
    overrideUseEffect = null;
    hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-pending-1' })).find(n => n.tag === 'button');
    assert.equal(hdrBtn.props['data-psx-status'], 'pending');
    assert.ok(hasClass(hdrBtn, 'psx-header-btn-pending'));
    menuTree = render(modelOptEntry.renderFn({ sessionId: 'session-pending-1' }));
    menuAll = (function walk(l) { return l.flatMap(n => (n.children ? [n, ...walk(n.children)] : [n])); })(menuTree);
    assert.ok(menuAll.some(n => hasClass(n, 'psx-status-dot-pending')));
    assert.match(menuTree.map(textOf).join(' '), /В хвосте · 2/);

    mockBadge = { ok: true, sessionId: 'session-err-1', hasLiveSession: true, status: 'error', activeSets: 3, activeMcpServers: 2, pendingCount: 0, errorCount: 1, legacyDeferredCount: 0 };
    overrideUseEffect = fn => { fn(); };
    render(headerEntry.renderFn({ sessionId: 'session-err-1' }));
    await new Promise(r => setTimeout(r, 10));
    overrideUseEffect = null;
    hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-err-1' })).find(n => n.tag === 'button');
    assert.equal(hdrBtn.props['data-psx-status'], 'error');
    assert.ok(hasClass(hdrBtn, 'psx-header-btn-error'));
    menuTree = render(modelOptEntry.renderFn({ sessionId: 'session-err-1' }));
    menuAll = (function walk(l) { return l.flatMap(n => (n.children ? [n, ...walk(n.children)] : [n])); })(menuTree);
    assert.ok(menuAll.some(n => hasClass(n, 'psx-status-dot-error')));
    assert.match(menuTree.map(textOf).join(' '), /Ошибка · 1/);

    const settingsEntry = registeredSlots.get('plugins.bundle.config:@maximxr/dsh-project-sets');
    const prevCount = fetchCount;
    globalThis.fetch = async url => {
      if (String(url).includes('/api/project-sets/ui-prefs')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, ui: { showLiveIndicators: false } }) };
      }
      if (String(url).includes('/api/project-sets/badge')) {
        fetchCount += 1;
      }
      return { ok: true, status: 200, json: async () => mockBadge };
    };
    stateIndex = 10;
    const settingsNodes = render(settingsEntry.renderFn({}));
    const allSettingsNodes = (function walk(l) { return l.flatMap(n => (n.children ? [n, ...walk(n.children)] : [n])); })(settingsNodes);
    const liveSwitch = allSettingsNodes.find(n => n.tag === 'input' && n.props['aria-label'] === 'Живая индикация статуса MCP в чате');
    assert.ok(liveSwitch);
    await liveSwitch.props.onChange();

    overrideUseEffect = fn => { fn(); };
    hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-err-2' })).find(n => n.tag === 'button');
    assert.equal(fetchCount, prevCount, '0 badge fetches when showLiveIndicators is OFF');
    assert.equal(hdrBtn.props['data-psx-status'], undefined);
  } finally {
    globalThis.fetch = origFetch;
    overrideUseEffect = null;
  }
});

for (const [status, line] of results) console.log(`${status === 'ok' ? 'ok  ' : 'FAIL'} ${line}`);
const failed = results.filter(([status]) => status === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

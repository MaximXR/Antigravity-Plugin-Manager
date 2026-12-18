/**
 * Auto-build and render `@maximxr/dsh-project-sets` Web client in Node, verifying
 * Unified Webview host container & iframe mounting, error recovery, `ChatToolsModal`,
 * `CreateMcpModal`, entry points (header/model/sidebar/settings), and pure CSS tokens.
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

let overrideUseState = null;
let overrideUseMemo = null;
let overrideUseEffect = null;
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: initial => (overrideUseState ? overrideUseState(initial) : [initial, () => {}]),
  useCallback: fn => fn,
  useEffect: (fn, deps) => (overrideUseEffect ? overrideUseEffect(fn, deps) : undefined),
  useMemo: fn => (overrideUseMemo ? overrideUseMemo(fn) : fn()),
  useRef: initial => ({ current: initial }),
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
    if (name === 'uiSession') {
      // Simulate DSH v0.3.0-rc.2 Cordis traceable Service('uiSession') proxy trap when 'uiSession.sessionStatus' is not in top-level inject
      return new Proxy({}, {
        get(_target, prop) {
          if (prop === 'sessionStatus') {
            throw new Error('cannot get property "uiSession.sessionStatus" without inject');
          }
          return undefined;
        },
      });
    }
    if (name === 'uiSession.sessionStatus') {
      return {
        getSnapshot: () => new Map([['session-demo-123', { running: false }]]),
        subscribe: () => () => {},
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

const hasClass = (node, name) => typeof node.props?.className === 'string'
  && node.props.className.split(/\s+/).includes(name);
const textOf = node => (node.text !== undefined ? node.text : (node.children ?? []).map(textOf).join(''));
const walkAll = list => list.flatMap(node => (node.children ? [node, ...walkAll(node.children)] : [node]));

const results = [];
const check = async (label, run) => {
  try {
    await run();
    results.push(['ok', label]);
  } catch (error) {
    results.push(['FAIL', `${label}: ${error?.message || String(error)}`]);
  }
};

await check('CSS uses pure theme tokens (zero rgba(), zero legacy ClassicProjectsPanel bloat, .psx-unified-host)', () => {
  const codeOnly = clientSource.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/rgba\s*\(/.test(codeOnly), 'zero hardcoded rgba() in client.js');
  assert.match(codeOnly, /\.psx-unified-host\s*\{/);
  assert.match(codeOnly, /\.psx-unified-iframe\s*\{/);
  assert.ok(!codeOnly.includes('ClassicProjectsPanel'), 'legacy ClassicProjectsPanel removed from bundle');
  assert.ok(!codeOnly.includes('SetRow'), 'legacy SetRow removed from bundle');
  assert.ok(!codeOnly.includes('SkillRow'), 'legacy SkillRow removed from bundle');
});

await check('ProjectsPanel renders loading placeholder initially, srcDoc iframe when hydrated, and retry card on error', () => {
  // 1. Initial loading state
  const loadingTree = render(renderMain({ ctx }));
  const loadingAll = walkAll(loadingTree);
  assert.ok(loadingAll.find(n => hasClass(n, 'psx-unified-host')));
  assert.match(loadingTree.map(textOf).join(' '), /Загружаю панель управления контекстом/);

  // 2. Hydrated iframe state
  try {
    let emptyStrCalls = 0;
    overrideUseState = init => {
      if (init === '') {
        emptyStrCalls += 1;
        return [emptyStrCalls === 1 ? '<!DOCTYPE html><html><body>Unified UI</body></html>' : '', () => {}];
      }
      return [init, () => {}];
    };
    const unifiedTree = render(renderMain({ ctx }));
    const unifiedAll = walkAll(unifiedTree);
    const iframeNode = unifiedAll.find(n => n.tag === 'iframe' && hasClass(n, 'psx-unified-iframe'));
    assert.ok(iframeNode, 'srcDoc iframe rendered inside .psx-unified-host');
    assert.match(iframeNode.props.srcDoc, /Unified UI/);
  } finally {
    overrideUseState = null;
  }

  // 3. Error recovery state
  try {
    let emptyStrCalls = 0;
    overrideUseState = init => {
      if (init === '') {
        emptyStrCalls += 1;
        return [emptyStrCalls === 2 ? 'Network failure' : '', () => {}];
      }
      return [init, () => {}];
    };
    const errTree = render(renderMain({ ctx }));
    assert.match(errTree.map(textOf).join(' '), /Не удалось загрузить интерфейс панели: Network failure/);
  } finally {
    overrideUseState = null;
  }
});

await check('lazy ChatToolsModal renders null when closed; header/model/settings entry points open modal with real chat title', () => {
  const modalEntry = registeredSlots.get('shell.overlay:project-sets-chat-tools-modal');
  const headerEntry = registeredSlots.get('conversation.session.header.utilities:project-sets-tools-header');
  const modelOptEntry = registeredSlots.get('conversation.input.model.options:project-sets-tools-model-opt');
  const settingsEntry = registeredSlots.get('plugins.bundle.config:@maximxr/dsh-project-sets');
  assert.ok(modalEntry && headerEntry && modelOptEntry && settingsEntry);

  assert.deepEqual(render(modalEntry.renderFn()), []);

  const modelMenuTree = render(modelOptEntry.renderFn({ sessionId: 'session-demo-123' }));
  assert.match(modelMenuTree.map(textOf).join(' '), /Инструменты и MCP чата/);

  const hdrNodes = render(headerEntry.renderFn({ sessionId: 'session-demo-123' }));
  const hdrBtn = hdrNodes.find(n => n.tag === 'button');
  assert.ok(hdrBtn);
  hdrBtn.props.onClick();

  const openModalTree = render(modalEntry.renderFn());
  const modalText = openModalTree.map(textOf).join(' ');
  assert.match(modalText, /Инструменты и MCP чата/);
  assert.match(modalText, /Тестовый чат проекта/);
  assert.match(modalText, /Плагины проекта ↗/);

  const allModalNodes = walkAll(openModalTree);
  const closeBtn = allModalNodes.find(n => n.tag === 'button' && n.props['aria-label'] === 'Закрыть');
  assert.ok(closeBtn);
  closeBtn.props.onClick();
  assert.deepEqual(render(modalEntry.renderFn()), []);

  const settingsTree = render(settingsEntry.renderFn({}));
  const settingsText = settingsTree.map(textOf).join(' ');
  assert.match(settingsText, /Живая индикация статуса MCP в чате/);
  assert.match(settingsText, /Кнопка в верхней шапке чата/);
  assert.match(settingsText, /Пункт в меню выбора модели/);
  assert.match(settingsText, /Пункт в контекстном меню чата/);
  assert.match(settingsText, /Авто-пересборка кэша после 24ч простоя агента/);
  assert.match(settingsText, /Тема оформления панели/);
});

await check('official MCP icon (viewBox 0 0 24 24 fill), z-index 2000/3000 layers, distinct chat vs project header, separate group cards & zone divider', () => {
  const codeOnly = clientSource.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(codeOnly.includes("viewBox: '0 0 24 24'") && codeOnly.includes("fill: 'currentColor'"));
  assert.ok(codeOnly.includes('M15.688,2.343C14.69,1.371'));
  assert.ok(codeOnly.includes('z-index:2000;') && codeOnly.includes('z-index:3000;'));
  assert.ok(!codeOnly.includes('99998') && !codeOnly.includes('100010'));
  assert.ok(codeOnly.includes('psx-modal-chat-title') && codeOnly.includes('psx-modal-project-line'));
  assert.ok(codeOnly.includes('psx-group-card') && codeOnly.includes('psx-zone-divider'));

  const modalEntry = registeredSlots.get('shell.overlay:project-sets-chat-tools-modal');
  const headerEntry = registeredSlots.get('conversation.session.header.utilities:project-sets-tools-header');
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
    overrideUseState = init => (init === undefined ? [fakeReport, () => {}] : [init, () => {}]);
    overrideUseMemo = fn => fn();
    const modalTree = render(modalEntry.renderFn());
    const modalAll = walkAll(modalTree);

    const chatTitleNode = modalAll.find(n => hasClass(n, 'psx-modal-chat-title'));
    const projectLineNode = modalAll.find(n => hasClass(n, 'psx-modal-project-line'));
    assert.ok(chatTitleNode && projectLineNode);
    assert.match(textOf(chatTitleNode), /Тестовый чат проекта/);
    assert.match(textOf(projectLineNode), /Проект:/);

    const groupCards = modalAll.filter(n => hasClass(n, 'psx-group-card'));
    assert.equal(groupCards.length, 3);
    const zoneDividers = modalAll.filter(n => hasClass(n, 'psx-zone-divider')).map(textOf);
    assert.equal(zoneDividers.length, 1);
    assert.match(zoneDividers[0], /Ниже — встроенные инструменты DSH/);

    const toolNamesInDom = modalAll.filter(n => hasClass(n, 'psx-tool-name')).map(textOf);
    assert.deepEqual(toolNamesInDom, [
      'mcp__file-operations__move_file',
      'call_mcp_tool',
      'mcp__wordstat__get_volume',
      'read',
    ]);

    const rebuildBtnZero = modalAll.find(n => n.tag === 'button' && hasClass(n, 'psx-btn-rebuild'));
    assert.ok(rebuildBtnZero);
    assert.equal(rebuildBtnZero.props.disabled, true);

    const modelOptEntry = registeredSlots.get('conversation.input.model.options:project-sets-tools-model-opt');
    assert.ok(modelOptEntry.declaration.order < -100);
    assert.ok(codeOnly.includes('.psx-model-top { order:-20;'));

    const backdrop = modalAll.find(n => hasClass(n, 'psx-modal-backdrop'));
    backdrop.props.onPointerDown({ target: {}, currentTarget: backdrop });
    backdrop.props.onClick({ target: backdrop, currentTarget: backdrop });
    assert.equal(render(modalEntry.renderFn()).length > 0, true);

    backdrop.props.onPointerDown({ target: backdrop, currentTarget: backdrop });
    backdrop.props.onClick({ target: backdrop, currentTarget: backdrop });
    assert.deepEqual(render(modalEntry.renderFn()), []);
  } finally {
    overrideUseState = null;
    overrideUseMemo = null;
  }
});

await check('pendingChangesCount > 0 enables Rebuild button and legacy-deferred tools render in dedicated group', () => {
  const modalEntry = registeredSlots.get('shell.overlay:project-sets-chat-tools-modal');
  const headerEntry = registeredSlots.get('conversation.session.header.utilities:project-sets-tools-header');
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
    const modalAll = walkAll(modalTree);

    const rebuildBtnActive = modalAll.find(n => n.tag === 'button' && hasClass(n, 'psx-btn-rebuild'));
    assert.ok(rebuildBtnActive);
    assert.equal(rebuildBtnActive.props.disabled, false);

    const groupHeaders = modalAll.filter(n => hasClass(n, 'psx-group-head')).map(textOf);
    assert.match(groupHeaders[0], /MCP — Отложены до \/compact/);
    assert.match(groupHeaders[1], /Штатные инструменты DSH/);

    modalAll.find(n => n.tag === 'button' && n.props['aria-label'] === 'Закрыть').props.onClick();
  } finally {
    overrideUseState = null;
    overrideUseMemo = null;
  }
});

await check('CreateMcpModal inside ProjectsPanel returns null when closed and renders Cloud/Stdio + JSON generator when open', () => {
  try {
    let boolSeq = 0;
    overrideUseState = init => {
      if (init === false) {
        boolSeq += 1;
        // boolSeq 1 is panel.js `createOpen`; 2 (`previewOpen`) & 3 (`saving`) are inside CreateMcpModalContent
        return [boolSeq === 1, () => {}];
      }
      if (init && typeof init === 'object' && Array.isArray(init.storeDirs)) {
        return [{ storeDirs: ['E:\\AI\\plugins'], projectPath, defaultMcpMode: 'brief' }, () => {}];
      }
      return [init, () => {}];
    };
    overrideUseMemo = fn => fn();
    const openPanelTree = render(renderMain({ ctx }));
    const openText = openPanelTree.map(textOf).join(' ');
    assert.match(openText, /Подключить новый MCP/);
    assert.match(openText, /Облачный \(HTTP \/ SSE URL\)/);
    assert.match(openText, /Локальный \(Stdio команда\)/);
    assert.match(openText, /Создать и подключить/);
  } finally {
    overrideUseState = null;
    overrideUseMemo = null;
  }
});

await check('live entry-point indicators render 3 states (ok neutral/green, pending blue, error red) and stop fetching when disabled', async () => {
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

    overrideUseEffect = fn => { fn(); };
    render(headerEntry.renderFn({ sessionId: 'session-demo-123' }));
    await new Promise(r => setTimeout(r, 10));
    assert.equal(fetchCount, 1);

    overrideUseEffect = null;
    let hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-demo-123' })).find(n => n.tag === 'button');
    assert.equal(hdrBtn.props['data-psx-status'], 'ok');
    let menuTree = render(modelOptEntry.renderFn({ sessionId: 'session-demo-123' }));
    assert.ok(walkAll(menuTree).some(n => hasClass(n, 'psx-status-dot-ok')));
    assert.match(menuTree.map(textOf).join(' '), /Активно · 3/);

    mockBadge = { ok: true, sessionId: 'session-pending-1', hasLiveSession: true, status: 'pending', activeSets: 3, activeMcpServers: 2, pendingCount: 2, errorCount: 0, legacyDeferredCount: 0 };
    overrideUseEffect = fn => { fn(); };
    render(headerEntry.renderFn({ sessionId: 'session-pending-1' }));
    await new Promise(r => setTimeout(r, 10));
    overrideUseEffect = null;
    hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-pending-1' })).find(n => n.tag === 'button');
    assert.equal(hdrBtn.props['data-psx-status'], 'pending');
    assert.ok(hasClass(hdrBtn, 'psx-header-btn-pending'));

    mockBadge = { ok: true, sessionId: 'session-err-1', hasLiveSession: true, status: 'error', activeSets: 3, activeMcpServers: 2, pendingCount: 0, errorCount: 1, legacyDeferredCount: 0 };
    overrideUseEffect = fn => { fn(); };
    render(headerEntry.renderFn({ sessionId: 'session-err-1' }));
    await new Promise(r => setTimeout(r, 10));
    overrideUseEffect = null;
    hdrBtn = render(headerEntry.renderFn({ sessionId: 'session-err-1' })).find(n => n.tag === 'button');
    assert.equal(hdrBtn.props['data-psx-status'], 'error');
    assert.ok(hasClass(hdrBtn, 'psx-header-btn-error'));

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
    const settingsNodes = render(settingsEntry.renderFn({}));
    const liveSwitch = walkAll(settingsNodes).find(n => n.tag === 'input' && n.props['aria-label'] === 'Живая индикация статуса MCP в чате');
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

await check('DSH v0.3.0-rc.1/rc.2 ThemePresenter & uiSession.sessionStatus dotted service resolution', () => {
  assert.ok(clientSource.includes('data-ds-dark-theme'), 'client.js checks data-ds-dark-theme on document.body');
  assert.ok(clientSource.includes('data-ds-theme-source'), 'client.js observes data-ds-theme-source on documentElement');
  assert.ok(clientSource.includes('theme/change'), 'client.js subscribes to ctx theme/change events');
  assert.ok(clientSource.includes("service(ctx, 'uiSession.sessionStatus')"), 'client.js resolves uiSession.sessionStatus directly without uninjected proxy trap');
});

for (const [status, line] of results) console.log(`${status === 'ok' ? 'ok  ' : 'FAIL'} ${line}`);
const failed = results.filter(([status]) => status === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

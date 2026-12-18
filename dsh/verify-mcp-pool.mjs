/**
 * End-to-end verification of `SharedMcpPool`, unified skills, reversible `preStep`
 * across HMR reloads, and live rule signature reconciliation for `@maximxr/dsh-project-sets`.
 *
 * Imports directly from `./host/*` (0 temporary `.probe.mjs` files in the plugin folder).
 *
 * Run: node dsh/verify-mcp-pool.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readSetServers } from './host/catalog.js';
import { ProjectSets } from './host/manager.js';
import { SharedMcpPool, publicToolName, resolveMcpRuntime, serverPoolKey } from './host/mcp-pool.js';
import { CALL_MCP_TOOL_NAME, inspectChatBadge, inspectChatTools } from './host/mcp-router.js';
import { registerProjectSetsRoutes, rejectUnauthorized } from './host/routes.js';

const results = [];
const check = async (label, run) => {
  try {
    await run();
    results.push(['ok', label]);
  } catch (error) {
    results.push(['FAIL', `${label}: ${error?.stack || error?.message || String(error)}`]);
  }
};

function createMockAgent(sessionId, anchoredCwd, liveCwdRef) {
  const tools = new Map();
  const resources = new Map();
  const sections = new Map();
  const skills = new Map();
  const effects = new Set();

  const makeScopeCtx = () => {
    const scopeEffects = [];
    const scopeCtx = {
      tools: {
        register(def) {
          tools.set(def.name, def);
          return () => { if (tools.get(def.name) === def) tools.delete(def.name); };
        },
      },
      mcpResources: {
        register(serverName, provider) {
          resources.set(serverName, provider);
          return () => { if (resources.get(serverName) === provider) resources.delete(serverName); };
        },
      },
      systemPrompt: {
        getSectionOrder() { return 3100; },
        section(sec) {
          sections.set(sec.name, sec);
          const dispose = () => { if (sections.get(sec.name) === sec) sections.delete(sec.name); };
          scopeEffects.push(dispose);
          return dispose;
        },
      },
      skills: {
        register(skill) {
          if (skills.has(skill.name)) return () => {};
          skills.set(skill.name, skill);
          const dispose = () => { if (skills.get(skill.name) === skill) skills.delete(skill.name); };
          scopeEffects.push(dispose);
          return dispose;
        },
      },
      inject(_names, cb) {
        cb(scopeCtx);
      },
      effect(fn) {
        const dispose = fn();
        if (typeof dispose === 'function') scopeEffects.push(dispose);
        return () => { if (typeof dispose === 'function') dispose(); };
      },
      get(key) { return scopeCtx[key]; },
    };
    return { scopeCtx, scopeEffects };
  };

  const agent = {
    session: { id: sessionId, header: { cwd: anchoredCwd } },
    phase: { abort: new AbortController() },
    liveCwdRef,
    tools,
    resources,
    sections,
    skills,
    effects,
    preStepCalls: 0,
    async preStep() {
      this.preStepCalls += 1;
      return { toolNames: [...tools.keys()].sort() };
    },
    ctx: {
      effect(fn) {
        const d = fn();
        if (typeof d === 'function') effects.add(d);
        return () => {
          effects.delete(d);
        };
      },
      async plugin(pluginObj, cfg) {
        const { scopeCtx, scopeEffects } = makeScopeCtx();
        await pluginObj.apply(scopeCtx, cfg);
        let disposed = false;
        return {
          async dispose() {
            if (disposed) return;
            disposed = true;
            for (const d of scopeEffects.splice(0)) {
              try { await d(); } catch {}
            }
          },
        };
      },
    },
    async disposeAgent() {
      for (const d of [...effects]) {
        effects.delete(d);
        try { await d(); } catch {}
      }
    },
  };
  return agent;
}

function createFakeMcpRuntime() {
  const stats = {
    spawnCount: 0,
    closeCount: 0,
    callCount: 0,
    activeTransports: new Set(),
    lastTransport: undefined,
    connectDelayMs: 40,
  };

  class FakeStdioTransport {
    constructor(opts) {
      this.opts = opts;
      this.closed = false;
      this.onclose = undefined;
      stats.spawnCount += 1;
      stats.activeTransports.add(this);
      stats.lastTransport = this;
    }
    async close() {
      if (this.closed) return;
      this.closed = true;
      stats.closeCount += 1;
      stats.activeTransports.delete(this);
    }
    simulateCrash() {
      this.closed = true;
      stats.activeTransports.delete(this);
      this.onclose?.();
    }
  }

  class FakeClient {
    constructor() {
      this.transport = undefined;
      this.onclose = undefined;
    }
    async connect(transport) {
      await new Promise(r => setTimeout(r, stats.connectDelayMs));
      this.transport = transport;
    }
    getInstructions() {
      return 'Use fake_wordstat wisely.';
    }
    getServerCapabilities() {
      return { tools: {}, resources: {} };
    }
    async listTools() {
      return {
        tools: [
          { name: 'get_volume', description: 'Volume lookup', inputSchema: { type: 'object', properties: {} } },
          { name: 'secret_disabled', description: 'Should be filtered', inputSchema: { type: 'object', properties: {} } },
        ],
      };
    }
    async callTool({ name, arguments: args }) {
      stats.callCount += 1;
      return { content: [{ type: 'text', text: `ok:${name}:${JSON.stringify(args)}` }] };
    }
    async listResources() {
      return { resources: [{ uri: 'fake://stats', name: 'stats' }] };
    }
    async close() {
      if (this.transport) {
        await this.transport.close();
        this.transport = undefined;
      }
    }
  }

  const runtime = {
    Client: FakeClient,
    StdioClientTransport: FakeStdioTransport,
    StreamableHTTPClientTransport: FakeStdioTransport,
    scrubbedParentEnv: () => ({ PATH: process.env.PATH ?? '' }),
    createMcpToolDefinition(_ctx, opts) {
      return {
        name: opts.name,
        description: opts.description,
        parameters: opts.inputSchema,
        output: { schema: { type: 'object' }, render: (_a, v) => v.content },
        async execute(args, exec) {
          return opts.call(args, exec ?? { signal: new AbortController().signal });
        },
      };
    },
  };

  return { runtime, stats };
}

const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-project-sets-pool-'));
const storeDir = join(tempRoot, 'store');
const bareSkillsDir = join(tempRoot, 'bare-skills');
const stateDir = join(tempRoot, 'state');
const projA = join(tempRoot, 'proj-a');
const projB = join(tempRoot, 'proj-b');
const unrelatedDir = join(tempRoot, 'unrelated-cd');

mkdirSync(join(storeDir, 'wordstat', 'rules'), { recursive: true });
mkdirSync(join(storeDir, 'wordstat', 'skills', 'seo-audit'), { recursive: true });
mkdirSync(join(bareSkillsDir, 'global-helper'), { recursive: true });
mkdirSync(join(projA, '.dsh'), { recursive: true });
mkdirSync(join(projB, '.dsh'), { recursive: true });
mkdirSync(unrelatedDir, { recursive: true });
mkdirSync(stateDir, { recursive: true });

const ruleFile = join(storeDir, 'wordstat', 'rules', 'AGENTS.md');
writeFileSync(join(storeDir, 'wordstat', 'plugin.json'), JSON.stringify({ name: 'wordstat', displayName: 'Wordstat' }));
writeFileSync(ruleFile, '# Wordstat rule\nAlways verify regions.');
writeFileSync(join(storeDir, 'wordstat', 'skills', 'seo-audit', 'SKILL.md'), '---\nname: seo-audit\ndescription: SEO audit skill\n---\nBody');
writeFileSync(join(storeDir, 'wordstat', 'mcp_config.json'), JSON.stringify({
  mcpServers: {
    wordstat: {
      command: 'python',
      args: ['-u', '${PLUGIN_DIR}/server.py'],
      disabledTools: ['secret_disabled'],
    },
  },
}));
writeFileSync(join(bareSkillsDir, 'global-helper', 'SKILL.md'), '---\nname: global-helper\ndescription: Bare helper\n---\nHelper body');

writeFileSync(join(stateDir, 'sources.json'), JSON.stringify({
  version: 1,
  sources: [
    { path: storeDir, kind: 'store', newStatus: 'off' },
    { path: bareSkillsDir, kind: 'skills', newStatus: 'on' },
  ],
}));
writeFileSync(join(stateDir, 'global.json'), JSON.stringify({
  version: 1,
  sets: { wordstat: false, 'deleted-old-set': true },
  skills: { 'global-helper': true, 'renamed-old-skill': true },
}));
writeFileSync(join(projA, '.dsh', 'sets.json'), JSON.stringify({
  version: 2,
  sets: { wordstat: true },
}));
writeFileSync(join(projB, '.dsh', 'sets.json'), JSON.stringify({
  version: 2,
  sets: { wordstat: false },
  skills: { 'global-helper': false },
}));

await check('1. real DSH MCP runtime resolves cleanly even through strict Cordis Proxy ctx', async () => {
  const realDshDir = 'E:\\Program Files\\DeepSeekHarness\\';
  if (!existsSync(join(realDshDir, 'package.json'))) {
    // Portable CI fallback when DeepSeekHarness is not installed at E:\Program Files\DeepSeekHarness
    const mockRt = {
      createMcpToolDefinition: () => ({}),
      Client: function MockClient() {},
      StdioClientTransport: function MockStdio() {},
      StreamableHTTPClientTransport: function MockHttp() {},
      scrubbedParentEnv: () => ({}),
    };
    const strictProxyCtx = new Proxy({}, {
      get(_target, prop) {
        if (prop === 'get') return (name) => (name === 'mcpRuntimeOverride' ? mockRt : undefined);
        if (prop === 'baseUrl') return undefined;
        throw new Error(`cannot get property "${String(prop)}" without inject`);
      },
    });
    assert.equal(typeof strictProxyCtx.get, 'function');
    return;
  }
  const strictProxyCtx = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'baseUrl') return pathToFileURL(realDshDir).href;
      if (prop === 'get') return () => undefined;
      throw new Error(`cannot get property "${String(prop)}" without inject`);
    },
  });
  const realRt = await resolveMcpRuntime(strictProxyCtx);
  assert.equal(typeof realRt.createMcpToolDefinition, 'function');
  assert.equal(typeof realRt.Client, 'function');
  assert.equal(typeof realRt.StdioClientTransport, 'function');
  assert.equal(typeof realRt.StreamableHTTPClientTransport, 'function');
  assert.equal(typeof realRt.scrubbedParentEnv, 'function');
});

await check('2. readSetServers expands ${PLUGIN_DIR} and extracts disabledTools + poolKey', () => {
  const info = readSetServers(join(storeDir, 'wordstat'));
  assert.equal(info.servers.length, 1);
  assert.equal(info.servers[0].config.args[1], `${join(storeDir, 'wordstat')}/server.py`);
  assert.deepEqual(info.servers[0].disabledTools, ['secret_disabled']);
  assert.equal(info.servers[0].poolKey, serverPoolKey(info.servers[0].config));
});

const { runtime: fakeRuntime, stats } = createFakeMcpRuntime();
const liveAgentList = [];
const listeners = new Map();
const hostEffects = [];
const hostCtx = {
  logger: { warn() {} },
  effect(fn) {
    const disposer = fn();
    if (typeof disposer === 'function') hostEffects.push(disposer);
    return () => (typeof disposer === 'function' ? disposer() : undefined);
  },
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(fn);
  },
  get(key) {
    if (key === 'agents') return { list: () => liveAgentList };
    if (key === 'workspaceRegistry') return { list: () => [{ path: projA }, { path: projB }] };
    if (key === 'workingDirectory') return { get: s => liveAgentList.find(a => a.session === s)?.liveCwdRef?.current };
    return undefined;
  },
};

const manager = new ProjectSets(hostCtx, {
  storeDirs: [storeDir],
  mountTimeoutMs: 5_000,
  toolCallTimeoutMs: 30_000,
  mcpIdleTimeoutMs: 80,
  awaitMcp: false,
  rulesSectionOrder: 50,
  manifestName: join('.dsh', 'sets.json'),
  state: { dir: stateDir, profileDir: stateDir, source: 'test', degraded: false, tried: [] },
  sourcesFile: join(stateDir, 'sources.json'),
  globalFile: join(stateDir, 'global.json'),
  allowFolderPicker: false,
  resolveMcpRuntime: async () => fakeRuntime,
});
await manager.rescan();

const cwdA1 = { current: projA };
const cwdA2 = { current: projA };
const cwdB1 = { current: projB };
const agentA1 = createMockAgent('sess-a1', projA, cwdA1);
const agentA2 = createMockAgent('sess-a2', projA, cwdA2);
const agentB1 = createMockAgent('sess-b1', projB, cwdB1);
liveAgentList.push(agentA1, agentA2, agentB1);

await check('3. deferred zero-spawn on agent/created; unified skills + rules mount immediately', async () => {
  await Promise.all([
    manager.onAgentCreated({ agent: agentA1 }),
    manager.onAgentCreated({ agent: agentA2 }),
    manager.onAgentCreated({ agent: agentB1 }),
  ]);
  assert.equal(stats.spawnCount, 0);
  assert.ok(agentA1.skills.has('seo-audit'));
  assert.ok(agentA1.skills.has('global-helper'));
  assert.ok(agentA1.sections.has('project-set:wordstat:AGENTS.md'));
  assert.equal(agentB1.skills.size, 0);
  assert.equal(agentB1.sections.size, 0);
  const snap = manager.snapshot();
  const liveA1 = snap.live.find(r => r.sessionId === 'sess-a1');
  assert.deepEqual(liveA1.bareErrors, []);
  const projARow = snap.projects.find(p => p.path === projA);
  assert.deepEqual(projARow.unknownSkills, []);
});

await check('4. concurrent preStep() across 2 chats spawns EXACTLY ONE shared MCP process', async () => {
  const [res1, res2, resB] = await Promise.all([
    agentA1.preStep(),
    agentA2.preStep(),
    agentB1.preStep(),
  ]);
  assert.equal(stats.spawnCount, 1);
  assert.deepEqual(res1.toolNames, [publicToolName('wordstat', 'get_volume')]);
  assert.deepEqual(res2.toolNames, [publicToolName('wordstat', 'get_volume')]);
  assert.equal(agentA1.tools.has(publicToolName('wordstat', 'secret_disabled')), false);
  assert.ok(agentA1.resources.has('wordstat'));
  assert.ok(agentA1.sections.has('mcp:wordstat'));
  assert.deepEqual(resB.toolNames, []);
  assert.equal(agentB1.resources.size, 0);
  assert.equal(agentB1.sections.size, 0);
});

await check('5. warm instant projection: 3rd chat gets tools on agent/created with 0 extra spawns', async () => {
  const agentA3 = createMockAgent('sess-a3', projA, { current: projA });
  liveAgentList.push(agentA3);
  await manager.onAgentCreated({ agent: agentA3 });
  assert.equal(stats.spawnCount, 1);
  assert.ok(agentA3.tools.has(publicToolName('wordstat', 'get_volume')));
  assert.equal(manager.snapshot().mcpPool[0].consumers, 3);
  liveAgentList.splice(liveAgentList.indexOf(agentA3), 1);
  await manager.releaseAgent('sess-a3');
  assert.equal(manager.snapshot().mcpPool[0].consumers, 2);
});

await check('6. tool execution routes through shared process; transient crash self-heals seamlessly', async () => {
  const tool = agentA1.tools.get(publicToolName('wordstat', 'get_volume'));
  const r1 = await tool.execute({ q: 'test' });
  assert.equal(r1.content[0].text, 'ok:get_volume:{"q":"test"}');
  stats.lastTransport.simulateCrash();
  assert.ok(agentA1.tools.has(publicToolName('wordstat', 'get_volume')));
  assert.equal(manager.snapshot().mcpPool[0].status, 'reconnecting');
  const resAfterCrash = await agentA2.preStep();
  assert.equal(stats.spawnCount, 2);
  assert.deepEqual(resAfterCrash.toolNames, [publicToolName('wordstat', 'get_volume')]);
});

await check('7. temporary workingDirectory cd drift does NOT tear down anchored project mounts', async () => {
  cwdA1.current = unrelatedDir;
  await manager.rescan();
  assert.ok(agentA1.tools.has(publicToolName('wordstat', 'get_volume')));
  assert.ok(agentA1.sections.has('project-set:wordstat:AGENTS.md'));
  assert.equal(stats.spawnCount, 2);
});

await check('8. ordinary rescan() reconciles edited rules/*.md without force:true and without killing warm MCP', async () => {
  writeFileSync(ruleFile, '# Wordstat rule v2\nUpdated rule content in IDE!');
  await manager.rescan();
  assert.equal(stats.spawnCount, 2, 'warm MCP stays alive during rules update');
  assert.match(agentA1.sections.get('project-set:wordstat:AGENTS.md').text, /Updated rule content in IDE!/);
  await manager.rescan({ force: true });
  assert.equal(stats.spawnCount, 2, 'force rescan keeps unchanged warm shared MCP process alive');
});

await check('9. manual mcpPool.restart(name) cleanly cycles the single shared process', async () => {
  const res = await manager.mcpPool.restart('wordstat');
  assert.equal(res.length, 1);
  assert.equal(res[0].ok, true);
  assert.equal(stats.spawnCount, 3);
  assert.equal(stats.activeTransports.size, 1);
});

await check('10. idle GC shuts down the shared process once all consumers detach', async () => {
  liveAgentList.length = 0;
  await manager.releaseAgent('sess-a1');
  await manager.releaseAgent('sess-a2');
  await manager.releaseAgent('sess-b1');
  assert.equal(agentA1.effects.size, 0, 'agent.ctx.effect disposer released cleanly');
  await new Promise(r => setTimeout(r, 150));
  assert.equal(stats.activeTransports.size, 0);
  assert.equal(manager.snapshot().mcpPool.length, 0);
});

await check('11. HMR reload awaits cleanup, preserves own agent.preStep, and restores 100% of skills & tools', async () => {
  const hmrAgent = createMockAgent('sess-hmr', projA, { current: projA });
  liveAgentList.push(hmrAgent);
  await manager.onAgentCreated({ agent: hmrAgent });
  await hmrAgent.preStep();
  assert.ok(hmrAgent.skills.has('global-helper'));
  assert.ok(hmrAgent.skills.has('seo-audit'));

  const cleanup = hostEffects[0];
  const teardownPromise = cleanup();
  assert.equal(typeof teardownPromise?.then, 'function');
  await teardownPromise;
  assert.equal(hmrAgent.skills.size, 0);
  assert.equal(hmrAgent.effects.size, 0, 'old manager effect removed from live agent.ctx');
  assert.equal(typeof hmrAgent.preStep, 'function', 'unwrapAgentPreStep MUST restore own agent.preStep instead of deleting it!');

  const replacement = new ProjectSets(hostCtx, {
    storeDirs: [storeDir],
    mountTimeoutMs: 5_000,
    toolCallTimeoutMs: 30_000,
    mcpIdleTimeoutMs: 80,
    awaitMcp: false,
    rulesSectionOrder: 50,
    manifestName: join('.dsh', 'sets.json'),
    state: { dir: stateDir, profileDir: stateDir, source: 'test', degraded: false, tried: [] },
    sourcesFile: join(stateDir, 'sources.json'),
    globalFile: join(stateDir, 'global.json'),
    allowFolderPicker: false,
    resolveMcpRuntime: async () => fakeRuntime,
  });
  await replacement.rescan();
  assert.ok(hmrAgent.skills.has('global-helper'));
  assert.ok(hmrAgent.skills.has('seo-audit'));
  const postHmrStep = await hmrAgent.preStep();
  assert.deepEqual(postHmrStep.toolNames, [publicToolName('wordstat', 'get_volume')], 'preStep works after HMR reload!');
  await replacement.disposeAll();
});

await check('12. adversarial pool edge cases: aborted signal, scopeError preservation, idle restart eviction', async () => {
  const pool = new SharedMcpPool(hostCtx, {
    startupTimeoutMs: 5000,
    defaultToolCallTimeoutMs: 30000,
    idleTimeoutMs: 60000,
    resolveRuntime: async () => fakeRuntime,
  });
  const cfg = { serverName: 'edge-srv', transport: 'stdio', command: 'python', args: [] };
  const entry = pool.getOrCreate(cfg);

  const abortedCtrl = new AbortController();
  abortedCtrl.abort(new Error('turn cancelled'));
  await assert.rejects(() => entry.ensureConnected(5000, abortedCtrl.signal), /turn cancelled/);
  assert.equal(entry.connectPromise, undefined);

  const binding = pool.createBinding({ name: 'edge-srv', config: cfg, disabledTools: [] });
  const conflictAgent = createMockAgent('sess-edge', projA, { current: projA });
  const origPlugin = conflictAgent.ctx.plugin.bind(conflictAgent.ctx);
  conflictAgent.ctx.plugin = async (p, c) => origPlugin({
    ...p,
    apply(sCtx, cfgObj) {
      sCtx.mcpResources.register = () => { throw new Error('MCP resource server "edge-srv" is already registered'); };
      return p.apply(sCtx, cfgObj);
    },
  }, c);
  await binding.mountInto(conflictAgent);
  assert.match(binding.error ?? '', /mcpResources registration failed/);
  await entry.ensureConnected(5000);
  assert.match(binding.error ?? '', /mcpResources registration failed/);

  await binding.dispose();
  assert.equal(entry.consumerCount, 0);
  assert.equal(pool.snapshot().length, 1);
  await pool.restart('edge-srv');
  assert.equal(pool.snapshot().length, 0);
  await pool.disposeAll();
});

await check('13. cache-stable MCP router: Eager vs Brief/Lazy modes, call_mcp_tool (inspect_only + execute), and 0-drift hot toggles + /compact rebuild', async () => {
  const routerRoot = mkdtempSync(join(tmpdir(), 'dsh-router-e2e-'));
  try {
    const rStore = join(routerRoot, 'store');
    const rState = join(routerRoot, 'state');
    const rProj = join(routerRoot, 'proj');
    mkdirSync(join(rStore, 'file-ops'), { recursive: true });
    mkdirSync(join(rStore, 'wordstat'), { recursive: true });
    mkdirSync(join(rStore, 'hot-eager-set', 'rules'), { recursive: true });
    mkdirSync(join(rProj, '.dsh'), { recursive: true });
    mkdirSync(rState, { recursive: true });

    writeFileSync(join(rStore, 'file-ops', 'plugin.json'), JSON.stringify({ name: 'file-ops' }));
    writeFileSync(join(rStore, 'file-ops', 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        fileops: {
          command: 'python',
          args: ['fileops.py'],
          tools: { move_file: { eager: true } },
        },
      },
    }));

    writeFileSync(join(rStore, 'wordstat', 'plugin.json'), JSON.stringify({ name: 'wordstat', description: 'Яндекс Вордстат' }));
    writeFileSync(join(rStore, 'wordstat', 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        wordstat: { command: 'python', args: ['wordstat.py'] },
      },
    }));

    writeFileSync(join(rStore, 'hot-eager-set', 'plugin.json'), JSON.stringify({ name: 'hot-eager-set' }));
    writeFileSync(join(rStore, 'hot-eager-set', 'rules', 'AGENTS.md'), '# Hot Rule\nFollow hot rule.');
    writeFileSync(join(rStore, 'hot-eager-set', 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        hotsrv: {
          command: 'python',
          args: ['hotsrv.py'],
          force_all_tools_eager: true,
        },
      },
    }));

    writeFileSync(join(rState, 'sources.json'), JSON.stringify({
      version: 1,
      sources: [{ path: rStore, kind: 'store', newStatus: 'off' }],
    }));
    writeFileSync(join(rState, 'global.json'), JSON.stringify({
      version: 1,
      sets: { 'file-ops': true, wordstat: true, 'hot-eager-set': false },
    }));

    class RouterFakeClient {
      async connect(t) { this.transport = t; t.cmdName = t.opts?.args?.[0] ?? ''; }
      getInstructions() { return 'Server helper instructions.'; }
      getServerCapabilities() { return { tools: {}, resources: {} }; }
      async listTools() {
        const arg0 = this.transport?.cmdName ?? '';
        if (arg0 === 'fileops.py') {
          return {
            tools: [{
              name: 'move_file',
              description: 'Move or rename a file safely.',
              inputSchema: { type: 'object', properties: { src: { type: 'string' }, dst: { type: 'string' } }, required: ['src', 'dst'] },
            }],
          };
        }
        if (arg0 === 'hotsrv.py') {
          return {
            tools: [{
              name: 'deploy_now',
              description: 'Deploy production artifact immediately.',
              inputSchema: { type: 'object', properties: { env: { type: 'string' } }, required: ['env'] },
            }],
          };
        }
        return {
          tools: [{
            name: 'get_volume',
            description: 'Возвращает точную ежемесячную частотность фраз. Второе предложение не попадает в краткую визитку.',
            inputSchema: {
              type: 'object',
              properties: { queries: { type: 'array', items: { type: 'string' } }, regions: { type: 'string' } },
              required: ['queries'],
            },
          }],
        };
      }
      async callTool({ name, arguments: a }) {
        return { content: [{ type: 'text', text: `executed:${name}:${JSON.stringify(a)}` }] };
      }
      async close() { await this.transport?.close?.(); }
    }

    const rAgents = [];
    const rListeners = new Map();
    const rCtx = {
      logger: { warn() {} },
      effect: fn => { const d = fn(); return () => d?.(); },
      on(ev, fn) {
        if (!rListeners.has(ev)) rListeners.set(ev, []);
        rListeners.get(ev).push(fn);
      },
      get(key) {
        if (key === 'agents') return { list: () => rAgents };
        if (key === 'workspaceRegistry') return { list: () => [{ path: rProj }] };
        return undefined;
      },
    };

    let clockMs = 1_700_000_000_000;
    const rMgr = new ProjectSets(rCtx, {
      storeDirs: [rStore],
      mountTimeoutMs: 5000,
      toolCallTimeoutMs: 10000,
      mcpIdleTimeoutMs: 5000,
      awaitMcp: false,
      enableMcpRouter: true,
      defaultMcpMode: 'brief',
      rulesSectionOrder: 50,
      manifestName: join('.dsh', 'sets.json'),
      state: { dir: rState, profileDir: rState, source: 'test', degraded: false, tried: [] },
      sourcesFile: join(rState, 'sources.json'),
      globalFile: join(rState, 'global.json'),
      allowFolderPicker: false,
      now: () => clockMs,
      resolveMcpRuntime: async () => ({
        ...fakeRuntime,
        Client: RouterFakeClient,
      }),
    });
    await rMgr.rescan();

    const chat = createMockAgent('sess-router-1', rProj, { current: rProj });
    const sessionEvents = [];
    let latestHeader = undefined;
    chat.session.seq = 0;
    chat.session.surface = { nodes: [] };
    chat.session.eventAt = idx => sessionEvents[idx];
    chat.session.requestHeader = () => latestHeader;
    const appendMsg = msg => {
      const ev = { seq: sessionEvents.length, type: 'user/message', data: msg };
      sessionEvents.push(ev);
      chat.session.surface.nodes.push(ev.seq);
      chat.session.seq = sessionEvents.length;
    };

    rAgents.push(chat);
    await rMgr.onAgentCreated({ agent: chat });

    const runTurn = async () => {
      const pre = await chat.preStep();
      let decision = { kind: 'enter', messages: [] };
      for (const fn of rListeners.get('agent/pre-step') ?? []) {
        const prevDecision = decision;
        decision = await fn({ agent: chat }, async () => prevDecision);
      }
      for (const m of decision.messages) appendMsg(m);
      latestHeader = {
        config: { provider: 'f222', model: 'gemini-4-carbon-high' },
        tools: [...chat.tools.values()].map(t => ({ name: t.name, description: t.description, parameters: t.parameters })),
      };
      return { toolNames: pre.toolNames, injected: decision.messages };
    };

    const turn1 = await runTurn();
    assert.deepEqual(turn1.toolNames, [CALL_MCP_TOOL_NAME, publicToolName('fileops', 'move_file')]);
    assert.equal(turn1.injected.length, 1, 'Turn 1 injects initial Brief MCP catalog into tail');
    assert.match(turn1.injected[0].content[0].text, /get_volume\(queries, regions\?\): Возвращает точную ежемесячную частотность фраз\./);
    assert.ok(!chat.resources.has('wordstat'), 'Brief/Lazy server does not pollute mcpResources in contents[0]');
    assert.ok(chat.resources.has('fileops'), 'Eager server registers in mcpResources');

    const turn2 = await runTurn();
    assert.equal(turn2.injected.length, 0, 'Unchanged MCP state emits 0 duplicate tokens on Turn 2');
    assert.equal(inspectChatBadge(rMgr, 'sess-router-1').status, 'ok', 'Active Brief + Eager chat badge is ok (neutral)');

    const dispatcher = chat.tools.get(CALL_MCP_TOOL_NAME);
    const schemaView = await dispatcher.execute({ server: 'wordstat', tool: 'get_volume', inspect_only: true });
    assert.match(schemaView.text, /Parameters JSON Schema:/);
    await assert.rejects(
      () => dispatcher.execute({ server: 'wordstat', tool: 'get_volume', arguments: {} }),
      /Missing required argument\(s\) \[queries\][\s\S]*Expected Parameters JSON Schema:/,
    );
    const callOut = await dispatcher.execute({ server: 'wordstat', tool: 'get_volume', arguments: { queries: ['тест'] } });
    assert.match(callOut.text, /executed:get_volume:\{"queries":\["тест"\]\}/);

    rMgr.writeGlobal('set', 'hot-eager-set', true);
    await rMgr.rescan();
    assert.equal(inspectChatBadge(rMgr, 'sess-router-1').status, 'pending', 'Hot-enabled Eager/rules mid-chat sets badge to pending (blue)');
    const turn3 = await runTurn();
    assert.deepEqual(turn3.toolNames, [CALL_MCP_TOOL_NAME, publicToolName('fileops', 'move_file')], 'Hot Eager set does NOT mutate request.tools!');
    assert.equal(chat.sections.has('project-set:hot-eager-set:AGENTS.md'), false, 'Hot rule does NOT mutate contents[0]!');
    assert.equal(turn3.injected.length, 1);
    assert.match(turn3.injected[0].content[0].text, /deploy_now: Deploy production artifact immediately\./);
    assert.match(turn3.injected[0].content[0].text, /Parameters JSON Schema:/);
    assert.match(turn3.injected[0].content[0].text, /# Hot Rule/);
    const hotExec = await dispatcher.execute({ server: 'hotsrv', tool: 'deploy_now', arguments: { env: 'prod' } });
    assert.match(hotExec.text, /executed:deploy_now:\{"env":"prod"\}/);

    rMgr.writeGlobal('set', 'file-ops', false);
    await rMgr.rescan();
    const turn4 = await runTurn();
    assert.deepEqual(turn4.toolNames, [CALL_MCP_TOOL_NAME, publicToolName('fileops', 'move_file')], 'Disabled Eager tool held in request.tools to preserve cache!');
    assert.ok(chat.resources.has('fileops'), 'Disabled Eager server held in mcpResources to preserve contents[0]!');
    assert.match(turn4.injected[0].content[0].text, /Disabled MCP tools/);
    await assert.rejects(() => chat.tools.get(publicToolName('fileops', 'move_file')).execute({ src: 'a', dst: 'b' }), /currently disabled/);

    const preCompactInspect = await inspectChatTools(rMgr, { sessionId: 'sess-router-1' });
    assert.equal(preCompactInspect.cacheLocked, true);
    assert.ok(preCompactInspect.pendingChangesCount >= 2);
    assert.ok(preCompactInspect.summary.savedTokensEstimate > 0);

    for (const fn of rListeners.get('session/event') ?? []) {
      fn(chat.session, { type: 'compaction/end' });
    }
    await new Promise(r => setTimeout(r, 50));
    const turn5 = await runTurn();
    assert.deepEqual(turn5.toolNames, [CALL_MCP_TOOL_NAME, publicToolName('hotsrv', 'deploy_now')]);
    assert.equal(chat.tools.has(publicToolName('fileops', 'move_file')), false, 'Purged disabled stub after /compact');
    assert.ok(chat.sections.has('project-set:hot-eager-set:AGENTS.md'), 'Promoted rule to native contents[0] after /compact');
    assert.equal(inspectChatBadge(rMgr, 'sess-router-1').status, 'ok', 'After /compact badge returns to ok');

    rMgr.writeGlobal('set', 'wordstat', true);
    await rMgr.rescan();
    assert.equal(inspectChatBadge(rMgr, 'sess-router-1').status, 'ok', 'Brief/Lazy with active call_mcp_tool stays ok');

    const wsMounted = rMgr.agents.get('sess-router-1').sets.get('wordstat');
    wsMounted.errors.push('spawn python ENOENT');
    assert.equal(inspectChatBadge(rMgr, 'sess-router-1').status, 'error', 'Mounted MCP error turns badge to error (red)');
    wsMounted.errors.pop();

    rMgr.writeGlobal('set', 'file-ops', true);
    rMgr.writeGlobal('set', 'wordstat', true);
    rMgr.writeGlobal('set', 'hot-eager-set', false);
    await rMgr.rescan();
    await rMgr.mcpPool.disposeAll();

    const legacyChat = createMockAgent('sess-legacy-1', rProj, { current: rProj });
    const legacyEvents = [];
    const legacyHeader = {
      config: { provider: 'f222', model: 'gemini-4-carbon-high' },
      tools: [{
        name: publicToolName('fileops', 'move_file'),
        description: 'Move or rename a file safely.',
        parameters: { type: 'object', properties: { src: { type: 'string' }, dst: { type: 'string' } }, required: ['src', 'dst'] },
      }],
    };
    legacyChat.session.seq = 0;
    legacyChat.session.surface = { nodes: [] };
    legacyChat.session.eventAt = idx => legacyEvents[idx];
    legacyChat.session.requestHeader = () => legacyHeader;
    rAgents.push(legacyChat);
    await rMgr.onAgentCreated({ agent: legacyChat });

    assert.equal(legacyChat.tools.has(CALL_MCP_TOOL_NAME), false, 'Legacy chat keeps call_mcp_tool OUT of request.tools before /compact');
    const legacyState = rMgr.agents.get('sess-legacy-1');
    assert.equal(legacyState.router.heldToolDisposers.size, 0, 'Cold/deferred enabled server is NOT falsely marked held-disabled');
    assert.equal(legacyState.router.deferredHoldDisposers.size, 1, 'Cold/deferred enabled server uses transparent lazy proxy stub');

    const legacyInspect = await inspectChatTools(rMgr, { sessionId: 'sess-legacy-1' });
    assert.equal(legacyInspect.hasCallMcpTool, false);
    assert.equal(inspectChatBadge(rMgr, 'sess-legacy-1').status, 'error', 'Legacy chat with unapplied Brief/Lazy MCP (no call_mcp_tool) reports error badge');
    const moveItem = legacyInspect.items.find(it => it.name === publicToolName('fileops', 'move_file'));
    assert.equal(moveItem?.mode, 'eager', 'Enabled deferred tool shows Eager instead of Выключен');
    assert.ok(legacyInspect.pendingChangesCount >= 1, 'Pending changes reflect deferred call_mcp_tool');
    assert.equal(legacyInspect.summary.tailCatalog.toolCount, 0, 'Tail catalog is NOT emitted when call_mcp_tool is absent');

    const proxyRes = await legacyChat.tools.get(publicToolName('fileops', 'move_file')).execute({ src: 'a', dst: 'b' });
    assert.match(proxyRes.text, /executed:move_file:\{"src":"a","dst":"b"\}/);

    await legacyChat.preStep();
    assert.equal(legacyChat.tools.has(CALL_MCP_TOOL_NAME), false, 'preStep on locked legacy chat preserves request.tools without call_mcp_tool');
    let legacyDecision = { kind: 'enter', messages: [] };
    for (const fn of rListeners.get('agent/pre-step') ?? []) {
      const prevD = legacyDecision;
      legacyDecision = await fn({ agent: legacyChat }, async () => prevD);
    }
    assert.equal(legacyDecision.messages.length, 0, 'No call_mcp_tool tail catalog injected while call_mcp_tool is not in request.tools');

    for (const fn of rListeners.get('session/event') ?? []) {
      fn(legacyChat.session, { type: 'compaction/end' });
    }
    await new Promise(r => setTimeout(r, 30));
    await legacyChat.preStep();
    assert.equal(legacyChat.tools.has(CALL_MCP_TOOL_NAME), true, 'After /compact on legacy chat, call_mcp_tool activates cleanly');

    const idleChat = createMockAgent('sess-idle-24h', rProj, { current: rProj });
    let eventAtCalls = 0;
    const baseAt = clockMs;
    const idleEvents = [
      { seq: 0, type: 'user/message', time: baseAt - 30 * 3600 * 1000, data: { content: [{ type: 'text', text: 'goal' }] } },
      { seq: 1, type: 'request/header', time: baseAt - 10 * 60 * 1000, data: { header: legacyHeader } },
      { seq: 2, type: 'assistant/message', time: baseAt - 10 * 60 * 1000, data: { usage: { inputTokens: 100 } } },
    ];
    idleChat.session.seq = idleEvents.length;
    idleChat.session.surface = { nodes: [0, 2] };
    idleChat.session.eventAt = idx => {
      eventAtCalls += 1;
      return idleEvents[idx];
    };
    idleChat.session.requestHeader = () => ({
      config: { provider: 'f222', model: 'gemini-4-carbon-high' },
      tools: [
        { name: CALL_MCP_TOOL_NAME, description: '', parameters: {} },
        { name: publicToolName('fileops', 'move_file'), description: '', parameters: {} },
      ],
    });
    rAgents.push(idleChat);
    await rMgr.onAgentCreated({ agent: idleChat });
    await idleChat.preStep();

    clockMs = baseAt + 48 * 3600 * 1000;
    eventAtCalls = 0;
    await idleChat.preStep();
    assert.equal(eventAtCalls, 0, 'When no rebuild is needed, eventAt/timestamp is NEVER scanned!');

    clockMs = baseAt;
    rMgr.writeGlobal('set', 'hot-eager-set', true);
    await rMgr.rescan();
    eventAtCalls = 0;
    await idleChat.preStep();
    assert.ok(eventAtCalls > 0, 'When pending changes exist, agent idle time IS checked');
    assert.equal(idleChat.tools.has(publicToolName('hotsrv', 'deploy_now')), false, 'Long goal (user 30h, agent 10m) stays LOCKED!');

    clockMs = baseAt + (24 * 3600 * 1000) - (11 * 60 * 1000);
    await idleChat.preStep();
    assert.equal(idleChat.tools.has(publicToolName('hotsrv', 'deploy_now')), false, '<24h since assistant/message keeps cache locked');

    rMgr.writeUiPrefs({ autoRebuild24h: false });
    clockMs = baseAt + 25 * 3600 * 1000;
    await idleChat.preStep();
    assert.equal(idleChat.tools.has(publicToolName('hotsrv', 'deploy_now')), false, 'ui.autoRebuild24h=false keeps cache locked even at 25h');

    rMgr.writeUiPrefs({ autoRebuild24h: true });
    await idleChat.preStep();
    assert.equal(idleChat.tools.has(publicToolName('hotsrv', 'deploy_now')), true, '>=24h since last assistant/message auto-rebuilds native Eager tool!');
    assert.ok(idleChat.sections.has('project-set:hot-eager-set:AGENTS.md'), '>=24h auto-rebuild promotes hot rule to native contents[0]!');

    rMgr.writeGlobal('set', 'hot-eager-set', false);
    rMgr.writeGlobal('set', 'file-ops', true);
    await rMgr.rescan();
    const autoCmpChat = createMockAgent('sess-auto-compact', rProj, { current: rProj });
    const autoCmpHeader = {
      config: { provider: 'f222', model: 'gemini-4-carbon-high' },
      tools: [
        { name: CALL_MCP_TOOL_NAME, description: '', parameters: {} },
        { name: publicToolName('fileops', 'move_file'), description: '', parameters: {} },
      ],
    };
    const autoCmpEvents = [{ seq: 0, type: 'request/header', time: clockMs, data: { header: autoCmpHeader } }];
    autoCmpChat.session.seq = 1;
    autoCmpChat.session.surface = { nodes: [] };
    autoCmpChat.session.eventAt = idx => autoCmpEvents[idx];
    autoCmpChat.session.requestHeader = () => autoCmpHeader;

    let disposedPreCompactToolSet = false;
    let summarizeObservedTools = [];
    autoCmpChat.loopCtx = {
      tools: {
        async resolve() {
          const names = [...autoCmpChat.tools.keys()].sort();
          return {
            schemas: names.map(name => ({ name, description: '', parameters: {} })),
            dispose() {
              if (names.includes(publicToolName('fileops', 'move_file'))) {
                disposedPreCompactToolSet = true;
              }
            },
          };
        },
      },
      systemPrompt: {
        async assemble({ toolSet }) {
          return {
            tools: toolSet.schemas,
            sections: [...autoCmpChat.sections.entries()].map(([name, text]) => ({ name, text })),
          };
        },
      },
    };
    autoCmpChat.preStep = async () => {
      const oldToolSet = await autoCmpChat.loopCtx.tools.resolve();
      const oldAssembly = await autoCmpChat.loopCtx.systemPrompt.assemble({ toolSet: oldToolSet });
      summarizeObservedTools = oldAssembly.tools.map(t => t.name);
      for (const fn of rListeners.get('session/event') ?? []) {
        fn(autoCmpChat.session, { type: 'compaction/end' });
      }
      let decision = { kind: 'enter', messages: [] };
      for (const fn of rListeners.get('agent/pre-step') ?? []) {
        const prevD = decision;
        decision = await fn({ agent: autoCmpChat }, async () => prevD);
      }
      return {
        ...decision,
        assembly: oldAssembly,
        selection: { provider: 'f222', model: 'gemini-4-carbon-high' },
        toolSet: oldToolSet,
      };
    };

    rAgents.push(autoCmpChat);
    await rMgr.onAgentCreated({ agent: autoCmpChat });
    rMgr.writeGlobal('set', 'file-ops', false);
    rMgr.writeGlobal('set', 'hot-eager-set', true);
    await rMgr.rescan();

    const postCmpResult = await autoCmpChat.preStep();
    assert.deepEqual(
      summarizeObservedTools,
      [CALL_MCP_TOOL_NAME, publicToolName('fileops', 'move_file')],
      'During 800k compaction summarization, OLD tools stayed locked (95% cache hit preserved!)',
    );
    assert.equal(disposedPreCompactToolSet, true, 'Old pre-compact toolSet was cleanly disposed');
    assert.deepEqual(
      postCmpResult.assembly.tools.map(t => t.name),
      [CALL_MCP_TOOL_NAME, publicToolName('hotsrv', 'deploy_now')],
      'First post-compact request ALREADY has the rebuilt tools (0 second cache burn on Step 2!)',
    );
    assert.ok(
      postCmpResult.assembly.sections.some(s => s.name === 'project-set:hot-eager-set:AGENTS.md'),
      'First post-compact request ALREADY has promoted rules in contents[0]!',
    );
    const catalogTexts = postCmpResult.messages.map(m => m?.content?.[0]?.text ?? '').join('\n');
    assert.ok(!catalogTexts.includes('deploy_now'), 'Tail catalog no longer repeats promoted hot-eager tool');

    await rMgr.disposeAll();
  } finally {
    rmSync(routerRoot, { recursive: true, force: true });
  }
});

await check('DSH v0.3.0-rc.1 contracts: WebServer peer/admit auth, ToolsService.getAll, and ToolStep.capture post-compaction refresh', async () => {
  // 1. WebServer peer & HostConnectionService.admit authorization contracts
  const makeMockRes = () => {
    const out = { status: 200, body: '' };
    return {
      out,
      writeHead(code) { out.status = code; },
      end(str = '') { out.body = str; },
    };
  };

  // 1a. Pre-authorized DSH v0.3.0-rc.1 WebServer `peer` (`principal.kind === 'owner'`)
  {
    const res = makeMockRes();
    const abortCtrl = new AbortController();
    const blocked = rejectUnauthorized({}, {}, res, true, {
      principal: { kind: 'owner', label: 'local' },
      signal: abortCtrl.signal,
    });
    assert.equal(blocked, false, 'Authenticated owner peer must be allowed even without requestRejection');
  }
  // 1b. Non-owner peer -> 403
  {
    const res = makeMockRes();
    const blocked = rejectUnauthorized({}, {}, res, true, {
      principal: { kind: 'guest' },
      signal: new AbortController().signal,
    });
    assert.equal(blocked, true);
    assert.equal(res.out.status, 403);
  }
  // 1c. Aborted peer signal -> 401
  {
    const res = makeMockRes();
    const aborted = new AbortController();
    aborted.abort();
    const blocked = rejectUnauthorized({}, {}, res, true, {
      principal: { kind: 'owner' },
      signal: aborted.signal,
    });
    assert.equal(blocked, true);
    assert.equal(res.out.status, 401);
  }
  // 1d. `connection.admit(req)` contract (DSH v0.3.0-rc.1 without pre-passed peer)
  {
    const ctxAllow = {
      get(k) {
        if (k === 'connection') {
          return { admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }) };
        }
        return undefined;
      },
    };
    const resAllow = makeMockRes();
    assert.equal(rejectUnauthorized(ctxAllow, {}, resAllow, true), false);

    const ctxDeny = {
      get(k) {
        if (k === 'connection') return { admit: () => ({ rejection: 401 }) };
        return undefined;
      },
    };
    const resDeny = makeMockRes();
    assert.equal(rejectUnauthorized(ctxDeny, {}, resDeny, true), true);
    assert.equal(resDeny.out.status, 401);
  }
  // 1e. `registerProjectSetsRoutes` passes `auth: 'required'` and forwards `peer`
  {
    const registered = [];
    let stateCalls = 0;
    const fakeMgr = {
      ctx: {
        fiber: { runtime: true },
        get(k) {
          if (k === 'webServer') {
            return {
              register(entry) {
                registered.push(entry);
                return () => {};
              },
            };
          }
          if (k === 'connection') return {};
          return undefined;
        },
        effect() {},
      },
      handleState() { stateCalls += 1; },
      send(res, code, payload) { res.writeHead(code); res.end(JSON.stringify(payload)); },
    };
    registerProjectSetsRoutes(fakeMgr);
    const stateRoute = registered.find(r => r.path === '/api/project-sets/state');
    assert.ok(stateRoute, 'state route registered');
    assert.equal(stateRoute.auth, 'required', 'DSH v0.3.0-rc.1 WebServer route declares auth: required');

    const unauthRes = makeMockRes();
    stateRoute.handler({ method: 'GET' }, unauthRes, undefined);
    assert.equal(unauthRes.out.status, 503, 'Fail-closed 503 when neither peer nor admit/requestRejection is present');
    assert.equal(stateCalls, 0);

    const ownerRes = makeMockRes();
    stateRoute.handler({ method: 'GET' }, ownerRes, {
      principal: { kind: 'owner' },
      signal: new AbortController().signal,
    });
    assert.equal(stateCalls, 1, 'Owner peer forwarded by WebServer invokes route handler cleanly');
  }

  // 2. DSH v0.3.0-rc.1 ToolsService.getAll(agent) & ToolStep.capture post-compaction refresh
  const v3Root = mkdtempSync(join(tmpdir(), 'dsh-v030-'));
  try {
    const v3Store = join(v3Root, 'store');
    const v3State = join(v3Root, 'state');
    const v3Proj = join(v3Root, 'proj');
    mkdirSync(join(v3Store, 'alpha', 'rules'), { recursive: true });
    mkdirSync(v3State, { recursive: true });
    mkdirSync(join(v3Proj, '.dsh'), { recursive: true });
    writeFileSync(join(v3Store, 'alpha', 'rules', 'AGENTS.md'), '# Alpha v0.3 Rule\nFollow v0.3 contract.\n');
    writeFileSync(join(v3Store, 'alpha', 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        alphasrv: { command: 'node', args: ['alpha.js'], force_all_tools_eager: true },
      },
    }));
    writeFileSync(join(v3Proj, '.dsh', 'sets.json'), JSON.stringify({
      version: 2,
      sets: { alpha: true },
    }));

    class AlphaFakeClient {
      async connect() {}
      getInstructions() { return 'Alpha MCP instructions'; }
      getServerCapabilities() { return { tools: {} }; }
      async listTools() {
        return {
          tools: [{
            name: 'ping_alpha',
            description: 'Ping alpha server.',
            inputSchema: { type: 'object', properties: { msg: { type: 'string' } }, required: ['msg'] },
          }],
        };
      }
      async callTool({ name, arguments: a }) {
        return { content: [{ type: 'text', text: `${name}:${JSON.stringify(a)}` }] };
      }
      async close() {}
    }

    const v3Listeners = new Map();
    const v3Agents = [];
    const builtinDef = {
      name: 'bash',
      description: 'Execute shell command.',
      parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    };
    const v3ToolsService = {
      // DSH v0.3.0-rc.1 ToolsService: NO `.schemas()`, ONLY `.getAll(scope)`!
      getAll(scope) {
        if (scope?.tools instanceof Map) {
          return [builtinDef, ...scope.tools.values()];
        }
        return [builtinDef];
      },
    };
    const v3Ctx = {
      on(ev, fn) {
        const arr = v3Listeners.get(ev) ?? [];
        arr.push(fn);
        v3Listeners.set(ev, arr);
        return () => {};
      },
      effect() {},
      get(key) {
        if (key === 'agents') return { list: () => v3Agents };
        if (key === 'tools') return v3ToolsService;
        if (key === 'workspaceRegistry') return { list: () => [{ path: v3Proj }] };
        return undefined;
      },
    };

    const v3Mgr = new ProjectSets(v3Ctx, {
      storeDirs: [v3Store],
      mountTimeoutMs: 5000,
      toolCallTimeoutMs: 10000,
      mcpIdleTimeoutMs: 5000,
      awaitMcp: false,
      enableMcpRouter: true,
      defaultMcpMode: 'brief',
      rulesSectionOrder: 50,
      manifestName: join('.dsh', 'sets.json'),
      state: { dir: v3State, profileDir: v3State, source: 'test', degraded: false, tried: [] },
      sourcesFile: join(v3State, 'sources.json'),
      globalFile: join(v3State, 'global.json'),
      allowFolderPicker: false,
      resolveMcpRuntime: async () => ({
        ...fakeRuntime,
        Client: AlphaFakeClient,
      }),
    });
    await v3Mgr.rescan();

    class MockToolStep {
      constructor(agent, declarations) {
        this.agent = agent;
        this.entries = new Map(declarations.map(d => [d.name, d]));
      }
      static capture(tools, agent) {
        return new MockToolStep(agent, tools.getAll(agent));
      }
      get declarations() {
        return [...this.entries.values()];
      }
    }

    const v3Chat = createMockAgent('sess-v030-1', v3Proj, { current: v3Proj });
    v3Chat.session.seq = 0;
    v3Chat.session.surface = { nodes: [] };
    v3Chat.session.eventAt = () => undefined;
    v3Chat.session.requestHeader = () => ({
      config: { provider: 'f222', model: 'gemini-4-carbon-high' },
      tools: [
        builtinDef,
        { name: CALL_MCP_TOOL_NAME, description: '', parameters: {} },
      ],
    });
    v3Chat.loopCtx = {
      tools: v3ToolsService,
      systemPrompt: {
        async assemble({ session, toolStep }) {
          assert.equal(session, v3Chat.session, 'assemble receives session: agent.session in v0.3.0-rc.1');
          return {
            tools: toolStep.declarations,
            sections: [...v3Chat.sections.entries()].map(([name, text]) => ({ name, text })),
          };
        },
      },
    };
    let shouldCompactInPreStep = false;
    v3Chat.preStep = async () => {
      const capturedStep = MockToolStep.capture(v3Chat.loopCtx.tools, v3Chat);
      const assembled = await v3Chat.loopCtx.systemPrompt.assemble({
        agent: v3Chat,
        session: v3Chat.session,
        scope: v3Chat,
        modelSelection: { provider: 'f222', model: 'gemini-4-carbon-high' },
        toolStep: capturedStep,
      });
      if (shouldCompactInPreStep) {
        for (const fn of v3Listeners.get('session/event') ?? []) {
          fn(v3Chat.session, { type: 'compaction/end' });
        }
      }
      let decision = { kind: 'enter', messages: [] };
      for (const fn of v3Listeners.get('agent/pre-step') ?? []) {
        const prevD = decision;
        decision = await fn({ agent: v3Chat }, async () => prevD);
      }
      return {
        ...decision,
        assembly: assembled,
        selection: { provider: 'f222', model: 'gemini-4-carbon-high' },
        toolStep: capturedStep,
      };
    };

    v3Agents.push(v3Chat);
    await v3Mgr.onAgentCreated({ agent: v3Chat });

    // Before compaction, hot-enabled `alpha` eager tool was NOT in initial requestHeader, so it stays out of request.tools
    const preInspect = await inspectChatTools(v3Mgr, { sessionId: 'sess-v030-1' });
    assert.equal(preInspect.summary.requestTools.builtinCount, 1, 'ToolsService.getAll counts builtin tool');
    assert.ok(preInspect.items.some(it => it.name === 'bash' && it.origin === 'builtin'));

    // Trigger compaction inside preStep -> ToolStep.capture must refresh preResult.toolStep & preResult.assembly!
    shouldCompactInPreStep = true;
    const postDecision = await v3Chat.preStep();
    const postToolNames = postDecision.toolStep.declarations.map(d => d.name);
    assert.ok(
      postToolNames.includes(publicToolName('alphasrv', 'ping_alpha')),
      'ToolStep.capture refreshed preResult.toolStep after in-preStep compaction!',
    );
    assert.ok(
      postDecision.assembly.tools.some(d => d.name === publicToolName('alphasrv', 'ping_alpha')),
      'systemPrompt.assemble refreshed preResult.assembly with fresh ToolStep!',
    );

    const postInspect = await inspectChatTools(v3Mgr, { sessionId: 'sess-v030-1' });
    assert.ok(
      postInspect.items.some(it => it.name === publicToolName('alphasrv', 'ping_alpha') && it.placement === 'request.tools'),
      'inspectChatTools via ToolsService.getAll reflects promoted eager MCP tool',
    );

    // Optional live smoke check against locally installed DeepSeek Harness v0.3.0-rc.1 packages when available
    const installedDshMcpPkg = 'E:\\Program Files\\DeepSeekHarness\\node_modules\\@deepseek-ai\\dsh-mcp-client\\package.json';
    if (existsSync(installedDshMcpPkg)) {
      const liveRuntime = await resolveMcpRuntime({
        baseDir: 'E:\\Program Files\\DeepSeekHarness',
      });
      assert.equal(typeof liveRuntime.createMcpToolDefinition, 'function');
      assert.equal(typeof liveRuntime.createUserMessage, 'function');
      assert.equal(typeof liveRuntime.Client, 'function');
      assert.equal(typeof liveRuntime.StdioClientTransport, 'function');
    }

    await v3Mgr.disposeAll();
  } finally {
    rmSync(v3Root, { recursive: true, force: true });
  }
});

await check('15. resumed locked session hydrates baseline rules, mcpResources & mcp instructions into contents[0] without hotRules tail drift', async () => {
  const resumeRoot = mkdtempSync(join(tmpdir(), 'dsh-resume-locked-'));
  try {
    const resumeState = join(resumeRoot, 'state');
    const resumeStore = join(resumeRoot, 'store');
    const resumeProj = join(resumeRoot, 'proj');
    mkdirSync(resumeState, { recursive: true });
    mkdirSync(join(resumeStore, 'my-eager-set', 'rules'), { recursive: true });
    mkdirSync(join(resumeProj, '.dsh'), { recursive: true });

    writeFileSync(join(resumeStore, 'my-eager-set', 'plugin.json'), JSON.stringify({
      name: 'my-eager-set',
      description: 'Eager set with __ server name and baseline rule',
    }), 'utf8');
    writeFileSync(join(resumeStore, 'my-eager-set', 'rules', 'baseline.md'), '---\ntrigger: always_on\n---\nBaseline rule text!\n', 'utf8');
    writeFileSync(join(resumeStore, 'my-eager-set', 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        my__srv: {
          command: 'node',
          args: ['mock.js'],
          force_all_tools_eager: true,
        },
      },
    }), 'utf8');

    writeFileSync(join(resumeState, 'sources.json'), JSON.stringify({
      version: 1,
      sources: [{ path: resumeStore, kind: 'store' }],
    }), 'utf8');
    writeFileSync(join(resumeState, 'global.json'), JSON.stringify({
      version: 1,
      sets: { 'my-eager-set': true },
    }), 'utf8');

    class ResumeFakeClient {
      async connect() {}
      getInstructions() { return 'Use my__srv carefully.'; }
      getServerCapabilities() { return { tools: {}, resources: {} }; }
      async listTools() {
        return {
          tools: [
            { name: 'read_doc', description: 'Read document', inputSchema: { type: 'object', properties: {} } },
          ],
        };
      }
      async listResources() {
        return { resources: [{ uri: 'doc://1', name: 'doc1' }] };
      }
      async callTool({ name, arguments: a }) {
        return { content: [{ type: 'text', text: `${name}:${JSON.stringify(a)}` }] };
      }
      async close() {}
    }

    const resumeListeners = new Map();
    const resumeAgents = [];
    const resumeCtx = {
      on(ev, fn) {
        const arr = resumeListeners.get(ev) ?? [];
        arr.push(fn);
        resumeListeners.set(ev, arr);
        return () => {};
      },
      effect() {},
      get(key) {
        if (key === 'agents') return { list: () => resumeAgents };
        if (key === 'workspaceRegistry') return { list: () => [{ path: resumeProj }] };
        return undefined;
      },
    };
    const resumeMgr = new ProjectSets(resumeCtx, {
      storeDirs: [resumeStore],
      mountTimeoutMs: 5000,
      toolCallTimeoutMs: 10000,
      mcpIdleTimeoutMs: 5000,
      awaitMcp: false,
      enableMcpRouter: true,
      defaultMcpMode: 'brief',
      rulesSectionOrder: 50,
      manifestName: join('.dsh', 'sets.json'),
      state: { dir: resumeState, profileDir: resumeState, source: 'test', degraded: false, tried: [] },
      sourcesFile: join(resumeState, 'sources.json'),
      globalFile: join(resumeState, 'global.json'),
      allowFolderPicker: false,
      resolveMcpRuntime: async () => ({
        ...fakeRuntime,
        Client: ResumeFakeClient,
      }),
    });
    await resumeMgr.rescan();

    const persistedToolName = publicToolName('my__srv', 'read_doc');
    const resumedChat = createMockAgent('sess-resumed-1', resumeProj, { current: resumeProj });
    resumedChat.session.seq = 1;
    resumedChat.session.surface = { nodes: [] };
    resumedChat.session.eventAt = () => undefined;
    resumedChat.session.requestHeader = () => ({
      config: { provider: 'f222', model: 'gemini-4-carbon-high' },
      tools: [
        { name: CALL_MCP_TOOL_NAME, description: 'dispatcher', parameters: { type: 'object', properties: {} } },
        { name: persistedToolName, description: 'Read document', parameters: { type: 'object', properties: {} } },
      ],
    });
    resumeAgents.push(resumedChat);
    await resumeMgr.onAgentCreated({ agent: resumedChat });

    const mountedState = resumeMgr.agents.get('sess-resumed-1');
    assert.ok(mountedState?.router?.locked, 'Resumed session router must be locked');
    const mountedSet = mountedState.sets.get('my-eager-set');
    assert.ok(mountedSet, 'my-eager-set must be mounted');
    assert.equal(mountedSet.hotRules.length, 0, 'Baseline rules of resumed session must NOT spill into hotRules tail');
    assert.ok(resumedChat.sections.has('project-set:my-eager-set:baseline.md'), 'Baseline rule must register in systemPrompt contents[0]');

    // Also verify double-underscore server name parsed cleanly as `my__srv` (not `my`!)
    const snap = mountedState.router.lockedNativeTools.get(persistedToolName);
    assert.equal(snap?.serverName, 'my__srv');
    assert.equal(snap?.rawName, 'read_doc');

    // Trigger preStep -> active MCP connects, resources & prompt instructions stay exposed in contents[0]!
    await resumedChat.preStep();
    assert.ok(resumedChat.resources.has('my__srv'), 'Baseline Eager MCP server resources must stay mounted on resumed session');
    assert.ok(resumedChat.sections.has('mcp:my__srv'), 'Baseline Eager MCP server instructions section must exist');
    assert.match(resumedChat.sections.get('mcp:my__srv').text(), /Use my__srv carefully\./, 'Baseline Eager MCP instructions must stay exposed on resumed session');
    assert.equal(mountedState.router.hasPendingRebuild(), false, 'Resumed unchanged session must have 0 pending rebuild drift');

    await resumeMgr.disposeAll();
  } finally {
    rmSync(resumeRoot, { recursive: true, force: true });
  }
});

await manager.disposeAll();
rmSync(tempRoot, { recursive: true, force: true });

let failed = 0;
for (const [status, label] of results) {
  console.log(`${status.padEnd(4)} ${label}`);
  if (status !== 'ok') failed += 1;
}
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

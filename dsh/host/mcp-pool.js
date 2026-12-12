/**
 * Shared Host-level MCP connection pool for `@maximxr/dsh-project-sets`.
 *
 * Each unique MCP server configuration is launched ONCE at the Host level and shared
 * across every Agent whose project enables that set, with 100% scoped isolation via
 * `AGENT_MCP_PLUGIN` (`tools`, `mcpResources`, `systemPrompt`) and automatic idle GC.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getService, messageOf, setBoundedMap } from './util.js';

const MAX_PUBLIC_NAME_LENGTH = 64;
const INVALID_NAME_CHARS = /[^A-Za-z0-9_-]/g;
const HASH_LENGTH = 12;

const DEFAULT_STARTUP_TIMEOUT_MS = 20_000;
const DEFAULT_TOOL_CALL_TIMEOUT_MS = 180_000;
const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;
const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_INSTRUCTION_BYTES = 32_768;

const RECONNECT_INITIAL_MS = 500;
const RECONNECT_MAX_MS = 30_000;
const RECONNECT_MAX_ATTEMPTS = 10;

const CREDENTIAL_ENV_RE = /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL|COOKIE|PRIVATE)(?:$|_)/i;

/** Deterministic public tool name matching `@deepseek-ai/dsh-mcp-client`. */
export function publicToolName(serverName, rawName) {
  const joined = `mcp__${serverName}__${rawName}`;
  const normalized = joined.replace(INVALID_NAME_CHARS, '_');
  if (normalized === joined && normalized.length <= MAX_PUBLIC_NAME_LENGTH) return normalized;
  const hash = createHash('sha256').update(`${serverName}\0${rawName}`).digest('hex').slice(0, HASH_LENGTH);
  return `${normalized.slice(0, MAX_PUBLIC_NAME_LENGTH - HASH_LENGTH - 1)}_${hash}`;
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/**
 * Identity key for a shared MCP process.
 * `disabledTools` and `toolCallTimeoutMs` are excluded because they can vary per
 * consumer without requiring a separate OS process.
 */
export function serverPoolKey(config) {
  const identity = config.transport === 'streamable-http'
    ? {
        serverName: config.serverName,
        transport: 'streamable-http',
        url: config.url,
        headers: config.headers ?? {},
      }
    : {
        serverName: config.serverName,
        transport: 'stdio',
        command: config.command,
        args: config.args ?? [],
        env: config.env ?? {},
        cwd: config.cwd ?? '',
      };
  return `${config.serverName}:${createHash('sha256').update(stableStringify(identity)).digest('hex').slice(0, 16)}`;
}

function withDeadline(promise, ms, label, externalSignal) {
  if (externalSignal?.aborted) {
    promise.then(() => undefined, () => undefined);
    return Promise.reject(externalSignal.reason ?? new Error(`${label}: aborted`));
  }
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (externalSignal && onAbort) externalSignal.removeEventListener('abort', onAbort);
      fn(val);
    };
    const timer = setTimeout(() => {
      finish(rejectPromise, new Error(`${label} timed out after ${ms}ms`));
    }, Math.max(1, ms));
    timer.unref?.();
    let onAbort;
    if (externalSignal && typeof externalSignal.addEventListener === 'function') {
      onAbort = () => finish(rejectPromise, externalSignal.reason ?? new Error(`${label}: aborted`));
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
    promise.then(
      val => finish(resolvePromise, val),
      err => finish(rejectPromise, err instanceof Error ? err : new Error(String(err))),
    );
  });
}

function fallbackScrubbedParentEnv() {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v !== 'string') continue;
    if (k.startsWith('DSH_')) continue;
    if (CREDENTIAL_ENV_RE.test(k)) continue;
    out[k] = v;
  }
  return out;
}

function safeCtxProp(ctx, key) {
  if (!ctx) return undefined;
  try {
    return ctx[key];
  } catch {
    return undefined;
  }
}

function resolutionAnchors(ctx) {
  const anchors = [];
  const pushIfExists = filePath => {
    if (!filePath || !existsSync(filePath)) return;
    const normalized = resolve(filePath);
    if (!anchors.includes(normalized)) anchors.push(normalized);
  };

  const entry = typeof process.argv?.[1] === 'string' ? process.argv[1] : '';
  if (entry) {
    let dir = resolve(dirname(entry));
    for (let depth = 0; depth < 8; depth += 1) {
      pushIfExists(join(dir, 'node_modules', '@deepseek-ai', 'dsh-mcp-client', 'package.json'));
      pushIfExists(join(dir, '@deepseek-ai', 'dsh-mcp-client', 'package.json'));
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }

  for (const raw of [safeCtxProp(ctx, 'baseUrl'), safeCtxProp(ctx, 'baseDir'), process.env.DSH_PROFILE_DIR]) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let dir = raw.trim();
    if (dir.startsWith('file:')) {
      try { dir = fileURLToPath(dir); } catch { continue; }
    }
    dir = resolve(dir);
    for (let depth = 0; depth < 6; depth += 1) {
      pushIfExists(join(dir, 'node_modules', '@deepseek-ai', 'dsh-mcp-client', 'package.json'));
      pushIfExists(join(dir, 'package.json'));
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }

  return anchors;
}

export async function resolveMcpRuntime(ctx) {
  const loader = getService(ctx, 'loader');
  const anchors = resolutionAnchors(ctx);

  const loadSpec = async specifier => {
    if (loader !== undefined && typeof loader.import === 'function') {
      try {
        return await loader.import(specifier);
      } catch {
        /* fall through to anchor resolution */
      }
    }
    for (const anchor of anchors) {
      try {
        const req = createRequire(anchor);
        const resolvedPath = req.resolve(specifier);
        return await import(pathToFileURL(resolvedPath).href);
      } catch {
        /* try next anchor */
      }
    }
    return import(specifier);
  };

  const [mcpClientPkg, sdkClientPkg, sdkStdioPkg, subprocessPkg, llmPkg] = await Promise.all([
    loadSpec('@deepseek-ai/dsh-mcp-client'),
    loadSpec('@modelcontextprotocol/client'),
    loadSpec('@modelcontextprotocol/client/stdio'),
    loadSpec('@deepseek-ai/dsh-subprocess').catch(() => undefined),
    loadSpec('@deepseek-ai/dsh-llm').catch(() => undefined),
  ]);

  const createMcpToolDefinition = mcpClientPkg?.createMcpToolDefinition ?? mcpClientPkg?.default?.createMcpToolDefinition;
  const Client = sdkClientPkg?.Client ?? sdkClientPkg?.default?.Client;
  const StreamableHTTPClientTransport = sdkClientPkg?.StreamableHTTPClientTransport ?? sdkClientPkg?.default?.StreamableHTTPClientTransport;
  const StdioClientTransport = sdkStdioPkg?.StdioClientTransport ?? sdkStdioPkg?.default?.StdioClientTransport;
  const scrubbedParentEnv = subprocessPkg?.scrubbedParentEnv ?? subprocessPkg?.default?.scrubbedParentEnv ?? fallbackScrubbedParentEnv;
  const createUserMessage = llmPkg?.createUserMessage ?? llmPkg?.default?.createUserMessage ?? (input => Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: structuredClone(input.content),
    source: structuredClone(input.source),
  }));

  if (typeof createMcpToolDefinition !== 'function') {
    throw new Error('@deepseek-ai/dsh-mcp-client does not export createMcpToolDefinition');
  }
  if (typeof Client !== 'function' || typeof StdioClientTransport !== 'function') {
    throw new Error('@modelcontextprotocol/client runtime could not be resolved');
  }

  return {
    createMcpToolDefinition,
    createUserMessage,
    Client,
    StdioClientTransport,
    StreamableHTTPClientTransport,
    scrubbedParentEnv,
  };
}

const AGENT_MCP_PLUGIN = {
  name: 'project-sets-mcp-projection',
  inject: ['tools'],
  apply(scopeCtx, cfg) {
    const { binding } = cfg;
    binding.attachScope(scopeCtx);

    scopeCtx.inject(['mcpResources'], inner => {
      binding.attachResourcesService(inner.mcpResources);
    });

    scopeCtx.inject(['systemPrompt'], inner => {
      try {
        inner.systemPrompt.section({
          name: `mcp:${binding.serverName}`,
          order: inner.systemPrompt.getSectionOrder('MCP_SERVERS'),
          interpolate: false,
          text: () => binding.resolvePromptInstructions(),
        });
      } catch (error) {
        binding.reportError(`systemPrompt section failed: ${messageOf(error)}`);
      }
    });

    scopeCtx.effect(() => () => {
      binding.detachScope();
    }, `project-sets-mcp: ${binding.serverName}`);
  },
};

/** One Agent's live projection onto a `SharedMcpEntry`. */
export class AgentMcpBinding {
  constructor(entry, options) {
    this.entry = entry;
    this.serverName = options.serverName;
    this.disabledTools = new Set((options.disabledTools ?? []).map(String));
    this.toolCallTimeoutMs = options.toolCallTimeoutMs;
    this.isToolNativeEager = typeof options.isToolNativeEager === 'function' ? options.isToolNativeEager : undefined;
    this.shouldExposeResources = typeof options.shouldExposeResources === 'function' ? options.shouldExposeResources : undefined;
    this.getPromptInstructions = typeof options.getPromptInstructions === 'function' ? options.getPromptInstructions : undefined;
    this.onToolsChanged = typeof options.onToolsChanged === 'function' ? options.onToolsChanged : undefined;
    this.scopeCtx = undefined;
    this.mcpResourcesService = undefined;
    this.resourceDisposer = undefined;
    this.toolDefinitions = new Map();
    this.toolDisposers = new Map();
    this.fiber = undefined;
    this.mountPromise = undefined;
    this.scopeError = undefined;
    this.toolError = undefined;
    this.mountError = undefined;
    this.disposed = false;
  }

  get error() {
    return this.toolError ?? this.scopeError ?? this.mountError;
  }

  reportError(message) {
    this.scopeError = this.scopeError ? `${this.scopeError}; ${message}` : message;
  }

  resolvePromptInstructions() {
    if (this.getPromptInstructions !== undefined) {
      return this.getPromptInstructions(this) ?? '';
    }
    return this.entry.instructions;
  }

  attachResourcesService(mcpResources) {
    this.mcpResourcesService = mcpResources;
    this.syncResources();
  }

  clearResources() {
    if (typeof this.resourceDisposer === 'function') {
      const dispose = this.resourceDisposer;
      this.resourceDisposer = undefined;
      try { dispose(); } catch { /* scope may already be unwinding */ }
    }
  }

  syncResources() {
    if (this.disposed || this.mcpResourcesService === undefined) return;
    const wanted = this.shouldExposeResources ? this.shouldExposeResources(this) !== false : true;
    if (!wanted) {
      this.clearResources();
      return;
    }
    if (this.resourceDisposer !== undefined) return;
    try {
      this.resourceDisposer = this.mcpResourcesService.register(this.serverName, {
        request: (request, exec) => this.entry.requestResource(request, exec, this.toolCallTimeoutMs),
      });
    } catch (error) {
      this.reportError(`mcpResources registration failed: ${messageOf(error)}`);
    }
  }

  attachScope(scopeCtx) {
    this.scopeCtx = scopeCtx;
    this.syncTools();
  }

  detachScope() {
    this.clearResources();
    this.clearTools();
    this.toolDefinitions.clear();
    this.mcpResourcesService = undefined;
    this.scopeCtx = undefined;
  }

  clearTools() {
    for (const dispose of this.toolDisposers.values()) {
      try { dispose(); } catch { /* scope may already be unwinding */ }
    }
    this.toolDisposers.clear();
  }

  syncTools() {
    if (this.disposed || this.scopeCtx === undefined) return;
    const runtime = this.entry.pool.runtime;
    if (runtime === undefined) return;

    const rawTools = this.entry.tools;
    const nextDefs = new Map();
    try {
      for (const tool of rawTools) {
        if (this.disabledTools.has(tool.name)) continue;
        const publicName = publicToolName(this.serverName, tool.name);
        if (this.disabledTools.has(publicName)) continue;
        if (nextDefs.has(publicName)) continue;
        const def = runtime.createMcpToolDefinition(this.scopeCtx, {
          name: publicName,
          rawName: tool.name,
          description: tool.description ?? '',
          inputSchema: tool.inputSchema,
          outputSchema: tool.outputSchema,
          taskRequired: tool.execution?.taskSupport === 'required',
          call: (args, exec) => this.entry.callTool(tool.name, args, exec, this.toolCallTimeoutMs),
        });
        nextDefs.set(publicName, { rawTool: tool, rawName: tool.name, publicName, def });
      }

      this.toolDefinitions = nextDefs;
      this.clearTools();
      this.toolError = undefined;
      for (const [publicName, item] of nextDefs) {
        const exposeNatively = this.isToolNativeEager ? this.isToolNativeEager(item.rawName, publicName, item) === true : true;
        if (exposeNatively) {
          this.toolDisposers.set(publicName, this.scopeCtx.tools.register(item.def));
        }
      }
      this.syncResources();
      this.onToolsChanged?.(this);
    } catch (error) {
      this.clearTools();
      this.toolError = `tool registration failed: ${messageOf(error)}`;
    }
  }

  async mountInto(agent) {
    if (this.disposed) return undefined;
    if (this.fiber !== undefined) return this.fiber;
    if (this.mountPromise !== undefined) return this.mountPromise;

    this.entry.addBinding(this);
    const promise = Promise.resolve(agent.ctx.plugin(AGENT_MCP_PLUGIN, { binding: this }));
    this.mountPromise = promise;
    try {
      const fiber = await promise;
      if (this.disposed) {
        await fiber?.dispose?.().catch?.(() => undefined);
        return undefined;
      }
      this.mountError = undefined;
      this.fiber = fiber;
      return fiber;
    } catch (error) {
      this.mountError = messageOf(error);
      this.entry.removeBinding(this);
      throw error;
    } finally {
      if (this.mountPromise === promise) this.mountPromise = undefined;
    }
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.entry.removeBinding(this);
    const pending = this.mountPromise;
    const fiber = this.fiber;
    this.fiber = undefined;
    this.clearTools();
    if (fiber !== undefined) {
      try { await fiber.dispose?.(); } catch { /* agent scope may already be gone */ }
    } else if (pending !== undefined) {
      try {
        const lateFiber = await pending;
        await lateFiber?.dispose?.();
      } catch { /* ignore */ }
    }
  }
}

class SharedMcpEntry {
  constructor(pool, key, config) {
    this.pool = pool;
    this.key = key;
    this.serverName = config.serverName;
    this.config = config;

    this.status = 'idle';
    this.error = undefined;
    this.tools = [];
    this.instructions = '';
    this.connectedAt = undefined;
    this.failedAttempts = 0;
    this.retryAfter = 0;

    this.bindings = new Set();
    this.client = undefined;
    this.transport = undefined;
    this.generationId = 0;
    this.lifetime = undefined;

    this.connectPromise = undefined;
    this.reconnectTimer = undefined;
    this.idleTimer = undefined;
    this.disposed = false;
  }

  get consumerCount() {
    return this.bindings.size;
  }

  addBinding(binding) {
    this.cancelIdleTimer();
    this.bindings.add(binding);
  }

  removeBinding(binding) {
    this.bindings.delete(binding);
    if (this.bindings.size === 0 && !this.disposed) {
      this.scheduleIdleShutdown();
    }
  }

  cancelIdleTimer() {
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  cancelReconnectTimer() {
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  scheduleIdleShutdown() {
    this.cancelIdleTimer();
    const idleMs = this.pool.options.idleTimeoutMs;
    if (idleMs <= 0) {
      void this.shutdownIfUnused();
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      void this.shutdownIfUnused();
    }, idleMs);
    this.idleTimer.unref?.();
  }

  async shutdownIfUnused() {
    if (this.bindings.size > 0 || this.disposed) return;
    await this.closeConnection('idle');
    if (this.bindings.size === 0 && !this.disposed) {
      this.pool.evict(this.key, this);
    }
  }

  createTransport(runtime) {
    if (this.config.transport === 'streamable-http') {
      return new runtime.StreamableHTTPClientTransport(new URL(this.config.url), {
        requestInit: this.config.headers ? { headers: this.config.headers } : undefined,
      });
    }
    const env = {
      ...runtime.scrubbedParentEnv(),
      ...(this.config.env ?? {}),
    };
    return new runtime.StdioClientTransport({
      command: this.config.command,
      args: this.config.args ?? [],
      env,
      ...(this.config.cwd ? { cwd: this.config.cwd } : {}),
    });
  }

  notifyBindings() {
    for (const binding of this.bindings) {
      try {
        binding.syncTools();
      } catch (error) {
        binding.toolError = `tool sync failed: ${messageOf(error)}`;
      }
    }
  }

  async ensureConnected(timeoutMs = this.pool.options.startupTimeoutMs, signal, options = {}) {
    if (this.disposed) throw new Error(`MCP server "${this.serverName}" is closed`);
    if (this.status === 'connected' && this.client !== undefined) return;
    if (signal?.aborted) {
      throw signal.reason ?? new Error(`MCP "${this.serverName}" startup: aborted`);
    }

    if (!options.force && this.connectPromise === undefined && this.status === 'error' && Date.now() < this.retryAfter) {
      throw new Error(this.error || `MCP server "${this.serverName}" failed recently`);
    }

    this.cancelIdleTimer();
    const interruptedReconnect = this.reconnectTimer !== undefined;
    if (interruptedReconnect) {
      this.cancelReconnectTimer();
    }

    if (this.connectPromise === undefined) {
      const startupBudget = Math.max(timeoutMs ?? 0, this.pool.options.startupTimeoutMs);
      const rawAttempt = this.connectOnce(startupBudget);
      rawAttempt.catch(err => {
        if (interruptedReconnect && !this.disposed && this.bindings.size > 0 && this.reconnectTimer === undefined) {
          this.onConnectionLost(this.generationId, messageOf(err));
        }
      });
      const tracked = rawAttempt.finally(() => {
        if (this.connectPromise === tracked) this.connectPromise = undefined;
      });
      tracked.catch(() => undefined);
      this.connectPromise = tracked;
    }

    await withDeadline(this.connectPromise, timeoutMs, `MCP "${this.serverName}" startup`, signal);
  }

  async connectOnce(timeoutMs) {
    const genId = ++this.generationId;
    this.cancelReconnectTimer();
    this.status = this.failedAttempts > 0 ? 'reconnecting' : 'connecting';
    this.error = undefined;

    let runtime;
    try {
      runtime = await this.pool.ensureRuntime();
    } catch (error) {
      this.status = 'error';
      this.error = messageOf(error);
      throw error;
    }

    if (this.disposed || this.generationId !== genId) return;

    const lifetime = new AbortController();
    const client = new runtime.Client(
      { name: 'dsh-project-sets-pool', version: '1.2.28' },
      {
        capabilities: {},
        versionNegotiation: { mode: 'auto' },
        listChanged: {
          tools: {
            autoRefresh: false,
            debounceMs: 0,
            onChanged: () => { void this.refreshTools(genId); },
          },
        },
      },
    );

    let transport;
    try {
      transport = this.createTransport(runtime);
    } catch (error) {
      this.status = 'error';
      this.error = messageOf(error);
      throw error;
    }

    if (typeof transport?.close === 'function') {
      const origClose = transport.close.bind(transport);
      let closing;
      transport.close = () => (closing ??= origClose());
    }

    this.client = client;
    this.transport = transport;
    this.lifetime = lifetime;

    let closedNotified = false;
    let closeObserved = false;
    let closeReason = 'transport closed';
    const handleUnexpectedClose = reason => {
      if (this.disposed || this.generationId !== genId) return;
      closeObserved = true;
      closeReason = reason || 'transport closed';
      if (closedNotified) return;
      if (this.status === 'connected') {
        closedNotified = true;
        this.onConnectionLost(genId, closeReason);
      }
    };

    client.onclose = () => handleUnexpectedClose('connection closed');
    transport.onclose = () => handleUnexpectedClose('transport closed');

    const startedAt = Date.now();
    const remaining = () => Math.max(1000, timeoutMs - (Date.now() - startedAt));

    try {
      await withDeadline(
        client.connect(transport, { signal: lifetime.signal, timeout: remaining() }),
        remaining(),
        `MCP "${this.serverName}" connect`,
      );
      if (this.disposed || this.generationId !== genId) {
        await this.forceClosePair(client, transport, lifetime);
        return;
      }
      if (closeObserved) {
        throw new Error(`MCP "${this.serverName}" closed during connect (${closeReason})`);
      }

      const rawText = client.getInstructions?.()?.trimEnd?.() ?? '';
      const instructions = rawText ? `### MCP server: ${this.serverName}\n\n${rawText}` : '';
      if (Buffer.byteLength(instructions) > DEFAULT_MAX_INSTRUCTION_BYTES) {
        throw new Error(`server instructions exceed ${DEFAULT_MAX_INSTRUCTION_BYTES} bytes`);
      }

      const tools = await this.fetchTools(client, lifetime.signal, remaining());
      if (this.disposed || this.generationId !== genId) {
        await this.forceClosePair(client, transport, lifetime);
        return;
      }
      if (closeObserved) {
        throw new Error(`MCP "${this.serverName}" closed during tools/list (${closeReason})`);
      }

      this.tools = tools;
      this.instructions = instructions;
      this.pool.rememberMetadata(this.key, tools, instructions);
      this.connectedAt = Date.now();
      this.failedAttempts = 0;
      this.retryAfter = 0;
      this.status = 'connected';
      this.error = undefined;
      this.notifyBindings();
      if (this.bindings.size === 0 && !this.disposed) {
        this.scheduleIdleShutdown();
      }
    } catch (error) {
      if (this.generationId === genId) {
        this.client = undefined;
        this.transport = undefined;
        this.lifetime = undefined;
        this.status = 'error';
        this.error = messageOf(error);
        this.retryAfter = Date.now() + 5000;
        if (this.bindings.size === 0 && !this.disposed) {
          this.scheduleIdleShutdown();
        }
      }
      await this.forceClosePair(client, transport, lifetime);
      throw error;
    }
  }

  async fetchTools(client, signal, timeoutMs) {
    if (client.getServerCapabilities?.()?.tools === undefined) return [];
    const response = await withDeadline(
      client.listTools(undefined, { cacheMode: 'refresh', signal }),
      timeoutMs,
      `MCP "${this.serverName}" tools/list`,
    );
    return Array.isArray(response?.tools) ? response.tools : [];
  }

  async refreshTools(genId) {
    if (this.disposed || this.generationId !== genId || this.status !== 'connected' || !this.client) return;
    try {
      const tools = await this.fetchTools(this.client, this.lifetime?.signal, this.pool.options.startupTimeoutMs);
      if (this.disposed || this.generationId !== genId) return;
      this.tools = tools;
      this.pool.rememberMetadata(this.key, tools, this.instructions);
      this.notifyBindings();
    } catch (error) {
      this.pool.warn(`mcp-pool(${this.serverName}): tool refresh failed: ${messageOf(error)}`);
    }
  }

  onConnectionLost(genId, reason) {
    if (this.disposed || this.generationId !== genId) return;
    const wasConnectedAt = this.connectedAt;
    const prevClient = this.client;
    const prevTransport = this.transport;
    const prevLifetime = this.lifetime;
    this.client = undefined;
    this.transport = undefined;
    this.lifetime = undefined;
    this.connectedAt = undefined;

    void this.forceClosePair(prevClient, prevTransport, prevLifetime);

    if (this.bindings.size === 0) {
      this.status = 'idle';
      this.error = undefined;
      return;
    }

    if (wasConnectedAt !== undefined && Date.now() - wasConnectedAt >= RECONNECT_MAX_MS) {
      this.failedAttempts = 0;
    }
    this.failedAttempts += 1;

    if (this.failedAttempts > RECONNECT_MAX_ATTEMPTS) {
      this.status = 'error';
      this.error = `${reason}; gave up after ${RECONNECT_MAX_ATTEMPTS} reconnect attempts`;
      this.tools = [];
      this.instructions = '';
      this.notifyBindings();
      return;
    }

    const delayMs = Math.min(RECONNECT_MAX_MS, RECONNECT_INITIAL_MS * 2 ** (this.failedAttempts - 1));
    this.status = 'reconnecting';
    this.error = `${reason}; reconnecting in ${delayMs}ms (attempt ${this.failedAttempts}/${RECONNECT_MAX_ATTEMPTS})`;
    this.pool.warn(`mcp-pool(${this.serverName}): ${this.error}`);

    this.cancelReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.disposed || this.bindings.size === 0) return;
      void this.ensureConnected().catch(err => {
        if (!this.disposed && this.bindings.size > 0) {
          this.onConnectionLost(this.generationId, messageOf(err));
        }
      });
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  async forceClosePair(client, transport, lifetime) {
    try { lifetime?.abort(new Error('MCP connection closed')); } catch { /* ignore */ }
    const closeWork = async () => {
      try {
        if (client?.transport !== undefined) await client.close();
        else await transport?.close?.();
      } catch { /* ignore */ }
    };
    await withDeadline(closeWork(), this.pool.options.closeTimeoutMs, `MCP "${this.serverName}" close`).catch(() => undefined);
  }

  async closeConnection(nextStatus = 'idle') {
    this.generationId += 1;
    this.connectPromise = undefined;
    this.cancelReconnectTimer();
    this.cancelIdleTimer();
    const client = this.client;
    const transport = this.transport;
    const lifetime = this.lifetime;
    this.client = undefined;
    this.transport = undefined;
    this.lifetime = undefined;
    this.connectedAt = undefined;
    this.status = nextStatus;
    if (nextStatus === 'closed') this.disposed = true;
    await this.forceClosePair(client, transport, lifetime);
  }

  async restart(timeoutMs = this.pool.options.startupTimeoutMs) {
    if (this.disposed) return;
    this.failedAttempts = 0;
    this.retryAfter = 0;
    await this.closeConnection('idle');
    if (this.bindings.size > 0) {
      try {
        await this.ensureConnected(timeoutMs, undefined, { force: true });
      } catch (error) {
        this.tools = [];
        this.instructions = '';
        this.notifyBindings();
        throw error;
      }
    } else {
      this.tools = [];
      this.instructions = '';
      this.pool.evict(this.key, this);
    }
  }

  async callTool(rawName, args, exec, callTimeoutMs) {
    if (this.status !== 'connected' || this.client === undefined) {
      await this.ensureConnected(this.pool.options.startupTimeoutMs, exec?.signal);
    }
    const client = this.client;
    const lifetimeSignal = this.lifetime?.signal;
    if (client === undefined) {
      throw new Error(`MCP server "${this.serverName}" is disconnected`);
    }
    const signals = [exec?.signal, lifetimeSignal].filter(Boolean);
    const combinedSignal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    const effectiveTimeout = callTimeoutMs ?? this.config.toolCallTimeoutMs ?? this.pool.options.defaultToolCallTimeoutMs;
    const toolMeta = this.tools.find(t => t.name === rawName);
    return client.callTool(
      { name: rawName, arguments: args },
      {
        signal: combinedSignal,
        timeout: effectiveTimeout,
        ...(toolMeta ? { toolDefinition: toolMeta } : {}),
      },
    );
  }

  async requestResource(request, exec, callTimeoutMs) {
    if (this.status !== 'connected' || this.client === undefined) {
      await this.ensureConnected(this.pool.options.startupTimeoutMs, exec?.signal);
    }
    const client = this.client;
    const lifetimeSignal = this.lifetime?.signal;
    if (client === undefined) {
      throw new Error(`MCP server "${this.serverName}" is disconnected`);
    }
    const signals = [exec?.signal, lifetimeSignal].filter(Boolean);
    const combinedSignal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    const options = {
      signal: combinedSignal,
      timeout: callTimeoutMs ?? this.config.toolCallTimeoutMs ?? this.pool.options.defaultToolCallTimeoutMs,
    };
    const listable = client.getServerCapabilities?.()?.resources !== undefined;
    switch (request.method) {
      case 'resources/list':
        return listable
          ? await client.listResources(request.cursor === undefined ? undefined : { cursor: request.cursor }, options)
          : { resources: [] };
      case 'resources/templates/list':
        return listable
          ? await client.listResourceTemplates(request.cursor === undefined ? undefined : { cursor: request.cursor }, options)
          : { resourceTemplates: [] };
      case 'resources/read':
        return await client.readResource({ uri: request.uri }, options);
      default:
        throw new Error(`Unsupported MCP resource method: ${String(request?.method)}`);
    }
  }

  snapshot() {
    return {
      key: this.key,
      name: this.serverName,
      status: this.status,
      toolCount: this.tools.length,
      consumers: this.bindings.size,
      error: this.error,
    };
  }
}

export class SharedMcpPool {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this.options = {
      startupTimeoutMs: options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
      defaultToolCallTimeoutMs: options.defaultToolCallTimeoutMs ?? DEFAULT_TOOL_CALL_TIMEOUT_MS,
      closeTimeoutMs: options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS,
      idleTimeoutMs: options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
      resolveRuntime: options.resolveRuntime,
    };
    this.entries = new Map();
    this.metadataCache = new Map();
    this.runtime = undefined;
    this.runtimePromise = undefined;
    this.runtimeError = undefined;
    this.disposed = false;
  }

  warn(message) {
    try { this.ctx?.logger?.warn?.(message); } catch { /* ignore */ }
  }

  async ensureRuntime() {
    if (this.runtime !== undefined) return this.runtime;
    if (this.runtimePromise === undefined) {
      const resolver = this.options.resolveRuntime ?? (() => resolveMcpRuntime(this.ctx));
      this.runtimePromise = Promise.resolve().then(resolver).then(
        rt => {
          this.runtime = rt;
          this.runtimeError = undefined;
          return rt;
        },
        err => {
          this.runtimeError = messageOf(err);
          this.runtimePromise = undefined;
          throw err;
        },
      );
    }
    return this.runtimePromise;
  }

  getOrCreate(config) {
    const key = serverPoolKey(config);
    let entry = this.entries.get(key);
    if (entry === undefined || entry.disposed) {
      entry = new SharedMcpEntry(this, key, config);
      this.entries.set(key, entry);
    }
    return entry;
  }

  peek(config) {
    return this.entries.get(serverPoolKey(config));
  }

  evict(key, entry) {
    if (this.entries.get(key) === entry) {
      this.entries.delete(key);
    }
  }

  rememberMetadata(key, tools, instructions) {
    setBoundedMap(this.metadataCache, key, {
      tools: Array.isArray(tools) ? [...tools] : [],
      instructions: typeof instructions === 'string' ? instructions : '',
      updatedAt: Date.now(),
    }, 128);
  }

  cachedMetadata(configOrKey) {
    const key = typeof configOrKey === 'string' ? configOrKey : serverPoolKey(configOrKey);
    const live = this.entries.get(key);
    if (live !== undefined && live.status === 'connected') {
      return { tools: live.tools, instructions: live.instructions, live: true };
    }
    const cached = this.metadataCache.get(key);
    return cached ? { tools: cached.tools, instructions: cached.instructions, live: false } : undefined;
  }

  createBinding(server, extraOptions = {}) {
    const entry = this.getOrCreate(server.config);
    return new AgentMcpBinding(entry, {
      serverName: server.name,
      disabledTools: server.disabledTools,
      toolCallTimeoutMs: server.config.toolCallTimeoutMs,
      ...extraOptions,
    });
  }

  async restart(serverNameOrKey) {
    const targets = [];
    for (const entry of this.entries.values()) {
      if (!serverNameOrKey || entry.key === serverNameOrKey || entry.serverName === serverNameOrKey) {
        targets.push(entry);
      }
    }
    const results = [];
    await Promise.allSettled(targets.map(async entry => {
      try {
        await entry.restart(this.options.startupTimeoutMs);
        results.push({ name: entry.serverName, key: entry.key, ok: true, status: entry.status, toolCount: entry.tools.length });
      } catch (error) {
        results.push({ name: entry.serverName, key: entry.key, ok: false, status: entry.status, error: messageOf(error) });
      }
    }));
    return results;
  }

  snapshot() {
    return [...this.entries.values()]
      .map(entry => entry.snapshot())
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async disposeAll() {
    this.disposed = true;
    const entries = [...this.entries.values()];
    this.entries.clear();
    await Promise.allSettled(entries.map(entry => entry.closeConnection('closed')));
  }
}

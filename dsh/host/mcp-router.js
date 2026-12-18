/**
 * Cache-stable MCP router, `call_mcp_tool` dispatcher, durable tail `<system-reminder>`
 * catalog publisher, compaction listener, and per-chat tool context inspector
 * for `@maximxr/dsh-project-sets`.
 */
import { createHash } from 'node:crypto';
import { DEFAULT_GLOBAL_MCP_MODE, resolveToolExposureMode } from './catalog.js';
import { publicToolName } from './mcp-pool.js';
import { getService, messageOf } from './util.js';

export const CALL_MCP_TOOL_NAME = 'call_mcp_tool';
export const MCP_CATALOG_SOURCE_KIND = 'project-sets-mcp-catalog';
export const DEFAULT_IDLE_REBUILD_MS = 24 * 60 * 60 * 1000;

export const CALL_MCP_TOOL_DESCRIPTION =
  'Invoke a tool on an active MCP server, or pass inspect_only=true to read its parameter schema and instructions before calling.';

export const CALL_MCP_TOOL_PARAMETERS = Object.freeze({
  type: 'object',
  properties: {
    server: {
      type: 'string',
      description: 'MCP server name.',
    },
    tool: {
      type: 'string',
      description: 'Tool name on that server (without mcp__ prefix).',
    },
    arguments: {
      type: 'object',
      additionalProperties: true,
      description: 'Tool arguments object (omit when inspect_only is true).',
    },
    inspect_only: {
      type: 'boolean',
      description: 'Set true to return the full JSON parameter schema and server instructions without executing the tool.',
    },
  },
  required: ['server', 'tool'],
});

export function estimateTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) < 128) ascii += 1;
    else nonAscii += 1;
  }
  return Math.max(1, Math.ceil(ascii / 3.8 + nonAscii / 1.85));
}

export function utf8Bytes(text) {
  return typeof text === 'string' && text.length > 0 ? Buffer.byteLength(text, 'utf8') : 0;
}

function escapeReminderBody(text) {
  return String(text ?? '').replaceAll('</system-reminder>', '<\\/system-reminder>');
}

function firstSentence(text, maxChars = 140) {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  const match = /^(.+?[.!?])(?:\s|$)/.exec(normalized);
  const sentence = match ? match[1].trim() : normalized;
  if (sentence.length <= maxChars) return sentence;
  return `${sentence.slice(0, maxChars - 1).trimEnd()}…`;
}

function shortServerSummary(rawInstructions, setDescription) {
  const body = String(rawInstructions ?? '')
    .replace(/^###\s*MCP server:[^\n]*\n+/i, '')
    .trim();
  return firstSentence(body || setDescription || '', 110);
}

function formatParamSignature(inputSchema) {
  if (!inputSchema || typeof inputSchema !== 'object' || typeof inputSchema.properties !== 'object' || inputSchema.properties === null) {
    return '';
  }
  const req = new Set(Array.isArray(inputSchema.required) ? inputSchema.required : []);
  const keys = Object.keys(inputSchema.properties);
  const ordered = [
    ...keys.filter(k => req.has(k)),
    ...keys.filter(k => !req.has(k)).map(k => `${k}?`),
  ];
  return ordered.join(', ');
}

export function formatBriefToolLine(tool) {
  const sig = formatParamSignature(tool.inputSchema);
  const desc = firstSentence(tool.description, 140);
  return desc ? `- ${tool.name}(${sig}): ${desc}` : `- ${tool.name}(${sig})`;
}

export function formatHotEagerToolBlock(tool) {
  const desc = String(tool.description ?? '').replace(/\s+/g, ' ').trim();
  const schemaJson = JSON.stringify(tool.inputSchema ?? { type: 'object', properties: {} });
  return [
    `- ${tool.name}: ${desc || '(no description)'}`,
    `  Parameters JSON Schema: ${schemaJson}`,
  ].join('\n');
}

function normalizeLookupName(raw) {
  return String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function createHeldDisabledToolDefinition(snapshot) {
  return {
    name: snapshot.publicName,
    description: snapshot.description ?? '',
    parameters: snapshot.parameters ?? { type: 'object', properties: {} },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
      render: (_args, val) => [{ type: 'text', text: String(val?.text ?? '') }],
    },
    async execute() {
      throw new Error(
        `MCP server "${snapshot.serverName}" (tool "${snapshot.rawName}") is currently disabled in Project Plugins for this chat.`,
      );
    },
  };
}

function execSignalOf(exec) {
  return exec?.signal ?? exec?.abort?.signal;
}

function createDeferredNativeProxyDefinition(router, snapshot) {
  const projections = new WeakMap();
  return {
    name: snapshot.publicName,
    description: snapshot.description ?? '',
    parameters: snapshot.parameters ?? { type: 'object', properties: {} },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
      render: (_args, val) => [{ type: 'text', text: String(val?.text ?? '') }],
    },
    projectContent(exec, result) {
      const projected = projections.get(exec);
      if (projected === undefined) return undefined;
      projections.delete(exec);
      if (result?.isError) return undefined;
      return projected;
    },
    async execute(rawArgs, exec) {
      await router.manager.ensureAgentActiveMounts(router.agent, router.state);
      const { item } = await router.resolveTargetTool(snapshot.serverName, snapshot.publicName || snapshot.rawName, execSignalOf(exec));
      const argsObj = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
      const value = await item.def.execute(argsObj, exec);
      const rendered = item.def.output.render(argsObj, value);
      if (typeof item.def.projectContent === 'function' && exec) {
        const projected = item.def.projectContent(exec, {
          isError: false,
          value,
          content: rendered,
        });
        if (Array.isArray(projected)) {
          projections.set(exec, projected);
        }
      }
      const txt = rendered.map(b => (b?.type === 'text' ? b.text : '')).filter(Boolean).join('\n');
      return { text: txt || `(${item.rawName} completed)` };
    },
  };
}

const ROUTER_SCOPE_PLUGIN = {
  name: 'project-sets-mcp-router',
  inject: ['tools'],
  apply(scopeCtx, cfg) {
    const { router } = cfg;
    router.attachScope(scopeCtx);
    scopeCtx.inject(['mcpResources'], inner => {
      router.attachResourcesService(inner.mcpResources);
    });
    scopeCtx.inject(['systemPrompt'], inner => {
      router.attachSystemPromptService(inner.systemPrompt);
    });
    scopeCtx.effect(() => () => {
      router.detachScope();
    }, 'project-sets-mcp-router: scope');
  },
};

export class AgentMcpRouter {
  constructor(manager, agent, state) {
    this.manager = manager;
    this.agent = agent;
    this.state = state;
    this.scopeCtx = undefined;
    this.fiber = undefined;
    this.mountPromise = undefined;
    this.disposed = false;

    this.dispatcherDisposer = undefined;
    this.heldToolDisposers = new Map();
    this.deferredHoldDisposers = new Map();
    this.mcpResourcesService = undefined;
    this.systemPromptService = undefined;
    this.heldResourceDisposers = new Map();
    this.heldPromptSectionDisposers = new Map();

    // Prefix-cache state
    this.locked = false;
    this.hydratedNeedsBaseline = false;
    this.hydratedInstructionServers = new Set();
    this.hasCallMcpTool = true;
    this.lockedNativeTools = new Map();
    this.lockedResourceServers = new Set();
    this.lockedMcpInstructions = new Map();
    this.lockedRuleSections = new Map();
    this.lastTimeScanSeq = 0;
    this.cachedLastAssistantTimeMs = undefined;
    this.cachedLastHeaderTimeMs = undefined;

    this.hydrateFromSessionHeader();
  }

  hydrateFromSessionHeader() {
    let header;
    try {
      header = this.agent?.session?.requestHeader?.();
    } catch {
      header = undefined;
    }
    if (!header) {
      this.locked = false;
      this.hydratedNeedsBaseline = false;
      this.hasCallMcpTool = true;
      return;
    }

    this.locked = true;
    this.hydratedNeedsBaseline = true;
    const tools = Array.isArray(header.tools) ? header.tools : [];
    this.hasCallMcpTool = tools.some(t => t?.name === CALL_MCP_TOOL_NAME);

    // Build known catalog server definitions sorted by longest server name first
    // so server names containing `__` and >64-char SHA-hashed tool names resolve accurately.
    const knownServers = [];
    const seenServerNames = new Set();
    for (const setEntry of this.manager?.catalog ?? []) {
      for (const srv of setEntry?.serverDefs ?? []) {
        if (!srv?.name || seenServerNames.has(srv.name)) continue;
        seenServerNames.add(srv.name);
        const sanitizedSrv = srv.name.replace(/[^A-Za-z0-9_-]/g, '_');
        knownServers.push({ srv, sanitizedSrv, setId: setEntry.id });
      }
    }
    knownServers.sort((a, b) => b.sanitizedSrv.length - a.sanitizedSrv.length);

    for (const tool of tools) {
      if (!tool || typeof tool.name !== 'string' || !tool.name.startsWith('mcp__')) continue;
      let serverGuess;
      let rawGuess;
      let matchedSetId;
      let matchedSrv;

      for (const cand of knownServers) {
        const prefix = `mcp__${cand.sanitizedSrv}__`;
        const truncatedPrefix = prefix.length > 51 ? prefix.slice(0, 51) : '';
        if (tool.name.startsWith(prefix) || (truncatedPrefix && tool.name.startsWith(truncatedPrefix))) {
          serverGuess = cand.srv.name;
          rawGuess = tool.name.startsWith(prefix)
            ? (tool.name.slice(prefix.length) || tool.name)
            : tool.name;
          matchedSetId = cand.setId;
          matchedSrv = cand.srv;
          const cachedMeta = this.manager?.mcpPool?.cachedMetadata?.(cand.srv.poolKey);
          if (Array.isArray(cachedMeta?.tools)) {
            const exactRaw = cachedMeta.tools.find(rt => publicToolName(cand.srv.name, rt.name) === tool.name);
            if (exactRaw?.name) rawGuess = exactRaw.name;
          }
          break;
        }
        const cachedMeta = this.manager?.mcpPool?.cachedMetadata?.(cand.srv.poolKey);
        if (Array.isArray(cachedMeta?.tools)) {
          const exactRaw = cachedMeta.tools.find(rt => publicToolName(cand.srv.name, rt.name) === tool.name);
          if (exactRaw?.name) {
            serverGuess = cand.srv.name;
            rawGuess = exactRaw.name;
            matchedSetId = cand.setId;
            matchedSrv = cand.srv;
            break;
          }
        }
      }

      if (!serverGuess) {
        const parts = tool.name.slice(5).split('__');
        serverGuess = parts[0] || 'mcp';
        rawGuess = parts.slice(1).join('__') || tool.name;
      }

      this.lockedNativeTools.set(tool.name, {
        publicName: tool.name,
        rawName: rawGuess,
        serverName: serverGuess,
        setId: matchedSetId,
        description: tool.description ?? '',
        parameters: tool.parameters ? structuredClone(tool.parameters) : { type: 'object', properties: {} },
      });

      // Any server with eager native tools in the persisted session header had its resources
      // and server prompt instructions exposed in the baseline prefix (`contents[0]`).
      this.lockedResourceServers.add(serverGuess);
      this.hydratedInstructionServers.add(serverGuess);
      if (matchedSrv !== undefined && !this.lockedMcpInstructions.has(serverGuess)) {
        const cachedMeta = this.manager?.mcpPool?.cachedMetadata?.(matchedSrv.poolKey);
        if (cachedMeta?.instructions) {
          this.lockedMcpInstructions.set(serverGuess, cachedMeta.instructions);
        }
      }
    }
  }

  completeHydratedBaseline() {
    if (!this.hydratedNeedsBaseline) return;
    this.hydratedNeedsBaseline = false;
    for (const mounted of this.state.sets.values()) {
      for (const sec of mounted.registeredRuleSections ?? []) {
        if (!this.lockedRuleSections.has(sec.name)) {
          this.lockedRuleSections.set(sec.name, { name: sec.name, order: sec.order, text: sec.text });
        }
      }
      for (const record of mounted.mcp) {
        const srv = record.server;
        const srvName = record.binding?.serverName ?? srv?.name ?? record.name;
        if (!srvName || !this.hydratedInstructionServers.has(srvName) || this.lockedMcpInstructions.has(srvName)) continue;
        const liveInstr = record.binding?.entry?.instructions
          || (srv?.poolKey ? this.manager?.mcpPool?.cachedMetadata?.(srv.poolKey)?.instructions : '');
        if (liveInstr) {
          this.lockedMcpInstructions.set(srvName, liveInstr);
        }
      }
    }
  }

  async ensureMounted() {
    if (this.disposed) return undefined;
    if (this.fiber !== undefined) return this.fiber;
    if (this.mountPromise !== undefined) return this.mountPromise;
    const promise = Promise.resolve(this.agent.ctx.plugin(ROUTER_SCOPE_PLUGIN, { router: this }));
    this.mountPromise = promise;
    try {
      const fiber = await promise;
      if (this.disposed) {
        await fiber?.dispose?.().catch?.(() => undefined);
        return undefined;
      }
      this.fiber = fiber;
      return fiber;
    } finally {
      if (this.mountPromise === promise) this.mountPromise = undefined;
    }
  }

  attachScope(scopeCtx) {
    this.scopeCtx = scopeCtx;
    this.syncDispatcherTool();
    this.syncHeldTools();
  }

  attachResourcesService(mcpResources) {
    this.mcpResourcesService = mcpResources;
    this.syncHeldResourcesAndSections();
  }

  attachSystemPromptService(systemPrompt) {
    this.systemPromptService = systemPrompt;
    this.syncHeldResourcesAndSections();
  }

  detachScope() {
    if (typeof this.dispatcherDisposer === 'function') {
      try { this.dispatcherDisposer(); } catch {}
      this.dispatcherDisposer = undefined;
    }
    for (const dispose of this.heldToolDisposers.values()) {
      try { dispose(); } catch {}
    }
    this.heldToolDisposers.clear();
    for (const dispose of this.deferredHoldDisposers.values()) {
      try { dispose(); } catch {}
    }
    this.deferredHoldDisposers.clear();
    for (const dispose of this.heldResourceDisposers.values()) {
      try { dispose(); } catch {}
    }
    this.heldResourceDisposers.clear();
    for (const dispose of this.heldPromptSectionDisposers.values()) {
      try { dispose(); } catch {}
    }
    this.heldPromptSectionDisposers.clear();
    this.mcpResourcesService = undefined;
    this.systemPromptService = undefined;
    this.scopeCtx = undefined;
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const pending = this.mountPromise;
    const fiber = this.fiber;
    this.fiber = undefined;
    this.detachScope();
    if (fiber !== undefined) {
      try { await fiber.dispose?.(); } catch {}
    } else if (pending !== undefined) {
      try {
        const late = await pending;
        await late?.dispose?.();
      } catch {}
    }
  }

  buildDispatcherDefinition() {
    const router = this;
    const projections = new WeakMap();
    return {
      name: CALL_MCP_TOOL_NAME,
      description: CALL_MCP_TOOL_DESCRIPTION,
      parameters: CALL_MCP_TOOL_PARAMETERS,
      output: {
        schema: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            structured: {},
          },
          required: ['text'],
          additionalProperties: false,
        },
        render(_args, value) {
          return [{ type: 'text', text: String(value?.text ?? '') }];
        },
      },
      presentCall(args) {
        const srv = typeof args?.server === 'string' && args.server.trim() ? args.server.trim() : 'mcp';
        const tl = typeof args?.tool === 'string' && args.tool.trim() ? args.tool.trim() : 'tool';
        if (args?.inspect_only === true) {
          return { card: 'generic', title: `MCP schema: ${srv} / ${tl}`, kind: 'read' };
        }
        return {
          card: 'generic',
          title: `MCP: ${srv} / ${tl}`,
          kind: 'execute',
          ...(args?.arguments !== undefined ? { rawInput: args.arguments } : {}),
        };
      },
      projectContent(exec, result) {
        const projected = projections.get(exec);
        if (projected === undefined) return undefined;
        projections.delete(exec);
        if (result?.isError) return undefined;
        return projected;
      },
      async execute(rawArgs, exec) {
        return router.executeCallMcpTool(rawArgs, exec, projections);
      },
    };
  }

  syncDispatcherTool() {
    if (this.disposed || this.scopeCtx === undefined) return;
    if (this.hasCallMcpTool) {
      if (this.dispatcherDisposer === undefined) {
        try {
          this.dispatcherDisposer = this.scopeCtx.tools.register(this.buildDispatcherDefinition());
        } catch (error) {
          this.manager.ctx?.logger?.warn?.(`project-sets: failed to register ${CALL_MCP_TOOL_NAME}: ${messageOf(error)}`);
        }
      }
    } else if (this.dispatcherDisposer !== undefined) {
      try { this.dispatcherDisposer(); } catch {}
      this.dispatcherDisposer = undefined;
    }
  }

  resolveModeContext(precomputed = undefined) {
    if (precomputed !== undefined) return precomputed;
    const now = Date.now();
    if (
      this._cachedModeCtx !== undefined
      && this._cachedModeCtx.project === this.state.project
      && (now - this._cachedModeCtx.at) < 250
    ) {
      return this._cachedModeCtx.value;
    }
    const shared = this.manager.prepareManifestContext();
    const manifest = this.manager.readManifest(this.state.project, shared.skills, shared);
    const value = { shared, manifest };
    this._cachedModeCtx = { project: this.state.project, at: now, value };
    return value;
  }

  invalidateModeContext() {
    this._cachedModeCtx = undefined;
  }

  desiredToolMode(setId, serverDef, rawToolName, precomputed = undefined) {
    const { shared, manifest } = this.resolveModeContext(precomputed);
    const setKey = String(setId ?? '').toLowerCase();
    const setEffective = manifest.mcpModeView?.[setKey]?.effective;
    const defaultMode = shared.global.defaultMcpMode ?? DEFAULT_GLOBAL_MCP_MODE;
    return resolveToolExposureMode(serverDef, rawToolName, setEffective, defaultMode);
  }

  shouldExposeToolNatively(setId, serverDef, rawName, publicName) {
    if (this.locked) {
      return this.lockedNativeTools.has(publicName);
    }
    return this.desiredToolMode(setId, serverDef, rawName) === 'eager';
  }

  shouldExposeServerResources(setId, serverDef, binding) {
    if (this.locked) {
      return this.lockedResourceServers.has(binding.serverName);
    }
    const rawTools = binding.entry?.tools ?? [];
    return rawTools.some(t => !binding.disabledTools.has(t.name) && this.desiredToolMode(setId, serverDef, t.name) === 'eager');
  }

  resolveServerPromptInstructions(setId, serverDef, binding) {
    const serverName = binding.serverName;
    if (this.locked) {
      if (!this.lockedMcpInstructions.has(serverName) && this.hydratedInstructionServers.has(serverName)) {
        const hydratedInstr = binding.entry?.instructions ?? '';
        if (hydratedInstr) {
          this.lockedMcpInstructions.set(serverName, hydratedInstr);
        }
      }
      return this.lockedMcpInstructions.get(serverName) ?? '';
    }
    const rawTools = binding.entry?.tools ?? [];
    const hasEager = rawTools.some(t => !binding.disabledTools.has(t.name) && this.desiredToolMode(setId, serverDef, t.name) === 'eager');
    return hasEager ? (binding.entry?.instructions ?? '') : '';
  }

  syncHeldTools() {
    if (this.disposed || this.scopeCtx === undefined) return;
    if (!this.locked) {
      for (const dispose of this.heldToolDisposers.values()) {
        try { dispose(); } catch {}
      }
      this.heldToolDisposers.clear();
      for (const dispose of this.deferredHoldDisposers.values()) {
        try { dispose(); } catch {}
      }
      this.deferredHoldDisposers.clear();
      return;
    }

    const activeNativeNames = new Set();
    const enabledServerNames = new Set();
    for (const mounted of this.state.sets.values()) {
      for (const record of mounted.mcp) {
        const srvName = record.server?.name ?? record.name;
        if (srvName) enabledServerNames.add(srvName);
        const binding = record.binding;
        if (!binding || binding.disposed) continue;
        for (const publicName of binding.toolDisposers.keys()) {
          activeNativeNames.add(publicName);
        }
      }
    }

    for (const [publicName, dispose] of [...this.heldToolDisposers.entries()]) {
      const snap = this.lockedNativeTools.get(publicName);
      if (!snap || activeNativeNames.has(publicName) || enabledServerNames.has(snap.serverName)) {
        try { dispose(); } catch {}
        this.heldToolDisposers.delete(publicName);
      }
    }

    for (const [publicName, dispose] of [...this.deferredHoldDisposers.entries()]) {
      const snap = this.lockedNativeTools.get(publicName);
      if (!snap || activeNativeNames.has(publicName) || !enabledServerNames.has(snap.serverName)) {
        try { dispose(); } catch {}
        this.deferredHoldDisposers.delete(publicName);
      }
    }

    for (const [publicName, snapshot] of this.lockedNativeTools.entries()) {
      if (activeNativeNames.has(publicName)) continue;
      if (enabledServerNames.has(snapshot.serverName)) {
        if (this.deferredHoldDisposers.has(publicName)) continue;
        try {
          const proxyStub = createDeferredNativeProxyDefinition(this, snapshot);
          this.deferredHoldDisposers.set(publicName, this.scopeCtx.tools.register(proxyStub));
        } catch {}
      } else {
        if (this.heldToolDisposers.has(publicName)) continue;
        try {
          const stub = createHeldDisabledToolDefinition(snapshot);
          this.heldToolDisposers.set(publicName, this.scopeCtx.tools.register(stub));
        } catch {
          /* ignore if global/foreign layer already owns this exact name */
        }
      }
    }

    this.syncHeldResourcesAndSections();
  }

  syncHeldResourcesAndSections() {
    if (this.disposed) return;
    if (!this.locked) {
      for (const dispose of this.heldResourceDisposers.values()) {
        try { dispose(); } catch {}
      }
      this.heldResourceDisposers.clear();
      for (const dispose of this.heldPromptSectionDisposers.values()) {
        try { dispose(); } catch {}
      }
      this.heldPromptSectionDisposers.clear();
      return;
    }

    const activeResourceServers = new Set();
    const activeMcpServers = new Set();
    const activeRuleSectionNames = new Set();

    for (const mounted of this.state.sets.values()) {
      for (const secName of mounted.registeredRuleSectionNames ?? []) {
        activeRuleSectionNames.add(secName);
      }
      for (const record of mounted.mcp) {
        const binding = record.binding;
        if (!binding || binding.disposed) continue;
        activeMcpServers.add(binding.serverName);
        if (binding.resourceDisposer !== undefined) {
          activeResourceServers.add(binding.serverName);
        }
      }
    }

    if (this.mcpResourcesService !== undefined) {
      for (const [srvName, dispose] of [...this.heldResourceDisposers.entries()]) {
        if (!this.lockedResourceServers.has(srvName) || activeResourceServers.has(srvName)) {
          try { dispose(); } catch {}
          this.heldResourceDisposers.delete(srvName);
        }
      }
      for (const srvName of this.lockedResourceServers) {
        if (activeResourceServers.has(srvName) || this.heldResourceDisposers.has(srvName)) continue;
        try {
          const d = this.mcpResourcesService.register(srvName, {
            async request() {
              throw new Error(`MCP server "${srvName}" is currently disabled in Project Plugins.`);
            },
          });
          this.heldResourceDisposers.set(srvName, d);
        } catch {}
      }
    }

    if (this.systemPromptService !== undefined) {
      const wantedPromptHolders = new Map();
      for (const [srvName, text] of this.lockedMcpInstructions.entries()) {
        if (!activeMcpServers.has(srvName) && text) {
          wantedPromptHolders.set(`mcp:${srvName}`, {
            name: `mcp:${srvName}`,
            order: this.systemPromptService.getSectionOrder?.('MCP_SERVERS') ?? 3100,
            text,
          });
        }
      }
      for (const [secName, sec] of this.lockedRuleSections.entries()) {
        if (!activeRuleSectionNames.has(secName)) {
          wantedPromptHolders.set(secName, sec);
        }
      }

      for (const [secName, dispose] of [...this.heldPromptSectionDisposers.entries()]) {
        if (!wantedPromptHolders.has(secName)) {
          try { dispose(); } catch {}
          this.heldPromptSectionDisposers.delete(secName);
        }
      }
      for (const [secName, sec] of wantedPromptHolders.entries()) {
        if (this.heldPromptSectionDisposers.has(secName)) continue;
        try {
          const d = this.systemPromptService.section({
            name: sec.name,
            order: sec.order,
            interpolate: false,
            text: sec.text,
          });
          this.heldPromptSectionDisposers.set(secName, d);
        } catch {}
      }
    }
  }

  refreshBindings() {
    if (this.disposed) return;
    this.syncDispatcherTool();
    for (const mounted of this.state.sets.values()) {
      for (const record of mounted.mcp) {
        if (record.binding && !record.binding.disposed) {
          record.binding.syncTools();
        }
      }
    }
    this.syncHeldTools();
  }

  captureBaselineAndLock() {
    if (this.locked) {
      this.refreshBindings();
      return;
    }

    this.hasCallMcpTool = true;
    this.syncDispatcherTool();

    this.lockedNativeTools.clear();
    this.lockedResourceServers.clear();
    this.lockedMcpInstructions.clear();
    this.lockedRuleSections.clear();

    for (const mounted of this.state.sets.values()) {
      for (const sec of mounted.registeredRuleSections ?? []) {
        this.lockedRuleSections.set(sec.name, { name: sec.name, order: sec.order, text: sec.text });
      }
      for (const record of mounted.mcp) {
        const binding = record.binding;
        if (!binding || binding.disposed) continue;
        binding.syncTools();
        if (binding.resourceDisposer !== undefined) {
          this.lockedResourceServers.add(binding.serverName);
        }
        const promptText = binding.resolvePromptInstructions();
        if (promptText) {
          this.lockedMcpInstructions.set(binding.serverName, promptText);
        }
        for (const [publicName, item] of binding.toolDefinitions.entries()) {
          if (binding.toolDisposers.has(publicName)) {
            this.lockedNativeTools.set(publicName, {
              publicName,
              rawName: item.rawName,
              serverName: binding.serverName,
              setId: mounted.id,
              description: item.def.description ?? '',
              parameters: item.def.parameters ? structuredClone(item.def.parameters) : { type: 'object', properties: {} },
            });
          }
        }
      }
    }

    this.locked = true;
    this.syncHeldTools();
  }

  unlockForRebuild() {
    this.locked = false;
    this.hydratedNeedsBaseline = false;
    this.hydratedInstructionServers.clear();
    this.hasCallMcpTool = true;
    this.lastFallbackDigest = undefined;
    this.lockedNativeTools.clear();
    this.lockedResourceServers.clear();
    this.lockedMcpInstructions.clear();
    this.lockedRuleSections.clear();
    this.syncDispatcherTool();
    this.refreshBindings();
  }

  hasPendingRebuild() {
    if (!this.locked) return false;
    if (
      this.heldToolDisposers.size > 0
      || this.heldResourceDisposers.size > 0
      || this.heldPromptSectionDisposers.size > 0
    ) {
      return true;
    }
    for (const mounted of this.state.sets.values()) {
      if (Array.isArray(mounted.hotRules) && mounted.hotRules.length > 0) return true;
    }

    const shared = this.manager.prepareManifestContext();
    const manifest = this.manager.readManifest(this.state.project, shared.skills, shared);
    const defaultMode = shared.global.defaultMcpMode ?? DEFAULT_GLOBAL_MCP_MODE;

    const checkedServers = new Map();
    for (const mounted of this.state.sets.values()) {
      const setMode = manifest.mcpModeView?.[String(mounted.id ?? '').toLowerCase()]?.effective;
      for (const record of mounted.mcp) {
        const srv = record.server;
        checkedServers.set(srv.name, { srv, setMode });
        const meta = record.binding?.entry?.status === 'connected'
          ? { tools: record.binding.entry.tools }
          : this.manager.mcpPool.cachedMetadata(srv.poolKey);
        if (!meta?.tools) continue;
        const disabledSet = new Set((srv.disabledTools ?? []).map(String));
        for (const rawTool of meta.tools) {
          if (disabledSet.has(rawTool.name)) continue;
          const pubName = publicToolName(srv.name, rawTool.name);
          if (disabledSet.has(pubName)) continue;
          const desiredMode = resolveToolExposureMode(srv, rawTool.name, setMode, defaultMode);
          const isNative = this.lockedNativeTools.has(pubName);
          if (isNative && desiredMode !== 'eager') return true;
          if (!isNative && desiredMode === 'eager') return true;
          if (!isNative && !this.hasCallMcpTool) return true;
        }
      }
    }

    for (const snapshot of this.lockedNativeTools.values()) {
      const owner = checkedServers.get(snapshot.serverName);
      if (!owner) return true;
      const desiredMode = resolveToolExposureMode(owner.srv, snapshot.rawName, owner.setMode, defaultMode);
      if (desiredMode !== 'eager') return true;
    }
    return false;
  }

  getLastAgentActivityTimeMs() {
    const session = this.agent?.session;
    if (!session || typeof session.seq !== 'number' || typeof session.eventAt !== 'function') {
      return undefined;
    }
    const seq = session.seq;
    if (seq < this.lastTimeScanSeq) {
      this.lastTimeScanSeq = 0;
      this.cachedLastAssistantTimeMs = undefined;
      this.cachedLastHeaderTimeMs = undefined;
    }
    const stopAt = this.lastTimeScanSeq;
    let foundAssistant;
    let foundHeader;
    for (let i = seq - 1; i >= stopAt; i -= 1) {
      let ev;
      try {
        ev = session.eventAt(i);
      } catch {
        break;
      }
      if (!ev || typeof ev.time !== 'number' || !Number.isFinite(ev.time)) continue;
      if (foundAssistant === undefined && ev.type === 'assistant/message') {
        foundAssistant = ev.time;
        break;
      }
      if (foundHeader === undefined && ev.type === 'request/header') {
        foundHeader = ev.time;
      }
    }
    this.lastTimeScanSeq = seq;
    if (foundAssistant !== undefined) this.cachedLastAssistantTimeMs = foundAssistant;
    if (foundHeader !== undefined) this.cachedLastHeaderTimeMs = foundHeader;
    return this.cachedLastAssistantTimeMs ?? this.cachedLastHeaderTimeMs;
  }

  maybeAutoRebuildAfterIdle() {
    if (this.disposed || !this.locked) return false;
    const globalCfg = this.manager.readGlobal();
    if (globalCfg.ui?.autoRebuild24h === false) return false;
    if (!this.hasPendingRebuild()) return false;

    const lastMs = this.getLastAgentActivityTimeMs();
    if (!Number.isFinite(lastMs)) return false;

    const nowMs = typeof this.manager.settings.now === 'function' ? this.manager.settings.now() : Date.now();
    const thresholdMs = typeof this.manager.settings.idleRebuildMs === 'number'
      ? this.manager.settings.idleRebuildMs
      : DEFAULT_IDLE_REBUILD_MS;
    if ((nowMs - lastMs) < thresholdMs) return false;

    this.unlockForRebuild('idle-24h');
    this.manager.ctx?.logger?.info?.(
      `[project-sets] auto-rebuilt ${this.state.sessionId} after >=24h agent idle`,
    );
    return true;
  }

  computeTailPlan() {
    const serverBlocks = [];
    const hotRuleBlocks = [];
    const disabledEntries = [];
    const pendingReasons = [];
    let tailToolsCount = 0;

    this.invalidateModeContext();
    const modeCtx = this.resolveModeContext();
    const activeNativePublicNames = new Set();
    const enabledServerDefs = new Map();

    for (const mounted of this.state.sets.values()) {
      if (this.locked && Array.isArray(mounted.hotRules) && mounted.hotRules.length > 0) {
        for (const hr of mounted.hotRules) {
          hotRuleBlocks.push(`### Workspace Rule (${mounted.id}/${hr.file})\n\n${hr.text}`);
        }
        pendingReasons.push(`правила набора «${mounted.id}» переданы в хвост до /compact`);
      }

      for (const record of mounted.mcp) {
        const serverDef = record.server;
        enabledServerDefs.set(serverDef.name, { setId: mounted.id, serverDef });
        const binding = record.binding;
        const meta = binding?.entry?.status === 'connected'
          ? { tools: binding.entry.tools, instructions: binding.entry.instructions }
          : this.manager.mcpPool.cachedMetadata(serverDef.poolKey);
        const rawTools = meta?.tools ?? [];
        const instructions = meta?.instructions ?? '';
        const disabledSet = new Set((serverDef.disabledTools ?? []).map(String));

        const lazyNames = [];
        const briefLines = [];
        const hotEagerBlocks = [];

        for (const tool of rawTools) {
          if (disabledSet.has(tool.name)) continue;
          const pubName = publicToolName(serverDef.name, tool.name);
          if (disabledSet.has(pubName)) continue;

          const desiredMode = this.desiredToolMode(mounted.id, serverDef, tool.name, modeCtx);
          const isCurrentlyNative = this.locked
            ? this.lockedNativeTools.has(pubName)
            : desiredMode === 'eager';

          if (isCurrentlyNative) {
            activeNativePublicNames.add(pubName);
            if (this.locked && desiredMode !== 'eager') {
              pendingReasons.push(`${pubName}: переключён в ${desiredMode}, останется в request.tools до /compact`);
            }
            continue;
          }

          tailToolsCount += 1;
          if (desiredMode === 'eager') {
            hotEagerBlocks.push(formatHotEagerToolBlock(tool));
            pendingReasons.push(`${pubName}: горячий Eager в хвосте через ${CALL_MCP_TOOL_NAME} до /compact`);
          } else if (desiredMode === 'brief') {
            briefLines.push(formatBriefToolLine(tool));
          } else {
            lazyNames.push(tool.name);
          }
        }

        if (hotEagerBlocks.length > 0) {
          const cleanInstr = String(instructions ?? '').replace(/^###\s*MCP server:[^\n]*\n+/i, '').trim();
          const lines = [
            `# ${serverDef.name} (Hot Eager — NOT declared as a top-level tool yet; invoke ONLY via \`${CALL_MCP_TOOL_NAME}({ "server": ${JSON.stringify(serverDef.name)}, "tool": "<name>", "arguments": { ... } })\` until /compact)`,
          ];
          if (cleanInstr) lines.push(`Server notes: ${cleanInstr}`);
          lines.push(...hotEagerBlocks);
          serverBlocks.push({ server: serverDef.name, mode: 'hot-eager', text: lines.join('\n') });
        }
        if (briefLines.length > 0) {
          const summary = shortServerSummary(instructions, mounted.description);
          const heading = summary ? `# ${serverDef.name} — ${summary}` : `# ${serverDef.name}`;
          serverBlocks.push({ server: serverDef.name, mode: 'brief', text: `${heading}\n${briefLines.join('\n')}` });
        }
        if (lazyNames.length > 0) {
          serverBlocks.push({
            server: serverDef.name,
            mode: 'lazy',
            text: `# ${serverDef.name}\nLazy:\n${lazyNames.join('\n')}`,
          });
        }
      }
    }

    if (this.locked) {
      for (const [publicName, snapshot] of this.lockedNativeTools.entries()) {
        if (activeNativePublicNames.has(publicName)) continue;
        const enabledInfo = enabledServerDefs.get(snapshot.serverName);
        if (enabledInfo !== undefined) {
          const desiredMode = this.desiredToolMode(enabledInfo.setId, enabledInfo.serverDef, snapshot.rawName, modeCtx);
          if (desiredMode !== 'eager') {
            pendingReasons.push(`${publicName}: переключён в ${desiredMode}, останется в request.tools до /compact`);
          }
          continue;
        }
        disabledEntries.push(`${snapshot.serverName}/${snapshot.rawName} (${publicName})`);
        pendingReasons.push(`${publicName}: отключён, схема удерживается в request.tools ради кэша до /compact`);
      }
    }

    const legacyWithoutDispatcher = this.locked && !this.hasCallMcpTool;
    const sections = [];
    if (serverBlocks.length > 0) {
      if (legacyWithoutDispatcher) {
        pendingReasons.push(
          `Диспетчер ${CALL_MCP_TOOL_NAME} и ${tailToolsCount} MCP-инстр. (Lazy/Кратко/Hot) отложены до /compact или «Пересобрать кэш ⚠️», чтобы не сбросить кэш старого чата`,
        );
      } else {
        const hasLazyOrBrief = serverBlocks.some(b => b.mode === 'lazy' || b.mode === 'brief');
        const hasHotEager = serverBlocks.some(b => b.mode === 'hot-eager');
        const guidance = [];
        guidance.push('Active MCP tools routed via `call_mcp_tool` (this list replaces earlier MCP tail catalogs in this session):');
        guidance.push('');
        guidance.push(...serverBlocks.map(b => b.text));
        guidance.push('');
        if (hasLazyOrBrief) {
          guidance.push(
            'For `Lazy` tools (or whenever parameter types/defaults are uncertain), call `call_mcp_tool` with `inspect_only: true` first to read the exact JSON schema, then invoke with `arguments`.',
          );
        }
        if (hasHotEager) {
          guidance.push(
            'Tools with full `Parameters JSON Schema` above can be invoked immediately in one step via `call_mcp_tool({ server, tool, arguments })`.',
          );
        }
        sections.push(guidance.join('\n'));
      }
    }

    if (disabledEntries.length > 0) {
      sections.push(
        `Disabled MCP tools in this session (currently inactive — do NOT call):\n${disabledEntries.map(x => `- ${x}`).join('\n')}`,
      );
    }

    if (hotRuleBlocks.length > 0) {
      sections.push(hotRuleBlocks.join('\n\n'));
    }

    const rawBody = sections.join('\n\n').trim();
    const fullText = rawBody
      ? `<system-reminder>\n${escapeReminderBody(rawBody)}\n</system-reminder>`
      : '';
    const digest = rawBody
      ? createHash('sha256').update(rawBody, 'utf8').digest('hex')
      : 'empty';

    return {
      empty: rawBody.length === 0,
      digest,
      fullText,
      serverBlocks,
      disabledEntries,
      hotRuleBlocks,
      tailToolsCount,
      legacyWithoutDispatcher,
      pendingReasons,
    };
  }

  readVisibleCatalogHistory() {
    const session = this.agent?.session;
    if (!session || typeof session.seq !== 'number' || typeof session.eventAt !== 'function') {
      return { visibleDigest: this.lastFallbackDigest, published: Boolean(this.lastFallbackDigest) };
    }
    const nodes = session.surface?.nodes;
    const visible = Array.isArray(nodes) ? new Set(nodes) : undefined;
    let published = false;
    for (let index = session.seq - 1; index >= 0; index -= 1) {
      let event;
      try {
        event = session.eventAt(index);
      } catch {
        break;
      }
      if (!event || event.type !== 'user/message') continue;
      const source = event.data?.source;
      if (!source || source.kind !== MCP_CATALOG_SOURCE_KIND) continue;
      const digest = typeof source.digest === 'string' ? source.digest : undefined;
      if (!digest) continue;
      published = true;
      if (!visible || visible.has(event.seq)) {
        return { visibleDigest: digest, published: true };
      }
    }
    return { published };
  }

  applyPreStepDecision(decision) {
    if (!decision || decision.kind !== 'enter' || this.disposed) return decision;
    const plan = this.computeTailPlan();
    const history = this.readVisibleCatalogHistory();

    if (plan.empty && !history.published) {
      return decision;
    }
    if (history.visibleDigest === plan.digest) {
      return decision;
    }

    const textToSend = plan.empty
      ? '<system-reminder>\nAll previously listed Lazy/hot MCP tools in this session are now disabled or moved to native tool declarations.\n</system-reminder>'
      : plan.fullText;

    const createMsg = this.manager.mcpPool.runtime?.createUserMessage ?? (input => Object.freeze({
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      role: 'user',
      content: input.content,
      source: input.source,
    }));

    const catalogMsg = createMsg({
      content: [{ type: 'text', text: textToSend }],
      source: {
        kind: MCP_CATALOG_SOURCE_KIND,
        form: 'catalog',
        digest: plan.digest,
      },
    });

    this.lastFallbackDigest = plan.digest;
    const existingIdx = Array.isArray(decision.messages)
      ? decision.messages.findIndex(m => m?.source?.kind === MCP_CATALOG_SOURCE_KIND)
      : -1;
    const nextMessages = existingIdx >= 0
      ? decision.messages.map((m, idx) => (idx === existingIdx ? catalogMsg : m))
      : [...(decision.messages ?? []), catalogMsg];

    return { ...decision, messages: nextMessages };
  }

  async resolveTargetTool(rawServer, rawTool, signal) {
    const wantedServer = String(rawServer ?? '').trim().replace(/^mcp__/i, '');
    const wantedServerNorm = normalizeLookupName(wantedServer);
    let wantedTool = String(rawTool ?? '').trim();
    if (wantedTool.toLowerCase().startsWith(`mcp__${wantedServer.toLowerCase()}__`)) {
      wantedTool = wantedTool.slice(5 + wantedServer.length + 2);
    } else if (wantedTool.startsWith('mcp__')) {
      const parts = wantedTool.slice(5).split('__');
      if (parts.length >= 2) wantedTool = parts.slice(1).join('__');
    }
    const wantedToolNorm = normalizeLookupName(wantedTool);

    const availableServers = [];
    let matchedRecord;
    let matchedSet;

    for (const mounted of this.state.sets.values()) {
      for (const record of mounted.mcp) {
        availableServers.push(record.name);
        if (
          record.name.toLowerCase() === wantedServer.toLowerCase()
          || normalizeLookupName(record.name) === wantedServerNorm
        ) {
          matchedRecord = record;
          matchedSet = mounted;
          break;
        }
      }
      if (matchedRecord) break;
    }

    if (!matchedRecord) {
      throw new Error(
        `MCP server "${rawServer}" is not enabled in this project. Active MCP servers: ${availableServers.length > 0 ? availableServers.join(', ') : '(none)'}.`,
      );
    }

    if (matchedRecord.deferred || !matchedRecord.binding) {
      matchedRecord.deferred = false;
      matchedRecord.binding = this.manager.createManagedBinding(this.agent, matchedSet.id, matchedRecord.server, this);
    }
    await this.manager.connectBinding(this.agent, matchedRecord.binding, signal);
    matchedRecord.binding.syncTools();

    const binding = matchedRecord.binding;
    let foundItem;
    const serverToolNames = [];
    for (const [pubKey, item] of binding.toolDefinitions.entries()) {
      serverToolNames.push(item.rawName);
      if (
        item.rawName === wantedTool
        || pubKey === rawTool
        || item.publicName === rawTool
        || normalizeLookupName(item.rawName) === wantedToolNorm
      ) {
        foundItem = item;
        break;
      }
    }

    if (!foundItem) {
      throw new Error(
        `Tool "${rawTool}" was not found on MCP server "${matchedRecord.name}". Available tools on "${matchedRecord.name}": ${serverToolNames.join(', ') || '(none)'}.`,
      );
    }

    return { record: matchedRecord, binding, item: foundItem };
  }

  async executeCallMcpTool(rawArgs, exec, projections) {
    const argsObj = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    const server = typeof argsObj.server === 'string' ? argsObj.server.trim() : '';
    const tool = typeof argsObj.tool === 'string' ? argsObj.tool.trim() : '';
    if (!server || !tool) {
      throw new Error('call_mcp_tool requires non-empty "server" and "tool" string arguments.');
    }

    const { binding, item } = await this.resolveTargetTool(server, tool, execSignalOf(exec));
    const rawTool = item.rawTool;

    if (argsObj.inspect_only === true) {
      const lines = [
        `# MCP Tool Schema: ${binding.serverName} / ${item.rawName}`,
        '',
        rawTool.description ? `Description: ${rawTool.description}` : 'Description: (none)',
        '',
        'Parameters JSON Schema:',
        JSON.stringify(rawTool.inputSchema ?? { type: 'object', properties: {} }, null, 2),
      ];
      const cleanInstr = String(binding.entry?.instructions ?? '').replace(/^###\s*MCP server:[^\n]*\n+/i, '').trim();
      if (cleanInstr) {
        lines.push('', `Server Instructions (${binding.serverName}):`, cleanInstr);
      }
      lines.push(
        '',
        `To execute, call \`${CALL_MCP_TOOL_NAME}\` with \`{"server": ${JSON.stringify(binding.serverName)}, "tool": ${JSON.stringify(item.rawName)}, "arguments": { ... }}\`.`,
      );
      return { text: lines.join('\n') };
    }

    const callArgs = argsObj.arguments && typeof argsObj.arguments === 'object' && !Array.isArray(argsObj.arguments)
      ? argsObj.arguments
      : {};

    const requiredList = Array.isArray(rawTool.inputSchema?.required) ? rawTool.inputSchema.required : [];
    const missingReq = requiredList.filter(reqKey => callArgs[reqKey] === undefined);
    if (missingReq.length > 0) {
      throw new Error(
        `Missing required argument(s) [${missingReq.join(', ')}] for MCP tool "${binding.serverName}/${item.rawName}".\n`
        + `Expected Parameters JSON Schema:\n${JSON.stringify(rawTool.inputSchema, null, 2)}`,
      );
    }

    try {
      const value = await item.def.execute(callArgs, exec);
      const rendered = item.def.output.render(callArgs, value);
      const fallbackText = rendered.map(b => (b?.type === 'text' ? b.text : '')).filter(Boolean).join('\n');
      if (typeof item.def.projectContent === 'function' && exec) {
        const projected = item.def.projectContent(exec, {
          isError: false,
          value,
          content: rendered,
        });
        if (Array.isArray(projected)) {
          projections.set(exec, projected);
        }
      }
      return {
        text: fallbackText || `(${item.rawName} completed)`,
        ...(value !== undefined ? { structured: value } : {}),
      };
    } catch (error) {
      throw new Error(
        `MCP tool "${binding.serverName}/${item.rawName}" failed: ${messageOf(error)}\n`
        + `Parameters JSON Schema: ${JSON.stringify(rawTool.inputSchema ?? { type: 'object', properties: {} })}`,
      );
    }
  }
}

async function resolveSessionTitleAsync(ctx, sessionId, liveSession) {
  if (liveSession?.header?.title) return String(liveSession.header.title);
  if (!sessionId) return '';
  const sq = getService(ctx, 'sessionQuery');
  if (sq && typeof sq.readTitleSnapshot === 'function') {
    try {
      const obs = await sq.readTitleSnapshot(sessionId);
      const t = obs?.title?.title || obs?.session?.title || '';
      if (t) return String(t);
    } catch {}
  }
  return '';
}

export async function inspectChatTools(manager, options = {}) {
  const wantedSessionId = typeof options.sessionId === 'string' && options.sessionId.trim() ? options.sessionId.trim() : '';
  const wantedProject = typeof options.project === 'string' && options.project.trim()
    ? manager.canonicalCached(options.project.trim())
    : '';
  const probeUnconnected = options.probe === true;

  let state = wantedSessionId ? manager.agents.get(wantedSessionId) : undefined;
  if (!state && wantedProject) {
    for (const candidate of manager.agents.values()) {
      if (candidate.project.toLowerCase() === wantedProject.toLowerCase()) {
        state = candidate;
        break;
      }
    }
  }
  if (!state) {
    state = manager.agents.values().next().value;
  }

  const projectPath = state?.project ?? wantedProject;
  const shared = manager.prepareManifestContext();
  const manifest = projectPath ? manager.readManifest(projectPath, shared.skills, shared) : undefined;
  const defaultMode = shared.global.defaultMcpMode ?? DEFAULT_GLOBAL_MCP_MODE;

  if (probeUnconnected && projectPath && manifest) {
    const enabledSets = manifest.ids.map(id => manager.setById(id)).filter(Boolean);
    const probeTasks = [];
    for (const entry of enabledSets) {
      for (const server of entry.serverDefs ?? []) {
        const poolEntry = manager.mcpPool.getOrCreate(server.config);
        if (poolEntry.status !== 'connected') {
          probeTasks.push(poolEntry.ensureConnected(manager.settings.mountTimeoutMs).catch(() => undefined));
        }
      }
    }
    if (probeTasks.length > 0) {
      await Promise.allSettled(probeTasks);
      if (state?.router) state.router.refreshBindings();
    }
  }

  const toolsService = getService(manager.ctx, 'tools');
  const normalizeToolSchemaRows = list => (Array.isArray(list) ? list : []).map(t => ({
    name: t.name,
    description: t.description ?? '',
    parameters: t.parameters ?? { type: 'object', properties: {} },
    ...(t.deferLoading === true ? { deferLoading: true } : {}),
  }));
  const readToolsFromService = scope => {
    if (typeof toolsService?.getAll === 'function') {
      try {
        return normalizeToolSchemaRows(scope !== undefined ? toolsService.getAll(scope) : toolsService.getAll());
      } catch {
        if (typeof toolsService?.registrations?.getAll === 'function') {
          try {
            return normalizeToolSchemaRows(toolsService.registrations.getAll(scope));
          } catch {
            return [];
          }
        }
        return [];
      }
    }
    if (typeof toolsService?.schemas === 'function') {
      try {
        return scope !== undefined ? toolsService.schemas(scope) : toolsService.schemas();
      } catch {
        return [];
      }
    }
    return null;
  };

  let rawSchemas = [];
  if (state?.agent) {
    const fromService = readToolsFromService(state.agent);
    if (fromService !== null) {
      rawSchemas = fromService;
    } else if (state.agent.tools instanceof Map) {
      rawSchemas = normalizeToolSchemaRows([...state.agent.tools.values()]);
    }
  } else {
    rawSchemas = readToolsFromService(undefined) ?? [];
  }

  const knownProjectMcpByPublic = new Map();
  const enabledSets = manifest ? manifest.ids.map(id => manager.setById(id)).filter(Boolean) : [];
  for (const setEntry of enabledSets) {
    const setMode = manifest?.mcpModeView?.[setEntry.id.toLowerCase()]?.effective;
    for (const srv of setEntry.serverDefs ?? []) {
      const meta = manager.mcpPool.cachedMetadata(srv.poolKey);
      const disabledSet = new Set((srv.disabledTools ?? []).map(String));
      for (const rawTool of meta?.tools ?? []) {
        if (disabledSet.has(rawTool.name)) continue;
        const pubName = publicToolName(srv.name, rawTool.name);
        if (disabledSet.has(pubName)) continue;
        knownProjectMcpByPublic.set(pubName, {
          setId: setEntry.id,
          setTitle: setEntry.title,
          serverName: srv.name,
          rawName: rawTool.name,
          rawTool,
          desiredMode: resolveToolExposureMode(srv, rawTool.name, setMode, defaultMode),
        });
      }
    }
  }

  const router = state?.router;
  const items = [];
  let builtinBytes = 0;
  let builtinTokens = 0;
  let nativeMcpBytes = 0;
  let nativeMcpTokens = 0;
  let builtinCount = 0;
  let nativeMcpCount = 0;

  for (const schema of rawSchemas) {
    const compactJson = JSON.stringify({
      name: schema.name,
      description: schema.description ?? '',
      parameters: schema.parameters ?? { type: 'object', properties: {} },
    });
    const prettyJson = JSON.stringify({
      name: schema.name,
      description: schema.description ?? '',
      parameters: schema.parameters ?? { type: 'object', properties: {} },
    }, null, 2);
    const bytes = utf8Bytes(compactJson);
    const tokens = estimateTokens(compactJson);

    if (schema.name === CALL_MCP_TOOL_NAME) {
      nativeMcpCount += 1;
      nativeMcpBytes += bytes;
      nativeMcpTokens += tokens;
      items.push({
        name: schema.name,
        rawName: schema.name,
        origin: 'router',
        sourceLabel: 'Диспетчер Lazy MCP',
        serverName: null,
        setId: null,
        mode: 'dispatcher',
        placement: 'request.tools',
        bytes,
        tokens,
        savedTokens: 0,
        preview: prettyJson,
      });
      continue;
    }

    const isHeldDisabled = Boolean(router?.heldToolDisposers?.has(schema.name));
    const isDeferredNative = Boolean(router?.deferredHoldDisposers?.has(schema.name));
    const known = knownProjectMcpByPublic.get(schema.name);

    if (isHeldDisabled) {
      const snap = router.lockedNativeTools.get(schema.name);
      nativeMcpCount += 1;
      nativeMcpBytes += bytes;
      nativeMcpTokens += tokens;
      items.push({
        name: schema.name,
        rawName: snap?.rawName ?? schema.name,
        origin: 'project-set',
        sourceLabel: snap?.setId ? `Набор: ${snap.setId}` : `MCP: ${snap?.serverName ?? 'disabled'}`,
        serverName: snap?.serverName ?? null,
        setId: snap?.setId ?? null,
        mode: 'held-disabled',
        placement: 'request.tools',
        bytes,
        tokens,
        savedTokens: 0,
        preview: prettyJson,
      });
      continue;
    }

    if (known || isDeferredNative) {
      nativeMcpCount += 1;
      nativeMcpBytes += bytes;
      nativeMcpTokens += tokens;
      let resolvedInfo = known;
      if (!resolvedInfo && isDeferredNative) {
        const snap = router.lockedNativeTools.get(schema.name);
        const ownerSet = enabledSets.find(se => (se.serverDefs ?? []).some(srv => srv.name === snap?.serverName));
        const ownerSrv = ownerSet?.serverDefs?.find(srv => srv.name === snap?.serverName);
        const setMode = ownerSet ? manifest?.mcpModeView?.[ownerSet.id.toLowerCase()]?.effective : undefined;
        const dMode = ownerSrv ? resolveToolExposureMode(ownerSrv, snap.rawName, setMode, defaultMode) : 'eager';
        resolvedInfo = {
          rawName: snap?.rawName ?? schema.name,
          setId: ownerSet?.id ?? snap?.setId ?? null,
          setTitle: ownerSet?.title ?? ownerSet?.id ?? snap?.serverName ?? 'MCP',
          serverName: snap?.serverName ?? null,
          desiredMode: dMode,
        };
      }
      const mode = router?.locked && resolvedInfo.desiredMode !== 'eager' ? 'eager-locked' : 'eager';
      items.push({
        name: schema.name,
        rawName: resolvedInfo.rawName,
        origin: 'project-set',
        sourceLabel: `Набор: ${resolvedInfo.setTitle}`,
        serverName: resolvedInfo.serverName,
        setId: resolvedInfo.setId,
        mode,
        desiredMode: resolvedInfo.desiredMode,
        placement: 'request.tools',
        bytes,
        tokens,
        savedTokens: 0,
        preview: prettyJson,
      });
      continue;
    }

    if (schema.name.startsWith('mcp__')) {
      const rest = schema.name.slice(5).split('__');
      const extServer = rest[0] || 'external';
      nativeMcpCount += 1;
      nativeMcpBytes += bytes;
      nativeMcpTokens += tokens;
      items.push({
        name: schema.name,
        rawName: rest.slice(1).join('__') || schema.name,
        origin: 'external-mcp',
        sourceLabel: `Внешний MCP (${extServer})`,
        serverName: extServer,
        setId: null,
        mode: 'external-eager',
        placement: 'request.tools',
        bytes,
        tokens,
        savedTokens: 0,
        preview: prettyJson,
      });
      continue;
    }

    builtinCount += 1;
    builtinBytes += bytes;
    builtinTokens += tokens;
    items.push({
      name: schema.name,
      rawName: schema.name,
      origin: 'builtin',
      sourceLabel: 'Штатный DSH',
      serverName: null,
      setId: null,
      mode: 'builtin',
      placement: 'request.tools',
      bytes,
      tokens,
      savedTokens: 0,
      preview: prettyJson,
    });
  }

  const presentInRequestTools = new Set(rawSchemas.map(s => s.name));
  let tailToolsCount = 0;
  let savedTokensTotal = 0;
  const deferredServers = [];

  const legacyWithoutDispatcher = Boolean(router?.locked && !router.hasCallMcpTool);

  for (const setEntry of enabledSets) {
    const setMode = manifest?.mcpModeView?.[setEntry.id.toLowerCase()]?.effective;
    for (const srv of setEntry.serverDefs ?? []) {
      const meta = manager.mcpPool.cachedMetadata(srv.poolKey);
      if (!meta) {
        deferredServers.push({
          setId: setEntry.id,
          setTitle: setEntry.title,
          serverName: srv.name,
          effectiveMode: setMode ?? defaultMode,
        });
        continue;
      }
      const disabledSet = new Set((srv.disabledTools ?? []).map(String));
      for (const rawTool of meta.tools ?? []) {
        if (disabledSet.has(rawTool.name)) continue;
        const pubName = publicToolName(srv.name, rawTool.name);
        if (disabledSet.has(pubName)) continue;
        if (presentInRequestTools.has(pubName)) continue;

        const desiredMode = resolveToolExposureMode(srv, rawTool.name, setMode, defaultMode);
        if ((!state || !router?.locked) && desiredMode === 'eager') {
          const fullJson = JSON.stringify({
            name: pubName,
            description: rawTool.description ?? '',
            parameters: rawTool.inputSchema ?? { type: 'object', properties: {} },
          });
          const prettyFull = JSON.stringify({
            name: pubName,
            description: rawTool.description ?? '',
            parameters: rawTool.inputSchema ?? { type: 'object', properties: {} },
          }, null, 2);
          const bytes = utf8Bytes(fullJson);
          const tokens = estimateTokens(fullJson);
          nativeMcpCount += 1;
          nativeMcpBytes += bytes;
          nativeMcpTokens += tokens;
          items.push({
            name: pubName,
            rawName: rawTool.name,
            origin: 'project-set',
            sourceLabel: `Набор: ${setEntry.title}`,
            serverName: srv.name,
            setId: setEntry.id,
            mode: 'eager',
            desiredMode: 'eager',
            placement: 'request.tools',
            bytes,
            tokens,
            savedTokens: 0,
            preview: prettyFull,
          });
          continue;
        }

        const effectiveTailMode = legacyWithoutDispatcher
          ? 'legacy-deferred'
          : (desiredMode === 'eager' ? 'hot-eager' : desiredMode);
        const snippet = desiredMode === 'eager'
          ? formatHotEagerToolBlock(rawTool)
          : (desiredMode === 'brief' ? formatBriefToolLine(rawTool) : rawTool.name);
        const fullEagerJson = JSON.stringify({
          name: pubName,
          description: rawTool.description ?? '',
          parameters: rawTool.inputSchema ?? { type: 'object', properties: {} },
        });
        const fullSchemaPretty = JSON.stringify(rawTool.inputSchema ?? { type: 'object', properties: {} }, null, 2);
        const bytes = utf8Bytes(snippet);
        const tokens = estimateTokens(snippet);
        const fullTokens = estimateTokens(fullEagerJson);
        const saved = Math.max(0, fullTokens - tokens);

        if (!legacyWithoutDispatcher) {
          tailToolsCount += 1;
          savedTokensTotal += saved;
        }
        items.push({
          name: pubName,
          rawName: rawTool.name,
          origin: 'project-set',
          sourceLabel: `Набор: ${setEntry.title}`,
          serverName: srv.name,
          setId: setEntry.id,
          mode: effectiveTailMode,
          desiredMode,
          placement: legacyWithoutDispatcher ? 'deferred' : 'tail',
          bytes,
          tokens,
          fullTokens,
          savedTokens: legacyWithoutDispatcher ? 0 : saved,
          preview: snippet,
          fullSchemaPreview: fullSchemaPretty,
        });
      }
    }
  }

  const tailPlan = router ? router.computeTailPlan() : {
    empty: true,
    fullText: '',
    pendingReasons: [],
  };
  const tailBytes = utf8Bytes(tailPlan.fullText);
  const tailTokens = estimateTokens(tailPlan.fullText);

  let promptSectionsCount = 0;
  let promptBytes = 0;
  let promptTokens = 0;
  if (state) {
    for (const mounted of state.sets.values()) {
      for (const secText of mounted.renderedRules ?? []) {
        promptSectionsCount += 1;
        promptBytes += utf8Bytes(secText);
        promptTokens += estimateTokens(secText);
      }
      for (const rec of mounted.mcp) {
        const instr = rec.binding ? rec.binding.resolvePromptInstructions() : '';
        if (instr) {
          promptSectionsCount += 1;
          promptBytes += utf8Bytes(instr);
          promptTokens += estimateTokens(instr);
        }
      }
    }
  }

  const resolvedSid = state?.sessionId ?? (wantedSessionId || null);
  const sessionTitle = resolvedSid
    ? await resolveSessionTitleAsync(manager.ctx, resolvedSid, state?.agent?.session)
    : '';

  return {
    sessionId: resolvedSid,
    sessionTitle,
    project: projectPath || null,
    hasLiveSession: Boolean(state),
    cacheLocked: Boolean(router?.locked),
    hasCallMcpTool: Boolean(router ? router.hasCallMcpTool : true),
    pendingChangesCount: tailPlan.pendingReasons.length,
    pendingReasons: tailPlan.pendingReasons,
    deferredServers,
    summary: {
      requestTools: {
        totalCount: builtinCount + nativeMcpCount,
        builtinCount,
        mcpCount: nativeMcpCount,
        bytes: builtinBytes + nativeMcpBytes,
        tokens: builtinTokens + nativeMcpTokens,
        builtinBytes,
        builtinTokens,
        mcpBytes: nativeMcpBytes,
        mcpTokens: nativeMcpTokens,
      },
      tailCatalog: {
        toolCount: tailToolsCount,
        bytes: tailBytes,
        tokens: tailTokens,
        renderedText: tailPlan.fullText,
      },
      systemPrompt: {
        sectionCount: promptSectionsCount,
        bytes: promptBytes,
        tokens: promptTokens,
      },
      savedTokensEstimate: savedTokensTotal,
    },
    items,
  };
}

export function inspectChatBadge(manager, wantedSessionId) {
  const sid = typeof wantedSessionId === 'string' ? wantedSessionId.trim() : '';
  const state = sid ? manager.agents.get(sid) : undefined;
  if (!state) {
    return {
      sessionId: sid,
      hasLiveSession: false,
      status: 'ok',
      activeSets: 0,
      activeMcpServers: 0,
      pendingCount: 0,
      errorCount: 0,
      legacyDeferredCount: 0,
    };
  }

  const router = state.router;
  const tailPlan = router ? router.computeTailPlan() : {
    tailToolsCount: 0,
    serverBlocks: [],
    legacyWithoutDispatcher: false,
    pendingReasons: [],
  };

  let errorCount = (state.bareErrors?.length ?? 0) + (state.unifiedSkills?.error ? 1 : 0);
  let activeMcpServers = 0;
  let coldLegacyServers = 0;

  for (const mounted of state.sets.values()) {
    errorCount += mounted.errors?.length ?? 0;
    for (const record of mounted.mcp) {
      activeMcpServers += 1;
      const srvStatus = record.binding?.entry?.status;
      if (srvStatus === 'error' || record.binding?.error) {
        errorCount += 1;
      }
      if (router?.locked && !router.hasCallMcpTool) {
        const hasLockedToolForSrv = [...router.lockedNativeTools.values()].some(t => t.serverName === record.name);
        const hasMeta = srvStatus === 'connected' || Boolean(manager.mcpPool.cachedMetadata(record.server?.poolKey));
        if (!hasMeta && !hasLockedToolForSrv) {
          coldLegacyServers += 1;
        }
      }
    }
  }

  const legacyDeferredTools = tailPlan.legacyWithoutDispatcher ? (tailPlan.tailToolsCount ?? 0) : 0;
  const legacyDeferredCount = legacyDeferredTools + coldLegacyServers;
  const pendingCount = tailPlan.pendingReasons?.length ?? 0;

  let status = 'ok';
  if (errorCount > 0 || legacyDeferredCount > 0) status = 'error';
  else if (pendingCount > 0) status = 'pending';

  return {
    sessionId: state.sessionId,
    hasLiveSession: true,
    status,
    activeSets: state.sets.size,
    activeMcpServers,
    pendingCount,
    errorCount,
    legacyDeferredCount,
  };
}

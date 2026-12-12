/**
 * HTTP surface & panel snapshot projection for `@maximxr/dsh-project-sets`.
 *
 * Uses `ctx.inject(['webServer', 'connection'], ...)` with fail-closed
 * `connection.requestRejection` authorization and zero dead JSON payload fields.
 */
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_KINDS, sourceMismatch } from './catalog.js';
import { writeSkillMarks } from './skills.js';
import { MAX_BODY_BYTES, canonical, fileCacheKey, getService, messageOf } from './util.js';
import { handleWebviewBundleRoute, handleWebviewRpcRoute } from './webview-rpc.js';

const execFileAsync = promisify(execFile);

export async function readRequestBody(request) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      const error = new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (cause) {
    const error = new Error(`Invalid JSON body: ${messageOf(cause)}`);
    error.statusCode = 400;
    throw error;
  }
}

export function rejectUnauthorized(ctx, req, res, requireConnection = false) {
  const conn = getService(ctx, 'connection');
  if (typeof conn?.requestRejection !== 'function') {
    if (requireConnection) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('connection trust service unavailable');
      return true;
    }
    return false;
  }
  const rejected = conn.requestRejection(req);
  if (rejected !== undefined) {
    res.writeHead(rejected, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(rejected === 401 ? 'unauthorized' : 'forbidden');
    return true;
  }
  return false;
}

function mcpRecordView(record) {
  if (record.deferred) {
    return {
      name: record.name,
      status: 'deferred',
      toolCount: 0,
      consumers: 0,
      error: undefined,
    };
  }
  const binding = record.binding;
  const entry = binding?.entry;
  const rawStatus = binding?.error ? 'error' : (entry?.status ?? 'idle');
  return {
    name: record.name,
    status: rawStatus === 'connected' ? 'active' : rawStatus,
    toolCount: entry?.tools?.length ?? 0,
    consumers: entry?.consumerCount ?? 0,
    error: binding?.error ?? entry?.error,
  };
}

function projectRow(path, manifest, rawPaths, sessionIds) {
  return {
    path,
    rawPaths,
    sessionIds,
    title: path.split(/[\\/]/).filter(Boolean).pop() ?? path,
    manifestPath: manifest.path,
    exists: manifest.exists,
    skills: manifest.skillNames,
    setView: manifest.setView ?? {},
    skillView: manifest.skillView ?? {},
    mcpModeView: manifest.mcpModeView ?? {},
    unknown: manifest.unknown,
    unknownSkills: manifest.unknownSkills,
    error: manifest.error,
  };
}

export function buildSnapshot(manager, sharedContext) {
  const projects = [];
  const known = new Map();
  const shared = sharedContext ?? manager.prepareManifestContext();
  const { sourcesData: sources, global, skills } = shared;

  const rawByCanonical = new Map();
  for (const entry of manager.workspaceEntries()) {
    const key = entry.canonicalPath.toLowerCase();
    const list = rawByCanonical.get(key) ?? [];
    if (entry.rawPath && !list.some(p => p.toLowerCase() === entry.rawPath.toLowerCase())) {
      list.push(entry.rawPath);
    }
    rawByCanonical.set(key, list);
  }

  const sessionsByProject = new Map();
  for (const state of manager.agents.values()) {
    const key = state.project.toLowerCase();
    const list = sessionsByProject.get(key) ?? [];
    list.push(state.sessionId);
    sessionsByProject.set(key, list);
  }

  for (const entry of manager.workspaceEntries()) {
    const key = entry.canonicalPath.toLowerCase();
    if (known.has(key)) continue;
    const manifest = manager.readManifest(entry.canonicalPath, skills, shared);
    const row = projectRow(
      entry.canonicalPath,
      manifest,
      rawByCanonical.get(key) ?? [],
      sessionsByProject.get(key) ?? [],
    );
    known.set(key, row);
    projects.push(row);
  }

  for (const state of manager.agents.values()) {
    const key = state.project.toLowerCase();
    if (known.has(key)) continue;
    const manifest = manager.readManifest(state.project, skills, shared);
    const row = projectRow(state.project, manifest, [], sessionsByProject.get(key) ?? []);
    known.set(key, row);
    projects.push(row);
  }

  projects.sort((left, right) => left.title.localeCompare(right.title) || left.path.localeCompare(right.path));

  return {
    stateSource: manager.settings.state.source,
    stateWarning: manager.settings.state.degraded
      ? `Профиль не найден — список и переключатели пишутся в рабочую папку. Проверено: ${manager.settings.state.tried.join(', ')}.`
      : undefined,
    global: {
      path: global.path,
      defaultMcpMode: global.defaultMcpMode,
      ui: global.ui,
      error: global.error,
    },
    sources: sources.sources,
    sourcesPath: sources.path,
    sourcesError: sources.error,
    skills: skills.map(row => ({
      name: row.name,
      root: row.root,
      file: row.entry?.file,
      description: row.entry?.description,
      modelInvocable: row.entry?.hidden !== true,
      userInvocable: row.entry?.manual !== false,
      problem: row.problem,
      note: row.note,
    })),
    moduleError: manager.mcpPool.runtimeError,
    mcpPool: manager.mcpPool.snapshot(),
    sets: manager.catalog.map(entry => ({
      id: entry.id,
      title: entry.title,
      description: entry.description,
      path: entry.path,
      store: entry.store,
      selfDisabled: entry.selfDisabled === true,
      rules: entry.rules.length,
      skills: entry.skills,
      skillsTotal: entry.skillsTotal,
      mutedSkills: entry.mutedSkills,
      halfSkills: entry.halfSkills,
      skillProblems: entry.skillProblems,
      skillNotes: entry.skillNotes,
      servers: entry.servers,
      mcpConfigFile: entry.mcpConfigFile,
      mcpConfigMode: entry.mcpConfigMode,
      problems: entry.problems,
    })),
    projects,
    live: [...manager.agents.values()].map(state => {
      const tailPlan = state.router ? state.router.computeTailPlan() : undefined;
      return {
        sessionId: state.sessionId,
        title: state.agent?.session?.header?.title ? String(state.agent.session.header.title) : '',
        project: state.project,
        cacheLocked: Boolean(state.router?.locked),
        pendingChangesCount: tailPlan?.pendingReasons?.length ?? 0,
        pendingReasons: tailPlan?.pendingReasons ?? [],
        skills: state.skillDirs,
        bareSkills: state.bareSkillNames ?? [],
        bareErrors: state.bareErrors ?? [],
        skillError: state.unifiedSkills?.error,
        sets: [...state.sets.values()].map(mounted => ({
          id: mounted.id,
          errors: mounted.errors,
          mcp: mounted.mcp.map(record => mcpRecordView(record)),
        })),
      };
    }),
  };
}

export function registerProjectSetsRoutes(manager) {
  const register = scope => {
    const webServer = getService(scope, 'webServer');
    if (webServer === undefined || typeof webServer.register !== 'function') return;
    const requireConnection = Boolean(scope?.fiber?.runtime);

    const routes = [
      { path: '/api/project-sets/state', method: 'GET', handler: (_req, res) => manager.handleState(res) },
      { path: '/api/project-sets/badge', method: 'GET', handler: (req, res) => manager.handleBadge(req, res) },
      { path: '/api/project-sets/chat-tools', method: 'GET', handler: (req, res) => manager.handleChatTools(req, res) },
      { path: '/api/project-sets/webview-bundle', method: 'GET', handler: (req, res) => handleWebviewBundleRoute(manager, req, res) },
      { path: '/api/project-sets/rpc', method: 'POST', handler: (req, res) => handleWebviewRpcRoute(manager, req, res) },
      { path: '/api/project-sets/set-enabled', method: 'POST', handler: (req, res) => manager.handleSetEnabled(req, res) },
      { path: '/api/project-sets/create-mcp-set', method: 'POST', handler: (req, res) => manager.handleCreateMcpSet(req, res) },
      { path: '/api/project-sets/mcp-mode', method: 'POST', handler: (req, res) => manager.handleMcpMode(req, res) },
      { path: '/api/project-sets/ui-prefs', method: 'POST', handler: (req, res) => manager.handleUiPrefs(req, res) },
      { path: '/api/project-sets/rebuild-cache', method: 'POST', handler: (req, res) => manager.handleRebuildCache(req, res) },
      { path: '/api/project-sets/rescan', method: 'POST', handler: (req, res) => manager.handleRescan(req, res) },
      { path: '/api/project-sets/mcp-restart', method: 'POST', handler: (req, res) => manager.handleMcpRestart(req, res) },
      { path: '/api/project-sets/sources', method: 'POST', handler: (req, res) => manager.handleSources(req, res) },
      { path: '/api/project-sets/skill-marks', method: 'POST', handler: (req, res) => manager.handleSkillMarks(req, res) },
      { path: '/api/project-sets/pick', method: 'POST', handler: (_req, res) => manager.handlePick(res) },
    ];

    const disposers = [];
    for (const route of routes) {
      try {
        const dispose = webServer.register({
          kind: 'exact',
          path: route.path,
          handler: (request, response) => {
            if (rejectUnauthorized(scope, request, response, requireConnection)) return;
            if (route.method && request?.method && request.method.toUpperCase() !== route.method) {
              manager.send(response, 405, { ok: false, error: 'Method not allowed' });
              return;
            }
            return route.handler(request, response);
          },
        });
        if (typeof dispose === 'function') disposers.push(dispose);
      } catch (error) {
        manager.ctx.logger?.warn?.(`project-sets: cannot register ${route.path}: ${messageOf(error)}`);
      }
    }

    const owner = typeof scope?.effect === 'function' ? scope : manager.ctx;
    owner.effect?.(() => () => {
      for (const dispose of disposers.splice(0)) {
        try { dispose(); } catch { /* carrier may already be gone */ }
      }
    }, 'project-sets: web routes');
  };

  if (typeof manager.ctx.inject === 'function') {
    manager.ctx.inject(['webServer', 'connection'], scope => register(scope));
  } else {
    register(manager.ctx);
  }
}

export async function runFolderPicker(allowFolderPicker) {
  if (process.platform !== 'win32' || allowFolderPicker === false) {
    return { status: 501, payload: { ok: false, error: 'выбор папки доступен только в Windows' } };
  }
  const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'pick-folder.ps1');
  if (!existsSync(script)) {
    return { status: 500, payload: { ok: false, error: `нет скрипта выбора папки: ${script}` } };
  }
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
      {
        encoding: 'utf8',
        timeout: 120_000,
        shell: false,
        windowsHide: true,
      },
    );
    return { status: 200, payload: { ok: true, path: (stdout || '').trim() || null } };
  } catch (error) {
    return { status: 200, payload: { ok: false, error: messageOf(error) } };
  }
}

export async function handleSkillMarksMutation(manager, request, response) {
  try {
    const body = await readRequestBody(request);
    const raw = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!raw) {
      manager.send(response, 400, { ok: false, error: 'name is required' });
      return;
    }
    const row = manager.skillInventory().find(item => item.name.toLowerCase() === raw.toLowerCase());
    if (row === undefined) {
      manager.send(response, 404, { ok: false, error: `unknown skill: ${raw}` });
      return;
    }
    if (row.entry?.file === undefined) {
      manager.send(response, 400, { ok: false, error: `у навыка «${row.name}» нет файла SKILL.md` });
      return;
    }
    const patch = {};
    if (typeof body?.model === 'boolean') patch.model = body.model;
    if (typeof body?.user === 'boolean') patch.user = body.user;
    if (Object.keys(patch).length === 0) {
      manager.send(response, 400, { ok: false, error: 'model or user boolean is required' });
      return;
    }
    const result = writeSkillMarks(row.entry.file, patch);
    manager.skillCache.delete(fileCacheKey(row.entry.file));
    const shared = await manager.rescan();
    manager.send(response, 200, {
      ok: true,
      changed: result.changed,
      file: result.file,
      marks: { modelInvocable: result.modelInvocable, userInvocable: result.userInvocable },
      ...manager.snapshot(shared),
    });
  } catch (error) {
    manager.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
  }
}

export async function handleSourcesMutation(manager, request, response) {
  try {
    const body = await readRequestBody(request);
    const action = body?.action === 'remove' ? 'remove' : body?.action === 'status' ? 'status' : 'add';
    const raw = typeof body?.path === 'string' ? body.path.trim() : '';
    if (!raw) {
      manager.send(response, 400, { ok: false, error: 'path is required' });
      return;
    }
    const path = canonical(raw);
    if (action !== 'status' && !existsSync(path)) {
      manager.send(response, 400, { ok: false, error: `папка не найдена: ${path}` });
      return;
    }
    const kind = SOURCE_KINDS.has(body?.kind) ? body.kind : 'store';
    if (action === 'add') {
      const mismatch = sourceMismatch(path, kind);
      if (mismatch !== undefined) {
        manager.send(response, 400, { ok: false, error: mismatch });
        return;
      }
    }
    const current = manager.readSources().sources;
    if (action === 'status') {
      const target = current.find(row => row.path.toLowerCase() === path.toLowerCase());
      if (target === undefined) {
        manager.send(response, 404, { ok: false, error: `папка не подключена: ${path}` });
        return;
      }
      const value = body?.value === 'on' ? true : body?.value === 'off' ? false : undefined;
      manager.writeSources(current.map(row => (row === target ? { ...row, newStatus: value } : row)));
      const stored = manager.readSources().sources.find(row => row.path.toLowerCase() === path.toLowerCase());
      const written = stored?.newStatus === undefined ? undefined : stored.newStatus === true;
      if (written !== value) {
        throw new Error(`статус не сохранился в ${manager.settings.sourcesFile ?? 'sources.json'}`);
      }
    } else {
      const withoutTarget = current.filter(row => row.path.toLowerCase() !== path.toLowerCase());
      manager.writeSources(action === 'remove' ? withoutTarget : [...withoutTarget, { path, kind }]);
    }
    const shared = await manager.rescan();
    manager.send(response, 200, { ok: true, ...manager.snapshot(shared) });
  } catch (error) {
    manager.send(response, error?.statusCode ?? 500, { ok: false, error: messageOf(error) });
  }
}

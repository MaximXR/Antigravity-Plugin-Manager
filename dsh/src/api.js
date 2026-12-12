/**
 * HTTP API client helpers for `@maximxr/dsh-project-sets`.
 */
async function readState(signal) {
  const response = await fetch(`${API}/state`, {
    headers: { accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `state failed (${response.status})`);
  return payload;
}

async function readWebviewBundle({ lang = 'ru', theme = '', signal } = {}) {
  const params = new URLSearchParams();
  if (lang) params.set('lang', lang);
  if (theme) params.set('theme', theme);
  const qs = params.toString();
  const response = await fetch(`${API}/webview-bundle${qs ? `?${qs}` : ''}`, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `webview-bundle failed (${response.status})`);
  return payload;
}

async function sendWebviewRpc(body, signal) {
  const response = await fetch(`${API}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
    ...(signal ? { signal } : {}),
  });
  const payload = await response.json();
  if (!payload?.ok && !Array.isArray(payload?.events)) {
    throw new Error(payload?.error ?? `rpc failed (${response.status})`);
  }
  return payload;
}

async function writeEnabled(project, id, value, kind = 'set', scope = 'project') {
  const enabled = value === 'default' ? null : (value === 'on' || value === true);
  const body = { kind, scope, enabled, ...(kind === 'skill' ? { skill: id } : { setId: id }) };
  if (scope === 'project') body.project = project;
  const response = await fetch(`${API}/set-enabled`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `write failed (${response.status})`);
  return payload;
}

async function writeSource(action, path, kind = 'store') {
  const response = await fetch(`${API}/sources`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ action, path, kind }),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `sources failed (${response.status})`);
  return payload;
}

async function writeMarks(name, patch) {
  const body = { name };
  if (typeof patch.model === 'boolean') body.model = patch.model;
  if (typeof patch.user === 'boolean') body.user = patch.user;
  const response = await fetch(`${API}/skill-marks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `marks failed (${response.status})`);
  return payload;
}

async function writeFolderStatus(path, value) {
  const response = await fetch(`${API}/sources`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ action: 'status', path, value }),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `folder status failed (${response.status})`);
  return payload;
}

async function restartMcpServer(server) {
  const response = await fetch(`${API}/mcp-restart`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ server }),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `mcp-restart failed (${response.status})`);
  return payload;
}

async function pickFolder() {
  const response = await fetch(`${API}/pick`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? 'папка не выбрана');
  return typeof payload.path === 'string' ? payload.path : '';
}

function describeSource(payload, kind, picked) {
  const row = (payload?.sources ?? []).find(item => item.kind === kind && samePath(item.path, picked));
  const path = row?.path ?? picked;
  const found = kind === 'skills'
    ? (payload?.skills ?? []).filter(item => samePath(item.root, path)).length
    : (payload?.sets ?? []).filter(item => samePath(item.store, path)).length;
  if (found > 0) {
    const what = kind === 'skills' ? 'навыков' : 'плагинов';
    return `Папка подключена: ${path}. Найдено ${found} ${what} — переключатели ниже.`;
  }
  const inside = kind === 'skills'
    ? 'подпапки с файлом SKILL.md'
    : 'подпапки с plugin.json, .mcp.json, rules/ или skills/';
  return `Папка подключена: ${path}, но внутри ничего не найдено. Для этого типа нужны ${inside}.`;
}

async function rescan() {
  const response = await fetch(`${API}/rescan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ force: true }),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `rescan failed (${response.status})`);
  return payload;
}

async function writeMcpModeRequest(body) {
  const response = await fetch(`${API}/mcp-mode`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `mcp-mode failed (${response.status})`);
  return payload;
}

async function rebuildMcpCache(body = {}) {
  const response = await fetch(`${API}/rebuild-cache`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `rebuild-cache failed (${response.status})`);
  return payload;
}

async function readChatBadge(sessionId, signal) {
  if (!sessionId || typeof fetch !== 'function') return null;
  const response = await fetch(`${API}/badge?sessionId=${encodeURIComponent(sessionId)}`, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) return null;
  return payload;
}

async function readChatTools({ sessionId = '', project = '', probe = false, signal } = {}) {
  const params = new URLSearchParams();
  if (sessionId) params.set('sessionId', sessionId);
  if (project) params.set('project', project);
  if (probe) params.set('probe', '1');
  const qs = params.toString();
  const response = await fetch(`${API}/chat-tools${qs ? `?${qs}` : ''}`, {
    headers: { accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `chat-tools failed (${response.status})`);
  return payload;
}

async function writeUiPrefsRequest(patch) {
  const response = await fetch(`${API}/ui-prefs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(patch ?? {}),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `ui-prefs failed (${response.status})`);
  return payload;
}

async function createMcpSetRequest(body) {
  const response = await fetch(`${API}/create-mcp-set`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const payload = await response.json();
  if (!payload?.ok) throw new Error(payload?.error ?? `create-mcp-set failed (${response.status})`);
  return payload;
}

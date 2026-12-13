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
  if (!payload?.ok) throw new Error(payload?.error ?? `ui-tools failed (${response.status})`);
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

/**
 * Shared Host utilities, safe Cordis service reader, bounded canonical JSON cache,
 * and atomic JSON persistence for `@maximxr/dsh-project-sets`.
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { artifactCore } from './vendor.js';

const execFileAsync = promisify(execFile);

export const MAX_BODY_BYTES = 256 * 1024;
const MAX_CACHE_ENTRIES = 512;

export function getService(ctx, serviceName) {
  if (!ctx) return undefined;
  if (typeof ctx.get === 'function') {
    try {
      return ctx.get(serviceName);
    } catch {
      return undefined;
    }
  }
  try {
    return ctx[serviceName];
  } catch {
    return undefined;
  }
}

export function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim());
}

export function configPath(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function positive(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return fallback;
  return number;
}

export function canonical(path) {
  return artifactCore.canonicalPath(path);
}

export function fileCacheKey(filePath) {
  const resolved = resolve(String(filePath));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function setBoundedMap(map, key, value, maxEntries = MAX_CACHE_ENTRIES) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export function isInside(child, parent) {
  const a = child.toLowerCase().replace(/[\\/]+$/, '');
  const b = parent.toLowerCase().replace(/[\\/]+$/, '');
  return a === b || a.startsWith(b + sep) || a.startsWith(`${b}/`);
}

export function ancestors(path) {
  const out = [];
  let current = resolve(path);
  for (;;) {
    out.push(current);
    const parent = dirname(current);
    if (parent === current) return out;
    current = parent;
  }
}

export function messageOf(error) {
  if (error instanceof Error) {
    return error.cause ? `${error.message} (${messageOf(error.cause)})` : error.message;
  }
  return String(error);
}

export async function settleWithin(promise, ms, signal) {
  if (signal?.aborted) return;
  let timer;
  let onAbort;
  const gate = new Promise(resolveGate => {
    timer = setTimeout(resolveGate, ms);
    timer.unref?.();
    if (signal && typeof signal.addEventListener === 'function') {
      onAbort = () => resolveGate();
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
  try {
    await Promise.race([promise.then(() => undefined, () => undefined), gate]);
  } finally {
    clearTimeout(timer);
    if (onAbort && signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export function fileStamp(file) {
  try {
    const info = statSync(file);
    return `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
  } catch {
    return undefined;
  }
}

function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const val of Object.values(obj)) {
    deepFreeze(val);
  }
  return obj;
}

const jsonCache = new Map();

export function invalidateJsonCache(path) {
  if (!path) {
    jsonCache.clear();
    return;
  }
  jsonCache.delete(fileCacheKey(path));
}

export function writeJsonAtomic(path, document) {
  const key = fileCacheKey(path);
  try {
    artifactCore.writeJsonAtomicSync(path, document);
  } finally {
    jsonCache.delete(key);
  }
}

export function readJson(path) {
  const key = fileCacheKey(path);
  const stamp = fileStamp(path);
  if (stamp === undefined) {
    jsonCache.delete(key);
    return undefined;
  }
  const cached = jsonCache.get(key);
  if (cached !== undefined && cached.stamp === stamp) {
    return cached.value;
  }
  try {
    const value = deepFreeze(JSON.parse(readFileSync(path, 'utf8')));
    setBoundedMap(jsonCache, key, { stamp, value });
    return value;
  } catch {
    jsonCache.delete(key);
    return undefined;
  }
}

export function readJsonMutableObject(path) {
  const doc = readJson(path);
  return doc !== null && typeof doc === 'object' && !Array.isArray(doc) ? { ...doc } : {};
}

export function directoriesOf(path) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter(entry => entry.isDirectory() || entry.isSymbolicLink())
      .map(entry => entry.name)
      .filter(entry => !entry.startsWith('.'));
  } catch {
    return [];
  }
}

export function markdownFiles(path) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
      .map(entry => entry.name)
      .sort();
  } catch {
    return [];
  }
}

export function stripFrontmatter(text) {
  return artifactCore.stripFrontmatter(text);
}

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

export function sameStringArray(left, right) {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function firstText(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

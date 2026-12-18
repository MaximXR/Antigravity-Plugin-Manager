/**
 * Profile & state directory resolution for `@maximxr/dsh-project-sets`.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getService, readJson } from './util.js';

export const DEFAULT_SOURCES_DIR = 'project-sets';
export const DEFAULT_SOURCES_FILE = 'sources.json';
export const DEFAULT_GLOBAL_FILE = 'global.json';

const PROFILE_ROOT_FILE = 'cordis.yml';
const PROFILES_DIR_NAME = 'profiles';

let ownNameCache;
let ownVersionCache;
function loadOwnManifest() {
  if (ownNameCache !== undefined) return;
  ownNameCache = null;
  ownVersionCache = '0.0.0';
  try {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    if (typeof manifest?.name === 'string' && manifest.name.trim()) ownNameCache = manifest.name.trim();
    if (typeof manifest?.version === 'string' && manifest.version.trim()) ownVersionCache = manifest.version.trim();
  } catch {
    /* only needed for fallback profiles scan / handshake metadata */
  }
}

export function ownName() {
  loadOwnManifest();
  return ownNameCache;
}

export function ownVersion() {
  loadOwnManifest();
  return ownVersionCache || '0.0.0';
}

function contextPath(ctx, key) {
  let raw;
  try {
    raw = ctx?.[key];
  } catch {
    return undefined;
  }
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const text = raw.trim();
  if (!text.startsWith('file:')) return text;
  try {
    return fileURLToPath(text);
  } catch {
    return undefined;
  }
}

export function looksLikeProfileDir(dir) {
  if (typeof dir !== 'string' || !dir.trim() || !existsSync(dir)) return false;
  if (existsSync(join(dir, PROFILE_ROOT_FILE))) return true;
  if (basename(dirname(dir)).toLowerCase() === PROFILES_DIR_NAME) return true;
  const manifest = readJson(join(dir, 'package.json'));
  return manifest !== null && typeof manifest === 'object' && manifest.dsh?.profile !== undefined;
}

export function profileDirFromPath(path) {
  if (typeof path !== 'string' || !path.trim()) return undefined;
  let current = resolve(path);
  try {
    if (statSync(current).isFile()) current = dirname(current);
  } catch {
    if (/\.(?:ya?ml|json|m?js)$/i.test(current)) current = dirname(current);
  }
  if (looksLikeProfileDir(current)) return current;
  for (;;) {
    const parent = dirname(current);
    if (parent === current) return undefined;
    if (basename(current).toLowerCase() === 'node_modules' && looksLikeProfileDir(parent)) return parent;
    current = parent;
  }
}

export function harnessHomeOf(ctx) {
  const provided = getService(ctx, 'dshHomePath');
  if (typeof provided === 'function') {
    try {
      const home = provided();
      if (typeof home === 'string' && home.trim()) return home.trim();
    } catch {}
  } else if (typeof provided === 'string' && provided.trim()) {
    return provided.trim();
  }
  const env = process.env.DSH_HOME;
  if (typeof env === 'string' && env.trim()) return env.trim();
  return join(homedir(), '.dsh');
}

function profileNameFromEnv() {
  const name = process.env.DSH_PROFILE;
  return typeof name === 'string' && name.trim() ? name.trim() : undefined;
}

function profileNameFromArgv(argv = process.argv) {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--profile' || arg === '-p') {
      const value = argv[index + 1];
      if (typeof value === 'string' && value.trim() && !value.trim().startsWith('-')) return value.trim();
      continue;
    }
    if (typeof arg === 'string' && arg.startsWith('--profile=')) {
      const value = arg.slice('--profile='.length).trim();
      if (value) return value;
    }
  }
  return undefined;
}

function profileDirFromHome(ctx) {
  const profilesDir = join(harnessHomeOf(ctx), PROFILES_DIR_NAME);
  let entries;
  try {
    entries = readdirSync(profilesDir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = join(profilesDir, entry.name);
    if (looksLikeProfileDir(dir)) candidates.push(dir);
  }
  if (candidates.length === 0) return undefined;
  const preferred = profileNameFromEnv() ?? profileNameFromArgv();
  if (preferred !== undefined) {
    const named = candidates.find(dir => basename(dir).toLowerCase() === preferred.toLowerCase());
    if (named !== undefined) return named;
  }
  const packageName = ownName();
  for (const pkgCandidate of [packageName, '@local/dsh-project-sets'].filter(Boolean)) {
    const installed = candidates.filter(dir => existsSync(join(dir, 'node_modules', ...pkgCandidate.split('/'))));
    if (installed.length === 1) return installed[0];
  }
  const withStateDir = candidates.filter(dir => existsSync(join(dir, DEFAULT_SOURCES_DIR)));
  if (withStateDir.length === 1) return withStateDir[0];
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function resolveProfileDir(ctx) {
  const tried = [];
  for (const key of ['baseUrl', 'baseDir']) {
    tried.push(`ctx.${key}`);
    const dir = profileDirFromPath(contextPath(ctx, key));
    if (dir !== undefined) return { dir, source: `ctx.${key}`, tried };
  }

  tried.push('$DSH_PROFILE_DIR');
  const direct = process.env.DSH_PROFILE_DIR;
  if (typeof direct === 'string' && direct.trim() && looksLikeProfileDir(direct.trim())) {
    return { dir: resolve(direct.trim()), source: '$DSH_PROFILE_DIR', tried };
  }

  const home = harnessHomeOf(ctx);
  tried.push('$DSH_PROFILE / --profile');
  const name = profileNameFromEnv() ?? profileNameFromArgv();
  if (name !== undefined) {
    const dir = join(home, PROFILES_DIR_NAME, name);
    if (looksLikeProfileDir(dir)) return { dir, source: `$DSH_PROFILE=${name}`, tried };
  }

  tried.push(`profiles в ${home}`);
  const scanned = profileDirFromHome(ctx);
  if (scanned !== undefined) return { dir: scanned, source: `profiles: ${basename(scanned)}`, tried };

  return { dir: undefined, source: undefined, tried };
}

export function stateDirOf(ctx) {
  const resolved = resolveProfileDir(ctx);
  if (resolved.dir !== undefined) {
    return {
      dir: join(resolved.dir, DEFAULT_SOURCES_DIR),
      profileDir: resolved.dir,
      source: resolved.source,
      tried: resolved.tried,
      degraded: false,
    };
  }
  return {
    dir: join(process.cwd(), '.dsh', DEFAULT_SOURCES_DIR),
    profileDir: undefined,
    source: 'рабочая папка (профиль не найден)',
    tried: resolved.tried,
    degraded: true,
  };
}

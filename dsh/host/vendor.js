/**
 * CommonJS bridge for `@maximxr/dsh-project-sets` Host modules.
 *
 * - Inside the monorepo (`../services` & `../webview` present), loads directly from
 *   monorepo root so live edits apply immediately without rebuilding `vendor/`.
 * - Inside a standalone npm package (`dsh/vendor/` bundled by `build.mjs`), loads
 *   from `./vendor/` (`{"type": "commonjs"}`) with zero external dependencies.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_DIR = dirname(fileURLToPath(import.meta.url));
export const DSH_PACKAGE_ROOT = resolve(HOST_DIR, '..');
export const VENDOR_ROOT = join(DSH_PACKAGE_ROOT, 'vendor');
export const MONOREPO_ROOT = resolve(DSH_PACKAGE_ROOT, '..');

const cjsRequire = createRequire(import.meta.url);

export function hasMonorepoSources() {
  return existsSync(join(MONOREPO_ROOT, 'services', 'shared-core', 'index.cjs'))
    && existsSync(join(MONOREPO_ROOT, 'webview', 'index.html'));
}

export function resolveSharedRoot(options = {}) {
  if (options.preferVendor === true) {
    if (existsSync(join(VENDOR_ROOT, 'services', 'shared-core', 'index.cjs'))) {
      return VENDOR_ROOT;
    }
  }
  if (hasMonorepoSources()) {
    return MONOREPO_ROOT;
  }
  if (existsSync(join(VENDOR_ROOT, 'services', 'shared-core', 'index.cjs'))) {
    return VENDOR_ROOT;
  }
  throw new Error(
    `@maximxr/dsh-project-sets: shared core not found in ${VENDOR_ROOT} or ${MONOREPO_ROOT}. Run "node build.mjs" first.`,
  );
}

export function loadSharedModule(relPath, options = {}) {
  const root = resolveSharedRoot(options);
  return cjsRequire(join(root, relPath));
}

export const artifactCore = loadSharedModule(join('services', 'shared-core', 'index.cjs'));

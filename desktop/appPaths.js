'use strict';

/**
 * desktop/appPaths.js — Single Source of Truth for Desktop Module & Asset Resolution.
 *
 * Eliminates path-depth drift between:
 *   1. Unpacked Monorepo Dev (`desktop/` + `../services`, `../webview`, `../locales`, `../resources`)
 *   2. Packaged Electron `app.asar` (`app.asar/` + `./services`, `./webview`, `./locales`, `./resources`,
 *      where `desktop/services/*` and `../services/*` merge into `app.asar/services/`).
 *
 * Because `appPaths.js` sits at `desktop/appPaths.js` (`app.asar/appPaths.js`), its relative
 * position to `main.js` (`./appPaths`) and `services/projects.js` (`../appPaths`) is 100% invariant
 * across both topologies.
 */

const fs = require('fs');
const path = require('path');

const DESKTOP_DIR = __dirname;

const SERVICES_DIR = fs.existsSync(path.join(DESKTOP_DIR, 'services', 'shared-core', 'index.cjs'))
  ? path.join(DESKTOP_DIR, 'services')
  : path.resolve(DESKTOP_DIR, '..', 'services');

const WEBVIEW_DIR = fs.existsSync(path.join(DESKTOP_DIR, 'webview', 'index.html'))
  ? path.join(DESKTOP_DIR, 'webview')
  : path.resolve(DESKTOP_DIR, '..', 'webview');

const LOCALES_DIR = fs.existsSync(path.join(DESKTOP_DIR, 'locales', 'translations.js'))
  ? path.join(DESKTOP_DIR, 'locales')
  : path.resolve(DESKTOP_DIR, '..', 'locales');

const RESOURCES_DIR = fs.existsSync(path.join(DESKTOP_DIR, 'resources', 'icon.png'))
  ? path.join(DESKTOP_DIR, 'resources')
  : path.resolve(DESKTOP_DIR, '..', 'resources');

function requireService(name) {
  return require(path.join(SERVICES_DIR, name));
}

function requireSharedCore() {
  return require(path.join(SERVICES_DIR, 'shared-core', 'index.cjs'));
}

function requireLocales() {
  return require(path.join(LOCALES_DIR, 'translations.js'));
}

function resolveWebviewPath(filename = '') {
  return filename ? path.join(WEBVIEW_DIR, filename) : WEBVIEW_DIR;
}

function resolveResourcePath(filename = '') {
  return filename ? path.join(RESOURCES_DIR, filename) : RESOURCES_DIR;
}

module.exports = {
  DESKTOP_DIR,
  SERVICES_DIR,
  WEBVIEW_DIR,
  LOCALES_DIR,
  RESOURCES_DIR,
  requireService,
  requireSharedCore,
  requireLocales,
  resolveWebviewPath,
  resolveResourcePath,
};

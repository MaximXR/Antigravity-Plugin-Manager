'use strict';

const fs = require('fs');
const path = require('path');

let translationsModule;
try {
  translationsModule = require('../locales/translations');
} catch (_) {
  try {
    translationsModule = require('./locales/translations');
  } catch (__) {}
}
const translations = (translationsModule && translationsModule.translations) || {};

const WEBVIEW_JS_MODULES = [
  'state.js',
  'syncEta.js',
  'ipc.js',
  'controls.js',
  'actions.js',
  'cards.js',
  'pluginDetails.js',
  'activeContext.js',
  'modals.js',
  'main.js'
];

/**
 * Assembles webview script content from modular webview/js/ directory (Zero-Bundler in-memory assembly).
 */
function getWebviewScript(webviewDir) {
  const baseDir = webviewDir || path.join(__dirname, '..', 'webview');
  const jsDir = path.join(baseDir, 'js');
  if (fs.existsSync(jsDir)) {
    return WEBVIEW_JS_MODULES
      .filter((m) => fs.existsSync(path.join(jsDir, m)))
      .map((m) => fs.readFileSync(path.join(jsDir, m), 'utf8'))
      .join('\n\n');
  }
  return '';
}

/**
 * Universal HTML Template Hydration Engine (SSOT)
 * Hydrates webview/index.html with translation dictionary, user settings, and fallback labels.
 */
function hydrateWebviewHtml(html, lang = 'en', configLang = 'auto') {
  if (!lang) lang = 'en';
  const langKey = lang.toLowerCase().split('-')[0];
  const dict = translations[langKey] || translations.ru || translations.en || {};
  const enDict = translations.en || {};

  // 1. Language selector options
  html = html.replace(/\{\{lang\}\}/g, lang);
  html = html.replace(/\{\{configLangAuto\}\}/g, configLang === 'auto' ? 'selected' : '');
  html = html.replace(/\{\{configLangEn\}\}/g, configLang === 'en' ? 'selected' : '');
  html = html.replace(/\{\{configLangRu\}\}/g, configLang === 'ru' ? 'selected' : '');

  // 2. Dictionary token replacements
  html = html.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, key) => {
    if (dict[key] !== undefined) {
      return dict[key];
    }
    if (key.endsWith('Esc')) {
      const baseKey = key.slice(0, -3);
      if (dict[baseKey] !== undefined) {
        return String(dict[baseKey]).replace(/"/g, '&quot;');
      }
    }
    if (enDict[key] !== undefined) {
      return enDict[key];
    }
    if (key.endsWith('Esc')) {
      const baseKey = key.slice(0, -3);
      if (enDict[baseKey] !== undefined) {
        return String(enDict[baseKey]).replace(/"/g, '&quot;');
      }
    }
    return match;
  });

  return html;
}

module.exports = {
  getWebviewScript,
  hydrateWebviewHtml
};

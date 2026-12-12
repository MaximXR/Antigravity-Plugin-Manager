/**
 * Constants, safe Cordis service accessors, junction-aware path helpers,
 * and user-friendly error explanations for `@maximxr/dsh-project-sets`.
 */
const PACKAGE_NAME = '@maximxr/dsh-project-sets';
const PANEL_ID = 'project-sets';
const API = '/api/project-sets';
const UI_PREFS_LS_KEY = 'dsh.project-sets.ui-prefs';

const DEFAULT_UI_PREFS = Object.freeze({
  showLiveIndicators: true,
  showHeaderButton: true,
  showModelMenuOption: true,
  showSidebarMenuItem: true,
  autoRebuild24h: true,
  panelTheme: 'dsh',
  panelView: 'unified',
});

const SKILL_LABELS = {
  name: 'навык',
  on: 'навык работает',
  off: 'навык не работает',
  kindWhy: 'так решает встроенное умолчание: навыки из подключённых папок включаются сами',
};

const SET_LABELS = {
  name: 'набор',
  on: 'набор подключён',
  off: 'набор не подключён',
  kindWhy: 'так решает встроенное умолчание: наборы включаются вручную',
};

const PANEL_TITLES = {
  ru: 'Плагины проекта',
  en: 'Project plugins',
  zh: '项目插件集',
};

const MCP_MODE_NAMES = {
  lazy: 'Lazy (имена)',
  brief: 'Кратко (визитка)',
  eager: 'Полный (Eager)',
  'per-tool': 'По файлу (выборочно)',
};

function formatBytesCompact(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} Б`;
  return `${(n / 1024).toFixed(1)} КБ`;
}

function describeMcpModeVerdict(modeView) {
  if (!modeView) {
    return { label: 'итог: Кратко (умолч.)', tone: 'idle', title: 'Режим загрузки MCP-инструментов по умолчанию' };
  }
  const effName = MCP_MODE_NAMES[modeView.effective] ?? modeView.effective;
  if (modeView.source === 'project') {
    return {
      label: `итог: ${effName} (проект)`,
      tone: modeView.effective === 'eager' ? 'warn' : 'idle',
      title: `Для этого проекта явно выбран режим «${effName}»`,
    };
  }
  if (modeView.source === 'global') {
    return {
      label: `итог: ${effName} (глоб.)`,
      tone: modeView.effective === 'eager' ? 'warn' : 'idle',
      title: `Глобально для этого набора выбран режим «${effName}»`,
    };
  }
  if (modeView.source === 'file') {
    const toolsHint = Array.isArray(modeView.eagerTools) && modeView.eagerTools.length > 0
      ? `: ${modeView.eagerTools.join(', ')}`
      : '';
    return {
      label: `итог: ${effName} (файл)`,
      tone: 'idle',
      title: `Берётся из mcp_config.json самого плагина${toolsHint}`,
    };
  }
  return {
    label: `итог: ${effName} (умолч.)`,
    tone: 'idle',
    title: `В mcp_config.json режим не задан — используется глобальное умолчание «${effName}»`,
  };
}

function service(ctx, name) {
  if (!ctx) return undefined;
  if (typeof ctx.get === 'function') {
    try {
      return ctx.get(name);
    } catch {
      return undefined;
    }
  }
  try {
    return ctx[name];
  } catch {
    return undefined;
  }
}

function activeLangOf(ctx) {
  try {
    const raw = String(service(ctx, 'locale')?.getSnapshot?.()?.locale ?? 'ru').toLowerCase();
    if (raw.startsWith('en')) return 'en';
    return 'ru';
  } catch {
    return 'ru';
  }
}

function panelTitleOf(ctx) {
  try {
    const raw = String(service(ctx, 'locale')?.getSnapshot?.()?.locale ?? 'ru').toLowerCase();
    if (raw.startsWith('zh')) return PANEL_TITLES.zh;
    if (raw.startsWith('en')) return PANEL_TITLES.en;
    return PANEL_TITLES.ru;
  } catch {
    return PANEL_TITLES.ru;
  }
}

function formatSnapshotTime(ctx) {
  let tag = 'ru-RU';
  try {
    const raw = String(service(ctx, 'locale')?.getSnapshot?.()?.locale ?? 'ru').toLowerCase();
    if (raw.startsWith('zh')) tag = 'zh-CN';
    else if (raw.startsWith('en')) tag = 'en-US';
  } catch {}
  try {
    return new Date().toLocaleTimeString(tag);
  } catch {
    return '';
  }
}

function currentSessionId(ctx) {
  try {
    const snapshot = service(ctx, 'sessions')?.list?.getSnapshot?.();
    const byId = snapshot?.byId;
    if (!byId) return undefined;
    return Object.values(byId).find(session => (session?.retainedBy?.mainView ?? 0) > 0)?.id;
  } catch {
    return undefined;
  }
}

function shortSessionId(sessionId) {
  const raw = String(sessionId ?? '').trim();
  if (!raw) return '';
  const stripped = raw.startsWith('session-') ? raw.slice(8) : raw;
  return stripped.length > 8 ? `${stripped.slice(0, 8)}…` : stripped;
}

function sessionTitleOf(ctx, sessionId, fallbackTitle = '') {
  if (!sessionId) return String(fallbackTitle ?? '').trim();
  try {
    const row = service(ctx, 'sessions')?.list?.getSnapshot?.()?.byId?.[sessionId];
    const t = row?.title ?? row?.displayTitle ?? row?.header?.title ?? '';
    if (typeof t === 'string' && t.trim()) return t.trim();
  } catch {}
  return String(fallbackTitle ?? '').trim();
}

function formatSessionOptionLabel(ctx, sessionId, fallbackTitle = '') {
  const title = sessionTitleOf(ctx, sessionId, fallbackTitle);
  const shortId = shortSessionId(sessionId);
  if (title) return shortId ? `${title} (${shortId})` : title;
  return shortId ? `Новый чат без названия (${shortId})` : String(sessionId ?? '');
}

function projectPathForSession(ctx, sessionId) {
  if (!sessionId) return '';
  try {
    const items = service(ctx, 'workspaces')?.list?.getSnapshot?.()?.items ?? [];
    const workspace = items.find(item => (item?.sessionIds ?? []).includes(sessionId));
    return typeof workspace?.path === 'string' ? workspace.path : '';
  } catch {
    return '';
  }
}

function allClientWorkspacePaths(ctx) {
  try {
    const items = service(ctx, 'workspaces')?.list?.getSnapshot?.()?.items ?? [];
    return items
      .map(item => (typeof item?.path === 'string' ? item.path.trim() : ''))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function resolveSlotSessionId(props, ctx) {
  if (props && typeof props.sessionId === 'string' && props.sessionId.trim()) {
    return props.sessionId.trim();
  }
  const active = currentSessionId(ctx);
  if (active) return active;
  try {
    if (typeof location !== 'undefined') {
      const str = `${location.pathname || ''}${location.hash || ''}`;
      const match = str.match(/session[/:]([a-zA-Z0-9_-]+)/);
      if (match) return match[1];
    }
  } catch {}
  return '';
}

function createMcpIconSvg(className, size = 16) {
  return h('svg', {
    className,
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'currentColor',
    fillRule: 'evenodd',
    clipRule: 'evenodd',
    'aria-hidden': 'true',
  },
    h('path', { d: 'M15.688,2.343C14.69,1.371 13.076,1.371 12.078,2.343L2.452,11.783C2.119,12.107 1.582,12.107 1.249,11.783C1.09,11.628 1,11.415 1,11.193C1,10.971 1.09,10.758 1.249,10.603L10.875,1.163C12.539,-0.456 15.227,-0.456 16.891,1.163C17.835,2.081 18.284,3.399 18.095,4.703C19.415,4.515 20.75,4.952 21.704,5.883L21.754,5.933C22.55,6.707 23,7.772 23,8.883C23,9.994 22.55,11.059 21.754,11.833L13.048,20.37C12.995,20.422 12.965,20.493 12.965,20.567C12.965,20.64 12.995,20.711 13.048,20.763L14.836,22.517C14.995,22.672 15.085,22.885 15.085,23.107C15.085,23.329 14.995,23.542 14.836,23.697C14.503,24.021 13.966,24.021 13.633,23.697L11.845,21.944C11.473,21.583 11.263,21.086 11.263,20.567C11.263,20.048 11.473,19.551 11.845,19.19L20.551,10.652C21.029,10.187 21.298,9.548 21.298,8.882C21.298,8.216 21.029,7.577 20.551,7.112L20.501,7.063C19.504,6.092 17.893,6.091 16.894,7.06L9.722,14.094L9.622,14.193C9.289,14.517 8.751,14.517 8.418,14.193C8.259,14.038 8.169,13.825 8.169,13.603C8.169,13.381 8.259,13.168 8.418,13.013L15.691,5.88C16.167,5.415 16.435,4.778 16.435,4.113C16.435,3.447 16.166,2.808 15.688,2.343Z' }),
    h('path', { d: 'M14.485,4.703C14.644,4.548 14.734,4.335 14.734,4.113C14.734,3.891 14.644,3.678 14.485,3.523C14.152,3.199 13.614,3.199 13.281,3.523L6.162,10.505C5.366,11.279 4.916,12.344 4.916,13.455C4.916,14.566 5.366,15.631 6.162,16.405C7.826,18.024 10.514,18.024 12.178,16.405L19.298,9.423C19.457,9.268 19.547,9.055 19.547,8.833C19.547,8.611 19.457,8.398 19.298,8.243C18.965,7.919 18.427,7.919 18.094,8.243L10.975,15.225C9.977,16.197 8.363,16.197 7.365,15.225C6.887,14.76 6.618,14.121 6.618,13.455C6.618,12.789 6.887,12.15 7.365,11.685L14.485,4.703Z' }));
}

const createToolsIconSvg = createMcpIconSvg;

const ICON_CHEVRON_RIGHT = h('svg', {
  viewBox: '0 0 16 16',
  width: 14,
  height: 14,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': 'true',
}, h('path', { d: 'M6 3.5 10.5 8 6 12.5' }));

function currentProjectPath(ctx) {
  const sessionId = currentSessionId(ctx);
  if (sessionId === undefined) return '';
  try {
    const items = service(ctx, 'workspaces')?.list?.getSnapshot?.()?.items ?? [];
    const workspace = items.find(item => (item?.sessionIds ?? []).includes(sessionId));
    return typeof workspace?.path === 'string' ? workspace.path : '';
  } catch {
    return '';
  }
}

function normalizePathCompare(val) {
  return String(val ?? '').replaceAll('/', '\\').toLowerCase().replace(/\\+$/, '');
}

function samePath(left, right) {
  if (!left || !right) return false;
  return normalizePathCompare(left) === normalizePathCompare(right);
}

function projectMatches(item, candidatePath, activeSessionId) {
  if (!item) return false;
  if (candidatePath) {
    if (samePath(item.path, candidatePath)) return true;
    if (Array.isArray(item.rawPaths) && item.rawPaths.some(raw => samePath(raw, candidatePath))) {
      return true;
    }
  }
  if (activeSessionId && Array.isArray(item.sessionIds) && item.sessionIds.includes(activeSessionId)) {
    return true;
  }
  return false;
}

function workspacePathsKey(ctx) {
  try {
    const items = service(ctx, 'workspaces')?.list?.getSnapshot?.()?.items ?? [];
    return items
      .map(item => (typeof item?.path === 'string' ? item.path : ''))
      .filter(Boolean)
      .join('\u0000');
  } catch {
    return '';
  }
}

function explain(text) {
  const raw = typeof text === 'string' ? text : String(text ?? '');
  if (/already in use|already registered in this scope/.test(raw)) {
    return `${raw} — имя уже занято глобальным сервером или прежним подключением. Нажмите «Перечитать и переподключить», а если не помогло, закройте и снова откройте этот чат.`;
  }
  return raw;
}

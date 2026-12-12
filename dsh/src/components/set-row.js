/**
 * Unified set health & `SetRow` card component for `@maximxr/dsh-project-sets`.
 */
function evaluateSetHealth(entry, live) {
  const mcpIssues = (live?.mcp ?? [])
    .filter(r => r.status === 'error' || r.status === 'reconnecting');
  const mcpErrors = mcpIssues
    .filter(r => r.error)
    .map(r => `MCP ${r.name}: ${r.error}`);
  const errors = [
    ...(entry.problems ?? []),
    ...(entry.skillProblems ?? []),
    ...(live?.errors ?? []),
    ...mcpErrors,
  ];
  const muted = entry.mutedSkills ?? 0;
  const hasBlockingError = errors.length > 0 || mcpIssues.length > 0;
  const hasFilterIssue = hasBlockingError || muted > 0;
  return { errors, muted, hasBlockingError, hasFilterIssue };
}

function setTone(entry, view, live) {
  if (view?.effective !== true) return undefined;
  const { hasBlockingError } = evaluateSetHealth(entry, live);
  return hasBlockingError ? undefined : 'on';
}

const DEDICATED_CONFIG_NAMES = { 'mcp_config.json': true, '.mcp.json': true, 'mcp.json': true };

const SetRow = memo(function SetRow({
  entry,
  view,
  mcpModeView,
  index,
  busy,
  modeBusy,
  onProject,
  onGlobal,
  onMcpMode,
  live,
}) {
  const chips = [];
  if (entry.rules > 0) chips.push(h('span', { className: 'psx-chip', key: 'rules' }, `правил: ${entry.rules}`));
  if (entry.skills > 0) {
    const total = entry.skillsTotal ?? entry.skills;
    const label = total > entry.skills ? `скиллов: ${entry.skills} из ${total}` : `скиллов: ${entry.skills}`;
    chips.push(h('span', { className: total > entry.skills ? 'psx-chip psx-chip-warn' : 'psx-chip', key: 'skills' }, label));
  } else if ((entry.skillsTotal ?? 0) > 0) {
    chips.push(h('span', { className: 'psx-chip psx-chip-warn', key: 'skills' }, `скиллов: 0 из ${entry.skillsTotal}`));
  }
  for (const name of entry.servers) {
    const record = live?.mcp?.find(item => item.name === name);
    const isOk = record?.status === 'active';
    const isWarn = record?.status === 'error' || record?.status === 'reconnecting';
    const className = isOk ? 'psx-chip psx-chip-ok'
      : isWarn ? 'psx-chip psx-chip-warn' : 'psx-chip';
    const title = record?.status === 'deferred'
      ? 'Подключится при первом сообщении в чате (единый процесс на весь DSH, без старта в пустых окнах)'
      : record?.status === 'connecting' ? 'Подключение MCP…'
      : record?.status === 'reconnecting' ? `Переподключение MCP: ${record.error ?? ''}`
      : isOk ? `Общий процесс MCP активен: инструментов ${record.toolCount ?? 0}, подключено чатов: ${record.consumers ?? 1}`
      : record?.error ? explain(record.error) : undefined;
    chips.push(h('span', { className, title, key: `mcp-${name}` }, `MCP: ${name}`));
  }
  if (chips.length === 0) {
    chips.push(h('span', { className: 'psx-chip psx-chip-off', key: 'none' }, 'нет правил, скиллов и MCP'));
  }

  const { errors, muted } = evaluateSetHealth(entry, live);
  const tone = setTone(entry, view, live);
  const half = entry.halfSkills ?? 0;
  const skillNote = muted > 0
    ? `закрыто для всех: ${muted} — эти навыки набора не увидит ни модель, ни человек (метки в их SKILL.md)`
    : half > 0 ? `с одним каналом: ${half} — у этих навыков набора закрыт либо каталог модели, либо /вызов` : undefined;

  const hasMcp = Array.isArray(entry.servers) && entry.servers.length > 0 && typeof onMcpMode === 'function';
  let mcpModeRow = null;
  if (hasMcp) {
    const mv = mcpModeView ?? {};
    const fileLabel = mv.fileMode
      ? `файл: ${MCP_MODE_NAMES[mv.fileMode] ?? mv.fileMode}`
      : `умолч.: ${MCP_MODE_NAMES[mv.defaultMode] ?? 'Кратко (визитка)'}`;
    const globalChosen = mv.global ?? 'auto';
    const projChosen = mv.project;
    const globalInheritedLabel = MCP_MODE_NAMES[mv.globalEffective] ?? 'Кратко';
    const verdict = describeMcpModeVerdict(mv);
    const canSaveToFile = Boolean(entry.mcpConfigFile && DEDICATED_CONFIG_NAMES[entry.mcpConfigFile]);

    const projModeBtn = (val, text, title) => h('button', {
      type: 'button',
      className: `psx-seg-btn ${projChosen === val ? 'active' : ''}`,
      disabled: Boolean(modeBusy),
      title,
      onClick: () => onMcpMode(entry.id, 'project', val ?? 'auto', false),
    }, text);

    mcpModeRow = h('div', { className: 'psx-marks-row' },
      h('span', {
        className: 'psx-marks-label',
        title: 'Как инструменты MCP этого набора подаются в контекст модели (без сжигания кэша при переключении посреди чата)',
      }, 'Контекст MCP:'),
      h('label', { className: 'psx-default-mode-bar', title: 'Глобальный режим для всех проектов, где нет переопределения проекта' },
        h('span', null, 'глобально:'),
        h('select', {
          className: 'psx-mode-select',
          value: globalChosen,
          disabled: Boolean(modeBusy),
          'aria-label': `Глобальный режим MCP для ${entry.title}`,
          onChange: ev => onMcpMode(entry.id, 'global', ev.target.value, false),
        },
          h('option', { value: 'auto' }, `Авто (${fileLabel})`),
          h('option', { value: 'lazy' }, 'Lazy (только имена)'),
          h('option', { value: 'brief' }, 'Кратко (визитка)'),
          h('option', { value: 'eager' }, 'Полный (Eager)'))),
      h('div', { className: 'psx-seg', title: 'Переопределение режима MCP только для выбранного проекта' },
        h('span', { className: 'psx-seg-label' }, 'Проект:'),
        h('div', { className: 'psx-seg-group' },
          projModeBtn(undefined, 'По умолч.', `Наследует глобальный выбор (${globalInheritedLabel})`),
          projModeBtn('lazy', 'Lazy', 'Только имена инструментов в хвосте (~10 ток.), схема по запросу'),
          projModeBtn('brief', 'Кратко', 'Имена + аргументы + 1 фраза описания в хвосте (~45 ток.)'),
          projModeBtn('eager', 'Полный', 'Полная нативная JSON-схема в request.tools (если чат уже идёт — временно в хвосте до /compact)'))),
      canSaveToFile ? h('button', {
        type: 'button',
        className: 'psx-btn psx-btn-xs psx-btn-save-file',
        disabled: Boolean(modeBusy),
        title: `Записать текущий итоговый режим (${MCP_MODE_NAMES[mv.effective] ?? mv.effective}) в сам файл ${entry.mcpConfigFile} этого плагина`,
        onClick: () => onMcpMode(entry.id, 'project', mv.effective === 'per-tool' ? 'eager' : (mv.effective ?? 'brief'), true),
      }, modeBusy ? 'Запись…' : '💾 В файл') : null,
      h('span', { className: `psx-reach psx-reach-${verdict.tone}`, title: verdict.title }, verdict.label));
  }

  return h('div', { className: `psx-item ${tone === undefined ? 'psx-off' : `psx-item-tone-${tone}`}` },
    h('div', { className: 'psx-item-head' },
      h('div', { className: 'psx-item-main' },
        h('div', { className: 'psx-title-row' },
          index === undefined ? null : h('span', { className: 'psx-index' }, `#${index}`),
          h('span', { className: 'psx-name' }, entry.title),
          h('span', { className: 'psx-sub' }, entry.id)),
        entry.description ? h('div', { className: 'psx-desc' }, entry.description) : null,
        h('div', { className: 'psx-meta' }, chips),
        h('div', { className: 'psx-path' }, entry.path)),
      h(ItemControls, {
        view,
        labels: SET_LABELS,
        busy,
        onProject: value => onProject(entry.id, value),
        onGlobal: value => onGlobal(entry.id, value),
      })),
    mcpModeRow,
    entry.selfDisabled
      ? h('div', { className: 'psx-note' },
          'в plugin.json стоит disabled: true — набор отключает сам себя. Режимы «найденные» его не включат, но переключатель может.')
      : null,
    skillNote ? h('div', { className: muted > 0 ? 'psx-error' : 'psx-note' }, skillNote) : null,
    ...(entry.skillNotes ?? []).map((text, key) => h('div', { className: 'psx-note', key: `note-${key}` }, text)),
    ...errors.map((text, key) => h('div', { className: 'psx-error', key: `error-${key}` }, explain(text))));
});

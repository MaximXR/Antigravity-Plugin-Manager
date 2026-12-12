/**
 * `SkillRow` card component for standalone bare skills in `@maximxr/dsh-project-sets`.
 */
function skillTone(row, view) {
  if (row.problem !== undefined || view?.effective !== true) return undefined;
  const { channels } = channelVerdict(row);
  return channels === 2 ? 'on' : channels === 1 ? 'warn' : undefined;
}

const SkillRow = memo(function SkillRow({ row, view, index, switchBusy, marksBusy, onProject, onGlobal, onMarks }) {
  const reach = channelVerdict(row);
  const tone = skillTone(row, view);
  const slashClosed = row.userInvocable === false;
  const mark = (markName, label, checked, title) => h('label', {
    className: 'psx-switch',
    title,
    key: markName,
  },
    h('input', {
      type: 'checkbox',
      role: 'switch',
      checked,
      disabled: marksBusy,
      'aria-label': `${label}: ${row.name}`,
      onChange: event => onMarks(row.name, { [markName]: event.target.checked }),
    }),
    h('span', { className: 'psx-track' }),
    label);

  return h('div', {
    className: `psx-item ${tone === undefined ? 'psx-off' : `psx-item-tone-${tone}`}`,
  },
    h('div', { className: 'psx-item-head' },
      h('div', { className: 'psx-item-main' },
        h('div', { className: 'psx-title-row' },
          h('span', { className: 'psx-index' }, `#${index}`),
          h('span', {
            className: `psx-slash ${slashClosed ? 'psx-slash-off' : ''}`,
            title: slashClosed
              ? 'В файле user-invocable: false — этого вызова нет в меню /'
              : `Человек вызывает навык как /${row.name}`,
          }, `/${row.name}`)),
        row.description ? h('div', { className: 'psx-desc' }, row.description) : null,
        h('div', { className: 'psx-path' }, row.file ?? row.root)),
      h(ItemControls, {
        view,
        labels: SKILL_LABELS,
        problem: row.problem,
        busy: row.problem !== undefined || switchBusy,
        onProject: value => onProject(row.name, value),
        onGlobal: value => onGlobal(row.name, value),
      })),
    h('div', { className: 'psx-marks-row' },
      h('span', { className: 'psx-marks-label' }, 'метки в файле:'),
      mark('model', 'модель', row.modelInvocable !== false,
        'disable-model-invocation: снимает навык с автоматического вызова моделью (каталог и инструмент skill), ручной /вызов остаётся'),
      mark('user', 'ручной вызов', row.userInvocable !== false,
        'user-invocable: false убирает навык из меню / и отключает подмешивание по /имя'),
      h('span', { className: `psx-reach psx-reach-${reach.tone}`, title: reach.title }, reach.label)),
    reach.channels === 0
      ? h('div', { className: 'psx-error' },
          'Файл закрыт для всех: модель не видит навык, и /имя не работает — это касается и других программ, а не только DSH.')
      : null,
    row.problem ? h('div', { className: 'psx-error' }, explain(row.problem)) : null,
    row.note && reach.channels > 0 ? h('div', { className: 'psx-note' }, row.note) : null);
});

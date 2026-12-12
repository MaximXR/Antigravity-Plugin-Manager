/**
 * Shared UI controls, error boundary, sidebar icon, and status/channel verdicts
 * for `@maximxr/dsh-project-sets`.
 */
function statusOf(view, labels, problem) {
  if (problem !== undefined) {
    return { ready: false, tone: 'off', on: false, label: 'Не загрузится', title: problem };
  }
  if (view === undefined) {
    return {
      ready: false,
      tone: 'idle',
      on: false,
      label: 'нет данных от хоста',
      title: 'Хост-половина старее панели: перезапустите DSH, чтобы переключатели показывали состояние.',
    };
  }
  if (view.project === true) {
    return { ready: true, tone: 'on', on: true, label: 'Вкл (проект)', title: `${labels.on} — включён на уровне проекта` };
  }
  if (view.project === false) {
    return { ready: true, tone: 'off', on: false, label: 'Выкл (проект)', title: `${labels.off} — выключен на уровне проекта` };
  }
  if (view.global !== undefined) {
    return view.global
      ? { ready: true, tone: 'on', on: true, label: 'Включён (глобально)', title: `${labels.on} — включён глобально` }
      : { ready: true, tone: 'off', on: false, label: 'Отключён (глобально)', title: `${labels.off} — выключен глобально` };
  }
  if (view.baseSource === 'file') {
    return {
      ready: true,
      tone: 'off',
      on: false,
      label: 'Отключён (файлом)',
      title: `${labels.off} — в plugin.json стоит disabled: true, элемент отключает сам себя; переключатель может его включить`,
    };
  }
  const why = view.baseSource === 'folder' ? 'так решает режим этой папки' : labels.kindWhy;
  return view.effective
    ? { ready: true, tone: 'on', on: true, label: 'Включён (по умолчанию)', title: `${labels.on} — ${why}` }
    : { ready: true, tone: 'off', on: false, label: 'Отключён (по умолчанию)', title: `${labels.off} — ${why}` };
}

function channelVerdict(row) {
  const model = row.modelInvocable !== false;
  const human = row.userInvocable !== false;
  const channels = (model ? 1 : 0) + (human ? 1 : 0);
  if (channels === 2) {
    return {
      channels,
      tone: 'idle',
      label: 'итог: модель + /',
      title: 'Навык видят и модель (каталог и инструмент skill), и человек (/имя)',
    };
  }
  if (channels === 1) {
    return model
      ? {
          channels,
          tone: 'warn',
          label: 'итог: только модель',
          title: 'В файле user-invocable: false — человек уже не вызовет навык через /имя',
        }
      : {
          channels,
          tone: 'warn',
          label: 'итог: только /',
          title: 'В файле disable-model-invocation — модель не увидит навык в каталоге, остаётся ручной /вызов',
        };
  }
  return {
    channels,
    tone: 'off',
    label: 'итог: никому',
    title: 'В файле обе метки: модель не видит навык, и /имя не работает. Это касается и других программ (IDE), а не только DSH.',
  };
}

const FolderStatusSwitch = memo(function FolderStatusSwitch({ row, busy, onChange }) {
  const chosen = row.newStatus !== undefined;
  const on = chosen
    ? row.newStatus === true
    : (typeof row.effectiveNewStatus === 'boolean' ? row.effectiveNewStatus : row.kind === 'skills');
  const kindHint = row.kind === 'skills'
    ? 'для папок со скиллами по умолчанию — включённым'
    : 'для папок с плагинами по умолчанию — выключенным';
  return h('label', {
    className: 'psx-switch',
    title: `Статус, который получит плагин, найденный в этой папке: ${on ? 'включённым' : 'выключенным'}. `
      + 'Действует только при обнаружении: у уже найденных статус свой, этот переключатель их не трогает. '
      + (chosen ? 'Сейчас выбрано вручную.' : `Сейчас не выбрано — ${kindHint}.`),
  },
    h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: on,
      disabled: Boolean(busy),
      'aria-label': `Новые в ${row.path}: ${on ? 'включать' : 'выключать'}`,
      onChange: event => onChange(event.target.checked ? 'on' : 'off'),
    }),
    h('span', { className: 'psx-track' }),
    h('span', { className: 'psx-folder-switch-text' }, on ? 'новые: включать' : 'новые: выключать'));
});

const ItemControls = memo(function ItemControls({ view, labels, problem, busy, onProject, onGlobal }) {
  const status = statusOf(view, labels, problem);
  const globalOn = (view?.globalOn ?? view?.defaultOn) === true;
  const inherited = globalOn ? 'вкл' : 'выкл';
  const blocked = Boolean(busy) || !status.ready;
  const projectSeg = (value, text, className, title) => h('button', {
    type: 'button',
    className: `psx-seg-btn ${className} ${view?.project === value ? 'active' : ''}`,
    disabled: blocked,
    title,
    onClick: () => onProject(value === undefined ? 'default' : (value ? 'on' : 'off')),
  }, text);
  return h('div', { className: 'psx-item-controls' },
    h('span', { className: `psx-pill psx-pill-${status.tone}`, title: status.title },
      h('span', { className: 'psx-dot' }), status.label),
    h('label', {
      className: 'psx-switch',
      title: view?.project === true
        ? 'Глобальное выключение не подействует: проект принудительно включает этот элемент'
        : `Глобально: ${labels.name} ${labels.on} во всех проектах, где нет решения проекта`,
    },
      h('input', {
        type: 'checkbox',
        role: 'switch',
        checked: globalOn,
        disabled: blocked,
        'aria-label': `Глобально: ${labels.name}`,
        onChange: event => onGlobal(event.target.checked ? 'on' : 'off'),
      }),
      h('span', { className: 'psx-track' }),
      'глобально'),
    h('div', { className: 'psx-seg', title: 'Уровень проекта: «По умолч.» наследует глобальный, «Вкл»/«Выкл» перекрывают его' },
      h('span', { className: 'psx-seg-label' }, 'Проект:'),
      h('div', { className: 'psx-seg-group' },
        projectSeg(undefined, 'По умолч.', '', `Наследует глобальный уровень: сейчас ${inherited}`),
        projectSeg(true, '✓ Вкл', 'seg-on', 'Принудительно включить в этом проекте'),
        projectSeg(false, '✕ Выкл', 'seg-off', 'Принудительно выключить в этом проекте'))));
});

class PanelBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: undefined };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error !== undefined) {
      const text = this.state.error instanceof Error ? this.state.error.message : String(this.state.error);
      return h('div', { className: 'psx-root' }, h('div', { className: 'psx-error' }, `Плагины проекта: ${text}`));
    }
    return this.props.children;
  }
}

function PanelIcon() {
  return h('svg', {
    viewBox: '0 0 24 24',
    width: 20,
    height: 20,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  },
    h('path', { d: 'M12 3 21 7.5 12 12 3 7.5 12 3Z' }),
    h('path', { d: 'M3 12.5 12 17l9-4.5' }),
    h('path', { d: 'M8 19.5V21a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-1.5' }));
}

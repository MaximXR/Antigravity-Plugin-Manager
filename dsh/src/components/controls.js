/**
 * Error boundary and sidebar icon for `@maximxr/dsh-project-sets`.
 */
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
      return h('div', { className: 'psx-unified-host' },
        h('div', { className: 'psx-unified-loading' },
          h('div', { className: 'psx-error' }, `Плагины проекта: ${text}`)));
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

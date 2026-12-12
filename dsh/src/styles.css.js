/**
 * Tokenized styles for `@maximxr/dsh-project-sets` (`.psx-*`).
 *
 * Uses `--dsw-alias-*` theme tokens exclusively (zero `rgba()`, zero `[class*=]`,
 * `--dsw-alias-border-l2` on cards for light & dark contrast).
 */
const STYLE = `
.psx-unified-host { width:100%; height:100%; display:flex; flex-direction:column; overflow:hidden;
  box-sizing:border-box; padding-top:var(--dsh-frame-top-clearance,0px);
  background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); }
.psx-unified-iframe { width:100%; height:100%; flex:1 1 auto; border:0; display:block; background:transparent; }
.psx-unified-loading { width:100%; height:100%; display:flex; align-items:center; justify-content:center;
  font-size:13px; color:var(--dsw-alias-label-secondary); background:var(--dsw-alias-bg-base); }
.psx-root { color-scheme:light dark; display:flex; flex-direction:column; align-items:center; gap:20px; height:100%; overflow:auto;
  box-sizing:border-box; padding:0 clamp(24px,4vw,48px) 48px;
  color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); }
.psx-root > .psx-content { width:100%; max-width:960px; }
.psx-root > .psx-head { width:calc(100% + 16px); max-width:976px; }
.psx-head { position:sticky; top:0; z-index:100; display:flex; flex-direction:column; gap:10px;
  box-sizing:border-box; margin:0 -8px; padding:calc(20px + var(--dsh-frame-top-clearance,0px)) 8px 12px;
  background:var(--dsw-alias-bg-base); border-bottom:1px solid var(--dsw-alias-border-l1); }
.psx-head-row { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; flex-wrap:wrap; }
.psx-head-main { display:flex; flex-direction:column; gap:4px; min-width:0; flex:1 1 360px; }
.psx-head-actions { display:flex; align-items:center; gap:10px; flex-wrap:wrap; min-width:0; }
.psx-nav-bar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.psx-tabs { display:inline-flex; align-items:center; gap:4px; flex-wrap:wrap; }
.psx-tab { display:inline-flex; align-items:center; gap:6px; padding:5px 10px; border-radius:8px;
  border:1px solid transparent; background:transparent; color:var(--dsw-alias-label-secondary);
  font-size:12px; font-weight:500; cursor:pointer; transition:background .15s, color .15s, border-color .15s; }
.psx-tab:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.psx-tab.active { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
  border-color:var(--dsw-alias-border-l2); font-weight:600; }
.psx-tab-count { font-size:10.5px; font-variant-numeric:tabular-nums; opacity:.75; }
.psx-nav-divider { width:1px; height:18px; background:var(--dsw-alias-border-l1); flex:0 0 auto; }
.psx-filters { display:inline-flex; align-items:center; gap:3px; flex-wrap:wrap; }
.psx-filter-btn { padding:4px 8px; border-radius:6px; border:1px solid transparent; background:transparent;
  color:var(--dsw-alias-label-secondary); font-size:11px; font-weight:500; cursor:pointer;
  transition:background .15s, color .15s, border-color .15s; }
.psx-filter-btn:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.psx-filter-btn.active { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
  border-color:var(--dsw-alias-border-l2); font-weight:600; }
.psx-search-wrap { position:relative; flex:1 1 200px; min-width:160px; max-width:300px; margin-left:auto; }
.psx-search-input { width:100%; box-sizing:border-box; padding:5px 28px 5px 10px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2);
  color:var(--dsw-alias-label-primary); font-size:12px; outline:none; }
.psx-search-input:focus { border-color:var(--dsw-alias-brand-primary); }
.psx-search-clear { position:absolute; right:5px; top:50%; transform:translateY(-50%);
  width:20px; height:20px; border:none; border-radius:4px; background:transparent;
  color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1; cursor:pointer;
  display:inline-flex; align-items:center; justify-content:center;
  opacity:0; visibility:hidden; pointer-events:none; transition:opacity .12s, background .12s; }
.psx-search-clear.visible { opacity:1; visibility:visible; pointer-events:auto; }
.psx-search-clear:hover { background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); }
.psx-content { display:flex; flex-direction:column; gap:14px; }
.psx-title { font-size:20px; font-weight:500; margin:0; }
.psx-sub { color:var(--dsw-alias-label-secondary); font-size:13px; }
.psx-select { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
  border:1px solid var(--dsw-alias-border-l2); border-radius:8px; padding:6px 10px; font-size:13px;
  flex:0 1 320px; min-width:0; max-width:46ch; }
.psx-select option { background-color:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.psx-btn { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
  border:1px solid var(--dsw-alias-border-l2); border-radius:8px; padding:6px 12px; font-size:13px; cursor:pointer;
  flex:0 0 auto; transition:border-color .15s, background .15s; }
.psx-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1)); }
.psx-btn:disabled { opacity:.5; cursor:default; }
.psx-btn-rescan { min-width:214px; text-align:center; }
.psx-btn-add { min-width:118px; text-align:center; }
.psx-btn-restart { min-width:112px; text-align:center; }
.psx-folder-switch-text { display:inline-block; min-width:116px; }
.psx-card { border:1px solid var(--dsw-alias-border-l2); border-radius:12px;
  background:var(--dsw-alias-bg-layer-1); margin:0 -8px; }
.psx-row { display:flex; gap:12px; align-items:flex-start; padding:12px 14px; border-top:1px solid var(--dsw-alias-border-l1); }
.psx-row:first-child { border-top:none; }
.psx-body { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:5px; }
.psx-name { font-size:13px; font-weight:600; }
.psx-desc { font-size:12px; color:var(--dsw-alias-label-secondary); }
.psx-meta { display:flex; gap:6px; flex-wrap:wrap; }
.psx-chip { font-size:11px; padding:2px 8px; border-radius:999px;
  background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); border:1px solid var(--dsw-alias-border-l1); }
.psx-chip-ok { color:var(--dsw-alias-state-success-primary); }
.psx-chip-warn { color:var(--dsw-alias-state-warn-primary); }
.psx-chip-off { color:var(--dsw-alias-state-idle-primary); }
.psx-path { font-size:11px; color:var(--dsw-alias-label-secondary); word-break:break-all; opacity:.82; }
.psx-note { font-size:12px; color:var(--dsw-alias-label-secondary); }
.psx-error { font-size:12px; color:var(--dsw-alias-state-error-primary); }
.psx-warn { font-size:12px; color:var(--dsw-alias-state-warn-primary); }
.psx-ok { font-size:12px; color:var(--dsw-alias-label-primary); }
.psx-toast-layer { position:fixed; right:24px; bottom:24px; z-index:3000; display:flex; flex-direction:column;
  gap:8px; max-width:min(460px, calc(100vw - 48px)); pointer-events:none; }
.psx-banner { display:flex; align-items:flex-start; justify-content:space-between; gap:10px;
  width:100%; box-sizing:border-box; padding:10px 12px; border-radius:10px;
  background-color:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l2);
  border-left-width:3px; border-left-color:var(--dsw-alias-state-success-primary);
  color:var(--dsw-alias-label-primary); box-shadow:var(--dsw-elevation-prominent); pointer-events:auto; }
.psx-banner.psx-ok { border-left-color:var(--dsw-alias-state-success-primary); }
.psx-banner.psx-error { border-left-color:var(--dsw-alias-state-error-primary); color:var(--dsw-alias-label-primary); }
.psx-toast-close { border:none; background:transparent; color:var(--dsw-alias-label-secondary);
  cursor:pointer; font-size:12px; line-height:1; padding:2px 4px; border-radius:4px; flex:0 0 auto; }
.psx-toast-close:hover { background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); }
.psx-empty { padding:18px 16px; font-size:13px; color:var(--dsw-alias-label-secondary);
  display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
.psx-live { border:1px solid var(--dsw-alias-border-l2); border-radius:12px; padding:12px 14px;
  background:var(--dsw-alias-bg-layer-2); display:flex; flex-direction:column; gap:6px; margin:0 -8px; }
.psx-pool-row { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;
  padding-top:6px; border-top:1px solid var(--dsw-alias-border-l1); }
.psx-pool-info { display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:12px; font-variant-numeric:tabular-nums; }
.psx-btn-xs { padding:3px 9px; font-size:11px; border-radius:6px; }
.psx-marks-label { font-size:12px; color:var(--dsw-alias-label-secondary); }

.psx-item { display:flex; flex-direction:column; gap:10px; padding:12px 14px 12px 13px;
  border:1px solid var(--dsw-alias-border-l2); border-left:3px solid transparent;
  border-radius:12px; background:var(--dsw-alias-bg-layer-1); margin:0 -8px; }
.psx-item-tone-on { border-left-color:var(--dsw-alias-state-success-primary); }
.psx-item-tone-warn { border-left-color:var(--dsw-alias-state-warn-primary); }
.psx-item-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; flex-wrap:wrap; }
.psx-item-main { display:flex; flex-direction:column; gap:5px; min-width:0; flex:1 1 320px; }
.psx-title-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.psx-index { font-size:11px; font-variant-numeric:tabular-nums; color:var(--dsw-alias-label-secondary); opacity:.7; min-width:20px; }
.psx-slash { font-size:11.5px; font-weight:700; padding:2px 7px; border-radius:6px;
  background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); }
.psx-item-controls { display:flex; align-items:center; gap:14px; flex-wrap:wrap; }
.psx-pill { display:inline-flex; align-items:center; gap:5px; font-size:10px; font-weight:600;
  padding:2px 7px; border-radius:12px; cursor:help; white-space:nowrap;
  background:var(--dsw-alias-bg-layer-2); border:1px solid currentColor; }
.psx-pill-on { color:var(--dsw-alias-state-success-primary); }
.psx-pill-off { color:var(--dsw-alias-state-error-primary); }
.psx-pill-idle { color:var(--dsw-alias-state-idle-primary); }
.psx-dot { width:6px; height:6px; border-radius:50%; background:currentColor; flex:0 0 auto; }
.psx-switch { display:inline-flex; align-items:center; gap:7px; font-size:11px; cursor:pointer;
  color:var(--dsw-alias-label-secondary); white-space:nowrap; user-select:none; }
.psx-switch input { position:absolute; opacity:0; width:0; height:0; }
.psx-track { position:relative; width:34px; height:18px; box-sizing:border-box; border-radius:999px; flex:0 0 auto;
  background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l2); transition:background .2s; }
.psx-track::before { content:''; position:absolute; left:2px; top:2px; width:12px; height:12px; border-radius:50%;
  background:var(--dsw-alias-label-secondary); transition:transform .2s, background .2s; }
.psx-switch input:checked + .psx-track { background:var(--dsw-alias-state-success-primary); border-color:transparent; }
.psx-switch input:checked + .psx-track::before { transform:translateX(16px); background:var(--dsw-alias-switch-thumb, #ffffff); }
.psx-switch input:focus-visible + .psx-track { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:2px; }
.psx-switch input:disabled + .psx-track { opacity:.45; }
.psx-off .psx-item-controls .psx-switch { opacity:.55; }
.psx-off .psx-item-controls:hover .psx-switch { opacity:.9; }
.psx-off .psx-item-controls .psx-switch input:checked + .psx-track { background:var(--dsw-alias-bg-layer-2); border-color:var(--dsw-alias-state-success-primary); }
.psx-off .psx-item-controls .psx-switch input:checked + .psx-track::before { background:var(--dsw-alias-label-secondary); }
.psx-seg { display:inline-flex; align-items:center; gap:6px; background:var(--dsw-specific-selector, var(--dsw-alias-bg-layer-2));
  border:1px solid var(--dsw-alias-border-l2); border-radius:8px; padding:2px 5px; }
.psx-seg-label { font-size:9.5px; font-weight:600; text-transform:uppercase; letter-spacing:.3px;
  color:var(--dsw-alias-label-secondary); }
.psx-seg-group { display:inline-flex; gap:2px; }
.psx-seg-btn { background:transparent; border:1px solid transparent; border-radius:5px; padding:2px 7px;
  font-size:10px; font-weight:500; line-height:1.3; color:var(--dsw-alias-label-secondary); cursor:pointer;
  white-space:nowrap; }
.psx-seg-btn:hover { background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); }
.psx-seg-btn:disabled { opacity:.45; cursor:default; }
.psx-seg-btn.active { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
  border-color:var(--dsw-alias-border-l2); font-weight:600; }
.psx-seg-btn.seg-on.active { color:var(--dsw-alias-state-success-primary); border-color:currentColor; }
.psx-seg-btn.seg-off.active { color:var(--dsw-alias-state-error-primary); border-color:currentColor; }
.psx-marks-row { display:flex; align-items:center; gap:12px; flex-wrap:wrap;
  border-top:1px solid var(--dsw-alias-border-l1); padding-top:9px; }
.psx-reach { margin-left:auto; font-size:10.5px; font-weight:600; padding:2px 8px;
  border-radius:12px; white-space:nowrap; background:var(--dsw-alias-bg-layer-2);
  border:1px solid currentColor; cursor:help; }
.psx-reach-warn { color:var(--dsw-alias-state-warn-primary); }
.psx-reach-off { color:var(--dsw-alias-state-error-primary); }
.psx-reach-idle { color:var(--dsw-alias-label-secondary); border-color:transparent; background:transparent; padding:2px 0; font-weight:500; cursor:default; }
.psx-slash-off { opacity:.5; text-decoration:line-through; }

.psx-section { display:flex; flex-direction:column; gap:14px; }
.psx-section-head { display:flex; flex-direction:column; align-items:flex-start; gap:6px; padding:0 2px; }

.psx-mode-select { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
  border:1px solid var(--dsw-alias-border-l2); border-radius:6px; padding:2px 7px; font-size:11px; outline:none; }
.psx-mode-select option { background-color:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.psx-default-mode-bar { display:inline-flex; align-items:center; gap:6px; font-size:11px; color:var(--dsw-alias-label-secondary); }
.psx-btn-rebuild { min-width:208px; text-align:center; font-variant-numeric:tabular-nums; }
.psx-btn-probe { min-width:168px; text-align:center; }
.psx-btn-refresh-tools { min-width:124px; text-align:center; }
.psx-btn-save-file { min-width:86px; text-align:center; }

.psx-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; padding:12px 14px;
  border-top:1px solid var(--dsw-alias-border-l1); font-variant-numeric:tabular-nums; }
.psx-kpi-col { display:flex; flex-direction:column; gap:3px; min-width:0; }
.psx-kpi-label { font-size:11px; color:var(--dsw-alias-label-secondary); }
.psx-kpi-val { font-size:14px; font-weight:600; color:var(--dsw-alias-label-primary); }
.psx-kpi-sub { font-size:11px; color:var(--dsw-alias-label-secondary); }
.psx-kpi-saved { font-size:11px; font-weight:600; color:var(--dsw-alias-state-success-primary); }

.psx-tool-row { display:flex; flex-direction:column; gap:8px; padding:10px 14px;
  border-top:1px solid var(--dsw-alias-border-l1); font-variant-numeric:tabular-nums;
  transition:background-color .12s ease; }
.psx-tool-row:hover { background:var(--dsw-alias-bg-layer-2); }
.psx-tool-row.psx-tool-dispatcher { background:var(--dsw-alias-bg-layer-2); border-bottom:2px solid var(--dsw-alias-border-l2); }
.psx-tool-head { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.psx-tool-main { display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0; flex:1 1 280px; }
.psx-tool-name { font-size:12.5px; font-weight:600; font-family:monospace; word-break:break-all; }
.psx-tool-right { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.psx-tool-metrics { font-size:11.5px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
.psx-btn-preview { min-width:124px; text-align:center; }
.psx-pre { margin:0; padding:10px 12px; border-radius:8px; background:var(--dsw-alias-bg-layer-2);
  border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-primary);
  font-size:11px; line-height:1.45; font-family:monospace; white-space:pre-wrap; word-break:break-word;
  max-height:320px; overflow:auto; }

.psx-group-card { overflow:hidden; }
.psx-group-card.psx-group-accent-direct { border-left:3px solid var(--dsw-alias-state-warn-primary); }
.psx-group-card.psx-group-accent-tail { border-left:3px solid var(--dsw-alias-state-success-primary); }
.psx-group-card.psx-group-accent-deferred { border-left:3px solid var(--dsw-alias-state-warn-primary); }
.psx-group-card.psx-group-accent-builtin { border-left:3px solid var(--dsw-alias-border-l2); }

.psx-group-head { display:flex; flex-direction:column; gap:4px; padding:12px 14px;
  background:var(--dsw-alias-bg-layer-2); border-bottom:2px solid var(--dsw-alias-border-l2);
  font-variant-numeric:tabular-nums; }
.psx-group-top { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.psx-group-title-row { display:inline-flex; align-items:center; gap:8px; min-width:0; }
.psx-group-title { font-size:12.5px; font-weight:700; letter-spacing:.01em; color:var(--dsw-alias-label-primary); }
.psx-group-meta { font-size:11.5px; font-weight:600; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
.psx-group-desc { font-size:11.5px; line-height:1.35; color:var(--dsw-alias-label-secondary); }

.psx-zone-divider { display:flex; align-items:center; gap:12px; margin:18px -8px 6px; padding:6px 4px; }
.psx-zone-line { flex:1 1 auto; height:2px; background:var(--dsw-alias-border-l2); border-radius:2px; }
.psx-zone-label { font-size:10.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase;
  color:var(--dsw-alias-label-secondary); white-space:nowrap; }

.psx-chat-identity { display:flex; flex-direction:column; gap:4px; margin-top:6px; }
.psx-chat-title-line { display:flex; align-items:baseline; gap:8px; flex-wrap:wrap; }
.psx-chat-title { font-size:16px; font-weight:700; line-height:1.25; color:var(--dsw-alias-label-primary); }
.psx-chat-uuid { font-size:11px; font-family:monospace; font-weight:400; color:var(--dsw-alias-label-secondary); }
.psx-chat-project { font-size:12px; font-weight:400; color:var(--dsw-alias-label-secondary); }
.psx-chat-project-name { font-family:monospace; font-weight:500; color:var(--dsw-alias-label-secondary); }

.psx-header-btn { position:relative; display:inline-flex; align-items:center; justify-content:center;
  width:28px; height:28px; padding:0; border:1px solid transparent; border-radius:6px;
  background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer;
  transition:background-color .12s ease, color .12s ease, border-color .12s ease; }
.psx-header-btn:hover, .psx-header-btn:focus-visible {
  background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
  border-color:var(--dsw-alias-border-l2); outline:none; }
.psx-header-btn-pending { color:var(--dsw-alias-state-business-primary); }
.psx-header-btn-pending:hover, .psx-header-btn-pending:focus-visible { color:var(--dsw-alias-state-business-primary); }
.psx-header-btn-error { color:var(--dsw-alias-state-error-primary); }
.psx-header-btn-error:hover, .psx-header-btn-error:focus-visible { color:var(--dsw-alias-state-error-primary); }

.psx-status-dot { width:6px; height:6px; border-radius:999px; flex:none; }
.psx-status-dot-ok { background:var(--dsw-alias-state-success-primary); }
.psx-status-dot-pending { background:var(--dsw-alias-state-business-primary); }
.psx-status-dot-error { background:var(--dsw-alias-state-error-primary); }

.psx-model-top { order:-20; display:flex; flex-direction:column; width:100%; }
.psx-model-sep { height:1px; margin:4px 6px; background:var(--dsw-alias-border-l1); }
.psx-model-row { width:100%; display:flex; align-items:center; gap:8px; min-height:32px;
  padding:6px 10px; border:0; border-radius:6px; background:transparent;
  color:var(--dsw-alias-label-primary); font-size:13px; text-align:left; cursor:pointer; box-sizing:border-box; }
.psx-model-row:hover, .psx-model-row:focus-visible { background:var(--dsw-alias-bg-layer-2); outline:none; }
.psx-model-row-label { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.psx-model-row-val { display:inline-flex; align-items:center; gap:5px; font-size:12px;
  font-variant-numeric:tabular-nums; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
.psx-model-row-val-pending { color:var(--dsw-alias-state-business-primary); }
.psx-model-row-val-error { color:var(--dsw-alias-state-error-primary); }
.psx-model-row-chev { display:inline-flex; color:var(--dsw-alias-label-secondary); flex:none; }

.psx-menu-icon { width:16px; height:16px; flex-shrink:0; display:block; }
.psx-sidebar-item { width:100%; display:flex; align-items:center; gap:8px; padding:6px 10px;
  border:0; border-radius:6px; background:transparent; color:var(--dsw-alias-label-primary);
  font-size:13px; cursor:pointer; text-align:left; }
.psx-sidebar-item:hover { background:var(--dsw-alias-bg-layer-2); }

.psx-modal-backdrop { position:fixed; inset:0; z-index:2000;
  background:color-mix(in srgb, var(--dsw-alias-bg-base) 72%, transparent);
  display:flex; align-items:center; justify-content:center; padding:20px; box-sizing:border-box; }
.psx-modal-dialog { color-scheme:light dark; width:100%; max-width:860px; max-height:min(88vh, 820px);
  display:flex; flex-direction:column; background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary); border:1px solid var(--dsw-alias-border-l2);
  border-radius:12px; box-shadow:0 20px 56px color-mix(in srgb, var(--dsw-alias-bg-base) 68%, transparent);
  overflow:hidden; font-size:13px; }
.psx-modal-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px;
  padding:14px 18px 12px; background:var(--dsw-alias-bg-layer-1);
  border-bottom:1px solid var(--dsw-alias-border-l1); flex-shrink:0; }
.psx-modal-head-main { display:flex; flex-direction:column; gap:5px; min-width:0; flex:1; }
.psx-modal-kicker { display:inline-flex; align-items:center; gap:6px; font-size:10.5px; font-weight:600;
  letter-spacing:.05em; text-transform:uppercase; color:var(--dsw-alias-label-secondary); }
.psx-modal-chat-row { display:flex; align-items:baseline; gap:8px; flex-wrap:wrap; min-width:0; }
.psx-modal-chat-title { font-size:17px; font-weight:700; line-height:1.25; color:var(--dsw-alias-label-primary);
  word-break:break-word; }
.psx-modal-project-line { font-size:12px; font-weight:400; margin-top:2px; color:var(--dsw-alias-label-secondary);
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.psx-modal-head-actions { display:inline-flex; align-items:center; gap:8px; flex-shrink:0; }
.psx-modal-close { width:28px; height:28px; display:inline-flex; align-items:center; justify-content:center;
  border:1px solid transparent; border-radius:6px; background:transparent;
  color:var(--dsw-alias-label-secondary); font-size:14px; cursor:pointer; }
.psx-modal-close:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l2); }
.psx-modal-body { flex:1 1 auto; overflow-y:auto; padding:16px 22px; display:flex; flex-direction:column; gap:12px; background:var(--dsw-alias-bg-base); }
.psx-modal-foot { display:flex; align-items:center; justify-content:flex-end; gap:8px;
  padding:10px 18px; background:var(--dsw-alias-bg-layer-1); border-top:1px solid var(--dsw-alias-border-l1); flex-shrink:0; }

.psx-settings-wrap { color-scheme:light dark; display:flex; flex-direction:column; gap:10px;
  padding:14px 16px; border:1px solid var(--dsw-alias-border-l2); border-radius:12px;
  background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); }
.psx-settings-row { display:flex; align-items:center; justify-content:space-between; gap:14px;
  padding:8px 0; border-top:1px solid var(--dsw-alias-border-l1); }

.psx-form-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; }
.psx-field { display:flex; flex-direction:column; gap:5px; min-width:0; }
.psx-field-label { font-size:11.5px; font-weight:600; color:var(--dsw-alias-label-secondary); }
.psx-input, .psx-textarea { width:100%; box-sizing:border-box; padding:7px 10px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2);
  color:var(--dsw-alias-label-primary); font-size:12.5px; outline:none; font-family:inherit; }
.psx-textarea { font-family:monospace; font-size:11.5px; line-height:1.45; resize:vertical; min-height:66px; }
.psx-input:focus, .psx-textarea:focus { border-color:var(--dsw-alias-brand-primary); }
.psx-select-full { width:100%; box-sizing:border-box; padding:7px 10px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2);
  color:var(--dsw-alias-label-primary); font-size:12.5px; outline:none; }
.psx-select-full option { background-color:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.psx-transport-tabs { display:inline-flex; gap:4px; padding:3px; border-radius:8px;
  background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l2); align-self:flex-start; }
.psx-transport-tab { padding:5px 12px; border-radius:6px; border:1px solid transparent; background:transparent;
  color:var(--dsw-alias-label-secondary); font-size:12px; font-weight:500; cursor:pointer; }
.psx-transport-tab.active { background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary);
  border-color:var(--dsw-alias-border-l2); font-weight:600; }
.psx-btn-create-mcp { min-width:186px; text-align:center; font-variant-numeric:tabular-nums;
  background:var(--dsw-alias-brand-primary); color:var(--dsw-alias-bg-base); border-color:transparent; }
.psx-btn-create-mcp:hover:not(:disabled) { opacity:.92; }
.psx-btn-create-mcp:disabled { opacity:.5; cursor:default; }
`;

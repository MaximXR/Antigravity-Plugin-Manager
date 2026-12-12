/**
 * `@maximxr/dsh-project-sets` — Host orchestrator (Unified Monorepo Target).
 *
 * Modular Separation of Concerns:
 * - `host/vendor.js`      — zero-dependency CommonJS bridge to vendored/monorepo `services/`, `locales/`, `webview/`
 * - `host/util.js`        — safe Cordis service reader, bounded frozen JSON cache, atomic writes
 * - `host/profile.js`     — profile & state directory resolution
 * - `host/skills.js`      — unified SKILL.md parser, validator, and frontmatter mark editor
 * - `host/catalog.js`     — multi-IDE MCP config resolution, store catalog, 3-tier switch view
 * - `host/mcp-pool.js`    — shared Host MCP pool (1 OS process per server, scoped Agent projections)
 * - `host/mcp-router.js`  — cache-stable MCP router, `call_mcp_tool` dispatcher, per-chat tool context inspector
 * - `host/manager.js`     — `ProjectSets` lifecycle, lazy `preStep` wrapper, unified skills
 * - `host/webview-rpc.js` — hydrated shared `webview/` bundle & IPC-over-HTTP RPC bridge
 * - `host/routes.js`      — `/api/project-sets/*` HTTP endpoints with fail-closed `connection` auth
 */
import { join } from 'node:path';
import { DEFAULT_GLOBAL_MCP_MODE, normalizeMcpMode } from './host/catalog.js';
import { ProjectSets } from './host/manager.js';
import { DEFAULT_GLOBAL_FILE, DEFAULT_SOURCES_FILE, stateDirOf } from './host/profile.js';
import { configPath, positive, stringList } from './host/util.js';

export const name = 'project-sets';
export const inject = ['agents'];

const DEFAULT_STORE_DIRS = ['E:\\AI\\plugins-corp', 'E:\\AI\\plugins', 'E:\\AI\\plugins-external'];
const DEFAULT_MANIFEST = join('.dsh', 'sets.json');

export function apply(ctx, config = {}) {
  const storeDirs = stringList(config.storeDirs);
  const state = stateDirOf(ctx);
  const settings = {
    storeDirs: storeDirs.length > 0 ? storeDirs : DEFAULT_STORE_DIRS,
    mountTimeoutMs: positive(config.mountTimeoutMs, 20_000, 250, 120_000),
    toolCallTimeoutMs: positive(config.toolCallTimeoutMs, 180_000, 1000, 3_600_000),
    mcpIdleTimeoutMs: config.mcpIdleTimeoutMs === 0 ? 0 : positive(config.mcpIdleTimeoutMs, 60_000, 0, 3_600_000),
    awaitMcp: config.awaitMcp === true,
    enableMcpRouter: config.enableMcpRouter !== false,
    defaultMcpMode: normalizeMcpMode(config.defaultMcpMode) ?? DEFAULT_GLOBAL_MCP_MODE,
    rulesSectionOrder: positive(config.rulesSectionOrder, 50, 1, 10_000),
    manifestName: typeof config.manifestName === 'string' && config.manifestName.trim()
      ? config.manifestName.trim()
      : DEFAULT_MANIFEST,
    state,
    sourcesFile: configPath(config.sourcesFile) ?? join(state.dir, DEFAULT_SOURCES_FILE),
    globalFile: configPath(config.globalFile) ?? join(state.dir, DEFAULT_GLOBAL_FILE),
    allowFolderPicker: config.allowFolderPicker !== false,
  };
  new ProjectSets(ctx, settings);
}

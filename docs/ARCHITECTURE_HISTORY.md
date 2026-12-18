# ARCHITECTURE_HISTORY.md — Архивный журнал архитектурных решений (пункты 1–44)

> **Назначение документа:** здесь собраны исторические детали эволюции UI, движков синхронизации и платформенных обходов Antigravity Plugin Manager, вынесенные из корневого [/AGENTS.md](/AGENTS.md) ради экономии контекстного окна ИИ. Актуальный паспорт проекта, дерево модулей и маршрутизатор задач находятся в [/AGENTS.md](/AGENTS.md).

---

1. **Трёхрежимный детерминированный движок (Multi-Environment Profile: `desktop` vs `ide` vs `dsh`):**
   - Ядро определяет активную среду через `getRuntimeTarget()` / `isIdeRuntime()` / `isDshRuntime()` в [/services/fsUtils.js](/services/fsUtils.js) ([/extension.js](/extension.js) фиксирует `'ide'`, а [/desktop/main.js](/desktop/main.js) позволяет переключать `'desktop'`, `'ide'` и `'dsh'` из левой боковой панели `#env-sidebar-rail` с сохранением в `antigravity_desktop_config.json`).
   - **Профиль `'dsh'` (DeepSeek Harness):** делегирует сбор и мутации в [/services/dshAdapter.js](/services/dshAdapter.js) (`%DSH_HOME%/profiles/web/project-sets/{sources,global}.json` и `<wsRoot>/.dsh/sets.json`), отображает селектор режимов кэша MCP (`brief` / `lazy` / `eager` + запись в `mcp_config.json`), скрывает неприменимые вкладки (`Воркфлоу`, `Хуки`) и маркирует правила не-`always_on` как пропускаемые в DSH.
   - **Профиль `'desktop'` (Antigravity 2.0 & CLI `agy`):** запись в `%USERPROFILE%/.gemini/config/config.json` (`"plugins": { "<dirName>": { "enabled": true/false } }`, ключ — строго имя папки плагина) имеет высший приоритет над полем `"disabled"` в `plugin.json` (`config.json` → `plugin.json` → `plugins.json` → `.agents/plugins.json`).
   - **Профиль `'ide'` (расширение `.vsix` внутри Antigravity IDE):** игнорирует секцию плагинов `config.json` и вычисляет активность строго по `!plugin.json.disabled` + `plugins.json` + `.agents/plugins.json`, фиксируя флаг `crossHostMismatch` при расхождении с `config.json`.
   - Проверки вложенности путей выполняются через `isSubpathOf` / `isSameOrSubpathOf` с разделителем `path.sep` на границе сегмента.
2. **Встроенные системные компоненты и инспектор контекста по среде:**
   - `getBuiltinPath(target)` выбирает `%USERPROFILE%/.gemini/antigravity-ide/builtin` в режиме `'ide'` и `%USERPROFILE%/.gemini/antigravity/builtin` в режиме `'desktop'`; оба защищены `isProtected: true`.
   - Встроенные плагины (`scanBuiltinPlugins`, включая `sidecars/<id>/sidecar.json`) в режиме `'desktop'` переключаются строго через `config.json` без модификации `builtin/.../plugin.json`.
   - Инспектор `scanIdeLiveContext` читает `antigravity-ide/conversations/*.db` в `'ide'` и `antigravity/brain/<id>/.../transcript.jsonl` в `'desktop'`.
3. **Защищённые глобальные правила:** `%USERPROFILE%/.gemini/GEMINI.md` и `%USERPROFILE%/.gemini/AGENTS.md` (`isProtected: true`, удаление и перенос запрещены).
4. **Хуки (Hooks):** `hooks.json` в Global, Builtin, Workspace (`.agents/hooks.json`) и Plugin (`plugins/<name>/hooks.json`); переключение полем `"enabled": true/false`.
5. **Модульность архитектуры:** фронтенд изолирован в `/webview/`, бэкенд разделён на модули `/services/`, диспетчеризация IPC централизована в [/services/hostController.js](/services/hostController.js).
6. **Иерархия отображения (4-Tier Order):** `Workspace (.agents/) -> Global (%USERPROFILE%/.gemini/) -> Built-in -> From Plugins`, непрерывная нумерация `#1..#N`, опциональная группировка на тулбаре.
7. **Вкладка «Активное» (Active Context Dashboard):** 6-колоночный блок `#stats-block` и 6 сворачиваемых категорий действующих ресурсов.
8. **Индикатор статуса и 3-уровневые контролы карточек:** `.card-status-pill` с подсказкой `(?)`, блок действий `.card-right-group` (просмотр / тумблер / перенос и удаление), поддержка многострочных скаляров YAML (`>-`, `|-`) во frontmatter.
9. **Обнаружение кастомизаций Antigravity и `engineOracle.js`:**
   - Поддержка 4 каталогов проекта (`.agents`, `.agent`, `_agents`, `_agent`) и строго 2 имён корневых правил (`AGENTS.md`, `GEMINI.md`).
   - В плагинах экспортируются только правила `plugins/<name>/rules/**/*.md`.
   - `inspectRuleFile` проверяет лимит `24 000` байт, `trigger` (`always_on`, `model_decision`, `glob`, `manual`), глубину `1 уровень` и бюджет `20 000` токенов.
   - [/services/engineOracle.js](/services/engineOracle.js) асинхронно сверяет состояние с `agy plugin list/validate --json`.
10. **Детали плагина (Plugin Hero Card):** поэлементное инлайн-редактирование (`displayName`, `version`, `author`, `repository`, `description`) с автосохранением по click-outside, `Enter` и `Esc`, отображение 6 категорий вложенных ресурсов и `Sidecars`.
11. **Подключённые библиотеки и панель хранилищ:** раздельное подключение глобальных (`%USERPROFILE%/.gemini/config/{plugins,skills}.json`) и проектных (`<wsRoot>/.agents/{plugins,skills}.json`) папок, индикация отсутствующих путей (`repo-chip-missing`) с заменой пути в 1 клик.
12. **Переопределения для проектов (Project Overrides):** сегментированный 3-позиционный контрол `[ По умолч. | ✓ Вкл | ✕ Выкл ]` без сдвига высоты карточки (`CLS = 0`).
13. **Трёхслойное физическое перемещение (`moveDestinations.js` + `actions.moveItem`):** кросс-дисковый перенос (`EXDEV`) между Global, подключёнными библиотеками, `.agents/` и папками плагинов с проверкой коллизий (`conflict: true` / `overwrite: true`).
14. **Липкая 3-рядная шапка навигации (`.sticky-nav-header`):** одинаковая высота в основном списке и в деталях плагина (`Zero Layout Shift`).
15. **Синхронизация сканера IDE и Soft Apply:** `touchAntigravityConfigs()` для сброса дебаунса вотчера Language Server и команда `antigravity.restartLanguageServer` (`Soft Apply`) без закрытия чата.
16. **Динамический ETA-таймер и неблокирующие тумблеры:** расчёт времени индексации `calculatePluginSyncEta` и независимый `trackItemLoading` без блокировки соседних переключателей.
17. **Сохранение дефолтных плагинов при внешних библиотеках:** `ensureDefaultPluginsFolderInGlobalConfig()` удерживает `%USERPROFILE%/.gemini/config/plugins` в `plugins.json.entries`, чтобы ядро IDE не скрывало стандартные плагины.
18. **Двухуровневая архитектура исключений навыков и плагинов:**
    - Ресурсы в стандартных папках (`%USERPROFILE%/.gemini/config/{plugins,skills}`) отключаются через корневой `exclude` (+ `plugin.json`/`config.json` для плагинов), который действует глобально без проектного переопределения.
    - Ресурсы во внешних подключённых библиотеках (`<ai-library>/plugins`, `<ai-library>/skills-global`) отключаются строго через `entry.exclude` с чистым `plugin.json`, что позволяет точечно включать их в отдельных проектах через `.agents/{plugins,skills}.json` (подробности в [/docs/ANTIGRAVITY_CUSTOMIZATION_ENGINE.md](/docs/ANTIGRAVITY_CUSTOMIZATION_ENGINE.md)).
19. **Движок обновлений плагинов и Desktop App ([/services/updater.js](/services/updater.js)):** проверка `raw.githubusercontent.com/{owner}/{repo}/HEAD/plugin.json` и GitHub Releases API со строгим SemVer 2.0.0 §11 (`1.2.28 > 1.2.28-dev`), доставка через `git pull` или `git clone --depth 1` со сбросом read-only атрибутов `.git` на Windows и сохранением локального `disabled`.
20. **Устранение белого экрана Electron и топология `app.asar`:**
    - `BrowserWindow({ show: false, backgroundColor: '#1e1e2e' })` + тёмная подложка `html, body` в [/webview/index.html](/webview/index.html) и [/webview/style.css](/webview/style.css).
    - Резолвер [/desktop/appPaths.js](/desktop/appPaths.js) унифицирует пути между dev-режимом и слитым архивом `app.asar`; целостность проверяется в [/desktop/test/asar_packaging.test.js](/desktop/test/asar_packaging.test.js) и `--smoke-test` на собранном `.exe`.
21. **Протокол кумулятивных релизов:** перед `gh release create` сверять `gh release list` и включать в описание все промежуточные версии из `/CHANGELOG.md`.
22. **Единая гидратация шаблонов ([/services/webviewAssembler.js](/services/webviewAssembler.js)):** запрещены ручные словари замен; все `{{t.key}}` гидратируются через `hydrateWebviewHtml` с проверкой в [/desktop/test/html_hydration.test.js](/desktop/test/html_hydration.test.js).
23. **Совместимость с DeepSeek Harness `v0.3.0-rc.1` / `v0.3.0-rc.2` и защита префикс-кэша:**
    - Маршруты `/api/project-sets/*` используют `auth: 'required'` + `peer.principal.kind === 'owner'` / `connection.admit(req)` с fallback на `0.2.x`.
    - `inspectChatTools` и `wrapAgentPreStep` поддерживают `toolsService.getAll(agent)` и `ToolStep.capture(...)`.
    - `sessionStatusOf(ctx)` кэширует стор через `ctx.inject(['uiSession.sessionStatus'], ...)`.
    - `AgentMcpRouter` (`hydrateFromSessionHeader` + `completeHydratedBaseline`) сохраняет базовые правила, `mcpResources` и инструкции MCP в `contents[0]` при возобновлении замороженной сессии, а `mcpServerPoolKey` вынесен в общее ядро [/services/shared-core/index.cjs](/services/shared-core/index.cjs).

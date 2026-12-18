# AGENTS.md — Архитектурный паспорт проекта (Workspace Passport)

> **Self-Maintenance Protocol:** При добавлении, удалении, перемещении модулей или изменении их контрактов ИИ-агент **обязан** в той же сессии синхронизировать дерево каталогов и локатор в [/AGENTS.md](/AGENTS.md). Архив решений хранится в [/docs/ARCHITECTURE_HISTORY.md](/docs/ARCHITECTURE_HISTORY.md) — не переносить его обратно сюда.

## 1. Tech Stack & Runtime Targets

Трёхцелевой монорепозиторий: ядро `CommonJS` (`UTF-8 no BOM`, `LF`) + единый Zero-Bundler фронтенд `/webview/`.

| Цель сборки | Рантайм / Профиль | Точка входа | Выходной артефакт | Особенности среды |
| :--- | :--- | :--- | :--- | :--- |
| **IDE Extension** | VS Code Fork (`'ide'`) | [/extension.js](/extension.js) | `/dist/*.vsix` | `vscode.workspace.workspaceFolders`; игнорирует секцию `plugins` в `config.json`. |
| **Desktop App** | Electron 44 (`'desktop'\|'ide'\|'dsh'`) | [/desktop/main.js](/desktop/main.js) | `/dist/*-win.zip`, `/dist-win-unpacked/*.exe` | Переключатель 3 сред `#env-sidebar-rail`; профиль `'dsh'` — Read-Only (`host.readOnly`) + 1-клик инсталлятор плагина. |
| **DSH Plugin** | Cordis ESM (`'dsh'`) | [/dsh/index.js](/dsh/index.js), [/dsh/src/apply.js](/dsh/src/apply.js) | `/dist/maximxr-dsh-project-sets-*.tgz` | 0 npm-зависимостей; `window.IS_DSH_PLUGIN_HOST = true` (R/W); `SharedMcpPool`, `AgentMcpRouter`, вендор в `/dsh/vendor/`. |
| **Shared Core** | Node CJS (`@local/ai-artifact-core`) | [/services/shared-core/index.cjs](/services/shared-core/index.cjs) | Встраивается во все 3 цели | `SKILL.md` и метки, манифесты бандлов (`plugin.json`, `.cursor-plugin/`, `.claude-plugin/`, `gemini-extension.json`), 3-tier резолверы (`project -> global -> base`), `mcpServerPoolKey`, атомарный I/O. |

## 2. Directory Tree

```text
/
├── extension.js                 # Хост расширения IDE (команды VS Code, статус-бар, WebviewPanel)
├── package.json                 # Манифест расширения IDE и корневая версия монорепозитория (SSOT версии)
├── package.nls.json             # Локализация манифеста IDE (EN)
├── package.nls.ru.json          # Локализация манифеста IDE (RU)
├── build.bat                    # Сборка целей: build.bat [ide|desktop|dsh|all] (+ ярлыки build-*.bat)
├── services/                    # Сервисный слой бэкенда (SSOT бизнес-логики)
│   ├── shared-core/index.cjs    # Парсинг SKILL.md, readSetManifestMeta, readSetMcpServers, buildSwitchView, buildMcpModeView
│   ├── hostController.js        # Сбор данных, HTML-гидратация и dispatchCommonWebviewCommand (+ READ_ONLY_BLOCKED_COMMANDS)
│   ├── webviewAssembler.js      # Склейка webview/js/* в памяти и гидратация {{t.key}} шаблона
│   ├── antigravityConfigs.js    # Чтение/запись config.json, plugins.json, skills.json, exclude и сброс кэша
│   ├── moveDestinations.js      # Расчёт целей переноса (getMoveDestinations) для 6 категорий ресурсов
│   ├── dshAdapter.js            # Профиль DSH для Desktop/RPC (collectDshData, sources.json, global.json, .dsh/sets.json)
│   ├── fsUtils.js               # Пути профилей, inspectRuleFile, extractHooksEntries, фасад реэкспорта
│   ├── scanners.js              # Сканеры плагинов, навыков, воркфлоу, правил, MCP, хуков и Live Context
│   ├── actions.js               # Мутации ФС: toggle*, createItem, deleteItem, moveItem, savePluginMetadata
│   ├── engineOracle.js          # Асинхронная сверка с CLI `agy plugin list/validate --json`
│   ├── updater.js               # Доставка обновлений плагинов (git) и релизов Desktop App
│   └── vscodeShim.js            # Шим состояния локали и воркспейсов вне VS Code
├── webview/                     # UI управления (склеивается в порядке зависимостей в webviewAssembler.js)
│   ├── index.html               # Разметка интерфейса и модальных окон с токенами {{t.key}}
│   ├── style.css                # Стили, темы (Dark / DSH Auto Light-Dark) и сетки карточек (0 мёртвых селекторов)
│   └── js/
│       ├── state.js             # Мост postMessage, глобальный стейт, isDshReadOnlyMode(), t(), экранирование
│       ├── syncEta.js           # Таймер ETA индексации и out-of-flow тосты ошибок
│       ├── ipc.js               # Входящие события бэкенда (init, syncStatus, updatesChecked, error)
│       ├── controls.js          # Вкладки, поиск, селектор проектов, панель сред (#env-sidebar-rail)
│       ├── actions.js           # Отправка исходящих IPC-команд и делегирование действий карточек
│       ├── cards.js             # Рендереры карточек 6 категорий ресурсов
│       ├── pluginDetails.js     # Hero Card деталей плагина, single-field инлайн-редактирование, списки ресурсов
│       ├── activeContext.js     # Дашборд вкладки «Активное» (#stats-block + 6 категорий)
│       ├── modals.js            # Модалки создания, переноса, удаления, обновлений и Live Context
│       └── main.js              # Инициализация DOM, режимы сетки, единый обработчик Esc / backdrop
├── locales/translations.js      # RU/EN словарь интерфейса (window.I18N)
├── desktop/                     # Electron-хост (AI Skill & Plugin Manager Desktop)
│   ├── appPaths.js              # Резолвер путей для dev-режима и упакованного app.asar
│   ├── main.js                  # Окно Electron, трей, вотчеры DSH, host.readOnly для DSH, --smoke-test
│   ├── preload.js               # Мост contextBridge (window.desktopApi)
│   ├── services/projects.js     # Реестр проектов Antigravity 2.0 (app_storage.json) и custom folders
│   └── test/                    # Тесты ядра/asar/апдейтера + arch_guard.test.js (SSOT IPC, 0 orphan CSS, лимиты строк)
├── dsh/                         # Нативный плагин @maximxr/dsh-project-sets для DeepSeek Harness
│   ├── build.mjs                # Сборка client.js из dsh/src/* и syncVendor() (/services, /locales, /webview ➔ /dsh/vendor/)
│   ├── host/                    # Хост Cordis: manager.js, mcp-pool.js, mcp-router.js, catalog.js, routes.js, webview-rpc.js
│   ├── src/                     # Клиент DSH: UnifiedWebviewPanel, ChatToolsModal, CreateMcpModal, entry-points.js
│   └── verify-*.mjs             # 4 сьюта DSH (state-dir, mcp-pool, panel-render, store-skills)
└── docs/                        # Документация движка кастомизаций и ARCHITECTURE_HISTORY.md
```

## 3. Zero-Shot Locator

| Категория задачи | Единственная точка правки (SSOT) | Связанные адаптеры и обязательная синхронизация |
| :--- | :--- | :--- |
| **IPC-команда UI ⟷ Backend (вкл. Read-Only гейт)** | [/services/hostController.js](/services/hostController.js) (`dispatchCommonWebviewCommand`, `READ_ONLY_BLOCKED_COMMANDS`) | UI: [/webview/js/actions.js](/webview/js/actions.js), [/webview/js/ipc.js](/webview/js/ipc.js), `isDshReadOnlyMode()` в [/webview/js/state.js](/webview/js/state.js); хуки хостов ([/extension.js](/extension.js), [/desktop/main.js](/desktop/main.js), [/dsh/host/webview-rpc.js](/dsh/host/webview-rpc.js)); `node dsh/build.mjs --no-pack` |
| **Парсинг `SKILL.md`, манифестов бандлов и MCP-режимов** | [/services/shared-core/index.cjs](/services/shared-core/index.cjs) (`inspectSkillText`, `writeSkillMarks`, `readSetManifestMeta`, `readSetMcpServers`, `buildMcpModeView`, `mcpServerPoolKey`) | Потребители: [/services/dshAdapter.js](/services/dshAdapter.js), [/dsh/host/catalog.js](/dsh/host/catalog.js); синхронизировать вендор: `node dsh/build.mjs --no-pack` |
| **Профиль DSH, каталоги `store`/`skills` и 3-tier переключатели** | [/services/dshAdapter.js](/services/dshAdapter.js) (`collectDshData`), [/dsh/host/manager.js](/dsh/host/manager.js) | [/dsh/host/catalog.js](/dsh/host/catalog.js) (`scanStoreCatalog`, `resolveToolExposureMode`), `node dsh/build.mjs --no-pack` |
| **Обнаружение ресурсов Antigravity (`.agents/`, `builtin`, `rules`)** | [/services/scanners.js](/services/scanners.js), [/services/fsUtils.js](/services/fsUtils.js) | [/services/engineOracle.js](/services/engineOracle.js) |
| **Мутации на диске (тумблеры, создание, удаление, перенос)** | [/services/actions.js](/services/actions.js), [/services/moveDestinations.js](/services/moveDestinations.js) | [/services/antigravityConfigs.js](/services/antigravityConfigs.js) |
| **Пул процессов MCP и защита префикс-кэша чата в DSH** | [/dsh/host/mcp-pool.js](/dsh/host/mcp-pool.js), [/dsh/host/mcp-router.js](/dsh/host/mcp-router.js) | Инспектор UI: [/dsh/src/components/chat-tools.js](/dsh/src/components/chat-tools.js) |
| **Карточки ресурсов, статусы, детали плагина** | [/webview/js/cards.js](/webview/js/cards.js), [/webview/js/pluginDetails.js](/webview/js/pluginDetails.js) | [/webview/style.css](/webview/style.css), [/locales/translations.js](/locales/translations.js), `node dsh/build.mjs --no-pack` |
| **Модальные окна, тосты, селектор сред и проектов** | [/webview/js/modals.js](/webview/js/modals.js), [/webview/js/controls.js](/webview/js/controls.js) | [/webview/index.html](/webview/index.html), [/webview/js/syncEta.js](/webview/js/syncEta.js), `node dsh/build.mjs --no-pack` |
| **Обновления плагинов (Git) и самообновление Desktop** | [/services/updater.js](/services/updater.js) | [/webview/js/modals.js](/webview/js/modals.js) |
| **Архитектурные лимиты, SSOT-сторож и бюджеты строк** | [/desktop/test/arch_guard.test.js](/desktop/test/arch_guard.test.js) | Контролирует `sharedOnlyCommands`, 0 orphan CSS в [/webview/style.css](/webview/style.css), лимиты строк модулей и отсутствие BOM |

## 4. Hard Invariants & Fail-Safe Rules

1. **SSOT & DSH Vendor Sync:** Общие IPC-обработчики живут строго в [/services/hostController.js](/services/hostController.js) (`arch_guard.test.js` блокирует дубли `sharedOnlyCommands` в `extension.js` и `desktop/main.js`). Запрещено вручную править `/dsh/vendor/` и `/dsh/client.js` — любые правки в `/services/`, `/locales/`, `/webview/` или `/dsh/src/` синхронизируются через `node dsh/build.mjs --no-pack`.
2. **Топология `app.asar`:** В `/desktop/` запрещены относительные `require('../../services/...')`; доступ к общим сервисам и ресурсам — строго через [/desktop/appPaths.js](/desktop/appPaths.js).
3. **Изоляция 3 профилей и DSH Read-Only:** В профиле `'dsh'` запрещены чтения/записи в `%USERPROFILE%/.gemini/config` и `.agents/{plugins,skills,workflows}`. Режим `'dsh'` в Desktop — строго Read-Only (`host.readOnly: true` + `READ_ONLY_BLOCKED_COMMANDS`; в UI — `isDshReadOnlyMode()` при `!window.IS_DSH_PLUGIN_HOST`), а в DSH Plugin — полный R/W. Проверка путей — через `fsUtils.isSubpathOf` / `isSameOrSubpathOf` + `actions.isProtectedResource`.
4. **Двухуровневый `exclude` Antigravity:** Дефолтные папки (`%USERPROFILE%/.gemini/config/{plugins,skills}`) отключаются через корневой `exclude` (+ `plugin.json`/`config.json`); внешние библиотеки — строго через `entry.exclude` при чистом `plugin.json` (для работы проектных переопределений `.agents/*.json`).
5. **Защита префикс-кэша DSH:** В замороженной сессии `AgentMcpRouter` запрещено мутировать `request.tools` и `contents[0]` до события `compaction/end` (или ручного rebuild).
6. **UI & CSS Guardrails:** В CSS клиента DSH ([/dsh/src/styles.css.js](/dsh/src/styles.css.js)) — только токены `--dsw-alias-*` (без `rgba()`). В `/webview/` — `CLS = 0`, `Hover Quietness` и 0 неиспользуемых селекторов в [/webview/style.css](/webview/style.css).
7. **Кодировки, ссылки и инструменты:** Строго `UTF-8 without BOM`, `LF`; правка файлов — только нативными инструментами (без PowerShell `Set-Content`/`Out-File`). Ссылки в Markdown репозитория — только от корня (`/path`), без file-URI схем и букв дисков ОС. На Windows в `grep_search`: каталог в `SearchPath` + маска файла в `Includes`.
8. **Fail-Safe:** При конфликте с инвариантами, превышении бюджетов строк в `arch_guard.test.js`, расхождении возможностей 3 хостов, риске удаления пользовательских библиотек или неоднозначности контракта ядра: `STOP` → перечислить конфликт/недостающие вводные → предложить варианты → ждать подтверждения пользователя.

## 5. Verification & Definition of Done

| Затронутый контур | Обязательные команды верификации |
| :--- | :--- |
| **Правки JS / Webview / Services / Desktop** | `npm --prefix desktop run syntax-check` и `npm --prefix desktop test` |
| **Окно Electron / IPC / гидратация Desktop** | `npm --prefix desktop run test:smoke` |
| **Правки `/dsh/`, `/services/`, `/locales/`, `/webview/`** | `node dsh/build.mjs --no-pack` и `npm --prefix dsh test` |
| **Релизная упаковка всех артефактов** | `cmd /c build.bat all` |

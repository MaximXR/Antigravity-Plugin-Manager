# Архитектурный план объединения экосистемы: Antigravity (2.0 & IDE) + DeepSeek Harness (DSH)

> **Статус:** Этапы 1–5 выполнены, покрыты автотестами и верифицированы.  
> **Цель:** Исключить дублирование контекста ИИ при вызове моделей Google из DSH (`dsh-agy-native`), устранить дублирование кода и интерфейсов между менеджерами через единый трёхцелевой монорепозиторий (`IDE .vsix` + `Desktop .exe` + автономный npm-пакет `@maximxr/dsh-project-sets` `.tgz` без внешних junction-зависимостей) и встроить полнофункциональный интерфейс `/webview/` непосредственно внутрь DeepSeek Harness с поддержкой живого переключения тем.

---

## 1. Диагностика корневой проблемы и принципы архитектуры

При совместном использовании одних и тех же библиотек навыков и плагинов в Antigravity и DeepSeek Harness возникали две системные проблемы:

1. **Рантайм-дублирование контекста и процессов MCP:**  
   Адаптер `dsh-agy-native` запускает официальный бинарник `agy acp --stdio`. Без изоляции каталога `.gemini` встроенный в `agy` языковой сервер читает боевой пользовательский `%USERPROFILE%\.gemini\config\*` и `%USERPROFILE%\.gemini\GEMINI.md`, повторно инжектируя в системный промпт те же навыки и плагины, которые внутри DSH уже подаются через `@local/dsh-project-sets` и `@local/dsh-agents-rules`, а также спавнит дублирующие фоновые процессы MCP.
2. **Дублирование кода работы с артефактами при разных рантайм-движках:**  
   Файловый формат артефактов (`SKILL.md` с метками `disable-model-invocation` и `user-invocable`, `plugin.json`, `mcp_config.json`, `rules/*.md`) един для всех современных ИИ-сред, но механизмы доставки в контекст различаются (закрытое Go-ядро Antigravity с матрицей `Killswitch` против живого Cordis-хоста `project-sets` в DSH с `SharedMcpPool` и заморозкой префикс-кэша до `/compact`).

**Ключевой архитектурный инвариант (Zero UI-to-Context Drift):**
- **Общий слой артефактов (`Shared Artifact Core`)** отвечает за чтение, валидацию и хирургическую модификацию самих файлов на диске (`SKILL.md`, `plugin.json`, `mcp_config.json`) — без единой строки дублирующегося кода.
- **Слой рантайм-профилей (`desktop` / `ide` / `dsh`)** никогда не смешивает тумблеры разных движков в одну «усреднённую» кнопку: каждый выбранный в левой панели профиль честно отображает и мутирует конфигурацию ровно своей целевой среды.

---

## 2. Поэтапная дорожная карта

### Этап 1. Изоляция `dsh-agy-native` от пользовательского `%USERPROFILE%\.gemini\config` — `[ВЫПОЛНЕНО]`

* **Механизм:**
  - В `dsh-agy-native` добавлена живая (`.volatile()`) настройка `isolateUserCustomizations` (`true` по умолчанию).
  - При поддержке флага `--gemini-dir` локальным `agy` функция `ensureIsolatedAgyGeminiDir()` подготавливает стерильный каталог `%USERPROFILE%\.gemini\dsh-agy-isolated`:
    - `config/.migrated` и пустые `config.json`, `plugins.json`, `skills.json`, `mcp_config.json`;
    - отсутствие глобальных `GEMINI.md` / `AGENTS.md` и `hooks.json`;
    - NTFS Directory Junction `antigravity-cli` → `%USERPROFILE%\.gemini\antigravity-cli`.
  - В `agy acp` передаётся `--gemini-dir <isolatedDir>` (совместимо с `--process-per-session`).
* **Гарантии безопасности (WAF / TOS / Data Integrity):**
  - Встроенные системные компоненты `systemInstruction` официального `agy` остаются на 100% нетронутыми (`excludeDefaultComponents` не используется).
  - OAuth-авторизация через системный keyring и SQLite-траектории сессий (`antigravity-cli/conversations/*.db`) сохраняются без изменений.
  - Боевой `%USERPROFILE%\.gemini\config` продолжает штатно обслуживать Antigravity IDE и Antigravity 2.0.

---

### Этап 2. Единое файловое ядро (`Shared Artifact Core`) и управление метками `SKILL.md` — `[ВЫПОЛНЕНО]`

* **Размещение и кросс-сборка (CJS + ESM без поломок упаковки):**
  - Физический модуль размещается внутри репозитория менеджера: `/services/shared-core/index.cjs` + `/services/shared-core/package.json` (`"name": "@local/ai-artifact-core"`).
  - Благодаря расположению внутри `/services/` модуль автоматически попадает как в сборку расширения IDE (`.vsix` через `vsce`), так и в сборку `AI Skill & Plugin Manager Desktop` (`electron-builder` в `/desktop/package.json`).
  - В нативном плагине `@maximxr/dsh-project-sets` ([/dsh/](/dsh/)) общие модули загружаются через [/dsh/host/vendor.js](/dsh/host/vendor.js): при разработке внутри монорепозитория — напрямую из `/services/`, `/locales/` и `/webview/`, а при упаковке `node dsh/build.mjs` / `npm pack` — из автономного каталога `/dsh/vendor/` (`{"type": "commonjs"}`), исключая внешние NTFS Junction и позволяя публиковать плагин в npm как 100% самодостаточный пакет с нулём зависимостей.
* **Единый API `/services/shared-core/index.cjs`:**
  1. `parseFrontmatter(text)` и `stripFrontmatter(text)` — универсальный парсер YAML-шапок Markdown (с поддержкой блочных скаляров `>` и `|`).
  2. `inspectSkillText(text, options)` — единый валидатор `SKILL.md` (`name` в `kebab-case`, `description`, булевы метки `disable-model-invocation` и `user-invocable`, миграция устаревших camelCase-ключей, вычисление `modelInvocable` и `userInvocable`).
  3. `writeSkillMarks(filePath, { model, user })` — хирургическое обновление меток `disable-model-invocation: true` и `user-invocable: false` во frontmatter с сохранением оригинальных переводов строк (`CRLF`/`LF`) и тела файла.
  4. `normalizeMcpMode(raw)` и `writeMcpConfigMode(configFilePath, mode, serverName?)` — чтение и атомарная запись режима подачи MCP (`lazy` / `brief` / `eager`) в `mcp_config.json`.
  5. `writeFileAtomicSync(filePath, content)` — атомарная запись через временный файл + `rename` с верификацией чтения.
* **Доработки UI на Этапе 2:**
  - В `/webview/js/cards.js` и `/services/actions.js` нашего менеджера (IDE + Desktop): на карточках навыков добавляются компактные переключатели файловых меток **«Модель»** и **«Ручной вызов `/`»** (с защитой системных `builtin`-навыков `isProtected`), а также предупреждение, если имя навыка нарушает `kebab-case` (из-за чего строгие харнессы вроде DSH отбрасывают навык).
  - В `project-sets` (DSH): `host/skills.js` переводится на импорт `@local/ai-artifact-core`, а на карточки наборов и навыков добавляется кнопка быстрого открытия физической папки в проводнике ОС.

---

### Этап 3. Левая боковая панель переключения сред (`Left Environment Sidebar Rail`) в Desktop + разделение `Antigravity 2.0` и `Antigravity IDE` — `[ВЫПОЛНЕНО]`

* **Архитектура компоновки (`/webview/index.html`, `/webview/style.css`):**
  - В `AI Skill & Plugin Manager Desktop` добавляется корневая flex-обёртка `.app-shell`: слева фиксированная по высоте колонка `#env-sidebar-rail` (`position: sticky; top: 0; height: 100vh`), справа основная рабочая область `.container`.
  - Внутри расширения `.vsix` для VS Code / Antigravity IDE левая панель `#env-sidebar-rail` **скрыта** (`display: none`), так как расширение работает строго в контексте текущего окна IDE, где слева уже есть системный Activity Bar редактора.
  - Стилизация строго в тёмной glassmorphism-палитре приложения (`#1e1e2e`, `--bg-glass`, `--border-glass`, `--primary-gradient`), с поддержкой двух состояний (`Zero CLS`):
    - **Свёрнутый режим (`56px`):** вертикальный ряд чётких SVG-иконок сред с активным цветовым индикатором слева, отложенными тултипами (`300–500ms`) и кнопкой разворота.
    - **Развёрнутый режим (`210px`):** иконка + название среды + краткий статус/счётчик активных элементов + кнопка сворачивания.
* **Маршрутизация профилей `desktop` (`Antigravity 2.0`) и `ide` (`Antigravity IDE`) в `/desktop/main.js`:**
  - Добавляется IPC-команда `switchEnvironmentTarget` (`'desktop' | 'ide' | 'dsh'`), сохраняющая выбранную среду в `antigravity_desktop_config.json`.
  - При переключении между `'desktop'` и `'ide'` вызывается `fsUtils.setRuntimeTarget(target)`, пересчитываются `builtin`-ресурсы соответствующей среды (`antigravity/builtin` vs `antigravity-ide/builtin`), статусы `config.json` vs `plugin.json` и данные `Live Context Inspector` (`brain`).
  - В UI добавляется прозрачная подсказка о том, что подключённые библиотеки в `%USERPROFILE%\.gemini\config\{plugins,skills}.json` и проектные `.agents/*` в движке Google общие для 2.0 и IDE, тогда как `builtin`-плагины (`Swarm`) и манифесты `config.json` / `plugin.json` специфичны для выбранной версии.

---

### Этап 4. Подключение среды `DeepSeek Harness (DSH)` в `AI Skill & Plugin Manager Desktop` (Read-Only Live View + 1-Click Installer) — `[ВЫПОЛНЕНО]`

* **Сервисный адаптер [/services/dshAdapter.js](/services/dshAdapter.js):**
  - `detectDshInstallation()` автоматически определяет наличие среды DeepSeek Harness (`%DSH_HOME%\profiles\web` или `%USERPROFILE%\.dsh\profiles\web`) и проверяет, подключён ли плагин `@maximxr/dsh-project-sets` в `package.json` (`dsh.profile.bundles` + `node_modules`).
  - `installDshPluginToProfile()` реализует установку `@maximxr/dsh-project-sets` в профиль DSH в **1 клик** прямо из Desktop-приложения (как в режиме монорепозитория через NTFS Junction на `/dsh/`, так и из упакованного `.exe` через копирование встроенного `resources/dsh-plugin`).
  - Используя общие функции из [/services/shared-core/index.cjs](/services/shared-core/index.cjs), читает (и внутри живого хоста DSH атомарно модифицирует):
    - `sources.json` (подключённые хранилища наборов `store` и навыков `skills` + политика для новых находок `newStatus: 'on' | 'off'`);
    - `global.json` (глобальные переключатели `sets`, `skills` и режимы MCP `mcpModes` / `defaultMcpMode`);
    - `<project>/.dsh/sets.json` (проектные переопределения `true | false | null` и проектные режимы MCP);
    - проектные правила `<project>/.agents/rules/*.md` и `AGENTS.md` по контракту `@local/dsh-agents-rules` (активны строго файлы с `trigger: always_on`, остальные честно маркируются как пропускаемые в DSH).
* **Разделение ролей между Desktop (`isDshReadOnlyMode() === true`) и нативной вкладкой внутри DSH (`isDshPluginHost === true`):**
  - Поскольку живой процесс DeepSeek Harness держит состояние `ProjectSets`, пула `SharedMcpPool` и `AgentMcpRouter` в оперативной памяти (без polling-вотчеров диска ради архитектуры «мёртвого плагина» с нулевым фоновым расходом CPU), мутация JSON-файлов в обход хоста DSH не обновляла бы реактивно открытый UI DSH до ручного рескана.
  - Поэтому в `AI Skill & Plugin Manager Desktop` вкладка **DeepSeek Harness** работает в кристально честном режиме **«Только просмотр» (Read-Only Live View)**:
    1. Если DSH не установлен на ПК (`dshInstalled === false`) — выводится чистая информационная карточка без пустых списков и переключателей.
    2. Если DSH установлен, но плагин `@maximxr/dsh-project-sets` не подключён (`pluginInstalled === false`) — выводится карточка настройки с кнопкой **`⚡ Установить плагин в профиль DSH`** в 1 клик и кнопкой открытия папки профиля.
    3. Если плагин установлен (`pluginInstalled === true`) — отображается полный обзор плагинов/наборов, навыков, правил, MCP-серверов и подключённых папок **без единого тумблера или кнопки мутации** (доступны все кнопки инспекции: открытие папок, манифестов `SKILL.md` / `plugin.json` / `global.json` / `sources.json` / `.dsh/sets.json`, просмотр деталей плагина и переход на GitHub `↗`), верхняя плашка с кнопкой **`🚀 Переключить в DSH ↗`** и живой `fs.watch` в `/desktop/main.js`, автоматически обновляющий окно Desktop за ~150 мс при любом переключении внутри DSH.
  - Внутри самого DeepSeek Harness (`UnifiedWebviewPanel`, `isDshPluginHost === true`) тот же общий интерфейс `/webview/` остаётся **на 100% интерактивным** и реактивно синхронизируется с хостом DSH.

---

### Этап 5. Трёхцелевой монорепозиторий (`/dsh/`), автономная npm-упаковка `@maximxr/dsh-project-sets` и единый интерфейс `/webview/` внутри DSH — `[ВЫПОЛНЕНО]`

* **Миграция в монорепозиторий и отказ от внешних Junction-зависимостей:**
  - Плагин DSH перенесён внутрь монорепозитория в каталог [/dsh/](/dsh/) под публикуемым именем `@maximxr/dsh-project-sets` (`"private": false`, нуль внешних `"dependencies"`).
  - Сборщик [/dsh/build.mjs](/dsh/build.mjs) (также вызываемый на `prepack` и из [/build-dsh.bat](/build-dsh.bat) / `build.bat [dsh|all]`) инкрементально синхронизирует `/services/`, `/locales/` и `/webview/` в `/dsh/vendor/` с изолированной CommonJS-границей `/dsh/vendor/package.json`, собирает `/dsh/client.js` и пакует готовый архив `/dist/maximxr-dsh-project-sets-<ver>.tgz`.
* **Единый интерфейс `/webview/` внутри вкладки `main` DSH (`UnifiedWebviewPanel`):**
  - Серверный модуль [/dsh/host/webview-rpc.js](/dsh/host/webview-rpc.js) гидратирует общий `/webview/` (`GET /api/project-sets/webview-bundle`) и обрабатывает все IPC-команды менеджера (`POST /api/project-sets/rpc`) напрямую через живой экземпляр `ProjectSets` (мгновенный `rescan()`, синхронизация `SharedMcpPool`, `AgentMcpRouter`, открытие папок/файлов через безопасный `execFile` с `shell: false`, перемещение, создание и инлайн-редактирование метаданных).
  - Клиентский компонент `UnifiedWebviewPanel` ([/dsh/src/components/panel.js](/dsh/src/components/panel.js)) монтирует `<iframe srcDoc>` в нормальном потоке `.psx-unified-host` (`width: 100%; height: 100%`), проверяет `ev.source === iframeRef.current?.contentWindow`, автоматически отслеживает смену активного чата/проекта DSH и открывает нативные модальные окна DSH (`ChatToolsModal` в `shell.overlay` по кнопке `🔍 Инструменты чата` и `CreateMcpModal` по кнопке `+ MCP`). Старый дублирующий интерфейс `ClassicProjectsPanel` (`set-row.js`, `skill-row.js`) полностью удалён после создания контрольного Git-коммита, что сократило размер клиентского бандла `/dsh/client.js` с ~208 КБ до ~135 КБ.
* **Живой переключатель двух тем (`Dual Theme Switcher`):**
  - Кнопка тулбара `🎨 Тема: Авто DSH` ↔ `🎨 Тема: Dark` (`#btn-dsh-theme-toggle` с фиксированной шириной Zero-CLS и сохранением `ui.panelTheme` в `global.json`) позволяет на лету переключаться между адаптивной темой DSH (`data-dsh-theme="dsh"`, транслирующей живые CSS-переменные `--dsw-alias-*` для светлой и тёмной темы DSH через `MutationObserver`) и фирменной тёмной палитрой менеджера (`data-dsh-theme="native"`).

---

## 3. План безопасности и верификации (Security & Verification Plan)

1. **Path, Command & Junction Safety:**
   - Все проверки вложенности путей используют `isSubpathOf` / `isSameOrSubpathOf` с обязательной проверкой границы разделителя `path.sep`; генератор `createMcpSetFiles` отклоняет path traversal (`..`), зарезервированные имена Windows (`CON`, `NUL`...) и не-HTTP(S) схемы.
   - Открытие локальных папок, файлов и внешних URL в [/dsh/host/webview-rpc.js](/dsh/host/webview-rpc.js) выполняется строго через `child_process.execFile` с `shell: false` и передачей пути через переменную окружения процесса (`APM_OPEN_TARGET` / `APM_OPEN_URL`), полностью исключая командную инъекцию метасимволов.
   - При работе с NTFS Junction категорически запрещён рекурсивный `fs.rmSync` по цели ссылки — удаление ссылки выполняется исключительно через `fs.unlinkSync` после проверки `fs.lstatSync(p).isSymbolicLink()`.
2. **XSS, Authentication & PostMessage Origin/Source Verification:**
   - Все HTTP-маршруты `/api/project-sets/*` (включая `/webview-bundle` и `/rpc`) защищены fail-closed авторизацией `rejectUnauthorized` (возвращает `401`/`403` или `503` при отсутствии auth-сервиса в рантайме) и работают строго на локальном хосте (`127.0.0.1` / `localhost`, никогда `0.0.0.0`).
   - Мост `window.addEventListener('message')` в `UnifiedWebviewPanel` принимает сообщения строго при совпадении `ev.source === iframeRef.current.contentWindow`.
   - Пользовательские метаданные из `plugin.json`, `SKILL.md` и путей файловой системы экранируются (`escapeHtml` / `escapeQuotes` / React JSX auto-escaping) перед рендерингом.
3. **Zero CLS & Layout Stability:**
   - Переключение сред в левой панели, сворачивание/разворачивание сайдбара, переключатель темы `#btn-dsh-theme-toggle` и тумблеры меток `SKILL.md` не вызывают горизонтальных/вертикальных скачков соседних контролов; счётчики используют `font-variant-numeric: tabular-nums`, а выпадающие `<select> option` и тосты имеют 100% непрозрачный фон.
4. **Автоматическая верификация по этапам:**
   - `dsh-agy-native`: `npm run build`, `npm run doctor`, проверка отсутствия пользовательских плагинов в `acp-worker-*.log`.
   - `@maximxr/dsh-project-sets` (`/dsh/`): `npm --prefix dsh test` (`verify-state-dir.mjs` 51/51, `verify-mcp-pool.mjs` 13/13, `verify-panel-render.mjs` 29/29, `verify-store-skills.mjs`), `build-dsh.bat` и проверка импорта распакованного `.tgz` в изолированном каталоге вне монорепозитория.
   - `Antigravity Plugin Manager`: `node -c extension.js`, `npm --prefix desktop run syntax-check`, `npm --prefix desktop test`, `npm --prefix desktop run test:smoke` и актуализация `/AGENTS.md`.

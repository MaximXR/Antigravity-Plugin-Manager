# AGENTS.md — Архитектурная карта проекта и руководство для ИИ

> **КРИТИЧЕСКОЕ ПРАВИЛО ДЛЯ ИИ (AI Maintenance Protocol):**
> Любой ИИ-ассистент, вносящий изменения в структуру файлов, добавляющий новые компоненты или изменяющий ответственность модулей, **ОБЯЗАН** актуализировать данный файл [/AGENTS.md](/AGENTS.md) перед завершением своей сессии.

---

## 1. Обзор архитектуры проекта и трёхцелевая экосистема (3-Target Monorepo Ecosystem)

Проект **Antigravity Plugin Manager** развивается как единый трёхцелевой монорепозиторий с общим файловым ядром и общим интерфейсом `/webview/`:
1. **IDE Extension (`Antigravity Plugin Manager`, сборка `.vsix`)** — расширение для IDE Antigravity (VS Code Fork). Предоставляет встроенную вкладку управления контекстом внутри окна редактора.
2. **Desktop Standalone App (`AI Skill & Plugin Manager Desktop`, сборка `.exe` / `dist-win-unpacked/`)** — автономное настольное приложение на базе Electron с левой сворачиваемой боковой панелью переключения 3 целевых ИИ-сред (`#env-sidebar-rail`: **Antigravity 2.0**, **IDE Antigravity**, **DeepSeek Harness (DSH)**), а также будущих сред Claude Code и Codex. Для сред **Antigravity 2.0** и **IDE Antigravity** приложение работает в полном интерактивном режиме, а для **DeepSeek Harness** — в режиме автообновляемого обзора **Только просмотр (Read-Only Live View)** с автоопределением установки DSH (`detectDshInstallation`), установщиком плагина `@maximxr/dsh-project-sets` в 1 клик (`installDshPluginToProfile`, дистрибутив вшит в `resources/dsh-plugin` сборки Electron), кнопкой мгновенного перехода в живой Web UI DSH (`openDshUi`) и `fs.watch`-синхронизацией состояния на лету.
3. **DeepSeek Harness Standalone Plugin (`@maximxr/dsh-project-sets` в [/dsh/](/dsh/), сборка `.tgz`)** — нативный самодостаточный npm-плагин для среды DeepSeek Harness (нуль внешних зависимостей). Управляет общим пулом процессов `SharedMcpPool`, защитой префикс-кэша до `/compact` (`AgentMcpRouter`), инспектором `ChatToolsModal` и монтирует прямо внутрь вкладки `main` DSH наш полноценный интерактивный общий интерфейс `/webview/` (`UnifiedWebviewPanel` через `<iframe srcDoc>` + RPC-мост `/api/project-sets/rpc`) с живым переключением тем оформления (**Авто — тема DSH** `--dsw-alias-*` vs **Фирменная Dark**). Дублирующий legacy-интерфейс `ClassicProjectsPanel` (`set-row.js`, `skill-row.js`) полностью удалён для исключения дублирования кода. При сборке `node dsh/build.mjs` (`npm pack`) общие модули `/services/`, `/locales/` и `/webview/` автоматически вендорятся в `/dsh/vendor/` (`{"type": "commonjs"}`), поэтому пакет публикуется и устанавливается в любой профиль DSH полностью автономно без внешних NTFS Junction.
4. **Shared Artifact Core ([/services/shared-core/index.cjs](/services/shared-core/index.cjs), внутренний пакет `@local/ai-artifact-core`)** — единое нуль-зависимое файловое ядро (парсер/валидатор `SKILL.md`, хирургическая запись кросс-платформенных меток `disable-model-invocation` и `user-invocable`, атомарная запись JSON и 3-уровневое разрешение `project -> global -> base` и режимов MCP `lazy`/`brief`/`eager`), совместно используемое всеми 3 целями сборки без дублирования кода.

### Разделение ответственности сканеров (Scanner Separation)
Чтобы избежать путаницы между контекстами окна IDE и десктопными проектами:
- **Чистые сканеры ядра ([/services/scanners.js](/services/scanners.js))**: платформо-независимые модули, принимающие массив каталогов `validRoots` и сканирующие `.agents/`, системные и глобальные ресурсы. Не знают ничего об Electron, `app_storage.json` или окнах VS Code.
- **Сканер расширения IDE (`extension.js`)**: получает рабочие папки строго из активного окна редактора (`vscode.workspace.workspaceFolders`).
- **Сканер проектов Desktop (`desktop/services/projects.js` или `../Desktop/services/projects.js`)**: сканирует реестры проектов Antigravity 2.0 (`~/.gemini/config/projects/`), `app_storage.json` и пользовательские папки (`antigravity_desktop_custom_folders.json`). Используется **исключительно** в Desktop-версии.

Управляемые компоненты:
1. **Плагины** (Plugins) — бандлы навыков, правил, хуков и MCP.
2. **Навыки** (Skills) — автономные каталоги с инструкциями `SKILL.md`.
3. **Воркфлоу** (Workflows) — пошаговые markdown-сценарии.
4. **Правила** (Rules) — глобальные, проектные (`.agents/rules/`) и плагинные правила.
5. **Хуки** (Hooks) — жизненный цикл команд (`hooks.json`).
6. **MCP Серверы** (MCP) — конфигурации серверов Model Context Protocol (`mcp_config.json`).

### Трехслойная архитектура перемещения ресурсов (3-Tier Clean Move Architecture)
Для обеспечения 100% переносимости операций перемещения между расширением IDE и автономным десктопным приложением реализовано строгое разделение обязанностей:
1. **Сервисный слой ядра ([/services/fsUtils.js](/services/fsUtils.js), [/services/actions.js](/services/actions.js))**:
   - `fsUtils.getMoveDestinations(moveMsg, workspaceRoots, lang)` — универсальный резолвер доступных мест назначения (Global `~/.gemini/config/`, подключенные репозитории `plugins.json`/`skills.json`, рабочие проекты `.agents/...`, вложенные каталоги плагинов `plugins/<id>/...`) для всех 6 категорий ресурсов (`plugin`, `skill`, `workflow`, `rule`, `mcp`, `hook`). Исключает текущее местоположение и системные защищенные компоненты.
   - `actions.moveItem(physicalPath, targetDir, options)` — безопасное физическое перемещение с проверкой коллизий (`conflict: true`), поддержкой перезаписи (`overwrite: true`), удалением старых правил `exclude` и авто-маршрутизацией для секций MCP (`moveMcpServer`) и хуков (`moveHook`).
2. **Слой хостов ([/desktop/main.js](/desktop/main.js), [/extension.js](/extension.js))**:
   - Тонкие платформенные адаптеры. Принимают IPC-команды `requestMove` / `requestMoveTargets`, делегируют сбор целей в `fsUtils.getMoveDestinations` и возвращают событие `moveTargetsResponse`.
   - Вызывают нативные диалоги выбора папок ОС (`dialog.showOpenDialog` в Electron vs `vscode.window.showOpenDialog` в VS Code) по команде `chooseCustomMoveFolder`.
   - Исполняют перемещение по `executeMove` через `actions.moveItem`, отправляют статусы `moveConflict` / `moveComplete` и триггерят сброс кэша сканеров `triggerIdeScannerFlush`.
3. **Слой интерфейса ([/webview/](/webview/))**:
   - Платформо-независимое модальное окно `#move-modal` ([/webview/js/modals.js](/webview/js/modals.js)). Отображает текущий путь, радио-список стандартных мест назначения, поле произвольной папки с кнопкой обзора и блок подтверждения перезаписи при коллизиях.

### Архитектура создания и редактирования ресурсов (Creation & Metadata Editing Architecture)
1. **Создание элементов ([/services/actions.js](/services/actions.js) `createItem`)**:
   - Поддерживает 4 типа назначения (`targetType`):
     - `global` — стандартные каталоги пользователя (`~/.gemini/config/plugins`, `skills`, `workflows`).
     - `workspace` — локальные проектные каталоги (`<wsRoot>/.agents/...`).
     - `connected` — внешние подключенные библиотеки из `plugins.json` / `skills.json` (например, `E:\AI\plugins`).
     - `plugin` — вложенные каталоги плагина (`plugins/<id>/skills`, `rules`).
   - Для плагинов создает структуру `skills/`, `rules/`, манифест `plugin.json` с поддержкой поля `repository` (URL репозитория GitHub для авто-обновлений).
2. **Кроссплатформенное поэлементное редактирование метаданных по месту (Single-Field Hero In-Place Inline Edit Architecture)**:
   - Полный отказ от отдельного всплывающего модального окна `#edit-plugin-modal` в пользу поэлементного инлайн-редактирования по месту прямо внутри карточки плагина (Hero Card). Из верхней панели действий удалена избыточная кнопка «Редактировать».
   - Поля редактируются строго по одному при клике на иконку-карандаш или чип добавления (`+ Автор`, `+ GitHub`) через `startFieldEdit(fieldName)` в [webview/js/pluginDetails.js](/webview/js/pluginDetails.js):
     - Трансформируется только выбранное поле (`displayName`, `version`, `author`, `repository` или `description`), все остальные поля карточки сохраняют стандартный вид без загромождения интерфейса.
     - Рядом с активным полем ввода отображаются компактные кнопки очистки `[⌫]` (`clearFieldInput`), применения `[✓]` (`saveFieldEdit`) и отката без сохранения `[↺]` (`cancelFieldEdit`).
     - Реализовано авто-применение изменений при клике в свободное место (click-outside / `pointerdown`), предотвращающее зависание открытых полей.
     - Поддержка горячих клавиш: `Enter` для сохранения, `Esc` для отмены, `Ctrl+Enter` для сохранения описания.
     - `renderPluginDetailsView` синхронизирует состояние видимости всех элементов (`#hero-name-view`, `#hero-ver-chip`, `#hero-desc-box-view`), гарантируя отсутствие пропадания заголовка при сохранении.
   - Исключено дублирование элементов на экране. Сохранение через IPC команду `savePluginMetadata` (поддерживаемую как в Desktop, так и в расширении IDE `extension.js`) атомарно обновляет `plugin.json` по физическому пути плагина (`physicalPath`) и сбрасывает кэш сканеров.
3. **Единая интеграция с GitHub и открытие ссылок во внешнем браузере (Unified GitHub & External Browser Architecture)**:
   - Хелпер `resolveItemRepoUrl(item)` в [webview/js/cards.js](/webview/js/cards.js) нормализует URL репозиториев для плагинов, правил и навыков (автоматически наследуя ссылку от родительского плагина для дочерних элементов).
   - В карточках плагинов основного списка добавлен нижний ряд кнопок действий (`card-bottom-actions`): стилизованная кнопка «Открыть плагин» (`btn-card-open-plugin`) и кнопка «Открыть GitHub» (`btn-card-github`) с индикатором внешнего перехода `↗`, отображаемая только при наличии репозитория. Верхний блок `card-actions-top` очищен от дублирующих круглых кнопок.
   - В Hero-карточке плагина отображается интерактивный чип `🐙 owner/repo ↗` с индикатором внешнего перехода.
   - Во всех списках карточек (плагины, навыки, правила) и во вложенных списках внутри окна деталей плагина добавлена кнопка GitHub в верхний блок действий `card-actions-top` и тег с `↗` в нижний блок `card-footer-tags`.
   - Безопасный IPC-роутер `openExternalUrl` в [desktop/main.js](/desktop/main.js) (`shell.openExternal`) и [extension.js](/extension.js) (`vscode.env.openExternal`) гарантирует мгновенное открытие внешнего браузера без блокировок CSP и всплывающих окон.

### Архитектура хранилищ и подключенных библиотек (Storage & Connected Folders Architecture)
1. **Безопасное управление записями конфигурации ([/services/fsUtils.js](/services/fsUtils.js))**:
   - `fsUtils.removeEntryFromJsonConfig(configPath, targetPath)` — исключено ложное удаление записей по `path.basename`. Сопоставление производится строго по исходному, нормализованному и абсолютно разрешенному пути, что гарантирует сохранность остальных подключенных библиотек с одинаковыми именами каталогов (например, `skills` или `plugins`).
   - `fsUtils.replaceEntryInJsonConfig(configPath, oldPath, newPath, wsRoot)` — атомарная замена устаревшего или перемещенного пути подключенной папки с сохранением параметров (`exclude`, `include_only`) и формата относительных путей.
2. **Обработка отсутствующих/удаленных папок (Missing Folder Detection & Recovery)**:
   - `scanners.getConnectedFolders` маркирует папки флагом `exists: fs.existsSync(resolved)`.
   - В UI отсутствующие папки отображаются с предупреждающим стилем (`repo-chip repo-chip-missing`, красная пунктирная рамка `⚠️ Не найдена`), всплывающим разъяснением, кнопкой быстрой замены пути `[↺ Заменить...]` и кнопкой безопасного отключения `[×]`.
3. **Эргономичный интерфейс подключения и группировки (Differentiated Scope Connect Architecture)**:
   - Полное визуальное и функциональное разделение кнопок подключения: глобальная кнопка (`.btn-connect-global`) оформлена в синей теме с иконкой `🌐 + Подключить глобально ▾` (ведет в `~/.gemini/config/...`), а проектная (`.btn-connect-project`) — в изумрудной теме с иконкой `📁 + Подключить к проекту ▾` (ведет в `.agents/...`).
   - Блоки хранилищ снабжены акцентными цветными полосами слева: синяя `.config-scope-global` и изумрудная `.config-scope-workspace`, визуально связывающие бейдж, название, теги подключенных папок и кнопку выпадающего меню.
   - Подключенные папки перенесены внутрь блока подстрок `.config-subrows` (`.config-subrow-connected`), исключая оторванность от контекста и длинные разделительные черты.
4. **Гарантированное открытие системных папок**:
   - Реализована взаимная синхронизация команд `openActive`, `openActiveSkills`, `openStorage`, `openAgentsFolder` в Desktop (`desktop/main.js`) и расширении IDE (`extension.js`).
   - При отсутствии физического каталога на диске выполняется рекурсивное создание `fs.mkdirSync(p, { recursive: true })` перед открытием в проводнике OS.
5. **Управление пользовательскими рабочими папками (Custom Workspace Folders & Path Transparency)**:
   - Защита от поврежденных записей: автоматическая фильтрация и очистка относительных путей, точек (`.`, `..`) и каталога самого приложения из реестра `~/.gemini/antigravity_desktop_custom_folders.json` и аргументов запуска CLI.
   - Прозрачность путей в интерфейсе: в выпадающем списке проектов отображается полное физическое расположение папки `📁 <Имя> (<Полный путь>)`, а также всплывающая подсказка с путем к проекту.
   - Блок рабочей области проекта в карточке «Рабочая область» отображает интерактивный чип полного пути `.workspace-scope-path` с возможностью клика для перехода в проводник ОС.
   - Добавлены кнопки быстрого открытия корневой папки проекта (`[📁 Папка проекта]`) и удаления текущей пользовательской папки из реестра (`[✕ Убрать из списка]` в блоке рабочей области и `✕ Убрать текущую папку из списка...` в выпадающем селекторе проектов).

### Архитектура самообновления Desktop и распакованной сборки (Desktop Self-Update & Ready-to-Run Engine)
1. **Движок проверки релизов ([/services/updater.js](/services/updater.js) `checkAppUpdate`)**:
   - Автоматически проверяет наличие свежих релизов приложения на GitHub (`MaximXR/Antigravity-Plugin-Manager`) через GitHub Releases API с fallback на сырой `desktop/package.json`.
   - Находит Windows zip-архив релиза (`-win.zip`), парсит описание изменений и формирует прямую ссылку на скачивание.
   - Фоновая проверка запускается в Electron через 3.5 секунды после старта (`desktop/main.js`), а также вызывается вручную из системного трея или кнопки тулбара «Проверить обновления».
   - При обнаружении новой версии в Webview отображается интерактивный баннер `#app-update-banner` и модальное окно `#app-update-modal`, а в контекстном меню трея появляется пункт со ссылкой на релиз.
2. **Распакованное исполнение без разархивации (`dist-win-unpacked/`)**:
   - Скрипт сборщика `build.bat` (и ярлыки `build-desktop.bat`, `build-all.bat`) после сборки через `electron-builder` автоматически синхронизирует распакованный каталог `dist/win-unpacked` в корневую директорию `dist-win-unpacked/`.
   - Исполняемый файл `dist-win-unpacked/AI Skill & Plugin Manager Desktop.exe` всегда готов к мгновенному запуску без ручной распаковки zip-архива.
   - Каталог `dist-win-unpacked/` защищен правилами игнорирования в `.gitignore` и `.vscodeignore`.

### Архитектура Webview (Zero-Bundler Dynamic In-Memory Assembly)
> **КРИТИЧЕСКИ ВАЖНО ДЛЯ ИИ:**
> Рабочий фронтенд приложения собран из модулей в каталоге `webview/js/` (`state.js`, `syncEta.js`, `ipc.js`, `controls.js`, `actions.js`, `cards.js`, `pluginDetails.js`, `activeContext.js`, `modals.js`, `main.js`), которые `fsUtils.getWebviewScript` динамически склеивает в оперативной памяти без внешних сборщиков (webpack/vite).
> Устаревший монолитный бандл `webview/main.js` полностью удален из репозитория.
> **При поиске и редактировании кода фронтенда всегда работайте строго с модулями в [/webview/js/](/webview/js/)**.

---

## 2. Карта файлов и каталогов

```
/
├── extension.js               # Точка входа расширения (активация, регистрация команд, роутинг IPC)
├── package.json               # Манифест расширения, команды, настройки, зависимости
├── package.nls.json           # Локализация манифеста (английский)
├── package.nls.ru.json        # Локализация манифеста (русский)
├── build.bat                  # Унифицированный диспетчер сборки (build.bat [ide|desktop|dsh|all])
├── build-all.bat              # Ярлык полной сборки всех 3 целей (.vsix + Desktop + DSH .tgz)
├── build-desktop.bat          # Прямой ярлык сборки десктопного приложения (.exe / dist-win-unpacked)
├── build-dsh.bat              # Прямой ярлык сборки автономного npm-плагина DSH (.tgz + client.js + vendor/)
├── build-ide.bat              # Прямой ярлык сборки расширения IDE (.vsix)
├── README.md                  # Документация для пользователей
├── CHANGELOG.md               # История изменений и релизов
├── LICENSE                    # Лицензия проекта (MIT)
├── .vscodeignore              # Исключения для упаковки vsce
├── .gitignore                 # Исключения для Git
│
├── services/                  # Сервисный слой бэкенда (SSOT ядра)
│   ├── shared-core/           # Общее файловое ядро `@local/ai-artifact-core` (вендорится в `/dsh/vendor/` при сборке DSH)
│   │   ├── index.cjs          # Парсер/валидатор SKILL.md, writeSkillMarks, 3-tier switch & MCP mode math
│   │   └── package.json       # Локальный манифест `@local/ai-artifact-core`
│   ├── dshAdapter.js          # Адаптер профиля DeepSeek Harness (`sources.json`, `global.json`, `.dsh/sets.json`)
│   ├── fsUtils.js             # Системные пути, hydrateWebviewHtml, getWebviewScript, inspectRuleFile, парсер frontmatter
│   ├── engineOracle.js        # Асинхронный оракул сверки с нативным ядром Antigravity (`agy plugin list/validate --json`)
│   ├── scanners.js            # Сканирование ресурсов (плагины, навыки, сценарии, правила, `rules.json`, MCP, хуки)
│   ├── updater.js             # Движок проверки обновлений (плагины и Desktop App) и доставки через Git
│   └── actions.js             # Мутации: toggleItem, createItem, deleteItem, moveItem, toggleHook, updateSkillFileMarks
│
├── webview/                   # Фронтенд интерфейса управления
│   ├── index.html             # HTML-разметка с плейсхолдерами локализации {{t.key}}
│   ├── style.css              # CSS-стили (сетки, вкладки, бейджи, модальные окна)
│   └── js/                    # Модульная архитектура Zero-Bundler (динамическая склейка в памяти)
│       ├── state.js           # Мост vscode, массивы данных (pluginsData...), t(), copyText(), escape
│       ├── syncEta.js         # Расчет времени синхронизации (calculatePluginSyncEta), ETA-таймер
│       ├── ipc.js             # Слушатель window.message, диспетчеризация ответов от бэкенда
│       ├── controls.js        # Проекты, папки, переключение вкладок (switchTab), Soft Apply
│       ├── actions.js         # Мутации тумблеров, перенос, удаление, редактирование метаданных
│       ├── pluginDetails.js   # Детали плагина, Hero card, списки ресурсов (skills, rules, MCP...)
│       ├── cards.js           # Рендереры карточек ресурсов (renderPluginCard...), getStatusPillHtml
│       ├── activeContext.js   # Дашборд вкладки «Активное», 6 сворачиваемых категорий
│       ├── modals.js          # Конфликты, создание (визард), обновления, Live context
│       └── main.js            # Точка входа, режимы вида, привязка событий DOM
│
├── locales/                   # Словарь локализации веб-интерфейса
│   └── translations.js        # Полный словарь строк на RU и EN (экспорт в window.I18N)
│
├── resources/                 # Статические ассеты
│   ├── icon.png               # Исходная иконка приложения (PNG)
│   ├── icon.ico               # Сконвертированная Windows multi-layer иконка (ICO)
│   ├── plugin-manager-just-toggle.svg # Иконка вкладки в Activity Bar
│   └── screenshot-*.png       # Скриншоты интерфейса для README
│
├── desktop/                   # Автономное десктоп-приложение Electron (AI Skill & Plugin Manager Desktop)
│   ├── package.json           # Манифест Electron и сборщика electron-builder (вывод в ../dist)
│   ├── main.js                # Главный процесс Electron (трей, окно, single instance, headless smoke)
│   ├── preload.js             # Мост contextBridge (desktopApi)
│   ├── start.bat              # Запуск десктопа в 1 клик
│   ├── services/
│   │   └── projects.js        # Сканер проектов Antigravity 2.0 и файловый вотчер
│   └── test/                  # Инфраструктура автотестов (move_architecture, html_hydration, app_update, multi_env_and_shared_core)
│
├── dsh/                       # Автономный плагин для DeepSeek Harness (`@maximxr/dsh-project-sets`, 0 внешних зависимостей)
│   ├── package.json           # Публикуемый npm-манифест (`prepack: node build.mjs`, `files` с `vendor/**`)
│   ├── cordis.patch.yml       # Декларация бандла Cordis для профиля DSH
│   ├── build.mjs              # Сборщик `client.js` и синхронизатор автономного каталога `vendor/` (gitignored)
│   ├── index.js               # Точка входа хост-плагина DSH
│   ├── client.js              # Скомпилированный браузерный модуль для Web ModuleLoader DSH
│   ├── host/                  # Серверная часть DSH (`manager.js`, `mcp-pool.js`, `mcp-router.js`, `webview-rpc.js`, `vendor.js`...)
│   ├── src/                   # Исходники UI DSH (`UnifiedWebviewPanel` + `ChatToolsModal` + `CreateMcpModal` + `entry-points.js`)
│   └── verify-*.mjs           # Набор из 4 верификационных сьютов (`npm --prefix dsh test`)
│
├── dist/                      # Собранные пакеты: .vsix, .zip, .exe и автономный npm-архив DSH (.tgz)
├── dist-win-unpacked/         # Готовая распакованная версия десктопного приложения (запуск в 1 клик)
├── docs/                      # Инженерная документация и база знаний
│   ├── ANTIGRAVITY_CUSTOMIZATION_ENGINE.md # Архитектура движка, семантика exclude и матрица тестов
│   ├── PLAN_DESKTOP_BUILD_AND_REFACTORING.md # План архитектурного рефакторинга и сборки
│   ├── PLAN_UNIFIED_MULTI_HOST_ARCHITECTURE.md # Архитектура объединения Antigravity (2.0 & IDE) + DSH и изоляции dsh-agy-native
│   └── CODE-REVIEW-2026-12-13.md # Ревью объединённой логики (shared-core × dshAdapter × dsh/* × webview): дубли, мёртвый код, хардкод, SRP + план правок P0-P2
└── drafts/                    # Черновики и заметки к будущим релизам
```

---

## 3. Руководство по эффективному поиску кода для ИИ (Windows Tool Protocol)

> **КРИТИЧЕСКОЕ ПРАВИЛО ПОИСКА НА WINDOWS:**
> При использовании инструмента `grep_search` в среде Windows **запрещено** передавать абсолютный путь к конкретному файлу в параметр `SearchPath` (например, `SearchPath: "E:\\...\\main.js"`). Из-за особенностей нормализации путей Windows в ripgrep такой вызов возвращает `No results found` даже при наличии точных совпадений!
> 
> **Правильный паттерн поиска:**
> - `SearchPath`: указывать **каталог** (например, `E:\\Antigravity\\Antigravity Plugin Manager\\webview`).
> - `Includes`: указывать маску файла (например, `["**/cards.js"]` или `["**/main.js"]`).
> - `MatchPerLine: true`: для получения точных номеров строк и фрагментов кода за 30–50 мс.

---

## 4. Маршрутизатор задач для ИИ (Куда лезть при тех или иных задачах)

| Задача | Файлы для изменения | Что делать / Инструкция |
| :--- | :--- | :--- |
| **Добавить/изменить сканирование файлов или обнаружение** | [/services/scanners.js](/services/scanners.js) | Функции `scan*` (`scanPlugins`, `scanSkills`, `scanBuiltin*`, `scanAllRules`, `scanAllMcpServers`, `scanAllHooks`). Логика обнаружения и фильтрации находится здесь. |
| **Изменить механизм путей, ссылок, сборки скриптов или гидратации шаблонов** | [/services/fsUtils.js](/services/fsUtils.js) | Функции путей `getActive*Path`, `getBuiltinPath`, `getWebviewScript`, `hydrateWebviewHtml`, `safeMoveDir`, `createLink`, `parseFrontmatter`, `readPluginInfo`. |
| **Изменить операции включения/выключения, создания, удаления, перемещения, метаданных** | [/services/actions.js](/services/actions.js) | Функции `toggleItem`, `createItem`, `deleteItem`, `moveItem`, `savePluginMetadata`, `toggleHook`. Помнить: для плагинов активное состояние — физическая папка в `plugins/`, синхронизация в `plugin.json` и `config.json`. |
| **Изменить проверку или доставку обновлений плагинов** | [/services/updater.js](/services/updater.js), [/extension.js](/extension.js), [/webview/js/modals.js](/webview/js/modals.js) | Функции `checkPluginUpdate`, `checkAllUpdates`, `updatePlugin`. Логика парсинга репозиториев, сравнения semver и гибридной доставки через Git. |
| **Добавить новый бэкенд-метод или IPC команду** | [/extension.js](/extension.js), [/desktop/main.js](/desktop/main.js), [/dsh/host/webview-rpc.js](/dsh/host/webview-rpc.js), [/webview/js/ipc.js](/webview/js/ipc.js) | В `extension.js`, `desktop/main.js` и `dsh/host/webview-rpc.js` добавить `case 'commandName'`. Во фронтенде вызывать `vscode.postMessage({ command: 'commandName', ... })`. |
| **Изменить разметку или добавить новые блоки в UI** | [/webview/index.html](/webview/index.html) | Добавить HTML-элементы. Тексты оборачивать в плейсхолдеры `{{t.keyName}}`. |
| **Изменить оформление, шрифты, отступы или анимации** | [/webview/style.css](/webview/style.css) | Редактировать CSS-переменные или классы компонентов. |
| **Изменить клиентскую логику карточек, рендеринга или вкладок** | [/webview/js/cards.js](/webview/js/cards.js), [/webview/js/activeContext.js](/webview/js/activeContext.js) | Функции `render*Card`, `getStatusPillHtml`, `getScopeBadgeHtml`, `renderCurrentTab`. |
| **Изменить модальные окна (создание, конфликты, апдейты)** | [/webview/js/modals.js](/webview/js/modals.js) | Функции `openCreateModal`, `submitCreate`, `resolveConflict`, `openPluginUpdateModal`. |
| **Изменить общую логику `SKILL.md` меток (`disable-model-invocation` / `user-invocable`) или адаптер профиля DSH** | [/services/shared-core/index.cjs](/services/shared-core/index.cjs), [/services/dshAdapter.js](/services/dshAdapter.js) | `writeSkillMarks`, `inspectSkillText`, `collectDshData`, `writeDshGlobalSwitch`, `writeDshProjectSwitch`, `writeDshMcpMode`. |
| **Изменить левую боковую панель переключения сред (`desktop` / `ide` / `dsh`)** | [/webview/index.html](/webview/index.html), [/webview/style.css](/webview/style.css), [/webview/js/controls.js](/webview/js/controls.js), [/desktop/main.js](/desktop/main.js) | Компонент `#env-sidebar-rail`, функции `switchEnvironmentTarget`, `toggleEnvRailCollapsed`, `renderEnvironmentSidebar`. |
| **Изменить селекторы проектов, воркспейсов, Soft Apply** | [/webview/js/controls.js](/webview/js/controls.js) | Функции селектора проектов Antigravity 2.0, переключения скоупа, `triggerSoftApply`. |
| **Добавить или скорректировать переводы интерфейса** | [/locales/translations.js](/locales/translations.js) | Добавить ключи синхронно в блоки `en` и `ru`. При необходимости обновить `/package.nls.json` и `/package.nls.ru.json`. |
| **Изменить нативный плагин DSH (`SharedMcpPool`, `AgentMcpRouter`, `ChatToolsModal`, тему или RPC-мост)** | [/dsh/host/](/dsh/host/), [/dsh/src/](/dsh/src/), [/dsh/build.mjs](/dsh/build.mjs) | После правок в `dsh/src/*` пересобрать клиент через `node dsh/build.mjs` (или `build-dsh.bat`) и прогнать `npm --prefix dsh test`. |
| **Собрать расширение IDE (.vsix)** | [/package.json](/package.json), [/CHANGELOG.md](/CHANGELOG.md), [/build.bat](/build.bat), [/build-ide.bat](/build-ide.bat) | Поднять версию в `package.json`, выполнить `build-ide.bat` (или `build.bat ide`). Результат в `/dist/`. |
| **Собрать десктопное приложение (.exe / .zip)** | [/desktop/package.json](/desktop/package.json), [/build.bat](/build.bat), [/build-desktop.bat](/build-desktop.bat) | Выполнить `build-desktop.bat` (или `build.bat desktop`). Результат в `/dist/` (`win-unpacked/`, `.zip` для GitHub и Portable `.exe`). |
| **Собрать автономный плагин DSH (.tgz)** | [/dsh/package.json](/dsh/package.json), [/dsh/build.mjs](/dsh/build.mjs), [/build.bat](/build.bat), [/build-dsh.bat](/build-dsh.bat) | Выполнить `build-dsh.bat` (или `build.bat dsh`). Синхронизирует версию, вендорит `/dsh/vendor/`, собирает `client.js` и пакует `/dist/maximxr-dsh-project-sets-<ver>.tgz`. |
| **Собрать все 3 продукта сразу** | [/build.bat](/build.bat), [/build-all.bat](/build-all.bat) | Выполнить `build-all.bat` (или `build.bat all`). Все 3 артефакта (`.vsix`, `.exe`/`.zip` и `.tgz`) соберутся в единый `/dist/`. |

---

## 5. Важные технические ограничения и паттерны

1. **Трёхрежимный детерминированный движок (Multi-Environment Profile: `desktop` vs `ide` vs `dsh`):**
   - Ядро определяет активную среду через `getRuntimeTarget()` / `isIdeRuntime()` / `isDshRuntime()` в [/services/fsUtils.js](/services/fsUtils.js) (`extension.js` фиксирует `'ide'`, а `desktop/main.js` позволяет переключать `'desktop'`, `'ide'` и `'dsh'` из левой боковой панели `#env-sidebar-rail` с сохранением в `antigravity_desktop_config.json`).
   - **Профиль `'dsh'` (DeepSeek Harness):** делегирует сбор и мутации в [/services/dshAdapter.js](/services/dshAdapter.js) (`%DSH_HOME%/profiles/web/project-sets/{sources,global}.json` и `<wsRoot>/.dsh/sets.json`), отображает селектор режимов кэша MCP (`brief` / `lazy` / `eager` + запись в `mcp_config.json`), скрывает неприменимые вкладки (`Воркфлоу`, `Хуки`) и маркирует правила не-`always_on` как пропускаемые в DSH.
   - **Профиль `'desktop'` (Antigravity 2.0 & CLI `agy`):** запись в `~/.gemini/config/config.json` (`"plugins": { "<dirName>": { "enabled": true/false } }`, ключ — строго имя папки плагина) имеет высший приоритет над полем `"disabled"` в `plugin.json` (`config.json` → `plugin.json` → `plugins.json` → `.agents/plugins.json`).
   - **Профиль `'ide'` (расширение `.vsix` внутри Antigravity IDE v1.107):** игнорирует секцию плагинов `config.json` (так как сама IDE её не читает) и вычисляет активность строго по `!plugin.json.disabled` + `plugins.json` + `.agents/plugins.json`, фиксируя флаг `crossHostMismatch` при расхождении с `config.json`. При переключении тумблера стандартного глобального плагина из любой среды `actions.togglePluginGlobal` синхронно обновляет все три хранилища (`plugin.json`, `config.json`, `plugins.json`).
   - Все проверки вложенности путей выполняются исключительно через `isSubpathOf` / `isSameOrSubpathOf` в [/services/fsUtils.js](/services/fsUtils.js) с обязательным разделителем `path.sep` на границе сегмента (исключает ложные срабатывания соседних папок с общим префиксом, таких как `plugins` и `plugins-corp`, или `plugins` и `plugins_storage`).
   - Относительные пути внутри `<wsRoot>/.agents/plugins.json` и `.agents/skills.json` разрешаются относительно корня рабочей области `<wsRoot>` (`getConfigResolutionBaseDir`), а несуществующие пути игнорируются при сопоставлении проектных включений (`isPathInJsonConfigEntries`).
   - Запись в `config.json`, `plugins.json` и `skills.json` выполняется атомарно (`writeFileAtomicSync`), а устаревшие `exclude`-записи несуществующих подпапок автоматически очищаются (`cleanupOrphanedExcludesInJsonConfig`).
2. **Встроенные системные компоненты и инспектор контекста по среде (Host-Specific Built-in & Live Context Audit):**
   - `getBuiltinPath(target)` в [/services/fsUtils.js](/services/fsUtils.js) выбирает каталог встроенных ресурсов активной среды: `~/.gemini/antigravity-ide/builtin` в режиме `'ide'` и `~/.gemini/antigravity/builtin` в режиме `'desktop'`. При этом `getBuiltinPaths()` защищает **оба** каталога от удаления, перемещения и модификации на диске (`isProtected: true`, Read-Only).
   - **Встроенные плагины (`scanBuiltinPlugins` в [/services/scanners.js](/services/scanners.js), например `Swarm` в `builtin/plugins/swarm`)**: автоматически обнаруживаются вместе с вложенными UI/фоновыми панелями `sidecars/<id>/sidecar.json` (`readPluginInfo` в [/services/fsUtils.js](/services/fsUtils.js) и сверка `components.sidecars` в [/services/engineOracle.js](/services/engineOracle.js)). В режиме Antigravity 2.0 (`'desktop'`) встроенные плагины глобально включаются и отключаются строго через `~/.gemini/config/config.json` (`plugins.<dirName>.enabled = true/false` в `actions.togglePluginGlobal`) без записи в `builtin/.../plugin.json` и без `exclude` в `plugins.json`, а кнопки удаления, перемещения, проектного переопределения и инлайн-редактирования метаданных в UI скрыты и заблокированы на бэкенде.
   - `readSkillInfo` учитывает фронтматтер `disable-model-invocation: true` (навыки только для ручного вызова в Antigravity 2.0), а `scanAllRules` помечает пустые 0-байтовые системные файлы (`isEmpty: true`, `isEnabled: false`), не попадающие в `<user_rules>`.
   - Инспектор контекста (`scanIdeLiveContext` в [/services/scanners.js](/services/scanners.js), модальное окно в [/webview/js/modals.js](/webview/js/modals.js)) адаптируется под хост: в `'ide'` читает `antigravity-ide/brain` и `antigravity-ide/conversations/*.db`, а в `'desktop'` — `antigravity/brain/<id>/.../transcript.jsonl` + `agy plugin list --json`, выводя предупреждения о битых путях, осиротевших `exclude` и расхождениях `IDE ↔ 2.0`.
3. **Защищенные глобальные правила:**
   - Глобальные правила ограничены двумя системными файлами: `~/.gemini/GEMINI.md` и `~/.gemini/AGENTS.md`.
   - Их запрещено удалять или перемещать (`isProtected: true`). Создание новых глобальных правил заблокировано на уровне бэкенда и валидации UI (правила создаются в рабочих проектах или плагинах).
4. **Хуки (Hooks):**
   - Файлы `hooks.json` поддерживаются в Global (`~/.gemini/config/hooks.json`), Builtin, Workspace (`.agents/hooks.json`) и Plugin (`plugins/<name>/hooks.json`).
   - Переключение статуса активности хука производится прямой записью поля `"enabled": true/false` в соответствующем `hooks.json`.
5. **Модульность архитектуры:**
   - Фронтенд изолирован в каталоге `/webview/`.
   - Бэкенд разделён на чистые модули в `/services/` (`fsUtils.js`, `scanners.js`, `actions.js`). Файл `extension.js` выступает компактным оркестратором.
6. **Иерархия отображения и нумерация элементов (4-Tier Order, Numbering & Grouping Toggle):**
   - Во всех вкладках списков ресурсы строго разделяются по 4 уровням с приоритетом локального контекста:
     1. `Локальные (Workspace)` — ресурсы текущих рабочих проектов (`.agents/`) на самом верху (#1, #2...)
     2. `Глобальные` (Global) — общие конфигурации пользователя (`~/.gemini/`)
     3. `Встроенные` (Built-in) — системные компоненты IDE Antigravity
     4. `Из плагинов` (From Plugins) — ресурсы, упакованные в плагины
   - Карточки снабжаются непрерывными номерами `#1`, `#2`, `#3`... и цветными бейджами скоупа (`.res-local`, `.res-global`, `.res-builtin`, `.res-plugin`).
   - Кнопка на тулбаре позволяет включать/выключать визуальную группировку разделителями (`.group-header`). **По умолчанию группировка выключена**, обеспечивая компактный монолитный список без лишнего скролла.
7. **Вкладка «Активное» (Active Context Dashboard):**
   - Стартовая вкладка интерфейса, служащая пультом управления текущим контекстом ИИ.
   - Выводит только реально действующие компоненты:
     1. Единый 6-колоночный дашборд статистики с цветными карточками (`#stats-block`). Дублирующая нижняя текстовая полоса `.active-context-stats-bar` удалена во избежание визуального повторения.
     2. 6 сворачиваемых категорий со стандартными карточками: Действующие плагины, Действующие правила, Действующие навыки, Действующие воркфлоу, Действующие MCP серверы, Действующие хуки.
   - Все категории (включая активные плагины) имеют единый дизайн карточек с тумблерами переключения, переходами в детали, открытием папок и бейджами.
   - Внутри категорий ресурсы упорядочены логически с приоритетом проекта (`Local -> Global -> Builtin -> Plugins`), а каждый блок можно свернуть кликом по заголовку.
8. **Управление MCP серверами, хуками и ресурсами плагинов (Unified Status Indicator & 3-Tier Controls):**
   - Для всех карточек ресурсов (плагины, правила, навыки, воркфлоу, MCP, хуки) выводится единый стандартизированный индикатор статуса (`.card-status-pill`):
     - **Расположение**: вынесен в отдельную строку подзаголовка (`.card-status-subrow`) строго под названием ресурса. Это гарантирует отсутствие любых визуальных сдвигов и прыжков независимо от количества тегов в подвале карточки.
     - **Зеленая светящаяся точка (`#34d399`)**: активный ресурс (включен глобально, принудительно в проекте, встроенный системный или из включенного плагина).
     - **Красная светящаяся точка (`#ef4444`)**: отключенный ресурс (выключен в exclude, тумблером, отключен в проекте или отключен родительский плагин).
     - **Стандартизированный текст**: `Включен`, `Отключен`, `Вкл (проект)`, `Выкл (проект)`, `Встроенный`, `Вкл (плагин)`, `Выкл (плагин)`.
     - **Интерактивный знак вопроса `(?)`**: при наведении всплывает подсказка, объясняющая причину статуса («Плагин работает, так как включен по умолчанию», «Плагин работает в этом проекте, так как принудительно включен на уровне проекта», «Плагин отключен для этого проекта (хотя глобально включен)», «Правило активно для всех проектов (глобальное)» и др.).
    - **3-уровневый блок кнопок «сэндвич» (`.card-right-group`)**:
     - **Уровень 1 (Верх, `.card-actions-top`)**: 2 безопасные кнопки просмотра (`[📄 В редактор]`, `[📁 В проводник]` или `[↗ Детали плагина]`).
     - **Уровень 2 (Центр, `.card-actions-middle`)**: широкий зеленый тумблер переключения активности (либо бейдж `Protected` / `Built-in` / `Workspace` / `Plugin`). Физически разделяет верхние и нижние кнопки, исключая случайный промах по деструктивным действиям. Строка 2 свободна от лишних чипов (версия и автор вынесены в подвал `.resource-tags`), что исключает скученность и визуальный шум.
     - **Уровень 3 (Низ, `.card-actions-bottom`)**: 2 кнопки мутаций (`[→ Переместить]`, `[🗑 Удалить]`).
   - Все 6 типов карточек унифицированы по разметке подвала (`.card-footer-tags` -> `.resource-tags`), изолированного от индикатора статуса.
   - Точное сопоставление паттернов (`isPatternMatch`) и сканирование исключенных ресурсов предотвращают скрытие или ложную деактивацию похожих названий (`test_skill` vs `test_skill2`).
   - Парсер frontmatter поддерживает многострочные скаляры YAML (`>-`, `>+`, `|-`, `|+`), гарантируя корректное отображение описаний навыков.
   - Глобальные и проектные MCP снабжены тумблером, пишущим `"disabled": true` в `mcp_config.json`.
   - Для хуков тумблер синхронизирован с полем `"enabled": true/false` в `hooks.json`.
   - Разблокирована кнопка перемещения (`→`) для вложенных ресурсов плагинов: их можно переносить между различными плагинами, в глобальные папки или в рабочие проекты.
   - Бейдж плагина (`Плагин: <имя> ↗`) и кнопка в действиях карточки позволяют в 1 клик перейти к управлению плагином с сохранением истории навигации.
   - Кнопка «Открыть в редакторе» (`openFileInEditor`) открывает файл напрямую в VS Code (в соседней колонке `Beside`), автоматически находя `SKILL.md` или `plugin.json` для папок навыков и плагинов.
9. **Комплексное обнаружение правил и ресурсов Antigravity (Customization Directories & Hierarchical Discovery Engine):**
   - **4 варианта каталогов проекта**: согласно официальному руководству Antigravity (`agy-customizations`), проектными каталогами кастомизации признаются `.agents/`, `.agent/`, `_agents/`, `_agent/`. Сканеры ядра (`scanners.js` и `fsUtils.js`) автоматически обходят все 4 каталога для правил (`rules/`), навыков (`skills/`), сценариев (`workflows/`), MCP (`mcp_config.json`) и хуков (`hooks.json`).
   - **Строго 2 имени корневых правил (`AGENTS.md` и `GEMINI.md`)**: согласно нативному поведению Antigravity IDE, файлы вроде `AGENT.md` или `AGENT_RULES.md` движком редактора игнорируются. Корневыми правилами признаются исключительно `AGENTS.md` и `GEMINI.md`.
   - **Рекурсивное сканирование правил**: правила в `<folder>/rules/` и `plugins/<name>/rules/` сканируются рекурсивно (`rules/**/*.md`), поддерживая структурирование по подпапкам.
   - **Правила внутри плагинов и двухконтурная сверка с ядром (`engineOracle.js`)**:
     - Согласно спецификации Antigravity (`agy-customizations`) и поведению `GetAllPlugins` Language Server, плагин экспортирует в контекст только правила из подпапки `rules/` (`plugins/<name>/rules/*.md`). Корневые `AGENTS.md` и `GEMINI.md` в папке самого плагина являются локальными инструкциями репозитория плагина и не агрегируются в `plugin.rules` (они подхватываются только как `isWorkspace: true`, если сам каталог плагина открыт как текущий Workspace).
     - Хелпер `inspectRuleFile` в [/services/fsUtils.js](/services/fsUtils.js) разворачивает инклюды `@[label](path)`, вычисляет обрезку по лимиту ядра `24 000` байт на файл (`isTruncated: true`, также применяется к телу `SKILL.md`), проверяет обязательный `trigger` (`always_on`, `model_decision`, `glob`, `manual`) для модульных правил в `rules/`, контролирует глубину сканирования `1 уровень` (`nested_depth`) и поддерживает манифесты `rules.json`, глобальные модульные правила `~/.gemini/config/rules/*.md`, обход вверх до `.git` и расчёт общего бюджета правил `20 000` токенов.
     - Фоновый сервис [/services/engineOracle.js](/services/engineOracle.js) неблокирующе опрашивает официальный бинарник `agy` (`agy plugin list --json` и `agy plugin validate <dir> --json` с кэшированием по `mtime`). При любом расхождении состояния переключателя или числа распознанных компонентов между нашим сканером и загрузчиком `agy` на карточке и в окне «Контекст ИИ» зажигается предупреждение `⚡ Расхождение с ядром` (`engineMismatch: true`), позволяющее мгновенно отследить изменения в будущих версиях сканеров Antigravity.
   - **Авто-восстановление контекста в Desktop**: десктопное приложение при запуске автоматически определяет активный проект Antigravity 2.0 (из `app_storage.json`), сохраненный выбор из конфигурации или аргумент командной строки (CLI `agy-desktop <folder>`), не оставляя пользователя с пустым списком.
10. **Детали плагина (Plugin Details View & Hero Card):**
   - Липкая шапка `.detail-header` максимально разгружена: содержит только навигацию `[← На главную]` и `[↻ Обновить]`.
   - В теле окна представлена главная карточка плагина (**Plugin Hero Card**, `.plugin-hero-card`):
      - Включает крупную заметную кнопку `[📁 Открыть папку]` (прямой переход внутрь целевой папки в Проводнике Windows через `vscode.env.openExternal` с fallback на прямой вызов проводника ОС), кнопку манифеста `[📄 plugin.json]`, кнопку переноса `[→]` и удаления `[🗑]`.
     - Интерактивная строка пути (`.plugin-hero-path-strip`) с кликом для открытия в Проводнике и кнопкой копирования пути в буфер обмена.
     - Имя плагина (редактируемое), ID с копированием, чипы версии, автора, скоупа и статуса.
     - Независимый глобальный тумблер и 3-позиционный контрол переопределения для проекта (`[ По умолч. | ✓ Вкл | ✕ Выкл ]`).
     - Редактируемый блок описания плагина.
   - Внутри карточки деталей динамически отображаются все 6 категорий вложенных ресурсов: Навыки (`Skills`), Правила (`Rules`), Воркфлоу (`Workflows`), MCP Серверы (`MCP`), Хуки (`Hooks`) и UI/фоновые панели (`Sidecars`).
   - Карточки навыков внутри деталей плагина стандартизированы под единую сетку действий 2x2 (`.card-actions-grid`).
   - Если плагин не содержит ресурсов, выводится адаптивное уведомление `noPluginResources`.
   - Отказоустойчивость Webview: все функции действий объявлены как top-level `function` и продублированы на `window`, переменные состояния вынесены наверх скрипта во избежание TDZ, а `window.onerror` автоматически передает ошибки рендеринга в бэкенд-лог расширения `plugin_manager_debug.log`.
10. **Кнопка «Обновить / Перепарсить» (Refresh Engine):**
    - Добавлена на тулбар основного окна, в шапку деталей плагина (`.detail-header`) и в заголовок панели VS Code (`sidebar view title`, команда `antigravity-plugin-manager.refresh`).
    - При нажатии запускает CSS-анимацию вращения иконки (`.refresh-spin-icon.rotating`) и отправляет команду `refresh` в бэкенд расширения.
    - Бэкенд расширения выполняет полный повторный сбор данных (`collectAllData`) и обновляет Webview, статус-бар и все списки без необходимости перезагрузки IDE (`Developer: Reload Window`).
11. **Подключение внешних репозиториев и панель хранилищ (Custom Repositories & Scoped Storage Bar):**
    - Сканирование внешних папок плагинов из `~/.gemini/config/plugins.json` и `<wsRoot>/.agents/plugins.json`.
    - Сканирование внешних каталогов навыков из `~/.gemini/config/skills.json` (например, `E:/AI/skills-global`) и `<wsRoot>/.agents/skills.json`.
    - Верхняя панель «Хранилища и конфигурации» (двухуровневая компоновка по скоупам):
      - **Блок Global (`~/.gemini`)**:
        - В шапке блока — явные кнопки подключения глобальных репозиториев: `+ 🔌 Папка плагинов` и `+ ⚡ Папка навыков` (целевой скоуп определяется заранее кликом, без лишних модальных вопросов).
        - Строка «Конфиги (JSON)»: кнопки быстрого открытия `config.json`, `plugins.json`, `skills.json`.
        - Строка «Папки»: кнопки прямого открытия физических папок `~/.gemini/config/plugins` и `~/.gemini/config/skills`.
        - Секция «Подключенные папки» глобального уровня: выводит чипсы только глобально подключенных репозиториев (`scope: 'global'`).
      - **Блок Workspace (`.agents`)**:
        - Отображается при наличии открытой рабочей области.
        - В шапке блока — селектор проекта (для Multi-Root) или название открытого проекта, а также явные кнопки подключения: `+ 🔌 В проект: Плагины` и `+ ⚡ В проект: Навыки`.
        - Строка «Конфиги (JSON)»: кнопки открытия `<wsRoot>/.agents/plugins.json` и `<wsRoot>/.agents/skills.json` (с автоматической инициализацией шаблона при отсутствии файла).
        - Строка «Папки»: кнопка открытия папки `<wsRoot>/.agents` в Проводнике Windows.
        - Секция «Подключенные папки» рабочего проекта: выводит чипсы репозиториев, подключенных непосредственно к выбранному рабочему проекту (`scope: 'workspace'`).
      - **Формат чипсов подключенных хранилищ**:
        - Компактные и информативные чипсы с цветным бейджем (`🌐 Global` / `📁 <Project>`), иконкой типа (`🔌` или `⚡`), жирным именем папки и путем.
        - Клик по чипу открывает директорию в Проводнике Windows (`revealOrOpenFolder`).
        - Кнопка `×` вызывает безопасный диалог отсоединения папки.
      - Поддержка Multi-Root Workspaces: при открытии нескольких папок в рабочей области IDE селектор проекта встроен прямо в шапку блока Workspace с подсказкой о приоритете первой папки в Antigravity IDE. При переключении проекта список подключенных папок проекта автоматически обновляется.
12. **Переопределения для проектов и декларативное отключение навыков (Project Overrides):**
    - Плагины: поддержка включения глобально отключенного плагина специально для открытого проекта через `<wsRoot>/.agents/plugins.json` (`entries: [{ path: "..." }]`), либо исключение через `exclude: ["<name>"]`.
    - Навыки: переключение активности без переименования файлов `SKILL.md` — через список `exclude` в `skills.json` (глобально или локально в проекте). Точечное подключение отдельного навыка к 1–2 проектам через `entries` в `.agents/skills.json`.
    - Сквозная дедупликация: подключение глобального плагина/навыка в проектные манифесты не дублирует карточку, а выставляет статус переопределения проекта.
    - Независимый 3-позиционный сегментированный контрол: `[ Проект: | По умолч. | ✓ Вкл | ✕ Выкл | ]`:
      - `По умолч.` — сброс переопределения, наследование статуса по умолчанию (глобального).
      - `✓ Вкл` — принудительно включить в текущем проекте (изумрудный индикатор).
      - `✕ Выкл` — принудительно выключить в текущем проекте (рубиновый индикатор).
    - Изоляция глобального тумблера: верхний переключатель активности строго привязан к `isGloballyEnabled` (записан в `plugin.json` и `config.json`) и не меняет своего положения при включении/выключении переопределения для проекта.
    - Компоновка подвала без сдвигов (Zero-Shift Layout): подвал карточки плагинов и навыков разделен на две независимые фиксированные строки (`.card-footer-tags`): строка статических метатегов (`.resource-tags`) и выделенная строка контрола проекта (`.card-project-override-row`). Положение элементов строго зафиксировано, что полностью исключает прыжки высоты карточек и смещение кнопок под курсором при кликах.
    - Очистка метаданных: парсер frontmatter автоматически обходит HTML-директивы линтера в начале файлов (`<!-- disableFinding(...) -->`) и очищает описания от комментариев.
13. **Физическое перемещение ресурсов (Physical Move Engine & Cross-Repository Support):**
    - Кнопка перемещения `→` выполняет реальный физический перенос (`safeMoveDir` с поддержкой кросс-дискового `EXDEV`) между всеми доступными местами хранения:
      1. Стандартные глобальные каталоги (`~/.gemini/config/plugins`, `skills`, `workflows`).
      2. Все подключенные внешние репозитории из `plugins.json` и `skills.json` (например, `E:\AI\plugins`, `E:\AI\skills-global`).
      3. Рабочие области открытых проектов (`<wsRoot>/.agents/plugins`, `skills`, `workflows`, `rules`).
      4. Внутрь других плагинов (`<plugin>/skills/`, `<plugin>/rules/`) для навыков и правил.
    - В обработчике `requestMove` вычисляется точный родительский каталог ресурса, текущее местоположение исключается из вариантов выбора, а стандартный глобальный каталог всегда предлагается, если ресурс находится во внешнем репозитории или проекте. При обычном переключении активности перемещение файлов не происходит.
14. **Стандартизация кнопок действий в карточках (Card Action Grid Standard):**
    - Правый блок действий (`.card-right-group`) на всех карточках стандартизирован по ширине в 48px:
      - **Верхний слот (`.card-actions-top`)**: тумблер переключения активности с фиксированной высотой 20px (или компактный бейдж статуса: Встроенный, Проектный, Глобальный).
      - **Нижний слот (`.card-actions-grid`)**: строгая сетка 2x2 кнопки (22x22px):
        - Ряд 1 (Инспекция): `[Открыть в редакторе 📄]` + `[Открыть папку 📁]` (или переход `[К плагину ↗]`).
        - Ряд 2 (Мутация): `[Переместить →]` + `[Удалить 🗑]`.
    - Все кнопки имеют постоянные размеры, корректные всплывающие подсказки и явную видимость (убран `opacity: 0`).
15. **Закрепленная навигационная панель с нулевым сдвигом (Zero-Shift Sticky Navigation Header & Cross-View Tab Bar):**
    - Единый контейнер навигации (`.sticky-nav-header`) размещен физически самым первым элементом в `.container` и постоянно закреплен в верхней части окна (`position: sticky; top: 0; z-index: 150;`) с отрицательным отступом `margin: -16px -16px 0 -16px;` и `padding: 10px 16px;`, устраняющим любые микродвижения и зазоры при `scrollY === 0`:
      - **Ряд 1 (Вкладки и язык, `.tabs-row`)**: вкладки категорий (`⚡ Активное`, `Правила`, `Навыки`, `Плагины`, `Воркфлоу`, `MCP`, `Хуки`) слева и компактный селектор языка (`#lang-select`) справа.
      - **Ряд 2 (Унифицированная панель управления, `.nav-controls-row`)**:
        - Слева (`.nav-controls-left`): кнопка возврата `[← Назад]` (`#nav-btn-back`, активна только в деталях плагина) и заголовок раздела (`#list-section-title`: имя текущей вкладки либо `Детали плагина: <имя>`).
        - Справа (`.list-section-controls`): унифицированные кнопки действий `[В 1 колонку]`, `[Подробно]`, `[Группировка]` (скрыта в деталях), `[↻ Обновить]` и `[+ Создать]` (в деталях открывает создание навыка в плагине).
      - **Ряд 3 (Единая строка поиска, `.nav-search-row`)**: поисковая строка `#search-input` имеет постоянную высоту в обоих режимах; в основном окне фильтрует карточки текущей вкладки, а внутри деталей плагина динамически фильтрует навыки, правила, воркфлоу, MCP и хуки выбранного плагина.
      - Идентичная 3-рядная структура в обоих представлениях (Main View и Plugin Details) гарантирует абсолютный нулевой сдвиг (Zero Layout Shift): панель навигации не сдвигается ни на один пиксель по вертикали при переходах между разделами и деталями.
      - Блок «Хранилища и конфигурации» (`#main-view-top`) размещен под панелью навигации и отображается строго на стартовой вкладке «Активное» (`currentTab === 'active' && !activePluginId`), снабжен кнопкой быстрого сворачивания со стрелкой-шевроном (`#config-repos-chevron`), что позволяет свернуть панель и сразу видеть активные плагины без прокрутки.
16. **Детали плагина и устранение дублирования имени (Plugin Hero Card & Single Title Standard):**
    - В карточке плагина (**Plugin Hero Card**, `.plugin-hero-card`) название плагина выводится строго один раз:
      - Если имя отображения совпадает с идентификатором (`displayName === id`), дублирующий бейдж идентификатора (`#hero-id-badge`) автоматически скрывается.
      - Кнопка копирования идентификатора (`#hero-copy-title-btn`) размещена непосредственно в строке заголовка рядом с именем и кнопкой редактирования, появляясь при наведении (`:hover`) с плавной анимацией и обратной связью (зеленая галочка).
      - Если `displayName` отличается от машинного `id`, идентификатор выводится в отдельном компактном чипе `id: <rawId>` со своей кнопкой копирования.
17. **Синхронизация сканера Antigravity IDE (IDE Scanner Flush & Watcher Sync Engine):**
    - Фоновый сканер Antigravity Language Server (`language_server_windows_x64.exe`) отслеживает изменения в файловой системе через watcher (`ReadDirectoryChangesW`/chokidar).
    - При перемещении целых каталогов (особенно между дисками) возникает шторм файловых событий, запускающий внутренний таймер дебаунса (debounce) на 5–10 секунд, из-за чего текущее окно IDE может на несколько секунд «терять» или задерживать распознавание перемещенного компонента.
    - Для форсирования синхронизации бэкенд расширения внедрил механизм `triggerIdeScannerFlush()`:
      - `touchAntigravityConfigs()` обновляет `mtime`/`atime` у корневых файлов манифестов (`~/.gemini/config/config.json`, `~/.gemini/config/plugins.json`, `~/.gemini/config/skills.json` и проектных `.agents/*.json`), генерируя точечный чистый сигнал изменения конфига без задержек.
      - Механизм срабатывает автоматически при любых мутациях (переключение тумблеров, перенос папок, создание, удаление, подключение репозиториев) и при нажатии кнопки `[↻ Обновить]` (Refresh).
18. **Мягкое применение конфигурации и перезапуск Language Server без закрытия чата (Soft Apply Engine):**
    - В отличие от жесткой перезагрузки окна (`workbench.action.reloadWindow`), вызывающей сброс фокуса веб-интерфейса, внедрена функция «Мягкого применения» на базе внутренней команды IDE `antigravity.restartLanguageServer`.
    - Языковой сервер Antigravity (`language_server_windows_x64.exe`) является отдельным фоновым Go-процессом, общающимся с интерфейсом по gRPC/HTTP (`localhost:58489`).
    - Команда `antigravity.restartLanguageServer` перезапускает исключительно фоновый сервер за ~1.5 секунды.
    - **Окно IDE и открытый чат с ИИ не закрываются, не сбрасываются и не теряют фокус**.
    - При холодном рестарте сервер считывает обновленные конфигурации на полной скорости процессора, минуя 2-минутный щадящий фоновый режим ожидания на тяжелых плагинах.
    - Кнопка `[⚡ Мягко применить]` интегрирована в бейдж синхронизации и тулбар, а также зарегистрирована как команда `antigravity-plugin-manager.softApply`.
19. **Инспектор реального контекста ИИ (Live Context Inspector):**
    - Для 100% прозрачности расширение инспектирует активную базу данных диалогов IDE `~/.gemini/antigravity-ide/conversations/*.db` (таблица `gen_metadata`), где побайтово зафиксирован системный промпт текущей сессии ИИ.
    - Функция `scanIdeLiveContext()` (`services/scanners.js`) считывает метаданные последнего запроса к нейросети, извлекая фактически переданные плагины и количество доступных навыков.
    - Модальное окно «Контекст ИИ (Live)» (`#live-context-modal`) открывается по клику на иконку глаза `👁` на бейдже синхронизации, наглядно отображая:
      - Идентификатор текущего диалога и время последнего запроса;
      - Общее число навыков в активном промпте;
      - Статус каждого включенного плагина: `✓ В контексте` (уже в системном промпте) или `⏳ Индексируется...` (в процессе обработки сканером).
20. **Динамический бейдж синхронизации с таймером обратного отсчета (Dynamic Indexing ETA):**
    - Расчет точного расчетного времени индексации на основе количества навыков в переключаемых плагинах: `Math.max(3000, 2000 + skillsCount * 3000)ms`.
    - Посекундный таймер в шапке окна (`#sync-status-badge`) информирует пользователя о прогрессе (`~2м 08с (42 навыка)` vs `~4с`).
    - По завершении таймер плавно сменяется на зеленый бейдж `✓ IDE синхронизирована` и угасает через 3 секунды.
21. **Неблокирующее переключение и автовосстановление интерфейса (Non-blocking Toggles & Auto-Recovery Engine):**
    - Переключение тумблеров активности плагинов, навыков и других ресурсов полностью неблокирующее (`trackItemLoading`): глобальное отключение чекбоксов (`cb.disabled = true`) полностью исключено.
    - Пользователь может быстро и непрерывно переключать несколько ресурсов подряд без задержек.
    - Каждый переключаемый элемент снабжен независимым таймером автовосстановления на 2.5 секунды: в случае задержки ответа бэкенда или перезапуска Language Server спиннер автоматически исчезает, а тумблер возвращается в интерактивное состояние.
    - Кнопки действий карточек (открытие папок, переход в редактор, перенос, удаление) никогда не блокируются и работают мгновенно.
    - Для плагинов из `plugins.json` статус активности синхронизируется в `config.json` по обоим ключам: физическому имени папки (`Google.securecoder.securecoder`) и внутреннему имени манифеста (`securecoder`).
22. **Выделенная строка статуса синхронизации и адаптивная шапка (Dedicated Sync Strip & Layout Collision Protection):**
    - Индикатор синхронизации `#sync-status-badge` вынесен в отдельный верхний контейнер `.sync-status-strip` (`#sync-status-strip`), расположенный между вкладками навигации и тулбаром действий.
    - Это гарантирует, что таймер обратного отсчета, кнопка `[⚡ Мягко применить]` и инспектор `👁` никогда не перекрывают и не смещают кнопки управления (`[ 1 Column ]`, `[ ≡ Подробно ]`, `[ ⊞ Группировка ]`, `[ ⚡ ]`, `[ ↻ ]`, `[ + Создать ]`), независимо от ширины боковой панели.
    - Тулбар `.nav-controls-row` оснащен свойством `flex-wrap: wrap;` и адаптивными медиа-правилами (`max-width: 600px`).
23. **Автоматическое сохранение дефолтных плагинов при внешних репозиториях (Default Plugins Preservation Engine):**
    - Внутренний сканер Antigravity IDE при наличии записей в `~/.gemini/config/plugins.json` сканирует исключительно пути из `plugins.json.entries` и полностью отключает неявное сканирование дефолтной директории `~/.gemini/config/plugins/`.
    - Функция `ensureDefaultPluginsFolderInGlobalConfig()` (`services/fsUtils.js`) автоматически гарантирует, что дефолтная папка `~/.gemini/config/plugins` всегда включена в `entries` при наличии внешних репозиториев (`E:/AI/plugins`).
    - Это предотвращает затенение стандартных плагинов (`science`, `google-antigravity-sdk` и др.) и гарантирует их постоянную и одновременную видимость вместе с внешними плагинами.
    - В строке подключенных хранилищ (`getConnectedFolders()`) дефолтная папка скрыта, чтобы исключить её случайное удаление пользователем.
24. **Тройная синхронизация отключения плагинов (Triple-Layer Plugin Exclusion Engine):**
    - При отключении плагина глобально синхронизация состояния выполняется сразу на 3 системных уровнях:
      1. Манифест плагина: поле `"disabled": true` в `plugin.json` (контролирует статус в окне настроек IDE).
      2. Конфигурация приложения: запись `"enabled": false` по всем псевдонимам в `~/.gemini/config/config.json` (десктоп Antigravity 2.0 и CLI).
      3. Системный список исключений: запись идентификаторов плагина в массив `"exclude"` в `~/.gemini/config/plugins.json` (Antigravity Customization System).
    - При включении плагина статус удаляется из `"exclude"` в `plugins.json`, удаляется или сбрасывается `"disabled"` в `plugin.json`, а в `config.json` фиксируется `"enabled": true`.
    - Это исключает любые коллизии при обработке внешних директорий и гарантирует, что Language Server опускает отключенные плагины на самом раннем этапе.
25. **Соседняя вкладка редактора, эмодзи статус-бар и чистый дизайн карточек (Editor Tab Adjacent Opening, Pure Emoji Status Bar & Clean Header Design):**
    - **Открытие файлов в соседней вкладке (`editorOpenColumn`)**:
      - По умолчанию файлы открываются в активной группе вкладок редактора (`activePanel.viewColumn` / `vscode.ViewColumn.Active`) обычной соседней вкладкой рядом с панелью менеджера плагинов, без нежелательного деления экрана пополам на две колонки (`ViewColumn.Beside`).
      - Поведение настраивается через параметр `antigravity-plugin-manager.editorOpenColumn` (`"active"` по умолчанию, `"beside"` для режима разделенного экрана).
    - **Унификация кнопок карточек и чистый заголовок плагинов**:
      - В карточках плагинов верхние кнопки приведены к единому стандарту со скилами: `[📄 Open plugin.json]` и `[📁 Open Folder]`.
      - Лишняя иконка перехода `[↗]` удалена из строки заголовка карточки во избежание визуальной скученности: клик по самому названию плагина надежно открывает детали плагина.
      - Кнопка быстрого копирования имени плагина аккуратно появляется при наведении курсора (`[#номер] [Название] [📋 Копировать]`).
      - В карточках правил добавлена кнопка копирования контекстного тега `@имяфайла` (`@ruleTag`) прямо в заголовок карточки и в деталях плагина для быстрой вставки правил в окно Antigravity Chat.
    - **Мультиресурсный статус-бар без аббревиатур и настраиваемые наборы иконок (`statusBar.iconSet`)**:
      - По умолчанию нижняя строка состояния IDE выводит высококонтрастные и интуитивные символы: нативная векторная иконка расширений VS Code `$(extensions)` для плагинов, блокнот `📓` для навыков и свиток `📜` для правил (`$(extensions) 1/7 | 📓 12/57 | 📜 3/5`).
      - Параметр `antigravity-plugin-manager.statusBar.iconSet` позволяет переключать наборы иконок:
        1. `extensions_book` (по умолчанию): `$(extensions)` Плагины | `📓` Навыки | `📜` Правила;
        2. `codicons`: все нативные монохромные иконки темы VS Code `$(extensions)` | `$(book)` | `$(law)`;
        3. `plug_book`: классическая розетка `🔌` | `📓` | `📜`;
        4. `puzzle_lightbulb`: пазл `🧩` | `💡` | `📜`.
      - Управление отображением и форматом через настройки `antigravity-plugin-manager.statusBar.showSkills`, `showRules` и `format` (`icons`: только иконки, `detailed`: полные слова `Plugins: 1/7 | Skills: 12/57 | Rules: 3/5`, `compact`: только цифры `1/7 | 12/57 | 3/5`).
      - Интерактивный тултип с поддержкой нативных иконок (`supportThemeIcons: true`) выводит структурированный список всех активных плагинов, навыков, правил и команду быстрого открытия менеджера.
26. **Движок проверки и доставки обновлений плагинов (Plugin Update Engine & Hybrid Git Delivery):**
    - **Раздельный цикл проверки и обновления**:
      - Проверка наличия новых версий и их установка разнесены на независимые контролируемые шаги.
      - Тулбар основного окна оснащен кнопкой «Проверить обновления» с анимированной иконкой вращения и динамическим счетчиком-бейджем найденных обновлений (`#update-count-badge`).
    - **Информативные баннеры и модальное окно обновления**:
      - На карточках плагинов и в главном блоке деталей плагина (Hero Card) автоматически появляется баннер обновления с номером новой версии (`v1.0.1`), ссылкой на чейнджлог и кнопкой быстрого обновления `[⚡ Обновить]`.
      - При нажатии открывается диалоговое окно обновления (`#plugin-update-modal`) с версионным диффом (`v1.0.0 ➔ v1.0.1`), ссылкой на репозиторий, индикатором метода доставки и live-терминалом хода обновления.
    - **Гибридный механизм доставки обновлений через Git (`services/updater.js`)**:
      - Если каталог плагина уже содержит `.git`, доставка выполняется нативным `git pull`.
      - Если плагин был установлен архивом без истории контроля версий, движок производит клонирование `git clone --depth 1` во временный каталог, аккуратно переносит новые файлы и директорию `.git` в рабочий каталог плагина (что автоматически преобразует все будущие обновления этого плагина в нативный `git pull`).
      - **Сохранение локального состояния**: перед заменой файлов локальное состояние поля `"disabled"` в `plugin.json` сохраняется и восстанавливается после завершения операции, гарантируя сохранение отключенного статуса плагина.
    - **Проверка без авторизации и лимитов API**:
      - Проверка версий выполняется прямым скачиванием `plugin.json` по адресу `https://raw.githubusercontent.com/{owner}/{repo}/HEAD/plugin.json`. Это исключает использование жестких часовых лимитов GitHub REST API (60 req/h) и не требует указания токенов.
    - **Настройка периодичности автоматической проверки**:
      - Параметр конфигурации `antigravity-plugin-manager.updates.autoCheck` поддерживает режимы: `"startup"`, `"hourly"`, `"daily"` (по умолчанию), `"weekly"` и `"never"`. Фоновый таймер проверяет обновления по заданному расписанию.
27. **Централизованный доступ к рабочим пространствам (`getWorkspaceRoots`):**
    - Для предотвращения ошибок области видимости (`workspaceRoots is not defined`) при выполнении операций обновления, ручных проверок и сканирования реализован централизованный хелпер `getWorkspaceRoots()` в `extension.js`.
    - Гарантирует надежное извлечение путей открытых рабочих пространств при вызовах фоновых таймеров, пользовательских команд и IPC-сообщений из Webview.
28. **Исправление liveContext и централизованная синхронизация статус-бара:**
    - Устранена фатальная ошибка `ReferenceError: liveContext is not defined` в функции `collectAllData(context)` в `extension.js`, восстановив стабильную передачу данных в Webview при запуске расширения.
    - Функция `scanIdeLiveContext()` (`services/scanners.js`) усилена: дескрипторы файлов освобождаются в блоке `finally` (предотвращая блокировку SQLite файлов чатов в Windows), внедрен 2-секундный троттлинг-кэш и безопасный fallback.
    - Подсчет компонентов в `updateStatusBarItem()` переведен на `collectAllData(context)` с поддержкой `precomputedData`, исключая повторные тройные сканирования файловой системы при каждом обновлении UI.
    - Формат статус-бара приведен к requested виду: `$(extensions) 1/7 | 📓 12/57 | 📜 3/5` с иконкой блокнота `📓` для навыков, набором `extensions_book` по умолчанию, русской локализацией Markdown-тултипа и устранением дубликатов в списке правил.
    - Устранена передача строки вместо массива `workspaceRoots` в обработчиках `moveMcp` и `moveHook`, с добавлением защитной проверки `Array.isArray(workspaceRoots)` в `attachPluginActivationState`.
29. **Очистка дашборда от дублирующей текстовой полосы статистики:**
    - Из вкладки «Активное» (`renderActiveContextView` в `webview/main.js`) удалена нижняя полоса `.active-context-stats-bar`, дублировавшая те же самые показатели текстом в одну строку.
    - В качестве единственного источника агрегированных данных оставлен крупный 6-колоночный блок карточек (`#stats-block`), освободив полезное вертикальное пространство для списков действующих ресурсов.
30. **Приоритет локальных ресурсов проекта (`Local-First`) и иконки статус-бара:**
    - Порядок сортировки карточек ресурсов во всех вкладках и на дашборде «Активное» установлен в `Локальные (Workspace) -> Глобальные -> Встроенные -> Из плагинов`, обеспечивая моментальную видимость ресурсов текущего открытого репозитория (#1, #2...) над библиотечными компонентами.
    - Статус-бар по умолчанию отображает раскрытую книгу `📖` (`$(extensions) 1/7 | 📖 12/57 | 📜 3/5`), с доступной альтернативой документа с закладками `📑` (`extensions_tabs`) и блокнота `📓`.
31. **Изоляция глобального отключения навыков на уровне записей (`Entry-Level Exclude Isolation`):**
    - Выявлено поведение движка Antigravity: поле `exclude` на верхнем уровне `~/.gemini/config/skills.json` формирует универсальный чёрный список (`ExcludeCollector`), который принудительно глушит навык во всех рабочих областях без возможности локального включения через `.agents/skills.json`.
    - Механизм отключения навыков глобальных библиотек в `services/fsUtils.js`, `services/actions.js` и `services/scanners.js` переведён на точечный уровень родительской записи (`entry.exclude`).
    - Это гарантирует, что глобально отключенный навык из общей библиотеки (`E:/AI/skills-global`) не попадает в сессии сторонних проектов, но при добавлении в `.agents/skills.json` конкретного репозитория безупречно загружается в доступные навыки (`<skills>`) агента Antigravity.
32. **Двухуровневая архитектура исключений навыков (Dual-Tier Skill Exclusion Architecture):**
    - Выявлена строгая специфика ядра Antigravity IDE (`language_server_windows_x64.exe`):
      1. Стандартный пользовательский каталог `~/.gemini/config/skills` сканируется ядром на этапе Default Discovery. В этом режиме ядро игнорирует `entry.exclude` и слушает только корневой список `exclude` в `skills.json`. Поэтому навыки из стандартной папки (`test_skill3`) отключаются через корневой `exclude`.
      2. Внешние библиотеки навыков (`entries`, например `E:/AI/skills-global`) сканируются на этапе Declared Configurations. Навыки из внешних библиотек (`test_skill2`) отключаются через `entry.exclude`. Это не даёт им попасть в универсальный чёрный список корневого `exclude` и сохраняет возможность их точечного включения для конкретных проектов через `.agents/skills.json` (`publish_open_vsx`).
    - Искусственное внедрение стандартного каталога в `entries` (`ensureDefaultSkillsFolderInGlobalConfig`) удалено, так как оно приводило к игнорированию выключения стандартных навыков движком Antigravity.
33. **Интеллектуальные гарды и подсказки для переопределений навыков (Skill Override Guardrails & Prompts):**
    - Внедрен интерактивный диалог при попытке включить навык для проекта (`✓ Вкл`), если он отключен глобально в стандартной папке (`~/.gemini/config/skills`): разъясняет ограничение ядра Antigravity (корневой `exclude` универсально блокирует навык по всему компьютеру) и предлагает в 1 клик переместить навык в подключенную библиотеку (`E:\AI\skills-global`) или рабочую область с автоматической привязкой к проекту.
    - Внедрен модальный запрос подтверждения при попытке глобально отключить навык, который принудительно включен в открытом проекте, предупреждая о блокировке в проекте при добавлении в корневой `exclude`.
    - При переносе навыка в подключенную библиотеку (`connected`) его исключение автоматически мигрирует из корневого `exclude` в `entry.exclude` целевой библиотеки, а при наличии параметра `enableInWorkspaceRoot` навык мгновенно прописывается в `.agents/skills.json`.
    - Статус-индикатор `🔴 Заблокирован (ядро)` (`Blocked (engine)`) в Webview сигнализирует пользователю, если навык подключен в проекте, но заблокирован ядром из-за глобального отключения в стандартной папке.
    - Добавлены контекстные подсказки (tooltips) для segmented-кнопки `✓ Вкл` и переключателя глобальной активности.
34. **Двухуровневое переключение и гарды для плагинов (Plugin Dual-Tier Toggles & Override Guardrails):**
    - В модуле `services/actions.js` (`togglePluginGlobal`) реализована строгая дифференциация переключения:
      - Для стандартных глобальных плагинов (`~/.gemini/config/plugins`): синхронно выставляется `"disabled": true` в `plugin.json` (источник истины для IDE), `"enabled": false` в `~/.gemini/config/config.json` (для Desktop 2.0 CLI) и имя добавляется в корневой `exclude` файла `plugins.json`.
      - Для плагинов из подключенных библиотек (`E:\AI\plugins`): манифест `plugin.json` **гарантированно сохраняется чистым** (`"disabled": false`), запись удаляется из `config.json` (снимая killswitch), а отключение производится строго через `entry.exclude` в `plugins.json`. Это обеспечивает 100% работоспособность сценария C4 (точечное принудительное включение глобально отключенного библиотечного плагина в выбранном проекте через `.agents/plugins.json`).
    - Внедрен интерактивный диалог при попытке включить стандартный глобальный плагин для проекта (`✓ Вкл`): система предупреждает о блокировке ядром и предлагает в 1 клик переместить плагин в подключенную библиотеку (`E:\AI\plugins`) с автоматическим включением в проекте.
    - Внедрено предупреждающее модальное окно при глобальном отключении плагина, который подключен к открытому проекту.
    - Индикатор `🔴 Заблокирован (ядро)` (`Blocked (engine)`) отображается на карточке плагина в Webview, если проект пытается включить стандартный дефолтный плагин, отключенный глобально.
    - Вся архитектура, приоритеты и результаты 16 эмпирических тестов задокументированы в [/docs/ANTIGRAVITY_CUSTOMIZATION_ENGINE.md](/docs/ANTIGRAVITY_CUSTOMIZATION_ENGINE.md).
35. **Визуальная дифференциация статуса карточек и исправление проверки обновлений:**
    - Для устранения визуального обмана, когда глобально включенный, но неактивный в проекте элемент выглядит активным из-за яркого зеленого тумблера:
      - Внедрен класс `.card-state-active` с элегантной изумрудной акцентной полосой слева (`border-left: 3px solid #10b981`), четко выделяющий активные элементы без визуального шума.
      - Неактивные карточки сохраняют чистый стеклянный фон и 100% четкость текста без лишних красных рамок и затемнения.
      - Когда карточка неактивна в проекте, глобальный переключатель автоматически приглушается (`opacity: 0.55`, бегунок переводится в матовый полупрозрачный зеленый без неонового свечения), не создавая ложного ощущения активности.
    - В `services/fsUtils.js` (`readPluginInfo`) и `services/updater.js` (`parsePluginRepo`) исправлена потеря полей `repository` и `homepage` манифеста `plugin.json`. Добавлен прямой fallback чтения манифеста с диска, восстановив обнаружение обновлений плагинов (включая `chrome-devtools-plugin` v0.21.0 ➔ v1.9.0).
36. **Модальное окно обновления плагинов и отказоустойчивость Git:**
    - В `webview/main.js` исправлена ошибка вызова диалога обновления (`openPluginUpdateModal`): устранено обращение к несуществующей `currentData`, заменено на актуальное состояние `pluginsData` с безопасным fallback по идентификаторам плагина.
    - В `services/updater.js` усилена процедура файловых операций на Windows: функция `copyDirRecursiveSync` и очистка временных каталогов (`safeRemoveDirSync`) автоматически сбрасывают атрибуты только для чтения (read-only) на объектах Git, исключая ошибки `EPERM`/`EACCES` при обновлении плагинов.
37. **Desktop: Устранение белого экрана при запуске и интеграция с системным редактором ОС:**
    - **Устранение белого окна (White Screen Flash Elimination)**:
      - В `desktop/main.js` создание окна переведено в режим отложенного показа (`show: false`) с фоновым цветом `backgroundColor: '#1e1e2e'`. Окно отображается через событие `ready-to-show` (с гарантирующим fallback в `did-finish-load`).
      - В `webview/index.html` для тегов `<html>` и `<body>` задана инлайн-подложка `background-color: #1e1e2e` и критический `<style>` блок в `<head>`, а класс `loading` на `<body>` удален.
      - В `webview/style.css` добавлен селектор `html { background-color: #1e1e2e; color-scheme: dark; }`, а `body.loading` переведен на полупрозрачность `0.95` без сплошного белого холста Chromium под ним.
    - **Открытие файлов в системном редакторе ОС (`openFileInEditor` & `openFile`)**:
      - В IPC-обработчике `desktop/main.js` зарегистрирована команда `openFileInEditor` и расширен обработчик `openFile`: теперь они извлекают путь из `physicalPath`, `filePath` или `file`.
      - Добавлено автоматическое разрешение директорий в файлы: для папок навыков автоматически открывается `SKILL.md`, для плагинов — `plugin.json`.
      - Добавлены алиасы для `openConfigJson`, `openPluginsJson`, `openSkillsJson` и `openAgentsFolder`.
      - Функция `openFileInDefaultApp` использует `shell.openPath(targetPath)` с автоматическим резервным вызовом `cmd.exe /c start "" <path>`, гарантируя открытие файлов Markdown, JSON и конфигураций в редакторе по умолчанию Windows (VS Code, Notepad, Cursor и др.).
      - Изолирован режим `--smoke-test`, запускаемый в выделенном временном `userData` каталоге без конфликтов блокировки с работающим экземпляром приложения.
38. **Zero-Bundler модульность фронтенда (`webview/js/`):**
    - Ранее монолитный файл `webview/main.js` (более 3500 строк) декомпозирован на 10 независимых изолированных модулей по сферам ответственности:
      1. `webview/js/state.js` — мост `vscode`, массивы данных (`pluginsData`, `rulesData`...), функции `t()`, `copyText()`, экранирование.
      2. `webview/js/syncEta.js` — движок расчета ETA синхронизации (`calculatePluginSyncEta`), автовосстановление переключателей, индикаторы.
      3. `webview/js/ipc.js` — обработчик `window.addEventListener('message')` и диспетчеризация ответов бэкенда.
      4. `webview/js/controls.js` — селекторы проектов Antigravity 2.0 и папок, переключение вкладок (`switchTab`), Soft Apply, Refresh.
      5. `webview/js/actions.js` — мутации: тумблеры (`togglePluginGlobal`, `toggleSkillProject`...), перемещение (`moveItem`), удаление, редактирование.
      6. `webview/js/pluginDetails.js` — окно деталей плагина, Hero Card, списки ресурсов плагина (skills, rules, workflows, mcp, hooks).
      7. `webview/js/cards.js` — рендереры карточек 6 типов ресурсов (`renderPluginCard`...), бейджи, `getStatusPillHtml`, `renderCurrentTab`.
      8. `webview/js/activeContext.js` — дашборд «Активное», 6 сворачиваемых категорий ресурсов.
      9. `webview/js/modals.js` — разрешение конфликтов (`renderConflicts`), визард создания (`openCreateModal`), Live Context, обновление плагинов.
      10. `webview/js/main.js` — точка входа, режимы отображения (`toggleLayoutMode`...), привязка событий DOM и инициализация.
    - **Zero-Bundler Loader**: функция `fsUtils.getWebviewScript(webviewDir)` автоматически объединяет модули в памяти в строгой последовательности зависимостей. Отсутствуют внешние сборщики (Webpack/Vite), что гарантирует нулевое время сборки и моментальный hot-reload в Electron и VS Code.
39. **Сборка десктопной версии Electron в `dist/` и мульти-таргет `build.bat`:**
    - Скрипт `build.bat` обновлен до универсального мульти-таргет диспетчера:
      - `build.bat ext` — компиляция пакета расширения VS Code (`.vsix`) через `vsce package`.
      - `build.bat desktop` — компиляция десктопного приложения (`.exe` NSIS-инсталлятор и Portable) через `electron-builder`.
      - `build.bat all` (или `build.bat` по умолчанию) — сборка обоих продуктов в единый каталог `dist/`.
    - **Конфигурация упаковки `electron-builder`**:
      - Вывод настроен в `"directories": { "output": "../dist" }`.
      - Для включения общих папок бэкенда применены явные объекты `FileSet` (`{ "from": "../services", "to": "services" }`, `webview`, `locales`, `resources`), так как относительные пути через `..` в виде строк игнорируются фильтром `app-builder-lib`.
    - **Безопасный резолвер сервисов в Electron (`resolveService`)**:
      - В упакованном приложении `app.asar` проверка `fs.existsSync(path.join(__dirname, 'services', name))` без расширения `.js` возвращает `false` на Windows.
      - Функция `resolveService(name)` переведена на безопасный паттерн `try { return require('./services/' + name); } catch { return require('../services/' + name); }`, гарантируя бесперебойную работу сервисов и в режиме разработки, и в собранном `.exe`.
40. **Глубокое обнаружение правил (Rules Discovery Engine) и автогидратация воркспейса Desktop:**
    - **Поддержка 4 вариантов каталогов кастомизаций**:
      - В соответствии со спецификацией ядра Antigravity (`agy-customizations`), ядро распознает 4 варианта папок: `.agents`, `.agent`, `_agents`, `_agent`.
      - Функция `getWorkspaceCustomizationDirs` и все сканеры (`scanAllRules`, `scanLocalSkills`, `scanLocalWorkflows`, `scanAllMcpServers`, `scanAllHooks`) сканируют все 4 варианта с рекурсивным обходом подкаталогов (`rules/**/*.md`).
      - Строгое соответствие стандарту корневых правил: ядро Antigravity считывает из корня проекта исключительно `AGENTS.md` и `GEMINI.md` (файлы с другими именами, например `AGENT.md`, игнорируются ядром и не подгружаются в сканере во избежание ложной иллюзии активности).
    - **Обнаружение правил внутри подключенных плагинов (Plugin Bundled Rules)**:
      - Функция `readPluginInfo` рекурсивно собирает правила строго из подкаталога `rules/` плагина (`plugins/<name>/rules/**/*.md`), игнорируя корневые `AGENTS.md` и `GEMINI.md` репозитория плагина (которые не экспортируются движком Antigravity в сторонние проекты).
      - В `scanAllRules` правила из активных плагинов включаются в общий пул правил с флагом `isPlugin: true`, отображая родительский плагин и корректный статус активности.
    - **Автогидратация воркспейса в Desktop (`initDesktopWorkspace`)**:
      - При старте `desktop/main.js` автоматически инициализирует рабочую область из аргументов командной строки, сохраненного выбора проекта в `antigravity_desktop_config.json` или системного реестра активных проектов `app_storage.json`.
      - Пользователь сразу видит локальный контекст проекта без необходимости вручную кликать по селектору.
41. **Протокол кумулятивных релизов (Cumulative Release Protocol):**
    - При подготовке релиза на GitHub (`gh release create`) и Open VSX ИИ **ОБЯЗАН** проверить историю ранее опубликованных релизов через `gh release list`.
    - Если между последним опубликованным релизом и текущей версией были промежуточные версии (например, последний релиз `v1.2.17`, а текущий `v1.2.20`, при этом `1.2.18` и `1.2.19` не публиковались как GitHub Releases), описание релиза **ОБЯЗАТЕЛЬНО** формируется кумулятивным — включает все блоки чейнджлога начиная от версии, следующей за последним релизом, до текущей включительно (`1.2.18` — `1.2.20`).
    - В релиз GitHub прикладываются: `.vsix` пакет расширения IDE и быстрый портативный `.zip` десктопного приложения (`AI Skill & Plugin Manager Desktop-<version>-win.zip`). Тяжелый single-file exe (`portable`) исключен из автоматической сборки для ускорения процесса компиляции.
42. **Единый движок гидратации HTML-шаблонов (SSOT Webview HTML Hydration):**
    - Для исключения утечек сырых тегов (`{{...}}`) в интерфейсе IDE Extension (`extension.js`) и Electron Desktop (`desktop/main.js`) **СТРОГО ЗАПРЕЩЕНО** использовать статические ручные словари замен.
    - Вся гидратация `webview/index.html` осуществляется исключительно через универсальный движок `fsUtils.hydrateWebviewHtml(rawHtml, lang, configLang)`.
    - Движок автоматически транслирует любые плейсхолдеры шаблона на основе словаря `locales/translations.js`, обеспечивает fallback на английский язык, экранирование кавычек в директивах `...Esc` и корректный выбор языка.
    - Покрытие всех токенов валидируется автоматическим тестом `desktop/test/html_hydration.test.js`.

---

## 6. Реестр 45 IPC-команд (Webview <-> Backend)

Взаимодействие фронтенда с бэкендом (IDE Extension и Electron Desktop) полностью стандартизировано через единый протокол сообщений `vscode.postMessage({ command: '...' })` / `window.postMessage`:

| # | Команда IPC | Источник ➔ Назначение | Параметры | Описание и действие |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `refresh` | Webview ➔ Backend | — | Полный повторный сбор данных (`collectAllData`) и обновление всех списков |
| 2 | `softApplyIde` | Webview ➔ Backend | — | Мягкий перезапуск Language Server IDE (`antigravity.restartLanguageServer`) или обновление десктопа |
| 3 | `getIdeLiveContext` | Webview ➔ Backend | — | Чтение системного промпта из SQLite БД диалогов Antigravity (`scanIdeLiveContext`) |
| 4 | `checkUpdates` | Webview ➔ Backend | — | Запрос проверки обновлений всех плагинов через GitHub Raw HEAD |
| 5 | `updatePlugin` | Webview ➔ Backend | `pluginId`, `physicalPath` | Запуск обновления плагина через `git pull` или `git clone & replace` |
| 6 | `togglePluginGlobal` | Webview ➔ Backend | `pluginId`, `enable`, `physicalPath` | Глобальное включение/отключение плагина (`plugin.json` + `config.json` + `exclude`) |
| 7 | `togglePluginProject` | Webview ➔ Backend | `workspaceRoot`, `physicalPath`, `pluginId`, `override` (`reset` / `enable` / `disable`) | Переопределение статуса плагина для конкретного проекта (`.agents/plugins.json`) |
| 8 | `toggleSkillGlobal` | Webview ➔ Backend | `skillId`, `enable`, `skillName`, `physicalPath` | Глобальное включение/отключение навыка (корневой `exclude` vs `entry.exclude`) |
| 9 | `toggleSkillProject` | Webview ➔ Backend | `workspaceRoot`, `physicalPath`, `skillName`, `override` (`reset` / `enable` / `disable`) | Переопределение статуса навыка для проекта (`.agents/skills.json`) |
| 10 | `toggleMcpServer` | Webview ➔ Backend | `physicalPath`, `serverName`, `enabled` | Включение/отключение MCP сервера (поле `"disabled": true` в `mcp_config.json`) |
| 11 | `toggleHook` | Webview ➔ Backend | `physicalPath`, `hookName`, `enabled` | Включение/отключение хука (поле `"enabled": true/false` в `hooks.json`) |
| 12 | `toggleItem` | Webview ➔ Backend | `category`, `id`, `enable` | Универсальный тумблер для воркфлоу и правил |
| 13 | `createItem` | Webview ➔ Backend | `category`, `targetType`, `targetId`, `name`, `displayName`, `description`, `version`, `author`... | Визард создания нового плагина, навыка, воркфлоу или правила |
| 14 | `deleteItem` | Webview ➔ Backend | `category`, `id`, `name`, `physicalPath` | Удаление компонента с диска (с защитой встроенных и системных файлов) |
| 15 | `deleteMcpServer` | Webview ➔ Backend | `serverName`, `physicalPath` | Удаление секции MCP сервера из `mcp_config.json` |
| 16 | `deleteHook` | Webview ➔ Backend | `hookName`, `physicalPath` | Удаление секции хука из `hooks.json` |
| 17 | `requestMove` / `requestMoveTargets` | Webview ➔ Backend | `itemId`, `category`, `physicalPath`... | Запрос доступных целей перемещения через `fsUtils.getMoveDestinations` |
| 18 | `moveTargetsResponse` | Backend ➔ Webview | `{ destinations, sourcePath, category, itemId... }` | Ответ со списком целей для отрисовки модального окна `#move-modal` |
| 19 | `chooseCustomMoveFolder` | Webview ➔ Backend | — | Открытие нативного системного диалога выбора папки (Electron/VS Code) |
| 20 | `customMoveFolderChosen` | Backend ➔ Webview | `{ folderPath }` | Передача выбранной пользовательской папки в поле ввода `#move-modal` |
| 21 | `executeMove` / `moveItem` | Webview ➔ Backend | `physicalPath`, `targetDir`, `overwrite`, `category`, `itemId` | Безопасное перемещение через `actions.moveItem` с обработкой коллизий |
| 22 | `moveConflict` | Backend ➔ Webview | `{ message, filename, targetPath }` | Уведомление о коллизии имён для активации чекбокса перезаписи в UI |
| 23 | `moveComplete` | Backend ➔ Webview | `{ filename }` | Уведомление об успешном завершении перемещения и закрытие модалки |
| 24 | `editMetadata` | Webview ➔ Backend | `category`, `id`, `field`, `value` | Инлайн-редактирование `displayName` или `description` в манифесте |
| 25 | `resolveConflict` | Webview ➔ Backend | `id`, `category`, `resolution`, `activePath`, `storagePath`, `isDir` | Разрешение коллизий файлов между active и storage (`keepActive`, `keepStorage`, `merge`) |
| 26 | `openFileInEditor` | Webview ➔ Backend | `category`, `filePath`, `serverName` | Открытие файла в редакторе (в IDE — в соседней вкладке, в Desktop — в редакторе по умолчанию ОС) |
| 27 | `openFile` | Webview ➔ Backend | `physicalPath` / `filePath` / `file` | Алиас открытия произвольного файла в редакторе |
| 28 | `openFolder` | Webview ➔ Backend | `path` | Открытие указанного каталога в Проводнике Windows |
| 29 | `openItemFolder` | Webview ➔ Backend | `category`, `id`, `isEnabled`, `isLocal`, `physicalPath` | Открытие папки конкретного элемента в Проводнике |
| 30 | `openConfigJson` | Webview ➔ Backend | — | Открытие главного конфигурационного файла `~/.gemini/config/config.json` |
| 31 | `openPluginsJson` | Webview ➔ Backend | `workspaceRoot` (optional) | Открытие `plugins.json` (глобального или проектного) |
| 32 | `openSkillsJson` | Webview ➔ Backend | `workspaceRoot` (optional) | Открытие `skills.json` (глобального или проектного) |
| 33 | `openAgentsFolder` | Webview ➔ Backend | `workspaceRoot` | Открытие папки `.agents/` текущего проекта в Проводнике |
| 34 | `openActive` | Webview ➔ Backend | — | Открытие стандартной папки плагинов `~/.gemini/config/plugins/` |
| 35 | `openActiveSkills` | Webview ➔ Backend | — | Открытие стандартной папки навыков `~/.gemini/config/skills/` |
| 36 | `openStorage` | Webview ➔ Backend | — | Открытие каталога хранилища |
| 37 | `selectStorage` | Webview ➔ Backend | — | Выбор пользовательской папки хранилища через диалог ОС |
| 38 | `connectFolder` | Webview ➔ Backend | `type` (`plugins` / `skills`), `scope` (`global` / `workspace`), `workspaceRoot` | Подключение внешнего каталога с плагинами или навыками в манифест |
| 39 | `disconnectFolder` | Webview ➔ Backend | `folderPath`, `type`, `scope`, `workspaceRoot` | Безопасное отключение внешней папки из манифеста |
| 40 | `changeLanguage` | Webview ➔ Backend | `language` (`ru` / `en`) | Смена языка интерфейса и сохранение настройки |
| 41 | `switchAntigravityProject` | Webview ➔ Desktop | `projectId` | Desktop: выбор активного проекта Antigravity 2.0 или пользовательской папки |
| 42 | `refreshAntigravityProjects` | Webview ➔ Desktop | — | Desktop: повторное сканирование реестра проектов Antigravity 2.0 |
| 43 | `chooseCustomWorkspaceFolder` | Webview ➔ Desktop | — | Desktop: диалог открытия папки для добавления в пользовательские проекты |
| 44 | `switchWorkspaceFolder` | Webview ➔ Extension | `index` | Extension: переключение активной папки в Multi-Root окне VS Code |
| 45 | `setMultiRootTargetMode` | Webview ➔ Extension | `mode` (`active` / `all` / `specific`) | Extension: режим целевой папки при нескольких корнях в окне |
| 46 | `setMultiRootSpecificFolder` | Webview ➔ Extension | `folderPath` | Extension: выбор конкретной папки для таргетинга операций |
| 47 | `updateData` | Backend ➔ Webview | `{ plugins, rules, skills, workflows, mcp, hooks, workspaceRoots... }` | Передача полного снимка данных для рендеринга интерфейса |
| 48 | `updateStatus` | Backend ➔ Webview | `{ text, isError }` | Передача текстового статуса в нижнюю строку состояния Webview |
| 49 | `liveContextData` / `updatesChecked` / `updateProgress` / `updateComplete` / `updateFailed` | Backend ➔ Webview | `{ data, updates, progress, error... }` | Асинхронные события движка обновлений и инспектора промпта |
| 50 | `switchEnvironmentTarget` | Webview ➔ Desktop | `target` (`desktop` / `ide` / `dsh`) | Переключение активной целевой среды в левой боковой панели Desktop (`#env-sidebar-rail`) |
| 51 | `installDshPlugin` / `dshPluginInstalled` | Webview ⟷ Desktop | `{ profileDir }` | Установка `@maximxr/dsh-project-sets` в профиль DSH (`%DSH_HOME%/profiles/web`) в 1 клик |
| 52 | `openDshUi` | Webview ➔ Desktop | — | Открытие Web UI DeepSeek Harness (`DSH_WEB_URL` / `http://127.0.0.1:3080`) во внешнем браузере |


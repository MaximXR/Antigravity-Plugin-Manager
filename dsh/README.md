# Плагины проекта / Project Plugins (`@maximxr/dsh-project-sets`)

[Русский](#русский) | [English](#english)

---

## Русский

Самодостаточный плагин (нуль внешних npm-зависимостей) для **DeepSeek Harness (DSH)** из экосистемы **AI Skill & Plugin Manager**. Изолирует наборы правил, навыков (`SKILL.md`) и MCP-серверов на уровне каждого проекта, предоставляет полноценный визуальный интерфейс менеджера прямо внутри вкладки DSH и сохраняет **до 95–99% префикс-кэша нейросети** при подключении и переключении инструментов посреди диалога.

### Ключевые возможности

1. **Единый полнофункциональный интерфейс AI Plugin Manager внутри DSH + Двойная тема:**
   - Полноценные карточки плагинов, навыков, правил и MCP-серверов с мгновенным открытием папок в Проводнике ОС, файлов `SKILL.md` / `plugin.json`, ссылок GitHub `↗`, созданием/удалением/перемещением ресурсов между хранилищами и инлайн-редактированием метаданных.
   - **Живой переключатель темы (`🎨 Тема: Авто DSH` ↔ `🎨 Тема: Dark`):** автоматическая синхронизация с CSS-токенами `--dsw-alias-*` активной светлой или тёмной темы DSH либо переключение в фирменную тёмную палитру менеджера одним кликом.
   - Автоматическое отслеживание проекта активного чата DSH.
2. **Три режима подачи MCP-инструментов (`Brief` / `Lazy` / `Eager`):**
   - **Кратко (Brief, по умолчанию)** — компактная однострочная визитка в хвосте `<system-reminder>` через единый диспетчер `call_mcp_tool` (экономия **60–85%** токенов на схемах).
   - **Lazy (Только имена)** — передаются только имена инструментов, полная JSON-схема запрашивается моделью точечно через `inspect_only: true`.
   - **Полный (Eager)** — классическая передача схемы напрямую в `request.tools` (для всего набора или отдельных инструментов в `mcp_config.json`).
3. **Защита префикс-кэша до `/compact`:**
   - После первого шага модели `request.tools` и `contents[0]` замораживаются: горячее включение/выключение плагинов посреди длинного чата работает через хвост без обнуления кэша, а при `/compact` (или после ≥ 24ч простоя агента) отложенные схемы переносятся за один проход.
4. **Общий пул процессов `SharedMcpPool` и инспектор `⚡ Инструменты чата`:**
   - Не более 1 процесса ОС на каждый уникальный MCP-сервер для всех открытых вкладок DSH, ленивый старт перед шагом модели и авто-выгрузка при простое.
   - Модальное окно **«Инструменты и MCP чата»** (доступно из шапки чата, меню выбора модели, ПКМ по сессии в сайдбаре и верхней панели менеджера) показывает точный расход байт и `~токенов`.
5. **Кросс-платформенные метки в `SKILL.md`:**
   - Хирургическое переключение `disable-model-invocation: true` и `user-invocable: false` в YAML-шапке файла без повреждения тела документа.

### Автономная установка (Standalone npm Package)

Пакет `@maximxr/dsh-project-sets` полностью автономен (все общие модули ядра и `webview/` упаковываются в `./vendor/` при сборке `npm pack` / `node build.mjs`) и не требует установленного десктопного приложения:

1. Установите пакет из архива `.tgz` или npm-реестра в ваш профиль DSH (`%DSH_HOME%/profiles/web`) либо через менеджер плагинов DSH.
2. Включите бандл **`Плагины проекта`** (`@maximxr/dsh-project-sets`) и откройте панель через иконку в левой боковой панели DSH.
3. Подключите папки с вашими плагинами и навыками `SKILL.md`.

---

## English

A zero-dependency standalone plugin for **DeepSeek Harness (DSH)** powered by the **AI Skill & Plugin Manager** core. Isolates per-project capability sets—rules, skills (`SKILL.md`), and shared MCP servers—mounts the full-featured Plugin Manager UI directly inside DSH, and preserves **95–99% of the model's prompt prefix KV cache** when toggling tools mid-conversation.

### Highlights

- **Unified AI Plugin Manager UI Inside DSH:** Full cards, 3-tier switches (`Project .dsh/sets.json -> Global -> Base`), in-place metadata editing, resource move/create/delete modals, OS folder/file openers, GitHub links, and a live **Dual Theme Switcher** (`Auto DSH Theme` syncing `--dsw-alias-*` light/dark tokens vs. `Signature Dark`).
- **Cache-Stable MCP Router (`Brief`, `Lazy`, `Eager`):** Locks `request.tools` and `contents[0]` after the first turn so mid-chat MCP/rule toggles route through tail `<system-reminder>` + `call_mcp_tool` until `/compact`.
- **Host-Level `SharedMcpPool`:** Spawns at most 1 subprocess per unique MCP server across all open sessions with lazy pre-step startup and idle GC.
- **100% Standalone Packaging (`vendor/`):** `node build.mjs` (and `prepack`) vendors the shared CommonJS core and `webview/` assets directly into `./vendor/`, producing a self-contained npm tarball with zero external dependencies or filesystem junctions.

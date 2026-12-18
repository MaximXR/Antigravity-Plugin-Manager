# Плагины проекта / Project Plugins (`@maximxr/dsh-project-sets`)

[Русский](#русский) | [English](#english) | [中文](#中文)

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

---

## 中文

**`@maximxr/dsh-project-sets`** 是来自 **AI Skill & Plugin Manager** 生态系统的 **DeepSeek Harness (DSH)** 独立零依赖插件。它可以按项目隔离规则（Rules）、技能（`SKILL.md`）与共享 MCP 服务器，直接在 DSH 侧栏面板中提供完整的可视化管理界面，并在对话中途开关工具时保护 **95–99% 的大模型提示词前缀 KV 缓存**。

### 核心特性

1. **DSH 内置完整管理界面与双主题切换：**
   - 完整呈现插件、技能、规则与 MCP 卡片，支持 3 层开关（项目 `.dsh/sets.json -> 全局 -> 默认`）、行内元数据编辑、创建/删除/移动弹窗、系统文件与文件夹一键打开以及 GitHub 链接。
   - **实时双主题切换（`🎨 自动 DSH 主题` ↔ `🎨 Dark`）：** 自动同步 DSH 的 `--dsw-alias-*` 明暗设计令牌，或一键切换为经典暗色界面。
2. **缓存稳定的 MCP 路由器（`Brief` / `Lazy` / `Eager`）：**
   - 首轮请求后冻结 `request.tools` 与 `contents[0]`：对话中途开关插件或工具仅通过尾部 `<system-reminder>` + `call_mcp_tool` 调度，不触发前缀缓存失效，直到 `/compact`（或长时间闲置重建）。
   - **Brief（默认）** 通过精简摘要节省 **60–85%** 工具定义 Token；**Lazy** 按需查询完整 Schema；**Eager** 直接注入 `request.tools`。
3. **宿主级共享进程池 `SharedMcpPool` 与 `⚡ 聊天工具` 检查器：**
   - 所有打开的 DSH 标签页对同一 MCP 服务器最多只启动 1 个系统进程，按需延迟启动并在闲置后自动回收。
   - **「聊天工具与 MCP」检查弹窗**（可从对话顶部栏、模型选择菜单、侧栏会话右键菜单或插件面板打开）精确展示字节与 `~tokens` 占用。
4. **跨平台 `SKILL.md` 标记开关：**
   - 在 YAML Frontmatter 中精确切换 `disable-model-invocation: true` 与 `user-invocable: false`，不破坏正文内容。

### 独立安装与构建

本插件不依赖外部运行库（执行 `node build.mjs` / `prepack` 时会自动将共享核心与 `webview/` 打包进 `./vendor/`）：

1. 通过 DSH 插件市场、`npm install @maximxr/dsh-project-sets` 或 GitHub Releases 中的 `.tgz` 安装包安装到您的 DSH 环境（`%DSH_HOME%/profiles/web`）。
2. 启用 **`@maximxr/dsh-project-sets`** 插件并在左侧边栏打开管理面板。
3. 关联您的插件库和 `SKILL.md` 技能目录即可开始使用。

# Antigravity Skill & Plugin Manager
### Complete AI Skill, Plugin & MCP Control Panel for IDE & Desktop

[Русский](#русский) | [English](#english)

> ⚠️ **Эксклюзивно для экосистемы Google Antigravity**: Разработано специально для **Antigravity IDE** и **Antigravity 2.0 (Desktop / CLI)**. Не предназначено для обычного VS Code.
> 
> **Exclusive to the Google Antigravity ecosystem**: Built specifically for **Antigravity IDE** and **Antigravity 2.0 (Desktop / CLI)**. Not intended for vanilla VS Code.

---

## Русский

**Antigravity Skill & Plugin Manager** (также известный как **AI Skill & Plugin Manager**) — графическая панель управления навыками, плагинами, правилами и MCP-серверами для **Antigravity IDE** и **Antigravity 2.0 (Desktop / CLI)**.

Доступен в трёх форматах под единым ядром:
1. **Встроенное расширение для Antigravity IDE (`.vsix`):** панель управления прямо в Activity Bar редактора с тумблерами, мягким перезапуском сервера (Soft Apply) и счетчиком в статус-баре.
2. **Автономное приложение AI Skill & Plugin Manager Desktop (`.zip`):** независимая настольная программа с боковой панелью переключения сред (**Antigravity 2.0**, **IDE Antigravity**, **DeepSeek Harness** — живой просмотр состояния в Read-Only + установка плагина DSH в 1 клик), поддержкой Antigravity CLI (`agy`) и сворачиванием в системный трей.
3. **Нативный плагин DeepSeek Harness (`@maximxr/dsh-project-sets`, `.tgz` / npm):** автономный zero-dependency плагин (Cordis) с полноценным общим интерфейсом внутри вкладки DSH, общим пулом `SharedMcpPool`, режимами подачи MCP (`Brief`/`Lazy`/`Eager`), инспектором контекста чата `⚡ Инструменты чата` и защитой префикс-кэша до `/compact` *(см. также [dsh/README.md](dsh/README.md))*.

👉 **[Скачать расширение (.vsix), Desktop (.zip) или плагин DSH (.tgz)](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)** • Портативно и без установки • Бесплатно и с открытым исходным кодом

![Панель управления Менеджера плагинов](resources/screenshot-webview-ru.png)

---

### Какую проблему решает менеджер

В Antigravity нет встроенного интерфейса для управления кастомизациями. На практике это создает три серьезные проблемы:

1. **Слепая зона окружения (Черный ящик)**  
   В IDE не видно, какие инструкции фактически загружены в модель прямо сейчас. Если агент начинает путаться, спорить или вызывать неподходящие инструменты, невозможно быстро понять причину: виноват забытый глобальный навык, конфликт инструкций или чужой плагин.

2. **Рутина в скрытых системных папках**  
   Чтобы включить, выключить или проверить плагин, приходится сворачивать редактор, открывать Проводник, искать скрытую директорию `%USERPROFILE%\.gemini` (или `~/.gemini`) и вручную редактировать `config.json`, `plugin.json` или `skills.json`. Это отнимает время, сбивает фокус и несет постоянный риск сломать синтаксис JSON.

3. **Раздутый контекст и путаница между проектами**  
   По умолчанию система подгружает все найденные правила и навыки одновременно. Инструкции для Python или баз данных попадают в системный промпт, даже когда вы верстаете фронтенд или пишете документацию. Контекст забивается лишним текстом, расходуются токены, а модели начинают путать правила разных проектов.

---

### Возможности

* 📊 **Дашборд «Активное»:** моментально показывает список и точное количество реально действующих плагинов, правил, навыков, воркфлоу, MCP-серверов и хуков. Плюс компактный счетчик в статус-баре IDE с подробной подсказкой.
* 🖥️ **Две среды работы (IDE Extension & Standalone Desktop):** используйте панель внутри IDE или автономное настольное приложение **AI Skill & Plugin Manager Desktop** с поддержкой системного трея и переключателем проектов Antigravity 2.0.
* 🔍 **Глубокий поиск правил (Rules Engine):** полностью сканирует все 4 варианта проектных служебных каталогов (`.agents/rules/`, `.agent/rules/`, `_agents/rules/`, `_agent/rules/`) с рекурсией по подпапкам (`rules/**/*.md`), находит корневые проектные правила `AGENTS.md` и `GEMINI.md`, а также правила, поставляемые внутри подключенных плагинов (`wordstat`, `file-operations` и др.).
* 🎛️ **Переключение в один клик:** включайте и выключайте плагины, навыки и MCP-серверы простыми тумблерами прямо в интерфейсе без ручной правки JSON.
* 🎯 **Настройки под проект (Project Overrides):** держите плагин выключенным глобально, но включайте его в 1 клик для конкретного репозитория (`[✓ Вкл]`). Или заглушите тяжелый инструмент в текущем проекте (`[✕ Выкл]`), не меняя общих настроек.
* ⚡ **Мягкое применение за 1–2 секунды (Soft Apply):** перезапускает только фоновый языковой сервер Antigravity. Окно IDE, открытые файлы и история чатов остаются на месте, а обновленный контекст применяется на лету.
* 📦 **Порядок и перенос ресурсов:** переносите навыки, правила и воркфлоу между глобальной папкой (`.gemini`), репозиториями проектов (`.agents/`) и плагинами со встроенной защитой от коллизий и перезаписи.
* 📁 **Мгновенный доступ к коду:** кнопки быстрого перехода открывают `SKILL.md`, `GEMINI.md` или `plugin.json` в редакторе, а папки плагинов — напрямую в Проводнике Windows.
* 🔄 **Обновление плагинов из GitHub:** проверяет наличие новых версий в репозиториях авторов и обновляет плагины в один клик с наглядным выводом процесса.
* 👁️ **Инспектор контекста (Live Context):** считывает сессии Antigravity и показывает, какие именно инструкции фактически ушли в системный промпт в последнем сообщении.

![Каталог навыков и переопределения для проектов](resources/screenshot-skills.png)

---

### Больше, чем просто менеджер навыков (Beyond Basic Skill Management)

В отличие от узких инструментов (служащих лишь базовыми генераторами файлов `SKILL.md`), **Antigravity Skill & Plugin Manager** предоставляет полноценный пульт управления всей средой кастомизации:

| Возможность | Обычный редактор навыков | Antigravity Skill & Plugin Manager |
| :--- | :---: | :---: |
| **Управление активностью в 1 клик** | ❌ Нет (только ручная правка файлов) | ✅ Мгновенные тумблеры без изменения файлов Git |
| **Охват компонентов** | 🔹 Только `SKILL.md` | ✅ Навыки, плагины, правила (`rules/`, `AGENTS.md`), MCP и хуки |
| **Переопределения под проект (Overrides)** | ❌ Нет | ✅ Настройка профиля кастомизаций для каждого репозитория |
| **Мягкий перезапуск сервера (Soft Apply)** | ❌ Нет (требуется перезапуск окна) | ✅ Перезапуск рантайма за 1–2 секунды без потери чата |
| **Инспектор системного контекста (Live Context)**| ❌ Нет | ✅ Просмотр фактических инструкций последнего диалога |
| **Автономный Desktop-клиент** | ❌ Только панель в окне IDE | ✅ Десктопное приложение с системным треем и сменой проектов |

---

### Как это работает: нативная конфигурация без поломки Git

Antigravity штатно поддерживает управление активностью кастомизаций через файлы конфигураций, но не имеет встроенного графического интерфейса:
* `plugin.json` (`"disabled": true/false`) — официальный флаг активности в манифесте плагина.
* `config.json` (`"enabled": true/false`) — системный реестр активности для Antigravity 2.0 и CLI.
* `plugins.json` и `skills.json` — списки исключений (`"exclude"`) и точечного включения (`"include_only"`).

**Без перемещения и переименования папок:**
Каталоги плагинов и навыков всегда остаются на своих исходных местах. Менеджер управляет нативными JSON-настройками Antigravity: ваши Git-репозитории и сабмодули не ломаются, файлы не теряются, а языковой сервер мгновенно подхватывает изменения.

---

### Честные ограничения

* ⚠️ **Только для экосистемы Google Antigravity:** Расширение и настольное приложение разработаны специально для **Antigravity IDE** и **Antigravity 2.0 (Desktop / CLI)**. Для стандартного VS Code они не предназначены, так как там нет системы агентов и кастомизаций Antigravity.
* **Встроенные системные компоненты (`builtin`):** Системные навыки и конфигурации, поставляемые вместе с IDE, доступны только для чтения и защищены от случайного удаления.

---

### Установка и запуск

#### Вариант 1: Встроенное расширение для Antigravity IDE (.vsix)
1. Скачайте актуальный файл `.vsix` со страницы **[Релизов](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)**.
2. В Antigravity IDE откройте панель расширений (`Ctrl+Shift+X`).
3. Нажмите на меню с тремя точками `...` в правом верхнем углу панели ➔ **Install from VSIX...** и выберите скачанный файл.

#### Вариант 2: Автономное приложение AI Skill & Plugin Manager Desktop (Портативный .zip)

Скачайте архив приложения со страницы **[Релизов](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)**:
* ⚡ **Портативный архив `.zip` (Мгновенный запуск без установки):** распакуйте в любую удобную папку и запускайте `AI Skill & Plugin Manager Desktop.exe`. Приложение стартует молниеносно, не требует прав администратора и не засоряет реестр Windows.

Приложение сразу готово к работе: оно автоматически определяет активный проект Antigravity 2.0, позволяет переключаться между **Antigravity 2.0**, **IDE Antigravity** и **DeepSeek Harness** (а при отсутствии плагина в DSH предлагает установку в 1 клик) и сворачивается в системный трей по нажатию крестика.

#### Вариант 3: Плагин для DeepSeek Harness (`@maximxr/dsh-project-sets`)
* Установите из npm (`@maximxr/dsh-project-sets`), через менеджер плагинов DSH, с помощью архива `.tgz` из **[Релизов](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)** или в 1 клик из панели среды **DeepSeek Harness** в Desktop-приложении *(подробнее в [dsh/README.md](dsh/README.md))*.

> 💡 **Сборка из исходников:**
> Склонируйте репозиторий и запустите диспетчер сборки `build.bat` в корне:
> * `build.bat ide` (или `build-ide.bat`) — собрать расширение для IDE (`dist/*.vsix`)
> * `build.bat desktop` (или `build-desktop.bat`) — собрать десктопное приложение (`dist/*.zip` и распакованную папку `dist-win-unpacked/`)
> * `build.bat dsh` (или `build-dsh.bat`) — собрать автономный npm-пакет для DeepSeek Harness (`dist/*.tgz`)
> * `build.bat all` (или `build-all.bat`) — собрать все 3 цели одновременно

---

### Рекомендуемые расширения-компаньоны

* **[Antigravity Chat Manager](https://github.com/MaximXR/Antigravity-Chat-Manager)** — визуальный менеджер истории диалогов, поиск по сессиям и очистка диска от мусора ИИ в Antigravity.

---

### Обратная связь ❤️

Этот инструмент создавался, чтобы превратить настройку окружения Antigravity из утомительного копания в скрытых системных папках в быстрый и наглядный процесс. Если расширение помогает вам в работе:
* Поставьте звездочку 🌟 репозиторию на [GitHub](https://github.com/MaximXR/Antigravity-Plugin-Manager).
* Оставьте отзыв на [Open-VSX.org](https://open-vsx.org/extension/MaximXR/antigravity-plugin-manager).

---

## English

**Antigravity Skill & Plugin Manager** (also known as **AI Skill & Plugin Manager**) is a visual control panel for AI skills, plugins, rules, and MCP servers in **Antigravity IDE** and **Antigravity 2.0 (Desktop / CLI)**.

Available in three unified form factors sharing a single core:
1. **Built-in Antigravity IDE Extension (`.vsix`):** full control panel in the IDE Activity Bar with 1-click toggles, background Soft Apply, and a live context status bar counter.
2. **Standalone AI Skill & Plugin Manager Desktop (`.zip`):** independent Electron desktop app with a left environment rail (**Antigravity 2.0**, **IDE Antigravity**, **DeepSeek Harness** read-only live view + 1-click plugin installer), Antigravity CLI (`agy`) support, project switching, and system tray integration.
3. **Native DeepSeek Harness Plugin (`@maximxr/dsh-project-sets`, `.tgz` / npm):** zero-dependency Cordis plugin mounting the unified UI inside DSH, with a shared Host `SharedMcpPool`, cache-stable MCP exposure modes (`Brief`/`Lazy`/`Eager`), per-chat `⚡ Chat Tools` inspector, and prefix KV-cache preservation until `/compact` *(see [dsh/README.md](dsh/README.md))*.

👉 **[Download Extension (.vsix), Desktop (.zip) or DSH Plugin (.tgz)](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)** • Portable & Zero-Install • Free & Open Source

![Plugin Manager Control Panel](resources/screenshot-webview-en.png)

---

### The Problem It Solves

Antigravity does not provide a built-in UI for managing customizations. In practice, this creates three major bottlenecks:

1. **Zero Visibility (The Black Box Context)**  
   The IDE gives you no way to see what instructions are actually loaded into the model at any given moment. When an agent hallucinates, ignores instructions, or triggers unexpected tools, it is difficult to identify the culprit: a forgotten global skill, conflicting rules, or an outdated plugin.

2. **Tedious Manual Work in Hidden Folders**  
   To enable, disable, or inspect a plugin or skill, you have to leave your code, open File Explorer, navigate to the hidden `%USERPROFILE%\.gemini` (or `~/.gemini`) directory, and manually edit `config.json`, `plugin.json`, or `skills.json`. It is slow, disrupts your workflow, and risks breaking JSON syntax.

3. **Context Bloat & Cross-Project Clutter**  
   By default, Antigravity loads all discovered rules and skills simultaneously. Backend instructions for Python or databases stay loaded in memory even when you are working on a React frontend or editing documentation. The system prompt fills up with irrelevant instructions, wasting context capacity and confusing the model between different project rules.

---

### Key Capabilities

* 📊 **"Active" Dashboard:** Instantly displays exact counts and lists of active plugins, rules, skills, workflows, MCP servers, and hooks. Includes a compact status bar counter with rich hover tooltips.
* 🖥️ **Dual Form Factors (IDE Extension & Standalone Desktop):** Use the integrated IDE panel or run the standalone **AI Skill & Plugin Manager Desktop** app with system tray support and quick Antigravity 2.0 project switching.
* 🔍 **Comprehensive Rules Discovery Engine:** Fully scans all 4 Antigravity workspace customization directories (`.agents/rules/`, `.agent/rules/`, `_agents/rules/`, `_agent/rules/`) with recursive subdirectory support (`rules/**/*.md`), root project rules `AGENTS.md` and `GEMINI.md`, and rules bundled inside active plugins (`wordstat`, `file-operations`, etc.).
* 🎛️ **1-Click Toggles:** Enable or disable plugins, skills, and MCP servers with simple switches directly in the UI without touching raw JSON files.
* 🎯 **Project-Level Overrides:** Keep a plugin disabled globally, but enable it in one click for a specific repository (`[✓ On]`). Or suppress a heavy tool in one project (`[✕ Off]`) without altering your global setup.
* ⚡ **1–2 Second Soft Apply:** Restarts only the background Antigravity language server. Your IDE window, open files, and active chat sessions remain untouched while context refreshes on the fly.
* 📦 **Safe Resource Organization:** Move skills, rules, and workflows between global storage (`.gemini`), workspace projects (`.agents/`), and plugin packages with built-in safeguards against file overwrites.
* 📁 **Instant File & Folder Access:** Open `SKILL.md`, `GEMINI.md`, or `plugin.json` in the editor with one click, or jump directly to plugin folders in File Explorer.
* 🔄 **GitHub 1-Click Updates:** Checks author repositories for newer plugin versions and updates them in one click with a transparent process log.
* 👁️ **Live Context Inspector:** Inspects active IDE conversation records to reveal the exact instructions delivered to the model in the latest message turn.

![Skills Catalog & Project Overrides](resources/screenshot-skills.png)

---

### Beyond Basic Skill Management

Unlike narrow tools that serve solely as static `SKILL.md` template generators, **Antigravity Skill & Plugin Manager** provides an all-in-one control center for your entire AI customization workflow:

| Feature | Basic Skill Generators | Antigravity Skill & Plugin Manager |
| :--- | :---: | :---: |
| **1-Click Activity Toggles** | ❌ Manual file editing only | ✅ Instant UI toggles without modifying Git history |
| **Ecosystem Coverage** | 🔹 Only `SKILL.md` | ✅ Skills, plugins, workspace rules (`rules/`, `AGENTS.md`), MCP & hooks |
| **Project-Level Overrides** | ❌ Global only | ✅ Granular on/off configuration per project repository |
| **1–2 Second Soft Apply** | ❌ Requires full window reload | ✅ Zero-downtime language server reload with preserved chats |
| **Live Context Inspector** | ❌ None (black box prompt) | ✅ Inspect actual prompt instructions sent in the latest turn |
| **Standalone Desktop Mode** | ❌ Extension only | ✅ Independent Electron app with system tray & project switcher |

---

### How It Works: Native Configuration Without Breaking Git

Antigravity natively supports managing customizations through configuration files, but provides no graphical interface to interact with them:
* `plugin.json` (`"disabled": true/false`) — official manifest toggle flag.
* `config.json` (`"enabled": true/false`) — system activation registry for Antigravity 2.0 and CLI.
* `plugins.json` & `skills.json` — `"exclude"` and `"include_only"` filtering arrays.

**No folder moving or renaming:**
Plugin and skill directories always remain in their original locations. The manager only modifies standard JSON configuration files: your Git repositories and submodules are never disturbed, files are never misplaced, and the Antigravity language server picks up changes cleanly.

---

### Honest Limitations

* ⚠️ **Antigravity Ecosystem Only:** Both the IDE extension and the standalone desktop app are designed exclusively for **Antigravity IDE** and **Antigravity 2.0 (Desktop / CLI)**. They do not work with vanilla VS Code, as it lacks Antigravity's agent customization engine.
* **Built-in System Components (`builtin`):** System skills and configurations bundled with the IDE are strictly read-only to prevent breaking the environment.

---

### Installation & Launch

#### Option 1: Built-in Extension for Antigravity IDE (.vsix)
1. Download the `.vsix` file from the **[Releases](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)** page.
2. In Antigravity IDE, open the Extensions panel (`Ctrl+Shift+X`).
3. Click the `...` menu (top-right corner of the Extensions panel) ➔ **Install from VSIX...** and select the downloaded file.

#### Option 2: Standalone AI Skill & Plugin Manager Desktop (Portable .zip)

Download the application archive from the **[Releases](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)** page:
* ⚡ **Portable `.zip` Archive (Instant Startup, Zero-Install):** Extract to any folder and launch `AI Skill & Plugin Manager Desktop.exe`. It starts immediately, requires no administrator privileges, and leaves zero registry traces.

The app starts immediately, auto-detects your active Antigravity 2.0 project, lets you switch across **Antigravity 2.0**, **IDE Antigravity**, and **DeepSeek Harness** (with a 1-click DSH plugin installer), and minimizes to the system tray upon closing.

#### Option 3: DeepSeek Harness Plugin (`@maximxr/dsh-project-sets`)
* Install `@maximxr/dsh-project-sets` from npm, via DSH Plugin Market, using the `.tgz` tarball from **[Releases](https://github.com/MaximXR/Antigravity-Plugin-Manager/releases/latest#:~:text=Assets)**, or in 1 click from the **DeepSeek Harness** environment tab in Desktop *(see [dsh/README.md](dsh/README.md) for details)*.

> 💡 **Build from Source:**
> Clone the repository and run the unified `build.bat` script in the project root:
> * `build.bat ide` (or `build-ide.bat`) — build the IDE extension (`dist/*.vsix`)
> * `build.bat desktop` (or `build-desktop.bat`) — build the standalone Desktop app (`dist/*.zip` and unpacked folder `dist-win-unpacked/`)
> * `build.bat dsh` (or `build-dsh.bat`) — build the standalone DeepSeek Harness npm package (`dist/*.tgz`)
> * `build.bat all` (or `build-all.bat`) — build all 3 targets sequentially

---

### Recommended Companion Extensions

* **[Antigravity Chat Manager](https://github.com/MaximXR/Antigravity-Chat-Manager)** — visual conversation history manager, full-text search, and disk cleanup tool for Antigravity AI sessions.

---

### Feedback ❤️

Built to turn Antigravity environment configuration from a frustrating chore in hidden directories into a clean, transparent workflow. If this tool helps your development:
* Star the repository 🌟 on [GitHub](https://github.com/MaximXR/Antigravity-Plugin-Manager).
* Leave a review on [Open-VSX.org](https://open-vsx.org/extension/MaximXR/antigravity-plugin-manager).


# Код-ревью объединённой логики: shared-core × dshAdapter × DSH-плагин × webview

**Дата:** 13.12.2026 · **Ревьюили:** lead + 6 независимых линз (агенты) + адверсариальная проверка
**Область:** `services/` (ядро и сервисы), `dsh/` (плагин `@maximxr/dsh-project-sets`), `webview/` (общий интерфейс), `locales/`, сборка и тесты, `desktop/main.js` (хостовый слой).
**Ничего в коде не менялось** — только чтение и поиск.

---

## 0. Как проверяли

| Этап | Что делали |
| :--- | :--- |
| Инвентаризация | 60 JS/CJS/MJS-файлов вне `node_modules`/`dist`/`vendor`; карта экспортов ядра и потребителей |
| 6 линз | L1 ядро и `services/*` · L2 `dshAdapter` ↔ `dsh/host` · L3 хост плагина · L4 клиент плагина · L5 общий webview+desktop · L6 сборка/тесты/манифесты |
| Машинные сверки | использование каждого экспорта ядра; уникальность `case '…'` в трёх IPC-роутерах; команды, которые UI шлёт, против тех, что хосты обрабатывают; паритет `dsh/vendor/**` ↔ источники (SHA-256); определения-дубли хелперов |
| Ручная проверка | лично перепроверены все находки уровня **high** и выборочно medium (см. «Подтверждено автором» ниже) |

**Ограничения:** рантайм не запускался (`npm --prefix dsh test`, desktop-тесты — только чтение), замеров производительности нет (оценки перфа — расчётные по коду), живая сессия DSH с плагином не поднималась. Часть выводов о «мёртвости» i18n/CSS получена скриптовой сверкой — это оценки, требующие подтверждения при правке.

---

## 1. Главный вывод

Логику **объединили правильно на уровне домена** (`services/shared-core/index.cjs` — реально единый SSOT: 20 экспортов, 19 используются, `writeSkillMarks`/`inspectSkillText`/3-tier-математика живут в одном месте).

Но объединение **не доведено до конца на двух стыках**:

1. **Хост DSH тянет в себя второй экземпляр домена.** `dsh/host/webview-rpc.js:20` грузит `services/dshAdapter.js` через `vendor.js`, и в одном процессе работают **две независимые реализации одной предметной области** — `services/dshAdapter.js` и `dsh/host/{catalog,profile,manager,routes}.js`. Они не просто дублируются: они **уже расходятся семантикой** (валидация режима MCP, нормализация имён серверов, путь проектного манифеста, резолв профиля).
2. **Старый слой остался.** Ядро появилось, а его предшественники в `fsUtils.js` и `dsh/host/util.js` не удалены: `parseFrontmatter`, `writeFileAtomicSync`, `stripFrontmatter`, `canonicalPath`, `DEDICATED_MCP_FILES` существуют в 2–5 копиях с разным поведением.

Плюс накопился слой мёртвого кода и хардкода, характерный для быстрого слияния трёх целей сборки: недостижимые `case` в IPC-роутерах (3 шт.), неподключённые тест-файлы, зашитые пути машины автора (`C:\Users\sss77`, `E:\Program Files\DeepSeekHarness`, `E:\AI\plugins-*`) в **публикуемом** npm-пакете и тестах, ~64–82 неиспользуемых i18n-ключа и ~26–28 неиспользуемых CSS-классов.

**Самое опасное** (реальные баги, а не техдолг):

| # | Что | Где | Эффект |
| :- | :--- | :--- | :--- |
| **A** | Дубли `case` в одном `switch` — вторая ветка недостижима | `desktop/main.js:1149`+`1414` (`removeCustomWorkspaceFolder`), `1717`+`1911` (`openExternalUrl`), `extension.js:1547`+`1681` (`savePluginMetadata`) | Работает более слабая реализация: удаление кастомной папки идёт по `path.normalize`, а более корректная ветка (через `path.resolve` и с `removeCustomFolder`) — мёртвая |
| **B** | Ядро заявлено SSOT, но рабочий парсер — старый | `dshAdapter.js:371` → ядро; `fsUtils.js:1111` → `fsUtils.parseFrontmatter` | `fsUtils`-парсер не снимает BOM и теряет **цифровые индикаторы блока** (`>2`, `|2`, `>-2`; обычные `>-`/`|-` он понимает), схлопывает пробелы и вырезает HTML-комментарии, а при отсутствии frontmatter возвращает `{}` вместо `undefined`. Разные описания навыков в UI и в DSH |
| **C** | Запись режима MCP в `mcp_config.json` двумя путями | `dshAdapter.js:857-914` vs `dsh/host/catalog.js:315-392` | Adapter молча трактует неизвестный режим как `lazy` и пишет без read-back; хост бросает ошибку и верифицирует. Один и тот же файл меняется по двум разным правилам |
| **D** | Два мутатора `sources.json` | `dshAdapter.js:956-1024` vs `routes.js:344-389` | HTTP-путь проверяет `sourceMismatch` и факт записи, adapter — нет. «Неподключённая папка» в одном пути = 404, в другом = тихий no-op |
| **E** | Атомарность заявлена, но не соблюдена | `actions.js:409,458,…`, `fsUtils.js:1803,1832`, `desktop/services/projects.js:60,111,134,268` | Прямые `fs.writeFileSync` по общим конфигам при параллельных тумблерах из IDE и Desktop → обрезанный JSON, потеря MCP/хуков проекта |

---

## 2. Что подтверждено лично (а не только агентами)

```
desktop/main.js   case 'removeCustomWorkspaceFolder' → 1149, 1414   (дубль)
desktop/main.js   case 'openExternalUrl'             → 1717, 1911   (дубль)
extension.js      case 'savePluginMetadata'          → 1547, 1681   (дубль)
webview/js        openConnectedFolder()              → controls.js:379, main.js:78
dsh/host/mcp-pool.js:588                             version: '1.2.28'  (package.json: 1.2.28-dev)
dsh/verify-state-dir.mjs:28                          'C:\\Users\\sss77\\.dsh\\profiles\\web'
dsh/verify-store-skills.mjs:22, verify-mcp-pool.mjs:276  'E:\Program Files\DeepSeekHarness'
scanConflicts      scanners.js:50 → export :1969 → import extension.js:42, вызовов 0
MCP_MODES          только shared-core:19,277,459 + реэкспорт catalog.js:17 (потребителей 0)
areDirsIdentical / parseFrontmatter в scanners.js    ровно 1 вхождение = строка импорта
writeDshGlobalSwitch / writeDshProjectSwitch         вызовы только в desktop/test/multi_env_and_shared_core.test.js:169,173
dsh/src/api.js                                      8 эндпоинтов: /state /webview-bundle /rpc /rebuild-cache /badge /chat-tools /ui-prefs /create-mcp-set
dsh/vendor/** ↔ services|webview|locales             SHA-256 совпадают (сборка от 00:01, дрейфа нет)
```

Полный список находок линз (включая то, что не вошло в этот отчёт) — в приложении к сообщению ревью.

---

## 3. Дублирование логики и кода

### 3.1 Два экземпляра DSH-домена в одном процессе (критично)

| Операция | Реализация в сервисном слое | Реализация в хосте плагина | Расхождение |
| :--- | :--- | :--- | :--- |
| Режим MCP в `mcp_config.json` | `dshAdapter.js:857-914` | `catalog.js:315-392` | `auto`/пусто → `lazy` vs `throw`; нет read-back vs `readSetServers` + падение на `problems` |
| Глобальный тумблер | `dshAdapter.js:824-835` | `manager.js:301-320` | adapter не верифицирует запись |
| Проектное переопределение | `dshAdapter.js:840-851` | `manager.js:598-616` | то же |
| Мутации `sources.json` | `dshAdapter.js:956-1024` | `routes.js:344-389` | `sourceMismatch` и read-back только в HTTP-пути |
| Разбор `mcp_config.json` | `readSetMcpDetails` `dshAdapter.js:272-351` | `readSetServers`/`parseServerMap` `catalog.js:48-120` | нет `normalizeServerName` → live-пул не находится по ключу с пробелом/точкой; теряются `disabledTools`, серверы без `command`/`url` |
| Резолв профиля/state-dir | `resolveDshStatePaths` `dshAdapter.js:204-266` | `profile.js:47-185` (в `mcp-pool.js:141-160` дублируется только разбор `ctx.baseUrl/baseDir/$DSH_PROFILE_DIR`, не сам алгоритм) | adapter принимает любой `DSH_PROFILE_DIR` без `looksLikeProfileDir`, берёт первый профиль, игнорирует `ctx.baseUrl/baseDir` и `--profile` |
| 3-tier проекция | `collectDshData` `dshAdapter.js:495-819` | `manager.prepareManifestContext` `manager.js:486-596` | две независимые сборки `setBases/skillBases/liveGlobal*` + `buildSwitchView/buildMcpModeView` |
| Путь манифеста проекта | `dshAdapter.js:269` (`.dsh/sets.json`) | `manager.js:483` (`settings.manifestName`) | при нестандартном `manifestName` UI показывает пустые переключатели |

**Почему это не косметика:** обе ветки живут одновременно — iframe шлёт `setDshMcpMode` с `writeToFile:true` (`webview/js/cards.js:556` → `webview-rpc.js:536` → adapter), а HTTP-маршрут `/api/project-sets/mcp-mode` идёт в `catalog.writeSetMcpConfigMode` (`manager.js:1417`). Desktop-путь (`desktop/main.js:255,1041`) вообще вызывает adapter без `explicitPaths` — 1-клик-инсталлятор может поставить пакет в профиль, который запущенный DSH не использует.

**Направление правки:** оставить один домен. Практичный минимум — перевести `dshAdapter` на вызовы `manager.*` (adapter уже грузится хостом, `webview-rpc.js:19-24`), а смену режима MCP вынести в `shared-core` как чистую функцию `applyMcpModeToServerContainer(doc, mode)`; `writeDshGlobalSwitch`/`writeDshProjectSwitch` удалить.

### 3.2 Ядро против своих предшественников

| Функция | Ядро | Копия | Различие |
| :--- | :--- | :--- | :--- |
| `parseFrontmatter` | `shared-core/index.cjs:88` | `fsUtils.js:544` | BOM, цифровые индикаторы блока (`>2`/`|2`), `{}` vs `undefined`, HTML-комментарии |
| `writeFileAtomicSync` | `:47` (UUID, EPERM/EACCES/EBUSY, проброс) | `fsUtils.js:1271` (pid+`Date.now()`, глотает ошибку) | коллизия tmp-имени в одну мс; разный формат JSON (`\n` есть/нет) |
| `stripFrontmatter` | `:125` | `dsh/host/util.js:211` | побайтовая копия; используется в `host/skills.js:41`, `host/manager.js:935` |
| `canonicalPath` | `:39` | `dsh/host/util.js:45` | ядро приводит аргумент через `String()` |
| `writeJsonAtomicSync` | `:75` | `dsh/host/util.js:141` | третья реализация temp+rename |
| `DEDICATED_MCP_FILES` | `:21` | `dshAdapter.js:273`, `catalog.js:150`, `engineOracle.js:47`, `fsUtils.js:978`, `scanners.js:1417` | три места теряют `.mcp.json` → набор не детектируется |
| `SOURCES_VERSION`/`MANIFEST_VERSION` | — | `dshAdapter.js:19-20` и `catalog.js:12-13` | два источника для одного формата |
| `RULE_PER_FILE_BYTE_LIMIT` | `fsUtils.js:649` | `webview/js/cards.js:435,447` (`24000`) | подпись «24 / N КБ (X %)» начнёт врать |

### 3.3 RPC против HTTP: одна операция — две реализации

`webview-rpc.js` повторяет то, что уже есть в `manager`/`routes`:

- сборка кэша: `webview-rpc.js:881` ↔ `manager.js:1457`
- метки навыков: `webview-rpc.js:516` (`actions.updateSkillFileMarks`) ↔ `routes.js:329` (`writeSkillMarks` из ядра)
- источники: `webview-rpc.js:589` (`dshAdapter.addDshSourceFolder`) ↔ `routes.js:382` (`manager.writeSources`)
- рестарт MCP: `webview-rpc.js:857` ↔ `manager.js:1335`

Итого семь `POST`-роутов `/set-enabled`, `/mcp-mode`, `/sources`, `/skill-marks`, `/rescan`, `/mcp-restart`, `/pick` **не вызываются ни одним клиентом** (`dsh/src/api.js` использует 8 других эндпоинтов; `verify-*.mjs` дёргают `handle*` напрямую, минуя `webServer`), а логика в них живёт параллельно RPC-ветке. При этом `GET /state` (и проекция `projectRow`/`buildSnapshot`) — **живые**: их вызывает клиент (`client.js:1618,2517`), а `snap.projects` используется в `webview-rpc.js:221`.

### 3.4 Три IPC-роутера с одним и тем же набором команд

| Файл | Строк | `case '…'` |
| :--- | ---: | ---: |
| `extension.js` | 1817 | 49 (1 дубль) |
| `desktop/main.js` | 1775 | 66 (2 дубля) |
| `dsh/host/webview-rpc.js` | 931 | 55 |

`togglePluginGlobal`, `createItem`, `moveItem`, `updateSkillMarks`, `savePluginMetadata`, `checkUpdates`, `changeLanguage` реализованы в каждом. Контракт команд нигде не описан единым списком: 13 команд, которые шлёт UI, не обрабатываются в `extension.js`, 16 — в DSH-RPC (часть скрыта вкладками, но часть — тихие no-op, например `openStorage`/`resolveConflict`). Часть DSH-команд (`dshOpenChatTools`, `dshOpenCreateMcpModal`, `dshTogglePanelTheme`) обрабатывается в `dsh/src/components/panel.js` — это корректно, но делает картину ещё менее явной.

### 3.5 Дубли в webview/desktop (выборка)

- `getScopeBadgeHtml` (`cards.js:70`) + два инлайн-дубля (`cards.js:597-626`, `pluginDetails.js:335-367`) — уже разошлись.
- 4-уровневая группировка Local/Global/Builtin/Plugins — `cards.js:9-64` и `activeContext.js:47-88`.
- Нормализация URL репозитория — `cards.js:108`, `pluginDetails.js:1108`, `modals.js:650`.
- `openConnectedFolder` — `controls.js:379` и `main.js:78` (побеждает `main.js`, т.к. он последний в `getWebviewScript`).
- MCP-режимы: `dsh/src/constants.js:25` (`MCP_MODE_NAMES`, только русский) ↔ `locales/translations.js:961-963` (`dshMcpMode*`, ru+en).
- UI-настройки: `DEFAULT_UI_PREFS`+`normalizeUiPrefs` в `src/ui-store.js` ↔ `manager.js:159-235`.
- `projectPathForSession` (`constants.js:110`) ↔ `currentProjectPath` (`:177`) — построчный клон.
- `buildDshWebviewInitPayload(manager, { … })` — **25 копий** одного и того же блока аргументов в `webview-rpc.js`.
- Алиас-дуэты в `desktop/main.js:1813/1827` и `1858/1873` — идентичные DSH-ветки.
- Состав пакета: `dsh/package.json files[]` ↔ `desktop/package.json` `extraResources.filter` — два ручных списка.
- Наличие монорепо: `dsh/build.mjs:89` (каталоги) ↔ `vendor.js:22` (конкретные файлы).

---

## 4. Мёртвый код

| Находка | Где | Комментарий |
| :--- | :--- | :--- |
| `scanConflicts()` | `scanners.js:50`, экспорт `:1969`, импорт `extension.js:42` | всегда `[]`, вызовов 0 |
| Неиспользуемые импорты | `scanners.js:13-27` (`areDirsIdentical`, `areFilesIdentical`, `parseFrontmatter`, `getBuiltinPaths`, `getRuntimeTarget`, `getActiveWorkflowsPath`) | по 1 вхождению = строка импорта |
| Реэкспорты без потребителей | `catalog.js:17` (`MCP_MODES`), `skills.js:12` (`frontmatterBoolean`) | |
| `writeDshGlobalSwitch` / `writeDshProjectSwitch` | `dshAdapter.js:824,840` | живут только ради `desktop/test/multi_env_and_shared_core.test.js:169,173` |
| `case 'editPluginMetadata'` + вся цепочка | `extension.js:1557`, `desktop/main.js:1631`, `webview-rpc.js:792`; `actions.js:207` `editMetadata` → `modals.js:289` → `enterHeroEditMode` (`pluginDetails.js:1154`) | UI шлёт только `savePluginMetadata` |
| `case 'dshSavePanelTheme'` | `webview-rpc.js:895` | клиент пишет тему через `POST /ui-prefs` (`panel.js:267`); ветку прогоняет только `verify-state-dir.mjs:768` — недостижимый из клиента дублирующий путь (severity низкая, покрыт тестом) |
| `case 'savePluginMetadata'` (второй) | `extension.js:1681` | недостижим (первый — 1547) |
| Поля роутера | `mcp-router.js:626` `pendingRebuildReason`, `:966` `lastFallbackDigest` | записываются, не читаются |
| `preferVendor` + экспорты `vendor.js` | `vendor.js:26-48` | опция никем не передаётся; `VENDOR_ROOT`/`MONOREPO_ROOT`/`DSH_PACKAGE_ROOT` — без внешних потребителей. **`artifactCore` — используется** (`catalog.js:33,37` обращаются к нему как к namespace), см. §11 |
| UI-остатки DSH-клиента | `ui-store.js:188` `pendingPanelTab`; `styles.css.js:75,64` (`.psx-pill-off`, `.psx-banner.psx-error`) | |
| `dsh/locale/{ru,en}.json` | 1 блок `meta`, ни одной UI-строки | **не мёртвый:** читается самим DSH (`dsh-plugin-detail` → `locale/${name}.json` для `meta.detail`), но UI-строк в нём нет — см. §11 |
| Клиентские кэши | `cards.js` — неиспользуемые i18n-ключи (по разным методикам 64–82, ≈140 строк en+ru), 26–28 неиспользуемых CSS-классов, legacy-слушатели для 4 несуществующих id (`main.js:137-157`; в том же блоке есть 2 живых листенера — удалять блок целиком нельзя) | оценка скриптовой сверкой (492 ключа на язык / 306 классов), выборочно подтверждено |
| Тесты | `desktop/test/test_helper.js` (882 строки) и `test_ui_move.js` не подключены к `run_tests.js`; `--tier=2|3|4` не находит ни одного файла и выходит с кодом 0 | ложнозелёный CI |
| Негативные assert-ы (НЕ мёртвые) | `verify-panel-render.mjs:143-145` (`!includes('SetRow')` и т.п.) | проверка идёт по **свежесобранному** `client.js`, поэтому возврат legacy-модуля в `MODULES` её уронит — рабочая регресс-защита, удалять не нужно (см. §11) |
| Устаревшая копия плагина | `E:\User\Documents\deepseek-harness\default-workspace\plugins\project-sets` | профиль DSH больше на неё не ссылается (см. §8) |

---

## 5. Хардкод вместо готовых функций и констант

| Что зашито | Где | Что уже есть |
| :--- | :--- | :--- |
| `version: '1.2.28'` | `dsh/host/mcp-pool.js:588` | `dsh/package.json` = `1.2.28-dev`; в `profile.js:18-28` есть чтение собственного манифеста. Строка уходит в `initialize` MCP-хендшейка |
| `E:\AI\plugins-corp/plugins/plugins-external` | `dsh/index.js:25`, `dsh/cordis.patch.yml:9`, `dsh/verify-store-skills.mjs:16` | публикуемый дефолт: у любого пользователя появляются чужие хранилища |
| `C:\Users\sss77\.dsh\profiles\web` | `dsh/verify-state-dir.mjs:28` | литерал вводит в заблуждение (резолвер `harnessHomeOf()` в файле уже используется, строки 97/107, и сьют от него не падает — `looksLikeProfileDir` синтаксический); реальная непортируемость сьюта — литералы `E:\AI\...` (строки 115-128, 268-286) |
| `E:\Program Files\DeepSeekHarness` | `verify-store-skills.mjs:22`, `verify-mcp-pool.mjs:276` | `DSH_HOME`/`harnessHomeOf()` |
| `24000` | `webview/js/cards.js:435,447` | `RULE_PER_FILE_BYTE_LIMIT` (`fsUtils.js:649`), уже отдаётся в payload (`scanners.js:1943`) |
| `'http://127.0.0.1:3080'` | `dshAdapter.js:51` и `desktop/main.js:1054` | `dshAdapter.getDshWebUrl()`/`DSH_WEB_URL` |
| `'brief'` | `dshAdapter.js:480` | `sharedCore.DEFAULT_GLOBAL_MCP_MODE` |
| `.dsh/sets.json` | `dshAdapter.js:269`, `desktop/main.js:260` | `manager.settings.manifestName`, `dshAdapter.getProjectManifestPath` |
| «24 часа» ×4 + недостижимый `settings.idleRebuildMs` | `mcp-router.js:13,725,732,739`, `manager.js:166` | `index.js:31-47` не содержит такого ключа — порог ненастраиваем |
| Таймауты `2000`/`15_000` | `manager.js:1036,1113,1213,71` | остальные таймауты приходят из `settings` с валидацией |
| Русские строки в клиенте | `entry-points.js:117,138`, `apply.js:159` | сервис `locale` уже читается (`constants.js:56,66`); тест закрепляет русский `aria-label` (`verify-panel-render.mjs:449`) |
| Имя пакета | `dshAdapter.js:44,176` (`@maximxr/dsh-project-sets`, `@local/…`) | `profile.js ownName()` |
| Версия в трёх манифестах + `build.bat` | inline-`node -e` в `build.bat:95` (и `:63` для desktop) — единственный синхронизатор | `npm pack`/`publish` из `dsh/` идут мимо (`prepack` = только `build.mjs`, слова `version` в нём нет). Сейчас все три манифеста **синхронны** (`1.2.28-dev`) — подтверждён риск дрейфа, а не текущее расхождение |

---

## 6. Нарушения разделения ответственности

| Модуль | Проблема |
| :--- | :--- |
| `dsh/host/webview-rpc.js` (994 строки) | одновременно: композиция HTML бандла (111-181), диспетчер ~50 RPC-команд (352-984), запуск `explorer.exe`/PowerShell (43-95), HTTP-ответы, выбор папки. Плюс **циклический импорт** `routes.js:15` ↔ `webview-rpc.js:14` (работает лишь потому, что `readRequestBody` вызывается внутри async-функций) |
| `webview/js/pluginDetails.js` | `renderPluginDetailsView` = строки 135-975 (≈840 строк, ~70 % файла) |
| `services/dshAdapter.js` | `collectDshData` — 325 строк: детект установки + резолв путей + чтение 3 JSON + скан каталогов/навыков + правила + MCP + статистика + UI-payload |
| `dsh/host/manager.js` (59 КБ) | монтирование rules/skills, обёртка `preStep`, жизненный цикл агентов, обработчики мутаций, кэши |
| `services/engineOracle.js` | спавн внешнего `agy`, два долгоживущих кэша, доменная сверка, мутация объектов сканера — в модуле, объявленном платформо-независимым |
| `webview/js/cards.js` | универсальный `renderMcpCard` ветвится по `activeRuntimeTarget === 'dsh'` и читает поля пула (`dshPoolStatus`, `dshConsumers`, `dshPoolKey`) — детали `SharedMcpPool` протекли в общий слой |
| `dsh/src/*` | после перехода на iframe+RPC остался второй UI-слой (4 точки входа, свой `ChatToolsModal`, своё форматирование статуса) — не мёртвый, но граница слоёв не задокументирована |
| `services/fsUtils.js` (88 КБ) / `scanners.js` (78 КБ) | god-модули: пути + гидратация HTML + парсинг правил + I/O; в `scanners.js` при этом лежат неиспользуемые импорты |

---

## 7. Надёжность и производительность

**Надёжность**

- Неатомарные записи общих конфигов: `actions.js:409,458-459,491-492,569,590,610,632,1021`, `fsUtils.js:1803,1832`, `desktop/services/projects.js:60,111,134,268` — при этом ядро с `writeJsonAtomicSync` уже подключено (`actions.js:45`).
- Сравнение путей клиент/хост реализовано дважды с разной семантикой (`constants.js:190` переводит `/`→`\`; хост — `util.js:68` + `realpathSync`), от этого зависит дедупликация кастомных папок (`panel.js:185,192` ↔ `webview-rpc.js:402-405,423`).
- `writeFileAtomicSync` в `fsUtils` глотает **любую** ошибку и молча пишет напрямую — вызывающий код не узнаёт о сбое.

**Производительность (оценки по коду, замеров нет)**

- Каждый RPC-ответ пересобирает снапшот: `manager.snapshot()` (`webview-rpc.js:200`, результат используется лишь частично), затем `dshAdapter.collectDshData` с повторным `readdirSync` всех store-папок и чтением `plugin.json`/mcp-файлов каждого набора, а при смене языка/темы — ещё и `getWebviewScript` (10 JS + HTML + CSS с диска). На HDD это сотни мс на один тумблер; 25 копий вызова `buildDshWebviewInitPayload` умножают риск.
- `MutationObserver` без дебаунса на `documentElement` (`panel.js:153-156`) с `getComputedStyle` и `postMessage` в iframe на каждое изменение `class`/`style`.
- `dsh/host/util.js` держит RAM-кэш по `mtimeMs` — это в плюс, но кэш не разделяется с `collectDshData`, который читает те же файлы заново.

---

## 8. Замечания вне репозитория (среда DSH)

1. **Живой плагин — именно этот `dsh/`.** Профиль `web` содержит `"@maximxr/dsh-project-sets": "link:E:/_project_soft/Antigravity Plugin Manager/dsh"` (`profiles/web/package.json:23,55`) и junction в `node_modules/@maximxr/dsh-project-sets` → эта папка.
2. **Старая копия осиротела:** `E:\User\Documents\deepseek-harness\default-workspace\plugins\project-sets` больше нигде не зарегистрирована (в профиле только `@maximxr/…`), но содержит полный набор `host/*`, `client.js`, `verify-*` — это ~40 файлов мёртвого дубля плагина, который легко принять за живой.
3. **Битые симлинки в профиле:** `node_modules/@local/dsh-russian-lang-git` и `node_modules/@local/plugin-provisioner` ссылаются на несуществующие пути (rg падает на них с `os error 2`), при этом `cordis.patch.yml` содержит ряды `dsh-russian-lang-git` и `plugin-provisioner` — плагины молча не активируются.
4. `dsh/vendor/**` (≈700 КБ) сейчас **побайтово совпадает** с источниками (SHA-256 по 15 файлам), т.е. дрейфа нет; но это gitignored-артефакт, обновляемый только `build.mjs`, и `vendor/services/{actions,updater,engineOracle,scanners,fsUtils}.js` вендорятся целиком, хотя нужны лишь частично.

---

## 9. План правок по приоритетам

**P0 — баги и потеря данных (малый объём, высокая отдача)**

1. Удалить дублирующие `case` в `desktop/main.js` (1414, 1911) и `extension.js` (1681), оставив более полные ветки. Добавить в сборку проверку уникальности `case`-меток.
2. Атомарность: перевести `actions.js`, `fsUtils.js:1803/1832`, `desktop/services/projects.js` на `sharedArtifactCore.writeJsonAtomicSync`.
3. `parseFrontmatter`: удалить копию из `fsUtils.js`, использовать ядро (при необходимости — обёртка-нормализатор поверх).
4. Убрать `.dsh/sets.json`-хардкод из adapter: брать `manifestName` из `manager.settings`/`explicitPaths`.
5. Заменить `version: '1.2.28'` чтением `dsh/package.json`.

**P1 — объединение домена (средний объём)**

6. Свести мутации DSH к одному владельцу: `writeDshGlobalSwitch`, `writeDshProjectSwitch`, `add/remove/replaceDshSourceFolder`, `writeDshMcpMode(writeToFile)` → вызовы `manager.*` (или перенос логики в `shared-core` и вызов из обоих мест с валидацией и read-back).
7. Вынести `applyMcpModeToServerContainer(doc, mode)` в ядро; использовать в `catalog.writeSetMcpConfigMode` и adapter.
8. Единый резолвер профиля DSH (`looksLikeProfileDir` + приоритет профиля с пакетом) — использовать в `profile.js`, `mcp-pool.js`, `dshAdapter.js`, `desktop/main.js`.
9. Унифицировать разбор `mcp_config.json` (нормализация имён, отбраковка, `disabledTools`) — одна функция в ядре.
10. Убрать дубли из `dsh/host/util.js` (`canonical`, `stripFrontmatter`, `writeJsonAtomic`) и `DEDICATED_MCP_FILES`-литералы (5 мест).
11. Решить судьбу HTTP-поверхности плагина: удалить 7 POST-роутов без клиентов **или** свести RPC-ветки к вызову тех же `manager.handle*` и задокументировать API.

**P2 — чистота (большой объём, низкий риск)**

12. Мёртвый код: `scanConflicts`, неиспользуемые импорты `scanners.js`, реэкспорты `MCP_MODES`/`frontmatterBoolean`, поля `mcp-router`, `preferVendor`, `pendingPanelTab`, `.psx-pill-off`, `editPluginMetadata`-цепочка, legacy-DOM-слушатели, 71 i18n-ключ, 28 CSS-классов.
13. Тесты: подключить или удалить `test_helper.js`/`test_ui_move.js`; починить `--tier` (падать при 0 тестов); заменить хардкод `sss77`/`DeepSeekHarness`/`E:\AI` на `harnessHomeOf()`/`mkdtempSync`.
14. Хардкод: `24000`, `3080`, `'brief'`, `settings.idleRebuildMs`, `warmupBudgetMs`/`fiberDisposeBudgetMs`, дефолт `storeDirs` — в конфиг/ядро.
15. SRP: разбить `webview-rpc.js` (HTTP-обвязка → `host/http.js`), `renderPluginDetailsView`, `collectDshData`; вынести общие webview-хелперы (`getScopeBadgeHtml`, `buildTieredGroups`, `normalizeRepoUrl`); заменить 25 копий init-payload замыканием.
16. Перф: кэшировать снапшот/`collectDshData`/собранный HTML в рамках запроса и по `mtime`; дебаунс `MutationObserver`.
17. Документация: убрать из `dsh/cordis.patch.yml` машинные `storeDirs`, описать фактическую границу слоёв DSH-клиента в `dsh/README.md`.

---

## 10. Что осталось непроверенным

- Прогоны `npm --prefix dsh test` и desktop-тестов, реальные замеры I/O на HDD.
- Живая сессия DSH: поведение при кастомном `manifestName`, мультипрофильном `%DSH_HOME%`, ключах MCP с пробелами/точками.
- Внешние (не из монорепо) клиенты HTTP-API плагина — от этого зависит вердикт «роуты мёртвые».
- Формат путей от `pick-folder.ps1` — от него зависит реальность расхождения сравнения путей клиент/хост.
- Динамически собираемые CSS-классы/строки локализации вне `webview/js` (оценки консервативные).

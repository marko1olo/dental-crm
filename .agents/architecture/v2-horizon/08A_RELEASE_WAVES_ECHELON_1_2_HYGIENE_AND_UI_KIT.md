# 📘 Том 08A — Эшелоны I и II: Гигиена Репозитория, Живой ИИ & STT 2026/2027, UI Kit 2.0 до Нуля и 5 Экранов Первого Дня (`W01 → W14`)

> **Синхронизация шапки `2026-12-27` (`HEAD = 63b015aa4e`):** живой статус волн `W01–W14` и счётчики см. в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) (`check:i18n = 0/0` `7` локалей, `Guard-Hardener V19 205/205`, `DDL 0359 APPLIED`).
> **Навигация:** [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | **Тома:** **08A (`W01–W14`)** · [`08B (W15–W26)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) · [`08C (W27–W37)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08C_RELEASE_WAVES_ECHELON_5_6_DEPLOY_PILOT_AND_V3_ROI.md) · [`08D (W38–W42)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08D_RELEASE_WAVES_ECHELON_7_HORIZON_V4_ECOSYSTEM.md)
> **Стандарт декабрь 2026 / 2027:** Каждая волна расписана сквозным инженерным контуром (**БД PG18 ⇄ Fastify API ⇄ `@dental/shared` ⇄ React 19 / Electron / Android ⇄ Железо и Регуляторика 2026**) — с исчерпывающей глубиной по каждому слою, реальными файловыми путями, точными протоколами, граничными кейсами, 6Г-тестами и машинным DoD. Никакой шаблонной воды: каждая волна решает уникальную системную задачу продукта.

---

## ЭШЕЛОН I — Гигиена Репозитория, CI-Контракты и Живой ИИ/STT-Контур 2026/2027 (`W01–W06`)

---

### `W01` · OpenAPI 3.1 SDK Sync, Строгая Типизация Границ и CI Contract Lock (`MINE-30`)
**Приоритет:** 🔴 P0 (выполняется сразу после коммита `0340` `V3-A1..A4` и `MINE-30` `routeFactories`) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По прямому машинному замеру на диске команда `node --max-old-space-size=2048 scripts/generate-openapi.mjs --check` завершается с кодом **`EXIT 1`**. Спецификация `apps/api/openapi.generated.json` и автогенерируемый клиентский SDK `packages/shared/src/apiClient/generatedClient.ts` отстали от фактических Fastify-роутов после последних волн (`DDL 0340` `aestheticOrthoPerioRoutes.ts`, `routeFactories` рефакторинга `-349` Stream-роутов, новых контрактов `sendLocalizedApiError`, `outboxUpcasterRegistry`, `settings`, `copilot`, `medlegal`). В крупном монорепозитории на `1 700+` маршрутов дрейф между сервером и клиентом — это скрытая мина замедленного действия: фронтенд продолжает дергать устаревшие поля или полагается на молчаливый `any`, OpenAPI-документация для внешних интеграторов (`W41` `@dente/sdk`, ПроДокторов, 1С) врёт, а добавление обязательного поля на бэкенде ломает прод в клинике только в момент нажатия кнопки кассиром. Более того, часть legacy-роутов до сих пор не описывает строгий `responseSchema` или протаскивает `z.any()` / несериализованный `bigint`, что позволяет случайно вернуть наружу лишние колонки из `SELECT *` (например, внутренние хеши, техзаметки или чужие поля при джойнах), нарушая требования `152-ФЗ` / `420-ФЗ`. Задача `W01` — не просто разово прогнать скрипт генерации, а превратить OpenAPI 3.1 в непробиваемый компиляционный контракт между `apps/api`, `packages/shared`, `apps/web`, `electron/` и будущим публичным SDK.

#### II. Архитектура контрактов БД ⇄ API ⇄ Shared (сериализация `bigint`, дат и ошибок)
На границе `PostgreSQL 18 ⇄ Drizzle ORM ⇄ Fastify JSON` существуют три классических источника несоответствия типов, которые обязаны быть унифицированы в `W01` до генерации OpenAPI:
1. **Денежные суммы и 64-битные идентификаторы (`BIGINT`):** В JSON Schema / OpenAPI 3.1 нет нативного типа `bigint`. Все поля `*Kopecks`, `amountKop`, `balanceKop`, `fileSizeBytes` в response-схемах Zod обязаны описываться единым типом `zBigIntWireOutput` из `packages/shared/src/schemas/moneyWire.ts` (строка цифр `/^-?\d+$/` с OpenAPI-аннотацией `format: "int64-string"` или безопасный `integer` только там, где верхняя граница математически не превышает `2^53 - 1`, но для денег — единый стандарт без сюрпризов). Ни один Fastify-роут не смеет возвращать сырой JS `bigint` без прогона через DTO-сериализатор до `reply.send()`.
2. **Даты и время (`TIMESTAMPTZ` vs `DATE`):** В OpenAPI 3.1 моменты времени всегда имеют `type: "string", format: "date-time"` (строгий ISO-8601 с `Z` или явным смещением), а чистые календарные даты (`birthDate`, `scheduleDate`, `fiscalShiftDate`) — строго `type: "string", format: "date"` (`YYYY-MM-DD`). Смешение этих двух форматов в спецификации ломает генерацию клиентов и вызывает баги смещения дня рождения в других часовых поясах (`W16`).
3. **Единый конверт ошибок (`StructuredApiErrorEnvelope` из `I18N-03`):** Каждый маршрут в `openapi.generated.json` обязан ссылаться на единый `$ref: "#/components/schemas/StructuredApiErrorEnvelope"` для ответов `400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`, содержащий `{ ok: false, error: { code, message, params?, retryable?, recoveryAction?, fieldErrors? } }`. Это позволяет сгенерированному клиенту `generatedClient.ts` автоматически типизировать все бизнес-ошибки (`SLOT_CONFLICT`, `CURRENCY_MISMATCH`, `DLP_THRESHOLD_EXCEEDED`) без ручного `as any` на фронте!

#### III. Архитектура Бэкенда (`routeRegistrar.ts`, `routeFactories.ts`, `generate-openapi.mjs`)
Генератор `scripts/generate-openapi.mjs` поднимает экземпляр Fastify-приложения в режиме schema-introspection (без поднятия сетевого порта и без подключения к внешней сети), регистрирует 100% плагинов и роутов через `routeRegistrar.ts`, извлекает метаданные `method`, `url`, `schema` (`params`, `querystring`, `body`, `response`, `headers`), `tags`, `operationId`, `security` и строит детерминированно отсортированный `apps/api/openapi.generated.json` (алфавитная сортировка путей и ключей, чтобы `git diff` никогда не шумел от случайного порядка ключей!).
Критичное требование к `generate-openapi.mjs`: перевести генератор в **строгий режим `zero-warnings`**. Сейчас генератор молча проглатывает или печатает в `stderr` предупреждения о роутах с дублирующимися `operationId`, отсутствующей `response[200/201]` схемой или использованием `z.any()`. В рамках `W01` нужно:
- Составить полный список всех роутов с warnings;
- Починить каждый проблемный роут непосредственно в `apps/api/src/routes/**` (указав явный `operationId` по единому стандарту `<domain>_<resource>_<verb>`, заменив `z.any()` на явный `z.object(...).strict()` или дискриминированный `z.discriminatedUnion(...)`);
- Вывести явную матрицу покрытия: `totalRoutes`, `typedResponseRoutes`, `warningsCount`. Если `warningsCount > 0` при флаге `--strict` (включённом в `--check`), скрипт завершается с `EXIT 1`.
Особое внимание — на `apps/api/src/core/routeFactories.ts`: `defineTenantQuery`, `defineTenantMutation`, `defineStreamRoute`, `definePublicRoute` и `defineWebhookRoute` должны гарантированно пробрасывать `schema` и метаданные `operationId`/`summary`/`tags` в Fastify `fastify.route(...)` (в `c373b146` уже добавлен опциональный `schema` на `TenantQueryRouteSpec`/`TenantMutationRouteSpec` — нужно убедиться, что `generate-openapi.mjs` читает его с каждого из `1 700+` маршрутов без потерь!).

#### IV. Архитектура Фронтенда & Связки (`@dental/shared` ⇄ `apps/web` ⇄ `electron/`)
Файл `packages/shared/src/apiClient/generatedClient.ts` является единственным источником истины для типизированных HTTP-вызовов. После генерации необходимо выполнить полный цикл сборки `npm run build -w @dental/shared`, чтобы обновились `.d.ts` и скомпилированные `.js` файлы в `packages/shared/dist/`. В `apps/web/src/**` и `apps/api/src/**` проверить все места, которые импортируют типы из `@dental/shared/apiClient`: если смена `any` на строгий тип вскрыла существующие баги (например, обращение к переименованному полю ответа или отсутствие проверки `undefined`), эти баги правятся сразу в рамках `W01` (по правилу бойскаута), а не глушатся кастами! В `generatedClient.ts` каждый мутирующий метод (`POST`, `PUT`, `PATCH`, `DELETE`) обязан принимать опциональный `idempotencyKey?: string` и автоматически генерировать UUIDv7 в транспорте, если ключ не передан явно. Также убедиться, что клиент пропускает ответы через `parseJsonResponse` / `readApiErrorMessage` (из `1322ec04`), а не сырой `res.json()`.

#### V. Пошаговый инженерный план реализации
1. **Замер ДО:** Запустить `node --max-old-space-size=2048 scripts/generate-openapi.mjs --check` и сохранить полный список расхождений и предупреждений в лог.
2. **Аудит детерминизма генератора:** Прочитать `scripts/generate-openapi.mjs` целиком через `read_file`, проверить сортировку `paths`, `components.schemas`, `tags`, обработку `zod-to-json-schema`, поддержку `z.bigint()`/`z.date()`/`z.discriminatedUnion()`.
3. **Разбор предупреждений по роутам:** Сгруппировать все предупреждения (`missing response`, `duplicate operationId`, `z.any()`, `unconvertible zod transform`) по доменным папкам `apps/api/src/routes/**`.
4. **Лечение исходных схем в `apps/api/src/routes/**`:** Батчами по 10–15 файлов открыть роуты, заменить `z.any()` / отсутствующие response-схемы на точные Zod-схемы (с привязкой к фактическому DTO, который возвращает сервис — перепроверять реальный код сервиса, а не гадать!).
5. **Унификация `StructuredApiErrorEnvelope`:** Вшить единую схему ошибок `4xx/5xx` в OpenAPI `components.schemas` и в генератор клиентских методов `generatedClient.ts`.
6. **Полная перегенерация:** Выполнить `node --max-old-space-size=2048 scripts/generate-openapi.mjs` и проинспектировать `git diff --stat` по `openapi.generated.json` и `generatedClient.ts`.
7. **Пересборка `@dental/shared`:** Выполнить `npm run build -w @dental/shared` + `npm run typecheck -w @dental/shared`.
8. **Сквозная проверка компиляции монорепо:** Выполнить `npm run typecheck -w @dental/api` и `npm run typecheck -w @dental/web` (с `--max-old-space-size=6144` под Windows!). Починить все вскрывшиеся несоответствия типов на фронтенде и бэкенде.
9. **Установка CI и Pre-Commit замка:** В `scripts/hooks/pre-commit` добавить условную проверку `openapi:check` при наличии изменённых файлов в `apps/api/src/routes/**` или `packages/shared/src/schemas/**`; в `.github/workflows/*.yml` добавить обязательный job `openapi-contract-lock`.
10. **Финальная перепроверка `--check`:** Убедиться, что повторный запуск `node --max-old-space-size=2048 scripts/generate-openapi.mjs --check` идемпотентен и даёт `EXIT 0` без изменения единого байта на диске!

#### VI. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** редактировать `apps/api/openapi.generated.json` или `packages/shared/src/apiClient/generatedClient.ts` руками — любое ручное изменение мгновенно сломает идемпотентность `--check` и будет затёрто!
- **Запрещено** обходить warnings путём добавления роутов в `excludeFromOpenApi: true` — исключаться могут только внутренние `/internal/metrics` или `/debug/*` (если они закрыты в проде).
- **Запрещено** запускать `generate-openapi.mjs` без `--max-old-space-size=2048` под Windows — при `1 700+` маршрутов дефолтная куча Node.js может упасть с `FATAL ERROR: Reached heap limit`.
- **Запрещено** делать `npm run typecheck -w @dental/web` без предварительного `npm run build -w @dental/shared` — TypeScript подхватит старый `.d.ts` из `dist/` и выдаст ложно-зелёный результат!
- **Запрещено** включать `additionalProperties: true` на публичных response-схемах — Fastify `fast-json-stringify` при строгом `additionalProperties: false` физически вырезает лишние неавторизованные колонки БД, работая как дополнительный DLP-предохранитель по `152-ФЗ`!
- **Граничные кейсы:** (1) Роуты с `multipart/form-data` (загрузка DICOM, фотопротокола, STL, импорт CSV) должны иметь корректный `content: { "multipart/form-data": ... }`, а не ломать JSON-схему; (2) Роуты SSE (`text/event-stream`) и бинарного скачивания (`application/pdf`, `application/octet-stream`, `application/xml` в `CP1251` для ФНС) должны явно декларировать свой `content-type`, чтобы `generatedClient` не пытался делать на них `res.json()`; (3) Запускаемость `generate-openapi.mjs` без живого PostgreSQL (генератор обязан работать в оторванном CI-контейнере без поднятой БД!).

#### VII. 6Г-Тестирование и Машинный DoD
- Написать/обновить реальный тест `scripts/tests/generate-openapi.test.mjs`: валидация `apps/api/openapi.generated.json` парсером OpenAPI 3.1, проверка отсутствия дублирующихся `operationId`, проверка наличия критических маршрутов (`DDL 0340` aesthetic/perio/ortho, `outbox`, `fiscal`, `patients`, `schedule`), проверка, что `generatedClient` реально компилируется и экспортирует типизированные методы.
- **Машинный DoD:** `node --max-old-space-size=2048 scripts/generate-openapi.mjs --check` → **`EXIT 0 (0 warnings)`**; `npm run build -w @dental/shared` → `EXIT 0`; `npm run typecheck -w @dental/api && npm run typecheck -w @dental/web` → **`0` ошибок**; `scripts/tests/generate-openapi.test.mjs` → **`PASS`**; `check:diff` & `check:encoding` → **`PASS`**.

---

### `W02` · ✅ DONE (`2026-12-14`, `338 → 201`, потолок `<= 205`) · Тотальная Санация `scripts/` (`MINE-28`)
**Приоритет:** 🟠 P1 | **DDL:** Нет | **Фактический остаток после аудита зависимостей:** `201` файл (`106` защищённого ядра `check*`/`tests/`/`seed*`/`lib/` + `77` runtime `smoke-*` из `package.json` + `12` runtime `scripts/lib/` + `6` доменных утилит) — зафиксировано в [`check-scripts-budget.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/check-scripts-budget.mjs) (`MAX_SCRIPTS_CEILING = 205`) + [`canonicalScriptsIntegrity.test.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/tests/canonicalScriptsIntegrity.test.mjs).

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По прямому машинному подсчёту `release_waves_census.cjs` (`2026-12-10`) в каталоге `scripts/` скопилось **`1 713` файлов**, что превратило папку инструментов в гигантскую свалку одноразовых артефактов ранних волн: **`1 084`** одноразовых скриптов скриншотинга (`capture-*`, `proof-*`, `shot-*`, `xray-*`), **`257`** разовых `smoke/test` утилит и **`307`** одноразовых патч-скриптов (`fix-*`, `migrate-tmp-*`, `patch-*`). Полезного, поддерживаемого системного ядра в `scripts/` всего **`~65–75` файлов**: `30` статических чекеров (`check-*.mjs`), `23` аудитора (`audit-*.mjs`, `quality-ratchet.mjs`, `dice-audit.mjs`), `12` утилит БД/сидов (`db-*.mjs`, `seed-*.mjs`), генератор `generate-openapi.mjs` и единый браузерный движок `visual-harness.mjs`.
Бизнес- и инженерная цена этого мусора огромна: каждый поиск `rg`/`batch_search` и индексация `codebase-memory` перемалывают 1 600+ мёртвых файлов; субагенты (особенно Hydrogen) регулярно натыкаются на устаревший `scripts/capture-odontogram-v2.mjs` с битыми селекторами вместо канонического `visual-harness.mjs`; `check:encoding` и `check:dynamic-imports` тратят лишние секунды на каждом коммите; в `package.json` висят мёртвые алиасы.

#### II. Архитектура Канонического Ядра `scripts/` (Целевая Структура `<= 75` файлов)
После санации каталог `scripts/` должен стать кристально понятным и организованным в 5 чётких групп без единого одноразового файла:
1. **`scripts/check-*.mjs` (`<= 32` файла):** Статические и AST-гейты качества (`check-encoding`, `check-staged-safety`, `check-ui-purity`, `check-backend-rot`, `check-route-factories`, `check-doors`, `check-buttons`, `check-css-tokens`, `check-react-hooks`, `check-fetch-response-guard`, `check-dynamic-imports`, `check-applogic-stub-overrides`, `check-model-licenses`, `check-med-device-redlines`, `check-ui-xray`, `check-i18n-coverage`, `check-bundle-budget`, `check-15-dod-gates`).
2. **`scripts/audit-*.mjs` + `quality-ratchet.mjs` + `dice-audit.mjs` (`<= 12` файлов):** Глубокие аудиторы долга и безопасности. Устаревшие одноразовые `audit-wave14-*.mjs` удаляются.
3. **`scripts/visual-harness.mjs` + `scripts/visual-presets.json` (`2` файла):** Универсальный Playwright-движок съёмки 4-State PNG + DOM X-Ray телеметрии для всех ~70 экранов, заменяющий все **`1 084`** одноразовых `capture-*.mjs`!
4. **`scripts/db-*.mjs`, `scripts/seed-*.mjs`, `scripts/generate-openapi.mjs`, `scripts/upload-proofs-s3.mjs` (`<= 14` файлов):** Инфраструктура БД, сидов, OpenAPI и S3-пруфов.
5. **`scripts/hooks/` + `scripts/tests/` + `scripts/lib/` (`<= 15` файлов):** Git-хуки (`pre-commit`), unit-тесты самих скриптов и общие хелперы (например, `visualProofEngine.mjs`).

#### III. Архитектура Безопасного Графа Зависимостей (Zero-Breakage Audit)
Главная опасность при массовом удалении `1 635+` файлов — случайно зацепить файл, который вызывается из `package.json`, `.github/workflows/*.yml`, `scripts/hooks/pre-commit`, Playwright-конфига, Vitest/Node тестов внутри `apps/` или импортируется (транзитивно!) из одного из канонических чекеров. Поэтому удаление запрещено выполнять по слепой маске имени! Вместо этого строится **машинный граф достижимости `REACHABLE_CANONICAL`**:
- **Корни графа (Roots):** все пути `scripts/...`, найденные регулярным поиском в `package.json`, `apps/*/package.json`, `packages/*/package.json`, `.github/workflows/**`, `scripts/hooks/**`, `scripts/tests/**`, `apps/**/__tests__/**`, `apps/**/tests/**`, `.agents/COMMANDS_AND_TESTS.md`, а также все `scripts/check-*.mjs`, `quality-ratchet.mjs`, `dice-audit.mjs`, `generate-openapi.mjs`, `visual-harness.mjs`, `db-*.mjs`, `seed-*.mjs`.
- **Транзитивное замыкание (BFS по AST/импортам):** Скрипт-анализатор парсит `import ... from`, `export ... from`, `require(...)` и `exec/spawn("node", ["scripts/..."])` внутри каждого файла из `Roots`, рекурсивно добавляя все локальные модули (`scripts/lib/**`, `scripts/helpers/**`) в неприкосновенный `KEEP_SET`.
- **Консолидация уникальных пресетов:** Прежде чем удалять `1 084` `capture-*` скриптов, из самых свежих 20 скриптов (последние 14 дней по `git log`) извлекаются уникальные маршруты, `hash`-адреса, триггеры модалок и табов (`#patients`, `#schedule`, `#radiology`, `#orthodontics`, `#settings`, `warranty-picker`, `cbct-darkroom`) и переносятся в декларативный конфиг `scripts/visual-presets.json`, который читает `scripts/visual-harness.mjs --preset=<name>`.

#### IV. Связки с CI, Git-хуками и Документацией
После удаления мёртвых скриптов проверяется каждый скрипт в корневом `package.json`: все команды вида `"capture:wave42-old": "node scripts/capture-wave42-old.mjs"` удаляются или заменяются единым `"proof:capture": "node scripts/visual-harness.mjs"`. В `.agents/COMMANDS_AND_TESTS.md` обновляется таблица живых команд, чтобы каждый будущий субагент с первой секунды знал ровно 1 правильный способ запуска съёмки, аудита, генерации OpenAPI и сидов. Также в `scripts/check-staged-safety.mjs` (или `check-backend-rot.mjs`) добавляется мягкое правило-предохранитель: **запрещено коммитить новые одноразовые файлы `scripts/capture-*.mjs`, `scripts/tmp-*.mjs`, `scripts/patch-*.mjs`** — новые экраны добавляются декларативно в `scripts/visual-presets.json`!

#### V. Пошаговый инженерный план реализации
1. **Замер ДО:** Зафиксировать точное количество файлов в `scripts/` (`1 713`) и их разбиение по префиксам.
2. **Построение графа `KEEP_SET`:** Написать временный Node-скрипт в `<scratch>/`, который соберёт все ссылки на `scripts/` по всему репозиторию + рекурсивно раскроет все `import`/`require` внутри `scripts/`.
3. **Аудит последних 20 `capture-*` скриптов:** Проверить, какие уникальные экраны или хитрые клики входа в них использовались, и перенести их в `scripts/visual-presets.json` + проверить работу `node scripts/visual-harness.mjs --list-presets`.
4. **Ревизия `package.json`:** Удалить мёртвые npm-скрипты, ссылавшиеся на одноразовые файлы; проверить все оставшиеся скрипты `package.json` на существование целевого файла на диске!
5. **Пакетное удаление хлама (`~1 635` файлов):** Удалить строго те файлы, которые НЕ входят в `KEEP_SET` (список путей сдаётся L1 для чистого коммита `--only` без затрагивания других папок).
6. **Обновление `scripts/check-staged-safety.mjs`:** Добавить предупреждение/блок на добавление новых одноразовых `scripts/capture-*.mjs` / `scripts/tmp-*.mjs` (чтобы свалка никогда не выросла снова!).
7. **Обновление `.agents/COMMANDS_AND_TESTS.md`:** Актуализировать реестр всех канонических команд.
8. **Тотальный прогон всех оставшихся чекеров и тестов скриптов.**

#### VI. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** удалять `scripts/quality-ratchet.mjs`, `scripts/dice-audit.mjs`, `scripts/generate-openapi.mjs`, `scripts/visual-harness.mjs`, любые `scripts/check-*.mjs`, `scripts/db-*.mjs`, `scripts/seed-*.mjs`, `scripts/hooks/**` или `scripts/tests/**`!
- **Запрещено** удалять внутренние хелперы из `scripts/lib/` или `scripts/utils/`, не проверив транзитивные импорты всех файлов `KEEP_SET` (включая динамические `await import('./lib/' + name)`!).
- **Запрещено** ломать запуск `npm run check:*` в Windows PowerShell (пути с обратными/прямыми слэшами и пробелами).
- **Граничные кейсы:** (1) Тест внутри `apps/api/src/tests/**` может вызывать `execFileSync('node', ['scripts/some-helper.mjs'])` — поэтому поиск корней обязан сканировать и `apps/**`, и `packages/**`, и `electron/**`; (2) `scripts/visual-harness.mjs` обязан уметь принимать и `--preset=<id>`, и `--all` для 70-Screen матрицы `W30`.

#### VII. 6Г-Тестирование и Машинный DoD
- Написать тест `scripts/tests/canonicalScriptsIntegrity.test.mjs`, который читает `package.json` и `.github/workflows/*.yml`, извлекает каждый упомянутый файл `scripts/...` и проверяет `fs.existsSync(file)` + валидность синтаксиса (`node --check`).
- **Машинный DoD:** Общее число файлов в `scripts/` **`<= 75`** (с `1 713`); `canonicalScriptsIntegrity.test.mjs` = **`PASS`**; все системные гейты (`check:ratchet -- --no-tighten`, `check:ui-purity`, `check:backend-rot`, `check:route-factories`, `check:doors`, `check:encoding`, `check:fetch-response`, `check:dynamic-imports`, `check:model-licenses`, `check:med-device-redlines`, `audit:dice`) = **`EXIT 0`**.

---

### `W03` · Вынос `1.76 ГБ` `docs/proofs/` из Git, Авторотация и S3-Архив Пруфов (`MINE-28`)
**Приоритет:** 🟠 P1 | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По инструментальному замеру в директории `docs/proofs/` накоплено **`9 219` файлов общим размером `1 761.5 МБ`** — это около **95% веса всего рабочего дерева** репозитория! Каждая UI-волна с 4-State PNG добавляет по 10–40 МБ бинарных изображений в Git. Последствия уже ощущаются ежедневно: `git status`, `git add` и `git push` тормозят или рвутся по таймауту; клонирование репозитория новым разработчиком или CI-раннером выкачивает гигабайты одноразовых скриншотов; `check:encoding` вынужден фильтровать тысячи лишних путей. При этом сами доказательства визуального качества (4-State PNG, Darkroom скриншоты, JSON-телеметрия DOM X-Ray) критически нужны для двойной перепроверки L1/критиков и для витрины продукта.

#### II. Архитектура Двухуровневого Хранения Визуальных Пруфов
Вместо свалки всех скриншотов в Git внедряется строгое разделение на два контура:
1. **В Git-репозитории (легковесно, `< 15 МБ` суммарно):**
   - `docs/screenshots/showcase/*.png` — строго **`<= 30` эталонных оптимизированных скриншотов** главных экранов продукта (Расписание PC/Mobile, Одонтограмма 2.5D, КЛКТ Darkroom, Касса, Студия документов, Настройки, Портал пациента) для README, инвесторов и визуального регресс-эталона;
   - Текстовые/JSON отчёты проверок (`docs/proofs/**/DEFECT_LEDGER.json`, `docs/proofs/**/xray-summary.json`, `docs/proofs/**/capture_metrics.json`, `docs/proofs/**/*.md`) — весят килобайты, отлично диффаются в Git и хранят полную историю метрик DOM X-Ray (`0` клиппинга, `0px` скролла, `0` ошибок консоли).
2. **Вне Git (локально в `.gitignore` + облачный S3 Selectel/Yandex Cloud `ru-central1`):**
   - Все рабочие PNG/JPG/WebP прогоны (`docs/proofs/**/*.png|jpg|jpeg|webp`) добавляются в `.gitignore`;
   - После успешного прогона `visual-harness.mjs` и вердикта `2× flash`-критиков скриншоты при передаче флага `--upload` улетают в S3 бакет `dente-proofs` по структуре `s3://dente-proofs/<YYYY-MM-DD>/<short_sha>/<domain>/<shot>.png` с автоматической генерацией компактного Markdown-индекса ссылок `docs/proofs/<domain>/PROOF_LINKS.md` (который уже весит 2 КБ и коммитится в Git!);
   - Локальная авторотация в `visual-harness.mjs` автоматически удаляет старые локальные PNG в `docs/proofs/` старше `7` дней (настраивается `--retention-days=7`), чтобы диск разработчика/CI не забивался.

#### III. Архитектура `scripts/upload-proofs-s3.mjs` (Zero Heavy Dependencies & Zero Secrets)
Скрипт `scripts/upload-proofs-s3.mjs` должен работать на голом Node.js 22/24 (`crypto.createHmac`, `fetch`, `fs/promises`) с честной реализацией **AWS Signature Version 4 (SigV4)** (совместимой с Selectel S3, Yandex Object Storage, MinIO и AWS S3), либо через существующий S3-клиент монорепо, без добавления 50 МБ лишних npm-пакетов.
- **Конфигурация строго через ENV:** `DENTE_PROOFS_S3_ENDPOINT`, `DENTE_PROOFS_S3_REGION`, `DENTE_PROOFS_S3_BUCKET`, `DENTE_PROOFS_S3_ACCESS_KEY`, `DENTE_PROOFS_S3_SECRET_KEY`, `DENTE_PROOFS_S3_PUBLIC_BASE_URL`. При отсутствии ключей в локальной среде скрипт не падает молча и не подставляет фейковые URL, а выдаёт ясный `EXIT 2` с инструкцией, какие переменные окружения нужны, либо в режиме `--dry-run` печатает план загрузки.
- **Параллелизм и ретраи:** Ограниченный пул `concurrency = 4`, экспоненциальный backoff (3 попытки при `5xx`/`ECONNRESET`), дедупликация по `ETag`/`SHA-256` (не перезаливать уже загруженный идентичный файл), корректный `Content-Type: image/png` и `Cache-Control: public, max-age=31536000, immutable`.

#### IV. Пошаговый инженерный план реализации
1. **Отбор эталонной витрины (`<= 30` PNG):** Просмотреть лучшие актуальные скриншоты ключевых экранов и скопировать их в `docs/screenshots/showcase/` с понятными именами (`schedule-pc-light.png`, `odontogram-25d-dark.png`, `cbct-darkroom-implant.png` и т.д.).
2. **Обновление `.gitignore`:** Добавить игнорирование `docs/proofs/**/*.png`, `docs/proofs/**/*.jpg`, `docs/proofs/**/*.jpeg`, `docs/proofs/**/*.webp`, с явным сохранением `!docs/proofs/**/*.json` и `!docs/proofs/**/*.md`.
3. **Реализация `scripts/upload-proofs-s3.mjs`:** Написать чистый, тестируемый модуль с DI-транспортом `uploadFn` / `fetchImpl` (чтобы 6Г-тест гонял реальную подпись SigV4 и пайплайн без доступа в интернет!).
4. **Интеграция в `scripts/visual-harness.mjs`:** Добавить флаги `--upload` и `--prune-older-days=7`; при прогоне сохранять JSON-метрики рядом с PNG, а при `--upload` создавать `PROOF_LINKS.md`.
5. **Очистка индекса Git (строго L1 в отдельном окне):** После ревью и подтверждения Создателя L1 выполняет `git rm -r --cached docs/proofs/*.png` (не трогая историю `git filter-repo` и не удаляя файлы с локального диска до загрузки в S3!).

#### V. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** вшивать реальные или тестовые S3-ключи, бакет-пароли или внутренние IP в `upload-proofs-s3.mjs`!
- **Запрещено** субагентам запускать `git filter-repo` / `git rebase` / `git push --force` — переписывание истории `main` запрещено!
- **Запрещено** удалять JSON-артефакты (`DEFECT_LEDGER.json`, `xray-summary.json`, `capture_metrics.json`) и `docs/screenshots/showcase/*.png`!
- **Граничные кейсы:** (1) Windows-пути с `\` обязаны нормализоваться в POSIX `/` для S3 Object Key; (2) Кириллица или пробелы в именах файлов корректно URL-кодируются в SigV4 Canonical URI (иначе S3 вернёт `SignatureDoesNotMatch`!); (3) Пустая директория без PNG возвращает чистый `0 uploaded` без ошибки.

#### VI. 6Г-Тестирование и Машинный DoD
- Unit-тест `scripts/tests/upload-proofs-s3.test.mjs`: прогон реального `SigV4` подписанта на эталонных тестовых векторах, проверка Windows-путей, фильтрации `.png` vs `.json`, ретрая при `503`, отказа при пустых ENV и корректного `--prune` файлов старше 7 дней во временной директории.
- **Машинный DoD:** `upload-proofs-s3.test.mjs` = **`PASS`**; новые PNG в `docs/proofs/` не появляются в `git status`; `docs/screenshots/showcase/` содержит `<= 30` эталонов; `check:encoding` & `check:diff` = **`PASS`**.

---

### `W04` · Живой `Sealed AI Gateway Relay` & `ModelManifestV2` CDN (`MINE-08 / MINE-24 / MINE-34`)
**Приоритет:** 🔴 P0 (невозможность кражи платформенных LLM-ключей из `.exe`/`.apk` + защита от сбитой CMOS-батарейки ПК клиники) | **DDL:** Нет (Control Plane `apps/cloud-relay`)

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
В основном API (`d7fb4e24a3`) уже написана клиентская половина: `apps/api/src/ai/modelManifestV2.ts` и `GET /api/ai/models/availability` умеют верифицировать Ed25519-подпись манифеста и вычислять `clockOffsetMs` (`MINE-24`). Однако серверная половина в `apps/cloud-relay` до сих пор не имеет живых боевых эндпоинтов выдачи `ModelManifestV2` и проксирования AI-запросов (`Sealed AI Gateway`). Без живого релея возникают три смертельные угрозы при релизе `.exe`/`.apk`:
1. Если вшить платформенные ключи Gemini/OpenAI/YandexGPT/GigaChat в `.exe` клиники — их вытащат за 2 минуты через `strings` или `mitmproxy` и сожгут наш баланс на десятки тысяч долларов;
2. Если у провайдера устарела модель (например, сменился ID `gemini-*` или URL весов `GigaAM-v3`), все оффлайн-клиники останутся со сломанным ИИ до переустановки `.exe` — без `ModelManifestV2` невозможно удалённо и безопасно обновлять каталог моделей и STT-пакетов;
3. На старых ПК клиник с севшей батарейкой CMOS системные часы часто отстают на 2–48 часов (`MINE-24`): без автокалибровки `serverNowIso` любая HMAC-nonce авторизация на релее будет вечно падать с `401 Unauthorized`!

#### II. Архитектура Zero-PHI Проксирования и Криптопротокола (`apps/cloud-relay`)
`apps/cloud-relay` разворачивается строго в изолированном Zero-PHI периметре (`W27`, имеет доступ только к БД лицензий `dente_control_plane`, физически отрезан от медБД `dente_tenant_med`!):
- **Нулевое хранение ПДн (`0 PHI at rest`):** Релей работает как чистый потоковый транзитный прокси (Zero-Retention). Тексты промптов, жалоб пациентов, снимки и аудиопотоки **НИКОГДА** не пишутся на диск, в БД `dente_control_plane`, в Redis или в `pino`-логи! В БД пишутся только обезличенные счётчики биллинга (`licenseId`, `modelId`, `promptTokens`, `completionTokens`, `audioSeconds`, `costMicroUsd`, `timestampUtc`).
- **Криптографическая аутентификация клиники:** Каждая установка клиники при активации лицензии получает пару ключей Ed25519 (приватный ключ защищён DPAPI/Keychain локально, публичный хранится в `dente_control_plane`). Каждый запрос на `POST /ai-gateway/*` несёт заголовки: `X-Dente-License-Id`, `X-Dente-Timestamp` (unix sec), `X-Dente-Nonce` (UUIDv7), `X-Dente-Signature` (Ed25519 подпись от `METHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256(BODY)`). Релей проверяет подпись, проверяет уникальность `Nonce` в скользящем окне `BoundedTtlMap` (против Replay-атак!), проверяет допуск `|serverNow - clientTs| <= 300s`.
- **Автокалибровка CMOS (`MINE-24`):** Каждый ответ релея — включая `200`, `304`, `401 CLOCK_SKEW_EXCEEDED` и `GET /manifests/model-manifest-v2.json` — содержит заголовок `X-Dente-Server-Time` и поле `serverNowIso`. Если клиент получает `401 CLOCK_SKEW_EXCEEDED`, `cloudRelayClient.ts` однократно пересчитывает `clockOffsetMs = Date.parse(serverNowIso) - Date.now()`, переподписывает запрос с скорректированным временем и повторяет его прозрачно для врача!

#### III. Архитектура `ModelManifestV2` (Anti-Rollback + Российский CDN STT-весов)
Эндпоинт `GET /manifests/model-manifest-v2.json` отдаёт подписанный приватным ключом релея (`Ed25519`) JSON-документ:
- `manifestSeq: number` (строго монотонно растущее целое число — клиент сохраняет `lastVerifiedManifestSeq` и **жёстко отвергает** любой манифест с `seq < lastVerifiedManifestSeq`, закрывая rollback-атаки!);
- `serverNowIso: string`, `validUntilIso: string`;
- `llmRoutes`: актуальные маршруты моделей для ролей `smart`, `lite`, `vision`, `rf_smart` (`YandexGPT`, `GigaChat`), `rf_lite`, лимиты токенов и флаги доступности;
- `sttPackages`: актуальный каталог локальных пакетов конца 2026 (`silero-vad-v5`, `gigaam-v3-e2e-ctc-int8`, `gigaam-v4-zapformer-int8`, `moonshine-v2-multilingual-int8`) с российскими URL (`https://updates.dentecrm.ru/models/stt/...`), точным `sha256` и `sizeBytes`!

#### IV. Политика `rf_only` и 4-Уровневые Лимиты Стоимости (`MINE-02`)
- **Физический `rf_only` замок:** Если лицензия клиники или заголовок `X-Dente-Data-Residency: rf_only` требует строгой локализации РФ (152-ФЗ без трансграничной передачи), `rfPolicyRouter.ts` на уровне релея физически запрещает проксирование к зарубежным эндпоинтам (`api.openai.com`, `generativelanguage.googleapis.com`), разрешая только российские API (`YandexGPT`, `GigaChat`, `SaluteSpeech`) и возвращая `403 RF_ONLY_POLICY_VIOLATION` при любой попытке обхода.
- **4-Уровневая защита кошелька от зациклившегося агента:** (1) per-request max tokens & `AbortSignal.timeout(45_000)`; (2) per-minute RPM/TPM bucket per `licenseId`; (3) жёсткий дневной cap в микро-долларах/копейках для `demo` (`$0.50/день`) и настраиваемый мягкий/жёсткий лимит для `clinic_pro`; (4) глобальный аварийный предохранитель платформы (`GLOBAL_DAILY_SPEND_CAP`) с мгновенным алертом в Telegram владельцу платформы.

#### V. Пошаговый инженерный план реализации
1. **Общие контракты (`packages/shared/src/ai/modelManifestTypes.ts`):** Утвердить строгие Zod-схемы `ModelManifestV2Schema`, `SignedManifestEnvelopeSchema`, `AiGatewayUsageHeaderSchema` и коды ошибок (`CLOCK_SKEW_EXCEEDED`, `RF_ONLY_POLICY_VIOLATION`, `LICENSE_QUOTA_EXCEEDED`, `NONCE_REPLAYED`).
2. **`apps/cloud-relay/src/services/manifestSigner.ts`:** Реализация загрузки `RELAY_MANIFEST_ED25519_PRIVATE_KEY` из ENV, формирования манифеста из версионного конфига, подписи, кэширования с `ETag` и отдачи на `GET /manifests/model-manifest-v2.json`.
3. **`apps/cloud-relay/src/services/licenseAuthGuard.ts`:** Проверка Ed25519 подписи запроса, `BoundedTtlMap` анти-реплея nonce (макс. 100 000 записей, TTL 600s), проверка `clockSkew` с выдачей `serverNowIso`.
4. **`apps/cloud-relay/src/services/rfPolicyRouter.ts` & `routes/aiGateway.ts`:** Реализация потоковых SSE/JSON маршрутов `POST /ai-gateway/chat/completions`, `POST /ai-gateway/audio/transcriptions` и `POST /ai-gateway/vision/triage` с подстановкой серверных API-ключей, стримингом чанков без буферизации всего ответа в RAM и подсчётом токенов из последнего SSE-события (`usage`).
5. **`pino` Redaction Middleware:** Жестко замаскировать заголовки `authorization`, `x-api-key`, `cookie` и полностью запретить логирование `req.body` / `res.body` на всех маршрутах `/ai-gateway/*`.
6. **Связка с клиентом (`apps/api/src/ai/modelManifestV2.ts` & `cloudRelayClient.ts`):** Дописать одноразовый авто-ретрай при `401 CLOCK_SKEW_EXCEEDED` с пересчётом `clockOffsetMs` и убедиться, что `BYOK`-клиники ходят мимо релея напрямую через `ClinicSecretVaultService`.

#### VI. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **АБСОЛЮТНЫЙ БАН** на запись текстов сообщений, диагнозов, ФИО, снимков или аудио на диск/в БД/в логи `apps/cloud-relay` (`0 PHI at rest`!) — иначе релей превращается в неаттестованное хранилище медтайны по 420-ФЗ!
- **Запрещено** отправлять клиентские BYOK-ключи провайдеров на `cloud-relay` — клиентские ключи никогда не покидают периметр клиники!
- **Запрещено** при SSE-стриминге буферизовать весь поток ответа LLM в строку перед отправкой клиенту — проксировать `ReadableStream` чанками с `flush`, иначе врач будет ждать 15 секунд пустого экрана!
- **Граничные кейсы:** (1) Клиника оборвала соединение на середине SSE-стрима → `req.raw.on('close')` обязан мгновенно дёрнуть `upstreamAbortController.abort()`, чтобы не платить LLM за генерацию в пустоту!; (2) Повторная отправка того же `X-Dente-Nonce` через 5 секунд → `401 NONCE_REPLAYED`; (3) Сбитые часы на ПК `-3 года` → `401 CLOCK_SKEW_EXCEEDED` + `serverNowIso` → клиент мгновенно калибруется и 2-й запрос проходит `200 OK`.

#### VII. 6Г-Тестирование и Машинный DoD
- Полный набор 6Г-тестов в `apps/cloud-relay/src/__tests__/`: валидная и битая Ed25519 подпись манифеста; anti-rollback `manifestSeq 5 -> 4` (отклонение!); `MINE-24` CMOS clock skew `-7200s` -> автокалибровка -> `200 OK`; `NONCE_REPLAYED`; `rf_only` блокирует Gemini (`403`) и пропускает YandexGPT (`200`); обрыв клиента отменяет upstream `AbortSignal`; перехват логгера `pino` подтверждает **`0` байт текста промпта и `0` байт API-ключей в логах**!
- **Машинный DoD:** `apps/cloud-relay` `tsc = 0`; `100%` тестов `apps/cloud-relay` = **`PASS`**; `check:backend-rot = 0`; `check:diff` = **`PASS`**.

---

### `W05` · Голосовая ОС 2026/2027: `Silero VAD v5` + `GigaAM-v3/v4` (`sherpa-onnx` INT8) + `Moonshine v2` + Стоматологические `hotwords.txt` & `photo_triage_vision` (`V2–V5` Финал)
**Приоритет:** 🟠 P1 (лучший в мире оффлайн/онлайн голос в шумном стоматологическом кабинете на 4 ГБ ОЗУ) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и прорывные STT-бенчмарки конца 2026 года
В `HEAD` (`d7fb4e24a3`) уже заложены TS WAV-ресемплер (`16 kHz mono PCM`), DPAPI-карантин `app_data/models/stt/`, скелет менеджера весов и бэкенд `photo_triage_vision`, но система ещё не доведена до боевого идеала: (а) каталог весов не связан с реальным потоковым загрузчиком и исполнителем `sherpa-onnx`; (б) в Настройках ИИ нет простого пользовательского управления пакетами в стиле Telegram; (в) в фотопротоколе не показан результат `photo_triage_vision`.
**Ключевое архитектурное решение декабря 2026 (HuggingFace Open ASR Leaderboard + `stt-ru-benchmark`):**
1. **Основной флагман №1 везде (при наличии интернета и ключей):** **Google Gemini Live BiDi (Native Audio)** — сверхнизкая двунаправленная задержка, естественное понимание клинического контекста диалога врача и пациента. **ВСЕ локальные on-device модели и РФ-облако (`SaluteSpeech / Yandex SpeechKit v3`) работают строго как умный автоматический fallback**, когда Gemini Live BiDi недоступен (офлайн-режим клиники, обрыв сети, либо включена политика `rf_only`)!
2. **Топ-каскад лучших мировых Open-Weights моделей с HuggingFace (конец 2026, строго MIT / Apache 2.0, `check:model-licenses = EXIT 0`, все за гейткипером `Silero VAD v5` ~2 МБ ONNX, который вырезает шум бормашины/слюноотсоса и тишину до ASR!):**
   - **Профиль А — RU/СНГ (4 ГБ ОЗУ, CPU INT8, `sherpa-onnx`):** **`GigaAM-v3` (`e2e_ctc` / `e2e_rnnt`, 220–240M params, нативная пунктуация!)** / **`GigaAM-v4` (`Zapformer` streaming)** — всего **`210–250 МБ RAM`**, WER **`2.6%–3.0%`** (чистая речь) и **`3.9%–4.5%`** в шуме/телефонии (в 4× точнее Whisper Large v3!) + **стоматологический `hotwords.txt` на 400 терминов** (`апекслокатор`, `гуттаперча`, `фуркация`, `Straumann`, `Osstem`, `E-max`, `артикаин` и др.) через `modified_beam_search`!
   - **Профиль Б — EN/EU/Сверхбыстрый Streaming (HuggingFace SOTA RTFx):** **`NVIDIA Parakeet TDT 0.6B v3`** (Fast-Conformer + Token-and-Duration Transducer — абсолютный чемпион HuggingFace Leaderboard по скорости и эффективности на CPU/Edge!) и **`Moonshine v2` / `SenseVoiceSmall`** (200–245M params, ergodic sliding-window attention, `<150ms` latency для самых слабых 4 ГБ ПК!).
   - **Профиль В — Максимальная точность & 100 языков (для мощных ПК `>= 8–16 ГБ ОЗУ` / GPU):** **`NVIDIA Canary / Canary-Qwen`** (Conformer + LLM-декодер, абсолютный топ HuggingFace Leaderboard по raw WER и сложной терминологии!) и **`Whisper Large-v3-Turbo` (INT8)** для zero-shot 100 языков и смешанного code-switching (например, RU+EN+DE/AR на одном приёме!).

#### II. Архитектура Electron Main & Изоляция Памяти (`electron/src/stt/**`)
Весь локальный STT работает строго вне рендерера и вне процесса Fastify API — в изолированном дочернем воркере `sherpa-onnx` под контролем Windows **`Job Object`** (`W24`, `windowsHide: true`, `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) и **`ElectronResourceLeaseArbitrator` (`MINE-15`)**:
- **Потоковый загрузчик весов (`sttDownloader.cjs`):** Скачивает выбранный пакет из `ModelManifestV2` (`W04`) потоком (`Readable -> fs.createWriteStream`) в `app_data/models/stt/.tmp/<packId>`, параллельно считает `crypto.createHash('sha256')` на лету, отдаёт проценты прогресса через IPC в UI. Только при **100% совпадении `SHA-256`** с подписанным `ModelManifestV2` делает атомарный `rename` в `app_data/models/stt/<packId>`. При обрыве сети поддерживает докачку (`Range` header) или чистый откат без мусорных недокачанных файлов.
- **Арбитраж 4 ГБ ОЗУ (`MINE-15`):** Перед загрузкой весов `GigaAM-v3 INT8` (~240 МБ RAM) `sttRunner.cjs` запрашивает слот у `ElectronResourceLeaseArbitrator`. Если открыт тяжёлый КЛКТ-слайсер или идёт ночной медиа-бэкфилл — арбитраж мягко ставит их на паузу и освобождает кэш. После окончания диктовки запускается таймер **`idleUnloadMs = 30_000`** (30 сек): если врач не диктует, процесс `sherpa-onnx` корректно выгружается и отдаёт все `240 МБ` обратно Windows!
- **Пост-обработка стоматологической грамматикой:** Сырой текст от `GigaAM-v3` / `Moonshine v2` / `Gemini Live` прогоняется через единый SSOT-парсер `packages/shared/src/ai/toothGrammarSsot.ts` (с учётом нотации клиники `FDI | Universal | Palmer` из `1322ec04`!) и контекст открытого экрана (зубная формула, пародонтограмма 6 точек, дневник приёма, команда агенту).

#### III. Архитектура Фронтенда & UX без Дев-Жаргона (`8zg`)
1. **Настройки ИИ (`apps/web/src/features/settings-onboarding/sections/ai/OfflineVoiceSettingsCard.tsx`):**
   - Спокойная карточка в стиле Telegram: заголовок **«Голосовой ввод без интернета»**, переключатель и выбор пакета человеческим языком:
     - **«Русский и СНГ — Точный (рекомендуется, ~230 МБ)»** *(под капотом: `Silero VAD v5 + GigaAM-v3/v4 INT8 + dental hotwords`)*;
     - **«Международный — Быстрый (~210 МБ)»** *(под капотом: `Silero VAD v5 + Moonshine v2 / SenseVoiceSmall INT8`)*.
   - Кнопки: **«Скачать»** (с плавной шкалой прогресса и возможностью «Отмена»), **«Проверить микрофон»** (живой VU-метр + 3-секундная тестовая фраза «Зуб 36 кариес дентина» с мгновенным показом распознанного текста!), **«Удалить с диска»** (показывает сколько МБ освободится).
   - **АБСОЛЮТНЫЙ ЗАПРЕТ в UI (`8zg`):** на экране врача/директора НЕ ДОЛЖНО быть ни одного слова `ONNX`, `INT8`, `sherpa`, `GigaAM`, `Moonshine`, `Silero`, `WER`, `BiDi`, `WebSocket`, `RAM`, `<150мс`!
2. **Фотопротокол (`apps/web/src/components/photography/PhotoTriageBadge.tsx`):**
   - После загрузки/съёмки фотопротокола (внутриротового или портретного) бэкенд `photo_triage_vision` оценивает резкость (Laplacian variance + vision check), засветку/недоэкспонированность и обрезку.
   - На миниатюре снимка появляется спокойный неблокирующий бейдж: **«Снимок чёткий»** (зелёный), **«Немного размыто — при желании переснимите»** (янтарный) или **«Сильный блик»**. Главная кнопка **«Сохранить в карту»** НИКОГДА не блокируется (`8e`)!

#### IV. Пошаговый инженерный план реализации
1. **Каталог и `hotwords.txt`:** Создать `electron/src/stt/dentalHotwordsRu.txt` (400 выверенных стоматологических терминов с весами бустинга) и `electron/src/stt/sttCatalog.cjs` с описанием пакетов `gigaam-v3-ru-int8` и `moonshine-v2-intl-int8`, синхронизированных с `ModelManifestV2`.
2. **Потоковый загрузчик `sttDownloader.cjs`:** Реализовать скачивание, `SHA-256` проверку, прогресс-события IPC, атомарный `rename` и удаление пакета с диска.
3. **Исполнитель `sttRunner.cjs` (`Silero VAD v5` -> `sherpa-onnx`):** Написать обвязку запуска бинарника (под `Job Object`, `windowsHide: true`, stdin/stdout NDJSON или временный pipe PCM 16kHz), интеграцию с `ElectronResourceLeaseArbitrator`, автовыгрузку `idleUnloadMs = 30_000` и честный автоматический fallback на облачный Gemini Live / РФ STT, если пакет не скачан.
4. **API-мост (`apps/api/src/speech/**`):** Убедиться, что `UnifiedAudioClient` и `useUnifiedDictation.ts` бесшовно маршрутизируют диктовку: `Online (Gemini Live BiDi)` -> `RF-Only Online (SaluteSpeech/Yandex)` -> `Offline Native Electron (GigaAM-v3/Moonshine v2)` -> крайний веб-резерв, без разрыва текста при кратковременном пропадании интернета!
5. **UI `OfflineVoiceSettingsCard.tsx` и `PhotoTriageBadge.tsx`:** Сверстать строго на UI Kit 2.0 (`DenteButton`, `DenteSelect`, токены `var(--*)`, `>= 44px` на мобильных, `0` дев-жаргона).
6. **Проверка лицензий (`check:model-licenses`):** Проверить, что все используемые рантаймы и веса (`sherpa-onnx` Apache 2.0, `Silero VAD v5` MIT, `GigaAM-v3` MIT, `Moonshine` MIT) проходят наш автоматический лицензионный гейт `check:model-licenses = EXIT 0` (никаких AGPL / Non-Commercial!).

#### V. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** класть скачанные веса (`app_data/models/stt/`) внутрь обновляемых слотов `slot_a`/`slot_b` (`W28`) или включать их в архив `DENTETB2` (`W20`) — иначе каждое обновление и каждый бэкап клиники раздуются на 300–500 МБ!
- **Запрещено** использовать модели под лицензией AGPL или Non-Commercial (`CC-BY-NC`) — каждый вес в `ModelManifestV2` обязан иметь коммерчески чистую лицензию (MIT/Apache 2.0) и проверяться `check:model-licenses`!
- **Запрещено** оставлять процесс `sherpa-onnx` висеть в памяти часами на 4 ГБ ПК (или в виде зомби-процесса после закрытия Electron!) — только `Job Object` + `idleUnloadMs = 30_000`!
- **Запрещено** прогонять непрерывную тишину или шум бормашины в ASR без `Silero VAD v5` — это вызывает 100% загрузку CPU и мусорные «галлюцинации» в медкарту врача!
- **Запрещено** блокировать кнопку сохранения фотопротокола при предупреждении `photo_triage_vision` (`8e`)!
- **Граничные кейсы:** (1) Обрыв интернета на 60% скачивания модели → чистая ошибка + удаление `.tmp` или докачка без порчи старого пакета; (2) Подмена 1 байта скачанного файла → `SHA-256 mismatch`, файл удаляется, бинарник НЕ запускается; (3) Врач в маске диктует «зуб тридцать шесть мезиально кариес, анестезия артикаин» на фоне шума → `Silero VAD` отсекает паузы, `GigaAM-v3 + hotwords` выдаёт точный текст, `toothGrammarSsot` парсит `FDI 36 M caries`!

#### VI. 6Г-Тестирование, 4-State Proof и Машинный DoD
- Unit/Integration тесты: `electron/__tests__/sttDownloaderAndRunner.test.cjs` (валидный и битый `SHA-256`, `idleUnloadMs` выгрузка процесса, честный fallback при отсутствии весов, `Job Object` cleanup); тест лицензионной чистоты `npm run check:model-licenses`; тест UI `OfflineVoiceSettingsCard.test.tsx` и `PhotoTriageBadge.test.tsx` (проверка 0 дев-жаргона и незаблокированной Primary CTA).
- **4-State Proof:** Скриншоты `OfflineVoiceSettingsCard` (в Настройках ИИ) и `PhotoTriageBadge` (в Фотопротоколе) в 4 состояниях (PC Light/Dark + Mobile 390×844 Light/Dark) + вердикт `2× flash`-критиков `ACCEPT`.
- **Машинный DoD:** Все тесты Electron/API/Web = **`PASS`**; `check:model-licenses` = **`EXIT 0`**; `check:ui-purity` = **`EXIT 0`**; `4-State PNG` = **`ACCEPT`**.

---

### `W06` · Массовый Сапёрный Прожиг `quality-ratchet` (`TOTAL DEBT 5 384 → < 2 500`, 4 Параллельных Disjoint-Пакета)
**Приоритет:** 🟡 P2 (высокопараллельная очистка фундамента перед релизом; идеально ложится на 4 слота Hydrogen) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По актуальному замеру `node scripts/quality-ratchet.mjs --no-tighten` (после `fa9d015d0d` и `c373b146`) в монорепозитории остаётся **`5 384` единиц технического долга**: `as T = 2 710`, `test casts = 1 029`, `test-early-return-guard = 963`, `x! (non-null assertions) = 441`, `as Record = 92`, `empty catch = 71`. Каждый из этих классов — это реальная бомба замедленного действия на продакшене клиники:
- **`empty catch (71)`** — молча глотает сетевые ошибки, сбои парсинга DICOM/JSON или падение записи в локальное хранилище: врач думает, что заметка сохранена, а она тихо испарилась;
- **`as T / as Record (2 802)`** — отключает защиту TypeScript на I/O-границах (`JSON.parse`, `req.body`, `res.json()`, `localStorage`, ответы внешних API ККТ/ОФД/Телеграм), позволяя мусорным или `undefined` значениям пролетать в финансовый расчёт или React-рендер и ронять экран белым `TypeError: Cannot read properties of undefined`;
- **`x! (441)`** — утверждает компилятору, что `arr.find(...)` или `map.get(...)` никогда не вернёт `undefined`, хотя при удалённом кабинете, уволенном враче или неполном импорте из старой МИС там оказывается `undefined`;
- **`test-early-return-guard (963)`** — тестовые пустышки вида `if (!res.ok) return;` или `if (!patient) return;`, которые рисуют зелёную галочку в CI даже тогда, когда сервер вернул `500`!

#### II. Архитектура 4 Строго Непересекающихся Пакетов (`Disjoint File Scopes`)
Чтобы 4 субагента могли параллельно сжечь `~3 000` единиц долга за 1 смену без единого merge-конфликта, работа режется строго по границам директорий:
1. **`W06A` (`apps/api/src/services/**`, `apps/api/src/lib/**`, `apps/api/src/ai/**`):**
   - **Цель:** Обнулить **100% `empty-catch`** и **100% `as Record`** в бэкенд-сервисах + выжечь `>= 600` слепых `as T` и `x!` на БД-строках, JSONB-колонках и HTTP-ответах внешних шлюзов (ККТ, ОФД, Телеграм, 1С, МИС).
   - **Инструментарий:** Использовать канонические гарды из `packages/shared/src/guards/` (`isPlainRecord`, `getStringField`, `getNumberField`, `parseJsonWithZod`), а для JSONB-полей Drizzle объявлять строгий `$type<StrictType>()` + Zod `safeParse` при чтении устаревших данных.
2. **`W06B` (`apps/api/src/routes/**`, `apps/api/src/tests/**`, `apps/api/tests/**`):**
   - **Цель:** Вычистить `as T` в контроллерах Fastify (передав работу Zod-схемам `routeFactories.ts`) и переписать **`>= 500` `test-early-return-guard`** и **`>= 500` `test casts`** в API-тестах на честные `assert.ok(...)` / `expect(...).toBeDefined()` и типизированные тестовые фабрики.
3. **`W06C` (`apps/web/src/components/**`, `apps/web/src/services/**`, `apps/web/src/hooks/**`):**
   - **Цель:** Добить все `empty-catch` в UI-обработчиках кликов/форм (подключить `readApiErrorMessage` и показ честного состояния ошибки без закрытия модалки!), убрать `x!` в рендер-деревьях и селекторах Zustand/React Query, заменить `as T` в `fetch`/store-адаптерах на `parseJsonResponse(res, Schema)`.
4. **`W06D` (`apps/web/src/features/**`, `packages/shared/**`, `apps/web/src/**/*.test.*`):**
   - **Цель:** Зачистить `test-early-return-guard` и `test casts` во фронтовых и общих тестах, а также вычистить все оставшиеся `as T`/`x!` в `@dental/shared` (так как `@dental/shared` — ядро контрактов для всех приложений!).

#### III. Канонические Паттерны Безопасной Замены (Без Иллюзии Починки)
- **Вместо `catch {}`:**
  - В бэкенде: `catch (err: unknown) { logger.warn({ err, contextId }, "descriptive_op_failed"); return fallbackOrThrow; }` (никогда не глушить ошибки записи в БД/кассу/аудит!).
  - Во фронтенде: `catch (err: unknown) { setErrorMessage(readApiErrorMessage(err)); }` — либо явный `reportClientWarning(err)` для некритичной телеметрии (аудио/clipboard), с честным degraded-индикатором!
- **Вместо `JSON.parse(raw) as Foo`:**
  - `const parsed = FooSchema.safeParse(JSON.parse(raw)); if (!parsed.success) { ... }`.
- **Вместо `items.find((i) => i.id === id)!`:**
  - `const item = items.find((i) => i.id === id); if (!item) { throw new DomainInvariantError("ITEM_NOT_FOUND", { id }); }` (или явный `return null` с обработкой отсутствия в UI).
- **Вместо `if (!res.ok) return;` в тесте:**
  - `assert.equal(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${res.body}`);` — если тест начинает падать после удаления `early-return`, значит он наконец вскрыл настоящий баг в фикстуре или коде, который нужно честно починить!

#### IV. Пошаговый инженерный план реализации
1. **Замер ДО (`--list`):** Выполнить `node scripts/quality-ratchet.mjs --no-tighten --list` и распределить точные файлы по 4 пакетам `W06A..W06D`.
2. **Проход `W06A`..`W06D` (параллельно в 4 слотах):** В каждом затронутом файле соблюдать Закон №0 (`read_file` полностью) и правило Бойскаута — если в файле 3 `as T` и 1 `empty catch`, чистить **весь файл целиком**, а не 1 строку!
3. **Проверка `tsc` в каждом пакете:** Замена `as T` часто вскрывает реальные ошибки типов (`TS2322` / `TS18048`), которые раньше прятались за кастом — исправлять корневую сигнатуру, а не возвращать каст.
4. **Перезапуск затронутых тестов:** Каждый переписанный тест после снятия `test-early-return-guard` обязан запускаться вживую и давать `PASS` (0 `.skip`, 0 заглушек).
5. **Затяжка храповика на слое L1:** После посадки всех 4 пакетов L1 запускает `node scripts/quality-ratchet.mjs` (без `--no-tighten`), фиксируя новый жёсткий потолок `< 2 500` в `SYSTEMIC_ROT_RATCHET.md` и конфиге храповика!

#### V. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** обманывать линтер путём `as unknown as T`, `// eslint-disable`, `// @ts-expect-error`, вынесения каста в helper `function cast<T>(x: unknown): T { return x as T; }` или ослабления регулярок в `scripts/quality-ratchet.mjs`!
- **Запрещено** воркерам `W06A..W06D` править общий файл `SYSTEMIC_ROT_RATCHET.md` или `quality-ratchet.mjs` одновременно — потолки затягивает строго Single-Writer L1 после приёмки всех 4 слотов!
- **Запрещено** молча удалять падающий тест вместо исправления причины его падения после снятия `early-return-guard`.

#### VI. 6Г-Тестирование и Машинный DoD
- Прогон всех затронутых unit/integration тестов (`shared`, `api`, `web`) + мутационная выборочная проверка (сломать один из обработчиков -> убедиться, что тест без `early-return` реально падает!).
- **Машинный DoD:** `node scripts/quality-ratchet.mjs` → **`TOTAL DEBT < 2 500`** (`empty-catch` в `services/` = `0`, `as Record` в `services/` = `0`, `EXIT 0`); `typecheck` across workspace = **`0` ошибок**; `check:backend-rot` & `check:ui-purity` = **`PASS`**.

---

## ЭШЕЛОН II — Тотальный UI Kit 2.0 до Нуля, 5 Экранов Первого Дня и Apple HIG (`W07–W14`)

> **Сквозной Дизайн-Контракт Эшелона II:** Все волны `W07–W14` обязаны приводить компоненты к единой дизайн-системе: 6-слойный `styles/index.css` (`var(--primary)` `#0d9488` ровно 1 раз на экране для Primary CTA; в карточках и строках таблиц только Secondary/Ghost; 0 `#2dd4bf`/`#1e293b`/`#334155`; выпадающие меню/поповеры строго через `createPortal`; 1 кнопка закрытия `[X]`; модалки `Depth = 1`, «Отмена» слева от CTA; на `<= 768px` — `BottomSheetSurface` с drag handle и тач-таргетами `>= 44x44px` строго внутри `@media (max-width: 768px)` / `html.mobile-touch-shell`, 0 глобального `(pointer: coarse)`), ноль дев-жаргона (`8zg`) и обязательный **4-State Proof (`1440×900` Light/Dark + `390×844` Light/Dark) + `2× flash`-критик `ACCEPT`**.

---

### `W07` · Полная Зачистка `components/schedule/` (`513` raw-элементов, `44` прямых `fetch`, `5` `adminSecret` + `1` `inline_style`, `F3`)
**Приоритет:** 🔴 P0 (главный рабочий экран администратора и врача, ~80% экранного времени клиники; закрывает последние стоп-зоны `clinical_admin_secret_leak` и `inline_style_token_bypass` во всём продукте!) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По инструментальному замеру `release_waves_census.cjs` и финальному отчёту `cae5aee1`, директория `apps/web/src/components/schedule/**` осталась **последним и крупнейшим очагом UI-долга** во всём фронтенде:
- **`513` сырых `<button>/<input>/<select>`** вне UI Kit 2.0 (`DenteButton`, `DenteInput`, `DenteSelect`, `SegmentedControl`), из-за чего кнопки тулбаров, фильтров врачей, поповеров записи и модалок быстрого добавления кресла/врача имеют разную высоту, фокусы и ломаются на `390×844`;
- **`44` прямых вызова `fetch(...)`** в обход единого типизированного `scheduleApi.ts` (часть из них не передаёт `Idempotency-Key` UUIDv7, не пропускает ошибки через `readApiErrorMessage` из `1322ec04` и рискует закрыть модалку новой записи с потерей телефона и жалобы пациента при `409 SLOT_CONFLICT` или `500`!);
- **Последние `5` утечек `clinical_admin_secret_leak`** во всём `apps/web/src` (3 в `quickAddChairModalModules/quickAddChairApi.ts` и 2 в `quickDoctor/useQuickAddDoctorSubmit.ts`) + **последний `1` `inline_style_token_bypass`** (`ScheduleClipboardPanel.tsx:36` с `zIndex: 1000`)! Убрав их в `W07`, мы обнуляем оба класса дефектов на 100% по всему фронтенду!

#### II. Архитектура Связки `Schedule UI ⇄ scheduleApi.ts ⇄ Fastify API ⇄ PG18`
1. **Единый транспорт `apps/web/src/services/scheduleApi.ts`:**
   - Все `44` разрозненных `fetch` и `5` `denteAdminSecretRequestHeaders` заменяются на типизированные методы (`fetchDaySchedule`, `createAppointment`, `rescheduleAppointment`, `cancelAppointment`, `quickAddChair`, `quickAddDoctor`, `fetchDoctorFreeSlots`).
   - Авторизация строго через `Authorization: Bearer ${staffToken || clinicToken}` (ноль `x-dente-admin-secret`!).
   - Каждая мутация (`create/reschedule/cancel/quickAdd`) несёт `Idempotency-Key` (UUIDv7) и прогоняет ответ через `parseJsonResponse` + `readApiErrorMessage`. При получении `409 SLOT_CONFLICT` API возвращает ближайшие 3 свободных окна — форма записи **НЕ закрывается и НЕ сбрасывает черновик**, а предлагает перенести на одно из свободных окон в 1 клик или подтвердить `allowOverbook` (экстренная боль по `8e`)!
2. **Хранение состояния и защита черновиков (`<Modal key={...}>` + `resetDraft()`):**
   - Фоновый refetch расписания (polling / WebSocket событие от второго администратора) **НИКОГДА** не перетирает открытую модалку создания/редактирования записи (убрать inline-объекты из зависимостей `useEffect`!).
   - Все временные метки расписания и сетка часов рендерятся строго в `clinic.timezone` (`W16`), а хоткеи создания/навигации вешаются на физический `event.code` (работают на русской раскладке!).

#### III. Архитектура UI & Apple HIG для Расписания (Desktop `1440×900` / `1366×768` + Mobile `390×844`)
- **Desktop (`1440×900` & `1366×768`):** Однострочный компактный тулбар (выбор даты, `SegmentedControl` `День | Неделя | Лента`, `<DenteSelect>` врачей/кресел, 1 Primary CTA `+ Новая запись`). Внутри ячеек сетки и контекстных меню — только Secondary/Ghost, поповеры и меню действий рендерятся строго через `createPortal` (не режутся границами скролл-контейнера сетки!). Для роли **`solo_doctor` (`8n`)** фильтр «Ассистенты» и лишние колонки скрыты автоматически.
- **Mobile (`390×844`):** Строго **`<= 2` полосы сверху** (`MOBILE_DESIGN_APPLE_HIG.md`): Полоса 1 (`48px`: месяц + `Лента | Сетка`), Полоса 2 (`ScheduleMobileWeekStrip` — **БЕЗ** дублирующей полосы «Сегодня | Завтра»!). Ниже — скролл-чипы врачей/кресел (скрыты для `solo_doctor`), вертикальный таймлайн с крупными тач-карточками `>= 52px`, и `sticky bottom-0` Primary CTA «Новая запись» в Thumb Zone (`>= 44×44px`). Все модалки записи и переноса на `<= 768px` открываются в `BottomSheetSurface` (`rounded-t-[24px]`, drag handle, 1 `[X]`).
- **`ScheduleClipboardPanel.tsx`:** Заменить `style={{ zIndex: 1000 }}` на канонический слой Tailwind `z-50` (в рамках шкалы `z-20..z-200`, 0 `z-[1000]`!).

#### IV. Пошаговый инженерный план реализации
1. **Замер ДО:** Прогнать `npm run check:ui-purity -- --list` на `components/schedule/**` (зафиксировать `513` raw, `44` fetch, `5` adminSecret, `1` inline_style).
2. **Ликвидация `5` `adminSecret` и `1` `inline_style`:** Перевести `quickAddChairApi.ts` и `useQuickAddDoctorSubmit.ts` на `staffToken || clinicToken` + `scheduleApi.ts`; вычистить `ScheduleClipboardPanel.tsx:36` на `z-50`.
3. **Миграция `44` `fetch` в `scheduleApi.ts`:** Объединить все HTTP-запросы расписания с `Idempotency-Key` и структурированной обработкой `409/422/500` (без закрытия модалок и без `if (!res.ok) return []`!).
4. **Рефакторинг `513` сырых контролов батчами по подпапкам `schedule/`:**
   - Батч 1: Тулбар, `ScheduleMobileWeekStrip`, фильтры ресурсов и переключение вида (`DenteButton`, `DenteSelect`, `SegmentedControl`).
   - Батч 2: Модалки создания/редактирования записи, быстрого врача и быстрого кресла (`DenteInput`, `DenteSelect`, `BottomSheetSurface`, Primary CTA никогда не `disabled` из-за отчества/email/ассистента по `8e/8n`!).
   - Батч 3: Карточки приёмов, контекстные поповеры (`createPortal`), лист ожидания и буфер переноса (`ScheduleClipboardPanel`).
5. **Очистка неиспользуемого определения `denteAdminSecretRequestHeaders`:** Проверить через `codebase-memory trace_path`, остались ли реальные потребители в Auth — если нет, удалить мёртвый экспорт (обнулив `clinical_admin_secret_leak` до **`0`** по всему репо!).
6. **Проверка `4-State PNG` + `1366×768` + `2× flash`-критиков:** Снять День, Неделю, Модалку новой записи (в т.ч. состояние ошибки `409`) и Мобильную ленту `390×844` Light/Dark.

#### V. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** ломать перетаскивание (`drag-and-drop`) и быстрый клик по пустой ячейке временной сетки (сетка ячеек использует лёгкие семантические `role="gridcell"` элементы без тяжёлого `<DenteButton>` на каждую из 400 ячеек, чтобы не просадить FPS прокрутки!).
- **Запрещено** закрывать модалку новой записи при `409`/`500` от API или очищать введённые данные при фоновом refetch!
- **Запрещено** вешать `disabled` на кнопку «Записать» из-за необязательных полей (отчество, email, ассистент, ИНН физлица — `8e`/`8n`)!
- **Запрещено** добавлять 3-ю строку навигации в мобильной шапке расписания `390×844`!
- **Граничные кейсы:** (1) Двойной клик по кнопке «Записать» при медленном 3G → `Idempotency-Key` гарантирует ровно 1 запись, 0 дублей; (2) Переключение между 15 креслами в крупной клинике на `1366×768` → плавный скролл с липкой шкалой времени без ломки верстки; (3) `solo_doctor` → чистая одноколоночная сетка без фильтров ассистентов.

#### VI. 6Г-Тестирование, 4-State Proof и Машинный DoD
- 6Г-тесты: создание записи с `Idempotency-Key`, сохранение черновика при `409 SLOT_CONFLICT` и `500`, проверка `0` заголовков `x-dente-admin-secret`, проверка `solo_doctor` скрытия ассистентов и `event.code` хоткеев на русской раскладке.
- **Машинный DoD:** `clinical_admin_secret_leak` в `components/schedule/**` = **`0`**; `inline_style_token_bypass` = **`0`**; прямых `fetch` = **`0`**; нелегитимных raw controls = **`0`** (`check:ui-purity = PASS`); `4-State PNG` + `2× flash` = **`ACCEPT`**.

---

### `W08` · Полная Зачистка `settings/` & `features/settings-onboarding/` (`323` raw + `80` прямых `fetch`, `F3 / S4 / S6`) — **✅ DONE (`H-7`, 2026-12-14, 18 PNG `2× flash ACCEPT`)**
**Приоритет:** 🟠 P1 (лицо конфигурации клиники, 4-скоуповый `SETTINGS_REGISTRY` и строгая изоляция `IT-Admin Console`) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По замеру `release_waves_census.cjs` в `apps/web/src/components/settings/**` (`289` raw + `80` `fetch`) и `apps/web/src/features/settings-onboarding/**` (`34` raw) скопилось **`323` сырых контрола** и **`80` прямых вызовов `fetch`**. Именно в Настройки директор клиники заходит в первый день, чтобы ввести реквизиты юрлица, подключить кассу, прайс, расписание и ИИ. Когда внутри Настроек соседствуют старые HTML `<select>`, двойные бары сохранения сверху и снизу, несогласованные спиннеры и случайный технический жаргон (`MCP`, `Webhook`, `JSONB`, `DLP`), директор ощущает «сырой конструктор», теряет правки при переключении вкладки и боится нажимать кнопки.

#### II. Архитектура 4-Скоупового `SETTINGS_REGISTRY` и Связки `UI ⇄ settingsApi.ts ⇄ PG18`
1. **Единый реестр `SETTINGS_REGISTRY`:** Все настройки клиники строго раскладываются на 4 скоупа с явной RBAC-границей:
   - **`Clinic` (Организация/Клиника):** реквизиты из `CountryFiscalProfile` (`RU/KZ/UZ`), часовой пояс IANA, логотип/штамп (`F10-B`), прайс-лист, политика ПДн/мессенджеров (`rfMessengersOnly`).
   - **`Branch` (Филиал):** кресла/кабинеты, расписание смен, ККТ/эквайринг, визиографы/КЛКТ-мост, табло холла.
   - **`Staff` (Персональные настройки врача/сотрудника):** зубная нотация (`FDI/Universal/Palmer`), язык UI, макросы дневника, микрофон/голос, тема Light/Dark.
   - **`IT-Admin Console` (Скрытый инженерный раздел — недоступен врачу и ресепшену!):** MCP Hub, `DLP Anti-Exfiltration` пороги, `@dente/sdk` API-ключи и вебхуки, `Cloud Relay` диагностика, журналы синхронизации и `DENTETB2` DR-бэкапы.
2. **Унификация `80` прямых `fetch` в `apps/web/src/services/settingsApi.ts`:** Полный отказ от сырого `fetch` в компонентах; единый клиент с `staffToken || clinicToken`, `Idempotency-Key`, валидацией ответа Zod и маппингом `fieldErrors` из `StructuredApiError` (`1322ec04`) прямо на конкретный `<DenteInput error={...} />`!

#### III. Архитектура UI: 1 Бар Сохранения, Защита `isDirty` и Ноль Дев-Жаргона (`8zg`)
- **Единый паттерн сохранения (Запрет двойных баров!):** Для каждого раздела — либо мгновенный авто-сейв с дебаунсом `400ms` и тихой отметкой «Сохранено», либо **ровно 1** `sticky bottom-0` бар «Есть несохранённые изменения — Отмена / Сохранить», появляющийся только при `isDirty === true`. При попытке переключить вкладку с несохранёнными данными — мягкое подтверждение (никогда молчаливый сброс!).
- **Замена `323` сырых контролов:** Все `<select>` → `<DenteSelect>` (меню в `createPortal`), все кнопки → `<DenteButton>` (1 Primary CTA `Сохранить`), все переключатели → единый `<DenteSwitch>` / `<SegmentedControl>`. На `390×844` боковое меню разделов Настроек превращается в чистый Apple HIG Grouped List с переходом внутрь секции и кнопкой «Назад».

#### IV. Пошаговый инженерный план реализации
1. Снять живой список всех `80` `fetch` и `323` raw controls в `settings/` и `settings-onboarding/`.
2. Перенести все `80` `fetch` в `settingsApi.ts` (используя `parseJsonResponse`, `Idempotency-Key`, `readApiErrorMessage`, без `if (!res.ok) return []`).
3. Разделить видимые разделы Настроек и скрытую `IT-Admin Console` по RBAC (`settings.it_admin.access`), проверив, что у роли `doctor` и `reception` нет ни одного dev-термина на экране.
4. Заменить `323` сырых контрола на UI Kit 2.0, устранить любые двойные кнопки сохранения и прогнать `4-State PNG` + `2× flash`-критиков.

#### V. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **Запрещено** показывать `IT-Admin Console` (MCP, DLP, ключи релея) ролям врача, ассистента и администратора ресепшена!
- **Запрещено** сбрасывать введённые поля (например, 15 полей реквизитов клиники или токен ККТ) при получении `422` ошибки валидации от сервера!
- **Запрещено** отдавать секреты (токены ККТ/Telegram/BYOK-ключи) в открытом виде в `GET /api/settings` — только маскированный суффикс `••••9a2f` с возможностью перезаписать новым значением!

#### VI. 6Г-Тестирование, 4-State Proof и Машинный DoD
- 6Г-тесты: сохранение всех 4 скоупов (`Clinic/Branch/Staff/ItAdmin`), проверка маскировки секретов, сохранение введённых данных при `422` с подсветкой поля, RBAC-скрытие `IT-Admin` от врача.
- **Машинный DoD:** Прямых `fetch` в `settings/**` = **`0`**; raw controls = **`0`** (`check:ui-purity = PASS`); `4-State PNG` + `2× flash` = **`ACCEPT`**.

---

### `W09` · Зачистка `documents/` (`288` raw), `Swiss Print Kit A4`, ФНС КНД `1151156` (Код 1/2), Отдельное Согласие ПДн и Отказ ЕГИСЗ (`F10-A / F10-B`)
**Приоритет:** 🟠 P1 (юридический щит клиники от штрафов `420-ФЗ` / `ПП № 852` + премиум-бланки A4 в руках пациента) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
В `apps/web/src/components/documents/**` лежит **`288` сырых контролов**. Печатные документы — это единственное физическое «лицо» клиники и одновременно её главная юридическая броня при проверках Росздравнадзора, Роскомнадзора и судах по ЗоЗПП. При этом в 2025–2026 гг. в РФ вступили в силу три жёстких требования, которые ОБЯЗАНЫ быть зашиты прямо в шаблоны `DocumentsStudio`:
1. **152-ФЗ / 420-ФЗ (обороты 1–3%, штрафы 3–20 млн ₽ с мая 2025):** Согласие на обработку персональных данных (включая отдельный чекбокс на коммуникацию в мессенджерах WhatsApp/Telegram) **запрещено «вшивать» пунктом внутри договора оказания платных медуслуг** — это обязан быть отдельный, самостоятельный документ A4!
2. **ЕГИСЗ РЭМД (ПП РФ № 852):** Если пациент на ресепшене отказывается предоставить СНИЛС, клиника не может отправить СЭМД в РЭМД. Чтобы избежать штрафа за грубое нарушение лицензионных требований (ч. 3–4 ст. 14.1 КоАП РФ), регистратура должна в 1 клик распечатать готовый бланк **«Официальный письменный отказ пациента от передачи сведений в ЕГИСЗ»** с подписью пациента!
3. **Справка ФНС на налоговый вычет КНД `1151156` (Приказ ФНС от 08.11.2023 № ЕА-7-11/824@):** Обязательное разделение сумм на **Код «1»** (терапия, чистка, обычные коронки/брекеты — лимит `150 000 ₽/год`) и **Код «2»** (дентальная имплантация, протезирование на имплантах, синус-лифтинг, костная пластика — `100%` фактических расходов без лимита!) + выгрузка XML-файла напрямую для ЛК ФНС!

#### II. Архитектура `Swiss Print Kit A4` (`@media print` + Брендинг `F10-B`)
- **Швейцарская типографическая сетка A4 (`apps/web/src/styles/print.css`):** Жёсткое правило `@page { size: A4 portrait; margin: 15mm 12mm 15mm 14mm; }`, принудительная инверсия в **чисто белый лист `#ffffff` + чёткий чёрный текст `#000000`** даже если на экране клиники включена тёмная тема!
- **Защита от разрыва страниц:** `break-inside: avoid` на блоке подписей врача/пациента, QR-коде СБП, реквизитах и строках таблицы сметы; `thead { display: table-header-group; }` чтобы шапка таблицы автоматически повторялась на 2-й и 3-й странице длинного плана лечения на 40 позиций!
- **Брендинг и реквизиты из `CountryFiscalProfile` (`W17`):** Автоподстановка логотипа клиники (`F10-B`), точных реквизитов юрлица (РФ: ИНН/КПП/ОГРН/№ медлицензии; РК: БИН/ИИК/БИК/Форма Р-1; РУз: ИНН/МФО), факсимиле и печати (только для разрешённых типов документов — не для рецептов строгой отчётности!), и локали бланка из `DocumentsStudioHeader` (`patient.preferredLocale`).

#### III. Пошаговый инженерный план реализации
1. Перевести все `288` сырых контролов в `components/documents/**` на UI Kit 2.0 (`DenteButton`, `DenteSelect`, `DenteInput`, `SegmentedControl`), оставив 1 Primary CTA **«Печать / PDF»** и чистый селектор языка бланка (`patient.preferredLocale`).
2. Добавить в реестр шаблонов `DocumentsStudio` 3 обязательных юридических бланка 2025–2026: (а) **Отдельное согласие на обработку ПДн + мессенджеры (152-ФЗ / 420-ФЗ)**; (б) **Официальный отказ от предоставления СНИЛС / передачи в ЕГИСЗ**; (в) **Справка КНД 1151156 с автоматическим сплитом Код 1 / Код 2 и кнопкой «Скачать XML для ФНС»**.
3. Довести `apps/web/src/styles/print.css` (`Swiss Print Kit A4`) и проверить рендер печати в Chromium `page.pdf({ format: 'A4', printBackground: true })` при активной Dark Theme UI!
4. Снять `4-State PNG` `DocumentsStudio` + PDF-превью 5 бланков и прогнать `2× flash`-критиков.

#### IV. 🚨 Где НЕЛЬЗЯ косячить и Матрица граничных кейсов
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** вшивать согласие на ПДн внутрь текста договора лечения или печатать тёмно-серый фон Dark Theme на бумагу A4!
- **Запрещено** включать в справку КНД 1151156 возвращённые (`refunded`) платежи или путать Код «1» и Код «2» для имплантации (пациент потеряет десятки тысяч рублей вычета!).
- **Граничные кейсы:** (1) Длинный комплексный план лечения на 45 позиций → чистый перенос на 3 страницы A4 с повтором `thead` и неразрывным блоком подписей; (2) Пациент без отчества и без СНИЛС → шаблон без `"null"`/`"undefined"` и с предложением распечатать отказ ЕГИСЗ; (3) Казахстанская клиника → Форма Р-1 с БИН и тенге `₸` без российских КПП/ОГРН.

#### V. 6Г-Тестирование, 4-State Proof и Машинный DoD
- Автотест генерации PDF/HTML для всех 5 типов бланков (проверка отсутствия `undefined`, `null`, тёмного фона в print-стилях, корректности разделения Код 1/2 в КНД 1151156 и валидности XML ФНС).
- **Машинный DoD:** Raw controls в `documents/**` = **`0`** (`check:ui-purity = PASS`); все 5 печатных форм A4 + `4-State PNG` `DocumentsStudio` + `2× flash` = **`ACCEPT`**.

---

### `W10` · Полная Зачистка `components/patients/` (`117` raw + `51` прямой `fetch`) и Железная Сохранность Карты (`F3`)
**Приоритет:** 🔴 P0 (центральный хаб данных пациента: аллергии, финансы, история, согласия) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
После `cae5aee1` шапка `PatientCardModal` уже сжата с `227px` до эталонных `90–93px <= 110px`, но внутри вкладок `apps/web/src/components/patients/**` всё ещё остаются **`117` сырых контролов** и **`51` прямой вызов `fetch`**. При таком количестве разрозненных `fetch` внутри вкладок возникают рассинхрон кэша TanStack Query (обновили телефон на вкладке «Профиль», а на вкладке «Документы» старый телефон), риск сброса несохранённого черновика при переключении пациента без `key={patientId}` и разнобойные контролы на мобильном `390×844`.

#### II. Архитектура Единого Клиента `patientsApi.ts` и Гидратации Карточки
- Все `51` прямой `fetch` переносятся в `apps/web/src/services/patientsApi.ts` поверх `apiClient` (`staffToken || clinicToken`, `Idempotency-Key` UUIDv7 на мутациях профиля/аллергий/тегов/согласий, `parseJsonResponse` + `readApiErrorMessage`) с едиными TanStack Query ключами `['patient', clinicId, patientId]` и автоматической инвалидацией смежных вкладок.
- Железный инвариант изоляции черновика: `<PatientCardModal key={patientId} />` + явный `resetDraft()` при смене `patientId`, но **никакого сброса** при переключении табов внутри одного пациента или при фоновом refetch!
- **Пассивная безопасность аллергий (`8y`):** Строка аллергий и хронических заболеваний (`⚠️ Аллергия: Артикаин / Пенициллин`) всегда закреплена в видимой зоне карточки, редактируется без лишних модалок, и никогда не блокирует сохранение карточки (`8e`).

#### III. Пошаговый инженерный план реализации
1. Перенести `51` `fetch` из `components/patients/**` в `patientsApi.ts` + унифицировать query-ключи и optimistic updates для тегов/аллергий.
2. Заменить `117` сырых `<button>/<input>/<select>` во всех вкладках карточки пациента на `DenteButton`, `DenteInput`, `DenteSelect`, `SegmentedControl`, сохранив шапку `<= 110px` и `0,00 ₽` скрытым при нулевом балансе.
3. Проверить мобильную прокрутку и sticky-футер на `390×844` Light/Dark (0 просвечивания скролл-тела под футером, 0 клиппинга).
4. Написать 6Г-тест переключения вкладок и смены пациента + снять `4-State PNG` + `2× flash`.

#### IV. 🚨 Где НЕЛЬЗЯ косячить и Машинный DoD
- **Запрещено** сбрасывать введённые администратором правки на вкладке «Профиль» при переходе на вкладку «Финансы» или при `422` ошибке сервера; **запрещено** терять данные при смене пациента без предупреждения; **запрещено** прятать строку аллергий `⚠️` за свёрнутым аккордеоном!
- **Машинный DoD:** Прямых `fetch` в `patients/**` = **`0`**; raw controls = **`0`** (`check:ui-purity = PASS`); 6Г-тесты и `4-State PNG` + `2× flash` = **`ACCEPT`**.

---

### `W11` · Полная Зачистка `imaging/`, `radiology/`, `diagnostics/` & `photography/` (`414` raw, Darkroom Канон и РЗН-Граница, `F3 / F11`) — **✅ DONE (`H-10`: `4096f2455c` `283→0` raw, `174/174` PASS, `31 PNG ACCEPT`; `W11-Radiology` ✅ DONE: `105` файлов, `0` raw / `0` scope `tsc`, `82/82 + 48/48` PASS, `5` Darkroom PNG `2× flash ACCEPT`)**
**Приоритет:** 🟠 P1 (визуальная диагностика, рентген Darkroom и фотопротокол без белых пятен и утечек `ObjectURL`) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По замеру `release_waves_census.cjs` в четырёх диагностических доменах фронта остаётся **`414` сырых контролов**: `components/imaging/` (`179`), `components/radiology/` (`133`), `components/diagnostics/` (`80`) и `components/photography/` (`22`). Именно эти экраны врач показывает пациенту на большом мониторе во время презентации плана лечения на 300 000–1 500 000 ₽. Когда вокруг рентгеновского снимка висят разноразмерные белые кнопки, съедающие высоту экрана, сырые `<select>` без порталов, либо когда при переключении между 10 снимками текут `Blob ObjectURL` и браузер на 4 ГБ ОЗУ начинает тормозить — презентация срывается, а доверие пациента к «высокотехнологичной клинике» падает.

#### II. Архитектура Darkroom UI Kit Preset, Боковой Компоновки и Красной Линии РЗН
1. **Единый Darkroom Preset (`#090d11` / `#0f151b`):** Любой вьюпорт рентгена (`RVG`, `ОПТГ`, `ТРГ`, `КЛКТ`) и сравнения фотопротокола всегда работает в **строго тёмном Darkroom-режиме** (даже если вся остальная CRM открыта в светлой теме!), чтобы глаз врача различал микротрещины, периапикальные изменения и границу кортикальной кости без засветки зрачка от белых рамок!
2. **Боковая компоновка инструментов (без паразитной верхней полосы!):** Как утверждено Создателем (`media_1796754971111_b6f91c8b.jpg`), инструменты (Срез, W/L, Рука, Линейка, Угол/Плотность, Канал/Нерв, Сброс, Пресеты Кость/Зубы/Пазухи) располагаются **вертикально в компактной стильной боковой панели слева**, не отъедая вертикальные `48–56px` сверху от самого снимка. Редкие настройки (калибровка шага сетки, экспорт DICOM/STL, фильтры резкости) прячутся в `<DenteSelect>` или поповер «Настройки КТ» через `createPortal`.
3. **Абсолютная красная линия РЗН / СППВР (`check:med-device-redlines`):** Во всех 4 папках (особенно `diagnostics/` и `radiology/`) выполняется тотальная проверка текстов и подсказок: ни один UI-элемент не смеет ставить диагноз от лица программы («Обнаружен кариес / киста / перелом корня / разрешена имплантация»). Разрешены строго **нейтральные визуальные и физические измерения** (`visualRegionNote`, «Оптическая плотность по шкале прибора», «Расстояние до размеченного ориентира: 2.3 мм»).
4. **Гигиена памяти медиа (`ObjectURL` & `AbortController`):** Каждый загрузчик снимков (`PlanScanViewerModal`, `IntraoralScan3DViewerModal`, `PhotoGallery`) обязан вызывать `URL.revokeObjectURL(...)` в `useEffect` cleanup, отменять незавершённые фетчи через `AbortController` при смене `patientId/studyId` и не хранить сырые несжатые 12-мегапиксельные фото в Zustand-сторе.

#### III. Пошаговый инженерный план реализации
1. Снять список `414` сырых контролов и всех прямых `fetch` по `imaging/`, `radiology/`, `diagnostics/`, `photography/`.
2. Перевести все прямые `fetch` в типизированные клиенты (`imagingApi.ts`, `photographyApi.ts`) с `staffToken || clinicToken` и `AbortController`.
3. Заменить `414` сырых контролов на UI Kit 2.0 (Darkroom-варианты `DenteButton`, `DenteSelect`, `SegmentedControl`), перенеся верхние дублирующие контролы КЛКТ/RVG в левую вертикальную панель.
4. Проверить очистку `ObjectURL`, отсутствие белых карточек в Darkroom и прогнать `npm run check:med-device-redlines` + `check:ui-purity`.
5. Снять `Tab-by-Tab` Darkroom скриншоты + `4-State PNG` фотопротокола и прогнать `2× flash`-критиков.

#### IV. 🚨 Где НЕЛЬЗЯ косячить и Машинный DoD
- **Запрещено** оставлять верхнюю дублирующую полосу контролов над КЛКТ-вьюпортом, белые фоны вокруг снимков или любые диагностические утверждения от лица ИИ!
- **Запрещено** забывать `URL.revokeObjectURL` и отмену `AbortController` при переключении пациента.
- **Машинный DoD:** Raw controls в 4 папках = **`0`** (`check:ui-purity = PASS`); `check:med-device-redlines` = **`EXIT 0`**; `Tab-by-Tab` Darkroom PNG + `4-State PNG` + `2× flash` = **`ACCEPT`**.

---

### `W12` · Финальный Хвост UI Kit 2.0: `emr/`, `visit/`, `emergency/`, `anesthesia/`, `copilot/`, `portal/`, `marketing/`, `egisz/` (`370` raw → `0`) — **🟡 PARTIAL (`documents/` `W12B ✅ DONE`, `doctor/doctor-portal/clinicalAiPersonalize` `W12D ✅ DONE 16 PNG ACCEPT`, `W12A` ✅ DONE `24/24 X-Ray PASS`, **`W12B2 ✅ DONE`** `5f12f9dc` (`headerModules/appLayout/endo/common/auth`, `212/212` L1 + `13 PNG 2× flash ACCEPT`), `W12C` 🔒 IN PROGRESS)**
**Приоритет:** 🟠 P1 (полное обнуление сырого UI по всему приложению, разбивается на 3 параллельных Disjoint-слота) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
По замеру `release_waves_census.cjs` оставшиеся **`~370` сырых контролов** размазаны по 15 доменам: `emr` (`51`), `visit` (`45`), `emergency` (`44`), `anesthesia` (`41`), `copilot` (`37`), `ui` (`32`), `orthodontics` (`27`), `workspace` (`27`), `headerModules` (`25`), `doctor-portal` (`24`), `egisz` (`24`), `communications` (`23`), `marketing` (`23`), `portal` (`23`), `treatment-plans` (`20`). Добив этот хвост, мы доводим `check:ui-purity` до чистого нуля и ставим CI-замок, запрещающий любые новые сырые `<button>/<input>/<select>` вне `components/ui/`.

#### II. Разбиение на 3 Строго Непересекающихся Пакета (`Disjoint File Scopes`)
1. **`W12A` (Клиническое ядро — `~228` контролов):** `emr/`, `visit/`, `emergency/`, `anesthesia/`, `orthodontics/`, `treatment-plans/`.
   - Проверка мандатов `8e`/`8y`: **0 калькуляторов токсичности анестетика**, 0 модальных блокираторов при острой боли (`emergency/`), 1 кнопка «✓ Норма» без дубля в `EmkToolbar`, стабильный `<AmbientVisitBar>` (`44px`), на `<= 768px` тарифы плана лечения строго через `SegmentedControl [ Эконом | ★ Оптимум | Премиум ]` (`1` активная карточка!).
2. **`W12B` (Ассистент, База UI и Кабинет врача — `~145` контролов):** `copilot/`, `ui/`, `workspace/`, `headerModules/`, `doctor-portal/`.
   - В `<DentaAssistantDrawer>` по умолчанию режим **«Агент»** (режим «Чат» вторичный), ноль дев-понтов (`ReAct`, `BiDi`, `LLM`, `RAG`, `Tokens`, `<50мс`), чистая индикация диктовки и инструментов; в `doctor-portal` (`my-earnings`) 0 дублей «Нормы» и честные суммы `.dente-money`; в `headerModules/` добить обрезание заголовка `"Автономный кабинет врача D..."` на узких десктопах (отмеченное критиком `cae5aee1`).
3. **`W12C` (Коммуникации, ЕГИСЗ, Маркетинг и Портал Пациента — `~93` контролов):** `egisz/`, `communications/`, `marketing/`, `portal/`.
   - В `portal/` (веб-портал и мобильный кабинет пациента) идеальная вёрстка Apple HIG `390×844` (`BottomSheetSurface`, тач-таргеты `>= 44px`, `0px` горизонтального скролла); в `egisz/` человекочитаемые статусы отправки СЭМД (с подсказкой про 1 рабочий день и кнопку печати отказа от СНИЛС).

#### III. 🚨 Где НЕЛЬЗЯ косячить и Машинный DoD
- **Запрещено** в `anesthesia/` и `emergency/` добавлять обязательные поля или предупреждения, блокирующие сохранение протокола приёма (`8e`/`8y`).
- **Запрещено** в `copilot/` и `egisz/` показывать врачу сырые технические ошибки, стек-трейсы или названия протоколов (`ReAct`, `BiDi`, `OID`, `CDA R2 XML`).
- **Машинный DoD:** `npm run check:ui-purity` по всему `apps/web/src/**` = **`0` нарушений (`EXIT 0`)**; `4-State PNG` по всем 3 пакетам (`W12A/B/C`) + `2× flash` = **`ACCEPT`**.

---

### `W13` · Режим «5 Экранов Первого Дня», 12 Ролевых Туров, `Paperless Pre-Visit Intake` и Быстрые Макросы Дневника (`S1 / S2 / 8n`)
**Приоритет:** 🔴 P0 (главный драйвер конверсии внедрения: врач открыл DENTE и за 3 минуты принял первого реального пациента без 2 недель обучения!) | **DDL:** Нет

#### I. Контекст и бизнес-цена «Синдрома Пустого Комбайна»
Анализ мировых лидеров облачных стоматологических МИС (`Dentally`, `Oryx Dental`, `Open Dental`, `Tab32`) и 40+ конкурентов из `CRMS_WEBSITES_AND_OFFERS_ATLAS.md` показывает одну и ту же закономерность: 70% отвалов на триале происходят в первые **15 минут**, когда врачу или владельцу клиники на 1–3 кресла вываливают 30 пунктов меню (ЗТЛ, Склад, 3-филиальный клиринг, M&A, ЕГИСЗ, Реклама, Сквозная аналитика) и требуют заполнить 50 полей реквизитов, прежде чем пустить в расписание.
В `W13` мы реализуем **Прогрессивное Раскрытие Продукта (`Progressive Workspace Profile`)** + **две killer-фичи мировых лидеров (`Paperless Pre-Visit Intake` и `Open Dental Quick Macros`)**, превращающие первый день в клинике в «вау-эффект».

#### II. Архитектура «5 Экранов Первого Дня» и 12 Ролевых Конфигураций (`S1 / S2`)
1. **`ClinicLaunchWizard.tsx` (за 90 секунд до первого приёма!):**
   - Шаг 1: Выбор профиля — **«Частный кабинет / 1–3 кресла (Соло-режим)»**, **«Клиника 4–15 кресел»**, **«Сеть клиник»** + страна/валюта (`RU/KZ/UZ/BY`, IANA таймзона определяется автоматически из браузера!).
   - Шаг 2: Название клиники + импорт готового стартового прайс-листа (1 клик: «Базовый стоматологический прайс РФ/РК» или загрузка своего Excel/CSV из старой МИС через `M1`).
   - Шаг 3: Приглашение коллег (пропускаемо в 1 клик для `solo_doctor`!). Никакого требования сканов лицензии, ИНН всех врачей или настройки ККТ на старте (`8e`)!
2. **Навигация «5 Экранов Первого Дня» (`workspaceComplexityStore.ts`):**
   - В Соло-профиле и в первые дни работы боковая/верхняя навигация показывает ровно **5 чистых разделов**: **(1) Расписание**, **(2) Пациенты**, **(3) Приём и ЭМК**, **(4) Касса и Планы**, **(5) Документы и Итоги**.
   - Все расширенные модули (`Склад`, `ЗТЛ`, `HQ Сеть`, `ЕГИСЗ`, `МДЛП`, `Маркетинг`, `IT-Admin`) спрятаны под аккуратную кнопку **«Все разделы»** и включаются мгновенно без перезагрузки страницы и потери открытого визита!
3. **12 Ролевых Интерактивных Туров (`roleTours12.ts`):** Не назойливые блокирующие попапы на каждом клике, а спокойный сворачиваемый чек-лист «Быстрый старт (2 из 5)» с учётом конкретной роли (`owner`, `solo_doctor`, `therapist`, `surgeon`, `orthopedist`, `orthodontist`, `reception`, `coordinator`, `senior_nurse`, `accountant`, `lab_tech`, `it_admin`).

#### III. Две Killer-Фичи Ежедневного Ускорения Врача (`Oryx / Open Dental Level`)
1. **`Paperless Pre-Visit Intake` (QR-код в холле / Ссылка в SMS/Telegram до визита):**
   - Администратор (или бот напоминания за 24ч) отправляет пациенту короткую защищённую ссылку (либо пациент сканирует QR на стойке).
   - На экране смартфона пациент за 60 секунд отвечает на 8 коротких вопросов (аллергии на анестетики/антибиотики, давление/диабет/беременность, главная жалоба) и ставит галочку в **отдельном согласии на обработку ПДн (152-ФЗ / 420-ФЗ)** + на мессенджеры.
   - Данные **мгновенно гидратируются в карту пациента** и подсвечиваются врачу строкой `⚠️ Аллергия` ещё ДО того, как пациент переступил порог кабинета — экономия 5–7 минут на каждом первичном приёме!
2. **Быстрые Клинические Макросы Дневника (`ClinicalQuickMacros` — Open Dental Style):**
   - В редакторе дневника приёма (`VisitViewPanel` / `EmkDiary`) врач вводит `/` или нажимает 1 чип (или произносит голосом) → например «Пульпит 36 эндо 3 канала» или «Удаление ретинированного 48».
   - Система мгновенно разворачивает юридически безупречный шаблон по форме `043/у` с 2–3 быстрыми таб-подстановками (анестетик, длина каналов, материал пломбы), экономя 80% времени на писанине после приёма!

#### IV. Пошаговый инженерный план реализации
1. Обновить `ClinicLaunchWizard.tsx` (выбор масштаба клиники, авто-определение таймзоны, 1-кликовый базовый прайс, 0 блокирующих юрполей).
2. Реализовать `workspaceComplexityStore.ts` + интеграцию в `WorkspaceNavShell.tsx` (бесшовное переключение «5 экранов ⇄ Все модули» без unmount открытого визита).
3. Создать `roleTours12.ts` (12 ролевых чек-листов без попап-спама).
4. Реализовать `PreVisitIntakeLink` (публичный токен ограниченного срока жизни через `definePublicRoute` с rate-limit, запись аллергий/анамнеза + отдельного согласия ПДн в карту пациента).
5. Реализовать `ClinicalQuickMacros` в дневнике ЭМК (набор из 15 стартовых стоматологических макросов + редактор своих макросов в `Staff` настройках).
6. Проверить E2E-путь первого дня (`<= 10` кликов от запуска мастера до первого принятого пациента и распечатанного счёта!) + `4-State PNG` + `2× flash`.

#### V. 🚨 Где НЕЛЬЗЯ косячить и Машинный DoD
- **Запрещено** в `PreVisitIntakeLink` отдавать публично какие-либо старые данные/диагнозы пациента по короткой ссылке (строго write-only форма ввода + проверка даты рождения/последних 4 цифр телефона при повторном открытии, 0 утечек по `152-ФЗ`!).
- **Запрещено** при переключении режима меню «5 экранов ⇄ Полный» сбрасывать состояние открытой карты, визита или черновика!
- **Машинный DoD:** E2E «Первый день соло-врача <= 10 кликов» = **`PASS`**; `PreVisitIntake` security & hydration тесты = **`PASS`**; `ClinicalQuickMacros` тесты = **`PASS`**; `4-State PNG` (PC + Mobile) + `2× flash` = **`ACCEPT`**.

---

### `W14` · Финальный Адаптивный Аудит `Apple HIG`, Консолидация 6-Слойного CSS DAG и Touch-Защита ПК-Моноблоков (`F2 / F5`)
**Приоритет:** 🟠 P1 (0 багов CSS-специфичности, 0 горизонтального скролла и эталонный тач на iPhone/iPad/ПК-моноблоках) | **DDL:** Нет

#### I. Контекст, живая телеметрия на диске и бизнес-цена дефекта
Даже при идеальных React-компонентах одна неслойная CSS-утилита вне `@layer`, один глобальный `@media (pointer: coarse)` или забытый `z-[10000]` способен сломать десяток экранов сразу: на сенсорном ПК-моноблоке в кабинете (экран 1920×1080 с тачскрином!) внезапно раздуваются все кнопки до 44px и ломают сетку расписания, а на iPhone 390×844 нижняя шторка наезжает на Home Indicator или просвечивает скролл-тело. Задача `W14` — зацементировать 6-слойный CSS DAG (`apps/web/src/styles/index.css`) и закрыть все визуальные и мобильные инварианты на уровне AST-линтера `check:ui-purity` и `check:css-tokens`.

#### II. Архитектура 6-Слойного CSS DAG & Apple HIG Инвариантов
1. **Строгий 6-слойный каскад (`@layer reset, tokens, base, components, modules, overrides`):**
   - Ни один кастомный класс (`.flex-1`, `.p-4`, `.hidden`, `.btn`) не смеет объявляться вне `@layer`, иначе он перебивает responsive-утилиты Tailwind v4 (`sm:flex-none`, `max-sm:flex-1`)!
   - Темизация строго через `:root[data-theme="dark"]` (`0,2,0`) и семантические переменные `--paper`, `--paper-soft`, `--paper-strong`, `--ink`, `--ink-muted`, `--line`, `--primary` (`#0d9488`). Ноль хардкода `#2dd4bf`, `#1e293b`, `#334155` и градиентов на карточках!
2. **Защита сенсорных ПК-моноблоков (`>= 1024px`) от `(pointer: coarse)`:**
   - Глобальный `@media (pointer: coarse)` полностью запрещён! Все правила укрупнения тач-таргетов до `44×44px` и `48×48px` (касса) живут строго под `@media (max-width: 768px)` или явным классом `html.mobile-touch-shell`.
3. **Универсальный `BottomSheetSurface` + Safe Area + Клавиатура (`resizes-content`):**
   - Проверка `index.html`: `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">`.
   - Единая шкала слоёв `z-20..z-200` (0 `z-[9999]`/`z-[10000]`), закрытие ровно одной кнопкой `[X]`, `overflow-x: clip; max-width: 100vw;` на корневом контейнере, отключение всех `backdrop-filter: blur(...)` и тяжёлых переходов в `.low-spec-mode` и `prefers-reduced-motion: reduce`.
4. **Чистка нижнего мобильного бара навигации (обнаруженный `0a6f7d58` конфликт `"Расходники" ∩ "Ещё"` на `#shift` при `390×844`!):** Выровнять ширины/подписи слотов мобильного Floating Bottom Bar так, чтобы ни на одной роли (включая старшую медсестру/смену `#shift`) пункты нижнего бара не налезали друг на друга при `390×844`!

#### III. Пошаговый инженерный план реализации
1. Прогнать полный аудит всех `.css` файлов в `apps/web/src/styles/**` на неслойные утилиты, глобальный `(pointer: coarse)`, старые HEX-цвета, `z-index > 200` и неотключаемый `backdrop-filter` при `.low-spec-mode`.
2. Починить все найденные нарушения (включая наезд `"Расходники" ∩ "Ещё"` в мобильном нижнем баре на `#shift` при `390×844`!).
3. Добавить автоматические проверки этих правил в `scripts/check-css-tokens.mjs` и `scripts/check-ui-purity.mjs` (чтобы ни один будущий коммит не протащил `(pointer: coarse)` или `#1e293b`!).
4. Снять 5-вьюпортный контрольный прогон (PC `1440×900` Light/Dark, PC `1366×768`, Планшет/Моноблок `1024×768` touch, Mobile `390×844` Light/Dark) на 10 ключевых экранах + `2× flash`-критики.

#### IV. 🚨 Где НЕЛЬЗЯ косячить и Машинный DoD
- **Запрещено** лечить конфликты каскада через `!important` (кроме явного `.low-spec-mode` отключения анимаций/blur и `@media print`!) — лечить порядок слоёв `@layer`!
- **Запрещено** оставлять даже `1px` горизонтального скролла на `390×844` или `1366×768`.
- **Машинный DoD:** `npm run check:css-tokens` + `npm run check:ui-purity` + `npm run check:buttons` = **`EXIT 0 (0 нарушений)`**; `0` наездов в мобильном нижнем баре на `#shift`; 5-вьюпортный прогон + `2× flash` = **`ACCEPT`**.

---

## 📊 ЖИВАЯ КАРТА UI KIT 2.0 ДОЛГА И ПОТЁМКИНСКИХ ДЕФЕКТОВ (Neon #1 Red-Team Audit)

> Зафиксировано на базе `npm run check:ui-purity -- --summary` (`total UI Kit migration debt = 1216`, `clinical_admin_secret_leak = 1`, `inline_style_token_bypass = 0`) и `scanWebUiTree()`. Все пир-стоп-зоны (`schedule`, `settings`, `odontogram`, `billing`, `imaging`, `emr`, `visit`) исключены из правки и указаны лишь для полноты общей суммы 1216.

### Разбивка 1216 нарушений UI Kit 2.0 по папкам (топ разблокированных целей для `W09`/`W10`):
1. **`components/documents/` — 370** (`input: 152, textarea: 103, checkbox_radio: 85, select: 26, slider_date_file: 4`). Главные концентраторы:
   - `forms/PostVisitRecommendationsForm.tsx` (17), `forms/TreatmentPlanAcceptanceForm.tsx` (17), `forms/CompletedWorksActForm.tsx` (16), `forms/TreatmentCostEstimateForm.tsx` (16), `forms/PaymentInvoiceDocumentForm.tsx` (15), `forms/TreatmentPlanDocumentForm.tsx` (15), `forms/WarrantyServiceMemoForm.tsx` (15), `forms/MedicalRecordCopyRequestForm.tsx` (14), `forms/PaymentReceiptForm.tsx` (14), `forms/InstallmentScheduleForm.tsx` (13), `forms/MedicalDocumentReleaseReceiptForm.tsx` (12), `forms/xrayReferral/XrayReferralFields.tsx` (12), `forms/OrthodonticPatientCardForm.tsx` (11), `forms/PaymentRefundCorrectionRequestForm.tsx` (11), `forms/ProcedureSpecificConsentForm.tsx` (11).
   - **План закрытия `documents` (370 -> 0):** создать/переиспользовать в `components/documents/forms/shared/` обёртки над `<DenteInput>`, `<DenteTextarea>`, `<DenteSelect>`, `<DenteCheckbox>` и мигрировать формы пакетами по 5 файлов с контролем `tab-by-tab` визуального отступа и отсутствия `disabled` на CTA.
2. **`components/radiology/` — 137** (`slider_date_file: 50, modal_overlay: 22, checkbox_radio: 21, select: 17, button: 13, input: 7, textarea: 7`). Топ-файлы: `mpr/CbctSettingsDrawer.tsx` (14), `reportStudio/ReportPrintSettingsModal.tsx` (11), `tuner/studio/CbctSlidersPanel.tsx` (7), `mobileViewer/MobileThumbActionButtons.tsx` (6).
3. **`components/copilot/` — 46** (плюс снос дев-понтов `Token Budget`, `BYOK`, `Матрица возможностей`, `DICOM Dropzone` из `CopilotSettingsModal.tsx` и вкладок `CopilotSettings*.tsx`).
4. **Прочие разблокированные домены UI Kit:** `other` (59), `communications` (27), `egisz` (27), `workspace` (27), `headerModules` (25 — `StatusBlockTelephony.tsx`, `StatusBlockOfflineSync.tsx` и др.), `doctor-portal` (24), `marketing` (24), `portal` (23), `clinicalAiPersonalize` (20), `appLayout` (18), `endo` (18), `prescriptions` (18), `shift` (17), `surgery` (16), `common` (14), `knowledge` (14), `pediatric` (14), `scanner` (14), `auth` (13), `integrations` (12), `mdlp` (11), `network` (11), `chat` (10), `pages` (10), `catalog` (9), `orthopedics` (8), `inventory` (7), `warranty` (7), `gnathology` (6), `Omnibar.tsx` (6), `analytics` (5), `booking` (5), `doctor` (5), `recalls` (5), `telephony` (5), `dsd` (4).
5. **`lib/` — 1 (`clinical_admin_secret_leak: 1`):** `lib/denteRequestHeaders.ts:91` (`denteAdminSecretRequestHeaders`) + последние 2 не-тестовых вызывателя `hooks/domains/useAuthLogic.ts:188,201,214,227` и `utils/AuthOnboardingHelpers.ts:360,373` -> перевести на `staffToken || clinicToken` и выжечь легаси-экспорт + фразу про `"секрет расписания"` в `communications/CommunicationTaskCard.tsx:55`.


### Статус точечных фиксов Neon #1 и дополнительные цели зачистки (`W09`/`W10`/`W14`)
- **Уже исправлено и проверено (`check:ui-purity --ratchet` PASS, 77/77 unit-тестов PASS, `tsc` 0 ошибок в правленных файлах, `check:encoding` PASS):**
  - Удалены 168-байтные пустышки `apps/web/public/photos/vita_a2_clinical_guide.jpg` и `vita_a2_shade_reference.jpg` + бутафорская кнопка «Образец» (`components/lab/shades/DentalLabPhotoReference.tsx`, тест `dentalLabShadeDom.test.tsx`).
  - Оживлён клик по снимкам в ленте истории (`components/patients/patientHistory/TimelineAttachmentsSection.tsx` -> `PlanScanViewerModal` / `IntraoralScan3DViewerModal`).
  - Убран no-op `onClick={() => {}}` в `ImplantWorkspaceViewportLayout.tsx:111`, монстр `zIndex: 99999` -> `60` в `RadiologyConsultationSplit.tsx:48`, нечитаемый `text-slate-300` -> `text-[var(--ink-muted)]` в `ConsultationBottomDock.tsx:96`, прод-дефолт `demo_cbct_patient` / `autoLoadDemo` в `CbctStandaloneStudioView.tsx:24,26`.
  - Убрана устаревшая фраза про `"секрет расписания в настройках"` в `CommunicationTaskCard.tsx:55`, тихие `if (!res.ok) return []` в `mdlpApiClient.ts:136,208`, захардкоженные `"7701"`/`"1980-01-01"`/`"ООО «ДЕНТЕ КЛИНИК»"` в `useDocumentStudioSignAndIssue.ts:804`, `useEgiszRemdState.ts:118,133`, `useInformedConsentStore.ts:55`, и починена вёрстка/футер/сегменты `EgiszCertificatesHubModal.tsx` (**`ACCEPT`** по 4-State PNG).
- **Оставшиеся цели в `W09`/`W10`/`W14` (для Zero-Guessing исполнения):**
  - Выжечь `if (!res.ok) return` + зашитые суммы в `dsd/Dsd2StudioModal.tsx:173,259,302`, `gnathology/GnathoTmjStudioModal.tsx:152,216`, `prescriptions/prescriptionApiClient.ts:79`, `portal/patientCabinet/presets/alexeyWarranties.ts:83`.
  - Выжечь `!important` CSS-хаки в `analytics/curatorStyles/curatorFiltersAndQueue.css:24-31`, `analytics/executiveStyles/*.css`, `catalog/mappingDiff/priceMappingDiff.css:701-738`.
  - Вывести `useAppLogicContext()` из `analytics/CuratorDashboard.tsx:8`, `LostPatientsPanel.tsx:3`, `EgiszMonitor.tsx:11`, `patients/PatientOverviewTab.tsx:3`, `PatientCommunicationTimelineWidget.tsx:3`, `workspace/recentPatients/useRecentPatients.ts:2`, `communications/campaignPanel/useCampaignPanel.ts:2` (+9 прочих).
  - Сжечь последние вызовы `denteAdminSecretRequestHeaders` в `hooks/domains/useAuthLogic.ts:188,201,214,227` и `utils/AuthOnboardingHelpers.ts:360,373` -> убрать экспорт в `lib/denteRequestHeaders.ts:91` (`clinical_admin_secret_leak: 1 -> 0`).

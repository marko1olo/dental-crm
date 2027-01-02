# 📘 Том 08A — Эшелоны I и II: Гигиена Репозитория, Живой ИИ & STT 2026/2027, UI Kit 2.0 до Нуля и 5 Экранов Первого Дня (`W01 → W14`)

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** поверх `2026-12-31` в `main` закрыты **`B615` (`e3b17e8a90`)** (`DenteButton :where()`, `035` mobile + `ArchViewOptionsPopover`), **`B621` (`0eeaf28818`)** (`045`/`013` mobile header, тёмная рамка Segmented), **`B616` (`91fa37f16e`)** (`7×` scoped `selectProviderKey`), **`B625` (`be9035d86d`)** (drag handle `copilotStudio.css:72`), **`B624` (`ee0f759563`)** (`AiActionUndoBar`). Открыты: `waveE1_r2 REJECT` (`6.80/8.40`, `B614` для `r3`), `waveE2_r2` (съёмка), `Audit61-RO A61-01..28` (`B631/B632/B633/B628`) — актуально в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md).
>
> **Синхронизация шапки `2026-12-31` (`HEAD = 9fdb1beed2`, `DocsSync-Wave40 / Batch396`):** **`MAX_MULTIPLE_IMPLEMENTATIONS = 222`** (`check-route-callers.mjs:1053`), **`DDL 0364 → следующий 0365`**, живой статус `W01–W14` и коммиты `Wave39/40` (`B375..B389`, `B392`) — в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
>
> *Предыдущая синхронизация шапки `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30`):* живой статус волн `W01–W14` и счётчики см. в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) (`check:i18n = 0/0`, `DDL 0364 APPLIED`, `web_7tok = 0/0` `B289`, `styles/ var(--(?:warn-line|danger),) = 0/0` `B292`, `PublicImplantPassportPage` `B284` ждёт `4-state PNG`, `web_stomat_nondemo = 81f/103h`, `web_rgba_30_41_59 = 5f/5h` `gate0/*`).
>
> *Предыдущая синхронизация шапки `2026-12-29` (`HEAD = 48ae5078a4`):* живой статус волн `W01–W14` и счётчики см. в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) (`check:i18n = 0/0`, `DDL 0364 APPLIED`, `api/web tsc = 0`, `SpeechAndAiZeroHardcodeModels 48ae5078a4`). **Закрытые и исторические секции (`W02`, `W04`, `W05`, `W06`, `W08`, `W11`, `Neon #1 1216`) перенесены 1:1 без потерь** в [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md) (в рутинной работе архив НЕ читать).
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
> 📦 **1:1 в архиве:** см. [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md) (`L62..L107`).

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
> 📦 **1:1 в архиве:** полная историческая спека (`L148..L193`) перенесена в [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md). Живое состояние `cloud-relay` и динамического манифеста (`48ae5078a4`) — в [`08R`](./08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md) и [`08S_LLM`](./08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md).

---

### `W05` · Голосовая ОС (`Silero VAD v5` + `GigaAM-v3/v4` + `photo_triage_vision`, историческая спека)
> 📦 **1:1 в архиве:** исходная спека локального `onDeviceStt` (`L194..L245`) перенесена в [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md). Онлайн-MVP — 100% серверный голос (`08S_LLM`, `48ae5078a4`); опциональные Electron-пакеты — в [`08N §6.2`](./08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md).

---

### `W06` · Массовый Сапёрный Прожиг `quality-ratchet` (исторический срез `5 384 → < 2 500`)
> 📦 **1:1 в архиве:** см. [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md) (`L246..L296`). Актуальные метрики храповика — в [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).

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

### `W08` · ✅ DONE (`H-7`, `2026-12-14`, `18 PNG 2× flash ACCEPT`) · Полная Зачистка `settings/`
> 📦 **1:1 в архиве:** см. [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md) (`L350..L384`).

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

### `W11` · ✅ DONE (`H-10` + `W11-Radiology`) · Полная Зачистка `imaging/`, `radiology/`, `diagnostics/`, `photography/`
> 📦 **1:1 в архиве:** см. [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md) (`L439..L464`). Актуальный трек КЛКТ/ОПТГ/DICOM (Zero-Hardcode `§0`, `V11-UNIVERSAL` / `V11.1`) — в [`CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md`](./CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB.md) и [`IMAGING_RADIOLOGY_2D_VIEWER_SPEC.md`](../../../docs/IMAGING_RADIOLOGY_2D_VIEWER_SPEC.md).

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

## 📊 ЖИВАЯ КАРТА UI KIT 2.0 (исторический срез Neon #1 `1216`)
> 📦 **1:1 в архиве:** полный снимок Neon #1 (`L557..L581`, `total UI Kit migration debt = 1216`) перенесён в [`_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md`](./_archive/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT_ARCHIVE.md). Актуальный статус UI-долга — в [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) и [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md).

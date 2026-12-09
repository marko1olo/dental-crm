# 📘 Том 08A — Эшелоны I и II: Гигиена Репозитория, Живой ИИ-Контур, UI Kit 2.0 до Нуля и 5 Экранов Первого Дня (`W01 → W14`)

> **Навигация:** [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | **Тома:** **08A (`W01–W14`)** · [`08B (W15–W26)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) · [`08C (W27–W37)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08C_RELEASE_WAVES_ECHELON_5_6_DEPLOY_PILOT_AND_V3_ROI.md) · [`08D (W38–W42)`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08D_RELEASE_WAVES_ECHELON_7_HORIZON_V4_ECOSYSTEM.md)
> **Стандарт глубины:** Каждая волна расписана так, чтобы субагент уровня **Hydrogen (`Medium`)** мог взять её и выполнить на `100% DONE` без архитектурных догадок, с точными файлами, контрактами, защитой от типовых граблей и машинным DoD.

---

## ЭШЕЛОН I — Гигиена Репозитория, CI-Контракты и Живой ИИ-Контур (`W01–W06`)

### `W01` · OpenAPI 3.1 SDK Sync & CI Contract Lock (`MINE-30`)
1. **Клинико-инженерная проблема сейчас:** По прямому замеру `2026-12-09` команда `node scripts/generate-openapi.mjs --check` завершается с **`EXIT 1`** (`apps/api/openapi.generated.json` и `packages/shared/src/apiClient/generatedClient.ts` отстали от роутов `HEAD` и не включают `DDL 0340` и последние правки `routeRegistrar.ts`). В результате веб-клиент, будущий Android-клиент и внешние партнёры (`V3-B5`) не имеют актуального сгенерированного SDK, а дрейф контрактов остаётся незамеченным до ручного запуска.
2. **Точный скоуп файлов:** `scripts/generate-openapi.mjs`, `apps/api/openapi.generated.json`, `packages/shared/src/apiClient/generatedClient.ts`, `packages/shared/package.json`, `package.json`, `scripts/hooks/pre-commit` (либо `.github/workflows/*.yml`). Стоп-зона: **не менять** сами бизнес-роуты в `apps/api/src/routes/**`, если только какой-то роут не падает на генерации схемы (в таком случае чинить Zod-схему строго в том же роуте или сдавать досье L1).
3. **Пошаговый план исполнения:**
   - **Шаг 1 (Запуск генератора):** дождаться коммита `0340` (`V3-A1..A4`), затем выполнить `node --max-old-space-size=2048 scripts/generate-openapi.mjs` и изучить diff в `openapi.generated.json` и `generatedClient.ts`.
   - **Шаг 2 (Устранение предупреждений):** проверить вывод генератора на `0 warnings` (отсутствующие `responseSchema`, некорректные `z.any()` или дублирующиеся `operationId`). Каждое предупреждение устранить в соответствующем роуте через явные Zod-схемы.
   - **Шаг 3 (Сборка и сквозной typecheck):** выполнить `npm run build -w @dental/shared`, затем `npm run typecheck -w @dental/api` и `npm run typecheck -w @dental/web` — убедиться, что обновление `generatedClient.ts` не сломало ни одного потребителя.
   - **Шаг 4 (Замок в CI):** подключить `node --max-old-space-size=2048 scripts/generate-openapi.mjs --check` в CI-пайплайн (и в pre-commit при изменении `apps/api/src/routes/**`).
4. **Подводные камни для Гидрогена:** не запускать генерацию с дефолтным лимитом памяти Node (на Windows нужно `--max-old-space-size=2048`); не править `generatedClient.ts` вручную — только через генератор!
5. **DoD и верификация:** `node scripts/generate-openapi.mjs --check` → **`EXIT 0` (`0 warnings`)**, `@dental/shared build = 0`, `api/web tsc = 0`, `check:diff = PASS`.

---

### `W02` · Тотальная Санация `scripts/` (`1 713 → <= 75` Канонических Скриптов, `MINE-28`)
1. **Проблема сейчас:** В корневой папке `scripts/` на `2026-12-10` накопилось **`1 713` файлов**, из которых **`1 084` — одноразовые захватчики скриншотов** (`capture-*`, `proof-*`, `shot-*`, `xray-*`) и **`257` ad-hoc smoke/test скриптов**, оставшихся от десятков прошлых спринтов. Это в 20 раз превышает реальную потребность репозитория (`30` `check-*`, `23` `audit-*`, `12` `db/seed`, `visual-harness.mjs`) и замедляет поиск, индексацию и работу агентов.
2. **Точный скоуп файлов:** `scripts/**`, `package.json`, `.github/workflows/**`, `scripts/hooks/**`, `.agents/COMMANDS_AND_TESTS.md`.
3. **Пошаговый план исполнения:**
   - **Шаг 1 (Инвентаризация живых ссылок):** собрать полный список скриптов, на которые ссылаются `package.json`, `.github/workflows/**`, `scripts/hooks/**`, `scripts/tests/**`, `.agents/**` и тесты через `batch_search`. Эти файлы помечаются как **`KEEP_CANONICAL`**.
   - **Шаг 2 (Консолидация захвата PNG):** проверить все уникальные пресеты маршрутов из `capture-*` скриптов — убедиться, что единый `scripts/visual-harness.mjs` (и `scripts/check-ui-xray.mjs`) поддерживает захват любого экрана/модалки через параметры `--target` / `--route` / `--modal`. Недостающие 2–3 пресета перенести в `visual-harness.mjs`.
   - **Шаг 3 (Проверка зависимостей между скриптами):** через `batch_search` убедиться, что ни один `KEEP_CANONICAL` скрипт не импортирует удаляемые утилиты из `scripts/lib/` или `scripts/helpers/`.
   - **Шаг 4 (Очистка и обновление документации):** удалить одноразовые скрипты (или сформировать точный проверенный manifest удаления для L1 `git rm`), обновить `COMMANDS_AND_TESTS.md`.
4. **Подводные камни для Гидрогена:** **НЕ удалять** ни один скрипт из `scripts/check-*`, `scripts/quality-ratchet.mjs`, `scripts/dice-audit.mjs`, `scripts/generate-openapi.mjs`, `scripts/visual-harness.mjs`, `scripts/db-*`, `scripts/seed-*` или любой скрипт, упомянутый в `package.json`! Проверять через `batch_search` строго на диске, а не только `git grep`.
5. **DoD и верификация:** `scripts/` содержит `<= 80` файлов; все команды `package.json` (`check:ratchet`, `check:ui-purity`, `check:backend-rot`, `check:doors`, `check:encoding`, `audit:dice`, `check:ui-xray`) отрабатывают с **`EXIT 0`**.

---

### `W03` · Вынос `1.76 ГБ` `docs/proofs/` из Git и Внешнее Хранилище Пруфов (`MINE-28`)
1. **Проблема сейчас:** Папка `docs/proofs/` содержит **`9 219` файлов суммарным весом `1 761.5 МБ`**. Хранение временных скриншотов регресса в git раздувает `.git`, тормозит `git status` / `git diff` и мешает будущей передаче репозитория команде.
2. **Точный скоуп файлов:** `.gitignore`, `docs/proofs/**`, `docs/screenshots/showcase/**`, новый `scripts/upload-proofs-s3.mjs`, `scripts/visual-harness.mjs`.
3. **Пошаговый план исполнения:**
   - **Шаг 1 (Отбор эталонов):** оставить под версионным контролем только **`<= 30` эталонных showcase-PNG** в `docs/screenshots/showcase/` (для документации, сайта и README) и компактные текстовые/JSON-отчёты (`xray-summary.json`, `DEFECT_LEDGER.json`).
   - **Шаг 2 (Игнорирование тяжёлых PNG):** добавить `docs/proofs/**/*.png` и `docs/proofs/**/*.jpg` в `.gitignore` (после снятия с индекса через `git rm --cached -r docs/proofs/**/*.png` на стороне L1).
   - **Шаг 3 (S3-аплоадер пруфов):** написать `scripts/upload-proofs-s3.mjs` (использует S3-совместимый клиент с Selectel/Yandex Object Storage, группирует PNG по `YYYY-MM-DD/<commit_short_sha>/<domain>/` и выводит компактную markdown-таблицу ссылок для PR/коммита).
   - **Шаг 4 (Интеграция в `visual-harness.mjs`):** добавить флаг `--upload` и локальную автоочистку старых локальных прогонов `docs/proofs/` старше `7` дней.
4. **Подводные камни:** не удалять `docs/screenshots/showcase/*.png` и не ломать текущие ссылки в `README.md`; S3-загрузка должна работать строго через env-переменные без зашитых ключей (`0` секретов в репо).
5. **DoD и верификация:** `git status` не подхватывает новые PNG из `docs/proofs/`, `check:encoding` ускоряется, `upload-proofs-s3.mjs` покрыт unit-тестом на мок-транспорте.

---

### `W04` · Живой `Sealed AI Gateway Relay` & `ModelManifestV2` CDN (`MINE-08 / MINE-34`)
1. **Проблема сейчас:** В `HEAD` (`d7fb4e24a3`) клиентская логика синхронизации `ModelManifestV2` и `GET /api/ai/models/availability` уже реализована, но сам серверный шлюз в `apps/cloud-relay` ещё не отдаёт подписанный манифест и не проксирует запросы к LLM/Audio с проверкой аппаратной лицензии. Без этого `.exe`/`.apk` не могут работать «из коробки» на платформенных ключах без риска их вытаскивания из RAM.
2. **Точный скоуп файлов:** `apps/cloud-relay/src/**`, `apps/api/src/ai/modelManifestV2.ts`, `packages/shared/src/ai/`, `apps/cloud-relay/src/__tests__/`.
3. **Пошаговый план исполнения:**
   - **Шаг 1 (Подписанный Manifest Endpoint):** добавить в `apps/cloud-relay` маршрут `GET /manifests/model-manifest-v2.json` с кэшированием `ETag`, инкрементальным `manifestSeq`, списком актуальных моделей (`gpt-*`, `gemini-*`, `yandexgpt`, `gigachat`, `whisper/sherpa-onnx` веса + SHA-256), `serverNowIso` (защита от CMOS clock skew `MINE-24`) и Ed25519 подписью.
   - **Шаг 2 (Sealed AI Proxy):** реализовать `POST /ai-gateway/chat/completions` и `POST /ai-gateway/audio/transcriptions` в `apps/cloud-relay`:
     - проверяет Ed25519 лицензию клиники + `HMAC-nonce` (с окном допуска `serverNowIso` ± 5 мин);
     - проверяет 4-уровневую квоту/rate-limit (в т.ч. жёсткий cap для `demo`);
     - подставляет платформенный API-ключ из ENV сервера РФ **строго в оперативке релея** (`0` байт ключа возвращается клиенту!) и стримит ответ (SSE / JSON) с `flush_interval` без буферизации.
   - **Шаг 3 (Анти-утечка логов):** гарантировать `redactInlineUrlSecrets` и запрет логирования ПДн-текстов сообщений на релее (`0 PHI at rest`).
4. **Подводные камни:** не использовать `withSuperuserBypass` и не хранить историю переписок пациентов на `cloud-relay`; обязательно ставить `AbortSignal.timeout` на исходящий `fetch` к LLM-провайдеру.
5. **DoD и верификация:** `npm run typecheck` в `apps/cloud-relay` = `0`, 6Г-тест проксирования + проверки Ed25519 подписи манифеста + `401` при невалидной лицензии + отклонение устаревшего `manifestSeq` = `PASS`.

---

### `W05` · Нативный On-Device STT Бинарник + UI Диагностики & `photo_triage_vision` (`V2–V5` Финал)
1. **Проблема сейчас:** В `d7fb4e24a3` заложены TS WAV-ресемплер, DPAPI-карантин `app_data/models/stt/` и `photo_triage_vision` на бэке, но (а) в каталоге весов `sha256: null`, т.к. нет реальной обвязки скачивания/запуска нативного `sherpa-onnx` / `whisper-cli`, (б) в UI Настроек ИИ нет панели скачивания/проверки офлайн-голоса, и (в) в фотопротоколе не выведен чип авто-триажа качества кадра (`photo_triage_vision`).
2. **Точный скоуп файлов:** `electron/src/stt/**`, `apps/api/src/speech/**`, `apps/web/src/features/settings-onboarding/sections/ai/**`, `apps/web/src/components/photography/`.
3. **Пошаговый план исполнения:**
   - **Шаг 1 (On-Demand Downloader + SHA-256 Verifier):** реализовать потоковую загрузку выбранного STT-пакета из `ModelManifestV2` (`sherpa-onnx-ru` / `whisper-base` / `gigaam-int8`) в `app_data/models/stt/` (строго ВНЕ `slot_a/slot_b` и `DENTETB2`!) с проверкой `SHA-256` до активации и кнопкой удаления.
   - **Шаг 2 (Process Runner под `MemoryTier`):** запускать бинарник с `Job Object` / `timeoutMs`, проверкой `ElectronResourceLeaseArbitrator` (`MINE-15` на 4 ГБ ПК выгружает конфликтующий ML-воркер!) и честным fallback на облако РФ при отсутствии бинарника.
   - **Шаг 3 (UI в Настройках ИИ — строго `8zg` без дев-понта):** спокойная карточка «Голосовая диктовка без интернета» (выбор пакета, размер в МБ, кнопка «Скачать» / «Удалить» / «Проверить микрофон», **0** упоминаний `ONNX`, `INT8`, `BiDi`, `<50мс`).
   - **Шаг 4 (UI Фотомоста):** подключить бейдж `photo_triage_vision` в фотопротоколе («Снимок чёткий» / «Смазан, лучше переснять»).
4. **DoD и верификация:** Electron + API + Web тесты PASS, `4-State PNG` панели ИИ и фотопротокола + `flash`-критик `ACCEPT`.

---

### `W06` · Массовый Сапёрный Прожиг `quality-ratchet` (`TOTAL DEBT 5 420 → < 2 500`)
1. **Проблема сейчас:** После `fa9d015d0d` `TOTAL DEBT = 5 420` (`as T = 2 752`, `test casts = 1 030`, `x! = 443`, `as Record = 94`, `empty catch = 72`, `test-early-return-guard = 963`).
2. **Нарезка на 4 параллельных батча (строго Disjoint File Scopes для Гидрогенов):**
   - `W06A` (`apps/api/src/services/**`): выжечь все `empty-catch`, `as Record` и `as T` через Zod `safeParse` и `isPlainRecord`.
   - `W06B` (`apps/web/src/services/**` + `apps/web/src/hooks/**`): выжечь `as T` на ответах API через `unwrapApiEnvelope` + type guards + `clientLogger.warn`.
   - `W06C` (`packages/shared/src/**`): зачистить оставшиеся `x!` и `as T` (оставить только `0` на I/O и парсерах).
   - `W06D` (`tests/**`): переписать `test-unsafe-double-cast` и `test-early-return-guard` (`963 → <= 450`) на строгие `assert.ok` и реальные фикстуры.
3. **Закон Двойного Счётчика:** при сносе кастов число ошибок `tsc` обязано падать (либо оставаться `0`). После каждого батча L1 прогоняет `npm run check:ratchet` (с ужесточением `sanitary-baseline.json`).

---

## ЭШЕЛОН II — Тотальный UI Kit 2.0 (`2 776 → 0`) и 5 Экранов Первого Дня (`W07–W14`)

> **Единые правила для всех волн `W07–W12` (UI Kit 2.0):**
> - Заменять сырые `<button>`, `<input>`, `<select>`, `<textarea>`, `<input type="checkbox|radio|range|date|file">` и самописные модалки `fixed inset-0` строго на канонические примитивы из `apps/web/src/components/ui/` (`DenteButton`, `DenteInput`, `DenteSelect`, `DenteTextarea`, `DenteCheckbox`, `ResponsiveModalSurface`, `DenteBadge`, `DenteMoney`).
> - Внутри таблиц и повторяющихся карточек — **ТОЛЬКО `variant="secondary"` или `"ghost"`**, ровно **1 `variant="primary"` (`#0d9488`)** на весь экран/модалку (`8am`).
> - На `<= 768px` все тач-таргеты `>= 44×44px`, `0px` горизонтального скролла (`scrollWidth <= innerWidth`), `0` обрезаний `...` на кнопках и табах.
> - **Обязательная двойная приёмка:** каждый домен снимает 4-State PNG (`1440×900` Light/Dark + `390×844` Light/Dark внутри живого `AppShell` на `http://127.0.0.1:5173/`), прогоняет своего `flash`-критика до `ACCEPT` и сдаёт L1 на финального критика.

### `W07` · `UK-2A`: Расписание (`components/schedule/**` — `513` raw контролов + `5` `adminSecret`)
1. **Живой срез `10.12`:** `502` файла, **`420` `<button>`, `40` `<input>`, `39` `<select>`, `14` `fixed inset-0`**, **`5` `denteAdminSecretRequestHeaders`** (`clinical_admin_secret_leak`) и **`44` прямых `fetch()`**! Это самый крупный очаг технического долга на фронте.
2. **План работ:**
   - Разбить внутренне на подгруппы (`scheduleGrid/`, `appointmentModal/`, `doctorFreeSlots/`, `scheduleViewModules/`, `mobile/`), пошагово переведя все кнопки/инпуты/селекты/модалки на `@/components/ui`.
   - Выжечь все `5` `denteAdminSecretRequestHeaders` в `schedule/` → `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` + UUIDv7 `Idempotency-Key`.
   - Убедиться, что на `390×844` в `ScheduleMobileAgendaView` сверху строго `<= 2` полосы (`48px` шапка + `ScheduleMobileWeekStrip`), `0` дублирующих полос `Сегодня | Завтра`, и sticky CTA «Новая запись» в Thumb Zone.
3. **DoD:** `node scripts/check-ui-purity.mjs --list ...` по `components/schedule` = **`0`**, `4-State PNG` расписания (Лента, Сетка, Модалка записи, Свободные окна) `ACCEPT`, `schedule` тесты PASS.

### `W08` · `UK-2B`: Приём, ЭМК, Диагностика, Copilot, Анестезия и Экстренные (`177` raw контролов)
1. **Живой срез `10.12`:** `components/visit` (`45` raw, `30` `fetch`), `components/emr` (`51`), `components/diagnostics` (`80`), `components/copilot` (`37`, `48` `fetch`), `components/anesthesia` (`41`), `components/emergency` (`44`). *(Стоп-зона пока работает `cae5aee1`: не трогать `VisitTabNav.tsx` до его коммита!)*
2. **План работ:**
   - Перевести кнопки, формы и модалки всех 6 модулей на UI Kit 2.0 (`ResponsiveModalSurface`, `DenteButton`, `DenteInput`, `DenteSelect`).
   - В `components/diagnostics/` и `components/emr/` проверить отсутствие дублей кнопки «Норма» и отсутствие блокировки (`disabled`) кнопок «Сохранить / Печать» (`8e`).
   - В `components/anesthesia/` убедиться, что соблюдается табу `8y` (никаких калькуляторов токсичности — только справочный выбор препарата и дозы из проведённой процедуры).
3. **DoD:** `check:ui-purity` по всем 6 папкам = **`0`**, `4-State PNG` приёма, ЭМК и шторки Copilot `ACCEPT`.

### `W09` · `UK-2C`: Настройки и Онбординг (`components/settings` `289` + `features/settings-onboarding` `34`)
1. **Живой срез `10.12`:** `400 + 73` файла, **`233 + 15` `<input>`, `46 + 3` `<select>`, `5 + 16` `<button>`, `5` `fixed inset-0`**.
2. **План работ:** Заменить все сырые поля форм настроек на `DenteFormField` + `DenteInput` + `DenteSelect` + `DenteButton` (с поддержкой серверных `fieldErrors` из Zod `UK-1`), унифицировать отступы и `ResponsiveModalSurface` на `390×844` (`>= 44px`).
3. **DoD:** `check:ui-purity` в обоих каталогах = **`0`**, `4-State PNG` ключевых вкладок Настроек и `ClinicLaunchWizard` `ACCEPT`.

### `W10` · `UK-4A`: Документы, ЕГИСЗ, Портал, Коммуникации и Маркетинг (`358` raw контролов)
1. **Живой срез `10.12`:** `components/documents` (`288` raw — `256` инпутов в редакторах бланков!), `egisz` (`24`), `portal` (`23`), `communications` (`23`), `marketing` (`23`).
2. **План работ:** В `documents/` вынести повторяющиеся текстовые поля бланков в компактный `<DenteInput>` без поломки превью A4 (`@media print` в `DentePrintEngine` должен оставаться строго чёрным по белому `#ffffff / #111827`!). Дожать 23 инпута в `portal`, `communications`, `marketing` и 24 в `egisz`.
3. **DoD:** `check:ui-purity` = **`0`** по этим 5 доменам, `DentePrintEngine` и портал пациента `4-State PNG ACCEPT`.

### `W11` · `UK-4B`: Радиология, PACS и Фотопротокол (`imaging` `179` + `radiology` `133` + `photography` `22`)
1. **Живой срез `10.12`:** `components/imaging` (`146` `<button>`, `21` `<input>`, `6` `<select>`, `6` модалок), `components/radiology` (`81` `<input>`, `22` `fixed inset-0`, `17` `<select>`, `13` `<button>`), `components/photography` (`22` raw).
2. **План работ:** Перевести панели на `@/components/ui` с тёмными Darkroom-токенами (`8zg` — **никакой светлой темы на КЛКТ!**), убрать лишнее нагромождение кнопок на 1-м слое в свёрнутые блоки или `<DenteSelect>`, починить возможную утечку скролла в модалках.
3. **DoD:** `check:ui-purity` = **`0`**, Darkroom `Tab-by-Tab` PNG (`MPR`, `Панорама`, `Эндо`, `Имплант`, `3D`) + `photography` `4-State PNG` `flash`-критик `ACCEPT`.

### `W12` · `UK-5`: Финальный Дожиг `check:ui-purity = 0` (`patients` `117` + Хвосты)
1. **Живой срез `10.12`:** `components/patients` (`117` raw, `51` `fetch`), `components/headerModules` (`25`), `components/workspace` (`27`), `components/doctor-portal` (`24`), `components/ui` (`32` — проверить внутренние примитивы), `components/treatment-plans` (`20`), `components/orthodontics` (`27`).
2. **План работ:** Добить остатки по `node scripts/check-ui-purity.mjs --list ...` до **абсолютного нуля** по каждому из 34 правил, обновить `scripts/config/ui-purity-baseline.json` (закрепить все потолки = `0`!).
3. **DoD:** `npm run check:ui-purity` → **`0 / 0`** (ни одного сырого контрола или inline-стиля во всём `apps/web/src`!).

### `W13` · `F1-D Final`: Перевод 5 Главных Экранов на `useClinicQuery` + `/api/bootstrap` (`MINE-18`)
1. **Проблема сейчас:** Движок `useClinicQuery` (`apps/web/src/lib/query/`) написан и работает в 24 файлах, но главные экраны (`schedule`, `patients`, `visit`, `copilot`, `settings`) всё ещё делают `250+` прямых `fetch()` мимо кэша.
2. **План работ:**
   - Внедрить `useClinicQuery` + `ETag /api/catalogs/*` для справочников (прейскурант, врачи, кресла, шаблоны) и `useClinicBootstrapQuery` при старте оболочки.
   - Перевести `PatientsView`, `ScheduleView`, `VisitView`, `ExecutiveDashboard` и `InvoicesView` на канонические Query-хуки + `useClinicMutation` с автоматической инвалидацией ключей после записи (`8zq`).
3. **DoD:** Количество прямых `fetch()` в `apps/web/src` снижено на `>= 75%`, переключение между 5 главными экранами не показывает лишних спиннеров и не теряет свежесозданные записи без `F5`.

### `W14` · `framer-motion` Purge + Аудит «Соло-Врач: Первые 15 Минут» (`MINE-29 / 8n`)
1. **План работ:**
   - Убрать `framer-motion` из оставшихся файлов `apps/web/src/components/leads/**` (`LeadCard`, `LeadConvertModal`, `LeadFormModal`, `LeadMobileFeedCard`, `LeadKanbanColumn`, `leadCardStyles`, `leadsFunnelAnalyticsModules/types`), заменить на `02-motion.css` + `.low-spec-mode` guard, удалить `framer-motion` из `apps/web/package.json`.
   - Пройти сквозной пользовательский путь роли `solo_doctor` (1–2 кресла): Регистрация/Запуск (`ClinicLaunchWizard`) → Расписание → Карта пациента → Приём/Одонтограмма/План → Касса (без ИНН физлиц) → Печать A4. Вычистить любые лишние попапы, подтверждения и корпоративные элементы (`0px` HQ/ЗТЛ/кураторов/ЗП-сеток).
2. **DoD:** `batch_search("framer-motion", "apps/web/src") = 0`, bundle size уменьшен, `4-State PNG` 5 экранов соло-врача `ACCEPT`.

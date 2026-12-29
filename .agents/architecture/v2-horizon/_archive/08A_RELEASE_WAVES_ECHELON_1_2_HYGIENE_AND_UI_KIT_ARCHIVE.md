# Archive — 08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT (1:1 Verbatim)

> Archived `2026-12-29` from `HEAD = 48ae5078a4` (`139,681 B -> live < 75 KB`, zero data loss).
> Live file: [08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md](../08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
> Do NOT read in routine work (Law #0).

---

<!-- ARCHIVED VERBATIM L3..L3: L3 (old header sync line replaced 2026-12-29) -->

> **Синхронизация шапки `2026-12-27` (`HEAD = 63b015aa4e`):** живой статус волн `W01–W14` и счётчики см. в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) (`check:i18n = 0/0` `7` локалей, `Guard-Hardener V19 205/205`, `DDL 0359 APPLIED`).

---

<!-- ARCHIVED VERBATIM L62..L107: W02 (DONE 2026-12-14, 338 -> 201, ceiling <= 205) -->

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


---

<!-- ARCHIVED VERBATIM L148..L193: W04 (Historical Sealed AI Gateway Relay spec — live core in apps/cloud-relay, see 08R/08S_LLM) -->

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


---

<!-- ARCHIVED VERBATIM L194..L245: W05 (Superseded onDeviceStt / sherpa-onnx spec — see 08N §6.2 & 08S_LLM) -->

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


---

<!-- ARCHIVED VERBATIM L246..L296: W06 (Historical quality-ratchet 5384 -> <2500 snapshot) -->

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


---

<!-- ARCHIVED VERBATIM L350..L384: W08 (DONE H-7 2026-12-14, 18 PNG 2x flash ACCEPT) -->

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


---

<!-- ARCHIVED VERBATIM L439..L464: W11 (DONE H-10 + W11-Radiology) -->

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


---

<!-- ARCHIVED VERBATIM L557..L582: Neon #1 Red-Team Audit (Historical 1216 UI Kit debt snapshot) -->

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


---

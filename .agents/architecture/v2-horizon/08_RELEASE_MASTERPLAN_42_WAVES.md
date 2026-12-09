# 🗺️ DENTE CRM — Генеральный Мастер-План к Релизу: 42 Подробные Волны (`W01 → W42`)

> **Дата:** `2026-12-10` | **Базовый срез:** `HEAD = e50f215c58` (`315` табл., `4 942` кол., `14 755` дин. импортов, `20 763` теста, `TOTAL DEBT = 5 420`)
> **Назначение:** Полная, пошаговая дорожная карта движения DENTE CRM от текущего инженерного состояния к **коммерческому релизу 1.0 в РФ (5 → 50 → 500 клиник)**, выходу в **СНГ (`KZ/UZ`) / Мир (`MENA/EU`)** и **экосистеме `Horizon v4`**. Каждая волна нарезана так, чтобы её мог автономно и без угадывания взять агент уровня **Hydrogen (`Medium`)** со строго изолированным скоупом.
>
> **Связанные документы:**
> - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — DDL-арбитраж `0315..0354`
> - [`04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md) — стратегия `PILOT-0 → v4`
> - [`05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md) — 34 скользкие зоны + 12 бомб i18n
> - [`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md) — боевой Runbook РФ (`<= 25k ₽/мес`) и P0-контракты

---

## Сводная Карта 7 Эшелонов к Релизу (`W01 → W42`)

| Эшелон | Волны | Главная цель к релизу |
|---|---|---|
| **I. Гигиена Репо, CI и Финал Текущих Хвостов** | `W01–W06` | Чистый OpenAPI, вынос `1.76 ГБ` PNG и `1 084` мусорных скриптов, `quality-ratchet` дожима, живые `Relay/STT` бинарники |
| **II. Тотальный UI Kit 2.0 (`0` долга) и 5 Экранов Первого Дня** | `W07–W14` | Сжигание `2 776 → 0` сырых контролов в `schedule/settings/documents/imaging/radiology/patients/visit/portal`, `useClinicQuery` в 5 Столпах, `0` `framer-motion` |
| **III. Броня БД, Синхронизации, WebSocket и Локалей** | `W15–W20` | Аудит `ON DELETE CASCADE` (`14` схем), `24` text-дат, `Orphan Media Blob GC`, WS `lastSeq` catch-up, `409` 3-way merge, `webhook_inbox`, `DiskSpaceSentinel` |
| **IV. Декомпозиция Монолитов, Память 12ч Смены и Бандл `<= 250 КБ`** | `W21–W26` | Распил `AppLogicContext` (`128` свойств) на 5 Zustand-сторов, распил топ-монолитов Web (`52`) и API (`125`), `12-Hour Shift` soak-test, `e.code` 10-сек администратор |
| **V. Боевой Деплой РФ, Подписанный `.exe` / `.apk` и Полевое Железо** | `W27–W30` | Инфраструктура Selectel/YC (`<= 25k ₽/мес`), EV `.exe` + RuStore `.apk` + Canary, HIL-прогон реальных ККТ/POS/КЛКТ, Реестр ПО Минцифры + ФИПС + 5 пилотов |
| **VI. Коммерческий Рост `Horizon v3 ROI`** | `W31–W37` | `MA-3` (`0346`), `O1–O2` (`0336–0337`), `O3–O6` (`0338–0339`), `HYB-05` (`0344`), `V3-LAB` (`0341`), `V3-FRANCHISE` (`0342`), `P1–P5` (`0343`), `I3-KZ` (`0345`) |
| **VII. Доминирование `Horizon v4` (2027–2028)** | `W38–W42` | `V4-1` L0 AI Support (`0347`), `V4-2` Eval Flywheel & Hands-Free (`0348`), `V4-3` Supply Marketplace (`0349`), `V4-4..5` DMS + Oral Twin (`0350–0351`), `V4-6..8` РУ РЗН + SDK + CFO (`0352–0354`) |

---

## ЭШЕЛОН I — Гигиена Репо, CI и Финал Блокеров Релиза (`W01–W06`)

### `W01` · OpenAPI 3.1 SDK Sync & CI Drift Lock (`MINE-30`)
- **Приоритет:** 🔴 P0 (сразу после коммита `0340` `V3-A1..A4`) | **DDL:** Нет
- **Зачем:** `openapi:generate --check` сейчас падает с `EXIT 1` (схема от `07.12`). Web/Android/партнёрские интеграции не могут опираться на протухший клиент.
- **Файлы:** `scripts/generate-openapi.mjs`, `apps/api/openapi.generated.json`, `packages/shared/src/apiClient/generatedClient.ts`, `scripts/hooks/pre-commit` (или CI workflow).
- **Контракт:** Запустить `node --max-old-space-size=2048 scripts/generate-openapi.mjs`, проверить `npm run build -w @dental/shared`, `npm run typecheck -w @dental/api`, `npm run typecheck -w @dental/web` и добавить `openapi:generate --check` в обязательный CI-пайплайн.
- **DoD:** `node scripts/generate-openapi.mjs --check` → `EXIT 0`, `0` warnings.

### `W02` · Санация `scripts/` (`1 713 → <= 65` канонических скриптов, `MINE-28`)
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Зачем:** Из `1 713` скриптов в `scripts/` **`1 084` — одноразовые захватчики PNG (`capture/proof/shot`)** и **`257` старых smoke-скриптов**, которые засоряют поиск, граф и голову агентов.
- **Файлы:** `scripts/**`, `package.json` (секция `scripts`).
- **Контракт:**
  1. Пропарсить все ссылки из `package.json`, `.github/workflows/**`, `.agents/**`, `scripts/hooks/**` — составить неприкосновенный белый список (`~30` `check-*`, `~23` `audit-*`, `~12` `db/seed`, `visual-harness.mjs`).
  2. Убедиться, что все нужные сценарии съёмки PNG покрыты единым `scripts/visual-harness.mjs` (добавить недостающие пресеты, если есть).
  3. Сдать L1 точный список одноразовых скриптов на `git rm` (проверив отсутствие импортов через `batch_search`).
- **DoD:** Количество файлов в `scripts/` `<= 80`, все `npm run check:*` и `package.json` скрипты проходят `EXIT 0`.

### `W03` · Вынос `1.76 ГБ` `docs/proofs/` из Git в S3/Артефакты (`MINE-28`)
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Зачем:** `9 219` PNG в `docs/proofs/` весят `1 761.5 МБ` — клон репозитория и CI-раннеры задыхаются.
- **Файлы:** `.gitignore`, `docs/proofs/**`, `docs/screenshots/showcase/**`, новый `scripts/upload-proofs-s3.mjs`, `scripts/visual-harness.mjs`.
- **Контракт:** Оставить в git только `<= 30` эталонных showcase-PNG (`docs/screenshots/showcase/`) и лёгкие текстовые/JSON-сводки (`xray-summary.json`); добавить `docs/proofs/**/*.png` в `.gitignore` + `upload-proofs-s3.mjs` для сохранения визуальных пруфов в Selectel S3 по `commit_sha`.
- **DoD:** Вновь снимаемые PNG не попадают в `git status`, старый балласт подготовлен к очистке перед открытым релизом.

### `W04` · Живой `Sealed AI Gateway Relay` & `ModelManifestV2` CDN (`MINE-08 / MINE-34`)
- **Приоритет:** 🔴 P0 | **DDL:** Нет
- **Зачем:** Клиентская часть `ModelManifestV2` уже в `HEAD` (`d7fb4e24a3`), но в продакшене нужен живой шлюз `relay.dentecrm.ru/ai-gateway` (чтобы `0` ключей OpenAI/Gemini/Groq лежали в `.exe`/`.apk`) и CDN подписанного манифеста моделей.
- **Файлы:** `apps/cloud-relay/src/**`, `apps/api/src/ai/modelManifestV2.ts`, `packages/shared/src/ai/`.
- **Контракт:** Поднять прокси-маршруты `POST /ai-gateway/chat/completions`, `POST /ai-gateway/audio/transcriptions` в `apps/cloud-relay` с проверкой аппаратной лицензии `B8`, rate-limit, возвратом `serverNowIso` (`MINE-24` от сбитых часов Windows), и отдачей `GET /manifests/model-manifest-v2.json` с Ed25519 подписью.
- **DoD:** Интеграционный тест `apps/cloud-relay` (`gateway + manifest + clockSkew`) PASS, `0` платформенных ключей в `electron/` и `apps/web/`.

### `W05` · Нативный On-Device STT Бинарник + UI Диагностики & Фото-Триажа (`V2–V5` Финал)
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Зачем:** Закрывает последние хвосты `Horizon-LiveModelManifestAndOnDeviceStt` (`d7fb4e24a3`): сейчас в каталоге STT стоит `sha256: null` без реальной поставки бинарника `sherpa-onnx` / `whisper-cli`, и нет UI-кнопок скачивания/теста модели в настройках и бейджа `photo_triage_vision` в фотомосте.
- **Файлы:** `electron/src/stt/**`, `apps/api/src/speech/**`, `apps/web/src/features/settings-onboarding/sections/ai/**`, `apps/web/src/components/photography/`.
- **Контракт:** (1) Загрузка весов (стиль Telegram: On-Demand загрузка в `app_data/models/stt/` с проверкой SHA-256 и удалением); (2) вызов `sherpa-onnx` / `whisper-cli` через `Job Object` / timeout guard с честной деградацией в облако РФ; (3) UI-панель в Настройках ИИ (0 дев-жаргона `8zg`: «Голосовой помощник без интернета — Скачать / Проверить») + чип `photo_triage_vision` в фотопротоколе.
- **DoD:** Unit + Electron тесты + 4-State PNG настроек ИИ и фотопротокола (`flash`-критик `ACCEPT`).

### `W06` · Массовый Сапёрный Прожиг `quality-ratchet` (`TOTAL DEBT 5 420 → < 2 500`)
- **Приоритет:** 🟡 P2 (параллельно 3–4 батча по доменам) | **DDL:** Нет
- **Зачем:** Вычистить `empty-catch (72 → 0)`, `as Record (94 → 0)`, `non-null assertion (443 → < 100)`, `type assertions (2 752 → < 1 000)` и `test-early-return-guard` (`963 → < 500`) с падением `tsc` и ужесточением `sanitary-baseline.json`.
- **Контракт:** Резать батчами строго по непересекающимся папкам (`apps/api/src/services/**`, `apps/web/src/services/**`, `apps/web/src/hooks/**`, `packages/shared/src/**`), без единого `as any` или тихого `catch`.
- **DoD:** `npm run check:ratchet` (с `--tighten` на L1) зелёный, `TOTAL DEBT` снижен минимум вдвое.

---

## ЭШЕЛОН II — Тотальный UI Kit 2.0 (`0` долга) и 5 Экранов Первого Дня (`W07–W14`)

> **Стратегическая цель Эшелона II:** сжечь все оставшиеся `2 776` сырых контролов в `check:ui-purity` до **`0`**, перевести 5 главных экранов врача/администратора на `useClinicQuery` + `/api/bootstrap` (`MINE-18`) и вычистить `framer-motion` (`10 → 0`).

### `W07` · `UK-2A`: UI Kit 2.0 в Расписании (`components/schedule/**`, `513` raw контролов + `5` `adminSecret`)
- **Файлы:** `apps/web/src/components/schedule/**` (`502` файла, включая `420` `<button>`, `40` `<input>`, `39` `<select>`, `14` `fixed inset-0`).
- **Контракт:** Заменить все сырые контролы и модалки на `DenteButton`, `DenteInput`, `DenteSelect`, `ResponsiveModalSurface`, убрать оставшиеся `5` `denteAdminSecretRequestHeaders` → `denteClinical*Headers`, проверить `ScheduleMobileAgendaView <= 2` полосы сверху.
- **DoD:** `check:ui-purity` в `components/schedule/**` = `0`, 4-State PNG (`1440×900` + `390×844` Light/Dark) `flash`-критик `ACCEPT`.

### `W08` · `UK-2B`: UI Kit 2.0 в Визите, ЭМК, Диагностике и Copilot (`177` raw контролов)
- **Файлы:** `apps/web/src/components/{visit,emr,diagnostics,copilot,anesthesia,emergency}/**` (строго вне `VisitTabNav.tsx` пока его не сдал `cae5aee1`).
- **Контракт:** Перевод `<button>/<input>/<select>/fixed inset-0` на `@/components/ui`, проверка контраста Dark Mode и тач-таргетов `>= 44px` на `<= 768px`.
- **DoD:** `check:ui-purity` в этих 6 папках = `0`, 4-State PNG + `flash`-критик `ACCEPT`.

### `W09` · `UK-2C`: UI Kit 2.0 в Настройках и Онбординге (`components/settings` `289` + `features/settings-onboarding` `34`)
- **Файлы:** `apps/web/src/components/settings/**`, `apps/web/src/features/settings-onboarding/**`.
- **Контракт:** Перевод `233` `<input>`, `46` `<select>`, `21` `<button>`, `5` модалок на `@/components/ui` + `DenteFormField`; перенос оставшихся `fetch()` (`80 + 43`) на `useClinicQuery` / `useSettingsV2`.
- **DoD:** `check:ui-purity` в обоих каталогах = `0`, 4-State PNG Настроек `flash`-критик `ACCEPT`.

### `W10` · `UK-4A`: UI Kit 2.0 в Документах, ЕГИСЗ, Портале и Коммуникациях (`358` raw контролов)
- **Файлы:** `apps/web/src/components/{documents,egisz,portal,communications,marketing}/**`.
- **Контракт:** Замена `256` `<input>` и `30` `<select>` в `documents/` + оставшихся контролов в `egisz/portal/communications/marketing` на UI Kit 2.0 без поломки A4 печати (`DentePrintEngine`).
- **DoD:** `check:ui-purity` = `0` по этим 5 доменам, профильные тесты + 4-State PNG `ACCEPT`.

### `W11` · `UK-4B`: UI Kit 2.0 в Радиологии и Снимках (`imaging` `179` + `radiology` `133` + `photography` `22`)
- **Файлы:** `apps/web/src/components/{imaging,radiology,photography}/**`.
- **Контракт:** Перевод `146` кнопок `imaging/` и `81` инпута / `22` оверлеев `radiology/` на UI Kit 2.0, строго сохраняя **тёмный Darkroom (`8zg`)** без светлой простыни и без нагромождения пилюль на 1-м слое!
- **DoD:** `check:ui-purity` = `0`, Darkroom PNG по вкладкам КЛКТ (`MPR/Панорама/Эндо/Имплант/3D`) `flash`-критик `ACCEPT`.

### `W12` · `UK-5`: Финальный Дожиг `UI Purity = 0` (`patients` `117` + `headerModules/workspace/doctor-portal/ui/treatment-plans`) + Закрутка Потолка
- **Файлы:** Оставшиеся каталоги из `node scripts/check-ui-purity.mjs --list ...` + `scripts/config/ui-purity-baseline.json`.
- **Контракт:** Довести ВСЕ счётчики `check:ui-purity` (включая `raw_button`, `raw_input`, `raw_select`, `raw_textarea`, `raw_checkbox_radio`, `raw_slider_date_file`, `raw_modal_overlay`, `inline_style`, `clinical_admin_secret_leak`) до **абсолютного `0 / 0`**!
- **DoD:** `npm run check:ui-purity` → **0 предупреждений, 0 долга по всем 34 правилам!**

### `W13` · `F1-D Final`: Перевод 5 Главных Экранов на `useClinicQuery` + `/api/bootstrap` + `ETag` (`MINE-18`)
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Зачем:** Сейчас `useClinicQuery` используется лишь в 24 файлах, а в `schedule` (`44` `fetch`), `patients` (`51`), `visit` (`30`), `copilot` (`48`) и `analytics` сотни некэшированных `fetch()`.
- **Контракт:** Перевести списки, карточки пациентов, расписание, дневник визита и кассу на `useClinicQuery` / `useClinicMutation` + `useClinicBootstrapQuery`, обеспечив мгновенную навигацию между вкладками (`0` лишних лоадеров) и автоинвалидацию после мутаций (`8zq`).
- **DoD:** Количество сырых `fetch()` в 5 главных доменах снижено на `>= 80%`, `100%` тестов и E2E навигация без пустых экранов.

### `W14` · `F10-Motion Purge` & `Progressive Disclosure` Соло-Режима (`MINE-29`)
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Зачем:** (1) Убрать `framer-motion` из оставшихся файлов в `leads/*` и удалить зависимость из `apps/web/package.json` (`-35 КБ gz` к бандлу!); (2) Провести сквозной аудит **«Режим Соло / 1–3 кресла (`8n`) — 0px корпоративного шума»**: проверить, что в `solo_doctor` скрыты в `0px` HQ, ЗТЛ-биржа, кураторы, воронка лидов, ЗП-сетки и прочие тяжёлые модули, а пользователь за `<= 15 минут` доходит от установки до первого чека (`Time-to-First-Receipt <= 15m`).
- **DoD:** `batch_search("framer-motion", "apps/web/src") = 0`, снят и принят `flash`-критиком 4-State PNG чеклист «Соло-врач Первый День» (5 экранов).

---

## ЭШЕЛОН III — Броня Базы Данных, Синхронизации, WebSocket и Локалей (`W15–W20`)

### `W15` · `DB-01`: Аудит `38` `ON DELETE CASCADE` в `14` Фин./Клин. Схемах + Триггер Защиты (`54-ФЗ / 323-ФЗ`)
- **Приоритет:** 🔴 P0 | **DDL:** Патч-миграция (следующий свободный слот, либо `0347` с пометкой security-patch)
- **Файлы:** `14` схем из `deep_arch_census.cjs` (`v3F1F2FiscalAndFleet.ts`, `billingPaymentsAndFiscalSchema.ts`, `billingInvoicesSchema.ts`, `visitsSchema.ts`, `documents.ts`, `outpatientCore.ts`, `egiszSyncSchema.ts`, `prescriptionsAndDrugsSchema.ts`, `loyaltyBonusesTable.ts`, `referralsAndCertificatesTable.ts`, `familyGroupsTable.ts`, `inventorySupplierInvoicesTable.ts`, `patientMedicalData.ts`, `patientDuplicateDecisionsTable.ts`).
- **Контракт:** Перевести все юридически/фискально значимые FK на `onDelete: "restrict"`, добавить `archived_at` (soft-archive) там, где нужно скрытие без удаления, и триггер запрета `DELETE` на пробитых чеках / подписанных документах и ЭМК.
- **DoD:** `check:migration-drift = 0`, PG18-тест пытается удалить счёт/пациента с пробитым чеком и получает ошибку целостности вместо каскадного уничтожения.

### `W16` · `DB-02 / DB-03 / DB-05`: Санация `24` `text`-дат, `BIGINT` агрегатов и Hot-Row Lock Счётчиков
- **Приоритет:** 🟠 P1 | **DDL:** Expand-and-Contract (без поломок апгрейда)
- **Файлы:** `apps/api/src/db/schema/**`, `apps/api/src/services/documents/`, `scripts/check-backend-rot.mjs`.
- **Контракт:** (1) Запретить новые `*At`/`*Date: text()` в `check:backend-rot`; (2) перевести критичные `text`-даты (напр. `fiscalReceiptIssuedAt`) на `timestamptz` через dual-write; (3) выделить `organization_document_sequences` (атомарное выделение номера договора/счёта в конце TX без блокировки `clinics` / `MAX()+1`).
- **DoD:** Параллельный стресс-тест 20 одновременных договоров (`0` дублей номеров, `0` дедлоков `40P01`).

### `W17` · `BE-02`: Per-Tooth Patch и `3-Way Merge` на `409 Conflict` в Визите и Плане Лечения
- **Приоритет:** 🟠 P1 | **DDL:** Нет (поверх `row_version` / `updated_at`)
- **Файлы:** `apps/api/src/routes/clinical.ts`, `apps/api/src/routes/treatmentPlans.ts`, `apps/api/src/services/sync/conflictResolver.ts`, `apps/web/src/components/odontogram/`, `ConflictResolutionSheet`.
- **Контракт:** (1) Перевести одонтограмму с перезаписи всего массива на гранулярный `patchTeeth: [{ toothFdi, patch, expectedUpdatedAt }]`; (2) при `baseVersion < serverVersion` в визите/плане выполнять серверный 3-way merge непересекающихся полей и отдавать `409` строго только при конфликте одного и того же поля.
- **DoD:** PG18-тест «врач правит дневник + ассистент правит зуб 36 одновременно» → оба изменения сохранены без потери!

### `W18` · `BE-03 + BE-04`: `Orphan Media Blob GC` + WebSocket `lastSeq` Catch-Up
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Файлы:** `apps/api/src/services/backup/mediaVaultSync.ts`, `apps/api/src/services/websocketBroker.ts`, `apps/web/src/services/realtime/`.
- **Контракт:** (1) Двухфазная привязка медиа (`staging/ → attached` на `COMMIT`) + ночной `OrphanMediaGcJob` (под `HddIoSemaphore(1)`, удаляет осиротевшие >7д файлы через `.trash/`); (2) монотонный `orgEventSeq` в WS + клиентский `{ type: "resume", lastSeq }` при реконнекте (досыл событий до 5 мин или `resync_required`).
- **DoD:** Unit/integration тесты симуляции обрыва загрузки DICOM и 10-сек разрыва WS (`0` потерянных событий).

### `W19` · `BE-06 + BE-07`: Idempotent `Webhook Inbox` + Бесшовная Ротация Секретов `KeyRing`
- **Приоритет:** 🟠 P1 | **DDL:** Таблица `webhook_inbox` (можно объединить с `W15` или ближайшим системным патчем)
- **Файлы:** `apps/api/src/routes/*webhook*`, `apps/api/src/security/keyRing.ts`, `apps/api/src/security/authTokens.ts`.
- **Контракт:** (1) Все `defineWebhookRoute` делают только `INSERT ... ON CONFLICT (provider, external_event_id) DO NOTHING` + `200 OK < 30ms`, дальнейшая обработка — в воркере `FOR UPDATE SKIP LOCKED`; (2) `KeyRing` для `AUTH_TOKEN_SECRET` (`v1:<kid>:...`) с одновременной поддержкой старого и нового `kid`, чтобы ротация не выбивала смену.
- **DoD:** Тест шторма 20 дублей вебхука (ровно 1 обработка) + тест ротации `kid` без разрыва активной сессии.

### `W20` · `I18N-03 + I18N-05/06/09`: Бэкенд `Structured ApiError` (Топ-15 Доменов) + `Noto Sans Arabic` PDF + `DST` Calendar Math
- **Приоритет:** 🟠 P1 (база для масштаба и СНГ/мира) | **DDL:** Нет
- **Файлы:** `apps/api/src/routes/{appointments,patients,billing,fiscal,auth,clinical,treatmentPlans}*.ts`, `apps/web/src/components/print/DentePrintEngine.ts`, `packages/shared/src/datetime/`.
- **Контракт:** (1) Перевести топ-15 горячих роутов API на `sendLocalizedApiError` (`code + params + fallbackMessage`); (2) встроить `Noto Sans` + `Noto Sans Arabic` WOFF2 в `DentePrintEngine` (`0` квадратов для казахского/арабского A4 PDF!); (3) в `packages/shared/src/datetime/` запретить `+ 86_400_000` (только IANA TZ календарная арифметика для `DST` стран!) + Pseudo-Locale `+40%` тест в `check:ui-xray`.
- **DoD:** Тесты локализации ошибок, рендер 6 алфавитов в A4 PDF, `DST` boundary тест (`Europe/Berlin` переход марта/октября).

---

## ЭШЕЛОН IV — Декомпозиция Монолитов, Память 12ч Смены и Бандл (`W21–W26`)

### `W21` · `FE-02`: Расчленение `128`-Свойственного `AppLogicContext` на 5 Изолированных Zustand-Сторов
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Файлы:** `apps/web/src/hooks/appLogic/index.ts` (128 свойств), `apps/web/src/contexts/AppLogicContext.tsx`, `apps/web/src/store/**`.
- **Контракт:** Вынести 5 изолированных сторов (`useSessionStore`, `useNavigationStore`, `useActivePatientStore`, `useClinicalDraftStore`, `useUiOverlayStore`) с точечными селекторами `useStore(s => s.x)`, перевести на них `AppShell`, `TopBar`, `Schedule`, `Visit`, `Patients`, сохранив временный прокси-фасад и зелёный `check:stub-overrides`.
- **DoD:** `check:stub-overrides PASS`, ре-рендер при смене зуба не триггерит `Sidebar`/`TopBar`/`Schedule`.

### `W22` · `FE-07A`: Распил Топ-6 Монолитов Фронтенда (`> 900L`) по `/decomposer`
- **Файлы:** `DenteRechartsImpl.tsx` (`1 266L`), `c1c4ConfiguratorApi.ts` (`1 068L`), `ambientAudioEngine.ts` (`1 060L`), `OrthodonticsTabsContent.tsx` (`1 057L`), `medlegalApi.ts` (`1 051L`), `ItAdminMcpInspectorAndTasks.tsx` (`1 019L`). *(Плюс `OfflineSyncGuardModal.tsx` `943L` и `consentTemplates.ts` `910L`.)*
- **Контракт:** Строго по навыку `/decomposer` — разбиение на чистые 200–450L модули без изменения публичных контрактов и с прогоном `codebase-memory trace_path`.
- **DoD:** Каждый файл `<= 500L`, `web tsc = 0`, все профильные тесты PASS.

### `W23` · `DB-08A`: Распил Топ-8 Монолитов Бэкенда (`> 1 100L`)
- **Файлы:** `taxDeductionBatchService.ts` (`1 814L`), `migration/parsers/structured.ts` (`1 325L`), `photoBridgeRoutes.ts` (`1 304L`), `cloudRelayClient.ts` (`1 267L`), `financialArmorService.ts` (`1 259L`), `commerceMl.ts` (`1 169L`), `migration/reconcile.ts` (`1 163L`), `syncAdministrativeHandlers.ts` (`1 162L`).
- **Контракт:** Декомпозиция на модули 250–450L, сохранение `tx`-контрактов и `routeFactories`, попутная зачистка `quality-ratchet`.
- **DoD:** Все 8 файлов `<= 500L`, `api tsc = 0`, `check:backend-rot = 0`, профильные тесты PASS.

### `W24` · `FE-03 + FE-06`: `check-bundle-budget` (`<= 250 КБ gz`) + `12-Hour Shift` Memory Soak-Test
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Файлы:** `apps/web/vite.config.ts`, `scripts/check-bundle-budget.mjs`, `scripts/soak-shift-memory.mjs`, `apps/web/src/components/imaging/` (таймер освобождения WebGL2 текстур `30с`).
- **Контракт:** (1) Изолировать `recharts`, `cornerstone/dicom`, `3D WebGL`, `pdf/print`, `migration`, `it-admin` в строгие async chunks — initial bundle `<= 250 КБ gz`; (2) Chromium soak-test на 50 циклов переключения 6 экранов (лимит роста `JSHeapUsedSize <= +40 МБ`).
- **DoD:** Оба скрипта возвращают `EXIT 0`.

### `W25` · `FE-04`: «10-Секундный Администратор» (`e.code` Хоткеи + Стек `Esc` + Клавиатурный Поток Записи)
- **Приоритет:** 🟠 P1 | **DDL:** Нет
- **Файлы:** `apps/web/src/lib/hotkeys/HotkeyScopeRegistry.ts`, `apps/web/src/components/schedule/`, `apps/web/src/components/Omnibar.tsx`.
- **Контракт:** Привязать все глобальные хоткеи строго к `e.code` (независимо от раскладки RU/EN/KK/AR!), реализовать строгий стек `Esc` (`Popover/Select → Omnibar → Modal`), проверить создание записи пациента за <= 5 нажатий клавиш.
- **DoD:** Поведенческий тест раскладок + стека `Esc` PASS.

### `W26` · `F7 + F8`: Глобальный `70-Screen X-Ray + E2E Suite` (`0` P0/P1 Дефектов)
- **Приоритет:** 🔴 P0 перед публичным релизом | **DDL:** Нет
- **Файлы:** `scripts/check-ui-xray.mjs`, `docs/audits/visual-pipeline/DEFECT_LEDGER.json`, `e2e/*.spec.ts`.
- **Контракт:** Полный прогон `check:ui-xray --all` по всем ~70 экранам в Light/Dark × Desktop/Mobile (`0` P0/P1, `0px` overflowX, `0` обрезаний `...`) + прогон золотых E2E на живом PG18 (вкл. `?perf_tier=potato` и `offline_network_cut.spec.ts` `FE-05`).
- **DoD:** `DEFECT_LEDGER` P0/P1 = `0`, 10+ E2E сценариев PASS.

---

## ЭШЕЛОН V — Боевой Деплой РФ, Подписанный `.exe` / `.apk` и Полевое Железо (`W27–W30`)

### `W27` · `DB-07 + Electron Polish`: `DiskSpaceSentinel` + `DenteClinicServerSvc` (Windows Service) + Распил `electron/` Монолитов
- **Приоритет:** 🔴 P0 | **DDL:** Нет
- **Файлы:** `electron/src/embeddedServerSupervisor.cjs` (`1 116L`), `electron/src/imagingExchangeProtocols.cjs` (`933L`), `electron/src/windowsServiceManager.cjs`, `electron/src/__tests__/diskSpaceSentinel.test.ts`.
- **Контракт:** (1) `DiskSpaceSentinel` (`<15 / <5 / <2 GiB` защита WAL PG18 от `ENOSPC`); (2) системная служба Windows `DenteClinicServerSvc` для роли `server_host` (работает до входа пользователя в Windows + автопроверка Firewall `Public → Private`, `MINE-16`); (3) распил 2 самых крупных `.cjs` файлов.
- **DoD:** Тесты `diskSpaceSentinel` + `desktopSupervisorRecovery` PASS.

### `W28` · Инфраструктура РФ (`IaC`: `Selectel/YC` `<= 25k ₽/мес`, Caddy, `CoreDNS *.lan.dentecrm.ru`, S3 3-2-1)
- **Приоритет:** 🔴 P0 | **DDL:** `dente_control_plane` миграции
- **Файлы:** `infra/` (Docker Compose / Terraform / Caddyfile / CoreDNS Corefile / WAL-G + S3 backup scripts), `apps/website/`.
- **Контракт:** Полная воспроизводимая сборка 2-узлового кластера РФ по `06_DEPLOYMENT_RUNBOOK_RF...md`: `dentecrm.ru`, `app.dentecrm.ru`, `demo.dentecrm.ru` (2ч автосброс + `500 ₽/д` LLM cap), `relay.dentecrm.ru`, `releases.dentecrm.ru` (Selectel S3), `*.lan.dentecrm.ru` Let's Encrypt ACME DNS-01.
- **DoD:** Живой smoke всех 6 доменов, `demo` сброс, `DENTETB2` восстановление из S3 с нуля.

### `W29` · Release Supply Chain: EV-подпись `.exe` + Canary Updater + Release `.apk` для RuStore
- **Приоритет:** 🔴 P0 | **DDL:** Нет
- **Файлы:** `electron/electron-builder.json`, `.github/workflows/release-*.yml`, `android/app/build.gradle`, `packages/shared/` (RuStore Push SDK).
- **Контракт:** Автосборка и подпись EV-сертификатом Windows NSIS `.exe` с `releases.dentecrm.ru` (без GitHub `MINE-13`), канареечная раскатка `Ring 0→1→2→3` через `dente_control_plane` + сборка подписанного `.apk` (`<= 12 МБ`) с `RuStore Push SDK` primary.
- **DoD:** Чистая установка `.exe` на Windows 10/11 без SmartScreen-блока, автоапдейт и откат `slot_b → slot_a`.

### `W30` · Полевой HIL-Полигон + Юридика РФ + 5 Живых Пилотных Клиник (`PILOT-0 EXIT`)
- **Приоритет:** 🔴 P0 (Ворота в коммерцию) | **DDL:** Нет
- **Контракт:** (1) Физический тест на реальном `4 ГБ / HDD` ПК + USB АТОЛ + Сбер POS + Vatech/Planmeca КЛКТ + iPhone Safari; (2) заявка ФИПС ТЗ (`42/44` класс), уведомление РКН, пакет в **Реестр российского ПО Минцифры**, оферта + Поручение ПДн (`legal_dpa_acceptances`); (3) миграция и 14–30 дней боевой работы первых 5 клиник (`Time-to-First-Receipt <= 15m`, `0` потери данных).

---

## ЭШЕЛОН VI — Коммерческий Рост `Horizon v3 ROI` (`W31–W37`)

> **Порядок волн Эшелона VI выстроен строго по коммерческой отдаче, а не по номерам DDL!**

### `W31` · `HYB-05`: Retention `sync_change_log`, `lz4` TOAST и Cold Media Offload (`DDL 0344`)
- **Опора:** [`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md) (`G-07/G-08`).
- **Контракт:** Партиционирование/автосрез `sync_change_log` & `sync_idempotency_records` + `communication_outbox` (`DB-04` под `HddIoSemaphore(1)`), `TOAST COMPRESSION lz4`, выгрузка старых КТ/фото в облачный бакет (`cold_offloaded_at` + локальное превью `scout_preview_key` для 4 ГБ HDD).
- **DoD:** `check:migration-drift = 0`, бенчмарк сжатия диска и прозрачного дотягивания холодного КТ при клике.

### `W32` · `MA-3`: Зональная Фоновая Музыка Клиники, Дакинг и `Mic-Lock` (`DDL 0346`)
- **Опора:** [`AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md) (поверх готового `MA-1/2`).
- **Контракт:** Таблицы `0346` (`FORCE RLS`), загрузка и `-18 LUFS` пережатие MP3/Opus, `POST /api/audio/zone-command`, автодакинг при вызове пациента в холле/звонке, `Mic-Lock` пауза в `useUnifiedDictation.ts`, UI в Настройках и `WaitingLoungeSignage`.
- **DoD:** `check:migration-drift = 0`, `openapi:generate --check = 0`, 4-State PNG `ACCEPT`.

### `W33` · `O1–O2`: Живая Нервная Система Кресла + Юнит-Экономика `₽/кресло-час` и 60д Cashflow (`DDL 0336..0337`)
- **Опора:** [`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md).
- **Контракт (разбить на `W33A` Backend `0336..0337` и `W33B` Frontend):**
  - `O1`: `chair_live_states`, `chair_intercom_signals` (тихий вызов ассистента/рентгена), `appointment_delay_ripples` (автосдвиг/уведомление следующего пациента при задержке в кресле >15 мин).
  - `O2`: аллокация постоянных костов клиники на минуты кресла → честная чистая прибыль `₽/кресло-час` по врачам/услугам + `60-дневный Cashflow` + сравнение прайсов поставщиков.
- **DoD:** PG18 + unit тесты расчётов `*Kopecks BIGINT`, `0px` шума в `solo_doctor` (`8n`), 4-State PNG `ACCEPT`.

### `W34` · `O3–O6`: Off-Peak Yield, Радар Ухода Врача, Семейный Паспорт Улыбки и Локальный Ковчег (`DDL 0338..0339`)
- **Опора:** [`CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md).
- **Контракт:** (1) `O3` динамические офферы на пустые дневные окна с `HARD_PROTECT_PRIME_TIME` + `Margin Floor`; (2) `O4` `doctor_retention_drift_snapshots` (падение загрузки/возврата, строго скрыто в `solo_doctor`); (3) `O5` `pediatric_eruption_milestones` + Семейный Паспорт Улыбки в PWA (барьер `15 лет` 323-ФЗ!); (4) `O6` 3-мин утренний бриф главврача + `local_ark_outage_sessions` failover.
- **DoD:** `check:migration-drift = 0`, 6Г-тесты барьеров `15 лет`/`Margin Floor`, 4-State PNG `ACCEPT`.

### `W35` · `V3-LAB + V3-FRANCHISE`: Вирусная `DENTE Lab OS` (`DDL 0341`) и Федерация Франшиз (`DDL 0342`)
- **Опора:** [`DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md).
- **Контракт (2 независимых пакета):**
  - **`W35A` (`V3-LAB`, `DDL 0341`):** режим организации `dental_lab`, сдельная ЗП техников (`ст. 138 ТК`), нестинг дисков ZrO2, инспектор STL/CAD-краёв, Box QR-трекинг курьера, УПД `5.03`, вирусный портал для `20–100` клиник-заказчиков → автоворонка в DENTE CRM!
  - **`W35B` (`V3-FRANCHISE`, `DDL 0342`):** Multi-INN Федерация (без смешения ПДн/54-ФЗ), Zero-PHI роялти и 8 KPI лиги в `dente_control_plane`, федеральный колл-центр `8-800` + CPA, E2E передача ЭМК между юрлицами по `152-ФЗ`.
- **DoD:** `check:migration-drift = 0`, `openapi:generate --check = 0`, 0-PHI тесты + 4-State PNG `ACCEPT`.

### `W36` · `P1–P5`: Масштаб `500 → 5 000` Клиник (`Cell-Shards`, `DENTE Academy`, `Chaos SRE`, `Embedded Fintech`, `DDL 0343`)
- **Опора:** [`PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md).
- **Контракт (3 подволны):**
  - **`W36A` (`P1–P2` Infra Scale):** `PgBouncer` compatibility (`SET LOCAL` timeouts), `Valkey` Pub/Sub вместо `PG LISTEN` на кластере, WFQ-очереди `dente:wfq:*` против Noisy Neighbor, `Live Tenant Cell Migration < 30с` в `dente_control_plane`.
  - **`W36B` (`P3–P4` Academy & SRE):** `DENTE Academy` (5 интерактивных симуляций для новых админов/врачей `< 3 ₽` на базе `is_training_sandbox`), `self_heal_runs` (12 авто-проб), `npm run chaos-inquisition`.
  - **`W36C` (`P5` Embedded Fintech):** `clinic_fintech_enrollments`, заявки на рассрочку (`patient_installment_applications`), кошелёк связи (`clinic_comms_wallet_ledger`) с `0px` рекламы на экране врача.
- **DoD:** `check:migration-drift = 0`, load-test 500 тенантов без деградации, `chaos-inquisition PASS`.

### `W37` · `I3–I5`: Глобальная Экспансия — Сначала **`KZ за 30 дней`**, затем `UZ / MENA / EU` (`DDL 0345 INTL-01`)
- **Опора:** [`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md) + Контракт `P0-6` из `06_...md`.
- **Контракт (2 подволны):**
  - **`W37A` (`I3-KZ` — первый экспорт):** `DDL 0345` (`country_code`, `tooth_notation`, `i18n_json` в справочниках/прайсе/протоколах, `organization_tax_identities`, `search_folded_text` + `ICU Collation`), `CountryCompliancePack("KZ")` (`ИИН/БИН`, `Webkassa/ОФД КЗ`, `Kaspi QR`, `Damumed`-совместимые выгрузки, `0px` ЕГИСЗ/МДЛП/КНД-РФ), 100% перевод пациент-фейсинга + 5 экранов Первого Дня на `kk`/`en` (`I18N-03`), 1-клик перевод прайса в `i18n_json`.
  - **`W37B` (`I4–I5` MENA/EU/US):** адаптеры `ZATCA Phase 2` + RTL полная проверка (`I18N-05`) + `MinorUnits=3` (`KWD/BHD`) + `fx_rate_micros` для стомат-туризма + `GDPR` крипто-шредирование (`legal_hold_archived`) + `HIPAA` Read Audit + `FHIR R4` / `CDT` / `GOZ`.
- **DoD:** E2E «клиника в Астане: приём на `ru`, смета на `kk`, чек `Webkassa`, оплата `Kaspi QR`» + RTL A4 PDF тест.

---

## ЭШЕЛОН VII — `Horizon v4` (`2027–2028`): Недосягаемая Экосистема (`W38–W42`)

> **Жёсткое правило:** старт `W38–W42` строго после закрытия `PILOT-0` (`W30`) и первых реальных клиник в бою!

### `W38` · `V4-1`: Zero-PHI Fleet Telemetry, Canary Gate & `L0 AI Support Doctor` (`DDL 0347`)
- **Контракт:** (1) `15-min Zero-PHI Heartbeat` в `dente_control_plane` (`p95 SQL`, `HDD queue`, `RAM RSS`, `kkt_error_rate_24h`, `backup_age_h`, `crash_signature` — `0` ФИО); (2) `Canary 1% → 10% → 50% → 100%` с авто-стопом; (3) встроенный `L0 AI Support Doctor` поверх `Support Bundle` и `Runbook Graph` — автоматическая диагностика и 1-клик лечение типовых сбоев USB ККТ / COM / Firewall / 24ч смены ФН (снижает ручную поддержку на `>= 70%`).

### `W39` · `V4-2`: `Clinical AI Eval Flywheel` & Полная Голосовая ОС у Кресла (`DDL 0348`)
- **Контракт:** (1) Извлечение обезличенных структурных промахов из `ai_action_undo_ledger` / `radiology_ai_feedback` → CI-регресс-гейт перед каждым обновлением `ModelManifestV2` (блокирует релиз при падении точности `> 1%`); (2) `Hands-Free Chairside OS`: `Tier 0` голосовое управление слоями КЛКТ, перио, одонтограммой, счётом и печатью без касания мыши в стерильных перчатках + `Code-Switching` (`ru+en` / `kk+ru` / `ar+en`).

### `W40` · `V4-3`: `DENTE Supply Network` — B2B Маркетплейс Расходников и EDI Дистрибьюторов (`DDL 0349`)
- **Контракт:** Агрегатор прайсов и остатков стомат-дистрибьюторов РФ по `GTIN/UDI/артикулу` в `dente_control_plane`, 1-клик автокорзина дозаказа при падении ниже `ROP` или утверждении крупного плана на имплантаты, автосверка с входящим УПД `5.03` (`0319`), межфилиальный обмен позиций с коротким сроком годности (`FEFO < 90 дней`), агентский ребейт `1–2%` от дистрибьюторов (бесплатно для клиники).

### `W41` · `V4-4 + V4-5`: Автономный ДМС Clearinghouse 2.0 + `Patient Oral Health Twin` (`DDL 0350..0351`)
- **Контракт:**
  - `V4-4`: `Pre-Treatment Coverage Preflight` (тихий бейдж куратору о лимитах/исключениях программы ДМС без блокировки CTA `8e`) + 1-клик сборка реестров и снимков «До/После» под форматы страховых РФ + трекинг апелляций.
  - `V4-5`: Пожизненный «Двойник Улыбки» в PWA/APK пациента (понятная зубная карта + гарантийные сроки + «До/После») + рекуррентные профилактические подписки (`Preventive Club`: 2× гигиена/год + ОПТГ + продление гарантии с автоучётом 54-ФЗ тег `1215`).

### `W42` · `V4-6 + V4-7 + V4-8`: РУ Росздравнадзора (SaMD), `Signed Plugin SDK` и `Autonomous Clinic CFO` (`DDL 0352..0354`)
- **Контракт:**
  - `V4-6` (`ГОСТ Р 59921`): вынос аналитического ИИ-ядра в изолированный модуль `DENTE Vision SaMD` (чтобы апдейты CRM не ломали РУ), QMS-трассировка в git, клинические испытания в 3–5 партнёрских клиниках и включение `samd_certified_mode` для продаж в крупные сети и гос/ДМС-клиники.
  - `V4-7` (`@dente/sdk`, `DDL 0352`): Ed25519-подписанные плагины для сканеров 3Shape/Medit/Shining 3D, микроскопов Leica/Zeiss, BI-коннекторов и авторских клинических протоколов (ревшара `70/30`).
  - `V4-8` (`DDL 0353..0354`): 90-дневный симулятор Cashflow и налоговых порогов УСН (`5% → 7%`), What-If моделирование цен и доп. кресел, 1-клик `Bank / M&A Data Room` с криптоподписью неизменности `audit_events`.

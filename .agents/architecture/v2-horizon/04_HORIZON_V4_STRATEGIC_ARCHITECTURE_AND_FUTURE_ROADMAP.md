# 🚀 DENTE CRM — Стратегическая Архитектура Будущего (`PILOT-0` → `Horizon v3 ROI` → `Horizon v4 2027–2028`)

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** живое состояние релизной очереди (`B615..B625`, `Audit61-RO A61-01..28`, `waveE1_r2 REJECT 6.80/8.40`, `DDL 0365+` `users.must_change_pin`) — в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
>
> **Дата составления:** `2026-12-09` | **Актуализация среза:** `2026-12-31` (`Wave43`, `HEAD = 7d9972d529`, ветка `main`, `DDL 0364 → 0365`)
> **Сверка по живому коду `Wave43` (`2026-12-31`, `1e70494c89..7d9972d529`):** токсичные `.onnx` (`apps/api/data/models/opg/{abychkov_fdi,liodon_best}.onnx`) **отсутствуют на диске** (папка `opg/` пуста), а **`scripts/check-model-licenses.mjs` (`318L`) уже в репо**; `apps/website/dist` пересобран (`B432` `9abc0bebd2`), закрыты `9` волновых коммитов `B408`, `B426`, `B425`, `B423`, `B421`, `B424`, `B432`, `B429`, `B433` (детали и актуальная очередь `Audit09-Full-RO` — в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md)). **Hard Locks:** **`DDL 0365`**, **`apps/control-plane/drizzle/0003_*`**, `imaging_instances UNIQUE`, `DEFAULT_CLINIC_MODE`, `clinicalWorkloadReportsRoutes`, `senior_admin`, `accountant` `/accounting-periods`, `DeepSeek 4.1`, `backups/`, PAT rotation, `gitleaks MISSING`. *(Не затронутые разделами §0–§4 исторические таблицы ниже сохраняют срез `2026-12-09`.)*
>
> *Предыдущая дельта `Wave32` (`2026-12-30`, `8d73db0ca5..4b672721c6`):* закрыты `B312` (`BigInt` AI `%`-скидки, `assertNonBannedSecret` в `budgetTokenManager`/`lanMesh*`), `B310+B311` (`.trim()` на возвратах, `--warning-strong/--rose-* → 0/0`, `ClinicalTasksTable.css` dark WCAG, `money.ts` `RangeError`, lab warranty/cementation SSOT), `B313` (`4-token` CSS `70/107 → 55/68`, `sanpin` `rgba(51,65,85)` `8/11 → 6/7`), `B314` (`14` `.md`), `B317` (`radiology/` `#0f151b|#1e2933|#090d11 → 0/0`, `DARKROOM_TOKEN_SCOPE`). В WT (`не запушено`): `B315–B316`, `B318–B323` (`web_stomat_prod 48f/58h`, `46f/54h` non-demo; `webcal:// 0/0` в WT). **Hard Locks:** **`DDL 0365`**, `DEFAULT_CLINIC_MODE`, `clinicalWorkloadReportsRoutes`, `senior_admin`, `accountant` `/accounting-periods`, `DeepSeek 4.1`, `MINE-11`, `backups/`, PAT rotation, `gitleaks MISSING`.
> **Актуальный указатель (`2026-12-29`):** поэкранное превосходство КЛКТ/X-Ray оформлено в [`08AA_ORAXIS_CT_BENCHMARK_VERBATIM_UI_SPEC_AND_XRAY_WAVES.md`](./08AA_ORAXIS_CT_BENCHMARK_VERBATIM_UI_SPEC_AND_XRAY_WAVES.md) (`W1..W8` + `4` порта MIT-ядра Oraxis + `12→0` неизученных `.pyd` в `main`, `W0` `9398a825` ждёт `flash`-критика). Активный P0 DDL-блокер — **`ROT-DDL-0365`** (`17/338` PK, `42P10` на `egisz_outbox` + `DENTETB2` restore, ждёт ОК владельца; см. [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md)).
> **Свежий прогресс к `2026-12-27` (проверено по `git log` и `00_MASTER_EXECUTION_ORDER.md`):**
> - **Локализация:** `7` локалей (`ru-RU`, `en-US`, `de-DE`, `kk-KZ`, `uz-Latn-UZ`, `ar-AE` RTL, **`es-ES`**), `70` ns, `6 664` ключей, `7 434` ICU-проверок, сквозной `ClinicLocaleCode` SSOT (SMS/WA/EUR).
> - **Безопасность, касса и миграция:** `8/8` облачных ККТ fail-closed, `26/26` Vault fail-closed на ошибке расшифровки, потоковый CLI `electron/bin/dente-migrate.cjs` (`DENTEMIG`, `0` `readFileSync`), `0/0` `804н` AST (`FAKE=0 / SEMANTIC=0`), `0/0` `ROT-034 v2` (`TOTAL_TRUE_ZERO=0`), честный `wsPubSubConnected` в `/api/health`.
> - **Оформление под брендом клиники, мобильные приложения и виджет сайта (`BL-1..BL-5`):** единый чертёж [`WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md`](./WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md) (честная 2-уровневая схема: PWA `/p/:slug/` + `/staff/:slug/` сейчас, Capacitor в аккаунтах самих клиник по правилам Apple `4.2.6`/`4.3`).
> **Исторический срез ниже (`2026-12-09`, `HEAD = c4edc6c5bf`, до очистки и `DDL 0340..0359`):**
> - **PG18 + Drizzle:** `315` таблиц, `4 942` колонки, `49` enum, `23` активные миграции (`0000` + `0315..0335` + `0340` ready), **`0` drift** (`check:migration-drift`).
> - **Монорепо:** `14 719` TS/TSX-файлов (`web: 9 914`, `api: 3 343`, `shared: 1 462`), `1 165` файлов роутов (`1 738` фабрик), **`20 741` тест**, `check:backend-rot = 0/22`, `any = 0`, `raw_table = 0`, `TOTAL DEBT = 5 440`.
> - **Балласт и мины:** `docs/proofs/` = **`1 761.5 МБ` (`9 219` файлов)**, `scripts/` = **`1 719` файлов**, `2` токсичных `AGPL-3.0/Non-Commercial` `.onnx` (`134.8 МБ`) всё ещё на диске, `ui-purity` UI Kit backlog = `2 776` контролов, `OpenAPI` в дрейфе, `0` клиник в живой 30-дневной эксплуатации.

---

## 0. Беспощадный Стратегический Диагноз (Главный Разворот 2026 → 2027)

### 0.1. Что мы реально построили
По глубине и охвату клинических, финансовых, юридических, аппаратных и 3D-функций DENTE CRM **уже превзошла на голову** и классические МИС РФ (`IDENT`, `DentalPRO`, `iStom`, `1С:Медицина`, `StomX`, `Инфодент`), и большую часть западных платформ:
- полный цикл врача (Wheeler 2.5D, 3-Tier планы лечения, голосовой ИИ-стенографист, ЭМК с ПЭП/УКЭП, КЛКТ 3D с автодугой для беззубых, DICOM+STL ICP, All-on-4/6, DSD 2.0, ТРГ, пародонтограмма, ВНЧС);
- полная броня РФ (`54-ФЗ` с НДС 5/7/22% по Гамильтону, `PaymentFiscalSaga`, ЕГИСЗ `209н`, МДЛП, КНД `1151156`, 152-ФЗ DLP, ИДС, Судебный сейф, ЗП IDENT);
- экосистема роста (`Omni-Migrator 2.0` + потоковый `electron/bin/dente-migrate.cjs`, Revenue Autopilot, оформление под брендом клиники и PWA — см. [`WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md`](./WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md), `apps/website`, ИИ-Конфигуратор с MCP и скиллами).

### 0.2. Главная угроза для проекта прямо сейчас (Парадокс «Инженерного Титана без Пилота»)
**Самая опасная ошибка на следующем шаге — продолжать бесконечно достраивать новые горизонтальные модули, не выведя продукт в реальный бой на первых 5–10 клиниках.**

Почему это смертельно:
1. **Незакрытая «Последняя миля» обесценивает 14 700 файлов кода:** пока в репо лежат `AGPL-3.0` `.onnx` файлы (блок Реестра ПО Минцифры), `embeddedServerSupervisor.cjs` запрашивает `1536 МБ` на 4 ГБ ПК, `relay.dentecrm.ru` и `ModelManifestV2` не развёрнуты на живом Selectel/YC сервере, Windows `.exe` не подписан EV-сертификатом (красный экран SmartScreen), а `docs/proofs` весит `1.76 ГБ` — реальная клиника просто не дойдёт до 30-го дня работы.
2. **Обратная связь из 5 живых клиник ценнее 50 теоретических спецификаций:** один реальный администратор в субботу в 10:00 утра за 2 часа выявит 10 критических мест трения, которые не увидит ни один синтетический E2E-тест.
3. **Эффект «Слишком много всего» (`MINE-29`):** `315` таблиц и `40+` модальных студий должны быть невидимы (`0px`) в первый день работы клиники на 1–3 кресла. Врач и администратор должны видеть **5 кристально быстрых экранов** (`Расписание`, `Пациент`, `Приём/Одонтограмма/План`, `Касса`, `Печать комплекта`), а остальные 35 студий — открываться строго по мере роста клиники (`Progressive Disclosure`).

> **СТРАТЕГИЧЕСКАЯ ДОКТРИНА 2026 Q4 – 2027:**
> **Сначала `PILOT-0` (Броня, Очистка, Деплой РФ, 5 Живых Клиник) → Затем ROI-ядро `Horizon v3` (`HYB`, `O1–O6`, `Lab OS`, `Franchise`) → Затем `Horizon v4` (Монетизация экосистемы, AI Eval Flywheel, Supply Marketplace, РУ Росздравнадзора и международный масштаб).**

---

## 1. ЭШЕЛОН A — `PILOT-0`: Коммерческая Броня, Гигиена Репо и Первые 5–10 Клиник (Приоритет №1, 2–3 недели)

> **Жёсткое правило входа (Stop-Doing Gate):** Ни одна новая крупная DDL-волна `Horizon v4` не стартует, пока не закрыты блокеры `A1–A4`.

### A1. Repo & License Detox (`MINE-11` + `MINE-28` + `F7/F8 Hygiene`)
| # | Задача | Живой факт `2026-12-09` | Целевой DoD |
|---|---|---|---|
| **A1.1** | **Физический снос токсичных `.onnx` (`MINE-11`)** | `apps/api/data/models/opg/{abychkov_fdi,liodon_best}.onnx` (`134.8 МБ`, `AGPL-3.0`/Non-Commercial) всё ещё в репо! | `git rm` обоих файлов + машинный гейт `scripts/check-model-licenses.mjs` (`Apache-2.0 \| MIT \| BSD-3-Clause` only). Разблокирует Реестр ПО Минцифры! |
| **A1.2** | **Вынос `docs/proofs/` (`1.76 ГБ`) из git** | `9 219` файлов / `1 761.5 МБ` внутри git-репозитория | Оставить в git только `<= 30` эталонных showcase-скринов (`docs/screenshots/showcase/`), перенести `docs/proofs/` в внешний S3/релизный бакет (`.gitignore` + `scripts/upload-proofs-s3.mjs`), опционально очистить историю `git filter-repo` перед открытием партнёрам. |
| **A1.3** | **Санация `scripts/` (`1 719 → <= 60`)** | `1 719` файлов в `scripts/` (95% — одноразовые ad-hoc захватчики PNG и разовые патчи) | Оставить единый `scripts/visual-harness.mjs` + ~50 канонических CI/check/build/db скриптов; остальное снести (`git rm`) после проверки ссылок в `package.json`. |
| **A1.4** | **Очистка `quality-ratchet` и `OpenAPI CI`** | `test-early-return-guard: 970 > 969`; `openapi:generate --check` = `EXIT 1`; `TOTAL DEBT = 5 440` | Починить `+1` early-return, прогнать `openapi:generate`, встроить `openapi:generate --check` в pre-commit/CI, сжечь `clinical_admin_secret_leak` (`41 → 0`), `inline_style_token_bypass` (`20 → 0`), `framer-motion` (`10 → 0`). |

### A2. Обезвреживание последних живых мин в коде (`MINE-10/13/15/18/30/33`)
1. **`MINE-15` (4 ГБ ОЗУ OOM):** в [`electron/src/embeddedServerSupervisor.cjs:539`](file:///C:/Clinic_MVP/dental-crm/electron/src/embeddedServerSupervisor.cjs#L539) заменить жёсткий `--max-old-space-size=1536` на динамический `MemoryTier` по `os.totalmem()` (`<= 4.5 ГБ → 640 МБ` + PG `128MB/15`, `8 ГБ → 1024 МБ`, `>= 16 ГБ → 1536 МБ`) + подключить `zeroBrickFleetGuard.cjs` и `ResourceGovernor` в реальный жизненный цикл Electron.
2. **`MINE-13` (РКН / ТСПУ SPOF):** в [`apps/api/src/ai/treatmentPlan/neuralCommentaryCascade.ts:40-89`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/treatmentPlan/neuralCommentaryCascade.ts#L40-L89) добавить РФ-каскад (`YandexGPT` / `GigaChat`) и `OutboundCircuitBreaker` (сейчас только `groq` + `googleapis`).
3. **`MINE-10` (РЗН / СППВР остаток):** в [`apps/api/src/routes/imaging/aiAnalysisRoutes.ts:259`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/aiAnalysisRoutes.ts#L259) переименовать `diagnosisOrFinding` → `visualRegionNote` + добавить машинный гейт `scripts/check-med-device-redlines.mjs` на `apps/api/src/routes/imaging`, `apps/web/src/components/radiology` и `apps/website`.
4. **`MINE-18` (Dual-Stack Frontend):** перевести `SettingsSourcesTab.tsx:17` (`dente_dicomweb_endpoint`) из `localStorage` в `clinic_settings_v2` (PG18); завершить волну UI Kit (`UK-2` `schedule/patients/visit/emr`, `UK-4` `documents/radiology/imaging`, `UK-5` → `check:ui-purity = 0` с `2 776`); перевести 5 главных экранов (`Schedule`, `Patients`, `Visit`, `Finance`, `Analytics`) на единый `useClinicQuery` + `/api/bootstrap` (сжав сотни прямых `fetch()`).
5. **`MINE-30` (Backend Strictness):** аудит и перевод не-IO роутов из `defineStreamRoute` (`644 → <= 120` реальных SSE/LLM/binary-стримов), включение `DENTE_STRICT_TENANT_DB_TRAP=1` по умолчанию в CI/тестах (`apps/api/src/db/client.ts:266`).
6. **`MINE-33` (Chrome Obesity главных экранов врача):** сжать высоту верхней шапки в `VisitTabNav.tsx` (`220px → <= 110px`, `primaryCtaCount: 2 → 1`, убрать склейку текста `"Завершить приём и чекЗавершить приём"`) и `PatientCardModalHeader.tsx` (`227px → <= 110px`, 1 ряд вкладок, убрать шумный бейдж `0,00 ₽` рядом с ФИО), чтобы на ноутбуке `1366×768` рабочая зона врача занимала `>= 75%` экрана.

### A3. Боевая Инфраструктура РФ и Release Supply Chain (`Deploy Reality` + `MINE-32/34`)
1. **Продакшн-кластер в РФ (Selectel / Yandex Cloud, `152-ФЗ`):**
   - `dentecrm.ru` (`apps/website` Astro/SSG + калькулятор потерь + интерактивный Wheeler).
   - `demo.dentecrm.ru` (изолированная 2-часовая песочница + жёсткий cap `<= 500 ₽/день` на LLM).
   - `app.dentecrm.ru` (Cloud SaaS + `dente_control_plane` Zero-PHI БД + `dente-backup` S3 РФ).
   - `relay.dentecrm.ru`: живой `apps/cloud-relay` + **`Sealed AI Gateway Relay`** (платформенные ключи LLM/Audio строго на сервере РФ, `0` байт в `.exe`/`.apk`) + Ed25519 **`ModelManifestV2` CDN** + авторитетный DNS `*.lan.dentecrm.ru` для Plex-Direct LAN TLS (`MINE-14`).
2. **Чистая поставка бинарников (`MINE-32` + `MINE-34`):**
   - **Windows `.exe` (NSIS/WiX):** подписать **EV Code Signing** сертификатом (убирает красный блок Windows SmartScreen!), автообновление строго с зеркала Selectel S3 (не GitHub!), поставка нативного бинарника **`sherpa-onnx` / `whisper-cli`** (или Windows Speech / Android OS bridge) и UI-кнопок загрузки/диагностики STT + `photo_triage_vision` чипа (`V2–V5` финал!).
   - **Android `.apk`:** сборка release keystore + публикация в **RuStore** + `RuStore Push SDK` primary (`MINE-13`).

### A4. Pre-Launch Legal & Physical Field Torture (`MINE-23` + «Параллельная Пятница»)
1. **Юридический префлайт РФ:** проверка ФИПС (42 и 44 класс МКТУ) на бренд `DENTE` + подача заявки ТЗ; уведомление РКН как оператора/обработчика ПДн; публикация Оферты + Поручения на обработку ПДн (`ч. 3 ст. 6 152-ФЗ`) с логированием акцепта в `dente_control_plane.legal_dpa_acceptances`; **подготовка и подача пакета в Единый реестр российского ПО Минцифры** (даёт НДС 0% на лицензии и открывает двери в средние/крупные клиники!).
2. **Физический HIL-прогон («Картофельный Ноутбук + Суббота»):** тест реального `.exe` на физическом ПК `4 ГБ ОЗУ / 5400 RPM HDD / Win 10 Home` с реальным USB АТОЛ 30Ф/55Ф, реальным POS-терминалом, реальной флешкой Vatech/Planmeca КЛКТ (`> 400` срезов) и реальным iPhone Safari в клиник-Wi-Fi.
3. **Первые 5 пилотных клиник («Белый Список»):** 2 соло-врача (1–2 кресла) + 3 клиники (3–6 кресел), миграция реальной базы через `Omni-Migrator 2.0` (`Trojan Revenue Audit PDF` как точка входа!), 30 дней боевой работы с ежедневным разбором логов и `Time-to-First-Receipt <= 15 минут`.

---

## 2. ЭШЕЛОН B — Приоритетный Дожим `Horizon v3` (Строго по Коммерческому ROI)

После (или параллельно с финалом) `PILOT-0` оставшиеся открытые волны `Horizon v3` выполняются **не по порядку номеров DDL**, а строго по **коммерческой отдаче и удержанию клиник**:

| Приоритет | Волна и чертёж | DDL слот | Почему именно сейчас (Бизнес-обоснование) |
|---|---|---|---|
| **B1 (ROI #1)** | **`HYB-01..06`** ([`HYBRID_OFFLINE_LAN_CLOUD...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md)) | `0344` (+ UI к `0334`) | **Главный аргумент продаж в РФ:** «Работает как локально (даже если отрубят интернет и облака), так и в облаке, без привязки к одному серверу». Закрывает Pre-Login Шаг 0, `https://dente.local:4443`, `Warm LAN Standby`, `sync_change_log` retention + Cold Media Offload. |
| **B2 (ROI #2)** | **`O1–O2`** ([`CLINIC_OPERATIONS_REVENUE_MOAT...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md)) | `0336..0337` | **Ежедневный «вау-эффект» владельца и врача:** Live Chairside Nervous System (статус кресла, интерком с ассистентом, `Delay Ripple` предупреждение очереди) + честная юнит-экономика `₽/кресло-час` и `60-дневный платёжный календарь (Cashflow)`. Ни у одного конкурента в РФ этого нет! |
| **B3 (ROI #3)** | **`O3–O6`** ([`CLINIC_OPERATIONS_REVENUE_MOAT...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/CLINIC_OPERATIONS_REVENUE_MOAT_AND_NEXTGEN_WORKFLOWS_BLUEPRINT.md)) | `0338..0339` | **Удержание выручки:** Off-Peak Yield (монетизация пустых дневных окон без демпинга прайма), Doctor Retention Radar (ранний сигнал ухода ведущего врача вместе с базой), Семейный Паспорт Улыбки PWA, 3-мин Аудит главврача и «Локальный Ковчег» при блокировках РКН. |
| **B4 (Вирусный рост)** | **`V3-LAB`** ([`DENTE_LAB_OS_FRANCHISE...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md)) | `0341` | **Троянский конь дистрибуции (`CAC → 0 ₽`):** 1 подключённая зуботехническая лаборатория (ZrO2-нестинг, сдельная ЗП техников, Box QR, УПД 5.03) бесплатно подключает к своему порталу `20–100` стоматологий-клиентов — каждая из них видит DENTE каждый день и получает 1-клик миграцию! |
| **B5 (High-Ticket)** | **`V3-FRANCHISE`** ([`DENTE_LAB_OS_FRANCHISE...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTE_LAB_OS_FRANCHISE_AND_B2B_NETWORK_BLUEPRINT.md)) | `0342` | **Крупный чек (`10–50` клиник за сделку):** Multi-INN Федерация франшиз, Zero-PHI роялти и 8 KPI лиги, федеральный колл-центр `8-800` + CPA, E2E передача ЭМК между юрлицами по 152-ФЗ. |
| **B6 (Уют и бренд)** | **`MA-3`** ([`AMBIENT_CLINIC_MUSIC...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AMBIENT_CLINIC_MUSIC_AND_ZONES_AUDIO_BLUEPRINT.md)) | `0346` | **Допродажа и вау-эффект в холле/кресле:** UI зональной фоновой музыки поверх готового `MA-1/2` стриминга с дакингом на вызов пациента и `Mic-Lock` при диктовке. |
| **B7 (Масштаб `500→5000`)** | **`P1–P5`** ([`PLATFORM_SCALE_5000...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md)) | `0343` + `control_plane` | **Снимает потолок роста и добавляет 2-ю выручку:** Cell-шарды + `PgBouncer`/Valkey/WFQ, `DENTE Academy` (самообучение администраторов клиник за `<3 ₽`), Zero-Touch Self-Heal/Chaos, **Embedded Fintech** (комиссия с рассрочек/эквайринга/кошелька связи). |
| **B8 (Экспансия)** | **`I3–I5`** ([`GLOBAL_I18N_L10N...`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)) | `0345` | **Выход за пределы РФ:** сначала СНГ (Казахстан `Kaspi/Webkassa`, Узбекистан `Soliq`, Беларусь, Армения — быстрые деньги на русском/местных языках), затем MENA (`ZATCA`, RTL, ОАЭ/Саудовская Аравия — высокие чеки) и EU (`FHIR R4`, `GDPR`, `TSE/Peppol`). |

> *(Примечание: `V3-A1..A4` `DDL 0340` — Voice Perio + DSD 2.0 + ТРГ + Бесплатный PWA DentalMonitoring + ВНЧС — уже реализовано и прошло двойную приёмку 38 PNG на диске `21a0b982`, ждёт финального коммита L1!)*

---

## 3. ЭШЕЛОН C — `HORIZON v4` (`2027–2028`): 8 Недосягаемых Стратегических Рвов

Когда DENTE CRM работает в `20–500` реальных клиниках, конкурентное преимущество перестаёт быть «списком кнопок» и превращается в **сетевые эффекты, данные без ПДн, регуляторные барьеры входа и встроенную экономику**. Ниже — **8 фундаментальных направлений `Horizon v4`** (`DDL 0347..0354`), которых не было в старых планах `v2-horizon`:

### `V4-1` · Zero-PHI Fleet Observability & Autonomous Support L0 (`DDL 0347` + `dente_control_plane`)
- **Проблема (`MINE-31`, `MINE-35`):** Соло-основатель (или команда из 2–3 человек) физически не может вручную разбирать тикеты от 100+ клиник, особенно на разношёрстных Windows-ПК с ККТ/DICOM/антивирусами.
- **Архитектура:**
  1. **Zero-PHI Heartbeat & Anomaly Telemetry:** каждые 15 минут каждый `.exe` и каждый Cloud-тенант шлёт в `dente_control_plane` строго обезличенный телеметрический пакет (`0` байт ФИО/телефонов/диагнозов): `p95` время SQL, `HDD queue depth`, `RAM RSS`, `kkt_error_rate_24h`, `sbp_saga_stuck_count`, `backup_last_ok_hours`, `onboarding_funnel_step`, `electron_crash_signature`, `ai_tool_fail_rate`.
  2. **L0 AI Support Doctor (встроенный самолечащий инженер):** при сбое на стороне клиники (или клике «Помощь») агент автоматически собирает обезличенный `Support Bundle` (последние 200 структурированных логов, статус USB/COM, статус службы PG18, срок смены ФН `24ч`, DNS-резолвинг `relay.dentecrm.ru`), сопоставляет с графом известных инцидентов (`Runbook Graph`) и предлагает **1-клик безопасное лечение** (перепривязка COM, закрытие 24ч смены, сброс зависшей очереди печати, восстановление правила Firewall) — эскалируя человеку только реально неизвестные 15% кейсов уже с готовым диагнозом!
  3. **Live Release Canary Gate:** каждый новый апдейт `.exe` раскатывается кольцами `1% (canary) → 10% → 50% → 100%`; если в кольце `1%` растёт `crash_rate` или `kkt_error_rate > 0.5%`, Control Plane **автоматически стопорит раскатку** за 5 минут до того, как сломается флот.

### `V4-2` · Clinical AI Eval Flywheel & Hands-Free Chairside OS (`DDL 0348`)
- **Проблема:** Промпты и модели ИИ деградируют при обновлении вендоров (`Gemini / GPT / YandexGPT`), а врачи ненавидят, когда ИИ повторяет одни и те же ошибки в терминах, кодах прайса и одонтограмме.
- **Архитектура:**
  1. **Zero-PHI Structured Correction Flywheel:** когда врач правит сгенерированный ИИ дневник, 3-Tier смету или разметку ОПТГ (`ai_action_undo_ledger`, `radiology_ai_feedback`), локально (строго БЕЗ текста жалоб и ПДн!) извлекается **структурная метрика промаха** (`{ modality, errorClass: "wrong_fdi_quadrant" | "missed_endo_canal" | "wrong_catalog_match", modelId, promptVersion }`).
  2. **Continuous Regression Eval Gate:** перед публикацией любого нового `ModelManifestV2` или обновления промпта CI автоматически гоняет `Eval Stand` (`V6` + синтезированные edge-кейсы из топ-20 реальных классов промахов); релиз блокируется, если точность хотя бы по 1 клинической метрике упала на `> 1%`.
  3. **Hands-Free Chairside Voice OS (`Стерильные перчатки`):** расширение `Tier 0` офлайн-грамматик (`0` токенов, `< 50 мс`) на **полное голосовое управление рабочим местом**: переключение слоёв/срезов КЛКТ (*«покажи зуб 36, срез сагиттальный, линейка»*), диктовка 6-точечной перио (`V3-A1`), выставление статусов одонтограммы, добавление позиций в счёт и команда *«печать акта»* без единого касания мыши!

### `V4-3` · Automated Dental Supply Marketplace & Distributor EDI (`DENTE Supply Network`, `DDL 0349`)
- **Бизнес-тезис:** Клиника на 4 кресла закупает расходников, имплантатов и материалов на **`400 000 – 1 200 000 ₽/мес`**. Имея в DENTE точный остаток (`warehouse`), техкарты BOM, прогнозы закупок (`O2 ROP`) и ЭДО УПД (`0319`), мы сидим прямо на точке принятия решения о закупке!
- **Архитектура:**
  1. **Multi-Distributor Price & Stock Aggregator:** прайсы 5–15 крупнейших стомат-дистрибьюторов РФ (имплантаты Osstem/Straumann/Nobel/Dentium, композиты, боры, анестетики, стерилизационные пакеты) сопоставляются по GTIN/UDI/артикулу в `dente_control_plane`.
  2. **1-Click Smart Reorder Cart:** когда остаток падает ниже `ROP` (или подтверждён крупный план лечения на 6 имплантатов!), DENTE собирает оптимальную корзину по цене/сроку доставки, отправляет заказ поставщику по EDI/API и автоматически сопоставляет входящий УПД `5.03` с накладной.
  3. **FEFO Expiry Exchange (Межклинический обмен сроков):** материалы с истекающим сроком (`< 90 дней`) автоматически подсвечиваются врачу/главврачу и могут быть переброшены между филиалами сети (`0317`) до списания в убыток.
  4. **Монетизация:** B2B-ребейт/комиссия **`1–2%`** от дистрибьюторов за гарантированный электронный заказ — для клиники это **бесплатно** (и экономит 8–12% на закупках!), а для DENTE даёт второй мощный поток выручки, сопоставимый с SaaS-подпиской!

### `V4-4` · Autonomous DMS / Insurance & Corporate Claims Clearinghouse 2.0 (`DDL 0350`)
- **Проблема:** Клиники теряют **`15–30%`** выручки по ДМС (СОГАЗ, АльфаСтрахование, РЕГСО, Ингосстрах, ВСК) из-за снятий/отказов страховых компаний постфактум («не приложен снимок до/после», «МКБ-10 не покрывается программой», «превышен лимит на пломбу», «нет гарантийного письма на коронку»).
- **Архитектура:**
  1. **Pre-Treatment Coverage Preflight (`0` отказов на входе):** парсер условий конкретной программы ДМС + гарантийного письма проверяет выбранные врачом услуги и МКБ-10 **тихо в фоне** (не блокируя CTA `8e`!) и выводит мягкий бейдж куратору/администратору: *«Позиция "КЛКТ" не покрывается полисом СОГАЗ — потребуется доплата пациента или запрос ГП»*.
  2. **1-Click Claims Dossier Assembler:** в конце месяца автоматическая сборка реестра оказанных услуг, выписок ЭМК и привязанных RVG/ОПТГ снимков в точном формате страховой компании + трекинг статусов оплаты/снятий/повторных апелляций.

### `V4-5` · Patient Lifetime Oral Health Twin & Preventive Subscription OS (`DDL 0351`)
- **Бизнес-тезис:** Стоматология страдает от «эпизодического» спроса (пациент приходит раз в 3 года с острой болью). Перевод пациентов на годовые профилактические подписки (профгигиена 2×/год + осмотр + контрольный ОПТГ + продление гарантии `L3`) создаёт клинике стабильную **регулярную выручку MRR** и удваивает LTV.
- **Архитектура (внутри приложения под брендом клиники `G1` / `BL-1..BL-5`):**
  1. **Пожизненный «Двойник Улыбки» (`Oral Health Twin`):** пациент в телефоне видит свою понятную (не пугающую!) зубную карту с цветами «Здоров / Под наблюдением / Гарантия до 2029», визуальное сравнение «До / После» (фотопротокол + DSD + таймлапс элайнеров `V3-A3`) и семейный календарь осмотров для себя и детей (`O5`, с жёстким барьером `15 лет` по `323-ФЗ`).
  2. **Preventive Club Subscriptions:** регулярная оплата через СБП-привязку/карту с автоматическим учётом авансов по `54-ФЗ` (тег `1215`) и авто-напоминанием на запись за 14 дней до даты профгигиены (что одновременно автоматически сохраняет расширенную гарантию клиники!).

### `V4-6` · Regulated Medical Device / SaMD Certification Pathway (РУ Росздравнадзора, `ГОСТ Р 59921`)
- **Стратегический прорыв (`MINE-10` → Непреодолимый Ров!):** Пока все конкуренты либо вообще не имеют встроенного 3D КЛКТ + Vision, либо нарушают закон, выдавая нелегальные «диагнозы ИИ», DENTE идёт по честному двухэтапному пути:
  1. **Этап 1 (сейчас, без РУ):** 100% законный инженерный 3D PACS просмотрщик + геометрические измерения + недиагностические «Области внимания для врача» (`MINE-10` строго соблюдён).
  2. **Этап 2 (`2027–2028`, получение РУ класса 2а/2б):**
     - Внедрение CI-трассировки требований, версионирования датасетов и неизменяемого журнала версий моделей (`ModelManifestV2` + `QMS ГОСТ ISO 13485` артефакты из git).
     - Проведение официальных клинических испытаний на базе 3–5 партнёрских клиник (используя обезличенный корпус из `V4-2`) по ГОСТ Р 59921.
     - Активация флага `samd_certified_mode` после получения РУ → **легальный «Имплант-Критик Pro», автоматическая разметка патологий ОПТГ/КЛКТ и продажа в крупные сети и гос/ДМС-клиники с премиальной маржой**, куда несертифицированным стартапам вход закрыт!

### `V4-7` · Open Clinical Ecosystem & Signed Plugin SDK (`DENTE Extensions Marketplace`, `DDL 0352`)
- **Архитектура:** Поверх `V3-B5` (Open API + Webhooks) и `C1–C4` (MCP/Skills) создаётся официальный **Signed Plugin SDK (`@dente/sdk`)**:
  - Подписанные Ed25519 пакеты расширений с манифестом разрешений (`scopes`, `egressAllowlist`, `0 PHI` по умолчанию) и строгой песочницей.
  - 4 типа расширений: (1) **Аппаратные драйверы** (интраоральные сканеры 3Shape/Medit/Shining 3D, микроскопы Leica/Zeiss/CJ-Optik с захватом 4K-кадра по педали, фрезеры CAD/CAM); (2) **Печатные бланки и юридические пакеты стран/сетей**; (3) **BI / 1С / PowerBI / ClickHouse коннекторы**; (4) **Отраслевые клинические протоколы** (от лидеров мнений и учебных центров стоматологии — ревшара `70/30`!).

### `V4-8` · Autonomous Clinic CFO, Predictive Capacity & M&A Data Room (`DDL 0353..0354`)
- **Архитектура (поверх `0317`, `0323`, `0337`):**
  1. **90-Day Cashflow & Tax Runway Simulator:** прогноз денег на счетах с учётом графика выплаты ЗП врачей, счетов ЗТЛ, аренды, лизинга томографа, налоговых порогов УСН НДС (`5% → 7%` при превышении лимита выручки по `ст. 145 НК РФ`!) и подтверждённых этапов планов лечения.
  2. **What-If Pricing & Chair Expansion Engine:** моделирование на реальных данных клиники за 12 месяцев — *«Что произойдёт с чистой прибылью, если поднять прайс на имплантацию на 7%, нанять 2-го ортопеда или перевести гигиену в отдельное кресло?»*.
  3. **1-Click Bank / Investor / M&A Data Room:** автоматическая выгрузка обезличенного (`0 PHI`) управленческого отчёта P&L + Cohort LTV + Retention + Chair Utilization в PDF/Excel с криптоподписью неизменности (`audit_events` hash-chain) — помогает владельцам клиник получать дешёвые кредиты на оборудование или продавать/масштабировать бизнес.

---

## 4. Жёсткий `STOP-DOING LIST` (Что КАТЕГОРИЧЕСКИ НЕ делаем до закрытия `PILOT-0`)

Чтобы не распылить ресурсы и не утонуть в сложности:
1. **НЕ начинаем новые DDL `0347..0354` (`Horizon v4`)** до тех пор, пока `docs/proofs` не вынесен из git, `AGPL .onnx` не удалены, `PILOT-0` не развёрнут на живых серверах РФ и хотя бы **3 живые клиники** не отработали первую неделю.
2. **НЕ пишем собственный LLM/Vision с нуля** — используем динамический `ModelManifestV2` + `Sealed AI Gateway Relay` (переключение на лучшую модель рынка за 5 минут без обновления `.exe`) + открытые `Apache-2.0` веса для быстрой детекции.
3. **НЕ усложняем базовый экран соло-врача (`8n`):** каждая новая фича `v3`/`v4` (HQ, ЗТЛ, Франшизы, ДМС, Supply, CFO) обязана иметь **`0px` в UI** и `0` запросов к API в режиме `solo_doctor` / малой клиники до явного включения.
4. **НЕ копим новые PNG-свалки в git:** после `A1.2` любые массовые прогоны `check:ui-xray` и `docs/proofs/` хранятся во внешнем хранилище / локальном `scratch/`, а в git попадают только компактные JSON-сводки и `<= 30` showcase-скриншотов.
5. **НЕ принимаем «бумажные DONE»:** каждая волна закрывается только живой сцепкой `UI ⇄ API ⇄ PG18 ⇄ Electron` + двойной перепроверкой + зелёным `openapi:generate --check`.

---

## 5. Квартальная Карта Исполнения (`2026 Q4 → 2028 Q1`) и Exit Criteria

```mermaid
flowchart LR
  P0["2026 Q4 (Недели 1–3)<br/>PILOT-0: Detox + Mines + Deploy РФ<br/>+ EV .exe + 5 Пилотных Клиник"]
  B1["2027 Q1<br/>Horizon v3 ROI Core:<br/>HYB (0344) + O1–O6 (0336..0339)<br/>+ UK-2/4/5 = 0 + 30 Клиник"]
  B2["2027 Q2<br/>Вирусный Рост & Сети:<br/>DENTE Lab OS (0341) + Franchise (0342)<br/>+ MA-3 (0346) + V4-1 L0 Support<br/>+ 150 Клиник"]
  B3["2027 Q3<br/>Масштаб & Монетизация:<br/>Scale P1–P5 (0343) + Fintech<br/>+ V4-2 Eval Flywheel + V4-3 Supply<br/>+ I3 СНГ (0345) + 500 Клиник"]
  B4["2027 Q4 – 2028 Q1<br/>Доминирование & Экспансия:<br/>V4-4 DMS + V4-5 Oral Twin<br/>+ V4-6 РУ РЗН + V4-7 SDK + V4-8 CFO<br/>+ MENA/EU + 2 000+ Клиник"]

  P0 --> B1 --> B2 --> B3 --> B4
```

### Жёсткие Критерии Перехода Между Фазами (Exit Criteria)
- **Выход из `PILOT-0` → `2027 Q1`:** `0` AGPL `.onnx` в репо; размер git-репо снижен (вынос `docs/proofs`); `embeddedServerSupervisor` `MemoryTier` проверен на реальном `4 ГБ` ПК; `dentecrm.ru / app / demo / relay` работают в РФ; подписанный `.exe` + RuStore `.apk`; **>= 5 живых клиник** пробивают реальные чеки 54-ФЗ и ведут приёмы без критических сбоев `14+` дней.
- **Выход из `2027 Q1` → `2027 Q2`:** `check:ui-purity = 0`, `openapi:generate --check = 0`, `HYB` + `O1–O6` в бою, **>= 30 платящих клиник**, `Time-to-First-Receipt <= 15 мин`, `Churn < 2%/мес`.
- **Выход из `2027 Q2` → `2027 Q3`:** `DENTE Lab OS` + `V4-1 L0 Support` снижают долю ручных тикетов на `>= 70%`, **>= 150 клиник**, ≥ 30% новых лидов приходят органически через ЗТЛ-порталы / `Trojan Revenue Audit` / `apps/website`.
- **Выход из `2027 Q3` → `Horizon v4`:** `Cell-Shards` + `PgBouncer/Valkey` держат нагрузку `500 → 5 000` клиник, запущены `Embedded Fintech` и `Supply Marketplace`, подана заявка на РУ Росздравнадзора (`V4-6`), первые платящие клиники в Казахстане/СНГ (`I3`).

---

## 6. Инструкции для Следующего Цикла Архитектурной Критики (Бриф для «Неона» / Red-Team Аудиторов)

Когда на следующей неделе будут запущены архитекторы-критики для проработки `Horizon v4` и шлифовки `PILOT-0`, фокусировать их строго на **6 незакрытых глубоких вопросах** (а НЕ переписывать уже закрытые `v1/v2` чертежи из `_archive/`!):
1. **Детальный Runbook деплоя РФ (`A3`):** точная IaC-схема (`Terraform / Docker Compose / Caddy / Patroni / PgBouncer / Valkey / Selectel S3 / Plex-Direct DNS`) под бюджет соло-основателя на старте (`<= 25 000 ₽/мес` на первые 50 клиник) с плавным ростом в `Cell-Shards` (`P1`).
2. **Физическая экономика и архитектура `V4-1` (`L0 AI Support Doctor`):** как безопасно диагностировать и лечить сбои ККТ/COM/Firewall/PG18 на Windows `.exe` без риска RCE и без утечки ПДн в логи поддержки.
3. **Глубокий дизайн `V4-3` (`DENTE Supply Network`):** юридическая модель работы с дистрибьюторами стоматматериалов РФ (агентский договор / ребейт / EDI API без превращения DENTE в фарм-дистрибьютора с лицензией на оборот медизделий!).
4. **Дорожная карта РУ Росздравнадзора (`V4-6`):** точная граница модулей внутри DENTE (что вынести в изолированный сертифицируемый микросервис/модуль `DENTE Vision SaMD`, чтобы каждое обновление расписания или кассы CRM НЕ требовало перерегистрации РУ!).
5. **Детальный аудит `5 экранов Первого Дня` (`Time-to-First-Receipt <= 15 мин`):** хирургическая ревизия кликов и визуального шума в `Schedule`, `PatientCard`, `Visit/Odontogram`, `Cashbox`, `DocumentsPrint` на `1366×768` и `390×844` (вкл. `VisitTabNav` и `PatientCardModalHeader` из `MINE-33`).
6. **Международная локализация «СНГ за 30 дней» (`I3`):** минимально достаточный набор для запуска в Казахстане (Webkassa/ОФД КЗ, Kaspi QR, ИИН/БИН, 100% локализация `kk`/`ru`, тенге `KZT`) как самый быстрый экспортный рынок 2027 года.

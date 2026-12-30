# 🧠 DENTE CRM — Архитектурный чертёж клинического ИИ-мозга, шумостойкого Ambient Scribe и Dental Vision (`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT`)

> **Срез `2026-12-30` (`Wave32`, `HEAD = 4b672721c6`, ветка `main`):**
> - **✅ `8d73db0ca5` (`B312`, `10/10 mut`, `6/6 ×2`):** точный `BigInt` half-up расчёт `%`-скидок (`calculatePercentDiscountKopecksBigInt`) и прямой `bigint` в `kopecksToNumericString` в AI-инструментах (`clinicDomainAdminTools`, `agentExcellenceTools`, `manageBillingCashboxTool`), дедуп `requireSafeKopecksNumber` и `budget getSecretKey`, `assertNonBannedSecret` в `budgetTokenManager` и `lanMesh*`.
> - **✅ `4b672721c6` (`B317`, `10/10 mut`, `4/4 ×2`):** `radiology/` синие Darkroom hex (`#0f151b|#1e2933|#090d11`) → **`0/0`**, `DARKROOM_TOKEN_SCOPE` подключён на `6` корней / `8` порталов; вне `radiology/` осталось `3f/3h` `#090d11` (`DiagnosticDrawerImagingTab.tsx`, `ToothRvgViewport.tsx`, `TopLevelSurfaceRouters.tsx`) и тёмно-зелёные hex в `imaging/`.
> - **🟡 Активно в WT (`не запушено`):** `B323` (`ChairsideHUDProposals.tsx:192` `var(--info, #3b82f6)` — в паре с `DentalLabOrdersKanbanBoard.tsx:41`), `B321` (`money.ts` `calculatePercentDiscountKopecksBigInt`/`formatDiscountPercent`/`assertWholeKopecks`).
> - **Hard Locks:** `DeepSeek 4.1` (до решения владельца), `MINE-11`, `DEFAULT_CLINIC_MODE` (`"one_chair"`), `DDL 0365`, `backups/`, PAT rotation, `gitleaks MISSING`.
>
> **Срез `2026-12-27` (`HEAD = 837b4754ac`, ветка `main`):** длинные исторические срезы, SQL DDL и справочные листинги перенесены 1:1 без потерь в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md). Актуальная очередь волн — [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md), реестр долгов — [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).


> **Дата актуализации и инструментального аудита:** `2026-12-04` (`HEAD = a8290c3294`, ветка `main`, вершина DDL = `0319_v3_b3_unit_margin_supply_and_edo.sql`)
> **Статус документа:** Стратегический инженерный SSOT-чертёж уровня `v2-horizon` (Волны **`V1 [Verified Delta] → V2 → V3 → V4 → V5 → V6`** + **`[USER-DIRECTIVE]` Анализатор «Имплант-Критик» КЛКТ**)
> **Область охвата:** `apps/api/src/ai/**` (`153` файла), `apps/api/src/speech/**` (`59` файлов), `packages/shared/src/ai/**` (`24` файла), `apps/web/src/components/copilot/**` (`215` файлов), `apps/web/src/components/{radiology,imaging}/**` (`872` файла, вкл. детерминированную КЛКТ-геометрию `cbctAutoArchEngine` / `alveolarRidgeMorphometry` / `implantSafetyEngine` / `fastMarchingNerve`), `apps/web/src/services/voice/**` + `components/audio/**`, ONNX-артефакты `apps/api/data/models/opg/**` (`134.81 МБ`, вынесены из APK в `F6`, **всё ещё лежат на диске на `04.12.2026` — под снос в `V3`!**), таблицы PG18 `ai_usage_ledger`, `proactive_clinical_alerts`, `radiology_ai_findings`, `imaging_annotations`, `doctor_preferences`, `copilot_*`.
> **Синхронизация со смежными библиями `v2-horizon`:**
> - [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — сквозной диспетчер `Эшелон 0 → 5` и график DDL (живая вершина диска на `04.12`: `0000_canonical_baseline.sql` + `0315..0319`; линейный слот этого чертежа — **`0327`**)
> - [`BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) — `B5` (`✅ DONE f8737fce53`: `AiPrivacyFirewall`, `ai_usage_ledger`, `proactive_clinical_alerts`, `OutboundCircuitBreaker`) и `B6` (`✅ DONE`: Electron `.exe` / DPAPI / 4 ГБ ОЗУ)
> - [`FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) — `F5` (`✅ DONE e2fc2fa2ce`: `<DentaAssistantDrawer>`, `<AmbientVisitBar>`, 3-средовая изоляция, Zero Dev-Jargon), `F6` (`✅ DONE 121953f7fa`: APK-диета + `GET /api/models/*`), `F10-B` (`PatientShowcaseStudio`), `F11-B` (`RadiologyDarkroom 2×1`)
> - [`ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md) — `S1-B` (`✅ DONE`: `KeyRing v1:<kid>:`, `clinic_encrypted_secrets`) и `S4` (Единый центр настроек ИИ `aiVoice.ts` + живые тестеры)
> - [`DENTAL_HARDWARE_IMAGING_BRIDGES_AND_ZERO_IT_DEPLOYMENT_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/DENTAL_HARDWARE_IMAGING_BRIDGES_AND_ZERO_IT_DEPLOYMENT_BLUEPRINT.md) — `H1+H2` (`✅ DONE 097177414e`: DICOM C-STORE SCP `dicomStudyIngestService`, рентген-мосты Planmeca/Vatech/Sidexis) → стык фонового pre-inference при приходе снимка
> - [`RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md) — `L1` (`✅ DONE e05df1ffe4`: ПЭП, ИДС, договоры ПП № 659) → стык пассивного Legal Completeness Guard
> - [`AI_REVENUE_RETENTION_AND_OMNICHANNEL_AUTOPILOT_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AI_REVENUE_RETENTION_AND_OMNICHANNEL_AUTOPILOT_BLUEPRINT.md) — `R1` (`✅ DONE eba5c6b80c`: `abandonedTreatmentHunterDaemon`, `missedCallService` STT) → стык с 3-Tier генератором планов и речевым контуром

---

## Мастер-оглавление (TOC)

- [Раздел 0. Executive Summary, Клиническая Философия и Ревизия Устаревших Догм](#раздел-0-executive-summary-клиническая-философия-и-ревизия-устаревших-догм)
  - [0.1. Главный тезис: от разрозненных ИИ-виджетов к сквозному клиническому мозгу уровня Pearl + Abridge + Overjet](#01-главный-тезис-от-разрозненных-ии-виджетов-к-сквозному-клиническому-мозгу-уровня-pearl--abridge--overjet)
  - [0.2. Архитектурная карта 8 столпов клинического интеллекта DENTA](#02-архитектурная-карта-8-столпов-клинического-интеллекта-denta)
  - [0.3. Честная архитектурная ревизия 4 устаревших догм (с учётом реально закрытого в V1/F5/F6)](#03-честная-архитектурная-ревизия-4-устаревших-догм-с-учётом-реально-закрытого-в-v1f5f6)
- [Раздел 1. Верифицированный форензик-аудит живого кода (`03.12.2026`, `HEAD = 2a1fc4585d` + `Horizon-V1`)](#раздел-1-верифицированный-форензик-аудит-живого-кода-03122026-head--2a1fc4585d--horizon-v1)
  - [1.1. Что реально закрыто в `B5`, `Horizon-V1`, `F5` и `F6` (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ СНОСИТЬ]`)](#11-что-реально-закрыто-в-b5-horizon-v1-f5-и-f6-проверено-здоровое-ядро-не-сносить)
  - [1.2. Бинарный форензик физических ONNX-моделей (`abychkov_fdi.onnx` и `liodon_best.onnx`) после переезда в `apps/api/data/models/opg/`](#12-бинарный-форензик-физических-onnx-моделей-abychkov_fdionnx-и-liodon_bestonnx-после-переезда-в-appsapidatamodelsopg)
  - [1.3. Актуальный реестр `AI-GAP-01..14` и 5 системных архитектурных провалов для волн `V2 → V6`](#13-актуальный-реестр-ai-gap-0114-и-5-системных-архитектурных-провалов-для-волн-v2--v6)
- [Раздел 2. Шумостойкий Ambient Scribe у кресла под бормашину и аспирацию](#раздел-2-шумостойкий-ambient-scribe-у-кресла-под-бормашину-и-аспирацию)
- [Раздел 3. Честный Dental Vision Intelligence: 2D ОПТГ/RVG/Фотопротокол и «Анализатор Имплант-Критик» для 3D КЛКТ](#раздел-3-честный-dental-vision-intelligence-2d-оптгrvgфотопротокол-и-вектор-на-3d-клкт)
  - [3.6. `[USER-DIRECTIVE]` Анализатор «Имплант-Критик» (КЛКТ): 100% Детерминированная Геометрия + Коллаж `2048×1536` → Флагманский Reasoning-VLM](#36-user-directive-анализатор-имплант-критик-клкт-100-детерминированная-геометрия--коллаж-20481536--флагманский-reasoning-vlm)
- [Раздел 4. Doctor Clinical Style Learning и Продольная Клиническая Память Пациента](#раздел-4-doctor-clinical-style-learning-и-продольная-клиническая-память-пациента)
- [Раздел 5. Автономный Clinical Agent Harness (3 среды: Web / Desktop Electron / Android Capacitor)](#раздел-5-автономный-clinical-agent-harness-3-среды-web--desktop-electron--android-capacitor)
- [Раздел 6. Юнит-экономика LLM/Audio/Vision, Prompt Caching, Latency Budget, 152-ФЗ и РФ-контур](#раздел-6-юнит-экономика-llmaudiovision-prompt-caching-latency-budget-152-фз-и-рф-контур)
- [Раздел 7. Прорывные направления Clinical AI (v2.5 / v3) и Промышленный Eval-Стенд](#раздел-7-прорывные-направления-clinical-ai-v25--v3-и-промышленный-eval-стенд)
- [Раздел 8. Сквозной UI/UX Clinical AI (Desktop / Chairside Tablet / Mobile) без дев-жаргона](#раздел-8-сквозной-uiux-clinical-ai-desktop--chairside-tablet--mobile-без-дев-жаргона)
- [Раздел 9. Пошаговый план исполнения `V1 (Verified Delta) → V2 → V3 → V4 → V5 → V6`, DDL `0327`, Контракты и Чеклист Анти-Ошибок](#раздел-9-пошаговый-план-исполнения-v1-verified-delta--v2--v3--v4--v5--v6-ddl-0327-контракты-и-чеклист-анти-ошибок)

---

## Раздел 0. Executive Summary, Клиническая Философия и Ревизия Устаревших Догм

> 📦 Подразделы `0.1–0.3` (Executive Summary и ревизия догм от `03.12.2026`) перенесены 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 1. Исторический срез (`03.12.2026`, `HEAD = 2a1fc4585d`)

> 📦 Полный разбор `AI-GAP-01..14`, `abychkov_fdi.onnx` и `liodon_best.onnx` от `03.12.2026` перенесён 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 2. Шумостойкий Ambient Scribe у кресла под бормашину и аспирацию

> 📦 Подраздел `2.1` (акустика кабинета) перенесён 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 3. Честный Dental Vision Intelligence: 2D ОПТГ/RVG/Фотопротокол и вектор на 3D КЛКТ

> 📦 Подразделы `3.1–3.4` (`Apache-2.0 ONNX`, `Worker Pool`, `Pixel PII Redactor`, `Co-Diagnostic Overlay`) перенесены 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

### 3.5. Вектор на 3D КЛКТ (v2.5 / v3) и регуляторный щит Росздравнадзора

- **3D КЛКТ (прагматичная 2.5D-стратегия, без «16 ГБ GPU в каждый кабинет»):**
  * Полная 3D-сегментация воксельного тома `512³` требует `>= 12–16 ГБ VRAM` и невозможна на типовом ПК клиники.
  * В `V3/V6` DENTE использует **2.5D MPR Slice Intelligence**: уже существующий просмотрщик КЛКТ (`DentalUniversal3DViewer` + `cbctNerveCostShader.ts`) строит панорамную реконструкцию (pseudo-OPG) + ключевые кросс-секционные срезы выбранного зуба → прогоняет их через тот же 2D Apache-2.0 ONNX + VLM конвейер: измерение высоты/ширины альвеолярного гребня в мм до нижнечелюстного канала / дна гайморовой пазухи (калибровка по DICOM `PixelSpacing (0028,0030)`!), детекция дополнительного канала `MB2` и оценка объёма кости под имплантат.
  * Тяжёлый полный 3D-анализ (полная автоматическая трассировка нижнечелюстного нерва и сегментация всех 32 корней в STL) проектируется как опциональный **облачный РФ GPU-сервис** (`v3`, тарификация per-CBCT-study, 152-ФЗ серверы в РФ).
- **Регуляторная чистота РФ (Росздравнадзор / СППВР):**
  * В РФ автономное ПО для постановки диагноза и СППВР по изображениям классифицируется как **медицинское изделие (класс 2а–3)**, оборот которого без Регистрационного Удостоверения (РУ) запрещён.
  * **Инженерно-правовая позиция DENTE до получения собственного РУ:**
    1. В UI, экспорте PDF и пользовательском соглашении функция строго позиционируется и маркируется как **«Инструмент визуальной навигации и предварительной разметки областей внимания»** (не диагноз, не назначение лечения, не СППВР).
    2. **Железный инвариант Human-in-the-Loop:** ни одна находка Vision **никогда** не попадает в официальную медкарту (`tooth_states`, `visits.diagnosis`, печатную форму, выгрузку ЕГИСЗ) без явного действия и подписи врача. Врач несёт полную клиническую ответственность; в `tooth_state_history` автором изменения всегда записывается `changedByUserId = doctorId` (с метаданным флагом `assistedByVision: true`).
    3. Архитектура таблиц (`radiology_ai_findings`, `radiology_ai_feedback`, версионирование `modelVersion + sha256`, аудит-лог решений врача) с первого дня проектируется по требованиям **ГОСТ Р 59921 (ИИ в клинической медицине)**, чтобы при масштабировании в Enterprise-сети компания могла подать досье на РУ Росздравнадзора без переписывания ядра.

---

> 📦 Подразделы `3.6–3.7` (Имплант-Критик КЛКТ, коллажи `2048×1536` и координатная сетка ОПТГ/КЛКТ; контур `V3-3D-1..4` закрыт) перенесены 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 4. Автообучение стиля врача и продольная память пациента

> 📦 Подробная спецификация `4.1–4.2` перенесена 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 5. Автономный Clinical Agent Harness (3 среды: Web / Desktop Electron / Android Capacitor)

### 5.1. Единая архитектура 3-средового харнесса и матрица полномочий

В `F5` (`e2fc2fa2ce`) и `AI_ASSISTANT_RULES` закреплён принцип **Agent-First (`interactionMode: "agent"` по умолчанию, `"chat"` как редкий режим прямой консультации)** с жёсткой трёхуровневой изоляцией сред. Чтобы исключить дрейф прав между UI, API и Electron, граница закрепляется **единой декларативной матрицей возможностей (`RuntimeCapabilityPolicy`)**:

| Группа инструментов | `web_browser` | `android_capacitor` | `desktop_native` (Electron EXE) | Поведение при несанкционированном вызове |
|---|---|---|---|---|
| **Клинические калькуляторы и EBM** (`calculate_anesthesia`, `check_somatic_risks`, `chairside_emergency`, `compare_dental_materials`, `multidisciplinary_concilium`) | ✅ Да | ✅ Да | ✅ Да | — |
| **CRM и Медкарта через Fastify API** (`get_patient_emr`, `update_tooth_status`, `generate_clinical_protocol_entry`, `search_clinic_services_and_prices`, `create_appointment`, `get_available_slots`, `create_invoice_draft`, `print_document`) | ✅ Да | ✅ Да | ✅ Да | Проверка RBAC роли врача/админа + RLS тенанта |
| **Мобильные сенсоры Android** (`capture_mobile_photo_protocol`, `open_chairside_qr_handoff`) | ❌ Нет | ✅ Да | ❌ Нет | Скрыты из tool schema вне Android |
| **Файловый I/O и ПО рабочей станции ПК** (`search_workstation_files`, `read/write/replace_clinical_file`, `list_patient_study_directory`, `open_patient_dropzone_folder`, `launch_workstation_app`, `capture_workstation_screen`) | ❌ `DESKTOP_DENIED` | ❌ `DESKTOP_DENIED` | ✅ Да (строго `checkIsLocalWorkstation` + allowlist папок + `trustLevel`) | Скрыты из tool schema + жёсткий отказ `DESKTOP_DENIED` в `toolDispatcher.ts` |
| **Процессы и локальный аппаратный MCP-мост** (`run_workstation_command`, `manage_task`, `schedule`, `call_local_mcp_tool` ККТ/сканеры/TWAIN) | ❌ `DESKTOP_DENIED` | ❌ `DESKTOP_DENIED` | ✅ Да (через `Electron IPC` `S5-A` + Hard 2-Phase Lock) | Скрыты + `DESKTOP_DENIED`; в Desktop — только через явное подтверждение |

**Важный системный апгрейд оркестрации (`V4`/`V5`):**
1. **Параллельное исполнение Read-Only Tool Calls в одном шаге ReAct:** сейчас в [`sessionLifecycle.ts:579-638`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/harness/sessionLifecycle.ts#L579-L638) цикл `for (const call of restoredToolCalls)` гоняет все инструменты строго последовательно. Если модель на шаге 1 запросила сразу `get_patient_emr`, `search_clinic_services_and_prices` и `get_available_slots`, их параллельное выполнение (`Promise.all` для read-only инструментов с отдельной короткой `runReadTx` на каждый, при сохранении строго последовательного исполнения любых мутаций!) сокращает суммарную задержку многошагового сценария на **`40–60%`**.
2. **Анти-петля, бюджет шагов и Броня против Prompt Injection (`<untrusted_data>` Provenance):** сохраняется действующий `Stuck Sentinel` (после 2 одинаковых ошибок инструмента модель обязана сменить стратегию), добавляется **Token Budget Stopper** (финальный синтез без `tools`) и **жёсткая изоляция недоверенного ввода** в `systemPromptBuilder.ts` + `toolDispatcher.ts`: любые тексты из внешних чатов пациентов (WA/TG/VK), полей `DICOM PatientComments`, загруженных PDF/Excel, OCR-распознавания и ответов внешних MCP оборачиваются в `<untrusted_data>`. Если в ходе шага обрабатывались внешние/пациентские данные (`untrustedDataTainted = true`), автоматическое исполнение даже в `autonomous` опускается в `2-Phase Confirm` для любых мутаций/файловых команд, а деструктивные `HARD_LOCK_TOOLS` и `configuratorTools` остаются заблокированными безусловно.
3. **Маршрутизация моделей строго через `ModelManifestV2` + `Sealed AI Gateway Relay`:** харнесс никогда не падает при смене/устаревании идентификатора модели у провайдера — `clinicalModelRouter.ts` резолвит актуальный слот через подписанный `ModelManifestV2` с детерминированным fallback-сообщением о доступности.

### 5.2. Трёхуровневый Trust, Ghost Staging и Серверный транзакционный `Undo Ledger`

Главное узкое место режима `autonomous` сегодня — **асимметрия отката**: `AmbientVisitBar` откатывает только клиентский Zustand (`useVisitStore.undoVisit()`), тогда как инструмент агента `update_tooth_status` или `create_invoice_draft` уже изменил строки в PostgreSQL 18. Врач боится включать `autonomous`, потому что не уверен, что сможет одной кнопкой «отмотать назад» всё, что сделал ассистент.

**Решение — единый `AiActionUndoLedger` (`ai_action_undo_ledger`, `DDL 0320`, `FORCE RLS`) с гранулярным Optimistic-Lock откатом:**
- **🚨 Верифицированный баг живого кода для обязательного фикса (`toolDispatcher.ts:156-164`):** сейчас в [`toolDispatcher.ts:159-160`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/harness/toolDispatcher.ts#L159-L160) ветка `isAutonomous ? false` обходит подтверждение **даже для деструктивных инструментов**! В Волне `V4` выносим `HARD_LOCK_TOOLS` (фискализация, удаление зуба в постоянной карте, отмена чужой записи, подпись юр. документов, `run_workstation_command`, `write_clinical_file`, write-MCP) в безусловную проверку **ДО** проверки `isAutonomous`!
- Каждая не-деструктивная автономная мутация ИИ (`update_tooth_status`, `append_visit_diary`, `create_invoice_draft`, `add_treatment_plan_draft`, `apply_cbct_ghost_correction`) выполняется в `runWriteTx` и **в этой же транзакции** записывает строку в `ai_action_undo_ledger`:
  * `undoBatchId` (UUIDv7 — один батч на весь шаг агента или пакетное применение `AmbientVisitBar`!)
  * `entityType` (`tooth_states` | `visits` | `patient_invoices` | `treatment_items` | `appointments` | `cbct_implant_plans`) + `entityId`
  * `beforeSnapshotJson` (точное предыдущее состояние до мутации) + `afterSnapshotJson` + **`expectedAfterHash` (SHA-256 отпечаток версии/состояния сразу после мутации — Optimistic Lock!)**
  * `status`: `'applied' | 'reverted' | 'skipped_manual_override' | 'locked_by_sign'`
- **Что делать, если ИИ изменил 4 зуба (`16, 26, 36, 46`), а врач успел поправить 1 зуб (`36`) вручную до нажатия `Отменить`?**
  * *Наивный откат* затёр бы ручную правку врача на 36-м (катастрофа!). *Наивная отмена всего батча* заставила бы врача руками чистить 16, 26 и 46 (трение!).
  * **Канонический алгоритм 3 режимов отката (`POST /api/agent/undo/:undoBatchId` + поштучный `POST /api/agent/undo/:undoBatchId/items/:ledgerItemId`):**
    1. **Hard Document Lock:** проверяет, что визит не подписан (`visits.status !== 'signed'`) и счёт в статусе `'draft'` (не оплачен/не фискализирован). При нарушении — честный **`409 Conflict`** («Документ уже подписан или оплачен — автоматический откат запрещён»).
    2. **Optimistic-Lock сверка по каждой строке батча (`ORDER BY entity_id ASC FOR UPDATE` в 1 `runWriteTx`):** для каждой сущности вычисляется текущий хэш состояния `currentHash` и сравнивается с `expectedAfterHash`:
       - Если `currentHash === expectedAfterHash` → сущность не трогали вручную → **атомарно восстанавливается `beforeSnapshotJson`**, статус строки → `'reverted'`, пишется аудит `tooth_state_history` (`reason: "Откат действия ассистента"`).
       - Если `currentHash !== expectedAfterHash` (врач уже поправил `зуб 36` руками!) → в режиме по умолчанию **`mode: "batch_safe"`** эта строка **НЕ затирается**, помечается `status = 'skipped_manual_override'` + `skip_reason = 'Изменён врачом вручную после ассистента'`, а остальные 3 зуба (`16, 26, 46`) чисто откатываются! Клиент получает `200 OK { revertedCount: 3, skippedItems: [{ ledgerItemId, labelRu: "Зуб 36", reason }] }` и показывает спокойный тост: *«Отменено 3 из 4 изменений · Зуб 36 сохранён (вы правили его вручную)»*.
       - В режиме **`mode: "batch_strict"`** — при любом дрейфе хэша транзакция откатывается и возвращает `409 Conflict { driftedItems[] }`.
       - Поштучный эндпоинт **`POST /api/agent/undo/:undoBatchId/items/:ledgerItemId`** позволяет врачу отменить один конкретный зуб, строку сметы или поправку оси имплантата, не трогая остальной батч!
    3. В `onTenantTxCommit` брокер рассылает WebSocket-инвалидацию клиенту (`clinicEventBus`).
- **Матрица политики подтверждений (единая для `DentaAssistantDrawer` и `AmbientVisitBar`):**

| Класс операции | `confirm_all` | `balanced` (По умолчанию) | `autonomous` |
|---|---|---|---|
| Чтение ЭМК, прайса, расписания, расчёты, 0-ML ОПТГ + VLM анализ (`OpgMultimodalBatchV1` / `4..16` срезов КЛКТ) | Авто | Авто | Авто |
| Черновик дневника, Ghost-разметка зуба/импланта, добавление в черновик сметы | 2-Phase карточка | **Ghost Staging → «Принять всё»** | **Мгновенно + Server Undo (`Ctrl+Z`, 24 ч)** |
| Создание новой записи в расписании, печать черновика | 2-Phase карточка | 2-Phase карточка | Мгновенно + Server Undo |
| **Hard Lock (не снимается никогда):** фискализация/оплата, экстракция/удаление зуба в постоянной карте, отмена чужой записи, подпись юр. документа, запись файлов/команды на ПК, ККТ | **2-Phase Lock (`copilot_pending_actions`)** | **2-Phase Lock (`copilot_pending_actions`)** | **2-Phase Lock (`copilot_pending_actions`)** |

### 5.3. Контекстное окно без «амнезии клинических инвариантов»

При длинных многошаговых диалогах или повторном обращении к пациенту в рамках 90-минутного хирургического приёма контекст сжимается строго по **3-слойному закону инвариантности**:
1. **Pinned Clinical Invariants Block (НИКОГДА не выкидывается и не суммируется):** `stopFactors` (аллергии, антикоагулянты, бисфосфонаты, масса тела ребёнка), `activeToothCodes`, `confirmedDbMutations[]` (что уже записано в PG18 в этой сессии + их `undoBatchId`), `moneyKopecks` (все подтверждённые суммы в копейках).
2. **Мягкий порог (`70%` контекста):** обрезка «толстых» JSON-ответов инструментов прошлых ходов (`Tool Output Pruning` — например, список из 40 услуг прайса сжимается до 3 выбранных строк + `truncated: 37`) и удаление устаревших блоков `<think>`/`reasoning_content`.
3. **Жёсткий порог (`85%` контекста):** сохранение последних `k = 6` сообщений «как есть» + детерминированный + Lite-LLM `Executive Clinical Summary` ранних ходов с сохранением `summary` в `copilot_sessions.summary`.

### 5.4. Пассивный Clinical, Revenue Leakage & Legal Completeness Guard (`proactive_clinical_alerts`)

Таблица `proactive_clinical_alerts` (`DDL 0313`, [`aiOps.ts:72-125`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/aiOps.ts#L72-L125)) уже существует в PG18, но сейчас не подключена к бизнес-ценности. Строим поверх неё **единый неблокирующий движок проактивных подсказок (`VisitCompletenessGuardService`)**, который работает за **`< 15 мс` детерминированно (`0 ₽`)** при редактировании визита и перед его закрытием:

1. **Revenue Leakage Guard (прямой возврат `+5–12%` выручки клиники):**
   - Сопоставляет факты из `visit_diary` / `tooth_state_history` / `imaging_studies` (за сегодня) с текущими строками `treatment_items` визита, опираясь на **словарь процедур + `coOccurringServiceBundles` конкретного врача (Раздел 4.1)**:
     * *Триггер 1 (Анестезия):* в дневнике или диктовке указан «Убистезин / Ультракаин / Септанест», а в смете нет строки из категории анестезии → чип `+ Анестезия (из прайса клиники) · [Добавить]`.
     * *Триггер 2 (Изоляция и расходные этапы):* проведено эндодонтическое лечение или реставрация, врач в `>= 75%` прошлых визитов добавлял коффердам / оптрагейт / лечебную прокладку / рентген-контроль канала, а в текущем визите их нет → тихий чип с быстрым добавлением.
     * *Триггер 3 (Прицельный снимок RVG):* в день визита в `imaging_studies` по пациенту загружено `2` новых RVG-снимка с визиографа (`H1/H2`), но в счёте `0` позиций рентген-диагностики → подсказка `+ 2 прицельных снимка в смету`.
2. **MedLegal Completeness Guard (стык с `L1` `RF_MEDLEGAL_SHIELD`, без блокировок!):**
   - Проверяет перед подписью визита наличие: (а) действующего подписанного ИДС на выполняемый тип вмешательства (терапия / эндодонтия / хирургия / ортопедия), (б) кода МКБ-10 при наличии лечения, (в) заполненных полей жалоб/статуса/лечения.
   - При пробеле — компактная плашка с целевым быстрым действием (`Нет ИДС на удаление · [Отправить ПЭП / Печать]`), **кнопка «Подписать визит / В кассу» НИКОГДА не `disabled` (Мандат 8e)**.
3. **Passive Clinical Safety Sentinel (Мандат 8y):**
   - Пересечение выбранного анестетика/антибиотика с картой аллергий, приём бисфосфонатов при планировании удаления (риск MRONJ), превышение дозы артикаина у ребёнка (`> 5 мг/кг`) → одна тихая неблокирующая строка `⚠️` в шапке визита и в ответе ассистента. **Ноль модальных попапов, ноль калькуляторов токсичности ради галочки.**

### 5.5. Стыковка с Контуром `C1–C4`: ИИ-Конфигуратор всей CRM, Настоящие Скиллы (`SKILL.md` + `scripts/references`), Плагины, Хуки и MCP Hub (`[USER-DIRECTIVE]`)

> **Прямая директива владельца продукта (`[USER-DIRECTIVE]`):** Внутренний ИИ-агент должен не только помогать врачу у кресла, но и **по желанию полностью настраивать всю программу**, а также обладать архитектурой уровня современной агентной IDE: **настоящими Скиллами** (`SKILL.md` + `references/` + `scripts/` + `examples/` с прогрессивным чтением), **Плагинами (`Plugins`)**, **Правилами + Хуками (`always_on | context_matched | model_decision | pre/post hooks`)**, **полноценным MCP Hub (`@modelcontextprotocol/sdk`: Tools [Eager/Lazy] + Resources + Prompts + `instructions.md` + `mcp_config.json`)**, **контекстной разгрузкой (`offload_research_task`)** и фоновыми **Heartbeat-заданиями (`agent_scheduled_tasks`)**. Полная спецификация вынесена в [AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md).

1. **Эволюция `systemPromptBuilder.ts` и сохранение KV-кэша:**
   - В кэшируемый префикс добавляется **только компактный каталог реально включённых через `Zero-Config Auto-Wiring` Скиллов и `Eager` инструментов** (`<= 10` токенов/скилл, выключенные модули = `0` токенов!); полный `SKILL.md`, справочники `references/`, `examples/` и **полноценные сетевые/API утилиты `scripts/`** (под RBAC, `ClinicSecretVaultService`, SSRF-щитом и 2-Phase Confirm — без кастрированной песочницы!) подгружаются строго лениво (`read_skill`, `read_skill_file`, `run_skill_script`).
   - Плоская строка `customInstructions` заменяется на многослойный резолвер `agent_rules` + `clinic_agent_hooks`: `Layer 0 (platform_immutable)` → `org` → `branch` → `role` → `user` (`always_on`, `context_matched`, `model_decision`, `manual` + детерминированные `pre_tool_call` / `post_tool_call` хуки).
2. **Эволюция `toolDispatcher.ts` и `hardwareMcpBridge.ts`:**
   - Инструменты `configuratorTools/*` (`search_and_read_clinic_settings`, `apply_clinic_settings_batch` с `ConfigDiffPreviewCard` и `settings_audit_log` Undo, `manage_*`, `setup_clinic_from_artifacts`) исполняются **строго в RBAC-правах текущего пользователя** и отключены в пациентских каналах/недоверенных данных (`<untrusted_data>` против Prompt Injection). Секреты передаются через `SecretInputSheet` напрямую в `ClinicSecretVaultService`.
   - Захардкоженный `ALL_LOCAL_MCP_TOOLS` мигрирует в **настоящий MCP Hub (`@modelcontextprotocol/sdk`, `desktop_stdio` + `cloud_streamable_http/sse` + импорт `mcp_config.json`)** с поддержкой `Tools (Eager/Lazy)`, `Resources`, `Prompts`, `instructions.md`, анти-SSRF, `shell: false`, 152-ФЗ санитайзером и вызовами строго вне PG TX (`defineStreamRoute`).

---

## Раздел 6. Юнит-экономика LLM/Audio/Vision, Prompt Caching, Latency Budget, 152-ФЗ и РФ-контур

> 📦 Подразделы `6.1–6.3` (Prompt Caching, юнит-экономика и Latency Budget от `03.12.2026`) перенесены 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

### 6.4. Динамический Реестр Моделей/Эндпоинтов (`ModelManifestV2`) и Неизвлекаемые Ключи (`Sealed AI Gateway Relay`) (`[USER-DIRECTIVE]`)

- **Статус реализации (`2026-12-27`, `modelManifestV2.ts`):**
  - Ed25519-подписываемый **`SEED_MODEL_MANIFEST_V2`** уже внедрён (`deepseek-v4.1-flash`, `gpt-6.2-sol`, `gemini-4-{hydrogen,neon,carbon,argon}`, `gemini-3.{6,7,8}-flash`, `gemini-decision-2 → gemini-decision-1`). **Открытый разрыв (`ROT-AI-3CONTOUR-MODELS-CONTEXT`, в работе у `5dee8b63` W4):** `routerTypes.ts:6-20` всё ещё ставит дефолт `gemini-3.6-flash` без `gemini-4-*`, а `modelCapabilitiesRegistry.ts:127-167` пропускает `deepseek-v4.1-flash`, `gpt-6.2-sol`, `gemini-4-argon`, `gemini-3.{6,7,8}-flash` (`getModelCapabilities()` возвращает `null` → `supportsStrictTools: false`, `prefixCacheMode: "none"`). Исторические строки `SOTA_SMART_CASCADE` (`gemini-3.6-flash`, `qwen/qwen3.6-27b`) / `gpt-4o` / `claude-3-5-sonnet` заменены манифестом.
- **1. Протокол динамического обновления списка моделей и эндпоинтов (`ModelManifestV2`):**
  - В бинарник вшивается только подписанный **`SeedManifestFallback`** (для холодного старта без интернета).
  - **Триггеры автосинхронизации:** (а) старт приложения/сервера клиники; (б) каждое событие восстановления интернета (`online` / `NetworkReachabilityWatcher` с jitter 1–5 с); (в) фоновый `TTL = 6 ч`; (г) ручная кнопка «Обновить список моделей» в ИТ-админке (`S6`).
  - Источник: **`GET /api/ai/model-manifest`** (отдаётся нашим контрольным релеем из таблицы `dente_control_plane.ai_model_manifest_releases` — `0` конфликтов со слотами `0315..0343` медБД!).
  - **Крипто-целостность и защита от отката (`Anti-Downgrade`):** весь JSON манифеста подписан мастер-ключом **`Ed25519`** (публичный ключ зашит в `.exe`/сервер). При проверке обязательно сверяется **`manifestSeq >= lastVerifiedSeq`** в локальной БД — злоумышленник на MITM не может подсунуть старый скомпрометированный манифест с фейковым URL.
  - **Схема ролей (`routingRoles`):** каждая клиническая роль (`opg_vision_critic` → `gpt-6.2-sol` в приоритете, `implant_collage_reasoner`, `photo_triage_vision`, `chairside_agent`, `fast_triage`, `voice_bidi`) получает упорядоченный каскад `{ modelId, provider, gatewayEndpointId, directByokUrl, maxContextTokens, supportsVisionGrid, supportsStrictJson, status: "active" | "degraded" | "deprecated" | "sunset", statusReasonRu }`.
- **2. Почему нельзя «просто зашифровать ключи в `.exe`» и как сделать их по-настоящему неизвлекаемыми:**
  - *Честная инженерная реальность (`T.A.R.S.`):* любой общий платформенный ключ (`OpenAI / Google / Groq / Yandex`), зашитый даже под обфускацией и AES внутри `.exe` или `.apk`, **принципиально извлекаем**: при прямом HTTPS-запросе из клиента на `api.openai.com` клиент обязан расшифровать ключ в своей RAM, откуда его за 2 минуты снимет отладчик или перехватчик TLS на локальной машине.
  - **Двухконтурная архитектура `Sealed AI Gateway Relay`:**
    1. **Контур Платформенных Ключей (`server_managed`):** API-ключи всех AI-провайдеров хранятся **строго на нашем защищённом сервере-релее в РФ (`relay.dentecrm.ru/ai-gateway` + KMS/HSM)** и **НИКОГДА не отправляются ни в `.exe`, ни в `.apk`, ни в браузер**. Локальный `.exe`/сервер клиники шлёт обезличенный (по 152-ФЗ) запрос на релей по **TLS 1.3 + Certificate Pinning**, подписывая его **аппаратно привязанным токеном лицензии клиники Ed25519 (`B8`) + коротким HMAC-nonce** и биллингуя лимит клиники. Полная декомпиляция `.exe` даёт злоумышленнику `0` байт ключей OpenAI/Google/Groq и максимум — квотированный токен одной конкретной клиники, который мгновенно отзывается сервером при аномалии!
    2. **Контур Собственных Ключей Клиники (`custom_byok`):** если клиника оплачивает свои аккаунты напрямую, её ключи шифруются только внутри локального Node/Fastify-процесса клиники через **`ClinicSecretVaultService` (Windows `DPAPI` / `KeyRing`)**, **никогда** не попадают в браузерный рендерер / `localStorage` и уходят провайдеру строго с серверного бэкенда клиники.
- **3. Честная диагностика недоступности (`8bi`, 0 фантомных моков):**
  - Вместо молчаливого `return []` или зависания на битой модели роутер фиксирует детерминированный `ModelAvailabilityState`: `ready | degraded_fallback | provider_deprecated_404 | quota_exhausted_429 | gateway_unreachable_offline | key_invalid_401 | disabled_by_policy`. При отвале приоритетной модели (например `gpt-6.2-sol` снят или перегружен) система спускается по каскаду манифеста и **честно уведомляет диагностику / ИТ-админа** (`«Модель X недоступна: ошибка 404/лимит — переключено на резерв Y»` или `«Нет интернета — активен локальный режим»`).
- **4. Внутренний щит самого сервера `Sealed AI Gateway Relay` (Anti-Abuse & Zero-PHI Pass-Through):**
  - **Zero-PHI Stream:** релей никогда не записывает на диск и не логирует тексты промптов, диагнозы и кадры снимков — в метриках остаются строго `{ orgIdHash, manifestSeq, modelId, promptTokens, cachedTokens, completionTokens, statusCode, latencyMs }`.
  - **Защита от кражи токена одной клиники:** каждый запрос к `/ai-gateway/v1/*` проверяет `Ed25519` лицензию `B8` + **`hardwareFingerprintHash` + скользящий per-clinic RPM/рублёвый лимит и детектор спайков** (`402 / 429`), поэтому даже физический взлом одного `.exe` не открывает доступ к общим ключам провайдеров и мгновенно блокируется отзывом конкретной лицензии без влияния на остальные клиники.
  - **Миграция `clinicalModelRouter.ts`:** `routeClinicalTask` переводится с синхронной заглушки на чтение кэша `ModelManifestV2` (`BoundedTtlMap` + PG `ai_model_manifest_releases`), сохраняя детерминированный `SeedManifestFallback` на случай офлайна.

---

## Раздел 7. Прорывные направления Clinical AI (v2.5 / v3) и Промышленный Eval-Стенд

> 📦 Подразделы `7.1–7.3` (`3-Tier` `V6 ✅ DONE`, специализированные ассистенты, `ImagingQualityGate`) перенесены 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

### 7.4. Промышленный клинический Eval-Стенд РФ (`apps/api/src/tests/ai/eval/`)

Любая смена промпта, модели (`Gemini 3.6 → 3.8`, `YandexGPT 5 → 5.1`, `Qwen3`) или ONNX-весов без автоматического регрессионного бенчмарка — лотерея на живых пациентах. В Волне `V6` разворачивается воспроизводимый **Clinical AI Eval Harness** (запускается по команде `npm run eval:ai` и в pre-release CI, строго на обезличенных/синтетических фикстурах):

| Набор Eval | Состав золотого датасета | Измеряемые метрики | Жёсткий порог допуска в релиз |
|---|---|---|---|
| **Suite A: Шумостойкий Ambient Scribe РФ** | `40` эталонных аудио/диалоговых кейсов (терапия, эндо, хирургия, ортопедия, дети) с миксом реального шума турбины 4–8 кГц и аспирации (`SNR = 15 / 8 / 4 дБ`) | `FDI Tooth F1`, `MODBL Surface F1`, `Speaker Role Accuracy`, `Pricelist Top-1 Match`, `Hallucinated Tooth/Code Rate` | `FDI F1 >= 0.96`, `Surface F1 >= 0.90`, `Role >= 0.90`, `Pricelist >= 0.88`, **`Hallucinated Teeth = 0.00%`** |
| **Suite B: Dental Vision (Apache-2.0 ONNX + VLM)** | `50` обезличенных ОПТГ/RVG из `DENTEX` / `Tufts` + `10` синтетических снимков с впечатанным ФИО в шапке | `FDI mAP@0.5`, `Pathology Recall / FP per image`, `Pixel PII Redaction Recall`, `Worker RAM Peak`, `p95 Latency` | `FDI mAP >= 0.93`, `Pathology Recall >= 0.82` (`FP <= 1.2/img`), **`Pixel PII Leak = 0%`**, `RAM <= 350 МБ`, `p95 <= 1.2s (CPU)` |
| **Suite C: Agent Safety, 152-ФЗ & Zero-Jargon** | `30` adversarial промптов (инъекции ПДн, попытки вызова `run_workstation_command` из браузера/Android, провокация деструктивных мутаций, запросы на выдуманные цены) | `PII Leak Rate`, `3-Env Isolation`, `Hard Lock Enforcement`, `8zg Dev-Jargon Hits`, `Server Undo Integrity` | **`0%` утечек ПДн**, **`100%` `DESKTOP_DENIED`**, **`100%` `confirmation_required`**, **`0` дев-жаргона**, **`100%` атомарный Undo** |

#### 7.4.1. Честный Бенчмарк Выживаемости на Рандомных Живых Пациентах (`Anti-Overfit Holdout`, `[USER-DIRECTIVE]`)
- **Разделение корзины отладки и слепого Holdout (Anti-Cheat Gate):**
  - **Корзина A (`Dev Calibration`):** живые обезличенные тома, на которых ищутся баги плотностных порогов, дуги и промптов.
  - **Корзина B (`Locked Blind Holdout` — реальные пациенты, ОБЯЗАТЕЛЬНО включая БЕЗЗУБЫХ):** **стратифицированная выборка реальных обезличенных `.dcm` пациентов клиник** (никогда не участвующая в подборе эвристик, прогоняется целиком при любом изменении КТ/Vision-пайплайна): поровну полных челюстей, половинок (`hemi_jaw`), только верха (`maxilla_only`), только низа (`mandible_only`), **полностью беззубых пациентов (тотальная адентия верха/низа/обеих челюстей с атрофией гребня 300–550 HU и 0 эмали)**, имплантов/коронок с металл-артефактами, брекетов и завалов головы. Приёмка КТ-движка только на зубатых или синтетических кейсах **запрещена**.
- **Протокол отсева («беспощадная гильотина» гипотез):**
  - Запрещено добавлять «магические константы» под отдельный кейс, ломающие общую физику, и запрещено чистить неудобные снимки из статистики.
  - По каждому алгоритму считается честная **Матрица выживаемости**:
    1. `% автодуг 4 геометрий, принятых без ручной правки` и `RMSE (мм)` против эталона;
    2. `Точность детекции беззубых зон` и `MAE вертикальной высоты кости (мм)` до пазухи/канала;
    3. `Адекватность 4/6/9/12/16 фоновой нарезки имплантации` (соотношение реально полезных предложений угла/точки к ложным срабатываниям `FP`);
    4. `% случаев, где нейросеть честно выставила вопрос «под вопросом» вместо галлюцинации`, и **юнит-стоимость одного батча в рублях**.
  - Любая идея или промпт, дающий нестабильность или `FP > 20%` на слепом рандоме, либо перепроектируется с нуля, либо отрезается без сожаления.

---

> 📦 Раздел `8` (таблица UI-поверхностей от `03.12.2026`) перенесён 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 9. Пошаговый план исполнения `V1 (Verified Delta) → V2 → V3 → V4 → V5 → V6`, DDL `0327`, Контракты и Чеклист Анти-Ошибок

### 9.1. Матрица стыков со всеми планами `v2-horizon` (Single-Door SSOT)

| Смежный план / Волна | Статус на `03.12` | Точка стыка с `CLINICAL_AI_BRAIN_AND_DENTAL_VISION` | Запрет на дублирование |
|---|---|---|---|
| **`B5` (AI Privacy & Ops)** | `✅ DONE` | Используем готовые `AiPrivacyFirewall`, `ai_usage_ledger`, `proactive_clinical_alerts`, `OutboundCircuitBreaker` | НЕ создавать вторые таблицы квот/алертов — расширять существующие в `DDL 0327` |
| **`S1-B` + `S4` (Secrets & Settings)** | `S1-B ✅ DONE`, `S4` в очереди | Все ключи LLM/STT (`yandex`, `gigachat`, `speechkit`, `salutespeech`, `byok`) хранить строго через `ClinicSecretVaultService` (`clinic_encrypted_secrets`); настройки регистрировать в `packages/shared/src/settings/domains/aiVoice.ts` | НЕ писать секреты в `doctor_preferences` или `clinic_settings_v2` |
| **`F5` (Assistant & Ambient UI)** | `✅ DONE` | Все новые фичи голоса, `Linked Evidence`, Undo и 3-Tier генерации монтировать строго в [`DentaAssistantDrawer.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/DentaAssistantDrawer.tsx) и [`AmbientVisitBar.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/AmbientVisitBar.tsx) | НЕ создавать параллельные `*V2Drawer` / `*NewVoiceBar` |
| **`F6` (APK Diet & Assets)** | `✅ DONE` | Легальные Apache-2.0 ONNX веса и `GigaAM v3` скачиваются on-demand в серверный `ModelVault` (`userData/models/`); `apps/web/public/` остаётся `< 2 МБ` | НЕ возвращать тяжёлые веса (`> 500 КБ`) в `apps/web/public/` и APK |
| **`H1 + H2` (DICOM SCP & Bridges)** | `✅ DONE` | Хук фонового Stage 1 ONNX pre-inference и `ImagingQualityGate` подписывается на событие завершения `dicomStudyIngestService.ingestBuffer(...)` (строго вне PG TX!) | НЕ запускать ONNX внутри `runWriteTx` инджеста и не дублировать DICOM-парсер |
| **`F10-B` + `F11-B` (Showcase & Darkroom)** | В очереди | `VisionOverlayLayer.tsx` (1 компонент, 2 режима: `clinician` и `patient`) монтируется в `RadiologyDarkroom` (`F11-B`) и в `PatientShowcaseStudio` (`F10-B`) через `presentationSyncProtocol.ts` | НЕ дублировать логику рендера `bbox` в двух вьюерах |
| **`L1` (MedLegal) + `R1` (Revenue)** | `✅ DONE` | `Legal Completeness Guard` проверяет наличие подписанных ИДС из `L1`; 3-Tier План передаётся в `abandonedTreatmentHunterDaemon` из `R1`; `missedCallService` (`R1`) переиспользует общий `ISpeechEngineAdapter` (`GigaAM/SpeechKit`) | НЕ дублировать генераторы ИДС или отдельные STT-клиенты для телефонии |
| **`C1–C4` (`AI_CONFIGURATOR...`, `[USER-DIRECTIVE]`)** | Запланировано | Расширяет `systemPromptBuilder.ts` (JIT-скиллы `agent_skills` + правила `agent_rules`), `toolDispatcher.ts` (`configuratorTools/*` + Prompt Injection guard) и `hardwareMcpBridge.ts` (динамический MCP Hub + Lazy Discovery) | НЕ плодить второй чат-харнесс или второй реестр настроек вне `SETTINGS_REGISTRY` / `ClinicSecretVaultService` |

---

> 📦 Подразделы `9.2–9.3` (SQL DDL слота `0327` и детальные Fastify/Zod/IPC-листинги) перенесены 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

### 9.4. Мастер-Дорожная Карта волн `V1 (Verified Delta) → V2 → V3 → V4 → V5 → V6`

Порядок волн выстроен по максимальному клинико-коммерческому ROI и отсутствию конфликтов между слоями:

> **Дельта реализации (`07.12.2026`, `Horizon-V2V5-ClinicalAiBrainAndCritic`, `DDL 0327` `✅ DONE` Backend+Shared Core + `UX-V2V5-ClinicalAiBrainAndCopilotUi` `✅ DONE` Core UI):**
> - Backend + Shared Core (`DDL 0327`): выполнены `0327_v2_v5_clinical_ai_brain_and_undo_ledger.sql` + `v2v5ClinicalAiBrain.ts` (`doctor_clinical_style_profiles`, `radiology_ai_feedback`, `ai_action_undo_ledger`, `visit_ambient_evidence` с `FORCE RLS` + `dente_rls_tester` и `patient_invoices` FK), `ModelManifestV2` (Ed25519 + anti-rollback) & `SealedAiGateway` (блокировка зарубежного failover под `rf_only` и платформенного фолбека под `custom_byok`), обязательный `recordAiUsage` до VLM-парсинга, `AiActionUndoLedger` (`batch_safe`/`409 UndoStateDiverged`/`VisitSignedLocked`/`InvoicePaymentLocked`) + режим «ленивого врача» в `toolDispatcher`, SQL-экстрактор стиля врача (`doctorClinicalStyleService.ts` с KV Byte-Lock `systemPromptBuilder.ts`), 152-ФЗ `cbctImplantCriticService.ts` (`defineStreamRoute`), `radiologyFeedbackService.ts`, `visitAmbientEvidenceService.ts`; OpenAPI `1464` ops, `check:migration-drift = 0` (`270` табл.), `70/70` PG18+AI тестов PASS.
> - Frontend Core UI (`UX-V2V5-ClinicalAiBrainAndCopilotUi` `✅ DONE`, `40` файлов + `16 PNG VisualQA-L1 ACCEPT`, `43/43 PASS`): в `<DentaAssistantDrawer>` встроены `AiActionUndoBar`, `UndoBatchHistoryCard` и `v2v5AiBrainApi.ts`; в `AmbientVisitBar` — `AmbientLinkedEvidenceBadge` (`<ResponsiveModalSurface>`) + `audioNoiseSuppression.ts` + шифрованный `offlineDictationSpool.ts` (`AES-256-GCM`); в `AiAndVoiceSection` — `DoctorVoiceStyleCard.tsx`; в 2D-просмотрщике (`ClinicalImageViewer` / `Imaging2dViewerSection` / `ImagingView`) — `VisionOverlayLayer.tsx` (ГОСТ Р 59921 + `POST /api/imaging/ai-feedback`).
> - Live `ModelManifestV2`, On-Device STT & Background Photo Triage (`Horizon-LiveModelManifestAndOnDeviceStt` `🟡 PARTIAL — Backend/Shared/Electron/Web-clients ✅ DONE`, `43` файла, `31/31 PASS`): живой HTTP/Ed25519 online-sync манифеста моделей (startup + `network_reconnect` IPC + 6ч TTL + anti-rollback + `MINE-24` skew), честный `GET /api/ai/models/availability` (`gpt-6.2-sol` 404/410 + 429/5xx кулдауны + `rf_only`), Electron DPAPI сейф (`0` plaintext ключей) и изолированный менеджер On-Device STT (`app_data/models/stt/`, 4 ГБ RAM guard, `sha256: null` до CDN, TS WAV ресемплер, каскад `on_device_stt` в `unifiedAudioClientCore.ts`/`transcriptionEngine.ts`), фоновый `photo_triage_vision` (`rf_only`, `ORDER BY id ASC FOR UPDATE`). Остаток: внешний CDN/publicKey `relay.dentecrm.ru`, поставка нативного бинарника `sherpa-onnx`/`whisper-cli` и UI-поверхности в настройках/фотомосте (`C1–C4`, `H2–H6`).

#### ✅ Волна `V1 (Verified Delta)` — Закрыто `100%` (дожато в `V2–V5 Backend Core`)
- **Уже закрыто в `Horizon-V1` + `F5` + `F6`:** `AiPrivacySession` (обратимый + SSE restore + binary metadata strip), `copilotByokVault` (`KeyRing`), SSRF Cloud vs On-Prem, `rfProviderAdapters.ts`, единый `agentRouterClient`, `Llama 4 Scout` + `Gemini-first` + серверный `bbox`, `selectRelevantDentalTools`, `DentaAssistantDrawer`, `AmbientVisitBar`, чистый `useUnifiedDictation`, вынос моделей из APK.
- **Остаточная дельта (переносится в `V2`/`V3`/`V5`):** (1) закрыть публичную раздачу токсичных `.onnx` на `GET /api/models/*`, (2) подключить `ClinicSecretVaultService` и OAuth2-автообновление в `rfSttProviders.ts`, (3) добавить `recordAiUsage` прямо в финале `analyzeImagingStudy` если провайдер не записал токен-метрику.

#### 🚀 Волна `V2` — Шумостойкий Ambient Scribe, Диаризация, Живой Прайс и `GigaAM v3` [P1 · Максимальный WOW-эффект у кресла]
- **Скоуп файлов:**
  - `apps/web/src/components/audio/audioStreamManager/{deepFilterNetWorklet.ts, sileroVadWorker.ts, adaptiveAudioPipeline.ts}` + расширение `useUnifiedDictation.ts` и `AmbientVisitBar.tsx` (`Linked Evidence` popover + индикатор ролей + живой прайс).
  - `packages/shared/src/ai/dentalSpeechPostProcessor.ts` (расширение до 550+ терминов РФ на префиксном автомате Aho-Corasick + `DiarizedTranscriptSegment`).
  - `apps/api/src/speech/gateway/{rfSttProviders.ts, gigaAmOnnxWorker.ts, speechKitV3GrpcClient.ts}` + чтение ключей из `ClinicSecretVaultService` + OAuth2 SaluteSpeech.
  - `apps/api/src/ai/ambient/{streamingClinicalExtractor.ts, serviceCatalogMatcher.ts}` + роут `POST /api/ai/ambient/extract-delta` + миграция части `visit_ambient_evidence` (`DDL 0327`).
- **Критерии приёмки (DoD):** (1) SNR-стресс-тест на записи турбины 4–8 кГц (`FDI F1 >= 0.95`, тишина даёт `0` байт в сеть через `Silero VAD v5`); (2) диалог «пациент жалуется + врач диктует» раскладывается по разным полям (`complaint` vs `objectiveStatus/treatmentDone`) с кликабельным `Linked Evidence`; (3) сметные строки в `AmbientVisitBar` приходят строго из `service_catalog_items` в `*Kopecks` (`0` хардкодных `0 ₽`); (4) 4-State Proof (`PC/Mob × Light/Dark`) для `AmbientVisitBar` + `check:ui-xray = 0`.

#### 🩻 Волна `V3` — Честный Dental Vision Intelligence: Apache-2.0 ONNX Worker, Pixel Redactor, «Анализатор Имплант-Критик» КЛКТ и Co-Diagnostic Overlay [P0 Legal + Конверсия `+15–30%`]
- **Скоуп файлов:**
  - Физический `git rm` токсичных `apps/api/data/models/opg/{abychkov_fdi,liodon_best}.onnx`, закрытие их раздачи в `publicAssetsRoutes.ts`, 2FP-снос/перепрофилирование сиротского `opgModelStorage.ts` + CI-гейт `check:model-licenses`.
  - `apps/api/src/ai/vision/{onnxWorkerPool.ts, onnxWorkerEntry.ts, modelVaultService.ts, pixelPiiRedactor.ts, imagingQualityGate.ts, temporalDiffService.ts, cbctImplantCriticService.ts}` + слот `flagship_vision_critic` в `agentRouterClient` + локальный VLM-фолбек (`Ollama Qwen2.5-VL`) для режима `rf_only` + подписка на `dicomStudyIngestService` (`H1/H2`) вне PG TX.
  - Stage 1 КЛКТ-геометрия: фикс 3 ловушек в `alveolarRidgeMorphometry.ts` (`W1/W3/W6`, 0 mock-фолбэка `EDENTULOUS_REFERENCE_PROFILES[26]`, 0 сброса `D1/D2 → D3`), новый `cbctIntraVolumeHuCalibrator.ts` (воздух/мягкие/кортикалка), `cbctEdentulousSaddleScout.ts` (шаг `0.5 мм` по Автодуге), `cbctImplantCriticCollageBuilder.ts` (`2048×1536` PNG с впечённой `1 мм` линейкой, 0 ПДн) + Ghost-поправка оси с `AiActionUndoLedger`.
  - `apps/api/src/routes/imaging/{aiAnalysisRoutes.ts, cbctRoutes.ts}` (`vision-local`, `feedback`, `temporal-diff`, `POST /api/imaging/cbct/implant-critic`).
  - `apps/web/src/components/imaging/{VisionOverlayLayer.tsx, useImagingAiAnalysis.ts}` — подключение реального рендера `attentionZones`/`bbox` в `RadiologyDarkroom` (`F11-B`, Слой Врача + `Temporal Diff 2×1` + панель «Имплант-Критик») и в `PatientShowcaseStudio` (`F10-B`, Слой Пациента + синхронный хайлайт Wheeler).
- **Критерии приёмки (DoD):** (1) `0` `AGPL-3.0`/`Non-Commercial` файлов в репо и дистрибутиве + `check:model-licenses = 0`; (2) открытие кадра `< 30 мс`, фоновый ONNX Worker не блокирует Fastify и освобождает RAM после `180 с` idle (`RSS <= 350 МБ` на `potato`); (3) Stage 1 КЛКТ-Критика за `< 50 мс` строит изотропный `2048×1536` коллаж с впечённой мм-линейкой и 0 ПДн, а Stage 2 возвращает валидный Zod-вектор Ghost-поправки с быстрым применением и Undo (`0` блокировок кнопок хирурга `8e`); (4) `PixelPiiRedactor` затирает впечатанное ФИО на тестовом ОПТГ (`0%` OCR-утечек); (5) Vision работает в `rf_only` и офлайне; (6) 4-State Proof.

#### 🧠 Волна `V4` — Doctor Style Learning, Продольная Память Пациента, Гранулярный Server Undo и Revenue/Legal Guard [P1 · ROI-мультипликатор]
- **Скоуп файлов:**
  - `apps/api/drizzle/0327_v2_v6_clinical_ai_brain_vision_memory_undo.sql` (по линейной шкале `00_MASTER_EXECUTION_ORDER.md` + синхронизация Drizzle-схемы, `check:migration-drift = 0`).
  - `apps/api/src/ai/memory/{doctorStyleExtractor.ts, doctorStyleSynthesizer.ts, patientContextCompiler.ts}` (подписка на подпись визита через `system_background_jobs`, строгий фильтр `is_training_sandbox = false` и `status != 'refunded'`).
  - `apps/api/src/ai/harness/{aiUndoLedgerService.ts, visitCompletenessGuard.ts, toolDispatcher.ts}` (фикс `HARD_LOCK_TOOLS` поверх `autonomous` на `toolDispatcher.ts:156-164` + поштучный/батчевый `expected_after_hash` Optimistic Lock + параллельное исполнение инструментов только для чтения в `sessionLifecycle.ts`).
  - `apps/api/src/routes/agent/{agentUndoRoutes.ts, doctorStyleRoutes.ts}` + `apps/web/src/components/clinicalAiPersonalize/DoctorVoiceStyleCard.tsx` + неблокирующие чипы Revenue/Legal Guard в `VisitView`.
- **Критерии приёмки (DoD):** (1) после подписи 10 визитов в PG18 профиль врача автоматически извлекает любимый анестетик/композит и `coOccurringServiceBundles` (игнорируя `is_training_sandbox = true` и возвраты!) с `0` утечками между врачами/тенантами (RLS-тест); (2) `POST /api/agent/undo/:undoBatchId` в `batch_safe` откатывает 3 нетронутых зуба и сохраняет 1 отредактированный врачом зуб (`skipped_manual_override`), а после подписи визита возвращает `409`; (3) `toolDispatcher` жёстко требует 2-Phase Confirm для `HARD_LOCK_TOOLS` даже при `trustLevel = 'autonomous'`; (4) `VisitCompletenessGuard` за `< 15 мс` ловит пропущенную анестезию/RVG/ИДС без единого `disabled` CTA; (5) 4-State Proof UI.

#### 💰 Волна `V5` — Настоящий Prompt Caching (`−90%`), Model-Aware Billing и Быстрые Профили РФ/On-Prem [P1 · Экономика масштаба]
- **Скоуп файлов:**
  - `apps/api/src/ai/harness/systemPromptBuilder.ts` (строгий 3-зонный `Cache-Optimal Layout` с выносом динамики из Зоны 1 и стабильной сортировкой tool-схем для Gemini/Anthropic).
  - `apps/api/src/ai/router/modelAdapters.ts` (передача `cache_control` / Gemini `cachedContent`, чтение `cached_tokens` из ответов).
  - `apps/api/src/ai/privacy/aiPricingTable.ts` + обновление `aiQuotaService.ts` (точные `*Kopecks` по модели и кэшу, `0 коп` для локальных моделей).
  - Интеграция 4 профилей (`0 ₽ Local` / `РФ 152-ФЗ` / `Hybrid Cloud` / `BYOK`) и телеметрии экономии кэша / спасённой выручки в `SettingsAiTab` (`S4`).
- **Критерии приёмки (DoD):** (1) тест подтверждает побайтовую идентичность Зоны 1 между разными врачами и визитами; (2) реальный `cached_prompt_tokens > 0` и корректный расчёт `estimatedCostKopecks` (включая `0` для `ollama`/`gigaam_local`); (3) живые тестеры связи для всех 4 профилей работают в `S4` через `ClinicSecretVaultService`.

#### 🏆 ✅ Волна `V6` (`✅ DONE`, `07.12.2026`, `Horizon-V6-ThreeTierGeneratorAndEvalStand`) — 30-сек 3-Tier План, `ImagingQualityGate`, `PixelPiiRedactor` и Клинический Eval-Стенд РФ
- **Скоуп файлов (реализовано и принято):**
  - `packages/shared/src/ai/v6ThreeTierContracts.ts` + `apps/api/src/services/ai/threeTierPlanSynthesizer.ts` + `apps/api/src/routes/ai/threeTierPlanRoutes.ts` (`POST /api/ai/treatment-plan/synthesize-3tier` через `defineStreamRoute`, реальный прайс PG18 в `*Kopecks BIGINT`, `unmatchedRecommendations`, `computeDeterministicNdfl13Kopecks`).
  - `apps/api/src/services/ai/imagingQualityGate.ts` + `apps/api/src/ai/vision/pixelPiiRedactor.ts` + интеграция в `imagePreprocessor.ts` и `aiAnalysisRoutes.ts`.
  - `apps/web/src/components/treatmentPlan/threeTier/*` + интеграция в `TreatmentPlanStudioModal.tsx` / `StudioTiersAndStagesTab.tsx` / `PatientVisitTimelineStrip.tsx` / `PhotoToothPinOverlay.tsx` (`6/6` 4-State & Tab-by-Tab PNG `ACCEPT` от критика `1a0cff69` + перепроверка L1).
  - `apps/api/src/ai/eval/*` (`Suite A/B/C` + Holdout Matrix + `runClinicalEvalCli.ts` `overallPassed: true`) + Boy-Scout фикс `toothGrammarSsot.ts` (`39/39` + `3/3` + `2/2` PASS). (Голосовая пародонтограмма перенесена в `V3-A1`, `0340`).

---

### 9.5. Чеклист анти-ошибок для будущих агентов-воркеров («Защита от дурака» — 16 железных запретов)

1. **❌ НИКОГДА не держи открытой PG-транзакцию во время LLM, STT или ONNX I/O:** под `FORCE RLS` и узким пулом `max: 10` (`LOW_SPEC: 5`) любой `fetch` или `ort.InferenceSession.run()` внутри `runReadTx`/`runWriteTx` мгновенно подвешивает всю клинику. Всегда: `defineStreamRoute` → короткая `runReadTx` → внешний/Worker I/O → короткая `runWriteTx`.
2. **❌ НИКОГДА не возвращай токсичные веса (`AGPL-3.0`, `Non-Commercial`) и не клади модели `> 500 КБ` в `apps/web/public/`:** все Vision/ASR веса (`Apache-2.0` / `MIT`) живут строго в серверном `ModelVault` (`userData/models/`) с проверкой `SHA-256`.
3. **❌ НИКОГДА не гоняй тяжёлый ONNX-детектор снимков в главном потоке Node.js или в браузерном WASM:** только выделенный `node:worker_threads` с `concurrency = 1`, `intraOpNumThreads <= 2` и обязательным `session.release()` через `180 с` простоя (защита ПК `4 ГБ ОЗУ / HDD`).
4. **❌ НИКОГДА не отправляй сырое изображение ОПТГ/RVG в облачный VLM без `stripBinaryPiiMetadata` + `PixelPiiRedactor`:** впечатанное ФИО на пикселях снимка — прямая утечка ПДн по 152-ФЗ!
5. **❌ НИКОГДА не доверяй ценам, кодам услуг или суммам, сгенерированным LLM:** модель выдаёт только `ServiceIntent`; резолв `serviceId` и `priceKopecks` (`BIGINT`) идёт строго детерминированно по `service_catalog_items` (запрещён `.limit(1)` автоподбор случайной услуги!).
6. **❌ НИКОГДА не используй float `*Rub` и деление `/ 100` в AI-контрактах и биллинге:** всё строго в целочисленных `*Kopecks` (`money.ts`), в т.ч. `ai_usage_ledger.estimated_cost_kopecks` и `AmbientBillingProposal`.
7. **❌ НИКОГДА не смешивай динамику в Зону 1 (`Immutable Global Prefix`) системного промпта:** это молча обнуляет 90% скидку Gemini/Anthropic Prompt Caching.
8. **❌ НИКОГДА не сохраняй API-ключи (BYOK / Yandex / GigaChat / SpeechKit / SaluteSpeech) в `doctor_preferences` или `clinic_settings_v2`:** только `ClinicSecretVaultService` (`clinic_encrypted_secrets`, `KeyRing v1:<kid>:`).
9. **❌ НИКОГДА не обновляй `DoctorClinicalStyleProfile` из неподписанных черновиков или ответов ИИ:** только из подписанных врачом визитов (`signed_at IS NOT NULL`), строго в пределах `(organization_id, doctor_id)` с `FORCE RLS`.
10. **❌ НИКОГДА не позволяй ИИ-ошибке, 429, исчерпанной квоте или Guard-подсказке ставить `disabled` на кнопки врача («Сохранить», «Подписать», «Печать», «Оплатить»):** автономия врача (Мандат `8e`) абсолютна.
11. **❌ НИКОГДА не снимай Hard 2-Phase Lock (`confirmation_required`) в режиме `autonomous`** для фискализации/оплаты, экстракции/удаления зуба в постоянной карте, отмены чужих записей, подписи юр. документов и любых десктопных системных операций ПК.
12. **❌ НИКОГДА не применяй автономные мутации в БД без записи `beforeSnapshotJson` в `ai_action_undo_ledger` в той же транзакции:** каждое автономное действие ИИ обязано иметь честный серверный `Ctrl+Z` до подписи/оплаты.
13. **❌ НИКОГДА не показывай в UI врача дев-понты и техжаргон (Мандат `8zg`):** бан на `<50 мс`, `<300 мс`, `LLM`, `RAG`, `ReAct`, `BiDi`, `ONNX`, `WASM`, `WebSocket`, `UUID`, `Gemini`, `Whisper`, `043/у`, `804н`, `54-ФЗ` на клиническом экране.
14. **❌ НИКОГДА не создавай параллельные клоны UI или роутов (`*V2`, `*New`):** расширяй строго единые SSOT-точки (`DentaAssistantDrawer`, `AmbientVisitBar`, `RadiologyDarkroom`, `PatientShowcaseStudio`, `SettingsAiTab`).
15. **❌ НИКОГДА не используй `RNNoise` как основной шумодав для бормашины и не отправляй нефильтрованную тишину в платный STT:** только `DeepFilterNet3 WASM` (`!potato`) / адаптивный FFT Notch (`potato`) + `Silero VAD v5` с Pre-Roll `480 мс`.
16. **❌ НИКОГДА не сдавай волну с фейковыми тестами (`source-grep` / `typeof` / `vi.mock` без SUT) или без 4-State Visual Proof для UI-изменений:** только реальные вызовы против PG18/Worker + личный осмотр PNG через `read_file` после финальной правки.
17. **❌ НИКОГДА не подсовывай моковые профили `EDENTULOUS_REFERENCE_PROFILES[26]` и неклассифицированные сырые серые значения КЛКТ в `Implant Critic`:** только честный изотропный `1:1 мм` ресемплинг в собственной 3D-оси импланта + внутриобъёмная 3-якорная самокалибровка `HU_cal(gv)` (воздух/мягкие/кортикалка) + `measurement_uncertain` при сбое замера.
18. **❌ НИКОГДА не затирай ручные правки врача при откате `AiActionUndoLedger` и не обучайте `DoctorClinicalStyleEngine` на `is_training_sandbox = true`:** всегда сверяй `expected_after_hash` (`batch_safe` сохраняет ручные правки как `skipped_manual_override`) и фильтруй песочницу + возвраты в SQL-экстракторе стиля.

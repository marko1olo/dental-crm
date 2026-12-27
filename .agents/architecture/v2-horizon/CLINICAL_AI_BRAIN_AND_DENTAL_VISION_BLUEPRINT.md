# 🧠 DENTE CRM — Архитектурный чертёж клинического ИИ-мозга, шумостойкого Ambient Scribe и Dental Vision (`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT`)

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

### 0.1. Главный тезис: от разрозненных ИИ-виджетов к сквозному клиническому мозгу уровня Pearl + Abridge + Overjet

За последние 48 часов (`02.12 → 03.12.2026`) DENTE CRM совершила качественный скачок в фундаменте ИИ-подсистемы:
- **Закрыт регуляторно-сетевой периметр (`B5` + `Horizon-V1`):** появился обратимый 152-ФЗ `AiPrivacySession`, шифрованный сейф BYOK-ключей `copilotByokVault` на базе `KeyRing v1:<kid>:`, раздельная SSRF-политика Cloud vs On-Prem для `ollama`/`whisper_local`, единый шлюз `agentRouterClient` с учётом `ai_usage_ledger`, базовые нативные адаптеры `yandexgpt`/`gigachat`/`ollama` и `yandex_speechkit`/`salute_speech`, а Vision переведён с мёртвой `llama-3.2-11b-vision-preview` на `Gemini-first → Llama 4 Scout` с сохранением нормализованных `bbox`/`attentionZones` в PostgreSQL 18.
- **Закрыта единая UI-оболочка и диета дистрибутива (`F5` + `F6`):** появился единый кабинет `<DentaAssistantDrawer>` (режим `Агент` по умолчанию + `Чат`, жёсткое разделение `web_browser / desktop_native / android_capacitor`, 0 дев-жаргона), полоса `<AmbientVisitBar>` с Ghost Staging-чипами и базовым `undoVisit()`, а `134.81 МБ` ONNX-весов вынесены из APK в `apps/api/data/models/opg/` со стримингом через `GET /api/models/*`.

**Честный диагноз на `2026-12-03`:** каркас, безопасность и UI-дверь уже собраны. Но **сам клинический интеллект ещё работает на 20–25% потенциала**, потому что между слоями остаются 5 корневых системных разрывов:
1. **Ambient Scribe слышит только «идеальную тихую диктовку» и оторван от живого прайса клиники:** нет нейро-шумоподавления турбины 4–8 кГц (`DeepFilterNet3`), нет нейро-VAD (`Silero VAD v5`), нет диаризации «Врач / Пациент / Ассистент», нет потокового семантического экстрактора (работает только клиентский regex `parseDentalVoiceSpeech`, подставляющий хардкодные коды с `priceRub: 0` вместо реальных строк `service_catalog_items`!).
2. **Dental Vision — «слепой в UI, нелегальный в ONNX и мёртвый в `rf_only`»:** `onnxruntime-node` так и не подключён; `abychkov_fdi.onnx` (`Proprietary / Non-Commercial`) и `liodon_best.onnx` (`AGPL-3.0`) теперь к тому же раздаются публично через `GET /api/models/*`; сгенерированные бэкендом `attentionZones`/`bbox` **нигде не рисуются** в `apps/web/src`; при включении режима `rf_only` анализ снимков полностью недоступен; впечатанные в пиксели ОПТГ ФИО пациента не затираются перед облаком.
3. **Псевдо-Prompt-Caching и плоский биллинг:** `buildSplitAgentSystemPrompt` разделил строку на 2 системных сообщения, но реальный префикс ломается динамическими директивами (`swarmRole`/`trustLevel`), нет `cache_control`/`cachedContent`, а `estimateAiCostKopecks` оценивает локальный бесплатный `Ollama` и `Claude 3.5 Sonnet` по одной заглушечной ставке без учёта `cached_tokens`.
4. **0% автообучения стиля врача и продольной памяти пациента:** память врача — ручной массив строк `copilotMemoryFacts`; система не учится из подписанных визитов и не ведёт структурированный «паспорт динамики зуба и несделанных рекомендаций» пациента.
5. **Не замкнута коммерческая и проактивная петля:** нет серверного транзакционного Undo для автономных действий агента, нет пассивного `Revenue Leakage & Legal Completeness Guard` (хотя таблица `proactive_clinical_alerts` уже готова в `DDL 0313`), нет 30-секундного генератора 3-Tier планов лечения (Эконом / Оптимум / Премиум) из ОПТГ + голоса и нет клинического Eval-стенда.

| Измерение клинического мозга | Верифицированное состояние AS-IS (`03.12.2026`) | Целевая архитектура TO-BE (`V2 → V6`) | Клинический и коммерческий эффект |
|---|---|---|---|
| **Голос у кресла под бормашиной** | `AmbientVisitBar` + `Gemini Live` + Web Audio Biquad Notch + RMS VAD (`audioVadDetector.ts`), **0% нейро-NS/VAD**, **0% диаризации**, regex-парсер без живого прайса (`priceRub: 0`), РФ-STT только REST v1 `<=30 с` | **Адаптивный DSP + DeepFilterNet3 WASM (`perf_tier !== potato`) + Silero VAD v5** → **3-уровневая диаризация** (`2-ch HW / Gemini BiDi / GigaAM v3 ONNX`) → **500+ терминов РФ** → **Streaming Semantic Extractor + Live Pricelist Matcher (`pg_trgm`) + Abridge Linked Evidence** | Работает при включённой турбине и аспирации; жалобы пациента отделены от протокола врача; смета собирается строго из реального прайса клиники с мгновенной ссылкой на аудио-цитату |
| **Dental Vision (2D ОПТГ/RVG + 3D КЛКТ)** | VLM `Gemini-first → Llama 4 Scout` сохраняет `bbox` в PG18, но **0% рендера `bbox` в UI**, **0% ONNX Worker**, токсичные `AGPL-3.0`/`Non-Commercial` веса в `apps/api/data/models/opg/`, **0% Vision в `rf_only`**, впечатанное ФИО на пикселях не маскируется | **Apache-2.0 ONNX (`D-FINE / RT-DETRv2` на DENTEX, `<= 22 МБ`) в изолированном Node Worker Thread** + **Pixel Header Redaction** + **Гибрид ONNX + VLM / Local Qwen2.5-VL** + **Co-Diagnostic Overlay (Врач ↔ 2-й монитор `PatientShowcaseStudio`)** + **Temporal Diff «До/После»** + **HITL Feedback** | Открытие снимка `< 30 мс`, фоновый ONNX готов к клику `V` за `0 мс`, работает в `rf_only` и офлайне, рост конверсии в план лечения (`+15–30%` по бенчмаркам Pearl/Overjet) |
| **Память врача и пациента** | Ручной список `copilotMemoryFacts` в JSONB `doctor_preferences` (`0%` автообучения из подписанных визитов, `0%` продольной памяти зуба) | **`DoctorClinicalStyleProfile`** (асинхронная статистическая выжимка из подписанных `visits`/`treatment_items`/`tooth_state_history`, изолированная по `(org_id, doctor_id)`) + **`PatientLongitudinalMemory`** (динамика зуба, отложенные рекомендации, аллергии) | Через 10 визитов DENTA знает любимый композит, анестетик, связки прайса и стиль формулировок конкретного врача без единой ручной настройки |
| **Экономика, кэш и РФ-суверенитет** | `AiPrivacySession` + `ai_usage_ledger` + `rfProviderAdapters.ts` работают, но **0% реального Prompt Caching**, плоская оценка цены (`2/6 коп`), РФ-STT не читает `ClinicSecretVaultService` и не обновляет OAuth2 SaluteSpeech | **Каноническое разделение `Immutable Global Prefix` + `Clinic Pricelist Prefix` + `Dynamic Turn`** с Gemini Implicit/Explicit Cache (`−90%`) и Anthropic `cache_control` + **Model-Aware Cost Table (`*Kopecks`)** + **4 режима: Cloud / BYOK / РФ-Облако / 0 ₽ On-Prem (`Ollama + GigaAM v3 ONNX`)** | **0.15–0.45 ₽/приём** в гибридном облаке или **0 ₽/приём** на локальном ПК/сервере клиники; 100% соблюдение 152-ФЗ |
| **Проактивная выручка и качество** | Таблица `proactive_clinical_alerts` создана в `DDL 0313`, но генераторы алертов, серверный Undo-леджер и Eval-стенд отсутствуют | **Пассивный Revenue Leakage & Legal Completeness Guard** (`< 15 мс`, 0 блокировок CTA) + **30-секундный 3-Tier Plan Generator (ОПТГ + голос → Эконом/Оптимум/Премиум)** + **Server-Side Undo Ledger** + **Золотой клинический Eval-стенд РФ** | Возврат `5–12%` упущенных доп. манипуляций (анестезия, коффердам, снимки), защита от исков без бюрократии, доказуемый регресс-контроль точности ИИ |

---

### 0.2. Архитектурная карта 8 столпов клинического интеллекта DENTA

Вся интеллектуальная система DENTE проектируется не как набор независимых API-ручек, а как **единая замкнутая клинико-коммерческая петля из 8 взаимосвязанных столпов**, в которой каждый слой усиливает соседние:

```mermaid
flowchart TB
  subgraph IN["1. Мультимодальный вход у кресла (Zero-Friction, в перчатках)"]
    S1["Столп 1: Шумостойкий Ambient Scribe\nDSP + DeepFilterNet3 WASM + Silero VAD v5\nДиаризация (Врач / Пациент / Ассистент) + Linked Evidence"]
    S2["Столп 2: Честный Dental Vision\nApache-2.0 ONNX Worker (D-FINE / RT-DETRv2) + Pixel Redactor\nГибрид VLM / Local Qwen2.5-VL + DICOM Auto-Ingest (H1/H2)"]
    S3["Столп 3: Клиническая Память\nDoctor Style Learning (из подписанных визитов)\nLongitudinal Patient Memory (динамика зубов и риски)"]
  end

  subgraph CORE["2. Единый Суверенный Мозг DENTA (152-ФЗ + Экономика)"]
    L0["Ярус 0: Детерминизм (< 5 мс, 0 ₽)\nФонетика РФ 500+ · FDI/MODBL · Прайс pg_trgm · МКБ-10"]
    PRIV["AiPrivacyFirewall (B5/V1)\nОбратимый PII-скраббер + DICOM/EXIF/Pixel Header Strip"]
    ROUTE["Adaptive Router + Real Prefix/Context Cache (−90%)\nLocal (Ollama + GigaAM v3) · РФ (Yandex/GigaChat/Salute) · Global (Gemini/Groq/BYOK)"]
    LEDGER["Model-Aware ai_usage_ledger & Quotas\n*Kopecks BIGINT + Cache Hit Telemetry + OutboundCircuitBreaker"]
  end

  subgraph OUT["3. Интерактивные Клинические и Коммерческие Выходы"]
    HARNESS["Столп 4: 3-Env Clinical Agent Harness\nWeb / Desktop Electron / Android Capacitor\nGhost Staging + Trust Levels + Server Undo Ledger"]
    SHOW["Столп 5: Visual Case Acceptance (F10-B + F11-B)\nCo-Diagnostic Overlay (Слой Врача / 2-й монитор Пациента)\n30-сек 3-Tier План (Эконом / Оптимум / Премиум)"]
    DIFF["Столп 6: Temporal X-Ray Diff & Photo QC\nСравнение «До / После» + контроль качества снимка/фото"]
    GUARD["Столп 7: Пассивный Revenue & Legal Guard (L1/R1)\nЗабытые позиции сметы + полнота карты и ИДС (0 блокировок)"]
  end

  S1 --> L0 --> PRIV --> ROUTE --> LEDGER
  S2 --> PRIV
  S3 --> ROUTE
  ROUTE --> HARNESS
  S2 --> SHOW
  S2 --> DIFF
  HARNESS --> GUARD
  HARNESS -. "Подписанный визит -> Style Extractor (V4)" .-> S3
  SHOW -. "Коррекции врача (HITL) -> Calibration & Eval (V6)" .-> S2
```

**Столп 8 (Сквозной фундамент): Sovereign Multi-Mode Runtime + Clinical Eval Harness** — клиника одним переключателем в Настройках (`S4`) выбирает профиль (`0 ₽ On-Prem Local` ↔ `152-ФЗ РФ-Облако` ↔ `Обезличенный Hybrid Cloud` ↔ `BYOK`), а каждый релиз промптов, словаря и ONNX-весов проверяется автоматическим клиническим Eval-стендом (золотые аудио-кейсы РФ под шумом турбины + размеченные ОПТГ/RVG).

---

### 0.3. Честная архитектурная ревизия 4 устаревших догм (с учётом реально закрытого в `V1`/`F5`/`F6`)

По принципу T.A.R.S. (100% честность) и First Principles фиксируем **4 архитектурные перестройки**, где старые локальные догмы в правилах прямо конфликтовали с качеством продукта, и их актуальный статус на `03.12.2026`:

1. **Пересмотр догмы «Анализ снимка запускается ТОЛЬКО по явному клику врача» (`THE_HAMMER Раздел VII п. 5`):**
   - *Почему старая догма бьёт по UX:* Врач открыл свежий ОПТГ с визиографа (`H1/H2` DICOM SCP) при сидящем в кресле пациенте, нажал «Второе мнение» и неловко ждёт 3–6 секунд со спиннером.
   - *Целевой инвариант:* Жёстко разделить **открытие кадра (`< 30 мс`, 0 блокировок UI/GPU)** и **низкоприоритетный фоновый ONNX pre-inference** (Worker Thread `BelowNormal` сразу после `dicomStudyIngestService.ingestBuffer` или после первой отрисовки кадра на ПК `perf_tier !== "potato"` и не от батареи). Визуальный оверлей **не навязывается** — рядом с кнопкой `Подсветка снимка (V)` тихо загорается индикатор готовности (`3 зоны внимания`). По клику `V` оверлей появляется за **`0 мс`**. Глубокий VLM-разбор (текстовое второе мнение) остаётся on-demand, а на слабых ПК (`4 ГБ ОЗУ / Celeron`) и мобильных авто-преанализ выключен по умолчанию (`visionPreAnalysis: "on_demand"`).
2. **Пересмотр догмы «Подтверждать модалкой каждое действие ИИ» vs реальность врача в перчатках (`F5` сделал первый шаг, `V3/V5` доводят до совершенства):**
   - *Статус на `03.12`:* `F5` уже убрал кликабельное рабство из `AmbientVisitBar`, введя единый блок Ghost Staging с одной кнопкой `Применить к приёму` и `Отменить` (`undoVisit()`).
   - *Целевой инвариант (3-Tier Trust + Server Undo):*
     * **Уровень А (`balanced`, по умолчанию):** Ghost Staging прямо поверх активного контекста (чипы зубов, превью дневника с `Linked Evidence`, строки живого прайса) → **1 действие** `Принять всё` (или голос «Дента, применить» / `✕` на лишнем чипе).
     * **Уровень Б (`autonomous`):** Недеструктивные правки черновика визита, неподписанной сметы и временной разметки формулы применяются сразу с плашкой `Обновлено по голосу · [Отменить Ctrl+Z]`, подкреплённой **серверным `ai_action_undo_ledger`** (откат не только клиентского Zustand, но и БД в 1 транзакции!).
     * **Уровень В (неотменяемый Hard 2-Phase Lock):** Фискализация/списание денег, удаление/экстракция зуба в постоянной формуле, отмена чужой записи, подпись юридического документа, системные операции ПК (`write_clinical_file`, `run_workstation_command`, ККТ) — **всегда** через `copilot_pending_actions` (`confirmation_required`).
3. **Пересмотр догмы «Блокировать `127.0.0.1`/LAN в `validateSsrfSafeAiBaseUrl` повсеместно» (`✅ ЗАКРЫТО В Horizon-V1`):**
   - В [`modelAdapters.ts:222-367`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/modelAdapters.ts#L222-L367) разделение `cloud_saas` vs `on_prem` (`IS_DESKTOP_EXE=true` / `DENTE_DEPLOYMENT_MODE=on_prem`) уже внедрено с allowlist портов и строгим баном cloud metadata (`169.254.169.254`, `fd00:ec2::254`). В `V2/V3` этот же механизм обязан быть переиспользован для локальных `GigaAM/Whisper` серверов и локального VLM (`Qwen2.5-VL` в `Ollama`).
4. **Пересмотр догмы «Хранить 136 МБ ONNX в `apps/web/public/models/` и гонять инференс в WASM браузера» (`Частично закрыто в F6, критический хвост в V3`):**
   - `F6` (`121953f7fa`) физически вынес модели из APK в `apps/api/data/models/opg/` (снизив APK с `474.67 МБ` до `8.81 МБ`).
   - **Однако осталась системная ловушка:** `publicAssetsRoutes.ts:364-371` отдаёт юридически токсичные `AGPL-3.0` (`liodon_best.onnx`) и `Proprietary / Non-Commercial` (`abychkov_fdi.onnx`) **публично по HTTP `GET /api/models/*`**, а браузерный `opgModelStorage.ts` (`591` строка) всё равно остаётся сиротой с `0` потребителей!
   - *Целевой инвариант:* **Основной исполнитель Dental Vision — серверный/Desktop `onnxruntime-node` Worker Pool** (с DirectML/CUDA/CPU, `intraOpNumThreads = Math.min(2, cpus - 1)`, 0 нагрузки на Chrome и Android). Вместо токсичных весов — **легальные Apache-2.0 веса (`D-FINE / RT-DETRv2`, `<= 22 МБ` суммарно)**, скачиваемые on-demand в защищённый серверный `ModelVault` (`userData/models/` с SHA-256 проверкой; `GET /api/models/*` закрывается для неаутентифицированного доступа или отдаёт только Apache-2.0 ассеты и STL-меши). Браузерный `onnxruntime-web` используется **только для ультралёгкого аудио (`Silero VAD v5`, `1.8 МБ`)**, а не для `125 МБ` FP32 детекторов снимков.

---

## Раздел 1. Исторический срез (`03.12.2026`, `HEAD = 2a1fc4585d`)

> 📦 Полный разбор `AI-GAP-01..14`, `abychkov_fdi.onnx` и `liodon_best.onnx` от `03.12.2026` перенесён 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 2. Шумостойкий Ambient Scribe у кресла под бормашину и аспирацию

### 2.1. Акустическая реальность стоматологического кабинета и почему ломаются типовые решения

Большинство медицинских систем голосового ввода («диктовка в тихом кабинете терапевта») терпят крах в стоматологии из-за четырёх одновременно действующих физических помех:
1. **Турбинный и ультразвуковой наконечники (`4.0–8.5 кГц` + гармоники до `12 кГц`):** нестационарный, резко меняющий высоту (pitch-sweeping) тональный визг уровнем `75–88 дБ SPL`. Статичные Notch-фильтры (`4500 Гц` и `6000 Гц` в [`dentalFilterGraph.ts:43-61`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/audio/audioStreamManager/dentalFilterGraph.ts#L43-L61)) помогают лишь на фиксированной частоте вращения, а популярный лёгкий нейро-шумодав **RNNoise** (всего `22` грубые частотные полосы Барка) пропускает визг турбины и порождает «металлические» артефакты.
2. **Слюноотсос, пылесос и компрессор установки (`80–600 Гц` + широкополосное шипение `1–6 кГц`):** создаёт скачкообразный шумовой пол, на котором энергетический RMS-порог в [`audioVadDetector.ts:39-86`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/audio/audioStreamManager/audioVadDetector.ts#L39-L86) (`noiseFloorRms * 2.2`) либо залипает в состоянии «речь идёт» и сливает сотни килобайт пустого шума в платный STT, либо обрезает тихие окончания числительных («тридцать **шестой**» → «тридцать»).
3. **Кафельные/стеклянные стены (`RT60 = 0.6–1.2 с`) и медицинская маска врача:** маска ослабляет высокочастотные согласные (`2–4 кГц`) на `6–10 дБ` — именно те фонемы, которые отличают «**с**емнадцатый» от «**д**евятнадцатый», «**ф**иссура» от «**ф**игура», «**п**еркуссия» от «**э**кскурсия».
4. **Непрерывный полилог в кресле:** пациент жалуется («ноет от холодного и при накусывании»), врач осматривает и комментирует ассистенту («тридцать шестой мезиально-окклюзионно глубокий, матрица Гаррисон, Убистезин форте полкарпулы, Эстелайт А3»), ассистент подтверждает. Без разделения ролей реплики сливаются в кашу.

> 📦 Подразделы `2.2–2.6` (адаптивный аудио-конвейер, диаризация, словарь РФ, `Linked Evidence`, `GigaAM v3 ONNX`) перенесены 1:1 в [`_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md`](./_archive/CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT_ARCHIVE.md).

## Раздел 3. Честный Dental Vision Intelligence: 2D ОПТГ/RVG/Фотопротокол и вектор на 3D КЛКТ

### 3.1. Ликвидация P0 Legal блокера (`AI-GAP-01`): переход на легальный Apache-2.0 ONNX (`D-FINE` / `RT-DETRv2`)

Как доказал бинарный разбор (Раздел 1.2), оба файла в `apps/api/data/models/opg/` юридически непригодны для коммерческого продукта (`liodon_best.onnx` → **`AGPL-3.0`**, `abychkov_fdi.onnx` → **`Proprietary / Non-Commercial`**), раздаются сейчас без авторизации на `GET /api/models/*`, имеют несовместимые оси выходов (`[1, 7, 8400]` vs `[1, N, 36]`) и не имеют ни одного вызова инференса.

**Каноническое архитектурное решение (чистая замена без компромиссов):**
1. **Немедленная юридическая санация (Шаг 1 Волны `V3` — проверено на диске `04.12.2026`, файлы ВСЁ ЕЩЁ ЛЕЖАТ в `apps/api/data/models/opg/`!):**
   - Выполнить физический **`git rm`** двух токсичных весов (`apps/api/data/models/opg/abychkov_fdi.onnx` и `apps/api/data/models/opg/liodon_best.onnx`) и обновить `apps/api/data/models/opg/models_manifest.json` на метаданные Apache-2.0 (`dente-opg-fdi-v1.onnx`, `dente-dental-pathology-v1.onnx`, `license: "Apache-2.0"`, `sha256`, `downloadUrl`).
   - Закрыть неаутентифицированную раздачу `*.onnx` в [`publicAssetsRoutes.ts:364-371`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/publicAssetsRoutes.ts#L364-L371) (`GET /api/models/*`), оставив в публичном allowlist строго `*.stl` (3D-меши челюстей) и подписанный `Apache-2.0` `silero_vad_v5.onnx` (`1.8 МБ`).
   - Вычистить мёртвый браузерный загрузчик `opgModelStorage.ts` (`591` строка, `0` импортов — 2FP `git rm`) или переформатировать его строго в компактный `SileroVadAssetCache` (`<= 120` строк) для `1.8 МБ` аудио-модели.
   - Добавить машинный CI/pre-commit замок **`check:model-licenses`**: сканирует все `*.onnx` и `models_manifest.json` на наличие запрещённых лицензий (`AGPL`, `GPL`, `Non-Commercial`, `ultralytics`) и валит сборку Exit Code 1 при попытке вернуть токсичные веса.
2. **Целевая Apache-2.0 архитектура детектора — `D-FINE-S` / `RT-DETRv2-S` (Apache-2.0, native ONNX, End-to-End NMS-Free):**
   - *Почему DETR-поколение (`D-FINE` / `RF-DETR` / `RT-DETRv2`), а не Ultralytics YOLO:*
     1. **100% чистая лицензия `Apache-2.0`** — свободная коммерческая дистрибуция в SaaS, Electron `.exe` и on-prem без юридических мин.
     2. **Встроенный End-to-End выход без ручного NMS:** выходной тензор всегда имеет единый чистый формат `labels [1, K]`, `boxes [1, K, 4]` (уже в нормализованных `[0..1]` координатах!), `scores [1, K]` — исчезает класс ошибок с транспонированием `[1, C+4, N]` и расхождением IoU-порогов NMS.
     3. **Лучшая локализация мелких структур:** `D-FINE` (Fine-grained Distribution Refinement) превосходит классические сверточные детекторы на размытых границах апроксимального кариеса и периапикальных очагов, а глобальное внимание Transformer естественно «видит» порядок всех 32 зубов на дуге и гораздо реже путает `36` и `37` при отсутствии соседнего зуба.
3. **Две компактные специализированные Apache-2.0 модели в серверном `ModelVault` (суммарно `<= 28 МБ` вместо `134.8 МБ`!):**
   - **`dente-opg-fdi-v1.onnx` (`D-FINE-N/S`, FP16/FP32 `~12–16 МБ`, вход `512×1024` под панорамный аспект `1:2`):** детекция и нумерация **52 зубов** (`11–48` постоянные + `51–85` молочные!) + базовые реставрационные классы (`implant`, `crown`, `root_canal_filling`, `missing_gap`).
   - **`dente-dental-pathology-v1.onnx` (`D-FINE-S`, `~12–16 МБ`, вход `640×640` для RVG и тайлинг `2×1` для ОПТГ):** **10 клинических классов** (вместо 3 у `liodon_best`): `caries_enamel_dentin`, `deep_caries`, `secondary_caries_under_restoration`, `periapical_lesion`, `impacted_tooth`, `bone_loss_horizontal`, `bone_loss_vertical`, `overhanging_margin`, `root_remnant`, `unfilled_canal_suspected`.
   - **Обучающая база (открытые разрешённые датасеты + собственный HITL-цикл):** `DENTEX` (MICCAI ОПТГ: квадранты + FDI + 4 патологии) + `Tufts Dental Database` + публичные RVG/bitewing наборы с академической/открытой лицензией + непрерывное дообучение на обезличенных и подтверждённых врачами кейсах DENTE (при явном opt-in клиники).

### 3.2. Исполнение инференса: ONNX Worker Pool (`onnxruntime-node`), память `4 ГБ ОЗУ` и тайминг `< 30 мс` открытия кадра

Выбор среды исполнения — критический инженерный компромисс. Сравнение 3 вариантов:

| Вариант исполнения ONNX | Плюсы | Фатальные минусы | Вердикт для DENTE |
|---|---|---|---|
| **Браузерный WASM (`onnxruntime-web`)** | Не грузит сервер | На `4 ГБ ОЗУ` Chrome падает с OOM (`> 500 МБ` на вкладку), гоняет `25–130 МБ` по сети на каждый планшет/ПК, `3–6×` медленнее нативного AVX2 | ❌ **Отклонить** для Vision (оставить только для `1.8 МБ` `Silero VAD v5`) |
| **Отдельный Python-микросервис (FastAPI/PyTorch)** | Богатая экосистема ML | `+800 МБ–2 ГБ` RAM и установка Python/CUDA в каждом соло-кабинете на Windows — убивает Zero-IT установщик `.exe` (`B6`/`H1`) | ❌ **Отклонить** для базового `.exe` (допустимо только как внешний кластерный воркер в SaaS / 3D КЛКТ) |
| **Изолированный Node.js `Worker Thread` + `onnxruntime-node`** | **0 внешних рантаймов** (живёт внутри `apps/api` и Electron `.exe`), нативный C++ SIMD (AVX2/AVX-512) + **DirectML на Windows GPU** (работает на любой Intel/AMD/NVIDIA видеокарте без установки CUDA!), не блокирует Fastify Event Loop | Требует строгого контроля RAM и очереди (`concurrency = 1`) на слабых ПК | ✅ **КАНОНИЧЕСКИЙ ВЫБОР** (единый бинарь для SaaS и Electron `.exe`) |

**Инженерные правила `DentalVisionWorkerPool` (`apps/api/src/ai/vision/onnxWorkerPool.ts`):**
- **Нулевая блокировка Fastify Event Loop и PG-пула:** весь `sharp` resize/letterbox и `ort.InferenceSession.run(...)` выполняются строго в выделенном `node:worker_threads` (`worker_threads.Worker`) и **строго ВНЕ транзакций PostgreSQL** (сначала короткая `runReadTx` читает метаданные снимка → Worker считает → затем короткая `runWriteTx` пишет `radiology_ai_findings` и `imaging_annotations`).
- **Жёсткая диета под `4 ГБ ОЗУ` (`LOW_SPEC_MODE` / `perf_tier === "potato"`):**
  * `concurrency = 1` (FIFO-очередь, приоритет `interactive_click > background_pacs_ingest`).
  * Настройки сессии ORT: `intraOpNumThreads: Math.max(1, Math.min(2, os.cpus().length - 1))`, `interOpNumThreads: 1`, `executionMode: 'sequential'`, `graphOptimizationLevel: 'all'`, `enableCpuMemArena: !isLowSpecMode`.
  * **Idle Session Eviction (`180 сек`):** если 3 минуты не было рентгенов, Worker вызывает `session.release()` и освобождает `120–220 МБ` нативной C++ памяти обратно ОС (на 4 ГБ ПК это спасает от свопа на HDD!).
  * **Калибровка FP32 vs INT8:** по бенчмаркам ONNX Runtime, на старых x86 CPU без `AVX-512 VNNI` статическая INT8-квантизация с QDQ-узлами иногда *медленнее* FP32! Поэтому `ModelVault` выбирает провайдер и точность по аппаратному зонду при старте: `DirectML (FP16)` на Windows с GPU → `CPU (INT8)` при наличии VNNI/ARM Neon → `CPU (FP32)` на классическом Celeron/i3.
- **On-Demand `ModelVault` (`userData/models/vision/`) и реалистичный выбор 4 ГБ ОЗУ:**
  * Веса **не вшиваются** в дистрибутив `.exe` и `.apk`. На ПК с `4 ГБ ОЗУ` базовые ОПТГ и КЛКТ обрабатываются **без загрузки локального ONNX** (0-ML аналитика дуги + мультимодальный батч `OpgMultimodalBatchV1` через `Sealed AI Gateway Relay` + `ModelManifestV2`, см. `§3.7`). Локальный 2D ONNX (`worker_threads`, строго opt-in) скачивается по запросу с российского CDN (`models.dentecrm.ru`, подписано в `ModelManifestV2` с проверкой `SHA-256`) только для прицельных RVG или строго автономного режима `rf_only / air-gapped` без интернета. При полном офлайне доступен импорт архива `.dente-models` с флешки в `S4`.

### 3.3. Двухступенчатый гибридный пайплайн + Pixel PII Redactor + Vision в режиме `rf_only`

Ни один чистый YOLO/DETR не напишет связное клиническое описание, а ни один облачный VLM (`Gemini`/`Llama 4 Scout`) сам по себе не даст субпиксельно точных и воспроизводимых координатных рамок на панорамном снимке. Поэтому канон DENTE — **двухступенчатый гибрид (`HybridVisionPipeline`)**:

```mermaid
sequenceDiagram
  autonumber
  participant PACS as PACS / DICOM SCP (H1/H2)
  participant VIEW as RadiologyDarkroom UI (< 30 мс)
  participant RED as Pixel & Metadata Redactor (152-ФЗ)
  participant ONNX as Stage 1: ONNX Worker (D-FINE)
  participant VLM as Stage 2: VLM (Gemini / Llama 4 / Ollama)
  participant PG as PostgreSQL 18 (radiology_ai_findings)

  PACS->>PG: Сохранить imaging_studies (runWriteTx)
  PACS-->>ONNX: Фоновая задача (если !potato & !battery)
  VIEW->>PG: Открыть снимок → мгновенный рендер (< 30 мс)
  ONNX->>ONNX: 1) FDI 52 зуба + 2) 10 патологий (0.25–1.2 с)
  ONNX->>PG: Записать attentionZones[] + toothMap[] (source="local_onnx")
  PG-->>VIEW: SSE/WS сигнал: тихая точка «3 зоны внимания» у кнопки [V]
  Note over VIEW: Врач жмёт [V] → Оверлей появляется за 0 мс!
  VIEW->>RED: Врач нажал «Клинический разбор» (Stage 2 on-demand)
  RED->>RED: stripBinaryPiiMetadata + Pixel Header Masking (верх/низ 6%)
  RED->>VLM: Снимок (без ПДн) + JSON-якоря Stage 1 (зубы и боксы ONNX!)
  VLM->>PG: Обогащённое клиническое описание + дифдиагноз + проверка на блик
  PG-->>VIEW: Показать текст + обновить оверлей и 2-й монитор пациента
```

**Три критических системных улучшения, которых сейчас нет в `V1`:**
1. **Pixel PII Header Redactor (`pixelPiiRedactor.ts`):**
   - Рентген-аппараты (Planmeca, Vatech, Sirona, MyRay) часто **вжигают в пиксели** сверху/снизу полосу с `ФИО пациента, ДР, ID, датой съёмки` прямо внутри JPEG/PNG/DICOM-кадра. Текущий `stripBinaryPiiMetadata` (`aiPrivacyFirewall.ts:819`) чистит только байтовые заголовки EXIF/DICOM, оставляя текст на картинке нетронутым!
   - Перед отправкой в **любое внешнее облако** (`anonymized_cloud`) `pixelPiiRedactor` через `sharp` (1) детектирует высококонтрастные текстовые полосы в крайних зонах (`top 7%`, `bottom 6%`, углы `18%×8%`, где нет анатомии зубов) и (2) закрашивает их чёрным прямоугольником (`#000000`) в копии буфера для VLM (исходный снимок в PACS не трогается!).
2. **Честный Vision в режиме `rf_only` (`152-ФЗ`):**
   - В `V1` клиника с политикой `rf_only` при нажатии «Анализ снимка» получает `403 AI_PRIVACY_RF_ONLY_BLOCKED`.
   - В целевой архитектуре:
     * **Stage 1 (`ONNX Worker`)** работает **на 100% локально** в любом режиме (`rf_only`, `on_prem`, без интернета) — врач всегда получает детекцию FDI, кариеса, периапикальных очагов, ретинированных зубов и визуальный оверлей для пациента!
     * **Stage 2 (текстовое второе мнение)** в `rf_only` маршрутизируется в локальный мультимодальный VLM через `Ollama` (`qwen2.5vl:7b` / `qwen3-vl` на локальной GPU `>= 8 ГБ VRAM`, `0 ₽`) либо в российский облачный VLM (`GigaChat-2-Max / Vision`, когда доступен в РФ-контуре), либо деградирует к структурированному детерминированному отчёту по боксам Stage 1 без падения с `403`.
3. **Устранение галлюцинаций номеров зубов у VLM (Grounded Prompting):**
   - Обычные VLM (даже `Gemini` и `Llama 4 Scout`) на ОПТГ часто ошибаются на ±1 зуб («36» вместо «37»).
   - Когда Stage 1 (ONNX) передаёт в Stage 2 **уже размеченную карту FDI-координат** (или наносит на временную копию изображения для VLM тонкие полупрозрачные номера зубов в центре коронок — техника *Set-of-Mark Prompting*!), точность сопоставления находок с конкретными зубами Wheeler возрастает радикально, а `Pass 2 Critic` (`visionAnalyzerCore.ts:109`) становится нужен **только** при расхождении Stage 1 и Stage 2 (срезая стоимость и задержку Vision ровно в **2 раза** на 80% снимков!).

### 3.4. Двухслойный Co-Diagnostic Overlay, Temporal Diff «До / После» и HITL-обратная связь

**1. Два режима визуализации поверх одного снимка (`VisionOverlayLayer.tsx`):**
- **Слой Врача (`RadiologyDarkroom`, `F11-B`):**
  * Калиброванные пороги confidence: `>= 0.55` (сплошной тонкий контур `1.5px`), `0.35–0.54` (пунктир «требует внимания»), `< 0.35` скрыты по умолчанию (доступны тоглом «Показать пограничные»).
  * **Zero Visual Clutter:** в спокойном состоянии на снимке только деликатные маркеры без нагромождения текста; подробная карточка («Зуб 36 · Периапикальное просветление · 84% · проверить витальность») раскрывается по hover/клику на зону.
  * Мгновенные действия на зоне: `[✓ Подтвердить в формулу Wheeler]` | `[+ В план лечения]` | `[✕ Не подтверждено (блик / артефакт)]`.
- **Слой Пациента (`PatientShowcaseStudio`, `F10-B` — 2-й монитор, планшет в руках пациента, публичная ссылка плана):**
  * Включается 1 кнопкой `Показать пациенту` (транслируется по `presentationSyncProtocol.ts` на 2-й экран). **Жёсткий фильтр приватности экрана пациента:** туда физически не пробрасываются внутренние заметки врача, расчёт себестоимости/маржи, конфликтные пометки по пациенту и сырые численные вероятности (`72%`), пугающие пациента — отображаются только спокойные формулировки *«Зона внимания — рекомендуется уточнение на осмотре»*.
  * Заменяет сухую терминологию на спокойные цветные зоны с понятными легендами: янтарный — «Начальное поражение эмали», терракотовый — «Глубокий кариес», красный (приглушённый) — «Воспаление у корня зуба», синий — «Имплантат / коронка».
  * **Сквозной синхронный хайлайт (главный драйвер Case Acceptance):** клик по зоне на снимке синхронно подсвечивает зуб на 2.5D-одонтограмме Wheeler и строку в 3-Tier смете («Эконом / Оптимум / Премиум»). Пациент *глазами видит*, за что он платит — по индустриальным замерам Pearl/Overjet это даёт `+15–30%` к согласию на комплексные планы.

**2. Temporal X-Ray Diff («Сравнение во времени До / После»):**
- Работает поверх 2-панельного `RadiologyDarkroom 2×1` (`F11-B`) со синхронным Zoom/Pan.
- Когда у пациента есть ≥ 2 снимка одного зуба/челюсти с разницей `>= 30 дней`, `TemporalDiffService` сопоставляет нормализованные зоны по `toothCode` + геометрии (аффинное выравнивание по центроидам коронок FDI) и считает динамику:
  * *Периапикальный очаг:* относительное изменение площади bounding box / маски (`«Очаг у корня зуба 36 уменьшился на ~58% за 6 месяцев — выраженная положительная динамика регенерации кости»`).
  * *Маргинальная кость / реставрация:* подсветка новых очагов, отсутствовавших на предыдущем снимке (`NEW`), и стабильных зон (`STABLE`).

**3. Human-in-the-Loop (HITL) Calibration Loop:**
- Каждое действие врача на находке (`confirmed`, `reclassified_tooth`, `rejected_artifact_glare`, `rejected_false_positive`, `missed_pathology_drawn_manually`) фиксируется в `radiology_ai_feedback` (`DDL 0320`).
- **Локальная авто-калибровка:** если на конкретном типе датчика клиники (например, старый сенсор RVG с высоким шумом) врачи отклоняют >40% срабатываний класса `caries` в диапазоне `0.35–0.45`, локальный порог отображения для этого `deviceModel` автоматически поднимается до `0.50` — без единой строчки кода и без раздражения врача ложными тревогами.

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

### 6.1. Настоящий Prompt Caching: как получить реальные `−75..90%` стоимости (а не псевдо-сплит `V1`)

В `Horizon-V1` функция `buildSplitAgentSystemPrompt` ([`systemPromptBuilder.ts:164-337`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/harness/systemPromptBuilder.ts#L164-L337)) сделала правильный первый шаг, но **сейчас кэширование токенов фактически не работает** по 3 причинам:
1. В `staticPrefix` (`systemPromptBuilder.ts:303-327`) попали переменные `roleDirective`, `trustLevelDirective`, `runtimeSpecificDirective`, `interactionModeDirective` — любая смена режима или врача ломает побайтовое совпадение префикса!
2. Динамический `selectRelevantDentalTools` меняет список и порядок `tools[]` между шагами — а в Gemini и Anthropic `tools[]` входят в хэш префикса KV-кэша!
3. В `modelAdapters.ts` нет передачи провайдер-специфичных директив кэша (`cache_control: { type: "ephemeral" }` для Anthropic, `cachedContent` для Gemini Explicit Cache) и не читаются `prompt_tokens_details.cached_tokens` / `usageMetadata.cachedContentTokenCount`.

**Целевой `Cache-Optimal 3-Zone Prompt Layout` (Волна `V5`):**

| Зона промпта | Содержимое | Токены | Изменяемость | Механизм кэширования |
|---|---|---|---|---|
| **Зона 1: `Immutable Global Prefix`** | 21 когнитивный закон, стиль общения врача, запрет канцелярита `8x/8zg`, протокол анти-блик Vision, базовая политика инструментов + **канонически отсортированный фиксированный Core Tool Set** (`10` главных клинических инструментов; desktop-инструменты вынесены в отдельную стабильную сборку для `desktop_native`) | `~2 200` | **0 изменений** (один префикс на все клиники и всех врачей до следующего релиза!) | **Gemini Implicit Cache** (`−90%` на Gemini 2.5/3.x, стабильный hit-rate `> 85%`!); **Anthropic `cache_control: ephemeral`** (`−90%`) |
| **Зона 2: `Clinic & Doctor Semi-Static Prefix`** | `runtimeMode`, `trustLevel`, `interactionMode`, `DoctorClinicalStyleProfile` (`<= 250` ток.), компактный индекс топ-100 услуг прайса клиники (`~800` ток., обновляется только при изменении прайса — ETag-версия!) | `~1 100` | 1 раз в смену / при правке прайса | **Gemini Explicit `cachedContent`** (TTL `60 мин`, выгодно для клиник с `>= 3` креслами и `>= 25` запросами/час) или общий префикс внутри сессии приёма |
| **Зона 3: `Dynamic Turn Tail`** | `PatientClinicalSnapshot` (`<= 350` ток.), активный зуб, активный план задач, дельта истории диалога | `300–1 500` | Каждый ход | Без кэша (оплачивается только свежий хвост!) |

**Отказ от конфликта «Tool Subsetting vs Prefix Cache»:**
- Для провайдеров **без** prefix caching (`YandexGPT`, `GigaChat`, `Groq`, `Ollama`) продолжает работать `selectRelevantDentalTools` (минимальное число схем `3–6` вместо `29` → прямая экономия токенов).
- Для провайдеров **с** 90%-м prefix caching (`Gemini 2.5/3.x`, `Anthropic Claude`) передаётся **детерминированно отсортированный набор по профилю среды** (`web_core` / `desktop_full`) — потому что `10%` цены от кэшированных `2 200` токенов (`220` эквивалентных токенов) дешевле, чем промах кэша на `1 800` некэшированных токенах!

### 6.2. Точная математика юнит-экономики (1 приём и клиника 3 кресла = `1 200` приёмов/мес)

Расчёт выполнен для **типового полного стоматологического приёма (35 мин)** с максимально активным использованием ИИ:
- *Аудио:* `35 мин` приём → `Silero VAD v5` вырезает 72% тишины и шума → **`~9.5 мин` активной речи**;
- *Ambient Scribe Extractor:* `8` инкрементальных дельт по `~1 200` cached + `350` uncached + `180` output токенов (`Lite Tier`);
- *Copilot (вопрос / смета / план):* `2` обращения (`1` Lite + `1` Smart) с `~2 500` cached + `500` uncached + `350` output токенов;
- *Dental Vision:* `1` снимок (Stage 1 локальный ONNX `0 ₽` + на каждом 3-м приёме Stage 2 VLM-разбор `~1 600` input + `450` output токенов).

| Профиль развёртывания клиники | Стек STT + LLM + Vision | Себестоимость 1 полного приёма | Расход на клинику (3 кресла, `1 200` приёмов/мес) | 152-ФЗ / Интернет |
|---|---|---|---|---|
| **Профиль 1: `0 ₽ On-Prem Sovereign`** | `GigaAM v3 ONNX` (CPU) + `D-FINE ONNX` (CPU/DirectML) + `Ollama Qwen3-8B/14B` (+ опц. `Qwen2.5-VL-7B`) | **`0.00 ₽`** (только электричество ПК) | **`0 ₽ / мес`** (окупает 1 GPU `RTX 4060 Ti 16GB` за 6–9 мес на крупной сети) | **100% РФ / 100% Офлайн** (данные не покидают кабинет) |
| **Профиль 2: `Hybrid Anonymized Cloud` (Default SaaS)** | `Silero VAD` → `Gemini Live BiDi` (`~0.16 ₽/мин` × 9.5 мин = `1.52 ₽` в полном Ambient, или `0.32 ₽` при точечной 2-мин диктовке) + `Gemini Flash-Lite/Flash` с **90% Prompt Cache** (`~0.14 ₽`) + локальный ONNX (`0 ₽`) + 0.33× VLM (`~0.08 ₽`) | **`0.54 ₽`** (точечная диктовка) — **`1.74 ₽`** (полный 35-мин Ambient Scribe) | **`650 – 2 090 ₽ / мес`** | **152-ФЗ соблюдён** (обратимый `AiPrivacySession` + Pixel PII Stripper; 0 ПДн за границу) |
| **Профиль 3A: `152-ФЗ РФ-Облако (Full Cloud)`** | `Silero VAD` → `Yandex SpeechKit v3` (`0.65 ₽/мин` × 2–9.5 мин) + `YandexGPT 5 Lite/Pro` (`~0.20 / 0.80 ₽ / 1k ток.`) + локальный ONNX (`0 ₽`) | **`1.90 ₽`** (диктовка 2 мин) — **`7.20 ₽`** (полный 35-мин Ambient) | **`2 280 – 8 640 ₽ / мес`** | **100% серверы РФ (Яндекс/Сбер)** |
| **Профиль 3B: `152-ФЗ РФ-Гибрид` (Лучшая экономика в РФ!)** | **Локальный `GigaAM v3 ONNX` (`0 ₽`)** + `YandexGPT 5 Lite / GigaChat` (`~0.55 ₽`) + локальный ONNX Vision (`0 ₽`) | **`0.55 ₽`** даже при 35-минутном непрерывном Ambient! | **`~660 ₽ / мес`** | **100% РФ**, 0 зарубежных вызовов, 0 затрат на платный STT! |
| **Профиль 4: `Enterprise BYOK`** | Любой ключ клиники (`Gemini / Anthropic / OpenAI / Yandex / GigaChat`) из `clinic_encrypted_secrets` | По прямому договору клиники | **`0 ₽` маржинального риска для DENTE** | Выбирает клиника |

> **Главный стратегический инсайт юнит-экономики:** в полном 35-минутном Ambient Scribe **75–85% себестоимости — это не LLM, а облачный STT!** Подключение локального **`GigaAM v3 ONNX` (MIT)** в десктопном/серверном Worker снижает стоимость полного РФ-контура в **12 раз** (`7.20 ₽ → 0.55 ₽` за приём) и делает DENTE недосягаемым по экономике на российском рынке!

### 6.3. Model-Aware Billing (`ai_usage_ledger`), Latency Budget и Graceful Degradation

1. **Честный подсчёт стоимости вместо заглушки `2/6 коп` (`aiQuotaService.ts:181-190`):**
   - Вводим `apps/api/src/ai/privacy/aiPricingTable.ts` с тарифами в **тысячных долях копейки на токен** (целочисленная арифметика `BIGINT` с округлением вверх до копейки) для `(provider, model)` раздельно по `uncachedPromptTokens`, `cachedPromptTokens`, `completionTokens`, `audioSeconds`.
   - Локальные провайдеры (`ollama`, `gigaam_local`, `whisper_local`, `local_onnx_vision`) всегда пишут `estimatedCostKopecks = 0` и **НЕ списываются** из платной месячной токен-квоты SaaS (отражаются в `ai_usage_ledger` с флагом `isLocal: true` только для телеметрии).
   - Расширяем `ai_usage_ledger` (`DDL 0320`) полями `cached_prompt_tokens`, `latency_ms`, `routing_tier`, `cost_bucket`, `visit_id` (nullable) — владелец клиники в `S4` видит не абстрактные «142 000 токенов», а живой бизнес-отчёт: *«За ноябрь: 890 приёмов с ИИ · средняя цена 0.62 ₽/приём · экономия кэша 84% · найдено пропущенных позиций в сметах на 48 500 ₽»*.
2. **Целевой Latency Budget у кресла (жертвовать скоростью ради лишней красоты запрещено):**

| Операция у кресла | Целевой p50 | Целевой p95 | Жёсткий таймаут / Fallback |
|---|---|---|---|
| Открытие снимка ОПТГ / RVG в Darkroom | `< 20 мс` | `< 35 мс` | 0 зависимостей от ИИ |
| Показ оверлея ONNX по нажатию `V` (после фонового pre-inference) | **`0 мс`** | **`< 16 мс`** (1 кадр) | — |
| On-demand ONNX-детекция (`D-FINE`, DirectML / AVX2 CPU) | `180–450 мс` | `1 200 мс` (`potato` CPU) | `4 000 мс` → тихий отказ без зависания UI |
| Локальный фонетический нормализатор + Ярус 0 (зубы FDI) | `< 3 мс` | `< 10 мс` | 100% детерминизм |
| Первый токен потокового ответа `<DentaAssistantDrawer>` (Lite / Smart) | `350 / 700 мс` | `900 / 1 800 мс` | `8 с / 25 с` → `Deterministic Fallback` |
| Инкрементальная дельта Ambient Scribe + живой прайс (`pg_trgm`) | `650 мс` | `1 400 мс` | Локальный regex-предпросмотр работает мгновенно |
| 30-секундный генератор 3-Tier Плана лечения (Эконом / Оптимум / Премиум) | `3.5 с` | `7.0 с` | Потоковый рендер карточек по мере генерации |

3. **Лестница Graceful Degradation (0 «белых экранов» и 0 блокировок приёма при 429 / отвале сети):**
   - **Шаг 1 (429 / 503 на ключе):** мгновенная ротация ключа в `KeyPoolManager` + `OutboundCircuitBreaker`.
   - **Шаг 2 (402 / перегрузка модели):** автоматический спуск по каскаду (`Smart → Lite → Резерв Groq/РФ`) с сохранением `AiPrivacySession`.
   - **Шаг 3 (Исчерпана квота клиники / пропал интернет):**
     * *Vision:* Stage 1 локальный Apache-2.0 ONNX продолжает работать на **100% офлайн**.
     * *Голос:* `Gemini Live` / `SpeechKit` при **отвале сети** бесшовно переключается строго на локальный **`GigaAM v3` / `sherpa-onnx` / `Apple Speech`** (если установлен); важно честно учитывать, что браузерный `webkitSpeechRecognition` при отсутствии интернета НЕ работает (он ходит в облако Google) — поэтому без локального пакета речи показывается тихая метка *«Нет сети: используйте клавиатурный ввод и шаблоны нормы»*!
     * *Агент:* `runDeterministicClinicalFallback` (`reactFallbackRunner.ts`) честно выполняет команды зубной формулы, расписания и шаблонов нормы; в шапке `AmbientVisitBar` спокойная метка «Автономный режим» (0 панических попапов и 0 дев-жаргона!).
4. **Единый 152-ФЗ & Vault Контур (закрытие пробела `rfSttProviders.ts`):**
   - Все API-ключи и OAuth-секреты (`ai.voice.speechkit_api_key`, `ai.voice.salutespeech_client_secret`, `ai.llm.yandex_api_key`, `ai.llm.yandex_folder_id`, `ai.llm.gigachat_credentials`, `ai.copilot.byok_api_key`) резолвятся строго в каскаде **`ClinicSecretVaultService (user → branch → org)` → `process.env`**, с единым OAuth2 Token Cache (`BoundedTtlMap` с ранним refresh за 60 с до истечения) для **и GigaChat, и SaluteSpeech**.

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

### 7.1. 30-секундный генератор 3-Tier Планов лечения (`Эконом / Оптимум / Премиум`) из ОПТГ + голоса

Самая высокая точка окупаемости CRM в частной стоматологии — первичная консультация. Сегодня составление комплексного плана на 3 варианта вручную отнимает у врача `15–25 минут`, из-за чего пациенты уходят «подумать» без понятной сметы.

**Целевой сквозной сценарий (30 секунд от снимка до презентации на 2-м мониторе):**
1. **Вход (без ручного заполнения таблиц):**
   - `Stage 1 Dental Vision` / обзорный JSON ОПТГ-батча (`§3.7`: `teeth[]` + беззубые зоны + `draftTreatmentPlanCandidates[]`, уже готовый после поступления снимка с томографа `H1/H2`) даёт карту зубов + обнаруженные зоны внимания;
   - Врач тратит `15 секунд` на голосовое резюме в `AmbientVisitBar`: *«16 глубокий кариес, 24 перелечить два канала под коронку, 36 на удаление и имплантация, вверху нужна профгигиена»*.
2. **Синтез (`POST /api/ai/treatment-plan/synthesize-3tier`, `defineStreamRoute`):**
   - **Короткая `runReadTx`:** забирает активный прайс `service_catalog_items` (включая `tier_prices` и `price_kopecks BIGINT`), `DoctorClinicalStyleProfile` (любимые системы имплантов/коронок/композитов врача) и подтверждённые находки Vision.
   - **LLM-синтезатор (с 152-ФЗ `AiPrivacySession`):** группирует лечение по клинически правильной очередности этапов (`Этап 1: Гигиена и снятие боли` → `Этап 2: Терапия и эндодонтия` → `Этап 3: Хирургия и имплантация` → `Этап 4: Ортопедия`) и для каждой позиции формирует **только ссылки на реальные `serviceId` из прайса клиники** (полный запрет на хардкод кейсов Мандата 8z и выдуманные цены!).
   - **Детерминированный калькулятор (`money.ts`, `*Kopecks BIGINT`):** рассчитывает 3 варианта (**Эконом / ★ Оптимум / Премиум**), число визитов, общую длительность, предварительный расчёт налогового вычета 13% НДФЛ (стык с `L1` КНД 1151156) и понятные пациенту объяснения преимуществ каждого варианта.
3. **Выход (быстрая презентация пациенту):**
   - План сразу открывается в [`PatientShowcaseStudio`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) (`F10-B`) синхронно с подсвеченным ОПТГ и 2.5D-формулой Wheeler;
   - Кнопка `Отправить пациенту` выдаёт QR / Telegram / WhatsApp-ссылку на публичный бюджет, а неподписанный план автоматически попадает в воронку дожима `abandonedTreatmentHunterDaemon` (`R1`).

### 7.2. Специализированные клинические ассистенты (v2.5 / v3)

Поверх единого ядра (без создания отдельных «ботов» в UI — всё внутри одного соло-ассистента DENTA, адаптирующегося по специализации врача из `doctor_preferences.specialty`):
- **Пародонтолог — Hands-Free Голосовая Пародонтограмма:** в перчатках с пародонтальным зондом врач не может касаться мыши. Голосовой детерминированный режим Яруса 0 (`< 5 мс`, `0 ₽`) парсит быстрые диктовки серии глубин карманов (`«шестнадцатый вестибулярно три четыре пять, нёбно три три четыре, кровоточивость дистально, подвижность один»`) напрямую в 6-точечную матрицу пародонтограммы с автоматическим переходом на следующий зуб.
- **Хирург-имплантолог — 2.5D MPR КЛКТ-Планировщик:** на выбранном кросс-секционном срезе КЛКТ (`DentalUniversal3DViewer`) ИИ помогает измерить высоту кости до нижнечелюстного канала / синуса (с опорой на `PixelSpacing`), подбирает типоразмеры из `implant_catalog_items` клиники и собирает черновик хирургического протокола + паспорта имплантата.
- **Ортодонт — Активация и фотопротокол в динамике:** голосовой дневник смены дуг/элайнеров/эластиков + автоматическое выравнивание серии фотографий улыбки по межзрачковой линии для наглядного таймлайна прогресса пациента.
- **Телемедицинский КТ-бриф (`TeleDentistry КТ-презентация`) для иногородних/вторичных пациентов:** врач за 60 секунд выбирает 2–3 ключевых среза КТ/ОПТГ, добавляет короткую голосовую расшифровку («почему нужен синус-лифтинг и 2 имплантата на 36–37») и 3-Tier смету → пациент получает безопасную ссылку в личный кабинет под брендом клиники (`V3-F6`), смотрит наглядный разбор дома с семьёй и бронирует дату операции.
- **Промышленный массив `1 142` клинических протоколов, `628` МКБ-10 и `107` СОП (`FEATURES_REGISTRY` #474/#476/#477):** индексируется через `pg_trgm` прямо при старте клиники в качестве стандартной библиотеки пресетов дневника, связок с 3-Tier планами и встроенных `agent_skills` (`AI_CONFIGURATOR...`), чтобы врач с первой минуты работал голосом без ручного набивания шаблонов с нуля.

### 7.3. Автоматический контроль качества снимков и фотопротокола (`ImagingQualityGate`)

Брак на этапе съёмки (смазанный RVG, обрезанная верхушка корня, пересвеченная ОПТГ, расфокус интраорального фото) обнаруживается слишком поздно — когда пациент уже ушёл.
- **`ImagingQualityGate` (`< 40 мс`, чистый `sharp` + детерминированная геометрия, `0 ₽`, 100% локально):** запускается синхронно в конце `dicomStudyIngestService` (`H1/H2`) и при загрузке фото в `ClinicalPhotoProtocolModal` (`F6`).
- **4 объективных метрики без галлюцинаций:**
  1. *Экспозиция и клиппинг:* доля пикселей в чистом чёрном (`<= 3`) и чистом белом (`>= 252`) внутри активной области — выявляет засвет/недосвет датчика.
  2. *Резкость (Variance of Laplacian):* выявляет смаз движения головы на ОПТГ или расфокус камеры телефона на фотопротоколе.
  3. *Геометрия кадра (совместно с Stage 1 ONNX):* если бокс корня целевого зуба касается границы кадра (`y < 0.02` или `y + h > 0.98`), выводится тихий бейдж «Возможно срезан апекс — проверьте снимок».
  4. *Кадрирование фотопротокола:* проверка ориентации и заполнения кадра для 6 стандартных ракурсов.
- *Поведение:* исключительно пассивный бейдж (зелёный = норма → **`0px` визуального шума** по Вопросу Реальности №2!; жёлтый предупреждающий бейдж появляется **только** при реальном браке кадра).

#### 7.3.1. Фоновый Confidence-Gated Анализатор Фотопротокола и Любых Снимков (`[USER-DIRECTIVE]`)
- **5-шаговый тихий конвейер при загрузке фото / прицельного / ОПТГ в карту пациента:**
  1. **Sanitize & Pre-Gate (локально, `< 40 мс`):** удаление EXIF с геолокацией/именем, оценка резкости и засвета.
  2. **Фоновая очередь (`defineStreamRoute` / `background_media_queue` с `concurrency = 1`, 0 блокировки интерфейса):** изображение (при необходимости с тонкой сеткой `0..1000`) отправляется в роль `photo_triage_vision` из манифеста; при ошибке сети выполняется максимум 1 повтор (без вечных циклов и блокировки карточки).
  3. **Маршрутизация строго по порогу уверенности (`confidence 0..1`):**
     - **`confidence >= 0.85` (Авто-действие):** тихая авто-привязка ракурса (`frontal_smile | upper_occlusal | lower_occlusal | lateral_left | lateral_right | periapical | ct_cross`) и номера зуба/сегмента FDI + компактная черновая подпись клинического комментария с кнопкой **`Отменить`** (`AiActionUndoLedger`); для внутриротовых ракурсов через зеркало (`occlusal` / `lateral`) фиксируется авто-флаг зеркальности `isMirroredThroughMirror` (плюс кнопка **`Отзеркалить`**), чтобы не перепутать стороны `16 ↔ 26`;
     - **`0.55 <= confidence < 0.85` (Вежливый вопрос без гадания):** на превью снимка появляется тихий немодальный чип уточнения (`«Подтвердить: зуб 36 или 37?»`) — сохранение карты не блокируется;
     - **`confidence < 0.55` или норма без значимой находки:** статус остаётся `без авторазметки` с **`0px` визуального шума** (`Вопросы Реальности №2`).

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

## Раздел 8. Сквозной UI/UX Clinical AI (Desktop / Chairside Tablet / Mobile) без дев-жаргона

Все точки входа ИИ подчиняются единому дизайн-канону DENTE (`GEMINI.md` 8d/8am/8ze/8zg): **спокойный клинический язык** (0 упоминаний `LLM`, `RAG`, `ReAct`, `BiDi`, `ONNX`, `WASM`, `API`, `<50 мс`, `Gemini`, `Whisper` в интерфейсе врача), **строго 1 Primary CTA `#0d9488` на экран/панель**, тач-цели `>= 44×44px` на планшете и смартфоне (работа в перчатках), `0` модальных матрёшек (`Max Modal Depth = 1`), `0px` визуального шума для 99% нормы.

| Поверхность UI | Компонент (SSOT) | Desktop (`1440×900`) | Chairside Tablet (`768–1180px`) & Mobile (`390×844`) | Ключевые интеракции и инварианты |
|---|---|---|---|---|
| **1. Фоновая диктовка визита** | [`AmbientVisitBar.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/AmbientVisitBar.tsx) (в `VisitViewPanel` и `MobileChairsideVisitWorkspace`) | Компактная полоса `44px` с индикатором живой речи, чипами ролей (`Врач` / `Пациент`), Ghost Staging и `Применить к приёму` / `Отменить` | Кнопка микрофона `>= 44×44px` в Thumb Zone; компактные чипы зубов/сметы; свайп-удаление лишнего чипа | Быстрое «Применить всё» (с `Idempotency-Key` UUIDv7) или автоприменение с `Ctrl+Z` / `Отменить`; клик по значку цитаты показывает **Linked Evidence**; 0 хардкодных `0 ₽` услуг (только живой прайс или явный пикер) |
| **2. Кабинет Ассистента** | [`DentaAssistantDrawer.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/DentaAssistantDrawer.tsx) | Правая шторка `580/620px` поверх рабочего экрана; сверху Segmented `[ Агент | Чат ]`, история тредов, настройки доверия и стиля | `BottomSheetSurface` `88dvh`, `rounded-t-[24px]`, Drag Handle, голосовой док внизу в Thumb Zone | Контекст активного пациента, зуба и визита гидрируется автоматически; Hard Lock действия рисуют чистую карточку подтверждения с diff и `Отменить` слева от Primary CTA |
| **3. Рентген-станция** | `RadiologyDarkroom` (`F11-B`) + новый `VisionOverlayLayer.tsx` + [`DicomAiFindingsDrawer.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/DicomAiFindingsDrawer.tsx) | Тёмное полотно `#090d0c`; кнопка `Подсветка снимка (V)` с тихим счётчиком `3 зоны` после фонового ONNX; боковая панель `360px` | Тач-жесты zoom/pan; тап по зоне на снимке открывает компактный нижний лист с кнопками `[В формулу]` / `[Отклонить]` | Открытие снимка `< 30 мс`; 0 всплывающих назойливых рамок без клика `V`; режим сравнения `2×1` показывает **Temporal Diff** («динамика очага −58%»); кнопка `Показать пациенту` транслирует чистый слой на 2-й экран |
| **4. 2.5D Одонтограмма** | `Odontogram Wheeler 2.5D` | Полупрозрачный Ghost-маркер на зубах из голоса или снимка (`клик → принять/отклонить`) | Пакетное выделение зубов + 1 кнопка `Оформить по выбранным` | Строгая изоляция SVG `#id` через `useId()`; пакетный батч `targetTeeth[]` без поштучного кликанья |
| **5. Презентация пациенту** | `PatientShowcaseStudio` (`F10-B`) | 2-й монитор / полноэкранный режим: слева снимок со слоем пациента, справа синхронная формула Wheeler + 3-Tier План (`Эконом / ★ Оптимум / Премиум`) | На планшете в руках пациента (`TabletPatientHandoffOverlay`, `F6`): Segmented переключение тарифов + крупная понятная визуализация без цен закупки и врачебных шифров | Клик по зоне на снимке синхронно подсвечивает зуб и строку сметы; мгновенная отправка QR/ссылки пациенту |
| **6. Центр настроек ИИ и Экономики** | `SettingsAiTab` (`S4`) + [`DoctorVoiceStyleCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/clinicalAiPersonalize/DoctorVoiceStyleCard.tsx) | Быстрый выбор профиля (`Локальный 0 ₽` / `РФ 152-ФЗ` / `Обезличенное облако` / `Свой ключ`), прогресс скачивания локальных моделей, живые тестеры, дашборд экономии и контроля автообученного стиля врача | Apple HIG Grouped List Cards (`S5-B`) | Технические URL/ключи спрятаны в секцию администратора; врач видит только человеческие переключатели и прозрачный список «Что ассистент запомнил о вашем стиле» |

---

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

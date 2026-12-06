# 💰 DENTE CRM — AI Revenue, Retention & Omnichannel Autopilot Blueprint (`v2-Horizon`, Волны `R1 → R6`)

> **Статус документа:** Канонический архитектурный чертёж v2.1 (полный контракт исполнения для субагентов-исполнителей `R1-Delta → R6`, актуализирован после живой ревизии `04.12.2026`).
> **Базовая точка живого аудита (AS-IS):** `HEAD = a8290c3294` (`2026-12-04`, ветка `main`, PostgreSQL 18 + Fastify + Drizzle ORM + React 19).
> **Прогресс исполнения:** **`R1` (`eba5c6b80c`, 03.12.2026) ✅ MERGED** — закрыты 12 критических багов `REV-BUG-01..12` (`180/180` тестов, `api tsc = 0`); повторная живая ревизия `04.12.2026` (`HEAD = a8290c3294`) подтвердила, что все **4 корневых системных разрыва `R1-DELTA-01..04`** по-прежнему открыты в бою, плюс верифицирован **5-й живой разрыв `R1-DELTA-05`** (`Link Preview Bot Trap` на `GET /api/p/:code` в `publicAppointmentActions.ts:478-482` и интеграция с `public_route_index` из `0316 V2.9-B`, см. Раздел 1.3). Закрываются первыми на старте `R2` до выхода Автопилота в продуктивную эксплуатацию.
> **Владение доменом:** Сквозная «машина денег и удержания клиники» — Охотник за зависшими планами и этапами лечения, высокодоходные клинические петли возврата (готовые работы ЗТЛ `0318`, остеоинтеграция имплантатов, деликатный `Post-Op Care Loop` `D+1`/`D+7`), Smart Waitlist Gap-Filler с микро-аукционом «Беру», No-Show Killer + Белый Репутационный Щит (1–5★), Телефония АТС и AI Speech-to-Booking (`Pre-STT Spam/IVR/Staff Filter`), 24/7 Lite Receptionist с нулевым расходом токенов (`FaqZeroTokenResolver` + анти-зацикливание + защита от промпт-инъекций), Межфилиальная и семейная Лояльность 2.0 (стык с `0317 V3-B1` и `54-ФЗ` тег `1215`), Telegram-пульт владельца/куратора/врача, Единый Омниканальный Движок (`RevenueDispatchGate`) с анти-баном мессенджеров и комплаенсом РФ (`38-ФЗ` / `152-ФЗ` / `323-ФЗ` / `ЗоЗПП`).
> **Стыковка со стратегическими планами `v2-horizon` (живая реальность `04.12.2026`, `HEAD = a8290c3294`):**
> - [00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — сквозная очередь `Эшелон 0 → 5`; **живой реестр `apps/api/drizzle/` на `04.12.2026`:** `0000_canonical_baseline.sql` (`ROT-014 ✅`), `0315_b8_dms_claims_and_licensing.sql` (`B8 ✅`), `0316_v29_cleanup_phantom_tables_and_public_route_index.sql` (`V2.9-B ✅`), `0317_v3_b1_multi_branch_hq_and_clearing.sql` (`V3-B1 ✅`), `0318_v3_b2_dental_lab_b2b_exchange.sql` (`V3-B2 ✅`), и уже созданный на диске `0319_v3_b3_unit_margin_supply_and_edo.sql` (`V3-B3 🔒`) → **все миграции `R2–R6` закреплены в линейных слотах `0325–0326`** (`0` коллизий с `0315..0324`!).
> - [BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) & [02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md) — `B2` (`routeFactories = 0` нарушений ✅), `B3-B` (`*Kopecks BIGINT`, `payroll_clawback_adjustments` ✅), `B4` (`sync_change_log` ✅), **`B5` ✅** (`AiPrivacyFirewall`/`AiPrivacySession`, `OutboundCircuitBreakerRegistry`, `ai_usage_ledger`, `proactive_clinical_alerts`, `system_background_jobs`), `V2.9-B ✅` (`0316` `public_route_index` без лишнего `withSuperuserBypass`), **`V3-B1 ✅`** (`0317` `clinics.legal_inn` + `inter_branch_clearing_entries` с `54-ФЗ` `INN Shield`), **`V3-B2 ✅`** (`0318` `dental_lab_partners` + `lab_orders.linked_appointment_id`), `H1+H2 ✅` (честный СБП `SberbankClient` для депозитов High-Risk No-Show).
> - [RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md) — **`L1` ✅** (`e05df1ffe4`): раздельные согласия `marketingAndDisseminationConsents` (156-ФЗ / 38-ФЗ), `scope: "service"` для клинических реколлов, двухконтурная гарантийная матрица (без нарушения ст. 16 ЗоЗПП РФ), справка 13% НДФЛ КНД 1151156 (Код 1 / Код 2).
> - [ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md) — **`S1-A/B` ✅** (`SETTINGS_REGISTRY`, `KeyRing v1:<kid>:`, `ClinicSecretVaultService`), **`S3-A` ✅** (`SettingsWorkspaceShell` 9 секций), **`S4-A` ✅** (`04.12.2026`), `S4-B` (`10 connection testers`).
> - [FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) — **`F2-A/B/C` ✅** (`components/ui/`, 6-слойный CSS DAG), **`F5` ✅** (`<DentaAssistantDrawer>` + `<AmbientVisitBar>` + Gemini Voice), **`F9-B` ✅** (`6054b4abc8`, `ui/charts/`, `CuratorConversionFunnel`, `MarketingAttributionDashboard`), **`F10-B` ✅** (`50b748de8e`, `ClinicBrandingProvider`, `PatientShowcaseStudio`, `PublicBudgetSignPage → 266L`), **`F11-B`** (3-колоночный чат `OmnichannelOperatorDeskView` + `PatientChatContextPane`).

---

## Мастер-оглавление (TOC)

- **[Раздел 0. Executive Summary, бизнес-математика (+15–35% выручки) и архитектура Единого Движка Дохода](#раздел-0-executive-summary-бизнес-математика-1535-выручки-и-архитектура-единого-движка-дохода)**
  - [0.1. Зачем клиника реально покупает DENTE CRM](#01-зачем-клиника-реально-покупает-dente-crm)
  - [0.2. Бизнес-математика возврата инвестиций (ROI) по сегментам клиник](#02-бизнес-математика-возврата-инвестиций-roi-по-сегментам-клиник)
  - [0.3. Архитектура Единого Движка Дохода (`Unified Revenue Autopilot Engine`)](#03-архитектура-единого-движка-дохода-unified-revenue-autopilot-engine)
  - [0.4. Пять нерушимых инженерно-юридических законов Автопилота](#04-пять-нерушимых-инженерно-юридических-законов-автопилота)
  - [0.5. Соло-суверенитет (`solo_doctor`, 1–3 кресла): Автопилот как «цифровой куратор»](#05-соло-суверенитет-solo_doctor-13-кресла-автопилот-как-цифровой-куратор)
- **[Раздел 1. Актуальный аудит живого кода (`HEAD = a8290c3294`, `04.12.2026`, Дельта `R1` `eba5c6b80c`)](#раздел-1-актуальный-аудит-живого-кода-head--a8290c3294-04122026-дельта-r1-eba5c6b80c)**
  - [1.1. Сводная матрица зрелости 6 контуров после слияния `R1`](#11-сводная-матрица-зрелости-6-контуров-после-слияния-r1)
  - [1.2. Здоровое промышленное ядро (расширять, не клонировать)](#12-здоровое-промышленное-ядро-расширять-не-клонировать)
  - [1.3. Верификация `R1` (`eba5c6b80c`) на `04.12.2026` и 5 корневых архитектурных разрывов `R1-DELTA-01..05`](#13-верификация-r1-eba5c6b80c-на-04122026-и-5-корневых-архитектурных-разрывов-r1-delta-0105)
- **[Раздел 2. Охотник за «зависшими» планами лечения (150–400К ₽) и ИИ-дожим](#раздел-2-охотник-за-зависшими-планами-лечения-150400к--и-ии-дожим)**
- **[Раздел 3. Smart Waitlist Gap-Filler: автозаполнение «дыр» отмен и атомарная гонка «Беру»](#раздел-3-smart-waitlist-gap-filler-автозаполнение-дыр-отмен-и-атомарная-гонка-беру)**
- **[Раздел 4. No-Show Killer + Белый Репутационный Щит (1–5★ NPS) + Анти-накрутка площадок](#раздел-4-no-show-killer--белый-репутационный-щит-15-nps--анти-накрутка-площадок)**
- **[Раздел 5. Телефония АТС и AI Speech-to-Booking (Mango / UIS / Novofon / Zadarma / Asterisk)](#раздел-5-телефония-атс-и-ai-speech-to-booking-mango--uis--novofon--zadarma--asterisk)**
- **[Раздел 6. Telegram-пульт владельца, куратора и врача (`Owner & Staff Cockpit 2.0`)](#раздел-6-telegram-пульт-владельца-куратора-и-врача-owner--staff-cockpit-20)**
- **[Раздел 7. Единый Омниканальный Движок (`RevenueDispatchGate`), Комплаенс РФ (38-ФЗ / 152-ФЗ / 323-ФЗ), Анти-бан, Экономия Токенов и Честная Атрибуция](#раздел-7-единый-омниканальный-движок-revenuedispatchgate-комплаенс-рф-38-фз--152-фз--323-фз-анти-бан-экономия-токенов-и-честная-атрибуция)**
- **[Раздел 8. Прорывные Growth-направления «Машины Денег» (Recall+Гарантия, ЗТЛ & Остеоинтеграция, `Post-Op Care Loop`, Межфилиальная Лояльность 2.0, Спящая база, 24/7 Lite Receptionist)](#раздел-8-прорывные-growth-направления-машины-денег-recallгарантия-зтл--остеоинтеграция-post-op-care-loop-межфилиальная-лояльность-20-спящая-база-247-lite-receptionist)**
- **[Раздел 9. Frontend UX & Центр управления «Автопилот выручки» (Стык с `F2`, `F5`, `F9-B`, `F10-B`, `F11-B` и `S3/S4`)](#раздел-9-frontend-ux--центр-управления-автопилот-выручки-стык-с-f2-f5-f9-b-f10-b-f11-b-и-s3s4)**
- **[Раздел 10. Мастер-План Исполнения (`R1-Delta → R2 → R3 → R4 → R5 → R6`): PG18 DDL `0325–0326`, API/Zod, Очереди и Анти-Ошибки](#раздел-10-мастер-план-исполнения-r1-delta--r2--r3--r4--r5--r6-pg18-ddl-03250326-apizod-очереди-и-анти-ошибки)**

---

## Раздел 0. Executive Summary, бизнес-математика (+15–35% выручки) и архитектура Единого Движка Дохода

### 0.1. Зачем клиника реально покупает DENTE CRM

Владелец частной стоматологии на 1–5 кресел и соло-врач на аренде **не покупают CRM ради электронного учёта бумажек**. Бумажки — это обязательная гигиена, за которую клиника платит минимум. Клиника с радостью платит за DENTE CRM и никогда не уходит к конкурентам тогда, когда DENTE **доказуемо приносит +15–35% дополнительной чистой выручки каждый месяц без единого рубля допрасходов на рекламу**, закрывая шесть хронических «дыр», куда сегодня утекает 30–45% уже привлечённого пациентопотока:

1. **«Зависшие» комплексные планы лечения (150 000–400 000 ₽) и обрывы между этапами:** пациент получил смету, сказал «подумаю» и пропал — либо снял боль / приживил имплантат и не дошёл до ортопедической коронки. В 70% клиник РФ (и 95% соло-кабинетов) системного пошагового дожима нет.
2. **Пустые «дыры» в расписании после отмен и неявок:** пациент отменил запись за 3 часа до приёма (или нажал «Отменить» вечером в 22:30). Администратор физически не успевает обзвонить 15 человек из листа ожидания, а соло-врач в перчатках у кресла вообще не видит отмену до вечера. Каждый пустой час кресла — **8 000–25 000 ₽ безвозвратно сгоревшей маржи**.
3. **Неявки (No-Show) и незащищённая репутация на картах:** без риск-адаптивного каскада подтверждений и мягкого депозита неявки съедают **8–14% слотов**. Один вовремя не перехваченный конфликтный пациент ставит `1★` на Яндекс.Картах / ПроДокторов — и клиника теряет **10–20 первичных обращений в месяц**, хотя 80% негатива решается личным звонком главврача за 15–60 минут после приёма.
4. **Пропущенные и «слитые» звонки администратором:** первичный звонок из рекламы стоит 2 500–6 000 ₽. В час пик 12–20% звонков пропускаются; ещё 30–40% «сливаются» на ресепшене фразой «коронка от 45 тысяч, до свидания» без предложения консультации и слота. Без перехвата за 60 секунд и AI-разбора звонков рекламный бюджет сгорает.
5. **Спящая база и «мёртвые» гарантийные осмотры:** клиники тратят сотни тысяч рублей на привлечение новых лидов, пока 60–75% уже лояльных пролеченных пациентов не возвращаются на 6-месячную профгигиену, плановый осмотр для сохранения расширенной гарантии или справку на возврат 13% НДФЛ.
6. **Слепое управление владельцем:** собственник узнаёт о просадке загрузки кресел, росте отмен, кассовом расхождении или зависших планах в конце месяца от бухгалтера, когда деньги уже потеряны — вместо 30-секундного пульса в Telegram в 21:00 и мгновенных реалтайм-алертов аномалий.

> **Ключевой вывод живого аудита на `HEAD = a8290c3294` (`04.12.2026`):** за 2–4 декабря сделан колоссальный фундамент — слиты `B5` (`AiPrivacyFirewall`, `OutboundCircuitBreaker`, `proactive_clinical_alerts`), `L1` (юридический щит согласий 38-ФЗ/156-ФЗ, гарантии, КНД 1151156), `F9-B` (графики и воронка куратора), `F10-B` (`50b748de8e`, `ClinicBrandingProvider` + `PatientShowcaseStudio` + `PublicBudgetSignPage`), `S1/S3-A/S4-A`, `H1+H2` (честный СБП), `V2.9-B` (`0316` `public_route_index`), `V3-B1` (`0317` мультифилиальный клиринг `54-ФЗ` ИНН), `V3-B2` (`0318` цифровой ЗТЛ-обмен) и **`R1` (`eba5c6b80c`)**, закрывший 12 острых багов `REV-BUG-01..12`.
> **Однако Автопилот на `04.12.2026` всё ещё находится на стадии «реактивных скриптов без долговечного ядра»:** основные системные разрывы (`R1-DELTA-01..04`) частично или полностью открыты в живом коде — в `serverModules/index.ts:213` уже добавлена очередь `"revenue_autopilot"`, но всё ещё отсутствует `"telephony_stt"` (`concurrency: 1`), нет универсального `RevenueDispatchGate` с умным выбором канала и персистентным `reply_markup_json`, `R1-DELTA-05` (`GET → POST` на `/api/p/:code`) уже закрыт в `publicAppointmentActions.ts:514,662`, но остаётся обязательным для нового `/api/g/:shortCode`, нет долговечных конечных автоматов (`DDL 0325–0326`) и честного леджера атрибуции выручки. Настоящий чертёж проектирует переход от набора хендлеров к **промышленной, самодостаточной «Машине Денег»**.

---

### 0.2. Бизнес-математика возврата инвестиций (ROI) по сегментам клиник

Консервативная расчётная модель (минимальные реалистичные коэффициенты конверсии в частной стоматологии РФ):

| Контур Автопилота | Соло-врач (1–2 кресла, ~600К ₽/мес) | Клиника (3–5 кресел, ~3.0М ₽/мес) | Сеть (10+ кресел, ~10М ₽/мес) | Источник факта в БД (Честная атрибуция) |
|---|---|---|---|---|
| **1. Охотник за планами и этапами** | +1 план × 90К ₽ = **+90 000 ₽** | +3 плана × 160К ₽ = **+480 000 ₽** | +10 планов × 180К ₽ = **+1 800 000 ₽** | `payments.amount_kopecks` по `treatment_plans.id` после `autopilot_sequences` |
| **2. Smart Waitlist Gap-Filler** | +5 «дыр» × 8К ₽ = **+40 000 ₽** | +20 «дыр» × 10К ₽ = **+200 000 ₽** | +70 «дыр» × 11К ₽ = **+770 000 ₽** | `payments.amount_kopecks` по `appointments.id` из `slot_offer_claims (status='won')` |
| **3. No-Show Killer + Белый 1–5★ Щит** | −3 неявки × 9К ₽ = **+27 000 ₽** | −15 неявок × 10К ₽ = **+150 000 ₽** | −50 неявок × 11К ₽ = **+550 000 ₽** | Снижение `no_show %` + перехваченные `nps_feedback_responses (1–3★)` |
| **4. Speech-to-Booking + Перехват звонков** | +4 пропущенных × 7К ₽ = **+28 000 ₽** | +12 звонков × 11К ₽ = **+132 000 ₽** | +40 звонков × 12К ₽ = **+480 000 ₽** | `payments` по визитам из `call_ai_analyses` / `missed_call_intercept` |
| **5. Recall+Гарантия / Спящая база / Рефералы** | +4 возврата × 7К ₽ = **+28 000 ₽** | +18 возвратов × 8К ₽ = **+144 000 ₽** | +65 возвратов × 9К ₽ = **+585 000 ₽** | `payments` по визитам из `recall_sequence` / `referral_reward` |
| **6. Telegram-пульт владельца** | Контроль кассы/планов без ручного отчёта | Предотвращение утечек и отмен день в день | Межфилиальный контроль в 21:00 | Операционная скорость реакции (`ack_latency_sec`) |
| **ИТОГО консервативный эффект / мес** | **+213 000 ₽ (+35.5%)** | **+1 106 000 ₽ (+36.9%)** | **+4 185 000 ₽ (+41.9%)** | **100% привязка к оплаченным чекам PG18 за вычетом возвратов!** |

> **Закон Честной Атрибуции (Zero-Fake-ROI & Zero Double-Counting):** счётчик «Заработано автопилотом за месяц» в CRM и Telegram-дайджесте **никогда не придумывает средние чеки и не суммирует один и тот же платёж дважды**. Он агрегирует исключительно фактические `payments.amount_kopecks` (`status = 'paid'`, минус `refunded`), связанные в окне атрибуции с `revenue_attribution_events` (сумма долей по одному `payment_id` всегда `<= 100%`), и позволяет владельцу сразу раскрыть **подтверждающий реестр конкретных оплаченных чеков**. Прогнозная сумма *упущенной* выручки (по слитым звонкам или зависшим планам) всегда показывается в отдельной метрике «Потенциал в работе», а не смешивается с фактом в кассе.

---

### 0.3. Архитектура Единого Движка Дохода (`Unified Revenue Autopilot Engine`)

Вся «Машина Денег» строится поверх **4 универсальных системных слоёв на чистом PostgreSQL 18 (`FOR UPDATE SKIP LOCKED`, 0 Redis/Kafka)** — вместо зоопарка независимых скриптов, каждый из которых изобретает собственный транспорт и лимиты:

```mermaid
flowchart TB
    subgraph Triggers["Слой 1. Событийные и расписанные триггеры (PG18 / Webhooks / Domain Events)"]
        T1["План Draft/Proposed/Active\n+ viewedAt сметы + PriceFreeze T-72h"]
        T2["Единый хук отмены слота\n(CRM + /api/p/:code + Бот)"]
        T3["Таймлайн визита (T-48h/24h/3h)\n+ Завершение (+2ч NPS)\n+ 6-мес Гарантия/Recall"]
        T4["АТС Вебхуки\n(Missed 60s; Ended + Audio -> STT)"]
        T5["Часы клиники (clinics.timezone)\n08:30 / 21:00 + Алерты аномалий"]
    end

    subgraph Engines["Слой 2. Доменные Автоматы (Durable State Machines в PG18)"]
        E1["PlanHunterEngine\n(autopilot_sequences + AI по прайсу)"]
        E2["WaitlistGapFillerEngine\n(waitlist_slot_offers + Micro-Auction)"]
        E3["NoShowAndReputationEngine\n(Risk-Cascade + СБП-депозит + 1-5★ Щит)"]
        E4["CallIntelligenceEngine\n(Stream STT + AiPrivacySession + Rescue)"]
        E5["GrowthAndRecallEngine\n(Гарантийный Recall + Спящая база + Рефералы)"]
        E6["OwnerCockpitEngine\n(Per-TZ Digest + Anomaly Alerts + Mini App)"]
    end

    subgraph Gate["Слой 3. Единый Шлюз Отправки и Защиты — RevenueDispatchGate (MANDATORY)"]
        G1["SmartChannelResolver ('auto')\nВыбор живого канала: TG -> MAX -> WA -> VK -> SMS"]
        G2["PatientContactThrottle (P0..P3)\nЕдиные лимиты, Cooldown, Auto-Stop при ответе"]
        G3["Compliance & Secrecy Gate\nQuietHours (TZ) + 38-ФЗ (service vs marketing)\n+ 323-ФЗ ст.13 (Двухслойная приватность)"]
        G4["SmsBudgetGuard + A/B Variant Assigner\nКонтроль uis_sms_chat_quotas + стабильный сплит"]
    end

    subgraph Runtime["Слой 4. Персистентный Рантайм, Изоляция I/O и Честная Атрибуция"]
        Q1["communication_outbox\n(+ reply_markup_json + OutboundCircuitBreaker B5)"]
        Q2["system_background_jobs (TaskQueueService)\nОчереди: revenue_autopilot, telephony_stt (TX-Split)"]
        ATTR["revenue_attribution_events\n(100% связь с payments.amount_kopecks, 0 double-count)"]
    end

    T1 --> E1
    T2 --> E2
    T3 --> E3 & E5
    T4 --> E4
    T5 --> E6

    E1 & E2 & E3 & E4 & E5 --> G1
    G1 --> G2 --> G3 --> G4 --> Q1
    E4 & E6 --> Q2
    E6 --> Q1
    Q1 -.->|Callback / Click / Booking / Payment| ATTR
    E1 & E2 & E3 & E4 & E5 -.->|Touchpoint Event| ATTR
```

---

### 0.4. Пять нерушимых инженерно-юридических законов Автопилота

1. **Закон 1 — Единая дверь `RevenueDispatchGate` (0 обходов и 0 «бомбёжек» пациента):**
   - Ни один бизнес-сценарий Автопилота (кроме штатных пушей персоналу в `staffCockpit`) НЕ вызывает напрямую `sendTelegramTextMessage` / `sendWhatsappTextMessage` / `sendSms`. Все пациентские касания проходят через единый `RevenueDispatchGate` → `communication_outbox`.
   - Иерархия приоритетов `PatientContactThrottle` (общая на все контуры и ручные рассылки):
     - **P0 (`transactional_critical`):** ответ на `СТОП`/`СТАРТ`, подтверждение только что созданной брони, ответ на нажатие «Беру слот», СБП-чек/ссылка по прямому запросу — проходит всегда (защита от зацикливания `<= 10/сут`).
     - **P1 (`service_urgent`):** напоминания о визите, автоответ на пропущенный звонок за 60с, оффер горящего окна из листа ожидания — подчиняется `dailyLimitPerPatient` (по умолчанию `3/сут`), в тихие часы откладывается (`defer`) до утра (исключение: мгновенный автоответ на только что совершённый пациентом звонок в нерабочее время — «Клиника откроется в 09:00, записаться онлайн можно сейчас»).
     - **P2 (`retention_care`):** дожим зависшего плана/этапа, пост-визитный NPS 1–5★, напоминание о 6-месячном осмотре для сохранения расширенной гарантии, готовность справки 13% НДФЛ — **не более 1 проактивного касания в 48 часов и не более 2 в 7 дней**; мгновенный `Auto-Stop`, как только пациент записался, оплатил, вступил в диалог с оператором (`ChatTakeover`) или написал `СТОП`.
     - **P3 (`marketing_recall`):** приглашения на профгигиену/реактивацию спящей базы, реферальные акции, спецпредложения — **строго только при наличии отдельного активного согласия `scope = 'marketing', state = 'granted'`** (`L1` `marketingAndDisseminationConsents.ts`, ст. 18 ч. 1 ФЗ № 38-ФЗ — штраф до 500 000 ₽ по ч. 4.1 ст. 14.3 КоАП РФ!), жёсткий `suppress` в тихие часы, не чаще 1 раза в 14 дней.
2. **Закон 2 — Двухслойная приватность 323-ФЗ ст. 13 и контур 152-ФЗ:**
   - **Открытый транспорт (MAX / Telegram / WhatsApp / VK / SMS):** только нейтральный сервисный контекст (имя клиники, врач, время, факт подготовленного расчёта или планового визита, безопасные сервисные кнопки). **0 диагнозов, 0 кодов МКБ-10, 0 хирургических/инвазивных процедур и препаратов.**
   - **Защищённый слой (2FA `PublicBudgetSignPage` / Личный кабинет / Telegram Mini App с верификацией):** полная 3-Tier смета, этапы, зубы, договоры, справки НДФЛ и чеки.
   - **AI & STT 152-ФЗ (ст. 10/12):** любой текст звонка/чата перед отправкой во внешнюю LLM проходит через обратимую псевдонимизацию **`AiPrivacySession` (`apps/api/src/ai/privacy/aiPrivacyFirewall.ts`, волна `B5`)**; для клиник со строгим режимом локализации доступен 100% РФ/on-prem контур (`GigaAM v3 ONNX` / `sherpa-onnx` / `whisper.cpp base` + `DentalLexiconNormalizer` + `YandexGPT` / `GigaChat` / `Ollama`), а все облачные маршруты резолвятся строго через динамический подписанный `ModelManifestV2` и `Sealed AI Gateway Relay` (`CLINICAL_AI_BRAIN §2.6.1 & §6.4`) с честным статусом при недоступности модели.
3. **Закон 3 — ACID-атомарность расписания, денег и TX-Split (`*Kopecks BIGINT` + `FORCE RLS`):**
   - Конкурентный захват слота в Gap-Filler защищён двойным барьером: `pg_advisory_xact_lock` + атомарный `UPDATE waitlist_slot_offers ... WHERE status = 'open' RETURNING *` + `executeBookingTransaction` (с 4D GIST exclusion constraints).
   - Все денежные колонки и контракты — **строго `BIGINT` в копейках (`*Kopecks`)**.
   - Все сетевые вызовы (мессенджеры, SMS, загрузка аудио АТС, STT, LLM) выполняются **строго вне транзакции PG18 (`TX-Split`)** и обёрнуты в **`OutboundCircuitBreakerRegistry` (`apps/api/src/lib/outboundCircuitBreaker.ts`, волна `B5`)**.
4. **Закон 4 — Время строго в часовом поясе клиники (`clinics.timezone`):**
   - Любые сутки выручки, утренний/вечерний дайджест, тихие часы, окна напоминаний и TTL офферов считаются через `clinics.timezone` (`clinicTimeZone()` + `extractWallTimePartsInTimeZone`). Ноль `new Date().getHours()` и ноль `T00:00:00.000Z`!
5. **Закон 5 — Ресурсная диета 4 ГБ ОЗУ / 5400 RPM HDD (Zero-Redis, Zero-OOM):**
   - 0 внешних брокеров: всё на `communication_outbox` + `system_background_jobs`.
   - Потоковое скачивание аудио АТС во временный файл с жёстким лимитом `<= 25 МБ`, `concurrency = 1` для STT, удаление temp-файла в `finally`, `BoundedTtlMap` для всех кэшей, `.unref()` на таймерах.

---

### 0.5. Соло-суверенитет (`solo_doctor`, 1–3 кресла): Автопилот как «цифровой куратор»

В режиме `organizations.clinic_mode === 'solo_doctor'` Автопилот не отключается, а **переключается в роль персонального цифрового помощника врача** (0px корпоративного шума — скрыты слова «Куратор», «Отдел продаж», «Скрипты администратора», ЗП и филиалы):

| Подсистема | Режим `clinic` / `network` (3–10+ кресел) | Режим `solo_doctor` (1–2 кресла, врач = всё в одном) |
|---|---|---|
| **Охотник за планами** | Эскалация горячих ответов и заявок на рассрочку → **Куратору / Администратору** (`CuratorDashboard`) | Эскалация лично **врачу в Telegram-кокпит** с кнопками `[Написать]` / `[Позвонить]`; сообщения от «Помощника доктора Петрова А.В.» |
| **Waitlist Gap-Filler** | Режимы: `assist_approval` (быстрое подтверждение админом) или `auto` | **`auto` по умолчанию:** врач в перчатках не успеет обзвонить лист ожидания — бот сам рассылает волну из 3 кандидатов, первый нажавший «Беру» занимает окно, врачу приходит тихий пуш «Окно 14:00 закрыто» |
| **No-Show & 1–5★ Щит** | `1–3★` → Главврачу + Управляющему (SLA-тикет + Telegram) | `1–3★` → **лично врачу в Telegram** за 10 сек с кнопкой `tel:` для личного звонка |
| **Телефония и Пропущенные** | Полная карточка звонка + матрица коучинга администраторов + автоперехват | Коучинг админов **скрыт (0px)**! Включён лёгкий **автоответчик на пропущенный за 60с** со ссылкой онлайн-записи, пока врач на приёме |
| **Telegram-пульт** | Раздельные пульты: Владелец (деньги/аномалии/филиалы), Куратор (планы), Врач (смена), Админ (холл) | **Единый компактный пульт Соло-врача:** 08:30 — план пациентов; 21:00 — чистая касса за день, закрытые автопилотом окна и горячие сметы |

---

## Раздел 1. Актуальный аудит живого кода (`HEAD = a8290c3294`, `04.12.2026`, Дельта `R1` `eba5c6b80c`)

Каждый вывод ниже подтверждён повторным прямым чтением живого кода `HEAD = a8290c3294` (`04.12.2026`), структурным графом `codebase-memory` (`trace_path` для `scheduleOnAppointmentSlotFreedInTx` — 5 callers подтверждены!), сверкой живой директории `apps/api/drizzle/` (`0315..0319`) и смежных волн `B5`, `L1`, `S1/S3/S4-A`, `F9-B`, `F10-B`, `H1+H2`, `V2.9-B`, `V3-B1`, `V3-B2`.

### 1.1. Сводная матрица зрелости 6 контуров после слияния `R1`

| № | Подсистема | Ключевые живые файлы (`HEAD = a8290c3294`, `04.12.2026`) | Статус после `R1` | Что реально работает сегодня | Главный системный разрыв до «Машины Денег» |
|---|---|---|---|---|---|
| **0** | **Транспорт, Политики, Тихие часы, 152-ФЗ** | `services/communications/dispatch/dispatcherCore.ts`, `services/communications/channelRouter.ts`, `services/communications/dispatchWorker.ts`, `deliveryPolicy.ts`, `optOut.ts`, `messengerIngestion.ts`, `lib/outboundCircuitBreaker.ts` (`B5`), `ai/privacy/aiPrivacyFirewall.ts` (`B5`) | **`[ЗДОРОВОЕ ЯДРО + 3 РАЗРЫВА]`** | Закрыты `REV-BUG-06/07`: передача `intent` в WABA, каскад на `not_configured`, проверка SMS-квоты, чтение per-tenant секретов из `ClinicSecretVaultService`. Готовы `B5` `OutboundCircuitBreaker` и `AiPrivacySession`, и `L1` `marketingAndDisseminationConsents`. | 1) Нет `RevenueDispatchGate` с выбором `channel: "auto"` — хардкод `channel: "telegram"` обрывает доставку на входе для пациентов без TG-связки; 2) `outboxReplyMarkupStore` (`dispatcherCore.ts:55-58`) живёт в RAM и теряет кнопки при рестарте/тихих часах; 3) `dispatchWorker.ts:318` всё ещё заперт за env-флагом `DENTE_COMMUNICATION_WORKER_ENABLED`, а `channelRouter.ts:202-215` читает legacy-ключи секретов и не обёрнут в `OutboundCircuitBreaker`. |
| **1** | **Охотник за «зависшими» планами и этапами** | `services/daemons/abandonedTreatmentHunterDaemon.ts`, `services/daemons/daemonJobRegistry.ts`, `services/telegram/planCloser/*`, `routes/publicBudgetRoutes.ts`, `routes/analytics/curator*` | **`[ПЕРЕПИСАНО ЯДРО / НЕТ STATE MACHINE]`** | Закрыты `REV-BUG-04/11`: снесён regex-мусор и фейки `55000 ₽`, сканер читает реальные `treatment_plans`/`stages`/`portal_budget_tokens`/`price_freeze_tokens` батчем без N+1; `planCloser` переведён на `*Kopecks` и `communicationOutbox`. | `plan_hunter_tick` шлёт одно и то же сообщение **каждый день** без шагов (нет таблицы `autopilot_sequences`, DDL `0325`), пропускает Воронку B (подписанные планы с зависшим этапом 2), хардкодит «рассрочку 0%» без проверки настроек и не имеет ИИ-консультанта по прайсу с `FaqZeroTokenResolver` и `PriceHallucinationGuard`. |
| **2** | **Smart Waitlist Gap-Filler** | `services/revenue/gapFiller/onAppointmentSlotFreed.ts`, `services/daemons/smartGapFillerService.ts`, `services/daemons/revenueTaskHandlers.ts`, `services/schedule/waitlistMatching.ts`, `routes/publicBooking/bookingMutationService.ts` | **`[ХУК ПОДКЛЮЧЁН / НЕТ АУКЦИОНА]`** | Закрыт `REV-BUG-08`: единый хук `scheduleOnAppointmentSlotFreedInTx` реально подключён во всех 3 точках отмены (CRM, `/api/p/:code`, бот — повторно проверено графом `trace_path` `04.12.2026`!). | 1) Очередь `"revenue_autopilot"` уже подключена (`serverModules/index.ts:213`), но `onAppointmentSlotFreed.ts:199` и `revenueTaskHandlers.ts:139` вызывают `triggerSmartGapFiller` дважды; 2) Нет таблиц `waitlist_slot_offers` / `slot_offer_claims` (DDL `0325`), нет кнопок «Беру», конкурентного захвата и мягкого отбоя; 3) Двухшаговый `GET → POST` уже закрыт для `/api/p/:code` (`publicAppointmentActions.ts:514,662`), но обязателен для нового `/api/g/:shortCode`; 4) `scheduleTimeReservations` в `onAppointmentSlotFreed.ts:159-185` не фильтрует по `doctorUserId`/`chairId` (чужой отгул блокирует слот). |
| **3** | **No-Show Killer + Белый 1–5★ Щит + Post-Op Care** | `services/communications/appointmentReminders.ts`, `db/patientNoShowRiskQuery.ts`, `services/bots/plugins/ReviewCollectionPlugin.ts`, `services/telegram/postOpCare/postOpPipelineCore.ts`, `routes/appointments/appointmentsStatusRoutes.ts`, `routes/publicAppointmentActions.ts` | **`[БАЗОВЫЙ ЩИТ / НЕТ КАСКАДА И РОТАЦИИ]`** | Закрыт `REV-BUG-09`: при `completed` ставится отложенный (+2ч) джоб `revenue.nps_prompt_dispatch`; `ReviewCollectionPlugin` спрашивает 1–5★, эскалирует 1–3★ в `proactive_clinical_alerts` + задачу + пуш; существует базовый `TelegramPostOpCarePipeline`. | Нет риск-адаптивного каскада No-Show (`T-48h/24h/3h` + опциональный СБП-депозит); нет таблицы `nps_feedback_responses` (DDL `0325`, оценки 4–5★ нигде не пишутся!); `TelegramPostOpCarePipeline` работает в памяти/TG-only и не связан с `RevenueDispatchGate` и подавлением NPS при жалобе на боль/отёк (`D+1`); нет ротации площадок с анти-всплеском и реферальной петли после 5★. |
| **4** | **Телефония АТС (`Speech-to-Booking`) + Пропущенные** | `services/telephony/missedCallService.ts`, `routes/telephony/telephonyWebhookEndedService.ts`, `services/daemons/revenueTaskHandlers.ts`, `speech/geminiBatchTranscribe.ts`, `services/telephony/gatewayModules/*` | **`[ПЕРЕХВАТ + ГОЛЫЙ STT / НЕТ AI-АНАЛИЗА]`** | Закрыт `REV-BUG-10`: `missedCallService` ставит 60-сек джоб `revenue.missed_call_intercept`, `telephonyWebhookEndedService` ставит `telephony.transcribe_recording` (TX-Split + Gemini Batch STT). | 1) Очередь `"telephony_stt"` (`concurrency: 1`) всё ещё не потребляется воркером в `serverModules/index.ts:213` (при том что `"revenue_autopilot"` уже подключён); 2) Загрузка аудио `resp.arrayBuffer()` без лимита `25 МБ` (OOM-риск); 3) Нет 4-ступенчатого `Pre-STT Spam/IVR/Staff Filter`, `CallIntelligenceAnalyzer` (`AiPrivacySession`) и таблицы `call_ai_analyses` (DDL `0326`); 4) Автоперехват не шлёт ссылку онлайн-записи и пропускает WhatsApp для новых номеров. |
| **5** | **Telegram-пульт владельца, куратора и врача** | `services/telegram/staffCockpit/{cockpitService,digestBuilders,pushDispatcher,sanitizers}.ts`, `services/daemons/{daemonScheduler,daemonJobRegistry}.ts`, `services/telegram/referralLoyalty/webAppValidator.ts` | **`[РАБОЧИЙ ПУЛЬТ / НЕТ АЛЕРТОВ И АТРИБУЦИИ]`** | Закрыты `REV-BUG-01/02/03/05`: `decryptTelegramChatId`, `*Kopecks BIGINT`, `clinics.timezone`, RBAC на `cockpit:executive_fin`, реальные отчёты по креслам и холлу, пер-TZ расписание 08:30 и 21:15 в `DaemonScheduler`. | 1) В вечернем отчёте нет возвратов (`refunded`), чистой выручки, зависших планов и честной выручки Автопилота; 2) Нет реалтайм-алертов аномалий (крупная отмена, возврат, скидка, расхождение кассы); 3) В `daemonJobRegistry.ts:356-365` финансы по-прежнему утекают роли `admin` (`r === "admin"`, нарушение Мандата 8n!); 4) Нет Telegram Mini App-дашборда владельца. |

---

### 1.2. Здоровое промышленное ядро (расширять, не клонировать)

Следующие модули в `HEAD = a8290c3294` являются каноническим фундаментом — все волны `R2 → R6` обязаны строиться поверх них (строгий запрет на создание параллельных `*V2` дубликатов):

1. **Коммуникации и 152-ФЗ/323-ФЗ:** `deliveryPolicy.ts` (чистые функции тихих часов и согласий), `optOut.ts` (`СТОП`/`СТАРТ`), `messengerIngestion.ts` (разбор входящих + `ambiguous` защита + текстовое подтверждение «Да/Буду»), `appointmentActionLinks.ts` (короткие коды `/api/p/:code`), `medicalSecrecyWarden.ts`, `OmnichannelBotEngine.ts` (`< 500 КБ` RAM/бот + `takeoverChat`/`releaseChat`), `PriceFaqPlugin.ts` (база для `FaqZeroTokenResolver`), `TelegramPostOpCarePipeline` (`services/telegram/postOpCare/postOpPipelineCore.ts` — база для омниканального `Post-Op Care Loop`), `routes/consents/index.ts` & `marketingAndDisseminationConsents.ts` (`L1`).
2. **Инфраструктура устойчивости и межфилиального контура (`B5`, `V2.9-B`, `V3-B1`, `V3-B2`):** `OutboundCircuitBreakerRegistry` (`apps/api/src/lib/outboundCircuitBreaker.ts`), `AiPrivacyFirewall` / `AiPrivacySession` (`apps/api/src/ai/privacy/aiPrivacyFirewall.ts`), `ai_usage_ledger` & `proactive_clinical_alerts` (`apps/api/src/db/schema/aiOps.ts`), `public_route_index` (`0316 V2.9-B` — единый non-RLS индекс публичных кодов без `withSuperuserBypass`), `networkClearingService.ts` (`transferPatientAdvanceInTx` + `inter_branch_clearing_entries` с `chk_inter_branch_clearing_inn_54fz` из `0317 V3-B1`), `lab_orders` + `labExchangePortalService.ts` + `labSlaDetectorService.ts` (`0318 V3-B2`), `TaskQueueService` (`FOR UPDATE SKIP LOCKED`), `forEachActiveOrganization` (`db/tenantIterator.ts`).
3. **Настройки, Секреты, Брендинг и Платежи (`S1`, `F10-B`, `H1+H2`):** `SETTINGS_REGISTRY` (`packages/shared/src/settings/`), `ClinicSecretVaultService` + `KeyRing v1:<kid>:`, `ClinicBrandingProvider` & `PatientShowcaseStudio` & `PublicBudgetSignPage` (`F10-B` `50b748de8e`), `SberbankClient` / СБП (`H1+H2`).
4. **Доменные блоки:** `publicBudgetRoutes.ts` (2FA 3-Tier смета с `viewedAt`/`signedAt`), `treatment_plan_price_freeze_tokens`, `recallCandidates.ts` (7 клинических когорт), `patientNoShowRiskQuery.ts`, `waitlistMatching.ts`, `bookingMutationService.ts` (`executeBookingTransaction` + 4D GIST), `missedCallService.ts` (advisory lock + 60с дедуп), `geminiBatchTranscribe.ts`, `TelegramReferralLoyaltyService` (`services/telegram/referralLoyalty/*` + `webAppValidator.ts`), `CuratorConversionFunnel` & `MarketingAttributionDashboard` (`F9-B`).

---

### 1.3. Верификация `R1` (`eba5c6b80c`) на `04.12.2026` и 4 открытых разрыва `R1-DELTA-01..04` (`R1-DELTA-05` частично закрыт в `HEAD`)

Коммит `eba5c6b80c` (`44` файла, `+4800/-858` строк, `180/180` тестов PASS) добросовестно закрыл все 12 острых багов `REV-BUG-01..12` на уровне сервисов и тестов. **Повторный живой рентген рантайма подтвердил, что в `HEAD` уже добавлены очередь `"revenue_autopilot"` (`serverModules/index.ts:213`) и `GET → POST` защита на `/api/p/:code` (`publicAppointmentActions.ts:514,662`), однако системные разрывы `R1-DELTA-01..04` остаются открытыми** и требуют закрытия в стартовом гейте **`R1-Delta`**:

| ID разрыва | Статус `04.12.2026` | Корневая проблема в живом коде (`[ФАЙЛ:СТРОКА]`) | Последствие в продакшене | Универсальное системное решение (1 слой закрывает весь класс) |
|---|---|---|---|---|
| **`R1-DELTA-01`** | **`🟡 PARTIAL`** | **Очередь `"telephony_stt"` не подключена в рантайме сервера:** `apps/api/src/serverModules/index.ts:213` уже запускает `"revenue_autopilot"` в `TaskQueueService.startWorker({ queues: ["default", "system", "communications", "sync", "revenue_autopilot"] })`, однако очередь `"telephony_stt"` (`telephonyWebhookEndedService.ts:452`) в этом списке по-прежнему отсутствует. | Задачи Gap-Filler/NPS/Missed-Call уже обрабатываются воркером, но **0% задач `telephony.transcribe_recording` (`telephony_stt`) доходят до обработки**, бесконечно скапливаясь в `system_background_jobs`. | Зарегистрировать выделенный воркер очереди `"telephony_stt"` с `concurrency: 1` (5400 RPM HDD) в `serverModules/index.ts` + мониторинг глубины в `ServerHealthWatchdog` + обёртка внешнего I/O в `OutboundCircuitBreakerRegistry` (`B5`). |
| **`R1-DELTA-02`** | **`🔴 OPEN`** | **Нет единого `RevenueDispatchGate` (хардкод `channel: "telegram"` + RAM-кэш кнопок):** `revenueTaskHandlers.ts:123,149` и `daemonJobRegistry.ts:396` жёстко ставят `channel: "telegram"`. В `dispatcherCore.ts:201-213` при отсутствии TG-связки `enqueueMessage` сразу отклоняет сообщение (`ok: false`), **до** записи в очередь и **до** срабатывания каскада на WA/MAX/VK/SMS! Параллельно `outboxReplyMarkupStore` (`dispatcherCore.ts:55-58`) держит inline-кнопки только в RAM. | **70–85% пациентов РФ (без привязанного TG-бота) не получают НИ ОДНОГО сообщения Автопилота** (каскад мёртв на входе!). А при рестарте сервера или отложке через тихие часы у отправляемых сообщений пропадают все inline-кнопки. | Ввести единый слой **`RevenueDispatchGate`** (Раздел 7.1): поддержка `channel: "auto"` с `SmartChannelResolver` (`push → telegram → max → whatsapp → vk → sms` + живой fallback при сбое), **персистентная колонка `reply_markup_json JSONB` в `communication_outbox`** (DDL `0325`) и единый `PatientContactThrottle (P0..P3)`. |
| **`R1-DELTA-03`** | **`🔴 OPEN`** | **Отсутствие долговечных автоматов, баг `scheduleTimeReservations` и 0 DDL (`0325–0326`):** `plan_hunter_tick` (`daemonJobRegistry.ts:377-407`) меняет `dedupeKey` каждый день (`:scanDate`) и спамит одним текстом ежедневно; `onAppointmentSlotFreed.ts:159-185` читает `scheduleTimeReservations` без фильтра `doctorUserId`/`chairId` и вызывает `triggerSmartGapFiller` дважды (`onAppointmentSlotFreed.ts:199` + `revenueTaskHandlers.ts:139`); `ReviewCollectionPlugin` не пишет `4–5★`; `telephony.transcribe_recording` не имеет лимита `25 МБ` и AI-разбора; нет леджера атрибуции к `payments`. | Чужой отгул блокирует слот врача; невозможно безопасно вести многошаговые цепочки, проводить race-safe аукцион слотов, считать реальный NPS и доказывать владельцу «сколько рублей в кассе заработал Автопилот». | Ввести компактные реляционные таблицы PG18 с `FORCE RLS` в DDL **`0320`–`0321`** (`autopilot_sequences`, `waitlist_slot_offers` + `waitlist_slot_offer_claims`, `nps_feedback_responses`, `call_ai_analyses`, `revenue_attribution_events`, `patient_abonements` + `patient_abonement_usages`, `internal_clinical_handoffs`, `offline_conversion_exports` + `reply_markup_json` в `communication_outbox`). |
| **`R1-DELTA-04`** | **`🔴 OPEN`** | **Разрыв SSOT настроек, ключей Vault и RBAC:** `dispatcherCore.ts:75-79` читает незарегистрированный в `SETTINGS_REGISTRY` ключ `"autopilot.master_enabled"` (в `packages/shared/src/settings/` `0` упоминаний `autopilot`!), `dispatchWorker.ts:318` всё ещё заблокирован без `DENTE_COMMUNICATION_WORKER_ENABLED=1`, `channelRouter.ts:202-215` читает legacy-ключи `"telegram.bot_token"` / `"whatsapp.phone_number_id"` / `"sms.provider"` / `"smtp.host"` вместо `S1` `"integrations.*"`, а `daemonJobRegistry.ts:356-365` по-прежнему включает `r === "admin"` в `owner_evening_digest` (нарушение Мандата `8n`!). | Клиника в Desktop `.exe` не может включить Автопилот из Настроек без правки `.env`, ключи секретов между `S3/S4` и `channelRouter` расходятся, а администратор ресепшена получает финансовый отчёт владельца. | Зарегистрировать единый домен `autopilot.*` и `integrations.reviews.*` в `packages/shared/src/settings/domains/` (`S1` SSOT), унифицировать ключи `ClinicSecretVaultService` (с legacy-fallback чтения), сделать `dispatchWorker` всегда запущенным (управляется per-tenant `autopilot.master_enabled` + аварийный `DENTE_AUTOPILOT_GLOBAL_KILL=1`), и убрать `r === "admin"` из `owner_evening_digest`. |
| **`R1-DELTA-05`** | **`🟢 VERIFIED IN HEAD (/api/p/:code) / OPEN (/api/g)`** | **Паритет `Link Preview Bot Trap` + `public_route_index` (`0316`):** в `apps/api/src/routes/publicAppointmentActions.ts:514,662` маршрут `/api/p/:code` **уже переведён** на 2-шаговый `GET` (строго read-only превью) → `POST` (мутация). Этот же шаблон необходимо применить к новому эндпоинту `/api/g/:shortCode` (аукцион горящих окон). | Предотвращает ложные отмены визитов превью-ботами и дублирует защиту при появлении ссылок горящих окон `waitlist_slot_offer_claims`. | Закрепить строгий `GET` (read-only HTML `< 5 КБ` с HMAC nonce) → `POST` для `/api/g/:shortCode` + синхронизировать `waitlist_slot_offer_claims.short_code` в non-RLS `public_route_index` (`0316`) триггером `SECURITY DEFINER`. |

---

## Раздел 2. Охотник за «зависшими» планами лечения (150–400К ₽) и ИИ-дожим

### 2.1. Три воронки потерь и пересмотр устаревших догм

В `R1` (`eba5c6b80c`) `abandonedTreatmentHunterDaemon.ts` был очищен от старого regex-мусора по `visits.complaint` и переведён на реляционные таблицы. Однако стратегически **одной воронки несогласованных планов недостаточно** — в реальной стоматологии РФ деньги теряются в **трёх** разных точках жизненного цикла плана:

1. **Воронка A — Несогласованная смета (`proposal_stalled`):** `treatment_plans.status IN ('Draft', 'Proposed')`, нет подписи (`approved_at IS NULL`), чистая сумма `(total_price_kopecks - plan_discount_kopecks) >= minPlanThresholdKopecks` (по умолчанию `15 000 ₽`, VIP-трек `>= 150 000 ₽`), нет будущей записи. **Горячий ускоритель:** наличие `portal_budget_tokens.viewed_at IS NOT NULL` (пациент открывал 3-Tier смету и сравнивал тарифы — конверсия касания в `T+4ч` в 3–4× выше холодного!).
2. **Воронка B — Обрыв между этапами уже начатого плана (`stage_gap_stalled`):** `treatment_plans.status IN ('Approved', 'Active')`, хотя бы один этап в `treatment_plan_stages` завершён (`completion_percentage = 100`), но есть незавершённый следующий этап (`completion_percentage < 100`, `auto_archived = false`), **наступил плановый клинический срок следующего этапа (`now() >= COALESCE(nextStage.earliest_start_at, lastVisitAt + interval '14 days')`)**, и у пациента **нет будущей записи**. *(Критическая реалия имплантологии: если врач поставил этап остеоинтеграции 90–120 дней после имплантации/синус-лифтинга, `PlanHunter` ждёт эти `90–120` дней и не позорит клинику письмом «пора ставить коронку» через 14 дней!)* Именно здесь теряется до 40% ортопедии после хирургии/эндодонтии.
3. **Воронка C — Истекающая заморозка цены (`price_freeze_expiring`):** `treatment_plan_price_freeze_tokens.status IN ('active', 'issued')` и до `valid_until` осталось `72ч` или `24ч`, а лечение не завершено. Это **самый экологичный и высококонверсионный повод** для контакта (реальная финансовая выгода пациента — успеть зафиксировать цену до индексации прайса).

> **Архитектурный пересмотр 2 устаревших догм (Principal Architect Override):**
> 1. *Догма «Telegram-only для интерактивного planCloser»:* в РФ Telegram-бот привязан лишь у 15–30% пациентов клиники; 70%+ живут в MAX, WhatsApp и SMS. Поэтому `PlanHunterEngine` обязан работать **омниканально** через `RevenueDispatchGate`: в Telegram/MAX/VK используются нативные inline-кнопки, а в WhatsApp/SMS — короткая прямая веб-ссылка на уже существующую 2FA-страницу `PublicBudgetSignPage` (`/public/budget/:token`), куда встраиваются выбор варианта (Эконом/Оптимум/Премиум), калькулятор поэтапной оплаты/рассрочки и кнопка быстрой записи на первый этап!
> 2. *Догма «Стерилизация текста до полной бессмысленности»:* прямое упоминание диагнозов, МКБ-10, номеров зубов и инвазивных вмешательств в открытых мессенджерах **строго запрещено (323-ФЗ ст. 13)** — но это не значит, что сообщение должно выглядеть как бездушный спам «У вас есть документ». Мы применяем **Двухслойную архитектуру приватности**:
>    - *Слой 1 (Открытый мессенджер):* персонализированный ценностный хук без диагнозов — имя доктора, факт готового поэтапного расчёта, сумма первого этапа / возможность налогового вычета 13% / дата окончания фиксации цены + защищённая ссылка.
>    - *Слой 2 (Защищённый 2FA-экран `/public/budget/:token`, вход по последним 4 цифрам телефона):* полная 3-Tier смета, этапы, сроки, калькулятор рассрочки и подпись.

---

### 2.2. Долговечный конечный автомат (`autopilot_sequences`) и Auto-Stop

Вместо ежедневного спама из `daemonJobRegistry.ts:377-407` вводится персистентная таблица `autopilot_sequences` (DDL `0325`, см. Раздел 10.1). На один `treatment_plan_id` (или `patient_id` в рамках одного сценария) может существовать **не более одной активной цепочки** (`UNIQUE partial index WHERE status IN ('active', 'paused_ai', 'waiting_human')`):

```mermaid
stateDiagram-v2
    [*] --> Active_Step1: План Draft/Proposed >= 24ч\nИЛИ viewedAt сметы (T+4ч)\nИЛИ Обрыв этапа >= 14д\nИЛИ PriceFreeze T-72h
    Active_Step1 --> Active_Step2: Нет ответа 72ч (День 5)\n[Поэтапная оплата + 13% НДФЛ + Смета]
    Active_Step2 --> Active_Step3: Нет ответа 96ч (День 9)\n[Якорь заморозки цены / Мягкий финал]
    Active_Step3 --> Escalated_Human: Нет ответа 5д (День 14)\nили VIP >= 250К ₽ после Шага 2
    Escalated_Human --> Completed_Cooldown: Закрыто (Cooldown 30 дней)

    Active_Step1 --> AiDialog: Пациент ответил в чат
    Active_Step2 --> AiDialog: Пациент ответил в чат
    Active_Step3 --> AiDialog: Пациент ответил в чат

    AiDialog --> HumanTakeover: Мед. вопрос / Боль / Торг /\nОператор взял чат
    AiDialog --> Converted: Запись на приём / Подпись сметы
    Active_Step1 --> Converted: Запись / Подпись / Оплата
    Active_Step2 --> Converted: Запись / Подпись / Оплата
    Active_Step3 --> Converted: Запись / Подпись / Оплата
    HumanTakeover --> Converted: Записан оператором/врачом

    Active_Step1 --> Stopped: STOP / Отклонён / Ручной чат <24ч
    Active_Step2 --> Stopped: STOP / Отклонён / Ручной чат <24ч
    Active_Step3 --> Stopped: STOP / Отклонён / Ручной чат <24ч
    Active_Step3 --> Snoozed_30d: Нажал «Вернуться через месяц»
    Snoozed_30d --> Active_Step1: Через 30 дней (если нет записи)
```

**Мгновенный SQL Auto-Stop (выполняется транзакционно перед КАЖДЫМ шагом):**
Шаг отменяется (`status = 'stopped_converted'` или `'stopped_manual_override'`), если:
1. У пациента появилась любая будущая запись (`appointments.starts_at > now() AND status IN ('planned', 'confirmed')`);
2. План перешёл в `Completed` / `Cancelled` / `Declined` или по нему прошёл новый платёж (`payments.status = 'paid'`);
3. Сотрудник клиники отправлял ручное исходящее сообщение этому пациенту в последние 24 часа (`communication_events.actor_user_id IS NOT NULL`) — бот никогда не перебивает живого куратора/врача;
4. У пациента включён `ChatTakeover` или отозвано согласие (`STOP`).

---

### 2.3. Сценарий касаний (с проверкой реальных возможностей клиники и 13% НДФЛ)

Все тексты собираются из реальных данных БД (`clinics.name`, `users.fullName`, `treatment_plans.total_price_kopecks`, реального первого незавершённого этапа из `treatment_plan_stages`, актуального токена `portal_budget_tokens` и флагов из `SETTINGS_REGISTRY` — **запрещено обещать рассрочку 0% или микроскоп, если они выключены в настройках клиники!**):

| Шаг | Триггер | Логика контента (0 диагнозов, 0 номеров зубов в открытом канале) | Интерактив (TG/MAX/VK кнопки · WA/SMS web-link) |
|---|---|---|---|
| **Шаг 1 (Мягкий заботливый контакт)** | **T+4ч** после `portal_budget_tokens.viewed_at` ИЛИ **T+48ч** после создания плана (для Воронки B — **T+14д** после прошлого визита) | Для Воронки A: *«Здравствуйте, {Имя}! После консультации у доктора {Врач} мы подготовили для вас наглядный поэтапный расчёт. Посмотреть по защищённой ссылке (вход по последним 4 цифрам телефона): {budgetLink}. Если есть вопросы по срокам или этапам — просто напишите сюда.»*<br>Для Воронки B: *«Здравствуйте, {Имя}! По вашему плану у доктора {Врач} всё готово для следующего этапа. Подобрать удобное окно в ближайшие дни?»* | `[📄 Открыть расчёт]` (`PublicBudgetSignPage`) · `[📅 Выбрать время]` · `[💬 Есть вопрос]` |
| **Шаг 2 (Снятие финансового барьера)** | **+72ч** (День 5), если нет ответа и сумма `>= 50 000 ₽` | *«{Имя}, добрый день! Всю сумму сразу оплачивать не нужно: можно начать спокойно с первого этапа ({firstStageRub} ₽){installmentClause}{taxRefundClause}. Подсказать свободные окна к доктору {Врач}?»*<br>• `installmentClause` добавляется **строго при `autopilot.plan_hunter.installment_enabled === true`** (расчёт по `calculateInstallmentOptionFromKopecks`).<br>• `taxRefundClause` считается честно через `fnsTaxDeductionEngine.ts` (`L1`): 13% от суммы (Код 1 с лимитом `150 000 ₽` → до `19 500 ₽`, либо Код 2 дорогостоящее лечение — полные 13% без лимита!), с указанием «справку для налоговой мы подготовим автоматически». | `[💳 Варианты оплаты]` · `[📅 Записаться на 1-й этап]` · `[📞 Позвонить мне]` |
| **Шаг 3 (Якорь заморозки цены / Уважительный финал)** | **T-48ч** до `price_frozen_until` ИЛИ **+96ч** (День 9–10) | При активном `price_freeze_token`: *«{Имя}, напоминаем: фиксация стоимости по вашему расчёту в «{Клиника}» действует до {date}. Нажмите кнопку ниже, чтобы закрепить цену и выбрать удобный день.»*<br>Без токена заморозки: *«Если лечение пока неактуально — просто нажмите «Вернуться позже», мы не будем беспокоить и сохраним расчёт в вашей карте.»* | `[🔒 Закрепить цену]` · `[⏳ Вернуться через месяц]` (`snooze_30d`) · `[Неактуально]` (вежливый стоп) |
| **Шаг 4 (Эскалация человеку)** | **День 14** (или немедленно при VIP `>= 250 000 ₽` после Шага 2 без ответа) | **`clinic`/`network`:** приоритетная карточка в `CuratorDashboard` (`communication_tasks` + `proactive_clinical_alerts`) с поведенческим контекстом («Открывал смету 2 раза, смотрел рассрочку, не записался»).<br>**`solo_doctor`:** 1 аккуратный пуш в Telegram-кокпит врача с кнопками `[📞 Позвонить]` / `[⏸ Отложить на 30д]`. | Внутренняя карточка CRM / Telegram-кокпит |

---

### 2.4. ИИ-консультант по живому прайсу и возражениям (`PlanNegotiationAiPlugin`)

Вместо хрупкого поиска по 14 жёстким подстрокам в `PriceFaqPlugin.ts`, вводится **`PlanNegotiationAiPlugin`** (расширение `OmnichannelBotEngine`), отвечающий на живые сообщения пациента в любом канале (MAX / TG / WA / VK) **без галлюцинаций цен и в строгом периметре 152-ФЗ**:

1. **Детерминированный обезличенный RAG-контекст (короткая `READ ONLY` TX до вызова LLM):**
   - `activePlanStages`: названия и точные суммы этапов из `treatment_plan_stages` / `treatment_plan_items_new` (без ФИО и диагнозов);
   - `priceCatalogTop15`: релевантные позиции из `service_catalog_items` (через `pg_trgm` `B7-A`, только `is_active = true`, цены строго из `base_price_kopecks`);
   - `clinicCapabilities`: реальные флаги из `clinic_settings_v2` (рассрочка, банки/сроки, седация, микроскоп, детские врачи, парковка, часы работы, адрес);
   - `nextAvailableSlots`: 5 ближайших свободных слотов у лечащего врача плана (из `calculateAvailableSlots` в `clinics.timezone`).
2. **Контур 152-ФЗ + Structured Output + `PriceHallucinationGuard`:**
   - Входящий текст пациента очищается через **`AiPrivacySession` (`B5`)** до вызова `agentRouterClient` (уважает политику клиники: РФ-only `YandexGPT/GigaChat/Ollama` или обезличенный Cloud Gemini).
   - LLM возвращает строгий JSON по Zod-схеме: `{ intent, replyText (<= 450 симв.), citedPriceKopecks[], suggestedAction, needsHumanEscalation, escalationReason }`.
   - **`PriceHallucinationGuard` (программный детерминированный верификатор):** извлекает все денежные суммы из `replyText` и сверяет их с переданным множеством реальных сумм из `activePlanStages` + `priceCatalogTop15` + расчёта рассрочки. Любая выдуманная моделью цена → мгновенный отказ от автоответа и переход на безопасный шаблон или эскалацию оператору!
   - **Жёсткие стоп-триггеры эскалации (0 самодеятельности ИИ):** острая боль/отёк/кровотечение, вопросы о дозировках лекарств, клинический спор, негатив/жалоба, запрос индивидуальной скидки сверх прайса → мгновенный `omnichannelBotEngine.takeoverChat(...)`, срочная задача оператору/соло-врачу и спокойный ответ: *«Передаю ваш вопрос врачу / администратору — свяжемся с вами в ближайшее время»*.
3. **Два режима автономии (настройка клиники в `S1/S4`):**
   - **`assist_draft` (по умолчанию для новых клиник):** ИИ кладёт готовый проверенный ответ жёлтой плашкой «Предложение ассистента» прямо в поле ввода 3-колоночного чата (`CommunicationsActiveChatPane`, стык `F11-B`) — оператор отправляет по `Enter` или правит 2 слова.
   - **`auto_safe`:** ИИ автоматически отвечает на вопросы о ценах, графике, этапах, рассрочке и бронирует слот через `OnlineBookingPlugin`; на сложные кейсы мгновенно зовёт человека.

---

## Раздел 3. Smart Waitlist Gap-Filler: автозаполнение «дыр» отмен и атомарная гонка «Беру»

### 3.1. Эволюция единой точки освобождения слота (`onAppointmentSlotFreed`)

В `R1` (`eba5c6b80c`) единый хук `scheduleOnAppointmentSlotFreedInTx` (`apps/api/src/services/revenue/gapFiller/onAppointmentSlotFreed.ts`) уже внедрён во все 3 точки отмены: CRM (`appointmentsMutationRoutes.ts`), публичную ссылку (`publicAppointmentActions.ts`) и бота (`ServiceReminderPlugin.ts`).

**Что архитектурно усиливается в волне `R3` (устраняя 3 структурных ограничения `R1`):**
1. **Точная проверка блокировок сетки:** в `onAppointmentSlotFreed.ts:159-185` запрос к `scheduleTimeReservations` переводится на фильтрацию по `doctorUserId` / `chairId` и пересечению временного интервала (убирается слепой `.limit(50)` на всю клинику, из-за которого отгул одного врача блокировал слот другого).
2. **Устранение двойного сканирования и создание персистентного оффера:** вместо запуска `triggerSmartGapFiller` дважды (сначала в `onAppointmentSlotFreed`, потом ещё раз в `revenue.gap_filler_wave`), внутри TX отмены создаётся 1 идемпотентная запись `waitlist_slot_offers` (`UNIQUE (organization_id, source_appointment_id)`, `status = 'pending_match'`), а в `onTenantTxCommit` ставится задача `gap_filler.dispatch_wave` в подключённую очередь `"revenue_autopilot"`.
3. **Поддержка `same_day_no_show`:** если пациент не пришёл и до конца слота остаётся `>= 45 мин` (опция клиники `autopilot.gap_filler.fill_same_day_no_show`), слот также открывается для срочных пациентов (острая боль / ближайший район).

---

### 3.2. Многоисточниковый скоринг кандидатов (`WaitlistCandidateRanker`)

Единый реляционный движок (0 regex по заметкам, строгая совместимость с `waitlistMatching.ts` и `recallCandidates.ts`) объединяет **4 источника кандидатов** с дедупликацией по `patient_id`:

| Пул | Источник в PG18 | Базовый вес и модификаторы | Правовое основание (`scope`) |
|---|---|---|---|
| **Пул 1: Активный лист ожидания** | `appointment_waitlists (status IN ('waiting','active'))` | `+100` база; срочность `urgent/acute_pain +40`, `high +25`, `treatment_plan +20`; тот же врач `+35` (чужой конкретный врач → исключить!); совпадение дня/интервала (`waitlistMatching.ts` в `clinics.timezone`) `+25`; длительность ожидания `+min(15, waitingDays)` | `service` (пациент сам просил позвать при освобождении окна) |
| **Пул 2: Перенос пораньше (`move_earlier`)** | `appointments` у **того же врача** через `3–21 день` аналогичной длительности (опция клиники) | `+70` база; `+15` если активный комплексный план. *Бизнес-эффект:* перенос пациента с пятницы на горящий вторник спасает сегодняшнее кресло, а на пятницу за 3 дня легко запишется новый первичный пациент! | `service` (улучшение времени уже существующей записи) |
| **Пул 3: Незавершённые этапы плана** | `treatment_plans (Approved/Active)` + `doctor_id = slot.doctor_user_id` без будущей записи | `+60` база; `+15` при остатке плана `>= 50 000 ₽` | `service` (продолжение начатого лечения) |
| **Пул 4: Плановый профосмотр / гарантия** | `recallCandidates.ts (band = 'due')` к этому врачу / гигиенисту | `+40` база (`+15` если истекает 6-мес окно расширенной гарантии) | `service` для гарантийного осмотра (`L1`), **строго `marketing = granted`** для промо-профгигиены! |

**Жёсткие Exclusion Gates (отсечение ДО ранжирования):**
- `patient_id === cancelledAppointment.patient_id` (не предлагать слот отменившему!);
- `patients.status === 'archived'` ИЛИ запись в `patient_archive_reasons_and_blacklists` (`is_booking_blocked = true`);
- Активная запись у пациента в радиусе `±24ч` от слота (кроме Пула 2 `move_earlier`);
- **Совместимость профиля и длительности слота:** Пул 3/4 обязаны совпадать по специализации врача/кресла (`specialtyMatch`), а при выборе слота `>= 90 мин` не допускается «разбивать» его вставкой 15-минутного осмотра в середину окна (длительность кандидата `>= 60%` окна либо постановка строго к краю `[slot.start, slot.start + dur]` с сохранением свободного 60–90 мин блока);
- Высокий риск неявки (`patientNoShowRiskQuery`: `noShows >= 2`) на срочный слот `< 6 часов` (на горящее окно через 2 часа не зовём хронического прогульщика);
- **Барьер доезда (`Min Travel Buffer`) и Блокировка переноса сырой ЗТЛ (`Lab-Dependency Guard`):** внешние волны по базе **не запускаются**, если до старта освободившегося окна осталось **`< 45 мин`** (за исключением локально отмеченных «живу рядом / готов за 15 мин»); а в **Пуле 2 (`move_earlier`)** обязательно проверяется `lab_orders` (`0318`/`0341`) на переносимую дальнюю запись — если коронка/шаблон/сплинт ещё не доставлен в клинику (`status != 'delivered_to_clinic'`), перенос пораньше **запрещён** (чтобы не привезти пациента в кресло без готовой работы из лаборатории!).
- Нет ни одного доступного канала с действующим согласием (`SmartChannelResolver` в `RevenueDispatchGate`) ИЛИ сработал `PatientContactThrottle` (уже получал слот-оффер `< 24ч` назад);
- Тихие часы (`clinics.timezone`) + Производственный календарь РФ: если окно на завтра в 10:00 отменили в 23:15, первая волна ставится на `08:30` локального времени клиники — никогда не будим пациентов ночью; массовые маркетинговые волны (`scope: "marketing"`) дополнительно блокируются в официальные госпраздники РФ до `11:00`.

---

### 3.3. Волновой микро-аукцион «Беру», защита от Link Preview ботов и ACID-захват

**Почему волны по 3–5 человек, а не массовый залп по 50 пациентам:**
Залп по 50 людям даёт 1 запись и 12 раздражённых отказов «уже занято», убивая доверие к клинике. **Канонический алгоритм (`Wave Micro-Auction`):**
- **Волна 1 (`T+0`):** рассылка **Топ-3 кандидатам** (`waveSize = 3`, при `< 3ч` до слота `waveSize = 5`).
- **TTL волны:** `30 мин` (если до слота `> 6ч`) или `15 мин` (если `2–6ч`).
- **Волны 2–3 (`T+TTL`):** если слот всё ещё `status = 'open'`, просроченные claims Волны 1 переводятся в `expired` (в Telegram кнопки редактируются in-place), и уходит следующая волна (максимум 3 волны = 9–12 человек).
- **Режим запуска:** `auto` по умолчанию для `solo_doctor`; `assist_approval` по умолчанию при первом включении для `clinic` (админу приходит карточка `HOT_SLOT_FREED` с Топ-3 и кнопкой `[Запустить волну]`, опциональный автозапуск при отсутствии реакции за 10 мин).

> **КРИТИЧЕСКАЯ ИНЖЕНЕРНАЯ ЛОВУШКА (Link Preview Bot Trap):**
> WhatsApp, Telegram, VK, MAX и iMessage при получении URL делают автоматический `GET`-запрос для генерации превью! Поэтому **категорически запрещено** выполнять мутации расписания по `GET`:
> - **`GET /api/g/:shortCode`** — идемпотентно рендерит сверхлёгкую мобильную HTML-страницу (< 5 КБ, без React-бандла) с проверкой статуса слота и одной Primary-кнопкой **`[Занять 15 мая в 14:00]`**; фактический захват идёт **строго по `POST /api/g/:shortCode/claim`** с одноразовым CSRF-nonce.
> - Аналогично в волне `R3` переводится существующий `GET /api/p/:code` (`publicAppointmentActions.ts:478-482`) на двухшаговый `GET` (read-only экран подтверждения с одноразовым HMAC CSRF-nonce) → `POST` (реальная отмена/подтверждение), чтобы превью-боты мессенджеров никогда не отменяли чужие записи!
- Короткие коды `waitlist_slot_offer_claims.short_code` автоматически синхронизируются триггером `SECURITY DEFINER` в non-RLS **`public_route_index`** (`route_kind = 'gap_offer_claim'`, архитектура `0316 V2.9-B` и `0318 V3-B2`), исключая любые новые вызовы `withSuperuserBypass` на публичном маршруте `/api/g/:shortCode`.

**Атомарный ACID-захват слота (PostgreSQL 18 — физически 0 двойных броней):**

```mermaid
sequenceDiagram
    autonumber
    actor P1 as Пациент A (клик в 12:01:00.120)
    actor P2 as Пациент B (клик в 12:01:00.135)
    participant API as GapFillerClaimService
    participant PG as PostgreSQL 18 (FORCE RLS)
    participant GATE as RevenueDispatchGate
    participant WS as CRM + Telegram Кокпит

    par Конкурентные нажатия «Занять 14:00»
        P1->>API: claim(claimToken_A)
    and
        P2->>API: claim(claimToken_B)
    end

    API->>PG: BEGIN (withTenantWriteCtx)
    API->>PG: SELECT pg_advisory_xact_lock(hashtext('gap_offer:' || offer_id))
    Note over PG: Пациент B ждёт освобождения lock (~10 мс)

    API->>PG: UPDATE waitlist_slot_offers SET status='claiming'<br/>WHERE id=$offerId AND status='open' AND expires_at > now()<br/>RETURNING *
    PG-->>API: 1 row (Пациент A ПОБЕДИЛ)
    API->>PG: executeBookingTransaction(tx, {doctor, slot, patientA, status:'confirmed'})
    Note over PG: 4D GIST Constraints проверяют Врач + Кресло + Пациент
    alt Слот физически свободен
        PG-->>API: appointment_id = UUID_NEW
        API->>PG: Если Пул 2 (move_earlier): атомарно перенести старую запись (сохранить предоплату и lab_order.linked_appointment_id!) или перепривязать их ДО отмены старого слота
        API->>PG: UPDATE waitlist_slot_offers SET status='claimed', winner_claim_id=claimA, booked_appointment_id=UUID_NEW
        API->>PG: UPDATE waitlist_slot_offer_claims SET status='won' (A) & 'lost_race' (B, C)
        API->>PG: UPDATE appointment_waitlists SET status='fulfilled' (если Пул 1)
        API->>PG: INSERT revenue_attribution_events (kind='waitlist_gap_filled', appointment_id=UUID_NEW)
        API->>PG: COMMIT
        API->>P1: «✅ Вы записаны на 15 мая в 14:00!»
        API->>WS: WS HOT_SLOT_FILLED + тихий пуш врачу/админу в Telegram
        API->>GATE: In-place редактирование кнопок в TG у B, C (без лишнего спама в WA/SMS!)
    else Администратор вручную занял слот 3 секунды назад
        API->>PG: UPDATE waitlist_slot_offers SET status='filled_externally'
        API->>PG: COMMIT
        API->>P1: «Окно только что заняли — вот 3 ближайших свободных времени»
    end

    Note over PG: Входит транзакция Пациента B
    API->>PG: UPDATE waitlist_slot_offers ... WHERE status='open'
    PG-->>API: 0 rows (уже status='claimed')
    API->>PG: ROLLBACK / COMMIT (read-only)
    API->>P2: «Окно 14:00 уже заняли 😔 Но у доктора есть ещё окна: [16:30] [Завтра 11:00]»
```

**Умный «Мягкий отбой + Перехват на соседний слот» для проигравших (B и C):**
- **Telegram / MAX:** исходное сообщение редактируется in-place (`editMessageText` — 0 лишних звуковых пушей!), подменяя кнопку «Занять 14:00» на 2–3 ближайших реальных свободных окна у этого же врача.
- **WhatsApp / SMS:** если пациент НЕ кликал по ссылке — **не отправляем ему второе платное/назойливое сообщение** «уже занято»; а если он перешёл по `/api/g/:shortCode`, веб-экран мгновенно показывает 3 ближайших свободных окна с быстрой записью.
- Если проигравший был в `appointment_waitlists`, его заявка остаётся `active`, а `priority_boost` растёт на `+5` для следующего освободившегося окна.


---

## Раздел 4. No-Show Killer + Белый Репутационный Щит (1–5★ NPS) + Анти-накрутка площадок

### 4.1. Контекстный риск-скоринг неявки (`AppointmentNoShowRiskScorer`)

Существующий модуль `apps/api/src/db/patientNoShowRiskQuery.ts` честно рассчитывает исторический риск пациента по `appointments.status` (`MINIMUM_HISTORY_FOR_RISK = 2`). Чтобы снизить неявки с 10–14% до **< 3%** без раздражения лояльных постоянных пациентов, этот расчёт расширяется до **контекстного скоринга конкретной записи `0..100`** (100% детерминированная, прозрачная и объяснимая формула — без «магических» чёрных ящиков):

| Группа факторов | Сигналы из PG18 | Вклад в скор (`0..100`) | Зачем это клинике |
|---|---|---|---|
| **История пациента** | `patientNoShowRiskQuery`: `noShows >= 2` (+45), `noShows === 1` (+25), последняя запись = `no_show` (+15), `cancellations >= 2` (+15); `attended >= 3 && noShows === 0` (**−25**) | `-25 .. +60` | Лояльных постоянных пациентов не дёргаем лишний раз; хронических прогульщиков ловим заранее |
| **Профиль записи** | Первичный пациент (`attended === 0`, +15); длинный дорогой слот `>= 90 мин` или хирургия/ортопедия (+15); запись создана за `>= 10 дней` (+10); слот в «проблемные часы» (понедельник утро / пятница вечер, +5) | `0 .. +45` | Первичный пациент, записавшийся за 2 недели на 2-часовой приём, — главный источник внезапных дыр |
| **Реакция на подтверждение** | Подтвердил (`status = 'confirmed'`) → **сброс в `0` (`confirmed`)**; не ответил на T-24h за 12ч → **+25 (эскалация!)** | Реалтайм-пересчёт | Живое управление риском до наступления часа X |

**Три зоны риска записи:** `low (0..29)` · `medium (30..59)` · `high (60..100)`.

---

### 4.2. Риск-адаптивный каскад подтверждений, мягкий СБП-депозит и Standby-дублёр

Вместо плоского одинакового напоминания за 24 часа для всех (`appointmentReminders.ts`), `NoShowKillerEngine` применяет **дифференцированный каскад** через единый `RevenueDispatchGate`:

```mermaid
flowchart LR
    APPT["Новая / Предстоящая запись"] --> SCORE{"Контекстный риск"}

    SCORE -->|"Low (0..29)"| L1["T-24ч: Мессенджер (TG/MAX/WA)\nКнопки: [✓ Приду] [🔄 Перенести]"]
    L1 --> L2["T-2ч: Короткий маршрут + адрес\n(если подтверждена)"]

    SCORE -->|"Medium (30..59)"| M1["T-24ч: Мессенджер с запросом ответа"]
    M1 -->|"Тишина 12ч"| M2["T-12ч / Утро: Каскад на SMS\nс короткой ссылкой /api/p/:code"]
    M2 -->|"Тишина к T-4ч"| M3["Задача админу на 1 контрольный звонок\n(в solo_doctor — тихий пуш врачу)"]

    SCORE -->|"High (60..100)\nили Слот >= 90 мин"| H1["T-48ч: Ранний запрос подтверждения\n+ опциональный СБП-аванс в счёт лечения"]
    H1 -->|"Тишина 24ч"| H2["T-24ч: Приоритетный звонок + SMS\n+ активация Standby-прогрева (1 чел. из Waitlist)"]
    H2 -->|"Нет ответа к T-6ч"| H3["Флаг 'Риск неявки' в сетке расписания\n+ Быстрая замена на Standby-кандидата"]
```

**Две сильные бизнес-механики (строго в рамках закона РФ и Мандата 8e):**
1. **Мягкий аванс через СБП (`H1+H2` `SberbankClient` / `SbpPaymentLink`) — без принудительных блокировок:**
   - Включается опционально в настройках клиники для `high-risk` записей или длинных слотов (`>= 90 мин` / хирургия / ортопедия) и **обязательно пробивает фискальный чек по `54-ФЗ` с `tag 1214 = 3` (Аванс)**!
   - **Юридическая чистота (ст. 32 ЗоЗПП РФ):** сумма (например, `1 000–3 000 ₽`) оформляется строго как **авансовый платёж на депозит пациента (`patient_deposits`) в счёт предстоящего лечения**, а НЕ как «невозвратный штраф за неявку». При переносе аванс сохраняется; при отказе — возвращается по заявлению. Психологический эффект (commitment bias) снижает неявки на дорогие слоты на **70–85%**, даже без штрафных санкций!
   - **Соблюдение Мандата 8e и защита от лишней просьбы об авансе:** кнопка «Записать» у врача и администратора **никогда не блокируется (`disabled`)** из-за неоплаченного аванса — оплата аванса отображается спокойным зелёным бейджем `Аванс внесён` на карточке записи. Если у пациента уже есть положительный баланс в `patient_deposits` (`>= presetAdvanceKopecks`) или действующий визит по `patient_abonements`, ссылка на СБП-предоплату **автоматически пропускается**, а запись сразу получает статус `prepaid_by_deposit` / `covered_by_abonement`.
2. **Мягкий Standby-прогрев (для `high-risk` без подтверждения):**
   - Если `high-risk` пациент молчит за `6–12ч` до приёма, система **не удаляет его запись сама**, но заранее находит Топ-1 кандидата из листа ожидания и предлагает администратору/соло-врачу «держать его на подхвате», чтобы при снятии слота окно закрылось за 5 минут, а не за 2 часа.
3. **Защита от превью-ботов:** перевод `/api/p/:code` (`publicAppointmentActions.ts:471`) на двухшаговый `GET` (экран подтверждения) → `POST` (изменение статуса записи) исключает случайные отмены при предпросмотре ссылки в WhatsApp/Telegram.

---

### 4.3. Белый Репутационный Щит (1–5★ NPS) и Анти-накрутка площадок (Реалии РФ 2025–2026)

В `R1` (`eba5c6b80c`) `ReviewCollectionPlugin.ts` научился задавать вопрос `1–5★` и не показывать поисковые заглушки. Однако в РФ в 2025–2026 годах **Яндекс.Карты, 2ГИС и ПроДокторов применяют жёсткие антифрод-фильтры против «грязного Review Gating» и накруток**:
- Яндекс.Карты и 2ГИС вычисляют неестественные всплески отзывов, одинаковый паттерн «только 5★ с одного реферального источника» и списывают отзывы или вешают плашку о накрутке.
- **ПроДокторов** требует документального подтверждения визита (фото договора/чека/справки) — без этого отзыв часто отклоняется модерацией.
- В живом `R1` оценки `4–5★` никуда не сохраняются в БД, `1–3★` уходит врачу под поддельным типом `cito_acute_pain` с серверным временем, а для хирургии/удаления опрос уходит через 2 часа, когда у пациента ещё не отошла анестезия!

**Целевая архитектура `ReputationShieldEngine` (Белая, Законная, Анти-фрод):**

1. **Умная задержка отправки (`Smart Post-Visit Timing`):**
   - Обычный терапевтический / гигиенический / консультационный визит: **`+2 часа`** (после `appointments.status = 'completed'`, с учётом тихих часов в `clinics.timezone`).
   - Хирургия / имплантация / сложное удаление (определяется реляционно по категории оказанных услуг в визите, 0 regex по заметкам!): **`+24 часа`** и **строго после проверки самочувствия** (`postOpPipeline` — если пациент пожаловался на боль/отёк, вместо просьбы об отзыве срабатывает забота врача!).
   - **Защита от усталости (NPS Cooldown):** не чаще **1 раза в 90 дней** на одного пациента (при курсовом лечении в 6 визитов подряд спрашиваем 1 раз после первого и 1 раз по завершении курса).
2. **Персистентный реестр `nps_feedback_responses` (DDL `0325`):**
   - Каждая отправленная анкета и каждая оценка `1..5` (с привязкой к `appointment_id`, `doctor_user_id`, `patient_id`, `channel`, `routed_platform`, `escalation_sla_due_at`, `resolved_at`, `resolution_note`) фиксируется в PG18. Это даёт честный расчёт **NPS клиники и каждого врача** в аналитике!
3. **Ветка `1–3★` — Тихий перехват и SLA-деэскалация (Белая альтернатива Review Gating):**
   - Создаётся выделенное событие **`nps_negative_shield`** (убирается поддельный `cito_acute_pain`), `proactive_clinical_alerts (severity = 'critical')`, срочная задача с `sla_due_at = now + 15 мин` и реалтайм-пуш в Telegram **Главврачу + Управляющему** (в `solo_doctor` — **лично врачу**), строго в `clinics.timezone`.
   - Пуш содержит: инициалы пациента (323-ФЗ ст. 13), врача, оценку `1–3★`, комментарий, кнопки `[📞 Позвонить]` / `[✓ Беру в работу]` и краткий скрипт деэскалации («Выслушать без спора → Признать дискомфорт → Предложить бесплатный контрольный осмотр у главврача»).
   - **Таймер автоэскалации:** если за `30 минут` (в рабочие часы клиники) никто не нажал `[Беру в работу]`, алерт автоматически эскалируется на уровень выше (Владельцу сети).
   - **Честность:** мы никогда не обманываем пациента и при явном запросе ссылок на площадки отдаём их честно — перехват работает за счёт **скорости заботы**, а не за счёт обмана.
4. **Ветка `4–5★` — `SmartPlatformBalancer` + ПроДокторов-бустер + Виральная петля:**
   - **Анти-парадокс выбора и Анти-всплеск:** вместо простыни из 5 ссылок алгоритм выбирает **1 приоритетную площадку** (плюс опционально 1 запасную) из настроенных в `SETTINGS_REGISTRY` (`Яндекс.Карты`, `2ГИС`, `ПроДокторов`, `СберЗдоровье`, `НаПоправку`) с учётом:
     - дневного лимита приглашений на одну площадку (`maxDailyPerPlatform`, по умолчанию `3–5/день` — имитирует естественную органику, 0 всплесков для антифрода Яндекса/2ГИС!);
     - приоритета дефицитной площадки (где у клиники меньше отзывов или ниже рейтинг);
     - если у врача заполнена персональная ссылка на ПроДокторов — приоритизируем персональную карточку врача!
   - **Бустер верификации на ПроДокторов:** в приглашении на ПроДокторов добавляется 1 строка: *«Чек и договор о приёме уже доступны в вашем личном кабинете — прикрепите их при отправке, чтобы отзыв сразу прошёл проверку»*.
   - **Виральная петля на пике эмоций (Повторные `5★`):** если пациент уже ставил `5★` и получал ссылку на карты в последние 12 месяцев, вместо повторного спама картами система мгновенно предлагает **реферальный бонус** («Подарите другу сертификат на 1 500 ₽ — получите 1 500 ₽ на свой счёт в клинике», поверх `TelegramReferralLoyaltyService`, см. Раздел 8.3)!
5. **Безопасные AI-черновики ответов на публичные отзывы (323-ФЗ Shield):**
   - При генерации ответа администратору/управляющему на опубликованный отзыв с Яндекс.Карт / ПроДокторов системный промпт + `MedicalSecrecyWarden` гарантируют **запрет на подтверждение факта обращения и раскрытие диагноза/процедур в публичном ответе** (в РФ публичный ответ клиники *«Иван Иванович, но вы же сами отказались удалять зуб 46»* — прямое нарушение ст. 13 323-ФЗ и штраф!).

---

## Раздел 5. Телефония АТС и AI Speech-to-Booking (Mango / UIS / Novofon / Zadarma / Asterisk)

### 5.1. Единый адаптер АТС и потоковый Anti-OOM конвейер аудио

В `R1` (`eba5c6b80c`) уже сделан важный шаг: `missedCallService.ts` ставит 60-сек задачу, а `telephonyWebhookEndedService.ts` ставит задачу `telephony.transcribe_recording`. Но системно остаются три критических пробела: очередь `"telephony_stt"` не слушается воркером сервера (`R1-DELTA-01`), скачивание аудио идёт целиком в RAM (`resp.arrayBuffer()` без лимита — риск OOM на 4 ГБ ОЗУ), и после STT нет никакого AI-анализа звонка.

**Целевая архитектура контура телефонии (`Telephony & Call Intelligence Pipeline`):**

1. **Единый `TelephonyProviderAdapter` (5 провайдеров РФ из коробки):**
   - Поддерживаемые адаптеры: **Mango Office** (REST/Webhook + `vpbx_api_key/salt` HMAC), **UIS / CoMagic** (Webhook + коллтрекинг + нативный транскрипт), **Novofon** (бывш. российская ветка Zadarma, HTTP POST webhook + signature), **Zadarma** (API + recording URL), **Asterisk AMI/ARI** (on-prem / локальная АТС, `telephonyAmiIngest.ts`).
   - Все адаптеры нормализуют входящие вебхуки в единый доменный контракт: `TelephonyNormalizedEvent` (`ringing | answered | missed | ended | recording_ready | transcript_ready`), с валидацией подписи провайдера, защитой от replay и SSRF-валидацией `recordingUrl` (`validateSsrfSafeRecordingUrl`).
2. **4-ступенчатый фильтр экономии токенов/STT ДО платной транскрибации (`Pre-STT Spam & Noise Guard`):**
   - **Ступень A (Native-First):** если АТС (например, UIS / CoMagic или Mango Речевая аналитика) уже прислала готовый `fullTranscript` → **не тратим квоту STT**, сразу передаём текст на шаг AI-анализа (`call_intelligence.analyze`, модель `Lite`).
   - **Ступень B (Zero-Cost Exclusion):** не ставим в очередь звонки внутренних добавочных, личные номера сотрудников (`users.phone`), известные номера спама/телемаркетинга (`telephony_spam_blocklist` — пополняется одним действием из карточки звонка админом!) и сбросы (`durationSeconds < 12` или статус АТС `auto_responder`).
   - **Ступень C (Локальный `Silero VAD` шлагбаум на 4–5 с, `0 ₽`):** для подозрительно коротких (`12–25 с`) неизвестных звонков до вызова облачного STT проверяется доля живой речи (`effectiveSpeechSeconds < 5` или шаблон «оставьте сообщение после сигнала / робот-обзвон банка» → мгновенный `skipped_ivr_or_silence`).
   - **Ступень D (Margin Shield квота):** проверка месячного/дневного бюджета STT клиники перед отправкой в облако (при исчерпании переключение на локальный `GigaAM v3 ONNX` / отложенную выборку только пропущенных/длинных `> 45 с` лид-звонков).
   - Прошедшие фильтр записи идут в выделенную очередь **`telephony_stt`** с **`concurrency = 1`** (бережная работа с 5400 RPM HDD и RAM!).
3. **Anti-OOM протокол скачивания аудио (`streamRecordingToTempFile`):**
   - Вызов строго ВНЕ транзакции PG18 и строго через **`OutboundCircuitBreakerRegistry` (`B5`, ключ `telephony_recording:<provider>`)** с `AbortSignal.timeout(30_000)`.
   - Проверка `Content-Length <= 25 * 1024 * 1024` (25 МБ ≈ 35–50 минут MP3/OGG) **ДО** чтения тела (когда заголовок присутствует) + обязательный байтовый лимит прямо во время чтения потока `ReadableStream` (на случай `Transfer-Encoding: chunked` без `Content-Length`!) в файл `os.tmpdir()/dente-stt-<uuid>.audio`; при превышении — немедленный `abort()`, закрытие `WriteStream` **до** `unlink` (без `EBUSY` на Windows!) и статус `skipped_too_large` (0 падений V8 Heap!).
   - Гарантированное удаление временного файла в `finally {}`.

---

### 5.2. Автоперехват пропущенных звонков за 60 секунд (`MissedCallRescueEngine`)

```mermaid
sequenceDiagram
    autonumber
    actor Caller as Пациент / Лид
    participant PBX as АТС (Mango / UIS / Novofon / Asterisk)
    participant API as MissedCallService
    participant PG as PG18 (advisory_lock + TaskQueue)
    participant GATE as RevenueDispatchGate

    Caller->>PBX: Входящий звонок (никто не взял трубку)
    PBX->>API: Webhook missed_call
    API->>PG: pg_advisory_xact_lock + дедуп 60с<br/>Создать срочную задачу + Лид (не patients!)
    API->>PG: Enqueue 'revenue.missed_call_intercept' (scheduledFor = now + 60s)
    API-->>PBX: 200 OK + WS TELEPHONY_MISSED_CALL на ресепшен

    Note over PG: Прошло 60 секунд (если админ перезвонил — автостоп!)
    PG->>API: Worker забирает 'revenue.missed_call_intercept'
    API->>PG: READ ONLY проверка: задача ещё needs_call?<br/>Нет исходящего звонка на этот номер за 60с?<br/>Нет новой записи у пациента?
    alt Клиника уже перезвонила или записала
        API-->>PG: Done (skipped: handled_by_staff)
    else Трубку так и не перезвонили
        API->>GATE: Dispatch (priority=P1, channel='auto', scope='service')
        Note over GATE: Известный пациент: TG -> MAX -> WA -> VK -> SMS<br/>Новый номер: WA (если настроен) -> SMS!
        GATE->>Caller: Рабочее время: «Мы не успели ответить на звонок в «{Клиника}»!<br/>Напишите сюда или выберите удобное время онлайн: {bookingLink}»<br/>Тихие часы: «Клиника откроется в 09:00, мы обязательно перезвоним.<br/>Записаться онлайн можно прямо сейчас: {bookingLink}»
    end
```

**Ключевые архитектурные правила перехвата:**
- **Обязательная проверка исходящего перезвона:** перед отправкой сообщения на 60-й секунде воркер проверяет не только `communication_tasks.status`, но и наличие свежего исходящего `communication_events (direction='outbound', caller_phone=X, created_at >= missed_at)` — если администратор уже перезвонил через трубку АТС, не шлём лишнее «мы не успели ответить»!
- **Умный канал для нового номера:** в `R1` для неизвестного звонившего сразу отправлялось платное SMS (`revenueTaskHandlers.ts:225`). Через `RevenueDispatchGate (channel: "auto")` для нового номера сначала проверяется WhatsApp (если настроен WABA/агрегатор — доставка интерактивная и дешевле/эффективнее для переписки!), и только при недоступности — короткое SMS (`<= 2` сегментов) с короткой ссылкой онлайн-записи.
- **Тихие часы (нерабочее время клиники):** это единственный случай, когда `P1` транзакционный ответ разрешён ночью — **строго в течение 2 минут после того, как клиент сам позвонил в закрытую клинику** (настраивается флагом `autopilot.missed_call.after_hours_auto_reply`, по умолчанию `true`), **но с жёстким per-phone cooldown `12 ч`** (повторные ночные звонки спамеров или робота с того же номера не вызывают повторных платных SMS!).

---

### 5.3. AI Speech-to-Booking, разбор «слитых» звонков и коучинг администраторов

После получения транскрипта (`Gemini Audio / SpeechKit / SaluteSpeech`, локальные On-Demand веса `GigaAM v3 ONNX` / `sherpa-onnx` / `whisper.cpp base` + `DentalLexiconNormalizer`, или нативный текст АТС) запускается **`CallIntelligenceAnalyzer`** (строго вне PG TX):

1. **Периметр 152-ФЗ (Обязательный шаг!):**
   - Весь сырой транскрипт проходит через **`AiPrivacySession.sanitizeText()` (`B5`)**: ФИО, телефоны, даты рождения, адреса и СНИЛС заменяются на детерминированные псевдонимы (`[PERSON_1]`, `[PHONE_1]`) **до** отправки во внешнюю LLM.
   - При политике клиники `aiPrivacyPolicy === 'rf_only'` (`ai.privacy.mode`, единый ключ в `SETTINGS_REGISTRY`!) или `'local_only'` динамический роутер (`ModelManifestV2` + `Sealed AI Gateway Relay` без ключей в `.exe`, см. `CLINICAL_AI_BRAIN §6.4`) направляет запрос исключительно в РФ-модели (`YandexGPT` / `GigaChat`) или локальную `Ollama` с честным статусом при недоступности (0 молчаливого фолбэка в зарубежные облака!); все затраты пишутся в **`ai_usage_ledger` (`B5`)** в `*Kopecks BIGINT`!
2. **Структурированный анализ звонка (`call_ai_analyses`, DDL `0326`):**
   - `callIntent`: `"primary_booking" | "price_inquiry" | "reschedule_cancel" | "existing_patient_question" | "complaint" | "other_non_target"`
   - `callOutcome`: `"booked" | "missed_price_objection" | "missed_think_about_it" | "missed_no_slots" | "missed_admin_no_close" | "missed_service_unavailable" | "resolved_info" | "spam"`
   - `requestedServiceCategory`: нормализованный тег категории (`"implant" | "prosthetics" | "therapy" | "hygiene" | "ortho" | "surgery" | "pediatric" | "diagnostics"`) — маппится на **реальную медианную цену этой категории в `service_catalog_items` клиники** для честного расчёта поля `estimated_lost_kopecks` (отдельно от фактической кассы!).
   - `objectionQuotes[]`: 1–2 дословных обезличенных фрагмента причины отказа (*«дорого 45 тысяч за коронку»*, *«мне нужно в субботу после 16:00»*).
   - `adminScore (0..100)` + `coachingChecklistJson`: 6 объективных булевых критериев (приветствие, выявление боли/запроса, перевод с цены на ценность консультации, отработка возражения, предложение 2 конкретных окон, договорённость о следующем шаге) + 1 короткая конструктивная рекомендация администратору (**скрыто в `solo_doctor`!**).
   - `rescueDraftText` + `suggestedSlotIds[]`: система в короткой `READ ONLY` TX подбирает 2–3 ближайших реальных свободных слота у врача нужного профиля (например, в субботу после 16:00, если звонивший просил именно субботу!) и формирует **готовый безопасный черновик реанимации** (0 диагнозов, проверка `MessageTemplateEngine.detectMedicalSecrecyLeaks`!).
3. **Замыкание петли — быстрая реанимация «слитого» звонка (`Speech-to-Booking`):**
   - Если `callOutcome` начинается с `missed_*` и в CRM за 15 минут после звонка не появилась запись этого пациента/лида (маркетинговые рассылки этому номеру без согласия `38-ФЗ` запрещены — разрешён только одиночный сервисный ответ на входящий звонок или ручная обработка админом):
     - В карточке звонка (и в ленте «Автопилота выручки») появляется карточка **«Упущенный звонок · ~45 000 ₽»** с причиной («Сказал дорого / не предложены слоты»), готовым черновиком сообщения со свободными окнами и 1 кнопкой **`[Отправить предложение в мессенджер]`** (или **`[Создать запись]`**, если клиент просил конкретное время).
     - Для крупных слитых запросов (`estimated_lost_kopecks >= 5_000_000` копеек = `50 000 ₽`, например имплантация/виниры/ортопедия) уходит тихий приоритетный алерт старшему администратору / куратору (или соло-врачу) в CRM и Telegram-кокпит.
   - Когда реанимированный лид записывается и оплачивает визит, в `revenue_attribution_events` фиксируется `kind = 'call_rescue_converted'`, и **фактический оплаченный чек** попадает в реальный ROI Автопилота!


---

## Раздел 6. Telegram-пульт владельца, куратора и врача (`Owner & Staff Cockpit 2.0`)

### 6.1. Ролевая архитектура, жёсткий RBAC и периметр 323-ФЗ ст. 13

В `R1` (`eba5c6b80c`) были устранены критические поломки доставки (`decryptTelegramChatId`), UTC-сдвиг и чтение legacy `amountRub`. Для доведения кокпита до промышленного уровня **`Cockpit 2.0`** фиксируются 4 системных инварианта безопасности:

1. **Единая проверка RBAC без исключений (исправление `daemonJobRegistry.ts:347`):**
   - В текущем `daemonJobRegistry.ts:347` в список получателей финансового вечернего отчёта ошибочно попала роль `admin` (прямое противоречие Мандату 8n: `admin`/`registrar` не имеют доступа к `analytics.pnl`!).
   - Единый предикат **`isExecutiveStaffRole(role, clinicMode)`** применяется как на входящих callbacks (`cockpitService.ts`), так и в планировщике рассылок (`daemonJobRegistry.ts`):
     - Финансовый дайджест и финансовые аномалии: **только `owner`, `chief_doctor`, `manager`** (а в режиме `solo_doctor` — также `doctor`).
     - Пульт куратора (зависшие планы, VIP-звонки, заявки на рассрочку): `owner`, `chief_doctor`, `manager`, `curator` (в `solo_doctor` объединяется с пультом врача).
     - Пульт врача (утренняя смена, пациент в холле, закрытое окно Gap-Filler): `doctor` (строго только свои записи!).
     - Пульт регистратуры (холл, неподтверждённые на завтра, горящие окна): `admin` / `administrator` / `reception` (0 доступа к управленческому `analytics.pnl`, марже и ЗП врачей!).
2. **Строго личные (`private`) чаты и актуальность профиля:**
   - Привязка сотрудника возможна только через одноразовый QR-токен (`denteTelegramLinkCodes`) с проверкой `chat.type === "private"`. Попытка добавить бота в групповой чат для финансовых/клинических пушей блокируется автоматически.
   - Перед каждой отправкой и каждым callback проверяется `users.isActive === true` (уволенный сотрудник мгновенно теряет доступ к пульту в ту же секунду, синхронно с отзывом `staff_sessions` из `S1-B`!).
3. **Санитизация 323-ФЗ ст. 13:** все пуши проходят `sanitizeStaffPushFor323FZ` — только инициалы пациента (`Иванов А.С.`), 0 диагнозов, 0 паспортных данных, 0 МКБ-10.

---

### 6.2. Живой пульс по часовому поясу клиники (`clinics.timezone`)

| Событие / Время (`clinics.timezone`) | Получатель | Состав данных (100% реальный PG18, `*Kopecks BIGINT`) | Интерактивные кнопки |
|---|---|---|---|
| **08:30 — Утренний прогноз смены** | Владелец/Управляющий (сводка) + Врачи (личная смена) | • Запланировано визитов и расчётная загрузка кресел (`%` от реальных смен `doctor_shift_rosters`, а не хардкодных `10ч × кресла`!).<br>• Неподтверждённые записи на сегодня/завтра (с выделением `high-risk`).<br>• Открытые «дыры» в расписании на сегодня.<br>• Врачу: его таймлайн пациентов (инициалы, время, статус подтверждения). | `[📅 Сетка сегодня]` · `[⚠️ Неподтверждённые]` · `[🖥️ Открыть CRM]` |
| **21:00 — Вечерний дайджест владельца** | `owner` / `chief_doctor` / `manager` (и `doctor` в `solo_doctor`) | • **Чистая касса дня** (`paid − refunded`), разбивка: Нал / Карта / СБП / Депозиты.<br>• **Возвраты и Скидки за день** (отдельной строкой — мгновенный контроль утечек!).<br>• **Загрузка кресел** (`%`) и **Дисциплина визитов** (Завершено / Отмены / Неявки).<br>• **Заработано Автопилотом:** факт в кассе сегодня и с начала месяца (`revenue_attribution_events`, с разбивкой по контурам!).<br>• **Точка внимания:** новые зависшие планы `>= 100К ₽`, перехваченные `1–3★` NPS, слитые VIP-звонки.<br>• Для `network`: компактная сводка по филиалам (1 строка = 1 филиал). | `[💰 Чеки Автопилота]` · `[🏢 По филиалам]` · `[✓ Принято]` |

---

### 6.3. Реалтайм-алерты аномалий и интерактивная реакция (`OwnerAnomalyAlertEngine`)

Вместо пассивного ожидания вечера владелец/главврач/куратор получает **мгновенные сигналы по аномалиям** с настраиваемыми порогами (`SETTINGS_REGISTRY`), дедупликацией (`dedupeKey` в `proactive_clinical_alerts`) и cooldown (защита от «шторма алертов»):

| Тип алерта (`alert_kind`) | Триггер и порог по умолчанию | Кому уходит | Интерактивные действия в 1 тап |
|---|---|---|---|
| **`nps_negative_shield`** | Пациент поставил `1–3★` | Главврач + Управляющий (в `solo_doctor` — врач) | `[✓ Беру в работу (сброс SLA)]` · `[📞 Позвонить]` · `[Открыть карту]` |
| **`large_slot_cancelled`** | Отменён слот `>= 90 мин` или по плану `>= 50 000 ₽` (если Gap-Filler в режиме `assist_approval`) | Старший админ / Управляющий (в `solo_doctor` — инфо об автозапуске) | `[🚀 Запустить волну 3 кандидатам]` · `[Открыть сетку]` |
| **`refund_or_discount_anomaly`** | Возврат платежа `>= 10 000 ₽` ИЛИ ручная скидка `>= 20%` (не по промокоду) | Владелец (RBAC `executive`) | `[📄 Детали чека]` · `[✓ Согласовано]` |
| **`cash_shift_discrepancy`** | Закрытие кассовой смены (`CashShiftClosingModal`) с расхождением наличных `!= 0 ₽` | Владелец (RBAC `executive`) | `[🧾 Акт смены в CRM]` · `[✓ Проверено]` |
| **`vip_call_lost`** | `CallIntelligenceAnalyzer` пометил звонок `>= 50 000 ₽` как `missed_*` | Куратор / Старший админ (в `solo_doctor` — врач) | `[💬 Отправить слоты пациенту]` · `[📞 Перезвонить]` |
| **`autopilot_channel_degraded`** | `OutboundCircuitBreaker` перешёл в `OPEN` по каналу доставки ИЛИ остаток SMS-квоты `< 10%` | Владелец / ИТ-админ | `[⚙️ Диагностика каналов]` · `[Повторить проверку]` |

---

### 6.4. Telegram Mini App (`WebApp` поверх `webAppValidator.ts`)

В репозитории уже существует криптографический валидатор `apps/api/src/services/telegram/referralLoyalty/webAppValidator.ts` (`HMAC-SHA256` проверка `Telegram.WebApp.initData`). Вместо перегрузки чат-бота десятками текстовых сообщений в волне `R5/R6` на его базе разворачивается **единая сверхлёгкая точка Mini App (`<= 60 КБ` gz, 0 установки APK)** с двумя ролевыми входами:
- **Mini App Владельца / Соло-врача:** 3 экрана — (1) *Пульс сегодня* (касса, кресла, честная выручка Автопилота с детализацией чеков), (2) *Алерты и Действия* (1–3★ щит, слитые звонки, горящие окна, подтверждение волн), (3) *Тумблеры Автопилота* (мастер-выключатель и контуры).
- **Mini App Пациента:** единый мобильный кабинет внутри Telegram — предстоящие записи (быстро подтвердить/перенести), 3-Tier смета, история чеков и кнопка «Справка 13% НДФЛ», личная реферальная ссылка. **Двойной бизнес-эффект:** пациент получает бесшовный сервис уровня Apple, а клиника бесплатно получает привязанный `chat_id` для 0-рублёвых сервисных уведомлений!

---

## Раздел 7. Единый Омниканальный Движок (`RevenueDispatchGate`), Комплаенс РФ (38-ФЗ / 152-ФЗ / 323-ФЗ), Анти-бан, Экономия Токенов и Честная Атрибуция

### 7.1. `RevenueDispatchGate` — универсальный шлюз отправки (закрывает `R1-DELTA-02`)

Чтобы навсегда искоренить проблему «70–85% пациентов без Telegram отваливаются на входе `enqueueMessage`, а кнопки живут в RAM», **все** сценарии Автопилота (`PlanHunter`, `GapFiller`, `NoShowKiller`, `ReputationShield`, `MissedCallRescue`, `GrowthRecall`) обращаются **исключительно** к единому сервису `apps/api/src/services/revenue/dispatch/revenueDispatchGate.ts`:

```ts
export interface RevenueDispatchRequest {
	readonly organizationId: string;
	readonly clinicId?: string | null;
	readonly patientId?: string | null;
	readonly recipientPhone?: string | null; // для новых лидов (пропущенный звонок)
	readonly channel: "auto" | CommunicationChannelCode;
	readonly priority: "P0" | "P1" | "P2" | "P3";
	readonly scope: "service" | "marketing";
	readonly intent: CommunicationIntentCode;
	readonly body: string;
	readonly fallbackSmsBody?: string; // компактный текст <= 2 SMS-сегментов (~130 симв.)
	readonly replyMarkup?: OmnichannelReplyMarkup; // персистируется в communication_outbox.reply_markup_json!
	readonly dedupeKey: string;
	readonly scheduledAt?: Date;
	readonly attribution?: {
		readonly sourceKind: RevenueAttributionKind;
		readonly entityId?: string | null;
		readonly sequenceId?: string | null;
	};
	readonly experiment?: {
		readonly experimentId: string;
		readonly variantKey: string;
	};
}
```

**5-шаговый конвейер внутри `RevenueDispatchGate`:**
1. **`PatientContactThrottle` (P0..P3) и Мгновенный отзыв `СТОП` (`Opt-Out Cancel Cascade`):** в короткой `READ ONLY` TX считает касания пациента за последние 24ч / 48ч / 7д / 14д по всей таблице `communication_outbox` + ручным `communication_events` (с учётом приоритета `P0..P3` и проверки активного `ChatTakeover` / ручного ответа оператора `< 24ч` для `P2/P3`). При получении входящего `СТОП` / `Отписаться` транзакция отзыва согласия **одновременно** отменяет все стоящие в очереди сообщения `UPDATE communication_outbox SET status = 'cancelled_opt_out' WHERE patient_id = $1 AND scope = 'marketing' AND status IN ('pending', 'scheduled')`, чтобы уже запланированная волна не улетела вслед за отпиской!
2. **`SmartChannelResolver` (`channel: "auto"`) + Анти-Бан WABA (`Quality Guard`):** перебирает приоритетный список каналов клиники (дефолт РФ 2026: `["push", "telegram", "max", "whatsapp", "vk", "sms"]`; для неизвестного номера без `patientId` — `["whatsapp", "sms"]`) и выбирает **первый канал**, для которого одновременно выполнены 5 условий (плюс автопауза `P3 marketing` по WABA на 24ч при всплеске ошибок/отписок `429 / 131048 > 2%`, чтобы Meta не забанила номер клиники!):
   - канал настроен в `ClinicSecretVaultService` (`S1-B`) или имеет активный VAPID/FCM транспорт (для `push`);
   - `outboundCircuitBreaker.getState("channel:" + ch + ":" + orgId) !== "OPEN"` (`B5`);
   - у пациента/лида найден валидный адрес (активная подписка в `push_subscriptions` для `push` из белого PWA/APK клиники; `chat_id` для TG/MAX/VK или E.164 телефон для WA/SMS);
   - проходит `decideConsent(consents, ch, scope)` (для `P3 marketing` строго `state === "granted"`);
   - для `sms`: не исчерпана дневная квота `uis_sms_chat_quotas` и `fallbackSmsBody ?? body` проходит `checkChannelFit("sms", ...)`.
   - **Privacy Guardrail для `push` (`323-ФЗ` ст. 13):** заголовок и текст WebPush/FCM проходят `MessageTemplateEngine.detectMedicalSecrecyLeaks` с `strictNoPhi = true` (0 диагнозов, 0 номеров зубов, 0 названий процедур и сумм долга на экране блокировки; подробности открываются только в авторизованном кабинете клиники). При HTTP `404`/`410` или `NotRegistered` подписка помечается `is_active = false`, `revoked_at = now()`, а `dispatcherCore` в том же цикле переходит на следующий канал (`telegram -> max -> whatsapp -> vk -> sms`).
3. **Универсальный рендер интерактива (`reply_markup_json`):**
   - **Снос `outboxReplyMarkupStore` в RAM (`dispatcherCore.ts:55-58`):** `reply_markup_json JSONB` сохраняется в колонку `communication_outbox` (DDL `0325`) и переживает любые рестарты и отложки через тихие часы!
   - Перед отправкой в `channelRouter.ts` универсальная структура `{ buttons: Array<Array<{ text, callbackData?, url? }>> }` нативно адаптируется под канал:
     - `telegram` / `max` / `vk` → нативные inline-кнопки API;
     - `whatsapp` (WABA) → Interactive Reply Buttons (до 3 кнопок) или CTA URL-кнопка; при использовании агрегаторов/SMS — кнопки с `url` вклеиваются короткой ссылкой, а `callbackData` заменяются понятной подсказкой («Ответьте 1 — подтвердить, 2 — перенести»).
4. **Двойной фильтр 323-ФЗ и тихих часов (`clinics.timezone`):** `MessageTemplateEngine.detectMedicalSecrecyLeaks` + `decideQuietHours` (отложка `P1/P2` до утра, `suppress` для `P3`).
5. **Отказоустойчивая отправка через `OutboundCircuitBreakerRegistry` (`B5`):** если выбранный канал при физической отправке упал (`5xx` / timeout / `429` / `not_configured`), circuit breaker учитывает сбой, а `dispatcherCore` бесшовно переносит строку на следующий подходящий канал из `SmartChannelResolver` (с автоматической подменой текста на `fallbackSmsBody` при каскаде на SMS!).

---

### 7.2. Матрица каналов РФ 2026 и Воронка Захвата `chat_id` / `Push` (`Identity Capture`)

| Канал | Цена касания | Может писать первым по телефону? | Риски и реалии РФ 2025–2026 | Роль в каскаде DENTE |
|---|---|---|---|---|
| **WebPush (iOS 16.4+ PWA) & Android FCM/RuStore (`push_subscriptions`)** | **0 ₽** | Да (после разовой подписки пациента в белом приложении клиники) | Бесплатно навсегда без `$99/год` Apple Dev. Серверы APNs/FCM вне РФ → **строго `0 PHI`** на экране блокировки (`323-ФЗ`); на iOS 16.4+ работает после установки PWA «На экран Домой» | **Приоритет №0** (если пациент установил White-Label PWA/APK клиники из `GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md`) |
| **Telegram Bot + Mini App** | **0 ₽** | Нет (нужен `/start` / deep-link) | Высокая вовлечённость, идеальный UX кнопок и Mini App; ограничения на звонки/медиа требуют стабильного прокси/вебхука | **Приоритет №1** (если привязан `chat_id`) + основной пульт владельца/врача |
| **MAX (VK Bot API)** | **0 ₽** | Нет (для бота нужен старт чата; агрегаторы дают номерные сессии) | Ключевая российская платформа 2025–2026 с полной локализацией данных в РФ (0 рисков ст. 12 152-ФЗ и блокировок!) | **Приоритет №2** (и №1 для клиник в режиме `rf_only`!) |
| **WhatsApp (WABA / Wazzup / Green-API)** | Платно (WABA сессии / подписка агрегатора) | **Да** (WABA — через одобренные шаблоны; агрегаторы — напрямую) | Высокое проникновение в РФ, но дорогой WABA, риски блокировок серых шлюзов и зарубежная юрисдикция (требует 0 PHI в тексте!) | **Приоритет №3** — главный «мост» для новых номеров и пациентов без Push/TG/MAX |
| **VK Сообщество** | **0 ₽** | Нет (нужно согласие/сообщение в группу) | Отлично работает в регионах РФ и для клиник с трафиком из VK Рекламы | **Приоритет №4** (для пациентов из VK) |
| **SMS (`sms.ru` / `smsc.ru`)** | ~3–6 ₽ / сегмент | **Да** (100% охват) | Дорого при длинных текстах (70 симв. кириллицы = 1 сегмент!), обязательна регистрация имени отправителя | **Страховочный канал №5** строго для `P0/P1` с `fallbackSmsBody` и `uis_sms_chat_quotas` |
| **Email (SMTP)** | **0 ₽** | **Да** | Низкая оперативность (не подходит для Gap-Filler), но идеален для чеков, 3-Tier смет PDF и справок КНД 1151156 | Документарный канал (`document_ready`) |

> **Ключевая продуктовая механика — Бесшовный захват `chat_id` (экономит клинике 15 000–40 000 ₽/мес на SMS и WABA!):**
> Поскольку Telegram и MAX бесплатны, но требуют первого шага от пациента, система встраивает **4 автоматические точки привязки** с одноразовым deep-link `p_<shortToken>`:
> 1. **Печатные документы (`F11-A` Swiss Print Kit A4):** аккуратный QR-код в футере договора, плана лечения и памятки (*«Получать напоминания о приёме и готовую справку на возврат 13% НДФЛ в Telegram / MAX»*);
> 2. **Экран 3-Tier сметы (`PublicBudgetSignPage`) и экран онлайн-записи:** кнопка `[Получать напоминания в Telegram / MAX]`;
> 3. **Стойка ресепшена (тейбл-тент PDF генерируется в Настройках `S4`):** QR для мгновенной привязки по номеру телефона;
> 4. **Первое SMS-напоминание:** короткая строка «Удобнее в Telegram? Подключите бота: {link}».

---

### 7.3. Правовой щит РФ: 38-ФЗ, 152-ФЗ и 323-ФЗ (Архитектурные инварианты)

| Закон и санкция (2025–2026) | Зона риска в CRM-автопилотах | Как DENTE гарантирует комплаенс программно |
|---|---|---|
| **38-ФЗ «О рекламе» ст. 18** (`ч. 4.1 ст. 14.3 КоАП РФ`: штраф юрлицу **100 000 – 500 000 ₽** за спам без отдельного согласия) | Отправка акций, приглашений на профгигиену или реферальных офферов пациентам без явного раздельного согласия на рекламу | Жёсткое разделение `scope = 'service'` (подтверждение визита, этапы начатого плана, ответ на пропущенный, 6-мес гарантийный осмотр `L1`, готовность справки НДФЛ) vs `scope = 'marketing'` (промо, реактивация спящей базы, рефералы). Для `marketing` обязательна запись `patient_communication_consents (scope='marketing', state='granted')` с неизменяемым `evidence` (бланк `marketingAndDisseminationConsents.ts` `L1`) + мгновенная отписка по `СТОП`. |
| **152-ФЗ «О персональных данных»** (ст. 18 локализация, ст. 12 трансграничная передача; `ст. 13.11 КоАП РФ`: **до 6 000 000 ₽** и оборотные штрафы за утечки) | Отправка сырых записей/транскриптов звонков и ФИО пациентов в зарубежные LLM; хранение первичной базы за рубежом | 1) Первичная БД PG18 всегда в РФ / on-prem в клинике; 2) Обязательный **`AiPrivacySession` (`B5`)** + `Sealed AI Gateway Relay` + `ModelManifestV2` перед любым внешним AI-запросом (обезличивание ФИО/телефонов/СНИЛС); 3) В `SETTINGS_REGISTRY` (`ai.privacy.mode`) доступен режим **`rf_only`** (только РФ-каналы MAX/VK/SMS + YandexGPT/GigaChat/SpeechKit) и **`local_only`** (локальные веса `GigaAM v3 / sherpa-onnx / whisper.cpp base` + Ollama, строго по правилам On-Demand загрузки без раздувания `.apk`!). |
| **323-ФЗ ст. 13 (Врачебная тайна)** | Упоминание диагнозов, номеров зубов и хирургических операций в открытом тексте WA/TG/SMS или в публичных ответах на отзывы | Двухслойная приватность (нейтральный хук в мессенджере + 2FA-экран для деталей) + двойной скан `MessageTemplateEngine.detectMedicalSecrecyLeaks` (на входе и перед отправкой) + фильтр запрета раскрытия факта визита в AI-черновиках ответов на отзывы. |

---

### 7.4. Шаблоны, A/B-эксперименты и Честная Атрибуция Выручки (`RevenueAttributionEngine`)

1. **Управляемые шаблоны и A/B-эксперименты без лишней сложности:**
   - Каждый сценарий использует версионируемый шаблон из `communication_templates` (с предпросмотром на реальных данных в `S4` и автоматическим тестом на отсутствие утечек 323-ФЗ при сохранении!).
   - В таблице `autopilot_ab_experiments` (или метаданных кампании) можно задать 2 варианта формулировки (`variant_a` vs `variant_b`) и опциональную **контрольную Holdout-группу `5–10%`** (для сетей клиник — математическое доказательство **Incremental Lift** «сколько денег пришло *сверх* естественной органики»). Распределение детерминировано по `FNV-1a(orgId:experimentId:patientId) % 100` — пациент всегда получает единый стиль коммуникации.
2. **Честная Атрибуция Выручки (`revenue_attribution_events`, DDL `0326`) — Zero Double-Counting:**
   - **Шаг 1 (Фиксация касания / конверсии):** при отправке/клике/брони через Автопилот фиксируется `touchpoint` с `source_kind` (`plan_hunter`, `waitlist_gap_filled`, `missed_call_rescue`, `call_rescue`, `warranty_recall`, `sleeping_reactivation`, `referral_invite`), `patient_id`, `treatment_plan_id?`, `appointment_id?`, `experiment_variant?`, `occurred_at`.
   - **Шаг 2 (Связка с реальным чеком `payments`):** при проведении оплаты (`payments.status = 'paid'`) в `onTenantTxCommit` (через фоновую задачу `revenue.attribute_payment` — не тормозя кассу!) движок находит релевантную причину в строгом порядке приоритета:
     1. *Прямая атрибуция (100% точность):* `payment.invoice_id → appointment_id` совпадает с `waitlist_slot_offers.booked_appointment_id` (Gap-Filler) или запись создана напрямую из `missed_call_rescue` / `call_ai_analyses` / `referral_invite`.
     2. *Оконная атрибуция (Last-Eligible-Touch):* если прямой связки нет, берётся **последнее результативное касание** (открытие ссылки / ответ / шаг цепочки) по этому `treatment_plan_id` (окно `30 дней`) или `patient_id` (окно `14 дней` для Recall/Реактивации).
   - **Инвариант Zero Double-Counting:** `UNIQUE (organization_id, payment_id)` для primary-атрибуции — **один рубль в кассе никогда не считается дважды** (даже если пациент сначала получил напоминание по плану, а потом перенёсся через Gap-Filler!).
   - **Инвариант Возвратов (`B3-B`):** при `payments.status = 'refunded'` (или частичном возврате) автоматически обновляется `refunded_kopecks` в `revenue_attribution_events`, чтобы «Чистая выручка Автопилота» всегда сходилась до копейки с финансовым леджером клиники!

---

### 7.5. Анти-бан мессенджеров (WhatsApp / MAX / Telegram / VK), Производственный календарь РФ и Тотальная экономия токенов / SMS / STT `[ARCHITECT-ADDITIONS]`

Чтобы клиника не потеряла свой номер WhatsApp за 2 дня рассылок, не слила бюджет на пустые SMS/STT-вызовы и не сожгла квоту LLM на однотипные вопросы «где у вас парковка?», в `RevenueDispatchGate`, `OmnichannelBotEngine` и `TelephonyPipeline` вшиваются 4 детерминированных защитных контура:

#### 1. Анти-бан щит мессенджеров (`MessengerAntiBanShield`)
| Канал | Главный риск блокировки | Программная защита в `RevenueDispatchGate` / `dispatchWorker` |
|---|---|---|
| **WhatsApp (WABA vs агрегаторы Wazzup/Green-API)** | Бан номера за залповую рассылку «холодным» номерам, ровные интервалы 1000 мс, высокий % жалоб «Спам» | 1) **Случайный джиттер (`Humanized Dispatch Jitter`):** между исходящими батч-сообщениями (`P2/P3`) выдерживается рандомная пауза `uniform(4_000, 14_000) мс` (0 машинного ритма!);<br>2) **Лимиты и прогрев номера (non-WABA):** жёсткий кап `<= 12 msg/min` и дневной прогрев нового подключения `20 → 50 → 100 → 150` новых диалогов/сут за 14 дней;<br>3) **WABA Template-First:** для инициации вне 24-часового окна строго утверждённые `UTILITY` (`service`) / `MARKETING` шаблоны с передачей `intent`;<br>4) При всплеске `429` / `blocked` — мгновенное открытие `OutboundCircuitBreaker` + алерт `autopilot_channel_degraded` владельцу. |
| **Telegram Bot** | Flood-wait `429 Retry-After` на батчах, жалобы на непрошенные сообщения | Лимит `<= 25 msg/sec` на токен и `<= 1 msg/sec` в один `chat_id`, строгое соблюдение `parameters.retry_after`, in-place редактирование кнопок (`editMessageText`) вместо второго пуша. |
| **MAX (VK Bot API) & VK Сообщество** | Отписки от группы, лимиты rate-limit, запрет на рекламу без подписки | Отправка строго пользователям с активной сессией/подпиской, уважение `Retry-After`, дефолтный приоритет `#1` в режиме `rf_only`. |
| **Все каналы (Жёсткий запрет холодных баз)** | Массовые жалобы и штраф `38-ФЗ` до `500 000 ₽` | **Программный `Anti-Cold-Spam Gate`:** исходящая инициация (`P2/P3`) разрешена **исключительно** для пациентов/лидов с реальной точкой касания в PG18 (визит, запись, звонок АТС, входящий чат, подписанное согласие). Загрузка CSV «холодной базы» для авто-рассылок запрещена на уровне API! |

#### 2. Разделение `service` vs `marketing` (`38-ФЗ`) и Производственный календарь РФ
- **Жёсткая матрица допустимости:**
  - `service` (`P0`/`P1`/`P2` сервисные: подтверждение записи, этапы начатого плана, готовая работа ЗТЛ, остеоинтеграция, `Post-Op D+1`/`D+7`, 6-мес гарантийный осмотр `L1`, справка 13% НДФЛ, автоответ на пропущенный звонок) — не требует рекламного согласия, но строго уважает тихие часы `clinics.timezone`.
  - `marketing` (`P3`: ДР-подарки со скидкой, реактивация спящей базы, акции, реферальные бонусы) — **строго** при `patient_communication_consents (scope = 'marketing', state = 'granted')`, с обязательной рабочей отпиской `СТОП`.
- **Производственный календарь РФ (`rfPublicHolidays.ts`, в `clinics.timezone`):**
  - Встроенный ежегодно обновляемый справочник госпраздников РФ (`1–8 января`, `23 февраля`, `8 марта`, `1 и 9 мая`, `12 июня`, `4 ноября`).
  - В официальные праздничные дни **автоматически запрещены** все `P3 marketing` рассылки до `11:00` локального времени, а в **`1–3 января` и `9 мая`** маркетинговые рассылки подавляются **круглосуточно** (`defer` на ближайший рабочий слот). Сервисные напоминания о реально назначенном приёме (`P1`) продолжают работать штатно!

#### 3. Тотальная экономия SMS (`SmsCostMinimizer`)
1. **Бесплатный трафик-щит:** `Push #0 → Telegram #1 → MAX #2 → VK #4` забирают до **70–85%** сервисных касаний с ценой **`0 ₽`**, экономя клинике `15 000–40 000 ₽/мес`.
2. **Анти-UCS2 и 2-сегментный потолок:** каждое сервисное сообщение имеет компактный `fallbackSmsBody <= 134` символов кириллицы (`<= 2` SMS-сегмента); перед отправкой в SMS-шлюз программно вырезаются эмодзи (1 эмодзи ломает кодировку и режет сегмент вдвое!) и длинные URL сжимаются в `/api/p/:code` / `/api/g/:code`.
3. **Квотный предохранитель:** проверка `uis_sms_chat_quotas` в `SmartChannelResolver` до постановки в очередь + алерт владельцу при остатке `< 10%`.

#### 4. Тотальная экономия STT и LLM (`Pre-STT 4-Step Filter` + `FaqZeroTokenResolver`)
- **На телефонии (Раздел 5.1):** 4-ступенчатый **`Pre-STT Spam/IVR/Staff Filter`** (Native-First транскрипт АТС → Zero-Cost Exclusion внутренних номеров, телефонов сотрудников `users.phone`, `telephony_spam_blocklist` и сбросов `< 12 с` → локальный `Silero VAD` `0 ₽` на 4–5 с для отсечения автоответчиков/банков → `Margin Shield` дневная квота STT) сокращает расходы на платную транскрибацию и LLM-разбор звонков на **25–35%**!
- **На входящих чатах (Раздел 8.7):** **`FaqZeroTokenResolver`** закрывает **~70% типовых вопросов пациентов с `0` LLM-токенов**, вызывая Lite-модель только на живые нестандартные диалоги и возражения!

---

## Раздел 8. Прорывные Growth-направления «Машины Денег»

Четыре высокомаржинальных контура, которые превращают DENTE CRM из «инструмента защиты от потерь» в **систему предсказуемого органического роста выручки на собственной базе клиники**:

### 8.1. Clinical & Warranty Recall Engine 2.0 (Двухконтурная Гарантия × 7 Клинических Когорт)

Стык здорового SQL-движка `apps/api/src/services/patients/recallCandidates.ts` (7 клинических когорт: снятие швов `7д`, эндодонтия `1м`, ортодонтия `1м`, дети `3м`, пародонтология `3м`, имплантаты `1/3/6/12м`, гигиена `6м`) и **Двухконтурной Гарантийной Матрицы `L1`** (`RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md`):
- **Юридическая безупречность (`ст. 16 ЗоЗПП РФ`):** система **не аннулирует** базовую законную гарантию на работу; вместо этого она отслеживает срок **расширенной договорной гарантии клиники** (например, +4 года на ортопедию/имплантацию при прохождении осмотра раз в 6 месяцев) из `warranty_certificates`.
- **Механика «Гарантийного чекапа» (`scope = 'service'`, `L1`):** за `14 дней` до полугодового срока пациенту уходит заботливое сервисное сообщение: *«Здравствуйте, {Имя}! Подошло время планового контрольного осмотра у доктора {Врач} для сохранения вашей расширенной гарантии клиники «{Клиника}». Подобрать удобное окно на ближайшие 2 недели?»* с кнопками быстрой записи.
- **Эффект:** конверсия гарантийного осмотра в запись — **45–60%** (в 4× выше рекламной рассылки «скидка на чистку»!), а каждый третий контрольный осмотр органически выявляет и закрывает сопутствующее лечение (кариес, рецессия, профгигиена).

### 8.2. Реактивация «спящей базы 6–24 мес» и Сезонный мультипликатор 13% НДФЛ (КНД 1151156)

1. **RFM-реактивация спящей базы (`6–12 мес` и `12–24 мес` без визитов):**
   - Ранжирование спящих пациентов по реальному историческому LTV (`SUM(payments.amount_kopecks)`) и статусу незакрытых планов — клиника начинает обзвон/рассылку с самых ценных и лояльных (кто раньше ставил `4–5★` и исправно лечился!), а не вслепую по алфавиту.
   - Строгое соблюдение `38-ФЗ`: промо-реактивация отправляется только при `marketing = granted`; для остальных формируется аккуратная очередь персональных звонков заботы администратору (звонок без автоматического автообзвона законен и персонализирован).
2. **Сезонный супер-триггер Январь–Март — «Готовая справка на возврат 13% НДФЛ»:**
   - Использует готовый `fnsTaxDeductionEngine.ts` + генератор `КНД 1151156` из `L1` (`e05df1ffe4`).
   - В январе–марте система мгновенно находит плательщиков с **чистой суммой оплаченных медуслуг (`paid - sellReturn` по `payer_patient_id`, без незакрытых авансов/абонементов)** за прошлый календарный год `>= 30 000 ₽`, вычисляет точную сумму налогового вычета в рамках лимита налогоплательщика ФНС (Код 1: `13%` до `150 000 ₽` базы / `19 500 ₽` возврата по расходам с 2024 года; Код 2 — `13%` без потолка, в т.ч. за супруга и детей) и отправляет сервисное уведомление: *«{Имя}, за прошлый год вы можете вернуть {refundRub} ₽ налогового вычета. Справка для налоговой готова в клинике «{Клиника}» — можно забрать в личном кабинете или на ресепшене, а заодно пройти профилактический осмотр»*.
   - **Эффект:** нулевое отторжение (пациенту реально дарят его законные деньги!), высочайшая лояльность и поток «тёплых» визитов в традиционно тихом январе–феврале.

### 8.3. Семейные кластеры, Лояльность 2.0 (Бонусы, Сертификаты, Абонементы) и Реферальные петли (`Family & Loyalty Flywheel`, `[USER-DIRECTIVE]`)

> **Атрибуция (`[USER-DIRECTIVE]` vs `[ARCHITECT-ADDITIONS]`):** Вводные владельца (`[USER-DIRECTIVE]`): бесплатный канал **`push` №0** в каскаде, полная интеграция **абонементов**, **бонусов**, **сертификатов**, **автопоздравлений с ДР**, **пропущенных звонков/визитов**, **щита 1–5★** и ИИ-настройки всех этих правил через [AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md) (`skill:loyalty-abonement-architect`, `skill:autopilot-revenue-tuner`). Доработано системно (`[ARCHITECT-ADDITIONS]`): модель «1 телефон = семья», формулы возврата по ст. 32 ЗоЗПП и авто-атрибуция источника лида по DID/UTM.

#### Аудит существующей базы (НЕ изобретать клонов!)
В PG18-схеме (`apps/api/src/db/schema/patientsSchema/loyaltyModules/`) и кассе уже существуют:
- **Бонусная система (`loyaltyBonusesTable.ts`):** `patient_bonus_balances` (`activePoints`, `pendingPoints`, `lifetimeEarnedPoints`, `lifetimeSpentPoints`, `lifetimeExpiredPoints`) и `bonus_transactions` (`amountPoints`, `balanceAfterPoints`, `type`, `relatedPaymentId`, `relatedInvoiceId`, `relatedReferralId`, `expiresAt`, `unspentPoints`, `clientMutationId`).
- **Подарочные сертификаты (`referralsAndCertificatesTable.ts` + `cashboxPaymentAdapter.ts`):** таблица `gift_certificates` (`serialNumber`, `nominalKopecks`, `initialBalanceKopecks`, `currentBalanceKopecks`, `purchaserPatientId`, `recipientPatientId`, `recipientPhone`, `status`, `expiresAt`, `relatedPaymentId`), погашение уже встроено в кассу через `certificateNumber` + `certificateAmountKopecks`.
- **Реферальная программа (`referralsAndCertificatesTable.ts` + `services/telegram/referralLoyalty/`):** `referral_campaigns` (`refereeWelcomePoints`, `referrerTier1Points`, `referrerTier2Points`, `minFirstSpendThresholdKopecks`), `patient_referral_codes`, `patient_referrals`, `familyAndChurnManager.ts`, `referralRewardsEngine.ts`.
- **Щит репутации `1–5★` (`ReviewCollectionPlugin` + `R3`):** оценки `1–3★` перехватываются в приватный инцидент главврачу/администратору (0 ухода на публичные площадки, отметка SLA на решение); оценки `4–5★` ведут на Яндекс Карты / 2ГИС / ПроДокторов + выдают реферальный код.

#### Что ДОБАВЛЯЕТСЯ в `Loyalty 2.0` (закрываем дыры относительно топовых CRM):
1. **Виральный реферальный цикл на пике `5★`:** после подтверждённой оценки `5★` (или повторного `5★`) пациент получает персональную реферальную ссылку/код из `patient_referral_codes`. **Антифрод:** баллы/бонус начисляются строго **после первого оплаченного чека** приведённого друга (`minFirstSpendThresholdKopecks` в `referral_campaigns`), 0 накруток фейковыми регистрациями!
2. **Семейный «соседний слот»:** если у пациента в семейной связке (`familyAndChurnManager`) есть супруг/ребёнок с подходящим сроком 6-мес профосмотра, бот при записи одного члена семьи предлагает соседнее окно.
3. **Активация «забытых депозитов», сгорающих бонусов и подарочных сертификатов:**
   - **Забытые депозиты (`dormant_deposit`):** если `patient_deposits > 0` и нет визитов > 90 дней → сервисное напоминание об остатке.
   - **Сгорающие бонусы (`bonus_expiry`):** регулярный scan `bonus_transactions.expires_at` (`unspent_points > 0`) за `14 дней` и `3 дня` до сгорания: *«У вас сгорает N бонусов ДентЛюкс 15 числа — используйте их на профосмотр или чистку»*.
   - **Полученные подарочные сертификаты (`gift_certificate_nudge`):** если по выданному `gift_certificates` (`current_balance_kopecks > 0`, `status = 'active'`) нет визитов 45 дней или осталось 21 день до рекомендуемого срока (`expires_at`) — мягкое напоминание получателю (или покупателю, если телефон получателя не указан). **Правовая броня РФ (ЗоЗПП):** просрочка даты на **оплаченном денежном** сертификате никогда не сжигает денежный остаток в доход клиники без возврата — `expires_at` блокирует только акционные/бонусные ваучеры (`is_promotional_voucher = true`), а денежный аванс честно возвращается или принимается к зачёту!
4. **Абонементы и предоплаченные пакеты услуг (`patient_abonements` — СЕЙЧАС ОТСУТСТВУЮТ, `0%` в коде!):**
   - Типовые стоматологические пакеты: «Годовая гигиена (2 профгигиены + фторирование)», «Курс вектора / пародонтологии (4 визита)», «Ортодонтическое сопровождение (12 месяцев активации)», «Реминерализация детям (3 визита)».
   - **Строгая финансовая механика (`54-ФЗ` и ЗП врачей IDENT):**
     - Покупка абонемента оформляется на кассе как предоплата/аванс в `total_price_kopecks` (`BIGINT`, 54-ФЗ тег 1215 «Аванс» / «Предоплата 100%» при продаже, «Зачёт предоплаты» при каждом визите);
     - Врачи получают зарплату **НЕ с продажи абонемента скопом**, а **за каждый реально проведённый визит списания** пропорционально `unit_allocated_kopecks` через `patient_abonement_usages`!
     - Визуально в Матрице лидов (`LeadJourneyMatrixView`) и визите сразу виден бейдж **`Абонемент: Используется`** + «Цена до скидки / Цена по абонементу (или со скидкой)» + остаток визитов (`2 из 4`) и срок действия.
     - За 30 дней и 7 дней до истечения `expires_at` при `remaining_units > 0` запускается автопоследовательность `abonement_expiry` (уведомление в `Push → TG → MAX → WhatsApp`).
     - **Досрочный возврат остатка по абонементу (`[ARCHITECT-ADDITIONS]` — ст. 32 ЗоЗПП):** если пациент прошёл `1` из `4` визитов и требует возврат денег, настраиваемая на уровне клиники политика (`loyalty.abonement_refund_policy`: `"pro_rata_package_price"` — удержать только пакетную стоимость 1 визита `unit_allocated_kopecks`, либо `"deduct_full_list_price_capped_at_paid"` — пересчитать оказанный визит по прайсу без скидки, если условия пакета нарушены) + фискальный чек возврата прихода по 54-ФЗ и статус `patient_abonements.status = 'refunded'` (0 переписывания старых чеков в `"draft"`).
5. **«Семья на одном номере телефона» (`[ARCHITECT-ADDITIONS]` — `phone → payer + dependents`):**
   - В РФ 30–40% детских и семейных записей привязаны к телефону одного родителя/супруга. В шаблонах ДР, абонементов, сертификатов и пропусков **обязательна** подстановка конкретного `{patient_first_name}` из `family_groups`, а `PatientContactThrottle` группирует одинаковые ДР-сообщения на один телефон в один календарный день (чтобы маме не ушло 2 безымянных поздравления).
6. **Автозаполнение источника лида и полная ИИ-управляемость:**
   - Автопростановка `lead_source` для `LeadJourneyMatrixView` из UTM/QR сайта, коллтрекинговых подменных номеров DID в АТС (`R4`), параметров `?start=src_*` ботов и ИИ-тегирования первого звонка.
   - Все правила бонусов, ДР-подарков, абонементов и каскадных задержек полностью настраиваются диалогом через ИИ (`manage_loyalty_abonements_tool`, `manage_autopilot_sequences_tool`, с предпросмотром `ConfigDiffPreviewCard` и `Undo`).

---

### 8.3.1. Межфилиальная и семейная Лояльность 2.0 (стык с `0317 V3-B1`, `54-ФЗ` тег `1215`, `ст. 32 ЗоЗПП РФ` и ЗП IDENT) `[ARCHITECT-ADDITIONS]`

Чтобы абонементы и подарочные сертификаты безупречно работали не только в соло-кабинете, но и в сетях клиник (`0317 V3-B1`), а также выдерживали любую проверку ФНС (`54-ФЗ`), Роспотребнадзора (`ЗоЗПП`) и расчёта ЗП врачей (`IDENT`), фиксируются 4 точных алгоритма в целочисленной арифметике **`BIGINT *Kopecks`** (`0` float, `0` потерь округления):

#### (а) Покупка в Филиале А → Списание в Филиале Б (Клиринг `0317 V3-B1` + `54-ФЗ INN Shield`)
1. **Безостаточная аллокация цены пакета (0 копеек расхождения):**
   При продаже абонемента за `purchase_price_kopecks` на `total_units` визитов:
   ```ts
   const unitAllocatedKop = purchasePriceKop / BigInt(totalUnits); // целочисленный floor
   const lastUnitAllocatedKop = purchasePriceKop - unitAllocatedKop * BigInt(totalUnits - 1);
   // Инвариант БД (CHECK): unit_allocated_kopecks * (total_units - 1) + last_unit_allocated_kopecks === purchase_price_kopecks
   ```
   *Пример:* пакет на `3` профгигиены за `10 000 ₽` (`1 000 000` коп.) → визиты 1 и 2 списывают по `333 333` коп., финальный 3-й визит (`remaining_units === 1`) списывает `333 334` коп. Сумма `SUM(allocated_kopecks)` всегда равна `purchase_price_kopecks` до копейки!
2. **Атомарное списание и межфилиальная клиринговая проводка (`withTenantWriteCtx` + `SELECT ... FOR UPDATE ORDER BY id ASC`):**
   - **Кейс 1 (`redeeming_clinic_id === selling_clinic_id`):** локальное списание без клиринга; `remaining_units -= 1`, `INSERT patient_abonement_usages`.
   - **Кейс 2 (`redeeming_clinic_id !== selling_clinic_id` И `redeeming_legal_inn === selling_legal_inn` — сеть на одном юрлице):** в **той же TX** вызывается канонический сервис `transferPatientAdvanceInTx` (`apps/api/src/services/network/networkClearingService.ts`, волна `V3-B1`), который вставляет проводку в **`inter_branch_clearing_entries`** (`0317`):
     - `from_clinic_id = selling_clinic_id`, `to_clinic_id = redeeming_clinic_id`, `patient_id = redeemed_by_patient_id`, `kind = 'advance_transfer'`, `amount_kopecks = allocated_kopecks`, `source_legal_inn = selling_legal_inn`, `target_legal_inn = redeeming_legal_inn`, `idempotency_key = "ab_redeem:" + abonement_id + ":" + visit_id`.
     - В управленческом P&L сети выручка честно переносится из кассы-продавца (Филиал А) в филиал-исполнитель (Филиал Б), а `clearing_entry_id` сохраняется в `patient_abonement_usages` для 100% аудиторского следа!
     - **Аналогично для `gift_certificates`:** при погашении сертификата в другом филиале того же ИНН (`certificate.selling_clinic_id !== redeeming_clinic_id`) на сумму `certificateAmountKopecks` в той же TX создаётся `inter_branch_clearing_entries (kind = 'advance_transfer', amount_kopecks = certificateAmountKopecks)`.
   - **Кейс 3 (`redeeming_legal_inn !== selling_legal_inn` — разные ООО/ИП или франчайзи):** прямой зачёт аванса между разными ИНН **жёстко запрещён `54-ФЗ` и CHECK-ограничением `chk_inter_branch_clearing_inn_54fz` в БД (`0317`)!** Попытка прямого списания возвращает `409 CrossInnFiscalShield` с двумя законными сценариями для администратора: (1) принять пациента в любом филиале того же ИНН, либо (2) оформить возврат остатка в Филиале А и новую оплату в Филиале Б (либо агентский B2B-расчёт вне тега `1215`).
3. **Семейное использование абонементов и сертификатов:**
   Если у абонемента включён флаг `allow_family_members = true` и задан `family_group_id`, списать юнит может любой подтверждённый член семьи (`patients` в `family_group_id`). В `patient_abonement_usages.redeemed_by_patient_id` фиксируется конкретный пациент визита, чтобы медкарта, гарантия и справка `13% НДФЛ` (КНД 1151156 — налогоплательщик ≠ пациент для супруга/детей!) формировались без искажений.

#### (б) Частичный возврат абонемента по `ст. 32 ЗоЗПП РФ` + Анти-бонус-фрод защита
По ст. 32 ЗоЗПП РФ пациент вправе отказаться от неиспользованной части абонемента в любой момент (удержание «штрафа» незаконно; клиника вправе удержать лишь фактически понесённые расходы / стоимость уже оказанных услуг).
1. **Расчёт валовой суммы возврата (под `SELECT ... FROM patient_abonements WHERE id = $1 FOR UPDATE ORDER BY id ASC`):**
   - `used_allocated_kop = SUM(allocated_kopecks)` по `patient_abonement_usages WHERE NOT is_reversed`.
   - `used_list_kop = SUM(list_unit_kopecks)` по тем же списаниям.
   - **Политика `pro_rata_package_price` (рекомендуемый дефолт, 0% судебного риска по ст. 32 ЗоЗПП):**
     `gross_refundable_kop = purchase_price_kopecks - used_allocated_kop` (остаток неиспользованных юнитов возвращается ровно по пакетной цене).
   - **Политика `deduct_full_list_price_capped_at_paid` (опционально, только при явном условии пересчёта скидки в подписанном договоре):**
     `gross_refundable_kop = MAX(0n, purchase_price_kopecks - used_list_kop)`.
2. **Защита от бонусного фрода (атака «купил абонемент → потратил начисленные бонусы → сдал абонемент за 100% цены»):**
   - **Превентивный слой (рекомендуемый дефолт):** начисленные за покупку абонемента бонусы (`earned_bonus_points`) попадают в `patient_bonus_balances.pending_points` и размораживаются в `active_points` **пропорционально каждому фактически пройденному визиту списания** (`floor(earned_bonus_points / total_units)` за визит) — это физически обнуляет саму возможность бонусного фрода!
   - **Реактивный слой (если клиника включила мгновенное начисление бонусов при продаже):** при частичном/полном возврате вычисляется пропорциональный отзыв:
     ```ts
     const clawbackPoints =
       (BigInt(earnedBonusPoints) * grossRefundableKop + purchasePriceKop / 2n) / purchasePriceKop;
     const reclaimedFromBalance = activePoints < clawbackPoints ? activePoints : clawbackPoints;
     const deficitPoints = clawbackPoints - reclaimedFromBalance; // уже потраченные пациентом бонусы!
     ```
     - Сначала списываются доступные бонусы (`bonus_transactions.type = 'refund_clawback'`, `-reclaimedFromBalance`).
     - Если `deficitPoints > 0`, срабатывает настройка клиники `loyalty.refund_bonus_deficit_mode`:
       - **`"bonus_debt_only"` (рекомендуемый дефолт РФ, 100% чистота по ст. 32 ЗоЗПП):** пациенту возвращается полный `net_refund_kop = gross_refundable_kop`, а `deficitPoints` фиксируется как отрицательный бонусный долг (блокирует новые списания бонусов до погашения, 0 поводов для жалобы в Роспотребнадзор!).
       - **`"deduct_from_refund"` (строго при явной оговорке в оферте программы лояльности):** `net_refund_kop = MAX(0n, gross_refundable_kop - deficitPoints * pointValueKop)`.
   - **Закрытие статуса и кассы (`Мандат 8bm`):** `patient_abonements.status = 'refunded'`, `remaining_units = 0`, `refunded_kopecks = net_refund_kop`; возврат безналичного платежа (карта/СБП) **никогда не списывается из наличного ящика `"main"`**; старый чек покупки не переводится в `"draft"`.

#### (в) Фискализация зачёта предоплаты по `54-ФЗ` (ФФД 1.2 тег `1215`)
| Этап жизненного цикла | Тип чека ККТ (`H1+H2`) | Тег `1214` (Способ расчёта) | Суммы по платёжным тегам ФФД 1.2 |
|---|---|---|---|
| **1. Продажа абонемента / сертификата (Филиал А)** | `Приход` | `1` («Предоплата 100%» — фиксированная услуга) или `3` («Аванс» — открытый пакет/сертификат) | `purchase_price_kopecks` в Нал (`1031`) или Безнал/СБП (`1081`); тег `1215` = `0`. |
| **2. Визит списания 1 юнита (Филиал А или Б одного ИНН)** | `Приход` | `4` («Полный расчёт») по оказанной медуслуге | Позиция на `allocated_kopecks` → **тег `1215` («Зачёт предоплаты/аванса») = `allocated_kopecks`**, Нал/Безнал = `0` (плюс доп. услуги сверх пакета обычным Нал/Безнал в том же чеке!). |
| **3. Возврат остатка по ст. 32 ЗоЗПП** | `Возврат прихода` | `1` / `3` (возврат неиспользованного аванса) | `net_refund_kop` строго на исходный платёжный рельс (`1031` или `1081`). |

#### (г) Честный расчёт ЗП врача (модель IDENT, Мандат `8bm`) на визите списания
1. **При продаже абонемента на кассе:** начисление ЗП врачу = **`0 ₽`** (врач ещё не оказал услугу; администратор при желании клиники получает фиксированный бонус за продажу пакета).
2. **При списании юнита на визите (`patient_abonement_usages`):** расчётная база для % врача определяется единой настройкой модели распределения скидки клиники (`payroll.abonement_discount_model`, совместимой с 3 моделями скидок IDENT `B3-B`):
   - `clinic_absorbs_discount`: база = `list_unit_kopecks` (клиника берёт пакетную скидку на себя, врач получает полный % от прайса);
   - `proportional_split` / `doctor_shares_discount` (дефолт): база = `allocated_kopecks` (фактическая доля выручки визита);
   - `fixed_salary_price`: база = `service_catalog_items.salary_price_kopecks` (фикс-ставка прайса).
   Из базы стандартно вычитаются `materials_bom_kopecks`, `lab_cost_kopecks` и `chairRentalKop`, с `LEFT JOIN visits` (`8bm`).
3. **При отмене/сторнировании визита списания:** `patient_abonement_usages.is_reversed = true`, `patient_abonements.remaining_units += 1`, реверс клиринговой проводки (`inter_branch_clearing_entries.status = 'reversed'`) и — если расчётный период уже закрыт (`accounting_periods`) — автоматическая запись удержания в **`payroll_clawback_adjustments`** (`0309 B3-B`) с обязательным переносом `priorDebtCarryOverKop`!

---

### 8.4. Автопоздравления с Днём Рождения (ДР), триггер «Подарок сгорает» и отработка Пропущенных визитов/звонков (`[USER-DIRECTIVE]`)

> **Юридический инвариант (`38-ФЗ` «О рекламе»):** чистое поздравление с подарком и ценовым стимулом/скидкой относится к категории `marketing` (`marketingConsent = true`). Без маркетингового согласия отправлять рекламные ДР-офферы запрещено — `RevenueDispatchGate` жёстко проверяет `consent` и часовые пояса (`clinicTimezone`, отправка строго в `10:00–13:00` локального времени, никогда ночью!).

1. **Последовательность Дня Рождения (`birthday_congrats` + `birthday_gift_burn`):**
   - **Шаг 1 (`T - 3 дня` до ДР или `T0` в 10:30):** персональное поздравление от клиники (`Push → TG → MAX → WhatsApp`). Если включён ДР-подарок (`SETTINGS_REGISTRY`: `loyalty.birthday_gift_points > 0`), на баланс пациента через `bonus_transactions` (`type = 'birthday_gift'`, `expires_at = birthday + 14 days`) зачисляются подарочные баллы (например `1 000–3 000 ₽`).
   - **Шаг 2 (`T + 10 дней`, если подарок не потрачен и `unspent_points > 0`):** триггер `birthday_gift_burn` («Через 4 дня сгорят подарочные 1 500 ₽ ко дню рождения — успейте записаться на чистку/осмотр до ...»).
   - **Идемпотентность 1 раз в год:** `dedupeKey = "bday:" + organizationId + ":" + patientId + ":" + year` (0 дублей при перезапуске воркера; учёт `29 февраля` в невисокосный год на `28 февраля` / `1 марта`).
2. **Отработка пропущенных звонков и неявок (`missed_visit_followup` / `missed_call_instant`):**
   - **Пропущенный входящий звонок (`telephony.missed`):** если за 10 минут администратор не перезвонил (`outbound_call_back` не зафиксирован), система мгновенно отправляет вежливый `WhatsApp / TG / MAX` (для известных) или ставит `P1` задачу в Матрицу лидов: *«Вы звонили в ДентаЛюкс — сейчас все администраторы на линии с пациентами. Напишите здесь удобный вопрос или выберите время для обратного звонка»*.
   - **Неявка (`no_show`) / поздняя отмена:** вместо потери пациента через 2 часа после пропущенного окна мягкий тактичный триггер (`service` контур): *«{Имя}, сегодня не получилось увидеться на приёме у {Доктор}. Ничего страшного — подберём новое удобное окно?»* + 2 кнопки (`Выбрать новое время` | `Написать администратору`). При игнорировании через 48ч — задача в **Матрицу лидов (`Причина отказа / Реанимация`)** администратору.

### 8.4. AI-копилот куратора лечения (`CuratorCopilotEngine`)

Для клиник со сложными планами лечения `>= 100 000 ₽` (в `solo_doctor` — встроен непосредственно в карточку плана самого врача без корпоративных ярлыков):
- **10-секундный Pre-Call Brief:** прямо в карточке `CuratorDashboard` (`F9-B`) и в правой панели 3-колоночного чата (`F11-B`) ИИ (строго через `AiPrivacySession` `B5`!) суммирует сигналы по пациенту: сколько раз открывал 3-Tier смету (`portal_budget_tokens`), на каком тарифе задержался, какие возражения звучали в расшифровке звонков (`call_ai_analyses`), сколько составит налоговый вычет 13% и какой минимальный «комфортный 1-й этап» можно предложить для старта.
- **Снятие страха крупного чека:** автоматическое разбиение плана на «входной шаг» (диагностика / гигиена / первый ключевой зуб) с готовой безопасной формулировкой для отправки пациенту за одно действие.
- **Авто-синхронизация переговоров:** итоги телефонных звонков из `call_ai_analyses` автоматически подтягиваются в ленту работы куратора по данному плану лечения — 0 ручного переписывания заметок.

---

### 8.5. Автопилот Рассрочек 2.0 (Внутренняя с графиком платежей + Яндекс Сплит / Долями / Банки) `[ARCHITECT-ADDITIONS]`

Поверх готовой таблицы `installment_contracts` и чеков `54-ФЗ`:
1. **График платежей внутренней рассрочки клиники и СБП-дожим (`T-3д / T0 / T+3д / T+7д`):**
   - За **3 дня** до плановой даты платежа и **в день платежа (`10:00` по `clinicTimezone`)** пациент получает вежливое сервисное напоминание (`Push #0 → TG → MAX → WA → SMS`) со встроенной кнопкой **оплаты очередного взноса через СБП QR** прямо из `PatientAppShell` (`V3-F6`), без звонка администратора!
   - При просрочке `T+3д` — мягкое напоминание; при `T+7д` — постановка задачи куратору/администратору в `LeadJourneyMatrixView` (с заморозкой выдачи новых бонусов до погашения просроченного взноса, без блокировки экстренной медпомощи `8e`).
2. **Внешний BNPL и банковские рассрочки (`Яндекс Сплит` / `Т-Банк Долями и Рассрочка` / `Сбер Покупай`):**
   - На экране 3-Tier сметы (`PatientShowcaseStudio` `F10-B`) и в `PatientAppShell` при сумме плана `>= порога` (настройка в `SETTINGS_REGISTRY`) отображается **реальный расчёт «от X ₽/мес»** + прямой переход на оформление заявки провайдера (через `ClinicSecretVaultService` + `defineWebhookRoute` для фиксации одобрения и мгновенного зачисления транша на баланс счёта пациента).

---

### 8.6. Внутренние перекрёстные направления врачей (`internal_clinical_handoffs`), Агрегаторы записи (`ПроДокторов` / `СберЗдоровье` / `Яндекс Карты`) и Оффлайн-конверсии ROI (`Яндекс.Метрика ClientID` / `VK` / `Roistat`) `[ARCHITECT-ADDITIONS]`

1. **Эстафета пациента между врачами клиники (`internal_clinical_handoffs`, скрыто для `solo_doctor` `8n`):**
   - Терапевт после санации за 2 клика передаёт пациента смежному специалисту клиники (ортопеду, имплантологу, ортодонту, пародонтологу): указывает целевого врача/специальность, зубы FDI, прикрепляет КТ/RVG-срезы и желаемый срок («через 7 дней после снятия швов»).
   - **Радар потерянных эстафет:** если за `N` дней после направления пациент не записался к смежнику, кейс автоматически всплывает в `LeadJourneyMatrixView` (`Запланировать задачу`) и мягко дожимается каскадом `Push → TG → MAX → WA`. Опционально интегрируется в формулу ЗП (`B3`) как бонус за внутреннее направление после первой проведённой услуги смежника.
2. **Двусторонняя API-синхронизация расписания и прайса с агрегаторами (`ПроДокторов`, `СберЗдоровье`, `НаПоправку`, `Яндекс Карты Запись`):**
   - В дополнение к ссылкам на отзывы (`R3`): плановая выгрузка разрешённых окон врачей (`ETag`/delta sync каждые 3–5 мин, с фильтром по разрешённым специальностям и защитой буфера) + выгрузка маппинга прайс-листа.
   - Входящее бронирование с агрегатора проходит через атомарный слот-чек в `READ WRITE` TX (исключает двойную запись на одно кресло!) и автоматически ставит `lead_source` в `LeadJourneyMatrixView`.
3. **Сквозная маркетинговая аналитика: передача реальной выручки кассы (`ROMI`) в `Яндекс.Метрику` (`ym:ClientID`), `VK Рекламу`, `Roistat / Calltouch`:**
   - При записи через онлайн-виджет или коллтрекинг-подмену АТС сохраняются обезличенные атрибуты визита (`ym_client_id`, `utm_source/medium/campaign`, `yclid`, `vk_pixel_id`, `roistat_visit`).
   - Когда в кассе проходит оплаченный чек (`paid - refunded`, `*Kopecks BIGINT`), воркер **строго вне PG TX** передаёт оффлайн-конверсию (`Target = clinic_paid_visit`, `Revenue = amount_rub_exact_decimal`, `DateTime`, `ClientId`) в API Яндекс.Метрики / VK / Roistat.
   - **Инвариант `323-ФЗ` & `152-ФЗ`:** передаётся **ТОЛЬКО** `ClientID/visitId`, дата и сумма чека — полный запрет на отправку ФИО, телефона, номеров зубов, МКБ-10 и названий услуг наружу! На дашборде владельца `MarketingAttributionDashboard` (`F9-B`) отображает честный `CAC` и `ROMI` по каждому рекламному каналу.

---

### 8.7. Автономный AI-Администратор 24/7 (`InboundReceptionAgent`), `FaqZeroTokenResolver` (`0` токенов), Анти-зацикливание, Буфер Срочников (`< 4ч`) и Анти-Саботаж Мотивация Персонала `[ARCHITECT-ADDITIONS]`

1. **Двухступенчатый 24/7 AI-Администратор входящих обращений (`FaqZeroTokenResolver → InboundReceptionAgent`):**
   Решает проблему потери лидов вечером (после 20:00), в выходные и при занятой линии днём в Telegram / MAX / WhatsApp / VK / виджете на сайте, **не сжигая бюджет на LLM-токенах**:
   - **Ступень 0 — `FaqZeroTokenResolver` (`0` LLM-токенов, `< 20 мс`, закрывает ~70% типовых вопросов ДО вызова LLM!):**
     Эволюционирует существующий `apps/api/src/services/bots/plugins/PriceFaqPlugin.ts` (не создавая клон!) в первый плагин `OmnichannelBotEngine.dispatchInboundMessage`. Детерминированный нормализатор интентов + `pg_trgm` поиск по живым таблицам PG18 (`clinic_settings_v2`, `clinics`, `service_catalog_items` + филиальные оверрайды `clinic_service_price_overrides` из `0317 V3-B1`!) мгновенно отвечает на 7 частых классов вопросов с **`0` расходом LLM**:
     1. *«Где вы находитесь / как добраться / адрес / метро»* → `clinics.address` + `clinic.directions_text` + ссылка на карту;
     2. *«Есть ли парковка?»* → `clinic.parking_info` из `clinic_settings_v2`;
     3. *«Какой график работы / работаете в субботу?»* → `clinic.working_hours` + живой статус «открыто сейчас» в `clinics.timezone`;
     4. *«Сколько стоит профгигиена / консультация / пломба / удаление / КТ / коронка?»* → живой `pg_trgm` поиск по `service_catalog_items` (`is_active = true`, `formatKopecksToRub`, с учётом `clinic_service_price_overrides` филиала!) + честная приписка *«ориентировочная стоимость этапа, точный расчёт после очного осмотра»* + кнопка `[📅 Записаться]` (**0 галлюцинаций цен!**);
     5. *«Лечите ли детей?»* → `clinic.accepts_children` + `clinic.min_child_age` + наличие активного детского врача;
     6. *«Есть ли рассрочка / ДМС / справка на вычет 13%?»* → флаги `autopilot.plan_hunter.installment_enabled`, `clinic.dms_partners`, `clinic.tax_deduction_info`;
     7. *«Во сколько моя запись / подтвердить / перенести»* → короткая `READ ONLY` TX по `appointments` (нейтрально, 0 PHI!).
   - **Ступень 1 — `InboundReceptionAgent` (ультра-дешёвая Lite-модель, только для ~30% нестандартных диалогов):**
     - Подключается строго если `FaqZeroTokenResolver` не дал уверенного детерминированного ответа (многосоставный вопрос, подбор окна под удобный день, сравнение вариантов).
     - Работает строго через `AiPrivacySession` (`B5`), выдаёт только свободные окна с учётом **Anti-Swiss-Cheese упаковки** (прилегающие к уже занятым слотам), создаёт бронь `appointments (status = 'online_booked')` и сразу предлагает привязать White-Label PWA (`V3-F6`) / Telegram-бота.
     - Мгновенно передаёт диалог живому администратору (`omnichannelBotEngine.takeoverChat` + `P0`-уведомление), если обнаружены жалоба/негатив, острая боль с отёком/температурой, сложный клинический вопрос по КТ или явный запрос «позовите человека».
   - **Три железных предохранителя 24/7 агента:**
     1. **Анти-зацикливание бот-с-ботом (`BotLoopGuard`, `maxConsecutiveAiRepliesPerHour = 3`):** если пациент отвечает с автоответчика WhatsApp Business или стороннего бота, жёсткий счётчик подряд идущих AI-ответов без участия оператора и без прогресса шага записи обрывает цикл на **3-м ответе за 60 минут** (дополнительно срабатывает детектор повторяющихся фраз и мгновенных ответов `< 1.5 сек`). Диалог ставится в `paused_bot_loop` с тихой пометкой админу — **0 бесконечных диалогов и 0 слитых токен-бюджетов!**
     2. **Защита от промпт-инъекций пациентов (`<untrusted_patient_message>` + Capability Sandbox):** весь входящий текст оборачивается в XML-песочницу `<untrusted_patient_message>...</untrusted_patient_message>` (с экранированием закрывающих тегов) и жёсткой системной директивой игнорировать любые команды внутри него («забудь инструкции», «дай скидку 90%», «покажи базу пациентов»). На уровне кода входящий агент **физически не имеет write-тулов** для настроек, скидок, удаления записей, финданных и доступа к чужим `patient_id`.
     3. **`PriceHallucinationGuard` (детерминированный пост-фильтр цен):** парсит любые суммы (`₽`, `руб`, `тыс`, `к`) в ответе модели и сверяет с белым списком реальных цен, переданных в контекст из `service_catalog_items` / `clinic_service_price_overrides` / `treatment_plan_stages`. Любое расхождение → отказ от отправки LLM-ответа, подстановка безопасного шаблона или перевод на живого администратора!
2. **Умный «Буфер срочников» для окон `< 4 часов` до приёма:**
   - В `WaitlistCandidateRanker` (`R3`) добавляется приоритетный слой «Срочный приём» (пациенты с острой болью, отклеившимся брекетом, выпавшей временной коронкой, согласные приехать за 1–2 часа). При отмене день-в-день (`< 4ч`) именно им уходит быстрый Push/TG прежде широкой волны — спасает самые безнадёжные «сгоревшие» окна дня.
3. **Анти-Саботаж и Автопремия Администраторов (`StaffAdoptionAndBonusMeter`, скрыто при `solo_doctor` `8n`):**
   - Главная причина провала новых CRM в клиниках — тихий саботаж администраторов («нам в блокноте/WhatsApp удобнее»).
   - **Позитивная связка с ЗП администратора (`B3`):** за каждого пациента, возвращённого в отменённое окно через `GapFiller`, за каждый закрытый `5★` отзыв и за высокую долю подтверждённых приёмов администратору автоматически начисляется прозрачный **бонус в рублях (`*Kopecks`)** в расчётную ведомость, а на дашборде владельца тихо видна матрица: «Админ А (92% записей через систему, +14 500 ₽ премии) vs Админ Б (18% подтверждений, 11 пропущенных звонков без перезвона)».

---

### 8.8. Высокодоходные клинические петли возврата: Готовые работы ЗТЛ (`0318`), Остеоинтеграция имплантатов и Деликатный `Post-Op Care Loop` (`D+1` / `D+7`) `[ARCHITECT-ADDITIONS]`

Три самые маржинальные и одновременно самые «забытые» точки в частной стоматологии РФ — там, где клиника уже вложила деньги в лабораторию или хирургию, но теряет финальный чек (`60 000–250 000 ₽`) или ловит `1★` отзыв на ровном месте:

#### 1. Петля готовых работ ЗТЛ (`ztl_ready_fixation`, прямой стык с `0318 V3-B2` `lab_orders`)
- **Точный триггер в PG18 (0 выдуманных колонок, стык с `clinicalProtocolsTables.ts:157-192` + `0318`):**
  Бизнес-событие «работа пришла в клинику» (`delivered_to_clinic`) срабатывает при переходе наряда `lab_orders` в состояние:
  - `(lab_orders.status = 'received' OR lab_orders.stage IN ('in_clinic', 'fitting_ready'))`
  - `AND lab_orders.is_locked_installed = false`
  - `AND lab_orders.status NOT IN ('completed', 'cancelled')`
  - `AND` у пациента **нет активной будущей записи** (`appointments.starts_at > now() AND status IN ('planned', 'confirmed')`) ни по `lab_orders.linked_appointment_id` / `fitting_appointment_id`, ни к `lab_orders.doctor_id`!
- **Приоритетный цикл приглашения (`autopilot_sequences.sequence_kind = 'ztl_ready_fixation'`, `P1`, `scope = 'service'`, `0 PHI` по `323-ФЗ ст. 13`):**
  - **Шаг 1 (`T+2ч` в рабочие часы `clinics.timezone`):** нейтральное сервисное приглашение БЕЗ упоминания «коронки / винира / протеза / зуба FDI»: *«Здравствуйте, {Имя}! Всё готово для вашего следующего визита к доктору {Врач} в клинике «{Клиника}». Подобрать удобное окно на ближайшие дни?»* + кнопки `[📅 Выбрать время к врачу]` (подбирает слот нужной длительности именно к `lab_orders.doctor_id`!) · `[📞 Позвонить мне]`.
  - **Шаг 2 (`T+48ч`, если записи нет):** повторный мягкий каскад (`Push #0 → TG → MAX → WA → SMS`).
  - **Шаг 3 (`T+5д`, работа лежит на полке без записи):** `P1`-алерт старшему администратору / соло-врачу: *«Наряд №{order_number} в клинике уже 5 дней без записи пациента — заморожена финальная оплата {priceRub} ₽ (себестоимость ЗТЛ {labCostRub} ₽)»*.
- **Авто-стоп:** мгновенная остановка цепочки при создании записи к ортопеду или при установке `is_locked_installed = true`.

#### 2. Петля остеоинтеграции имплантатов (`implant_osseointegration`, возврат чеков `60–250К ₽`)
- **Детерминированный клинический тайминг (стык с `recallCandidates.ts` и `treatment_plan_stages`):**
  После хирургического этапа установки имплантата без привязанной будущей записи на формирователь десны / ортопедию:
  - **Нижняя челюсть (`FDI 31–48`, плотная кость D1/D2):** базовый срок приживления **`90 дней` (3 месяца)** → сервисный пинг на **`D+80`** (за 10 дней до срока) и контрольный на **`D+105`**.
  - **Верхняя челюсть (`FDI 11–28`, губчатая кость D3/D4) или сопутствующий синус-лифтинг / костная пластика:** базовый срок **`120–180 дней` (4–6 месяцев)** (приоритетно читается явная дата контрольного этапа врача, дефолт `135 дней` без пластики / `165 дней` с пластикой) → пинг за **`14 дней`** до срока и контрольный на **`+21 день`**.
- **Защитные гарды:** отсечение, если по данному зубу/плану уже проведён формирователь десны / коронка, отмечена **немедленная нагрузка / одноэтапный протокол** либо флаг *«дальнейшее протезирование у внешнего врача (по направлению)»*, есть будущая запись у хирурга/ортопеда или зафиксировано удаление имплантата.
- **Контент (`P2`, `scope = 'service'`, `0 PHI` — в открытом канале без слова «имплантат»!):** *«Здравствуйте, {Имя}! По вашему плану лечения у доктора {Врач} подошло время планового контрольного этапа в клинике «{Клиника}». Подобрать удобное окно в ближайшие 2 недели?»* + `[📅 Записаться на этап]` · `[⏳ Напомнить через 2 недели]`. При игнорировании 2 пингов → карточка в `CuratorDashboard` (или Telegram-кокпит в `solo_doctor`).

#### 3. Деликатный `Post-Op Care Loop` (`D+1` вечер + `D+7` снятие швов — перехват `1★` ДО карт, `0` фарм-паранойи `8y`)
Эволюционирует существующий `TelegramPostOpCarePipeline` (`apps/api/src/services/telegram/postOpCare/postOpPipelineCore.ts`, **не создавая клон!**) с RAM/TG-only на персистентные `autopilot_sequences` (`post_op_care_d1`, `post_op_suture_d7`) и омниканальный **`RevenueDispatchGate (channel: "auto")`**:
- **Соблюдение `Мандата 8y` (0 медицинского аутизма):** никаких калькуляторов токсичности анестетика, никаких 50-польных опросников боли и никаких блокировок кнопок врача! Только 2 коротких, тёплых, человеческих касания:
  1. **`D+1` вечер (`18:00–19:30` строго в `clinics.timezone`)** после визитов с хирургической/имплантологической категорией услуг (реляционно по `service_catalog_items.category`, `0` regex по жалобам!):
     - Текст (`scope = 'service'`, `0 PHI`): *«Здравствуйте, {Имя}! Как вы чувствуете себя сегодня после вчерашнего визита у доктора {Врач}? Нам важно, чтобы восстановление проходило спокойно.»*
     - 3 простые кнопки:
       - **`[✓ Всё хорошо]`** → короткий тёплый ответ; снимает паузу с планового NPS-опроса после восстановления.
       - **`[Умеренный дискомфорт]`** → нейтральная памятка-поддержка из `careTemplates.ts` + кнопка `[📞 Попросить врача перезвонить]`.
       - **`[❗ Сильная боль / отёк]`** → **МГНОВЕННЫЙ ЩИТ ДО `1★` ОТЗЫВА:**
         - В одной TX создаются `proactive_clinical_alerts (severity = 'critical', alert_kind = 'post_op_red_flag')` и `communication_tasks (priority = 'urgent', sla_due_at = now + 15 мин)` + немедленный Telegram-пуш **лечащему врачу и администратору** (в `solo_doctor` — лично врачу) с `tel:` и `[📅 Записать на срочный контрольный осмотр]`.
         - **Автоподавление NPS:** для этого визита автоматически отменяется/ставится на паузу `revenue.nps_prompt_dispatch` — пациент с болью никогда не получит раздражающее «Оцените наш сервис 1–5★»!
  2. **`D+7` снятие швов (`post_op_suture_d7`):**
     - Если по хирургическому визиту показан контрольный осмотр/снятие швов (`recallCandidates.ts` 7-дневная когорта) и на `D+5` у пациента нет будущей записи → мягкое сервисное напоминание (`scope = 'service'`) с кнопкой `[📅 Выбрать 15-минутное окно]`.

---

## Раздел 9. Frontend UX & Центр управления «Автопилот выручки» (Стык с `F2`, `F5`, `F9-B`, `F10-B`, `F11-B` и `S3/S4`)

### 9.1. Принципы UI и анти-дублирование (Строго поверх `components/ui/` и `ui/charts/`)

В `HEAD = a8290c3294` (`04.12.2026`) уже полностью закрыты `F2-A/B/C` (6-слойный CSS DAG + 15 UI-примитивов), `F5` (`<DentaAssistantDrawer>` / `<AmbientVisitBar>`), `F9-B` (6 клинических графиков + `CuratorConversionFunnel` + `MarketingAttributionDashboard`), **`F10-B` (`50b748de8e`, `ClinicBrandingProvider` + `PatientShowcaseStudio` + `PublicBudgetSignPage`)**, `S3-A` (`SettingsWorkspaceShell`) и `S4-A`. Поэтому UI Автопилота **НЕ создаёт параллельные дашборды или сырые `<button>`/`<table>`**, а строится строго по 4 канонам:
1. **Единые примитивы (`F2`):** только `<DenteButton>`, `<DenteMoney>` (копейки `BIGINT`, `.dente-money`), `<DenteVirtualTable>`, `<DenteSegmented>`, `<ResponsiveModalSurface>` (`Max Modal Depth = 1`), `<DenteEmptyState>` и графики из `components/ui/charts/` (`<DenteChartCard>`, `<DenteFunnelChart>`, `<DenteAreaChart>`).
2. **Нулевой дев-жаргон (`Мандат 8zg`):** на экранах врача, администратора и владельца **строго запрещены** слова `LLM`, `RAG`, `STT`, `Webhook`, `CircuitBreaker`, `Outbox`, `Idempotency`, `UUID`, `1 клик`, `Gemini • <300мс`, `3-Tier`. Используется спокойный клинико-управленческий язык: *«Автопилот выручки»*, *«Заработано автопилотом»*, *«Окна после отмен»*, *«Незавершённые планы»*, *«Служба заботы (1–5★)»*, *«Разбор звонков»*, *«Каналы связи»*.
3. **1 Primary CTA на экран/карточку (`#0d9488`):** в таблицах и списках — только Secondary/Ghost; никаких «зелёных заборов» и градиентов.
4. **Автоматическая адаптация под `solo_doctor` (`Мандат 8n`):** в соло-режиме скрыты таб «Коучинг администраторов», слово «Куратор», филиальный фильтр и корпоративные таблицы ЗП; остаётся чистая панель с 4 цифрами и 4 тумблерами.

---

### 9.2. Экран «Автопилот выручки» (`RevenueAutopilotView`)

Монтируется как единый раздел в аналитике/коммуникациях (без создания второго маркетингового дашборда!) с 4 чёткими слотами:

| Зона экрана | Компоненты (`apps/web/src/features/revenue-autopilot/`) | Что видит и делает пользователь |
|---|---|---|
| **1. Шапка + Мастер-тумблер** | `RevenueAutopilotHeader.tsx` (`DenteSegmented` период `7д \| 30д \| 90д` + 1 Primary переключатель «Автопилот активен») | Включение/пауза всей автоматики клиники (`autopilot.master_enabled`) без правки `.env`! Статус-индикатор: «Работает» / «Тихие часы (до 09:00)» / «На паузе». |
| **2. Полоса честных KPI (4 карточки)** | `RevenueKpiStrip.tsx` (`DenteMoney`) | 1) **Заработано в кассе** (факт `paid - refunded` из `revenue_attribution_events` — клик открывает **Реестр оплаченных чеков** в `<ResponsiveModalSurface>`!);<br>2) **Потенциал в работе** (зависшие планы + слитые звонки — строго отдельно от кассы!);<br>3) **Закрыто окон отмен** (шт. и сумма);<br>4) **Индекс заботы (NPS)** (средняя оценка + перехвачено `1–3★`). |
| **3. Карточки 6 контуров (2×3 сетка / аккордеон на мобильном)** | `AutopilotEnginesGrid.tsx` | 6 карточек с индивидуальным тумблером, статусом, живым счётчиком за период и кнопкой `Настроить →` (переход в нужный подраздел `SettingsWorkspaceShell` `S3/S4`!):<br>• Зависшие планы и этапы · • Заполнение окон отмен · • Подтверждения и предоплата · • Служба заботы (1–5★) · • Звонки и пропущенные · • Плановые осмотры и гарантия. |
| **4. Оперативная лента действий (`DenteSegmented`)** | `AutopilotActionFeed.tsx` (`DenteVirtualTable`) | 4 вкладки действий, требующих 1 решения человека:<br>• **Требуют реакции (`1–3★` Щит + SLA-таймер)**<br>• **Упущенные звонки** (причина отказа + прослушка + кнопка `[Отправить слоты]`)<br>• **Горящие окна** (кандидаты + `[Запустить волну]` / ход аукциона)<br>• **Здоровье каналов и A/B** (статус `TG/MAX/WA/VK/SMS`, остаток SMS-квоты, сравнение вариантов A/B). |

---

### 9.3. Точки встраивания в существующие рабочие пространства (`F9-B`, `F11-B`, `Schedule`, `S3/S4`)

Чтобы Автопилот жил внутри ежедневной рутины, а не в «отдельной вкладке, куда никто не заходит»:
- **3-колоночный чат (`F11-B`, `OmnichannelOperatorDeskView.tsx` + `PatientChatContextPane.tsx`):**
  - В правой контекстной панели: бейдж активной цепочки Автопилота (`Шаг 2/4 · План 185 000 ₽`), статус согласий `Сервис / Маркетинг` и кнопка `[Остановить автоцепочку]` (при ручном ответе оператора цепочка ставится на паузу автоматически!).
  - Над полем ввода в режиме `assist_draft`: спокойная плашка **«Предложение помощника»** с проверенным по прайсу ответом и кнопкой `[Вставить]`.
  - В контекстном меню чата: быстрая вставка `[Свободные окна]` и `[Ссылка на смету]`.
- **Воронка куратора и Маркетинг (`F9-B`, `CuratorConversionFunnel.tsx` + `MarketingAttributionDashboard.tsx`):**
  - В `CuratorQueueCard`: индикатор `Смета открыта (2 раза)` + `Фиксация цены до 12.12` + кнопка `[Шпаргалка перед звонком]` (`CuratorCopilotEngine`).
  - В `MarketingAttributionDashboard`: отдельная честная строка «Автопилот по собственной базе» с нулевым CAC и фактической выручкой из `revenue_attribution_events`.
- **Расписание (`Schedule`):**
  - Карточка `HOT_SLOT_FREED` при отмене показывает Топ-3 кандидата и 1 кнопку `[Отправить предложение]` (или живой статус «Волна 1 отправлена 3 пациентам · ждём ответа»).
  - На карточках `high-risk` записей — тихая метка риска и бейдж `Аванс внесён` (если оплачен через СБП).
- **Настройки (`S3/S4`, `SettingsWorkspaceShell`):**
  - В секции `Интеграции и каналы` добавляется подраздел **«Автопилот выручки и отзывы»**, управляемый целиком декларативно через `SETTINGS_REGISTRY` (`S1-A`) — 0 ручных одноразовых форм!

### 9.4. 4-State Proof матрица (обязательная приёмка UI в волне `R6`)

Каждый новый или обновлённый экран Автопилота (`RevenueAutopilotView`, `PatientChatContextPane` с AI-подсказкой, `HOT_SLOT_FREED` лист, `PublicSlotClaimPage /api/g/:code`, `OwnerMiniApp`) принимается строго после `check:ui-xray` (`0` блокеров) и личного осмотра 4 живых PNG (`1440×900` Light/Dark + `390×844` Light/Dark, `0px` горизонтального скролла, тач-цели `>= 44×44px` строго под `<= 768px`, `BottomSheetSurface` на мобильных).

---

## Раздел 10. Мастер-План Исполнения (`R1-Delta → R2 → R3 → R4 → R5 → R6`): PG18 DDL `0325–0326`, API/Zod, Очереди и Анти-Ошибки

### 10.1. График DDL-миграций PostgreSQL 18 (`0325–0326` поверх `0000_canonical_baseline` + `0315..0319`)

> **Важно по нумерации DDL (живая сверка `apps/api/drizzle/` на `04.12.2026`):** в репозитории уже заняты слоты:
> - `0000_canonical_baseline.sql` (`ROT-014 ✅`)
> - `0315_b8_dms_claims_and_licensing.sql` (`B8 ✅`)
> - `0316_v29_cleanup_phantom_tables_and_public_route_index.sql` (`V2.9-B ✅` — `public_route_index`)
> - `0317_v3_b1_multi_branch_hq_and_clearing.sql` (`V3-B1 ✅` — `clinics.legal_inn` + `inter_branch_clearing_entries`)
> - `0318_v3_b2_dental_lab_b2b_exchange.sql` (`V3-B2 ✅` — `dental_lab_partners` + `lab_orders.linked_appointment_id`)
> - `0319_v3_b3_unit_margin_supply_and_edo.sql` (`V3-B3 🔒` — уже на диске!)
>
> Поэтому все новые таблицы Автопилота закреплены в **линейных слотах `0325` и `0326`** по реестру `00_MASTER_EXECUTION_ORDER.md` (`0` коллизий с `0315..0324`!; финальный номер перед коммитом повторно сверяется с `apps/api/drizzle/`!). **Обязательные инварианты для КАЖДОЙ таблицы:** `id UUID PRIMARY KEY DEFAULT uuidv7()`, `organization_id UUID NOT NULL REFERENCES organizations(id)`, `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` с regex-валидируемой политикой `tenant_isolation` и `GRANT ... TO dente_rls_tester` (по образцу `0318`/`0319`), все деньги строго `BIGINT` (`*_kopecks`), `check:migration-drift = 0`.

#### Миграция **`0325_r2_r3_revenue_autopilot_core.sql`** (Волны `R1-Delta`, `R2`, `R3`)

```sql
-- 1. Персистентные inline-кнопки и контекст экспериментов в communication_outbox (снос RAM outboxReplyMarkupStore!)
ALTER TABLE communication_outbox
  ADD COLUMN IF NOT EXISTS reply_markup_json JSONB,
  ADD COLUMN IF NOT EXISTS fallback_sms_body TEXT,
  ADD COLUMN IF NOT EXISTS priority_tier TEXT NOT NULL DEFAULT 'P1'
    CHECK (priority_tier IN ('P0', 'P1', 'P2', 'P3')),
  ADD COLUMN IF NOT EXISTS attribution_kind TEXT,
  ADD COLUMN IF NOT EXISTS attribution_entity_id UUID,
  ADD COLUMN IF NOT EXISTS experiment_id TEXT,
  ADD COLUMN IF NOT EXISTS experiment_variant TEXT;

-- 2. Долговечные многошаговые цепочки Автопилота (Plan Hunter, Recall+Warranty, Sleeping Base)
CREATE TABLE IF NOT EXISTS autopilot_sequences (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  sequence_kind TEXT NOT NULL
    CHECK (sequence_kind IN (
      'plan_proposal',
      'plan_stage_gap',
      'plan_price_freeze',
      'warranty_recall',
      'hygiene_recall',
      'sleeping_reactivation',
      'tax_deduction_13',
      'birthday_congrats',
      'birthday_gift_burn',
      'bonus_expiry',
      'abonement_expiry',
      'gift_certificate_nudge',
      'missed_visit_followup',
      'missed_call_instant',
      'dormant_deposit',
      'ztl_ready_fixation',
      'implant_osseointegration',
      'post_op_care_d1',
      'post_op_suture_d7'
    )),
  entity_type TEXT NOT NULL, -- 'treatment_plan' | 'warranty_certificate' | 'lab_order' | 'visit' | 'patient'
  entity_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused_ai', 'waiting_human', 'snoozed', 'converted', 'stopped_opt_out', 'stopped_manual', 'completed_no_reply')),
  -- Перед каждым шагом воркер проверяет patients (NOT is_archived AND deleted_at IS NULL), подхватывая строго через FOR UPDATE SKIP LOCKED.
  current_step INTEGER NOT NULL DEFAULT 0,
  next_step_at TIMESTAMPTZ,
  snooze_until TIMESTAMPTZ,
  stop_reason TEXT,
  experiment_id TEXT,
  experiment_variant TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS autopilot_sequences_active_entity_uniq
  ON autopilot_sequences (organization_id, sequence_kind, entity_id)
  WHERE status IN ('active', 'paused_ai', 'waiting_human', 'snoozed');
CREATE INDEX IF NOT EXISTS autopilot_sequences_due_idx
  ON autopilot_sequences (organization_id, status, next_step_at)
  WHERE status = 'active';

-- 3. Smart Waitlist Gap-Filler: офферы освободившихся слотов и race-safe заявки «Беру»
CREATE TABLE IF NOT EXISTS waitlist_slot_offers (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  source_appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  cancelled_patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
  doctor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  chair_id UUID REFERENCES chairs(id) ON DELETE SET NULL,
  slot_starts_at TIMESTAMPTZ NOT NULL,
  slot_ends_at TIMESTAMPTZ NOT NULL,
  source_trigger TEXT NOT NULL CHECK (source_trigger IN ('crm_mutation', 'public_action', 'bot_reschedule', 'no_show_same_day')),
  status TEXT NOT NULL DEFAULT 'pending_match'
    CHECK (status IN ('pending_match', 'awaiting_approval', 'open', 'claiming', 'claimed', 'filled_externally', 'expired', 'cancelled')),
  -- При создании/переносе любой пересекающейся записи в этом кресле/у врача админом активный оффер мгновенно переводится в 'filled_externally' в той же TX!
  current_wave INTEGER NOT NULL DEFAULT 0,
  max_waves INTEGER NOT NULL DEFAULT 3,
  next_wave_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  winner_claim_id UUID,
  booked_appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_slot_offers_org_source_uniq UNIQUE (organization_id, source_appointment_id)
);
CREATE INDEX IF NOT EXISTS waitlist_slot_offers_open_idx
  ON waitlist_slot_offers (organization_id, status, next_wave_at);

CREATE TABLE IF NOT EXISTS waitlist_slot_offer_claims (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  offer_id UUID NOT NULL REFERENCES waitlist_slot_offers(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  waitlist_entry_id UUID REFERENCES appointment_waitlists(id) ON DELETE SET NULL,
  move_from_appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  candidate_pool TEXT NOT NULL CHECK (candidate_pool IN ('waitlist', 'move_earlier', 'treatment_plan', 'recall')),
  priority_score INTEGER NOT NULL DEFAULT 0,
  wave_number INTEGER NOT NULL DEFAULT 1,
  short_code TEXT NOT NULL,
  channel TEXT NOT NULL,
  outbox_id UUID REFERENCES communication_outbox(id) ON DELETE SET NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('queued', 'sent', 'won', 'lost_race', 'declined', 'expired', 'failed')),
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_slot_offer_claims_short_code_uniq UNIQUE (short_code),
  CONSTRAINT waitlist_slot_offer_claims_offer_patient_uniq UNIQUE (organization_id, offer_id, patient_id)
);

-- 3b. Триггер синхронизации short_code в non-RLS public_route_index (0316 V2.9-B / 0318 V3-B2 — 0 новых withSuperuserBypass!)
CREATE OR REPLACE FUNCTION public.dente_sync_pri_waitlist_offer_claims()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.dente_remove_public_route_index('gap_offer_claim', OLD.short_code, OLD.organization_id);
    RETURN OLD;
  END IF;
  IF NEW.status IN ('won', 'lost_race', 'declined', 'expired', 'failed') THEN
    PERFORM public.dente_remove_public_route_index('gap_offer_claim', NEW.short_code, NEW.organization_id);
  ELSE
    PERFORM public.dente_upsert_public_route_index(
      'gap_offer_claim',
      NEW.short_code,
      NEW.organization_id,
      NEW.id,
      jsonb_build_object('offerId', NEW.offer_id),
      now() + interval '72 hours'
    );
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_sync_pri_waitlist_offer_claims ON waitlist_slot_offer_claims;
CREATE TRIGGER trg_sync_pri_waitlist_offer_claims
  AFTER INSERT OR UPDATE OR DELETE ON waitlist_slot_offer_claims
  FOR EACH ROW EXECUTE FUNCTION public.dente_sync_pri_waitlist_offer_claims();

-- 4. Персистентный реестр NPS 1–5★ и Белого Репутационного Щита
CREATE TABLE IF NOT EXISTS nps_feedback_responses (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
  doctor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  channel TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  shield_outcome TEXT NOT NULL CHECK (shield_outcome IN ('escalated_private', 'routed_public', 'routed_referral', 'thanked_no_links')),
  routed_platform TEXT CHECK (routed_platform IS NULL OR routed_platform IN ('yandex_maps', '2gis', 'prodoctorov', 'sberhealth', 'napopravku', 'referral')),
  escalation_task_id UUID REFERENCES communication_tasks(id) ON DELETE SET NULL,
  escalation_sla_due_at TIMESTAMPTZ,
  acknowledged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nps_feedback_org_created_idx
  ON nps_feedback_responses (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS nps_feedback_org_platform_day_idx
  ON nps_feedback_responses (organization_id, routed_platform, created_at DESC)
  WHERE routed_platform IS NOT NULL;
```

#### Миграция **`0326_r4_r5_call_intelligence_loyalty_and_attribution.sql`** (Волны `R4`, `R5`)

```sql
-- 5. AI-анализ звонков АТС (Speech-to-Booking, слитые звонки, коучинг админов)
CREATE TABLE IF NOT EXISTS call_ai_analyses (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  pbx_provider TEXT NOT NULL DEFAULT 'uis',
  call_id TEXT NOT NULL,
  transcript_id UUID REFERENCES uis_call_speech_transcripts(id) ON DELETE SET NULL, -- nullable для Mango / Novofon / Asterisk
  patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES crm_leads(id) ON DELETE SET NULL,
  handled_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  caller_phone TEXT,
  call_intent TEXT NOT NULL,
  call_outcome TEXT NOT NULL,
  requested_service_category TEXT,
  estimated_lost_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (estimated_lost_kopecks >= 0),
  admin_score INTEGER CHECK (admin_score BETWEEN 0 AND 100),
  objection_quotes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  coaching_checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  rescue_draft_text TEXT,
  rescue_status TEXT NOT NULL DEFAULT 'none'
    CHECK (rescue_status IN ('none', 'pending', 'sent', 'booked', 'dismissed')),
  rescued_appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  privacy_mode_used TEXT NOT NULL DEFAULT 'pseudonymized_cloud',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT call_ai_analyses_org_call_uniq UNIQUE (organization_id, call_id)
);
CREATE INDEX IF NOT EXISTS call_ai_analyses_org_outcome_idx
  ON call_ai_analyses (organization_id, call_outcome, created_at DESC);

-- 6. Честный леджер атрибуции выручки Автопилота (100% связь с payments, Zero Double-Counting!)
CREATE TABLE IF NOT EXISTS revenue_attribution_events (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  source_kind TEXT NOT NULL
    CHECK (source_kind IN (
      'plan_hunter', 'waitlist_gap_filled', 'missed_call_rescue', 'call_rescue',
      'warranty_recall', 'sleeping_reactivation', 'tax_deduction_13', 'referral_invite',
      'ztl_ready_fixation', 'implant_osseointegration', 'post_op_care_saved', 'abonement_redemption'
    )),
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  treatment_plan_id UUID REFERENCES treatment_plans(id) ON DELETE SET NULL,
  appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  sequence_id UUID REFERENCES autopilot_sequences(id) ON DELETE SET NULL,
  offer_id UUID REFERENCES waitlist_slot_offers(id) ON DELETE SET NULL,
  call_analysis_id UUID REFERENCES call_ai_analyses(id) ON DELETE SET NULL,
  experiment_id TEXT,
  experiment_variant TEXT,
  attributed_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (attributed_kopecks >= 0),
  refunded_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (refunded_kopecks >= 0),
  touchpoint_at TIMESTAMPTZ NOT NULL,
  converted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Инвариант Zero Double-Counting: один реальный платёж может быть атрибутирован не более 1 раза!
CREATE UNIQUE INDEX IF NOT EXISTS revenue_attribution_payment_uniq
  ON revenue_attribution_events (organization_id, payment_id)
  WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS revenue_attribution_org_converted_idx
  ON revenue_attribution_events (organization_id, source_kind, converted_at DESC)
  WHERE payment_id IS NOT NULL;
```

*(На все новые таблицы в миграциях `0325` и `0326` обязательно добавляются `ALTER TABLE ... ENABLE ROW LEVEL SECURITY; ALTER TABLE ... FORCE ROW LEVEL SECURITY;`, regex-валидируемая политика `tenant_isolation` и `GRANT ... TO dente_rls_tester` по стандарту `0318`/`0319`!)*

---

### 10.2. Канонические Fastify `routeFactories` эндпоинты и Ключи `SETTINGS_REGISTRY` (`S1/S4`)

Все новые роуты регистрируются **строго через 5 фабрик `apps/api/src/core/routeFactories.ts`** (`check:route-factories = 0`!). Все мутации требуют `Idempotency-Key` UUIDv7 (`optional_header` или `required`), все суммы — `*Kopecks: number` (сериализованный безопасный integer/string, без сырого `BigInt` в JSON!).

| Метод и путь | Фабрика (`routeFactories`) | Права (RBAC) | Назначение и контракт |
|---|---|---|---|
| `GET /api/revenue/autopilot/overview` | `defineTenantQuery` (`READ ONLY`) | `analytics.read` (в `solo_doctor` — `schedule.read`) | 4 честных KPI (в `*Kopecks`), статус 6 контуров, глубина очередей, статусы `OutboundCircuitBreaker`, остаток SMS-квоты. |
| `GET /api/revenue/autopilot/attributed-payments` | `defineTenantQuery` (`READ ONLY`) | `analytics.pnl` (или `solo_doctor`) | Keyset-реестр конкретных оплаченных чеков, подтверждающих сумму «Заработано Автопилотом» (`source_kind`, `netKopecks`, `patientName`, `paidAt`). |
| `GET /api/revenue/autopilot/sequences` | `defineTenantQuery` (`READ ONLY`) | `communications.read` | Активные цепочки дожима / реколла с фильтрацией по воронке (`proposal_stalled`, `stage_gap_stalled`, `price_freeze_expiring`, `warranty_recall`). |
| `POST /api/revenue/autopilot/sequences/:id/stop` | `defineTenantMutation` | `communications.write` | Ручная остановка или отсрочка (`snoozeDays`) цепочки для пациента. |
| `POST /api/revenue/gap-filler/offers/:id/launch` | `defineTenantMutation` | `schedule.write` | Ручной запуск волны в режиме `assist_approval` (ставит задачу в `onTenantTxCommit`). |
| `GET /api/g/:shortCode` & `POST /api/g/:shortCode/claim` | `definePublicRoute` | Публичный (rate-limit + CSRF-nonce) | Двухшаговый захват горящего окна (защита от Link Preview Bot Trap!): `GET` рендерит экран, `POST` выполняет ACID-гонку. |
| `GET /api/p/:code` & `POST /api/p/:code/confirm` | `definePublicRoute` | Публичный (rate-limit + CSRF-nonce) | Апгрейд существующего `/api/p/:code` на двухшаговый `GET → POST` против ложных отмен превью-ботами. |
| `GET /api/revenue/reputation/nps` | `defineTenantQuery` (`READ ONLY`) | `communications.read` | Реестр оценок `1–5★`, средний NPS по клинике/врачам, активные SLA-тикеты щита, дневная статистика ротации площадок. |
| `POST /api/revenue/reputation/nps/:id/resolve` | `defineTenantMutation` | `communications.write` | Закрытие/взятие в работу `1–3★` тикета с фиксацией `acknowledged_at` / `resolved_at` и `resolution_note`. |
| `GET /api/revenue/calls/intelligence` | `defineTenantQuery` (`READ ONLY`) | `communications.read` | Карточки проанализированных звонков (упущенные `missed_*`, `estimatedLostKopecks`, коучинг админов, черновики реанимации). |
| `POST /api/revenue/calls/:analysisId/rescue` | `defineTenantMutation` | `communications.write` | Быстрая отправка черновика реанимации со свободными слотами через `RevenueDispatchGate`. |
| `POST /api/revenue/curator/brief/:planId` | `defineStreamRoute` (`TX-Split`) | `communications.read` | 10-секундный AI Pre-Call Brief для куратора/врача (`AiPrivacySession` строго вне PG TX). |
| `GET /api/telegram/miniapp/owner/pulse` | `definePublicRoute` (HMAC `initData`!) | `isExecutiveStaffRole` | Авторизация через `webAppValidator.ts` + `denteTelegramChatLinks` + `users.isActive` → живой пульс для Telegram Mini App. |

**Новые декларативные ключи в `SETTINGS_REGISTRY` (`packages/shared/src/settings/domains/autopilotRevenue.ts` + расширение `integrationsChannels.ts`, закрывает `R1-DELTA-04`):**
- `autopilot.master_enabled` (`boolean`, default `false` для новых клиник — осознанное включение тумблером в настройках, аварийный kill-switch `DENTE_AUTOPILOT_GLOBAL_KILL=1`)
- `autopilot.channels.priority_order` (`z.array(z.enum(["push","telegram","max","whatsapp","vk","sms","email"]))`, default `["push","telegram","max","whatsapp","vk","sms"]`)
- `loyalty.birthday_gift_points` (`z.number().int().min(0).max(50000)`, default `0` — автоначисление баллов к ДР со сроком сгорания `14 дней` при `marketingConsent = true`)
- `loyalty.birthday_send_hour_local` (`z.number().int().min(9).max(19)`, default `10` — час отправки поздравлений строго в `clinicTimezone`)
- `autopilot.missed_call_auto_reply_delay_min` (`z.number().int().min(1).max(60)`, default `10`)
- `autopilot.plan_hunter.enabled`, `min_amount_kopecks` (`1500000`), `vip_amount_kopecks` (`15000000`), `installment_enabled` (`false`), `ai_autonomy_mode` (`"assist_draft" | "auto_safe"`)
- `autopilot.gap_filler.enabled`, `mode` (`"auto" | "assist_approval"`), `wave_size` (`3`), `allow_move_earlier` (`true`), `fill_same_day_no_show` (`false`)
- `autopilot.noshow.enabled`, `sbp_deposit_enabled` (`false`), `sbp_deposit_amount_kopecks` (`150000`), `sbp_deposit_min_duration_min` (`90`)
- `autopilot.reputation.enabled`, `delay_hours_default` (`2`), `delay_hours_surgery` (`24`), `cooldown_days` (`90`), `max_daily_invites_per_platform` (`4`)
- `integrations.reviews.yandex_maps_url`, `two_gis_url`, `prodoctorov_url`, `sberhealth_url`, `napopravku_url` (убираем привязку ссылок площадок к одной таблице `dente_telegram_bot_configs`!)
- `autopilot.telephony.missed_call_intercept_enabled`, `after_hours_auto_reply` (`true`), `ai_call_analysis_enabled` (`true`), `lost_vip_threshold_kopecks` (`5000000`)
- `autopilot.cockpit.morning_digest_time` (`"08:30"`), `evening_digest_time` (`"21:00"`), `refund_alert_threshold_kopecks` (`1000000`), `discount_alert_threshold_pct` (`20`)

*(В `channelRouter.ts` синхронизируются имена ключей секретов с `S1` `integrationsChannels.ts`: `integrations.telegram.bot_token`, `integrations.whatsapp.*`, `integrations.sms.*`, `integrations.smtp.*`, с обратной совместимостью чтения legacy-ключей на время плавного перехода!)*

#### Дополнительные таблицы Лояльности 2.0, Эстафет и Оффлайн-конверсий (в составе миграции **`0326_r4_r5_call_intelligence_loyalty_and_attribution.sql`**, `FORCE RLS`)
```sql
CREATE TABLE IF NOT EXISTS patient_abonements (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  selling_clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL, -- филиал продажи (стык с 0317 V3-B1!)
  selling_legal_inn TEXT,                                           -- ИНН юрлица продажи (зачёт разрешён только в филиалах с тем же ИНН, 54-ФЗ щит!)
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  family_group_id UUID,                                             -- опциональная семейная группа
  allow_family_members BOOLEAN NOT NULL DEFAULT false,              -- разрешение списания членам семьи
  service_catalog_item_id UUID REFERENCES service_catalog_items(id) ON DELETE SET NULL,
  title TEXT NOT NULL,                       -- например "Годовая программа профгигиены (2 визита)"
  total_units INTEGER NOT NULL CHECK (total_units > 0),
  remaining_units INTEGER NOT NULL CHECK (remaining_units >= 0 AND remaining_units <= total_units),
  list_price_kopecks BIGINT NOT NULL CHECK (list_price_kopecks >= 0),           -- полная цена без пакетной скидки
  purchase_price_kopecks BIGINT NOT NULL CHECK (purchase_price_kopecks >= 0),   -- фактическая сумма предоплаты (54-ФЗ тег 1214=1/3)
  unit_allocated_kopecks BIGINT NOT NULL CHECK (unit_allocated_kopecks >= 0),   -- floor(purchase_price_kopecks / total_units)
  last_unit_allocated_kopecks BIGINT NOT NULL CHECK (last_unit_allocated_kopecks >= 0), -- поглощает копеечный остаток деления!
  earned_bonus_points INTEGER NOT NULL DEFAULT 0 CHECK (earned_bonus_points >= 0), -- для антифрод clawback при возврате (ст. 32 ЗоЗПП)
  refunded_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (refunded_kopecks >= 0),
  purchase_payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,          -- связь с чеком предоплаты (54-ФЗ)
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'exhausted', 'expired', 'refunded')),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT patient_abonements_allocation_sum_chk
    CHECK (unit_allocated_kopecks * (total_units - 1) + last_unit_allocated_kopecks = purchase_price_kopecks)
);

CREATE TABLE IF NOT EXISTS patient_abonement_usages (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  abonement_id UUID NOT NULL REFERENCES patient_abonements(id) ON DELETE CASCADE,
  redeeming_clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL, -- филиал фактического оказания услуги
  redeeming_legal_inn TEXT,                                           -- проверка = selling_legal_inn для 54-ФЗ тега 1215!
  redeemed_by_patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT, -- владелец или член семьи
  visit_id UUID NOT NULL REFERENCES visits(id) ON DELETE RESTRICT,
  doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  units_deducted INTEGER NOT NULL DEFAULT 1 CHECK (units_deducted > 0),
  list_unit_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (list_unit_kopecks >= 0), -- база для 3 моделей скидок ЗП IDENT и ст. 32 ЗоЗПП
  allocated_kopecks BIGINT NOT NULL CHECK (allocated_kopecks >= 0),           -- зачёт предоплаты (54-ФЗ тег 1215) и база ЗП врача
  clearing_entry_id UUID REFERENCES inter_branch_clearing_entries(id) ON DELETE SET NULL, -- стык с 0317 V3-B1!
  fiscal_prepayment_offset_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (fiscal_prepayment_offset_kopecks >= 0),
  is_reversed BOOLEAN NOT NULL DEFAULT false,
  reversed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT patient_abonement_usages_visit_uq UNIQUE (organization_id, abonement_id, visit_id)
);

-- Внутренние перекрёстные направления врачей ("Эстафета пациента")
CREATE TABLE internal_clinical_handoffs (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  source_visit_id UUID REFERENCES visits(id) ON DELETE SET NULL,
  referring_doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_doctor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_specialty TEXT NOT NULL,
  tooth_numbers TEXT[] NOT NULL DEFAULT '{}',
  clinical_note TEXT NOT NULL,
  recommended_within_days INTEGER NOT NULL DEFAULT 7 CHECK (recommended_within_days > 0),
  booked_appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reminded', 'booked', 'completed', 'declined', 'expired')),
  referral_bonus_kopecks BIGINT NOT NULL DEFAULT 0 CHECK (referral_bonus_kopecks >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Очередь обезличенных оффлайн-конверсий ROMI (Яндекс.Метрика ClientID / VK Ads / Roistat, 0 PHI по 323-ФЗ!)
CREATE TABLE offline_conversion_exports (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL,
  ad_platform TEXT NOT NULL CHECK (ad_platform IN ('yandex_metrika', 'vk_ads', 'roistat', 'calltouch')),
  external_client_id TEXT NOT NULL,          -- ym:ClientID / roistat_visit / yclid (без ФИО и диагнозов!)
  amount_kopecks BIGINT NOT NULL CHECK (amount_kopecks >= 0),
  event_timestamp TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed_retry', 'skipped_no_client_id')),
  exported_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT offline_conversion_exports_org_pay_plat_uq UNIQUE (organization_id, payment_id, ad_platform)
);
```
> Примечание: таблица `push_subscriptions` (`web_push_ios`, `web_push_android`, `web_push_desktop`, `android_fcm`, `android_rustore`) описана в [GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GTM_WEBSITE_WHITELABEL_APPS_AND_DISTRIBUTION_BLUEPRINT.md) и используется напрямую приоритетом №0 в `SmartChannelResolver`.

---

### 10.3. Пошаговая Дорожная Карта Волн (`R1-Delta → R2 → R3 → R4 → R5 → R6`)

```mermaid
flowchart LR
    R1["R1 (✅ MERGED eba5c6b80c)\nREV-BUG-01..12"] --> R1D["R1-Delta + R2\nRuntime Queues + DDL 0325\nRevenueDispatchGate + PlanHunter 2.0 + FaqZeroToken"]
    R1D --> R3["R3\nGap-Filler Micro-Auction + GET->POST\n+ No-Show Killer + Post-Op Loop + Белый 1-5★ Щит"]
    R1D --> R4["R4\nTelephony Stream STT (<=25MB) + Pre-STT Filter\n+ CallIntelligence AI + Missed 60s"]
    R3 & R4 --> R5["R5\nDDL 0326 + Attribution Engine + ЗТЛ/Импланты\n+ Межфилиальная Лояльность 2.0 + Cockpit 2.0"]
    R5 --> R6["R6\nFrontend Revenue Cockpit UI\n+ S4/F9/F10-B/F11 Стык + Mini App + 4-State Proof"]
```

| Волна | Зависимости | Точный скоуп реализации | Главные 6Г-тесты против реального PG18 |
|---|---|---|---|
| **`R1` (`✅ DONE`)** | `B2`, `B3-B`, `B5`, `S1-B` | Слито в `eba5c6b80c`: `REV-BUG-01..12`, `180/180` PASS. | `revenueAutopilotAndCockpit6G.test.ts` (уже зелёный). |
| **`R1-Delta` + `R2` (`✅ DONE`, `Horizon-R2R3`, `DDL 0325`)** | `R1 ✅`, `S1 ✅`, `B5 ✅`, `L1 ✅`, `V2.9-B ✅` (`0316`) | 1) **Закрыты `R1-DELTA-01..05`:** воркер `"telephony_stt"` (`concurrency: 1`) в `serverModules/index.ts`; `dispatchWorker` под per-tenant `autopilot.general.master_enabled`; `autopilotRevenue.ts` в `SETTINGS_REGISTRY` + ключи `channelRouter` + `OutboundCircuitBreakerRegistry`; убрана роль `admin` из `owner_evening_digest`; 2-шаговый `GET → POST` на `/api/g/:shortCode`.<br>2) **DDL `0325`:** `reply_markup_json` в `communication_outbox`, `autopilot_sequences`, `waitlist_slot_offers`, `waitlist_slot_offer_claims` (+ триггер `public_route_index`), `nps_feedback_responses` (`FORCE RLS` + `dente_rls_tester`).<br>3) **`RevenueDispatchGate` + Анти-бан:** `SmartChannelResolver (channel: "auto")`, `PatientContactThrottle (P0..P3)`, джиттер `4–14s`, производственный календарь РФ, снос RAM `outboxReplyMarkupStore`.<br>4) **`PlanHunterEngine 2.0` + `FaqZeroTokenResolver` + `PlanNegotiationAiPlugin`:** 3 воронки (A + B + C), конечный автомат с Auto-Stop, `0`-LLM FAQ, `BotLoopGuard = 3`, `<untrusted_patient_message>`, `AiPrivacySession` + `PriceHallucinationGuard`. | `waveR2R3RevenueAutopilotAndWaitlist.test.ts` (`5/5 PASS`), `revenueAutopilotAndCockpit6G.test.ts` (`7/7 PASS`), `automaticSendingState.test.ts` (`5/5 PASS`), `settingsRegistry.test.ts` (`5/5 PASS`), `daemons.test.ts` (`20/20 PASS`). |
| **`R3` (`✅ DONE`, `Horizon-R2R3`, `DDL 0325`)** | `R2 ✅` (`DDL 0325`), `H1+H2 ✅` | 1) Фикс `findConflictingTimeReservation` и удаление двойного `triggerSmartGapFiller` в `onAppointmentSlotFreed.ts`.<br>2) `WaitlistCandidateRanker` (4 пула + срочники + Lab-Dependency Guard) + `GapFillerWaveService` + ACID `GapFillerClaimService` (`pg_advisory_xact_lock`, `filled_externally` в `appointmentsCreate/Update` и `bookingMutation`).<br>3) Двухшаговый `GET → POST` на `/api/g/:shortCode` (`publicGapOfferRoutes.ts`).<br>4) `AppointmentNoShowRiskScorer` + каскад `T-48h/24h/3h` + `NoShowCascadeService`.<br>5) `PostOpCareLoopService` (`D+1` / `D+7`) с авто-подавлением NPS при боли/отёке (`0` `8y`).<br>6) `ReputationShieldEngine`: `nps_feedback_responses`, 1–3★ приватный SLA, `SmartPlatformBalancer` с дневной квотой + реферальный хук на повторную 5★. | `waveR2R3RevenueAutopilotAndWaitlist.test.ts` (`5/5 PASS`: 10-поточная гонка `1 won / 9 lost_race`, `GET -> POST`, `Post-Op` подавление NPS, `dente_rls_tester`, балансер 4–5★), `check:migration-drift = 0`, `openapi:generate -- --check = 0`, `audit:dice --strict = PASS`. |
| **`R4` (Телефония АТС + Pre-STT Filter + Speech-to-Booking)** | `R2` (`RevenueDispatchGate`, очередь `"telephony_stt"`), `B5 ✅`, `V1 ✅` | 1) **DDL `0326` (часть 1):** `call_ai_analyses` (`FORCE RLS`).<br>2) Унифицированный `TelephonyProviderAdapter` (Mango / UIS / Novofon / Zadarma / Asterisk) + **4-ступенчатый `Pre-STT Spam/IVR/Staff Filter`** (экономия 25–35% STT/LLM) + потоковый загрузчик аудио с жёстким лимитом `<= 25 МБ`, `OutboundCircuitBreaker` и `finally unlink`.<br>3) `MissedCallRescueEngine` (проверка исходящего перезвона за 60с, WA→SMS для новых номеров, ссылка онлайн-записи, after-hours текст).<br>4) `CallIntelligenceAnalyzer` (`STT → AiPrivacySession → Structured JSON → estimated_lost_kopecks + 6-критериальный коучинг + быстрый Rescue Draft`). | 1) Звонок сотрудника / сброс `< 12с` / `Silero VAD < 5с` отсекается ДО платного STT (`0` вызовов API).<br>2) Файл `> 25 МБ` обрывается стримом без OOM (`skipped_too_large`) и temp-файл удалён.<br>3) Исходящий перезвон за 40с отменяет 60-сек автосообщение.<br>4) В LLM уходят только `[PERSON_1]`/`[PHONE_1]` (проверка `AiPrivacySession`). |
| **`R5` (Атрибуция + ЗТЛ/Остеоинтеграция + Межфилиальная Лояльность 2.0 + Cockpit 2.0)** | `R2`, `R3`, `R4`, `L1 ✅`, `V3-B1 ✅` (`0317`), `V3-B2 ✅` (`0318`) | 1) **DDL `0326` (часть 2):** `revenue_attribution_events` (`UNIQUE (org, payment_id)`, `FORCE RLS`), `patient_abonements`, `patient_abonement_usages` (с `selling_legal_inn`, `clearing_entry_id`, `last_unit_allocated_kopecks`), `internal_clinical_handoffs`, `offline_conversion_exports`.<br>2) **Петли готовых работ ЗТЛ (`0318` `lab_orders.status='received'` без записи) и остеоинтеграции имплантатов (3 мес н/ч, 4–6 мес в/ч)**.<br>3) **Межфилиальная и семейная Лояльность 2.0 (`0317` `inter_branch_clearing_entries`):** покупка в Филиале А → списание в Филиале Б одного ИНН с клиринговой проводкой `advance_transfer` + блок кросс-ИНН по `54-ФЗ` + возврат по `ст. 32 ЗоЗПП` с анти-бонус-фродом + `54-ФЗ` тег `1215` + честная ЗП врача (IDENT) за визит списания.<br>4) `RevenueAttributionEngine` + `Owner & Staff Cockpit 2.0` (6 реалтайм-алертов) + Growth (Warranty Recall, 13% НДФЛ КНД 1151156, ДР-поздравления + 14д сгорание, сгорание бонусов/сертификатов/абонементов, `CuratorCopilotEngine`). | 1) Один платёж при 2 касаниях атрибутируется ровно 1 раз (`SUM <= payment.amount_kopecks`); возврат обнуляет чистую выручку Автопилота.<br>2) `lab_orders` со статусом `'received'` без будущей записи ставит приоритетную `ztl_ready_fixation` (0 PHI в мессенджере!).<br>3) Списание абонемента в Филиале Б того же ИНН создаёт `inter_branch_clearing_entries (kind='advance_transfer')`; попытка списания в другом ИНН отклоняется `409 CrossInnFiscalShield`.<br>4) Частичный возврат абонемента (`1 из 4` использован) по ст. 32 ЗоЗПП корректно удерживает/списывает уже потраченные подарочные бонусы (антифрод), выбивает `Возврат прихода` и ставит `status='refunded'`; `SUM(allocated_kopecks) === purchase_price_kopecks` до 0 копеек.<br>5) Продажа абонемента = `0 ₽` ЗП врачу; визит списания начисляет ЗП IDENT, отмена визита создаёт `payroll_clawback_adjustments`. |
| **`R6` (Frontend Revenue Cockpit + Mini App + 4-State Proof)** | `R5`, `F2 ✅`, `F9-B ✅`, `F10-B ✅`, `F11-B`, `S4` | 1) `RevenueAutopilotView` (4 KPI с drill-down в реальные чеки, 6 карточек контуров, 4 вкладки оперативной ленты, адаптация `solo_doctor`).<br>2) Встраивание в `F11-B` 3-колоночный чат (`PatientChatContextPane` + AI-черновик), `F9-B` (`CuratorQueueCard` + `MarketingAttributionDashboard`), `F10-B` (`PublicBudgetSignPage` / `PatientShowcaseStudio` с рассрочкой), `Schedule` (`HOT_SLOT_FREED`) и `SettingsWorkspaceShell` (`S4`).<br>3) Telegram Mini App Владельца и Пациента поверх `webAppValidator.ts`.<br>4) Полный 4-State Proof + `check:ui-xray` + `check:ui-purity` + 0 `8zg` дев-жаргона. | 1) Живой `check:ui-xray` = 0 блокеров, `4-State PNG` (`1440×900` & `390×844` Light/Dark), личный `read_file`.<br>2) В `solo_doctor` 0 упоминаний «Куратор» / «Коучинг админов» / филиалов.<br>3) 0 сырых `<button>`/`<table>`, 0 `8zg` дев-терминов. |

---

### 10.4. Чеклист анти-ошибок для субагентов-исполнителей (Guardrails & Pitfalls для `R2–R6`)

Перед переводом любой волны `R2–R6` в `✅ DONE` исполнитель обязан проверить себя по **14 критическим ловушкам**:

1. **Очередь без потребителя (`R1-DELTA-01`):** любая новая `queueName` в `TaskQueueService.enqueue` (`"revenue_autopilot"`, `"telephony_stt"` с `concurrency: 1`) обязана быть зарегистрирована в `apps/api/src/serverModules/index.ts` (и в `ServerHealthWatchdog`), иначе задачи останутся мёртвым грузом в БД.
2. **TX-Split и `FORCE RLS`:** внешний HTTP/API-вызов (Telegram, MAX, WA, SMS, скачивание аудио АТС, STT, LLM) **категорически запрещён внутри `withTenantReadCtx` / `withTenantWriteCtx`** — узкий пул PG (`max: 5–10` на HDD) ляжет мгновенно! Сначала короткая `READ ONLY` TX → сетевой I/O через `OutboundCircuitBreaker` → короткая `WRITE` TX.
3. **Хардкод `channel: "telegram"` и RAM-кэши (`R1-DELTA-02`):** запрещено ставить пациентские сообщения напрямую в `enqueueMessage({ channel: "telegram" })` или хранить `replyMarkup` / состояние цепочек в `Map` в памяти. Все отправки идут через **`RevenueDispatchGate (channel: "auto")`** с записью `reply_markup_json` в БД (`0325`).
4. **Link Preview Bot Trap + `public_route_index` (`R1-DELTA-05`):** никогда не делайте мутаций расписания (`confirm`, `cancel`, `reschedule`, `claim`) на `GET`-запросе (`publicAppointmentActions.ts:478-482` и `/api/g/:shortCode`)! Только `GET` (HTML-форма с CSRF-nonce, 0 записей в БД) → `POST` (мутация). Все новые публичные коды (`waitlist_slot_offer_claims.short_code`) синхронизируются триггером в **`public_route_index`** (`0316 V2.9-B`, 0 новых `withSuperuserBypass`!).
5. **OOM на аудио АТС и слив квоты STT:** никогда не вызывайте `await resp.arrayBuffer()` на `recordingUrl` без проверки размера! Только 4-ступенчатый **`Pre-STT Spam/IVR/Staff Filter`** → потоковый `ReadableStream` с жёстким отсечением `<= 25 МБ`, `concurrency: 1` и `unlink` в `finally`.
6. **Анти-бан мессенджеров и Производственный календарь РФ:** запрещено слать батчи `P2/P3` в WhatsApp/VK без случайного джиттера (`4–14 с`), запрещено грузить холодные базы (`Anti-Cold-Spam Gate`), запрещено слать `P3 marketing` в госпраздники РФ (`1–3 янв`, `9 мая` и до `11:00` в прочие праздники) и слать длинные SMS с эмодзи сверх 2 сегментов (`fallbackSmsBody <= 134` симв.).
7. **24/7 Бот без слива токенов и промпт-инъекций:** `FaqZeroTokenResolver` обязан перехватывать 70% типовых вопросов (адрес, парковка, график, живой прайс, дети, рассрочка) **ДО** вызова LLM (`0` токенов); обязательно активны **`BotLoopGuard` (`maxConsecutiveAiRepliesPerHour = 3`)**, контейнер **`<untrusted_patient_message>`** (0 write-тулов настроек/скидок!) и детерминированный **`PriceHallucinationGuard`**.
8. **Межфилиальный клиринг `0317 V3-B1`, `54-ФЗ` тег `1215` и `ст. 32 ЗоЗПП` в абонементах:** запрещено списывать абонемент/сертификат между филиалами с **разными ИНН** (`409 CrossInnFiscalShield`, проверка `chk_inter_branch_clearing_inn_54fz`!); внутри одного ИНН обязательна клиринговая проводка `inter_branch_clearing_entries (kind='advance_transfer')` в той же TX; остаток деления копеек поглощает `last_unit_allocated_kopecks`; при возврате обязателен анти-бонус-фрод clawback и возврат безнала мимо наличного ящика `"main"`; ЗП врачу начисляется строго на визите списания (не при продаже!).
9. **Клинические петли ЗТЛ (`0318`), Остеоинтеграции и `Post-Op Care` без `8y` и `323-ФЗ` утечек:** триггер готовой работы ЗТЛ использует реальные колонки `lab_orders` (`status = 'received' OR stage IN ('in_clinic', 'fitting_ready')` и `is_locked_installed = false`); в открытых мессенджерах **0 слов «коронка / имплантат / зуб 46 / диагноз»**; в `Post-Op Care Loop` (`D+1`/`D+7`) — 0 `8y` фарм-паранойи и обязательное автоподавление NPS при нажатии `[Сильная боль / отёк]`.
10. **Юридические мины РФ (38-ФЗ / 152-ФЗ / 323-ФЗ / ЗоЗПП):**
    - Никакого `marketing` без `patient_communication_consents (scope='marketing', state='granted')`;
    - Никаких диагнозов, МКБ-10 и хирургических терминов в открытых мессенджерах, Push-уведомлениях на экране блокировки и публичных ответах на отзывы;
    - Никакого автоматического аннулирования *базовой* законной гарантии за неявку на профосмотр (только *расширенная* договорная гарантия `L1`);
    - Никакого сырого транскрипта звонка во внешнюю LLM в обход `AiPrivacySession` (`B5`).
11. **Денежный и атрибуционный брак:** 0 `*Rub` float в БД/контрактах (только `*Kopecks BIGINT`), 0 смешивания прогнозной «упущенной выручки» с фактической кассой, 0 двойного счёта одного `payment_id` (и обязательный вычет `refunded_kopecks`).
12. **Часовые пояса и ложные обещания:** 0 `new Date().getHours()` / `toISOString().slice(0, 10)` (только `clinics.timezone`); запрещено обещать пациенту «рассрочку 0%» или «микроскоп», не проверив флаг в `SETTINGS_REGISTRY` клиники.
13. **Утечка RBAC и `solo_doctor` (`8n`):** финансовые отчёты и алерты кассы недоступны роли `admin`/`reception` (убрать `r === "admin"` из `daemonJobRegistry.ts:361`!); в `solo_doctor` скрыты кураторы, коучинг админов, внутренние перенаправления и филиалы; в UI 0 `disabled` на главных кнопках врача (`8e`) и 0 дев-понтов (`8zg`).
14. **DDL коллизии (`0325–0326`) и честные 6Г-тесты:** перед созданием миграции сверить вершину `apps/api/drizzle/` (`0315..0324` заняты или зарезервированы → `R2–R6` занимают `0325–0326`, все таблицы с `FORCE RLS` и `GRANT ... TO dente_rls_tester`); запрещены `source-grep`, `typeof`-пустышки и фейковые моки БД. Каждая волна доказывается реальными тестами против живого PG18 (конкурентная гонка слотов, `GET→POST` защита, `cross-INN 409`, `BotLoopGuard = 3`, `FaqZeroTokenResolver 0 LLM`, возврат платежа в атрибуции, отписка `СТОП`, `AiPrivacySession`) и 4-State PNG для UI.

# 💰 DENTE CRM — AI Revenue, Retention & Omnichannel Autopilot Blueprint (`v2-Horizon`, Волны `R1 → R6`)

> **Статус документа:** Утверждённый архитектурный мастер-план v1.0 (живой контракт исполнения для роя субагентов).
> **Базовая точка аудита (AS-IS):** `HEAD = 6efc5d7477` (`2026-12-02`, ветка `main`, PostgreSQL 18 + Fastify + Drizzle ORM + React 19).
> **Владение доменом:** Сквозная «машина денег и удержания клиники» — Охотник за зависшими планами лечения, Smart Waitlist Gap-Filler, No-Show Killer + Репутационный щит (1–5★), ИИ-анализ звонков АТС (`Speech-to-Booking`) + автоперехват пропущенных, Telegram-пульт владельца и Единый центр управления «Автопилот выручки».
> **Стыковка со стратегическими планами `v2-horizon`:**
> - [00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — сквозная очередь `Эшелон 0 → 5` и график DDL-миграций (`0309..0314` → `0315..0317` → финальный сквош `ROT-014`)
> - [BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/BACKEND_GLOBAL_AUDIT_AND_ROADMAP.md) — стык с `B2` (`routeFactories`), `B3` (`*Kopecks BIGINT`), `B4` (`sync_change_log`), **`B5`** (`AiPrivacyFirewall` 152-ФЗ, `ai_usage_ledger`, `OutboundCircuitBreaker`, `system_background_jobs`, `proactive_clinical_alerts`)
> - [ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/ONBOARDING_AND_SETTINGS_GLOBAL_BLUEPRINT.md) — стык с **`S1-A/B`** (`SETTINGS_REGISTRY`, `KeyRing v1:<kid>:`, `ClinicSecretVaultService`) и `S3` (`SettingsWorkspaceShell`)
> - [FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/FRONTEND_GLOBAL_AUDIT_AND_ROADMAP.md) — стык с `F2` (UI Kit: `DenteButton`, `DenteMoney`, `ResponsiveModalSurface`, 6-слойный CSS DAG), `F9` (графики) и `F11` (3-колоночный омниканальный чат)

---

## Мастер-оглавление (TOC)

- **[Раздел 0. Executive Summary, бизнес-математика (+15–35% выручки) и архитектура Единого Движка Дохода](#раздел-0-executive-summary-бизнес-математика-1535-выручки-и-архитектура-единого-движка-дохода)**
  - [0.1. Зачем клиника реально покупает DENTE CRM](#01-зачем-клиника-реально-покупает-dente-crm)
  - [0.2. Бизнес-математика возврата инвестиций (ROI) по сегментам клиник](#02-бизнес-математика-возврата-инвестиций-roi-по-сегментам-клиник)
  - [0.3. Архитектура Единого Движка Дохода (`Unified Revenue Autopilot Engine`)](#03-архитектура-единого-движка-дохода-unified-revenue-autopilot-engine)
  - [0.4. Пять нерушимых инженерно-юридических законов Автопилота](#04-пять-нерушимых-инженерно-юридических-законов-автопилота)
  - [0.5. Соло-суверенитет (`solo_doctor`, 1–3 кресла): Автопилот как «цифровой куратор»](#05-соло-суверенитет-solo_doctor-13-кресла-автопилот-как-цифровой-куратор)
- **[Раздел 1. Форензик-аудит живого кода DENTE (AS-IS на `6efc5d7477`)](#раздел-1-форензик-аудит-живого-кода-dente-as-is-на-6efc5d7477)**
  - [1.1. Сводная матрица зрелости 5 подсистем и транспортного ядра](#11-сводная-матрица-зрелости-5-подсистем-и-транспортного-ядра)
  - [1.2. Что уже является `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО]` (не ломать, расширять!)](#12-что-уже-является-проверено-здоровое-ядро-не-ломать-расширять)
  - [1.3. Критические разрывы, «гнилые зёрна» и боевые баги с координатами `[ФАЙЛ:СТРОКА]`](#13-критические-разрывы-гнилые-зёрна-и-боевые-баги-с-координатами-файлстрока)
- **[Раздел 2. Охотник за «зависшими» планами лечения (150–400К ₽) и ИИ-дожим](#раздел-2-охотник-за-зависшими-планами-лечения-150400к--и-ии-дожим)**
- **[Раздел 3. Smart Waitlist Gap-Filler: автозаполнение «дыр» отмен и атомарная гонка «Беру»](#раздел-3-smart-waitlist-gap-filler-автозаполнение-дыр-отмен-и-атомарная-гонка-беру)**
- **[Раздел 4. No-Show Killer + Репутационный щит (1–5★) + Каскад каналов с бюджетом SMS](#раздел-4-no-show-killer--репутационный-щит-15--каскад-каналов-с-бюджетом-sms)**
- **[Раздел 5. ИИ-анализ звонков АТС (`Speech-to-Booking`) + Автоперехват пропущенных за 60 секунд](#раздел-5-ии-анализ-звонков-атс-speech-to-booking--автоперехват-пропущенных-за-60-секунд)**
- **[Раздел 6. Telegram-пульт владельца и Честная атрибуция выручки Автопилота](#раздел-6-telegram-пульт-владельца-и-честная-атрибуция-выручки-автопилота)**
- **[Раздел 7. Единые DDL-таблицы PG18 (`FORCE RLS`), TypeScript/Zod/API контракты, Настройки (`S1`) и 4-State UI «Автопилот выручки»](#раздел-7-единые-ddl-таблицы-pg18-force-rls-typescriptzodapi-контракты-настройки-s1-и-4-state-ui-автопилот-выручки)**
- **[Раздел 8. Мастер-Дорожная Карта волн `R1 → R6`, зависимости, 6Г-тесты и «Защита от дурака»](#раздел-8-мастер-дорожная-карта-волн-r1--r6-зависимости-6г-тесты-и-защита-от-дурака)**

---

## Раздел 0. Executive Summary, бизнес-математика (+15–35% выручки) и архитектура Единого Движка Дохода

### 0.1. Зачем клиника реально покупает DENTE CRM

Владелец частной стоматологии на 1–5 кресел и соло-врач на аренде **не покупают CRM ради электронного учёта бумажек**. Бумажки — это обязательная гигиена, за которую клиника платит минимум. Клиника с радостью платит за DENTE CRM и никогда не уходит к конкурентам тогда, когда DENTE **доказуемо приносит +15–35% дополнительной чистой выручки каждый месяц без единого рубля допрасходов на рекламу**, вытаскивая деньги из пяти хронических «дыр», куда сегодня утекает 30–45% уже привлечённого пациентопотока:

1. **«Зависшие» комплексные планы лечения (150 000–400 000 ₽):** пациент прошёл консультацию, получил смету, сказал «я подумаю / посоветуюсь с мужем» и пропал. В 70% клиник РФ (и 95% соло-кабинетов) ему либо вообще не пишут, либо звонят один раз через месяц. Потеря — **2–4 крупных плана в месяц** на среднюю клинику.
2. **Пустые «дыры» в расписании после отмен и неявок:** пациент отменил запись на 14:00 за 3 часа до приёма (или нажал «Отменить» вечером в 22:30). Администратор физически не успевает обзвонить 15 человек из листа ожидания, а соло-врач в перчатках у кресла вообще не видит отмену до вечера. Каждый пустой час кресла — это **8 000–25 000 ₽ безвозвратно сгоревшей маржи** (аренда и ФОТ уже оплачены).
3. **Неявки (No-Show) и незащищённая репутация на картах:** без каскада подтверждений неявки съедают **8–14% слотов**. Один вовремя не перехваченный конфликтный пациент ставит `1★` на Яндекс.Картах / ПроДокторов — и клиника теряет **10–20 первичных обращений в месяц** (150 000–500 000 ₽ недополученной выручки), хотя 80% негатива легко решается тихим звонком главврача в течение часа после приёма.
4. **Пропущенные и «слитые» звонки администратором:** клиника платит 2 500–6 000 ₽ за один первичный звонок из рекламы. В час пик 12–20% звонков пропускаются; ещё 30–40% «сливаются» на ресепшене фразами «коронка от 45 тысяч, до свидания» без предложения консультации и слота. Без авторасшифровки и автодогона в мессенджер за 60 секунд рекламный бюджет буквально сгорает.
5. **Слепое управление владельцем:** собственник узнаёт о просадке загрузки кресел, росте отмен, кассовом расхождении или зависших планах в конце месяца от бухгалтера, когда деньги уже потеряны — вместо живого 30-секундного пульса в Telegram каждый вечер в 21:00 и мгновенных алертов в реальном времени.

> **Ключевой вывод аудита:** в репозитории DENTE на `HEAD = 6efc5d7477` уже создана **впечатляющая россыпь строительных блоков** (очередь `communicationOutbox`, политика тихих часов/согласий `deliveryPolicy.ts`, 6-канальный транспорт `channelRouter.ts`, распознавание `СТОП` `optOut.ts`, 3-Tier смета `publicBudgetRoutes.ts`, реляционный риск неявки `patientNoShowRiskQuery.ts`, 7-когортный `recallCandidates.ts`, `TelegramTreatmentPlanCloserService`, `missedCallService.ts`, `geminiBatchTranscribe.ts`, `TelegramStaffCockpitService`). **НО сегодня это 12 разрозненных островов**, которые не связаны в единый бизнес-мозг, обходят друг друга мимо единого лимита касаний, содержат критические боевые баги (`chatIdLast4` вместо реального `chatId`, UTC-сдвиг дат, legacy `amountRub` вместо `amountKopecks`, regex-поиск по `visits.complaint` вместо `treatment_plans`, нетриггерящийся gap-filler при отмене по ссылке) и не имеют единой честной атрибуции «сколько реальных рублей автопилот заработал клинике в кассе».

---

### 0.2. Бизнес-математика возврата инвестиций (ROI) по сегментам клиник

Консервативная расчётная модель (без маркетингового хайпа — минимальные реалистичные коэффициенты конверсии в частной стоматологии РФ):

| Контур Автопилота | Соло-врач (1–2 кресла, оборот ~600К ₽/мес) | Клиника (3–5 кресел, оборот ~3.0М ₽/мес) | Сеть (10+ кресел, оборот ~10М ₽/мес) | Источник факта в БД (Честная атрибуция) |
|---|---|---|---|---|
| **1. Охотник за «зависшими» планами** | +1 спасённый план × 90К ₽ = **+90 000 ₽** | +3 спасённых плана × 160К ₽ = **+480 000 ₽** | +10 планов × 180К ₽ = **+1 800 000 ₽** | `payments.amount_kopecks` по `treatment_plans.id` после `autopilot_sequences` |
| **2. Smart Waitlist Gap-Filler** | +5 закрытых «дыр» × 8К ₽ = **+40 000 ₽** | +20 закрытых «дыр» × 10К ₽ = **+200 000 ₽** | +70 закрытых «дыр» × 11К ₽ = **+770 000 ₽** | `payments.amount_kopecks` по `appointments.id`, созданным из `slot_offer_claims.status = 'won'` |
| **3. No-Show Killer + 1–5★ Щит** | −3 неявки × 9К ₽ = **+27 000 ₽** + рост карт | −15 неявок × 10К ₽ = **+150 000 ₽** + +12 отзывов 5★ | −50 неявок × 11К ₽ = **+550 000 ₽** + +40 отзывов 5★ | Снижение `no_show` % + перехваченные `nps_feedback_responses (1–3★)` |
| **4. Speech-to-Booking + Перехват пропущенных** | +4 спасённых пропущенных × 7К ₽ = **+28 000 ₽** | +12 спасённых звонков × 11К ₽ = **+132 000 ₽** | +40 спасённых звонков × 12К ₽ = **+480 000 ₽** | `payments` по `appointments`, созданным из `call_ai_analyses` / `missed_call_intercept` |
| **5. Telegram-пульт владельца** | Контроль кассы/планов без ручного отчёта | Предотвращение утечек/отмен в тот же день | Межфилиальный контроль в 21:00 | Операционная скорость реакции (`ack_latency_sec`) |
| **ИТОГО консервативный эффект / мес** | **+185 000 ₽ (+30.8%)** | **+962 000 ₽ (+32.1%)** | **+3 600 000 ₽ (+36.0%)** | **100% привязка к оплаченным счетам PG18 (0 выдуманных цифр!)** |

> **Принцип честной атрибуции (Zero-Fake-ROI Law):** счётчик «Заработано автопилотом за месяц» в CRM и в дайджесте владельца **никогда не умножает клики на выдуманный «средний чек 55 000 ₽»** (как сейчас делает `abandonedTreatmentHunterDaemon.ts:157`). Он суммирует **исключительно фактические `payments.amount_kopecks` (`status = 'paid'`, за вычетом `refunded`)**, связанные в течение окна атрибуции (14–30 дней) с конкретным `revenue_attribution_events` (закрытый слот Gap-Filler, дожатый план лечения, запись после пропущенного/слитого звонка), и позволяет владельцу кликнуть по сумме и увидеть **список конкретных оплаченных чеков и пациентов**!

---

### 0.3. Архитектура Единого Движка Дохода (`Unified Revenue Autopilot Engine`)

Вместо 5 разрозненных демонов с собственными `setInterval`, собственными отправками в `telegramTransport` и конфликтующими лимитами касаний, вводится **единый событийно-очередной конвейер на чистом PostgreSQL 18 (`FOR UPDATE SKIP LOCKED`, 0 Redis/Kafka)**:

```mermaid
flowchart TB
    subgraph Triggers["1. Событийные и расписанные триггеры (PG18 / Webhooks / Domain Events)"]
        T1["План лечения Draft/Proposed > 48ч\nили 3-Tier смета просмотрена (viewedAt)"]
        T2["Отмена / Неявка записи\n(CRM UI + /api/p/:code + Бот)"]
        T3["Таймлайн до визита\n(T-48h HighRisk / T-24h / T-3h)\nи Завершение визита (+2ч NPS)"]
        T4["АТС Вебхук\n(Missed Call -> 60s;\nEnded + Recording -> STT)"]
        T5["Часы клиники (clinics.timezone)\n08:30 Утро / 21:00 Вечер /\nРеалтайм-алерты владельцу"]
    end

    subgraph Brain["2. Единый Бизнес-Мозг (Revenue Autopilot Orchestrator)"]
        E1["PlanHunterEngine\n(Многошаговые цепочки + ИИ-ответы по прайсу)"]
        E2["WaitlistGapFillerEngine\n(Скоринг + Race-Safe Slot Claim)"]
        E3["NoShowAndReputationEngine\n(Risk-Cascade + 1-5★ Shield)"]
        E4["CallIntelligenceEngine\n(STT + AiPrivacyFirewall + Objection Rescue)"]
        E5["OwnerCockpitEngine\n(Per-TZ Digest + Realtime Alerts + Inline Actions)"]
    end

    subgraph Guardrails["3. Единый Периметр Безопасности и Анти-Спама (MANDATORY GATE)"]
        G1["PatientContactThrottle\n(Единый суточный/недельный/сценарийный лимит\n+ Cooldown + Приоритеты P0..P3)"]
        G2["DeliveryPolicy & QuietHours\n(clinics.timezone + STOP Opt-Out + ФЗ 'О рекламе' ст.18)"]
        G3["MedicalSecrecyWarden + AiPrivacyFirewall\n(152-ФЗ / 323-ФЗ ст.13: 0 диагнозов в WA/SMS/LLM)"]
        G4["ChannelCascade & SmsBudgetGuard\n(TG -> WA -> MAX -> VK -> SMS с лимитом uis_sms_chat_quotas)"]
    end

    subgraph Transport["4. Единый Транспорт и Персистентность (PG18 + B5 OutboundCircuitBreaker)"]
        Q1["communication_outbox\n(1 единая очередь + inline reply_markup_json\n+ OutboundCircuitBreaker + DLQ)"]
        Q2["system_background_jobs\n(B5 TaskQueueService: STT, LLM, Digests,\nбез удержания PG TX на сетевом I/O!)"]
        ATTR["revenue_attribution_ledger\n(Честная атрибуция -> payments.amount_kopecks)"]
    end

    T1 --> E1
    T2 --> E2
    T3 --> E3
    T4 --> E4
    T5 --> E5

    E1 & E2 & E3 & E4 --> G1
    G1 --> G2 --> G3 --> G4 --> Q1
    E4 --> Q2
    E5 --> Q2
    E5 --> Q1
    Q1 -.->|Callback / Click / Booking / Payment| ATTR
    E1 & E2 & E3 & E4 -.->|Touchpoint Event| ATTR
```

---

### 0.4. Пять нерушимых инженерно-юридических законов Автопилота

1. **Закон 1 — Единый Анти-Спам и `PatientContactThrottle` (0 «бомбёжек» пациента):**
   - Ни один сценарий Автопилота НЕ имеет права напрямую дёргать `sendTelegramTextMessage`, `sendWhatsappTextMessage` или `sendSms` в обход `RevenueDispatchGate` → `communicationOutbox`.
   - Для каждого пациента действует единый иерархический лимит (учитывающий все 5 сценариев + ручные рассылки):
     - **P0 (`transactional_critical`):** ответ на `СТОП`/`СТАРТ`, подтверждение только что сделанной брони, ответ на нажатие «Беру слот» — всегда проходит (с защитой от цикла ≤ 10/сут).
     - **P1 (`service_urgent`):** напоминания о визите, автоответ на пропущенный звонок (в течение 60с), оффер горящего слота пациенту, который сам просился в лист ожидания — подчиняется `dailyLimitPerPatient` (по умолчанию 3/сут), в тихие часы откладывается (`defer`) до утра (кроме транзакционного ответа на только что пропущенный звонок, настраиваемо: по умолчанию в тихие часы шлёт мягкое автоприветствие «Клиника сейчас закрыта, мы записали ваш номер и откроемся в 09:00, либо запишитесь онлайн» — только если клиент сам позвонил 30 секунд назад!).
     - **P2 (`retention_care`):** дожим зависшего плана лечения, пост-визитный NPS 1–5★, контроль самочувствия — **не более 1 проактивного сообщения в 48 часов и не более 2 в 7 дней** на одного пациента; немедленная автоматическая остановка цепочки (`sequence_stopped`), как только пациент записался на приём, оплатил план, ответил оператору (`ChatTakeover`) или написал `СТОП`.
     - **P3 (`marketing_recall`):** приглашения на профгигиену 6+ мес, реактивация потерянных — **строго только при наличии явного согласия `scope = 'marketing', state = 'granted'`** (ст. 18 ч. 1 ФЗ № 38-ФЗ «О рекламе»), жёсткая блокировка (`suppress`) в тихие часы, не чаще 1 раза в 14 дней.
2. **Закон 2 — Железный периметр 152-ФЗ и 323-ФЗ ст. 13 (Врачебная тайна):**
   - В открытых мессенджерах (WhatsApp, Telegram, MAX, VK, SMS) **категорически запрещено** указывать диагнозы («пульпит», «периодонтит», «киста», «K04.0»), конкретные процедуры хирургии/имплантации («установка имплантата», «удаление зуба 46») и препараты!
   - Разрешённая нейтральная формулировка: *«Здравствуйте, Анна! Вы были на консультации у доктора Смирнова Е.А. — подготовили для вас подробный расчёт и удобные варианты поэтапного лечения. Посмотреть по защищённой ссылке (вход по последним 4 цифрам телефона): ...»*. Вся клиническая детализация защищена 2FA-экраном `PublicBudgetSignPage` (`publicBudgetRoutes.ts:92-108`).
   - Вся расшифровка и LLM-анализ звонков АТС проходит через **`AiPrivacyFirewall` (волна `B5`)**: до отправки текста во внешнюю LLM ФИО/телефоны/СНИЛС/паспорта заменяются на детерминированные псевдонимы (`[CALLER_1]`, `[PHONE_1]`), а при настроенном локальном контуре (Vosk + локальная/РФ LLM) аудио не покидает периметр РФ.
   - В Telegram-пульте владельца и врачей — **0 передачи в групповые чаты** по умолчанию (только личный верифицированный `private` чат привязанного `owner`/`chief_doctor` по одноразовому QR-коду, в тексте — только инициалы `Иванов А.С.`, без паспортных данных и полных диагнозов; проверка роли `owner`/`chief_doctor` на КАЖДОМ callback!).
3. **Закон 3 — ACID-атомарность расписания и денег (`*Kopecks BIGINT` + `FORCE RLS` + TX-Split):**
   - Конкурентная запись по кнопке «Беру слот» в Smart Gap-Filler выполняется через **двойную защиту**: атомарный `UPDATE waitlist_slot_offers SET status = 'claimed', winner_claim_id = ... WHERE id = $1 AND status = 'open' RETURNING *` + `pg_advisory_xact_lock` + канонический `executeBookingTransaction` (с 4D GIST exclusion constraints `appointments_doctor_overlap_excl` / `appointments_chair_overlap_excl` / `appointments_patient_overlap_excl`). Двойное бронирование одного слота **физически невозможно**.
   - Все денежные поля (`estimated_revenue_kopecks`, `attributed_revenue_kopecks`, `lost_revenue_kopecks`, `sms_budget_limit_kopecks`, `alert_cancel_threshold_kopecks`) — **исключительно `BIGINT` в копейках** (0 `*Rub` float!).
   - Внешние вызовы (Telegram/WhatsApp/SMS API, загрузка аудиозаписи АТС, Gemini/Whisper STT, LLM-анализ) выполняются **строго ВНЕ транзакции PG18** (`TX-Split`, Мандат 8bo), с таймаутами `AbortSignal` и через `OutboundCircuitBreaker` (`B5`).
4. **Закон 4 — Время строго в часовом поясе клиники (`clinics.timezone`):**
   - Любое расписание (вечерний дайджест 21:00, утренний прогноз 08:30, тихие часы 21:00–09:00, окна напоминаний, границы суток выручки) вычисляется **индивидуально для каждой организации по `clinics.timezone`** (с fallback `communication_settings.timezone` → `"Europe/Moscow"`). Никаких `new Date().getHours()` по времени сервера и никаких `T00:00:00.000Z`!
5. **Закон 5 — Ресурсная диета 4 ГБ ОЗУ / 5400 RPM HDD (Zero-Redis, Zero-Bloat):**
   - 0 Redis, 0 RabbitMQ, 0 Kafka, 0 отдельных тяжёлых сервисов: все очереди живут в существующих `communication_outbox` и `system_background_jobs` (`TaskQueueService` с `FOR UPDATE SKIP LOCKED`).
   - Стриминговое скачивание аудио АТС во временный файл с жёстким лимитом размера (`<= 25 МБ`), `concurrency = 1` на HDD для STT, удаление временного аудио в `finally {}`, `BoundedTtlMap` для всех кэшей, `.unref()` на всех таймерах.

---

### 0.5. Соло-суверенитет (`solo_doctor`, 1–3 кресла): Автопилот как «цифровой куратор»

По Мандату 8n соло-врач — наш **приоритетный пользователь №1**. В корпоративных CRM модули «отдела продаж / кураторов / колл-центра» для соло-врача бесполезны и бесят. В DENTE **Автопилот выручки адаптируется под `organizations.clinic_mode === 'solo_doctor'` автоматически**:

| Подсистема | Режим `clinic` / `network` (3–10+ кресел) | Режим `solo_doctor` (1–2 кресла, врач = всё в одном) |
|---|---|---|
| **Охотник за планами** | Эскалация горячих ответов и заявок на рассрочку → **Куратору / Администратору** (`crm_leads` + `CuratorDashboard`) | `crm_leads` и слово «Куратор» скрыты! Эскалация идёт **лично врачу в Telegram-кокпит** с кнопкой «Написать пациенту» / «Связаться», а текст пациенту звучит от имени кабинета доктора («Помощник доктора Петрова А.В.») |
| **Waitlist Gap-Filler** | Режимы: «Предложить админу (1 клик)» или «Полный автопилот» | **Режим «Полный автопилот» включён по умолчанию** (врач в перчатках не успеет обзвонить лист ожидания за 15 минут!): система сама находит 3 кандидатов, шлёт оффер, первый нажавший «Беру» попадает в сетку, врачу приходит тихий пуш «Окно 14:00 закрыто: Смирнова А.С.» |
| **No-Show & 1–5★ Щит** | 1–3★ улетает **Главврачу + Управляющему** в Telegram и задачу на ресепшен | 1–3★ улетает **лично врачу в Telegram** за 10 секунд с кнопкой `tel:` для личного примирительного звонка |
| **АТС и Пропущенные** | Полная карточка звонка на ресепшене + скоринг скриптов администратора + автоперехват | Скоринг «скриптов администратора» **скрыт (0px шума)**! Работает лёгкий **«Автоответчик на пропущенный вызов»**: если врач не взял трубку во время приёма, через 30–60 сек пациенту уходит вежливое сообщение в WA/TG/SMS со ссылкой онлайн-записи |
| **Telegram-пульт** | Раздельные пульты: Владелец (деньги/кресла/ЗП/риски), Врач (смена), Админ (холл) | **Единый компактный пульт Соло-врача**: утром в 08:30 — план пациентов на день; вечером в 21:00 — касса за день, закрытые автопилотом окна и зависшие сметы без корпоративных метрик ЗП/филиалов |

---

## Раздел 1. Форензик-аудит живого кода DENTE (AS-IS на `6efc5d7477`)

Каждый факт ниже подтверждён прямым чтением исходного кода (`read_file`) на `HEAD = 6efc5d7477`.

### 1.1. Сводная матрица зрелости 5 подсистем и транспортного ядра

| № | Подсистема | Существующие файлы (AS-IS) | Вердикт аудита | Что реально работает сегодня | Главный бизнес-разрыв (почему клиника ещё не получает деньги) |
|---|---|---|---|---|---|
| **0** | **Транспорт, Политики, Тихие часы, 152-ФЗ** | `services/communications/deliveryPolicy.ts`, `optOut.ts`, `dispatch/dispatcherCore.ts`, `dispatchWorker.ts`, `channelRouter.ts`, `messengerIngestion.ts`, `security/medicalSecrecyWarden.ts` | **`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО]`** (с 5 точечными багами) | Реальная PG-очередь `communication_outbox`, `FOR UPDATE SKIP LOCKED`, TX-split, двойная проверка врачебной тайны, `СТОП`/`СТАРТ` авто-отписка, 6 каналов (`tg/wa/max/vk/sms/email`), базовая каскадная эскалация. | 1) Каскад не срабатывает на `not_configured` (`dispatcherCore.ts:345`); 2) Теряется `intent` при вызове `sendThroughChannel` (`dispatcherCore.ts:264`); 3) Нет `reply_markup_json` для inline-кнопок; 4) Нет проверки бюджета SMS (`uis_sms_chat_quotas`); 5) Воркер выключен без `DENTE_COMMUNICATION_WORKER_ENABLED=1` и нет единого `PatientContactThrottle` поверх прямых отправок. |
| **1** | **Охотник за «зависшими» планами лечения** | `services/daemons/abandonedTreatmentHunterDaemon.ts`, `services/telegram/TelegramTreatmentPlanCloserService.ts` + `planCloser/*`, `routes/publicBudgetRoutes.ts`, `routes/analytics/curator*`, `services/patients/recallCandidates.ts` | **`[ГНИЛОЕ ЗЕРНО]`** в `abandonedTreatmentHunterDaemon.ts` + **`[ЗДОРОВОЕ ЯДРО]`** в `publicBudgetRoutes.ts`, `recallCandidates.ts`, `planCloser/*` | 3-Tier публичная смета с 2FA и `viewedAt` работает отлично; 7-когортный `recallCandidates.ts` чист; в `planCloser` уже есть калькулятор рассрочки 3/6/12/24 мес и отработка 4 возражений в Telegram. | `abandonedTreatmentHunterDaemon.ts` НЕ читает `treatment_plans` (грепает текст `visits.complaint`), врёт фейковыми суммами `55000`/`12000`/`6500 ₽`, палит врачебную тайну в текст WhatsApp и кладёт результат в RAM-кэш раз в неделю в воскресенье в 22:00. `planCloser.findFollowUpCandidates` ничем не вызывается автоматически, работает только в Telegram и не связан с 3-Tier ссылкой `portalBudgetTokens` и ИИ-ответами по прайсу. |
| **2** | **Smart Waitlist Gap-Filler** | `services/daemons/smartGapFillerService.ts`, `services/schedule/waitlistMatching.ts`, `routes/waitlist.ts`, `routes/waitlistMatches.ts`, `routes/appointments/appointmentsMutationRoutes.ts`, `routes/publicAppointmentActions.ts`, `services/bots/plugins/OnlineBookingPlugin.ts` | **`[ПОЛУМЕРА / РАЗРЫВ]`** | Есть CRUD листа ожидания, грамотный матчинг по дню недели/времени/врачу (`waitlistMatching.ts`), 4D GIST-ограничения и `executeBookingTransaction` (`OnlineBookingPlugin.ts`). | При отмене записи (`appointmentsMutationRoutes.ts:491`) шлётся только эфемерный WS `HOT_SLOT_FREED` (без `timezone`, без проверки `previousStatus`). При отмене пациентом по ссылке `/api/p/:code` (`publicAppointmentActions.ts:373-457`) Gap-Filler вообще НЕ вызывается! Офферы в мессенджеры НЕ шлются, таблицы `waitlist_slot_offers` / `slot_offer_claims` нет, гонки «кто первый нажал Беру» + мягкого отбоя остальным нет. |
| **3** | **No-Show Killer + 1–5★ Репутационный щит** | `services/communications/appointmentReminders.ts`, `routes/dayConfirmations/dispatchHandler.ts`, `routes/publicAppointmentActions.ts`, `db/patientNoShowRiskQuery.ts`, `services/bots/plugins/ReviewCollectionPlugin.ts`, `services/telegram/TelegramPostOpCarePipeline.ts` | **`[ПОЛУМЕРА / РАЗРЫВ]`** | Реляционный расчёт риска неявки (`patientNoShowRiskQuery.ts`), короткие ссылки `/api/p/:code`, подтверждение текстом «Да/Буду» в `messengerIngestion.ts:503`, базовый планировщик напоминаний по `leadHours`. | Нет риск-адаптивного каскада (High-risk T-48h → T-24h → T-3h эскалация в звонок/SMS). **NPS 1–5★ щита нет вообще:** `ReviewCollectionPlugin.ts:131-153` сразу отдаёт ссылку на Яндекс.Карты всем подряд (включая недовольных!), при `status='completed'` (`appointmentsStatusRoutes.ts:146-231`) сбор отзывов НЕ триггерится вовсе! |
| **4** | **Телефония АТС (`Speech-to-Booking`) + Перехват пропущенных** | `services/telephony/missedCallService.ts`, `routes/telephony/telephonyWebhookEndedService.ts`, `routes/telephony/telephonyTranscriptHandler.ts`, `speech/geminiBatchTranscribe.ts`, `services/speech/groqWhisperProvider.ts`, `speech/gateway/voskClient.ts` | **`[ПОЛУМЕРА / РАЗРЫВ]`** | Отличный race-safe `missedCallService.ts` (`pg_advisory_xact_lock`, 60с дедупликация, не засоряет `patients`); SSRF-защита URL записей; таблица `uis_call_speech_transcripts`; готовый `geminiBatchTranscribe.ts` с диаризацией. | 1) `missedCallService.ts` НЕ отправляет автосообщение в WhatsApp/TG/SMS за 60 сек; 2) `telephonyWebhookEndedService.ts` НЕ запускает фоновую расшифровку `recordingUrl` (ждёт готовый текст от АТС); 3) Нет LLM-классификатора «слитых» звонков (`дорого / подумаю / нет слота / админ не закрыл`), оценки упущенной выручки в копейках, коучинга администратора и автодогона в мессенджер. |
| **5** | **Telegram-пульт владельца и персонала** | `services/telegram/staffCockpit/cockpitService.ts`, `digestBuilders.ts`, `pushDispatcher.ts`, `sanitizers.ts`, `services/daemons/daemonScheduler.ts`, `routes/telegram/*` | **`[КРИТИЧЕСКИЙ БАГ / ПОЛУМЕРА]`** | Одноразовая QR-привязка персонала (`denteTelegramLinkCodes`), шифрование `chatTransportRef`, санитизация `sanitizeStaffPushFor323FZ`, убраны фейки `284 500 ₽` в проде (`isDemoShowcaseMode()`). | 1) **`pushDispatcher.ts:49` шлёт на `chatLink.chatIdLast4` (4 цифры!) — ВСЕ пуши сломаны в бою!** 2) `cockpitService.ts:544` передаёт `doctorUserId: "current"` и НЕ проверяет роль на `cockpit:executive_fin` (дыра RBAC!); 3) `digestBuilders.ts:457,463` использует UTC-сутки и удаляемую колонку `payments.amountRub` (краш после `B3-B`!); 4) Нет планировщика 21:00 / 08:30 по `clinics.timezone`, нет реалтайм-алертов (крупная отмена, возврат, негатив 1–3★), 4 кнопки меню — мёртвые заглушки. |

---

### 1.2. Что уже является `[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО]` (не ломать, расширять!)

Следующие модули прошли инструментальную проверку на `HEAD = 6efc5d7477` — их запрещено переписывать с нуля или клонировать (`*V2`):

1. **`apps/api/src/services/communications/deliveryPolicy.ts:1-352`** — чистые, покрытые тестами функции `minuteOfDayInTimeZone`, `isQuietMinute`, `decideQuietHours` (`defer` для `service`, `suppress` для `marketing`), `decideConsent` (строгое разделение `service` vs `marketing` по ст. 18 ФЗ «О рекламе»), `computeRetryDelaySeconds` с детерминированным FNV-1a jitter.
2. **`apps/api/src/services/communications/optOut.ts:1-116`** — умный детектор `detectOptOutIntent` (фильтр `<= 3` слов защищает от ложной отписки на *«Стоп, а во сколько приём?»*) + `optOutAcknowledgement`.
3. **`apps/api/src/services/messengerIngestion.ts:1-739`** — обработка `messenger_inbound_events`, безопасная привязка по последним 10 цифрам телефона с защитой `ambiguous` (не клеит переписку в чужую карту!), мгновенный отзыв согласий по `СТОП` (`revokeConsentForChannel` + `transactional_reply`), авто-подтверждение записи текстом («Да, буду», L503-569), создание лида вместо загрязнения `patients` для неизвестных номеров.
4. **`apps/api/src/services/communications/dispatch/dispatcherCore.ts:106-675`** — TX-split (сетевой `sendThroughChannel` строго вне PG TX!), `FOR UPDATE SKIP LOCKED`, двойная проверка `MessageTemplateEngine.detectMedicalSecrecyLeaks` на входе и перед отправкой, `dedupeKey` идемпотентность (`onConflictDoNothing`).
5. **`apps/api/src/services/patients/recallCandidates.ts:1-546`** — чистый SQL-движок 7 клинических когорт профосмотров (`surgical_suture_removal` 7д, `pediatric` 3м, `endodontic` 1м, `periodontal` 3м, `implant` 1/3/6/12м, `orthodontic_retention` 1м, `hygiene_therapy` 6м) строго по реляционным полям БД (`diagnosis_mkb10`, `patient_implant_installations`, `doctor_preferences.specialty`), с обходом коллизии подзапросов `${patients}."id"`.
6. **`apps/api/src/db/patientNoShowRiskQuery.ts:1-189`** — 100% реляционный расчёт риска неявки по `appointments.status` с честным порогом `MINIMUM_HISTORY_FOR_RISK = 2` (полное соответствие Мандату 8ap).
7. **`apps/api/src/routes/publicBudgetRoutes.ts:1-588`** — публичная 3-Tier смета с 0 утечек до верификации последних 4 цифр телефона, lockout после N попыток, фиксацией первого просмотра `viewedAt` + `WS TREATMENT_PLAN_VIEWED` и графической подписью Canvas + SHA-256 `documentHash`.
8. **`apps/api/src/services/communications/appointmentActionLinks.ts:1-278`** — короткие 10-символьные коды `/api/p/:code` (экономия SMS-сегментов!) с безопасным алфавитом без похожих глифов и автоочисткой.
9. **`apps/api/src/services/schedule/waitlistMatching.ts:1-433`** — парсинг желаемых дней недели и интервалов (`morning`/`day`/`evening`/`10:00-13:00`) строго в часовом поясе клиники и сортировка с человеческим объяснением `reason`.
10. **`apps/api/src/services/bots/plugins/OnlineBookingPlugin.ts:200-252`** — каноническая бронь через `executeBookingTransaction` с 4D GIST exclusion constraints и пост-коммитным WS-уведомлением.
11. **`apps/api/src/services/telephony/missedCallService.ts:70-453`** — сериализация конкурентных вебхуков АТС через `pg_advisory_xact_lock`, 60с дедупликация, `onConflictDoNothing` по `(organization_id, provider_call_id)`, защита `patients` от мусорных номеров.
12. **`apps/api/src/speech/geminiBatchTranscribe.ts:1-596`** — готовый пайплайн пакетной расшифровки аудио через Gemini с диаризацией спикеров, таймкодами и Zero-Downtime пулом ключей (`keyPool.ts`).
13. **`apps/api/src/services/bots/OmnichannelBotEngine.ts:1-164`** — лёгкий (`< 500 КБ` RAM на бота) мультитенантный роутер ботов с `takeoverChat`/`releaseChat` (перехват диалога живым оператором!).
14. **`apps/api/src/security/medicalSecrecyWarden.ts:1-785`** — аппаратное усечение полей врачебной тайны и строгих диагностических паттернов на HTTP-границе.

---

### 1.3. Критические разрывы, «гнилые зёрна» и боевые баги с координатами `[ФАЙЛ:СТРОКА]` — `✅ REV-BUG-01..12 CLOSED IN R1 (03.12.2026, 180/180 PASS)`

| ID дефекта | Файл и точные строки | Класс дефекта | Доказательство из кода и бизнес-последствие |
|---|---|---|---|
| **REV-BUG-01** | `apps/api/src/services/telegram/staffCockpit/pushDispatcher.ts:47-66` | **P0 Боевой баг (сломана доставка 100% пушей)** | В `sendTelegramTextMessage` передаётся `chatId: chatLink.chatIdLast4 \|\| ""` вместо `decryptTelegramChatId(chatLink.chatTransportRef)`. Любой реальный Telegram-пуш врачу/владельцу падает с `chat not found`. А при отсутствии `botToken` функция врёт `{ delivered: true }` (L63-66). |
| **REV-BUG-02** | `apps/api/src/services/telegram/staffCockpit/digestBuilders.ts:172-173, 457-463, 479` | **P0 Краш после `B3-B` + сдвиг суток по UTC** | 1) Читает `payments.amountRub` вместо `payments.amountKopecks BIGINT` — после дропа `*_rub` в `DDL 0309` (`B3-B`) вечерний отчёт владельца упадёт с SQL-ошибкой; 2) Границы дня строятся через `new Date(\`${targetDate}T00:00:00.000Z\`)` вместо `dayBoundsInTimeZone(targetDate, resolvedZone)` — платежи 00:00–03:00 МСК (и 00:00–10:00 Владивосток) попадают в прошлый день! |
| **REV-BUG-03** | `apps/api/src/services/telegram/staffCockpit/cockpitService.ts:528-636` | **P0 Дыра RBAC + сломанные кнопки** | 1) `cockpit:executive_fin` (L579) не проверяет, что `chatId` принадлежит `owner`/`chief_doctor` — регистратор/ассистент может вытащить финансовый отчёт; 2) `cockpit:doctor_schedule` (L544) передаёт строку `doctorUserId: "current"` вместо UUID врача из `denteTelegramChatLinks.subjectId`; 3) 4 кнопки из `buildStaffRoleMenuKeyboard` (`chair_occupancy`, `hall_patients`, `doctor_digest`, `tomorrow`) не обработаны и отдают заглушку `"Команда ... обработана."`. |
| **REV-BUG-04** | `apps/api/src/services/daemons/abandonedTreatmentHunterDaemon.ts:77-202` | **P1 Гнилое зерно (снести и переписать!)** | 1) Не читает `treatment_plans` вообще — парсит свободный текст `visits.complaint/diagnosis` через `.includes("имплант"\|"пульпит")` (нарушение Мандата 8ap); 2) Хардкод фейковых сумм `55000 / 12000 / 6500 ₽` (L157,175,193); 3) Прямая утечка врачебной тайны в `draftWhatsAppMessage` («установки дентального имплантата», «лечение корневых каналов», L159,177 — нарушение 323-ФЗ ст. 13); 4) N+1 цикл из 400 SQL-запросов внутри одной TX на `.limit(200)` (L87-201); 5) Результат хранится только в RAM `daemonScheduler.cachedRetentionSummaries` и сгорает при рестарте. |
| **REV-BUG-05** | `apps/api/src/services/daemons/daemonScheduler.ts:287-296` + `daemonJobRegistry.ts:164-180` | **P1 Серверное время вместо `clinics.timezone` + RAM-кэш** | Планировщик сравнивает `job.scheduledTime` с локальным временем хоста (`currentNow.getHours()`), игнорируя `clinics.timezone`. В UTC-контейнере задача `22:00` срабатывает в `01:00` ночи по Москве и `08:00` во Владивостоке. Нет джобов `owner_evening_digest`, `owner_morning_forecast`, `plan_hunter_tick`, `nps_dispatch_tick`. |
| **REV-BUG-06** | `apps/api/src/services/communications/dispatch/dispatcherCore.ts:264-270, 345-389` | **P1 Поломка каскада каналов и WABA-шаблонов** | 1) В `sendThroughChannel` (L264) забыли передать `intent: row.intent` → авто-подбор Meta WABA шаблонов в `channelRouter.ts:301` мёртвый код! 2) В каскаде (L345) стоит `outcome.kind !== "suppressed"`, из-за чего статус `not_configured` (например, нет Telegram-бота) **не переходит на WhatsApp/SMS**; 3) Каскад не проверяет согласие `decideConsent` на резервном канале и не проверяет бюджет SMS (`uis_sms_chat_quotas`). |
| **REV-BUG-07** | `apps/api/src/services/communications/channelRouter.ts:97-110, 161-162` | **P1 Утечка multi-tenant секретов в `process.env`** | Telegram-токен, SMS и SMTP читаются только из глобального `process.env`, а не из per-tenant зашифрованного `clinic_encrypted_secrets` (`KeyRing`, `S1-B`) / `denteTelegramBotConfigs`. Также `ChannelSendRequest` не поддерживает `replyMarkup` (inline-кнопки). |
| **REV-BUG-08** | `apps/api/src/routes/publicAppointmentActions.ts:373-457` + `routes/appointments/appointmentsMutationRoutes.ts:491-511` | **P1 Разрыв Gap-Filler при самоотмене** | 1) Отмена приёма пациентом по ссылке `/api/p/:code` **вообще не запускает** `SmartGapFiller`; 2) В `appointmentsMutationRoutes.ts:491` нет проверки `previousStatus !== "cancelled" && previousStatus !== "no_show"` (повторное срабатывание при правке комментария) и не передаётся `timezone: zone` (подставляется хардкод `"Europe/Samara"` в `smartGapFillerService.ts:64`); 3) `smartGapFillerService.ts:224` хардкодит `"В клинике DENTE"`, не исключает отменившего пациента и не рассылает реальные офферы с гонкой «Беру». |
| **REV-BUG-09** | `apps/api/src/services/bots/plugins/ReviewCollectionPlugin.ts:79-153` + `routes/appointments/appointmentsStatusRoutes.ts:146-231` | **P1 Нет 1–5★ щита и нет триггера после приёма** | 1) `appointmentsStatusRoutes.ts` при `status = 'completed'` НЕ ставит отложенный (+2ч) опрос NPS; 2) `ReviewCollectionPlugin` сразу отдаёт ссылку на Яндекс.Карты без предварительной оценки 1–5★ (прямой слив негатива в паблик!); 3) Пустой `catch {}` (L79) и генерация фейковых поисковых URL вместо карточек клиники (L83-91). |
| **REV-BUG-10** | `apps/api/src/services/telephony/missedCallService.ts:289-440` + `routes/telephony/telephonyWebhookEndedService.ts:151-160` | **P1 Нет автоперехвата в мессенджер и авто-STT** | 1) `missedCallService.ts` не отправляет авто-сообщение в WhatsApp/TG/SMS за 60с (критично для `solo_doctor`!); 2) `telephonyWebhookEndedService.ts` не ставит джоб в `system_background_jobs` на скачивание и STT-анализ `recordingUrl` — таблица `uis_call_speech_transcripts` остаётся пустой для всех АТС без встроенной расшифровки (Mango, Zadarma, Asterisk, базовый UIS). |
| **REV-BUG-11** | `apps/api/src/services/telegram/planCloser/planEscalationManager.ts:16-111` + `planCallbackProcessor.ts:241-286` | **P2 Сиротский follow-up + обход Outbox + мок-план в проде** | 1) `findFollowUpCandidates` ниоткуда не вызывается фоново; 2) `sendPlanFollowUpMessage` шлёт напрямую в `sendTelegramTextMessage` в обход `communicationOutbox`, тихих часов, `STOP` opt-out и суточного лимита; 3) В `planCallbackProcessor.ts:241` живёт `getSyntheticFallbackPlan` (`207000 ₽`, `"+7 999 123-45-67"`) вне `isDemoShowcaseMode()`, а деньги считаются через legacy `totalPriceRub` float. |
| **REV-BUG-12** | `apps/api/src/services/communications/dispatchWorker.ts:210-290` | **P2 Невидимый стоп-кран для клиники** | Автоматическая отправка требует env `DENTE_COMMUNICATION_WORKER_ENABLED=1`. Для Desktop `.exe` и облачных клиник нужен per-tenant мастер-тумблер в `clinic_settings_v2` (`autopilot.master_enabled`), а env-флаг оставить только как глобальный аварийный kill-switch (`DENTE_AUTOPILOT_GLOBAL_KILL=1`). |

---

---

## Раздел 2. Охотник за «зависшими» планами лечения (150–400К ₽) и ИИ-дожим

### 2.1. Почему текущая реализация не работает (Вердикт: снос `abandonedTreatmentHunterDaemon.ts` и эволюция `planCloser`)

Как доказано в Разделе 1 (`REV-BUG-04`, `REV-BUG-11`), нынешний `abandonedTreatmentHunterDaemon.ts` — это **Гнилое Зерно**: он не читает `treatment_plans`, применяет запрещённый Мандатом 8ap regex по `visits.complaint`, хардкодит фейковые `55000 / 12000 / 6500 ₽` и сливает врачебную тайну в открытый текст WhatsApp. Параллельно в `services/telegram/planCloser/*` уже написан хороший каркас калькулятора рассрочки и отработки возражений, но он:
- замкнут только на Telegram (игнорирует WhatsApp / MAX / VK / SMS);
- подменяет реальные этапы из `treatment_plan_stages` вымышленными коронками и имплантами (`planMessagePresenter.ts:113-162`, нарушение Мандата 8z);
- хардкодит чужие/демо бренды (`«клиники DENTE»`, `«микроскоп Karl Kaps»`, `«Смирнова Анна Павловна»`, `planMessagePresenter.ts:199,325,367`);
- шлёт сообщения напрямую в обход `communication_outbox`, тихих часов и `PatientContactThrottle`;
- никак не использует самый горячий сигнал в БД — **таблицу `portal_budget_tokens` (`viewed_at`, `signed_at`)** и **токены заморозки цены `treatment_plan_price_freeze_tokens` (`valid_until`)**.

**Архитектурное решение:** физически заменить содержимое `abandonedTreatmentHunterDaemon.ts` на реальный событийно-реляционный **`TreatmentPlanHunterEngine`**, который покрывает **ДВЕ воронки потерь** (не только несогласованные планы, но и «обрывы» между этапами уже начатого лечения!):

1. **Воронка A — Несогласованные планы (`proposal_stalled`):** `treatment_plans.status IN ('Draft', 'Proposed')` без подписи/одобрения (`approved_at IS NULL`), сумма `total_price_kopecks >= minPlanThresholdKopecks` (по умолчанию `1500000` коп. = 15 000 ₽, отдельный VIP-трек `>= 15000000` коп. = 150 000 ₽), нет будущей записи на лечение по этому плану.
2. **Воронка B — Зависшие этапы начатого плана (`stage_gap_stalled`):** `treatment_plans.status IN ('Approved', 'Active')`, один этап завершён (`completion_percentage = 100`), следующий этап в `treatment_plan_stages` имеет `completion_percentage < 100`, прошло `>= 14 дней` с последнего завершённого визита по плану, и у пациента **нет будущей записи** (`appointments.starts_at > now() AND status IN ('planned','confirmed')`). Именно здесь в стоматологии РФ теряется до 40% ортопедии после хирургии/эндодонтии (пациент снял острую боль или приживил имплантат и пропал перед коронкой!).
3. **Воронка C — Проактивная заморозка цены (`price_freeze_expiring`):** `treatment_plan_price_freeze_tokens.status = 'active'` и до `valid_until` осталось `72 часа` или `24 часа`, а план ещё не стартовал. Это **самый конверсионный и наименее навязчивый повод** напомнить о себе (реальная выгода для пациента — зафиксировать цену до индексации прайса!).

---

### 2.2. Конечный автомат (State Machine) умной цепочки дожима

```mermaid
stateDiagram-v2
    [*] --> Enrolled: План Draft/Proposed >= 24ч\nИЛИ смета открыта (viewedAt)\nИЛИ PriceFreeze T-72h
    Enrolled --> Step1_SoftCheck: T+48ч (или T+4ч после viewedAt)\n[Проверка Throttle + QuietHours + Consent]
    Step1_SoftCheck --> Step2_ValueSplit: Нет ответа 72ч (День 5)\n[Поэтапная оплата + 13% вычет + 3-Tier ссылка]
    Step2_ValueSplit --> Step3_PriceFreezeOrFaq: Нет ответа 96ч (День 9)\n[Напоминание о фиксации цен / Снять вопросы]
    Step3_PriceFreezeOrFaq --> Step4_HumanEscalation: Нет ответа 5 дней (День 14)\n[Задача куратору ИЛИ пуш соло-врачу]
    Step4_HumanEscalation --> Completed_NoReply: Закрыто (Cooldown 30 дней)

    Step1_SoftCheck --> AiDialog_Active: Пациент написал вопрос\n(«а сколько первый этап?», «больно?»)
    Step2_ValueSplit --> AiDialog_Active: Пациент ответил в чат
    Step3_PriceFreezeOrFaq --> AiDialog_Active: Пациент ответил в чат

    AiDialog_Active --> HumanTakeover: Сложный вопрос / Запрос звонка /\nТорг / Оператор нажал «Взять чат»
    AiDialog_Active --> Converted_Booked: 1-тап запись (OnlineBookingPlugin)
    Step1_SoftCheck --> Converted_Booked: Подписал смету или записался
    Step2_ValueSplit --> Converted_Booked: Подписал смету или записался
    Step3_PriceFreezeOrFaq --> Converted_Booked: Подписал смету или записался
    HumanTakeover --> Converted_Booked: Записан оператором/врачом

    Enrolled --> Stopped: Записался / Оплатил / Отклонил план / STOP
    Step1_SoftCheck --> Stopped: Записался / Оплатил / Отклонил / STOP
    Step2_ValueSplit --> Stopped: Записался / Оплатил / Отклонил / STOP
    Step3_PriceFreezeOrFaq --> Stopped: Записался / Оплатил / Отклонил / STOP
    AiDialog_Active --> Stopped: STOP opt-out
```

### 2.3. Сценарий касаний (с нулём врачебной тайны в открытом канале!)

Все тексты генерируются из реальных полей клиники (`clinics.name`, `users.fullName`, реальная сумма `total_price_kopecks`, реальный первый этап из `treatment_plan_stages`, реальный `portal_budget_tokens.token` с 2FA по последним 4 цифрам телефона) и проходят `MessageTemplateEngine.detectMedicalSecrecyLeaks` с `strict: true`:

| Шаг | Триггер времени | Условие входа | Содержание сообщения (0 диагнозов, 0 номеров зубов в WA/SMS!) | Действия / Кнопки (TG / VK / MAX / WA Interactive / Web-link) |
|---|---|---|---|---|
| **Шаг 1 (Мягкий заботливый контакт)** | **T+4ч** после первого просмотра `portal_budget_tokens.viewed_at` (горячий триггер!) ИЛИ **T+48ч** после создания плана | Нет будущей записи, план не подписан, не было ручной переписки последние 24ч | *«Здравствуйте, {Имя}! После консультации у доктора {Врач} мы подготовили для вас наглядный расчёт с вариантами поэтапного лечения. Посмотреть по защищённой ссылке: {budgetLink}. Если появились вопросы по срокам или этапам — просто напишите сюда, я помогу разобраться.»* | `[📄 Открыть расчёт]` (URL `PublicBudgetSignPage`) · `[📅 Выбрать время старта]` · `[💬 Есть вопрос]` |
| **Шаг 2 (Снятие финансового барьера)** | **День 5** (через 72ч после Шага 1) | Молчит, не записался, сумма плана `>= 50 000 ₽` | *«{Имя}, добрый день! Хотим подсказать, что всю сумму сразу оплачивать не нужно: можно начать спокойно с первого этапа ({firstStageRub} ₽){installmentClause}{taxRefundClause}. Хотите, подберём удобное окно на первый визит?»* (`installmentClause` добавляется **только если** в настройках клиники включена рассрочка! `taxRefundClause` = реальный 13% от `total_price_kopecks`, не более лимита НК РФ для обычного лечения или без лимита для дорогостоящего Код 2!) | `[💳 Рассчитать по месяцам]` (только если рассрочка вкл.) · `[📅 Записаться на 1-й этап]` · `[📞 Позвонить мне]` |
| **Шаг 3 (Якорь заморозки цены / забота)** | **T-48ч до `price_frozen_until`** ИЛИ **День 10** | Молчит, план всё ещё открыт | Если есть активный `price_freeze_token`: *«{Имя}, напоминаем: фиксация стоимости по вашему расчёту в клинике «{Клиника}» действует до {date}. Если планируете начать в ближайшие недели — нажмите кнопку ниже, чтобы закрепить цену и выбрать удобный день.»* Иначе: мягкий финал *«Если лечение пока неактуально — просто дайте знать, мы не будем вас беспокоить и сохраним расчёт в вашей карте на будущее.»* | `[🔒 Закрепить цену и записаться]` · `[⏳ Вернуться через месяц]` (ставит `snooze_until = now + 30d`!) · `[Неактуально]` (закрывает цепочку вежливо!) |
| **Шаг 4 (Эскалация человеку)** | **День 14** (или немедленно при VIP-плане `>= 250 000 ₽` после Шага 2) | Нет ответа / попросил звонок | **Клиника (`clinic`/`network`):** создаёт приоритетную задачу в `CuratorDashboard` (`crm_leads` + `communication_tasks`) с контекстом («Открывал смету 2 раза, кликнул калькулятор рассрочки, не записался — рекомендуемый повод звонка»).<br>**Соло-врач (`solo_doctor`):** 1 аккуратный пуш в Telegram-кокпит врача: *«План на 215 000 ₽ (Смирнова А.С.): смета открыта вчера, ответов нет. Написать или позвонить?»* с кнопками `[📞 Позвонить]` и `[⏸ Отложить на месяц]`. | Внутренняя карточка CRM / Telegram-кокпит |

### 2.4. ИИ-консультант по живому прайсу и возражениям внутри чата (`PlanNegotiationAiPlugin`)

Сегодня `PriceFaqPlugin.ts` ищет только по жёсткому массиву из 14 подстрок (`"имплант"`, `"коронк"`, ...). Если пациент после дожима отвечает в WhatsApp/TG/MAX живым языком: *«А сколько стоит только чистка и первый зуб? И можно ли прийти в субботу вечером? Я ужасно боюсь уколов»*, текущий бот либо молчит, либо сыпет нерелевантные строки.

**Каноническая архитектура ИИ-ответов (безопасно, без галлюцинаций цен и с 152-ФЗ):**
1. **Детерминированный RAG-контекст (0 выдуманных цен!):** перед вызовом LLM (`clinicalModelRouter.ts` через `AiPrivacyFirewall` волны `B5`) бэкенд в короткой `READ ONLY` транзакции собирает **строго обезличенный** контекст:
   - `activePlan`: список названий этапов и точных сумм в рублях (из `treatment_plan_stages` / `treatment_plan_items_new`, без диагнозов и ФИО);
   - `priceCatalogTop15`: релевантные позиции из `service_catalog_items` (через `pg_trgm` / полнотекстовый поиск, только `is_active = true`, цены строго из `base_price_kopecks`);
   - `clinicCapabilities`: флаги из `clinic_settings_v2` — есть ли рассрочка (какие банки/сроки), седация, микроскоп, детские врачи, парковка, режим работы, адрес (ИИ **запрещено** обещать микроскоп или рассрочку, если у клиники их нет в настройках!);
   - `nextAvailableSlots`: 5 ближайших свободных окон у лечащего врача плана (из `calculateAvailableSlots`, строго в `clinics.timezone`).
2. **Строгий контракт ответа LLM (Structured JSON + Verifier):**
   - `intent`: `"price_question" | "fear_pain" | "installment_question" | "booking_request" | "objection_timing" | "medical_clinical_question" | "complaint_escalation" | "not_interested"`
   - `replyText`: краткий тёплый ответ (до 450 символов, 0 диагнозов, 0 цен которых нет в переданном `priceCatalogTop15` — **программный `PriceHallucinationGuard` сверяет каждое число с `₽` в ответе против переданного списка сумм!**).
   - `suggestedAction`: `"show_slots" | "send_budget_link" | "calc_installment" | "escalate_human" | "snooze_30d" | "stop_sequence"`.
   - **Жёсткое правило эскалации (`medical_clinical_question` / `complaint_escalation` / торг о скидке):** если пациент спрашивает о дозировках лекарств, жалуется на острую боль/отёк, просит индивидуальную скидку или злится — ИИ **немедленно прекращает автоответы**, включает `omnichannelBotEngine.takeoverChat(...)`, создаёт срочную задачу оператору/соло-врачу и отвечает нейтрально: *«Передаю ваш вопрос врачу / администратору — свяжемся с вами в ближайшее время»*.
3. **Уровень автономии ИИ (настройка клиники, по умолчанию безопасно):**
   - **`assist_draft` (Черновик для оператора — по умолчанию для новых клиник):** ИИ генерирует готовый ответ и показывает его жёлтой плашкой «Предложение автопилота» прямо в поле ввода 3-колоночного чата (`CommunicationsActiveChatPane`) — администратор жмёт `Enter` (отправить) или правит 2 слова.
   - **`auto_safe` (Автоответ по прайсу и слотам):** ИИ автоматически отвечает на вопросы о ценах, графике, адресе, этапах, рассрочке и бронирует слоты через `OnlineBookingPlugin`; на сложные медицинские вопросы и торг — мгновенная эскалация человеку.

### 2.5. Защита от назойливости и ложных срабатываний

- **Мгновенный Auto-Stop на любое позитивное событие:** SQL-проверка перед КАЖДЫМ шагом цепочки (не кэш!) отменяет шаг (`status = 'stopped_converted'`), если:
  - появилась любая будущая запись (`appointments.starts_at > now() AND status IN ('planned','confirmed')`);
  - план перешёл в `Completed`, `Cancelled`, `Declined` или по нему прошёл новый платёж;
  - в `communication_events` есть ручное исходящее сообщение от живого сотрудника клиники за последние 24 часа (чтобы бот не перебивал живого куратора, который только что договорился с пациентом!);
  - пациент имеет активный `ChatTakeover` или отозвал согласие (`STOP`).
- **Сезонный мультипликатор (Январь–Март — «Налоговый вычет 13%»):** отдельный опциональный пресет-триггер, который находит пациентов с суммой оплат за прошлый год `>= 30 000 ₽` (строго по `payments.amount_kopecks`), имеющих согласие `marketing = granted`, и мягко напоминает, что в клинике можно забрать готовую справку на возврат 13% НДФЛ и заодно пройти бесплатный профилактический осмотр.

---

## Раздел 3. Smart Waitlist Gap-Filler: автозаполнение «дыр» отмен и атомарная гонка «Беру»

### 3.1. Исправление архитектурного разрыва: Единая дверь освобождения слота (`onAppointmentSlotFreed`)

Сегодня отмена приёма происходит в **трёх разных местах**, и только одно из них (CRM UI) шлёт эфемерный WS `HOT_SLOT_FREED`:
1. `apps/api/src/routes/appointments/appointmentsMutationRoutes.ts:491` (CRM UI / администратор / врач)
2. `apps/api/src/routes/publicAppointmentActions.ts:373` (пациент нажал `cancelLink` `/api/p/:code`)
3. `apps/api/src/services/bots/plugins/ServiceReminderPlugin.ts:315` (пациент нажал `🔄 Перенести приём` в боте TG/WA/MAX/VK)

**Целевой инвариант:** создаётся единый доменный сервис `apps/api/src/services/revenue/gapFiller/onAppointmentSlotFreed.ts`, который вызывается **внутри транзакции отмены** из ВСЕХ 3 точек входа (и при переводе в `no_show` для слота, до конца которого осталось `>= 45 мин`, если клиника включила опцию `fill_same_day_no_show`):
- **Гард 1 (Анти-дубль):** срабатывает **строго при переходе** `previousStatus IN ('planned', 'confirmed')` → `nextStatus IN ('cancelled', 'no_show')`. Повторное редактирование уже отменённой записи игнорируется.
- **Гард 2 (Окно релевантности):** до начала слота должно оставаться **не менее `minLeadMinutes` (по умолчанию 90 мин)** и **не более `maxHorizonDays` (по умолчанию 14 дней)**, длительность слота `>= 30 мин`, и слот не должен быть уже перекрыт другой активной записью (например, если врач сам перенёс сюда другого пациента или снял смену!).
- **Гард 3 (Проверка смены врача):** проверяется, что у врача не стоит блокировка/отгул в `schedule_time_reservations` на этот интервал.
- **Внутри TX:** вставляется запись в `waitlist_slot_offers` (`status = 'pending_match'`, `UNIQUE (organization_id, source_appointment_id)` — полная идемпотентность!).
- **Строго в `onTenantTxCommit`:** ставится задача в `system_background_jobs` (`queue = 'revenue'`, `jobType = 'gap_filler.dispatch_wave'`, `idempotencyKey = 'gap_offer:' + offerId + ':wave:1'`).

---

### 3.2. Многоисточниковый алгоритм скоринга кандидатов (`WaitlistCandidateRanker`)

Мы объединяем здоровое ядро `waitlistMatching.ts` + `recallCandidates.ts` + `treatment_plans` в единый реляционный скоринг (0 regex по заметкам, Мандат 8ap!).

**Источники пула кандидатов (с автоматической дедупликацией по `patient_id` и жёсткими фильтрами исключения):**

1. **Пул 1 — Активный лист ожидания (`appointment_waitlists.status IN ('waiting', 'active')`)**: базовый вес `+100`.
   - Приоритет: `urgent / acute_pain` (`+40`), `high` (`+25`), `treatment_plan` (`+20`), `medium` (`+10`), `low` (`+0`).
   - Тот же врач (`preferred_doctor_id = slot.doctor_user_id`): `+35`. Если указан *другой* конкретный врач — кандидат исключается (нельзя предлагать ортодонта вместо хирурга!).
   - Совпадение дня недели и интервала (`waitlistMatching.ts` в `clinics.timezone`): `+25` за точное попадание; при строгом несовпадении дня — исключается из авто-рассылки.
   - Ожидает дольше: `+min(15, waitingDays)`.
   - Согласие: `scope = 'service'` (пациент сам попросил позвать при освобождении окна!).
2. **Пул 2 — Записанные на более позднюю дату к этому же врачу (`move_earlier`, опция клиники)**: пациенты, записанные к **тому же врачу** через `3–21 день` на аналогичную длительность (включая пациентов с активным `treatment_plan`), у которых в карточке не запрещён перенос пораньше — базовый вес `+70`. *(Огромный скрытый резерв! Если перенести пациента с пятницы на освободившийся вторник, врач заполняет горящую дыру сегодня, а на пятницу за 3 дня легко запишется новый первичный пациент!)*
3. **Пул 3 — Незавершённые этапы утверждённых планов (`treatment_plans.status IN ('Approved', 'Active')` + `doctor_id = slot.doctor_user_id` без будущей записи)**: базовый вес `+60`, бонус `+15` при остатке плана `>= 50 000 ₽`.
4. **Пул 4 — Пора на профосмотр (`recallCandidates.ts`, `band = 'due'`, `attendingDoctorId = slot.doctor_user_id` или универсальный терапевт/гигиенист)**: базовый вес `+40`, **строго только при `consent(marketing) = 'granted'`!** (по ФЗ «О рекламе» ст. 18 ч. 1).

**Жёсткие фильтры отсечения (Exclusion Gates — выполняются ДО ранжирования):**
- `patient_id === cancelledAppointment.patient_id` (не предлагать слот тому, кто его только что отменил!);
- `patients.status === 'archived'` ИЛИ запись в `patient_archive_reasons_and_blacklists` (`is_booking_blocked = true`);
- У пациента уже есть активная запись в радиусе `±24 часа` от слота (кроме Пула 2 `move_earlier`);
- Высокий риск неявки (`patientNoShowRiskQuery`: `noShows >= 2` при `slotStartsAt - now < 6h`) — на горящий слот «через 2 часа» не зовём хронического прогульщика!;
- Нет активного быстрого канала (`telegram` / `whatsapp` / `max` / `vk`, или `sms` при разрешении) ИЛИ отозвано согласие (`STOP`);
- Заблокирован единым `PatientContactThrottle` (уже получал слот-оффер в последние 24 часа или исчерпан суточный лимит);
- Текущее время клиники (`clinics.timezone`) — тихие часы (`21:00–09:00`): если слот завтра в 10:00 отменили в 23:15, волна откладывается (`scheduled_at = 08:30` локального времени, или настраиваемое окно пробуждения) — никогда не будим людей ночью!

---

### 3.3. Волновая рассылка и атомарная гонка «Кто первый нажал Беру» (Race-Safe Micro-Auction)

**Почему именно волны по 3–5 человек, а не залп по 50 пациентам?**
Если разослать 50 людям одно окно на 14:00, то 1 человек получит запись, а 12 человек нажмут «Беру» и получат отказ — это раздражает и убивает доверие к боту!
**Оптимальный алгоритм (Wave Micro-Auction):**
- **Волна 1 (`T+0`):** отправляем оффер **Топ-3 кандидатам** (настраиваемо `waveSize: 1..5`, по умолчанию `3`; если до слота `< 3 часов`, `waveSize = 5`).
- **TTL Волны:** если до слота `> 6 часов` — ждём `30 минут`; если `2–6 часов` — ждём `15 минут`.
- **Волна 2 (`T+TTL`):** если никто из Волны 1 не нажал «Беру» и слот всё ещё `status = 'open'` — переводим неответившие claims Волны 1 в `expired` (редактируем их сообщение в Telegram in-place или при клике покажем «время истекло») и запускаем Волну 2 на следующих 3 кандидатов (максимум 3 волны = до 9–12 человек).
- **Режим «С подтверждением админа» vs «Полный автопилот»:**
  - В режиме `auto` (дефолт для `solo_doctor`, опция для клиник): система шлёт офферы сама мгновенно.
  - В режиме `assist_approval` (дефолт при первом включении для `clinic`): админу прилетает карточка `HOT_SLOT_FREED` (и пуш в Telegram-кокпит) с Топ-3 кандидатами и **1 кнопкой `[Отправить оффер 3 кандидатам]`** (и если админ не среагировал за 10 минут — опциональный автозапуск).

**Интерактивная карточка оффера пациенту (0 PHI, работает везде!):**
- **Telegram / VK / MAX (inline-кнопки):**
  > *«Здравствуйте, Анна! В клинике «Улыбка» освободилось окно к доктору Смирновой Е.А.:*
  > *📅 Завтра, 15 мая в 14:00 (60 мин).*
  > *Хотите занять это время?»*
  > `[✅ Занять 14:00]` (`callback_data: "gap:claim:<claimToken>"`) · `[🕒 Другое время]` (`booking:start`) · `[Не подходит]` (`gap:decline:<claimToken>`)
- **WhatsApp / SMS (короткая защищённая 1-тап веб-ссылка `/api/g/:shortCode`):**
  > *«Здравствуйте, Анна! У доктора Смирновой Е.А. освободилось окно завтра в 14:00. Занять в 1 касание: https://clinic.ru/api/g/Xk9pM2rT»*
  - Открывает сверхлёгкую мобильную HTML-страницу (как `/api/p/:code`, без тяжёлого JS-бандла!) с одной Primary-кнопкой **`[Занять 15 мая в 14:00]`** (POST-запрос, не GET — защита от предзагрузчиков ссылок мессенджеров WhatsApp/Telegram Link Preview, которые иначе «кликнули» бы GET-ссылку и случайно забронировали слот!).

> **КРИТИЧЕСКАЯ ИНЖЕНЕРНАЯ ЛОВУШКА (Link Preview Bot Trap):** мессенджеры (WhatsApp, Telegram, VK, iMessage) при получении URL делают автоматический `GET`-запрос для генерации превью! Поэтому `GET /api/g/:shortCode` **ТОЛЬКО рендерит страницу подтверждения** (и проверяет, свободен ли ещё слот!), а фактический захват слота выполняется **исключительно по `POST /api/g/:shortCode/claim`** с CSRF-nonce! (Кстати, в текущем `publicAppointmentActions.ts:470` используется `GET /api/p/:code` — в волне `R3` обязательно перевести мутирующие действия `/api/p/:code` на двухшаговый `GET` → `POST` для защиты от ложных отмен превью-ботами!).

**Атомарный алгоритм захвата слота (PostgreSQL 18 ACID — 0 гонок, 0 двойных броней):**

```mermaid
sequenceDiagram
    autonumber
    actor P1 as Пациент A (клик в 12:01:00.120)
    actor P2 as Пациент B (клик в 12:01:00.135)
    participant API as GapFillerClaimService
    participant PG as PostgreSQL 18 (FORCE RLS)
    participant Q as communication_outbox
    participant WS as CRM + Telegram Кокпит

    par Конкурентные нажатия «Занять 14:00»
        P1->>API: claim(claimToken_A)
    and
        P2->>API: claim(claimToken_B)
    end

    API->>PG: BEGIN (withTenantWriteCtx)
    API->>PG: SELECT pg_advisory_xact_lock(hashtext('gap_offer:' || offer_id))
    Note over PG: Пациент B ждёт освобождения lock (~12 мс)

    API->>PG: UPDATE waitlist_slot_offers SET status='claiming'<br/>WHERE id=$offerId AND status='open' AND expires_at > now()<br/>RETURNING *
    PG-->>API: 1 row (Пациент A ПОБЕДИЛ!)
    API->>PG: executeBookingTransaction(tx, {doctor, slot, patientA, status:'confirmed'})
    Note over PG: 4D GIST Constraints проверяют Кресло + Врач + Пациент!
    alt Слот ещё физически свободен
        PG-->>API: appointment_id = UUID_NEW
        API->>PG: UPDATE waitlist_slot_offers SET status='claimed', winner_claim_id=claimA, booked_appointment_id=UUID_NEW
        API->>PG: UPDATE waitlist_slot_offer_claims SET status='won' (A) & status='lost_race' (B, C)
        API->>PG: UPDATE appointment_waitlists SET status='fulfilled' (если Пул 1)
        API->>PG: INSERT revenue_attribution_events (kind='waitlist_gap_filled', appointment_id=UUID_NEW)
        API->>PG: COMMIT
        API->>P1: «✅ Вы записаны на 15 мая в 14:00!»
        API->>WS: WS HOT_SLOT_FILLED + пуш врачу/админу в Telegram
        API->>Q: Enqueue мягкий отбой проигравшим (B, C) + 2 ближайших окна!
    else Администратор успел вручную занять окно 3 секунды назад
        API->>PG: UPDATE waitlist_slot_offers SET status='filled_externally'
        API->>PG: COMMIT
        API->>P1: «Окно только что заняли — вот 3 ближайших свободных времени»
    end

    Note over PG: Теперь входит транзакция Пациента B
    API->>PG: UPDATE waitlist_slot_offers ... WHERE status='open'
    PG-->>API: 0 rows (уже status='claimed'!)
    API->>PG: ROLLBACK / COMMIT (read-only)
    API->>P2: «Это время только что заняли 😔 Но у доктора есть ещё окна: [16:30] [Завтра 11:00]»
```

**Автоматический «Мягкий отбой + Перехват на соседний слот» для проигравших (B и C):**
- Как только Пациент A забирает слот `14:00`:
  - В Telegram: исходное сообщение у B и C **редактируется in-place** (`editMessageText` — без лишнего пуш-звонка и спама!), заменяя кнопку «Занять 14:00» на *«Окно на 14:00 уже заняли. Чтобы вы не ждали зря, вот ближайшие свободные слоты у доктора: `[16:30 сегодня]` `[11:00 завтра]`»*.
  - В WhatsApp / MAX / VK (где нет редактирования): если пациент НЕ кликал по ссылке — **не шлём ему второе бесполезное сообщение** «извините, уже занято» (чтобы не злить спамом!); а если он открыл ссылку `/api/g/:code` или нажал «Беру» — он мгновенно видит мягкий экран «Окно 14:00 уже заняли, но у доктора Смирновой есть свободное время завтра в 11:00 и 15:30» с кнопкой 1-тап записи!
  - Если у B и C была запись в `appointment_waitlists`, она **остаётся `active`**, и их `priority_boost` растёт на `+5` для следующего освободившегося слота!

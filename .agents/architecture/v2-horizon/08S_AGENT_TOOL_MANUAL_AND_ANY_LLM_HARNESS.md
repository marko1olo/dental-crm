# Том 08S (Руководство Агента) — Провайдер-независимый харнесс для любой нейронки и инструкция по каждому инструменту («Что, когда и как применять»)

> **Срез `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `Audit59-RO A59-21/22/27/30` + `B609` хвост):**
> - **🔴 Открыто:** **`A59-21` [Major]** `domainToolGuards.ts:207-224` (explicit-deny bypass `directPnl=true` > `granularPnl=false` + `"director"`); **`A59-22` [Major]** `HARD_LOCK_MULTIPLEXER_ACTIONS` пробелы (`open_shift`, `status === "deceased"`, `receive_batch`, `log_autoclave_batch`, `create_warranty_passport`, `create_implant_passport`); **`A59-27` [Minor]** мёртвый `selectRelevantDentalTools` (`dentalTools/index.ts:128-262`, нет мета-тулов), дубль `case "launchApp"`, бренды `убистез|ультракаин`, мёртвый `buildLegacyFullStaticPrefix` (`systemPromptBuilder.ts:518`); **`A59-30` [UX]** `AiActionUndoBar.tsx:78-88` (`9 vs 17` доменов); **`clinicDomainAdminTools.ts:440-482`** (`B609` попутно: не обновляет `effectiveFrom` при смене `commissionPercent`).
>
> **Статус:** Канонический продуктовый и архитектурный контракт (`2026-12-22`; **сверено с `HEAD = 7d9972d529` (`2026-12-31`, `DocsSync-Wave43` — полный `Audit09-Full-RO` `93.1 KB`)** — предыдущие срезы `067ac347f5`, `c15675ac3b`, `addd782fdb`). Дополняет [`08S`](./08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md), [`08S-OSS`](./08S_OPENSOURCE_BENCHMARK_AND_PORT_SPEC.md), [`08S-SYNC`](./08S_CROSS_DEVICE_SYNC_AND_3ENV_RUNTIME.md) и [`.agents/rules/ai_assistant.md`](../../rules/ai_assistant.md).
> - **Срез `Audit09-Full-RO` (`2026-12-31`, **`B435`/`B436`/`B437` в работе, НЕ `DONE`**):**
>   * **`crm_call_batch` отсутствует в `FROZEN_CORE_WEB_NAMES`** (`frozenCoreContract.ts:29-54`), хотя `turnPreparation.ts:161` велит его вызывать, а `toolClassificationAndReporting.ts:52` числит в `PURE_READ_TOOLS` (`1.19`);
>   * **`untrustedDataGuard.ts:96-98` vs `observationMaskingAndCompactor.ts:254,337`** — 0% совпадений nonce-маркера `<<<UNTRUSTED_DATA_${nonce}:...>>>` при Tier-1 сжатии (`1.8`);
>   * **`agentToolsAndActionRoutes.ts:140,407`** — `ensureValidUuid` генерирует новый UUID (обход taint), а `{ ok: false }` отдаёт `200 OK` (`1.9`);
>   * **`agentChatRoutes.ts:211-214,690-830`** — `isDesktopAttested` fail-open и IDOR без `isForeignUserSession`/`deletedAt IS NULL`/`copilotMessages.organizationId` (`1.4`/`1.7`);
>   * **`sessionInit.ts:185,285`** — выбрасывает `splitPrompt.staticPrefix` (мёртвая сборка ~300L), хардкодит `"ru-RU"` (`1.20`); **`toolClassificationAndReporting.ts:405`** regex `429|402|...` без `\b` (`1.19`); **`CopilotSettingsModelRouting.tsx`** — сирота (`0` прод-импортов, `3.1`); **`actionConfirmStoreSync.ts:4,54,89,109`** — `missing/extracted → 'planned'`, `implant` ложно совпадает с `'plan'` (`2.7`); **`processExecutionTools.ts:68-73`** (`shell: true`, `1.5`).
> - **Актуальный статус монолитов и UI-шины (`HEAD = 067ac347f5`, `2026-12-30`):**
>   * **`apps/api/src/ai/harness/sessionLifecycle.ts`** (`2280L` в `HEAD`; `2402L` / `cog 319` по замеру `Scout-Wave14`) — **в работе `/decomposer` в WT (`B151`)**;
>   * **✅ `8e9f696c15` (`Batch148`, `cog 308→19`, `9/9 mut`, `37/37 ×2`):** **`copilotUiActionExecutor.ts`** разбит `1061L → 195L` фасад + `5` ацикличных модулей в `apps/web/src/components/copilot/uiActionExecutor/` (`crmCallDomainHandlers`, `directToolHandlers`, `navigationExecutor`, `sharedHelpers`, `surfaceOpeners`);
>   * **Часть 20 (`Timeless Runtime`):** промпты (`systemPromptBuilder`, `compactStaticPrefix`, `frozenCoreContract`) чисты (`0` моделей/счётчиков); открытый долг в `HEAD` (часть в WT): `telemetryTypes.ts:147,159`, `copilotCatalogData.ts:316-332`, `CopilotSettingsModelRouting.tsx:55,359-362`, `SmartMicrophoneButton.tsx:70`, `modelAdapters.ts:1002-1006`, `packages/shared/src/settings/domains/aiVoice.ts:53-54,73,166-167`, `electron/src/stt/sttCatalog.cjs` vs `modelManifestTypes.ts`.
>   * **Кнопки/токены Copilot:** `ff527443ee` (`B139`) перевёл `CopilotVisitClinicalDigest`, `CopilotSettingsTrustTab`, `CopilotMessageFeed`, `CopilotVoiceDock` на `--primary-fg`/`--on-teal`; `598a3b7a06` (`B137`) обновил `CopilotClinicalProtocolCard`, `agentVoiceFallbackParser`, `ResultClinicalAndReActSection`.
> - **`9` действий переноса данных (`settings_ops.migration_*`, вне Frozen Core `24/25/38`, актуальные `domainCatalog.ts:2406-2534` в `HEAD = c15675ac3b`):**
>   1. `migration_discover_sources` (`desktop_native` only, `:2406`) — `POST /api/migration/discover`;
>   2. `migration_probe_readonly` (0 сырых строк, `:2420`) — `GET /api/migration/bundles/{bundleId}`;
>   3. `migration_prepare_bundle_plan` (`taintLocked`, Zero-PII, `:2434`) — `POST /api/migration/bundles/{bundleId}/probe`;
>   4. `migration_apply_clarification` (`taintLocked`, `:2448`) — `POST /api/migration/bundles/{bundleId}/clarify`;
>   5. `migration_dry_run_reconcile` (Акт сверки в `*Kopecks`, `:2463`) — `POST /api/migration/bundles/{bundleId}/execute`;
>   6. **`migration_get_reconciliation`** (read-only Акт сверки без нового прогона, `:2479-2484`) — `GET /api/migration/bundles/{bundleId}/reconciliation`;
>   7. `migration_commit_bundle` (`HARD_LOCK`+`TAINT_LOCK`+RBAC+`Idempotency-Key`+`dryRunBalanced`/`reconciliationWarnings`, `:2495`) — `POST /api/migration/bundles/{bundleId}/execute`;
>   8. `migration_delta_cutover` (`HARD_LOCK`+`TAINT_LOCK`+watermark, `:2509`) — `POST /api/migration/bundles/{bundleId}/execute`;
>   9. **`migration_list_watermarks`** (`:2523`) — `/api/migration/watermarks`.
> - **Шина и изоляция (проверено в `HEAD = c15675ac3b`):** `workspace:navigate` (`copilotUiActionExecutor.ts:236,241,263,268`) + `desktop:new-appointment`/`media-synced`/`fcm-wake-up` подключены через `apps/web/src/appModules/clinicEventBusBridge.ts` (`App.tsx:46`); `treatment-plan:apply-dsd` переведён в fail-closed по `organizationId` (эмиттеры `ClinicalPhotoProtocolModal.tsx:167`, `DsdAestheticStudioModal.tsx:490` + приёмник `useStudioPlanLifecycle.ts:79,715`).
> **Главная мысль Создателя:** модель может быть **любой** — где сегодня дешевле или бесплатно токены (`DeepSeek`, `Qwen`, `GLM`, `Kimi`, `Groq free`, `OpenRouter free/cheap`, `Gemini`, `YandexGPT`, `GigaChat`, локальный `Ollama`/`vLLM`/`SGLang`). Агент обязан **не сжигать полмиллиона токенов на описания инструментов**, **не путаться в вызовах** даже на бюджетной модели и реально **управлять всей CRM как килл-фича, которой нет на рынке**.

---

## 1. Доктрина «Любая нейронка — единый мощный харнесс» (Zero Vendor Lock-In)

Харнесс DENTE **не строится вокруг фич одного вендора**. Вся надёжность живёт в серверном харнессе (`Fastify + PG18`), а модель — сменный «двигатель» за единым OpenAI-совместимым интерфейсом Relay / BYOK / Local.

### 1.1. Трёхуровневое согласование возможностей (Capability Negotiation)

| Уровень | Когда применяется | Что включено | Безопасность / стоимость |
|---|---|---|---|
| **Уровень 0 — Консервативный минимум (по умолчанию для ЛЮБОЙ незнакомой или бесплатной модели!)** | Новый OpenRouter `:free`, Groq free, self-hosted `Ollama`/`vLLM`/`SGLang`, кастомный прокси без паспорта в `MODEL_CAPABILITIES` | `prefixCacheMode: "none"`, `supportsStrictTools: false`, `reasoningField: null`, `supportsStreamIncludeUsage: false`, `maxTools: 12–14`, **100% проверка Zod `.strict()` + `jsonrepair` + `didYouMean` на сервере** | Никогда не падает `HTTP 400` из-за чужих флагов; **`rfCompliant: false` fail-closed** для `rf_only` (кроме явно подтверждённого локального сервера в сети клиники!) |
| **Уровень 1 — Подтверждённый паспорт модели (`MODEL_CAPABILITIES`)** | `deepseek-flash` / `deepseek-v4-pro`, `gemini-4-*`, `qwen3.5/3.6`, `glm-5`, `kimi-k2`, `yandexgpt`, `gigachat` | Автоматически активируются только подтверждённые оптимизации: `reasoning_content` round-trip/strip (DeepSeek), `strict: true` для Frozen Core (DeepSeek/OpenAI), `stream_options.include_usage`, точный учёт `cacheRead`/`cacheWrite`/`reasoning` | Снижение цены на `8×–50×` без единого `if (model === ...)` в бизнес-логике инструментов |
| **Уровень 2 — Бесшовная деградация (`429` / `5xx` / пустой кошелёк)** | Кончился лимит бесплатного ключа, сбой провайдера, нет интернета | 1) Ротация на следующую модель **того же 152-ФЗ класса** (`rf_only` → только РФ/локальная!). 2) При отказе всех LLM — **`Tier 0` (детерминированные команды `< 2 мс`, `0 ₽`)** + локальный STT. Приём врача **никогда не блокируется (`8e`)** | Метка `cache_reset: true` пишется в телеметрию, если ротация сменила модель посреди хода |

### 1.2. Почему не сжигаются полмиллиона токенов даже **без кэширования** (на бесплатном / дешёвом API)

| Режим | Холодный префикс + схемы (1 вызов) | 4-шаговая агентная задача (вход) | Что меняется |
|---|---|---|---|
| **Старая схема (`72` тула + `9.7k` `staticPrefix`)** | `~23 600–26 600` ток. | **`~105 000–130 000` ток.** *(на `10` шагах → `> 300k–500k` ток.!)* | Огромные простыни схем пересылаются на каждом шаге |
| **Harness v2 (без кэша, любой `:free` API)** | **`~4 500–5 500` ток.** | **`~20 000–25 000` ток.** (**5× меньше** даже при `0%` кэш-хите!) | `12–14` Frozen Core инструментов + сжатая карта `18` доменов + `Observation Masking` |
| **Harness v2 (с авто-кэшем DeepSeek / Gemini 4 / Qwen)** | Miss `~5 200`, Hit `~0.05×–0.02×` | Оплаченный эквивалент **`~7 000` miss-токенов** (**15×–25× дешевле**) | Побайтово замороженные `tools[]` и `staticPrefix`; схемы редких инструментов грузятся в `role: "tool"` |

*(Важно: коридор **`4 200..5 800` ток.** подобран одновременно выше порога `4 096` implicit-кэша у Gemini 4 и достаточно компактным для бесплатных/лимитированных моделей на 8K–32K контекста и быстрых `1.5 с` ответов!)*

### 1.3. Железный стандарт описания каждого инструмента (против путаницы у моделей `8B–32B` и дешёвых API)

Каждое описание инструмента (в `Frozen Core` и в ответе `crm_discover`) пишется **без маркетинговой воды и без дублирования** строго по 5-пунктовой формуле:

1. **`ЧТО:`** 1 глагол + результат (`Ищет пациента по ФИО, телефону или номеру карты`).
2. **`КОГДА:`** точный триггер врача/админа (`Когда нужно получить patientId перед чтением карты, записью или оплатой`).
3. **`НЕ КОГДА:`** граница с похожим тулом — **главная защита от путаницы** (`Не используй, если patientId уже есть в Live Context — сразу бери get_patient_emr_and_odontogram`).
4. **`КАК:`** формат критичных аргументов (`toothNumber`: FDI `11–48` или молочные `51–85`, пакетно массивом `targetTeeth[]`; суммы строго `*Kopecks` целыми или из прайса, **никогда не придумывай цену**).
5. **`ПРИМЕР:`** 1 короткий валидный JSON (`{"query":"Иванов"}`), **без** 10 примеров (экономия токенов).

> **Закон `Zero Guessing`:** модель не обязана помнить 1 598 API-маршрутов наизусть. Если задача не покрыта 14 инструментами ядра, модель **обязана** вызвать `crm_discover({ domain, query })`, получить до 6 точных сигнатур (с `whenToUse`, `argsHint`, `exampleArgs`, `permission`, `hardLock`) и только затем вызвать `crm_call`.

---

## 2. Матрица решений: куда отправлять запрос за 1 секунду

```text
Запрос врача / администратора
 │
 ├─ Уже есть ID пациента / зуба / визита в Live Context? ──► НЕ зови patient_search, бери get_patient_emr_and_odontogram
 ├─ Поиск пациента по ФИО / телефону / дате рождения? ─────► patient_search
 ├─ Свободные окна / расписание дня? ──────────────────────► get_schedule_overview
 ├─ Цены, коды и названия услуг клиники? ──────────────────► search_clinic_services_and_prices (НИКОГДА не выдумывай цену!)
 ├─ Обновить 1 или 10 зубов? ──────────────────────────────► update_tooth_status (ОДНИМ батчем targetTeeth[]!)
 ├─ Записать дневник приёма (жалобы / статус / МКБ / план)? ► generate_clinical_protocol_entry
 ├─ Просто открыть экран / вкладку / карточку / модалку? ──► navigate_crm_ui
 ├─ Многошаговая задача (>= 3 шагов)? ─────────────────────► manage_task_plan (держи план, не теряй шаги!)
 ├─ Спецпротокол (КЛКТ, эндо, импланты, 152-ФЗ, ЗП)? ──────► read_skill (подгружай лениво, НЕ в системный промпт!)
 ├─ Внешний MCP-сервер клиники (1С, почта, база знаний)? ──► mcp_gateway (catalog → search → inspect → call)
 ├─ Файлы / логи / программы / Атол / Штрих-М на ПК? ──────► desktop_ops (ТОЛЬКО desktop_native; на web/mob → честный отказ!)
 ├─ Камера фотопротокола / быстрый офлайн-снимок с рук? ───► mobile_ops (ТОЛЬКО android_capacitor!)
 └─ Любое другое действие CRM (касса, возвраты, ЗТЛ, склад,
    документы, печать, СМС, лиды, КТ-inbox, ЗП, настройки) ► crm_discover → crm_call
```

---

## 3. Полное руководство по 14 инструментам Frozen Core («Что, когда и как применять»)

### 3.1. `crm_discover` *(все среды, `readOnly`)*
- **Что:** BM25-поиск по **18 доменам CRM** (возвращает до 6 компактных карточек действий: `domain`, `action`, `whenToUse`, `argsHint`, `exampleArgs`, `permission`, `hardLock`).
- **Когда:** когда задачи нет среди остальных 13 инструментов ядра (возврат оплаты, наряд в ЗТЛ, закрытие смены, списание по техкарте, журнал автоклава, справка НДФЛ, настройка прайса, рассылка, зарплата, привязка ничейного КТ, конверсия лида).
- **Не когда:** не зови для поиска пациента, расписания, прайса или обновления зубов — эти тулы уже в ядре.
- **Как:** передай 2–4 смысловых слова на русском и по возможности `domain` (`{"domain":"cashbox","query":"возврат на карту"}`). В `solo_doctor` автоматически скрыты `leads` и `staff_payroll`, без права `analytics.pnl` — не возвращаются P&L-действия.
- **Частая ошибка:** просить «все тулы сразу» — бессмысленно и сжигает токены; ищи только нужное действие текущего шага.

### 3.2. `crm_call` *(все среды, `classifyCall` по `domain.action`)*
- **Что:** единая защищённая дверь выполнения любого действия из `crm_discover` (`Zod .strict()` + RBAC + `HARD_LOCK` + `TAINT_LOCK` + PG18 транзакция + `AiActionUndoLedger` + живой `uiSyncActions`).
- **Когда:** после того как получил точные `domain`, `action` и `args` (через `crm_discover` либо из предыдущего ответа ошибки с `actionSignature`).
- **Не когда:** не угадывай несуществующие `action` — при ошибке не перебирай наугад, а прочитай `actionSignature` или позови `crm_discover`.
- **Как:** `{"domain":"cashbox","action":"refund_payment","args":{"paymentId":"...","amountKopecks":150000,"reason":"Отказ пациента"}}`. Для мутаций харнесс сам подставляет детерминированный `Idempotency-Key` от `(runId, toolCallId)`.
- **Важно:** деструктивные `domain.action` (`pay`, `refund`, `close_shift`, `merge_duplicates`, `issue_document`, `writeoff_bom_batch`, `update_service_price` и т.д.) **всегда** возвращают карточку подтверждения врачу даже при `trustLevel: "autonomous"`. Повтор одной и той же успешной мутации в том же ходе блокируется (`DUPLICATE_MUTATION_BLOCKED`).

### 3.3. `patient_search` *(все среды, `readOnly`)*
- **Что:** поиск пациентов клиники по ФИО, части телефона, email или номеру карты (возвращает компактный список с `id`, ФИО, ДР, телефоном, флагом долга).
- **Когда:** врач назвал пациента голосом/текстом, а `patientId` отсутствует в Live Context.
- **Не когда:** не зови, если `activePatientId` уже открыт на экране и врач говорит «этому пациенту / у него / запиши ему».
- **Как:** `{"query":"Петров Иван"}` или `{"query":"9991234567"}`. Если нашлось **>= 2** однофамильцев — **не угадывай** первого: спроси врача дату рождения или последние 4 цифры телефона!
- **Частая ошибка:** выдумывать UUID пациента (`"patient-1"`, `"00000000-..."`) — строгий запрет.

### 3.4. `get_patient_emr_and_odontogram` *(все среды, `readOnly`)*
- **Что:** загрузка краткой карты пациента: изменённые зубы (интактные не раздувают контекст!), активные планы, сумма долга в `*Kopecks`, последние визиты, список снимков и тихая строка `⚠️` аллергий/стоп-факторов.
- **Когда:** перед любым клиническим действием, составлением сметы, ответом «что у пациента сейчас» или планированием визита.
- **Не когда:** не вызывай повторно в том же ходе, если не было мутации этого пациента (экономит токены и не запускает doom-loop!).
- **Как:** `{"patientId":"<uuid>"}`. **Безопасность:** аллергии и стоп-факторы из ответа **нельзя терять, обрезать или игнорировать**.

### 3.5. `update_tooth_status` *(все среды, `write` / `hard_lock` при удалении/очистке)*
- **Что:** пакетное обновление зубной формулы (статус, поверхности `MODBL`, диагноз МКБ-10, заметка, поддержка молочных зубов `51–85` и нотаций FDI/Universal/Palmer).
- **Когда:** врач диктует находки осмотра («36 глубокий кариес MOD, 46 пломба, 18 отсутствует» или «верхняя челюсть норма»).
- **Не когда:** не зови по одному зубу 10 раз подряд — всегда группируй в **один батч** `targetTeeth[]` (в 10× меньше токенов и 1 транзакция PG18!). Не ставь клинический диагноз «от ИИ» — фиксируй только сказанное врачом наблюдение (`check:med-device-redlines`).
- **Как:** `{"patientId":"<uuid>","targetTeeth":[36,37],"status":"caries","surfaces":["M","O"],"icd10":"K02.1"}`.

### 3.6. `generate_clinical_protocol_entry` *(все среды, `write`)*
- **Что:** создаёт или обновляет структурированный черновик дневника визита (`Жалобы`, `Объективный статус`, `МКБ-10`, `Проведённое лечение`, `Рекомендации`), сохраняя автономию врача (`8e`).
- **Когда:** врач надиктовал ход приёма или попросил «заполни дневник».
- **Не когда:** не подменяй подпись врача — финальная подпись подписанного документа требует отдельного подтверждения (`crm_call` `emk.sign`). Не добавляй в текст приказы `043/у`, `804н`, `257/у` или фарм-калькуляторы доз!
- **Как:** `{"patientId":"<uuid>","visitId":"<uuid?>","complaints":"...","objectiveStatus":"...","treatmentDone":"..."}`.

### 3.7. `get_schedule_overview` *(все среды, `readOnly`)*
- **Что:** расписание клиники на дату/диапазон в `clinicTimezone` (слоты, статусы приёмов, занятые кресла и свободные окна).
- **Когда:** «кто сегодня записан», «найди свободное окно на завтра после 15:00», «когда свободен Иванов».
- **Не когда:** не используй UTC `.toISOString().slice(0,10)` и не выдумывай дату — бери «сегодня» строго из Safety Block в `clinicTimezone`. Для **создания/переноса/отмены** записи вызови `crm_discover({domain:"schedule"})` → `crm_call`.
- **Как:** `{"date":"2026-12-23","doctorId":"<uuid?>"}`. В `solo_doctor` чужие кресла и ассистент автоматически скрыты.

### 3.8. `search_clinic_services_and_prices` *(все среды, `readOnly`)*
- **Что:** поиск по живому прейскуранту клиники (код, название, категория, цена строго в `*Kopecks`).
- **Когда:** **всегда перед** составлением плана лечения, сметы, черновика счёта или ответом пациенту «сколько стоит».
- **Не когда:** не придумывай «примерную рыночную цену» из головы! Если услуги нет в прайсе — честно скажи врачу и предложи создать через `settings_ops.upsert_service`.
- **Как:** `{"query":"световая пломба"}` или `{"query":"удаление восьмёрки"}`.

### 3.9. `navigate_crm_ui` *(все среды, `ui_navigation`)*
- **Что:** мгновенно открывает экран, вкладку, карточку пациента, студию КЛКТ/ОПТГ, кассу, расписание или стенограф в интерфейсе без перезагрузки.
- **Когда:** «открой кассу», «перейди в карточку Петрова», «покажи расписание на завтра», «открой КТ-просмотрщик».
- **Не когда:** не используй для изменения данных в БД и не дублируй навигацию, если врач просил только текстовую справку.
- **Как:** `{"surface":"patient_card","patientId":"<uuid>","subTab":"odontogram"}`.

### 3.10. `manage_task_plan` *(все среды, `state_local_and_synced`)*
- **Что:** короткий чек-лист шагов текущей многошаговой задачи (`create`, `update`, `done`), который синхронизируется между устройствами и защищает внимание от *Lost in the Middle*.
- **Когда:** задача требует `>= 3` шагов (например: «найди Петрова → обнови формулу → собери план на 3 тарифа → создай черновик счёта → запиши на повторный приём»).
- **Не когда:** не зови на простой вопрос из 1 шага («сколько стоит гигиена?» — лишний шаг и токены!).
- **Как:** `{"action":"create","steps":["Найти пациента","Обновить 36 зуб","Создать черновик счёта"]}`.

### 3.11. `read_skill` *(все среды, `readOnly`, **lazy**)*
- **Что:** ленивая подгрузка узкого клинического или технического регламента (`radiology_vision`, `endodontics`, `implantology`, `surgery`, `orthodontics`, `prosthetics`, `periodontics`, `pediatric`, `medlegal_152fz`, `billing_ident`) в `role: "tool"`.
- **Когда:** реально прикреплён снимок/КТ, идёт сложный разбор расчёта ЗП IDENT или спора 152-ФЗ — нужно не пропустить нюансы.
- **Не когда:** не подгружай все навыки подряд на старте диалога! Именно вынос этих простыней из `staticPrefix` экономит `~3 000–4 000` токенов на каждом ходе.
- **Как:** `{"slug":"radiology_vision"}`.

### 3.12. `mcp_gateway` *(все среды, `lazy` внешние MCP)*
- **Что:** единая дверь к подключённым внешним MCP-серверам клиники (`catalog | search | inspect | call | list_resources | read_resource | get_prompt`) поверх `clinic_mcp_servers`.
- **Когда:** нужно обратиться к внешней системе (1С, корпоративная база знаний, почтовый сервер, внешний справочник, локальный мост оборудования).
- **Не когда:** не ищи внутренние разделы CRM через `mcp_gateway` — для них есть `crm_discover` / `crm_call`.
- **Как:** сначала `{"action":"catalog"}` или `{"action":"search","query":"..."}` → `inspect` → `call`.
- **Безопасность (fail-closed):** любой внешний инструмент без явного `annotations.readOnlyHint: true` требует подтверждения врача. Любой ответ `mcp_gateway` автоматически ставит **`tainted_labels` в PG18** (персистентно, переживает рестарт и переход с ПК на телефон!), блокируя последующие опасные мутации от Indirect Prompt Injection!

### 3.13. `desktop_ops` *(только `desktop_native` Electron)*
- **Что:** единая дверь локальных возможностей компьютера клиники (`fs_search | fs_read | fs_write | fs_patch | shell | task | schedule | launch_app | capture_screen | clipboard | local_mcp_list | local_mcp_call`).
- **Когда:** нужно найти DICOM на диске `D:\CBCT`, прочитать лог клиники, запустить Romexis/EzDent/Sidexis/Exocad, проверить Атол/Штрих-М/2D-сканер.
- **Не когда:** в `web_browser` и `android_capacitor` этого инструмента нет в `tools[]` — при попытке вызова вернётся `DESKTOP_DENIED` (`retryable: false`). Модель **не должна** повторять вызов, а обязана честно предложить: *«Это действие выполняется только на рабочем компьютере клиники»*.
- **Как:** все записи, патчи и `shell` подчиняются `trustLevel`, `sandboxMode` (`read_only | clinic_dropzone_write | full_workstation`) и `HARD_LOCK` подтверждению.

### 3.14. `mobile_ops` *(только `android_capacitor` APK / планшет)*
- **Что:** мобильные функции у кресла (`camera_capture_photo`, `voice_trigger`, `biometric_confirm`, `offline_queue_status`).
- **Когда:** врач с планшета/смартфона просит сделать фотопротокол или проверить очередь офлайн-синхронизации.
- **Не когда:** на `web_browser` и `desktop_native` недоступен.

### 3.15. *(Фаза P3, опционально)* `crm_batch_exec` *(read-only QuickJS-WASM)*
- **Что:** короткий read-only сценарий агрегации (`<= 16 МБ RAM`, `<= 500 мс`, `0` сети/ФС, выход `<= 800` ток.) для сложных выборок вроде «кто из октября не долечился и должен больше 5 000 ₽».
- **Не когда:** **никогда** для мутаций денег, планов или карты — все записи идут только через `crm_call`.

---

## 4. Справочник различий для 18 доменов CRM (чтобы модель НИКОГДА не путала домены!)

| Спорная пара | Домен A (`domain`) | Домен B (`domain`) | Жёсткое правило выбора |
|---|---|---|---|
| Счёт vs оплата | `billing` (черновики счетов, позиции, скидки до 100%, долги) | `cashbox` (смены, приём оплаты/сплит, возвраты `"refunded"`, расходы, семейный депозит) | «Сделай счёт / примени скидку» → `billing`; «Прими 5 000 налом / сделай возврат / закрой смену» → `cashbox` |
| Пациент vs лид | `patients` (карта, семья, дубли, лист ожидания, recall) | `leads` (входящие заявки, воронка куратора — **скрыто в `solo_doctor`!**) | Уже лечился / есть карта → `patients`; новая заявка с сайта/рекламы → `leads` |
| Дневник vs план | `emk` (дневник визита, жалобы, статус, подпись, выписка) | `plans` (планы лечения, этапы, 3 тарифа, клинические комплексы) | Что сделали на приёме → `emk`; что предлагаем сделать и за сколько → `plans` |
| Склад vs стерилизация vs ЗТЛ | `inventory` (остатки с Soft Negative Stock, приход, списание по техкарте) | `sanpin` (пакетные журналы автоклава, очистка, отходы Б) / `lab` (наряды в зуботехнику) | Расходники/пломбы → `inventory`; цикл автоклава → `sanpin`; коронка/протез от техника → `lab` |
| Документ vs печать | `documents` (создание/выдача договоров, актов, согласий, налоговых справок, гарантий) | `navigate_crm_ui` / `issue_document` | Нужно сформировать документ в БД → `documents`; просто показать экран/форму врачу → `navigate_crm_ui` |
| Снимок vs привязка | `imaging` (список RVG/ОПТГ/КЛКТ, привязка ничейного снимка из inbox) | `read_skill("radiology_vision")` | Получить список/привязать файл → `imaging`; прочитать правила описания снимка → `read_skill` |
| Сотрудники vs настройки | `staff_payroll` (графики, кресла, ЗП IDENT, перенос долга — **скрыто в `solo_doctor`!**) | `settings_ops` (прайс `*Kopecks`, возможности клиники, навыки/правила/хуки/MCP, бэкапы) | Люди и зарплаты → `staff_payroll`; режим клиники, прайс и ИИ-конфиг → `settings_ops` |
| Сообщения vs аналитика | `comms` (SMS/WA/TG/MAX, проверка согласий, рассылки) | `analytics` (выручка, загрузка, неявки, маркетинг ROMI, **P&L строго `analytics.pnl`**) | Отправить пациенту → `comms`; посчитать цифры по клинике → `analytics` |

---

## 5. Что нейронка получает в ответ на СВОЙ косяк («отлуп» и восстановление за 1 шаг)

| Код ошибки в `role: "tool"` | `retryable` | Что делать модели |
|---|---|---|
| `MALFORMED_TOOL_ARGUMENTS` | `true` *(макс. 2)* | `jsonrepair` не помог или оборвано денежное число `*Kopecks`. Передай валидный JSON-объект по указанному `retryHint`. |
| `UNKNOWN_TOOL` | `true` | Такого инструмента нет. Выбери из `didYouMean[]` или позови `crm_discover(domain, query)`. |
| `INVALID_TOOL_ARGS` | `true` | В ответе до 5 точных полей `{ field, expected, received, allowedValues? }` + 1-строчная `actionSignature` для `crm_call`. Исправь **только** эти поля и повтори. |
| `TRUNCATED_TOOL_CALL` | `true` | `finish_reason: "length"` обрезал JSON. Разбей операцию на меньший батч (например, по 5 зубов/позиций). |
| `DOOM_LOOP_BROKEN` | **`false`** | Обнаружен цикл `A→A→A` или `A→B→A→B`. Остановись, объясни врачу, чего не хватило, и предложи вариант. |
| `DUPLICATE_MUTATION_BLOCKED` | **`false`** | Такая же мутация уже выполнилась успешно в этом ходе. Не повторяй — перейди к следующему шагу. |
| `FORBIDDEN_ROLE` / `SOLO_MODE_HIDDEN` | **`false`** | У этой роли или режима клиники нет доступа. Честно сообщи без попыток обхода. |
| `DESKTOP_DENIED` | **`false`** | Доступно только на ПК клиники (Electron). Предложи открыть задачу на ПК. |
| `TAINT_LOCKED` | **`false`** | В диалоге есть недоверенные внешние данные (`mcp_gateway` / письмо). Подтверди действие вручную у врача. |
| `CONFIRMATION_REQUIRED` | — *(ждёт врача)* | Не вызывай повторно! Коротко сформулируй врачу, что именно будет сделано (сумма, пациент, действие), и жди нажатия кнопки подтверждения. |

---

## 6. Почему этот агент — реальная килл-фича на рынке стоматологических CRM РФ

| Критерий | Обычные стом-CRM (и «чат-боты сбоку») | DENTE Agent Harness v2 |
|---|---|---|
| **Видит экран врача** | Нет — врач копипастит ФИО и номера зубов в чат | **Да** — полный Live Context (`patientId`, `visitId`, активный зуб, изменённая формула, смета, расписание, режим клиники) |
| **Реально делает действия** | Только текстовые советы | **Да** — 18 доменов / 110+ маршрутов CRM + навигация + мгновенный sync UI + SHA-256 откат (`AiActionUndoBar`) |
| **Цена / зависимость от провайдера** | Привязан к 1 дорогому вендору или `$0.30–1.00` за задачу | **Любой API / `:free` / DeepSeek / Qwen / Gemini / РФ / локальный Ollama** (`~20–25k` ток. без кэша, **`~90–160 ₽/мес/клиника`** на `deepseek-flash`!) |
| **Защита от галлюцинаций и тупых ошибок** | Падает на битом JSON или молча делает `{}` | `jsonrepair` + отказ чинить обрезанные деньги + Zod `.strict()` + `didYouMean` + `Doom-Loop v2` + `Observation Masking` |
| **Синхронизация устройств** | Чат привязан к одной вкладке браузера | **`Browser ⇄ Mobile APK ⇄ Desktop Electron`**: единый `copilot_event_log`, `afterSeq`, черновики, глобальный **«Стоп»**, `tainted_labels` в PG18 |
| **Работа с ПК и оборудованием** | Нет | В Electron — файлы `D:\CBCT`, логи, внешнее ПО (Romexis/EzDent/Exocad), локальные MCP (Атол/Штрих-М/TWAIN) с изоляцией от браузера |
| **152-ФЗ и автономность врача (`8e`)** | Либо запрещает всё, либо льёт ПДн в облако | Жёсткий `rf_only` lock, `solo_doctor` без лишнего шума, `Tier 0` без сети/квоты, 0 блокировок приёма |

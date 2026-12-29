# Архив 1:1 — `08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md`

> Парный архив к [`08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md`](../08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md). Перенесено без потерь (`missingNonEmptyLines = 0`). В рутинной работе НЕ читать.

---

## 📦 Архивный блок (Batch 3, `2026-12-29`) — перенос 1:1 из `.agents/architecture/v2-horizon/08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md`

<!-- archived-range: L13-L58 -->
## 1. Фактический замер текущего кода (`ДО`, 2026-12-22)

Все числа ниже получены прямым прогоном по текущему репозиторию (`@dental/shared` + `dentalToolsRegistry` + `buildSplitAgentSystemPrompt` + `apps/api/openapi.generated.json` + `routeRegistrar.ts`):

| Параметр | Факт сейчас (`HEAD 6463ca3dfe` + реплей `Neon-12`) | Файл-источник |
|---|---|---|
| Зарегистрировано роутов API | **`286` вызовов `register*`, `1 389` путей, `1 598` OpenAPI-операций** | `apps/api/src/serverModules/routeRegistrar.ts`, `apps/api/openapi.generated.json` (2.69 МБ) |
| Зарегистрировано AI-инструментов | **`72` инструмента** (`web/android`: ~60, `desktop_native`: 72; в т.ч. 9 новых `manage_*` мультиплексоров `Neon-12`) | `apps/api/src/ai/dentalTools/index.ts:80-135` |
| `systemPromptBuilder.staticPrefix` | **`21 304` симв. (~`9 683` ток.)** — одинаково на всех платформах | `apps/api/src/ai/harness/systemPromptBuilder.ts:288-344` |
| `systemPromptBuilder.dynamicContext` (пустой пациент) | Web: `1 941c` (~`878` ток.) \| Desktop: `3 728c` (~`1 577` ток.) \| Android: `2 062c` (~`922` ток.) | `systemPromptBuilder.ts:181-442` |
| JSON-схемы `tools[]` (сумма всех активных) | Web/Android: **`~13 052` ток.** \| Desktop: **`~15 307` ток.** | `dentalToolsRegistry` (замер `JSON.stringify(t.definition)`) |
| Топ-10 самых тяжёлых схем сейчас | `manage_inventory_and_lab` (**664**), `manage_clinical_specialties` (**602**), `manage_treatment_plans` (**580**), `configure_clinic_setup` (**534**), `manage_patient` (**514**), `manage_documents_and_consents` (**501**), `manage_task_plan` (**492**), `manage_billing_and_cashbox` (**456**), `register_or_test_mcp_server` (**444**), `upsert_agent_skill` (**418**) | runtime-замер `2026-12-22` |
| Холодный вход 1 хода (без пациента и истории!) | Web: **`~23 613` ток.** \| Desktop: **`~26 567` ток.** | сумма `staticPrefix + dynEmpty + tools[]` |
| С учётом ЭМК + формулы + расписания + 4 шагов ReAct | **`~105 000 – 130 000` входных токенов на одну многошаговую задачу** | с учётом поломки KV-кэша (см. дефект `H-01`) |
| Уже существующая инфраструктура (ЗДОРОВОЕ ЗЕРНО — переиспользовать!) | `agent_skills`, `agent_rules`, `clinic_agent_hooks`, `clinic_mcp_servers` (`toolMode: "lazy"` по умолчанию!), `agent_scheduled_tasks`, `copilot_sessions`, `copilot_messages`, `copilot_pending_actions`, `copilot_hitl_cards`, `ai_action_undo_ledger`, `ai_usage_ledger`, `sync_tombstones`, `sync_device_watermarks`, `sync_change_log`, `sync_entity_vectors`, `sealedGatewayTransport.ts`, `aiPrivacyFirewall.ts`, `zone1PromptInjector.ts`, `c1c4Tools.ts` (`search_mcp_tools`/`inspect_mcp_tool`/`call_mcp_tool`) | `apps/api/src/db/schema/{copilot,c1c4AiConfigurator,aiOps,sync,v2v5ClinicalAiBrain}.ts`, `apps/api/src/ai/c1c4/*` |

*(Метод оценки токенов: кириллица `1.9` симв./ток., ASCII/JSON `3.7` симв./ток. — реалистичный BPE-коэффициент для DeepSeek/Qwen/Gemini; в рантайме заменяется фактическим `usage.prompt_tokens` и `prompt_tokens_details.cached_tokens` от провайдера.)*

---

## 2. Пять вскрытых корневых дефектов текущего харнесса (`[ФАЙЛ:СТРОКА]`)

1. **`H-01` [P0 — сжигает 20×–50× бюджета] `selectRelevantDentalTools` уничтожает KV-кэш префикса:**
   - В `apps/api/src/ai/dentalTools/index.ts:279-376` набор `tools[]` каждый ход пересобирается по хрупким русским регуляркам.
   - В `apps/api/src/ai/harness/sessionLifecycle.ts:477-479` на втором шаге ReAct (`includeAllOnMultiStep: iteration > 1`) массив `tools[]` внезапно раздувается до всех 72 инструментов.
   - **Физика:** у DeepSeek, Gemini 4, Qwen3, GLM-5, Kimi и Claude `tools[]` сериализуется в **самом начале префикса (до `system` и `messages`)**. Смена хотя бы 1 байта в `tools[]` гарантирует **0% Cache Hit** на переходе `iteration 1 → 2` и при любой смене темы! На `deepseek-flash` это превращает `$0.003` в `$0.15` (**50× переплата** на каждом шаге).
2. **`H-02` [P1] Раннее принудительное сжатие на 15 сообщениях + раздутый `staticPrefix`:**
   - `packages/shared/src/ai/compactor/compactorTypesAndEntities.ts:140` задаёт `DEFAULT_COMPACTION_THRESHOLD = 15`. В `apps/api/src/ai/session/copilotMessageDb.ts:101-110` после 15 сообщений старая история перетирается сводкой прямо в БД — ломаются точные детали и сбрасывается префикс-кэш.
   - `systemPromptBuilder.ts:288-344` всегда шлёт `~9 683` ток., включая полный `MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE` (даже когда снимка нет!) и дублированный текстовый каталог всех тулов, который уже передан в JSON-схемах.
3. **`H-03` [P0 Security] Дыра двуфазного подтверждения и RAM-only taint:**
   - `apps/api/src/ai/harness/toolDispatcher.ts:60-87` (`HARD_LOCK_TOOLS`) и `apps/api/src/ai/c1c4/untrustedDataGuard.ts:14-29` (`TAINT_LOCKED_MUTATION_TOOLS`) **не содержат** 9 новых мультиплексоров `manage_*` из `Neon-12` (нужна проверка строго по паре `domain.action`, иначе «перезаписать/вернуть/удалить» может обойти замок!).
   - `sessionTaintMap` (`untrustedDataGuard.ts:9-12`) живёт только в оперативной памяти процесса — при рестарте или открытии того же чата с телефона taint-метка теряется.
4. **`H-04` [P1 — экономика Relay] `apps/cloud-relay` слеп к DeepSeek / OpenRouter и кэш-хитам:**
   - `apps/cloud-relay/src/services/rfPolicyRouter.ts:13-20, 102-115`: нет провайдеров `"deepseek"`, `"openrouter"`, `"qwen"`, `"glm"`, `"kimi"` и хостов `api.deepseek.com`, `openrouter.ai`.
   - `ZeroPhiBillingRecord` (`rfPolicyRouter.ts:69-80`) не хранит `cachedPromptTokens` и `reasoningTokens` → клиника и квота списываются по полной цене Miss вместо Hit (ошибка учёта до **50×**).
   - `apps/api/src/ai/router/routerTypes.ts:6-20`: дефолт зашит на `gemini-3.6-flash` / `agentrouter.org`, нет матрицы возможностей моделей (`prefixCacheMode`, `reasoningField`, `strictSchemaSupport`, `recommendedMaxTools`).
5. **`H-05` [P1 — синхронизация между устройствами] Неполная кросс-девайсная модель сессий:**
   - `apps/api/src/db/schema/copilot.ts:17-75`: в `copilot_messages` **нет прямого `organization_id`** (RLS зависит от JOIN); в `copilot_sessions` нет `title`, `pinned`, `archived_at`, `deleted_at`, `last_seq`, `hlc_ts`, `run_status`, `active_run_id`, `trust_level`, `interaction_mode`, `pending_draft_json`, `active_tooth`, `active_visit_id`, `tainted_labels`.
   - Нет append-only журнала событий (`copilot_event_log`) с монотонным `seq` и `device_id` для живого WS-стрима на несколько устройств, возобновления после обрыва и глобальной кнопки **«Стоп»**.
   - `apps/web/src/store/copilotStore.ts:130-160` пишет настройки и память fire-and-forget (`void saveRemoteSettings(...)`) мимо `dente_clinic_outbox_v1` — при обрыве Wi-Fi правка теряется.
   - `apps/web/src/store/copilotSessionApi.ts:20-25` генерирует `crypto.randomUUID()` (UUIDv4) вместо монотонного `generateUuidV7()`.

*(Дополнительно в коде найдено дублирование зон ответственности между `configuratorToolsRegistry` и `manage_clinic_settings_and_catalog` / `manage_staff_and_analytics` из `Neon-12` — см. §4.3 по слиянию в единый SSOT.)*

---


<!-- archived-range: L385-L400 -->
### 12.1. Живой статус закрытых и активных фаз (`08S` + `CRITIQUE.md`)

| Узел | Статус на `2026-12-22 22:25` | Доказательство |
|---|---|---|
| **`H-01` (stop-bleeding)** | ✅ **Закрыто (`Neon-12`)** | `includeAllOnMultiStep: iteration > 1` удалён; `frozenRunTools` в `sessionLifecycle.ts` гарантирует `capturedTools[0] === capturedTools[1]` (`kvPrefixByteLock` в `neon12FullCrmAgentCoverage6G`: `9/9 PASS`). |
| **`H-03` (action-level `HARD_LOCK` + `TAINT_LOCK`)** | ✅ **Закрыто (`Neon-12` + L1)** | Все **9/9** `manage_*` внесены в `HARD_LOCK_MULTIPLEXER_ACTIONS` (`toolDispatcher.ts`, вкл. `manage_staff_and_analytics.send_staff_chat_message`) и `TAINT_LOCKED_MULTIPLEXER_ACTIONS` (`untrustedDataGuard.ts`), fail-closed для неизвестных `action`; закрыта дыра `userRole`/`clinicMode` в `agentToolsAndActionRoutes.ts` и `copilotActionManager.ts`. Покрытие `routeRegistrar.ts`: **110/144 CRM + 4 табу + 30 infra/public = 0 сирот**. |
| **`H-04` (`cloud-relay` DeepSeek / OpenRouter / кэш-учёт)** | ✅ **Закрыто (L1)** | `rfPolicyRouter.ts` + `aiGateway.ts`: `deepseek`, `openrouter`, `case "openrouter"` `/api/v1/`, `isReadinessOk` для DeepSeek/OpenRouter, `finalUsage: ExtractedUsageMetrics` на SSE, `cachedPromptTokens`, `reasoningTokens`, `isDeepSeekOffPeakUtc`. `sealedAiGatewayW04`: **5/5 PASS**, `cloud-relay tsc`: **0 ошибок**. *(Ложная тревога `Neon-15` снята: `releaseReservation` в `aiGateway.ts:1608` уже внутри `finally`.)* |
| **Ядро отказоустойчивости (`harness/resilience/**`)** | ✅ **Готово к коммиту (`Neon-13`)** | 6 модулей + 3 теста: **`37/37 PASS`**, `tsc`: `0` ошибок, `check:backend-rot`: `0/4086`, `copy-slop`: `0/0`, `quality-ratchet`: `0` нарушений. |
| **Кросс-девайс Sync + `ModelCapabilities` (`harnessSync/**`)** | ✅ **Готово к коммиту (`Neon-16`)** | [`08S-SYNC`](./08S_CROSS_DEVICE_SYNC_AND_3ENV_RUNTIME.md) (SQL-черновик `0353`, 32 KB потолок, партиции, HLC LWW, `tainted_labels` union) + `packages/shared/src/ai/harnessSync/**`: **`12/12 PASS`**, `shared tsc`: `0` ошибок, универсальный профиль любой дешёвой/бесплатной/self-hosted модели (`rf_only` fail-closed). |
| **OSS GitHub Benchmark (11 эталонов)** | ✅ **Готово к коммиту (`Neon-15`)** | [`08S-OSS`](./08S_OPENSOURCE_BENCHMARK_AND_PORT_SPEC.md) (`copy-slop 0/0`, `check:encoding PASS`): `jsonrepair` (ISC, P0/P1) + `quickjs-emscripten-core` sync (MIT, P3), §6 Zero-Lock-In Tiering, 11 реальных багов §4 (в т.ч. `aiUndoLedgerService.ts`, исправленный L1!). |
| **Руководство по каждому тулу и любой нейронке** | ✅ **Готово к коммиту (L1)** | [`08S-MANUAL`](./08S_AGENT_TOOL_MANUAL_AND_ANY_LLM_HARNESS.md) (`copy-slop 0/0`): провайдер-независимая доктрина (`Zero Guessing`), 5-пунктовый формат описаний для моделей `8B–32B`/free-tier, руководство по всем 14 тулам и матрица различий 18 доменов. |
| **Каталог 18 доменов + BM25 (`harness/discovery/**`)** | 🟡 **Добивает (`Neon-14`)** | Чинит 3 `as Record` в `frozenCoreContract.ts:77,90,501` и прогоняет 25+ RU eval-запросов + бюджет токенов `4 200..5 800`. |
| **Побочный блокер `aiPrivacyFirewall.ts:313`** | ✅ **Исправлено (L1)** | `BoundedTtlMap<string, true>({ maxEntries: 64, touchOnGet: false })`, `check:backend-rot`: `0/4086`. |
| **Побочный блокер `aiUndoLedgerService.ts:638-672`** | ✅ **Исправлено (L1)** | `parseKopecksBigIntOrThrow` вместо тихого `0n` + fail-closed `UndoStateDiverged` на `patient_invoices` update; `api tsc`: `0` ошибок в файле. |
| **Побочный блокер `cbctFovTaxonomy.ts:83`** | 🟡 **В работе (`Neon-1` R4)** | Дублирующийся экспорт `cbctArchFitStatusSchema` ронял `neon10AgentContextUiSyncAndVoice6G.test.tsx`. |


<!-- archived-range: L472-L479 -->
### 12.3. Сводка подключённых задач из `CRITIQUE.md` (`D-01..D-20`)

- **Уже поправлено в L1 (на верификации / готово к коммиту):** `D-02` + `D-03` (`budgetSigningService.ts`, `treatmentPlanDropoutService.ts` → SSOT `resolvePlanNetKopecks` + отказ при ошибке БД), `D-07` partial (`publicRouteIndex.ts` → `expiresAt` проверяется всегда по умолчанию; пеппер-миграция остаётся в очереди), `D-10` (`cryptoHelper.ts` → отклонение токенов без конечного `exp`, `14/14 PASS`), `D-11` (`tbankEacqAdapter.ts` → найден и исправлен дополнительный TS2367 баг `"paid"/"authorized"/"partially_refunded"` → `"succeeded"/"waiting_for_capture"/"partial_refunded"`!), `D-12` (`telegramDbSync.ts` → `throw error`, `6/6 PASS`).
- **Брошено в работу субагенту `Neon-17` (прямо сейчас):** `D-04` (`useRegister.ts`: `seedDemoData=false` по умолчанию + честный баннер офлайн-кабинета вместо фантомного success-тоста), `D-05` (`SterilizationBatchCycleModal.tsx`: запрет фабриковать `"ПРОЙДЕН"`/`completed` и мешать демо-записи в печать без API), `D-19` (`useDoctorShiftCloseModalLogic.ts`: расчёт выплаты в копейках end-to-end вместо `Math.round` рублей), `D-20` (`chairCostMarginCalculator.ts`: копейки до финальной маржи), `D-18` a11y (`MobileInventoryItemCard.tsx`: клавиатурная доступность `role="button"`/`tabIndex`/`onKeyDown`), + точное read-only досье с планом резки для **`D-01`** (`cashboxPaymentRoutes.ts` и приоритетные финансовые маршруты из 373 `allowClinicTokenWithoutStaff: true`) и **`D-13`** (`DENTAL_STATE_PERSISTENCE` в 23 прод-файлах).
- **Остаётся в очереди (крупные архитектурные/repo-волны):** `D-06` (4 PG-кластера в git ~3 939 файлов, `.git = 5.27 GB`, без LFS — нужна координация с расхождением `origin/main`!), `D-07` (pepper/HMAC ротация `publicRouteIndex`), `D-08`/`D-09` (`domainStoresBridge.ts` + `appLogic` god-bag), `D-14` (`154` прямых `location.hash =`), `D-15` (`68` `fallback={null}`, `2 891` `style={{`), `D-16` (зачистка мёртвых `optional_header` на мутациях), `D-17` (read-only сверка `pg_policies` vs `0000_baseline`/`0349`), `D-18` (`deploy/docker-compose.prod.yml:104-107`, `LeadFormModal.tsx`, `demo` предикат-дубль, `sessionRoutes.ts:113-126` demo-токены).

---



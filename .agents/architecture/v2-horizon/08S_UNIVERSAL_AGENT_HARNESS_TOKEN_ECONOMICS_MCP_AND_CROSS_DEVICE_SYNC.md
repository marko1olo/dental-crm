# Том 08S — Универсальный Agent Harness v2: экономика токенов (DeepSeek / мульти-LLM Relay), модульный MCP, 3 среды и кросс-девайсная синхронизация

> **Синхронизация `2026-12-28` (`HEAD = 4504d5c379`, `DDL 0364 APPLIED`):** закрыт **`TimelessModelManifest-And-PromptCleanup`** (`modelManifestV2.ts` расширен опциональными `pricingKopecksPer1M?`, `decisionModels?`, `modelProviders?`; зачищены `STOMCHAT`, `brand: '"Straumann"'`, разговорное извинение в `REACTION_TO_CRITIQUE_DIRECTIVE` и устаревшие захардкоженные счётчики доменов/тулов в комментариях `bm25ToolDiscovery`/`crmCoreMetaTools`/`domainCatalog`/`databaseToolsRegistry`/`frozenCoreContract`). Исторический текст ниже (`2026-12-22`) сверять с [`AI_ASSISTANT_RULES.md`](../../AI_ASSISTANT_RULES.md) и [`08S_LLM`](./08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md).
> **Статус:** Архитектурный SSOT-чертёж (`2026-12-22`), дополняет [`08J`](./08J_AI_EVAL_FLYWHEEL_VOICE_CLINICAL_BENCHMARK_AND_ZERO_HALLUCINATION_ARCHITECTURE.md), [`08R`](./08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md), [`08O`](./08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md), [`.agents/rules/ai_assistant.md`](../../rules/ai_assistant.md) и [`.agents/AI_ASSISTANT_RULES.md`](../../AI_ASSISTANT_RULES.md).
> **Назначение:** Перевести ИИ-ассистента DENTE CRM из состояния «72 схемы с ломающимся KV-кэшем и частичной синхронизацией» в **единый провайдер-независимый агентный харнесс**, который:
> 1. Управляет **всеми 18 доменами CRM (`1 598` OpenAPI-операций / `286` регистраций роутов)** без раздувания контекста и потери внимания.
> 2. Работает прежде всего через **мультипровайдерный Sealed AI Gateway Relay** (`DeepSeek V4.1-Flash / V4-Pro`, `Qwen3.5/3.6`, `GLM-5`, `Kimi K2/K3`, `Gemini 4 Hydrogen/Neon`, `YandexGPT/GigaChat` для `rf_only`, локальный STT) — **без зависимости от проприетарных флагов одного вендора**.
> 3. Имеет **единое ядро с 3 профилями возможностей** (`web_browser`, `desktop_native`, `android_capacitor`).
> 4. Синхронизирует **диалоги, черновики, планы, память, подтверждения, откаты и статус выполнения** между браузером, мобильным приложением и Desktop EXE вплоть до остановки запущенного хода с другого устройства.

---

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

## 3. Актуальные исследования и open-source решения (`2025–2026`, провайдер-независимо)

| Подход / источник | Суть (доказанный факт) | Что берём в DENTE (и почему) | Что НЕ берём (и почему) |
|---|---|---|---|
| **DeepSeek Disk Prefix Caching** (`api-docs.deepseek.com`, дек. 2026) | Автоматический кэш префикса с 0-го токена (без платы за хранение). `deepseek-flash` (V4.1-Flash): Miss `$0.15/$0.30`, **Hit `$0.003/$0.006` (-98%!)**, Out `$0.60/$1.20`; `deepseek-v4-pro`: Miss `$0.66/$1.32`, **Hit `$0.022/$0.044` (-96.7%!)**, Out `$1.98/$3.96`. Контекст `1M`, бета `strict: true` для JSON Schema | **Закон №1: замороженный `tools[]` + неизменный `staticPrefix`**. `reasoning_content` сохраняем в ходу, но аккуратно чистим между пользовательскими сообщениями по спеке DeepSeek | Не хардкодим один DeepSeek — делаем через общий Relay-интерфейс |
| **Gemini 4 Implicit Caching** (Google AI Studio, дек. 2026) | Префикс `>= 4 096` ток. автоматически даёт **-95%** (`0.05×` входа, `$0` хранения; с 12.01.2027 запись `1.25×`). `Hydrogen` `$1.50` (**`$0.075`** hit), `Neon` `$3.00` (**`$0.15`** hit), `Carbon` `$4.00` (**`$0.20`** hit) | Держим `staticPrefix + frozen tools[]` около **`~5 000–5 400` ток.** — идеально попадает и выше порога Gemini 4 (`4 096`), и дёшево на cache-miss у DeepSeek! | Не строим бизнес-логику на проприетарном `cachedContents` TTL (не нужен ни DeepSeek, ни Qwen) |
| **Anthropic Tool Search / Deferred Loading + PTC** (`anthropic.com` / `claude.com`) | Отложенная загрузка схем экономит **>85%** токенов на тул-каталогах; PTC-выполнение цепочек в песочнице снижает расход на **24–37%** и убирает лишние RTT | Берём **саму идею** через провайдер-независимые мета-инструменты `crm_discover` + `crm_call` + `read_skill` + существующие `search_mcp_tools`/`inspect_mcp_tool`/`call_mcp_tool` | Не завязываемся на нативный флаг `defer_loading: true` провайдера (у DeepSeek/Qwen/GLM в OpenAI-compat его нет!) |
| **Cloudflare Code Mode (`@cloudflare/codemode`)** (`github.com/cloudflare/mcp`) | Вся поверхность API (`~2 500` эндпоинтов = `1.17M` ток. в лоб) сводится к `search()` + `execute()` → **~1 000 ток. (-99.9%)** | **Фаза 2 (`crm_batch_exec`):** для сложных аналитических/пакетных запросов чтения (напр. «кто из октября не долечился и должен») — короткий декларативный план или безопасный **QuickJS-WASM** без сети/ФС с allowlist только `crm.read.*` | Не даём произвольный JS-доступ к мутациям денег/БД (теряется гранулярный `HARD_LOCK` и аудит по каждому действию) |
| **RAG-MCP** (`arXiv:2505.03275`), **«How Many Tools Should an LLM Agent See?»** (`arXiv:2605.24660`), **MDPI RPS** (06.2026) | Плоский каталог убивает точность выбора (`13.62% → 43.13%` при RAG-отборе). Семантические коллизии растут после **30–50** тулов | Горячее ядро **`<= 12–14` однозначных инструментов** + лексический/BM25+теги поиск в `crm_discover` (RU+EN синонимы без векторов на старте, при росте — pgvector/trigram) | Не ставим тяжёлую отдельную vector-БД под 4 ГБ ОЗУ — хватает in-memory BM25 по ~180–250 описаниям действий (`< 1 МБ` RAM, `< 1 мс`!) |
| **JetBrains Research «The Complexity Trap»** (NeurIPS DL4C, `JetBrains-Research/the-complexity-trap`) | Простая **Observation Masking** (замена старых громоздких выводов тулов на короткие маркеры с сохранением мыслей и команд) **вдвое режет цену** и НЕ хуже дорогой LLM-суммаризации (иногда даже лучше, т.к. не теряет стоп-сигналы!) | Внедряем **гибрид**: последние 4 хода держим целиком, старые тяжёлые `role:"tool"` JSON-выводы маскируем детерминированно (`[masked: patient_search n=12 ids=...]`); LLM-сводка включается **только** на 75–85% лимита окна! | Выключаем принудительную перезапись истории в БД на 15 сообщениях (`DEFAULT_COMPACTION_THRESHOLD = 15`) |
| **Open-source харнесс-паттерны 2026** (`OpenCode`, `Goose`, `Cline/Roo`, `Bifrost` `maximhq/bifrost`, `mcp-toolsearch-proxy`, `lazy-mcp`) | Модель-агностичный серверный харнесс (`OpenCode` план/выполнение), `Goose` модульные MCP-расширения, `Bifrost` единый OpenAI-compat LLM+MCP gateway с отказоустойчивостью, `lazy-mcp` иерархический каталог категорий, `SKILL.md` progressive disclosure | Строим собственный тонкий TS-харнесс поверх **уже готовых** `agentRouterCore`, `sealedGatewayTransport`, `c1c4`, `copilotSessionDb`, `dente_clinic_outbox_v1` (иерархия категорий = наши 18 доменов!) | Не тащим внешний Go/Python-сервер `Bifrost`/LangGraph в Electron/клинику 4 ГБ ОЗУ — всё работает в существующих Node/Fastify + Relay |

---

## 4. Целевая архитектура DENTE Universal Agent Harness v2

### 4.1. Принцип «Замороженный Префикс + Ленивые Домены» (100% KV-Cache Friendly)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ TOKEN 0..~5 200  [🔒 ПОБАЙТОВО НЕИЗМЕННО ДЛЯ КЛИНИКИ + RUNTIME_MODE]    │
│  1. Frozen Core tools[] (14 инструментов, ~2 500–2 700 ток.)            │
│     • Никогда НЕ меняется между iteration 1→8 и между темами диалога!   │
│     • НИКАКИХ regex-пересборок tools[] на каждый запрос!                │
│  2. Static System Prefix (~2 500–2 700 ток.)                            │
│     • Роль, EBM-стиль без воды, 8x/8zg клинический язык, 152-ФЗ правила │
│     • Компактная Карта 18 Доменов CRM (~450 ток., 1 строка на домен)    │
│     • Правила вызова crm_discover / crm_call / read_skill / mcp_*       │
│     • Профиль среды (web | desktop | android — 3 отдельные кэш-линии)   │
└─────────────────────────────────────────────────────────────────────────┘
        │  DeepSeek Hit: 98% off | Gemini 4 Hit: 95% off | Qwen: ~90% off
        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ APPEND-ONLY ХВОСТ (растёт вниз, НЕ ломает префикс выше!)                │
│  3. Immutable Safety Block (не попадает под маскирование/прунинг!):     │
│     • clinicTimezone + сегодня (ГГГГ-ММ-ДД), роль, режим клиники (solo) │
│     • активный patientId, дата рождения, зубная нотация (FDI/Univ/Palm) │
│     • ⚠️ аллергии и стоп-факторы (только чтение, тула удаления НЕТ)      │
│  4. Live Screen Snapshot (компактно, <= 400 ток.):                      │
│     • экран/вкладка/модалка, activeTooth, activeVisitId,                │
│       только ИЗМЕНЁННЫЕ зубы (не все 32 интактных!), краткий черновик   │
│  5. C1–C4 Index (compact): включённые навыки (slug+1 строка), lazy MCP  │
│  6. История диалога (append-only):                                      │
│     • Старые tool-ответы (> 4 ходов назад) → Observation Masking        │
│     • Выгруженные через crm_discover / read_skill / inspect_mcp_tool    │
│       схемы и инструкции живут как обычные tool-сообщения (НЕ в tools!) │
│     • Актуальный activePlan (короткий чек-лист шагов, anti-drift якорь) │
└─────────────────────────────────────────────────────────────────────────┘
```

**Ключевое решение:** почему `crm_discover` возвращает схемы **в `role: "tool"`** (а не подменяет массив `tools[]` в шапке запроса)?
- Потому что **любая мутация `tools[]` сбрасывает KV-кэш** всех предыдущих `5 200 + N` токенов!
- Когда `crm_discover` возвращает компактный контракт действия в `role: "tool"`, **префикс остаётся побайтово неизменным**, а на следующем шаге модель вызывает фиксированный `crm_call({ domain, action, args })` с жёсткой серверной Zod-валидацией (если модель ошиблась в поле — возвращается чёткая 1-строчная схема-подсказка, которая на DeepSeek `V4.1-Flash` / `V4-Pro` чинится с 1 повтора!).
- Для **90% ежедневных задач у кресла** агент вообще не тратит лишний шаг на `crm_discover`, потому что 12–14 самых частых тулов уже в Frozen Core!

### 4.2. Состав Frozen Core (`14` инструментов, одинаковые имена всю сессию, `~2 500–2 700 ток.`)

| № | Инструмент | ~Ток. | Назначение | Среды |
|---|---|---|---|---|
| 1 | `crm_discover` | ~140 | Поиск по **18 доменам / всем операциям CRM** (BM25 + фильтр `domain` + `query` → до 6 компактных сигнатур с `args`, `permission`, `hardLock`, `example`). Заменяет слепую подгрузку 60+ схем! | все |
| 2 | `crm_call` | ~160 | Единая дверь выполнения **любого** CRM-действия `{ domain, action, args, idempotencyKey? }`. Прогоняет: **Zod `.strict()`**, **RBAC `PERMISSIONS`**, **`HARD_LOCK` по `domain.action`**, **PG18 `tx`**, **Audit + `AiActionUndoLedger`**, **Live UI Sync**! | все |
| 3 | `patient_search` | ~110 | Быстрый поиск пациента по ФИО/телефону/номеру | все |
| 4 | `get_patient_emr_and_odontogram` | ~100 | Чтение карты, формулы, активных планов, долгов и снимков | все |
| 5 | `update_tooth_status` | ~240 | Пакетное обновление зубов (массив `targetTeeth[]` + нотация FDI/Universal/Palmer, `08J` валидатор!) | все |
| 6 | `generate_clinical_protocol_entry` | ~230 | Структурированный дневник приёма (Жалобы/Статус/МКБ-10/Лечение) | все |
| 7 | `get_schedule_overview` | ~120 | Расписание на дату в `clinicTimezone` | все |
| 8 | `search_clinic_services_and_prices` | ~130 | Поиск по реальному прайсу клиники (`*Kopecks`) | все |
| 9 | `navigate_crm_ui` | ~200 | Мгновенный переход по экранам/модалкам/вкладкам без перезагрузки | все |
| 10 | `manage_task_plan` | ~180 | Сжатый план многошаговых задач (`create/update/done` — удерживает внимание на длинных цепочках!) | все |
| 11 | `read_skill` | ~100 | Подгрузка `SKILL.md` / клинических и Vision-протоколов **по требованию** (`radiology_vision`, `endodontics`, `implantology`, `medlegal_152fz`, etc.) | все |
| 12 | `mcp_gateway` | ~160 | Единый мультиплексор MCP (`catalog | search | inspect | call | read_resource | get_prompt`) — переиспользует `c1c4/mcpHubService.ts` (`toolMode: "lazy"`)! | все |
| 13 | `desktop_ops` *(только `desktop_native`!)* | ~260 | Единая компактная дверь ОС/ПК (`fs_search | fs_read | fs_write | fs_patch | shell | task | schedule | launch_app | capture_screen | clipboard | local_mcp_call | local_mcp_list`) — каждая мутация проверяет `trustLevel` + `HARD_LOCK`! | `desktop_native` |
| 14 | `mobile_ops` *(только `android_capacitor`!)* | ~150 | Камера фотопротокола, голосовой триггер, быстрая локальная очередь, биометрия подтверждения | `android_capacitor` |

*Итого Frozen Core:*
- **`web_browser`:** 12 тулов ≈ **`~2 070` ток.**
- **`android_capacitor`:** 13 тулов ≈ **`~2 220` ток.**
- **`desktop_native`:** 13 тулов ≈ **`~2 330` ток.** (без дублирующихся 15 громоздких схем — **снижение схем с `15 307 → 2 330 tok`, `-84.8%`!**)
- **Фаза 2 (по желанию для аналитических марафонов):** +1 тул `crm_batch_exec` (~180 ток., QuickJS-WASM read-only песочница, вдохновлённая Cloudflare Code Mode — 0 сети/ФС, allowlist только `crm.read.*`, `maxMs = 500`, `maxMemMb = 16`, возврат ≤ 800 ток. агрегата!).

### 4.3. Карта всех 18 доменов CRM (`crm_discover` → 100% покрытие `routeRegistrar.ts` / `1 598` ops)

Единый декларативный реестр `apps/api/src/ai/harness/domainCatalog.ts` строится поверх существующих сервисов (`Neon-12` `manage*Tool.ts` разбираются на чистые action-хендлеры без дублирования `configuratorToolsRegistry`!):

| № | `domain` | Покрытие маршрутов / действий | `solo_doctor` видимость | Обязательный `HARD_LOCK` по `domain.action` |
|---|---|---|---|---|
| 1 | `patients` | профиль, создание, поиск/слияние дублей, семья, ЧС, архив | полная | `merge`, `archive`, `delete_draft` |
| 2 | `emk` | дневники, жалобы, осмотр, подпись, выписки, со-подпись | полная | `sign`, `amend_signed` |
| 3 | `odontogram` | статус зубов батчем, поверхности MODBL, пародонтограмма, импланты, слепки | полная | `extract/remove_tooth`, `clear_formula` |
| 4 | `schedule` | слоты, запись, перенос, отмена, статусы, лист ожидания, перерывы | без ассистента/чужих кресел | `cancel`, `reschedule`, `block_day` |
| 5 | `plans` | планы лечения, этапы, 3 тарифа, клинические комплексы, согласование, отказ | полная | `approve`, `replace_plan`, `refuse_stage` |
| 6 | `billing` | счета, черновики, позиции (`*Kopecks`), скидки до 100%, долги | полная | `apply_discount`, `void_invoice`, `issue_invoice` |
| 7 | `cashbox` | смены (без блокировок), сплит-оплаты, возвраты (`"refunded"`), расходы, рассрочки, семейный депозит | скрыты инкассация/чужие кассы при multi-role | `pay`, `refund`, `expense`, `close_shift` |
| 8 | `documents` | шаблоны, договоры, акты, согласия, налоговые справки, гарантии, печать A4 | полная | `issue`, `sign_ukep`, `void`, `print` |
| 9 | `inventory` | остатки (`Soft Negative Stock`), приход, пакетное списание по BOM, закупки | скрыт если модуль выключен | `writeoff_batch`, `storno`, `purchase_order` |
| 10 | `lab` | наряды ЗТЛ, статусы, оплаты лаборатории, ревизии CAD | физически скрыт без ЗТЛ | `create_order`, `pay_order`, `cancel_order` |
| 11 | `sanpin` | пакетные журналы автоклавирования, предстерилизационной очистки, отходы Б | пакетно в бэк-офисе | `close_batch_cycle`, `disposal_act` |
| 12 | `comms` | SMS/WhatsApp/Telegram/MAX, шаблоны, очереди, рассылки (проверка согласий!), отзывы | скрыты колл-центр/лиды в solo | `send_message`, `launch_campaign` |
| 13 | `leads` | входящие заявки, воронка куратора, повторные вызовы, напоминания | скрыто в `solo_doctor` | `convert_lead`, `bulk_assign` |
| 14 | `imaging` | метаданные RVG/ОПТГ/КЛКТ, привязка из inbox непривязанных, сравнение | полная | `bind_unmatched`, `delete_study` |
| 15 | `specialties` | ортодонтия, детские индексы, паспорта имплантов, эстетика/фото | по профилю клиники | `delete_record` |
| 16 | `staff_payroll` | сотрудники, кресла, графики, ЗП IDENT, авансы, штрафы, перенос долга | скрыто в `solo_doctor` | `accrue`, `payout`, `change_rate`, `change_role` |
| 17 | `analytics` | выручка, `Net Revenue`, P&L (строго `analytics.pnl`), загрузка кресел, неявки, маркетинг ROMI | только свои показатели / owner | read-only (P&L gated по RBAC!) |
| 18 | `settings_ops` | прайс (`*Kopecks`), режим клиники, пресеты, навыки/правила/хуки/MCP, аудит, бэкап, импорт, секреты (единый SSOT вместо дубля `configuratorToolsRegistry`!) | упрощённый solo-профиль | `apply_batch`, `rollback`, `import_file`, `upsert_skill`, `propose_rule`, `secret_input`, `backup_restore` |

**Анти-симуляция и 100% честность:** каждый `crm_call` проходит через реальный Fastify-сервис / PG18 `withTenant*Ctx` (никаких `fetch("localhost")` петель и никаких `setTimeout`!). Побочный эффект возвращается как `uiSyncActions[]` для мгновенной инвалидации React Query / Zustand (`actionConfirmStoreSync`) и записи `beforeState` в `ai_action_undo_ledger`. **Текстовый `check:med-device-redlines` фильтр** гарантирует отсутствие диагнозов от ИИ; **неудачные действия (`403`, `409`, `422`)** возвращают компактную причину + подсказку следующего шага.

### 4.4. Дисциплина внимания (как агент не тупит и не забывает через 15 шагов)

1. **Пбайтово фиксированный префикс** + короткое ядро `<= 14` тулов (решает *Lost in the Middle* и семантические коллизии `arXiv:2605.24660`).
2. **Ленивая загрузка инструкций (`SKILL.md` Progressive Disclosure):** `MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE` (~1 400 ток.) и узкие клинические протоколы (эндо, хирургия, ортопедия, пародонт, споры 152-ФЗ) **убираются из `staticPrefix`** и грузятся через `read_skill` (или авто-инжектом 1 короткого блока в хвост, только если реально прикреплён снимок/указана процедура!).
3. **Hybrid Observation Masking (по JetBrains *Complexity Trap*):**
   - Ходы `last 4`: полные выходы тулов (до `C1C4_SEMANTIC_PRUNER_MAX_TOKENS`).
   - Ходы старше 4: все `role: "tool"` длиннее `300` симв. детерминированно заменяются на 1-строчный дескриптор: `[masked: call=patient_search ok=true rows=12 ids=uuid1,uuid2,... (полный вывод: event_seq=47)]`. При нужде агент всегда может перечитать нужное по `seq` / ID!
   - **Неприкосновенный якорь** (аллергии, `patientId`, `visitId`, активный `activePlan`, суммы `*Kopecks`, FDI, `tainted_labels`) **никогда** не маскируется.
   - LLM-чекпойнт запускается **только при достижении `75–85%` бюджета окна** (в наших задачах — почти никогда, экономя деньги и не теряя стоп-сигналы!).
4. **Анти-петля + бюджет шагов:** `maxToolSteps = 10` (в `turbo` — 6, в `deep_reasoning` — 14), `maxWallClockMs = 60_000`, `Stuck Sentinel` на 2 повторных сбоях с теми же аргументами (уже есть в `toolDispatcher.ts:362-370` — расширяем хэш аргументов!).
5. **Специфика DeepSeek (`deepseek-flash` / `deepseek-v4-pro`):**
   - В многошаговых вызовах инструментов внутри *одного* хода пользователя передаём `reasoning_content` обратно в `assistant`-сообщения; **на новом ходе пользователя** отрезаем старый `reasoning_content` (экономит `30–60%` выходных/входных токенов без потери качества!).
   - Подключаем `"strict": true` через Relay (при `baseUrl = https://api.deepseek.com/beta`) **только** для Frozen Core `14` схем (строгий JSON без фантазийных полей!).
   - Учитываем **off-peak / peak** (`01:00–04:00` и `06:00–10:00 UTC` пн–пт в 2× дешевле → фоновые `agent_scheduled_tasks` и сводки ставим строго в off-peak окна!).
6. **Правила `tools` для мульти-провайдерного Relay:** единая таблица `MODEL_CAPABILITIES` в `@dental/shared`: `{ provider, model, prefixCacheMode: "auto_disk" | "implicit_4k" | "explicit_ttl" | "none", reasoningField, supportsStrictTools, maxRecommendedTools, costMissMicroUsdPerM, costHitMicroUsdPerM, costOutMicroUsdPerM, rfCompliant }`.

---

## 5. Точный бюджет токенов и экономика (цены на `2026-12-22`)

> **Важно (честность данных):** Тарифы моделей ниже взяты из живого поиска `2026-12-22` (`DeepSeek API Docs`, `Google AI Studio`, `OpenRouter/BenchLM`); курс перевода принят условно **`1 USD = 95 ₽`**. Условие для расчёта клиники: **`30 визитов/день × 25 дней = 750 визитов/мес`**, в среднем **`2.5` LLM-хода на визит = `1 875` ходов/мес** (считаем с запасом **без учёта 45–55% бесплатных `Tier 0` парсеров из `08J`** — с `Tier 0` чек падает ещё вдвое!).

### 5.1. Один многошаговый агентный запрос (4 итерации ReAct, +2 000 ток. истории/выводов, 400 вых. ток./шаг = 1 600 вых. ток.)

| Архитектура | Вход (Miss) | Вход (Hit) | Итого вход на 4 шага | Выход |
|---|---|---|---|---|
| **СЕЙЧАС** (`72` схемы, `static 9 683` ток., сброс кэша на шаге 2!) | ~`95 000` ток. | ~`0` ток. | **~`95 000–120 000` ток.** | `1 600` ток. |
| **HARNESS v2** (`14` заморож. схем + `static 2 700` ток. + `domain index 450` ток. + `Observation Masking`, 1 `crm_discover` на шаге 1) | ~`7 200` ток. (первая запись / новый пациент) | ~`17 800` ток. (шаги 2–4 кэш-хит!) | **~`25 000` ток.** (`-74%` объёма, **`92%+` хит на сессии!**) | `1 600` ток. |

### 5.2. Стоимость `1 875` агентных ходов/мес (1 клиника, `750` визитов, **4-шаговый эквивалент = 7 500 вызовов LLM/мес**, без `Tier 0`!)

*(Допущение по доле кэш-хита: в Harness v2 на живой смене 1 врач держит один префикс → ~85% hit / 15% miss; в текущей системе из-за `includeAllOnMultiStep` и regex-пересборки → ~20% hit / 80% miss.)*

| Модель через Relay | Цена (`Miss / Hit / Out`, $/1M) | **СЕЙЧАС** (`~105k` вх./задача, 20% hit) | **HARNESS v2** (`~25k` вх./задача, 85% hit) | Экономия |
|---|---|---|---|---|
| **`deepseek-flash` (off-peak)** | `$0.15 / $0.003 / $0.60` | `$25.49` (~`2 422 ₽`) | **`$3.06` (~`291 ₽`)** | **8.3×** |
| **`deepseek-flash` (peak)** | `$0.30 / $0.006 / $1.20` | `$50.98` (~`4 843 ₽`) | **`$6.12` (~`581 ₽`)** | **8.3×** |
| **`deepseek-v4-pro` (off-peak)** | `$0.66 / $0.022 / $1.98` | `$110.22` (~`10 471 ₽`) | **`$11.98` (~`1 138 ₽`)** | **9.2×** |
| **`gemini-4-hydrogen`** *(до 11.01.27 write 1.0×)* | `$1.50 / $0.075 / ~$6.00*` | `$256.37` (~`24 355 ₽`) | **`$31.50` (~`2 993 ₽`)** | **8.1×** |
| **`qwen3.5-flash` (ориентир OpenRouter)** | `~$0.065 / ~$0.007 / ~$0.26*` | `$11.07` (~`1 052 ₽`) | **`$1.39` (~`132 ₽`)** | **8.0×** |

*\*Выходная цена `gemini-4-hydrogen` / `qwen3.5-flash` помечена `~` как ориентир до проверки актуального прайса в день включения в `ModelManifestV2`. С реальным `Tier 0` (`~50%` команд за `0 ₽`) и короткими 1–2 шаговыми запросами (средний ход в клинике — `~1.8` шага, не `4`!) боевая себестоимость **`deepseek-flash` (смешанный пик/непик) выходит в `~90–160 ₽ / клиника / мес`**, что с запасом укладывается в цель `08J` **`<= 350 ₽ / клиника / мес`**!*

### 5.3. Защитный предохранитель квоты (в `apps/cloud-relay` + `ai_usage_ledger`)
- На `clinic` хранится реальный учёт `promptTokens`, `cachedPromptTokens`, `completionTokens`, `reasoningTokens`, `costMicroUsd`.
- Потолок на 1 агентный ход: `maxTokensPerTurn = 60_000`, `maxToolSteps = 10`, `maxRunCostMicroUsd = 50_000` (`$0.05` — предохранитель от зацикливания!).
- При исчерпании месячной квоты клиники приём **не блокируется (`8e`)**: плавная деградация на `Tier 0` + локальный STT (`GigaAM-v3`) + понятный баннер владельцу.

---

## 6. Трёхсредовый харнесс (`web_browser` vs `desktop_native` vs `android_capacitor`)

| Возможность | `web_browser` | `desktop_native` (Electron EXE) | `android_capacitor` (APK / планшет) |
|---|---|---|---|
| Полное управление CRM (18 доменов, `crm_discover`/`crm_call`) | **ДА** | **ДА** | **ДА** |
| Навигация UI, синхрон сторов, Undo (`AiActionUndoBar`) | **ДА** | **ДА** | **ДА** |
| Живой контекст экрана, формулы, ЭМК, расписания | **ДА** | **ДА** | **ДА** |
| Голос (`Gemini Live BiDi` / локальный резерв) | **ДА** | **ДА** | **ДА** (`>=44px` Bottom Sheet) |
| Remote HTTP MCP (`allowedEgressHosts`, `lazy`) | **ДА** | **ДА** | **ДА** |
| Файловая система ПК (`search/read/write/patch`), диффы, логи | `DESKTOP_DENIED` | **ДА** (под `trustLevel` + `HARD_LOCK`) | `DESKTOP_DENIED` |
| Команды ОС, фоновые задачи, таймеры (`shell`, `manage_task`) | `DESKTOP_DENIED` | **ДА** (`HARD_LOCK` на всё деструктивное!) | `DESKTOP_DENIED` |
| Внешнее ПО (Romexis, EzDent, Sidexis, 3Shape, Exocad) + захват экрана ROI + буфер обмена | `DESKTOP_DENIED` | **ДА** (allowlist бинарей + SHA-256!) | `DESKTOP_DENIED` |
| Локальные MCP (`desktop_stdio`: Атол, Штрих-М, 2D-сканер, TWAIN) | `DESKTOP_DENIED` | **ДА** (привязка к `workstationId`!) | `DESKTOP_DENIED` |
| Камера фотопротокола, тактильный отклик, офлайн-очередь у кресла | через upload | через upload | **ДА** (`mobile_ops`) |
| **Защита от подмены режима:** | `resolveRuntimeMode()` доверяет `desktop_native` **ТОЛЬКО** с loopback + валидной Electron-привязкой `workstationId` (не слепому полю JSON из браузера!). | | |

**Важно для UX при переключении устройств:** если врач начал диалог на ПК (`desktop_native`), где агент искал DICOM в папке `D:\CBCT`, а потом открыл тот же тред с телефона — сообщения и результаты поиска **полностью видны**, но новые локальные вызовы `desktop_ops` на телефоне честно отвечают: *«Эта операция выполняется только на рабочем ПК клиники. Поставить задачу в очередь для компьютера?»* (опциональный `remote_desktop_job` в Фазе 3).

---

## 7. Модульная система MCP Tools (`internal` / `external` / `local_stdio`)

Переиспользуем существующую таблицу `clinic_mcp_servers` (`c1c4AiConfigurator.ts:174-257`) и `mcpHubService.ts`:
1. **По умолчанию `toolMode = "lazy"`** для всех внешних серверов: в промпт попадает только 1 строка на сервер (`slug`, `transportType`, `tools=N`, ~15–20 ток.) в `zone1PromptInjector.ts` (вне `staticPrefix`!).
2. **Единый мета-тул `mcp_gateway`** вместо 7 отдельных (`catalog_mcp_entries`, `search_mcp_tools`, `inspect_mcp_tool`, `call_mcp_tool`, `list_mcp_resources`, `read_mcp_resource`, `get_mcp_prompt` → **`751` ток. → `160` ток., `-79%`**).
3. **Внешний результат всегда недоверенный (`wrapUntrustedData`):** после `mcp_gateway(action="call")` или чтения ресурса/письма `tainted_labels` пишется **в PostgreSQL** (`copilot_sessions.tainted_labels`), а не только в RAM! Это блокирует Indirect Prompt Injection даже при перезагрузке сервера и переходе на другое устройство.
4. **Безопасность `desktop_stdio`:** обязательный `workstationId` (`CHECK` уже есть в БД!), проверка `binarySha256`, `allowedEgressHosts`, скраббинг 152-ФЗ перед отправкой параметров в сторонний MCP, таймаут `AbortSignal` и сжатие ответа до `C1C4_SEMANTIC_PRUNER_MAX_TOKENS`.
5. **Авто-генерация `domainCatalog.ts` из Zod/OpenAPI:** `check:agent-catalog-drift` проверяет, что ни один новый роут в `routeRegistrar.ts` не выпал молча и ни один `domain.action` не потерял `HARD_LOCK`/`permission`.

---

## 8. Кросс-девайсная синхронизация (`Browser ⇄ Mobile APK/PWA ⇄ Desktop Electron`)

### 8.1. Источник правды и модель событий (PG18 Append-Only Event Log + Local-First Cache)

Основа — **не новый сервис**, а аккуратное расширение уже существующих `copilot_sessions`, `sync_tombstones`, `sync_device_watermarks`, `dente_clinic_outbox_v1` и WebSocket-брокера!

**Предлагаемые изменения схемы БД (`DDL` — брать строго `max(apps/api/drizzle/*.sql) + 1` по `00_MASTER_EXECUTION_ORDER.md §1.3 п.5`!):**

1. **Расширение `copilot_sessions` (`apps/api/src/db/schema/copilot.ts`):**
   - `title TEXT`, `pinned BOOLEAN NOT NULL DEFAULT false`, `archived_at TIMESTAMPTZ`, `deleted_at TIMESTAMPTZ` *(soft-delete + запись в `sync_tombstones`!)*
   - `last_seq BIGINT NOT NULL DEFAULT 0` *(монотонный номер события в сессии)*
   - `hlc_ts TEXT` *(Hybrid Logical Clock для детерминированного разрешения конфликтов метаданных)*
   - `trust_level TEXT NOT NULL DEFAULT 'balanced'`, `interaction_mode TEXT NOT NULL DEFAULT 'agent'`, `active_tooth SMALLINT`, `active_visit_id UUID`
   - `run_status TEXT NOT NULL DEFAULT 'idle'` (`idle | running | awaiting_confirmation | cancelled | failed`), `active_run_id UUID`, `active_run_device_id TEXT`
   - `pending_draft_json JSONB` *(неотправленный текст/диктовка, `updatedAt`, `deviceId` — LWW по `hlc_ts`!)*
   - `tainted_labels TEXT[] NOT NULL DEFAULT '{}'` *(персистентный anti-injection taint!)*
   - `last_device_id TEXT`, `last_runtime_mode TEXT`
2. **Новая append-only таблица `copilot_event_log` (с прямым `organization_id` + `FORCE RLS` + `initPlan`!):**
   - `id UUID PRIMARY KEY` (`uuidv7()`)
   - `organization_id UUID NOT NULL`
   - `session_id UUID NOT NULL REFERENCES copilot_sessions(id) ON DELETE CASCADE`
   - `seq BIGINT NOT NULL` (`UNIQUE (session_id, seq)` — атомарный `UPDATE copilot_sessions SET last_seq = last_seq + 1 ... RETURNING last_seq` в той же TX!)
   - `device_id TEXT NOT NULL`, `runtime_mode TEXT NOT NULL`
   - `client_mutation_id UUID` (`UNIQUE (organization_id, client_mutation_id)` — защита от дублей при повторах из Offline Outbox!)
   - `event_type TEXT NOT NULL` (`user_message | assistant_message | tool_call | tool_result | confirmation_requested | confirmation_resolved | plan_updated | run_started | run_stopped | run_finished | summary_checkpoint | draft_saved | session_meta`)
   - `payload_json JSONB NOT NULL` *(для `tool_result` длинные данные хранятся сжато / отдельной ссылкой)*
   - `prompt_tokens INT`, `cached_prompt_tokens INT`, `completion_tokens INT`, `reasoning_tokens INT`, `cost_micro_usd BIGINT`, `model_id TEXT`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - *(Совместимость: `copilot_messages` получает прямой `organization_id` + `seq` и наполняется синхронно или переводится в read-проекцию поверх `copilot_event_log`.)*

### 8.2. Протокол синхронизации в реальном времени и офлайн

1. **Единая WS-комната:** `(organizationId, userId, sessionId)` с таблицей **active presence по `deviceId`** — если ноутбук закрылся, мобильный всё равно получает события и не обрывает серверный запуск.
2. **Глобальный `Stop` / `Confirm`:** нажатие «Стоп» или «Подтвердить» на телефоне отправляет `POST /api/agent/sessions/:id/runs/:runId/stop` (или `/confirm`) → фиксируется в `copilot_event_log` → дёргает `AbortController` нужного раннера → рассылает `run_stopped` **всем** подключённым устройствам!
3. **Дельта-подхват после обрыва / переключения устройства:** клиент хранит `lastSyncedSeq` в IndexedDB/SQLite и при открытии/переподключении запрашивает `GET /api/agent/sessions/:id/events?afterSeq=<lastSyncedSeq>&limit=200` (keyset по `seq`, `0` потери и `0` дублей!). Список тредов синхронизируется по `(updated_at, id)` + `sync_tombstones`.
4. **Офлайн-запись через `dente_clinic_outbox_v1`:** убираем `void saveRemoteSettings(...)` и `void saveRemoteMemoryFacts(...)` в `copilotStore.ts`! Все мутации (новое сообщение, изменение `trustLevel`, память врача, удаление треда, черновик) ставятся в Outbox с `UUIDv7` `clientMutationId` / `Idempotency-Key` и докатываются автоматически при возврате сети.
5. **Замена `crypto.randomUUID()` на `generateUuidV7()`** в `copilotSessionApi.ts:20-25`.
6. **Конфликты:**
   - Сообщения и события агента: **append-only** (не конфликтуют, порядок = `seq` от PG18!).
   - Метаданные (`title`, `pinned`, `trustLevel`, `pending_draft_json`): **LWW по `hlc_ts`**.
   - Подтверждения (`copilot_pending_actions`): **атомарный `UPDATE ... WHERE status = 'pending'`** (невозможно подтвердить дважды на ПК и телефоне!).
   - Два одновременных запуска агента в одной сессии: **один `active_run_id`** (`409 run_in_progress` с кнопкой «Остановить текущий и запустить новый»).

### 8.3. Что синхронизируется vs что строго локально (152-ФЗ + безопасность)

| Синхронизируется между Browser ⇄ Mobile ⇄ Desktop (через PG18 + TLS/LAN) | СТРОГО локально на устройстве (НЕ уходит на другие девайсы!) |
|---|---|
| История диалогов, `title`, `pinned`, `archived`, `deleted` (tombstone) | Локальные пути ФС ПК (`localDropzonePath`, недавние папки, кэш DICOM) |
| Неотправленный черновик текста / задачи, `activePlan`, `activePatientId`, `activeTooth`, `activeVisitId` | Локальные `stdio` бинари, COM/USB-порты, TWAIN/Атол/Штрих-М дескрипторы |
| `trustLevel`, `granularPermissions`, `interactionMode`, `memoryFacts`, кастомные инструкции | BYOK API-ключи (строго в зашифрованном серверном/локальном сейфе — никогда в `localStorage`!) |
| `copilot_pending_actions` (HITL-карточки, подтверждения), `ai_action_undo_ledger` (ссылки на откат) | Временные аудио-чанки до транскрибации (удаляются после подтверждения!) |
| Включённый каталог `agent_skills` / `agent_rules` / `clinic_mcp_servers` (без локальных секретов) | Активные `AbortController`, дескрипторы сокетов, `workstationId` |

*(Напоминание про `Electron LAN <-> Cloud`: если клиника работает в автономном LAN-режиме без облака, `copilot_event_log` живёт в локальном PG18 и синхронизируется между регистратурой/кабинетами/планшетами по `LAN :4443`, а при появлении интернета уходит дельтой через общий `sync_change_log` — **0 нового протокола!**)*

---

## 9. Пошаговый план внедрения (`W77 / Harness v2`)

| Фаза | Объём | Затрагиваемые файлы (ключевые) | Критерий закрытия (DoD) |
|---|---|---|---|
| **P0 — Stop the Bleeding (`0` DDL)** | 1) Добавить все 9 `manage_*` в `HARD_LOCK` / `TAINT_LOCKED` (проверка по `domain.action`!). 2) Убрать `includeAllOnMultiStep: iteration > 1` сброс кэша. 3) Добавить `deepseek`/`openrouter` + `cachedPromptTokens` + `reasoningTokens` в `apps/cloud-relay/src/services/rfPolicyRouter.ts` + `routerTypes.ts`. 4) Починить `copilotSessionApi` → `generateUuidV7()`. | `toolDispatcher.ts`, `untrustedDataGuard.ts`, `sessionLifecycle.ts`, `rfPolicyRouter.ts`, `routerTypes.ts`, `copilotSessionApi.ts` | Тест `kvPrefixByteLock`: `prefix` и `tools[]` **побайтово равны** на шагах 1→4; тест `actionLevelHardLock`: `refund`/`cancel`/`delete` всегда требуют `confirmation_required` даже при `autonomous`; учёт `cachedPromptTokens` проверен в unit-тестах Relay |
| **P1 — Locked Core + `crm_discover`/`crm_call` + `mcp_gateway` + Observation Masking (`0` DDL)** | 1) Ввести `domainCatalog.ts` (18 доменов, BM25-поиск `<1 мс`, покрытие `routeRegistrar.ts`, слияние дублей `configuratorToolsRegistry`). 2) Ужать `dentalToolsRegistry` в 14 Frozen Core тулов. 3) Вынести `MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE` и протоколы в lazy `SKILL.md` (`read_skill`). 4) Заменить принудительное сжатие `15` сообщений на **Hybrid Observation Masking** (маскирование старых `tool` > 4 ходов). 5) DeepSeek `reasoning_content` lifecycle + `"strict": true` на Frozen Core. | `domainCatalog.ts`, `dentalTools/index.ts`, `systemPromptBuilder.ts`, `c1c4Tools.ts`, `copilotMessageDb.ts`, `compactor/*` | Холодный вход **`<= 5 800` ток.** (`-75%+` от `23.6k–26.6k`!), **`cacheHit >= 80%`** на 4-шаговом сценарии DeepSeek V4.1-Flash, `check:agent-catalog-drift = 0`, `Golden Eval E1–E4` без регрессии |
| **P2 — Cross-Device Event Log & Outbox (`1` DDL)** | 1) Миграция (`max + 1` по §1.3 п.5): расширение `copilot_sessions` + `copilot_event_log` (`FORCE RLS` + прямой `organization_id` + `tainted_labels`!). 2) Эндпоинты `GET /events?afterSeq=`, `POST /runs/:id/stop`, `POST /draft`. 3) WS fan-out по `(orgId, userId, sessionId)` + per-`deviceId` presence. 4) Перевести `copilotStore.ts` на `dente_clinic_outbox_v1` + `hlc_ts`. | `db/schema/copilot.ts`, `drizzle/0353_*.sql`, `copilotSessionDb.ts`, `copilotMessageDb.ts`, `agentChatRoutes.ts`, `websocketBroker.ts`, `copilotStore.ts`, `copilotSessionApi.ts` | PG18-тест: `browser → message → mobile delta sync → stop run → desktop sees stopped`; двойной `confirm` даёт ровно `1` исполнение; `taint` на ПК блокирует мутацию с телефона; офлайн-правка `trustLevel` доходит после возврата сети; 4-State PNG (`1440x900` + `390x844` Light/Dark) шторки ассистента и статуса синхронизации |
| **P3 — Code Mode (`crm_batch_exec`, read-only QuickJS-WASM) + Remote Desktop Job** | 1) Безопасный `crm_batch_exec` (без сети/ФС, `<= 16 МБ RAM`, `<= 500 мс`, только `crm.read.*`). 2) Очередь отложенных задач с телефона на домашний ПК клиники (`remote_desktop_job` с `HARD_LOCK` подтверждением на ПК). | `crmBatchExecSandbox.ts`, `desktopJobsQueue.ts` | Тест песочницы: попытка `fetch`/`fs`/бесконечного цикла убивается за `<= 500 мс`; 4-State PNG индикатора задачи ПК на мобильном |

---

## 10. Чеклист обязательных тестов и гейтов до сдачи любой фазы

1. `kvPrefixByteLock.test.ts`: побайтовое равенство `tools[]` и `staticPrefix` при смене `Date.now()`, `patientId`, темы сообщения и `iteration 1 → 4`.
2. `deepSeekRelayAccounting.test.ts`: проверка `cached_tokens`, `reasoning_tokens`, off-peak/peak тарифов, `reasoning_content` (остаётся внутри хода, режется на новом user-ходе, HTTP 400 fallback `""` при потере) и `rf_only` запрета зарубежного DeepSeek/OpenRouter.
3. `actionLevelHardLock.test.ts`: BOLA/RBAC `403` по всем 18 доменам + `HARD_LOCK` на деструктивные `domain.action` даже при `trustLevel: "autonomous"` и при `tainted_labels` в PG18.
4. `observationMaskingAndSafety.test.ts`: аллергии, `patientId`, `*Kopecks`, FDI **никогда** не пропадают после 30 ходов; старые `tool`-выводы сжимаются до `<= 120` симв. с указанием `event_seq`.
5. `crossDeviceSyncAndStop6G.test.ts` (PG18 + WS): `afterSeq` дельта-догрузка, глобальный `Stop`, атомарный `confirm`, `tombstone` удаления, `clientMutationId` идемпотентность, `solo_doctor` сокрытие `leads`/`staff_payroll`.
6. `toolRejectionAndDoomLoop.test.ts`: битый JSON (`jsonrepair` vs честный `MALFORMED_TOOL_ARGUMENTS`), выдуманное имя тула (`didYouMean`), неверный enum/UUID (`INVALID_TOOL_ARGS`), A→B→A→B doom-loop (circuit break за 3 повтора), DeepSeek DSML-утечка в `content`, параллельный read-only fan-out с сохранением порядка `tool_call_id`, запрет двойной мутации.
7. `check:med-device-redlines` (`0`), `check:copy-slop` (`0`), `check:migration-drift` (`0`), `audit:dice`, `quality-ratchet`, `tsc` (`shared`/`api`/`web`).

---

## 11. Боевые предохранители харнесса: «отлуп» при косяках нейронки, самоисправление, анти-петля, скорость и DeepSeek V4/V4.1 quirks

Проверено по живому коду `apps/api/src/ai/harness/toolDispatcher.ts`, `sessionLifecycle.ts`, `reactFallbackRunner.ts` и `router/streamParser.ts`:
- `[ПРОВЕРЕНО: ЧИСТО]` `reactFallbackRunner.ts` — при недоступности модели честно отказывается выполнять клинические мутации (ни статус зуба, ни счёт не меняются).
- **Вскрытые дыры текущего кода, которые обязаны закрыть все фазы `Harness v2`:**
  1. `toolDispatcher.ts:118-119`: `safeParseToolArguments(call) || {}` **молча подставляет пустой `{}`** при битом JSON — вместо ремонта или жёсткого «отлупа»!
  2. `toolDispatcher.ts:362-370`: `consecutiveFailures` сбрасывается любым другим вызовом (пропускает цикл `A → B → A → B`), не нормализует аргументы и не разрывает цикл принудительно.
  3. `sessionLifecycle.ts:671`: последовательный `for ... await` даже для независимых read-only вызовов (замедляет ответ в `3×–4×`).
  4. `sessionLifecycle.ts:750`: жёстко зашит текст `maxIterations = 6`, не зависит от реального лимита.
  5. `streamParser.ts:144-154`: нет защиты от утечки тегов DSML в `delta.content` (`DeepSeek V4.1-Flash` известный баг 2026!).

### 11.1. Конвейер жёсткого «отлупа» и самоисправления (7 ступеней ДО выполнения любой мутации)

1. **Нормализация и эвристический ремонт JSON (`jsonrepair`, MIT, `~15 KB`, без native-зависимостей):**
   - Перед Zod перехватываем типичные огрехи модели (висячая запятая, одинарные кавычки, markdown-обёртка ```` ```json ````, обрезанная скобка).
   - Если `jsonrepair` не помог или аргументы **не объект** → **никакого `{}`!** Немедленный структурированный «отлуп» (`role: "tool"`):
     ```json
     { "ok": false, "code": "MALFORMED_TOOL_ARGUMENTS", "tool": "crm_call", "error": "Unexpected token at pos 42", "rawPreview": "...", "retryHint": "Передай валидный JSON-объект строго по схеме crm_call." }
     ```
2. **Неизвестный / выдуманный инструмент (`UNKNOWN_TOOL`):**
   - Модель вызвала `get_patient` или `delete_visit` вместо реального имени → возвращаем `{ ok: false, code: "UNKNOWN_TOOL", requested, didYouMean: [...top 3 по edit-distance/BM25...], retryHint: "Для редких действий сначала вызови crm_discover(domain=...)." }`.
   - Запрещено молча угадывать и запускать «похожую» мутацию!
3. **Строгая Zod `.strict()` валидация (`INVALID_TOOL_ARGS`):**
   - Возвращаем **компактный массив нарушений** (до 5 полей): `{ field, expected, received, allowedValues? }` (например: `field: "toothNumber", expected: "FDI 11..48 или 51..85", received: "39"` — **ноль** сырых стектрейсов и `Internal Server Error`!).
   - При ошибке `crm_call({ domain, action, args })` сразу прикладываем компактную 1-строчную сигнатуру нужного `action`, чтобы модель исправилась за **1 попытку** (без лишнего круга `crm_discover`!).
4. **Бизнес- и RBAC-отлупы (403 / 409 / 422 / `DESKTOP_DENIED`):**
   - Разделяем `retryable: true` (например: неверный формат даты, неоднозначный пациент — «найдено 3 Ивановых, уточни ID или дату рождения») vs `retryable: false` (`403 FORBIDDEN_ROLE`, `DESKTOP_DENIED`, `TAINT_LOCKED`, `BUDGET_EXCEEDED`). При `retryable: false` модель **не имеет права** повторять тот же вызов — обязана сразу честно объяснить врачу ограничение!
5. **Обязательная политика для `DeepSeek V4 / V4.1` (по реальным GitHub-багам 2026):**
   - **`reasoning_content` round-trip:** внутри *одного* хода пользователя (цепочка `assistant[tool_calls] → tool → assistant`) **обязательно** сохранять и возвращать `reasoning_content` (если провайдер/чекпойнт потерял — подставлять `""`, иначе DeepSeek вернёт `HTTP 400`); на *следующем* сообщении пользователя старый `reasoning_content` сбрасывать для экономии токенов (либо отключать `thinking` на `turbo`/простых операциях).
   - **Ограничения `strict: true` в DeepSeek:** в Frozen Core JSON-схемах **не использовать** `minLength`, `maxLength`, `pattern`, `format`, `minimum`, `maximum`, `patternProperties`, `minItems`/`maxItems` (их проверяет **наша серверная Zod-валидация**, а для модели схемы держим плоскими: `type`, `enum`, `anyOf`, `required`, понятный порядок полей!).
   - **DSML Leakage Guard:** в `streamParser.ts` проверяем `content` на сырые теги `<｜DSML｜` / `<function_calls>` — не показываем врачу мусор, переводим в `MALFORMED_NATIVE_TOOL_CALL` и просим модель повторить штатным `tool_calls` (макс. 1 повтор!).
   - **Порядок параллельных ответов:** всегда строго `assistant(tool_calls: [A, B]) → tool(id: A) → tool(id: B)` в том же порядке (при отмене/падении любого вызова — всё равно кладём `tool`-ответ с `code: "ABORTED"`/`"SKIPPED"`, чтобы не ломать парность ID!).
6. **Анти-петля (Doom-Loop Detector v2):**
   - `loopKey = canonicalToolName + "::" + canonicalSortedJson(args)`.
   - Считаем **скользящее окно последних 8 вызовов** (ловит и `A→A→A`, и `A→B→A→B`!).
   - **2 одинаковых неуспешных** → жёсткий `stuckWarning` в `tool_result` + предложение сменить стратегию.
   - **3 одинаковых вызова подряд или в окне** (неуспешных ИЛИ read-only с тем же результатом) → **принудительный Circuit Break** (инструмент не исполняется, ход останавливается, врач видит короткую честную причину и кнопку «Попробовать иначе»).
   - **Потолки:** `maxMalformedRetriesPerRun = 2`, `maxToolSteps = 10` (`turbo: 6`, `deep_reasoning: 14`), `maxRunCostMicroUsd = 50_000` (`$0.05`), `maxWallClockMs = 60_000`.
   - **Идемпотентность и анти-дубль мутаций:** в одном ходе запрещён повторный вызов мутации с тем же `loopKey` после `ok: true` (`DUPLICATE_MUTATION_BLOCKED`); каждый `crm_call` мутации получает детерминированный `Idempotency-Key` (`UUIDv7` от `(runId, toolCallId)`!).

### 11.2. Скорость и отзывчивость (чтобы «летало», а не тормозило по 15 сек!)

1. **Параллельное выполнение read-only тулов:** если модель выдала `[patient_search, get_schedule_overview, get_clinic_operations_snapshot]`, запускаем их через `Promise.all` с лимитом `concurrency = 4` (короткие `runReadTx`, **0** удержанных транзакций во время ожидания LLM!). Мутации, `HARD_LOCK` и записи в одну сущность идут строго последовательно.
2. **Мгновенный `Tier 0` перехват (`< 2 мс`, `0 ₽`)** до вызова LLM для очевидных команд (навигация, «норма по всем», базовые фильтры).
3. **Умная маршрутизация `turbo` vs `deep_reasoning`:**
   - Быстрые команды у кресла / 1–2 шага → `deepseek-flash` (`thinking: disabled` или минимальный бюджет, SLA `< 1.5–2.5 с` до первого действия!).
   - Многошаговые планы / сложные споры / разбор снимков → `deepseek-v4-pro` / `gemini-4-hydrogen` / `gemini-4-neon` (только на шагах, где нужен глубокий вывод!).
4. **Плавный стриминг и прозрачность действий:** сразу после `tool_start` UI показывает живой человеческий статус (`Ищу пациента…`, `Открываю карту…`, `Проверяю свободные окна…`), **без** дев-жаргона и UUID; после `tool_end` — мгновенная инвалидация сторов/RQ (`uiSyncActions`) + `AiActionUndoBar`.
5. **Очистка `abort` и таймаутов:** отключение вкладки мобильного **не** убивает серверный ход (см. §8.2); явный `Stop` с любого устройства гасит `AbortController` за `< 100 мс` и сохраняет промежуточные результаты.
6. **Ограничение выводов (`C1C4_SEMANTIC_PRUNER_MAX_TOKENS`) + пагинация:** каждый инструмент чтения обязан отдавать компактную проекцию (не дамп 500 строк JSON с base64/SVG/HTML!), с честным флагом `truncated: true, totalCount, nextCursor`.

### 11.3. Контроль честности и анти-регресс (Observability)
На каждый запуск пишем в `copilot_event_log` / метрики (без ПДн): `modelId`, `cacheHitRatio`, `promptTokens`, `cachedPromptTokens`, `completionTokens`, `reasoningTokens`, `costMicroUsd`, `ttftMs`, `totalMs`, `malformedRetries`, `doomLoopBreaks`, `toolErrorsByCode`. Любой рост `malformedRetries > 5%` или падение `cacheHitRatio < 70%` на новом релизе модели автоматически блокирует выкат в `ModelManifestV2` (`08J`).

---

## 12. Реестр мин, ловушек и анти-грабель внедрения Harness v2 (Pre-Mortem, `2026-12-22`)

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

### 12.2. Двадцать боевых мин и неочевидных опасных зон (проверять на каждом ревью и в авто-тестах!)

1. **Мина ремонта JSON на денежных суммах (`jsonrepair` / state machine):** эвристическое дописывание `}` при обрыве `{"amountKopecks": 1500` (вместо `150000`) превращает `1 500 ₽` в `15 ₽`! Правило: замена `'`→`"`, `//`-комментариев и Python `True/False/None` строго **вне** строковых литералов; обрыв посреди числа на критичных числовых полях (`*Kopecks`, `amount`, `price`, `toothNumber`) **никогда** не «чинится» — мгновенный `MALFORMED_TOOL_ARGUMENTS`.
2. **Мина двойного подсчёта `cached_tokens` (OpenAI/DeepSeek vs Anthropic — ошибка до 50×!):** у OpenAI / DeepSeek / OpenRouter / Gemini поле `prompt_tokens` (`promptTokenCount`) **уже включает** `cached_tokens`; у Anthropic поле `input_tokens` **не включает** `cache_read_input_tokens` и `cache_creation_input_tokens`. В `normalizeProviderUsage()` обязателен единый формат `{ totalPromptTokens, cachedPromptTokens, uncachedPromptTokens, cacheWriteTokens, completionTokens, reasoningTokens }` с клампом `0 <= cached <= total` и защитой от `NaN`/`Infinity`/отрицательных чисел/строк.
3. **Мина потери флагов при Observation Masking:** сжатие старого `role: "tool"` в текст без `ok: false`, `code` отказа (`FORBIDDEN_ROLE`/`TAINT_LOCKED`) или `tainted: true` заставит нейросеть слепо повторять запрещённое действие или откроет Prompt Injection. Маска обязана сохранять `ok`, `code`, `tainted`, `rows`, до 5 `ids` и `event_seq` — и никогда не удалять `assistant.tool_calls` без парного `role: "tool"`.
4. **Мина параллельных вызовов в мультиплексорах (`crm_call`, `manage_*`, `mcp_gateway`) и `pg.Pool LOW_SPEC: 5`:** нельзя классифицировать `readOnly` по одному имени тула — нужен предикат `classifyCall({ name, args })`, знающий конкретный `domain.action`! Плюс `maxConcurrency` должен настраиваться (`4` по умолчанию, `2` на `low-spec` / `pg.Pool max: 5`), чтобы два врача не уронили пул соединений.
5. **Мина ложного `DoomLoop` после легитимной мутации:** `get_schedule_overview → create_appointment (ok: true) → get_schedule_overview` — это проверка результата, не петля. Успешная мутация обязана сбрасывать/переключать эпоху учёта повторов read-only вызовов!
6. **Мина DSML-утечки (`U+FF5C` vs ASCII `|`) и меднеравенств:** DeepSeek V4.1-Flash отдаёт как полноширинный `<｜DSML｜` (`\uFF5C`), так и ASCII `<|DSML|`, часто разрезанный между двумя SSE-чанками. Стриминг-буфер обязан ловить границу чанка и **не** трогать легитимные `<` в дневнике врача (`pH < 5.5`, `глубина > 4 мм`, `2 < 3`).
7. **Мина порога Gemini 4 (`4 096` ток.) на тонком web-профиле:** если Frozen Core тулы + `staticPrefix` дадут `< 4 096`, Gemini 4 **молча выключит** `-95%` Implicit Caching. Держать сумму **всех 3 профилей** (`web_browser`, `android_capacitor`, `desktop_native`) строго выше порога кэширования (`~4 200..7 900` ток.) за счёт полезной карты 18 доменов и клинических инвариантов (без пустого мусора).
8. **Мина обхода `rf_only` через префикс или регистр модели:** `"DeepSeek-Flash"`, `"deepseek/deepseek-flash"`, `"google/gemini-4-hydrogen"` или новая неизвестная модель обязаны нормализоваться и **fail-closed** получать `rfCompliant: false` в `rf_only`.
9. **Мина гонки `MAX(seq) + 1` в `copilot_event_log`:** только атомарный `UPDATE copilot_sessions SET last_seq = last_seq + 1 ... RETURNING last_seq` внутри `withTenantWriteCtx` + `FORCE RLS` + `(SELECT current_setting('app.current_tenant', true)::uuid)` `initPlan` + `UNIQUE(organization_id, client_mutation_id)`.
10. **Мина снятия `taint` и гонки `run_finished` после `run_stopped`:** `tainted_labels` — строго монотонный union (ни одно LWW-обновление или мобильный офлайн-конфликт не снимает метку); `run_finished` с устаревшим `runId` или после `run_stopped` **не** перезаписывает статус в фейковый успех; двойной `confirmation_resolved` — побеждает первый по `seq`.
11. **Мина распухания HDD на клинике (4 ГБ ОЗУ):** `tool_result` длиннее `32 KB` не пишется inline в `copilot_event_log.payload_json` (ограничивается проекцией с `truncated: true`, `fullByteSize` и ссылкой/архивацией), плюс ретенция/партиционирование по месяцам для busy-клиник.
12. **Мина коммерческой лицензии и native-зависимостей Electron:** никакой GPL/AGPL/SSPL/BSL в ядре коммерческого SaaS/Desktop РФ, никаких `node-gyp` C++ сборок и внешних Go/Python-демонов на ПК клиники 4 ГБ ОЗУ — каждый `INSTALL_NPM` проходит фильтр `Neon-15` (вес, лицензия, Windows x64 + Linux Docker + Electron).
13. **Мина смены устройства в одном треде (`desktop_native → android_capacitor / web_browser`):** если врач стартовал диалог на ПК с вызовами `desktop_windows` / `run_pc_command`, а продолжил с телефона, сырые `tool_calls` с `desktop_*` в `messages` роняют строгих провайдеров (имя тула отсутствует в текущем `tools[]`) либо провоцируют few-shot галлюцинацию `DESKTOP_DENIED`. **Защита (History Tool-Call Folding):** в PG18 и UI история остаётся полной с меткой `runtime_mode`, а перед отправкой в LLM все исторические `tool_calls` + парные `role: "tool"`, чьи имена не входят в текущий `allowedToolNames`, детерминированно сворачиваются в текстовую сводку `[Ранее на другом устройстве выполнен инструмент <name>: <итог <= 240 симв.>]` + в динамический хвост хода вставляется 1 строка `[Смена устройства]`.
14. **Мина отравления KV-кэша (`Prompt Cache Poisoning`):** любая переменная величина внутри `system` или `tools[]` (текущее время/минута, `patientId`, активный экран, динамическое добавление/удаление тулов между итерациями ReAct, меняющийся порядок ключей JSON-схемы) обнуляет `prompt_cache_hit_tokens` (рост стоимости в `10×–50×`!). **Защита:** `systemPrompt` + `tools[]` байтово заморожены на весь `runtimeMode`; весь динамический контекст (время, экран, пациент, зуб, `[Смена устройства]`) идёт строго отдельным блоком в хвосте перед последним `user`-сообщением.
15. **Мина «скриншотной бомбы» (`Screenshot Token Bomb`):** прикрепление скриншота экрана на каждом ходу стоит `~1 000–1 800` некэшируемых токенов, ломает KV-кэш и вытесняет клинические факты. **Защита:** на каждый ход идёт дешёвый текстовый снимок UI-контекста (`<= 250` ток.); `desktop_screenshot` / анализ КТ/ОПТГ вызывается строго on-demand, а старые image-блоки старше 2 ходов заменяются на 1-строчный текстовый summary вывода.
16. **Мина `.strict()`-схемы на обёртках `crm_call` (`confirmed` / `idempotencyKey`):** передача служебных мета-полей харнесса (`confirmed`, `idempotencyKey`) внутрь пользовательских `args` падает на Zod `.strict()` у целевых тулов. **Защита:** `crm_call` обязан отрезать служебные поля до валидации `args` целевого тула и прокидывать их через контекст исполнения `ToolExecutionContext`.
17. **Мина «потёмкинского прогресса» и обрыва фидбэка UI:** таймерные фазы (`>=2с СтАР`, `>=3с смета`) и сырые `crm_call` / `snake_case` разрушают доверие врача, а пропадающий после ответа трекер скрывает, что агент реально сделал. **Защита:** реальные SSE-события `tool_call` / `tool_result` с полями `{ toolName, domain?, action?, ok, durationMs, summaryRu }`, SSOT-словарь человеческих названий (`copilotToolHumanLabels.ts`), сворачиваемая плашка `«Выполнено N действий · X.X с»` у итогового сообщения, кнопка «Остановить» прямо в карточке и обязательное отключение бесконечных CSS-анимаций в `.low-spec-mode` / `prefers-reduced-motion`.
18. **Мина немого успеха после мутации (`Silent UI Drift`):** агент выполнил мутацию через `crm_call` или `configuratorTools`, но клиентский `copilotUiActionExecutor` / `actionConfirmStoreSync` знает только старые имена тулов — экран врача остаётся со старыми цифрами до F5. **Защита:** единый маппинг `domain -> store/RQ invalidation keys` в `uiSyncHint` (возвращается сервером в `tool_result` и `done`), плюс обязательный текстовый отчёт агента (ID, зубы, суммы, слоты) и `undoBatchId` в `done` SSE.
19. **Мина зависания ReAct после подтверждения `HARD_LOCK`:** если врач нажал «Подтвердить» в карточке `HARD_LOCK`, а клиент выполнил только одиночный вызов без `confirmed: true` для `crm_call` и не возобновил ReAct-цикл — многошаговый сценарий («поменяй цену -> пересчитай смету -> запиши пациента») обрывается на полуслове. **Защита:** `confirmAction` прокидывает `confirmed: true` + `runtimeMode` (`android_capacitor` включительно), сохраняет результат в `copilot_event_log` и при незавершённом плане автоматически отдаёт результат в следующий ход ReAct.
20. **Мина «раздутого вывода» (`Tool Output Explosion`):** один вызов чтения прайса/склада/пациентов без потолка способен вернуть 80 КБ JSON и мгновенно выжечь контекст и внимание модели (эффект *Lost in the Middle*). **Защита:** жёсткий структурный cap вывода тула (`maxChars` / `maxRows`), отсечение base64/SVG/HTML, явные поля `{ truncated: true, totalCount, nextCursor, filterHint }` и сжатие старых `role: "tool"` старше последних 2 ходов.

### 12.4. Сквозная архитектура Universal Agent Harness v2 (полный контур `UI ⇄ SSE/WS ⇄ Harness ⇄ PG18 / Electron / MCP`)

```mermaid
flowchart TB
    subgraph Clients["3 равноправных клиента (Browser · Mobile APK 390px · Electron Desktop)"]
        UI["Copilot UI: Live Stepper + Shimmer/Low-Spec + Collapsed Summary + Stop"]
        CTX["useCopilotContextBuilder (экран, пациент, зуб, визит <= 250 ток.)"]
        SYNC["copilotCrossDeviceSync + dente_clinic_outbox_v1 (afterSeq + HLC + WS)"]
    end

    subgraph Edge["Fastify API Perimeter (FORCE RLS + Staff Session + Runtime Attestation)"]
        AUTH["resolveRuntimeMode() (loopback + workstationId / device token — 0 подмены)"]
        SSE["SSE Stream (thinking, tool_call, tool_result+summaryRu, action_proposal, done+undoBatchId)"]
        WS["WS Room (orgId, userId, sessionId) — post-commit COPILOT_EVENT + Stop"]
        EVLOG["PG18 copilot_event_log (0354: atomic last_seq, runtime_mode, tainted_labels union)"]
    end

    subgraph Harness["Universal Agent Harness v2 (Provider-Agnostic)"]
        LOCK["Static Prefix Lock (Frozen Core 24/25/38 + 18-Domain Map) -> 85–92% Prompt Cache"]
        FOLD["Sanitizer: History Tool-Call Folding (PC->Mob) + Observation Masking (>2 turns) + [Смена устройства]"]
        T0["Tier 0 Fast-Path (< 2 мс, 0 ₽)"]
        LOOP["ReAct Loop + DoomLoop v2 (window=8, mutation epoch reset) + DSML Guard"]
        REPAIR["jsonrepair + MINE-1 Numeric Guard + Strict Zod -> Actionable Retry Feedback"]
        DISP["ToolDispatcher: Parallel Read (<=4 / low-spec 2) vs Serial Write + HARD_LOCK + TAINT_LOCK"]
    end

    subgraph Backends["Исполнители и провайдеры"]
        RELAY["Cloud Relay / BYOK (DeepSeek · Gemini · OpenRouter · Qwen · Local Ollama/vLLM)"]
        CRM["18 Доменов CRM (crm_discover + crm_call + configuratorTools + PG18 Undo Ledger)"]
        HW["Electron dente-hw-agent (TLS loopback: Windows OS, UIA, файлы, ККТ, on-demand скриншот)"]
        MCP["MCP Gateway (internal / external / local_stdio, taint-маркировка)"]
    end

    UI --> CTX --> AUTH
    SYNC <--> WS
    SYNC <--> EVLOG
    AUTH --> T0
    T0 -->|сложный запрос| LOCK --> FOLD --> LOOP
    LOOP <--> RELAY
    LOOP --> REPAIR --> DISP
    DISP -->|read/write + uiSyncHint| CRM
    DISP -->|desktop_native only| HW
    DISP --> MCP
    DISP --> EVLOG
    EVLOG -->|onTenantTxCommit| WS
    LOOP --> SSE --> UI
```

### 12.3. Сводка подключённых задач из `CRITIQUE.md` (`D-01..D-20`)

- **Уже поправлено в L1 (на верификации / готово к коммиту):** `D-02` + `D-03` (`budgetSigningService.ts`, `treatmentPlanDropoutService.ts` → SSOT `resolvePlanNetKopecks` + отказ при ошибке БД), `D-07` partial (`publicRouteIndex.ts` → `expiresAt` проверяется всегда по умолчанию; пеппер-миграция остаётся в очереди), `D-10` (`cryptoHelper.ts` → отклонение токенов без конечного `exp`, `14/14 PASS`), `D-11` (`tbankEacqAdapter.ts` → найден и исправлен дополнительный TS2367 баг `"paid"/"authorized"/"partially_refunded"` → `"succeeded"/"waiting_for_capture"/"partial_refunded"`!), `D-12` (`telegramDbSync.ts` → `throw error`, `6/6 PASS`).
- **Брошено в работу субагенту `Neon-17` (прямо сейчас):** `D-04` (`useRegister.ts`: `seedDemoData=false` по умолчанию + честный баннер офлайн-кабинета вместо фантомного success-тоста), `D-05` (`SterilizationBatchCycleModal.tsx`: запрет фабриковать `"ПРОЙДЕН"`/`completed` и мешать демо-записи в печать без API), `D-19` (`useDoctorShiftCloseModalLogic.ts`: расчёт выплаты в копейках end-to-end вместо `Math.round` рублей), `D-20` (`chairCostMarginCalculator.ts`: копейки до финальной маржи), `D-18` a11y (`MobileInventoryItemCard.tsx`: клавиатурная доступность `role="button"`/`tabIndex`/`onKeyDown`), + точное read-only досье с планом резки для **`D-01`** (`cashboxPaymentRoutes.ts` и приоритетные финансовые маршруты из 373 `allowClinicTokenWithoutStaff: true`) и **`D-13`** (`DENTAL_STATE_PERSISTENCE` в 23 прод-файлах).
- **Остаётся в очереди (крупные архитектурные/repo-волны):** `D-06` (4 PG-кластера в git ~3 939 файлов, `.git = 5.27 GB`, без LFS — нужна координация с расхождением `origin/main`!), `D-07` (pepper/HMAC ротация `publicRouteIndex`), `D-08`/`D-09` (`domainStoresBridge.ts` + `appLogic` god-bag), `D-14` (`154` прямых `location.hash =`), `D-15` (`68` `fallback={null}`, `2 891` `style={{`), `D-16` (зачистка мёртвых `optional_header` на мутациях), `D-17` (read-only сверка `pg_policies` vs `0000_baseline`/`0349`), `D-18` (`deploy/docker-compose.prod.yml:104-107`, `LeadFormModal.tsx`, `demo` предикат-дубль, `sessionRoutes.ts:113-126` demo-токены).

---

## 13. Протокол прозрачности действий и структурированных итогов (`AgentHarness-R4C`)

> **Продуктовый принцип:** врач у кресла обязан за 1–2 секунды понимать, *что именно и зачем* делает ассистент на каждом шаге, *что реально изменилось в базе данных*, к *каким выводам/результатам* пришёл агент, на *каких данных* основаны цифры и *что требует решения врача* — **без поломки потокового стриминга, без конфликта с `tool_calls` на дешёвых провайдерах и без визуального шума на простых ответах**.

### 13.1. Почему НЕ `response_format: { type: "json_object" }` на весь ответ
1. Единый JSON убивает потоковый рендер: врач смотрит на пустой экран 5–10 секунд до закрывающей `}`.
2. Часть OpenAI-совместимых провайдеров/шлюзов (дешёвые DeepSeek/Qwen/OpenRouter-модели) ломают одновременное использование `response_format: json_object` и `tools`.
3. Одна битая кавычка у слабой модели роняет весь ответ.

### 13.2. Четырёхслойный контракт прозрачности (`100%` стриминг, модель-агностичный, KV-cache safe)

| Слой | Механизм / контракт | Источник правды | Стоимость токенов |
|---|---|---|---|
| **1. Намерение шага (`reason_ru`)** | Опциональное короткое поле `reason_ru` (`<= 120` симв.) в схеме инструментов Frozen Core + `crm_call` (*«Проверяю историю зуба 36 и прошлые снимки, чтобы не дублировать пломбу»*). `toolDispatcher.ts` извлекает `reason_ru` **до** `.strict()`-валидации бизнес-аргументов и шлёт в `tool_start.narrationRu` (фолбэк на словарь + ключевые параметры, если модель опустила поле). | LLM (`tool_call`) + fallback | ~10–15 ток./шаг, `0` сброса KV-кэша |
| **2. Промежуточная заметка (`step_note`)** | Если на промежуточной итерации ReAct вместе с `tool_calls` модель выдала короткий текст (*«Нашёл 3 свободных слота, сверяю загрузку кресла 2»*), харнесс отправляет отдельное SSE-событие `step_note` прямо в таймлайн шагов — текст не склеивается в кашу с финальным ответом. | LLM (ReAct interim text) | `0` лишних токенов |
| **3. Детерминированный исход шага (`stepOutcome`)** | В `tool_end` сервер сам (из реального ответа PG18/API, **0 галлюцинаций модели!**) формирует структурированный объект: `{ status: "done" | "awaiting_confirm" | "error", whatDoneRu, chips?: string[], diff?: { before?: string; after?: string }, warnings?: string[], sources?: string[], priceBasisRu?: string, deepLink?: { label: string; target: string } }`. | Сервер (PG18 / API DTO) | **`0` токенов LLM** |
| **4. Структурированный итог раунда (`<<<TURN_SUMMARY: {...}>>>`)** | Основной ответ ассистента стримится обычным русским текстом. В хвосте (при `>= 1` шаге или клиническом разборе) модель дописывает компактный JSON-трейлер `<<<TURN_SUMMARY: {"findings":[...],"results":[...],"attention":[...],"sources":[...],"nextSteps":[...]}>>>`, который вырезается стриминговым парсером на лету (врач сырой JSON никогда не видит) и отдаётся отдельным SSE-событием `turn_summary` + сохраняется в `copilot_event_log`. При отсутствии/порче блока серверный `buildDeterministicTurnSummary` честно собирает `results`/`attention`/`sources` из `stepOutcome[]`. | LLM + серверный fallback | ~40–90 вых. ток. только при многошаговой работе |

### 13.3. Правила UX, плотности и кросс-девайсной синхронизации
1. **Нулевой шум на простых ответах (`8k`/`8ba`):** если `toolCallsCount === 0` и в `turn_summary` нет предупреждений — никаких лишних карточек/рамок, только чистый текстовый ответ.
2. **Прозрачная лента (`CopilotThinkingIndicator` + `CopilotExecutedStepsSummary`):**
   - Во время выполнения врач видит живой комментарий `narrationRu` (`reason_ru`), промежуточные `step_note` и завершённые `stepOutcome` (чипы «Зуб 36», «18 500 ₽», «Было → Стало», кликабельный переход `deepLink`).
   - Под финальным ответом — компактная структурированная карточка итога (**Выводы · Результаты · Требует внимания · Источники данных · Следующие шаги**), без двойных рамок-заборов, ровно `1` Primary CTA на экран, `0px` x-scroll на `390×844` Light/Dark (`2× flash ACCEPT`).
3. **Кросс-девайсность (`copilot_event_log`):** события `step_note`, `tool_end.stepOutcome` и `turn_summary` сохраняются в `copilot_event_log` (`payload_json`, `<= 32 KB`) и полностью восстанавливаются при открытии того же диалога с ПК или мобильного.
4. **Обязательные 6Г-тесты (`R4C`):**
   - стриминговый парсер `<<<TURN_SUMMARY: {...}>>>` при разрыве маркера между 2–3 SSE-чанками (0 утечки сырого JSON/маркера в текст врача!);
   - перехват `reason_ru` до `.strict()` Zod-валидации (инструменты не падают на лишнем ключе `reason_ru`!);
   - детерминированный `stepOutcome` на мутациях одонтограммы, записи, счёта (`*Kopecks` через `formatKopecksToRub`), `HARD_LOCK` и ошибке `403/409`;
   - серверный fallback `buildDeterministicTurnSummary` при обрыве/отсутствии трейлера от слабой модели;
   - `4-State PNG` (`1440×900` + `390×844` Light/Dark) + `2× flash ACCEPT`.



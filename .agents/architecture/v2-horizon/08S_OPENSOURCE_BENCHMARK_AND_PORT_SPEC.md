# Том 08S-OSS — Бенчмарк 11 open-source харнесс-решений GitHub (2025–2026) и спецификация портирования в DENTE CRM

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** архивный read-only бенчмарк `2026-12-22`; свежий статус AI harness (`B616` `7×` scoped `selectProviderKey`, `B624` `AiActionUndoBar`, `CopilotProtocolCard.test.tsx:24`, `A61-12`) — в [`08J`](./08J_AI_EVAL_FLYWHEEL_VOICE_CLINICAL_BENCHMARK_AND_ZERO_HALLUCINATION_ARCHITECTURE.md) и [`08S_LLM`](./08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md).
>
> **Синхронизация шапки `2026-12-30` (`HEAD = origin/main = 642519b37e`):** **архивный read-only бенчмарк `2026-12-22`**; актуальные статусы AI harness / `ai_hardcoded_domain_count=0` / `onDeviceStt` см. в [`AI_ASSISTANT_RULES.md`](../../AI_ASSISTANT_RULES.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
> **Статус:** Архитектурная спецификация разведки (`2026-12-22`, Neon-15, строго READ-ONLY по коду).
> **Связка:** Дополняет [`08S`](./08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md), [`08J`](./08J_AI_EVAL_FLYWHEEL_VOICE_CLINICAL_BENCHMARK_AND_ZERO_HALLUCINATION_ARCHITECTURE.md), [`08R`](./08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md), [`.agents/rules/ai_assistant.md`](../../rules/ai_assistant.md).
> **Обозначения доказательств:**
> - `[ПРОЧИТАНО]` — строка и поведение подтверждены прямым чтением файла DENTE в этой сессии.
> - `[ИЗ ВЕБ-ИСТОЧНИКА]` — факт, лицензия, версия, API-поле или путь взяты из результатов веб-поиска `2026-12-22` (с указанием исходного URL).
> - **Жёсткое ограничение поставки:** коммерческий SaaS + Desktop EXE (РФ, целевая машина клиники **4 ГБ ОЗУ + HDD**, Windows x64 + Linux Docker). Любой GPL/AGPL/SSPL, Python/Go-демон в поставке на ПК клиники или обязательная native C++ сборка (`node-gyp`) отсекаются.

---

## 0. Сверка фактического состояния `08S` (`HEAD 6463ca3dfe` + рабочее дерево)

Часть пунктов `08S §2` и `08S §9 P0` **уже частично реализована** в живом коде `[ПРОЧИТАНО]`, поэтому в этой спецификации закрытые части не выдаются за «дыры», а фиксируется точный остаток:

| Пункт `08S` | Факт в коде сейчас `[ПРОЧИТАНО]` | Статус |
|---|---|---|
| `H-01` (`includeAllOnMultiStep`) | `apps/api/src/ai/harness/sessionLifecycle.ts:404,478-485` уже замораживает `frozenRunTools` с `includeAllOnMultiStep: false`. Но первичный отбор по regex в `selectRelevantDentalTools` (`apps/api/src/ai/dentalTools/index.ts:279-288`) остался: при новой теме или смене сессии префикс `tools[]` всё ещё меняется. | **PARTIAL** (нужен Frozen Core из 14 тулов + `crm_discover`/`crm_call`) |
| `H-03` (`HARD_LOCK` / `TAINT_LOCKED` для 9 `manage_*`) | `apps/api/src/ai/harness/toolDispatcher.ts:94-122` содержит `HARD_LOCK_MULTIPLEXER_ACTIONS` для 8 из 9 мультиплексоров (нет `manage_staff_and_analytics`); `apps/api/src/ai/c1c4/untrustedDataGuard.ts:30-69` содержит все 9 и fail-closed логику. Но `sessionTaintMap` (`untrustedDataGuard.ts:9-12`) всё ещё только в RAM. | **PARTIAL** (нужна персистентность taint в PG18 + проверка `manage_staff_and_analytics`) |
| `H-04` (`rfPolicyRouter` + DeepSeek/OpenRouter + кэш-токены) | `apps/cloud-relay/src/services/rfPolicyRouter.ts:13-22,110-180,696-769` уже знает `deepseek`, `openrouter`, `gemini-4-*`, `qwen/qwen3.5-flash`, `z-ai/glm-5`, `moonshotai/kimi-k2`, off-peak тарифы DeepSeek, `cachedPromptTokens` и `reasoningTokens`. В `apps/cloud-relay/src/routes/aiGateway.ts:238-275` уже есть `extractUsageFromJsonObject`. Но найдено **5 новых багов** (см. §4). | **PARTIAL** (исправить 5 свежих багов биллинга/готовности/роутинга!) |
| `H-05` (`copilot_sessions` / `copilot_messages`) | `apps/api/src/db/schema/copilot.ts:17-75`: в `copilot_messages` всё ещё нет прямого `organization_id`, в `copilot_sessions` нет `last_seq`, `hlc_ts`, `run_status`, `tainted_labels`, `pending_draft_json`. `copilotSessionApi.ts:20-25` всё ещё предпочитает `crypto.randomUUID()`. | **OPEN** |
| `08J §6.2` (`aiPrivacyFirewall` `.limit(1)` и `/rf-gateway/`) | `apps/api/src/ai/privacy/aiPrivacyFirewall.ts:130-143` уже фильтрует `scopeType = "org"` + `scopeId = organizationId`, а `:414-419` пускает Sealed Relay в `rf_only` строго на `/rf-gateway/*`. Утечка `registeredSealedRelayHosts` (`:313-316`) **уже закрыта L1** (`BoundedTtlMap<string, true>({ maxEntries: 64, touchOnGet: false })`). | **FIXED** (`[ПРОВЕРЕНО: ЧИСТО]`) |

---

## 1. Сводная матрица 11 open-source эталонов (2025–2026)

| № | Проект (GitHub URL) | Лицензия (`2026`, коммерч. SaaS + EXE РФ) | Стек / RAM / Native-боль | Что реально сильнее, чем в DENTE `[ИЗ ВЕБ-ИСТОЧНИКА]` | Вердикт для DENTE |
|---|---|---|---|---|---|
| 1 | **OpenCode** (`anomalyco/opencode`, бывший `sst/opencode`) — https://github.com/anomalyco/opencode | **MIT** (чистая для коммерч. SaaS/EXE) `[ИЗ ВЕБ-ИСТОЧНИКА]` | TS / Bun; на клиенте не нужен | Единый цикл агента, правила прав `allow / deny / ask`, отдельная логика compaction (`packages/core/src/session/compaction.ts`), схема прав (`packages/core/src/v1/config/permission.ts`), детектор `doom_loop` (но в самом OpenCode открыта проблема, что 3 подряд одинаковых вызова пропускают цикл `A→B→A→B` — учтём это лучше!), различение `finish_reason: length` от невалидного JSON-аргумента. | **`PORT_PATTERN`** (переносим контракт прав `allow/deny/ask`, обработку `finish_reason: length`, compaction-бюджет и улучшенный детектор `A→B→A→B`; сам CLI/Bun не ставим) |
| 2 | **Cline** (`cline/cline`) — https://github.com/cline/cline | **Apache-2.0** (чистая для коммерч. SaaS/EXE) `[ИЗ ВЕБ-ИСТОЧНИКА]` | TS / VS Code / CLI / SDK | Гранулярная матрица `autoApprove` (чтение/правка/команды/MCP отдельно от master-тумблера), счётчик `consecutiveMistakeLimit` с остановкой и запросом к человеку (без бесконечного сжигания токенов), shadow-checkpoint с откатом состояния отдельно от истории диалога, структурированные diff-правки. | **`PORT_PATTERN`** (у DENTE уже есть более сильный `aiActionUndoLedger` с SHA-256 и PG18-блокировками; берём у Cline строгий `consecutiveMistakeLimit` с паузой и матрицу `autoApprove` на действия) |
| 3 | **Goose** (`aaif-goose/goose`, ранее `block/goose`, Linux Foundation AAIF) — https://github.com/aaif-goose/goose | **Apache-2.0** (чистая для коммерч. SaaS/EXE) `[ИЗ ВЕБ-ИСТОЧНИКА]` | Rust, нативные бинарники; тянет отдельный рантайм | Переносимые YAML/Markdown **Recipes** (аналог наших `SKILL.md` + `autoWiringRule`), первичная поддержка MCP-расширений с проверкой вредоносных пакетов при активации, режимы разрешений и песочницы для инструментов. | **`PORT_PATTERN`** (переносим формат Recipe/параметризации `agent_skills` и проверку безопасности при включении MCP; Rust-бинарь в Electron не тащим) |
| 4 | **Bifrost** (`maximhq/bifrost`) — https://github.com/maximhq/bifrost | **Apache-2.0** (чистая для коммерч. SaaS/EXE) `[ИЗ ВЕБ-ИСТОЧНИКА]` | Go, отдельный сервер/демон; не подходит для ПК клиники 4 ГБ ОЗУ | Единый OpenAI-compat LLM+MCP gateway, MCP Code Mode, виртуальные ключи с лимитами RPM/TPM и жёсткими USD-потолками, каскад провайдеров на `429`/`500–504`, точный hash-кэш и семантический кэш. | **`PORT_PATTERN`** (в `apps/cloud-relay` уже есть Zero-PHI прокси и `AiGatewayCostGuard`; добираем паттерны виртуальных ключей, каскадного failover на `429/5xx` и точного учёта `cached_tokens` / `cache_creation`; Go-демон на 4 ГБ ПК не ставим) |
| 5 | **Cloudflare MCP / Code Mode** (`cloudflare/mcp` + `@cloudflare/codemode` из `cloudflare/agents`) — https://github.com/cloudflare/mcp | **Apache-2.0** (`cloudflare/mcp`) / **MIT** (`@cloudflare/codemode`) `[ИЗ ВЕБ-ИСТОЧНИКА]` | TS + Cloudflare Workers V8 Isolate (не работает офлайн в Electron!) | Сведение тысяч API-эндпоинтов к `codemode.search()` + `codemode.describe()` + `execute()` в изоляте: модель пишет короткий JS/TS-план чтения против типизированной поверхности, а в контекст возвращается только итог. | **`PORT_PATTERN`** (берём сам паттерн `search/describe/execute` в `crm_discover` + `crm_batch_exec` Фазы P3; CF Dynamic Workers заменяем на QuickJS-WASM без сети и ФС) |
| 6 | **jsonrepair** (`josdejong/jsonrepair`, npm `3.15.0`) — https://github.com/josdejong/jsonrepair | **ISC** (разрешительная, эквивалент MIT/BSD) `[ИЗ ВЕБ-ИСТОЧНИКА]` | JS/TS, **0 зависимостей**, ~7.4 КБ min / **~2.9 КБ gzip**, чистый JS без native | Лечит висячие запятые, неэкранированные и одинарные/типографские кавычки, пропущенные скобки, обрезанный JSON, Python-константы (`None`/`True`/`False`), комментарии `//`/`/* */`, обёртки ```` ```json ````, JSONP, NDJSON и эллипсисы `...` — без хрупких regex. | **`INSTALL_NPM`** в `apps/api` (прямо сейчас в P0/P1; 0 native, ~2.9 КБ gzip!) |
| 7 | **OpenAI Codex CLI** (`openai/codex`) — https://github.com/openai/codex | **Apache-2.0** (чистая для коммерч. SaaS/EXE) `[ИЗ ВЕБ-ИСТОЧНИКА]` | Rust / TS CLI | Чёткое разделение `approval_policy` (`on-request`, `never`, `granular`) × `sandbox_mode` (`read-only`, `workspace-write`, `danger-full-access`), структурированный `apply_patch` вместо сырых shell-скриптов, автоматический `context compaction` с явным handoff-резюме. | **`PORT_PATTERN`** (развести политику подтверждения и песочницу прав в `desktop_ops`, а `replace_file_content` оформить по контракту `apply_patch` с проверкой границ разрешённых папок клиники) |
| 8 | **Vercel AI SDK** (`vercel/ai`) и **Pi** (`badlogic/pi-mono` / `earendil-works/pi`) — https://github.com/vercel/ai , https://github.com/badlogic/pi-mono | **Apache-2.0** (`vercel/ai`), **MIT** (`pi-mono`/`pi`) `[ИЗ ВЕБ-ИСТОЧНИКА]` | TS; `vercel/ai` тяжёлый как полный SDK-слой поверх нашего Relay | `vercel/ai`: контракт `experimental_repairToolCall` (хук перехвата `InvalidToolArgumentsError` / `NoSuchToolError` до падения цикла). `pi-mono` (`pi-ai`, `pi-agent-core`): единая структура `Usage { input, output, cacheRead, cacheWrite }`, потоковые события `thinking_delta` + `toolcall_*`, ветвящиеся JSONL-логи сессий, минималистичный цикл без bloat. | **`PORT_PATTERN`** (полный `vercel/ai` не ставим — он конфликтует с нашим Sealed Relay/152-ФЗ контуром; портируем интерфейс `repairToolCall`, нормализацию `cacheRead`/`cacheWrite` и событийный контракт стрима) |
| 9 | **QuickJS WASM**: `justjake/quickjs-emscripten` (`quickjs-emscripten-core` `^0.32.0` + `@jitl/quickjs-wasmfile-release-sync`) vs `@sebastianwessel/quickjs` (`3.1.0`) — https://github.com/justjake/quickjs-emscripten | **MIT** (оба пакета и обёртки) `[ИЗ ВЕБ-ИСТОЧНИКА]` | Чистый WebAssembly, **0 `node-gyp`**. `@jitl/quickjs-wasmfile-release-sync`: ~500–640 КБ `.wasm` (sync), `quickjs-emscripten-core`: ~1.3 МБ unpacked. `@sebastianwessel/quickjs` добавляет `memfs` (`^4.57.6`) и `rate-limiter-flexible` (`^11.1.1`). | Настоящая изоляция гостя без сети/ФС/глобалов Node: `runtime.setMemoryLimit(bytes)` (например, 16 МБ) и `runtime.setInterruptHandler(shouldInterruptAfterDeadline(...))` (например, 500 мс) убивают бесконечные циклы и OOM. Sync-вариант вдвое легче Asyncify (~1 МБ+ и ~40% медленнее). | **`INSTALL_NPM`** в `apps/api` (Фаза P3): ставить **`quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`**, а **`@sebastianwessel/quickjs` пропустить** (`SKIP` — нам не нужны `memfs` и TS-транспайлер для read-only `crm_batch_exec`) |
| 10 | **Voice/STT эталоны**: `pipecat-ai/pipecat`, `livekit/agents`, `salute-developers/GigaAM` (`GigaAM-v3`), `ggerganov/whisper.cpp` — https://github.com/pipecat-ai/pipecat , https://github.com/livekit/agents , https://github.com/salute-developers/GigaAM | **BSD-2-Clause** (`pipecat`), **Apache-2.0** (`livekit/agents`), **MIT** (`GigaAM-v3`, `whisper.cpp`) `[ИЗ ВЕБ-ИСТОЧНИКА]` | Python (`pipecat`), Python/Node + WebRTC-сервер (`livekit`), PyTorch/ONNX 290 МБ диск / **~1 050 МБ ОЗУ** (`GigaAM-v3` INT8, см. `catalog.ts:113-134`!), C++ (`whisper.cpp`) | `pipecat`/`livekit`: фреймовый конвейер с явным `barge-in` (мгновенная очистка буферов при перебивании), детектор конца реплики (VAD + turn detection), устойчивый reconnect. `GigaAM-v3`: лучший open-source RU ASR (на ПК >= 8 ГБ). `whisper.cpp`: быстрый CPU-HTTP fallback. | **`PORT_PATTERN`** для `pipecat`/`livekit` (в `GeminiBidiBridge` + `UnifiedAudioClient`); **`SKIP`** Python/LiveKit-серверов в поставке 4 ГБ; **`GigaAM-v3` и `whisper.cpp` уже интегрированы** по каталогу/HTTP (`catalog.ts`, `whisperCascade.ts`) |
| 11 | **MCP 2025–2026 + Lazy Proxies**: спека `2025-11-25` и `2026-07-28`, `voicetreelab/lazy-mcp`, `datolabs-io/mcp-toolsearch-proxy` — https://github.com/modelcontextprotocol | **MIT** (`lazy-mcp`, `mcp-toolsearch-proxy`) `[ИЗ ВЕБ-ИСТОЧНИКА]`; спека открытая (в `apps/api/package.json:33` уже стоит `@modelcontextprotocol/sdk ^1.32.2` `[ПРОЧИТАНО]`) | TS/Go; внешние прокси-демоны не нужны | Спека `2025-11-25`: Streamable HTTP, **ToolAnnotations** (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), OAuth 2.1 (RFC 9728 Protected Resource Metadata + RFC 8707 Resource Indicators), **Elicitation** (Form/URL), экспериментальные Tasks. Спека `2026-07-28`: stateless per-request метаданные вместо `initialize`-сессии, MRTR `input_required` elicitation, Tasks вынесены в расширение. `lazy-mcp` / `mcp-toolsearch-proxy`: ленивый поиск схем (-80–95% контекста). | **`PORT_PATTERN`** прямо поверх установленного `@modelcontextprotocol/sdk ^1.32.2` и существующего `clinic_mcp_servers` (`toolMode: "lazy"`). Внешние бинари прокси — **`SKIP`** |

---

## 2. Покомпонентный Diff по 10 подсистемам

### (а) Agent loop и бюджеты шагов
- **DENTE сейчас `[ПРОЧИТАНО]`:** `apps/api/src/ai/harness/sessionLifecycle.ts:408-425, 752-754` крутит `while (iteration < maxIterations)`, но при достижении предела выводит **захардкоженный текст** `maxIterations = 6` (`:754`), не проверяет `maxWallClockMs`, `maxRunCostMicroUsd` и `maxMalformedRetriesPerRun`, а все вызовы `tool_calls` исполняет последовательно (`for (const call of restoredToolCalls)` на `:675`).
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `anomalyco/opencode` различает `finish_reason === "length"` (обрезанный выход модели) и валидный `tool_calls` с ошибкой; `cline/cline` держит явный `consecutiveMistakeLimit`; `pi-agent-core` разделяет фазы потока и пакетный сбор вызовов.
- **Алгоритм переноса:**
  1. Заменить хардкод `:754` на `${maxIterations}` и добавить единый `RunBudgetTracker` (`maxToolSteps`: 6 `turbo` / 10 default / 14 `deep_reasoning`, `maxWallClockMs: 60_000`, `maxRunCostMicroUsd: 50_000`, `maxMalformedRetries: 2`).
  2. На `choice.finish_reason === "length"` **не** передавать обрезанный JSON в `executeDentalTool`: возвращать `TRUNCATED_TOOL_CALL` и просить модель разбить действие на более короткий батч (например, меньше зубов/позиций).
  3. Независимые read-only тулы в одном ответе модели (`isReadOnlyTool(name, args)` или MCP `annotations.readOnlyHint === true`) исполнять через `Promise.all` с лимитом `concurrency = 4` (короткие `runReadTx`, 0 PG TX во время LLM-вызова), сохраняя исходный порядок `tool_call_id` при записи в `history`. Мутации и `HARD_LOCK` остаются строго последовательными.

### (б) Ремонт JSON аргументов и структурированный «отлуп»
- **DENTE сейчас `[ПРОЧИТАНО]`:** `apps/api/src/ai/harness/toolDispatcher.ts:153-154` делает `safeParseToolArguments<Record<string, unknown>>(call) || {}`. `apps/api/src/ai/router/modelAdapters.ts:856-874` возвращает `null` при любой ошибке `JSON.parse` — и диспетчер **молча подставляет пустой `{}`** (включая карточку подтверждения `HARD_LOCK`!). Неизвестное имя тула не даёт `didYouMean`, а `zodToJsonSchema` (`apps/api/src/ai/dentalTools/types.ts:109-267`) не подходит под DeepSeek `strict: true` (не помечает опциональные поля в `required` как nullable).
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `josdejong/jsonrepair` (`3.15.0`, ISC, 0 deps, ~2.9 КБ gzip) + `vercel/ai` `experimental_repairToolCall` (`NoSuchToolError` / `InvalidToolArgumentsError` с явным возвратом исправленного вызова либо честным `null`!).
- **Алгоритм переноса:**
  1. Установить `jsonrepair` в `apps/api`. В `safeParseToolArguments` сначала пробовать `JSON.parse(raw)`, при сбое — `JSON.parse(jsonrepair(raw))` (строго с проверкой `typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)`). Флаг `repaired: true` логировать в метрики.
  2. Если `jsonrepair` не помог — **запрет `{}`!** Возвращать `role: "tool"` с `{ ok: false, code: "MALFORMED_TOOL_ARGUMENTS", retryable: true, error, rawPreview: raw.slice(0, 160), retryHint }`.
  3. Для неизвестного имени — `{ ok: false, code: "UNKNOWN_TOOL", requested, didYouMean: top3(editDistance + BM25) }`.
  4. Для Zod-ошибки — компактный массив до 5 нарушений `{ field, expected, received, allowedValues? }` + 1-строчная сигнатура нужного `domain.action`.
  5. В `zodToJsonSchema` добавить режим `strictMode: true` (для DeepSeek `/beta` и OpenAI Structured Outputs): **все** ключи из `properties` попадают в `required`, а опциональные оборачиваются в `anyOf: [schema, { type: "null" }]`, без `minLength/maxLength/pattern/minimum/maximum/format`. (Ограничения диапазонов дописываются в `description` и проверяются серверным Zod `.strict()`.)

### (в) Мульти-LLM `reasoning_content`, DSML-утечки и нормализация кэш-токенов
- **DENTE сейчас `[ПРОЧИТАНО]`:**
  - `sessionLifecycle.ts:649-655` сохраняет `reasoning_content` внутри цикла, но **не вырезает** старый `reasoning_content` из предыдущих пользовательских ходов `effectiveMessages` и **не подставляет `""`**, если в многошаговом reasoning-ходе DeepSeek поле потеряно.
  - `apps/api/src/ai/router/streamParser.ts:144-154` и `packages/shared/src/ai/reasoningStripper.ts:11-17` фильтруют только `<think>`, `<thought>`, `<reasoning>` — **нет защиты от DeepSeek `<｜DSML｜` / `<function_calls>`** утечки в `delta.content`!
  - `apps/api/src/ai/router/modelAdapters.ts:888-899` **не отправляет `stream_options: { include_usage: true }`** на стриминге и жёстко зажимает `max_tokens >= 4096` и `temperature: 0.2`.
  - `apps/api/src/ai/router/agentRouterCore.ts:465-484, 564-583, 963-982, 1194-1213` **выбрасывает `cached_tokens` и `reasoning_tokens`** при вызове `recordUsageFn` (хотя `aiQuotaService.ts:402,476-500` уже умеет сохранять `cachedPromptTokens`!).
  - `apps/cloud-relay/src/routes/aiGateway.ts:238-275` извлекает `cached_tokens`, `prompt_cache_hit_tokens`, `cachedContentTokenCount`, `cache_read_input_tokens`, но **пропускает `cache_creation_input_tokens`**; а `rfPolicyRouter.ts:762-768` применяет единую формулу `safePrompt - safeCached`, которая **ломает биллинг Anthropic** (где `input_tokens` не включает кэш-чтения и кэш-запись!) и не учитывает `reasoningTokens` и будущий множитель Gemini 4 `1.25×` на запись кэша.
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `badlogic/pi-mono` (`pi-ai`) хранит нормализованный объект `Usage { input, output, cacheRead, cacheWrite, reasoning }` и отделяет `thinking_delta` от `text_delta`; спецификация DeepSeek `2026` требует возвращать `reasoning_content` внутри одного user-хода (иначе HTTP 400) и чистить между разными ходами.
- **Алгоритм переноса:**
  1. Ввести `NormalizedTokenUsage = { uncachedInputTokens, cacheReadTokens, cacheWriteTokens, outputTokens, reasoningTokens }` в `@dental/shared`. Для Anthropic: `uncachedInputTokens = input_tokens`, `cacheReadTokens = cache_read_input_tokens`, `cacheWriteTokens = cache_creation_input_tokens`. Для OpenAI/DeepSeek/Gemini/OpenRouter: `uncachedInputTokens = max(0, prompt_tokens - cacheReadTokens)`.
  2. Передавать `stream_options: { include_usage: true }` для OpenAI-compat SSE-провайдеров (`deepseek`, `openai`, `openrouter`, `groq`, `gemini`), чтобы `aiGateway.ts` и `streamParser.ts` всегда получали точный usage в финальном чанке.
  3. В `StreamingReasoningFilter` (`reasoningStripper.ts`) и `streamParser.ts` добавить буферный детектор `<｜DSML｜` / `<function_calls>`: не отдавать сырые теги врачу, завершать ход маркером `MALFORMED_NATIVE_TOOL_CALL` и делать макс. 1 повтор.
  4. Ввести в `@dental/shared` таблицу `MODEL_CAPABILITIES` (`prefixCacheMode: "auto_disk" | "implicit_4k" | "explicit_ttl" | "none"`, `reasoningField`, `supportsStrictTools`, `supportsStreamIncludeUsage`, `forbidsTemperature`, `cacheWriteMultiplier` — с календарным порогом Gemini 4 `1.25×` с `2027-01-12`!).
  5. Прокидывать `cachedPromptTokens` и `reasoningTokens` из `agentRouterCore.ts` в `recordUsageFn` и `sessionLifecycle.ts` (`lastRecordedUsage`).

### (г) Анти-петля (Doom-Loop) и дедупликация мутаций
- **DENTE сейчас `[ПРОЧИТАНО]`:** `toolDispatcher.ts:133-134, 398-410` держит только счётчик `consecutiveFailures` (и мёртвое поле `lastFailedToolName`!), который сбрасывается любым успешным вызовом, не учитывает аргументы, не ловит `A → B → A → B`, не разрывает цикл (только дописывает строку `stuckDetectionWarning` через `Reflect.set`, мутируя объект ответа!). В `sessionLifecycle.ts:729-740` `seenConfirmationCalls` сравнивает сырую строку `call.function.arguments` (пробел или другой порядок ключей обходят защиту).
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `anomalyco/opencode` `doom_loop` + `cline/cline` `consecutiveMistakeLimit` (с учётом **известного бага OpenCode**, где проверка 3 подряд пропускает периодические циклы `A→B→A→B`!).
- **Алгоритм переноса:**
  1. `canonicalLoopKey = normalizeToolName(name) + "::" + sha256(stableSortJson(parsedArgs))` (функцию `stableSortValue` уже можно вынести из `aiUndoLedgerService.ts:51-74` в `@dental/shared` — Zero Bicycle!).
  2. Скользящее окно последних `8` вызовов в `ToolDispatcher`:
     - `2` одинаковых сбоя → обогащённый иммутабельный клон `{ ...toolResult, stuckWarning }` (без `Reflect.set` на исходном объекте!).
     - `3` одинаковых вызова в окне (неуспешных ИЛИ read-only с идентичным хэшем ответа — ловит и `A→A→A`, и `A→B→A→B`!) → **Circuit Break** (`code: "DOOM_LOOP_BROKEN"`, тул не запускается).
  3. Успешная мутация с тем же `canonicalLoopKey` внутри одного хода → `DUPLICATE_MUTATION_BLOCKED` + детерминированный `Idempotency-Key` (`UUIDv7` / хэш `(runId, callId)`).
  4. Для `seenConfirmationCalls` использовать `canonicalLoopKey` вместо сырой строки.

### (д) Контекстное сжатие, Observation Masking и обрезка выводов
- **DENTE сейчас `[ПРОЧИТАНО]`:** `packages/shared/src/ai/compactor/compactorTypesAndEntities.ts:136-142` задаёт `DEFAULT_COMPACTION_THRESHOLD = 15` (сообщений) и `DEFAULT_MAX_TOOL_OUTPUT_CHARS = 400`. `systemPromptBuilder.ts:288-344` всегда шлёт `MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE` и полный перечень тулов текстом (~21 КБ). Зато в `extractEntitiesFromDialogue` (`:263-294`) уже есть защита аллергий/соматики/FDI — здоровое зерно!
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `anomalyco/opencode` (`compaction.ts` + tool-type-aware truncation; важно не забывать про обрезку **аргументов** старых tool calls, о чём есть issue в OpenCode!) + `openai/codex` handoff-сводка + исследование JetBrains *Complexity Trap* из `08S §3`.
- **Алгоритм переноса:**
  1. Убрать обязательный триггер `15` сообщений для перетирания БД (`copilotMessageDb`).
  2. Детерминированный **Hybrid Observation Masking**: последние `4` хода — полностью (до `C1C4_SEMANTIC_PRUNER_MAX_TOKENS`), старые `role: "tool"` (> 300 симв.) и гигантские `tool_calls.arguments` (> 600 симв.) заменяются 1-строчным дескриптором `[masked: tool=<name> ok=<bool> count=<n> ids=<...> event_seq=<seq>]`.
  3. Вынести `MULTIMODAL_STUDY_INTERPRETATION_DIRECTIVE` и доменные протоколы (`systemPromptBuilder.ts:29-45, 119-153`) в lazy `SKILL.md` (`read_skill`), убрав дублированный список тулов из `:310-340`.
  4. LLM-сводка включается **только** при `>= 75%` лимита окна с жёстким выносом неприкосновенного блока (`patientId`, аллергии, `*Kopecks`, FDI, `tainted_labels`).

### (е) Lazy MCP, `ToolAnnotations`, OAuth 2.1 и пул соединений
- **DENTE сейчас `[ПРОЧИТАНО]`:** `apps/api/package.json:33` уже содержит `@modelcontextprotocol/sdk ^1.32.2`, в `clinic_mcp_servers` (`c1c4AiConfigurator.ts:205`) по умолчанию `toolMode: "lazy"`. Но:
  - `apps/api/src/ai/c1c4/mcpClientPool.ts:327-331` **выбрасывает `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), `outputSchema` и `title`** при `listTools()`.
  - `withConnectedMcpClient` (`mcpClientPool.ts:107-294`) не пулит соединения: **на каждый вызов** создаёт новое соединение / спавнит дочерний процесс `desktop_stdio`, читает весь бинарник через `fs.readFile` в RAM (`:65`) и убивает процесс в `finally`.
  - `c1c4Tools.ts:232-560` держит **7 отдельных MCP-тулов** в общем каталоге вместо 1 компактного `mcp_gateway`.
  - `capabilities: {}` (`mcpClientPool.ts:117`) не поддерживает `elicitation` и `tasks`. Нет OAuth 2.1 / RFC 9728 discovery (только статичный `Bearer` / `X-MCP-Secret` на `:222-226`).
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** MCP `2025-11-25` + `2026-07-28` + `voicetreelab/lazy-mcp` (MIT) + `datolabs-io/mcp-toolsearch-proxy` (MIT) + `aaif-goose/goose` (проверка безопасности при активации).
- **Алгоритм переноса:**
  1. Расширить `McpCachedToolSummary` (`c1c4AiConfigurator.ts:22-26`) полями `title?`, `outputSchema?`, `annotations?: { readOnlyHint?, destructiveHint?, idempotentHint?, openWorldHint? }`.
  2. Правило fail-closed безопасности в `ToolDispatcher`: если внешний MCP-тул имеет `destructiveHint === true`, **либо не указал `readOnlyHint: true`**, он автоматически требует `confirmation_required` (как `HARD_LOCK`), а под `tainted_labels` блокируются все вызовы без явного `readOnlyHint: true`.
  3. Свести 7 тулов `c1c4Tools.ts` к 1 мета-тулу `mcp_gateway({ action: "catalog" | "search" | "inspect" | "call" | "list_resources" | "read_resource" | "get_prompt" })`.
  4. Реализовать потоковый `SHA-256` (`fs.createReadStream` → `crypto.createHash("sha256")`) вместо `fs.readFile` (`mcpClientPool.ts:65`) и настоящий idle-пул соединений для `cloud_streamable_http` / `desktop_stdio` (лимит `maxIdle = 4`, `idleTtlMs = 60_000`, чистка при `graceful shutdown`).
  5. Добавить поддержку `input_required` / Elicitation (мапится в существующую HITL-карточку врача, **запрет** передачи паролей/API-ключей через Form Mode — для секретов только существующий `SecretInputSheet`!). В P2/P3 — поддержка OAuth 2.1 RFC 9728/8707 для сторонних облачных MCP.

### (ж) Code Mode: read-only QuickJS-WASM песочница (`crm_batch_exec`)
- **DENTE сейчас `[ПРОЧИТАНО]`:** не реализована (в `08S §4.2` запланирована в P3). Зато в `apps/api/package.json` нет `node-gyp`-конфликтов для WASM.
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `@cloudflare/codemode` (`search()` + `execute()`) + `justjake/quickjs-emscripten` (`quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`, MIT, ~500–640 КБ `.wasm`, без `memfs` из `@sebastianwessel/quickjs`).
- **Алгоритм переноса (строго Фаза P3):**
  1. Создаётся одноразовый `QuickJSRuntime` на вызов (`sync`, не `asyncify` — вдвое меньше RAM и быстрее).
  2. Лимиты: `runtime.setMemoryLimit(16 * 1024 * 1024)` (16 МБ), `runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 500))` (500 мс), 0 `fetch`/`fs`/`process`/`setTimeout`.
  3. Пробрасываются **только** типизированные синхронные функции над предзагруженными `crm.read.*` выборками (либо двухфазный план `{ fetches[], reducerJs }`, чтобы не тащить Asyncify в WASM!). На выходе — жёсткий лимит `<= 800` ток. JSON.
  4. Мутации денег, карты, планов и документов через JS **физически не экспортируются** — все изменения идут только через `crm_call` с `HARD_LOCK` и аудитом.

### (з) Права (`trustLevel`), `approval_policy`, Checkpoints и `ai_action_undo_ledger`
- **DENTE сейчас `[ПРОЧИТАНО]`:**
  - `aiUndoLedgerService.ts` **превосходит** простые файловые shadow-git чекпойнты Cline по строгости (SHA-256 `expectedAfterHash`, `locked_by_sign`, `locked_by_payment`, `skipped_manual_override`, `ORDER BY entity_id ASC, id ASC FOR UPDATE`).
  - Но в `aiUndoLedgerService.ts:638-640` найден **критичный баг** тихого обнуления `BIGINT`-цен при сериализации строкой; `:652-672` и `:673-698` неполно откатывают `update` для `patient_invoices`, `appointments` и `visits`.
  - В `toolDispatcher.ts:94-108` пропущен `manage_staff_and_analytics`, и нигде не вызывается `post_tool_call` хук (`:326-365`).
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `anomalyco/opencode` (`allow | deny | ask` по паттернам `domain.action`) + `openai/codex` (разделение `approval_policy` × `sandbox_mode` + `apply_patch`).
- **Алгоритм переноса:**
  1. Исправить `aiUndoLedgerService.ts`: ввести `parseKopecksBigInt(val)` (поддержка `bigint | number | decimal string`, fail-closed при мусоре — без тихого `0n`!), добавить полный откат `patient_invoices` update, `appointments` (`startsAt`, `endsAt`, `status`, `doctorUserId`), `visits` (`status`).
  2. Перевести `HARD_LOCK` и `granularPermissions` на единую декларативную матрицу OpenCode-стиля `PermissionRule = { toolPattern, actionPattern?, mode: "allow" | "ask" | "deny" }`, причём `platform_immutable` (`refund`, `sign_ukep`, `delete_study`, `send_staff_chat_message` под taint, `desktop_ops` shell) нельзя перевести в `"allow"`.
  3. Для `desktop_ops` развести `sandboxMode: "read_only" | "clinic_dropzone_write" | "full_workstation"` по модели Codex.
  4. Подключить `evaluateAgentHooks("post_tool_call", ...)` после исполнения тула с жёстким `hookExecutionDepth <= 1`.

### (и) Голос: Gemini Live BiDi, barge-in, VAD, reconnect и локальный fallback
- **DENTE сейчас `[ПРОЧИТАНО]`:**
  - `apps/api/src/speech/geminiBidi/bidiConnectionManager.ts:514-567` **не обрабатывает** `goAway`, `sessionResumptionUpdate` (`newHandle`), `serverContent.interrupted` (barge-in), `usageMetadata`.
  - `:784-798` отправляет `clientContent: { turnComplete: true }` вместо `realtimeInput: { audioStreamEnd: true }` при паузе/остановке потока.
  - `:639` при окончательном обрыве после `maxRetries` **не вызывает `finalizeActiveGuard(false)`** (резервация квоты висит до TTL!).
  - В `apps/api/src/speech/geminiLiveStt.ts` живёт **второй параллельный дубль** Gemini Live с лимитом `300` чанков без байтового потолка (`300 × 2 МБ = 600 МБ` RAM!), без `recordAiUsage` и без `releaseAiQuotaReservation`.
  - `apps/api/src/speech/onDeviceStt/catalog.ts:113-134` уже грамотно блокирует `gigaam-v3-onnx-int8` (`~1 050 МБ` ОЗУ) на ПК `<= 4 ГБ`.
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `pipecat-ai/pipecat` / `livekit/agents` (мгновенный barge-in с очисткой очередей и отменой воспроизведения, семантический turn detection поверх VAD) + Gemini Live API (`sessionResumption`, `goAway`, `contextWindowCompression`, `realtimeInputConfig.automaticActivityDetection`, `realtimeInput.audioStreamEnd`).
- **Алгоритм переноса:**
  1. Расширить `bidiServerMessageSchema` и `parseBidiServerMessage` (`bidiConnectionManager.ts:59-184`) полями `goAway`, `sessionResumptionUpdate.newHandle`, `serverContent.interrupted`, `usageMetadata`.
  2. В `buildBidiSetupFrame` включать `sessionResumption: { handle }`, `contextWindowCompression: { slidingWindow: {} }` (снимает потолок 15 мин для длинных консультаций!) и `realtimeInputConfig.automaticActivityDetection` (подстройка тишины/порога под шум турбины!).
  3. При получении `goAway` выполнять бесшовный handoff на новый сокет с `sessionResumption.handle` без потери транскрипта. При `interrupted` — мгновенный сброс выходной очереди.
  4. На окончательном `close` (`:639`) гарантированно вызывать `finalizeActiveGuard(this.guardConnectedAtMs !== null)`. При паузе потока слать `realtimeInput: { audioStreamEnd: true }`.
  5. Вывести дубликат `geminiLiveStt.ts` из эксплуатации (2FP перед `git rm` в рамках Neon-14/16!), оставив один SSOT `GeminiBidiBridge`.
  6. В `useUnifiedDictation.ts:163-164` исправить подпись `activeProviderLabel`: показывать `"Потоковая диктовка"` только когда `geminiReady === true` (для `whisperReady` — `"Серверное распознавание"`).

### (к) Multi-Provider Relay, key-pool, fallback и учёт себестоимости
- **DENTE сейчас `[ПРОЧИТАНО]`:** `apps/cloud-relay/src/routes/aiGateway.ts` + `rfPolicyRouter.ts` уже имеют сильную базу (Zero-PHI, anti-SSRF, ed25519, per-device RPM/TPM, streaming drain backpressure, `DEFAULT_ALLOWED_MODELS` с DeepSeek/Gemini 4/Qwen/GLM/Kimi). Но есть 5 свежих багов (§4 №2–№5) + в `agentRouterCore.ts:459-474` переключение модели на 2-й итерации ReAct после 429 **сбрасывает весь KV-кэш префикса** без фиксации события `cache_invalidated_failover`.
- **Лучший OSS-паттерн `[ИЗ ВЕБ-ИСТОЧНИКА]`:** `maximhq/bifrost` (единый failover-каскад с сохранением контракта, точный учёт виртуальных ключей и жёсткие лимиты, освобождение резерва при любом non-2xx/abort).
- **Алгоритм переноса:**
  1. Исправить `isReadinessOk()`, `case "openrouter"`, `releaseReservation()` в `finally`, типизацию `finalUsage` в SSE-ветке и Anthropic/Gemini4/reasoning формулу в `estimateCostMicroUsd` (§4 №2–№5).
  2. Добавить на уровне `apps/cloud-relay` fallback-цепочку **внутри одного запроса** (строго для одинакового `rf_only`/`anonymized_cloud` класса: например, `deepseek-flash → qwen/qwen3.5-flash` только на `429/502/503/504`, с честным заголовком `x-dente-fallback-model` и `x-dente-cache-hit`).
  3. В `agentRouterCore.ts`: при ротации между моделями внутри ReAct логировать `cache_reset: true`, чтобы телеметрия `08S §11.3` не путала падение кэш-хита от `429` с поломкой префикса.
  4. Добавить провайдеров `deepseek` и `openrouter` в `modelAdapters.ts:641-648, 758-804`, исправить `isGroqModel` (`qwen/*` не равен Groq!), убрать `"User-Agent": "opencode/1.18.25"` (`modelAdapters.ts:833`).

---

## 3. Безопасный минимум `npm install` (Windows x64 + Linux Docker + Electron + 4 ГБ ОЗУ)

| Пакет | Куда ставить | Версия / Лицензия | Вес / Зависимости | `node-gyp` / Native C++? | Решение |
|---|---|---|---|---|---|
| **`jsonrepair`** | `apps/api` | `^3.15.0` / **ISC** `[ИЗ ВЕБ-ИСТОЧНИКА]` | ~7.4 КБ min / **~2.9 КБ gzip**, **0 deps** | **Нет** (чистый JS/ESM) | **СТАВИТЬ СЕЙЧАС (P0/P1)** |
| **`quickjs-emscripten-core`** + **`@jitl/quickjs-wasmfile-release-sync`** | `apps/api` | `^0.32.0` / **MIT** `[ИЗ ВЕБ-ИСТОЧНИКА]` | ~1.3 МБ JS (unpacked) + ~500–640 КБ `.wasm` (sync; `0` MB RAM пока не вызван) | **Нет** (чистый WebAssembly) | **СТАВИТЬ В P3** (только для `crm_batch_exec`; не тащим в `apps/web` и `apps/cloud-relay`!) |
| **`@modelcontextprotocol/sdk`** | `apps/api` | `^1.32.2` *(уже стоит!)* `[ПРОЧИТАНО]` | уже в `apps/api/package.json:33` | Нет | **ПЕРЕИСПОЛЬЗОВАТЬ** (не ставить `lazy-mcp` или второй SDK) |
| **`@sebastianwessel/quickjs`** | — | `3.1.0` / MIT `[ИЗ ВЕБ-ИСТОЧНИКА]` | тянет `memfs ^4.57.6` + `rate-limiter-flexible ^11.1.1` + TS-транспайлер | Нет | **`SKIP`** (лишняя поверхность атаки и вес для read-only `crm_batch_exec`) |
| **`@cloudflare/codemode`** | — | MIT `[ИЗ ВЕБ-ИСТОЧНИКА]` | рассчитан на Cloudflare Workers Dynamic Isolate | N/A | **`SKIP`** (не работает автономно в clinic LAN/Electron) |
| **`vercel/ai`**, **`langgraph`**, **`langchain`** | — | Apache-2.0 / MIT | тяжёлая обвязка, дублирует `agentRouterCore` + 152-ФЗ `AiPrivacySession` | Нет | **`SKIP`** (портируем только паттерн `repairToolCall` и `Usage`) |
| **`maximhq/bifrost`**, **`livekit/agents`**, **`pipecat-ai/pipecat`**, **`aaif-goose/goose`** (бинари/демоны) | — | Apache-2.0 / BSD-2 | Отдельные Go/Python/Rust-процессы + WebRTC (`+80–400 МБ` RAM, антивирусы Windows, усложнение инсталлятора и оффлайна!) | Да / бинарники | **`SKIP` в поставке клиники** (`apps/desktop` / `apps/api` на 4 ГБ ОЗУ + HDD!). В облаке (`vps`) `Bifrost` допускается только при >1 000 клиник, сейчас хватает нашего лёгкого Node `apps/cloud-relay` |

**Распределение по пакетам монорепо:**
- `apps/api`: `jsonrepair` (P0/P1) + `quickjs-emscripten-core` & `@jitl/quickjs-wasmfile-release-sync` (P3).
- `apps/cloud-relay`: **`0` новых npm-зависимостей** (весь фикс чистым TypeScript!).
- `apps/web` и `apps/desktop`: **`0` новых npm-зависимостей** (не утяжеляем cold-start бандл 644 КБ и APK!).

---

## 4. Топ-11 скрытых багов и дыр в живом коде DENTE (НЕ описанных в `08S` раньше)

Все позиции проверены прямым чтением `[ПРОЧИТАНО]`:

1. **[P0 — Потеря денег при откате] `apps/api/src/ai/harness/aiUndoLedgerService.ts:269-271, 638-640`:**
   `BigInt(asNumberOrDefault(before.priceKopecks, 0))` — если JSONB вернул `BIGINT` строкой (например `"1500000"`), `typeof val === "number"` ложно и цена, `unitPriceKopecks` и `discountKopecks` **тихо обнуляются в `0n`!** Дополнительно: `patient_invoices` (`:652-672`) при `operationKind === "update"` не восстанавливает строки, но помечает запись `"reverted"` (`:736`); `appointments` (`:684-696`) игнорирует `startsAt`/`endsAt`/`status`/`doctorUserId`; `visits` (`:604-618`) игнорирует `status`.
2. **[P0 — Ошибка биллинга Anthropic / reasoning / Gemini 4] `apps/cloud-relay/src/services/rfPolicyRouter.ts:762-768, 1127-1135` + `apps/cloud-relay/src/routes/aiGateway.ts:254-265`:**
   Для Anthropic `input_tokens` **не включает** `cache_read_input_tokens` и `cache_creation_input_tokens`, поэтому `uncachedPrompt = safePrompt - safeCached` занижает/обнуляет счёт; `cache_creation_input_tokens` вообще не парсится и не тарифицируется; `reasoningTokens` не передаётся в `estimateCostMicroUsd` из `recordUsage` (`:1127-1135`) и не учитывается в формуле (`:696-769`).
3. **`[ПРОВЕРЕНО: ЧИСТО — ложная тревога снята L1]` `apps/cloud-relay/src/routes/aiGateway.ts:1106-1609`:**
   `this.costGuard.releaseReservation(budgetReservation)` **уже находится в `finally` (`:1608`)**, покрывающем `return` на `3xx`, `4xx/5xx`, `0`-байт SSE и обрыв клиента (`aiGateway.ts:1106-1609`). Повторный фикс не требуется.
4. **[P1 — Ложный `503` на `/ready`] `apps/cloud-relay/src/routes/aiGateway.ts:453-468`:**
   `isReadinessOk()` проверяет ключи Gemini, OpenAI, Anthropic, Groq, Yandex, GigaChat, SaluteSpeech, но **забывает `deepseekApiKey`/`DEEPSEEK_API_KEY` и `openrouterApiKey`/`OPENROUTER_API_KEY`** — DeepSeek-only/OpenRouter-only Relay отвечает `503` на проверку готовности!
5. **[P1 — Поломка кастомного `openrouterBaseUrl`] `apps/cloud-relay/src/services/rfPolicyRouter.ts:517-525`:**
   `buildProviderEndpointUrl` не имеет `case "openrouter"` и падает в `default: ${cleanBase}/chat/completions` вместо `/api/v1/chat/completions` (HTTP 404).
6. **[P1 — Потеря кэш-метрик в API и на SSE] `apps/api/src/ai/router/agentRouterCore.ts:465-484, 564-583, 963-982, 1194-1213` + `apps/api/src/ai/router/modelAdapters.ts:888-899` + `aiGateway.ts:1179`:**
   `recordUsageFn` не передаёт `cachedPromptTokens` и `reasoningTokens` (хотя `aiQuotaService.ts:402,476-500` уже сохраняет `cachedPromptTokens`), а `buildChatPayload` не шлёт `stream_options: { include_usage: true }` → на стриминге `finalUsage` остаётся `null` и Relay тарифицирует по грубой оценке `streamedBytes / 8` без кэш-скидки! В `aiGateway.ts:1179` тип `finalUsage` также сужен и теряет `cachedPromptTokens`/`reasoningTokens`.
7. **[P1 — Несовместимость DeepSeek `strict: true` с `zodToJsonSchema`] `apps/api/src/ai/dentalTools/types.ts:144-156, 188-193`:**
   Конвертер ставит `additionalProperties: false`, но в `required` кладёт только обязательные поля — для `strict: true` на `api.deepseek.com/beta` все поля в `properties` обязаны быть в `required` (с nullable типом для опциональных), иначе API ответит `HTTP 400`.
8. **[P1 — Дыры `modelAdapters.ts` по DeepSeek/OpenRouter и мусорный UA] `apps/api/src/ai/router/modelAdapters.ts:641-648, 723, 758-804, 833, 886-899`:**
   `validateUniversalApiKeyLive` не знает `openrouter` (уходит на `api.openai.com` с `gpt-4o-mini`!), `resolveEffectiveKeys` пропускает `deepseek`/`openrouter`, `isGroqModel` ошибочно перехватывает `qwen/*` как Groq, `:833` шлёт чужой заголовок `"User-Agent": "opencode/1.18.25"`, а `:889` принудительно ставит `max_tokens >= 4096` и `temperature: 0.2` даже для быстрых/reasoning-моделей.
9. **[CLOSED — ПРОВЕРЕНО ПОСЛЕ ФИКСА L1] `apps/api/src/ai/privacy/aiPrivacyFirewall.ts:313-316`:**
   Ранее был `new Set<string>()` без лимита; на повторной сверке подтверждён перевод на `BoundedTtlMap<string, true>({ maxEntries: 64, touchOnGet: false })` — в очередь правок НЕ включать.
10. **[P1 — MCP без пула, без `annotations` и с `fs.readFile` на бинарнике] `apps/api/src/ai/c1c4/mcpClientPool.ts:65, 107-294, 327-331` + `apps/api/src/db/schema/c1c4AiConfigurator.ts:22-26`:**
    Каждый вызов MCP открывает новое соединение / спавнит новый процесс `desktop_stdio`, читает весь бинарник в RAM (`fs.readFile`) для SHA-256 и отбрасывает `annotations` (`readOnlyHint`/`destructiveHint`/`idempotentHint`), `outputSchema` и `title` при discovery.
11. **[P1 — Утечка квот и памяти в Speech + отсутствие `goAway`/barge-in] `apps/api/src/speech/geminiBidi/bidiConnectionManager.ts:514-567, 639, 784-798` + `apps/api/src/speech/geminiLiveStt.ts:326-330, 622-626` + `apps/web/src/hooks/useUnifiedDictation.ts:163-164`:**
    `bidiConnectionManager` не обрабатывает `goAway`, `sessionResumptionUpdate`, `interrupted`, `usageMetadata`, шлёт `turnComplete` вместо `audioStreamEnd: true` и теряет вызов `finalizeActiveGuard(false)` на терминальном `close` (`:639`). Дубль `geminiLiveStt.ts` буферизует до `300 × 2 МБ = 600 МБ` RAM и не освобождает/не фиксирует квоту. `useUnifiedDictation.ts:163-164` пишет «Потоковая диктовка» даже при активном batch-Whisper.
12. **[P2 — Диспетчер, хуки и клиентский API] `apps/api/src/ai/harness/toolDispatcher.ts:94-108, 326-365, 399-410` + `sessionLifecycle.ts:459-474, 729-740` + `apps/web/src/store/copilotSessionApi.ts:20-25, 48-53`:**
    `HARD_LOCK_MULTIPLEXER_ACTIONS` (`:94-108`) содержит **8 из 9** мультиплексоров — `manage_staff_and_analytics` действительно отсутствует (подтверждено повторным чтением `:94-108`; сейчас его единственная мутация `send_staff_chat_message` защищена только в `TAINT_LOCKED_MULTIPLEXER_ACTIONS`, но НЕ в `HARD_LOCK` при `trustLevel: "autonomous"`!); `lastFailedToolName` (`:134,400`) — мёртвое поле; `Reflect.set(toolResult, ...)` мутирует чужой объект; `post_tool_call` хук никогда не вызывается; mid-turn смена модели (`sessionLifecycle.ts:459-474`) не помечает сброс KV-кэша в телеметрии; `seenConfirmationCalls` хэширует сырой JSON; `copilotSessionApi.ts:20-25` всё ещё предпочитает `crypto.randomUUID()`, а `:48-53` делает слепой `as T`.

### `[ПРОВЕРЕНО: ЧИСТО, ДЕФЕКТОВ НЕТ]`
- `apps/api/src/ai/privacy/aiPrivacyFirewall.ts:313-316` — `registeredSealedRelayHosts` уже переведён на `BoundedTtlMap<string, true>({ maxEntries: 64, touchOnGet: false })`.
- `apps/api/src/ai/harness/reactFallbackRunner.ts` — честный отказ без клинических мутаций при недоступности LLM.
- `apps/api/src/ai/harness/aiUndoLedgerService.ts:76-79, 250-536, 763-775` — оптимистичный SHA-256, `locked_by_sign`, `locked_by_payment`, `skipped_manual_override`, `ORDER BY entity_id ASC, id ASC FOR UPDATE`.
- `apps/api/src/ai/privacy/aiPrivacyFirewall.ts:130-143, 414-419` — чтение `clinicSettingsV2` ограничено `scopeType = "org"` + `scopeId = organizationId`; Sealed Relay в `rf_only` пускается строго на `/rf-gateway/*`.
- `apps/api/src/ai/c1c4/mcpHubService.ts:368-423` — импорт `mcp_config.json` переносит все секреты в `ClinicSecretVaultService` до записи строки в БД.
- `apps/api/src/ai/c1c4/mcpClientPool.ts:246-252` — HTTP-редирект блокируется при наличии секрета из сейфа.
- `apps/api/src/speech/geminiBidi/audioStreamer.ts:70-115` — проверка длины base64 до аллокации и ограниченный FIFO-буфер.
- `apps/api/src/speech/whisperCascade.ts:50-153, 819-832, 1020-1024` — фильтр галлюцинаций Whisper и гарантированный `releaseAiQuotaReservation` в `finally`.
- `apps/api/src/ai/router/agentRouterCore.ts:386-388, 729-737` — освобождение резерва квоты при исключении.
- `apps/api/src/ai/dentalTools/types.ts:196-206` — `zodToJsonSchema` уже не эмитит `minLength`/`maxLength`/`pattern`/`minimum`/`maximum`.

---

## 5. Точный порядок портирования (связка с `08S §9` P0–P3 и волнами `Neon-13 / Neon-14 / Neon-16`)

| Фаза / Волна | Конкретный состав правок (без гадания) | Затрагиваемые файлы | Проверка (DoD) |
|---|---|---|---|
| **P0+ (дополнение к `Neon-13` — Stop the Bleeding, 0 DDL)** | 1) Фикс `aiUndoLedgerService.ts` (`parseKopecksBigInt` + полные откаты `invoices/appointments/visits`). 2) Фикс 5 багов `cloud-relay`: `isReadinessOk()`, `case "openrouter"`, `releaseReservation()` на `3xx/4xx/5xx/abort/0-byte`, Anthropic `cache_read`/`cache_creation` + `reasoningTokens`, тип `finalUsage`. 3) `agentRouterCore.ts` проброс `cachedPromptTokens`/`reasoningTokens`, `modelAdapters.ts` `stream_options.include_usage`, `openrouter`/`deepseek` ветки, снос `"opencode/1.18.25"` UA, фикс `isGroqModel`. 4) `manage_staff_and_analytics` (`send_staff_chat_message`) в `HARD_LOCK_MULTIPLEXER_ACTIONS`, `copilotSessionApi.ts` → `generateUuidV7()`. *(Примечание: `aiPrivacyFirewall.ts:313` уже закрыт L1!)* | `aiUndoLedgerService.ts`, `aiGateway.ts`, `rfPolicyRouter.ts`, `agentRouterCore.ts`, `modelAdapters.ts`, `toolDispatcher.ts`, `copilotSessionApi.ts` | Юнит-тесты: string-BIGINT undo не обнуляет цену; `/ready` = 200 с одним `DEEPSEEK_API_KEY`; 500/429 освобождает бронь квоты; Anthropic/DeepSeek/Gemini 4 тест биллинга с `cacheWrite`/`cacheRead`/`reasoning` |
| **P1 (`Neon-13/14` — Frozen Core + `jsonrepair` + MCP Annotations + Doom-Loop v2, 0 DDL)** | 1) `npm i jsonrepair -w @dental/api` + конвейер ремонта/`MALFORMED_TOOL_ARGUMENTS`/`UNKNOWN_TOOL`/`INVALID_TOOL_ARGS` + `strictMode` в `zodToJsonSchema`. 2) `streamParser.ts` + `reasoningStripper.ts`: DSML guard (`<｜DSML｜`). 3) `Doom-Loop v2` (скользящее окно 8, `A→B→A→B`, иммутабельный результат, `post_tool_call`, параллельные read-only `concurrency=4`, `finish_reason: length`, `${maxIterations}`). 4) `MODEL_CAPABILITIES` + `NormalizedTokenUsage` + чистка `reasoning_content` между user-ходами. 5) 14 Frozen Core + `crm_discover`/`crm_call` + `mcp_gateway` + `Hybrid Observation Masking` + lazy `SKILL.md` (из `08S §4, §9`). 6) `mcpClientPool.ts`: `annotations`/`outputSchema`/`title`, потоковый SHA-256, idle-пул; fail-closed подтверждение без `readOnlyHint: true`. | `apps/api/package.json`, `modelAdapters.ts`, `toolDispatcher.ts`, `sessionLifecycle.ts`, `streamParser.ts`, `reasoningStripper.ts`, `dentalTools/types.ts`, `c1c4/mcpClientPool.ts`, `c1c4/c1c4Tools.ts`, `systemPromptBuilder.ts`, `domainCatalog.ts` | `kvPrefixByteLock` (`cacheHit >= 80%`), холодный вход `<= 5 800` ток., `jsonrepair` тест на обрезанный/Python/markdown JSON, `A→B→A→B` break за 3 повтора, `DSML` не утекает врачу, `readOnlyHint` vs `destructiveHint` матрица |
| **P2 (`Neon-14/16` — Cross-Device Event Log + Voice Live Hardening, 1 DDL)** | 1) DDL `max + 1`: `copilot_sessions` + `copilot_event_log` + `tainted_labels` в PG18 + прямой `organization_id` в `copilot_messages` + `McpCachedToolSummary.annotations` (из `08S §8`). 2) `copilotStore.ts` через `dente_clinic_outbox_v1` + `hlc_ts`. 3) `bidiConnectionManager.ts`: `goAway`, `sessionResumptionUpdate`, `interrupted`, `usageMetadata`, `audioStreamEnd: true`, `contextWindowCompression`, `finalizeActiveGuard` на терминальном close; 2FP `git rm` дубля `geminiLiveStt.ts`; фикс подписи в `useUnifiedDictation.ts`. | `db/schema/copilot.ts`, `drizzle/*`, `untrustedDataGuard.ts`, `copilotStore.ts`, `bidiConnectionManager.ts`, `geminiLiveStt.ts` (2FP), `useUnifiedDictation.ts` | PG18 + WS тест дельта-синка, глобальный `Stop`, `taint` переживает рестарт; Voice тест `goAway` → resume с `handle`, `interrupted` чистит буфер, обрыв освобождает квоту |
| **P3 (`Neon-16` — Read-Only QuickJS-WASM + Desktop Sandbox + OAuth 2.1 MCP)** | 1) `npm i quickjs-emscripten-core @jitl/quickjs-wasmfile-release-sync -w @dental/api` → read-only `crm_batch_exec` (16 МБ RAM, 500 мс interrupt, 0 сети/ФС, выход `<= 800` ток.). 2) `desktop_ops` `sandboxMode` по модели Codex + `apply_patch` контракт. 3) OAuth 2.1 RFC 9728/8707 + MRTR `input_required` elicitation в `mcpClientPool.ts`. | `apps/api/package.json`, `crmBatchExecSandbox.ts`, `desktopOpsTool.ts`, `mcpClientPool.ts` | Песочница режет бесконечный цикл за `<= 500 мс` и OOM при `> 16 МБ`, `fetch`/`fs` недоступны; OAuth discovery отклоняет несовпадающий `resource` |

---

## 6. Провайдер-независимый адаптер ЛЮБОЙ дешёвой / бесплатной нейронки (Zero-Lock-In Tiering)

**Принцип Создателя:** DENTE CRM **не привязана к DeepSeek или одному вендору**. Клиника, партнёр или сам оператор могут подключить любую модель по лучшей цене или с бесплатным тарифом: `DeepSeek`, `Qwen`, `GLM`, `Kimi`, `Groq free`, `OpenRouter free/cheap`, `Llama`, `Mistral`, `Gemini`, `YandexGPT`, `GigaChat`, либо локальные `vLLM` / `Ollama` / `SGLang`. Универсальный харнесс обязан одинаково экономить токены и без галлюцинаций вести любую модель по инструментам CRM.

### 6.1. Консервативный Capability Profile по умолчанию (Fail-Safe авто-адаптация)

Для любого **неизвестного / нового / бесплатного** OpenAI-compat эндпоинта харнесс стартует с минимального гарантированного профиля — **ни одного проприетарного флага вслепую**:

| Поле `ModelCapabilityProfile` | Дефолт для неизвестной / free модели | Когда включается оптимизация |
|---|---|---|
| `strictTools` | `false` *(обычный JSON Schema + серверный Zod `.strict()`)* | Только когда `ModelManifestV2` или probe подтвердил поддержку (например, DeepSeek `/beta`, OpenAI Structured Outputs) |
| `reasoningField` | `null` *(не отправлять `reasoning_content` / `thinking` обратно)* | Только для подтверждённых reasoning-моделей (`deepseek-reasoner`/`v4-*`, `qwen3-*` thinking, `kimi-k2*` и др.) |
| `prefixCacheMode` | `"none"` *(но `tools[]` и `staticPrefix` всё равно заморожены!)* | `"auto_disk"` (DeepSeek), `"implicit_4k"` (Gemini 4), `"explicit_ttl"` (Anthropic) — строго по манифесту |
| `streamIncludeUsage` | `false` *(фолбэк на локальный `estimateConversationTokens`)* | Только после подтверждения, что эндпоинт не возвращает `400` на `stream_options.include_usage` |
| `toolCallingMode` | `"native_tools"` → авто-деградация в `"json_repair_prompt"` только при явном `400 tools unsupported` (для старых `Ollama`/`vLLM` 7B–8B) | Явный профиль модели или однократный негативный probe с кэшированием в `BoundedTtlMap` |
| `maxCoreTools` | `12–14` *(замороженное ядро — работает даже на `8B` моделях!)* | Всегда `<= 14`, остальные 18 доменов через `crm_discover` + `crm_call` |

**Правило 152-ФЗ (fail-closed):** неизвестный или бесплатный внешний хост в режиме `rf_only` **физически блокируется** — авто-подбор среди бесплатных/дешёвых эндпоинтов разрешён строго внутри совпадающего класса приватности (`anonymized_cloud` с обратимым маскированием ПДн либо `rf_only` / локальный `Ollama`/`vLLM`/`SGLang`).

### 6.2. Контракт каждого инструмента для слабых и бесплатных моделей (`8B–32B`)

Чтобы даже дешёвая `8B–32B` модель (`Groq free`, `OpenRouter free`, `Qwen`, `Llama`, `Mistral`, локальный `Ollama`) с 1-го раза понимала инструменты без переплаты за десятки схем, **каждая** запись в Frozen Core (`14` тулов) и в `domainCatalog.ts` (`crm_discover`) обязана содержать 4 ультракороткие строки (`<= 35–45` ток. на инструмент):

```text
ЧТО:     одно действие простым языком ("Найти пациента по ФИО, телефону или номеру карты")
КОГДА:   триггер выбора ("Вызывай первым, если известен не patientId, а фамилия/телефон")
НЕ КОГДА: анти-триггер от коллизий ("НЕ вызывай, если patientId уже есть в контексте экрана")
ПРИМЕР:  1 валидный мини-вызов ({ query: "Иванов 999" })
```

**5 эшелонов защиты слабых / бесплатных моделей от галлюцинаций и `429`:**
1. **Сжатое Frozen Core (12–14 тулов)** вместо 72 — убирает коллизии имён у `8B–32B` моделей и снижает холодный вход с `23.6k–26.6k` до `<= 5 800` ток. (входит даже в жёсткие контексты `8k–16k` и лимиты `TPM` бесплатных тарифов `Groq`/`OpenRouter`!).
2. **Конвейер ремонта и честного «отлупа»:** `jsonrepair` (~2.9 КБ gzip, чинит обрезки, одинарные кавычки, Python `None/True`, ```` ```json ````) → запрет подстановки `{}` → `UNKNOWN_TOOL` с `didYouMean` → `INVALID_TOOL_ARGS` (до 5 полей + 1-строчная сигнатура нужного `domain.action`) → `TRUNCATED_TOOL_CALL` при `finish_reason: "length"`.
3. **Hybrid Observation Masking** — старые JSON-ответы (> 4 ходов) сжимаются в 1 строку `[masked: ... event_seq=N]`, чтобы бесплатный/локальный контекст не забивался мусором.
4. **Doom-Loop v2 + бюджеты** — окно из 8 вызовов (режет `A→A→A` и `A→B→A→B`), `maxMalformedRetries = 2`, `maxRunCostMicroUsd = 50_000`, `maxWallClockMs = 60_000`.
5. **Бесшовный `429`-резерв бесплатных тарифов:** при исчерпании RPM/TPM бесплатного ключа → ротация следующего провайдера в том же privacy-классе (`Groq free → OpenRouter free/cheap → DeepSeek/Qwen → локальный Ollama/vLLM`) → при полном отсутствии сети/ключей мгновенный откат на **`Tier 0` (детерминированные команды `< 2 мс`, `0 ₽`)** и локальный STT без блокировки приёма (`8e`).

### 6.3. Почему это киллфича против стоматологических CRM РФ

*(Сравнение по факту архитектуры, без рекламной воды — сценарии врача у кресла)*

| Критерий у кресла | Типичный рынок РФ (`IDENT`, `Renovatio`, `Dental4Windows`, `Medods`, `ArchiMed`) | DENTE Universal Agent Harness v2 (любая модель) |
|---|---|---|
| Привязка к одному дорогому ИИ-провайдеру | Встроенного сквозного агента нет либо жёстко зашит один облачный сервис с наценкой | **Zero-Lock-In**: работает на любом OpenAI-compat API (включая free tier, BYOK, РФ-модели и локальный `Ollama`/`vLLM`/`SGLang`) через единый профиль |
| Бюджет токенов на визит | При наивной схеме `70+` тулов — `100k–500k` ток./задачу, разоряет клинику и ловит `429` | **<= 5.8k** холодный вход, Frozen Core 12–14 тулов + `crm_discover`/`crm_call`, `Observation Masking` + кэш префикса (`~80%+` hit при поддержке провайдером) |
| Управление всей программой голосом и текстом | Отдельный чат-бот / генератор текста, не видит экран и не жмёт операции CRM | Полный живой контекст экрана, **18 доменов CRM** (формула батчем, дневник, 3-тарифный план, касса, расписание, склад, ЗТЛ, печать, задачи) + мгновенный sync сторов и откат `ai_action_undo_ledger` |
| Безопасность при ошибке слабой модели | Нет двухфазного замка по действию / нет отката в БД / слепая перезапись | `HARD_LOCK` по `domain.action`, `tainted_labels` против prompt injection, fail-closed `readOnlyHint`, `jsonrepair` + `INVALID_TOOL_ARGS`, оптимистичный SHA-256 откат (`locked_by_sign`/`locked_by_payment`) |
| Работа на слабом ПК клиники (4 ГБ ОЗУ + HDD) и при отвале сети | Облачная зависимость, простой у кресла | `0` Go/Python-демонов в поставке, локальный `Tier 0` (`< 2 мс`, `0 ₽`) + `Vosk`/`Sherpa-ONNX`/`whisper.cpp` (120–210 МБ ОЗУ) + синхронная оффлайн-очередь |

---

## 7. Источники (`[ИЗ ВЕБ-ИСТОЧНИКА]`, проверено `2026-12-22`)

1. OpenCode (MIT): https://github.com/anomalyco/opencode (compaction / permissions / doom_loop / truncation)
2. Cline (Apache-2.0): https://github.com/cline/cline (checkpoints / `autoApprove` / `consecutiveMistakeLimit`)
3. Goose (Apache-2.0): https://github.com/aaif-goose/goose (MCP extensions / recipes / safety scanning)
4. Bifrost (Apache-2.0): https://github.com/maximhq/bifrost (unified LLM+MCP gateway / fallback / caching / virtual keys)
5. Cloudflare MCP & Code Mode (Apache-2.0 / MIT): https://github.com/cloudflare/mcp (`@cloudflare/codemode`)
6. `jsonrepair` (ISC, v3.15.0, 0 deps, ~7.4 КБ min / ~2.9 КБ gzip): https://github.com/josdejong/jsonrepair , https://www.npmjs.com/package/jsonrepair
7. OpenAI Codex (Apache-2.0): https://github.com/openai/codex (`approval_policy` / sandbox / `apply_patch` / compaction)
8. Vercel AI SDK (Apache-2.0): https://github.com/vercel/ai (`experimental_repairToolCall`)
9. Pi / `pi-mono` (MIT): https://github.com/badlogic/pi-mono (`pi-ai`, `pi-agent-core`, `cacheRead`/`cacheWrite`, `thinking_delta`)
10. QuickJS WASM (MIT): https://github.com/justjake/quickjs-emscripten (`quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`) и сравнение с `@sebastianwessel/quickjs` (`3.1.0`, deps `memfs`/`rate-limiter-flexible`)
11. Voice / STT: https://github.com/pipecat-ai/pipecat (BSD-2-Clause), https://github.com/livekit/agents (Apache-2.0), https://github.com/salute-developers/GigaAM (`GigaAM-v3`, MIT), `whisper.cpp` (MIT); Gemini Live API (`sessionResumption`, `goAway`, `audioStreamEnd`, `contextWindowCompression`, `automaticActivityDetection`, `interrupted`)
12. MCP 2025–2026 & Lazy Proxies: спецификации `2025-11-25` и `2026-07-28` (`Streamable HTTP`, `ToolAnnotations`, OAuth 2.1 RFC 9728/8707, Elicitation/MRTR, Tasks), `lazy-mcp` (MIT), `mcp-toolsearch-proxy` (MIT)
13. DeepSeek API (`2026`): `reasoning_content` HTTP 400 multi-turn replay, `api.deepseek.com/beta` `strict: true` JSON Schema ограничения, `DSML` (`<｜DSML｜`), `prompt_cache_hit_tokens`

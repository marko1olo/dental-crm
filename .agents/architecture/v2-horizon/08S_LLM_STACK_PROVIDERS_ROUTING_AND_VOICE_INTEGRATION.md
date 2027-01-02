# Том 08S-LLM — Стек провайдеров, маршрутизация квот, перенос `llm_stack_export_20261226`, Keenable MCP и голосовой контур (TTS) ИИ-ассистента DENTE CRM

> **Срез `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `B613` `0cffb694be` ✅, `B614` `3ba091e019` ✅ + `Audit59-RO A59-21/22/27/30` + `Audit60-RO F-06`):**
> - **✅ В `HEAD = 3d9be9f536`:** `B613` (`0cffb694be`) — `network-online` в `modelManifestClient.ts` ограничен `owner`/`director`/`system_admin`; `B614` (`3ba091e019`) — `DENTE` копирайт в Copilot/VoiceDock.
> - **🔴 Открыто:** **`Audit60 F-06` [Major]** `DENTE2.` лицензии теряют `monthlyAiTokenQuota`; **`Audit59 A59-21/22/27/30`** (`domainToolGuards.ts:207-224` explicit-deny bypass, `HARD_LOCK` пробелы, мёртвые `selectRelevantDentalTools`/`buildLegacyFullStaticPrefix`, `AiActionUndoBar` `9 vs 17` доменов); `"ДЕНТА"` в `16` ф. `components/`.
>
> **Срез `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B423` `e0849a7426` ✅, `B424` `f459b7e121` ✅, `B426` `aad1a8953b` ✅, `B433` `7d9972d529` ✅ + `Audit09-Full-RO` `93.1 KB`):**
> - **✅ Закрыто в `Wave42/43`:** `B426` (fail-closed prod `manifestSigner`), `B423` (`relay.dentecrm.ru` allowlist, ранний nonce + санитизация ошибок в `aiGateway.ts`/`geminiLiveProxy.ts`, `flushSync` в `usagePersistence.ts`), `B424` (лог `silent-catch` в `modelManifestSyncService.ts` и `mcpFiscalHandlers.ts`).
> - **🟡 В работе (`НЕ DONE`):** **`B435`/`B436`/`B437`** (`Audit09-Full-RO` `93.1 KB`): дрейф `.strict()` `modelManifestTypes.ts:160-193` vs `modelManifestV2.ts:55-93` (`decisionModels`/`modelProviders`/`pricingKopecksPer1M`), неподписанный манифест (`modelManifestSyncService.ts:127,273,311,558,698,755`, `modelManifestV2.ts:406,420-421,795`), утечка `DENTE_AI_GATEWAY_TOKEN` (`speechGatewayResolver.ts:169,354,370`), `keyRotationEngine.ts:186,195,218,548,563` (лог `slice(-6)`, `catch {}`, 365д бан на `"not registered"`), `geminiBatchTranscribe.ts:473,544,570,635,685` (нет ретрая `429/503`, `?key=`, фейк `5 сек`, base64 RAM), `modelManifestClient.ts:259,278,484,576-606` (`tts_cloud`/`stt_live_translate` в LLM-селекте), `speechLive.ts:216,302,646,752,1016`, `speech.ts:444,543-570`, `PENDING_RELEASE_SHA256` (`modelManifestTypes.ts:234-404`, `sttCatalog.cjs:19`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = d134816f1d`, `DocsSync-Wave21` — `B192` + `B195` + `B177` + `B183` + `B186` ✅):*
> - **✅ `d134816f1d` (`Batch192`, `4` ф., `8/8 mut`, `relay tsc OK`, `HEAD`):** динамический `resolveSlotDescriptor` в `apps/cloud-relay/src/services/manifestSigner.ts` (`RF_SAFE_SLOT_PROVIDERS` + `FOREIGN_CLOUD_MODEL_RE` по границе слова — фикс ложного `"gpt"` в `"yandexgpt-lite"`), честный `AI_VOICE_PROBE_UNSUPPORTED` в `apps/api/src/routes/settingsV2/testers/networkIntegrationTesters.ts` (+ фикс утечки `groq` settings BYOK в Google). *В работе `B202`:* `apps/api/src/ai/modelManifestV2.ts:1170` (`resolveSealedAiGatewayRoute` в `rf_only`).
> - **✅ `d81bec34c4` (`Batch195`, `5` ф., `9/9 mut`, `7/7 suites PASS`, `@dental/shared` rebuilt):** WebTruth Anthropic BYOK против `platform.claude.com/docs/en/api/{openai-sdk,messages,versioning}` (нормализация `/v1`, `include_usage`, снятие конфликтующих `temperature`/`top_p`/`response_format`/`strict`, `maskKeysInText` + `clearTimeout` в `validateUniversalApiKeyLive`). *Хвосты:* `modelAdapters.ts:855-914` (`clearTimeout`/`maskKeysInText` на прочих провайдерах), `anthropic-workspace-id` / нативный `/v1/messages` SSE.
>
> 📦 **Архив 1:1 (`Batch396`, `2026-12-31`):** закрытые исторические срезы (`Wave20`..`2026-12-27`, бывш. `L7–L42`) перенесены без потерь (`missingNonEmptyLines = 0`) в [`_archive/08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION_ARCHIVE.md`](./_archive/08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION_ARCHIVE.md). В рутинной работе архив НЕ читать.
> **Срез `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43`):** актуальная очередь волн (`B435–B437`, `B431`, `B417`) и `DeepSeek 4.1` hard-lock — в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).

> **Статус:** Канонический архитектурный чертёж и план внедрения (`2026-12-27`, ветка `main`)
> **Связанные документы:** [`08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`](./08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md), [`08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md`](./08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md), [`AI_ASSISTANT_RULES.md`](../../AI_ASSISTANT_RULES.md), [`local-secrets/ai.env.example`](../../../local-secrets/ai.env.example)
> **Безопасность секретов (0% утечек в Git):** Вся реальная связка ключей хранится **исключительно** в gitignored-файле `local-secrets/ai.env` (правило `.gitignore:33 local-secrets/*.env`) и в защищённом окружении VPS-шлюза (`apps/cloud-relay/`). В данном документе указаны только форматы ключей, счётчики пулов и квоты.

---

## 1. Консолидированная инвентаризация провайдеров и пула ключей (`2026-12-26`)

Результат слияния и дедупликации `llm_stack_export_20261226/SECRETS/*` (`stomchat.env`, `endochat.env`, `dvachbot.env`, `KEYS_BY_PROVIDER.env`) + 21 нового ключа пользователя:

- **Всего уникальных боевых ключей в `local-secrets/ai.env`:** **`43` ключа по `8` провайдерам** (+ `DDGS` без ключа + `3` суверенных РФ-провайдера для `rf_only`).
- **Ключевые результаты дедупликации (факты):**
  1. **Google Vertex / Gemini Express (`AQ.*`, длина 53):** все `13` ключей в `SECRETS/KEYS_BY_PROVIDER.env` (`GOOGLE_API_KEYS`) уже имеют формат `AQ.<50 симв.>` (единый формат Google AI Studio + Vertex Express). Переданный отдельно 1 ключ Vertex Express побайтово совпал с ключом **#13** из `GOOGLE_API_KEYS` (`sha256_8 = 68325960`) → итого **`13` уникальных** (0 дублей).
  2. **Keenable AI-Search (`keen_*`, длина 80):** все `3` ключа, переданные пользователем, побайтово совпали с `KEENABLE_API_KEYS` в `SECRETS/KEYS_BY_PROVIDER.env` → итого **`3` уникальных** (`300 000` бесплатных AI-поисков/мес).
  3. **Новые провайдеры (не присутствовали в `SECRETS`):** `13` ключей **Modular Cloud**, `2` виртуальных ключа **Cloptima AI Gateway**, `2` ключа **dl.new**.
  4. **Исключено осознанно (не для DENTE CRM):** `GOOGLE_API_KEYS_banned` (`15`), `GROQ_API_KEYS_banned` (`9`), `TELEGRAPH_TOKEN` (`1`), Telegram-боты/пулы загрузчиков `dvachbot` (`40+`), `IMGBB_API_KEYS` (`6`), `HF_ACCOUNTS` (`2` пары), `CATBOX_USER_HASH`, `DANBOORU_*`, `GELBOORU_*`, `GITHUB_TOKEN`, `SECRET_KEY`.

### 1.1. Сводная таблица провайдеров, форматов ключей, квот и требований KV-кэша

| Провайдер | Env-переменная (и алиасы) | Формат ключа | Кол-во ключей | Базовый URL / транспорт | Основные модели | Квоты / лимиты / бюджет | Требование KV-cache / ротации | 152-ФЗ `rf_only` |
|---|---|---|---:|---|---|---|---|---|
| **dl.new** | `DL_NEW_API_KEYS` | `dl_sk_<id>_<hash>_<sig>` (`70` симв.) | **2** | OpenAI: `https://api.dl.new/v1` \| Anthropic: `https://api.dl.new/anthropic` | `deepseek/deepseek-v4.1-flash-1214`, `deepseek-v4.1-flash-1214` | **10M бесплатных токенов/нед на ключ** при `>=95.5%` KV-cache hit (сброс Пн `00:00 UTC`) → **`20M`/нед** | **Жёсткий sticky по `sessionId`** (`fnv1aHash32`), побайтово замороженный префикс (`compactStaticPrefix` + Frozen Core), смена ключа только при `402/429/5xx` | Блок (`403`) |
| **Modular Cloud** | `MODULAR_API_KEYS` (алиас `MODULAR_CLOUD_API_KEYS`) | `sk-mod-o-<org>-<64hex>` (`80` симв.) | **13** | `https://api.modular.com/v1` (OpenAI-compat) | `deepseek/deepseek-v4.1-flash-1214`, `deepseek/deepseek-v4.1-flash-1017`, `qwen/qwen3.8-27b`, `zai-org/glm-5.3*`, `MiniMaxAI/MiniMax-M3.1-Flash`, `google/gemma-4-31b-it` | `$10` кредит × `13` = **`$130`**; `cached_tokens` + `reasoning_tokens` | **Жёсткий sticky по `sessionId`**; на `402` банится ТОЛЬКО исчерпанный ключ (`24 ч`), НЕ модель; снимать `reasoning_content` прошлых ходов | Блок (`403`) |
| **Cloptima AI Gateway** | `CLOPTIMA_API_KEYS` (алиас `CLOPTIMA_AI_TOKENS`) | `clop_vk_<token>` (`48` симв.) | **2** | `https://api.cloptima.ai/v1/ai` (OpenAI-compat, `User-Agent: dente-crm/1.0`) | `vertex_ai/gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-3.8-flash`, `gemini-4-{argon,hydrogen,neon,carbon}`, `gemini-3.5-transcribe*`, `gemini-embedding-001` | `$20` bonus, `x-cloptima-budget-mode: hard`, `10–55 ms` overhead | Sticky по `sessionId`; жёсткая изоляция от `sk-mod-*`/`dl_sk_*`; проверять allowlist конкретного виртуального ключа через `GET /models` | Блок (`403`) |
| **Google AI Studio / Vertex Express** | `GOOGLE_API_KEYS` (`GEMINI_API_KEYS`) | `AQ.<50 симв.>` (`53` симв.) | **13** | REST `generativelanguage.googleapis.com/v1beta`, OpenAI-compat `/v1beta/openai`, WS BiDi `BidiGenerateContent` | **1M/250K TPM Text (5):** `gemini-helium`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3-flash-preview` (+ дальний резерв `gemini-2.5-flash-lite`); **Lite (2):** `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`; **Gemma 4 (2):** `gemma-4-26b-a4b-it`, `gemma-4-31b-it`; **Decisions (2):** `gemini-decision-2`, `gemini-decision-1`; **TTS (4):** `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`, `gemini-2.5-flash-preview-tts`; **Live/STT/Translate/Audio:** `Gemini Transcribe Live 1` (`50K TPM`), `Gemini Transcribe 1` (batch), `Gemini 3.5 Transcribe Live`, `Gemini 4 Live` / `3.8 Live` / `3.8 Live Extended Thinking` / `3 Flash Live`, `Gemini 2.5 Flash Native Audio Dialog` (`1M TPM`), `Gemini 4 / 3.5 Live Translate`, `Gemini Embedding 1/2`, `Lyria Realtime` | **×13 (сверено со скриншотом квот `2026-12-26 21:21`):** 1M-ctx **`260 RPD`/мод.** (`5 RPM/250K TPM/20 RPD`); Lite 3.5/3.1 **`6 500 RPD`/мод.** (`15 RPM/250K TPM/500 RPD`, итого **`13 000`**); `2.5 Flash Lite` **`260 RPD`** (`10 RPM/20 RPD`); Gemma 4 **`187 200 RPD`/мод.** (итого **`374 400`**); Decisions **`2 600 RPM / 650K TPM / 130 000 RPD`/мод.** (итого **`260 000 RPD`**, `0` out); TTS **`39 RPM / 130 RPD`/мод.** (итого **`520 RPD`**); Transcribe 1 batch **`390 RPM / 3 900 RPD`**; Embedding 1/2 **`1 300 RPM / 13 000 RPD`/мод.** (итого **`26 000 RPD`**); Lyria Realtime **`195 RPM / 19 500 RPD`**; Live STT/Dialog/Translate **`Unlimited RPM/RPD`** (`20K–1M TPM`) | **Изоляция кулдаунов по контурам!** Decisions, Grounding и TTS ведут отдельные карты кулдаунов, не отравляя основной пул; бан модели по `429` только при `alive == 0` | Блок (`403`) |
| **Groq Cloud** | `GROQ_API_KEYS` | `gsk_<52 симв.>` (`56` симв.) | **7** | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `meta-llama/llama-4-scout-17b-16e-instruct`, `whisper-large-v3-turbo` | `gpt-oss-120b`: `~8K TPM` (skip при headroom `<256`); `qwen3.8-27b`: `1 000 OTPM` (`max_tokens <= 950`, skip при `est_in > 6000` и на альбомах `>1` фото); Vision: `<= 220 KB`; Whisper: `<= 24 MB` | Round-robin + по-модельный `TPD` кулдаун; **не** передавать `reasoning_effort` в `gpt-oss-120b` | Блок (`403`) |
| **AgentRouter** | `AGENTROUTER_API_KEYS` | `sk-<48 симв.>` (`51` симв.) | **2** | `https://agentrouter.org/v1` | `deepseek-v4.1-flash` | Обязательны `User-Agent: opencode/1.18.25` и явный `max_tokens=100000` | Sticky / round-robin; учитывать ложный `content-blocked` на русском слове «ключевое» | Блок (`403`) |
| **Keenable AI-Search** | `KEENABLE_API_KEYS` | `keen_<id>_<64hex>` (`80` симв.) | **3** | MCP HTTP: `https://api.keenable.ai/mcp` (`X-API-Key`) \| REST: `/v1/search`, `/v1/fetch` | `mode=pro` AI-поиск + извлечение страниц (`eIFU`/`PubMed`/`Cochrane`/СтАР) | `100 000` бесплатных поисков/мес × `3` = **`300 000` поисков/мес** | Ротация 3 ключей с отдельным кулдауном `keenable`; строго за 152-ФЗ Zero-PHI барьером | Блок (`403`, кроме явных публичных справочников без ПДн по политике клиники) |
| **Tavily / DDGS** | `TAVILY_API_KEY` / keyless | `tvly-dev-<32 симв.>` (`41` симв.) | **1** (+DDGS) | Tavily API → `ddgs` | Резерв веб-поиска после Keenable | Резервный контур | Только при отказе/исчерпании всех 3 ключей Keenable | Блок (`403`) |
| **РФ-суверенные (`rf_only`)** | `YANDEX_API_KEY`, `GIGACHAT_API_KEY`, `SALUTESPEECH_API_KEY` | `Api-Key` / OAuth2 Basic | клиника / VPS | `/rf-gateway/v1/*` (прямой выход из РФ, минуя foreign egress!) | `yandexgpt-pro`, `GigaChat-2-Pro/Max`, `yandex-speechkit`, `salutespeech`, локальный `Ollama`/`GigaAM`/`Piper` | По тарифам клиники / VPS | Прямой egress строго из РФ; 0 зарубежных вызовов | **Разрешено (`100%` 152-ФЗ)** |

> **Чёрный список мёртвых / нерелевантных моделей Google AI Studio (не включать в активные каскады `GOOGLE_API_KEYS`):** `gemini-3.7-flash` (в Google AI Studio free; на Cloptima доступен отдельно), `gemini-3.5-flash` (AI Studio), `gemini-2.0-flash`, `gemini-2.0-flash-lite`, `gemini-4-neon` (0 free-квоты AI Studio — брать через Cloptima), `gemini-4-carbon` (0 free-квоты AI Studio — брать через Cloptima), `gemini-3.1-pro` / `gemini-3.1-pro-preview` (0 free-квоты AI Studio — брать через Cloptima), `models/gemma-3-27b-it`, **`Gemini Robotics ER 2 Preview`** (`20 RPD`, манипуляторы/физмир — нерелевантно стоматологии), **`Antigravity (Agents)`** (`100 RPD`, среда разработки), **`Gemini Live 1`** (`20 RPD`) / **`Gemini Live Duplex 1`** (`5 RPD`, вытеснены `Gemini 4/3.8 Live Unlimited`). *Уточнение `2026-12-26 21:21`:* **`Gemini 2.5 Flash Lite`** появился в таблице квот (`10 RPM / 250K TPM / 20 RPD ×13 = 260 RPD`), переведён из `404` в дальний резерв (проверить реальный model ID на live-смоуке `LLM-4.1`!).

---

## 2. Матрица боевых каскадов DENTE CRM по типам задач

> **Прод-инвариант маршрута (НИКАКОГО `врач → Лос-Анджелес`!):** `Браузер / Electron / Android → Fastify API клиники (RBAC, 152-ФЗ, privacy firewall) → Наш VPS apps/cloud-relay (Ed25519, ключи провайдеров ТОЛЬКО здесь, costGuard, egressProxy для зарубежных провайдеров) → Google / Modular / Cloptima / dl.new / YandexGPT / GigaChat`. Прямой вызов провайдера из `apps/api` допустим **строго** при явном `isByok === true` или `DENTE_AI_ALLOW_DIRECT_FALLBACK="1"` (dev-тесты). **Вскрыты и закрываются слотом `76bba17a` 4 пробоины обхода (`2026-12-26 21:05`):** (1) `googleDecisionsClient.ts:36,367` шёл напрямую в `generativelanguage.googleapis.com/v1beta/decisions`; (2) `geminiTtsAdapter.ts:53,234` шёл напрямую в `generativelanguage.googleapis.com/v1beta/models`; (3) `visiograph.ts:161,167,183` шёл напрямую в `api.groq.com`/`generativelanguage.googleapis.com`; (4) `apps/cloud-relay/src/routes/aiGateway.ts:276-315` + `rfPolicyRouter.ts:32,144-215` не имели маршрута `/decisions` и не содержали `gemini-decision-*` и `gemini-*-tts` в `DEFAULT_ALLOWED_MODELS`.

Все маршруты ниже работают через единый Sealed AI Gateway (`apps/cloud-relay/`) при `server_managed`; в режиме `rf_only` все зарубежные провайдеры физически отсекаются на `403 RF_ONLY_POLICY_VIOLATION`, а нагрузка автоматически идёт в столбец `rf_only`.

| Задача / слот `ModelManifestV2` | Primary (`anonymized_cloud`) | Secondary / Failover 1 | Failover 2 / High-Quota | `rf_only` (152-ФЗ РФ) | Инварианты и лимиты |
|---|---|---|---|---|---|
| **1. Agent ReAct Primary** (`chairside_fast` / основной агент — **приоритет владельца `2026-12-26 21:55`: DeepSeek + AgentRouter #1!**) | **AgentRouter** `deepseek-v4.1-flash` (`User-Agent: opencode/1.18.25`, `max_tokens=100000`, `ключевое→главное`) | **dl.new** `deepseek/deepseek-v4.1-flash-1214` (бесплатные 20M/нед при >=95.5% KV-cache!) → **Modular Cloud** `deepseek/deepseek-v4.1-flash-1214` (13 ключей, `$130`, sticky `sessionId`) | **Groq** `openai/gpt-oss-120b` / `qwen/qwen3.8-27b` → **Cloptima** / **Google AI Studio** *(строго вспомогательный резерв — не жечь 20 RPD квоту!)* | `GigaChat-2-Pro` → `yandexgpt-pro` → локальный `Ollama` | Замороженный `tools[]` + `compactStaticPrefix`; sticky `sessionId`; снятие старого `reasoning_content`; `0` скрытой подмены модели при 429 без уведомления |
| **2. Fast Triage / Pre-Gate** (`0` output tokens + `subagent_offload`) | **Google Decisions API** `gemini-decision-2` → `gemini-decision-1` (`5 200 RPM / 260 000 RPD`, `0` output tok) | **Cloptima** `vertex_ai/gemini-3.5-flash-lite` | **Google AI Studio** `gemini-3.1-flash-lite` → `gemini-3.5-flash-lite` → **Modular** `MiniMaxAI/MiniMax-M3.1-Flash` / `qwen/qwen3.8-27b` → **Google** `gemma-4-31b-it` (`<=12K` in) | `yandexgpt-lite` → `GigaChat-2` → локальный `Tier 0` детерминизм | Вход в Decisions API обрезать хвостом до `<= 75 000` симв. (защита от `50K TPM` на кириллице!); строгий `Number.isFinite` и `[0, 1]` |
| **3. Deep Clinical Reasoning & Compaction** (`clinical_reasoning` — **DeepSeek + AgentRouter #1!**) | **AgentRouter** `deepseek-v4.1-flash` (`reasoning_effort: high`, `max_tokens=100000`) | **dl.new** `deepseek/deepseek-v4.1-flash-1214` → **Modular Cloud** `deepseek/deepseek-v4.1-flash-1214` | **Groq** `openai/gpt-oss-120b` (`est_in <= 7 200`) → **Cloptima** `gemini-4-hydrogen` / `gemini-4-neon` → **Google AI Studio** *(вспомогательный резерв)* | `GigaChat-2-Max` → `yandexgpt-pro` | НЕ ставить `max_tokens` потолок на thinking-моделях Gemini (65 536 нативно); для Tier-2 компакции использовать дешёвый `vertex_ai/gemini-3.5-flash-lite` или `qwen/qwen3.8-27b` |
| **4. Vision / Photo Triage / Radiology Assist** (`clinical_vision`) | **Cloptima** `gemini-4-carbon` / `gemini-4-neon` / `gemini-3.8-flash` | **Google AI Studio** `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3-flash-preview` → `gemini-helium` | **Groq** `meta-llama/llama-4-scout-17b-16e-instruct` (строго `<= 220 KB` JPEG, одиночные фото!) | `GigaChat-2-Max` (Vision РФ) | **MINE-10:** только подсказки без диагнозов; `pixelPiiRedactor` + `stripImageDataUrlMetadata`; **запрещено** слать `image_url` в `gemma-4-*`; `qwen3.8-27b` пропускать на альбомах `>1` фото |
| **5. Research & Clinical Reference MCP** (`mcp_gateway`) | **Keenable MCP** (`https://api.keenable.ai/mcp`, `300 000`/мес, `mode=pro`, `X-API-Key`) | **Keenable REST** (`/v1/search` + `/v1/fetch`) → **Tavily** (`1` ключ) | **DDGS** (без ключа) | Локальная база клинических протоколов СтАР / `read_skill` (0 исходящего веба) | **Жёсткий Zero-PHI 152-ФЗ барьер** на входе; SSRF-проверка хостов; анти-рекламный фильтр клиник; обязательная `tainted_labels` маркировка ответа |
| **6. STT (Диктовка у кресла)** (`stt_cloud_live` / batch) | **Gemini Live BiDi** (`gemini-3.5-transcribe-live` через `/ws/gemini-live` Cloptima/Google) | **Google Gemini Batch Multimodal** (`3.5-flash-lite` → `3.1-flash-lite` → `3-flash-preview` → `3.6-flash`, `thinkingLevel=LOW`) | **Groq Whisper** (`whisper-large-v3-turbo`, `<= 24 MB`, 7 ключей) → локальный `GigaAM-v3`/`Whisper` → `webkitSpeechRecognition` | `yandex-speechkit` / `salutespeech` → локальный `GigaAM-v3`/`Whisper` | Ключ Google только на сервере/VPS (0 `?key=` на клиенте); не задавать `maxOutputTokens` в Gemini STT; фильтр `thought !== true` |
| **7. TTS (Голос ИИ-ассистента)** *(новый контур, §5)* | **Gemini TTS** (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`, `gemini-2.5-flash-preview-tts`, `520 RPD ×13`, спокойный голос) | **Локальный оффлайн Piper / Sherpa-ONNX** (`ru_RU` спокойный голос, 0 облака, 0 задержки сети) | **Yandex SpeechKit / SaluteSpeech** → браузерный `speechSynthesis` | **Локальный Piper / Sherpa-ONNX** → `yandex-speechkit` / `salutespeech` | **100% изолированные кулдауны TTS** (не трогать текстовый `GOOGLE_API_KEYS`); `Mic-Lock` + дакинг фоновой музыки `MA-3`; короткий отчёт `<= 250–400` симв. |

---

### 2.1. Полный разбор дополнительных квот Google AI Studio (×13 ключей, `2026-12-26 21:21`): что реально внедрять, а что — нет

> **Принцип Суверенного Архитектора:** не тащить в CRM всё подряд ради галочки; каждое подключение должно опираться на уже существующий SSOT-модуль и приносить реальную пользу врачу, админу или пациенту (строго `403`/отключение при `rf_only`, проверка реального model ID через `GET /v1beta/models` перед включением в `DEFAULT_ALLOWED_MODELS`!).

| Модель / семейство | Квота (на 1 ключ → **×13**) | Статус в репо `[ФАЙЛ:СТРОКА]` | Реальная польза для DENTE CRM и как именно использовать | Приоритет / ограничения |
|---|---|---|---|---|
| **`Gemini Transcribe Live 1`** | `Unlimited RPM/RPD \| 50K TPM` | Сейчас в `geminiBidi/types.ts:16` стоит старый `models/gemini-3.5-transcribe-live` (`20K TPM`) | **2.5× выше TPM** и безлимитные сессии диктовки у кресла — апгрейд основного Live STT контура с сохранением `3.5 Transcribe Live` как fallback | **P1 (`Wave LLM-4.2`)** — проверить точный ID через live-смоук, пустить через `cloud-relay` `/ws/gemini-live` |
| **`Gemini Transcribe 1` (batch)** | `30 RPM \| 100K TPM \| 300 RPD` → **`390 RPM / 3 900 RPD`** | Не подключена (используются `3.5-flash-lite` / Groq Whisper) | Батч-транскрибация длинных консультаций («Консультация → План лечения») и **входящих звонков регистратуры** (перед скорингом `Decisions API`!) | **P1 (`Wave LLM-4.2`)** — вместо траты квот общих текстовых Lite-моделей; при `rf_only` → `GigaAM`/SpeechKit |
| **`Gemini 2.5 Flash Native Audio Dialog` + `Gemini 4 Live` / `3.8 Live` / `3.8 Live Extended Thinking` / `3 Flash Live`** | `Unlimited RPM/RPD \| 1M TPM` (`Native Audio`) / `65K TPM` (`4/3.8/3 Live`) | Не подключены (сейчас цепочка `STT → LLM → TTS`) | **Двухскоростной гибрид:** (1) opt-in «Голосовой напарник у кресла» (поиск в карте, зачитывание сметы, `Barge-In` за `~300–600 ms`); (2) голосовой тренажёр для админов и врачей по базе знаний/возражениям. **НО:** для строгих `tools[]` мутаций PG18 надёжнее оставить `Transcribe Live 1 → Agent Harness → TTS` (чёткий аудит JSON и `HARD_LOCK`!) | **P2 (`Wave LLM-4.3`)** — никогда не отдавать прямую денежную/удаляющую мутацию без `HARD_LOCK` |
| **`Gemini 4 Live Translate` + `Gemini 3.5 Live Translate`** | `Unlimited RPM/RPD \| 20K TPM` | **Уже есть модуль** `apps/api/src/speech/geminiLiveTranslate.ts:71` (`models/gemini-3.5-live-translate-preview`)! | Живой синхронный перевод **`RU ↔ EN/AR/DE/UZ/KK`** в кабинете/телемедицине для медтуризма и зарубежных филиалов (`ROT-060`) | **P2 (`ROT-060 I3`)** — апгрейд на `Gemini 4 Live Translate` (после смоука); юридическое ИДС и цены **всегда** дублировать текстом! |
| **`Gemini Embedding 1` + `Gemini Embedding 2`** | `100 RPM \| 30K TPM \| 1K RPD` → **`1 300 RPM / 13 000 RPD` каждый** (**`26 000 RPD`**) | Упоминались только в `modelManifestV2`/релее; нет гибридного поиска по прайсу/SOP | **Семантический поиск (гибрид BM25 + вектор):** (а) прайс-лист и техкарты («удаление восьмёрки с остеотомией» → нужный код без точного совпадения слов); (б) База знаний и SOP (`W82`); (в) память врача и архив диалогов | **P1/P2** — 1-разовая индексация + переиндексация при правке, кэш; 0 утечки ПДн (обезличивать) |
| **`Lyria Realtime`** | `15 RPM \| 1.5K RPD` → **`195 RPM / 19 500 RPD`** | `google_lyria_commercial_free` в `ambientMusicLibraryService.ts:31` | **Отложено / не приоритет (`2026-12-26`, решение владельца):** фоновая музыка сейчас не нужна; возвращаться только по явному запросу. | **Отложено (Won't Do сейчас)** |
| **`Gemini Robotics ER 2 Preview` / `Antigravity (Agents)` / `Live 1` / `Live Duplex 1`** | `20` / `100` / `20` / `5 RPD` | Не используются | **Отсев (`Zero Hype`):** робототехника не нужна стоматологии; `Antigravity` — среда разработки; `Live 1`/`Duplex 1` уступают `Unlimited` `4/3.8 Live` | **Не брать** |

> 📦 **Архив 1:1 (Batch 3, 2026-12-29):** выполненная карта переноса `§3` и таблица `§3.1` (`llm_stack_export_20261226`, бывш. `L90–L118`) перенесены без потерь в [`_archive/08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION_ARCHIVE.md`](./_archive/08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION_ARCHIVE.md).
## 4. Опциональный тонкий справочник Keenable MCP (`Wave LLM-3`, P2 — строго после ядра `LLM-1/2/4`)

> **Приоритет и продуктовая граница (`2026-12-26`, решение владельца):** Основная ценность ИИ-агента DENTE CRM (`95%+`) — **управление самой программой** (LLM-роутинг `LLM-1`, ультра-быстрый `Google Decisions API` `LLM-2`, двусторонний голос STT+TTS `LLM-4` и живые ReAct-действия по PG18/UI). Внешний веб-поиск **НЕ является основной функцией CRM** и НЕ должен раздувать системный промпт или мешать врачу. Поэтому `Keenable MCP` (`300 000` поисков/мес, ключи уже сохранены в `local-secrets/ai.env`) вынесен в **P2-резерв** как тонкий отложенный (`toolMode: "lazy"`) справочник на редкие явные запросы врача (свежие рекомендации СтАР, инструкции `eIFU` новых материалов, аналоги имплантов) — строго без вмешательства в базовый цикл агента.

### 4.1. Зачем оставлять тонкий резерв Keenable MCP (lazy-only)
Внутренняя база знаний и `read_skill` покрывают стабильные протоколы, но при редких ручных запросах врача могут потребоваться:
- свежие редакции клинических рекомендаций СтАР / Минздрава РФ и публикаций PubMed / Cochrane;
- актуальные инструкции (eIFU / PDF) новых композитов, биокерамических силеров и имплантационных систем;
- справочные аналоги расходников у поставщиков стоматматериалов.

У нас уже есть готовый MCP-контур (`apps/api/src/ai/c1c4/mcpHubService.ts`, `mcpClientPool.ts`, `ssrfEgressGuard.ts`, `untrustedDataGuard.ts`, `clinic_secret_vault`). **Велосипед с отдельным поиском строить не нужно** — когда дойдём до P2 `Wave LLM-3`, Keenable подключается как тонкий опциональный пресет (`transportType: "cloud_streamable_http"`, `toolMode: "lazy"`).

### 4.2. Жёсткий 5-ступенчатый барьер безопасности (152-ФЗ + Anti-SSRF + Anti-Injection)

```mermaid
flowchart LR
    A["Agent: mcp_gateway(slug='keenable-clinical-search', query)"] --> B["1. Policy Gate (aiPrivacyFirewall)\nrf_only -> 403 BLOCKED (только локальные протоколы)"]
    B --> C["2. Zero-PHI Hard Scrubber (СТРОГИЙ!)\nБлок/выкос ФИО, телефонов, ДР, СНИЛС, паспорта, полиса, UUID карты, email\n(даже если maskPatientPhi=false для LLM!)"]
    C --> D["3. Key Rotator (3 ключа KEENABLE_API_KEYS)\nЗаголовок X-API-Key из server env / ClinicSecretVault\n(0 ключей в URL/логах/клиенте)"]
    D --> E["4. SSRF Egress Guard + Timeout\nРазрешён ТОЛЬКО host api.keenable.ai (HTTPS)\nAbortSignal <= 15s"]
    E --> F["5. EBM Ranker + Anti-Ad + Untrusted Taint\nОтсев рекламы клиник -> sanitizeExcerpt ->\nwrapUntrustedData + PG18 tainted_labels"]
    F --> G["Agent получает проверенные ссылки + выдержки\n(мутации БД/настроек заблокированы TAINT_LOCK!)"]
```

**Критический инвариант №1 (Независимый Zero-PHI для внешнего веб-поиска!):**
По умолчанию для LLM в `aiPrivacyFirewall.ts:154` флаг `maskPatientPhi` выключен (`false`, чтобы не портить ФИО в локальном дневнике врача). **Но для внешнего веб-поиска Keenable/Tavily/DDGS Zero-PHI MUST быть включён ВСЕГДА безусловно (`forceMaskPii = true`)!** Любой запрос, содержащий известное `knownPiiNames` пациента, телефон, дату рождения, СНИЛС, паспорт, полис, e-mail или `patientId`, обязан автоматически очищаться до чистого клинического термина (например: *«Иванов Иван 1984 г.р. +7999... протокол ирригации NaOCl при открытом апексе»* → *«протокол ирригации NaOCl при открытом апексе»*) либо отклоняться с кодом `ERR_SEARCH_PHI_BLOCKED` если после очистки запрос пуст.

**Критический инвариант №2 (Ротация 3 ключей + анти-реклама из `web_lookup.py`):**
- Хранить 3 ключа `KEENABLE_API_KEYS` в серверном пуле (`keenableKeyRotator`, отдельный `BoundedTtlMap` кулдаун `60s` на `429`, `3600s` на `401/403`); при отказе всех 3 ключей — прозрачный fallback на `Tavily` (`TAVILY_API_KEY`) → `DDGS`.
- Применять перенесённый из `web_lookup.py` классификатор источников:
  * **Tier 1 (высший приоритет):** `pubmed.ncbi.nlm.nih.gov`, `pmc.ncbi.nlm.nih.gov`, `cochranelibrary.com`, `e-stomatology.ru` (СтАР), `cr.minzdrav.gov.ru`, `grls.rosminzdrav.ru`, официальные `eIFU` / PDF производителей материалов.
  * **Tier 2 (справочный):** профильные учебники/журналы, поставщики расходников (если запрос про цены/аналоги).
  * **Блок (мусор/реклама):** коммерческие лендинги клиник с ценами «имплантация под ключ / акция / запишитесь бесплатно», SEO-агрегаторы отзывов.
- После вызова `keenable-clinical-search` сессия **всегда** получает метку `tainted_labels += "mcp:keenable-clinical-search"` (`untrustedDataGuard.ts` + PG18), что гарантированно блокирует скрытые мутации денег/прав/БД от indirect prompt injection на сторонней веб-странице!

---

## 5. Архитектура голоса (TTS) для клинического ИИ-ассистента DENTE CRM

> **Продуктовая цель:** Врач работает у кресла в стерильных перчатках и маске, диктует команды голосом — ассистент не заставляет снимать перчатки и читать мелкий текст на мониторе, а **коротко, спокойно и разборчиво подтверждает результат вслух** (*«Записал кариес дентина на шестнадцатом зубе, обновил план лечения на двенадцать тысяч пятьсот рублей»*). Никакого мемного трэша, мата, радио-эффектов или болтовни.

### 5.1. Двусторонний голосовой цикл у кресла (`Hands-Free Chairside Loop`)

```mermaid
sequenceDiagram
    participant Doc as Врач (в перчатках)
    participant Mic as useUnifiedDictation (STT)
    participant Bus as ambientAudioDuckingBus (MA-3)
    participant API as Fastify Agent Harness
    participant TTS as Clinical TTS Engine (Server/Local)
    participant Spk as AssistantTtsPlayer (Web Audio)

    Doc->>Mic: «Зуб 16 глубокий кариес, добавь пломбу в смету»
    Mic->>Bus: setMicMuteLock("dictation", true) (фоновая музыка на паузе)
    Mic->>API: Gemini Live BiDi / Whisper -> финальный текст
    API->>API: Agent Harness -> PG18 tx + uiSyncActions
    API-->>Spk: SSE done + spokenSummaryRu (<= 220 симв., уже без <think>/JSON!)
    Spk->>Mic: TtsPlaybackGate.engage() (Mic-Lock / AEC защита от эха!)
    Spk->>Bus: beginDucking("assistant_tts", 0.15, durationMs + 1500)
    Spk->>TTS: POST /api/v1/speech/tts (чанки по предложениям, OGG/Opus или WAV)
    TTS-->>Spk: Аудио-чанк #1 (< 450 ms TTFB) -> AudioBufferSourceNode
    Spk->>Doc: «Записал глубокий кариес на шестнадцатом зубе, добавил пломбу в смету.»
    Note over Spk,Mic: По окончании + 250 ms tail-guard (или при Barge-In врача):
    Spk->>Bus: endDucking("assistant_tts")
    Spk->>Mic: TtsPlaybackGate.release()
```

### 5.2. Каскад движков синтеза речи (инженерный порт `common/tts_engine.py`, без контента `dvachbot`)

| Стадия | Движок | Голос / тон | Латентность (TTFB) | RAM / CPU (4 ГБ ПК) | Квота / стоимость | Режим `rf_only` |
|---|---|---|---|---|---|---|
| **Stage 0 (Cloud Primary)** | **Google Gemini TTS** (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`, `gemini-2.5-flash-preview-tts`) через Sealed Relay (`apps/cloud-relay`) | Спокойный нейтральный голос на выбор в настройках врача (напр. `Kore`/`Aoede` женский или `Charon`/`Orus` мужской; **без** случайного рандома на каждый ответ!) | `~400–900 ms` | `0 МБ` на ПК клиники | `3 RPM / 10 RPD` × `13` ключей = **`520 RPD`** бесплатно (для коротких фраз с LRU-кэшем хватает на 2–4 кресла/день!) | **Блок (`403`)** — сразу Stage 1 |
| **Stage 1 (Local Offline Primary для `rf_only` и оффлайна)** | **Локальный Piper / Sherpa-ONNX** (на ПК Electron / LAN-сервере клиники; `.onnx` ~`60 МБ`, скачивается on-demand как `onDeviceStt` в `apps/api/src/speech/onDeviceStt/modelManager.ts`!) | Чистый русский нейросетевой голос `ru_RU-irina-medium` (спокойный женский) или `ru_RU-ruslan-medium` (`1.0x`, чистый баритон без WSOLA-артефактов) | `~150–350 ms` на CPU | `~90–140 МБ` RAM (выгружается после `10 мин` простоя!) | Безлимит, `$0`, работает без интернета | **ДА (`100%` 152-ФЗ локально)** |
| **Stage 2 (RF Cloud Reserve)** | **Yandex SpeechKit TTS** (`tts.api.cloud.yandex.net`) / **Sber SaluteSpeech TTS** | Нейтральный диктор (`alena`/`filipp` или `Tur`/`Bys`), OGG/Opus `48 kHz` | `~250–500 ms` | `0 МБ` на ПК клиники | По тарифу РФ-шлюза | **ДА (`100%` 152-ФЗ РФ)** |
| **Stage 3 (Zero-Dependency Fallback)** | **Браузерный `window.speechSynthesis` / Android Native `TextToSpeech`** | Системный русский голос ОС (если сервер недоступен или оффлайн в чистом браузере) | `< 100 ms` | `0 МБ` | Безлимит, `$0` | **ДА (локально на устройстве)** |

**Железные инженерные правила из `05_DVACHBOT_CYBERCHAD_TTS.md`, переносимые 1:1:**
1. **Полная изоляция кулдаунов Gemini TTS:** `429`/`403` на TTS (`3 RPM / 10 RPD`) пишутся в **отдельную** карту `geminiTtsKeyCooldowns` (`120s` на `429`, `600s` на `401/403`, `90s` на `503`) и **никогда** не штрафуют основной `GOOGLE_API_KEYS` пул для текста, Vision и STT!
2. **Обработка сырого ответа Gemini TTS:** пропускать части с `thought === true`; поддерживать и `inlineData`/`mimeType`, и `inline_data`/`mime_type`; для `audio/L16` / `pcm` отбрасывать нечётный последний байт (`len % 2 === 1`), клампить `sampleRate` в `[8000, 96000]` (дефолт `24000`) и собирать валидный WAV-заголовок без тяжеловесного FFmpeg на клиенте (экономия RAM и 0 зависимости от системного `ffmpeg` в браузере!).
3. **Сериализация `Piper`/`espeak-ng`:** в локальном Electron/LAN-сервере синтез Piper всегда идёт через `AsyncMutex` (`timeout = 10s`), иначе параллельный вызов с 2 вкладок падает с segfault внутри `espeak-ng`.
4. **Анти-обрыв последнего слога:** добавлять `15 ms` плавный fade-out и `60 ms` тишины в конце PCM-буфера, чтобы драйвер аудиокарты / Bluetooth-гарнитуры не съедал концовку слова.
5. **Кэш частых фраз клиники:** короткие подтверждения (нормализованный текст `<= 160` симв., **строго без ФИО/ПДн!**) кэшируются в `BoundedTtlMap` (`maxEntries: 64`, `maxTotalBytes: 8 MB` — безопасно для 4 ГБ ОЗУ!). Ответы с цифрами/именами конкретного пациента **не кэшируются на диск**.

### 5.3. Клинический нормализатор текста под речь (`cleanClinicalTtsText`)

Отдельный чистый модуль `apps/api/src/speech/tts/clinicalTtsTextNormalizer.ts` (переиспользует `stripReasoning` из `packages/shared/src/ai/reasoningStripper.ts`):
1. **Очистка от служебных структур:** срезает `<think>...</think>`, `<<<TURN_SUMMARY:...>>>`, `<<<SUGGESTIONS:...>>>`, markdown (`**`, `` ` ``, списки, ссылки), сырой JSON, UUID, технические коды ошибок.
2. **Краткость для ушей (режим у кресла):** если ответ агента длинный (например, подробный дневник или 3-тарифный план), для озвучки берётся `spokenSummaryRu` (1–3 предложения, `<= 260` симв., максимум ~15 секунд речи); полную версию врач при желании прослушает отдельной кнопкой «Озвучить» на конкретном сообщении.
3. **Стоматологическая фонетика (RU):**
   - Зубы FDI в контексте «зуб 16» / «1.6» / «#36» → «шестнадцатый зуб» / «тридцать шестой зуб» (а не «один точка шесть»);
   - Суммы `12 500 ₽` → «двенадцать тысяч пятьсот рублей», `%` → «процентов»;
   - Клинические единицы: `мм` → «миллиметров», `мл` → «миллилитров», `мг` → «миллиграммов», `Н·см` → «ньютон-сантиметров»;
   - Аббревиатуры: `NaOCl` → «гипохлорит натрия», `EDTA` → «ЭДТА», `КЛКТ` → «ка-эл-ка-тэ», `ОПТГ` → «о-пэ-тэ-гэ», `МТА` → «эм-тэ-а»;
   - Просодия пауз (урок `espeak-ng`): длинное тире `—`/`–` → `, `, многоточие `...` → `. `, скобки `(пояснение)` → `, пояснение, `.

### 5.4. Стриминг чанками без OOM (4 ГБ ОЗУ), `Mic-Lock` (анти-эхо) и стык с `MA-3`

1. **Чанковое воспроизведение (`AssistantTtsPlayer`, `apps/web/src/services/voice/assistantTtsPlayer.ts`):**
   - Текст бьётся на 1–3 коротких предложения (`<= 140` симв./чанк). Пока играет чанк #1, в фоне предзагружается только чанк #2 (`prefetchConcurrency = 1`, потолок очереди = `3` чанка, все `ArrayBuffer`/`AudioBuffer` освобождаются сразу после `onended` + `URL.revokeObjectURL` если используется `<audio>`).
   - Потолок памяти TTS-плеера на клиенте: **`<= 4 МБ`**. На `.low-spec-mode` отключается визуализатор-эквалайзер (только статичный индикатор «Говорит ассистент · Стоп»).
2. **Анти-эхо / `Mic-Lock` (`useUnifiedDictation.ts` + `UnifiedAudioClient`):**
   - **Проблема:** если включён режим диктовки у кресла (`AmbientVisitBar` / `ChairsideCopilotHUD` / `DentaAssistantDrawer`), микрофон мгновенно услышит собственный голос ассистента из колонок монитора и отправит его обратно в STT (бесконечная петля эха!).
   - **Решение — `TtsPlaybackGate` (2 режима):**
     * **Полудуплекс (по умолчанию для динамиков ПК/ноутбука):** при старте воспроизведения TTS `UnifiedAudioClient` временно глушит отправку PCM-фреймов в Gemini Live BiDi / Whisper (`micGateReason = "assistant_tts_speaking"`, сам WebSocket остаётся открытым, чтобы не терять сессию!). После окончания речи выдерживается **`250 ms` tail-guard** (затухание реверберации кабинета), затем микрофон снова открывается.
     * **Barge-In (перебивание голосом — opt-in для гарнитуры с AEC `echoCancellation: true`):** при нажатии на кнопку «Стоп» / пробел / новую реплику врача выше порога RMS (`> 3×` фонового шума на гарнитуре) `AssistantTtsPlayer.stopAll()` обрывает `AbortController` + `AudioBufferSourceNode.stop()` за `< 30 ms` и немедленно отдаёт поток в STT.
3. **Стык с фоновой музыкой клиники (`MA-3`, `apps/web/src/services/audio/ambientAudioDuckingBus.ts`):**
   - Расширяем `AmbientDuckingSource`: `"chime" | "phone_call" | "assistant_tts"` (`ambientAudioDuckingBus.ts:3`).
   - Перед воспроизведением первого чанка TTS вызывается `const releaseDuck = beginDucking("assistant_tts", 0.15, Math.min(30_000, estimatedDurationMs + 1500))` — музыка в кабинете мягко приглушается до `15%`, не обрываясь резко; в `finally` (по завершении или отмене) вызывается `releaseDuck()`.
   - Если параллельно активна диктовка (`setMicMuteLock("dictation", true)`), музыка уже на паузе (`muted_by_mic`) и дакинг не мешает ей оставаться выключенной до конца диктовки.
4. **UX и 3 среды выполнения (`web_browser` | `desktop_native` | `android_capacitor`):**
   - **По умолчанию — ТИХИЙ режим (`ttsAutoSpeak: false`)!** Ассистент никогда внезапно не начинает кричать в кабинете с пациентом.
   - В шапке шторки ассистента (`DentaAssistantDrawer` / `ChairsideCopilotHUD`) — один спокойный переключатель **«Озвучивать ответы»** (иконка динамика `w-4 h-4`, Secondary/Ghost, `>= 44×44px` на мобильном `390×844`) + кнопка воспроизведения/остановки на отдельном сообщении.
   - **`web_browser`:** `POST /api/v1/speech/tts` → `Web Audio API` (с разблокировкой `AudioContext.resume()` строго от user gesture клика по микрофону/кнопке; при блокировке автовоспроизведения — честная подсказка без тихого падения).
   - **`desktop_native` (Electron):** дополнительно доступен локальный оффлайн `Piper` через `apps/api` (модель в `%APPDATA%/DENTE/models/tts/`, `0` облака, `~200 ms`), а также выбор аудиовыхода (гарнитура врача отдельно от колонок ресепшена!).
   - **`android_capacitor` (APK):** запрос системного `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK` через Capacitor-плагин перед проигрыванием (мягко приглушает стороннее аудио на планшете) и fallback на нативный Android `TextToSpeech` при полном оффлайне; кнопка «Стоп» в Thumb Zone (`min-h-[44px]`).

---

## 6. Поэтапная дорожная карта внедрения (`Wave LLM-0 .. Wave LLM-4`)

| Волна | Статус | Объём и точные файлы (`[ФАЙЛ:СТРОКА]`) | Гейты и DoD |
|---|---|---|---|
| **Wave LLM-0 / 1 / 2 / 4** | ✅ **Выполнено (архив)** | Детальные строки `L241–L244` перенесены 1:1 в [`_archive/08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION_ARCHIVE.md`](./_archive/08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION_ARCHIVE.md) | `d29edc9f93`, `ddb239b5fb` |
| **Wave LLM-4.1 (Загрузка `ai.env`, живой smoke, `cloud-relay` и расширение Decisions)** | 🟡 **Часть `794291f9` DONE (`29/29 ×2`, `TSC_API_EXIT=0`, `7` ф., ждёт `--only`), `76bba17a` IN FLIGHT** | 1. **✅ `794291f9`:** `loadLocalAiEnv.ts` (подключён в `assertEnvOnBoot.ts` до `AgentRouterClient`), `decisionsWorkflows.ts` (`suggestCrmDomainsWithDecisions` + `triageIncomingLeadWithDecisions`, **починен живой контракт Google `score ∈ [0, 3]` → `rawScore / 3`!**), **живой smoke (0 утечек ключей):** `gemini-decision-2` `200/820ms`, **`gemini-decision-1` `200/352ms` (в 2.3× быстрее!)**, **все 4 `Gemini TTS` `200/124–162 KB WAV`**, `dl.new` `k1/k2` `200/free/1M ctx` (транзиент `fetch failed 10.6s` на `k1`), `modular` `8` мод. `200/1030ms`. **Критичные факты смоука:** на `Cloptima` нет префикса `vertex_ai/` + асимметрия (`k1=3` мод., `k2=16` мод., вкл. `gemini-4-*`/`3.5-transcribe-live`/`3.7-flash`); на `Groq` `llama-4-scout-17b-16e-instruct` и `llama-3.3-70b-versatile` = **FALSE** (живые: `gpt-oss-120b`, `qwen3.8-27b`, `whisper-large-v3-turbo`); в `loadServerEnv.ts:52-53` и `poolTeardown.ts:32` не хватает `MODULAR_|CLOPTIMA_|DL_NEW_|KEENABLE_|TAVILY_|AGENTROUTER_`.<br>2. **🔒 `76bba17a`:** закрытие 4 пробоин обхода `apps/cloud-relay` (прод строго через релей; dev-прямой вызов только `DENTE_AI_ALLOW_DIRECT_FALLBACK=1` / `isByok`).<br>3. Фикс stale `clinicalModelRouter.test.ts` (**`✅ 73b8a9a90d`**).<br>4. Следующий хвост: реальный локальный `localSynthesizer` (Piper/Sherpa-ONNX) для `speech.ts:718-723`, кнопка озвучки в `ChairsideCopilotHUD.tsx`, allowlist-aware роутинг Cloptima `k1` vs `k2` и чистка `loadServerEnv`/`poolTeardown`. | Живой smoke PASS без утечки ключей (**✅**); `cloud-relay` E2E (`API → Ed25519 relay → mock upstream`); `rf_only` `403`; `0` stale тестов. |
| **Wave LLM-4.2 (Новые безлимитные квоты `Transcribe Live 1` + `Transcribe 1` batch + `Embedding 1/2`)** | ⏳ **Запланировано (`2026-12-26 21:21`)** | 1. Апгрейд `geminiBidi/types.ts:16` на `Transcribe Live 1` (`50K TPM`, `Unlimited`) после проверки реального ID в `GET /v1beta/models`.<br>2. Батч-транскрипция длинных консультаций/звонков через `Gemini Transcribe 1` (`3 900 RPD ×13`).<br>3. Гибридный поиск (BM25 + `Gemini Embedding 1/2`, `26 000 RPD`) по прайсу, техкартам и Базе знаний (`W82`). | `cloud-relay` allowlist; `rf_only` fallback на `GigaAM`/SpeechKit/BM25; замер TTFB и точности FDI. |
| **Wave LLM-4.3 (Opt-in `Native Audio Dialog` / `4 Live`, `4 Live Translate`)** | ⏳ **P2 Резерв** | 1. Opt-in «Голосовой напарник» и тренажёр админов на `Gemini 4/3.8 Live` / `2.5 Flash Native Audio Dialog` (`1M TPM Unlimited`, мутации строго через `HARD_LOCK`).<br>2. Апгрейд `apps/api/src/speech/geminiLiveTranslate.ts:71` (`ROT-060 I3` медтуризм `RU↔EN/AR/DE/UZ/KK`).<br>3. *(`Lyria Realtime` снята с повестки владельцем `2026-12-26` — не тратить время!)* | 0 мутаций мимо `HARD_LOCK`; обязательный текст к устному переводу ИДС/цен. |
| **Wave LLM-3 (Тонкий опциональный Keenable MCP справочник)** | ⏳ **P2 Резерв (после `LLM-4.1`, тонкий `lazy`-только)** | Небольшой отложенный (`toolMode: "lazy"`) адаптер `apps/api/src/ai/c1c4/keenableSearchAdapter.ts` + пресет в `mcpHubService.ts` строго для редких явных справочных запросов (`eIFU`/СтАР) с безусловным Zero-PHI скраббингом `forceMaskPii = true` и `TAINT_LOCK`. **НЕ раздувает базовый промпт агента.** | Red-Team тесты: 0 утечки ФИО/телефона/СНИЛС; SSRF → `403`; `rf_only` → `403`; `TAINT_LOCK` после вызова. |
| **Wave LLM-5 (95%-Ready Synthetic Clinic AI Video Benchmark)** | ⏳ **Обязательный предрелизный гейт (на 95% готовности)** | Живой сквозной видеопрогон (Playwright `recordVideo` `.webm/.mp4` + реальный Fastify + реальный PG18 + реальный LLM/Decisions/TTS/STT) синтетических клинических сценариев внутри 2 синтетических клиник (`solo_doctor` + `multi_chair_5`) с разбором скорости, точности, UX и озвучки. | Записанные видео-артефакты по 8 сценариям в `docs/proofs/ai-synthetic-video-benchmark/`, `0` зависаний/галлюцинаций/сломанных мутаций, личная приёмка владельцем. |

### 6.1. Зачем и где реально использовать `Google Decisions API` (`gemini-decision-2` #1 — `260 000 RPD`, `$0.10/1M in`, `$0.00 out`)

> **Сверено с официальными доками Google (`search_web`, `2026-12-26 22:39`):** **`gemini-decision-2` (Dec 2026)** строже и быстрее `gemini-decision-1` при **той же цене** (`$0.10/1M in`, `$0.00 out`, до `262 144` ток., до `1 000` вопросов в 1 prefill-проход!): **+13 пунктов точности** (79 на Artificial Analysis Decision Index, намного лучше русский и мультимодал), **`120–170 ms` warm end-to-end**, **честный `noul` `[0, 1]`** (v1 искусственно клиппила `[0.01, 0.99]`), **spread-aware confidence** для `score`. *(Наш единичный холодный замер `352ms vs 820ms` был cold-start/TLS джиттером — `decision-2` остаётся №1, `decision-1` строго fallback!)*
>
> **Ключевая мысль архитектора:** у нас уже подключены слоты `#1–#4`, а задача теперь — **снять всю «тупую классификационную» работу с дорогих чат-LLM** и перевести её в однопроходные вызовы `gemini-decision-2` (строго `0` диагнозов `MINE-10`, `0` расчётов денег/доз, `0` RBAC-проверок и `0` внешних вызовов при `rf_only`!).

| # | Контур | Статус | Вопрос Decisions API (`noul` / `choice` / `score`) | Зачем вместо большой LLM или хрупкого regex |
|---|---|---|---|---|
| **1** | **Pre-Gate маршрутизатор агента** (`clinicalModelRouter.ts` → `sessionLifecycle.ts:1270`) | ✅ **LIVE (`d29edc9f93`, слит с `#2` в `1d4b02930c`!)** | (a) `chairside_fast` vs `clinical_reasoning` (`tierConfidence >= 0.78`); (b) `promptInjectionSuspected` → `markSessionUntrustedTainted` (`TAINT_LOCK`) | Экономит квоту дорогих моделей на простых вопросах у кресла и ловит prompt-injection ещё до вызова функций. |
| **2** | **Предфильтр домена `crm_discover` (18 доменов, 134 действия)** | ✅ **LIVE (`145533962a`, слит с `#1` в 1 RTT в `1d4b02930c`!)** | `choice` по 1–3 релевантным доменам (`solo_doctor` отфильтрован ДО вызова) строго в `<turn_context>` хвост последнего `user`-сообщения (`0` байт дрейфа KV-кэша!) | Срезает лишние шаги поиска инструментов, сохраняя KV-кэш `dl.new`/`Modular`/`AgentRouter` (`>=95.5%` = бесплатные `20M/нед`!). |
| **3** | **Предохранитель перед мутацией (Sanity Check)** (`toolDispatcher.ts` → `mutationIntentGuard.ts`) | ✅ **LIVE (`145533962a`)** | `noul` (`>= 0.88`, с учётом русской речи `шестёрка слева снизу`/`полпятого`/`туда же` и активного зуба/пациента) до non-read/non-`HARD_LOCK` мутаций | Просит `INTENT_MISMATCH_CONFIRMATION_REQUIRED` вместо тихой записи галлюцинации в PG18 (`8e`, fail-open при `rf_only`/timeout). |
| **4** | **Триаж входящих звонков, чатов и лидов** (`leadDecisionsTriageEnricher.ts` ← 4 ingress-точки) | ✅ **LIVE (`145533962a`)** *(остальные ingress — аудит `12c93871`)* | `choice` + динамический `score` (`criteria.length - 1`) + `prompt_injection_risk` строго из `onTenantTxCommit` (ВНЕ PG TX!) | Разбирает тысячи обращений без траты чат-LLM, добавляет русские чипы `clinicalTags`, никогда не понижает `urgent`/`high`. |
| **5** | **Фильтр памяти врача и компакции (`memory worth-saving`)** | ✅ **LIVE (`1d4b02930c`, `memoryCandidateFilter.ts`, async `0ms` TTFT)** | `noul`: «содержит ли завершённый ход устойчивое правило клиники/врача, или это разовое „ок / готово“?» | Не засоряет профиль памяти мусором и не дёргает тяжёлую LLM-дистилляцию впустую. |
| **6** | **Приоритизация задач и передачи куратору / реколлов** | ⏳ **Блокер:** нет `clinical_ops_tasks` в `apps/api/src/` | `noul` / `score`: «нужно ли вмешательство человека (недовольство, перенос, отказ)?» | Держит будущий Центр задач (`08P`) чистым без ложных тревог, работает и для `solo_doctor`, и для колл-центра. |
| **7** | **Классификатор входящих сканов/PDF/фото** (вне DICOM: паспорт, СНИЛС, полис ДМС, гарантийное письмо, направление, ОПТГ/ТРГ/фото улыбки) | ⏳ **Запланировано (`Wave Decisions-2`)** | Мультимодальный 1-pass `gemini-decision-2`: `choice` (тип документа) + `noul` ×3 (разборчиво? есть подпись? нужна ручная проверка?) | Не жжёт дорогую Vision-чат модель на простую сортировку вложений в регистратуре и портале! |
| **8** | **Аудит звонков регистратуры и консультаций (Call-QA & Lost-Revenue)** (`services/telephony/callIntelligenceAnalyzer.ts`, после `Transcribe 1`, async `$0` out!) | ✅ **LIVE (`dca61c2593`, `callDecisionsClassifier.ts` ×9Q)** | 1 запрос × `9` вопросов: записался ли? названа ли цена/вилка? отработано ли «дорого/подумаю»? предложен ли лист ожидания? вежливость (`score 0..3`)? нужна жалоба/обратный звонок владельцу? | Заменяет дорогой LLM-аудитор звонков на `~$0.0001`/звонок, давая руководителю мгновенную воронку потерь выручки! |
| **9** | **Маршрутизатор ответов пациентов (`WhatsApp/TG/MAX/SMS` Recall & No-Show Win-Back)** (`messengerIngestion.ts` post-commit) | ✅ **LIVE (`dca61c2593`; UI `alertDomain` ждёт `b1021db3` после `429`!)** | `choice` (`confirm` / `reschedule` / `cancel` / `price_question` / `pain_urgent` / `opt_out_stop` / `complaint` / `smalltalk`) + `noul` (`152-ФЗ` отписка! острая боль!) | Мгновенно отлавливает `opt_out` («не пишите мне») и острую боль без чат-LLM, никогда не галлюцинируя свободные ответы! |
| **10** | **Самопроверка ReAct-шага & фильтр мусора из `crm_call` списков** | ⏳ **Запланировано (`Wave Decisions-3`)** | После тяжёлого ответа тула: `noul` («отвечает ли результат на запрос, или нужен retry/уточнение?») + сжатие списков до релевантных строк до следующего шага LLM | Режет квадратичный взрыв токенов на `4–6` итерациях ReAct и ловит тихие семантические промахи (`пустой []` не из-за того фильтра)! |
| **11** | **Голосовой роутер у кресла (`ambient` smalltalk vs команда)** | ⏳ **Запланировано (`Wave LLM-4.2/5`)** | `choice`: `clinical_note` / `tooth_command` / `assistant_question` / `patient_smalltalk_ignore` | Не сжигает токены агента и не дёргает формулу на фразы «прополощите рот», «удобно сидеть?»! |
| **12** | **Страж тона, жаргона и утечки ПДн на черновиках SMS/памяток перед отправкой** (`outboundDraftDecisionsGuard.ts`) | ✅ **LIVE (`dca61c2593`, `POST /api/v1/message-templates/render`, вне PG TX, fail-open `8e`)** | `noul` ×4 (`<<<DRAFT_TO_INSPECT>>>`), всегда `allowed: true` (`8e`), при сбое → `skipped_unavailable` | Подсвечивает риск админу/врачу до отправки без генерации лишнего текста (НЕ диагноз `MINE-10`!). |
| **13** | **Классификатор настройки клиники, интеграций и безопасности секретов** (`decisionsWorkflows.ts` → `evaluateSettingsSetupIntentWithDecisions`, `integrationSetupMatrix.ts` + `inspect_integration_setup_readiness`) | 🟡 **ON DISK (`e8d43e7e`, ждёт `--only`; `20/20 ×2`, `11/11 ×2`, `5/5 ×2`, `api tsc 0`)** | 1 вызов: `choice` `target_area` (`11` зон) + `choice` `provider_slug` (`33` провайдера) + `noul` `touches_money_or_secrets` + `noul` `wants_diagnostic_probe`. `0` HTTP при inline-секрете (`detectAndRedactInlineSecrets`), RBAC `403` ДО Decisions/БД, fail-closed `requireHardLock: true` при сбое! | Снимает гадание по `33` провайдерам с большой LLM, не пускает сырые ключи в чат/историю/LLM и направляет секреты строго в `request_secret_input` (`clinicSecretVaultService`). *(Отдельный слой: `79` недостающих ключей в `SETTINGS_REGISTRY` + `4` рассинхрона enum сейчас чинит `07f4e2e4`.)* |

**Обязательные твики скорости и токенов (`08S §6.2`, статус на `2026-12-27`):**
1. **1 RTT вместо 2:** `#1 + #2` слиты в один prefill-проход (`✅ 1d4b02930c`).
2. **HTTP/TLS Keep-Alive (`undici.Agent`):** общий keep-alive (`30s`) в `proxyDispatcher.ts` / `sealedGatewayTransport.ts` / `googleDecisionsClient.ts` / `agentRouterCore.ts` / `cloud-relay/egressProxy.ts` (`✅ 1d4b02930c`; **P0 БЕЗОПАСНОСТЬ:** пароль SOCKS5 убран из `proxyDispatcher.ts:89` в `dca61c2593` — **владельцу сменить пароль на `80.85.247.137:1080`!**).
3. **Телеметрия `cached_tokens / prompt_tokens`:** `undefined` вместо ложного `0%` (`✅ 1d4b02930c`).
4. **Tier-0 Детерминированный Fast-Path:** нулевой вызов `Decisions` и LLM на очевидных командах («ок/да/спасибо», навигация «открой расписание», точные короткие запросы).
5. **Cooldown `AgentRouter 403` IP allowlist:** не тратить `268 ms` впустую на каждом ходе, пока IP не добавлен в панели AgentRouter.
6. **Компактный сериализатор `crm_call`:** вырезать повторяющиеся `organizationId`/`null`/`createdAt` из ответов списков до возврата в следующий ReAct-шаг (`-40..65%` tool-токенов!).

> **Красная линия `Decisions API`:** НИКОГДА не использовать для постановки клинических диагнозов (`MINE-10`), расчёта денег/доз (`*Kopecks` — только детерминированный `money.ts`), проверки прав (`RBAC` — только серверный `PERMISSIONS` enum) или при `privacyMode === "rf_only"` (только fail-open на детерминированный роутер/РФ-шлюз).

---

## 7. Wave LLM-5 — 95%-Ready Synthetic Clinic AI Video Benchmark (живой видеопрогон AI-агента)

> **Постановка владельца (`2026-12-26`):** Когда CRM готова на `~95%`, вместо сухих юнит-тестов проводим **полноценный живой видеопрогон** полностью синтетических сценариев внутри синтетических клиник, чтобы увидеть и услышать в реальном времени, насколько быстро, умно, точно и удобно работает наш AI-агент.

### 7.1. Две синтетические клиники-полигона (100% реальный PG18 + Fastify + Vite, 0 моков UI)
1. **Полигон А — «Соло-кабинет» (`solo_doctor`, 1 кресло):** врач сам ведёт расписание, осмотр, смету и кассу (`0px` ассистентов/ЗП/координаторов).
2. **Полигон Б — «Клиника на 5 кресел» (`multi_chair_5`, 12 ролей):** регистратура, терапевт, хирург-имплантолог, ортопед, куратор, руководитель — проверка ролевой изоляции RBAC и межмодульной синхронизации.

### 7.2. 8 обязательных сквозных видео-сценариев
1. **Острая боль за 15 секунд (голос → карта → план → касса):** врач диктует жалобу и статус по зубу 36 → ассистент обновляет одонтограмму Wheeler 2.5D, заполняет дневник визита, добавляет лечение пульпита в смету, UI обновляется без перезагрузки, агент коротко отчитывается голосом (TTS + `Mic-Lock`).
2. **Многошаговая ReAct-цепочка консультации:** поиск пациента → проверка истории/аллергий → батч-обновление 4 зубов в формуле → сбор 3-тарифного плана (Эконом/Оптимум/Премиум) → запись на следующий визит с проверкой коллизий слотов → подготовка печатного плана A4.
3. **Умный быстрый триаж (`Google Decisions API`):** мгновенная реакция (`< 1s`) на простые вопросы («кто следующий пациент?», «какой долг у Иванова?», «покажи свободные окна завтра утром») без тяжёлых лишних шагов.
4. **Навигация по всей CRM и живой контекст экрана:** переходы между `#schedule` → `#patients` → `#finance` → `#inventory` → `#analytics`, агент всегда видит открытую карточку/вкладку и не переспрашивает очевидное.
5. **Откат ошибки (`AiActionUndoBar`) и `HARD_LOCK`:** попытка возврата денег / удаления / массовой отправки требует явного подтверждения врача; случайное добавление услуги откатывается одним нажатием без рассинхрона БД и UI.
6. **Отказоустойчивость провайдеров под нагрузкой:** имитация `429` на первом ключе → бесшовный failover на следующий ключ/провайдер без потери контекста и без обрыва ответа (`0` утечек ключей).
7. **Ролевая изоляция (`doctor` vs `admin` vs `owner`):** врач в клинике на 5 кресел просит аналитику прибыли (`P&L`) или кассовую инкассацию → честный отказ без утечки чужих цифр; руководитель получает реальную сводку из PG18.
8. **Синтетическая мобильная смена (`390×844` Dark/Light):** голосовая диктовка + шторка ассистента + озвучка ответа + кнопка «Стоп» в Thumb Zone без перекрытия `MobileTabBar`.

### 7.3. Артефакты приёмки `Wave LLM-5`
- Записанные видео (`docs/proofs/ai-synthetic-video-benchmark/scenario-01..08.webm` + сводный таймкод-лог latency/tokens/tool-calls/TTS TTFB).
- Чеклист дефектов реакции/текста/UI (`0` заиканий TTS, `0` эха микрофона, `0` фантомных диагнозов MINE-10, `0` дежурной лести и заискивающих вступлений, `0` рассинхрона PG18 ↔ React Query).

---

## 8. Как сделать AI-агента действительно быстрым, умным и безотказным (Архитектура `Agent Excellence`, `2026-12-26`)

> **Принцип:** не наращивать число инструментов и не раздувать промпт — убирать лишние RTT, гарантировать KV-кэш `>=95.5%` на `dl.new`/`Modular`/`AgentRouter`, давать агенту композитные транзакционные действия и жёсткий детерминированный контроль честности отчёта.

1. **Предзагруженный `<live_context>` в хвосте последнего `user`-сообщения (`-1..2` хода на 80% запросов):** вместо того чтобы тратить `search_patient → get_emk` на карточку, которая уже открыта у врача на экране, передаём компактный (`<= 1 200` ток.) срез (маршрут, активный пациент/визит/долг/открытая вкладка/изменённые зубы/`clinicMode`). **Строго в хвосте `user`, 0 байт в `system` → 0 дрейфа KV-кэша!**
2. **Побайтово замороженный префикс (`Prefix Pinning`, цель: `dl.new >= 95.5%` бесплатно `20M/нед`):** в `system` + `tools[]` запрещены текущее время с секундами, имя пациента, случайные ID и свежие куски памяти. Динамика (дата в `clinicTimezone`, память, подсказки `Decisions #2`) едет только в `<turn_context>` хвоста.
3. **Композитные клинические макро-тулы вместо 5–6 ReAct пинг-понгов (1 вызов = 1 PG18 TX = 1 Undo):**
   - `lookup_patient_360` (карта + долг + 3 визита + активные планы + ближайшие слоты + метаданные снимков одним параллельным чтением);
   - `apply_visit_bundle` (зубная формула + структура дневника + позиции плана в одной ACID TX под одним `batchUndoId`);
   - `prepare_consultation_options` (3 тарифа строго из реального прайса клиники);
   - `resolve_day_brief` (ролевая сводка смены за 1 вызов);
   - **Pre-Attach схем из `Decisions #2`:** когда `gemini-decision-2` уже выбрал 1–3 домена, подкладывать их компактные схемы прямо в `<turn_context>`, срезая отдельный ход `crm_discover`!
4. **Пакетный read (`crm_call_batch`) + превью диффа + единый `batchUndoId`:** независимые чтения летят параллельно в 1 шаге; мутации `>=2` сущностей показывают карточку диффа (`Зуб 36: Интактный → Пульпит · +14 500 ₽`), а откат `AiActionUndoBar` возвращает всю цепочку атомарно.
5. **Детерминированный Grounding Check против «врущего успеха»:** расширяем `stepOutcomeBuilder.ts` — каждый упомянутый ID/зуб FDI/сумма `*Kopecks`/слот в финальном тексте сверяется с реальными результатами инструментов этого хода; ошибка инструмента принудительно рисуется явным блоком с «Повторить», а `Decisions #10` ловит тихие семантические промахи (`[]` из-за кривого фильтра).
6. **Непрерывный Golden Eval Flywheel (`50` реальных RU-сценариев, ещё ДО видеопрогона `Wave LLM-5`):** жаргон («шестёрка снизу слева», «полпятого»), тёзки (уточнение вместо `.limit(1)`), `409 SlotOccupied` восстановление, попытка `doctor` открыть `P&L`, prompt-injection, составные команды — метрики: точность инструментов/аргументов, `<= 2` LLM-ходов, `KV-cache hit %`, `0` ложных успехов, `p95` latency, `$`/ход.
7. **Воспринимаемая скорость и живая адаптация под клинику:**
   - честный мгновенный статус (`< 50 ms`: «Ищу карту Смирновой…», без «ReAct step 2» / `crm_discover`);
   - ранний старт озвучки TTS на первом коротком предложении сразу после `COMMIT`;
   - гибридный **BM25 + `Gemini Embedding 1/2` (`26 000 RPD`)** по реальному прайсу клиники + `clinic_speech_glossary` (`DDL 0368`: самообучение на правках врача после STT);
   - тихие счётчики задач вместо навязчивых попапов ассистента при открытии смены.
8. **Порядок внедрения (без хаоса):** (1) аудит чистоты KV-префикса `systemPromptBuilder.ts` + слияние `#1+#2` + `keep-alive` + `cached_tokens` *(в работе `12c93871`)*; (2) `lookup_patient_360` + Pre-Attach схем `Decisions #2` + `batchUndoId` + Grounding Check; (3) `50`-сценариев Golden Eval Harness; (4) `Transcribe Live 1` + `Embedding 1/2` (`Wave LLM-4.2`); (5) `8` видео-сценариев `Wave LLM-5`.

---

## 9. Боевой аудит голосовых ТЗ (`12/5`, `12/23`, `12/28`): OPG 6-frame, без хардкода моделей и `demo_cbct` валидация

> Проверено по коду `2026-12-28` (`HEAD = 57218296ee`). Вскрыты **2 реальных Потёмкин-бага** в контуре КЛКТ/ОПТГ VLM (в работе у слота #3 `1b21e13e`):

| Требование из голосовых | Реальность в коде (`[ФАЙЛ:СТРОКА]`) | Статус / действие |
|---|---|---|
| **4–6 смещённых/разнотолщинных ОПТГ с сеткой `0..1000` → мультимодальная VLM → JSON зубов/координат/плана** | Фронт `opgMultimodalBatchBuilder.ts` честно строит `V1_CORE`, `V2+4MM`, `V3-4MM`, `V4-MAX`, `V5-MAND`, `V6-THIN` с сеткой `0..1000` и `mmPerPx`, но **`opgMultimodalBatchService.ts:227-241` отправляет в VLM только `parsed.frames[0]`**, а срезы `1..5` выкидывает в текстовую строку! | **🔴 P0 Потёмкин №1 (у `1b21e13e`):** передавать **все 4–6 кадров** реальными изображениями в `visionCascadeClient.ts` с `compressImageBatchForByteBudget` и `shouldSkipVisionSlotForImages` + мутационный тест `imageCount === 6`. |
| **Динамический список моделей, без зашитых ID, честная недоступность** | `modelManifestV2.ts` + `manifestSigner.ts` + `licenseAuthGuard.ts` живые, НО в **`opgMultimodalBatchService.ts:233` и `cbctInitialScoutService.ts:293`** зашиты `"gemini-3.6-flash"` и `provider: "gemini"`. | **🔴 P1 Потёмкин №2 (у `1b21e13e`):** брать модель/провайдера строго из `resolveSealedAiGatewayRoute`; при отсутствии живой модели — честный `degradedFallback: true` + `degradedReasonRu`. |
| **Фоновые поперечные срезы `4/6/9/12/16` (`1–2 мм`) + предложение импланта** | `offscreenBackgroundVoxelSlicer.worker.ts` + `POST /api/imaging/cbct/background-slicer-propose` + UI в `CbctInitialScoutPanel.tsx`. | Проверка `runBackgroundSlicerProposal` (коллаж с сеткой, 0 хардкода моделей) у `1b21e13e`. |
| **Аналитическая детекция дуги КЛКТ (без нейронок) + живые `.dcm` прогоны** | `autoDetectDentalArch` + `apps/api/data/radiology/demo_cbct` (`314` `.dcm` файлов) + `zakharovRealEndoValidation.test.ts` + `cbctRealDemoCtIntegration.test.ts`. | `1b21e13e` снимает честные метрики (без подгонки). *Ограничение физики:* по 2D ОПТГ оценивается высота кости, толщина гребня — только на ортогональных поперечных срезах КЛКТ. |
| **Анализ фотопротокола/рентгенов в фоне** | `photoTriageVisionService.ts`, `photoBridgeUploadRoute.ts`, `PhotoTriageBadge.tsx`. | Тест `photoTriageVisionAndBridge.test.ts ×2` у `1b21e13e`. |
| **Лёгкая База знаний с иллюстрациями (Ильяхов)** | `KnowledgeBaseHubModal.tsx` (`React.lazy`, `0 КБ` cold start) + `24` WebP в `apps/web/public/kb-screens/` (`12` разделов Light/Dark). | `1b21e13e` сверяет `mtime` WebP vs последние UI-волны (кандидат на пересъёмку после R2 UI). |
| **Локальный STT как в Telegram (`12/5`)** | Мёртвый серверный `onDeviceStt` удалён (`76299c64fd`); `electron/src/stt/` (`8` моделей MIT/Apache-2.0) в статусе `PENDING RELEASE`. | Онлайн-MVP — **100% серверный голос**; опциональный скачиваемый Electron-пакет `GigaAM-v3/v4` (`~230 МБ`) описан в [`08N §6.2`](./08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md). |

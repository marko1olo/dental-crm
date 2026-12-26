# Том 08S-LLM — Стек провайдеров, маршрутизация квот, перенос `llm_stack_export_20261226`, Keenable MCP и голосовой контур (TTS) ИИ-ассистента DENTE CRM

> **Статус:** Канонический архитектурный чертёж и план внедрения (`2026-12-26`, ветка `main`)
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
| **Google AI Studio / Vertex Express** | `GOOGLE_API_KEYS` (`GEMINI_API_KEYS`) | `AQ.<50 симв.>` (`53` симв.) | **13** | REST `generativelanguage.googleapis.com/v1beta`, OpenAI-compat `/v1beta/openai`, WS BiDi `BidiGenerateContent` | **1M-ctx (5 моделей):** `gemini-helium`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3-flash-preview`; **Lite (2):** `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`; **Gemma 4 (2):** `gemma-4-26b-a4b-it`, `gemma-4-31b-it`; **Decisions (2):** `gemini-decision-2`, `gemini-decision-1`; **TTS (4):** `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`, `gemini-2.5-flash-preview-tts` | **×13:** 1M-ctx **`1 300 RPD`** (`5 RPM/250K TPM/20 RPD`); Lite **`13 000 RPD`** (`15 RPM/500 RPD`); Gemma 4 **`374 400 RPD`** (`30 RPM/16K TPM/14.4K RPD`); Decisions **`5 200 RPM / 1.3M TPM / 260 000 RPD`** (`0` out tok); TTS **`156 RPM / 520 RPD`** (`3 RPM/10 RPD`) | **Изоляция кулдаунов по контурам!** Decisions, Grounding и TTS ведут отдельные карты кулдаунов, не отравляя основной пул; бан модели по `429` только при `alive == 0` | Блок (`403`) |
| **Groq Cloud** | `GROQ_API_KEYS` | `gsk_<52 симв.>` (`56` симв.) | **7** | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `meta-llama/llama-4-scout-17b-16e-instruct`, `whisper-large-v3-turbo` | `gpt-oss-120b`: `~8K TPM` (skip при headroom `<256`); `qwen3.8-27b`: `1 000 OTPM` (`max_tokens <= 950`, skip при `est_in > 6000` и на альбомах `>1` фото); Vision: `<= 220 KB`; Whisper: `<= 24 MB` | Round-robin + по-модельный `TPD` кулдаун; **не** передавать `reasoning_effort` в `gpt-oss-120b` | Блок (`403`) |
| **AgentRouter** | `AGENTROUTER_API_KEYS` | `sk-<48 симв.>` (`51` симв.) | **2** | `https://agentrouter.org/v1` | `deepseek-v4.1-flash` | Обязательны `User-Agent: opencode/1.18.25` и явный `max_tokens=100000` | Sticky / round-robin; учитывать ложный `content-blocked` на русском слове «ключевое» | Блок (`403`) |
| **Keenable AI-Search** | `KEENABLE_API_KEYS` | `keen_<id>_<64hex>` (`80` симв.) | **3** | MCP HTTP: `https://api.keenable.ai/mcp` (`X-API-Key`) \| REST: `/v1/search`, `/v1/fetch` | `mode=pro` AI-поиск + извлечение страниц (`eIFU`/`PubMed`/`Cochrane`/СтАР) | `100 000` бесплатных поисков/мес × `3` = **`300 000` поисков/мес** | Ротация 3 ключей с отдельным кулдауном `keenable`; строго за 152-ФЗ Zero-PHI барьером | Блок (`403`, кроме явных публичных справочников без ПДн по политике клиники) |
| **Tavily / DDGS** | `TAVILY_API_KEY` / keyless | `tvly-dev-<32 симв.>` (`41` симв.) | **1** (+DDGS) | Tavily API → `ddgs` | Резерв веб-поиска после Keenable | Резервный контур | Только при отказе/исчерпании всех 3 ключей Keenable | Блок (`403`) |
| **РФ-суверенные (`rf_only`)** | `YANDEX_API_KEY`, `GIGACHAT_API_KEY`, `SALUTESPEECH_API_KEY` | `Api-Key` / OAuth2 Basic | клиника / VPS | `/rf-gateway/v1/*` (прямой выход из РФ, минуя foreign egress!) | `yandexgpt-pro`, `GigaChat-2-Pro/Max`, `yandex-speechkit`, `salutespeech`, локальный `Ollama`/`GigaAM`/`Piper` | По тарифам клиники / VPS | Прямой egress строго из РФ; 0 зарубежных вызовов | **Разрешено (`100%` 152-ФЗ)** |

> **Чёрный список мёртвых / 0-квотных моделей Google AI Studio (не включать в активные каскады `GOOGLE_API_KEYS`):** `gemini-3.7-flash` (в Google AI Studio free; на Cloptima доступен отдельно), `gemini-3.5-flash` (AI Studio), `gemini-2.0-flash`, `gemini-2.0-flash-lite`, `gemini-2.5-flash-lite` (`404`), `gemini-4-neon` (0 free-квоты AI Studio — брать через Cloptima), `gemini-4-carbon` (0 free-квоты AI Studio — брать через Cloptima), `gemini-3.1-pro` / `gemini-3.1-pro-preview` (0 free-квоты AI Studio — брать через Cloptima), `models/gemma-3-27b-it`.

---

## 2. Матрица боевых каскадов DENTE CRM по типам задач

> **Прод-инвариант маршрута (НИКАКОГО `врач → Лос-Анджелес`!):** `Браузер / Electron / Android → Fastify API клиники (RBAC, 152-ФЗ, privacy firewall) → Наш VPS apps/cloud-relay (Ed25519, ключи провайдеров ТОЛЬКО здесь, costGuard, egressProxy для зарубежных провайдеров) → Google / Modular / Cloptima / dl.new / YandexGPT / GigaChat`. Прямой вызов провайдера из `apps/api` допустим **строго** при явном `isByok === true` или `DENTE_AI_ALLOW_DIRECT_FALLBACK="1"` (dev-тесты). **Вскрыты и закрываются слотом `76bba17a` 4 пробоины обхода (`2026-12-26 21:05`):** (1) `googleDecisionsClient.ts:36,367` шёл напрямую в `generativelanguage.googleapis.com/v1beta/decisions`; (2) `geminiTtsAdapter.ts:53,234` шёл напрямую в `generativelanguage.googleapis.com/v1beta/models`; (3) `visiograph.ts:161,167,183` шёл напрямую в `api.groq.com`/`generativelanguage.googleapis.com`; (4) `apps/cloud-relay/src/routes/aiGateway.ts:276-315` + `rfPolicyRouter.ts:32,144-215` не имели маршрута `/decisions` и не содержали `gemini-decision-*` и `gemini-*-tts` в `DEFAULT_ALLOWED_MODELS`.

Все маршруты ниже работают через единый Sealed AI Gateway (`apps/cloud-relay/`) при `server_managed`; в режиме `rf_only` все зарубежные провайдеры физически отсекаются на `403 RF_ONLY_POLICY_VIOLATION`, а нагрузка автоматически идёт в столбец `rf_only`.

| Задача / слот `ModelManifestV2` | Primary (`anonymized_cloud`) | Secondary / Failover 1 | Failover 2 / High-Quota | `rf_only` (152-ФЗ РФ) | Инварианты и лимиты |
|---|---|---|---|---|---|
| **1. Agent ReAct Primary** (`chairside_fast` / основной агент) | **dl.new** `deepseek/deepseek-v4.1-flash-1214` (бесплатные 20M/нед при >=95.5% KV-cache!) | **Modular Cloud** `deepseek/deepseek-v4.1-flash-1214` (13 ключей, sticky `sessionId`) | **Cloptima** `gemini-3.8-flash` → **Google AI Studio** `gemini-helium` / `gemini-3.5-flash-lite` → **AgentRouter** `deepseek-v4.1-flash` | `GigaChat-2-Pro` → `yandexgpt-pro` → локальный `Ollama` | Замороженный `tools[]` + `compactStaticPrefix`; sticky `sessionId`; снятие старого `reasoning_content`; `0` скрытой подмены модели при 429 без уведомления |
| **2. Fast Triage / Pre-Gate** (`0` output tokens + `subagent_offload`) | **Google Decisions API** `gemini-decision-2` → `gemini-decision-1` (`5 200 RPM / 260 000 RPD`, `0` output tok) | **Cloptima** `vertex_ai/gemini-3.5-flash-lite` | **Google AI Studio** `gemini-3.1-flash-lite` → `gemini-3.5-flash-lite` → **Modular** `MiniMaxAI/MiniMax-M3.1-Flash` / `qwen/qwen3.8-27b` → **Google** `gemma-4-31b-it` (`<=12K` in) | `yandexgpt-lite` → `GigaChat-2` → локальный `Tier 0` детерминизм | Вход в Decisions API обрезать хвостом до `<= 75 000` симв. (защита от `50K TPM` на кириллице!); строгий `Number.isFinite` и `[0, 1]` |
| **3. Deep Clinical Reasoning & Compaction** (`clinical_reasoning`) | **Modular Cloud** `deepseek/deepseek-v4.1-flash-1214` | **Cloptima** `gemini-4-hydrogen` / `gemini-4-neon` | **Google AI Studio** `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.6-flash` → **Groq** `openai/gpt-oss-120b` (`est_in <= 7 200`) | `GigaChat-2-Max` → `yandexgpt-pro` | НЕ ставить `max_tokens` потолок на thinking-моделях Gemini (65 536 нативно); для Tier-2 компакции использовать дешёвый `vertex_ai/gemini-3.5-flash-lite` или `qwen/qwen3.8-27b` |
| **4. Vision / Photo Triage / Radiology Assist** (`clinical_vision`) | **Cloptima** `gemini-4-carbon` / `gemini-4-neon` / `gemini-3.8-flash` | **Google AI Studio** `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3-flash-preview` → `gemini-helium` | **Groq** `meta-llama/llama-4-scout-17b-16e-instruct` (строго `<= 220 KB` JPEG, одиночные фото!) | `GigaChat-2-Max` (Vision РФ) | **MINE-10:** только подсказки без диагнозов; `pixelPiiRedactor` + `stripImageDataUrlMetadata`; **запрещено** слать `image_url` в `gemma-4-*`; `qwen3.8-27b` пропускать на альбомах `>1` фото |
| **5. Research & Clinical Reference MCP** (`mcp_gateway`) | **Keenable MCP** (`https://api.keenable.ai/mcp`, `300 000`/мес, `mode=pro`, `X-API-Key`) | **Keenable REST** (`/v1/search` + `/v1/fetch`) → **Tavily** (`1` ключ) | **DDGS** (без ключа) | Локальная база клинических протоколов СтАР / `read_skill` (0 исходящего веба) | **Жёсткий Zero-PHI 152-ФЗ барьер** на входе; SSRF-проверка хостов; анти-рекламный фильтр клиник; обязательная `tainted_labels` маркировка ответа |
| **6. STT (Диктовка у кресла)** (`stt_cloud_live` / batch) | **Gemini Live BiDi** (`gemini-3.5-transcribe-live` через `/ws/gemini-live` Cloptima/Google) | **Google Gemini Batch Multimodal** (`3.5-flash-lite` → `3.1-flash-lite` → `3-flash-preview` → `3.6-flash`, `thinkingLevel=LOW`) | **Groq Whisper** (`whisper-large-v3-turbo`, `<= 24 MB`, 7 ключей) → локальный `GigaAM-v3`/`Whisper` → `webkitSpeechRecognition` | `yandex-speechkit` / `salutespeech` → локальный `GigaAM-v3`/`Whisper` | Ключ Google только на сервере/VPS (0 `?key=` на клиенте); не задавать `maxOutputTokens` в Gemini STT; фильтр `thought !== true` |
| **7. TTS (Голос ИИ-ассистента)** *(новый контур, §5)* | **Gemini TTS** (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`, `gemini-2.5-flash-preview-tts`, `520 RPD ×13`, спокойный голос) | **Локальный оффлайн Piper / Sherpa-ONNX** (`ru_RU` спокойный голос, 0 облака, 0 задержки сети) | **Yandex SpeechKit / SaluteSpeech** → браузерный `speechSynthesis` | **Локальный Piper / Sherpa-ONNX** → `yandex-speechkit` / `salutespeech` | **100% изолированные кулдауны TTS** (не трогать текстовый `GOOGLE_API_KEYS`); `Mic-Lock` + дакинг фоновой музыки `MA-3`; короткий отчёт `<= 250–400` симв. |

---

## 3. Карта переноса модулей `llm_stack_export_20261226` → TypeScript DENTE CRM

Сверено по живому коду `apps/api/src/ai/**`, `apps/api/src/speech/**`, `apps/cloud-relay/**` и Python-модулям экспорта (`[ФАЙЛ:СТРОКА]`):

| Python-модуль в экспорте | Решение | Что именно забираем / почему НЕ берём | Целевой SSOT в DENTE CRM (`[ФАЙЛ:СТРОКА]`) |
|---|---|---|---|
| `code_modules/gemini_client.py` (`4 875 L`) + `code_modules_dvachbot/common/token_pool.py` (`418 L`) | **Забрать точечно (частично уже лучше у нас)** | **Уже есть лучше у нас:** `KeyPoolManager` (`keyPoolManager.ts:95-270`) уже реализует sticky `sessionId` (FNV-1a), `BoundedTtlMap`, `402` per-key failover на мульти-пулах и `speech/keys/keyRotationEngine.ts` ведёт персистентный `speech-key-health.json`. **Забираем в Wave LLM-1/LLM-2:** (1) по-модельный `429` кулдаун `(key, model)` и правило бана модели `alive == 0` (`gemini_client.py`); (2) pre-flight TPM/OTPM skip-гарды для Groq (`gpt-oss-120b < 256`, `qwen3.8-27b <= 950`) и Gemma 4 (`<= 12K` in, бан `image_url`); (3) адаптер **Google Decisions API** (`/v1beta/decisions`, `_DECISION_MAX_INPUT_CHARS = 75_000`, порог `>= 2` ключей для `404/5xx`, `ValueError` guard на HTTP 200 HTML); (4) парсинг заголовка `Retry-After` и быстрый бонусный ретрай при `<2s` 429; (5) ретрай без `frequency_penalty`/`presence_penalty` на Gemini `400 "Penalty is not enabled"` (из `summarize.py:784`). | `apps/api/src/ai/router/keyPoolManager.ts`, `modelAdapters.ts`, `agentRouterCore.ts`, новый `apps/api/src/ai/router/googleDecisionsClient.ts`, `apps/cloud-relay/src/services/rfPolicyRouter.ts` |
| `code_modules_dvachbot/common/secret_redaction.py` (`88 L`) + `03_TRAPS` #20 | **Забрать немедленно (сделано в этой задаче!)** | Маскировка всех новых префиксов (`sk-mod-o-*`, `clop_vk_*`, `dl_sk_*`, `keen_*`, `AQ.*`, `tvly-*`, `AIza*`, `gsk_*`), query-параметров (`?key=`, `?api_key=`, `?access_token=`) и заголовков `x-api-key`/`x-goog-api-key` **СТРОГО ДО** обрезки строки ошибки (`slice(0, 240)`). | `apps/api/src/ai/router/keyPoolManager.ts` (`maskKeysInText`), `apps/api/src/speech/keys/keyHashing.ts` (`sanitizeProviderErrorMessage`), `packages/shared/src/logging/sanitizer.ts` (`sanitizeString`) |
| `code_modules/web_lookup.py` (`1 783 L`) + `search_engine_safe.py` (`65 L`) | **Забрать ядро (SSRF + анти-реклама + ранжирование EBM)** | **Уже есть у нас:** `apps/api/src/ai/c1c4/ssrfEgressGuard.ts` (`validateExternalHttpUrl`), `mcpHubService.ts` (`wrapUntrustedData`, `markSessionUntrustedTainted`, `AiPrivacySession`). **Забираем в Wave LLM-3:** (1) доменное ранжирование медицинских источников (`PubMed`/`PMC`/`Cochrane`/СтАР/`eIFU` PDF производителей выше общего веба); (2) отсев SEO-рекламы стоматологических клиник («акция на имплантацию», «рассрочка», «бесплатная консультация»); (3) санитизатор выдержек `sanitizeExcerpt` с сохранением клинических `< 2 мм` / `> 5 мг` при удалении HTML/prompt-injection маркеров; (4) защиту ссылок со скобками в URL (`Пломба_(стоматология)` + `_trim_unbalanced_parens`) и цепочку `Keenable MCP → Keenable REST → Tavily → DDGS`. | Новый `apps/api/src/ai/c1c4/keenableSearchAdapter.ts` + пресет в `mcpHubService.ts` (`slug: "keenable-clinical-search"`) |
| `code_modules/vision.py` (`1 655 L`) | **Забрать 4 точечных гарда (остальное у нас лучше)** | **Уже есть лучше у нас:** `apps/api/src/ai/vision/imagePreprocessor.ts` (`sharp` CLAHE + `pixelPiiRedactor` + `stripImageDataUrlMetadata`), `visionCascadeClient.ts` (Sealed Relay + `prepareAiOutboundGuard` + `recordAiUsage`), `visionTypes.ts` (`sanitizeVisionClinicalText`, MINE-10). **Забираем в Wave LLM-2:** (1) пропуск `qwen3.8-27b` на сериях `> 1` фото (`950 OTPM`); (2) ступенчатый ресайз под `<= 220 KB` строго перед Groq Vision и 413-retry tiers (`560→420→300px`), с `limitInputPixels` в `sharp` (анти decompression bomb); (3) слово-граничную проверку `413` (`\b413\b|payload too large|request entity too large`, чтобы `"413000 tokens"` не рвал каскад!); (4) фильтр мусорного foreign-script вывода (`VISION_MAX_FOREIGN_SCRIPT_RATIO = 0.10` с белым списком стоматологической латыни `FDI`/`CBCT`/`MTA`/`NaOCl`/`EDTA`). **НЕ берём:** YCbCr skin-ratio из `site_tgach/vision.py` (нерелевантно стоматологии). | `apps/api/src/ai/vision/visionCascadeClient.ts`, `imagePreprocessor.ts`, `visionTypes.ts` |
| `code_modules_dvachbot/common/tts_engine.py` (`2 135 L`) + `05_DVACHBOT_CYBERCHAD_TTS.md` | **Забрать архитектуру движка (0% мемного контента!)** | **Забираем в Wave LLM-4 (§5):** (1) Stage 0 Gemini TTS (`4` модели × `13` ключей = `520 RPD`, **полностью изолированные кулдауны** от текстового пула, обработка `inlineData`/`inline_data`, обрезка нечётного байта `L16` PCM, кламп `sample_rate` `[8000..96000]`, пропуск `thought: true`); (2) локальный оффлайн Piper/ONNX (сериализация через lock из-за непотокобезопасности `espeak-ng`, атомарный LRU+диск кэш, 0 кэширования облачных эмоций); (3) клинический препроцессор `cleanClinicalTtsText` (щит JSON/тегов/отказов, нормализация пауз `—`/`...`, числительных, валют `₽`, единиц `мг`/`мл`/`мм` и FDI); (4) `15 ms` fade-out + `60 ms` pad в конце, чтобы плеер не рубил последний слог. **Выкидываем полностью:** `persona_roster.py`, `cyberchad_coordinator.py`, `audio_effects.py`, все промпты `/b/`, мат, агрессивный pitch-down и привязку к Telegram `send_voice`. | Новый `apps/api/src/speech/tts/` (`clinicalTtsRouter.ts`, `geminiTtsAdapter.ts`, `clinicalTtsTextNormalizer.ts`), `apps/web/src/services/voice/assistantTtsPlayer.ts`, `apps/web/src/services/audio/ambientAudioDuckingBus.ts` |
| `code_modules/gemini_knowledge.py` (`721 L`) + `distiller.py` | **Забрать 2 паттерна** | (1) `was_last_call_truncated()` → маркировка неполной дистилляции/памяти врача без затирания прошлого профиля при 2 обрывах подряд (`03_TRAPS` #16); (2) резерв времени для last-resort модели внутри общего дедлайна (`_LAST_RESORT_RESERVE_SECONDS`). | `apps/api/src/ai/harness/resilience/structuredCompactionEngine.ts`, `apps/api/src/routes/agent/agentSettingsAndMemoryRoutes.ts` |
| `code_modules/runtime_guard.py` (`1 143 L`) + `blocking_tools.py` (`3 186 L`) | **Идейно (уже закрыто нативно в Node/Fastify/Electron)** | В Node.js Fastify нет Python GIL и `blocking_tools` подпроцессов, но **забираем 2 инварианта:** (1) строгую изоляцию мутабельных файлов кулдаунов в тестах (проверять `DENTAL_SPEECH_KEY_HEALTH_FILE=off` в тест-раннере, аналог `03_TRAPS` #22); (2) RSS watchdog пороги под 4 ГБ ОЗУ (`600/750/850 MB`) в `electron/src/managedProcessLifecycle.cjs` и `apps/cloud-relay/src/server.ts`. | `apps/api/src/speech/keys/keyHashing.ts`, `electron/src/managedProcessLifecycle.cjs` |
| `code_modules_dvachbot/common/extractive_summary.py` (`596 L`) | **НЕ брать (у нас уже лучше)** | В DENTE уже есть специализированный `packages/shared/src/ai/compactor/` (`buildExecutiveSummaryBlock` с `[SAFETY_ANCHOR]`, FDI, МКБ-10, `*Kopecks`) и `apps/api/src/ai/harness/resilience/structuredCompactionEngine.ts` (`extractive_fallback`). В `extractive_summary.py` — парсер постов имиджборд и мемы. | `[ПРОВЕРЕНО: УЖЕ ЛУЧШЕ В DENTE]` |
| `html_safe.py`, `tg_safety.py`, `bot_watchdog.py`, `common/bot_pool.py`, `common/db_pool.py`, `site_tgach/*`, `cyberchad_tts/{persona_*,cyberchad_*}` | **Выкинуть** | Специфика Telegram-ботов (`Telethon`/`aiogram`), SQLite-ботов и имиджборд (`tgach.top`, CDN-зеркала `catbox`/`imgbb`/`pixhost`, `danbooru`/`gelbooru`). У DENTE — PG18 `pg.Pool` + `FORCE RLS` + `escapeHtml` из `packages/shared/src/utils/strings.ts`. | Не переносить |

### 3.1. Ловушки из `03_TRAPS_HINTS_AND_GOTCHAS.md`: аудит текущего `apps/api/src/ai/`

| Ловушка из `03_TRAPS` | Текущее состояние в DENTE CRM | Действие |
|---|---|---|
| **#1** Не резать `max_tokens` на thinking-моделях Gemini | В `apps/api/src/ai/router/modelAdapters.ts:1265` стоит `effectiveMaxTokens = params.max_tokens ?? MIN_REASONING_MAX_TOKENS (4096)` даже для thinking-моделей Gemini! | В Wave LLM-2: для Gemini thinking-моделей (не Gemma 4) при отсутствии явного `params.max_tokens` не зажимать `max_tokens` до `4096` (опускать или ставить `>= 16 384`). |
| **#2** `AgentRouter` требует `User-Agent: opencode/1.18.25` + `max_tokens=100000` | В `modelAdapters.ts:1032` всегда шлётся `User-Agent: DENTE-CRM/1.0`. | В Wave LLM-2: при `baseUrl.includes("agentrouter.org")` выставлять `User-Agent: opencode/1.18.25` и `max_tokens` минимум `65536..100000`. |
| **#3–#6** Groq `8K TPM`, Qwen `950 OTPM`, `gemma-4` без `image_url` и без `reasoning_effort` | Pre-flight TPM/OTPM skip-гардов для Groq и `gemma-4` в `agentRouterCore.ts` / `visionCascadeClient.ts` ещё нет. | Добавить в Wave LLM-2 (`preFlightProviderGuard` до сетевого вызова). |
| **#8–#13** Изоляция кулдаунов Decisions/Grounding/TTS; бан модели только при `alive == 0` | В `speech/keys/modelHealthEngine.ts:154` одиночный `404` сразу банит модель на 24ч; в `keyPoolManager.ts` нет пер-модельного `(key, model)` кулдауна (только глобальный по ключу). | В Wave LLM-2: ввести `(key, model)` карту кулдаунов в `KeyPoolManager`, порог `>= 2` ключей для `404/503` на мульти-пулах и строго изолированные пулы для Decisions/TTS. |
| **#19–#20** Порядок `429` ДО `500/503` + редакция секретов ДО `slice` | `keyRotationEngine.ts:518` уже проверяет `429` до `5xx`; но `maskKeysInText` и `sanitizeProviderErrorMessage` не ловили `AQ.*`, `dl_sk_*`, `keen_*`, `tvly-*`. | **Закрыто в этом коммите (Wave LLM-0):** `keyPoolManager.ts`, `keyHashing.ts`, `packages/shared/src/logging/sanitizer.ts` + 6Г-тесты. |
| **#22** Тесты не должны мутировать боевые файлы кулдаунов | `speech/keys/keyHashing.ts:44` читает `.data/speech-key-health.json`, если не выставлен `DENTAL_SPEECH_KEY_HEALTH_FILE=off`. | При тестах всегда задавать `DENTAL_SPEECH_KEY_HEALTH_FILE=off` или temp-путь (проверять в CI/тест-хелперах). |

---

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
| **Wave LLM-0 (Секреты, `dl.new`, алиасы, маскировка)** | ✅ **Выполнено (`2026-12-26`)** | 1. `local-secrets/ai.env` (gitignored, `43` дедуплицированных ключа) + `local-secrets/ai.env.example` (отслеживаемый шаблон).<br>2. Маскировка `sk-mod-o-*`, `clop_vk_*`, `dl_sk_*`, `keen_*`, `AQ.*`, `tvly-*`, `?key=`, `x-api-key` в `apps/api/src/ai/router/keyPoolManager.ts`, `apps/api/src/speech/keys/keyHashing.ts` (строго ДО `.slice(0, 240)`), `packages/shared/src/logging/sanitizer.ts`.<br>3. Поддержка `dl_new` (`https://api.dl.new/v1`, sticky `sessionId`, `rf_only` `403`) + env-алиасов `MODULAR_CLOUD_API_KEYS`/`CLOPTIMA_AI_TOKENS` + `vertex_ai/gemini-3.5-flash-lite` + живых моделей в `apps/api/src/ai/router/modelAdapters.ts`, `agentRouterCore.ts`, `aiQuotaService.ts`, `apps/cloud-relay/src/services/rfPolicyRouter.ts`, `aiGateway.ts`, `server.ts`.<br>4. 6Г-тесты с синтетическими ключами (`llmStackSecretMaskingAndDlNew6G.test.ts` + расширение `modularCloptimaStickyR4a.test.ts`). | `git status` без `ai.env`; `0` реальных ключей в репо; `tsc = 0`; `×2` тесты PASS; `check-staged-safety`, `check:encoding` PASS. |
| **Wave LLM-1 (Per-model кулдауны, Groq/Gemma гарды, Gemini thinking)** | ✅ **Выполнено (`d29edc9f93`, `origin/main`)** | `routerTypes.ts`, `keyPoolManager.ts`, `modelAdapters.ts`, `agentRouterCore.ts`, `keyHashing.ts`, `modelHealthEngine.ts`, `vision/*` (`94/94 ×2`, `RAW_TSC_API_EXIT=0`, `check:backend-rot=0`). | Юнит- и мутационные тесты на каждый гард (`×2`), `tsc = 0`, `check:ratchet = 0`. |
| **Wave LLM-2 (Google Decisions API pre-gate)** | ✅ **Выполнено (`d29edc9f93`, `origin/main`)** | Новый `googleDecisionsClient.ts` (`669L`), встроен в `routeClinicalTaskWithDecisionsPreGate` → `sessionLifecycle.ts:1218-1248` (`chairside_fast → clinical_reasoning` при `tierConfidence >= 0.78` + реальный `markSessionUntrustedTainted` при `promptInjectionSuspected === true`; `10/10 ×2`). | Тесты на `noul`/`choice`/`score`, `NaN`/`Infinity`, HTML-200, `401/403` изоляцию, `rf_only` fail-closed. |
| **Wave LLM-4 (Голос ассистента — Clinical TTS + Mic-Lock + MA-3)** | ✅ **Выполнено (`ddb239b5fb`, `R2 ACCEPT 9.7/10` \| `Текст 9.7/10`)** | 1. Бэкенд `apps/api/src/speech/tts/` (`clinicalTtsTextNormalizer.ts`, `pcmWavEncoder.ts`, `ttsKeyCooldownPool.ts`, `geminiTtsAdapter.ts`, `clinicalTtsRouter.ts`) + `POST /api/speech/tts` (`speech.ts:675-747`, `defineStreamRoute`, `rf_only` fail-closed, `Zero-PHI` `BoundedTtlMap`).<br>2. Фронт `ambientAudioDuckingBus.ts` (`"assistant_tts"`), `ttsPlaybackGate.ts` (`Mic-Lock` + `250 ms` tail-guard), `assistantTtsApi.ts`, `assistantTtsPlayer.ts`, `useUnifiedDictation.ts`, 2-строчная мобильная шапка `DentaAssistantDrawer` (`headerButtonGapPx=8`). | `7/7 ×2` API, `5/5 ×2` Web R2, `18/18` регресс, `API_TSC_EXIT=0`, `4` PNG `uniqueMd5=4/4`. |
| **Wave LLM-4.1 (Загрузка `ai.env`, живой smoke, `cloud-relay` и расширение Decisions)** | ⏳ **P1 NEXT (после текущей волны `ROT-059/061/067`)** | 1. Dev opt-in загрузчик `local-secrets/ai.env` в `apps/api` (сейчас корневой `.env` содержит только `GEMINI/GOOGLE/GROQ`, а `MODULAR_*`/`CLOPTIMA_*`/`DL_NEW_*` не видны `server.ts`!).<br>2. **Живой сетевой smoke-тест** (не моки!) против реальных `POST /v1beta/decisions` (`gemini-decision-2/1`) и `gemini-3.8-flash-tts` + замер TTFB/статусов.<br>3. Прокси `/v1beta/decisions` и `/tts` в `apps/cloud-relay/src/routes/aiGateway.ts` для `server_managed`.<br>4. Реальный локальный `localSynthesizer` (Piper/Sherpa-ONNX) для `speech.ts:718-723` (сейчас при `rf_only`/429 fallback — `window.speechSynthesis` ОС, не локальная нейросеть!).<br>5. Кнопка озвучки в компактной капсуле `ChairsideCopilotHUD.tsx` + фикс stale `clinicalModelRouter.test.ts` (в работе `d7a675a9`) + точки `Decisions API` из §6.1. | Живой smoke PASS без утечки ключей; `cloud-relay` E2E; `rf_only` локальный голос без браузерного ОС-движка; `0` stale тестов. |
| **Wave LLM-3 (Тонкий опциональный Keenable MCP справочник)** | ⏳ **P2 Резерв (после `LLM-4.1`, тонкий `lazy`-только)** | Небольшой отложенный (`toolMode: "lazy"`) адаптер `apps/api/src/ai/c1c4/keenableSearchAdapter.ts` + пресет в `mcpHubService.ts` строго для редких явных справочных запросов (`eIFU`/СтАР) с безусловным Zero-PHI скраббингом `forceMaskPii = true` и `TAINT_LOCK`. **НЕ раздувает базовый промпт агента.** | Red-Team тесты: 0 утечки ФИО/телефона/СНИЛС; SSRF → `403`; `rf_only` → `403`; `TAINT_LOCK` после вызова. |
| **Wave LLM-5 (95%-Ready Synthetic Clinic AI Video Benchmark)** | ⏳ **Обязательный предрелизный гейт (на 95% готовности)** | Живой сквозной видеопрогон (Playwright `recordVideo` `.webm/.mp4` + реальный Fastify + реальный PG18 + реальный LLM/Decisions/TTS/STT) синтетических клинических сценариев внутри 2 синтетических клиник (`solo_doctor` + `multi_chair_5`) с разбором скорости, точности, UX и озвучки. | Записанные видео-артефакты по 8 сценариям в `docs/proofs/ai-synthetic-video-benchmark/`, `0` зависаний/галлюцинаций/сломанных мутаций, личная приёмка владельцем. |

### 6.1. Зачем и где реально использовать `Google Decisions API` (`260 000 RPD`, `0` output tokens)

> **Ключевая мысль архитектора:** у нас уже подключён `Google Decisions API` (`googleDecisionsClient.ts`, `5 200 RPM / 260 000 RPD`, `0` выходных токенов, `< 300–500 ms`), **но сейчас он работает только в 1 точке (вход в чат агента) — это 2% от его реальной пользы!** Ниже честное разделение: что **уже работает**, а какие **5 точек** в нашем пайплайне `Агент + CRM + LLM` дают максимальный выигрыш по скорости, деньгам и надёжности (строго `0` диагнозов `MINE-10` и `0` внешних вызовов при `rf_only`!).

| Контур | Статус | Вопрос Decisions API (`noul` / `choice` / `score`) | Зачем вместо большой LLM или хрупкого regex |
|---|---|---|---|
| **1. Pre-Gate маршрутизатор агента** (`clinicalModelRouter.ts:406-469` → `sessionLifecycle.ts:1218-1248`) | ✅ **LIVE (`d29edc9f93`)** | (a) `chairside_fast` vs `clinical_reasoning` (`tierConfidence >= 0.78`); (b) `promptInjectionSuspected` → реальный `markSessionUntrustedTainted` (`TAINT_LOCK`) | Экономит квоту дорогих reasoning-моделей на простых вопросах у кресла и ловит prompt-injection ещё до вызова тулов. |
| **2. Предфильтр домена `crm_discover` (18 доменов, 134 действия)** | ⏳ **Wave LLM-4.1 (P1)** | `choice` по 1–2 релевантным доменам (`schedule`, `patients`, `billing`, `odontogram`, `inventory`...) до 1-го шага ReAct | Срезает 1–2 лишних шага поиска инструментов, ускоряет ответ у кресла и экономит KV-кэш / токены `dl.new` и `Modular`. |
| **3. Предохранитель перед мутацией (Sanity Check)** | ⏳ **Wave LLM-4.1 (P1)** | `noul`: «соответствует ли аргумент тула (номер зуба / пациент / сумма) последней фразе врача?» | Ловит тихую ошибку галлюцинации (врач сказал «зуб 36», LLM собрала «зуб 16» или перепутала пациента) до записи в PG18 / `HARD_LOCK`. |
| **4. Триаж входящих звонков, чатов и лидов (`leads` / WhatsApp / TG)** | ⏳ **Wave LLM-4.1 (P1 — макс. бизнес-ROI!)** | `choice` (`острая боль` / `запись` / `перенос` / `цена` / `жалоба-риск` / `спам`) + `score` срочности | Разбирает тысячи обращений бесплатно без сжигания чат-LLM токенов; острую боль и риск конфликта поднимает админу сразу, спам не шумит (`0px`). |
| **5. Фильтр памяти врача и компакции (`memory worth-saving`)** | ⏳ **Wave LLM-4.1 (P2)** | `noul`: «содержит ли завершённый ход устойчивое правило клиники/врача, или это разовое „ок / готово“?» | Не засоряет профиль памяти врача мусором и не дергает тяжёлую LLM-дистилляцию впустую. |
| **6. Приоритизация задач и эскалации куратору / реколлов** | ⏳ **Wave LLM-4.1 (P2)** | `noul` / `score`: «нужно ли вмешательство человека (недовольство, перенос, отказ), или можно тихо закрыть/ждать?» | Держит Центр задач (`clinical_ops_tasks`) чистым без ложных тревог, работает и для `solo_doctor`, и для колл-центра. |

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
- Чеклист дефектов реакции/текста/UI (`0` заиканий TTS, `0` эха микрофона, `0` фантомных диагнозов MINE-10, `0` «Конечно!/Рад помочь!», `0` рассинхрона PG18 ↔ React Query).

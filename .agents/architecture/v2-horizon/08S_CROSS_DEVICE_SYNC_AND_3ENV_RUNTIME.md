# Том 08S (Приложение) — Кросс-девайсная синхронизация (`Browser ⇄ Mobile APK/PWA ⇄ Desktop Electron`), 3-средовый контракт и единый реестр возможностей моделей

> **Синхронизация шапки `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B550` `da60af9aff` ✅ + `Audit42-RO` `ROT-AUDIT42-10`):**
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B550` (`da60af9aff`)** — смонтирован hardened `dente://` `appUrlOpen` listener в `AppShell.tsx` (`A40-23` закрыт!).
> - **🔴 Открыто (`Audit42-RO` `ROT-AUDIT42-10`, `B558`):** `speech/keys/{keyRotationEngine.ts:183,197,539-546, modelHealthEngine.ts:47,87-102,225,265}` (async `readFile` + Zod `safeParse`, атомарный `tmp+rename` в `modelHealthEngine`, `Number.isFinite(bannedUntil)`, узкий `invalid api key`, убрать `poolSize=2` — **`modelHealthByName` уже `BoundedTtlMap`!**) и `speech/tts/geminiTtsAdapter.ts:199,265,299-302,397` (лимит байт/base64, per-tenant/per-model cooldown вместо глобального от 1×`429`, имена моделей в шапке).
>
> *Предыдущая синхронизация шапки `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B537` `1f34e9ba31` ✅, `B538` `d410e18425` ✅, `B544` `23424b2e89` ✅ + `Audit41-RO` `ROT-AUDIT41-12` + `Batch547` WT):*
> - **✅ В `HEAD = b32fc0b29c`:** **`B537` (`1f34e9ba31`)** — `HARD_LOCK` cancel в `autonomous` + `chairId`/`assistantUserId` в undo; **`B538` (`d410e18425`)** — timeless AI harness (`IMPLICIT_CACHE_FLOOR_TOKENS`, `CRM_DOMAIN_IDS`, `reasoningField`); **`B544` (`23424b2e89`)** — блок shared-bearer WS takeover и `4MiB maxPayload` на `/edge`, убран `/api/offsite-vault`.
> - **🔵 В работе (`B547`):** **`ROT-AUDIT41-12`** — `untrustedDataGuard.ts:129-140,163` / `copilotEventLogDb.ts` / `agentChatRoutes.ts:1443` (устранение fire-and-forget окна гонки mid-turn `tainted_labels` между нодами и потолок размера PG18 JSONB `tainted_labels`).
>
> *Предыдущая синхронизация шапки `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45`):*
> - **✅ Закрыто в `Wave45`:** `B444` (`lanMeshRoleSchema "assistant"`, `expectedFencingEpoch`, split media `mtime` vs db `seqId`, Lease DTO `.strict()`); `B443` (`DOCUMENT_DRAFT` replay, `ctViewerBridge` auth+Idemp); `B448` (`agent*`/`imaging*` `requireStaffToken`); `B439` (`crm_call_batch` в Frozen Core, LAN `requireStaffToken`).
> - **🔴 Новое из `Audit25-RO` (`ROT-SYNC-DLQ-AND-SNAPSHOT`, `→ B450` WT):** `syncAdminRouteHandlers.ts:107-125` (фильтр `"rejected"` прячет `"quarantined"` в DLQ); `syncStreamTransport.ts:400-510,870-890` + `syncEngine.ts:49-76,163-174,420-433,559-564` (`0` `requiresFullSnapshot` при усечении `sync_change_log` или `resetCursors()`); `syncConflictResolver.ts:413-453,465-505,557-575` (`extracted`/`missing` блокирует `implant` и слепо затирает свежий `implant`/`crown`; `buildOdontogramVector:567` пишет не-clamped `+2h` ISO; уточнение: HLC-clamp в `crdt.ts:416-425`, а не `:465-485`, плюс `hlc.ts:56-68`).
> - **🟡 Уточнение `modelManifestClient.ts:29,84,526` (`Audit25-RO`):** все `3` серверных роута живые (`aiModelsSyncRoutes.ts:31,79,112`) + `PhotoTriageBadge.tsx:1-130` готов → **НЕ удалять, встроить в UI** (`→ B452`).
>
> *Предыдущая синхронизация шапки `2026-12-31` (`HEAD = 61f7aae6c9`, `DocsSync-Wave44b` — `B436` `7459eb43dd` ✅, `B437` `60bf0c3d8e` ✅ code, `B438` `26302e1b09` ✅ + `Audit24-RO`, фиксер `Batch449`):*
> - **✅ Закрыто в `Wave44`:** `B436` (pinned keyset-курсор в `agentSessionRoutes`, `agent.write` на `network-online`, `VoiceOfflineQueue` `wavBlob`/`pcmChunks` + fail-closed `orgId`); `B437` (`34` ф., `12/12 mut`, `syncStreamTransport`/`syncClinicalHandlers`/`syncAdministrativeHandlers`, ждёт `4-State PNG` для `8` UI-ф.); `B438` (`syncIdempotencyRecords` `"quarantined"`, `TENANT_ENTITY_ID_COLLISION`, `STANDBY_STATE_CORRUPTED`, `expectedFencingEpoch`).
> - **🔴 Открыто (`Audit24-RO` `Batch449` + хвосты):** **`ROT-B436-AGENTSESSION-FALLBACK`** (`agentSessionRoutes.ts:74-141,426` — test-only `fallbackSessions`/`fallbackMessages`/`clearFallbackSessionsForTesting` в прод-файле + `?? "Одонтограмма"` вместо `null`, `:269` `copilotSessions.id::text ILIKE` без `pg_trgm`); **`ROT-ROUTE-TOPOLOGY-CLIENT-BLIND`** (`modelManifestClient.ts:29,84,526` — `3` zero-UI экспорта `fetchModelAvailabilitySummary`, `triggerModelManifestSync`, `requestPhotoTriageClassification` вне regex `route-topology.mjs:4564`); `copilotCrossDeviceSync.ts:357` + `stress18CrashRecovery`/`stress30PeerReplication` (→ **`B447`**); `syncAdminRouteHandlers.ts:112` (пропускает `"quarantined"`); `syncStreamTransport.ts` (`requiresFullSnapshot: true` после сброса `lastSyncedSeqId = 0n`); `Auth/RBAC Wave 2` на `agentSessionRoutes`/`agentChatRoutes`/`agentV2V5BrainRoutes` (→ **`B448`**); `0364` MVCC `BIGSERIAL seq_id` gap (`Audit15 MIG-01`).
>
> *Предыдущая синхронизация шапки `2026-12-30` (`HEAD = 6b78c07c4b`):* миграция `0354_copilot_event_log_and_cross_device_sync` уже применена (актуальная вершина **`DDL 0364 APPLIED`**, `0364_sync_tombstone_seq_trigger_and_hot_fks.sql`, следующий свободный слот **`0365`**; ранее `2026-12-27` было `0359`). `agentSessionRoutes.ts:556-579` возвращает `404 NotFound` на `GET /messages` для удалённой/чужой сессии (`29020f5766`).
> **Статус:** Архитектурный SSOT-чертёж (`2026-12-22`). Дополняет [`08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md`](./08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md), [`08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md`](./08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md), [`08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`](./08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md) и [`.agents/rules/ai_assistant.md`](../../rules/ai_assistant.md).
> **Кодовый SSOT:** [`packages/shared/src/ai/harnessSync/`](../../../packages/shared/src/ai/harnessSync/index.ts) (чистые контракты, детерминированный редьюсер проекции сессии, реестр моделей конца 2026 года и универсальный нормализатор `usage`).
> **Область документа:** DDL ниже — **ЧЕРНОВИК** для будущей фазы `P2` (НЕ записан в `apps/api/drizzle/`!). При применении брать строго `max(apps/api/drizzle/*.sql) + 1` (на `2026-12-22` последний файл — `0352_hot_path_composite_indexes.sql`, значит целевой номер `0353`).

---

## 1. Подтверждённое состояние диска (`2026-12-22`)

Проверено прямым чтением исходников (без предположений по памяти):

| Узел | Факт на диске `[ФАЙЛ:СТРОКА]` | Статус |
|---|---|---|
| Схема сессий Copilot | `apps/api/src/db/schema/copilot.ts:17-75`: в `copilot_messages` **нет прямого `organization_id`** (RLS зависит от JOIN); в `copilot_sessions` нет `title`, `pinned`, `archived_at`, `deleted_at`, `last_seq`, `hlc_ts`, `run_status`, `active_run_id`, `active_run_device_id`, `trust_level`, `interaction_mode`, `active_tooth`, `active_visit_id`, `pending_draft_json`, `tainted_labels`, `last_device_id`, `last_runtime_mode`. | Нужен DDL в `P2` |
| Генерация ID сессий | `apps/web/src/store/copilotSessionApi.ts:20-25`: `generateSessionUuid()` всё ещё предпочитает `crypto.randomUUID()` (UUIDv4) и откатывается к `generateUuidV7()` лишь при отсутствии WebCrypto. | Дефект (`P0`) |
| 3 среды в API-клиенте | `apps/web/src/store/copilotSessionApi.ts:346`: `executeRemoteAgentAction` принимает только `"web_browser" \| "desktop_native"` (пропущен `"android_capacitor"`). В `apps/web/src/store/copilotStoreTypes.ts:14-19` остаются legacy-алиасы `"chairside_tablet"` и `"mobile_tablet"`. | Дефект (`P1`) |
| Офлайн-очередь Copilot | `apps/web/src/store/copilotStore.ts:138-140, 157, 166, 175, 183, 206, 233-234, 248-249, 263, 272`: fire-and-forget `void saveRemote*` мимо `dente_clinic_outbox_v1` — при обрыве Wi-Fi правки теряются. | Дефект (`P2`) |
| Авто-сжатие сообщений | `apps/api/src/ai/session/copilotMessageDb.ts:101-110`: при `messageCount > DEFAULT_COMPACTION_THRESHOLD` (`15`) пересжимает историю прямо в `summary` при каждой записи. | Заменить на masking (`P1`) |
| Cloud Relay (`rfPolicyRouter.ts`) | **Важная поправка к `08S §2 H-04`:** в `apps/cloud-relay/src/services/rfPolicyRouter.ts:13-22, 75-88, 127-180, 696-769` **уже добавлены** `"deepseek"`, `"openrouter"`, `cachedPromptTokens`, `reasoningTokens` и скидки кэша в `estimateCostMicroUsd`! **Оставшиеся расхождения с ценами дек. 2026:** Gemini 4 output в `rfPolicyRouter.ts:724-736` стоит `$6/$12/$16` вместо актуальных `$7.50/$15.00/$20.00`; `z-ai/glm-5` (`:743-745`) — `$0.90/$2.70` вместо `~$0.415–$0.60/$1.92` на OpenRouter; `qwen/qwen3.6-plus` и `moonshotai/kimi-k2` падают в дефолтный `$0.33/$1.20` (`:747-749`); `reasoningTokens` пока не передаётся в `estimateCostMicroUsd`. | Синхронизировать с `modelCapabilitiesRegistry.ts` |
| `MODEL_CONTEXT_REGISTRY` | `packages/shared/src/ai/tokenCounter.ts:20-66`: устаревшие лимиты (`64K` для DeepSeek вместо `1M`), нет `gemini-4-*`, `qwen3.5/3.6`, `glm-5`, `kimi-k2`, `yandexgpt`, `gigachat`. | Перевести на SSOT в `P1` |
| Готовое здоровое зерно | `packages/shared/src/sync/{hlc.ts, hashing.ts, outboxEnvelope.ts, crdt.ts, crdtDomain.ts, p2pEvents.ts}`, `apps/api/src/db/schema/sync.ts` (`sync_tombstones`, `sync_change_log`, `sync_device_watermarks`, `sync_entity_vectors`, `sync_idempotency_records`), `OFFLINE_DB_NAME = "dente_clinic_outbox_v1"` (`apps/web/src/services/offline/storage/constants.ts:23`). | **Переиспользовать!** |

---

## 2. Сравнение open-source sync-движков (`2025–2026`)

Критерии отбора для частной стоматологии РФ (1–5 кресел): **лицензия**, **4 ГБ ОЗУ + HDD**, **автономная работа без облака (`LAN :4443`)**, **152-ФЗ (`rf_only`, никаких лишних SaaS-прокси)** и **совместимость с текущим PG18 + `sync_tombstones` + `hlc.ts` + `dente_clinic_outbox_v1`**.

| Проект (GitHub) | Лицензия | Память / диск / доп. сервисы | Logical replication? | Offline-first и LAN | 152-ФЗ (`rf_only`) | Вердикт для DENTE CRM |
|---|---|---|---|---|---|---|
| **Electric** (`electric-sql/electric`) | Apache 2.0 | Отдельный Elixir/BEAM-сервис + дисковый shape-лог (v1.1 быстрее, но +процесс на клиентском ПК) | **Да** (`wal_level=logical`) | Только read-путь (Shape HTTP); запись отдельно | Self-host OK, но сложнее инсталлятор Electron | **Не ставим сервис.** Берём паттерн: **иммутабельный Shape-лог + монотонный offset (`afterSeq`)** для дельта-подхвата |
| **PowerSync** (`powersync-ja/powersync`) | Source-available (коммерческие тарифы / ограничения self-host) | Отдельный PowerSync Service + bucket storage + клиентский SQLite | **Да** | Да (двунаправленный SQLite) | Self-host зависит от лицензии | **Отказ** (второй сервис + лицензионные риски для коробочного `.exe`). Берём идею **scope-бакетов `(orgId, userId, sessionId)`** |
| **Zero** (`rocicorp/mono`) | Apache 2.0 (наследник Replicache) | Отдельный `zero-cache` Node/SQLite-демон поверх реплики PG15+ (тяжело для 4 ГБ ОЗУ) | **Да** | В основном online/fast-reconnect, IVM по WebSocket | Self-host OK, но сложная топология | **Не ставим демон.** Берём паттерн **серверно-упорядоченной проекции в реактивный стор** |
| **Replicache** (`rocicorp/replicache`) | Maintenance mode (ранее BSL/проприет., сняты проверки ключей) | Лёгкий KV-кэш в IndexedDB (`<64 МБ`) | Нет | Да (push/pull мутаторы) | Да | **Не добавляем зависимость** (режим поддержки). Идею `clientMutationId` push/pull **уже реализует `dente_clinic_outbox_v1`** |
| **LiveStore** (`livestorejs/livestore`) | Apache 2.0 | Реактивный SQLite (WASM) в браузере + pluggable sync adapter | Нет (через адаптер) | Да (event-sourcing как источник правды) | Да | **Берём архитектуру ядра:** **append-only event log + детерминированный редьюсер** (`eventLogReducer.ts`!) — без нового WASM-рантайма |
| **Yjs** (`yjs/yjs`) | MIT | Tiny (~29 КБ gzip JS, ~2× размера текста в RAM) | Нет | Да (P2P / WS) | Да | **В резерве для Фазы 3:** только если понадобится посимвольное совместное редактирование одного черновика; для передачи черновика «ПК → телефон» хватает **HLC LWW** (`0 КБ` зависимостей!) |
| **Automerge** (`automerge/automerge`) | MIT | Тяжёлый (~1.15 МБ gzip Rust/WASM, ~3–5× размера текста в RAM) | Нет | Да (Git-ветвление) | Да | **Отказ:** избыточная нагрузка WASM/RAM для 4 ГБ ОЗУ и дублирование истории PG18 |
| **OpenCode** (`anomalyco/opencode`) | MIT | Server-first фоновый демон: `/event` SSE-стрим, attach нескольких клиентов, `session.abort()` | Нет | Серверный процесс | Локально | **Берём 1:1 UX-модель раннера:** **сервер владеет ходом (`runId`)**, несколько клиентов подключаются к живому стриму, закрытие вкладки **не убивает** ход, явный **`POST /runs/:runId/stop`** гасит `AbortController` |

**Итоговый выбор DENTE (0 новых рантаймов, 0 `wal_level=logical`, 0 МБ лишней RAM на 4 ГБ ПК):**
1. **PG18 append-only `copilot_event_log`** с монотонным `seq` (`BIGINT`) и `UNIQUE (organization_id, client_mutation_id)`.
2. **Уже существующие `hlc.ts`, `generateUuidV7()`, `outboxEnvelope.ts`, `dente_clinic_outbox_v1`, `sync_change_log`, `sync_tombstones`, `sync_device_watermarks`.**
3. **WS-стрим + HTTP `GET /events?afterSeq=`** (паттерны `Electric` offset + `LiveStore` event reducer + `OpenCode` attach/abort).
4. **HLC-защищённый field-level LWW** для метаданных и `pending_draft_json`, плюс **строго монотонный G-Set union** для `tainted_labels`!

---

## 3. Черновик SQL-миграции (`DRAFT — 0353_copilot_cross_device_event_log.sql`)

> [!IMPORTANT]
> Этот SQL **НЕ записан** в `apps/api/drizzle/`. При старте фазы `P2` скопировать в файл `max(apps/api/drizzle/*.sql) + 1`, прогнать `npm run db:migrate` **дважды** (идемпотентность), затем `npm run check:migration-drift`. Все политики RLS используют PG18 `initPlan` без `app.superuser_bypass` в `WITH CHECK` (по образцу `0345_sync_outbox_tombstones_and_backfill.sql`).

```sql
-- DRAFT (P2): 0353_copilot_cross_device_event_log.sql
-- Cross-device Copilot event log, session state projection, direct org RLS on copilot_messages,
-- keyset indexes, PG18 lz4 TOAST compression, and stale-run reaper index.

-- 1. Extend copilot_sessions for cross-device metadata, LWW HLC, run ownership, draft & persistent taint
ALTER TABLE "copilot_sessions"
	ADD COLUMN IF NOT EXISTS "title" text,
	ADD COLUMN IF NOT EXISTS "pinned" boolean NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "last_seq" bigint NOT NULL DEFAULT 0,
	ADD COLUMN IF NOT EXISTS "hlc_ts" text,
	ADD COLUMN IF NOT EXISTS "trust_level" text NOT NULL DEFAULT 'balanced',
	ADD COLUMN IF NOT EXISTS "interaction_mode" text NOT NULL DEFAULT 'agent',
	ADD COLUMN IF NOT EXISTS "active_tooth" smallint,
	ADD COLUMN IF NOT EXISTS "active_visit_id" uuid,
	ADD COLUMN IF NOT EXISTS "run_status" text NOT NULL DEFAULT 'idle',
	ADD COLUMN IF NOT EXISTS "active_run_id" uuid,
	ADD COLUMN IF NOT EXISTS "active_run_device_id" text,
	ADD COLUMN IF NOT EXISTS "active_run_heartbeat_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "pending_draft_json" jsonb,
	ADD COLUMN IF NOT EXISTS "tainted_labels" text[] NOT NULL DEFAULT '{}'::text[],
	ADD COLUMN IF NOT EXISTS "last_device_id" text,
	ADD COLUMN IF NOT EXISTS "last_runtime_mode" text;--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_last_seq_nonneg') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_last_seq_nonneg" CHECK ("last_seq" >= 0);
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_trust_level') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_trust_level"
			CHECK ("trust_level" IN ('confirm_all', 'balanced', 'autonomous'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_interaction_mode') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_interaction_mode"
			CHECK ("interaction_mode" IN ('agent', 'chat'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_run_status') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_run_status"
			CHECK ("run_status" IN ('idle', 'running', 'awaiting_confirmation', 'cancelled', 'failed'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_runtime_mode') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_runtime_mode"
			CHECK ("last_runtime_mode" IS NULL OR "last_runtime_mode" IN ('web_browser', 'desktop_native', 'android_capacitor'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_copilot_sessions_active_tooth_fdi') THEN
		ALTER TABLE "copilot_sessions"
			ADD CONSTRAINT "chk_copilot_sessions_active_tooth_fdi"
			CHECK ("active_tooth" IS NULL OR "active_tooth" BETWEEN 11 AND 48 OR "active_tooth" BETWEEN 51 AND 85);
	END IF;
END $$;--> statement-breakpoint

-- 2. Append-only copilot_event_log (single source of truth for replay, WS fan-out, Stop & billing)
CREATE TABLE IF NOT EXISTS "copilot_event_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"session_id" uuid NOT NULL REFERENCES "copilot_sessions"("id") ON DELETE CASCADE,
	"seq" bigint NOT NULL,
	"device_id" text NOT NULL,
	"runtime_mode" text NOT NULL,
	"client_mutation_id" uuid,
	"hlc_ts" text NOT NULL,
	"run_id" uuid,
	"event_type" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"tainted_labels" text[] NOT NULL DEFAULT '{}'::text[],
	"prompt_tokens" integer,
	"cached_prompt_tokens" integer,
	"completion_tokens" integer,
	"reasoning_tokens" integer,
	"cost_micro_usd" bigint,
	"model_id" text,
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT "uq_copilot_event_log_session_seq" UNIQUE ("session_id", "seq"),
	CONSTRAINT "chk_copilot_event_log_seq_pos" CHECK ("seq" >= 1),
	CONSTRAINT "chk_copilot_event_log_runtime_mode"
		CHECK ("runtime_mode" IN ('web_browser', 'desktop_native', 'android_capacitor')),
	CONSTRAINT "chk_copilot_event_log_event_type" CHECK ("event_type" IN (
		'user_message', 'assistant_message', 'tool_call', 'tool_result',
		'confirmation_requested', 'confirmation_resolved', 'plan_updated',
		'run_started', 'run_stopped', 'run_finished',
		'summary_checkpoint', 'draft_saved', 'session_meta'
	)),
	CONSTRAINT "chk_copilot_event_log_tokens_nonneg" CHECK (
		("prompt_tokens" IS NULL OR "prompt_tokens" >= 0) AND
		("cached_prompt_tokens" IS NULL OR "cached_prompt_tokens" >= 0) AND
		("completion_tokens" IS NULL OR "completion_tokens" >= 0) AND
		("reasoning_tokens" IS NULL OR "reasoning_tokens" >= 0) AND
		("cost_micro_usd" IS NULL OR "cost_micro_usd" >= 0)
	),
	-- HDD protection: forbid inline base64/DICOM/HTML dumps > 32 KB in event log
	CONSTRAINT "chk_copilot_event_log_payload_size" CHECK (octet_length("payload_json"::text) <= 32768)
);--> statement-breakpoint

-- Idempotency across offline retries from dente_clinic_outbox_v1
CREATE UNIQUE INDEX IF NOT EXISTS "uq_copilot_event_log_org_client_mutation"
	ON "copilot_event_log" ("organization_id", "client_mutation_id")
	WHERE "client_mutation_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_event_log_org_session_seq"
	ON "copilot_event_log" ("organization_id", "session_id", "seq");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_event_log_org_created_seq"
	ON "copilot_event_log" ("organization_id", "created_at", "seq");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_event_log_run_id"
	ON "copilot_event_log" ("organization_id", "run_id")
	WHERE "run_id" IS NOT NULL;--> statement-breakpoint

-- Keyset session list + pinned + stale-run reaper indexes
CREATE INDEX IF NOT EXISTS "idx_copilot_sessions_org_user_updated_id"
	ON "copilot_sessions" ("organization_id", "user_id", "updated_at" DESC, "id" DESC)
	WHERE "deleted_at" IS NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_sessions_org_user_pinned_updated"
	ON "copilot_sessions" ("organization_id", "user_id", "pinned" DESC, "updated_at" DESC, "id" DESC)
	WHERE "deleted_at" IS NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_sessions_active_runs_heartbeat"
	ON "copilot_sessions" ("run_status", "active_run_heartbeat_at")
	WHERE "run_status" IN ('running', 'awaiting_confirmation');--> statement-breakpoint

-- 3. Direct organization_id + seq on copilot_messages (removes JOIN dependency for RLS)
-- For large existing clinics, execute backfill in batches <= 500 rows BEFORE setting NOT NULL
-- so table locks remain short on HDD installations.
ALTER TABLE "copilot_messages"
	ADD COLUMN IF NOT EXISTS "organization_id" uuid REFERENCES "organizations"("id") ON DELETE CASCADE,
	ADD COLUMN IF NOT EXISTS "seq" bigint,
	ADD COLUMN IF NOT EXISTS "device_id" text;--> statement-breakpoint

-- Chunked backfill pattern (safe for repeated runs via `npm run db:migrate` x2):
DO $$
DECLARE
	rows_updated integer;
BEGIN
	LOOP
		WITH batch AS (
			SELECT m."id", s."organization_id"
			FROM "copilot_messages" m
			JOIN "copilot_sessions" s ON s."id" = m."session_id"
			WHERE m."organization_id" IS NULL
			ORDER BY m."id" ASC
			LIMIT 500
		)
		UPDATE "copilot_messages" m
		SET "organization_id" = b."organization_id"
		FROM batch b
		WHERE m."id" = b."id";

		GET DIAGNOSTICS rows_updated = ROW_COUNT;
		EXIT WHEN rows_updated = 0;
	END LOOP;
END $$;--> statement-breakpoint

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "copilot_messages" WHERE "organization_id" IS NULL) THEN
		ALTER TABLE "copilot_messages" ALTER COLUMN "organization_id" SET NOT NULL;
	END IF;
END $$;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_copilot_messages_session_seq"
	ON "copilot_messages" ("session_id", "seq")
	WHERE "seq" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_copilot_messages_org_session_created_id"
	ON "copilot_messages" ("organization_id", "session_id", "created_at", "id");--> statement-breakpoint

-- 4. PostgreSQL 18 TOAST COMPRESSION lz4 for HDD economy
DO $$
BEGIN
	ALTER TABLE "copilot_event_log" ALTER COLUMN "payload_json" SET COMPRESSION lz4;
	ALTER TABLE "copilot_sessions" ALTER COLUMN "pending_draft_json" SET COMPRESSION lz4;
	ALTER TABLE "copilot_sessions" ALTER COLUMN "summary" SET COMPRESSION lz4;
END $$;--> statement-breakpoint

-- 5. Mandatory ENABLE + FORCE ROW LEVEL SECURITY (PG18 initPlan, no superuser bypass in WITH CHECK)
DO $$
DECLARE
	tbl text;
	pol text;
	tables_list text[] := ARRAY[
		'copilot_sessions',
		'copilot_messages',
		'copilot_event_log'
	];
BEGIN
	FOREACH tbl IN ARRAY tables_list LOOP
		EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', tbl);
		pol := tbl || '_tenant_isolation';
		EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', pol, tbl);
		EXECUTE format(
			'CREATE POLICY %I ON "public".%I ' ||
			'USING ("organization_id" = (SELECT CASE ' ||
			'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
			'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END)) ' ||
			'WITH CHECK ("organization_id" = (SELECT CASE ' ||
			'WHEN NULLIF(current_setting(''app.current_tenant'', true), '''') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' ' ||
			'THEN current_setting(''app.current_tenant'', true)::uuid ELSE NULL END))',
			pol,
			tbl
		);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public".%I TO dente_rls_tester', tbl);
		END IF;
	END LOOP;
END $$;
```

### 3.1. Политика ретенции, лимит `32 KB`, партиционирование и архивация (защита HDD и 4 ГБ ОЗУ)

- **Жёсткий потолок inline `payload_json <= 32 KB`:** запрещено писать в `copilot_event_log` сырые base64, DICOM, большие HTML-таблицы или дампы файлов. Всё свыше `32 KB` выносится сервером в контентно-адресуемый blob/spooled-артефакт с SHA-256, а в событие пишется компактный указатель `{ "offloaded": true, "blobRef": "sha256:...", "bytes": N, "preview": "..." }`. На уровне БД это дополнительно страхуется `CHECK (octet_length("payload_json"::text) <= 32768)`.
- **Расчёт диска на клинику (5 кресел):** `3 750 визитов/мес × ~25 событий ≈ 94 000 строк/мес`. При среднем сжатом размере `~1.5 КБ` (`lz4`) это `~140 МБ/мес` без очистки и **`~250–350 МБ` установившийся объём** при 90-дневной компактификации `tool_result`.
- **Стратегия партиционирования (при росте `> 500 000` строк / мульти-филиал):** помесячные партиции `PARTITION BY RANGE (created_at)` (для PK/UNIQUE с партиционированием включать `created_at` в ключ), чтобы архивировать старые месяцы через `DETACH PARTITION CONCURRENTLY` без тяжёлого `DELETE` и деградации HDD.

| Категория данных | Горячий срок | Действие при истечении | Инвариант |
|---|---|---|---|
| `copilot_event_log` (`tool_result` > 1 КБ) | `90 дней` | Батч `<= 250` строк (`ORDER BY id ASC`), замена тела на `{ "compacted": true, "archivedSeq": seq, "originalBytes": N }` **только если** `seq <= MIN(sync_device_watermarks.last_synced_seq_id)` | `tainted_labels`, `cost_micro_usd`, `*_tokens`, `confirmation_resolved` **не трогать** (аудит и биллинг) |
| `copilot_event_log` (`user_message`, `assistant_message`, `summary_checkpoint`) | `365 дней` | Экспорт в `DENTETB2` / архив клиники по расписанию вне приёма | Доступны для истории и разбора споров |
| Мягко удалённые `copilot_sessions` (`deleted_at IS NOT NULL`) | `30 дней` | Физическая очистка батчами `<= 250` строк | Запись в `sync_tombstones` хранится **180 дней** (все офлайн-планшеты успевают увидеть удаление) |
| `draft_saved` промежуточные снапшоты | `14 дней` | Оставлять последнее состояние `draft_saved` на сессию + текущее `copilot_sessions.pending_draft_json` | Черновик не теряется при переключении устройств |
| Автовакуум | По умолчанию + `autovacuum_vacuum_insert_scale_factor = 0.05` | Для append-only `copilot_event_log` исключает скачки I/O на HDD | Не блокирует живые TX |

---

## 4. Протокол синхронизации в реальном времени (`WS + afterSeq + Outbox`)

```mermaid
sequenceDiagram
    participant B as Browser (Desktop Web)
    participant API as Fastify API + PG18
    participant M as Mobile APK (390px)
    participant E as Electron Desktop EXE

    B->>API: POST /sessions/:id/events (clientMutationId=UUIDv7, user_message)
    API->>API: TX: last_seq += 1, INSERT copilot_event_log, COMMIT
    API-->>B: WS fan-out (seq=10, run_started, runId=R1)
    M->>API: GET /sessions/:id/events?afterSeq=8&limit=200 (after sleep)
    API-->>M: events [9, 10], latestSeq=10, hasMore=false
    M->>API: POST /sessions/:id/runs/R1/stop (Idempotency-Key=UUIDv7)
    API->>API: TX: INSERT run_stopped (seq=11), run_status='cancelled', AbortController.abort()
    API-->>B: WS fan-out (seq=11, run_stopped, runId=R1)
    API-->>M: WS fan-out (seq=11, run_stopped, runId=R1)
    E->>API: WS attach + GET ?afterSeq=0 -> reduceCopilotEventLog()
    API-->>E: Projection: runStatus='cancelled', tainted_labels preserved
```

### 4.1. Ключевые контракты протокола

1. **WS-комната `(organizationId, userId, sessionId)`:**
   - Проверка принадлежности `sessionId` текущему `organizationId` + `userId` на каждом `subscribe` (BOLA fail-closed).
   - Отдельный трекер присутствия (`BoundedTtlMap`, ключ `sessionId::deviceId`): `{ deviceId, runtimeMode, connectedAtIso, lastHeartbeatAtIso, activeView }`. Пинг каждые `15 с`, авто-экспирация через `45 с`.
2. **Атомарная нумерация `seq` (внутри `withTenantWriteCtx`):**
   - **СТРОГО ЗАПРЕЩЕНО** `SELECT COALESCE(MAX(seq), 0) + 1` (гонка при одновременной записи с ПК и телефона даёт конфликт или дубликат!).
   - **Единственно допустимый способ:** `UPDATE copilot_sessions SET last_seq = last_seq + 1, updated_at = now() WHERE id = $1 AND organization_id = $2 RETURNING last_seq`.
   - Защита от дублей из `dente_clinic_outbox_v1`: `ON CONFLICT (organization_id, client_mutation_id) DO NOTHING` → возврат уже существующей записи (`status: "duplicate"`, та же `seq`).
3. **Защита от параллельных запусков (`409 run_in_progress`):**
   - Если `run_status IN ('running', 'awaiting_confirmation')` и `active_run_id IS NOT NULL`, новый старт возвращает `409 Conflict` с `{ code: "run_in_progress", activeRunId, activeRunDeviceId, startedAtIso }`. В интерфейсе кнопка: «Остановить текущий и запустить новый».
4. **Stale-run reaper (восстановление после сбоя/перезапуска API):**
   - Активный раннер обновляет `active_run_heartbeat_at = now()` каждые `10 с`.
   - Фоновый воркер (`.unref()`, раз в `30 с`) находит строки по частичному индексу `idx_copilot_sessions_active_runs_heartbeat` старше `90 с` и атомарно (`WHERE active_run_id = $runId AND run_status IN (...)`) дописывает `run_finished { status: "failed", reason: "heartbeat_timeout" }` и сбрасывает `run_status = 'idle'`.
5. **Глобальный `Stop` и защита от устаревших `run_finished`:**
   - `POST /api/agent/sessions/:id/runs/:runId/stop` фиксирует `run_stopped` в БД, дёргает `AbortController` (в многоворкерной схеме — `pg_notify('copilot_run_stop', payload)`), рассылает `run_stopped` всем устройствам.
   - Редьюсер (`eventLogReducer.ts`) **игнорирует** поздний `run_finished` от старого `runId` (или уже остановленного `runId`) при расчёте `runStatus`, но **учитывает** его токены и стоимость (один раз!) для честного биллинга.
6. **Атомарный `Confirm` (двухфазный HITL):**
   - `UPDATE copilot_pending_actions SET status = $decision, resolved_at = now() WHERE id = $callId AND organization_id = $orgId AND status = 'pending' RETURNING *`.
   - Если `0` строк обновлено — второе устройство получает фактический исход (`409 already_resolved`) без повторного исполнения мутации.
7. **Дельта-подхват после сна / обрыва (`afterSeq`):**
   - Клиент хранит `lastSyncedSeq` в IndexedDB (`dente_clinic_outbox_v1`) / SQLite и вызывает `GET /api/agent/sessions/:id/events?afterSeq=<lastSyncedSeq>&limit=200`.
   - Если `tombstoned: true` — клиент удаляет локальную копию треда и не воскрешает её при следующем `hydrateSessionsFromBackend()`.
8. **Инвариант безопасности `tainted_labels` (строго монотонный union):**
   - Метка недоверенных данных (`mcp:external_email`, `untrusted_tool_output`, etc.) добавляется в `copilot_sessions.tainted_labels` (`array_append` / deduplicated union) в той же TX, что и событие.
   - В `eventLogReducer.ts` ни `session_meta`, ни более поздний `hlcTs`, ни `draft_saved` с телефона **никогда не могут очистить или уменьшить** `tainted_labels`.
9. **`LAN :4443 ↔ Cloud` конвергенция (0 нового протокола):**
   - В автономном LAN-контуре локальный PG18 хранит `copilot_event_log` и раздаёт его всем кабинетам/планшетам по `:4443`.
   - Мутации сессии (upsert/delete) дополнительно пишут строку в существующий `sync_change_log` (и при удалении — в `sync_tombstones`). При появлении интернета уходит обычная дельта по `sync_device_watermarks`. В фазе `P2` потребуется добавить `"copilot_session"` в `SyncMutationEntityKind` (`packages/shared/src/sync/types.ts`).
10. **Честный LWW с защитой от сбитых часов (переиспользование `hlc.ts`):**
    - Все метаданные (`title`, `pinned`, `archivedAtIso`, `trustLevel`, `interactionMode`, `activeTooth`, `activeVisitId`, `activeView`) и `pendingDraft` сравниваются по `compareHlcTimestamps()` (`packages/shared/src/sync/hlc.ts`).
    - При известном серверном времени включается `clampClientTimestampWithHlc()` (`HLC_MAX_DRIFT_MS = 60_000`) — планшет со сбитыми часами «+3 дня» не перехватит LWW у честного ПК!
    - Удаление черновика (`cleared: true`) хранит свой `draftHlcTs`, поэтому старый офлайн-черновик не воскрешает уже отправленный текст.

---

## 5. Трёхсредовый контракт (`web_browser`, `desktop_native`, `android_capacitor`)

### 5.1. Защита `resolveRuntimeMode()` от подмены

- **НЕ доверять** сырому заголовку `x-agent-runtime` или полю тела JSON из браузера!
- `desktop_native` разрешён **только** при одновременном выполнении: (1) запрос с loopback (`127.0.0.1` / `::1`) или доверенного LAN-сертификата, (2) валидная Electron-привязка `workstationId` в подписанном токене сессии.
- `android_capacitor` подтверждается платформенной меткой токена устройства (не пользовательским флагом).
- Legacy-алиасы `chairside_tablet` и `mobile_tablet` (`copilotStoreTypes.ts:14-19`) нормализуются в `android_capacitor` через `normalizeLegacyRuntimeMode()`.

### 5.2. UX переключения между устройствами и History Tool-Call Folding

- История, результаты поиска, черновик, активный план и `tainted_labels` видны **на всех 3 платформах**; локальное UI-состояние (выбранная вкладка CRM, скролл, открытые модалки) **не** навязывается с ПК на телефон.
- Каждое сообщение/событие в миграции `0354_copilot_event_log_and_cross_device_sync.sql` сохраняет `runtime_mode` (`desktop_native` | `web_browser` | `android_capacitor`) для отображения бейджа устройства и детерминированного обнаружения смены среды.
- **History Tool-Call Folding (защита при смене `desktop_native → mobile/web` и обратно):** в PG18 и UI история остаётся полной, но при сборке `messages` для LLM в `deepSeekMessageSanitizer.ts` / `sessionLifecycle.ts` все исторические `tool_calls` + парные `role: "tool"`, чьи имена отсутствуют в текущем `allowedToolNames` устройства, сворачиваются в текстовую заметку `[Ранее на другом устройстве выполнен инструмент <name>: <итог <= 240 симв.>]`, а перед последним `user`-сообщением добавляется 1 строка `[Смена устройства]`. Строгие провайдеры не падают по схеме, а модель не пытается вызывать `desktop_*` с телефона.
- Если модель всё же вызовет недоступный инструмент, `toolDispatcher` возвращает `DESKTOP_DENIED` (`retryable: false`) с честным сообщением: *«Это действие доступно только на компьютере клиники. Поставить задачу в очередь для ПК?»*.
- Очередь `remote_desktop_job` (Фаза 3): задача ждёт онлайн-heartbeat нужного `workstationId`, выполняется **только** после подтверждения `HARD_LOCK` на ПК.

### 5.3. Матрица 152-ФЗ: синхронизируется vs строго локально

| Синхронизируется (`Browser ⇄ Mobile ⇄ Desktop`) | СТРОГО локально на устройстве (НЕ покидает девайс) |
|---|---|
| История диалогов, `title`, `pinned`, `archived_at`, `deleted_at` (tombstone) | Пути файловой системы ПК (`localDropzonePath`, недавние папки, локальный кэш DICOM) |
| Неотправленный черновик (`pending_draft_json`), `activePlan`, `activeTooth`, `activeVisitId`, `activeView` | Дескрипторы COM/USB, `stdio`-бинари, TWAIN, драйверы Атол / Штрих-М |
| `trustLevel`, `interactionMode`, `memoryFacts`, гранулярные права | BYOK API-ключи (только зашифрованный серверный/локальный сейф — **0 в `localStorage` и событиях!**) |
| `copilot_pending_actions` (HITL), `ai_action_undo_ledger` (ссылки на откат), **`tainted_labels`** | Временные аудио-чанки диктовки до транскрибации |
| Каталог включённых `agent_skills` / `agent_rules` / `clinic_mcp_servers` (без секретов) | Живые `AbortController`, сокеты, `workstationId`, `deviceId`-секрет |

---

## 6. Единый реестр моделей конца 2026 года (`modelCapabilitiesRegistry.ts`)

| Модель | Провайдер | Контекст / Выход | Кэш префикса | Miss / Hit / Out (`$/1M`) | Off-peak | `rfCompliant` | `recommendedMaxTools` |
|---|---|---|---|---|---|---|---|
| `deepseek-flash` (V4.1-Flash) | `deepseek` | 1M / 384K | `auto_disk` (0) | Пик `$0.30 / $0.006 / $1.20` | **50%** (`$0.15/$0.003/$0.60`, UTC `01–04`, `06–10`, вых.) | Нет | 14 (`strict: true`) |
| `deepseek-v4-pro` | `deepseek` | 1M / 384K | `auto_disk` (0) | Пик `$1.32 / $0.044 / $3.96` | **50%** (`$0.66/$0.022/$1.98`) | Нет | 14 (`strict: true`) |
| `gemini-4-hydrogen` | `gemini` | 1M / 64K | `implicit_4k` (4096) | `$1.50 / $0.075 / $7.50` *(с 12.01.2027 write `1.25×`)* | Нет | Нет | 16 |
| `gemini-4-neon` | `gemini` | 1M / 64K | `implicit_4k` (4096) | `$3.00 / $0.15 / $15.00` | Нет | Нет | 16 |
| `gemini-4-carbon` | `gemini` | 1M / 64K | `implicit_4k` (4096) | `$4.00 / $0.20 / $20.00` | Нет | Нет | 16 |
| `qwen/qwen3.5-flash` | `openrouter` | 1M / 64K | `implicit_4k` (1024) | `~$0.065 / ~$0.007 / ~$0.26` *(ориентир)* | Нет | Нет | 14 |
| `qwen/qwen3.6-plus` | `openrouter` | 1M / 64K | `implicit_4k` (1024) | `$0.325 / ~$0.0325 / $1.95` | Нет | Нет | 14 |
| `z-ai/glm-5` | `openrouter` | 205K / 64K | `implicit_4k` (1024) | `~$0.60 / ~$0.06 / $1.92` *(хост-завис. `$0.415–$0.60`)* | Нет | Нет | 12 |
| `moonshotai/kimi-k2` | `openrouter` | 262K / 64K | `implicit_4k` (1024) | `$0.57 / ~$0.057 / $2.40` *(линия K2/K2.6)* | Нет | Нет | 12 |
| `yandexgpt` | `yandexgpt` | 32K / 8K | `none` | `~200 ₽/1M` Lite (`$2.11` при `95 ₽/$`); Pro `~800 ₽/1M` | Нет | **Да** | 8 (`strict: false`) |
| `gigachat` | `gigachat` | 128K / 16K | `none` | `~25–100 ₽/1M` (Cloud.ru пакет; верх `~$1.05/1M`) | Нет | **Да** | 8 (`strict: false`) |

### 6.1. Универсальная нормализация `usage` (4 формата, fail-safe без `NaN`)

| Формат | Поля входа / кэша | Как считается `totalPromptTokens` | Поля выхода / рассуждений | `reasoningIncludedInCompletion` |
|---|---|---|---|---|
| **DeepSeek** | `prompt_tokens`, `prompt_cache_hit_tokens`, `prompt_cache_miss_tokens` | `prompt_tokens` **уже включает** `hit` (`uncached = total - cached`) | `completion_tokens`, `completion_tokens_details.reasoning_tokens` | `true` (не плюсовать повторно!) |
| **OpenAI / OpenRouter** | `prompt_tokens`, `prompt_tokens_details.cached_tokens` | `prompt_tokens` **уже включает** `cached` (`uncached = total - cached`) | `completion_tokens`, `completion_tokens_details.reasoning_tokens` | `true` |
| **Gemini native** (`usageMetadata`) | `promptTokenCount`, `cachedContentTokenCount` | `promptTokenCount` **уже включает** `cached` (`uncached = total - cached`) | `candidatesTokenCount`, `thoughtsTokenCount` | **`false`** (`billableOut = candidates + thoughts`) |
| **Anthropic** | `input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` | **`input_tokens` НЕ включает кэш!** `total = input + cache_read + cache_creation` | `output_tokens` | `true` |

Любые битые значения (отрицательные числа, `NaN`, `Infinity`, строки, `null`, массивы) приводятся к `0` с флагом `hadMalformedFields: true` и списком `warnings[]`; гарантируется инвариант `0 <= cachedPromptTokens <= totalPromptTokens` и `totalPromptTokens = cachedPromptTokens + cacheWriteTokens + uncachedPromptTokens`.

---

### 6.2. Универсальный профиль для любой произвольной / бесплатной / self-hosted модели (`resolveModelCapabilities`)

По требованию Создателя харнесс **не привязан** к фиксированному списку вендоров: `resolveModelCapabilities(rawModelId, rawProvider?, options?)` принимает **любую** модель (`Groq free`, `OpenRouter :free`, `Ollama`, `vLLM`, `SGLang`, произвольный `openai_compat` прокси):
- **Известная модель из реестра:** возвращает точные ставки, `prefixCacheMode`, `reasoningField`, `supportsStrictTools`.
- **Неизвестная / бесплатная / self-hosted модель:** безопасный дефолт — `prefixCacheMode: "none"`, `supportsStrictTools: false`, `reasoningField: null`, `recommendedMaxTools: 10`, `contextLimitTokens: 32_000`, `rfCompliant: false` (**fail-closed** для `rf_only`!).
- **Подтверждённый локальный контур клиники:** `rfCompliant: true` выставляется **только** при одновременном `provider === "local_self_hosted"` (`ollama`/`vllm`/`sglang`) **И** явном `localSelfHostedConfirmedRf: true` (подмена имени вроде `"ollama/yandexgpt"` при `openai_compat` не обходит замок!).

## 7. Что переиспользовано и следующий шаг (`P2`)

- **Переиспользовано без клонов:** `packages/shared/src/sync/hlc.ts` (`HybridLogicalClock`, `compareHlcTimestamps`, `parseHlcTimestamp`, `clampClientTimestampWithHlc`, `HLC_MAX_DRIFT_MS`), `packages/shared/src/sync/hashing.ts` (`generateUuidV7`, `isUuidV7`), `packages/shared/src/sync/outboxEnvelope.ts` (`CURRENT_OUTBOX_SCHEMA_VERSION`), `packages/shared/src/ai/taskPlanTracker.ts` (`taskPlanSchema`).
- **Следующие точечные правки (вне стоп-зоны Neon-16):**
  1. `copilotSessionApi.ts`: заменить `crypto.randomUUID()` на `generateUuidV7()`, добавить `"android_capacitor"` в `executeRemoteAgentAction`.
  2. `copilotStore.ts`: перевести все `void saveRemote*` на `dente_clinic_outbox_v1` с `clientMutationId`.
  3. `apps/cloud-relay/src/services/rfPolicyRouter.ts`: синхронизировать ставки Gemini 4 / GLM-5 / Qwen 3.6 / Kimi K2 с `modelCapabilitiesRegistry.ts`.
  4. `P2` DDL: применить черновик `0353` выше, добавить `"copilot_session"` в `SyncMutationEntityKind` и подключить WS-комнаты + `GET /events?afterSeq=` + `POST /runs/:runId/stop`.

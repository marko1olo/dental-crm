# MESSENGERS — WhatsApp Business & MAX (VK Max)

> ⚠️ ВЫСШАЯ КОНСТИТУЦИЯ (THE SUPREME LAW): [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) и [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md).
>
> 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1 И ГЛАВНЫЙ АКЦЕНТ СИСТЕМЫ:
> Соло-врач (1–2 кресла, субаренда, ИП/самозанятый) и небольшая клиника (1–3 кресла).
> Мессенджеры служат инструментом моментальной связи с пациентом: шаблоны напоминаний, подтверждение визита в 1 клик, отсутствие блокировок диалога.
>
> 🛑 ЗАКОН ОТСУТСТВИЯ ТУПИКОВ (ZERO DEAD-ENDS — МАНДАТ 8n):
> Сбой доставки или отсутствие ответа в мессенджере никогда не блокируют расписание и не отменяют визит автоматически.

> 🧭 **Navigation:** [🗺️ Master Documentation Index (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Documentation Knowledge Hub (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
> Status: IMPLEMENTED & VERIFIED (SEV-1/SEV-2 resolved, AES-256-GCM token encryption, dead duplicates purged, 4-state visual proofs verified).
> **Срез синхронизации `2027-01-02` (`HEAD = 1d7b753c91`, `DocsSync-Wave59` — `B597/B604/B610` ✅):**
> - **✅ В `HEAD = 1d7b753c91` (`Wave59`):** **`B604` (`59c87213ca`)** — снят phone-fallback на исходящих **`vk`/`max`** и усилены SQL-фильтры в **`triageConversationsQuery.ts` / `triageMessagesQuery.ts`**; **`B597` (`1c35741d99`)** — **`useOmnichannelOperatorDesk.ts`** честно читает **`confirmationSent`** (`:40-61`); **`B610` (`1d7b753c91`)** — hardening `deploy/docker-compose.telegram-bot.yml` (`DENTE_BACKUP_MODE=off`, `read_only`, `cap_drop`, `user: 1000:1000`) и **`booking-server`** (`smsClient.js` WebTruth + `sendFile` 404 fix).
> - **🔴 Открыто:** **`waveE1_r1`** — `#communications 390px HEADER_STACK_OVERFLOW 131px` (`B614`).
>
> **Срез синхронизации `2027-01-02` (`HEAD = 01cd9c9e81`, `DocsSync-Wave58` — `B587/B590/B592` ✅ + `Audit55-RO`):**
> - **✅ В `HEAD = 01cd9c9e81` (`Wave58`):** `B590` (`dadd75de89`) — RU-gated WA/ingestion, MAX per-org (уход от глобального секрета), triage idempotency, `chat.ts` / `inbox*Handlers` / `staffChat/*`; `B587` (`4b33af7955`) — triage E.164/channel filter (закрыт `slice(-10)` кросс-матч); `B592` (`d3bd1bbd56`) — правки `deploy/docker-compose.telegram-bot.yml`.
> - **🔴 Остаётся открытым:** `deploy/` шаблоны для `DENTE_MOBILE_COMPANION_SECRET`/`DENTE_PBX_BRIDGE_SECRET` (`Audit55-RO`), `booking-server` `smsSender = null` (`501`).
>
> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `Audit51-RO`):**
> - **🔴 Открыто из `Audit51-RO` (`B581..B592` в работе):** **[Critical]** `triageConversationsQuery.ts:116,153,171,201,242,298` + `triageMessagesQuery.ts:55-63,97,114` — `slice(-10)` матч числовых TG/VK `senderId` к телефонам пациентов + нет `eq(messengerInboundEvents.channel, channel)`; **[Major]** `whatsappWebhookRoutes.ts:313,520-527,576` (слепой `8→7` без `countryCode === "RU"`, нет лимита пакета, replay при `msgId === null`); **[Major]** `max.ts:138-140,735,753,775` (вечный `"queued"` на ранних ошибках + глобальный `MAX_WEBHOOK_SECRET`); **[Major]** `inboxOverviewHandlers.ts:144-155` & `inboxThreadHandlers.ts:116` (`?? "delivered"` вместо **`"unknown"`**, ложный `unreadCount: 0` vs никогда не сбрасываемый `triageConversationsQuery.ts:327,341`); **[Major]** `chat.ts:102-104,151-178` (`idempotencyKey` non-UUID и привязка к `patientId`), `channelMax.ts`/`channelVk.ts` (нет freshness/inbound persist); `triageBookingAction.ts:75-79,154-169,261,285`. **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit51-RO`):** `communicationReceipts`, `messengerBridgeRoutes`, `telegram/webhookIngress`, `vk/webhookRoute`, `max.ts` encapsulation, TG/WA media SSRF, `timingSafeEqual`.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B550` `da60af9aff` ✅, `B543` `5d9eb29bed` ✅, `B551` `b658e85987` ✅ + `Audit43-RO`):*
> - **🔴 Открыто из `Audit43-RO` (`ROT-AUDIT43-06/11`, `Batch560`):** **`dispatcherCore.ts:648-722`** (каскад каналов сбрасывает `attempts: 0`, `UPDATE` без `status="sending"`/`lockedBy`, бесконечный цикл на дублях `channelFallback`, RAM-декремент дневной SMS-квоты); **`telegramOutboxScope.ts:116-121`** (test-only fallback в проде → возвращать `[]`); **`botOutboundDelivery.ts:131` + `botPatientStateStorage.ts:133`** (`ILIKE '%last10%'` в рамках `ROT-AUDIT43-08`).
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B550` (`da60af9aff`, `11/11 mut`)** — единый fail-closed `resolvePerOrgEnvBotToken` / `resolveSingleOrgTelegramEnvBotToken` (`telegramBotConfigResolver.ts:17,32`) внедрён в `10` API-точках (`portalTelegramAuthRoutes`, `publicBookingMutations`, `shifts`, `telegramRuntimeDefaults`, `telegramRuntimeResolver`, `telegramReferralActionHandlers`, `telegramWebAppSessionHandlers`, `intercomStaffNotifier`, `postOpPipelineCore`); **`B543` (`5d9eb29bed`)** — закрыт `recoveryRoutes.ts:273` TG fallback и добавлен алерт `password_recovery_request`; **`B551` (`b658e85987`)** — `mapsUrlBase`.
> - **🔴 Открыто (`B555`/`B558`):** `yandex.ru/maps` (`generateAppointmentWhatsAppMessage.ts:578` и ещё `5` прод UI-файлов — см. `TELEPHONY_AND_PORTAL.md`); тест-дрейф TG (`telegramPlanCloserRoutes.test.ts:400`, `telegramReferralLoyalty.test.ts:1282`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `B525`, `B529`, `B534` ✅ + `Audit38-RO`):*
> - **✅ Закрыто в `Wave52` (`d86fd0204f..f59bebb2c6`):** **`B525` (`f59bebb2c6`, `16/16 mut`):** изоляция Telegram по `orgId` + `900s` `auth_date` replay guard + `FOR UPDATE` attempt cap; **`B529` (`6413e210d4`, `8/8 mut`):** `#communications` / `051` → **`waveB_r3`**; **`B534` (`384a064e9a`, `13/13 mut`):** снят хардкод WhatsApp в `ztl`.
> - **🔴 Открыто (`Audit38-RO`):** **`whatsAppChatTemplates`** («бонус 1 000 ₽» / `yandex.ru/maps`), **`channelRouter`** (env fallback). *(Диск: `TelegramEmrTab.tsx:206,210,234` уже использует динамические `${giftLabel}/${rewardLabel}`; литерал `+{fmtPlain(1000)} — Приветственный бонус` остался в `cabinet/CabinetFinanceTab.tsx:172`.)*
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B505`, `B516` ✅ + `Audit36/37-RO`):*
> - **🔴 `Audit37-RO`:** `channelRouter.ts:116-131,360-369` (env `TELEGRAM_BOT_TOKEN` fallback при сбое vault/пустом `mode`), `dispatcherCore.ts:622-665` (перезапись `channel`/`attempts=0` при каскаде), `ztlLookAheadDaemon.ts:289` (хардкод WhatsApp).
> - **✅ Закрыто в `Wave51`:** **`B505` (`1358a6c04b`, `7/7 mut`):** реколлы по умолчанию `scope="marketing"` (`service` только для подтверждённого гарантийного цикла, 152-ФЗ/38-ФЗ), `clinicTimezone` period, `generateUuidV7` dedupe, `booking-server`/`Caddyfile` (без `dente.pro`, хэш OTP, async stat, `DoctorRequired`); **`B516` (`5cac6b5439`):** честный `503` на `flash_call` (вместо фейк-успеха).
> - **🔴 Открыто (`Audit36-RO + Addendum`):** **`ROT-TG-WEBAPP-ENV-TOKEN-AND-OTP-BRUTE` [Critical]** (`telegramWebAppSessionHandlers.ts:80-81,349-391,456` — cross-org fallback `process.env.TELEGRAM_BOT_TOKEN` + неограниченный брутфорс OTP + нет `organizationId` в `WHERE`/`jti`); `portalTelegramAuthRoutes.ts` (нет route rate-limit, `24h` replay window, `telegramId` в throttle key, завязка на `bookingVerificationEngine`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B445` `68242e9c26` ✅, `B452` `89e69ff5b0` ✅ + `Audit26-RO`):**
> - **✅ Закрыто в `Wave46`:** **`B445` (`68242e9c26`)** — строгий канал SMS-согласия; **`B452` (`89e69ff5b0`)** — `requireStaffToken: true` на `comms/bots/MAX/VK/WA/TG` closer (вебхуки сохранены).
> - **🔴 Открыто из `Audit26-RO`:** `MarketingCampaignLaunchControls.tsx:48` (float `.toFixed(2) ₽` / `"ru-RU"` мимо `formatMinorMoney`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B442` `4d62d01a86` ✅ + `B453` WT + `Audit25-RO`):*
> - **✅ Закрыто в `Wave45` (`B442` `4d62d01a86`):** `DECEASED` закрывает tasks/autopilot/outbox (`stopped_manual`/`skipped` по `CHECK`, батч `205`), `Retry-After` & TZ; **`telephonyPatientLookup.ts:194`** опровергнут `T.A.R.S.` (вызывает мн. ч. `findActivePatientsByPhoneInTx` `:83`, рекурсии не было!).
> - **🟡 `communicationRoutes/**` (`allowClinicTokenWithoutStaff: true`):** в `HEAD = 58209cc9f0` `9/9` ещё `true`; в WT (**`B453`** в работе) **`4` закрыты (`false`)** (`chatUnlockHandlers`, `inboxOverviewHandlers`, `inboxSendHandlers`, `inboxThreadHandlers`) и **`5` остаются `true`** (`campaignConsentHandlers`, `templateRenderHandlers`, `chatLockHandlers`, `communicationTasksHandlers`, `messengerBridgeRoutes`).
> - **🔴 Новое из `Audit25-RO` (`→ B451` WT):** `SettingsTelegramTab.tsx:39-41,66` создаёт module-scope `new QueryClient()` в обход `denteQueryClient` (риск утечки кэша при смене орг.) и зашивает `4 500 ₽` в `DEFAULT_TELEGRAM_PREVIEW_PATIENT:6-12`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7459eb43dd`, `DocsSync-Wave44` — `B434` `d90f4e5777` ✅ + `Audit21`):**
> - **✅ Закрыто в `Wave44` (`B434`, `18/18 mut`):** `Audit02 F-12` — rawBody HMAC верификация, Telegram `256KB` `bodyLimit`, VK SHA-256 replay skip.
> - **🔴 Открыто из `Audit21`:** `inboxMessageSender.ts:103,182,193-208` (нет проверки `DECEASED`, хардкод `scope: "service"`, дубль события при `duplicate: true`); `9` файлов `communicationRoutes/**` с `allowClinicTokenWithoutStaff: true`; `audience.ts:575-642` (N+1 `resolveTelegramChatId` вне read TX); `deliveryPolicy.ts:292-310` (игнор `429 Retry-After`); `telephonyPatientLookup.ts:194` (см. `TELEPHONY_AND_PORTAL.md`, `B442`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B411` `4964ce9987` ✅, `B422` `d3b10d678a` ✅ + `Audit11`/`Audit12`):*
> - **✅ `4964ce9987` (`B411`, `15/15 mut`) · `d3b10d678a` (`B422`, `20/20 mut`):** `DECEASED`/`blacklist`/`merged` SSOT на `8` каналах коммуникаций + перепроверка статуса приёма, `isValidUuid` в `11` файлах; `booking-server` Zero-PHI Telegram (убрана передача ФИО/телефона пациента в Telegram).
> - **🔴 Открыто `Audit12` + хвосты:** `telegramAccountVerify2faRoute.ts:10-40` (`allowClinicTokenWithoutStaff: true`), `UUID_REGEX` (`68` ф. / `228` хитов в `apps/api/src/`), `deploy/telegram-bot.service:11-30` (запускает монолит `apps/api/dist/server.js` на открытом интерфейсе).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit05` `READ-ONLY`):*
> - **🔴 Открыто (`P0/P1`):** **`ROT-COMM-BLACKLIST-DECEASED-SENT` (`P0`)** — `dispatcherCore.ts:822-835`, `appointmentReminders.ts:346-356`, `recallCandidates.ts:269-280`, `dispatchWorker.ts:223-244` не проверяют `is_blacklisted=true`/`DECEASED`/`merged_into_patient_id IS NOT NULL` при `status='active'`, нет перепроверки `appointments.status` в `processRow`; **`ROT-INBOX-DEDUPE-AND-SCOPE` (`P1`)** — `inboxMessageSender.ts:165-176,201-208` хардкодит `scope:"service"` (риск 38-ФЗ, мимо `resolveEffectiveOutboxScope`) и вставляет дубль `communication_events` при `duplicate: true`; `deliveryPolicy.ts:292-308` игнорирует `429 Retry-After`; `planHunterEngine.ts:467-494,540-563` бесконечный `snoozed`; `telegram/webhookIngress.ts:726` `content-length` против chunked. **`DDL 0365+`:** `communication_tasks_scheduled_due_idx` и `autopilot_sequences_snoozed_idx` (`r2r3RevenueAutopilot.ts`/`campaignsSchema.ts` Drizzle-дрейф vs `0325`/`0000`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B318` ✅):*
> - **✅ `54570ff029` (`Batch318`, `12` ф., `11/11 mut`, `4/4+3/3 ×2`):** закрыт P0 Host-header poisoning в `apps/api/src/routes/vk/botRoutes.ts` через `resolveSafePublicOrigin` (`crm.dente.app → 0/0`), включён fail-closed `503` при отсутствии VK confirmation в `apps/api/src/security/webhookAuth.ts` и `apps/api/src/routes/omnichannelBots/channelVk.ts`, обновлён `apps/api/src/tests/vkCommunityAndAccount.test.ts`.
> - **🟡 Открыто (`Wave33`):** `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`), `apps/web/src/components/chat/operatorDesk/constants.ts:84` (`"MAX (1С)"`), `channel.toUpperCase()` (`4f/4h`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = origin/main = e5b5ff0336`, `DocsSync-Wave17` — `B159 e5b5ff0336` ✅ + `B146/145/142` + `B137/134/135/127/129/121/122` + `B101/102/106/108/113` + `B77/81/65/80`):**
> - **✅ `e5b5ff0336` (`Batch159`, `10` ф., `+508/-120`, `13/13 mut KILLED`, `4/4 ×2`, `HEAD`):** `3×` клона `channelLabels` (`shared`/`api`/`web` + `operatorHandoverService.ts`) объединены в единый SSOT **`packages/shared/src/messaging/channelLabels.ts`** (экспорт в `packages/shared/src/messaging/index.ts`), `@dental/shared` пересобран (`tsc exit 0`), **`wave14MessagingBotsPortalsFixer.test.ts` снова `8/8 PASS`!** *В работе `Batch167`:* `3` дубля `"Телеграм"`, `aiPrivacyFirewall` 4-allowlist, `cloud-relay` `manifestSigner` `modelCapabilities`.
> - **Хвосты `Scout-Wave16` (в работе WT):** `apps/web/src/components/chat/operatorDesk/useOmnichannelOperatorDesk.ts:154-159` (`wsUrl` → `resolveClinicWsUrl("/api/ws/schedule")`, **`B157`**); `telegramControlPlaneGuard` (`B142 0e7b2e68f1` `staffToken` + `solo_doctor`).
> - **✅ `22aa05ea11` (`Batch134`, `17` ф., `9/10 mut`, `2× PASS`) · `1590511011` (`Batch135`, `26` ф., `8/8 mut`):** синхронизированы `apps/api/src/services/bots/channelLabels.ts` + `apps/web/src/lib/channelLabels.ts` + сентинелы (`triageConversationsQuery.ts`, `botPatientStateStorage.ts`, `LinkPatientModal.tsx`, `useOmnichannelOperatorDesk.ts`, `MarketingCampaignDetail.tsx`, `launchCampaignService.ts` — готовы к промоушену в **`@dental/shared`**); из комментария `api/channelLabels.ts` убрана некорректная ссылка на `OperatorHandoverService.formatChannelLabel` (реальный файл `packages/shared/src/messaging/omnichannel/operatorHandoverService.ts` существует, но метод `private static` на `:139`); `chat/` переведён на `effectiveClinicTimezone.ts`.
> - **✅ `37b45109e2` (`Batch127`, `121` ф., `10/13 mut`, `2× PASS`) — SSOT `channelLabels.ts`:** добавлен `apps/api/src/services/bots/channelLabels.ts` (`formatBotChannelLabel`: RU-метки `whatsapp`/`telegram`/`vk`/`max`/`maxibot`/`sms`/`email` с сохранением неизвестных кодов) и подключён к `8` API-вызывающим (`batch127ChannelLabelsAndAirFlow6G.test.ts`).
> - **Открытые хвосты мессенджеров:** **`apps/web/src/components/chat/operatorDesk/constants.ts:84`** (`name: "MAX (1С)"`); **`channel.toUpperCase()`** = **`13/26 → 4` ф. / `4` хита** (`apps/api/src/services/bots/channelLabels.ts:31` коммент, `botOutboundDelivery.ts:147`, `botPatientStateStorage.ts:197`, `messengerIngestion.ts:486`); `TelegramStudioModal.tsx:625` placeholder `"г. ..., ул. ..., д. ..."`; промоушен `channelLabels.ts` в `@dental/shared`.
> - **✅ `f52be7b399` (`Batch129`, `130` ф., `10/12 mut`):** честный статус WS/телефонии и `0` accent/teal/hex в `telephony/`.
> - **✅ `5ee9cbadc1` (`Batch121`, `10` ф., `10/10 mut`) + `19cc664a6b` (`Batch122`, `26` ф., `12/13 mut`):** CSPRNG `generateSecureAlphanumericId(5)` в `packages/shared/src/messaging/omnichannel/botDialogManager.ts:68` (вместо `Math.random()`); очищены примеры в `packages/shared/src/communications/messageTemplates.ts` (`"Ваша клиника"`, `+7 (000) 000-00-00`, `clinic.example`); чистка `WhatsAppMessageList`/`OperatorMessageStream`/`omnichannelChatTemplates` (сняты Arbat и ellipses).
> - **✅ `216b985d79` (`B113`, `12/12 mut`) + `6371a71c6f` (`B101`, `12/12 mut`) + `c8e1a499bf` (`B102`) + `9664fc8c80` (`B106`) + `c9a26f6607` (`B108`):** `operatorHandoverService.ts` (`OperatorHandoverService`) без `Math.random`/emoji/ALL-CAPS/`ё`, `WhatsappStatusHeader.tsx`, сняты фейковые chat online-бейджи, TG/VK WCAG 11-тем (`TelegramStudioModal`, `VkChannelPanel`).
> - **✅ `258f62e18a` (`Batch77`, `13` ф., `8/8 assert-killed`):** унифицирован селектор провайдера WhatsApp; **✅ `260ad594c4` (`Batch81`, `19` ф., `9/9 mut`):** VK connect возвращает `isEnabled`/`isActive` и сбрасывает stale `lastVerify*` в Vault.
> - **✅ `0ae91d9a5e` (`Batch65`):** **`9 → 0`** `dente_whatsapp_bot_configs` `.limit(1)` заменены на SSOT **`apps/api/src/services/messaging/whatsappBotConfigSelector.ts`** (`updated_at DESC NULLS LAST, id ASC`, вкл. `connectWaba` в `whatsappConnectionHub.ts`), сохранён **`422 MarketingConsentRequired`** (`waveB2RouteFactoriesBatch2.test.ts:471`, `+201 service`, `7/7 mut`). *Остатки (`DDL 0365`):* `UNIQUE (organization_id, provider)`. *`[ПРОВЕРЕНО: ЧИСТО]`*: `mediaHandlerRoutes:142`, `messageSenderRoutes:107,211` (`patients`/`communicationEvents`).
> Telegram remains in its own `telegram` settings tab — NOT touched here.

---

## Architecture

### Channels
| Channel | Status | API |
|---------|--------|-----|
| Telegram | ✅ Existing | `apps/api/src/routes/telegram.ts` |
| WhatsApp | ✅ Implemented | `apps/api/src/routes/whatsapp.ts` |
| MAX | ✅ Implemented | `apps/api/src/routes/max.ts` |

### DB Tables (need migration)
```sql
dente_whatsapp_bot_configs  -- 1 row per org, unique on organization_id
dente_max_bot_configs        -- 1 row per org, unique on organization_id
messenger_inbound_events     -- unified inbound log for all channels
```

### Security Model
- Tokens are encrypted at rest using AES-256-GCM (`OmnichannelTokenVault.encrypt(token, organizationId)`) with tenant-isolated AAD.
- Token resolution and decryption are enforced before outbound dispatches in `routes/max.ts` and `services/communications/channelRouter.ts`.
- WhatsApp `webhookVerifyToken` is stored plaintext (low-sensitivity — it's just used for handshake verification).
- Inbound webhook payloads logged to `messenger_inbound_events.rawPayload` (JSONB).

---

## API Routes

### WhatsApp
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/whatsapp/settings` | org user | Get bot config (masked token) |
| PUT | `/api/whatsapp/settings` | staff/admin | Create or update config (AES-256 encrypted) |
| GET | `/api/whatsapp/status` | org user | Connection status |
| GET | `/api/whatsapp/webhook` | public | Meta webhook verification |
| POST | `/api/whatsapp/webhook` | public | Receive inbound events (batch array loop) |
| POST | `/api/whatsapp/send` | staff/admin | Send outbound message via Meta Cloud API / Green API |
| POST | `/api/whatsapp/test-message` | staff/admin | Test message delivery |
| POST | `/api/whatsapp/media/upload` | staff/admin | Real multipart upload to disk & attachments table |

### MAX (VK Max)
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/max/settings` | org user | Get bot config (masked token) |
| PUT | `/api/max/settings` | staff/admin | Create or update config (AES-256 encrypted, enabledFeatures, staffRouting) |
| GET | `/api/max/status` | org user | Connection status |
| POST | `/api/max/send` | staff/admin | Send outbound text message via decrypted token |
| POST | `/api/max/webhook` | public | Receive inbound events (batch array loop) |

### Единый диалог (Inbox)
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/communications/inbox/:patientId` | org user | Чтение сквозной истории переписки с пациентом |
| POST | `/api/communications/inbox/:patientId/send` | staff/admin | Универсальная отправка в выбранный канал (WA, Telegram, MAX, SMS) |

---

## Frontend

### New tab
- `settingsTabs`: `{ id: "messengers", title: "Мессенджеры" }` added after `telegram` tab in `AppHelpers.tsx`.
- `SettingsTabId` type updated in: `SettingsView.tsx`, `SettingsAuditTab.tsx`, `SettingsImportsTab.tsx`.

### Components
```
apps/web/src/
  hooks/
    useWhatsappSettings.ts          # isolated WA hook (no god context)
    useMaxSettings.ts               # isolated MAX hook (no god context)
  components/settings/
    MessengerRoutingRules.tsx       # shared routing rules UI
    WhatsappSettingsPanel.tsx       # WhatsApp panel (uses useWhatsappSettings)
    MaxChannelPanel.tsx             # MAX panel (2FP replaced MaxSettingsPanel.tsx in a8b4f4ddc1, ACCEPT 9.6/9.7)
    SettingsMessengersTab.tsx       # container with WA/MAX sub-tabs
```

### Staff Routing Rules
Each messenger config has `staffRoutingJson` (TEXT):
```json
{
  "defaultUserId": "uuid | null",
  "rules": [
    { "intent": "appointment_booking", "assignToUserId": "uuid | null" },
    { "intent": "document_request", "assignToUserId": "uuid | null" }
  ]
}
```

Available intents: `appointment_booking`, `appointment_status`, `document_request`, `payment_question`, `recall_request`, `general_question`.

---

## Setup Instructions for Operators

### WhatsApp Business
1. Meta Business Console → WhatsApp → API Setup
2. Get Phone Number ID + System User Token
3. Set Webhook URL: `https://your-domain.com/api/whatsapp/webhook`
4. Set Verify Token — any string, must match what you enter in DENTE settings
5. Enable Events: `messages`

### MAX (VK Max)
1. Login to [business.max.ru](https://business.max.ru) with verified business account
2. Чат-боты → Create bot → Get Bot ID + API Token
3. Set Webhook URL: `https://your-domain.com/api/max/webhook`
4. Add header `x-max-bot-id: <your-bot-id>` in MAX webhook settings

> ⚠️ MAX requires business registration (ИП or ООО verified via Госуслуги or banking).

---

## Решенные архитектурные дефекты (Red Team Triage)

1. Реальная маршрутизация персонала (DEF-COMM-01): В `settingsPropsBuilder.ts` проброшен реальный список активных сотрудников клиники (`staffOptions`). В `WhatsappSettingsPanel`, `MaxChannelPanel` (`MaxSettingsPanel.tsx` 2FP-удалён в `a8b4f4ddc1`) и `MessengerRoutingRules` выпадающие списки наполняются живыми сотрудниками.
2. Вкладка MAX в панели табов (DEF-COMM-02): В `SettingsMessengersTab.tsx` возвращена таб-кнопка «MAX (VK Max)» в полосу `messenger-channel-tabs`.
3. Ликвидация чужого бренда (DEF-COMM-03): В `messengerChannelTypes.ts` искоренено «1C:MAX Интеграция» → переименовано в «MAX (VK Max) — Национальный мессенджер».
4. Управление фичами MAX (DEF-COMM-04, обновлено `a8b4f4ddc1`): в `useMaxSettings.ts` и `MaxChannelPanel.tsx` (`MaxSettingsPanel.tsx` и `maxSettingsAutonomy.test.ts` удалены через 2FP) реализовано управление `enabledFeatures` (чат, уведомления, напоминания) и маршрутизацией сотрудников с сохранением в БД и расчётом dirty-стейта (`flash R2 ACCEPT 9.6/9.7`, `copy-slop 0/0`).
5. Надежная адресация MAX (DEF-COMM-05 & DEF-COMM-06): В `channelAdapters.ts` ликвидирован хрупкий regex в `notes` — адрес `chatId` извлекается напрямую из реляционной таблицы `messengerInboundEvents` с сохранением обратной совместимости.
6. Омниканальный выбор каналов у кресла (DEF-COMM-07 & DEF-COMM-08): В `WhatsAppChatPanel.tsx`, `WhatsAppQuickBar.tsx` и `PatientWhatsappSendPanel.tsx` добавлен селектор каналов (WhatsApp / Telegram / MAX / SMS) для врача у кресла.

---

## Pending

1. Real token storage: Production deployments should replace the SHA-256 mask approach with a proper secrets vault (e.g., KMS, Vault, or env-var based lookup).
2. VK Send API: ВКонтакте принимает сообщения через вебхук сообщества; прямая исходящая отправка по API сообществ VK запланирована в следующем релизе.

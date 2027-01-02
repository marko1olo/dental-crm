# 🔌 Том 08H — Библия Интеграций «Из Коробки»: РФ + СНГ + Мир (6 Универсальных Адаптерных Шин + Волны `W49–W52`)

> **Срез `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B577` `f07d75d0d6` ✅, `B578` `0c5c082795` ✅, `B559` `60e06f2c8a` ✅, `B583` `a075257be3` ✅ + `Audit51/53-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B577`** (WebTruth acquiring/sber fail-closed + tenant `circuitKey`), **`B578`** (`cloudKktRoutes`/`receiptRefundHandler`/`receiptSbpStatusHandlers` честный `501`), **`B559`** (`telephonyCatalogData` RU phone match), **`B583`** (`telephonySipRoutes` + `receiptCorrection*` parity); **`B582`** тест `batch582BookingChannelsCommission6G.test.tsx` (`100× bps`) на диске.
> - **🔴 Открыто (`Audit51/53-RO`):** `booking-server` `smsSender = null` (`501`), `demo.dentecrm.ru` без `dente-api-demo` (`502`), `telegram-bot.yml` без 7/8 `REQUIRED_ENV`, `whatsappWebhookRoutes` `8→7` без `RU`, `max.ts` `"queued"`/глобальный секрет, `triage slice(-10)` + `channel` filter, `inbox ?? "delivered" → "unknown"`.
>
> *Предыдущий срез `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B553` `4026bab1a7` ✅, `B550` `da60af9aff` ✅ + `Audit42-RO` ККТ WebTruth):*
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B553` (`4026bab1a7`, `7/7 mut`)** — `telephonyGatewayConfig.ts` выводит `cloudWebhookActive` и nullable `fallbackProvider` из реального env/DB vault, UI разделяет realtime WS и связь с ВАТС; **`B550` (`da60af9aff`, `11/11 mut`)** — fail-closed `resolvePerOrgEnvBotToken` / `resolveSingleOrgTelegramEnvBotToken` на `10` API-точках (`telegramBotConfigResolver.ts:17,32`).
> - **🔴 Открыто (`Audit42-RO` `ROT-AUDIT42-01/02/08/09`, `B554`):** **ККТ WebTruth** — `evotorCloudAdapter.ts:357-371` (вложенный `receipt: {}`), `cloudKassirAdapter.ts:157-162` (ОКЕИ `796` / `CodeProductNomenclature` HEX), `ofdRuFermaAdapter.ts:703,707` (`StatusCode === 3` `KKT_ERROR` и `1` ≠ `2 CONFIRMED`), `cloudFiscalProviders.ts:347,474-485,551-580,680` (SSRF/circuit/`cfg.signal`/local `timestamp`/markingCode/`clinicTimeZone`), `orangeDataAdapter.ts:550,557,590,690-695` (`type: 2`/`docId.slice(0,64)`/`circuitKey`), `komtetKassaAdapter.ts` **`[ЗАКРЫТАЯ СПЕКА]`** (`RATE_22/122` JSON-строки), `crptMarkingService.ts:255,273-309` (матч по `cis` + общий дедлайн); **`A40-21.2`** (`/api/portal/data` → `/api/portal/me` + unified patient JWT); **`TelephonyStudioModal.tsx:214-221`**. **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit42-RO`):** `modulKassaAdapter` (`1102..1114`), `orangeDataAdapter` (`tax: 1/3`, `useTax20`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B529` `b32fc0b29c` ✅, `B544` `23424b2e89` ✅, `B541` `c2e1dd8f45` ✅, `B539` `c50c7f89aa` ✅, `B536+540` `18064bed05` ✅, `B538` `d410e18425` ✅ + `Audit41-RO`):**
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B529` (`b32fc0b29c`)** — честный SIP-статус и флаги вместо фейк WS ATS-online (`058 Telephony`); **`B544` (`23424b2e89`)** — `LAB_API_TOKEN`, `CLOUD_RELAY_OFFSITE_VAULT_TOKEN`, Redis Lua OTP lockout, убран `/api/offsite-vault`, HTTPS `updates.dentecrm.ru` + `wss` CSP; **`B541` (`c2e1dd8f45`)** — RU-каналы/Яндекс/2ГИС скрыты для не-RU, `HYGIENE3500 → PROMO15`, убран Instagram из `marketingRomiPresets`; **`B539` (`c50c7f89aa`)** — убраны `1000 ₽` ДР и `yandex.ru/maps` из WhatsApp-шаблонов; **`B536+540` (`18064bed05`)** — single-org TG, cascade receipt, `ConsentRequired`, `optInOnly` Instagram; **`B538` (`d410e18425`)** — E.164 dedup без `slice(-10)`.
> - **🔴 Открыто (`8bi` от `B529` + `Audit41-RO` + `B550`):**
>   * **`apps/api/src/services/telephony/gatewayModules/telephonyGatewayConfig.ts:130-245` (`8bi`, `OPEN`):** безусловно возвращает `cloudWebhookActive: true` и фолбэк `fallbackProvider: "mango"` даже без единого env-ключа/настроенного провайдера!
>   * **`DENTE_TELEGRAM_BOT_TOKEN` (`API=10f/12h` → `🔵 B550` + `🟡 WT B543 recoveryRoutes.ts:273`):** `portalTelegramAuthRoutes`, `publicBookingMutations`, `telegramRuntimeDefaults`, `telegramBotConfigResolver`, `telegramReferralActionHandlers`, `telegramWebAppSessionHandlers`, `telegramTreatmentPlanCloser`, `channelRouter` (`3` хита), `intercomStaffNotifier`, `postOpPipelineCore`.
>   * **`A40-21.2`/`A40-21.4` (`OPEN`):** patient-JWT mismatch (`booking-server` `JWT_SECRET` vs `apps/api` `AUTH_TOKEN_SECRET`), маршруты `/portal/*`/`/relay/*`/`/webhooks/*` в `Caddyfile`.
>   * **🟡 В WT, ждёт коммита (`Batch543`):** `budgetLinkHandler`/`budgetSigningService` (`Audit39` #1), `pepSigner`/`pepOtpService`/`pepOtpCore` (`Audit39` #2).
>
> *Предыдущий срез `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `B525`, `B534`, `B532`, `B529` `6413e210d4` ✅):*
> - **✅ Закрыто в `Wave52`:** **`B525` (`16/16 mut`)** — закрыты все `4` оставшиеся записи `Audit36-RO` (`13/13 ✅`): изоляция org Telegram-бота и `portalOtpCodes.purpose`, `FOR UPDATE` лимит попыток OTP и `900s` `auth_date` replay guard, сериализация `createCardOrder` резервом `creating`, динамический НДС и `static_requisites` СБП QR, `validateRussianInn` + КНД 1151156 draft + adult/rel guard, не-RUB `CabinetTaxSheet/Tab`; **`B534` (`13/13 mut`)** — убран зашитый WhatsApp в `ztl`, сохранена длительность переноса приёма с `409` race guard (`portalAppointmentsRoutes`); **`B532` (`9/9 mut`)** — сохранён `signatureSvg` на `sms_otp` и 2FP-снос `signPortalConsentInCabinetApi`; **`B529`** — `051 Recalls`/`#communications`/`058 Telephony` → `waveB_r3`.
> - **🔴 Открыто (`Audit38-RO` + `Audit39-RO`):** `whatsAppChatTemplates.tsx:94,105,193,221` («бонус 1 000 ₽» ДР, `yandex.ru/maps`, `0 ₽`), `patients/helpers.ts:79,94` (E.164/CIS/EU/MENA вместо `slice(-10)`), остаток `channelRouter.ts:116-131,360-369` (env `TELEGRAM_BOT_TOKEN` fallback) + `dispatcherCore.ts:622-665`; `Audit39-RO` **`budgetLinkHandler.ts`/`budgetSigningService.ts`** (`Batch543`: дедлок вложенных TX, утечка токена сметы, `expiresAt: null`), **`pepSigner.ts`/`pepOtpService.ts`/`pepOtpCore.ts`** (`Batch543`: `enforceCooldown: false`, `"sent"` vs `"queued"`), `speech/tunnel.ts:82-84` (`StrictHostKeyChecking=no`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B505`, `B514`, `B516`, `B524`, `B527` ✅ + `Audit37-RO`):*
> - **✅ `B524`/`B527`:** закрыты `ROT-PORTAL-PLAN-APPROVE-BROKEN`, `ROT-PORTAL-CONSENT-HTML-409`, `opsQueuesRoutes` `409` + `sbpWebhookSuccess` `500`.
> - **🔴 Новое `Audit37-RO`:** `ROT-MARKETING-RBAC-AND-RF-DEFAULTS` (`marketingRomiChannelsService`/`marketingChannelRoutes` `10` РФ-каналов вкл. `Инстаграм`/`СберЗдоровье`), `channelRouter.ts:116-131,360-369` (env-bot fallback).
> - **✅ Закрыто в `Wave51`:** **`B514` (`9994431d1e`):** `organizationId` во всех `6/6` облачных ККТ + Komtet `webhookUrlForVerify`, per-org `circuitKey` Сбера + `clientMutationId`; **`B516` (`5cac6b5439`):** **`bookingOtpProofToken`** (`/verify-otp → /book`), `kioskAllergyDraft`, честный `flash_call` `503`, TZ слотов и UI альтернатив, снос фантомных цен пресетов; **`B505` (`1358a6c04b`):** `scope=marketing` реколлов/152-ФЗ, `booking-server`/`Caddyfile` (`dente_pro` в `deploy/` и `apps/web` = `0/0`).
> - **🔴 Открыто (`Audit36-RO + Addendum`):** **`ROT-PORTAL-PLAN-APPROVE-BROKEN`** (`TreatmentPlanTab.tsx:151-168`), **`ROT-PORTAL-CONSENT-HTML-409`** (`portalDocumentsRoutes.ts:302-322`), **`ROT-TG-WEBAPP-ENV-TOKEN-AND-OTP-BRUTE`** (`telegramWebAppSessionHandlers.ts:80-81,349-391,456`), **`ROT-PORTAL-OTP-REG-RACE-AND-UNSIGNED`**, **`ROT-PORTAL-PAYMENTS-RACES-VAT-CONSENTS`** (`createCardOrderHandler.ts:248`, `sbpQrAndStatusHandlers.ts:219` хардкод НДС + локальный QR), **`ROT-PORTAL-TAX-AND-UKEP-HONESTY`**.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 0d63a15986`, `DocsSync-Wave47` — `B457` `b267ad9e76` ✅, `B462` `61ccccfdbc` ✅, `B464` `4614006804` ✅, `B466` `6ad2fff227` ✅, `B449` `c2bdaaacda` ✅ + `Audit28/29-RO`):**
> - **✅ Закрыто в `Wave47`:** **`B457`** (`PRODOCTOROV_AUTH_OPTIONS` `prodoctorovRouteHandlers.ts:52-55` → `requireStaffToken: true`); **`B462`** (`192`/`512` PWA-иконки и манифесты, `DELETE /api/photo-bridge/session/:token` nested TX `500`); **`B464`** (`ClinicLaunchWizard` `schedule`/imaging/`setupInit`, `routeResolver`, TZ Казани/Томска); **`B449`** (убраны `4` неподтверждённых URL рассрочки и PII query leak).
> - **🔴 Открыто (`Audit28/29-RO`):** **`MedflexSettingsTab` ↔ `prodoctorovRouteHandlers` ↔ `medflexIntegrationService`:** устарели `medflexIntegration.test.ts:340-356` и `batch264:553-558` (нужен `x-dente-staff-token`), `getMedflexDoctorMappings` (`:287-322`) включает не-врачей и дефолтит `isSyncEnabled: true`, `MedflexSettingsTab.tsx:86` мигает `"Активно"`, `:214` ловит `403` на `webhook-logs` для не-медперсонала (`copyResetTimerRef:99-105` уже чистится, `:107-113` возвращает `null` при пустом `clinicExternalId` — T.A.R.S.!); **`omnichannelBots/index.ts:397-400`** и **`telegramRuntimeDefaults.ts:88-107`** (`→ B478`); `BookingChannelsSettingsCard.tsx:24,76`, `AggregatorsIntegrationCard.tsx:82,318-323`, `CalendarSyncSettingsCard.tsx:207`; `posTerminalBridge.cjs` (`sb_pilot` timeout ambiguity + `INPAS hostCode==="1"`); `sbpQrService.ts:221-223` (`→ B478`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B408` `ecaaeac9c4` ✅, `B424` `f459b7e121` ✅, `B426` `aad1a8953b` ✅, `B432` `9abc0bebd2` ✅, `B433` `7d9972d529` ✅ + `B431` в работе):*
> - **✅ Закрыто в `Wave43` (поверх `Wave42`):** `B432` (`GET /health?clinicId=<id>` с `clinicConnected`, OTP-6 `crypto.randomInt` + SSRF-гард в `booking-server/utils.js`, `PartnerCabinetIsland` + `apps/website/dist` пересобран); **`B433` (`7d9972d529`, `13/13 mut`: `?clinicId=` в `booking-server/relayClient.js:77`!)**; `B424` (чистка брендов/`SsrfBlocked`/`AbortSignal` в `useCockpitActions.ts`, `4` лога `silent-catch` вкл. `mcpFiscalHandlers.ts`).
> - **🔴 Открыто:** **`B431`** (`sbpQrEngine.ts:71-101`, `CashRegisterTapeSection.tsx:100-116`, `SberSbpAdapter`/`TBankSbpAdapter`/`sbpWebhookContext.ts`); **`deploy/services/booking-server/package-lock.json` отсутствует**; **WebTruth-блокер `ШТРИХ-М 0x85`** (`kktProtocolFraming.ts:153` лишь Win-1251 `…`, `kktReceiptPrinter.ts` ждёт спеки); `apps/cloud-relay/src/server.ts:1566-1584,1605-1620` (`GET /api/control-plane/{checkout,partner}` без rate-limit).
>
> *Предыдущий срез `2026-12-31` (`HEAD = aad1a8953b`, `DocsSync-Wave42` — `B408` `ecaaeac9c4` ✅, `B426` `aad1a8953b` ✅, `B415` `aa770b9d9b` ✅, `B411` `4964ce9987` ✅, `B419` `ddf11ecbb9` ✅, `B422` `d3b10d678a` ✅ + `Audit11`/`Audit12`):**
> - **✅ Закрыто в `Wave42`:** `B408` (`17/17 mut`: `TochkaSbpAdapter` возврат в рублях, 3-фазная saga возврата, `PENDING` на неизвестных вебхуках, pre-bank QR idempotency, идемпотентная дельта ДМС); `B426` (`12/12 mut`: атомарный `0o600`/dead-letter `bookingQueue`, `relayClient` fail-closed `relay_missing_per_clinic_status` по `clinicId`); `B415` (OTP DB `503` без SMS, портал `23P01→409`/WS/slot-delta); `B411` (`findActivePatientByPhoneInTx` рекурсия, `isValidUuid` в `telephonyOutboxService` + `10` ф., `DECEASED`/`blacklist`/`merged` на `8` каналах); `B419` (FIFO-возвраты, тег `1021`, `sbp → sbpBox`); `B422` (`sb_pilot STALE_FILE_LOCKED`, `denteHwAgentServer 95s`/origin/KKT SSRF, `booking-server` Zero-PHI Telegram и `501` SMS OTP).
> - **🔴 Открыто (`B431` + `Audit11`/`Audit12`):** **`B431`**: `sbpQrEngine.ts:71-101` (walk-in без `patientId → 400`), `CashRegisterTapeSection.tsx:100-116` (`manualConfirmation` UX), `SberSbpAdapter`/`TBankSbpAdapter`/`sbpWebhookContext.ts`; `cloud-relay /health` отдаёт только `activeClinics` (без per-clinic статуса); **`ROT-ACQ-TOCTOU` (P0):** `acquiringGatewayService.ts` (`fiscalizationOwner` в `lastError`, TOCTOU двойной возврат, нет `providerRefundId` для YooKassa `refund.succeeded`, нет `assertAccountingPeriodOpen`); `booking-server/server.js:390-405,436-484` (OTP брутфорс, `name: ""`), `booking-server/utils.js:69-88,268-333`; `UUID_REGEX` (`68` ф. / `228` хитов в `apps/api/src/`); `family_wallet_refund`/`refundedItemIds`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 734960a86f`, `DocsSync-Wave20` — `B181` + `B170` + `B177` ✅):*
> - **✅ `734960a86f` (`Batch181`, `16/16 mut`):** сняты легаси header-схемы `organizationid` в `egisz/n3HealthRoutes.ts`, `telegram/telegramManagementRoutes.ts`, `whatsappModules/{mediaHandler,templateManager}Routes.ts`, `payments/sberWebhook/index.ts` (`0` left в `apps/api/src/routes`).
> - **✅ `d721ba2f0d` (`Batch170`, `10/11 mut`, `FORCE RLS` M1):** `portalPaymentsRoutes.ts` разбит на `51L` (`46` non-empty) фасад + `5` DAG-модулей в `apps/api/src/routes/portal/payments/` (`confirmSbpHandler.ts`, `confirmSbpSettlement.ts`, `createCardOrderHandler.ts`, `portalPaymentQueries.ts`, `sbpQrAndStatusHandlers.ts`), фикс `ROT-058` unbounded select в `handleGetPaymentStatus`. *`11` находок в работе `B185`.*
> - **✅ `f58e6f3176` (`Batch177`, `9/9 mut`, `2× PASS`):** ветка `openrouter` в `clinicalModelRouter.ts:394-404`, fail-closed BYOK без Base URL (`modelAdapters.ts:833`), `#0f766e` в `packages/shared/src/telephony/outcomeTypes.ts:36`. *В работе `B186`:* `agentRouterCore.ts:497,1181`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = origin/main = 8e9f696c15`, `DocsSync-Wave16` — `B146/145/142` + `B92/77/81/80/72/71/76/91`):*
> - **✅ `14bcaa18e6` (`Batch146`, `11` ф., `9/10 mut`, `23/23 ×2`) · `71bfe0ccba` (`Batch145`, `18` ф., `10/10 mut`) · `0e7b2e68f1` (`Batch142`, `8` ф., `10/11 mut`):** `EgiszAuditLogDrawer` переведён на живой `GET /api/egisz/outbox` + `POST /api/egisz/outbox/dispatch` (без дубль-кнопки Close, `MAX` copy; **хвост:** `outboxActionHandlers.ts:28-46` ретраит всю очередь вместо single `itemId`!); `clinic-info (4×)` и `3` WS URL → `resolveClinicWsUrl` (*хвост в `HEAD`:* `useOmnichannelOperatorDesk.ts:154-159`, в WT уже `resolveClinicWsUrl`); `staffToken` + `solo_doctor` на мутациях `telegramControlPlaneGuard`. **Реальные пути:** `apps/api/src/services/acquiring/acquiringGatewayService.ts:551` (`500 ACQUIRING_NOT_CONFIGURED` vs `501`), `packages/shared/src/messaging/omnichannel/operatorHandoverService.ts` (`private static formatChannelLabel` `:139`).
> - **✅ `17f0abef24` (`Batch92`, `141` ф., `9/9 mut`):** честный Day-1/offline статус телефонии и кассы + 7-локальный ключ.
> - **✅ `258f62e18a` (`Batch77`, `13` ф., `8/8 assert-killed`):** унифицирован селектор провайдера WhatsApp, `OWNER_ADMIN_ROLES` vs `CLINIC_ADMIN_ROLES`.
> - **✅ `260ad594c4` (`Batch81`, `19` ф., `9/9 mut`):** VK connect возвращает `isEnabled`/`isActive`, сброс stale `lastVerify*` в Vault, `safeReadJsonRecord` SSOT.
> - **✅ `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** дебренд `appointmentSlotMatcher`, `botDialogManager`, `intentClassifier`, `omnichannel/types`, `sbpPaymentEngine`, `npsSurveyEngine`, `calDavTypes`, `iCalGenerator`.
> - **✅ `6fc1b8c8f4` (`Batch80`, `15` ф., `+950/-117`, `8/8 mut`):** единый **`clinicInstantParsing.ts`** + PG18 `clinics.timezone` в `CallerLookupService`, `7` reminder-локалей дебрендированы + удалена тавтология `kk-KZ`/`uz-Latn-UZ`, `generateCareMemo` без `dente.ru` QR-фолбэка, `chatMessagingAutonomy.test.tsx:197` выровнен с UI. *Хвост:* `generateAppointmentWhatsAppMessage.ts:204` (`«успешно подтверждена»`).
> - **✅ `d8ff7d2d1b` (`Batch72`, `12` ф., `8/8 mut`):** честный VK-бейдж **«Сохранено (не проверено)»** до пробы подключения (`VkChannelPanel.tsx`), консолидация `7+2+2` header-клонов подтверждена в `909972f5da`.
> - **✅ `3fbf6cf172` (`Batch71`, `7` ф., `8/8 mut`):** `fetchRoleMatrixOverrides` бросает `503` на DB error (+WS `1011` в `speechLive.ts`), починены тесты `sberbank` и `helium221BypassBatch9`.
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** 5-шаговый трек `call_center_operator` в `roleOnboardingCatalog.ts`/`WelcomeSlideshowModal.tsx`, живой `orgScope.ts` + stale race `503`.
>
> **Предыдущий срез `2026-12-30` (`HEAD = de583b3e36` — `Batch60`, `Batch65`, `Batch69`, `Batch80 in-flight`):**
> - **✅ `de583b3e36` (`Batch60`, `14` ф., `+1008/-99`, `77/77 ×2` без `--test-force-exit`, `17/17 mut KILLED`, `PASSED WITH SKIPS: gitleaks(бинарь-не-найден-в-PATH) check:i18n(no-i18n-staged)`):** `clinicTimezone`/offset/leap-year и PG-микросекунды в `patientUpcomingAppointmentResolver.ts`; удалены фейковый SBP URL и `DENTE` копирайт в WA/chat/mobile (`whatsAppChatTemplates.tsx`, `whatsappTemplates.ts`, `useWhatsAppChatLogic.ts`, `useWhatsAppPatientDetails.ts`, `useMobileMessengerLogic.ts`, `usePatientWhatsappSend.ts`, `useResolvedClinicalSummaries.ts`); `.unref()` `BroadcastChannel`/таймеров и гард `mediaSessionEpoch` в телефонии (`callLineManagement.ts`, `callTransferAndDtmf.ts`, `telephonyAudioStreamManager.ts`, `telephonyCallSessionEngine.ts`, `telephonyStore.ts`); тест `batch60TelephonyUpcomingTzAndWhatsapp.test.ts` (`678L`). *В работе `Batch80`: `callerLookupService:376`, `patientLastVisitResolver`/`patientNextVisitResolver`/`messagingFormatters`, `6` локалей без `DENTE`, `patientCareInstructionsEngine` без `dente.ru`, `chatMessagingAutonomy:197`.*
> - **✅ `0ae91d9a5e` (`Batch65`, `7/7 mut`):** **`9 → 0`** `dente_whatsapp_bot_configs` `.limit(1)` → SSOT `whatsappBotConfigSelector.ts` (`updated_at DESC NULLS LAST, id ASC`), `422 MarketingConsentRequired` сохранён (`+201 service`). *Хвосты (`Batch77` + `DDL 0365`):* `botConfigs.ts:46-57`, `channelOverview.ts:35`, `connectionTestersRoutes.ts:196`, `UNIQUE (organization_id, provider)`.
> - **✅ `c50dfc4691` (`Batch69`, `9/9 mut`):** zod-only SSOT `packages/shared/src/security/roleRegistry.ts` (`16+2`), закрыт fallback `cockpitService.ts` и снят `"superadmin"` из `DICOM_ADMIN_ROLES`.
>
> **Срез `2026-12-29 22:18Z` (`HEAD = d7f513ded5` — `Batch24` + `Batch38` + `Batch10`):**
> - **✅ `f954b0633b` (`Batch24`, `141/141 ×2`, `12/12 mut`):** честный WA бренд, EGISZ `DRAFT-PREVIEW`, `OneC` test sync; **✅ `8c35109495` (`Batch38`):** `useMaxSettings.ts:106` (убран повтор `"MAX"`). **Открытые хвосты:** `apps/api/src/routes/max.ts:429` (повтор `"MAX"`), `apps/web/src/store/telephonyModules/telephonyMessagingEngine.ts:24,55,58` (`"клинике DENTE"`, `"DENTE"`, `"https://dente.ru/book"`).
>
> **Предыдущий срез `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `49657c08fe` + `743b2c0786` + `b1f49443f6` + `ca40026d48` + `ffc0a91cc7` + `2da1607bd0`):**
> - **✅ `b1f49443f6` + `ffc0a91cc7` + `2da1607bd0`:** `escapeHtml` в 8 bot/TG-сервисах, `PriceFaqPlugin` (intent/discount/Day1), живые цены PG18 804н в TG triage + `ORDER BY` в `pickExactServiceByCodes`, SSOT `resolveTelegramClinicLabel`, снос `DENTE:` в 8 TG-модулях, `MAX Мессенджер` (`channelOverview.ts`; `BotOnboardingWizard`/`BotTokenStep` = `0` прод-вызывающих!). **Открыто:** `FaqZeroTokenResolver.ts:375-391`, `PriceFaqPlugin` без `clinicServicePriceOverrides`, `TelegramVoiceIntakeService.ts` (`588L`/`627L`).
>
> **Предыдущий срез `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `7a1a1fe36b` + `bdc04628d0` + `59b53248f0` + `79999bd408`):**
> - **✅ `7a1a1fe36b`:** `dente:location → dente:map` (`specializedPatientCallbacks.ts`), очищены фейк-метрики `BotSourceExporter.ts` / `clinicalFaqPresets.ts`, унифицированы `2` TG-форматтера (`digestFormatters.pure.ts`).
> - **✅ `bdc04628d0` + `59b53248f0`:** вычищены фейковые TG-биографии/`DENTE`/`iTero`/`DENTE VIP` и обещания «пожизненной гарантии» в портале/пресетах/смете; динамический `2 года (клиника)`.
> - **✅ `79999bd408`:** SSOT `doctorSpecialtyLabels.ts`, `BookingConfirmationView.tsx` (`"Запись создана"`). **Открытые хвосты:** `specialtyBotScenarios.ts:301,321,463` (`Нурофен`/`Асепта`/`Скидка 15%`), рассинхрон срока гарантии клиники на импланты (`10 лет` vs `5 лет` vs `24 мес`).
>
> **Предыдущий срез `2026-12-27 (21:18)` (`HEAD = d6b246a825`):** ✅ **`c80306fcca`** (`BookingAntiSpamCard.tsx`: `xl:col-span-2` антиспам-селекты, `ACCEPT 9.6/10`); ✅ **`491f872110`** (`Booking R4`: нормализация `branch.phone` и `wa.me/`); ✅ **`2e066974ac`** (`mdlpOutboxDaemon.ts:184` `Authorization: token`). **Открытые `CRITIQUE.md`:** `D-11` (`tbankEacqAdapter.ts:461,575` `?? 0n`, частичный), `D-12` (`telegramDbSync.ts:96` void catch). *Также (отчёт `bd911261`):* в `VkApiClient.ts` бага нет (POST body контракт `69fc0f8a17`).
> *Ранее (`18:27`, `HEAD = 59459e2c1c`):* ✅ **`#822 tail` закрыт (`3540bff43b`, `8/8` мутантов)** — `messengerBridgeService.ts` принудительно вычисляет `resolveEffectiveOutboxScope`, блокирует маркетинг без `patientId` (`422 MarketingConsentRequired` + `MARKETING_ENQUEUE_BLOCKED`) и поддельный `transactional_reply`. ✅ **`MaxChannelPanel` запушен (`a8b4f4ddc1`, `flash R2 ACCEPT 9.6/9.7`)** — `staffRouting`, `"notifications"`, `"Ключ из кабинета MAX"`, `DenteButton px-0` на icon-only, **2FP `git rm MaxSettingsPanel.tsx` и `maxSettingsAutonomy.test.ts`**, чистка `check-copy-slop.mjs:45`. *Ранее (`9bb6dc645a`):* `#820` (`410 BudgetLinkExpired` + `isVerified=false` при `authMethod:"none"`), `#822` (`422 MarketingConsentRequired` на enqueue в `outbox`), `#824` (`409 LeadDuplicateError` на ручных лидах; *хвост:* `publicBookingMutations.ts:552` vs `marketingAndLoyaltyFirstPrinciples:199`).
> **Срез `2026-12-27` (`HEAD = 17636c9f4f`):** **`26/26` Vault fail-closed на ошибке расшифровки** (`messengerBridgeFactory`/`Service` `500 BRIDGE_SECRET_DECRYPT_FAILED` + multi-org isolation, `sberbankClient.ts` `500 SBERBANK_SECRET_DECRYPT_FAILED` + `finance.acquiring.fiscalization_owner`; `null` → совместимый env fallback пока сохранён); **`8/8` облачных ККТ fail-closed** (`0` `usn_income`/`no`/`none`/`clinic.local`); `0` `"Meta Cloud API"` / `"MAX by 1C"`. **2FP-досье `22d7c5b5` W5 (`a8b4f4ddc1` закрыл MAX!):** `IntegrationsSection.tsx:19,25` монтирует `WhatsappChannelPanel`/`MaxChannelPanel`; `MaxSettingsPanel.tsx` **2FP-удалён (`a8b4f4ddc1`)**; по `WhatsappSettingsPanel` до `git rm` остаётся проверить перенос `POST /api/whatsapp/{test-message,waba/test}`. **Встраивание на сайт клиник (`<iframe>`, `<script>`-загрузчик, `frame-ancestors`, свой домен `on_demand_tls` и QR-пакет):** см. [`WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md`](./WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md) (`BL-1..BL-5`).

> **Статус:** Канонический Инженерный Том №8 (`08H`, дополняет `08A..08G`)
> **Дата:** `2026-12-27` | **Область действия:** Волны **`W49` (РФ Платежи/АТС/Мессенджеры)**, **`W50` (Агрегаторы и Карты РФ/СНГ)**, **`W51` (Облачные ККТ, 1С EnterpriseData, ЭДО Диадок/СБИС, СНГ Кассы)**, **`W52` (Запад/MENA, CalDAV, HL7 FHIR R4, Open Platform `n8n`/`Make`/`Zapier`)**
> **Ключевой архитектурный принцип:** **0 «зоопарка кривых велосипедов»!** Любой сторонний сервис — от Т-Банка и МегаФона до Wazzup24, Яндекс Карт, Kaspi QR, Payme, СККО и Stripe — подключается строго через один из **6 универсальных контрактов-адаптеров** с единым `outboundCircuitBreaker`, `ssrfSafeFetch`, UUIDv7 `Idempotency-Key`, шифрованием секретов через `clinicSecretVaultService` (`DPAPI`/`KeyRing`), Zero-PHI логгером и обязательными 6Г-тестами на реальных фикстурах протокола.

---

## 0. Аудит Реального Покрытия в `HEAD` vs Целевая Матрица «Из Коробки»

| Домен интеграции | Уже в бою (`HEAD = c10203ed19`) | Добавить в `W49–W52` (Приоритет по деньгам клиник) |
|---|---|---|
| **1. Онлайн-эквайринг и оплаты** | Сбербанк Эквайринг, СБП QR (вебхуки + возвраты), выписки `1СClientBankExchange` | **P0 РФ:** Т-Банк (Тинькофф EACQ v2), ЮKassa API v3, Альфа-Банк, Точка; **P1 СНГ:** Kaspi QR / Kaspi Pay (РК), Payme / Click / Uzum (РУз), ЕРИП / Белкарт (РБ); **P2 Мир:** Stripe, Adyen, Tabby / Tamara (ОАЭ) |
| **2. Телефония / ВАТС** | Mango Office, Zadarma, UIS/CoMagic, Asterisk AMI | **P0 РФ:** МегаФон ВАТС, Билайн ОАТС, МТС Exolve, Sipuni, Ростелеком; **P2 Мир:** Twilio Voice |
| **3. Мессенджеры и рассылки** | Telegram, WhatsApp (базовый), VK, **MAX**, SMS, Email, WebPush | **P0 РФ (как реально подключают WA):** **Wazzup24 API v3**, **Green-API**, **Pact**, **Radist.Online**, SMSC / SMS.ru; **P2 Мир:** Twilio WhatsApp Business, Postmark / SendGrid |
| **4. Агрегаторы и Геосервисы** | ПроДокторов + МедФлекс (слоты + HMAC + бронь), Flexbe | **P0 РФ:** **Яндекс Карты / Яндекс Медицина (YML + Booking API)**, **2ГИС**, **СберЗдоровье (DocDoc)**, **НаПоправку**; **P1 СНГ:** iDoctor.kz (РК), 103.by (РБ) |
| **5. ККТ, 1С, ЭДО и Мед-обмен** | Атол (ДТО10/TCP/Онлайн v5), Штрих-М, Эвотор, kkmserver, ФФД 1.2 TLV, ЕГИСЗ, МДЛП, 1С CommerceML, DaData | **P1 РФ:** CloudKassir, Комтет Касса, МодульКасса, LifePay; **1С:Бухгалтерия 3.0 EnterpriseData XML**; **ЭДО Контур.Диадок / СБИС** (УПД с ЗТЛ/поставщиками); **P1 СНГ:** WebKassa API v2 (РК), Soliq/Multikassa (РУз), СККО/iKassa (РБ); **P2 Мир:** Google/Apple CalDAV, HL7 FHIR R4, ZATCA/TSE |
| **6. Универсальная шина (500+ CRM/Аналитик)** | Базовый `openPlatform/webhooksService.ts` | **P0/P1:** Подписанные вебхуки (`HMAC-SHA256` + retry + DLQ), публичный `@dente/sdk`, **готовые ноды `n8n` / `Make` / `Zapier`**, коробочные рецепты для **amoCRM, Битрикс24, Roistat, Calltouch, Google Sheets** |

---

## РАЗДЕЛ 1 (ВОЛНА `W49A`). ШИНА ЭКВАЙРИНГА И ОНЛАЙН-ОПЛАТ (`AcquiringProviderAdapter`)

### 1.1. Единый Интерфейс Адаптера (`apps/api/src/services/acquiring/acquiringProviderAdapter.ts`)
Каждый платёжный шлюз реализует строго единый контракт, подключаемый в `PaymentFiscalSaga` (никогда не держа открытую PG TX во время HTTP-вызова к банку!):
- `createPaymentLink(input: { organizationId, invoiceId, idempotencyKeyUuidV7, amountKopecks: bigint, currency: CurrencyCode, customerContact, receiptItems: MixedVatAllocatedLineBigInt[], returnUrl, metadata }): Promise<{ providerPaymentId, confirmationUrl, qrPayload?, expiresAtIso }>`
- `checkPaymentStatus(providerPaymentId): Promise<{ status: "pending" | "waiting_for_capture" | "succeeded" | "canceled", paidKopecks: bigint, paidAtIso?, rrn?, authCode? }>`
- `refundPayment(input: { providerPaymentId, idempotencyKeyUuidV7, refundKopecks: bigint, refundItems: MixedVatAllocatedLineBigInt[], reason }): Promise<{ providerRefundId, status }>`
- `verifyAndParseWebhook(rawBodyBuffer, headers, vaultSecret): VerifiedAcquiringWebhookEvent` — **обязательная проверка криптоподписи (HMAC/SHA-256 Token) + allowlist IP провайдера**, `401` при любом несоответствии, затем короткая PG TX с `SELECT ... FROM payment_execution_sagas WHERE provider_payment_id = $1 FOR UPDATE` для 100% идемпотентности!

### 1.2. Точные Спецификации Провайдеров РФ (Проверено на 2025–2026 гг.)
1. **Т-Банк (Тинькофф EACQ API v2 — `https://securepay.tinkoff.ru/v2/`):**
   - **Методы:** `POST /v2/Init`, `POST /v2/GetState`, `POST /v2/Cancel` (частичный/полный возврат), `POST /v2/GetQr` (СБП через Т-Банк).
   - **Подпись `Token`:** строго SHA-256 от конкатенации значений всех корневых скалярных полей запроса + `Password` терминала, отсортированных по ключу в алфавитном порядке (вложенные объекты `Receipt`, `DATA` в расчёт `Token` НЕ включаются!). Та же проверка на каждом входящем webhook-уведомлении (`Status: CONFIRMED | REFUNDED | PARTIAL_REFUNDED | REJECTED`).
   - **Чек ФФД 1.2 (`Receipt.FfdVersion = "1.2"`):** суммы передаются целыми копейками (`Amount: Number(kopecks)` после проверки `<= MAX_SAFE_INTEGER` из `hamiltonAllocator.ts`, с железным инвариантом `SUM(Items.Amount) === Amount`!).
   - **Ставки НДС 2025–2026 (176-ФЗ):** `none` (медуслуги ст. 149 НК), `vat0`, **`vat5`** (УСН 5%), **`vat7`** (УСН 7%), **`vat105`** (расчётная 5/105 для авансов!), **`vat107`** (расчётная 7/107 для авансов!), `vat10`, `vat20` / `vat22`.
   - **Анти-грабли:** если клиника бьёт чек через **свою локальную ККТ Атол**, в Т-Банк объект `Receipt` НЕ передаётся (иначе пробьются 2 одинаковых чека в ФНС — двойной оборот!). В настройках клиники явный переключатель `fiscalizationOwner: "local_kkt" | "acquirer_cloud_kkt"` с жёсткой защитой от двойного чека.
2. **ЮKassa API v3 (`https://api.yookassa.ru/v3/`):**
   - **Авторизация:** HTTP Basic (`shopId:secretKey`) из `clinicSecretVaultService`, **обязательный заголовок `Idempotence-Key: <UUIDv7>`** на каждом `POST /v3/payments` и `POST /v3/refunds`!
   - **Формат сумм:** строгая десятичная строка с точкой (`formatKopecksDecimalString(amountKopecks)` → `"1050.00"`), `quantity` — строка с 3 знаками (`"1.000"`). **0 `Number / 100`!**
   - **Актуальные `vat_code` (2025–2026):** `1` = Без НДС (ст. 149), `2` = 0%, `3` = 10%, `4` = 20%/22%, `5` = 10/110, `6` = 20/120, **`7` = 5% УСН**, **`8` = 7% УСН**, **`9` = 5/105 аванс**, **`10` = 7/107 аванс**.
   - **Вебхуки:** проверка принадлежности IP официальным подсетям ЮKassa + обязательный обратный запрос `GET /v3/payments/{id}` перед зачислением в леджер (защита от подмены тела вебхука!).
3. **Альфа-Банк (`pay.alfabank.ru/payment/rest/`) и Точка Банк (`enter.tochka.com/uapi/acquiring/v1.0/`):**
   - Поддержка оплаты по ссылке (отправка пациенту в Telegram/MAX/WhatsApp/SMS за 2 клика из карточки счёта или плана лечения!), СБП QR и автоматического забора суточной выписки эквайринга для сверки с кассовой сменой (`acquiring-reconcile`, комиссия банка vs сумма на расчётный счёт).
4. **СНГ и Мир (`Kaspi`, `Payme`, `Click`, `Uzum`, `ЕРИП`, `Stripe`, `Tabby/Tamara`):**
   - **Kaspi Pay / Kaspi QR (`KZ`):** генерация QR-счёта на терминале/экране администратора, polling/webhook статуса `Processed`, привязка к `WebKassa API v2`.
   - **Payme / Click / Uzum (`UZ`):** JSON-RPC / REST callback-и (`CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CancelTransaction`), передача 17-значного `ИКПУ (MXIK)` и `package_code` в блок `detail.items` для автоматической фискализации `soliq.uz`!
   - **Stripe (`EU`/`US`/`AE`):** `PaymentIntent` + `Stripe-Signature` webhook verification + `Idempotency-Key`; **Tabby / Tamara (`AE`/`SA`)**: BNPL-рассрочка на 4 платежа прямо из сметы имплантации/элайнеров!

---

## РАЗДЕЛ 2 (ВОЛНА `W49B`). ШИНА ОБЛАЧНЫХ АТС И ТЕЛЕФОНИИ (`TelephonyProviderAdapter`)

## 2.1. Почему клиники бросают CRM из-за телефонии — ЧЕСТНАЯ РЕАЛЬНОСТЬ МАЛЫХ КЛИНИК (`Zero-ATS First`, `2026-12-26`)
> **Разворот реальности от владельца (`2026-12-26`):** *"Какой АТС? У клиник просто админ с мобилой в лучшем случае; агент на ПК многое сможет сделать!"*
> **80% клиник на 1–3 кресла не имеют ни Mango Office, ни UIS, ни Asterisk AMI, ни WebRTC SIP-софтфона.** У них на стойке Windows-ПК и **обычный смартфон администратора (Android/iPhone с SIM)** + WhatsApp/Telegram/MAX + 2ГИС/Яндекс Карты.

**Жёсткий приоритет реализации (вместо энтерпрайз-косплея WebRTC SIP.js):**
1. **Уровень 1 — `Zero-ATS Day 1` (0 ₽, 10 секунд, работает без АТС и без APK):**
   - Кнопка звонка `tel:+7...` (на ПК автоматически уходит в встроенный Windows **«Связь с телефоном» / Phone Link** по Bluetooth через SIM админа или в локальный софтфон!).
   - **QR-код набора на экране ПК** (`tel:+7...`) для клиник без Bluetooth: навести камеру мобильного → звонок пошёл.
   - Прямые кнопки мессенджеров (**WhatsApp** `whatsapp://` / `wa.me`, **Telegram** `t.me`, **MAX**, **SMS**) с шаблоном без диагнозов («Напоминаем о приёме завтра в 14:00...»).
2. **Уровень 2 — `DENTE Android Companion` (настоящий мост смартфона клиники в `android/app/src/main/java/ru/dente/crm/`):**
   - Opt-in права на служебном Android-смартфоне клиники (`READ_PHONE_STATE` / `READ_CALL_LOG` или `NotificationListenerService` для пропущенных/WhatsApp) → `POST /api/telephony/mobile-companion/event` (`clinicToken` + токен привязанного устройства) → мгновенная **карточка звонящего на ПК администратора** + **задача перезвона** в `clinical_ops_tasks` (без покупки АТС!).
   - Обратный клик-набор **ПК → Android** (`ACTION_DIAL` через WebSocket/Push) и голосовая заметка сразу после звонка через `useUnifiedDictation` + слот `#8` (`callDecisionsClassifier`).
3. **Уровень 3 — Сильный ПК-агент (`dente-hw-agent` + `desktop_native` Copilot):**
   - Один аудит Windows-ПК клиники находит не только базы (`IDENT` MS SQL, `Infodent` `.fdb`, `1C ibases.v8i`, `StomX`, Excel/CSV на Desktop/Downloads) и папки КТ/визиографов (`EzDent`, `Romexis`, `Sidexis`, `Carestream`), но и **связь/инфраструктуру**: `Windows Phone Link`, обработчик `tel:`, `WhatsApp Desktop`, `Telegram Desktop`, `MicroSIP`/`Zoiper`/`3CX`, ККТ (`ATOL`/`Shtrih-M`), `CryptoPro`.
   - С 1 подтверждения автоматически настраивает Watch Folder, канал набора `tel:` и мастер импорта.
4. **Уровень 4 — Облачные ВАТС (СТРОГО опционально для клиник от 4+ кресел и переезда из `IDENT`/`Infodent`):**
   - Уже укреплённые в `RT-4` (`e2943a631a`) адаптеры (`Mango`/`UIS`/`Zadarma`/`МегаФон`/`Билайн`/`МТС Exolve`/`Sipuni`/`Ростелеком`/`Asterisk`) **НЕ удаляем**, но в UI `TelephonyAndDadataPanel.tsx` прячем в свёрнутый `<details>` «Подключить виртуальную АТС (для клиник от 4+ кресел)» (`0px` шума для `solo_doctor` и малых клиник!).

### 2.1b. Честная матрица коннекторов в коде (`RT-4` аудит, `2026-12-26`, `HEAD = e2943a631a`)
| Коннектор / домен | Реальный статус | Критичный пробел / действие |
|---|---|---|
| **WebRTC SIP-софтфон в браузере** | **Отсутствует** (`TelephonyAudioStreamManager` — скелет локального анализатора; `0` SIP.js/JsSIP/`createOffer`/`setRemoteDescription`) | **НЕ строить сейчас!** Приоритет — `Zero-ATS` (мобильный + `tel:` + Phone Link + QR + Android Companion) |
| **5 ВАТС РФ (`megafon`, `beeline`, `mts_exolve`, `sipuni`, `rostelecom`)** | Бэкенд-адаптеры есть (`RT-4` закрыл CRLF/512 KiB/BOLA) | `0` UI-полей ввода токенов (в `TelephonyAndDadataPanel.tsx:184` лишь 1 общий `api_key`); `selectedVpbx` ошибочно в `localStorage`; `ssrfEgressGuard` слабее SSOT `assertSafeOutboundWebhookUrl` |
| **Mango / UIS / Zadarma / Asterisk AMI** | Работают webhook → WS-попап → click-to-call → запись (`Range 206`) + STT | Env-only без отдельных UI-полей; `302` на `recordingUrl` отдаёт `502` |
| **ПроДокторов / МедФлекс** | Живой E2E (`RT-4`: raw-body HMAC `WeakMap`, `1 MiB 413`) | `medflex/settings` маскирование секретов (API+Web) сделано в R1 `ZeroAtsMobile-PcComms` (`86db3eb6`, ждёт R2 ACCEPT); отдельно висит `403 /api/settings/v2/test-connection/dadata` в демо |
| **Яндекс Карты, 2ГИС, СберЗдоровье, НаПоправку, iDoctor.kz, 103.by** | Бэкенд + UI-карточка есть (`RT-4` + `dca61c2593`: `allowTestLoopback` → DI-only) | В `AggregatorsIntegrationCard.tsx` нет полей токена/секрета/`webhookUrl`; фейковый `verify-${Date.now()}` снят в `86db3eb6` R1 (ждёт R2 ACCEPT) |
| **Diagnocat, Flexbe, SMSC.ru, Kaspi, Payme, Click, Stripe** | API-адаптеры есть | `0` UI-полей ввода настроек |
| **Wazzup24, Radist, Pact, Green-API** | Живые мосты E2E | Проверить `allowTestLoopback` (`wazzup24Adapter` в хвостах `RT-4`) |
| **Т-Банк, ЮKassa, Альфа, Точка, CalDAV, ДМС** | Живой E2E (`RT-7` закрыл двойной чек `acquirer_cloud_kkt` + `resolveAcquiringFiscalTaxationInTx`; `dca61c2593` закрыл `cloudFiscalProviders` SSRF) | `dmsClaimsRegistryHelpers.ts:255-315` (фантомы привязаны к `registrySchemas.ts:17,33-44` `min(1)`), `claimApprovalHandlers.ts` (`INSURANCE_WRITE_AUTH={}`), `acquiringGatewayService.ts:1717` (`webhook_refund:${refundKop}` без `providerRefundId`) |

### 2.1c. Исторический контекст для крупных клиник (4+ кресел)
В крупных многокресельных стоматологиях РФ часто стоит корпоративная ВАТС (**МегаФон ВАТС**, **Билайн ОАТС**, **МТС Exolve**, **Sipuni**, **Ростелеком**). Для них адаптеры второго эшелона ниже сохраняются в свёрнутом разделе настроек.

### 2.2. Контракт Адаптеров Второго Эшелона (`apps/api/src/services/telephony/providers/`)
Каждый новый провайдер реализует `ITelephonyProviderAdapter` и подключается в существующий `telephonyGatewayService.ts` + `callerLookupService.ts` + `missedCallRescueEngine.ts`:
1. **МегаФон ВАТС (`megafonVpbxAdapter.ts`):**
   - Входящий webhook (`cmd=event` — `INCOMING`, `ACCEPTED`, `COMPLETED`, `CANCELLED`; `cmd=history` с ссылкой на `.mp3` запись; `cmd=contact` для отдачи имени пациента прямо на SIP-телефон администратора!).
   - Проверка `crm_token` в timing-safe сравнении (`crypto.timingSafeEqual`).
   - Исходящий click-to-call (`cmd=makeCall`) по клику на телефон в карточке пациента.
2. **Билайн ОАТС (`beelineVpbxAdapter.ts`):**
   - `X-MPBX-API-AUTH-TOKEN` из Vault, подписка `POST /apis/portal/subscription` (Xsi-Events XML/JSON), загрузка записей `GET /apis/portal/v2/records/{id}/download` строго через наш `streamingRecordingDownloader.ts` (потоковая выгрузка с лимитом размера, 0 `Buffer.concat` OOM на 4 ГБ ПК!).
3. **МТС Exolve (`mtsExolveAdapter.ts`), Sipuni (`sipuniAdapter.ts`), Ростелеком ВАТС (`rostelecomVpbxAdapter.ts`) и Twilio (`twilioVoiceAdapter.ts` для мира):**
   - Единый нормализатор номеров `E.164` (`+7...`, `+77...` KZ, `+998...` UZ, `+375...` BY, `+971...` AE) + `Pre-STT Spam Guard` (`< 8с` или явный робот не сжигают бюджет транскрипции!).
   - Все звонки длиннее 20с (при включённой функции в `Settings` и согласии) прогоняются через локальный **`GigaAM-v3`** / облачный STT и 5-точечный чеклист качества администратора (поприветствовал → выявил боль → назвал вилку/преимущества → предложил 2 слота → записал!).

---

## РАЗДЕЛ 3 (ВОЛНА `W49C`). ШИНА МЕССЕНДЖЕРОВ И WHATSAPP-МОСТОВ РФ (`MessengerBridgeAdapter`)

### 3.1. Главная реальность РФ 2025–2026: WhatsApp через мосты + MAX + Telegram + `41-ФЗ`
В РФ клиника практически не может напрямую оплатить Meta WhatsApp Business API зарубежной картой — **90% клиник подключают WhatsApp и Telegram через Wazzup24, Green-API, Pact или Radist.Online**, плюс растёт доля нового российского мессенджера **MAX** (у нас `maxTransport.ts` уже есть!) и **VK**.

### 3.2. Конкретные Коннекторы и Защита от Банов (`apps/api/src/services/communications/bridges/`)
1. **Wazzup24 API v3 (`wazzup24Adapter.ts`):**
   - Базовый URL `https://api.wazzup24.com/v3/`, авторизация `Authorization: Bearer {apiKey}` (из `clinicSecretVaultService`).
   - Автонастройка вебхуков `PATCH /v3/webhooks` (`messagesAndStatuses: true`), быстрый ответ `200 OK` за `< 150ms` (постановка в очередь/транзакцию без тяжелой обработки в теле ответа; таймаут Wazzup = 30с!).
   - Отправка `POST /v3/message` с обязательным **`crmMessageId`** (наш UUIDv7) — если при ретрае Wazzup вернул `400 repeatedCrmMessageId`, адаптер трактует это как **идемпотентный успех** (0 двойных сообщений пациенту!).
   - Поддержка типов `whatsapp`, `telegram`, `viber`, статусов `sent / delivered / read / failed` и WABA-шаблонов.
2. **Green-API (`greenApiAdapter.ts`), Pact (`pactAdapter.ts`) и Radist.Online (`radistAdapter.ts`):**
   - Единый интерфейс `IMessengerBridgeAdapter` (`sendText`, `sendMedia`, `parseInboundWebhook`, `mapDeliveryStatus`).
   - **Анти-Бан Щит для серых WhatsApp-каналов:** при отправке кампаний (напоминания на профгигиену) автоматический token-bucket троттлинг (не чаще 1 сообщения в 12–25 сек со случайным jitter, запрет ночных отправок через `isQuietHoursInClinicTz` из `clinicTime.ts`!).
3. **Юридический замок `41-ФЗ` + `152-ФЗ` + `clinicalSecrecyPatterns` и автоматический фоллбэк без VPN (`171560`):**
   - Перед КАЖДОЙ отправкой во внешний мессенджер `RevenueDispatchGate` проверяет: (а) флаг отдельного согласия пациента на мессенджеры, (б) фильтр врачебной тайны (`0` названий диагнозов, МКБ-10, снимков зубов, слов «пульпит/киста/ВИЧ/гепатит» в тексте напоминания — только «Напоминаем о визите завтра в 14:00 к врачу Соколовой А.В.»!), (в) клиника в режиме `rfMessengersOnly = true` автоматически маршрутизирует трафик строго в **WebPush (0 ₽) → MAX → VK → SMS**.
   - **Факт в коде и фикс каскада (`171560`):** Сейчас в `apps/api/src/services/communications/dispatch/dispatcherCore.ts:469-550` уже реализован каскадный откат по `settings.channelFallback`, а в `channelRouter.ts:71-73` поддержаны `max` и `vk`, **однако** (1) `DEFAULT_COMMUNICATION_SETTINGS.channelFallback` в `apps/api/src/services/communications/dispatch/types.ts:63` равен `["telegram", "whatsapp", "sms", "email"]` (без `max` и `vk` по умолчанию!), (2) прямой мост `sendViaMessengerBridgeService` (`apps/api/src/services/communications/bridges/messengerBridgeService.ts:232-334`) при отказе/таймауте WA/TG возвращает `ok: false` вместо постановки/переключения на `MAX → VK → SMS`. **Доделать:** поменять дефолтный порядок `channelFallback` на `["max", "vk", "telegram", "whatsapp", "sms", "email"]` (либо с авто-понижением `whatsapp`/`telegram` при деградации без VPN / в `rfMessengersOnly`), добавить опцию автоматической эскалации из `sendViaMessengerBridgeService` в `communication_outbox` с маршрутизацией в `MAX → VK → SMS` (и убрать устаревший комментарий в `channelRouter.ts:8-9`).
4. **SMS-шлюзы РФ и Мира:** прямые коннекторы **SMSC.ru**, **SMS.ru**, **МТС Маркетолог** и **Twilio** (fallback, если пациент не прочитал Push/MAX/VK/Telegram за 2 часа до визита).
5. **Честный health-probe шлюза РЭМД/ЕГИСЗ без VPN-костылей (`pm 894`) и пред-чек ДМС (`endo 162621`, `177818`):**
   - **ЕГИСЗ / N3.Health ViPNet (`n3HealthRoutes.ts:43-67`, `egiszAuthService.ts:308-344`):** `resolveEgiszIntegrationStatus()` сейчас проверяет только непустоту env-переменных (`componentStatus(config.baseUrl, ...)`), а не реальную достижимость ViPNet Coordinator / N3.Health (`capabilities.ukepSigning: false`). Добавить `defineStreamRoute` эндпоинт `POST /api/egisz/n3health/probe` (вне открытой TX БД, таймаут `<= 3s` через `AbortController`): фактический TLS/HTTP-пинг `emkServiceUrl` / `nsiFhirUrl` / локального DSS, диагностика обрыва ViPNet-туннеля человеческим языком в `EgiszMonitor.tsx` (без скрытия ошибок и без фейкового `CONNECTED` при недоступном шлюзе).
   - **ДМС-адаптер пред-чека в визите (`useVisitBillingDms.ts`, `dmsCoverageCheckService.ts`, `vkkAndDmsPreflightService.ts`):** до выставления реестра/счёта проверять: (а) `ИРОПЗ > 0.4` для терапевтических пломб → обязательная отметка ВКК и предложение направления к ортопеду; (б) расчёт себестоимости/маржи позиции ДМС против прайса страховой (`DMS_UNPROFITABLE_SERVICE` для нерентабельных чисток и процедур с маржой `<= 0`) с явным предупреждением врачу и куратору.
   - *(НДФЛ КНД `1151156`: пакетная выгрузка/корректуры/ZIP/TKS в `taxCertificateEngine.ts`, `taxXml.ts`, `l4l6MedLegalRoutes.ts` уже реализована в коде — требуется лишь финальный UI/E2E-прогон).*

---

## РАЗДЕЛ 4 (ВОЛНА `W50`). ШИНА АГРЕГАТОРОВ, КАРТ И ТРАФИКА ПАЦИЕНТОВ (`AggregatorBookingAdapter`)

### 4.1. Почему агрегаторы и карты — это «кислород» для новой клиники
ПроДокторов, Яндекс Карты, 2ГИС, СберЗдоровье и НаПоправку приносят частным стоматологиям **от 40% до 70% первичных пациентов**. Если клиника тратит 200 000 ₽/мес на продвижение в Яндекс Картах, а пациент не может нажать «Записаться на 16:30» прямо в карточке карты — клиника теряет половину денег.

### 4.2. Пять Обязательных Коннекторов (`apps/api/src/routes/integrations/aggregators/`)
Все агрегаторы работают через единый доменный движок `AggregatorSlotCoordinator`:
- **Нулевые двойные записи:** бронирование слота всегда идёт через PG18 транзакцию с `SELECT ... FROM doctor_shifts ... FOR UPDATE SKIP LOCKED` + `EXCLUDE USING gist` по `(doctor_id, tstzrange(starts_at, ends_at))`.
- **Zero-PHI в публичных фидах:** наружу отдаются ТОЛЬКО `clinicId`, `doctorId`, `doctorName`, `specialty`, `servicePriceKopecks` и свободные окна времени (`ISO-8601` в `clinicTimezone`) — **ни одного имени/телефона занятых пациентов!**
- **Автоматический UTM и ROI:** каждый визит из агрегатора получает `acquisitionChannel` (`yandex_maps` / `2gis` / `prodoctorov` / `sberhealth` / `napopravku` / `idoctor_kz`), чтобы владелец в отчёте видел: *«Яндекс Карты принесли 28 первичных → 19 остались на лечение → 840 000 ₽ выручки»*.

Конкретные протоколы:
1. **Яндекс Карты & «Яндекс Медицина» (`yandexMapsBookingAdapter.ts`):**
   - **Два контура (актуально на 2025–2026 гг.):**
     - *Контур A (Яндекс Медицина / Поиск):* генерация кэшируемого **YML-фида** (`/api/public/feeds/:orgSlug/yandex-medicine.yml`) с врачами, стажем, ценами на первичную консультацию, отзывами и deep-link на свободные слоты.
     - *Контур B (Maps Booking Partners API):* синхронизация свободных слотов по врачам/филиалам + **обязательная передача фактов нажатия «Записаться»** (требование Яндекса с апреля 2025 г.!) + учёт флага возмездного договора с Яндекс Бизнесом (с февраля 2026 г.).
2. **2ГИС Онлайн-Запись (`twoGisBookingAdapter.ts`):** webhook-интеграция виджета записи прямо из карточки филиала в 2ГИС в наше расписание с автоподтверждением.
3. **СберЗдоровье / DocDoc (`sberHealthAdapter.ts`) & НаПоправку (`naPopravkuAdapter.ts`):** двусторонняя синхронизация слотов + создание записи + обновление статуса визита (`visited` / `canceled` / `no_show` — критично, чтобы клиника НЕ платила комиссию агрегатору за неявившегося пациента!).
4. **СНГ Агрегаторы:** `iDoctor.kz` (Казахстан) и `103.by` (Беларусь) поверх того же `AggregatorSlotCoordinator`.

---

## РАЗДЕЛ 5 (ВОЛНЫ `W51–W52`). ОБЛАЧНЫЕ ККТ, 1С ENTERPRISEDATA, ЭДО ДИАДОК/СБИС, КАЛЕНДАРИ И OPEN PLATFORM `n8n`

### 5.1. Волна `W51` — Фискалка 2-го Эшелона, Бухгалтерия 1С и ЭДО (РФ + СНГ)
1. **Облачные ККТ РФ (в дополнение к Атол Онлайн v5 и Эвотор в `cloudFiscalProviders.ts`):**
   - **CloudKassir** (`api.cloudpayments.ru/kkt/receipt`, Basic Auth + `X-Request-ID`), **Комтет Касса** (`kassa.komtet.ru`, HMAC-MD5 подпись, `vat: 5 / 7 / 105 / 107 / no`), **МодульКасса** (`service.modulpos.ru`), **LifePay**. Все берут уже разбитые позиции из SSOT `hamiltonAllocator.ts`!
2. **1С:Бухгалтерия 3.0 (`EnterpriseData XML 1.15+`) (`enterpriseData1cExporter.ts`):**
   - Выгрузка по периоду: сводные отчёты о розничных продажах (разбивка Нал / Эквайринг / СБП / Авансы / ДМС), начисленная зарплата врачей и ассистентов (для ведомости в 1С:ЗУП / Бухгалтерии), приходные накладные от поставщиков расходников и акты выполненных работ ЗТЛ. **0 ручного перебивания бухгалтером в конце месяца!**
3. **ЭДО Контур.Диадок и СБИС (`edoDocumentsAdapter.ts`):**
   - Автоматический приём и отправка формализованных УПД 5.03 (Приказ ФНС № ЕД-7-26/970@): (а) приём накладных от поставщиков имплантатов/анестетиков сразу на склад FEFO + автоподхват кодов GS1/МДЛП; (б) отправка/подписание актов с внешними зуботехническими лабораториями (`DENTE Lab OS`) и страховыми компаниями ДМС!
4. **СНГ-кассы (`W51B`):** полноценные боевые клиенты **`WebKassa API v2` (`KZ`)**, **`Soliq / Multikassa` (`UZ`, с 17-зн. ИКПУ и 14-зн. ПИНФЛ)** и **`СККО / iKassa` (`BY`, с учётом Пост. № 924/16 и отсрочки `<200 м²` до 01.03.2029)**.

### 5.2. Волна `W52` — Мир, Календари и Универсальная Шина `Open Platform + n8n / Make / Zapier`
1. **Двусторонний Google Calendar & Apple iCloud CalDAV (`calendarSyncService.ts`):**
   - Огромный «вау-фактор» для соло-врачей и главных врачей: записи клиники появляются в нативном календаре iPhone/Android (в **Zero-PHI режиме** по умолчанию: `«Приём · Кресло 1 · Терапия (60 мин)»` без ФИО и телефона в облаке Google/Apple!), а личная блокировка времени в календаре врача автоматически закрывает слот в расписании DENTE.
2. **Универсальная Шина Событий (`Open Platform Webhooks v1` + готовый пакет `n8n-nodes-dente`):**
   - Вместо того чтобы писать отдельные костыли под **amoCRM, Битрикс24, Roistat, Calltouch, Slack, Notion, Google Sheets, HubSpot, Pipedrive**, даём 18 типизированных подписанных событий (`patient.created`, `appointment.created/rescheduled/completed/no_show`, `plan.created/approved`, `payment.succeeded/refunded`, `call.missed`, `lab_order.ready`, `review.negative_intercepted`) с `HMAC-SHA256`, `X-Dente-Delivery-Id` (UUIDv7), экспоненциальным retry + Dead Letter Queue UI и **готовыми JSON-шаблонами для `n8n` / `Make`** (подключение amoCRM или Битрикс24 за 15 минут!).
3. **Международный Мед-Обмен (`HL7 FHIR R4`):** экспорт/импорт `Patient`, `Encounter`, `DiagnosticReport`, `DocumentReference` для зарубежных клиник (`EU`/`UAE`/`US`) и страховых шлюзов.

---

## 🚨 ГДЕ НЕЛЬЗЯ КОСЯЧИТЬ ПРИ РЕАЛИЗАЦИИ ИНТЕГРАЦИЙ (ЧЕКЛИСТ ДЛЯ НЕОНОВ И ГИДРОГЕНОВ)
1. **НИКОГДА не держи транзакцию PostgreSQL открытой во время HTTP-вызова к банку, АТС, Wazzup, Яндексу или 1С!** Строго паттерн: `Короткая Write TX (status='pending') -> Внешний HTTP с AbortController (timeout <= 10s) -> Короткая Write TX (status='succeeded'|'failed')`!
2. **НИКОГДА не верь входящему webhook без криптоподписи (HMAC/SHA-256 Token) + проверки `Idempotency`!** Повторный вебхук от банка/Wazzup/Яндекса — норма, а не ошибка; он обязан вернуть `200 OK` без создания дубля платежа или дубля записи.
3. **НИКОГДА не печатай 2 чека на 1 онлайн-оплату!** При подключении Т-Банка / ЮKassa жёстко проверяй `fiscalizationOwner` — либо чек бьёт шлюз (передаём `Receipt`), либо наша ККТ (НЕ передаём `Receipt` в шлюз).
4. **НИКОГДА не храни чужие API-ключи в открытом виде в БД/логах/фронте!** Строго `clinicSecretVaultService` (шифрование `KeyRing` / Windows DPAPI), на фронт отдаётся только маска `••••9f2a` + кнопка «Проверить подключение».
5. **НИКОГДА не отправляй диагнозы/снимки/ФИО в публичные фиды (Яндекс/2ГИС/ПроДокторов), Google Calendar по умолчанию и незащищённые SMS/мессенджеры!**

---

## РАЗДЕЛ 6. ТОЧНЫЕ SQL-КОНТРАКТЫ (`FORCE RLS`), TYPESCRIPT-ИНТЕРФЕЙСЫ ШИН И ЕДИНЫЙ UI «ПОДКЛЮЧЕНИЯ КЛИНИКИ»

### 6.1. Единая Схема Хранения Интеграций (`FORCE RLS`, без секретов в открытом тексте!)
Чтобы каждый новый провайдер (Т-Банк, ЮKassa, МегаФон, Wazzup24, Яндекс Карты, Kaspi, Payme) НЕ плодил по 4 новых таблицы-клона, в `apps/api/src/db/schema/integrationsHub.ts` используется единая нормализованная тройка таблиц:
1. **`integration_connections`** (`id uuid PRIMARY KEY DEFAULT uuidv7()`, `organization_id uuid NOT NULL`, `branch_id uuid NULL`, `domain text NOT NULL` [`acquiring | telephony | messenger | aggregator | fiscal | backoffice | calendar`], `provider_code text NOT NULL` [`tbank | yookassa | alfa | tochka | kaspi | payme | click | stripe | megafon | beeline | mts_exolve | sipuni | wazzup24 | green_api | pact | yandex_maps | two_gis | sberhealth | napopravku | cloudkassir | komtet | diadoc | sbis | google_caldav`], `status text NOT NULL` [`draft | active | degraded | disabled`], `public_config jsonb NOT NULL DEFAULT '{}'` — только несекретные параметры: `terminalKey`, `shopId`, `fiscalizationOwner`, `rfMessengersOnly`, `zeroPhiCalendar`, `secret_vault_ref uuid NOT NULL` — ссылка на шифрованный конверт в `clinic_secret_vault`, `last_health_check_at timestamptz`, `last_error_code text`, `created_at timestamptz`, `updated_at timestamptz`).
2. **`acquiring_payment_links`** (`id uuid PRIMARY KEY DEFAULT uuidv7()`, `organization_id uuid NOT NULL`, `invoice_id uuid NOT NULL REFERENCES patient_invoices(id) ON DELETE RESTRICT`, `provider_code text NOT NULL`, `provider_payment_id text NOT NULL`, `idempotency_key text NOT NULL`, `amount_kopecks bigint NOT NULL CHECK (amount_kopecks > 0)`, `currency_code text NOT NULL DEFAULT 'RUB'`, `fiscalization_owner text NOT NULL` [`local_kkt | acquirer_cloud_kkt`], `status text NOT NULL`, `rrn text`, `confirmation_url text`, `paid_at timestamptz`, `UNIQUE (organization_id, idempotency_key)`, `UNIQUE (organization_id, provider_code, provider_payment_id)`).
3. **`aggregator_booking_events`** (`id uuid PRIMARY KEY DEFAULT uuidv7()`, `organization_id uuid NOT NULL`, `aggregator_code text NOT NULL`, `external_booking_id text NOT NULL`, `appointment_id uuid REFERENCES appointments(id) ON DELETE RESTRICT`, `event_type text NOT NULL` [`slot_clicked | booked | confirmed | visited | canceled | no_show`], `utm_source text`, `commission_expected_kopecks bigint NOT NULL DEFAULT 0`, `synced_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE (organization_id, aggregator_code, external_booking_id, event_type)`).

### 6.2. Канонические TypeScript-Контракты Реестра Адаптеров (Ноль `any`!)
```ts
export interface IntegrationHealthProbeResult {
	readonly ok: boolean;
	readonly latencyMs: number;
	readonly humanMessageRu: string; // Спокойный человеческий текст для UI ("Связь с Т-Банком работает", 0 стектрейсов!)
	readonly errorCode?: string | undefined;
}

export interface AcquiringCreateOrderInput {
	readonly organizationId: string;
	readonly invoiceId: string;
	readonly idempotencyKey: string; // UUIDv7
	readonly amountKopecks: bigint;
	readonly currencyCode: "RUB" | "KZT" | "UZS" | "BYN" | "AMD" | "KGS" | "AED" | "EUR" | "USD";
	readonly fiscalizationOwner: "local_kkt" | "acquirer_cloud_kkt";
	readonly receiptLines: readonly {
		readonly name: string;
		readonly quantity: bigint;
		readonly unitPriceKopecks: bigint;
		readonly netKopecks: bigint;
		readonly vatRate: string;
		readonly ikpuCode17?: string | undefined; // Обязательно для UZ!
	}[];
	readonly customerPhone?: string | undefined;
	readonly customerEmail?: string | undefined;
	readonly returnUrl: string;
}

export interface AcquiringWebhookVerifiedEvent {
	readonly providerCode: string;
	readonly providerPaymentId: string;
	readonly eventType: "succeeded" | "canceled" | "refunded" | "partial_refunded";
	readonly amountKopecks: bigint;
	readonly rrn?: string | undefined;
	readonly occurredAtIso: string;
}
```

### 6.3. Матрица Ошибок и Retry-Политика Внешних Адаптеров
- **Transient (`429`, `502`, `503`, `504`, `ECONNRESET`, `ETIMEDOUT`):** экспоненциальный бэкофф `2s → 10s → 30s → 2m → 10m` в фоновой очереди (строго с тем же `Idempotency-Key` / `crmMessageId`!), максимум 6 попыток; после 6-й — запись в DLQ + спокойное уведомление администратору.
- **Permanent (`400`, `401`, `403`, `404`, `422`):** **0 бессмысленных ретраев!** Перевод `integration_connections.status = 'degraded'`, понятное действие в UI («Истёк ключ подключения Wazzup24 — обновите ключ в Настройках → Подключения»).
- **UI-принцип `8zg` для экрана «Настройки → Подключения»:**
  - Карточки разделены на 5 человеческих вкладок: **«Оплата и банки»**, **«Телефония»**, **«Мессенджеры»**, **«Карты и агрегаторы»**, **«Касса, 1С и оборудование»**.
  - Внутри каждой карточки максимум 3–4 поля + кнопка **«Проверить подключение»** (реальный вызов `healthProbe()`, никаких фейковых `setTimeout`!) + зелёный/жёлтый бейдж состояния.
  - В режиме `solo_doctor` сложные сетевые/ЭДО/amoCRM карточки свёрнуты в спойлер «Дополнительные подключения», чтобы соло-врач видел в первую очередь только СБП/Т-Банк, Telegram/WhatsApp, Google/Apple Календарь и ККТ.

---

## РАЗДЕЛ 7. ЧЕСТНЫЙ АУДИТ `WebTruth` (`2026-12-27`, `HEAD = ff5389ea00`): ЗАЧЕМ КАЖДАЯ ИНТЕГРАЦИЯ, ЧТО РЕАЛЬНО, ЧТО ЗАКРЫТО И ЧТО ЕЩЁ НЕ ПРОВЕРЕНО

> **Правило владельца (`ROT-WebTruth`):** адаптер без сверки с официальной документацией / GitHub SDK и с тестом, мокающим наш же выдуманный ответ, — **не считается готовым к бою**. Ниже — честная карта всей шины на простом русском языке (чтобы не тратить месяцы на бесполезные или закрытые вещи).

### 7.1. Зачем клинике (1–5 кресел) каждая группа интеграций (без маркетинговой воды)
| Группа | Какую реальную боль снимает | Нужна в День 1? |
|---|---|---|
| **Онлайн-касса (`АТОЛ ДТО 10`, `ШТРИХ-М`, `kkmserver`, облачные `CloudKassir` / `Комтет` / `МодульКасса` / `LifePay` / `OFD.ru` / `OrangeData`)** | По закону при любой оплате (нал, карта, СБП, сайт) надо выдать фискальный чек ФНС с правильным НДС (`22%`/`5%`/`7%` в 2026). Без этого — штрафы и ручное пробивание сумм на второй машинке. **`kkmserver`** (`5 300 ₽` раз / `3 000 ₽`/год за ИНН) закрывает сразу АТОЛ+ШТРИХ+Вики Принт+Сбер+Inpas+Arcus2 одним JSON-шлюзом! | **ДА (P0)** |
| **Терминал оплаты картой (`sb_pilot`, `Arcus2`, `Inpas`) и интернет-эквайринг (`ЮKassa`, `Т-Банк`, `Альфа`, `Точка`, `Сбер REST`, `Payme`/`Click`, `Halyk ePay 2.0`, `Stripe`)** | Чтобы админ не вводил сумму на пинпаде руками (ошибка на ноль = потерянные деньги) и оплата не терялась при обрыве Wi-Fi, плюс автосверка возвратов и скрытых комиссий банка. Онлайн-ссылки в мессенджер повышают сбор предоплат за имплантацию/ортодонтию. | **ДА (P0)** |
| **Мессенджеры и SMS (`Telegram`, `MAX`, `VK`, `Wazzup24`, `Green-API`, `SMSC`)** | Напоминания за 24ч и 2ч (снижают неявки на 30–50%), переписка с пациентом в одном окне, спасение пропущенных звонков. В РФ `MAX→VK→SMS` работает без VPN. | **ДА (P0)** |
| **Телефония (`Zero-ATS`: мобила + `tel:` + QR + Android Companion; ВАТС для 4+ кресел: `Ростелеком`, `Билайн`, `МТС Exolve`, `МегаФон`, `Sipuni`)** | Малой клинике АТС **не нужна** (хватает смартфона админа и QR-набора). Для 4+ кресел ВАТС даёт всплывающую карточку звонящего, запись разговора и авто-задачу на каждый пропущенный. | **Zero-ATS — ДА; ВАТС — 4+ кресел** |
| **Агрегаторы и карты (`ПроДокторов`, `Яндекс Карты`, `2ГИС`, `НаПоправку`, `СберЗдоровье`)** | Дают 40–70% новых пациентов; главное — не давать двойные записи и автоматически отмечать «пришёл / не пришёл», чтобы не платить комиссию за неявки. | **ДА (по мере роста)** |
| **1С, выписки банка (`1CClientBankExchange`) и ЭДО (`Диадок` / `СБИС`)** | Бухгалтер перестаёт руками перебивать накладные поставщиков, ЗП и кассовые отчёты в конце месяца; приход имплантатов/материалов падает на склад сам. | **С 3–5 кресел (P1)** |
| **Календарь (`Google` / `Apple CalDAV`), `Diagnocat` / КТ, `DaData`** | У врача записи видны прямо в телефоне (без ФИО/диагнозов в облаке!), `DaData` сама заполняет реквизиты юрлиц/адреса, `Diagnocat` подтягивает ИИ-разметку КТ. | **Опционально (P1/P2)** |
| **ЕГИСЗ / МДЛП (`CryptoPro DSS`, `N3.Health`)** | Обязательная госотчётность клиник РФ при наличии лицензии и маркированных лекарств. | **По требованию клиники** |

### 7.2. Проверенный статус `WebTruth` (`31` интеграция — `2026-12-27`)
- **✅ Исправлено и в `origin/main`:**
  - `ff5389ea00` (`WebTruth-KktAndVat2026`): `ATOL ДТО 10` (`request: [task]` + `inspectAtolResults` против ложного `ok:true` при `error`), `ШТРИХ-М` (`0x80`/`0x82` `[dept, tax1, 0, 0, 0]` + ФФД 1.2 `11/12` 22%), `YooKassa` (`vat22 -> 11`, `vat22_122 -> 12`), `ModulKassa` (сдвиг `-1` → точные `1109..1114`), `kkmserver` (`Tax` процентами `-1..122`), `CloudKassir`/`LifePay` (УЗ `vat12` fail-closed), `OFD.ru`/`OrangeData`/`Evotor` (временный fail-closed до слива отдельных адаптеров).
  - `ee96aa1d3a` (`WebTruth-VpbxAndPos`): `Ростелеком` (`/call_back` + `rawBody` `X-Client-Sign`, `/users_info`), `Билайн` (`PUT /subscription`, оба пути `/v2/records/*`), `МТС Exolve` (`{ number, destination }` + `/statistics/call-history/v2/GetList` UTC), `МегаФон` (обязательный `<company>.megapbx.ru` + SSRF), `Sipuni` (`event=2` ended ↔ `event=3` answered), `sb_pilot.exe` (`/^0{1,2}(?:[,;\s]|$)/`, 11-строчный `e`), `T-Bank SmartPOS` (`POS_DRIVER_NOT_SUPPORTED` fail-closed — `:8080/v1/operation` не существует!).
  - `29a5c47427` (`AuditMetaAnd152Fz804n`): `Payme UZ` (фикс `cancel_time` → `paymeTxId` по `developer.help.paycom.uz`), `Kaspi Pay` помечен `[ЗАКРЫТАЯ СПЕКА]`, `Tochka`/`Alfa` не подставляют `operationId` платежа как `refundId`.
- **✅ `[ПРОВЕРЕНО: ЧИСТО]`:** `CloudKassirAdapter` (РФ), `TbankEacqAdapter` (усилить `RefundId`/plain `"OK"`), `YookassaV3Adapter` (после `11/12`), `PaymeUzAdapter` (после `paymeTxId`), `ClickUzAdapter`, `StripeAdapter` (улучшить `re_...`), `SipuniAdapter` (после `2↔3`), `barcodeSerialBridge.cjs` (`0x1D` GS1).
- **🔨 Подключены и ждут/идут в `origin/main` (`2026-12-27 02:04`):**
  - `Arcus2` (`electron/src/arcus2TerminalBridge.cjs` → `posTerminalBridge.cjs`) и `NaPopravku RTA` (`naPopravkuRtaClient.ts` → `healthProbe` read-only `getAppointments`, `task-57787`).
  - `WireCloudKktAndSberEcom` (`15` ф., `0` сирот, `15/15 ×2`, `api tsc 0`): `ofdRuFermaAdapter.ts`, `orangeDataAdapter.ts` (проверка срока X.509 `validTo` уже есть в конструкторе `:462`, не хватает лишь 30-дневного предупреждения в `healthProbe()`), `evotorCloudAdapter.ts` (честный `read-only` / `preorder`), `sberbankEcomAdapter.ts`.
  - **`AiAgentAndDecisionsSettings` (`e8d43e7e`):** слот #6 Google Decisions API (`evaluateSettingsSetupIntentWithDecisions`), SSOT `integrationSetupMatrix.ts`, read-only `inspect_integration_setup_readiness`, `HARD_LOCK` и запрет утечки секретов в чат/историю.
- **🟢 Реальные открытые SDK найдены на GitHub (кандидаты на следующую волну!):**
  - **`Halyk ePay 2.0` (Казахстан):** `epay-oauth.homebank.kz/oauth2/token` (`Sakhnovkrg/Epay`, `Medeeet/halyk-epay`, `tungatarov/epayment`) — полностью реальный OAuth2 + возвраты!
  - **`Evotor` (Android SmartPOS):** `evotor/integration-library`, `evotor/evotor-api-example`.
  - **`ProDoctorov`:** `mkv/prodoctorov` (`X-Prodoctorov-Secret`, сверка `medflexIntegrationService.ts`).
- **🔒 Закрытые B2B-спеки (публичных API/Swagger нет — НЕ выдумывать JSON, подключать только по договору/PDF!):**
  - **`Kaspi Pay / QR`:** на GitHub `abdymazhit/kaspi-merchant-api` = только `kaspi.kz/shop/api/v2` (товары!), а `tapter-dev/kaspi-pos-automation` = **небезопасный реверс мобильного приложения** (в прод-CRM ЗАПРЕЩЕНО!). Нужен официальный договор `pay.kaspi.kz`.
  - **`INPAS DualConnector 2.x` (`field 25/27/39`)**, **`SberHealth / DocDoc`**, **`103.by`**, **`iDoctor.kz`**, **`2ГИС Онлайн-Запись`**, **`Diagnocat`**, **`StomX`**, **`N3.Health REST` (реальный ИЭМК/PIX = SOAP WCF / ViPNet)**.

### 7.3. Результаты `Scout-WebTruth-Part2` (`90823764`, `2026-12-27 01:55`) — `34` файла, только `9` `[REAL & ACCURATE]`!
- **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`9` + `1` builtin):** `maxTransport.ts` (`platform-api2.max.ru`, риск CA Минцифры на Linux!), `greenApiAdapter.ts`, `wazzup24Adapter.ts` (сверить `Authorization: Bearer` на вебхуке), `messengerBridgeTypes.ts:266-279`, `caldavClient.ts` (кроме `:448`), `yclientsAltegioConnector.ts`, `renovatioApiConnector.ts`, `assemblyAiClient.ts` + `rfSttProviders.ts` + `groqWhisperProvider.ts`, `sberbankEcomAdapter.ts`, `sberbankUtils.ts:70-80` (`localhost:3000` только вне prod), `ai/builtinSkills/scripts/lookup_inn.mjs` (реальный DaData `4_1/rs/findById/party`).
- **🔨 В работе `WebTruthPart2-P0-GroupA` (`f502d9d5`):** `alfaBankAdapter.ts:74-96` (P0 штраф ФНС `6..11 → 14/15/10/12/11/13`), `crptMarkingService.ts` (`utilised`/`realizable`/fail-open/`cdn01`), `telephonyTransferClient.ts` + `telephonyOutboundClients.ts` (`Mango hold`, `UIS callapi v4.0`, `Zadarma GET`), `flexbe.ts` (`data.client.*` + `"YYYY-MM-DD HH:MM:SS"`), `pactAdapter.ts` (HMAC-SHA512 + `p2`), `radistAdapter.ts` (`chat_id` + `messages.delivery.*`), `whatsappTransport.ts:31` (`v21.0` умирает **`21.01.2027`**!), `caldavClient.ts:448` (`escapeXml(syncToken)`), `sqnsApiConnector.ts:52` (`/client`), `VkApiClient.ts` (`mock_vk_*` + `GET` + `messageId: 101`), `smscRuAdapter.ts:63`/`smsTransport.ts:475` (`int32` overflow + 2 клона SMS!).
- **🔨 В работе `WebTruthPart2-P0-GroupB` (`2dad48bd`):** `enterpriseData1cXmlBuilder.pure.ts` (`http://www.1c.ru/SSL/Exchange/Message` + `ed:DocumentObject.ПриходныйКассовыйОрдер`), `diadocEdoAdapter.ts` + `edoHttpTransport.ts` (`DocumentAttachments` + сырые байты `windows-1251`/`utf-8`), `upd503Xml.pure.ts` (`<БезНДС>без НДС</БезНДС>`), `commerceMl/catalogXmlGenerator.ts` (убрать безусловное `ООО «...»`), `MdlpDisposalService.ts` (`/api/v1/users/current` + `Authorization: token` + схема `10531`/`531` вместо `10560`!), `cryptoProDssAdapter.ts` (`/SignServer/rest/api/documents`), `yandexMedicineYmlFeed.ts` (`<sets>`, `<set-ids>`, `group_id`, стаж/город/адрес), `yandexCalendar.ts` (убрать фейковый `client_id=dente_crm` и бутафорский `synced`, сохранить `.ics` HMAC), `egiszGatewayClient.ts:46` (`043-1/у`), `OiisGatewayClient.ts` (`[ЗАКРЫТАЯ СПЕКА]`).
- **🆕 Свежие находки L1 (`2026-12-27 02:04`):**
  - **`apps/api/src/routes/settingsV2/testers/networkIntegrationTesters.ts:542`** — **инвертированный тернарник `MAX`!** При `legacyEndpoint: false` (по умолчанию!) тестер стучится на устаревший `https://platform-api.max.ru/me` вместо `https://platform-api2.max.ru/me`!
  - **`apps/api/src/ai/builtinSkills/scripts/fetch_cbrf_rates.mjs`** — использует неофициальное зеркало `https://www.cbr-xml-daily.ru/daily_json.js` вместо официального `https://www.cbr.ru/scripts/XML_daily.asp` (документировать/согласовать политику внешнего зеркала).
- **✅ `WebTruth Part 3` (`643262cd`, `2026-12-27 02:15`, в работе у `Fixer-Neon-Part3-TelegramWaPushCommerceDeploy`):** `hostingCoreService.ts:229-233` (`connectBot` без `secretToken` и `/${orgId}/${botConfigId}` → `503/401`), `whatsappConnectionHub.ts` (фейковый SHA-256 QR, `v21.0` sunset `21.01.2027` → `v25.0`, `:3000`), `deploy/rf-prod/docker-compose.prod.yml:480-496` (`internal: true` без egress + `apps/api/Dockerfile` без `ca-certificates` и CA Минцифры `gosuslugi.ru/crt` / `NODE_EXTRA_CA_CERTS`, `deploy/docker-compose.telegram-bot.yml:7` битый `Dockerfile.api`), `commerceMl` (`packageBuilder.ts:84` `ООО «…»`, `offersXmlGenerator.ts`, `inboundSyncEngine.ts:175`), `webPushService.ts:553` (`@localhost.invalid` → APNs `403` + `:34` `удалён`), `edoSettingsRepo.ts`. (`[ПРОВЕРЕНО: ЧИСТО]`: `timingSafeSecretEqual.ts`, `logger.ts:192-235` `/bot***/`, `telegramQr.ts` ISO/IEC 18004 v4-L, `webPushService.ts` крипто RFC 8291/8292, `reconciliationStore.ts`.)
- **Примечание `Group A` (`f502d9d5`, в коммите `task-57941`):** все `10` P0/P1 багов закрыты (`alfaBankAdapter` `vat5/7/22 → 10..15`, `crptMarkingService` `utilised`+`utilized`+`realizable`+`cdn/info`, `Mango hold`/`UIS callapi v4.0`/`Zadarma GET`, `Flexbe`, `Pact SHA-512`/`Radist chat_id`, `WhatsApp v25.0`, `CalDAV escapeXml`, `SQNS /client`, `VK POST`, `SMSC int32`).

### 7.4. Что обязательно вшить в UI/Wiring после сдачи `Part 2`
- **P0 Контракт `sberbankTerminal.ts` `:4000` → `denteHwAgentServer.cjs:3,401` `:4190/api/hw/pos`** (`x-dente-agent-token` + нормализатор ответа + предупреждение для `pos_tbank_smartpos` в `shiftClosingApi.ts:451` + убрать дефолты `"POS-TERM-01"` / `"SBER_MERCHANT"` в `sberWebhook/idempotencyHandler.ts:995-996` и `types.ts:18,35`).
- Веб-схемы `apps/web/src/services/cashboxApi.ts:1086,1256` + `CloudKktSection.tsx` + `AcquiringGatewayControlPanel.tsx`: добавить `"sberbank"`, `"ofd_ru_ferma"`, `"orange_data"`, `"evotor_cloud"` (4-State PNG!).
- Недостающие поля в `SETTINGS_REGISTRY` и `TelephonyAndDadataPanel` (ждём точный аудит от `e8d43e7e`): `rostelecom.domain`, `megafon.api_url`, `hardware.kkt.cloud.{ofd_ferma,orange_data,evotor}.*`, `finance.acquiring.sberbank.*`.
- 2-минутный background polling-воркер для `naPopravkuRtaClient.ts` (`seenUuids` из PG18, обработка `isCancelled`, `slots <= 10 мин`, внешний `AbortSignal`).
- `orangeDataAdapter.ts`: проактивное предупреждение за 30 дней до `validTo` в `healthProbe()`.
- Реализовать `Halyk ePay 2.0` (`KZ`) и `WebKassa API v2` (`KZ`), **не** тащить неофициальный реверс `Kaspi`.
- Сверить `LifePay` статус строго по `callback_url` (убрать секреты из `GET` query string); сверить `ШТРИХ-М 0x85` полный хвост (`69–71B`).
- Мигрировать 4 живых роута (`portalPaymentsRoutes`, `sberbankCancelReconcileRoute`, `sberbankPayRoute`, `sberbankStatusRoute`) с легаси `services/sberbankClient.ts` на `SberbankEcomAdapter` и 2FP-снести `sberbankClient.ts` + объединить 2 клона SMSC (`smscRuAdapter.ts` vs `smsTransport.ts`).

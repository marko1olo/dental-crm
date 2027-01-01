# 📞 Telephony Highway, Doctor Sterile Zone & Patient Self-Checkin Portal

> **Срез синхронизации `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B560` `a53421d5e5` ✅, `B561` `620c5b86e4` ✅, `B566` `7e9ce163e5` ✅, `B572` `663ac1bdd8` ✅, `B573` `f202bd9dd6` ✅):**
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B572` (`663ac1bdd8`, `5/5 PG18, 10/10 mut`)** — новый **`scopedBridgeAuth.ts`** защищает `/mobile-companion/event` и `/asterisk/ami-event` (scoped bridge-токен, `clinicPublicLookupRoutes` ограничен Днём 1 без DaData Vault); **`B560` (`a53421d5e5`, `8/8 PG18, 23/23 mut`)** — `dispatcherCore` (`lost_lock` и anchored `visited` parser), per-org инвалидация кэша АТС (`telephonyGatewayConfig`), `foreign E.164 search`; **`B561` (`620c5b86e4`, `14/14 mut`)** — RU-гейт 10-значного fallback в portal/login/booking/bots/`rateLimit`/`publicTokenResolver`, `npsSurveyEngine` E.164; **`B566` (`7e9ce163e5`)** — `deploy/Caddyfile.telegram-bot` и `booking-server` тесты → `dentecrm.ru`; **`B573` (`f202bd9dd6`)** — `deepLinkListener → hashRouteBus`, `returnTo` в `#/auth/login`.
> - **🟡 В WT (`B559`/`B569`) & 🔴 Открыто (`Wave56`):** WT **`B569`** правит `IncomingCallCapsuleBar`/`IncomingCallHeaderBar`/`useIncomingCallPopupController`; **`DENTE_MOBILE_COMPANION_SECRET` / `DENTE_PBX_BRIDGE_SECRET`** отсутствуют в `deploy/` (`.env.example`/деплой!); `IncomingCallPatientContextCard.tsx:41`, `LiveCallAudioVisualizer.tsx:109`, `TelephonyPopoverHistory.tsx:44` (сырые `amber-400`/`emerald-500`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — статусы `B560/B561/B572` закрыты в `Wave56` выше):*
> - **🔴 Открыто из `Audit43-RO` (`ROT-AUDIT43-01/06/11`, `Batch560`):** **`TelephonyStudioModal.tsx:790-795`** (`statusSubtitle` игнорирует `sipStatus.cloudWebhookActive`), `:738-745` (`handleCallPatient` закрывает модалку даже при `false`), `:367` (`₽`), `:800-816` (`mobileTabs` не `DenteSegmented`); **2FP-кандидат `TelephonyStudioHeader` (`:186-248`, `0` прод-импортов, строка `:214`)**; **`clearForcedFailoverCache` (`telephonyGatewayConfig.ts:578-582`) = `0` прод-вызовов** в `secretsVaultRoutes` (устаревший статус 15с / 60м после сохранения ключа АТС); **`mobileCompanionHandler.ts:44,226` & `telephonySipRoutes.ts:17,46`** (`allowClinicTokenWithoutStaff: true` → нужны scoped bridge/HMAC токены); **`telegramOutboxScope.ts:116-121`** (test-only fallback в проде → `[]`); **`dispatcherCore.ts:648-722`** (`ROT-AUDIT43-06`: сброс `attempts: 0`, `UPDATE` без `status="sending"`/`lockedBy`, цикл на дублях `channelFallback`, RAM-декремент SMS-квоты).
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B553` (`4026bab1a7`, `7/7 mut`)** — `telephonyGatewayConfig.ts` выводит `cloudWebhookActive` и nullable `fallbackProvider` из реального env/DB vault, UI разделяет realtime WS и связь с PBX (`TelephonyAndDadataPanel`, `IncomingCallHeaderBar`, `useClinicSystemStatus`); **`B550` (`da60af9aff`, `11/11 mut`)** — fail-closed `resolvePerOrgEnvBotToken` / `resolveSingleOrgTelegramEnvBotToken` (`telegramBotConfigResolver.ts:17,32`) на `10` API-точках (`portalTelegramAuthRoutes`, `publicBookingMutations`, `shifts`, `telegramRuntimeDefaults`, `telegramRuntimeResolver`, `telegramReferralActionHandlers`, `telegramWebAppSessionHandlers`, `intercomStaffNotifier`, `postOpPipelineCore`), а также `dente://` `appUrlOpen` listener в `AppShell.tsx` (`A40-23`); **`B551` (`b658e85987`)** — `mapsUrlBase` / `BUDGET_PORTAL_PATH` в `BookingCalendarExport`, `BookingConfirmationView`, `patientCabinetAppointments`, `PipelineCardItem`; **`B543` (`5d9eb29bed`)** — `budgetLink`/`pep*`/`recovery*`.
> - **🔴 Открыто (`B555`/`B558` + Blast-Radius `yandex.ru/maps`):** **`TelephonyStudioModal.tsx:214-221`** (всё ещё подписывает `isWsConnected` как `«онлайн (АТС подключена)»`, противореча `statusSubtitle` `:790-795`); **`A40-21.2`** (`deploy/services/booking-server/server.js:657` + `public/patient/index.html:564`: `/api/portal/data` → `/api/portal/me` + unified patient JWT); **`yandex.ru/maps` Blast-Radius (`non-test`):** `BookingCalendarExport.tsx:47`, `patientCabinetAppointments.ts:242`, `AppointmentsTab.tsx:268`, `OverviewNextAppointmentActions.tsx:24`, `CabinetAppointmentsTab.tsx:41`, `generateAppointmentWhatsAppMessage.ts:578`; **`"телефон не указан"` (`3` прод UI):** `PatientRecallsKanbanCard.tsx:55`, `RecallPatientRowCard.tsx:101`, `FreedSlotCandidateDispatcher.tsx:79`; **тест-дрейф TG (`B558`):** `telegramPlanCloserRoutes.test.ts:400`, `telegramReferralLoyalty.test.ts:1282` (`POST /api/telegram/webapp/session`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B529` `b32fc0b29c` ✅, `B523` `e50a0fc734` ✅, `B544` `23424b2e89` ✅, `B539` `c50c7f89aa` ✅, `B541` `c2e1dd8f45` ✅, `B536+540` `18064bed05` ✅, `B538` `d410e18425` ✅ + `Audit41-RO`):*
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B529` (`b32fc0b29c`, `5/5 mut`)** — `051 Recalls` (свёрнут чип All, 1 solid Primary CTA, `phone` height), `058 Telephony` (честный SIP-статус вместо фейк WS ATS-online, Empty State, моб. dial Primary CTA); **`B523` (`e50a0fc734`)** — `phoneDisplayFormatters.ts` SSOT (`+49`, двойной пробел); **`B544` (`23424b2e89`)** — Redis Lua OTP lockout + `LAB_API_TOKEN`; **`B539` (`c50c7f89aa`)** — убраны `1000 ₽` ДР и `yandex.ru/maps` из WhatsApp-шаблонов; **`B541` (`c2e1dd8f45`)** — убраны `1000 ₽`/500 бонус в `TelegramEmrTab`/MiniApp; **`B536+540` (`18064bed05`)** — single-org TG, `ConsentRequired`; **`B538` (`d410e18425`)** — E.164 dedup без `slice(-10)`.
> - **🔴 Свежие находки (`8bi` от `B529` + `B550` + `A40`):**
>   * **`apps/api/src/services/telephony/gatewayModules/telephonyGatewayConfig.ts:130-245` (`8bi`, `OPEN`):** безусловно возвращает `cloudWebhookActive: true` и фолбэк `fallbackProvider: "mango"` даже без единого env-ключа/настроенного провайдера!
>   * **`recallCards.css:75` / `orthodonticsStudio.css:182` (`OPEN`):** unlayered CSS (`min-height: 36px` / `display: flex`) перебивал Tailwind v4 `max-md:min-h-[44px]` / `hidden` — Blast-Radius на остальные студийные CSS!
>   * **`DENTE_TELEGRAM_BOT_TOKEN` (`API=10f/12h` → `🔵 B550` + `🟡 WT B543 recoveryRoutes.ts:273`)**; **`A40-21.2`/`A40-21.4`** (patient-JWT mismatch + `Caddyfile` маршруты `relay.dentecrm.ru`); **`A40-23`** (мёртвый deep-link `dente://`); `formatDoctorShortName` (`40+` ф. в `schedule/**`).
>   * **🟡 Сдано в WT (`Batch543`) / 🔵 В работе (`B548`/`B549`):** `budgetLinkHandler`/`budgetSigningService`, `pepSigner`/`pepOtpCore`, `recoveryRoutes.ts:273/278` (`Batch543`); `marketing.ts:615` (`B548`); `duplicateScorer.ts:44` (`B549`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52`):*
> - **✅ Закрыто в `Wave52` (`d86fd0204f..f59bebb2c6`):** **`B525` (`f59bebb2c6`, `16/16 mut`):** изоляция Telegram по `orgId`, cross-purpose **`portalOtpCodes.purpose`**, `FOR UPDATE` attempt cap, `900s` `auth_date` replay guard, `createCardOrder` резерв, динамический НДС/`static_requisites`, КНД 1151156 + `validateRussianInn`, не-`RUB` `CabinetTaxSheet/Tab`; **`B534` (`384a064e9a`, `13/13 mut`):** `portalProfileMedicalRecords` allowlist/санитация, `portalProfileQueries` direct-edge ПДн, `portalAppointmentsRoutes` duration+`409`, `portalFamilyRoutes` (`isPrimaryPayer ≠ canSpendFamilyWallet`); **`B529` (`6413e210d4`, `8/8 mut`):** `051`/`058 Telephony`/`#communications` → **`waveB_r3`**; **`B532` (`e946c20853`):** `signatureSvg` на `sms_otp` + **2FP `git rm` `signPortalConsentInCabinetApi`**.
> - **🔴 Открыто (`Audit38/39-RO`):** **`Audit39-RO` Critical (`IN PROGRESS Batch543`):** **`budgetLinkHandler.ts:56-94` / `budgetSigningService.ts:500-505,723-771`** (nested TX, сырой `gen.token` в `audit_events.reason`/WS, `expiresAt: null` на 14d TTL, `/portal/budget/` vs `/public/budget/`, `currency: "RUB"`), **`pepSigner.ts:108-129,165-205,229` / `pepOtpService.ts:64,66,95` / `pepOtpCore.ts:81-106,154`** (`qr_touch`/`paper` `verified: true`, `enforceCooldown: false`, `0n → null`, `"127.0.0.1"`, `"sent"` vs `"queued"`). **`Audit38-RO`:** `whatsAppChatTemplates` («бонус 1 000 ₽»/`yandex.ru/maps`), `patients/helpers` E.164, `channelRouter`. *(Диск: `TelegramEmrTab.tsx:206,210,234` уже динамический `${giftLabel}/${rewardLabel}`; литерал `+{fmtPlain(1000)} — Приветственный бонус` остался в `cabinet/CabinetFinanceTab.tsx:172`.)*
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B505`, `B516`, `B524` ✅ + `Audit35/36/37-RO`):*
> - **✅ `B524` (`6a77866270`):** закрыты `ROT-PORTAL-PLAN-APPROVE-BROKEN` (2-шаговый SMS ПЭП + `150k` НДФЛ + `sessionToken`) и `ROT-PORTAL-CONSENT-HTML-409` (HTML snapshot + allowlist `consentId` + `RemoteOtpRequired`).
> - **🔴 Новое `Audit37-RO`:** **`ROT-PATIENT-REL-PRIMARY-PAYER-LEAK` [Critical]** (`portalTaxCertRoutes.ts:299-316`), `portalProfileMedicalRecords.ts:47,94-98,113,131` (сырой МКБ-10/`storagePath`), `portalProfileQueries.ts:166-195` + `portalFamilyRoutes.ts:201` (`phone`/`birthDate` всем + `canViewRecords: true`), `portalAppointmentsRoutes.ts:1110-1111,1327-1340` (перенос сжимает до `30 мин`), `channelRouter.ts:116-131,360-369` (env-bot fallback).
> - **✅ Закрыто в `Wave51`:** **`B516` (`5cac6b5439`, `10/10 mut`):** снят **`ROT-BOOKING-OTP-CONSUMED-DEADLOCK`** (zero-DDL HMAC `bookingOtpProofToken` + `FOR UPDATE`), блок непроверенных киоск-приёмов + `kioskAllergyDraft` *(хвост: UI-вывод `kioskAllergyDraft` + `2` booking-теста)*, честный `flash_call` `503`, cooldown/family-safe matching, TZ слотов и UI альтернатив, CSPRNG self-checkin, убраны фантомные цены пресетов; **`B505` (`1358a6c04b`):** `scope=marketing` реколлов (152-ФЗ), `useLoyaltyStudioState`, `booking-server`/`Caddyfile` (`dente_pro` в `deploy/` и `apps/web` = **`0/0`**, осталось `3/3` в `apps/api/src`).
> - **🔴 Открыто (`Audit36-RO + Addendum`):** **`ROT-PORTAL-PLAN-APPROVE-BROKEN` [Blocker]** (`TreatmentPlanTab.tsx:151-168` синтетический `pepCode` → `400`), **`ROT-PORTAL-CONSENT-HTML-409` [Blocker]**, **`ROT-TG-WEBAPP-ENV-TOKEN-AND-OTP-BRUTE` [Critical]** (`telegramWebAppSessionHandlers.ts:80-81,349-391,456`), **`ROT-PORTAL-OTP-REG-RACE-AND-UNSIGNED`**, **`ROT-PORTAL-PAYMENTS-RACES-VAT-CONSENTS`**, **`ROT-PORTAL-TAX-AND-UKEP-HONESTY`**, `portalTelegramAuthRoutes.ts` (нет route rate-limit / `24h` replay), направление `patient_relationships` (`portalTaxCertRoutes.ts:300-316`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B500`, `B501`, `B503` ✅ + `Audit33-RO`):**
> - **✅ Закрыто в `Wave50`:** **`B500` (`cea3f1c463`):** разбор времени TG-бронирования через `localWallTimeToUtc` в `clinicTimezone`; **`B501` (`959d891ef2`):** сохранены дробные значения в `extractLeadRevenueRub`; **`B503` (`597f499139`):** чистка копирайта в `TelephonyDrawerFinancialAndUpcoming`.
> - **🟡 `IN PROGRESS (WT)` (`Audit33-RO`):** **`B505`** (`ROT-RECALL-SERVICE-SCOPE-152FZ`: `inviteRoutes.ts` `scope: "service"`/152-ФЗ/BOLA `warrantyCycleId`, `recallCandidates.ts:103-108`, `recallMessagingApi.ts:41` UUIDv7); **`deploy/Caddyfile:8`** (`ops@dente.pro`) и **`deploy/services/booking-server/server.js:55,...`** (`dente.pro` — проверить остаток в `.env.example`, `docker-compose.prod.yml`, `staffPinSessionTokens.ts`, `builtinSkillBundles.ts`, `fiscal_z_report_proposal.mjs`). *`VisualQA Waves A..D` в работе.*
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B474` ✅, `B478` ✅, `B482` ✅, `B484` ✅, `B485` ✅, `B491` ✅, `B492` ✅ + `Audit32-RO`):*
> - **✅ Закрыто в `Wave49`:**
>   * **`B482` (`637653468f`, `6/6 mut`):** `TelephonyStudioModal`, `PatientRecallsHubModal`, `LeadConvertModal` → `ResponsiveModalSurface` (`88dvh`, `1 [X]`, focus-trap); invite-first реколлы без оптимистичного `window.open`; снят `selectedCallId` fetch-шторм и фейковый `balanceRub: 0` в Телефонии (`h-auto`/`multiline`); фикс timer leak/`orgId` reset/`noopener`/`clinicTimezone`/roster empty-week save.
>   * **`B485`/`D-W2` (`dd101134c3`, `24` ф.):** мультивалютность портала/TG Mini App/документов/маркетинга/лидов (`formatDisplayMoney`/`DenteMoney`, `BigInt` остаток в `CabinetTreatmentPlansTab`, `clinicTimezone` в `LeadFormModal`).
>   * **`B484` (`578507e2e4`):** строгий `medflex isSyncEnabled===true` + `BOOKABLE_CLINICAL_ROLES` в `prodoctorov`. **`B491` (`211fefe778`)** & **`B492` (`a69a7b437a`):** `networkCallcenterScheduleService`/агрегаторы (webhook UUID, `limit 100`) и `7` clinician-выборок leads/bots/portal/TG/VKK → `BOOKABLE_CLINICAL_ROLES + isBookableClinician`.
>   * **`B474` (`5b6d1c9510`):** `orgId`/`clinicSlug`-скоуп `portalApi` + double-tap guard в `useCabinetConsentSigning`, честный `MedflexSettingsTab`. **`B478` (`a5ab311e90`):** блок демо-фолбэка QR/bot-sim/TG-profile для реальных организаций при `DENTE_DEMO_SHOWCASE=true`.
> - **🔴 Открытые хвосты:** `apps/api/src/routes/patientRecall/inviteRoutes.ts:57` (`scope: "service"`), `apps/web/src/components/recalls/recallMessagingApi.ts:42` (`crypto.randomUUID()` UUIDv4 вместо UUIDv7). *UI-волны `B417..B492` ждут `4-State PNG` + `flash`-критика.*
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = bb3a7fc591`, `DocsSync-Wave48` — `Audit30-RO` `81.3 KB` + `B462` `61ccccfdbc` ✅ + `B475` `bb3a7fc591` ✅ + `B476` `6a81e864dc` ✅ + `B478/B480`):*
> - **✅ `B462` (`61ccccfdbc`), `B475` (`bb3a7fc591`) & `B476` (`6a81e864dc`):** `192`/`512` PWA-иконки и манифесты; `DELETE /api/photo-bridge/session/:token` nested TX `500` и **`isDemoOrganizationId` в `photoBridgeSessionRoutes.ts:59-67,113`**; снят `one_chair` в `marketingChannelRoutes.ts:89-93`; `medflexIntegrationService.ts` отфильтрован по `BOOKABLE_CLINICAL_ROLES` (`isSyncEnabled: false`).
> - **🔴 Открыто из `Audit30-RO` (`→ B480`):**
>   * **`TelephonyStudioModal.tsx:499,526,644-662,273,319,366`:** голый overlay мимо `ResponsiveModalSurface` (нет `Escape`/focus-trap/backdrop close/`useRootInertLock`), ложный `balanceRub: 0` при отображении долга, **`selectedCallId` в deps `fetchCallHistory` вызывает шторм `/api/telephony/calls` при клике по звонку**, `min-h-0`/`min-w-0` ломают `44×44px` на мобилке, placeholder с `...`, label без `htmlFor`.
>   * **`useRecallHubActions.ts:147-186` & `PatientRecallsHubModal.tsx:125-134`:** оптимистичный статус `"invited"` без отката и `window.open` до серверной проверки согласия; сырая модалка без `Escape`.
>   * **`useScheduleInspectorState.ts:21,101,107`:** `window.open` без `"noopener,noreferrer"`, hardcoded `"Europe/Moscow"`, нечищеный `setTimeout`.
>   * **`B478` WT:** `omnichannelBots/index.ts:397-400`, `telegramRuntimeDefaults.ts:88-107`. **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit30-RO`):** `apps/api/src/routes/telephony/` (`0` `TODO|FIXME|mock|stub|Math.random|catch ()`).

*Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B452` `89e69ff5b0` ✅, `B453` `c84856343a` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:** **`B452` (`89e69ff5b0`, `56` роут-ф.)** — `requireStaffToken: true` в `telephony` admin и `comms/bots/MAX/VK/WA/TG` closer; сохранены парный Android `/mobile-companion/event`, АТС `/asterisk/ami-event` и вебхуки. **`B453` (`c84856343a`, `10` роут-ф.)** — `requireStaffToken: true` в `aggregators`/`bookingHub`, сохранён **`GET /api/settings/branding`** (`brandingRoutes.ts:14-31`, ТВ-табло `WaitingLoungeSignage` + `stampUrl`).
> - **🔴 Открыто (`Audit26-RO`, в работе `B456`):** `ROT-SHOWCASE-DRIFT` — формулировки `apps/website` («PWA вместо мобильного приложения», «локальный режим / корп. тариф» для AI, «акт сверки до запуска»), тач-цель `BaseLayout.tsx:108,130` (`w-11 sm:w-10` → `w-11 md:w-10`, `!px-*`). **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit26-RO`):** `apps/website` без фейковых ИНН/ОГРН/рейтингов, `build-ssg.tsx` (`93 HTML / 47 routes / 43 sitemap`, CSP `'self'`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B442` `4d62d01a86` ✅ + `Audit25-RO`):*
> - **✅ Закрыто в `Wave45` (`B442` `4d62d01a86`, `56` ф., `7/7 mut`):** `booking/index.html:667` (`clearNotice` `ReferenceError`) + `clinicTimezone getDaysList()`, `DECEASED` закрывает tasks/autopilot/outbox (`stopped_manual`/`skipped` по `CHECK`, батч `205`), recall/clinicalLoops/emergency гарды, Zero-PHI `patient/sw.js` v2 & `PublicBookingPage` logout, `cloud-relay` rate-limit на `/health?clinicId=` и `checkout/partner`, `Retry-After` & TZ, `manifest.json` (`#0b1315`/`#0f766e` + убран `"54-ФЗ"`).
> - **🚨 `T.A.R.S.` ОПРОВЕРЖЕНИЕ `Audit21` и `Wave44` (`read_file`!):** в [`telephonyPatientLookup.ts:190-199`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/telephony/telephonyPatientLookup.ts#L190-L199) **НЕТ саморекурсии** — строка `:194` вызывает **`findActivePatientsByPhoneInTx`** (во мн. ч., определена на `:83`).
> - **🔴 Открыто:** **`deploy/services/booking-server/public/patient/icon-192.png` и `icon-512.png` отсутствуют** (как и в `apps/web/public/`); `ScheduleMobileFilterChips.tsx` сирота (`Audit25-RO`); в `communicationRoutes/**` `HEAD` = `9/9 true`, WT (`B453`) = `4 false / 5 true`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7459eb43dd`, `DocsSync-Wave44` — `Audit21` `83.8 KB` + `B428` `2b36a6033f` ✅ + `B432` `9abc0bebd2` ✅ + `B433` `7d9972d529` ✅ + `B434` `d90f4e5777` ✅):*
> - **🚨 [АРХИВ `Wave44`, ОПРОВЕРГНУТО `T.A.R.S.` В `Wave45`!]** Прежняя запись о саморекурсии в `telephonyPatientLookup.ts:194` ошибочна — строка `:194` вызывает `findActivePatientsByPhoneInTx` (мн. ч., `:83`).
> - **✅ Закрыто в `Wave43/44`:** `B428` (`2b36a6033f`, `14/14 mut`: отмена будущих `planned/confirmed/arrived` при `DECEASED` батчами по `200`, `publicBudgetRoutes` strict kopecks); `B432` (`GET /health?clinicId=<id>`, OTP-6 `crypto.randomInt` + SSRF-гард + палитра DENTE в `booking-server/utils.js`, `PartnerCabinetIsland`); `B433` (`booking-server/relayClient.js:77` `?clinicId=`); `B429` (`telephony/` `md:44px`).
> - **🔴 Открыто из `Audit21` (`P0/P1/P2`, `83.8 KB`):**
>   - **P0:** **`telephonyPatientLookup.ts:194`** саморекурсия (`→ B442`); **`deploy/services/booking-server/public/booking/index.html:667`** (`ReferenceError: clearNotice is not defined` + `formNotice` вне скоупа); **`deploy/services/booking-server/public/patient/sw.js:24-35`** (кэширует PHI `/api/portal/data` без logout wipe — 152-ФЗ!); `PatientArchiveReasonService.ts:567-695` + `clinicalLoopsService.ts` (не закрывает `communication_tasks`/`autopilot_sequences`/non-reminder `outbox` при `DECEASED` + WS/slot-delta шторм `>200` приёмов); `recallSyncService.ts:127-465` (создаёт реколлы `DECEASED`/merged/blacklisted); `PublicBookingPage.tsx:146-153` (logout мимо `/api/portal/auth/logout`).
>   - **P1/P2:** `apps/cloud-relay/src/server.ts:850-888` (`GET /health?clinicId=` oracle без auth/rate-limit), `:1566-1584,1605-1620` (`checkout`/`partner` без rate-limit); `bookingMutationService.ts:100-112,342-395` (без `payloadHash`, O(N) ЧС, `archivedRows LIMIT 100`); `portalAppointmentsRoutes.ts:911-946` (`cancel` lock-order); `booking/index.html:194-210,328,424` (браузерная TZ, `"Дежурный врач"`, `"10:00"`, `--primary` `4.02:1` dark, без `<form>`); `booking-server` (нет `package-lock.json`, `501` SMS OTP, `doctorId:null → dead_letter`, `manifest.json:6-8` `#0f172a`/`#0284c7`/`54-ФЗ`, нет `icon-192/512.png`, `cloudRelayUrl` `4000` vs `4050`, OTP lockout не per-IP); `emergencyBookingCheck.ts:28-35`; `9` файлов `communicationRoutes/**` `allowClinicTokenWithoutStaff: true`; `ScheduleMobileGridMode.tsx:241-265` + `ScheduleViewBody.tsx:161-203` (оптимистичный тост/звук); `useMobileAppointmentActions.ts:32-35`; `ScheduleMobileFilterChips.tsx` сирота; `agendaDayStrip.css` (`118px > 110px`), `agendaCardMeta.css` (`#e11d48`), `agendaCardActions.css` (raw hex); `PublicBookingPage.tsx:789-796` (`inputMode="numeric"`/`one-time-code`); `SelfServiceCheckoutIsland.tsx:180-198` (дубль `isValidRussianInn`); `PartnerCabinetIsland.tsx:314-319`; `PublicPortalSurfaceContainer.tsx:311` (`clinicTimeZone`); `createNextStageAppointmentHandler` (нет `enqueuePushSlotDelta`); `appointmentsQueryRoutes.ts:154-158` (`'К-' || substring(id,1,8)`); `patient/index.html:126` (`"4 или 6 цифр"`).
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit21`):** `publicAppointmentActions.ts`, `booking-server` Zero-PHI TG + `bookingQueue.js`, `relayClient.js`, `appointmentReminders.ts`, `dispatchWorker.ts`, `dispatcherCore.ts`, `campaigns.ts`, `waitlistCandidateRanker.ts`, `portalAuthRoutes.ts`, `portalAppointmentsRoutes.ts` (`23P01→409`), `smsVerificationAndSpamGate.ts`, `appointmentStatusTransitions.ts`, `appointmentsQueryRoutes.ts`, `ScheduleMobileBottomBar.tsx`, `apps/website`, `0` XSS в `routes/`/`pages/`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B426` `aad1a8953b` ✅, `B429` `8794e7c7ea` ✅, `B432` `9abc0bebd2` ✅, `B433` `7d9972d529` ✅):*
> - **✅ Закрыто в `Wave43`:** `B432` (`19/19 mut`: `GET /health?clinicId=<id>` с `clinicConnected` в `apps/cloud-relay/src/server.ts`, 6-значный OTP `crypto.randomInt` + SSRF-гард + палитра DENTE в `deploy/services/booking-server/utils.js`, интерактивный `PartnerCabinetIsland.tsx` + `partnerClient.ts`, `apps/website/dist` пересобран); **`B433` (`7d9972d529`, `13/13 mut`: `booking-server/relayClient.js:77` передаёт `?clinicId=` в `/health`)**; **`B429` (`8794e7c7ea`: `telephony/` — `CallAudioPlaybackControls`, `CallAudioTranscriptView`, `TelephonyPopoverDialer`, `TelephonyPopoverHistory`, `TelephonySoftphonePopover`, `IncomingCallActionFooter` переведены на `md:44px`)**; `B426` (`bookingQueue` `0o600`/dead-letter, checkout `invalidateConfirmed`/`sessionStorage`).
> - **🔴 Открыто:** **`deploy/services/booking-server/package-lock.json` отсутствует**; **`deploy/services/booking-server/public/patient/manifest.json:6-8`** (`#0f172a` / `#0284c7` / `"54-ФЗ"`); `apps/cloud-relay/src/server.ts:1566-1584,1605-1620` (`GET /api/control-plane/{checkout,partner}` без `isControlPlaneRateLimited`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = aad1a8953b`, `DocsSync-Wave42` — `B426` `aad1a8953b` ✅, `B415` `aa770b9d9b` ✅, `B407` `75070b2510` ✅, `B411` `4964ce9987` ✅, `B422` `d3b10d678a` ✅ + `Audit11`):**
> - **✅ Закрыто в `Wave42`:** `B426` (атомарный `0o600`/dead-letter `bookingQueue`, `relayClient` fail-closed `relay_missing_per_clinic_status` по `clinicId`); `B411` (`isValidUuid` в `telephonyOutboxService` + `10` ф., `DECEASED`/`blacklist`/`merged` на `8` каналах + перепроверка статуса приёма; **⚠️ поправка `Audit21`:** утверждение о фиксе рекурсии `findActivePatientByPhoneInTx` ложно — строка `:194` до сих пор саморекурсирует, в работе у `B442`!); `B415` (портал `23P01→409` + cancel/reschedule WS/slot-delta/gap-filler/abonement, fail-closed OTP DB `503` без SMS, phone SSOT, `quantum [0,1440]+3TZ`); `B407` (`/#lounge-display → /#reception-board`, Caddy COEP bypass портала); `B422` (`booking-server` Zero-PHI Telegram и честный `501` на SMS OTP).
> - **🔴 Остаток `Audit11`:** `cloud-relay /health` отдаёт только `activeClinics` (без per-clinic статуса); `booking-server/server.js:390-405,436-484` (4-значный OTP и сброс fail-счётчика, `name: ""`); `booking-server/utils.js:69-88,268-333`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit05` + `Audit10` `READ-ONLY`):*
> - **🟡 (а) В активном фиксе роя `B415` (`Audit05`, `НЕ запушен`):** `patientMergeExecutor.ts:242-254,284-298` (слепой `DELETE` по `ctid` на `23505`, `primary` поверх `revoked`/`is_blacklisted`, не чистит `inMemoryBlacklist`); `portalAppointmentsRoutes.ts` (`cancel`/`reschedule` без `scheduleOnAppointmentSlotFreedInTx`, `reverseAbonementUsageOnVisitCancel`, `enqueuePushSlotDelta`, WS, `23P01 → 409`); `smsVerificationAndSpamGate.ts:327-340` (`allowed: true` при сбое записи OTP, `. DENTE` / `"успешно отправлен"`) + `publicBookingMutations.ts:355-397` (`ilike('%last10%')` без `regexp_replace`); `quantumTimeUtils.ts:1-53` + `quantumIndexBuilder.ts:34` (`[08:00, 20:45]` + `.slice(11,16)` без TZ).
> - **🔴 (б) Очередь `P0/P1/P2` (`Audit05`/`Audit10`):** **P0** **`/#lounge-display` битая ссылка** (`ClinicBrandingAndSaveBar.tsx:55`, `SettingsClinicTab.tsx:266` → открывает `#shift` CRM на ТВ в холле! `waitingLoungeSignage.test.ts:112` консервирует баг); **P0** `dispatcherCore.ts:822`, `appointmentReminders.ts:346`, `recallCandidates.ts:269`, `dispatchWorker.ts:223` (не проверяют `is_blacklisted`/`DECEASED`/`merged_into_patient_id` при `status='active'`, нет перепроверки `appointments.status` в `processRow`); **P1** **`telephonyPatientLookup.ts:194` бесконечная саморекурсия** `findActivePatientByPhoneInTx`; `recallSyncService.ts:141,374` (нет `organizationId` в `WHERE`); `createNextStageAppointmentHandler` (без `enqueuePushSlotDelta`); `emergencyBookingCheck.ts:28-35` (`urgent` мимо overlap/blacklist); `appointmentStatusTransitions.ts:43-50` (`completed → arrived`); `portalAuthRoutes.ts:519-592` (2 TX, RAM IP limiter); `portalTelegramAuthRoutes.ts:127-145`; `bookingMutationService.ts:348-395` (full scan чёрного списка, `LIMIT 100`); `appointmentsHelpers.ts:48` (`"+03:00"`); `telephonySecurity.ts:27-29,186-194`; `rfVpbxRoutes.ts:288-307` (`verifySignature` стаб); `publicBookingSlotEngine.ts:900-909` (`503` на Дне 1); `PublicBookingPage.tsx:146-153` (logout не зовёт серверный `/api/portal/auth/logout`, `:719` обещает SMS или Telegram); `callerLookupService.ts:251-265,342-358` (7-digit коллизия, `arrived/in_treatment/no_show → "planned"`); `webhookBookingHandler.ts:77-105`; `inboxMessageSender.ts:165-176,201-208` (`scope:"service"`, дубль на `duplicate:true`); `deliveryPolicy.ts:292-308` (`Retry-After`); **P2** `bookingSlotsPeriodEngine.ts:11`, `IncomingCallPastHistory.tsx:30`, `RecallPatientRowCardActions.tsx:55` (`sm:min-h-[36px]`), `LeadCardContactBar.tsx:45` (`32×32px`), `appointmentValidationHelpers.ts:169`.
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit05`):** `0000` 4 GiST constraints; детерминированный lock-order расписания; частичный `UPDATE` `appointmentsUpdateQuery`; `portal` org/patient изоляция; `patientMergeExecutor` cycle check; `telephonySecurity` SSRF/timing-safe; Zero-PHI `detectMedicalSecrecyLeaks`; keyset workers; `PatientRecallsTaskCallCard:48` `44px`; Zero-PII `available-slots`; `dispatchWorker` `.unref()`. *(Ниже исправлены устаревшие строки `043/у`, `54-ФЗ`, `z-[9999]`, `1 клик`.)*
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 19923c1e2f`, `DocsSync-Wave35` / `Batch349` — `B338`, `B335`, `B330`, `B327`, `B328` ✅):*
> - **✅ `19923c1e2f` (`B338`, `14` ф., `6/6 mut`, `6/6 ×2`, `HEAD`) · `e8d2550b2a` (`B335`, `10` ф., `6/6 mut`, `AST=0`) · `93b890930c` (`B330`, `6/6 mut`) · `0048780df1` (`B327`, `8/8 mut`) · `e87d4c3d86` (`B328`, `10/10 mut`):** в `B338` очищены пустые реквизиты и случайные `DENTE`-строки в `11` файлах `portal/patientCabinet/*` (вкл. `clinicRequisitesHelper.ts`, `patientCareInstructionsEngine.ts`, `useCabinetCalculatedViews.ts`); добавлен `MIN(created_at) ASC, organization_id ASC` fairness в `findStaleRingingCallCandidateOrgs` (`telephonyCallLifecycleHandler.ts`), `cabinetThemeOverrides.css` (`0` hex/rgba/fallback на `11` темах); честный `webcalUrl: null` в `DoctorCalendarSyncLinks`, `YandexCalendarSyncsWidget`, `SettingsProfileYandexSection`; `SelfCheckinSignatureCanvas` переиспользует чернила/A4-экспорт `PublicBudgetSignaturePad` + `MutationObserver`, `AbortController` в `PublicConsentSignPage`, `ocean` `4.10:1` в `selfCheckinSignaturePreview.css`.
> - **🟡 Открыто (`Wave35`):** `cabinetLayout.css:3` + `cabinetThemeVariables.css:12` (`#eef2f6`, чинит `B350`); `var(--pc-*, #hex)` в WT у `B351`; `yandexMedicineYmlFeed.ts:215` (клон `extractCityFromAddress`, вынести в `@dental/shared`); **dev PG18 `dental` имеет `rolsuper=true, rolbypassrls=true`**; `packages/shared/src/schedule/iCalGenerator.ts` (`1f/3h` `webcal://`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`); строка таблицы ниже про `DirectTelephonyLauncher.tsx` устарела (`0` совпадений в `apps/web/src`, вход через `WorkspaceStudioOverlayHost.tsx` `#telephony`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B318`, `B316`, `B315` ✅):*
> - **✅ `54570ff029` (`B318`, `12` ф., `11/11 mut`, `4/4+3/3 ×2`) · `217de19966` (`B316`, `9` ф., `10/10 mut`, `5/5 ×2`) · `a11af6de86` (`B315`, `24` ф., `14/14 mut`):** **`yandexCalendar.ts` и `vk/botRoutes.ts` переведены на `resolveSafePublicOrigin`** (`crm.dente.app → 0/0`, `api webcal:// → 0/0` прод; закрыт P0 Host-header poisoning!), fail-closed `503` на отсутствующем VK confirmation (`webhookAuth.ts`, `channelVk.ts`), спокойные формулировки «Острая боль» в `IncomingCallCapsuleBar.tsx`/`incomingCallUtils.ts`; серверный SSOT `buildConsentShareLegalCopy` для `15` видов согласий в `PublicConsentSignPage.tsx`, theme-aware `PublicBudgetSignaturePad.tsx` (`#0f1e1b` для A4 PDF) и `publicBudgetClient.ts → ""`; очищены `recallMessageContentBuilder.ts` и `consentCatalogData.ts`.
> - **🟡 Открыто (`Wave33`):** `packages/shared/src/schedule/iCalGenerator.ts` (`1f/3h` `webcal://`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`); `4-State PNG` в тихом окне `24 экрана`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B294`, `B296`, `B300`, `B308`, `B306`, `B303` ✅):*
> - **✅ `4a9d8c10e8` (`B303`, `17/17 mut`, `HEAD`) · `46c152cbf2` (`B306`, `12/12 mut`) · `44eecfd049` (`B300`, `9` ф., `12/12 mut`, `6/6 ×2`, `12/12` regress) · `1076a0427b` (`B294`, `10` ф., `8/8 mut`, `5/5 ×2`) · `beaeb57f12` (`B296`, `10/10 mut`) · `52d01520d5` (`B308`, `10/10 mut`):** в `B303` `calendarSyncRoutes.ts:26,90,252,287` переведён на `resolveSafePublicOrigin` (`webcalUrl`), очищены фантомные имена в `DoctorCalendarSyncLinks`, `MobileCheckinHeader`, `PublicBudget*Card` и успокоены Cito-алерты `TelephonyDrawerSomaticAlerts`/`IncomingCallQuickBookingSection`; в `B306` очищен `PublicConsentSignPage.tsx`; в `CallAudioPlayer.tsx` и `TelephonyStudioModal.tsx` добавлены `AbortController` и повтор `Idempotency-Key`, убран `.strict()` баг `patientId: null` (`400`), проброшен `clinicTimezone` в телефонию и `patientReliability.ts`/`telephonyCatalogData.ts`, сняты фантомные названия/hex и **`--rose-surface|--rose-ink` → `0/0`**; `IncomingCallerCardCompact.tsx` переведён на спокойные алерты, `useLoungeQueueState.ts` получил `AbortController` и сброс на смене сессии; `PublicWarrantyVerificationPage.tsx` (`AbortController`, `clinicTimezone`, WCAG, склонения), `clinicTimezone` в `/api/public/warranty*`, лимит `5/мин` (`rateLimit.ts:82-83`).
> - **🟡 Открыто / Blast-Radius (`Wave31`):** **`apps/api/src/routes/yandexCalendar.ts:739,834`** всё ещё собирает `webcal://${host}` без `resolveSafePublicOrigin` (найдено сканом `Wave31`!); **`B310` Blast-Radius:** `patientReliability.ts:137-143` (`null → 0`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`); **4-State PNG** в тихом окне `24 экрана`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B283`, `B278`, `B286`, `B270`, `B274` ✅):*
> - **✅ `a8ac398881` (`B283`, `9/9 mut`, `11/11 ×2`, `@dental/shared` rebuilt, `HEAD`) · `bc1dc2168e` (`B278`, `15/15 mut`, `9/9 ×2`) · `8cf8ca06fd` (`B286`, `10/10 mut`, `53/53` regress) · `1e67f145aa` (`B270`, `10/10 mut`) · `b2a631dcfc` (`B274`, `11/11 mut`):** `PatientFinancialSummary.{balanceRub,debtRub}` widened до `number | null`, `IncomingCallerCardCompact`/`IncomingCallerFinancialStatus`/`TelephonyDrawerFinancialAndUpcoming` выводят `"Не рассчитан"` + runtime-гард `isCallerLookupResult`; **`dente-clinic.ru` в `apps/api/src/routes/integrations/` → `0/0`** (`1f/1h` demo seeder `insuranceIntegrationsSeederModule.ts:286`); `useMaxSettings` синхронизирует статус ошибки, `useRecallHubActions`/`recall*Api` поддерживают `AbortSignal` при размонтировании, `useLoungeQueueState` сбрасывает `clinicDisplayName → null` на пустой клинике, `ClinicBrandingProvider`/`WaitingLoungeSignage`/`LoungeHeader`; **`function extractHttpStatus` в `apps/web/src` → `0/0`** (`getErrorStatus` SSOT), `4` API-парсера без сырых `"Сервер ответил <status>"`.
> - **🟡 Открыто (`Wave29`):** `telegramCareRequestsAndCallbacks.ts:165,205` (`actorUserId: null`, единственный остаток в `apps/api/src/routes/`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B263`, `B264`, `B268` ✅):*
> - **✅ `7e54df82c6` (`B263`, `19` ф., `10/10 mut`, `5/5 ×2`, `30/30` regress) · `585c54076b` (`B264`, `10/10 mut`, `7/7 ×2`) · `066e3b86b1` (`B268`, `5/5 mut`, `74/74 ×2`):** единый `readJson` SSOT без побочных `showToast`/`null as T`, `function extractHttpStatus` в `apps/web/src` → **`0/0`** (`getErrorStatus` SSOT); `409 ClinicNameRequired` в `yandexMedicineYmlFeed`, `prodoctorovSlotsSync`, `publicBookingMutations`; `telegramPlanCloserRoutes` и `telegramReferralLoyalty` переведены на `issueStaffSession` + `FORCE RLS`.
> - **🟡 Открыто (`Wave28`):** `dente-clinic.ru` в `yandexMedicineYmlFeed.ts:187` и `prodoctorovSlotsSync.ts:276` (+ demo `insuranceIntegrationsSeederModule.ts:286`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B256` ✅):*
> - **✅ `703e02fd68` (`B256`, `8` ф., `10/10 mut KILLED`, `4/4 ×2`, `9/10` regress):** `CallerLookupService` возвращает `balanceRub: null` / `debtRub: null` / `"Не рассчитан"` при `null`/ошибке расчёта долга (без тихого `0`), переведён план на `BigInt` + проброс `RangeError`; `uisSmsChatQuotasQuery` бросает `RangeError` на дробные/отрицательные/unsafe `smsCostKopecks` (`= db` оставлен из-за `domain56CommunicationsFixer.test.ts:132-137`).
> - **🟡 Открыто (`Wave27`):** расширить `packages/shared/src/telephony/patientSummaryTypes.ts` и `IncomingCallerCardCompact` под `balanceRub: number | null` / `debtRub: number | null`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 1850ef0ff8`, `DocsSync-Wave26` — `B240`, `B251`, `B252` ✅):**
> - **✅ `a392fc753b` (`B240`, `17` ф., `12/12 mut KILLED`, `4/4 ×2`, `route-factories OK`):** `telephonyOutboundClients.ts`, `telephonyTransferClient.ts`, `streamingRecordingDownloader.ts`, `VkApiClient.ts` переведены с `AbortSignal.timeout` на `combineAbortSignals` (**`apps/api/src/` прод `AbortSignal.timeout` → `0/0`** реальных вызовов).
> - **✅ `902348276e` (`B251`, `12` ф., `12/12 mut KILLED`, `7/7 ×2`, `49/49` regress, `copy-slop 0/0`) · `1850ef0ff8` (`B252`, `17` ф., `11/11 mut KILLED`, `6/6 ×2`):** очищены тексты ошибок в `campaignPanel/*` (`useCampaignDataLoader`, `useCampaignExecution`, `useCampaignPanel`), `useGuestLabPortalState`, `useCommunicationConsents`, `useMaxSettings`, `useTelegramSettings`, `telegramPublicUrlDraft` (`apps/web/src/components/` `"Ошибка выполнения операции"` → **`0/0`**).
> - **🟡 Открыто (`Wave26`):** двойной таймер в `streamingRecordingDownloader.ts:118,216` (`combineAbortSignals(timeoutMs)` + `{ requestTimeoutMs: timeoutMs }`); `campaignPanel/types.ts:116-137` (**`2` красных тоста подряд** + клон `extractHttpStatus`), `campaignPanel/index.tsx:48`, `useCampaignDataLoader.ts:53`, `deliveryConsole/constants.ts:60-79` (`extractHttpStatus` — `6` клонов в `apps/web/src`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = d3ecc3352a`, `DocsSync-Wave20` — `B181` + `B170` + `B177` + `B184` + `B187` + `B190` ✅):*
> - **✅ `d3ecc3352a` (`Batch190`, `10/10 mut`, `54/54 PASS`):** `LeadMobileSheetContactCard.tsx` `#25D366 → #15803d` (`0` прод-хитов `#25d366`/`#25D366`).
> - **✅ `a300145a47` (`Batch187`, `5/5 mut`, `46/46 regress`):** `CommunicationsConversationsList.tsx:51,134` (`pCTA 2 → 1` при `isCompletelyEmpty && showDeliveryTools`). *В работе `B196`:* `DeliveryQueueList.tsx:47`, `useDeliveryEnqueueMessage.ts:36`, `DelimitedTileCard.tsx:70`.
> - **✅ `734960a86f` (`Batch181`, `16/16 mut`):** сняты легаси header-схемы `organizationid` в `telegram/telegramManagementRoutes.ts:128` и `whatsappModules/{mediaHandler,templateManager}Routes.ts` (`0` left в `apps/api/src/routes`).
> - **✅ `d721ba2f0d` (`Batch170`, `7` ф., `+1704/-1011`, `10/11 mut`, `FORCE RLS` M1, `39/39 + 6/6 ×2`):** монолит `portalPaymentsRoutes.ts` разбит **`1050L → 51L`** (`46` непустых строк) фасад + `5` ацикличных DAG-модулей в `apps/api/src/routes/portal/payments/` (`confirmSbpHandler.ts` `151L`, `confirmSbpSettlement.ts` `314L`, `createCardOrderHandler.ts` `231L`, `portalPaymentQueries.ts` `35L`, `sbpQrAndStatusHandlers.ts` `327L`, макс. `cognitive 180 → 41`); закрыт `ROT-058` unbounded select в `handleGetPaymentStatus` (`batch170PortalPaymentsParity6G.test.ts`). *`11` находок `B170` в работе `B185`.*
> - **✅ `f58e6f3176` (`Batch177`, `9/9 mut`):** `#0f766e` в `packages/shared/src/telephony/outcomeTypes.ts:36`.
> - **✅ `c3a26b9db8` (`Batch184`, `8/8 mut`):** `#25d366` в `apps/web/src/**/*.css` **`2 → 0`** (`mobileFeedSheet.css:45` + `oled` AA, `copilotHitlHeader.css:3`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = origin/main = e5b5ff0336`, `DocsSync-Wave17` — `B159 e5b5ff0336` ✅ + `Batch80`, `Batch74`, `Batch83`, `Batch60/65/69`):*
> - **✅ `e5b5ff0336` (`Batch159`, `10` ф., `+508/-120`, `13/13 mut KILLED`, `4/4 ×2`, `HEAD`):** **`3×` клона `channelLabels` объединены в SSOT `packages/shared/src/messaging/channelLabels.ts`** (обновлены `apps/api/src/services/bots/channelLabels.ts`, `apps/web/src/lib/channelLabels.ts`, `operatorHandoverService.ts`), `@dental/shared` пересобран (`tsc exit 0`), **`wave14MessagingBotsPortalsFixer.test.ts` снова `8/8 PASS`!** *В работе `Batch167`:* `3` дубля `"Телеграм"`, `aiPrivacyFirewall` 4-allowlist, `cloud-relay` `manifestSigner` `modelCapabilities`.
> - **✅ `6fc1b8c8f4` (`Batch80`, `15` ф., `+950/-117`, `8/8 mut`):** единый **`packages/shared/src/telephony/clinicInstantParsing.ts`** (`143L`) + PG18 `clinics.timezone` в `CallerLookupService`, `7` reminder-локалей дебрендированы + удалена тавтология `kk-KZ`/`uz-Latn-UZ`, `generateCareMemo` без `dente.ru` QR-фолбэка, `chatMessagingAutonomy.test.tsx:197` выровнен с UI `94bc55320bf`. *Хвост:* `generateAppointmentWhatsAppMessage.ts:204` (`«успешно подтверждена»`).
> - **✅ `5b984f34a8` (`Batch74`, `38` ф., `8/8 mut`):** `17` `cabinetStyles/*.css`, фикс специфичности **`html.dark:not([data-theme="light"])`** + `5` недостающих тем (`AA>=4.5:1`), последние `6` `--primary-rgb` → `0`. *Хвост:* `3` `border-color: var(--pc-primary, #0d9488)` фолбэка (`cabinetConsentsAndHotline.css:63`, `cabinetInvoices.css:88,128`).
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** онлайн-запись и телефония в `analytics/` переведены на `text-[var(--*-text)]` (`0/0` non-test!). *Хвосты:* `OnlineSelfBookingCard.tsx:20,23,35` (`teal-500`), `AdminTelephonyCard.tsx:53` (`«на прием»`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = de583b3e36`):**
> - **✅ `de583b3e36` (`Batch60`, `14` ф., `+1008/-99`, `77/77 ×2` без `--test-force-exit`, `17/17 mut KILLED`, `PASSED WITH SKIPS: gitleaks(бинарь-не-найден-в-PATH) check:i18n(no-i18n-staged)`):** `clinicTimezone`/offset/leap-year и PG-микросекунды в `patientUpcomingAppointmentResolver.ts`; удалены фейковый SBP URL и `DENTE` копирайт (`whatsAppChatTemplates.tsx`, `whatsappTemplates.ts`, `useWhatsAppChatLogic.ts`, `useWhatsAppPatientDetails.ts`, `useMobileMessengerLogic.ts`, `usePatientWhatsappSend.ts`, `useResolvedClinicalSummaries.ts`); `.unref()` `BroadcastChannel`/таймеров и гард `mediaSessionEpoch` (`callLineManagement.ts`, `callTransferAndDtmf.ts`, `telephonyAudioStreamManager.ts`, `telephonyCallSessionEngine.ts`, `telephonyStore.ts`); тест `batch60TelephonyUpcomingTzAndWhatsapp.test.ts` (`678L`). *В работе `Batch80`: `callerLookupService:376`, `patientLastVisitResolver`/`patientNextVisitResolver`/`messagingFormatters`, `6` локалей без `DENTE`, `patientCareInstructionsEngine` без `dente.ru`, `chatMessagingAutonomy:197`.*
> - **✅ `0ae91d9a5e` (`Batch65`, `14` ф., `+943/-488`, `7/7 mut`):** **`9 → 0`** `dente_whatsapp_bot_configs` `.limit(1)` в `whatsappModules/`, `whatsappWebhookRoutes`, `webhookAuth`, `messengerBridgeFactory`, `channelRouter`, `whatsappConnectionHub` (`connectWaba`) → SSOT **`apps/api/src/services/messaging/whatsappBotConfigSelector.ts`** (`updated_at DESC NULLS LAST, id ASC`); в `waveB2RouteFactoriesBatch2.test.ts:471` сохранён **`422 MarketingConsentRequired`** (`+201 service`). *Хвосты (в работе `Batch77` + `DDL 0365`):* `botConfigs.ts:46-57` дубль, `channelOverview.ts:35` & `connectionTestersRoutes.ts:196` без сортировки, DDL `UNIQUE (organization_id, provider)`. *`[ПРОВЕРЕНО: ЧИСТО]`*: `mediaHandlerRoutes:142`, `messageSenderRoutes:107,211` (`patients`/`communicationEvents`).
> - **✅ `c50dfc4691` (`Batch69`, `9/9 mut`):** закрыт fallback в `telegram/staffCockpit/cockpitService.ts` и `sanitizers.ts`.
> **Предыдущий срез (`2026-12-30`, `HEAD = d360033497`):**
> - **✅ `2b66bf51d6` (`Batch57`, `15` ф., `+999/-179`, `12/12 mut`):** `GET /api/bots/configs` возвращает массив **`whatsappConfigs[]`** (различение `cloud_api` vs `green_api`) + маска **`greenApiToken`**; подчищены `BotMessagePreviewCard.tsx`, `botZipGenerator.ts`, `MessengerBridgesSettingsCard.tsx`, `integrationsApi.ts`, `emrApi.ts`. *(Проверка `Scout 65f76c3b`: `clinic.example.com` в `10` non-doc файлах, `0` прод-утечек = `[ПРОВЕРЕНО: ЧИСТО]`.)*
> - **✅ `351f5b5443` (`Batch58`, `48` ф., `+50/-3095`):** портирован `backendPresetId` (закрыты `404`/`400` в `TelegramStudioModal ↔ /api/telegram/*`), **`git rm 40` мёртвых файлов** (`TelegramBotStudio.css`, `telegramBotPresets.ts`, `9` `botPresets/*`, `29` `styles/studio/botStudio*.css`), снят `BotTokenStep|` в `check-copy-slop.mjs`.
> - **✅ `a6c9b0805d` (`Batch51`, `14` ф., `127/127 ×2`, `12/12 mut`):** `clinicTimezone` во всей цепочке телефонии/ЗТЛ/портала (`BookingCalendarExport`, `BookingConfirmationDetails/View`, `DentalLabReadyInClinicModal`, `useLabOrdersModals`, `overviewDates`, `patientPortalEngine`, `useDrawerConfirmationActions`, `incomingCallConstants`, `useIncomingCallPopupController`); вычищены `DENTE`/`dente.ru/book`/`2026-09-01`/`Дежурный специалист`/`10:00`/`new Date()` и `|| 30`/`|| 5` в онбординге.
> - **Открытые хвосты (`2026-12-30`):** проверить `VkChannelPanel.tsx:239` (`Scout b7434746`) и очередь **`Batch80`** (`callerLookupService:376`, `patientLastVisitResolver`/`patientNextVisitResolver`/`messagingFormatters`, `6` локалей без `DENTE`, `patientCareInstructionsEngine` без `dente.ru`, `chatMessagingAutonomy:197`). *(`whatsappTemplates.ts:17,25,39-40,50` закрыт в `B60 de583b3e36`!)*
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = 2965c01f0a`):**
> - **✅ `7c6129ab09` (`Batch49`, `17` ф., `+1275/-1942`, `18/18 ×2`, `7/7 mut`):** `/api/bots/configs` и `/api/telegram/bot/verify` перенесены в живые `integrationsApi.ts` / `telegramApi.ts` / `MessengerBridgesSettingsCard.tsx` / `TelegramChannelPanel.tsx` / `TelegramStudioModal.tsx` (`git rm 9` сирот `BotOnboardingWizard`). **Остатки:** `omnichannelBots/botConfigs.ts:70` (`waConfigs[0]`), `botZipGenerator.ts:18` (`clinic.example.com`), `BotMessagePreviewCard.tsx:52-55`.
> - **✅ `f74319b59c` (`Batch42`, `15` ф., `+774/-198`, `78/78`, `10/10 mut`):** SSOT RFC 5545 ICS + `clinicTimezone` (`BookingCalendarExport.tsx`, `BookingConfirmationView.tsx`, `bookingCalendarExportUtils.ts`, `patientCabinetAppointments.ts`, `AppointmentsTab.tsx`, `OverviewCalendarButtons.tsx`, `OverviewNextAppointmentCard.tsx`, `OverviewTabView.tsx`), проброс `clinicTimezone` и удаление `@dente.ru` / `https://dente.ru/book` в `telephonyMessagingEngine.ts`. **Незакоммиченные доводки в worktree:** `overviewDates.ts:16` (`resolveClinicTimeZone`), `useDrawerConfirmationActions.ts:23,30` (`clinicTimezone`), `DentalLabReadyInClinicModal.tsx:38-48` (`clinicName` без `"DENTE"`). **Остаток:** `patientCareInstructionsEngine.ts:292,299,304` (`https://dente.ru/m/` и `https://dente.ru/memo/`).
> - **✅ `f6add7b72f` (`Batch43`):** убран повтор `"MAX"` в `apps/api/src/routes/max.ts` (`GET /api/max/status` `:412`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 53503f2cf8`, Batch 11: `263b1bab8b` + `c0522137a6` + `53503f2cf8` + Batch 10):**
> - **✅ `53503f2cf8` (Бот/TG XSS, прайс-оверрайды филиала, дебренд):**
>   * **`FaqZeroTokenResolver.ts`:** добавлено экранирование **`escapeHtml`** (закрыт XSS).
>   * **`PriceFaqPlugin.ts`:** добавлен SSOT **`loadClinicServicePriceOverrideMap`** (`clinicServicePriceOverrides` с учётом филиала `clinicId` и `isActive`).
>   * **`telegramManagementRoutes.ts`:** передача реального `clinicName` из PG18 в **`createDenteTelegramLinkCode`**.
>   * **`telegramStatusService.ts`**, **`digestTimeAndKeyboard.pure.ts`**, **`clinicalCareInstructions.ts`:** очистка остатков `"DENTE"` (на `"CRM"` / `"CRM клиники"`), правки форматирования/инструкций (`priceFaqAndTelegramHtmlSecurity.test.ts`, `telegramBotHostingService.test.ts`, `telegramStaffCockpit.test.ts`, `rt4SecurityHardening6G.test.ts`).
> - **🟡 Открытые остатки TG / triage (проверено на диске `2026-12-29`):**
>   * `apps/api/src/services/telegram/staffCockpit/cockpitService.ts:266,442,699,773` (`"DENTE CRM"` / `"DENTE"`).
>   * `apps/api/src/services/telegram/staffCockpit/digestModules/digestOpsFormatters.pure.ts:148` (`"DENTE CRM"`).
>   * `apps/api/src/services/telegram/presets/clinicalFaqPresets.ts:356` (`"DENTE CRM"`).
>   * `apps/api/src/routes/telegram/telegramRuntimeResolver.ts:86` (`"DENTE"`).
>   * `apps/api/src/routes/telegram/wizards/postOpEmergencyWizard.ts:184` (в `phantom-actor-fallback` `4 > 2`: `label ? \`Клиника «${label}»\` : "Клиника"`).
>   * **ALL CAPS `"КАТЕГОРИЧЕСКИ НЕ ГРЕТЬ"`:** `TelegramRedFlagDetector.ts:94,225`, `triageScreenPresenter.ts:77` (и 3 теста: `triageService.test.ts:170`, `telegramInteractiveTriage.test.ts:103`, `telegramPostOpEmergency.test.ts:47`).
>   * `TelegramVoiceIntakeService.ts` (`588L` на диске / `627L` в отчёте, кандидат `/decomposer`), `triageService` статические цены (`tierPrices` вне `presets.ts`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `5a1d8228ac` + `49657c08fe` + `55f80a2039` + `743b2c0786` + `b1f49443f6` + `ca40026d48` + `ffc0a91cc7` + `2da1607bd0`):**
> - **✅ `5a1d8228ac` + `55f80a2039`:** `MAX Мессенджер` в `BotTokenStep.tsx` и `channelOverview.ts` *(но `BotOnboardingWizard`/`BotTokenStep` имеют `0` прод-вызывающих — кандидат на 2FP `git rm` после сверки `1faa7510`; живой `#settings/integrations` монтирует `MaxChannelPanel`!)*.
> - **✅ `49657c08fe` + `743b2c0786` + `ca40026d48` + `2da1607bd0`:** проброс `clinicName`, **`0` брендов `DENTE:`** в outbox/dispatch/6 TG-модулях (`telegramOutboxMessages`, `telegramOutboxDelivery`, `webhookMessageDispatch`, `freeTextRouter`, `triageWizard`, `intercomStaffNotifier`, `staffScheduleFormatter`, `telegramCareRequestsAndCallbacks`, `telegramReplyWizards`, `appointmentBookingWizard`, `postOpEmergencyWizard`), введён **SSOT `resolveTelegramClinicLabel`** (`telegramUrlHelpers.ts`), убраны OTC-упоминания в `clinicalCareInstructions.ts`.
> - **✅ `b1f49443f6` + `ffc0a91cc7`:** живые цены PG18 804н в `triageService` (`loadTriageLivePriceOverrides`, `TRIAGE_804N_CODE_MAP`), честный префикс `lock:`, `fs.promises` + allowlist для фото, **`escapeHtml`** в 8 bot/TG-сервисах (`OnlineBookingPlugin`, `PriceFaqPlugin`, `ReviewCollectionPlugin`, `ServiceReminderPlugin`, `TelegramVoiceIntakeService`, `planMessagePresenter`, `careTemplates`, `familyAndChurnManager`), **`PriceFaqPlugin`** (intent/discount/Day1), детерминированный `ORDER BY` в `pickExactServiceByCodes`.
> - **🟡 Открыто:** `FaqZeroTokenResolver.ts:375-391` (`escapeHtml`), `PriceFaqPlugin` без `clinicServicePriceOverrides`, `TelegramVoiceIntakeService.ts` (`588L` на диске / `627L` в отчёте, кандидат `/decomposer`), `triageService` статические цены (`tierPrices` проверить вне `presets.ts`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `52168e2282` + `47187a5c14` + `2005eec6cc` + `fa2cdf3c`/`237997da` in worktree):**
> - **✅ `52168e2282` + `47187a5c14` + `2005eec6cc`:** из `specialtyBotScenarios.ts` и `clinicalFaqPresets.ts` вычищены `15%` скидка, `24h`, OTC-бренды и `100%` безболезненность; из `triageService/presets.ts` и `triageScreenPresenter.ts` убраны страны и `DentElite`.
> - **🟡 Открыто / незакоммичено на диске:** `triageScreenPresenter.ts:47,240,258,276,472` (бренд `DENTE`), статические цены в `triageService/presets.ts`, `BotTokenStep.tsx:87,90,216,218` (на диске уже `"MAX Мессенджер"`, uncommitted diff `237997da`), `patientDualNamingEngine.ts` (uncommitted diff `fa2cdf3c`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `7a1a1fe36b` + `5d29405c8f` + `bdc04628d0` + `59b53248f0` + `79999bd408`):**
> - **✅ `7a1a1fe36b`:** `dente:location → dente:map`, очистка фейковых метрик `BotSourceExporter`/`clinicalFaqPresets`, унификация `2` TG-форматтеров.
> - **✅ `5d29405c8f` + `79999bd408`:** SSOT специальностей **`doctorSpecialtyLabels.ts`** + `formatDoctorSpecialtyLabelForCda`/`SPECIALTY_LABELS`; `BookingConfirmationView.tsx` → `"Запись создана"`.
> - **✅ `bdc04628d0` + `59b53248f0`:** вычищены фейковые TG-биографии/`DENTE`/`iTero`/`DENTE VIP` и обещания «пожизненной гарантии» в портале/пресетах/смете. **Открыто:** `specialtyBotScenarios.ts:301,321,463` (`Нурофен`/`Асепта`/`Скидка 15%`), `portalOdontogramRoutes.ts` (рассинхрон гарантии имплантов `10 лет` vs `5 лет` vs `24 мес`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 8aa72932a5`, Batch 7):**
> - **✅ `173acb0f5d`:** TG Mini App использует `users.specialties` (`formatDoctorSpecialtyLabelForWebApp`) и реальное имя TG-гостя (`telegramWebAppSessionHandlers.ts` + `telegramReferralLoyalty.test.ts`).
> - **✅ `1551d94293`:** починены `4` мёртвых TG triage callback и фейк-цены (`specialtyBotScenarios.ts`, `triageKeyboardBuilder.ts`, `triageScreenPresenter.ts`, `planMessagePresenter.ts` + `telegramBotPresetsEngine.test.ts` / `triageService.test.ts`).
> - **✅ `ea7d79606e`:** закрыт `consents` share-link BOLA (проверка `patientId` в `org` до подписи/`origin` в `consents/index.ts:199-209`), проверка `referral` пациента до `PUBLIC_ORIGIN`, проброс `createdById` (`loyaltyReferralRoutes.ts`).
> - **✅ `93532eb647` + `cdcabd6f28`:** очистка секретов в логах `publicOrigin.ts`, вычищен `dente.clinic` в `5` API-сервисах (`botConfigs`, `BotSourceExporter`, `templateRenderer`, `cockpitService`, `digest*`), allowlist `@BotFather` в `.env.example` шаблоне `BotSourceExporter.ts`.
> - **✅ `31704348da`:** снят `"default"` fallback в `usePatientReplyAlertsFeed.ts`. *(Примечание: ниже в архивных абзацах документа сохраняются исторические упоминания `:88` `043/у` и `:145` `804н`.)*

> ⚠️ ВЫСШАЯ КОНСТИТУЦИЯ (THE SUPREME LAW): [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) и [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md).
>
> 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1 И ГЛАВНЫЙ АКЦЕНТ СИСТЕМЫ:
> Соло-врач (1–2 кресла, субаренда, ИП/самозанятый) и небольшая клиника (1–3 кресла).
> До сетевых холдингов нам ещё расти и расти! Телефония и портал не должны вторгаться в стерильную зону врача у кресла. При звонке всплывает компактная верхняя плашка (Top Ambient Event Capsule) без блокировки рабочего стола.
>
> 🛑 ЗАКОН ОТСУТСТВИЯ ТУПИКОВ (ZERO DEAD-ENDS — МАНДАТ 8n):
> Входящий звонок или регистрация пациента через портал не блокируют и не сбрасывают текущие черновики врача/администратора.

> 🧭 **Navigation:** [🗺️ Master Documentation Index (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Documentation Knowledge Hub (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
> Canonical Authority: Mandates 8, 8c, 8e in [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md) and [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md).  
> Related Documents: [INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) • [BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md) • [WAREHOUSE_AND_SUPPLY.md](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md) • [CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md) • [DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md).

---

## 🎧 1. IP-телефония: АТС Webhook и WebSocket шина

Интеграционный шлюз DENTE поддерживает облачные АТС (Mango Office, Zadarma, UIS / CoMagic, Яндекс Телефония) в реальном времени связывая входящие вызовы с картотекой пациентов и софтфоном.

### 1.1. Вебхук входящего звонка (`apps/api/src/routes/telephony/index.ts`):
* Маршрут: `POST /api/telephony/:organizationId/webhook`
* Контракт полезной нагрузки:
  ```typescript
  interface TelephonyWebhookBody {
    event: "ringing" | "answered" | "ended";
    from: string;       // Номер звонящего (например, "+79991234567")
    to: string;         // Входящий номер клиники
    call_id?: string;   // Уникальный ID сессии АТС
  }
  ```
* Пайплайн сопоставления:
  1. Очистка номера от спецсимволов: `rawPhone.replace(/\D/g, "")`.
  2. Поиск пациента по суффиксу из последних 10 цифр (`ilike(patients.phone, '%${suffix}')`).
  3. Мгновенная диспетчеризация события `TELEPHONY_INCOMING_CALL` через `wsBroker.broadcastToOrganization(organizationId, payload)`.

### 1.2. WebSocket контракт (`TELEPHONY_INCOMING_CALL`):
```json
{
  "type": "TELEPHONY_INCOMING_CALL",
  "payload": {
    "callId": "call-session-98412",
    "phone": "+79137704199",
    "patientId": "uuid-patient-or-null",
    "patientName": "Смирнова Анна Викторовна",
    "status": "ringing",
    "timestamp": "2026-09-04T12:00:00Z"
  }
}
```

---

## 🛡️ 2. Иммунитет стерильной зоны врача (Doctor Sterile Zone Immunity)

> Клинический инвариант (The Hammer Master Prompt Раздел VII & Фильтр изоляции ролей):  
> Врачебный экран (`VisitView` / роль `doctor`) — это стерильная зона. Врач у кресла в перчатках препарирует зуб или проводит хирургическую операцию. Любые всплывающие окна телефонии, неожиданные рингтоны или блокирующие экраны — это прямая угроза пациенту и врачебная диверсия.

### 2.1. Полная изоляция от звонков:
* **Кодовая гарантия (`IncomingCallPopup.tsx` и `TelephonyHeaderCapsule.tsx`)**:
  ```typescript
  // Doctor sterile zone immunity: on visit view or for doctor role, telephony never invades chairside
  const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
  const currentView = useAppStore((s) => s.currentView);
  const isDoctorMode = selectedWorkspaceRole === "doctor" || currentView === "visit";

  if (isDoctorMode) {
    // Софтфон полностью беззвучен и скрыт. Рингтон Web Audio API глушится намертво.
    return null;
  }
  ```
* Звонки АТС адресованы исключительно регистраторам, координаторам лечения и операторам колл-центра.

---

## 🛎️ 3. Всплывающий Ambient Banner для регистратуры (Zero Modal Lock)

Экран регистратора — зона многозадачности. Администратор одновременно общается по телефону, просматривает расписание и заполняет договор.

### 3.1. Запрет на блокирующий оверлей (Anti-Modal Barrier):
* Компоновка Dynamic Island Capsule: баннер входящего звонка выезжает сверху (`fixed top-3 sm:top-4 left-1/2 -translate-x-1/2`, слой в диапазоне `z-20..z-200`, без `z-[9999]`) в виде компактной плашки:
  `[ 🟢 Смирнова А.В. (+7 913 770-41-99) • Ответить | Сброс | ▾ ]`
* Категорически запрещен modal lock: нет затемняющего оверлея `fixed inset-0 bg-black/60`. Фокус ввода в текущей форме не сбрасывается, клавиатура не перехватывается.

### 3.2. Быстрые действия без потери данных:
* Быстрая запись (Quick Booking): создание черновика записи (`Острая боль / Экстренный прием` или стандартный слот). Категорически запрещено требовать обязательного выбора ассистента при создании записи (Мандат 8e).
* Боковая шторка карты пациента (Side Drawer): вызов карточки звонящего происходит во всплывающем Drawer без перехода по страницам и без размонтирования активной медкарты приёма.
* Esc-дисмисс: нажатие клавиши `Escape` закрывает шторку звонка, не сбрасывая соединение и не прерывая разговор.

---

## 📱 4. Пациентский портал саморегистрации (Mobile Self-Checkin)

Реализован в соответствии со стандартами Apple Health / iOS HIG ([`MobileSelfCheckinModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/MobileSelfCheckinModal.tsx) и [`SelfCheckinSomaticSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/SelfCheckinSomaticSection.tsx) / `somaticNorm.ts`). Обеспечивает бесконтактную регистрацию пациента в холле клиники со смартфона за 30 секунд.

### 4.1. Авторизация и подписание согласий ПЭП (63-ФЗ):
1. Беспарольный вход (Phone OTP): ввод номера телефона и проверочного кода.
2. 1-Клик подписание согласий ПЭП (63-ФЗ):
   * `ИДС-ТЕР-01` — Информированное добровольное согласие на терапевтическое лечение (ст. 20 № 323-ФЗ).
   * `ИДС-АНЕСТ-01` — Информированное согласие на местное обезболивание (карпульные анестетики).
   * `ПДН-152` — Согласие на обработку персональных данных (Федеральный закон № 152-ФЗ).
   * Кнопка «Подписать всё ПЭП (63-ФЗ)» проставляет валидный электронный штамп времени и цифровой след с кодом подтверждения в 1 тап.

### 4.2. Соматическая анкета: физиологическая норма по умолчанию (Mandate 8e):
* Принцип «Норма по умолчанию»: здоровая взрослая норма не требует ручного заполнения 50 полей.
* 1-Клик кнопка «Соматически здоров / физиологическая норма»:
  ```typescript
  // Заполняет профиль физиологической нормой:
  // Аллергий нет, кардиорисков нет, диабета нет, нарушений гемостаза нет.
  const normData = createPhysiologicalNormSomaticQuestionnaire();
  ```
* Пациент или врач отмечают только патологию (например, «Аллергия на пенициллин» или «Прием антикоагулянтов»).
* **Движок оценки рисков (`evaluateSomaticRisks`)**: автоматически формирует семантические алерты для врача у кресла (`allergy`, `cardio`, `hemostasis`, `pregnancy`).

### 4.3. Генерация талона с QR-кодом:
После завершения саморегистрации генерируется посадочный QR-код формата `CK-YYYY-XXXX`, который считывается 2D-сканером на стойке администратора, мгновенно меняя статус записи в расписании на «Пациент явился / в клинике».

---

## 🔗 5. Карта файлов и компонентов

| Назначение | Frontend компонент | Backend маршрут |
| :--- | :--- | :--- |
| **АТС Webhook & Events** | [`telephony/index.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/telephony/index.ts) | `POST /api/telephony/:orgId/webhook` |
| **Поиск пациента по номеру E.164 (CTI)** | [`useServerCallerLookup.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/telephony/incomingCallDataModules/useServerCallerLookup.ts) | `GET /api/v1/telephony/lookup` / `GET /api/telephony/lookup` |
| **Top Ambient Header Capsule** | [`TelephonyHeaderCapsule.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx) | `useTelephonyStore.ts` |
| **Студия телефонии и журнал звонков** | [`TelephonyStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/telephony/TelephonyStudioModal.tsx) | `WorkspaceStudioOverlayHost.tsx` (`#telephony`; прежний `DirectTelephonyLauncher.tsx` удалён) |
| **Ambient Call Popup (Регистратура)** | [`IncomingCallPopup.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/telephony/IncomingCallPopup.tsx) | `ws://localhost:4100/api/ws/telephony` |
| **SIP Софтфон Capsule** | [`TelephonyHeaderCapsule.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx) | `useTelephonyStore.ts` |
| **Self-Checkin Portal** | [`MobileSelfCheckinModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/MobileSelfCheckinModal.tsx) | `POST /api/portal/self-checkin` • `POST /api/portal/auth/verify-otp` |
| **Соматическая норма** | [`SelfCheckinSomaticSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/SelfCheckinSomaticSection.tsx) | [`somaticNorm.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/utils/somaticNorm.ts) |
| **Личный кабинет пациента**| [`PatientCabinetModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/PatientCabinetModal.tsx) | `GET /api/portal/me` • `POST /api/portal/consents/:id/sign` • `POST /api/portal/treatment-plans/:id/approve` |

---

## 🔒 6. Реестр устраненных дефектов Red Team (DEF-POR-01..07)

* DEF-POR-01 [ЗАКРЫТО]: Подписание согласий в киоске (`kioskCheckinHandlers.ts`) и в личном кабинете (`portalDocumentsRoutes.ts`) физически создает запись в таблице `generated_documents` (`status: "issued"`, `signatureSvg`, `issuedSnapshotSha256`, `organizationId`, `patientId`) и привязывает `documentId` к `patient_consents`. Документы отображаются в ЭМК врача.
* DEF-POR-02 [ЗАКРЫТО]: В `TreatmentPlanTab.tsx` убран хардкод `"123456"`, генерируется валидный электронный след ПЭП по 63-ФЗ (`ПЭП-63ФЗ-ВЕРИФИЦИРОВАНО:${Date.now()}`), сетевая отправка выбора тарифа и утверждения плана на `/api/portal/treatment-plans/:id/select-tier` и `/api/portal/treatment-plans/:id/approve` с передачей Bearer-токена.
* DEF-POR-03 [ЗАКРЫТО]: В `useCabinetConsentSigning.ts` устранена клиентская песочница, внедрен реальный `fetch` к `/api/portal/consents/:consentId/sign` с Authorization Bearer токеном.
* DEF-POR-04 [ЗАКРЫТО]: Сироты `useSelfCheckinPhoneAuthState.ts` и `SelfCheckinOtpVerification.tsx` физически удалены из репозитория через `git rm`. Единый SSOT телефонной маски перенесен в `useMobileSelfCheckinState.ts`.
* DEF-POR-05 [ЗАКРЫТО]: В `productionUiPurity.test.ts:28` ссылка на файл исправлена на канонический `PublicBookingPage.tsx`.
* **DEF-POR-06 [ЗАКРЫТО]**: Формат талона киоска саморегистрации синхронизирован с приёмником регистратуры `documentsReceptionQr.ts` (`DENTE:CHECKIN:v1|...`).
* DEF-POR-07 [ЗАКРЫТО]: Из `demoTreatmentPlan.ts` и `patientPortalTypes.ts` полностью удален сленг «804н», заменен на чистый `serviceCode`.
* DEF-POR-08 [ЗАКРЫТО]: `extractPortalPatient` переведён в `async` с обязательной проверкой отзыва токена в PostgreSQL (`isPortalTokenRevokedInDb`) и в WebSocket-рукопожатии (`websocket.ts`), что исключает обход logout при холодном кэше/перезапуске.
* DEF-POR-09 [ЗАКРЫТО]: `POST /api/portal/payments/confirm-sbp` требует валидный UUID `Idempotency-Key`; генерация СБП НСПК в `portalPaymentsHelpers.ts` и `patientCabinetSbpEngine.ts` использует канонический `SbpQrEngine` без фиктивного `bank=100000000111&crc=84A2` и передаёт `qrId` в банковские диплинки.
* DEF-POR-10 [ЗАКРЫТО]: `PatientCabinetModal` рендерит дочерние модальные окна (`MobileSelfCheckinModal`, `TaxDeductionCertificateModal`) как сиблинги без размонтирования состояния вкладок (`Max Modal Depth = 1`), убран хардкод `"7701234567"` / завышенный `zIndex`, а `documentsTaxCertificate.ts` фильтрует платежи строго по `paidAtIso`.
* DEF-POR-11 [ЗАКРЫТО]: `CabinetImagingTab` выполняет реальную загрузку с `/api/portal/scans/:id/download` (или PNG/SVG Blob fallback с `URL.revokeObjectURL`) и изолирует SVG-градиенты через `useId()`; `useTelegramPortalCabinet` отправляет `Authorization` + `x-telegram-init-data` и откатывает подтверждение визита при `!res.ok`, а `CabinetTaxSheet` строит годы `[year, year-1, year-2]` с мобильными тач-контролами `>= 44px`.
* DEF-POR-12 [ЗАКРЫТО]: В `publicBudgetRoutes.ts` и `portalDocumentsRoutes.ts` для аудита используется проверенный `request.ip` вместо сырого `x-forwarded-for`; в `PublicBudgetSignPage.tsx` консолидированы эндпоинты `/api/v1/public/budgets/:token/*`, убраны `unescape`, `crypto.randomUUID` (заменён на `generateUuidV7`) и `disabled` блокировки на кнопках.

---

## 🔒 7. Реестр устраненных дефектов телефонии и софтфона Red Team (DEF-TEL-01..06)

* DEF-TEL-01 [ЗАКРЫТО]: Стерильная зона врача в `useTelephonyRealtime.ts`: входящие звонки по сокету блокируются не только на приёме (`visit`), но и на всех клинических экранах (`["visit", "odontogram", "periodontics", "xray", "radiology", "cbct"]`), а также при совпадении хэша URL (`#odontogram`, `#visit`, и др.) и роли врача (`doctor`).
* DEF-TEL-02 [ЗАКРЫТО]: Ликвидирован параллельный/дублирующий WebSocket в `WorkspaceTopBar.tsx:105-131`. Единственным SSOT является `useTelephonyRealtime`, сохраняющий номер клиники (`virtualNumber`) и маркетинговые UTM-метки.
* DEF-TEL-03 [ЗАКРЫТО]: В `telephonyCallLifecycleHandler.ts:168` устранен пустой `catch {}`. Добавлено логирование с уровнем предупреждения: `request.log.warn({ err }, "[Telephony] Lead creation error")`.
* DEF-TEL-04 [ЗАКРЫТО]: В `StatusBlockTelephony.tsx` устранена тупиковая кнопка «Вызовы» (Zero Dead-Ends, Мандат 8n), клик открывает студию телефонии и софтфон через `#telephony`.
* DEF-TEL-05 [ЗАКРЫТО]: В `useServerCallerLookup.ts` ликвидирован избыточный сетевой CTI фолбек, запросы направляются напрямую в канонический эндпоинт `/api/telephony/lookup` (с сохранением алиаса `/lookup-caller`).
* DEF-TEL-06 [ЗАКРЫТО]: 4-State Visual Proofs сняты на живом сервере и лично осмотрены:
  * ☀️ PC Light (1440x900): [`01_telephony_incoming_call_pc_light_1440x900.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/telephony/01_telephony_incoming_call_pc_light_1440x900.png) (168 КБ)
  * 🌙 PC Dark (1440x900): [`02_telephony_incoming_call_pc_dark_1440x900.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/telephony/02_telephony_incoming_call_pc_dark_1440x900.png) (140 КБ)
  * 📱 Mobile Light (390x844): [`03_telephony_incoming_call_mobile_light_390x844.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/telephony/03_telephony_incoming_call_mobile_light_390x844.png) (144 КБ)
  * 📱 Mobile Dark (390x844): [`04_telephony_incoming_call_mobile_dark_390x844.png`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/telephony/04_telephony_incoming_call_mobile_dark_390x844.png) (143 КБ)
  * Ликвидированы сироты: `scripts/TelephonyFloatingWidget.original.tsx` и `apps/web/src/appHelpers/telephonyHelpers.ts` (`git rm`).
* DEF-TEL-07 [ЗАКРЫТО]: Добавлены реляционные колонки `provider_call_id` и `provider_name` в `communication_events` с уникальным индексом `(organization_id, provider_call_id)`. В `telephonyWebhookEndedService.ts` слепой `ilike` заменен на атомарный UPSERT (`onConflictDoUpdate`), исключающий дубликаты записей звонков при параллельных запросах.
* DEF-TEL-08 [ЗАКРЫТО]: В `telephonyEngine.ts` расширено окно проверки дрифта таймстампа с 300с до 3600с для завершенных звонков (`ended`/`missed`), что предотвратило ложное отбрасывание длительных разговоров (>5 минут).
* DEF-TEL-09 [ЗАКРЫТО]: Внедрен механизм авто-дропа зависших входящих звонков: на клиенте софтфона таймер переводит звонок в `missed`/`idle` через 90 секунд при отсутствии серверных событий; на бэкенде эндпоинт `/calls/cleanup-stale` закрывает вызовы в статусе `ringing`/`queued` старше 300 секунд.
* DEF-TEL-10 [ЗАКРЫТО]: В `CallAudioPlayer.tsx` и `telephonyRecordingStreamHandler.ts` исключен прямой рендер внешних URL в `<audio src>` и удалена передача токенов в GET query string (`?token=...`). Все записи стримятся через защищенный эндпоинт `/api/telephony/recordings/:eventId/stream` через blob URL с заголовком Bearer-авторизации и проверкой SSRF.
* DEF-TEL-11 [ЗАКРЫТО]: В `telephonyCallUpdateHandler.ts` устранен опасный фолбэк (бывшие строки 143-159), перезаписывавший последний звонок по номеру телефона при несовпадении ID. Обеспечена строгая изоляция клинических заметок регистратора.
* DEF-TEL-12 [ЗАКРЫТО]: В `callerLookupService.ts` реализован сквозной CTI-поиск по E.164, последним 10 цифрам и городским 7-значным номерам для таблиц `patients` и `crmLeads`.
* DEF-TEL-13 [ЗАКРЫТО]: В `telephonyWebhookHandler.ts` внедрено обязательное маскирование номеров телефонов в логах (`maskPhoneDisplay`) согласно требованиям 152-ФЗ.
* DEF-TEL-14 [ЗАКРЫТО]: Полная ликвидация спама в Копилот врача (`missedCallService.ts`). Изъят вызов `defaultCopilotStreamManager.broadcastProactiveAlert` с `urgency: "CRITICAL"` и категорией `clinical_alert` при пропущенных звонках АТС (Мандаты 8e, 8v: пропущенный вызов — операционная задача регистратора со SLA 60с, а не клиническая тревога у кресла). Переписан тест-саботажник `missedCallTask.test.ts`.
* DEF-TEL-15 [ЗАКРЫТО]: Ликвидирован парсинг заметок регулярками `[call_id: ...]` и `ilike` в `telephonyCallUpdateHandler.ts`, `telephonyCallLifecycleHandler.ts`, `telephonyGatewayService.ts`, `telephonyWebhookEndedService.ts`. Поле `message` в `communication_events` очищено от служебного мусора и хранит только чистый человеческий текст. Идентификация и дедупликация звонков переведены строго на индексированную колонку `providerCallId`.
* DEF-TEL-16 [ЗАКРЫТО]: В `phoneNormalization.ts` функция `isValidRussianPhone` доработана для полной поддержки географических городских кодов РФ (ABC зоны 3xx, 4xx, 8xx: Москва 495/499, СПб 812, Екатеринбург 343, Казань 843 и др.) наряду с мобильными кодами DEF (9xx). Покрыто тестами в `strings.test.ts`.
* DEF-TEL-17 [ЗАКРЫТО]: В `initiateOutboundCall.ts` и `telephonyOutboundHandler.ts` снята блокировка набора коротких внутренних номеров персонала: разрешен исходящий вызов на 3-значные SIP Extensions (100–999).
* DEF-TEL-18 [ЗАКРЫТО]: В `telephonyMissedCallsHandler.ts:30` ликвидирован non-null assertion `!` при составлении фильтра статусов звонков (Мандат 8be).
* DEF-TEL-19 [ЗАКРЫТО]: В `telephonyEngine.ts` ликвидирована мульти-тенантная дыра: `resolveWebhookOrgId` проверяет существование `routeOrgId` в таблице `organizations`; при поиске клиники по номеру телефона устранен слепой `.limit(1)`, внедрена проверка коллизии нескольких организаций (при совпадении телефонов филиалов возвращается `null` для предотвращения подмены тенанта).
* DEF-TEL-20 [ЗАКРЫТО]: В `callerLookupService.ts` расчет остатка активного плана лечения переведен строго на копеечные поля `treatmentPlanItemsNew.priceKopecks` и `discountKopecks` с форматированием через `formatKopecksToRub` из `@dental/shared/src/money.ts` (Мандат 8bm); устранен слепой `.limit(1)` в поиске пациентов по номеру телефона, возвращается список семейных карточек `familyMembers`.
* DEF-TEL-21 [ЗАКРЫТО]: В `TelephonyStudioModal.tsx`, `initiateOutboundCall.ts` и `captureLeadFromIncomingCall.ts` добавлен заголовок `Idempotency-Key` (UUID) для защиты от повторных списаний/мутаций при сетевых сбоях (Мандат 8bo).
* DEF-TEL-22 [ЗАКРЫТО]: Ликвидированы «двойные двери» в маршрутизации: `apps/api/src/routes/telephony.ts` преобразован в чистый barrel re-export канонического `apps/api/src/routes/telephony/index.ts`, зарегистрированы симметричные роуты `/outbound` и `/outbound-call`. В `missedCallService.ts` вызовы `console.warn` заменены на структурированный логгер fastify/pino.


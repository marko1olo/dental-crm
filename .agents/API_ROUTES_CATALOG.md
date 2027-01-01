# 🛣️ Fastify API Routes Catalog & Highway Architecture — DENTE Dental CRM

> **Срез `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B470`..`B493` ✅):**
> - **✅ Живой скан `allowClinicTokenWithoutStaff: true` (non-test `git grep`):** `c84856343a` (`101/127`) → `0d63a15986` (`19/22`) → **`HEAD = 086724dfbe`: `18 ф. / 21 х.`** (`B483` перевёл `marketingPromoHandlers.ts` на `requireStaffToken: true`; с тестами `+5 ф. / 5 кодовых хитов + 1 коммент`).
> - **✅ Ключевые изменения маршрутов `Wave49`:**
>   * **`B470` (`b62ab094bb`):** добавлен минимальный pre-PIN **`GET /api/auth/staff-directory`**, **2FP-удалён `GET /api/settings/clinic`**, `connectionTesters` и `PUT uiPreferences` (`bodyLimit 32KB`) → `requireStaffToken`.
>   * **`B486` (`c1f0fd69f0`):** **`CopilotSettingsModelRouting` смонтирован (`AiAndVoiceSection.tsx:15,504`)** → `only_unmounted_ui_callers 2 → 0` (`check-route-callers --live EXIT 0` на `c1f0fd69f0`, `multipleImplementations = 221 < MAX = 222` в `:1053`).
>   * **`B487` (`54912773ee`):** `hasMore`/`truncated` на лимите `1000` приёмов (`appointmentsQueryRoutes.ts:225-228,269-270`). **`B489` (`c0e7294a1c`):** `POST /api/onboarding/v2/complete` с `idempotencySelfManaged: true`. **`B480` (`6dbd1d6103`):** `Idempotency-Key` `required_header` на `leadConversionRoutes`. **`B491` (`211fefe778`):** `egiszRoutes` stale-JWT 2-слойная проверка, агрегаторы UUID/limit 100. **`B493` (`2e9bc244d8`):** `prodoctorov_sync_exports` запись вынесена из `READ ONLY TX`.
> - **⚠️ `T.A.R.S.`:** **`/api/pricelist/seed-baseline-804n` ЖИВОЙ** (`onboardingStore.ts:396`, `routeHandlers.ts:206-215`). Открыт хвост `inviteRoutes.ts:57` (`scope: "service"`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B440` `2bc469605c` ✅, `B441` `6bee23dd7d` ✅, `B445` `68242e9c26` ✅, `B447` `d8c606105e` ✅, `B452` `89e69ff5b0` ✅, `B453` `c84856343a` ✅):*
> - **✅ Срез `allowClinicTokenWithoutStaff: true` (non-test `git grep`):** `58209cc9f0` (`180 ф. / 256 х.`) → **`HEAD = c84856343a`: `101 ф. / 127 х.`** (`B445`: `15` ф., `B452`: `56` ф., `B453`: `10` ф.) → **`WT`: `20 ф. / 26 х.`** (`apps/api/src` incl. test: `HEAD 105 ф. / 132 х.`, `WT 24 ф. / 31 х.`).
> - **✅ Сохранены и обновлены контракты:** **`B453`** сохранил `GET /api/settings/branding` (`brandingRoutes.ts:14-31`, ТВ-табло + `stampUrl`) и `GET /api/licensing/status` (`licensingRoutes.ts:35-38`), подтвердил `registrar` `settings.read`/`finance.write`; **`B452`** сохранил `/mobile-companion/event`, `/asterisk/ami-event` и вебхуки; **`B440`** ввёл `409 RefundInProgress` (`cashboxRefundRoutes.ts:146`), Tochka `202 refund_pending`, `depositSource`, `sbpOperationId` в ленте и `BigInt` JSON фикс; **`B441`** закрыл RBAC прибыли на `GET /api/expenses/summary`.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B439` `89d98433e1` ✅, `B444` `078eff533b` ✅, `B448` `da5cd24a94` ✅, `B442` `4d62d01a86` ✅, `B443` `58209cc9f0` ✅ + `Audit25-RO`):*
> - **✅ Закрыто в `Wave45`:** `B448` (`da5cd24a94`, `39` роутов переведены на `requireStaffToken`, `64 URLs 401 StaffAuthRequired`; `git grep` non-test `allowClinicTokenWithoutStaff: true`: `da5cd24a94` = `182 ф./263 х.` [узкий фильтр `B448`: `165/209`], `HEAD = 58209cc9f0` после `B443` `5×` в `signingAndEvidenceRoutes` = **`180 ф./256 х.`**, WT с `B449`/`B453` = **`111 ф./129 х.`**); `B442` (`cloud-relay` rate-limit на `/health?clinicId=` и `checkout/partner`); `B439` (SSRF canonical, LAN `requireStaffToken`, `crm_call_batch`); `B444` (Lease DTO `.strict()`, `routeResolver` deep-links).
> - **🔴 Остатки / `Audit25-RO`:** `templateRenderAndPreviewRoutes.ts:182`, `agentC1C4Routes.ts:91`, `documents/{html,pdf,query}.ts` (`extractPortalPatient`), `agentSessionRoutes.ts:74-141`, **`modelManifestClient.ts:29,84,526`** (`3` живых роута `aiModelsSyncRoutes.ts:31,79,112` без UI-вызывающих), `syncAdminRouteHandlers.ts:109` (`"quarantined"`, `B450` WT), `PUT /api/settings/clinic/fiscal` (`agentSign`, `B451` WT), `cashboxLedgerStage.ts:292` (`ReferenceError` в `HEAD`, фикс в `B440` WT), `communicationRoutes/**` (`HEAD` `9/9 true`, WT `B453`: `4 false / 5 true`), `loyaltyModules/*` (`HEAD` `5/5 true`, WT `B449`: `5/5 false`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 26302e1b09`, `DocsSync-Wave44` — `B436` `7459eb43dd` ✅, `B438` `26302e1b09` ✅, `B434` `d90f4e5777` ✅, `B431` `a8adaa7b80` ✅ + `Audit13`/`21`/`23`):*
> - **✅ Закрыто в `Wave44`:** `B436` (`POST /api/ai/models/network-online` → `agent.write`, pinned keyset cursor в `agentSessionRoutes`, RBAC-до-`jti` в `speechLive`); `B438` (`syncIdempotencyRecords` `"quarantined"`, `TENANT_ENTITY_ID_COLLISION`, `expectedFencingEpoch`); `B434` (3-фазный CryptoPro sign idempotency, TG `256KB` + VK SHA-256 replay skip); `B431` (walk-in SBP QR `patientId`, `501` manual refund).
> - **🔴 Открыто (`Audit13`/`14`/`21`/`23` + `B436`):** `allowClinicTokenWithoutStaff: true` (`316` хитов / `221` ф., `46` `false`/`40` ф., `6` defs — `Audit14`); `agentSessionRoutes.ts:108-127` (мёртвые test-only fallbacks) & `:269` (`id::text ILIKE` без `pg_trgm`, → `B447`); `syncAdminRouteHandlers.ts:112` (пропускает `"quarantined"`, `B438` tail); `GET /api/expenses/summary` (`finance.read` мимо `analytics.pnl`, `Audit17`); `cloud-relay /health?clinicId=` oracle без rate-limit & `checkout/partner` rate-limit (`Audit21`); `9` `communicationRoutes/**` `clinicToken` (`Audit21`); `domainCatalog` `migration_list_watermarks → cutover` (`Audit13`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = d537a48410`, `DocsSync-Wave38` / `Batch383` — `B367`, `B369`, `B372`, `B374` ✅ поверх `Wave37`):*
> - **✅ `0095c43a77` (`B367`, `7` ф., `10/10 mut`, `4/4 ×2`) — подключены `4` роута `/api/patients/:patientId/tickets*` и `4` CRUD-роута `/api/tasks*` (`check-route-callers EXIT 0`, `ZERO_UI = 0/0`):**
>   * `apps/api/src/routes/patients/ticketRoutes.ts`: `GET :24-25` и **`POST :67-68`** `/api/patients/:patientId/tickets`, `PUT :148-149` и `DELETE :212-213` `/api/patients/:patientId/tickets/:ticketId` (`PatientCardTicketsSection.tsx` + `patientsApi.ts`).
>   * `apps/api/src/routes/tasks.ts`: **`GET :162`** и **`POST :196-197`** `/api/tasks`, **`PATCH :277-278`** и **`DELETE :294-295`** `/api/tasks/:id` (плюс `GET /api/tasks/presets :152`; `CtPlanningTaskBoardPanel.tsx` + `doctorWorkbenchApi.ts`, фантомный `localStorage` удалён).
> - **✅ `d537a48410` (`B374`, `10/10 mut`, `toothConnectionsAndTimeline6G 6/6`) · `c7e894d67b` (`B369`, `10/10 mut`) · `88c1befc87` (`B372`, `12/12 mut`):** `financialTimeseriesBuilder.ts` целиком на `BigInt` + TZ-безопасный `metadata.expenseDate`, `Number(formatKopecksToRubles(` → `0/0`, `toothConnectionsAndTimeline6G` на `issueStaffSession`; `shift`/`advance`/`installment` `RangeError` с `(field: ...)` + сняты фантомы кассира/куратора; `kopecksToRub*(Number(` → глобально прод `0/0` (`progressiveNdflCalculator.ts`) + SSOT `extractCityFromAddress` в `yandexMedicineYmlFeed.ts`.
> - **🟡 Открыто (`Wave38`):** **Ghost JWT-клейм `clinicalRole`** (`staffSessionService.ts:108-123` не выпускает, но `medicalSecrecyWarden.ts:225,268,293,425,440,448` и `permissionChecks.ts:144` читают; `64` ф. / `102` хита в `routes/`, плюс `odontogram/historyRoutes.ts:169,239,309,377` без `specialties`); `financialPnl.ts:483-484` & `expenses.ts:229,234` ISO `expenseDate` TZ (`B382`); `documentTabularParser.ts:112,145` Regex 1 `< 50 ₽` асимметрия; `0` API-полей статуса подписания договора/ИДС пациента (`PatientHeaderDocBadges.tsx`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 4b58956af6`, `DocsSync-Wave37` / `Batch370` — `B352`, `B355`, `B360`, `B363` ✅ поверх `Wave36`):*
> - **✅ `87746ac51f` (`B355`, `12` ф., `5/5 mut`, `3/3+24/24 ×2`) — закрыт P1 Split-Brain `clinical_tasks` vs `patient_task_tickets`:** полный CRUD на **`/api/clinical/tasks*`** (`apps/api/src/routes/clinicalRoutes/clinicalTreatmentHandlers.ts`: `GET :181-182`, **`POST :224-225`**, `PATCH :331-332` [`B350`], **`DELETE :344-345`**; `evaluateClinicalAccess` + `idempotency` + `ROT-058 404`), клиент `apps/web/src/services/doctorWorkbenchApi.ts` → `useClinicalTasksState.ts`.
> - **✅ `92bf8b4f97` (`B352`, `15/15 mut`) · `009d50b3bf` (`B360`, `3/6 mut + 3 equiv`) · `5337a9f9af` (`B363`, `13/13 mut`):** `apps/api/src` `kopecksToRub*(Number(` → **`0/0`**, leap-year `pdnComplianceAndLnaService`, снят `.default(0)` discount-wipe в `treatmentPlanUpsertSchema`; `shift`/`billing` + `7` `analytics` на `BigInt` + `requireSafeKopecksNumber`; усилен парсинг города в `yandexMedicineYmlFeed.ts` (`extractCityFromAddress` SSOT в `@dental/shared`).
> - **🟡 Открыто (`Wave37`):** `3` хвоста `check-route-callers.mjs` (в работе `B367`); `yandexMedicineYmlFeed.ts` миграция на `extractCityFromAddress` (с учётом префикса `"г. "`); `documentTabularParser.ts:114,147` (`2` хита `Number(formatKopecksToRubles(kopecks))`); `reputationShieldEngine.ts` (`1f/1h` `+180 * 24`); `syncWatermarkMaintenanceService.ts` (`1f/1h` `setUTCFullYear`); `cashBoxes.branchId`; `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = d1feb2c019`, `DocsSync-Wave36` / `Batch358` — `B342`, `B346`, `B350`, `B354` ✅ поверх `Wave33`):*
> - **✅ `fc020bcff3` (`B342`, `8` ф., `8/8+1/1 mut`) · `df6d6dfc45` (`B350`, `14` ф., `8/8 mut`) · `493daf6b7a` (`B346`, `9` ф., `11/11 mut`) · `3a5b14eec0` (`B354`, `11` ф., `9/9 mut`):** `acquiringGatewayService` валидирует `failUrl`/`notificationUrl` (`parseSafeHttpUrl`, `400`), CRLF/NUL reject в `publicOrigin.ts`, `api setUTCMonth → 0/0`; добавлен клиент **`updateClinicalTaskStatusApi` (`PATCH /api/clinical/tasks/:id`)** — вскрыт **P1 Split-Brain `clinical_tasks` vs `patient_task_tickets`** (фикс в WT `B355`); overflow-safe exact Kopecks DTO в `clinicalBundlesRoutes`; `shift`/`digest`/`pep`/`budget`/`treatmentPlan`/`workOrder` переведены на `BigInt` (`WT api kopecksToRub*(Number( → 0/0` с `B352`).
> - **🟡 Открыто (`Wave36`):** P1 Split-Brain `clinical_tasks` vs `patient_task_tickets` (WT `B355`); `doctorWorkbenchApi.ts` игнор `options.headers` (WT `B355`); `yandexMedicineYmlFeed.ts:215` клон `extractCityFromAddress`; `readCertificateRoutes.ts:90,122-123,208,227` (`120/24` мес); `reputationShieldEngine.ts` (`1f/1h` `+180 * 24`); `pdnComplianceAndLnaService.ts` + `syncWatermarkMaintenanceService.ts` (`setUTCFullYear`); `cashBoxes.branchId`; `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B316`, `B318`, `B319`, `B321` ✅):*
> - **✅ `54570ff029` (`B318`, `11/11 mut`) · `217de19966` (`B316`, `10/10 mut`) · `54e0e3bfa2` (`B319`, `12/12 mut`, `HEAD`) · `345615ddab` (`B321`, `12/12 mut`):** `yandexCalendar.ts` (`webcalUrl`) и `vk/botRoutes.ts` (`webhookUrl`) переведены на `resolveSafePublicOrigin` (`crm.dente.app → 0/0`, `api webcal:// → 0/0`); fail-closed `503` на отсутствующем VK confirmation (`webhookAuth.ts`, `channelVk.ts`); `GET /api/public/consents/share-info` отдаёт серверный SSOT `buildConsentShareLegalCopy` (`consents/hash.ts` + `index.ts`) для всех `15` видов согласий; `labOrderMarkInstalledDb` и `warrantyPassportHandler` переведены на `calculateWarrantyTerms` + `addCalendarMonths*` (убит `setUTCMonth` overflow; на `:285` остаётся `+180 * 24h`); снят `.default("Стоматология")` в `packages/shared/src/onboarding/schemas.ts:76`.
> - **🟡 Открыто (`Wave33`):** `api_plus_180_prod = 5f/6h` (`installationRoute.ts`, `warrantyPassportHandler.ts:285`, `createCertificateRoute.ts:170`, `readCertificateRoutes.ts:84,203`, `reputationShieldEngine.ts`); `warrantyCycleService.ts:545` (`setUTCMonth`); `cashBoxes.branchId` отсутствует в `shift/open` и `x-report`; `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B291`, `B294`, `B295`, `B296`, `B297`, `B299`, `B300`, `B301`, `B308`, `B307`, `B303` ✅):*
> - **✅ Переведены из очереди WT в `HEAD`:** **`/api/public/feeds/:orgSlug/yandex-medicine.yml`** (`c9bd3bb6b2`, `B291`, `resolveSafePublicOrigin` в `aggregatorsRoutes.ts`), **`/api/onboarding/*`** (`1076a0427b`, `B294`, `409 ClinicNameRequired` в `onboarding/index.ts:187-203`), **`calendarSyncRoutes.ts:26,90,252,287`** (`4a9d8c10e8`, `B303`, `resolveSafePublicOrigin` для `webcalUrl` + `onboardingV2Routes.ts` `409 ClinicNameRequired`) и `B307` (`d09a5c56c5`: fairness `GROUP BY/MIN` в `outboxQueueProcessor`/`statusSyncer`/`ephemeralRecordsRetentionService` + keyset UTC-курсор в `dispatchDueCareTasks`).
> - **✅ `52d01520d5` (`B308`) · `beaeb57f12` (`B296`) · `d5bf8b168c` (`B299`) · `04601ff82b` (`B297`) · `44eecfd049` (`B300`) · `5329a80e69` (`B301`) · `85780882f1` (`B295`):** `/api/public/warranty*` возвращает `clinicTimezone` (`readCertificateRoutes.ts:260,350,363,411,424`); `/api/public/(?:warranty|implant-passport)/` ограничен `5/мин` (`rateLimit.ts:82-83`); `ROT-058` `throw 404` в `treatmentPlan/*` (`0` осталось), последние `3` `actorUserId` → `resolveVerifiedActorUserId`; `pricelistBomQueries.ts:30-90` отдаёт `costKopecks`/`totalMaterialsCostKopecks`/`isSafeExactRub`; `receiptCashBoxLedger.ts:173..485` `.trim() || null` на `12` полях (`:172..481` `|| "б/н"`); `mcpFiscalHandlers.ts` строгая валидация args + `requireSafeKopecksNumber` SSOT; убран `.strict()` баг `patientId: null` в телефонии; `photoBridgeCrypto`/`gapFillerClaimService`/`labPortal`/`labScan` → `deriveAuthTokenEnvDomainSecret`.
> - **🟡 Сданы, в очереди коммита L1 (`не запушены`) и Blast-Radius (`Wave31`):** **`B310`** (`fb542b3f`: `receiptRefundHandler.ts:159,162,225,228` `.trim() || null`), **`B312`**; **`apps/api/src/routes/yandexCalendar.ts:739,834`** (`webcal://${host}` без `resolveSafePublicOrigin` — найдено сканом `Wave31`!); `cashBoxes.branchId` отсутствует в `shift/open` и `x-report`; `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B277`, `B287`, `B288`, `B290`, `B292`, `B284` ✅):*
> - **✅ `7263cbec99` (`B290`, `10/10 mut`) · `9a1664d932` (`B287`, `14/14 mut`) · `671a3904be` (`B277`, `11/11 mut`) · `e9ea5efdfe` (`B288`, `8/8 mut`) · `43d3f6b3d6` (`B284`, `10/10 mut`):** `/api/fiscal/x-report` (`shiftReconciliationRoutes.ts:136,230,237`: `GET` READ ONLY, `POST` non-blocking KKT вне PG TX + `clinicTimeZone`), `ofdVerificationUrl ?? null|undefined` → **`0/0`**; `visitCdaExport.ts` (`resolveVisitClinicContactInTx`) + `warranty/createCertificateRoute.ts` (`setWhere patientId` + `409`); **`routes/inventory/` (`8` ф.) `\bNumber\([^)]*Kopecks` → `0/0`**; `resolveVerifiedActorUserId.ts` SSOT (`dmsRegistries`, `licensingRoutes`, `6` `treatmentPlan/*`) + `TreatmentPlanRouteError 404` (`8` веток); публичная страница `/implant-passport/<code>` (`PublicImplantPassportPage.tsx`, `4-state PNG pending`).
> - **🟡 В очереди коммита WT / Blast-Radius (`не в HEAD`):** **`/api/onboarding/*`** (`apps/api/src/routes/onboarding/index.ts:187-198` `409 ClinicNameRequired`, `B294`); **`/api/public/feeds/:orgSlug/yandex-medicine.yml`** (`batch291AggregatorsSafeOrigin6G.test.ts`, `B291`); `calendarSyncRoutes.ts:245,279` (`webcalUrl: webcal://${host}${feedPath}` spoofing risk); `cashboxShiftModules` (`0` хитов `branchId` в `shift/open` и `x-report`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` литерала `actorUserId: null`; `endoRoutes.ts:440` `principal?.userId ?? null`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B270`, `B273`, `B274`, `B276`, `B278`, `B280`, `B283`, `B285` ✅):*
> - **✅ `3da7c938ef` (`B276`, `9/9 mut`, `route-factories OK`) · `26de0f58d0` (`B273`, `10/10 mut`) · `0297dece7b` (`B280`, `12/12 mut`) · `bc1dc2168e` (`B278`, `15/15 mut`) · `1e67f145aa` (`B270`, `10/10 mut`) · `a8ac398881` (`B283`, `9/9 mut`) · `a4b2351940` (`B285`, `6/6 mut`):** `actorUserId` во всех `6` `treatmentPlan/*` (`0/0`; остаток `routes/`: `telegramCareRequestsAndCallbacks.ts:165,205` `1f/2h`), `404 TreatmentPlanNotFound` на `create-dropout-recall`, `orgId innerJoin`; детерминированный активный врач и филиал визита в `egiszRoutes`, `setWhere patientId` + `throw 409` в `createCertificateRoute`, `dicomwebRegistration` 403/503 под личный вход клинической роли, `receiptKktSender` `ofdVerificationUrl: ""`/`hardwareWarning: string | null`; филиальный `clinicTimeZone` во всех QR-путях ККТ + `UNSUPPORTED_KKT_MODEL`; **`dente-clinic.ru` в `routes/integrations/` → `0/0`**; `409 ClinicNameRequired` на пробельное имя; **`eq1` (`=`/`:`) долг → `0/0`** (`6f/10h` в `src/`: `6` негативных тест-проб + `4` комм.).
> - **🟡 Открыто (`Wave29`):** `routes/inventory/` `Number(*Kopecks)` (`HEAD = 6f/16h`, `WT = 0h` в работе); `telegramCareRequestsAndCallbacks.ts:165,205` (`actorUserId: null`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B259`, `B264`, `B267`, `B255` ✅):*
> - **✅ `139cd206f3` (`B259`, `8/8 mut`) · `585c54076b` (`B264`, `10/10 mut`) · `bf9112e506` (`B267`, `9/9 mut`) · `78fd9f8ca0` (`B255`, `9/9 mut`, `route-factories OK`):** `409 ClinicNameRequired` в `consents`, `generateInvoiceHandler`, `warrantyPassportHandler`, `dmsClaimsRegistryHelpers`, `enterpriseData1cPgRepo`, `financialPnl`, `yandexMedicineYmlFeed`, `prodoctorovSlotsSync`, `publicBookingMutations`; `clinicTimeZone` в `3` `correction/*` хендлерах без лишних TX; `toSafeKopecksNumber` в `procedureRuleRoutes.ts`; `patients/helpers.ts`.
> - **🟡 Открыто (`Wave28`):** `treatmentPlan/*` `actorUserId` (`WT`/`B276–B278`, добавлен `resolveTreatmentPlanActorUserId.ts`), `treatmentPlanRoutes.ts:290-313`, `treatmentPlanDropoutService.ts:80` (`innerJoin`); `6` ф. / `16` хитов `Number(*Kopecks)` в `routes/inventory/`; `dente-clinic.ru` в `yandexMedicineYmlFeed.ts:187` и `prodoctorovSlotsSync.ts:276`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B257`, `B256`, `B258` ✅):*
> - **✅ `5d0b5266e8` (`B257`, `10/10 mut KILLED`, `7/7 ×2`, `warrantyRoutes 8/8`, `route-factories OK`, `HEAD`) · `703e02fd68` (`B256`, `10/10 mut KILLED`, `4/4 ×2`):** `warranty/createCertificateRoute.ts` (BOLA pre-check через `throw WarrantyReferenceNotFoundError`, `ROT-058` safe + constraint-scoped `23503`), `prescriptions/prescriptionNumberHelper.ts` (снят `users LIMIT 1`, требуется активный `isMedicalWorker` + `evaluateClinicalAccess`), `reclamationRoutes.ts:209-225` (явный `doctorId: null` сохраняется), `administrativeRoutes.ts` (`409 PatientArchiveBalanceUnverified`).
> - **🟡 Открыто (`Wave27`):** `warranty/createCertificateRoute.ts:260` (`onConflictDoUpdate` с другим `patientId`), `procedureRuleRoutes.ts:42-45` (`B267`), `patientRelationships.ts` (`400` vs `404`), `patientDuplicates.ts` (`409` vs `404`), `patients/helpers.ts:13-16` (устаревший коммент про GET bypass).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B227`, `B232`, `B233`, `B229`, `B237` `aac167613b`, `B236` `b95ee555f8` ✅):**
> - **✅ `cf5426a173` (`B232`, `8/8 mut`, `4/4 ×2`, `route-factories OK`) · `d87ae14fc0` (`B227`, `10/10 mut`, `6/6 ×2`, `route-factories OK`):** SSOT `createResponseCloseAbortScope` и `attachResponseStreamAbortGuard` (`outboundCircuitBreaker.ts`) против бага Node `v24.13.0` (`7` `raw.once("close")` хендлеров + `5` AI/imaging `AbortSignal.timeout`); `resolveDuplicatePaymentAlertInTx` подключён во все `4` точки полного возврата/реверса Сбер/СБП (`sberbankWebhookHandlers`, `sberbankCancelReconcileRoute`, `sbpWebhookRefund`, `sbpRefundRouteHandler`).
> - **🟡 Открыто (`B240`/`B241`/ЗТЛ):** `agentChatRoutes.ts:989` (`request.raw.on("close")` без снятия слушателя), `imagingHelpers.ts:147`, `migrationBundleInteractiveRoutes.ts:373-374`, `11` runtime `AbortSignal.timeout` в `apps/api/src` (`B240`); `sbpQrRouteHandlers.ts:228` vs `notLike("SBPA%")`, `sbpRefundRouteHandler.ts:169-196` (`sberTx`-only partial refund ledger, `B241`); `egiszRoutes.ts:392-399,678-684` (`.limit(1)` случайный врач); `apps/api/src/routes/lab/pipelineModules/labOrderEventsHandlers.ts:61-86` (`afterRead` audit noise при `events: []`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 6e642246e7`, `DocsSync-Wave21` — `B185` + `B194` + `B192` + `B181` + `B170` ✅):*
> - **✅ `6e642246e7` (`Batch185`, `10/10 mut`, `7/7 ×2 FORCE RLS`):** закрыты `11` находок `B170` в `portal/payments/*` (`409 DuplicatePaymentConflict + audit`, B-tree PK `eq(...)`, `preSberTx.invoiceId !== preInv.id` до банка, честные `502/503` vs `402`, `409 CardOrderAlreadyPending`). *В работе `B204`:* `portalTaxCertRoutes`, `sberbankPayRoute:277`, `role9:748`.
> - **✅ `0683b50bf1` (`Batch194`, `6/6 mut`, `29/29 ×2`):** 2FP-удалены `2` мёртвых header-константы (`scheduleTimeReservationsRoutes.ts:55`, `templateManagerRoutes.ts:58,72`), `mdlp.test.ts` и `sync.test.ts` переведены на подписанный `issueStaffSession` + `FORCE RLS` spoof-проверки. *Остаток:* `85` не-spoof API-тестов / `180` вхождений `x-organization-id` (`B201`: 5 тестов в работе).
> - **✅ `d134816f1d` (`Batch192`, `8/8 mut`):** `networkIntegrationTesters.ts` возвращает честный `AI_VOICE_PROBE_UNSUPPORTED` для непроверенных STT-проб (+ фикс утечки `groq` settings BYOK в Google).
> - **✅ `734960a86f` (`Batch181`, `16/16 mut`, `2× PASS`):** **`0` оставшихся** легаси OpenAPI/Zod header-схем `organizationid`/`x-organization-id` в `apps/api/src/routes` и `apps/web/src` (`16 → 0`; Sber `resolveSberOrderOrganizationId`, `FORCE RLS` spoof-тест + `n3EmptyKey` `400`, `check-route-factories PASS`).
> - **✅ `d721ba2f0d` (`Batch170`, `10/11 mut`, `FORCE RLS` M1):** `portalPaymentsRoutes.ts` разбит на `51L` (`46` non-empty) фасад + `5` DAG-модулей в `apps/api/src/routes/portal/payments/` (`4` маршрута без изменений).
>
> *Предыдущий срез `2026-12-30` (`HEAD = da32d733e5`, `DocsSync-Wave19` — `B167` + `B168` + `B173` + `B160` ✅):*
> - **✅ `05adeb624b` (`Batch168`, `8/8 mut`, `2× PASS`, `@dental/shared` rebuilt) · `7ba8ae2a6f` (`Batch173`, `9/9 mut`, `FORCE RLS`):** `PUT /api/agent/settings` и `validate-key` переведены на `AI_PROVIDER_ID_SCHEMA`; из Zod-схем `egisz/outbox/outboxActionHandlers.ts` удалён легаси-заголовок `organizationid` (+ spoof-тест); `apps/api/src` non-test `#0d9488 = 0`. *Хвост:* `16` non-test файлов / `17` хитов `organizationid` OpenAPI/Zod header-схем в `apps/api/src/routes/` (список — в `SYSTEMIC_ROT_RATCHET.md`).
>
> *Предыдущий срез (`HEAD = 2d997337c6`, `DocsSync-Wave18`)*
> - **✅ `2d997337c6` (`Batch160`, `10` ф., `+1584/-111`, `11/11 mut`, `2× PASS`, `FORCE RLS`, `HEAD`):** новый маршрут **`POST /api/egisz/outbox/:outboxId/retry`** (`apps/api/src/routes/egisz/outboxRoutes.ts` + `outbox/outboxActionHandlers.ts`, HTTP вне PG TX) подключён в `egiszApi.ts` → `EgiszAuditLogDrawer.tsx`; усилены `5` fallback-экспортов `sberWebhook/idempotencyHandler.ts`; `previewSvg.ts` → `#0f766e`. *Хвост (`B173`):* `outbox/outboxActionHandlers.ts:13,22` (`organizationid` header в схемах).
> - **✅ `526d63a243` (`Batch157`, `11/11 mut`, `FORCE RLS`) · `8dd0eef119` (`Batch158`, `12/12 mut`, `2× PASS`):** 152-ФЗ `ACTIVE_PATIENT_DOC_OPS_ROLES` / `isNull(visitId)` / `owner_non_medical` на `POST /visits/:id/attachments`; `#0f766e` на `/api/p/:code` и `/api/g/:shortCode`. *Хвост (`B168`):* `apps/api/src/routes/agent/agentSettingsAndMemoryRoutes.ts:87` (`byokProvider` `z.enum` в `HEAD`).
> - **Предыдущий срез (`HEAD = origin/main = c15675ac3b`, `B143 b3ef154fc4` ✅ + `B140 2b816665fa` ✅ + `c3060e5cfe` `PrescriptionsBypass` ✅ + `a911ff8a72` `check-route-callers EXIT=0`, `1593 → 1587` `/api`-роутов):**
> - **✅ `b3ef154fc4` (`Batch143`, `14` ф., `+905/-39`, `14/14 mut`, `HEAD` код):** **`FINANCE_CASHBOX_WRITE_PERMISSION`** (`apps/api/src/security/financeWriteGuard.ts:11-14`, оборачивает `CASHBOX_WRITE_PERMISSION.customCheck` + `basePermission: "finance.write"`, **`39` хитов в `HEAD`**; `CASHBOX_WRITE_PERMISSION` сам без `basePermission`!) защищает **`29` финансовых мутаций в `10` группах роутов** (`acquiringRoutes`, `bankStatements`, `billingRouteHandlers`, `familyGroupWriteRoutes`, `familyWalletOperationsRoutes`, `familyWalletRoutes`, `fiscalSagaClearingAcquiringRoutes`, `dmsRegistries/index`, `labExchangeClinicRoutes`, `networkPnlAndClearingRoutes`, `paymentSagaRoutes`; team `doctor` → `403`, `solo_doctor` → OK, OpenAPI scope `finance:write` и `DemoWriteForbidden` сохранены), фикс `OpenApiAuthError` double-send (`unifiedAuthPerimeter.ts`). *Хвосты:* **`8` оставшихся `finance.write` файлов** (`B149` + `accountingPeriodsRoutes.ts:77,119` Owner Decision по `accountant`), `n8nNodeContractMatrix.test.ts:162` (`500 vs 501 ACQUIRING_NOT_CONFIGURED`).
> - **✅ `2b816665fa` (`Batch140`, `13` ф., `+959/-82`, `11/11 mut`, `FORCE RLS`):** `listInvoicesHandler.ts` (`GET /api/invoices` `DISTINCT ON` без 500-eviction; функц. индекс `coalesce(invoice_id, document_id)` в план **`DDL 0365`**), `orthoPricelistResolver.ts` детерминированный `ORDER BY` (`code>804n`, `>0n`), `materialParamsResolver.ts`, `stageRoutes.ts`.
> - **✅ Периметр `admin_secret` (`c3060e5cfe`):** `GET/POST /api/prescriptions` (`apps/api/src/routes/prescriptions.ts:28,31`) больше **не** принимают `allowAdminSecretBypass` (`false`/`false`). **Единственный** роут с `allowAdminSecretBypass: true` во всём `apps/api/src/routes/` — **`PUT /api/licensing/subscription`** (`apps/api/src/routes/licensingRoutes.ts:118`, строго канал Control Plane).
> - **Удалены `6` 2FP-дублей (0 в реестре):** `PUT /api/inventory/:organizationId/:itemId` (канон: `PATCH /api/inventory/items/:itemId`), `GET /api/inventory/:organizationId/tech-cards` (канон: `GET /api/inventory/:organizationId/rules`), `DELETE /api/inventory/:organizationId/rules/service/:serviceId` (канон: `DELETE /api/inventory/:organizationId/rules/:ruleId`), `GET/PUT /api/whatsapp/settings` и `GET /api/whatsapp/status` (UI использует `/api/whatsapp/waba/*`, `/api/whatsapp/qr/session/*` и `/api/bots/configs`).
> - **Подключены в живой UI (`7 → 0` сирот, `ROT-034 v2` `4+6 → 0/0`):** `GET /api/settings/chairs` (`scheduleApi.ts` → `SettingsClinicChairsSection.tsx`), `PATCH /api/inventory/items/:itemId` (`inventoryItemApiMutations.ts`), `reopen` (`PayrollClosedPeriodsTable.tsx` / `DoctorPayrollStudioModal.tsx`), `integrity` (`ManagerialPnlModalAssembler.tsx`), `planning/load|save` (`useCbctPlanningMarkupSync.ts` / `useCbctStudioController.tsx`), `configurator/settings` (`AiSkillsAndTasksPanels.tsx`), `mcp/:slug/call` (`ItAdminMcpInspectorAndTasks.tsx`).
> - **Срез `2026-12-28` (`Batch 4` `6436dfbf` + `Batch 5` `977f3272` + `bba15c732e`):**
> - **`Batch 4/5` `spec.onHandlerError` (rollback + `idempotency_keys = 0`):** `POST /api/waitlist` (проверка `preferredDoctorId` до вставки пациента, 0 сирот), `POST /api/hr/recent-patients` (`400 ValidationError` на non-UUID), `migrationBundleInteractiveRoutes` (`MigrationBundleNotFoundError`/`MigrationBundleValidationError`), `PATCH /api/appointments/:id/status` (проброс `handleAppointmentMutationError`), `POST /api/chat/sms/send`, `POST /api/pediatric/legal-representative`, `PUT/DELETE/POST .../reclamations`, `agent/proactive/*`, `consents`, `marketing/*`, `whitelabel/keystore`, `analytics/{curators/stage,rebooking-conversion}`.
> - **`GET /api/v1/payroll/calculations` (`payrollCalculationsHandler.ts:253-264,437-452`, `bba15c732e`):** восстановлены поля **`commissionPercent: number | null`** и **`commissionRateConfigured: boolean`** в обоих режимах (single `summary` и `doctorSummaries[doc.id]` для `doctorId=all`): явные `0%` → `{ commissionPercent: 0, commissionRateConfigured: true }`; отсутствие ставки → `{ commissionPercent: null, commissionRateConfigured: false }`.
> - **`apps/api/src/routes/telegram/{telegramEnvUtils,telegramUrlHelpers}.ts` + `sync/syncAdminRouteHandlers.ts`:** заменены `[1-5]/[1-8]` UUID-regex на SSOT `isValidUuid` (`@dental/shared`), валидные seed-UUID `01a00000-...` больше не отклоняются.
> *Ранее `2026-12-27 (HEAD = 7357a2bceb)` (`main`):*
> - **Новые живые маршруты увольнения (`34cd795c56`, `ACCEPT 9.6/10`, `memberRoutes.ts`, 17-польный `offboardingSummary`, 0 orphan routes):** `GET /api/settings/staff/:staffId/offboarding-summary`, `POST /api/settings/staff/:staffId/offboarding/reassign`.
> - **Каноничный read клинических пакетов:** **`GET /api/catalogs/clinical-bundles`** (в `StandaloneClinicalBundlesHost.tsx` `22a31ff50d` переведён на реальные вызовы; `GET /api/clinical-bundles` и `/:id` — конфликт с `clinicalBundles.test.ts:141-156`, ожидающим `404`).
> - **Окончательный снос `/api/anesthesia/*`:** подтверждён `404` в `0bd2ca989b` (`deepRoutesPrivacyAudit.test.ts`) и `4` тестах `22a31ff50d` (`wave7OnRouteClinicalMigration`, `helium204`, `apiContractsAndErrorHardening`, `wave10PerimeterAndMedicalSecrecyPenetration`).
> - **Ранее `2026-12-27` (`HEAD = 5e86eafbb8`):** исторические ручные доменные таблицы от `2026-09-04` (`771` маршрут, строки `111–996`, с 28 ссылками на старые монолиты) перенесены 1:1 без потерь в [`_archive/API_ROUTES_CATALOG_ARCHIVE.md`](./_archive/API_ROUTES_CATALOG_ARCHIVE.md). Живой SSOT маршрутов: [`apps/api/openapi.generated.json`](../apps/api/openapi.generated.json) (`1 389` путей / `1 598` HTTP-операций на диске) и `node scripts/check-route-callers.mjs` (срез W9: `1 593` `/api/*` маршрутов, `1 136` файлов сервера, `0` внутренних сирот, `ZERO_UI_CALLER_API_EXPORTS = 0`).


> ⚠️ ВЫСШАЯ КОНСТИТУЦИЯ (THE SUPREME LAW): [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) и [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md).
>
> 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1 И ГЛАВНЫЙ АКЦЕНТ СИСТЕМЫ:
> Соло-врач (1–2 кресла, субаренда, ИП/самозанятый) и небольшая клиника (1–3 кресла).
> До сетевых холдингов нам ещё расти и расти! Маршруты API обеспечивают полную автономность врача: 1-клик сохранение без обязательного ассистента, мягкий овердрафт склада без блокировок, чеки 54-ФЗ без ИНН с физлиц.
>
> 🛑 ЗАКОН ОТСУТСТВИЯ ТУПИКОВ (ZERO DEAD-ENDS — МАНДАТ 8n):
> Маршруты спроектированы так, чтобы никогда не возвращать блокирующие 400/403 ошибки на легитимные врачебные и кассовые действия при отсутствии второстепенных реквизитов.

Архитектурный реестр HTTP и WebSocket маршрутов сервера Fastify (`apps/api/src/server.ts`), входящих параметров, Zod-валидации, ролевого доступа (RBAC) и связанных таблиц PostgreSQL Drizzle ORM.

<!-- DOCS_DRIFT_METRICS: measured_at=2026-12-20 api_routes=1469 non_api_routes=136 route_files=1196 openapi_paths=1416 openapi_ops=1634 factories_total=1696 tenant_query=501 tenant_mutation=623 stream=308 public=225 webhook=39 uncalled_internal=433 multi_callers=323 dynamic_fetch=16 -->

> ⚠️ **Живой инструментальный срез маршрутов (сверка `2026-12-20`, `scripts/check-route-callers.mjs` + `apps/api/openapi.generated.json`):**
> - **Статический разбор сервера (`check-route-callers.mjs`):** **`1 469`** маршрутов `/api/...` (`136` маршрутов вне `/api`), **`1 196`** файлов в `apps/api/src/routes/**/*.ts` (`1 197` файлов сервера), **`433`** внутренних маршрута без вызывающего (`uncalled_internal=433`; в `KNOWN_DEAD_ROUTES` числятся 6 уже закрытых ключей до чистки пирами), `323` маршрута с несколькими реализациями вызова, `16` динамических `fetch(url)`.
> - **OpenAPI SSOT (`apps/api/openapi.generated.json`):** **`1 416`** уникальных путей / **`1 634`** HTTP-операций (`npm run openapi:generate`).
> - **Фабрики маршрутов (`routeFactories`):** **`1 696`** вызовов (`defineTenantQuery`: `501`, `defineTenantMutation`: `623`, `defineStreamRoute`: `308`, `definePublicRoute`: `225`, `defineWebhookRoute`: `39`).
> - **Важно:** ручные доменные таблицы ниже — историческая архитектурная карта (архивный срез `771` маршрутов от `2026-09-04`, в таблицах ~640 путей; **28 legacy-ссылок `file:///`** указывают на уже декомпозированные старые монолиты вроде `routes/ai.ts`, `routes/copilot.ts`, `routes/billing.ts`, `routes/lab.ts`, `routes/telephony.ts`, `routes/sterilization.ts`, часть колонок «файл:строка» устарела). **Единственный источник истины по URL, методам и схемам — `apps/api/openapi.generated.json` и `npm run check:route-callers`**.
> - **Закон об отсутствии моков:** все боевые маршруты подключены к реальным обработчикам и таблицам PG18.

---

## 🧭 Навигация по архитектуре проекта

* 📋 **[Главная конституция и правила](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)** — Свод законов разработки, запрет моков, правило 8b.
* 🗺️ **[Индекс документации](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md)** — Центральная карта документации кодовой базы.
* 📚 **[Портал документации docs/](file:///C:/Clinic_MVP/dental-crm/docs/README.md)** — Центральный шлюз документации и спецификаций проекта.
* 🏗️ **[Архитектура системы](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)** — Fastify, React 19, WebSocket Broker, сессия и proxy.
* 🗄️ **[База данных и схема Drizzle](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md)** — PostgreSQL 18.4, `324` таблицы `pgTable` в `105` файлах схем (`5091` колонка, `49` enum, `333` SQL-миграции до вершины `0348`), FORCE RLS политики, `0` drift.
* 💳 **[Биллинг и финансы](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** — 54-ФЗ, эквайринг, семейный баланс, идемпотентность.
* ⚕️ **[Клинические правила](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Клинический движок, МКБ-10, формуляры, правила приёма.
* 📞 **[Телефония и портал](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md)** — АТС webhooks, софтфон, OTP авторизация пациента.
* 📄 **[Жизненный цикл документов](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md)** — Headless PDF, 043/у, ИДС, справки НДФЛ, УКЭП.
* 💬 **[Мессенджеры и боты](file:///C:/Clinic_MVP/dental-crm/.agents/MESSENGERS.md)** — WhatsApp WABA, Telegram Bot, VK API, MAX.

---

## 🌟 Фокусный аудит свежих и критических роутов (The Hammer Deep Audit)

### 1. Склад материалов и списание расходников (`apps/api/src/routes/inventory/index.ts`, префикс `/api/inventory`)
В соответствии с Конституцией (Раздел VII, п. 4, Мандаты 8e, 8n, 8v) и требованиями СанПиН 3.3686-21:
* `POST /api/warehouse/:organizationId/quick-carpule-disposal` — 1-клик списание препаратов и отходов Класса Б врачом или администратором (Мандат 8v: 90% пользователей — Врач и Администратор, обеспечивающие процессы в фоне) единолично без созыва комиссий. Поддерживает фоновый режим `executeSeniorNurseDisposalActInBackground`, генерирует официальный акт утилизации медотходов (`АКТ-КП-ГГГГММДД-XXX`), обновляет остаток в `inventoryItems` и регистрирует транзакцию в `inventoryTransactions`.
* `POST /api/warehouse/:organizationId/soft-overdraft-deduct` — Мягкий овердрафт склада. При задержке оприходования накладной поставщика склад фиксирует отрицательный остаток партии, выдаёт мягкое предупреждение, но НЕ блокирует проведение операции и спасение зуба врачом (200 OK).

### 2. Стерилизация, журналы ПСО и автоклавы (`apps/api/src/routes/sanpin/sterilizationRoutes.ts`, префикс `/api/sanpin/sterilization`)
В соответствии с Мандатом 8v (тихий бэк-офис без отвлечения врача у кресла):
* `POST /api/registers/autofill-shift` — Автозаполнение санитарных журналов смены нормой СанПиН в 1 клик (генерация регламентных бланков для проверок надзорных органов без интерактивной рутины).
* `POST /api/sterilization/pso/quick-norm` — Фиксация контроля качества ПСО в 1 клик (реакция отрицательная, норма СанПиН).
* `POST /api/sterilization/daily-tests` — Ежедневные тесты автоклава Class B (Бови-Дик, вакуум-тест, индикаторы 4-5 класса).
* `POST /api/sterilization/link` — Сервисный эндпоинт маркировки партий стерилизации. Врач в дневнике 043/у не занимается ручным сканированием: стерильность инструментального лотка гарантирована по умолчанию санитарными нормами клиники.

### 3. Касса 54-ФЗ и фискальные чеки (`apps/api/src/routes/fiscal/`, `billing.ts`)
* `POST /api/fiscal/receipts` — Фискализация чека прихода по ФФД 1.2. Поддержка комбинированной оплаты (нал + карта + аванс/бонусы) с точностью до копейки без округления. Запрещено требовать ИНН с физлиц.
* `POST /api/fiscal/refund` — Чек возврата прихода (полный/частичный).
* `GET /api/fiscal/queue`, `POST /api/fiscal/queue/:id/retry` — Очередь чеков при аварии кассы/ОФД и фоновый автоповтор.
* `POST /api/billing/payments` — Идемпотентная регистрация платежей (UUID ключ идемпотентности, защита от двойного списания).

### 4. Планы лечения и электронная карта (`apps/api/src/routes/clinical.ts`, `invoices.ts`)
* `POST /api/clinical/treatment-plans` & `PUT .../:id` — Управление комплексными планами лечения. Истечение 30 дней НЕ блокирует создание нарядов и заказов, оказание услуг или оплату.
* `POST /api/invoices/generate-from-plan` — Выставление счёта по этапу плана в 1 клик.
* `GET /api/public/estimates/:token` — Публичная смета для пациента на мобильном устройстве в виде компактного Segmented Control вместо скролла на 2500px.

### 5. Быстрый визиограф и DICOMweb (`apps/api/src/routes/dicomweb.ts`, `routes/imaging/`; отдельных маршрутов `/api/xray/*` в текущем коде нет)
* `POST /api/xray/upload` & `GET /api/xray/studies/:id` — Открытие снимка визиографа < 50 мс в полном 16-битном разрешении датчика без ожидания нейросетей.
* `POST /api/integrations/diagnocat/upload` — Запуск ИИ Diagnocat строго по отдельной кнопке врача. Запрещена перезапись зубной формулы роботом без подтверждения врача.

### 6. WebSocket Broker реального времени (`apps/api/src/routes/websocket.ts`)
* `GET /api/ws/schedule?orgId=...&patientId=...` — Полнодуплексный диспетчер живых событий:
  - `TELEPHONY_INCOMING_CALL` — входящий звонок телефонии (компактная капсула сверху).
  - `SCHEDULE_APPOINTMENT_CHANGE` — перемещение приёма в календаре.
  - `LAB_ORDER_UPDATED` — готовность ортопедической работы в ЗТЛ.

---

## 📊 Историческая сводная таблица по доменам API (архивный срез `771` маршрутов — актуальный SSOT: `1 469` `/api` маршрутов / `1 416` OpenAPI paths в шапке)

| Домен API | Кол-во маршрутов | Основные обработчики | Ключевые таблицы БД |
| :--- | :---: | :--- | :--- |
| [AI, Speech & Copilot](#ai-speech-copilot) | **45** | `ai.ts, copilot.ts, speech.ts...` | `appointments` |
| [Analytics & Reports](#analytics-reports) | **14** | `analytics.ts, dashboard.ts, reports.ts` | `users, treatmentPlans, payments` |
| [Clinical EHR & Odontogram](#clinical-ehr-odontogram) | **87** | `anesthesia.ts, clinical.ts, clinicalImplants.ts...` | `anesthesiaLogs, patients, visits` |
| [System, Settings & WebSockets](#system-settings-websockets) | **89** | `audit.ts, chat.ts, clinicWorkflows.ts...` | `auditEvents, clinicWorkflows, patients` |
| [Auth & Identity](#auth-identity) | **36** | `auth.ts, patientPortal.ts, portal.ts...` | `organizations, users, userInvitations` |
| [Billing, Cash & 54-FZ](#billing-cash-54-fz) | **80** | `billing.ts, cashbox_v2.ts, cashInstallmentsRoutes.ts...` | `fiscalReceiptQueue, cashBoxes, cashBoxShifts` |
| [Integrations & Data Sync](#integrations-data-sync) | **47** | `commerceMl.ts, export.ts, imports.ts...` | `crmLeads, migrationRuns, migrationReconciliations` |
| [Telephony & Messaging](#telephony-messaging) | **89** | `communicationReceipts.ts, communications.ts, communicationsOutbox.ts...` | `organizations, communicationEvents, patients` |
| [Patients & CRM](#patients-crm) | **55** | `crmLeakDetector.ts, leads.ts, loyalty.ts...` | `clinics, crmLeakDetectorLeads, crmLeads` |
| [Schedule & Booking](#schedule-booking) | **32** | `dayConfirmations.ts, publicAppointmentActions.ts, publicBooking.ts...` | `clinics, appointments, organizations` |
| [Dental Lab (ЗТЛ)](#dental-lab-зтл-) | **17** | `dentalLab.ts, lab.ts, labOrders.ts` | `patients, users, labOrders` |
| [Radiology & DICOM](#radiology-dicom) | **42** | `dicomweb.ts, imaging.ts, imaging_planning.ts...` | `patients, patientCtPlannings, diagnocatReports` |
| [Documents & Legal](#documents-legal) | **40** | `auditFacts.ts, create.ts, html.ts...` | `generatedDocuments, documentTemplateVariables, documentTemplateCategories` |
| [Warehouse & SanPiN](#warehouse-sanpin) | **98** | `inventory.ts, mdlp.ts, sanpin.ts...` | `inventoryItems, procedureMaterialRules, serviceCatalogItems` |

---

## 🔐 Политика доступа (RBAC) и изоляция арендаторов

Вся обработка маршрутов в DENTE построена на многоуровневой защите:
1. **Tenant Isolation (`withTenantCtx` / `AsyncLocalStorage`):** Каждый маршрут Fastify оборачивается хуком арендатора, устанавливающим в транзакции PostgreSQL параметр `app.current_tenant = organizationId`. Политики Row Level Security (RLS) на уровне СУБД физически отсекают чтение чужих записей.
2. Заголовочная аутентификация: Идентификация выполняется через криптографически подписанные токены:
   - `x-dente-clinic-token` — базовый токен клиники/организации.
   - `x-dente-staff-token` — токен сотрудника (врач, администратор, ассистент, управляющий).
   - `x-dente-admin-secret` — мастер-секрет для чувствительных клинических и финансовых мутаций.
3. Защита от дискриминации врачей (Doctor Autonomy): По Конституции (THE HAMMER Master Prompt Раздел VII), врачам запрещено блокировать рутинные действия. Маршруты `requireNonDoctorAccess` применяются исключительно к кассовым операциям выдачи наличных из сейфа или глобальным настройкам клиники, но никогда не блокируют проведение приёма, списание материалов или скидки врача.


---

## Ручные доменные таблицы (архив)

> 📦 Полные исторические таблицы `AI/Speech` → `Documents/Legal` (строки `111–996`, срез `2026-09-04`, `771` маршрут) перенесены 1:1 в [`_archive/API_ROUTES_CATALOG_ARCHIVE.md`](./_archive/API_ROUTES_CATALOG_ARCHIVE.md). Для актуального списка URL, методов и схем используйте [`apps/api/openapi.generated.json`](../apps/api/openapi.generated.json) (`1 389` путей / `1 598` операций) и `npm run check:route-callers`.


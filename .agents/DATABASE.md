# 🗄️ DENTE Dental CRM — Database Engine & Schema

> ⚠️ ВЫСШАЯ КОНСТИТУЦИЯ (THE SUPREME LAW): [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) и [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md).
>
> 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1 И ГЛАВНЫЙ АКЦЕНТ СИСТЕМЫ:
> Соло-врач (1–2 кресла, субаренда, ИП/самозанятый) и небольшая клиника (1–3 кресла).
> До сетевых холдингов нам ещё расти и расти! Схема БД и клиентский слой спроектированы так, чтобы соло-врач не спотыкался о сетевую бюрократию: дефолтные значения тенанта, 1-клик сохранение без обязательных ассистентов, мягкий овердрафт склада.
>
> 🛑 ЗАКОН ОТСУТСТВИЯ ТУПИКОВ (ZERO DEAD-ENDS — МАНДАТ 8n):
> База данных обеспечивает масштабирование от 1 кресла до сети без архитектурных тупиков. Таблицы поддерживают мультитенантность (`organization_id`), касса 54-ФЗ не требует ИНН с физлиц, склад допускает мягкий овердрафт.

This document details the database architecture, migration mechanism, and table directory.

---

## 🧭 Documentation Navigation & Authority Links

* 📋 **[AGENTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md)** — Core Identity, Standards, Mojibake Prevention Rules, and General Constraints.
* 🗺️ **[INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md)** — Central Documentation Index.
* 📚 **[docs/README.md](file:///C:/Clinic_MVP/dental-crm/docs/README.md)** — Documentation Knowledge Hub & Specifications Gateway.
* 🏗️ **[ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)** — Monorepo layout, Fastify API structure, Vite Frontend, and Real-time WebSocket architecture.
* 🛣️ **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Comprehensive Fastify API Routes Catalog (`1469` `/api` routes, `1416` OpenAPI paths / `1634` ops, Zod validation, RBAC, DB tables).
* 💳 **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** — 54-FZ fiscal receipts, cashboxes, family shared balances, and payment idempotency.
* ⚕️ **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Clinical rules engine, triggers matching, prerequisite checks, and warning/blocking actions.
* 📞 **[TELEPHONY_AND_PORTAL.md](file:///C:/Clinic_MVP/dental-crm/.agents/TELEPHONY_AND_PORTAL.md)** — Mango/Zadarma/UIS Telephony webhooks, WebSocket broadcasts, Patient Portal OTP auth, and PWA setup.
* 📄 **[DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md)** — HTML-to-PDF rendering, Edge/Chrome headless spawning, and SHA-256 integrity document signing.
* 💬 **[MESSENGERS.md](file:///C:/Clinic_MVP/dental-crm/.agents/MESSENGERS.md)** — Config schemas, API routes, hooks, UI panels, and setup rules for WhatsApp Cloud API & VK MAX bots.

---

<!-- DOCS_DRIFT_METRICS: measured_at=2026-12-31 schema_files=105 pg_tables=313 pg_enums=49 ddl_top_sql=47 ddl_archive_sql=302 ddl_total_sql=349 ddl_max=0364 -->

> **Срез синхронизации БД `2026-12-31` (`HEAD = 92c845d5c4`, `DocsSync-Wave39` / `Batch392` — `B374`, `B375`, `B381` ✅ поверх `Wave34`):**
> - **✅ `d537a48410` (`B374`, `6` ф., `10/10 mut`, `6/6 ×2`, `toothConnectionsAndTimeline6G 6/6 PASS`) · `8cfe734b7c` (`B375`, `16/16 mut`) · `25c52460bd` (`B381`, `12/12 mut`):** `financialTimeseriesBuilder.ts` переведён на `BigInt` + TZ-безопасный `metadata.expenseDate` (`timestamptz AT TIME ZONE`), **`Number(formatKopecksToRubles(` → `0/0`**, `(field: ...)` в `requireSafeKopecksNumber`, `toothConnectionsAndTimeline6G` мигрирован с `12` legacy `signToken` на `issueStaffSession`; **`check-route-callers` `MAX_MULTIPLE_IMPLEMENTATIONS` затянут `224 → 222`** (`scripts/check-route-callers.mjs:1053`); `kopecksToRub*(Number(` (all prod `api`/`web`/`shared`) = **`0/0`** (`B347`+`B352`+`B360`+`B372`).
> - **🟡 Открыто (`Wave40`):** `apps/api/src/routes/financialPnl.ts:483-484` (`::date` vs `AT TIME ZONE`) и `apps/api/src/routes/expenses.ts:229,234` (ISO `expenseDate` TZ); `packages/shared/src/finance/managerialPnlEngine.ts:322..421` (`0%` вместо `null` при `grossRevenueKop === 0`); Ghost JWT-клейм `clinicalRole` (`staffSessionService.ts:108-123` vs `medicalSecrecyWarden.ts`/`permissionChecks.ts`, `64f/102h` в `routes/`); `DDL 0365` под замком владельца (`313` `pgTable`, `105` ф. схемы, `47` top-level SQL до `0364`).
>
> *Предыдущий срез синхронизации БД `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B322`, `B329`, `B330`, `B332`, `B334`, `B339` ✅):*
> - **✅ `92c776adbf` (`B334`) · `487e12fc01` (`B332`, `17/17 mut`, `8/8 ×2`, `HEAD`) · `9421035dae` (`B322`, `5` ф., `13/13 mut`, `4/4 ×2`) · `454a65a697` (`B329`, `14/14 mut`, `56/56 shared`) · `93b890930c` (`B330`, `6/6 mut`) · `07de4f8908` (`B339`, `8/8 mut`):** по живому диску `B334` зафиксированы **`313` `pgTable(`**, **`47` SQL до `0364`**, **`1535` factory calls**; `8` файлов `cashbox/{balanceModules,paymentStages}` (`13 → 0` `kopecksToRubles(Number`); **`kopecksToNumericString(Number(` `api`/`web`/`shared` = `0/0/0`** (single+multiline); fairness `GROUP BY/MIN` вместо `selectDistinct` в `4` сервисах (`outboxRetryQueue`, `planHunterEngine` PG UTC `::text` keyset, `syncWatermarkMaintenanceService` cross-table overdue merge, `TaskQueueService` `countQueueRemainder`); **`apps/api/src/{ai,services/inventory,routes/inventory,db}` `\bNumber\([^;\n]*Kopecks` → `0/0`**.
> - **🟡 Открыто / Замки `DDL 0365`:** `selectDistinct` (`services 1f/1h`: `messengerBridgeService.ts:561` `[ПРОВЕРЕНО: ЧИСТО]`; `routes HEAD 3f/3h` / `WT 2f/2h`: `listInvoicesHandler.ts`, `bonusBalanceService.ts`, `telephonyCallLifecycleHandler.ts` чистится в WT `B335`); `procedure_material_rules.organization_id` (`inventoryTechCardsTable.ts:23`) nullable; у `communication_tasks` (`campaignsSchema.ts:83-92`) нет индекса `(status, due_at, organization_id)`; `api_actor_null` (`1f/2h` `telegramCareRequestsAndCallbacks.ts:165,205`); `api_auth_secret` (`2f/2h`); `createHmac` (`42f/94h` прод; hardcoded secret-литералы `0/0` — `[ПРОВЕРЕНО: ЧИСТО]` `3f/3h`); **`DDL 0365` под замком владельца**. Тест-флаги: `DENTE_DEV_ALLOW_HEADER_ORG` (`6f/10h`, долг `0/0`).
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B295`, `B296`, `B297`, `B299`, `B308`, `B307` ✅):*
> - **✅ `d09a5c56c5` (`B307`, `6` ф., `14/14 mut`, `5/5 ×2`) · `52d01520d5` (`B308`, `10/10 mut`, `5/5 ×2`) · `beaeb57f12` (`B296`, `10/10 mut`, `4/4 ×2`) · `85780882f1` (`B295`, `7/7 mut`, `4/4 ×2`) · `04601ff82b` (`B297`, `12/12 mut`, `66/66` regress) · `d5bf8b168c` (`B299`, `10/10 mut`, `5/5 ×2`):** в `B307` добавлены `GROUP BY/MIN` fairness в `egisz/dispatcher/{outboxQueueProcessor,statusSyncer}.ts` (+ `isNotNull` фильтр) и во всех `4` таблицах `ephemeralRecordsRetentionService.ts` (cross-table merge), плюс keyset-пагинация с микросекундным UTC-курсором в `dispatchDueCareTasks` (`dispatchWorker.ts:146,315,601`); в `crossTenantReconProof.ts:288,321-330` починены ослеплённые пробы `POST /api/waitlist` (`priorityLevel: "high"`) и `POST /api/appointments` (`idempotency-key: generateUuidV7()`, при прогоне проверить строку `:489` `НАРУШЕНИЙ: 1`); `4/4` `warranty_certificates onConflictDoUpdate` защищены `setWhere` по `patientId`, последние `3` `actorUserId` переведены на `resolveVerifiedActorUserId`, `ROT-058` `throw 404` в `treatmentPlan/*` (`0` осталось); **`apps/api/src/{ai,services/inventory,routes/inventory,db}` `\bNumber\([^;\n]*Kopecks` → `0/0` на всех `4` слоях** (`requireSafeKopecksNumber` SSOT в `core/safeJson.ts:51-57`); `pricelistBomQueries.ts:30-90` отдаёт `costKopecks`/`totalMaterialsCostKopecks`/`isSafeExactRub`; в `B295` убраны тихий skip БД и касты в security-тестах, починен `K04.0`.
> - **🟡 Открыто / Замки `DDL 0365`:** `procedure_material_rules.organization_id` (`apps/api/src/db/schema/inventory/inventoryTechCardsTable.ts:23`) остаётся nullable без `.notNull()` (доля `5/50 NULL` из заметки аудита `B295` в этом ходе по SQL не переснималась); у `communication_tasks` (`campaignsSchema.ts:83-94`) нет частичного индекса `(status, due_at, organization_id)`; **`DDL 0365` под замком владельца** (`17` PK + `egisz_outbox UNIQUE` + индексы `payments`/`patient_invoices`/`communication_tasks` + `DENTETB2` restore). Тест-флаги: `api_dev_header_eq1 = 6f/10h` (долг `0/0`), `tests_clin_unguarded = 54f/105h`, `tests_sched_unguarded = 6f/6h`.
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B277`, `B287`, `B288`, `B290`, `B292` ✅):*
> - **✅ `10bb5f43f8` (`B292`, `7/7 mut`, `43/43` regress) · `7263cbec99` (`B290`, `10/10 mut`, `6/6 ×2`) · `9a1664d932` (`B287`, `14/14 mut`, `5/5 ×2`) · `671a3904be` (`B277`, `11/11 mut`, `4/4 ×2`) · `e9ea5efdfe` (`B288`, `8/8 mut`, `4/4 ×2`):** детерминированный `ORDER BY created_at, id` в `managerReports/timezone.ts`; кросс-тенантный fairness `dispatchDueCareTasks` (`MIN(due_at) ASC, organization_id ASC` + `clampSweepLimit`); дедуп `patient_recalls` в `warrantyCycleService.ts`; per-patient изоляция `treatment_items`/`RangeError` в `patientBalanceAndDebtsQuery.ts` и **`routes/inventory/` + `services/inventory/` + `db/` `\bNumber\([^)]*Kopecks` → `0/0`**; SSOT `resolveVerifiedActorUserId.ts` + `TreatmentPlanRouteError 404` (`8` веток, стоп 24ч отравления `idempotency_keys`).
> - **🟡 Открыто / Замки `DDL 0365`:** у `communication_tasks` (`campaignsSchema.ts:83-94`) **нет частичного индекса `(status, due_at, organization_id)`** (добавить в следующий DDL-пакет); `autopilot.general.master_enabled` (`dispatcherCore.ts:102-117,382-385`) даёт head-of-line blocking в `dispatchDueCareTasks`; **`DDL 0365` остаётся под замком владельца** (`17` таблиц без PK + `egisz_outbox UNIQUE` + `payments_document_id_idx` + `3` индекса `patient_invoices` + `DENTETB2` restore). Живые тест-счётчики: `tests_clin_unguarded_eq1 = 54f/105h`, `tests_sched_unguarded_eq1 = 6f/6h`, `api_src_dev_header_eq1 = 6f/10h` (`0/0` долга).
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B270`, `B272`, `B271`, `B273`, `B276`, `B285`, `B283` ✅):*
> - **✅ `a4b2351940` (`B285`, `6/6 mut`, `32/32 ×2`, `AST 0/0/0/0`) · `e96ca989e9` (`B271`, `11/11 mut`, `81/81 ×2`) · `af2096b913` (`B272`, `6/6 mut`, `31/31 ×2`):** **`DENTE_DEV_ALLOW_HEADER_ORG` (`=` и `:`) долг → `0/0`** (живой `apps/{web,api}/src + packages/shared/src`: `6f/10h` = `6` осознанных негативных тест-проб + `4` комментария; `DENTE_CLINICAL_ALLOW_UNGUARDED_[A-Z_]+\s*[:=]\s*['"]?1['"]?`: **`59f/112h`**; `DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS`: **`6f/6h`**); починены `4` теста (`prescriptions` сдвинутый `DOCTOR_ID` + `onConflictDoUpdate`, `waveMedLegalShield` `null laboratoryName`, `patientArchiveReasons323Fz` `withTxLocalRlsTesterRole`, `patientCardBody` явный `doctorId: null` vs omitted `HEAD_DOCTOR_ID`).
> - **✅ `3da7c938ef` (`B276`, `9/9 mut`, `87/87` pass, `route-factories OK`) · `26de0f58d0` (`B273`, `10/10 mut`, `6/6 ×2`, `101/101` regress) · `1e67f145aa` (`B270`, `10/10 mut`, `7/7 ×2`) · `a8ac398881` (`B283`, `9/9 mut`, `11/11 ×2`, `@dental/shared` rebuilt):** `actorUserId` во всех `6` `treatmentPlan/*` хендлерах (**`treatmentPlan/*` `0/0`**; в `routes/` остался `telegramCareRequestsAndCallbacks.ts:165,205` `1f/2h`), `404 TreatmentPlanNotFound` (`ROT-058`), `orgId` в `dropout innerJoin`; детерминированный активный врач и филиал визита в `egiszRoutes`, `setWhere patientId` + `throw 409` в `createCertificateRoute`; `409 ClinicNameRequired` на пробельное имя; `sumKopecks` переведён на точный `BigInt` + `RangeError` в `kopecksToRubles`.
> - **🟡 Открыто (`Wave29`):** `pricelistBomQueries.ts:419,442` (`kopecksToRubles` после `RangeError` из `B283`); `routes/inventory/` `Number(*Kopecks)` (`HEAD = 6f/16h`, `WT = 0h` в работе) + `services/inventory/fefoModules/` (`2f/2h`); `telegramCareRequestsAndCallbacks.ts:165,205` (`actorUserId: null`). **`apps/api/src/db/` `Number(*Kopecks) = 0/0`.**
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B260`, `B261`, `B265`, `B268`, `B267`, `B255` ✅):*
> - **✅ `63194a9463` (`B260`) · `f76eb4ae5e` (`B261`) · `ee6411744e` (`B265`) · `066e3b86b1` (`B268`):** `20` API-сьютов (`prosecutor` 6–15, **`PROSECUTOR_EQ1_LEFT = 0`**, `treatmentPlan*` 4 + `wave15ClinicalFixer`, `sanpin`, `telegram*`, `wave9`, `protectedApiFileDownloadsNeedToken`) переведены на `issueStaffSession` + `FORCE RLS` + `savedEnv` restore. Живой `eq1`: **`HEAD = 7f/7h, WT = 5f/5h`** (`eq0`: `HEAD = 112f/116h, WT = 115f/119h`). **Правило `audit_events` Pass 2:** использовать `onConflictDoNothing` на `organizations` + `onConflictDoUpdate` на `users`.
> - **✅ `bf9112e506` (`B267`, `9/9 mut`, `4/4 ×2`) · `78fd9f8ca0` (`B255`, `9/9 mut`, `3/3 ×2`):** рекурсивное сжатие цепочек слияния `D → B → A → C` (`patientMergeExecutor.ts`), сняты `043/у` в `patientArchiveReasonsAndBlacklistsQuery.ts` и `patientMergeExecutor.ts:363`, `MoneyPrecisionError` (`patientDebtLedger.ts`), `toSafeKopecksNumber` (`procedureRuleRoutes.ts`); `ndflTaxService.ts` → `toStrictSafeKopecks`/`kopecksFromStrictNumber`.
> - **🟡 Открыто (`Wave28`):** `treatmentPlan/*` `actorUserId` (в работе `WT`/`B276–B278`, добавлен `resolveTreatmentPlanActorUserId.ts`), `treatmentPlanRoutes.ts:290-313`, `treatmentPlanDropoutService.ts:80` (`innerJoin`); `packages/shared/src/money.ts:406-412` (`sumKopecks`); `patientBalanceAndDebtsQuery.ts:196-218` (перепроверить `try/catch`); `6` ф. / `16` хитов `Number(*Kopecks)` в `routes/inventory/` (+ `2` сервиса). **`apps/api/src/db/` `Number(*Kopecks) = 0/0`.**
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B258`, `B256`, `B257` ✅):*
> - **✅ `5d0b5266e8` (`B257`, `10/10 mut KILLED`, `7/7 ×2`, `warrantyRoutes 8/8`, `route-factories OK`, `HEAD`) · `703e02fd68` (`B256`, `10/10 mut KILLED`, `4/4 ×2`, `9/10` regress) · `3b651afd86` (`B258`, `5/5 mut KILLED`, `48/48 ×2`, `AST 0/0/0/0`):** `warranty/createCertificateRoute.ts` (BOLA pre-check `patients`+`visits` через `throw WarrantyReferenceNotFoundError` + constraint-scoped `23503`), `prescriptions/prescriptionNumberHelper.ts` (снят `users LIMIT 1`, требуется активный `isMedicalWorker` + `evaluateClinicalAccess`), `reclamationRoutes.ts:209-225` (явный `doctorId: null` сохраняется); `PatientArchiveReasonService` (`409 PatientArchiveBalanceUnverified`, `canForceArchive: false`, `requireSafeKopecks` + `BigInt`-рассрочки), `pricelistBomQueries` (`parseStrictPositiveQuantity`, `BigInt`, org-scoped `LEFT JOIN inventory_items`), `uisSmsChatQuotasQuery` (`RangeError`, `= db` оставлен из-за `domain56CommunicationsFixer.test.ts:132-137`), `patientDebtLedger.ts:176` (`MoneyPrecisionError`), `pricelistReadQueries` (сняты мёртвые импорты); `5` `prosecutor*` волн 1–5 переведены на `issueStaffSession` + `FORCE RLS` + `AUTH_TOKEN_SECRET` (починен `ВЕКТОР 5.8` `[401×5]` → реальная 5-поточная гонка в PG18; **`HEAD eq1 = 26f/27h, eq0 = 86f/87h`**, `WT eq1 = 16f/17h, eq0 = 96f/97h` — `10` `prosecutor*` в работе `B260/B261`).
> - **🟡 Открыто (`Wave27`):** `patientMergeModules/patientMergeExecutor.ts:340-360` (транзитивная цепочка `B -> A -> C` без сжатия пути) и `:363-364` (`043/у`), `patientArchiveReasonsAndBlacklistsQuery.ts:192` (`043/у` + `emergencyBookingCheck.ts`), `patientDebtLedger.ts:26-52` (`parseStandaloneInvoiceKopecks`), `procedureRuleRoutes.ts:42-45` (`B267`), `pricelistBomQueries.ts:256` (`r.inventoryItemId || r.materialItemId || serviceId`), `createCertificateRoute.ts:260` (`onConflictDoUpdate` с другим `patientId`), `patientArchiveReasons323Fz.test.ts` (`UnscopedTenantDbAccessError` `:235,296,325,383`).
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 09ee664131`, `DocsSync-Wave25` — `B248`, `B241`, `B245`, `B249`, `B247` ✅):*
> - **✅ `09ee664131` (`B247`, `12/12 mut`, `4/4 ×2`, `waveL4L6 7/7`, `HEAD`) · `63edbdbbee` (`B249`, `5/5 mut`, `54/54 ×2`) · `b41778f39f` (`B245`, `5/5 mut`, `62/62 ×2`) · `0066899d97` (`B248`, `6` ф., `7/7 mut KILLED`, `5/5 ×2`, `FORCE RLS`) · `31b650ce08` (`B241`, `8/8 mut`):** в `egiszRoutes.ts` случайный `users LIMIT 1` заменён на `resolveEgiszDoctorIdInTx` (`409 DoctorRequired/ClinicNameRequired`), `resolveDuplicatePaymentAlertInTx` подключён в SberPOS и `acquiringGatewayService`; `10` `eq1`-тестов переведены на `issueStaffSession` + `FORCE RLS` (**`eq1 = 31f/32h`, `eq0 = 85f/86h`**); **`apps/api/src/db/` `\bNumber\([^)]*Kopecks` → `0/0`** (`inventoryQuery`, `patientReclamationsQuery`, `pricelistBomQueries`, `pricelistReadQueries`, `uisSmsChatQuotasQuery` → `toSafeKopecksNumber`). **`[ПРОВЕРЕНО: ЧИСТО]`:** все `4` caller'а `patientBalanceAndDebtsQuery.ts` всегда внутри TX/`withTenant*Ctx`; `executiveDoctorsQuery.ts:78` строг (коллизия имени); `pricelistSeedAndReprice.ts:366` защищён guard на `:362`.
> - **🟡 Открыто (`B257`/`B259` + хвосты `B248`/`B245`/`B249`/`B239`/`B241`):** `egiszRoutes.ts:226-233,468` (`users LIMIT 1` автосидинг / `clinics LIMIT 1` без `ORDER BY`), `warranty/createCertificateRoute.ts:150-227` (нет ownership check `patientId` / маппинга `23503`), `prescriptions/prescriptionNumberHelper.ts:74-75` (`.limit(1)` `firstOrgUser` без роли), `patients/reclamationRoutes.ts:214`, `patientRelationships.ts:311` (`400`) vs `patientDuplicates.ts:165` (`409`), `patientArchiveReasonsAndBlacklistsQuery.ts:192` и `patientMergeExecutor.ts:354,364` (`043/у`/`834н`), `patients/helpers.ts:10-25`; `pricelistBomQueries.ts:134,175,178` (`quantity || 1`, `costRub: 0`), `pricelistReadQueries.ts:12`, `uisSmsChatQuotasQuery.ts:27,118,123`, `callerLookupService.ts:304,448-478,520`, `PatientArchiveReasonService.ts:129,140,426,483,737`, `wave14FixerRegression.test.ts:285`, плюс хвосты `B239`/`B241` (`safeJson.ts:34-45`, `sbpQrRouteHandlers.ts:228`).
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B229`, `B233`, `B227`, `B230`, `B237` `aac167613b`, `B236` `b95ee555f8`, `B239` `d408a91a86` ✅):*
> - **✅ `d408a91a86` (`B239`, `7` ф., `6/6 mut`, `7/7 ×2`, `8/8` regress, `HEAD`) · `b95ee555f8` (`B236`, `9` ф., `95/95 ×2`, `8/8 mut`) · `aac167613b` (`B237`, `6/6 mut`, `waveL4L6 7/7`) · `ad8e1d8fe3` (`B229`, `5/5 mut`) · `6059a82fe7` (`B233`, `5/5 mut`) · `d87ae14fc0` (`B227`, `10/10 mut`) · `9b4f0bf956` (`B230`, `9/9 mut`):** `6` DB-модулей → `parseStrictRublesToKopecks` и `toSafeKopecksNumber`; `15` `eq1`-сьютов переведены на `issueStaffSession` + `FORCE RLS` + `AUTH_TOKEN_SECRET` (**`eq1 = 41f/42h`, `eq0 = 74f/75h`**); `outboxRowSender.ts:100-188` `skipped_patient_opt_out`; `resolveDuplicatePaymentAlertInTx` (Zero-DDL `jsonb` merge); `409 PdnClinicNameRequired`.
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` `staffSessionService.ts:103-118`:** ложный `[P0 BUG]` `clinicalRole` **опровергнут** — в таблице `users` (`apps/api/src/db/schema/auth.ts:153-233`) колонки `clinical_role` не существует (`0` в `schema/`); `issueStaffSession` пишет все `4` реальных поля (`role`, `canSignMedicalRecords`, `isMedicalWorker`, `specialties`).
> - **🟡 Открыто (`B248` / хвосты `B239`):** `safeJson.ts:34-45` (`toSafeKopecksNumber` без `string`, `0` на `NaN`/`Infinity`, `Math.trunc` на дробных); дубль `executiveDoctorsQuery.ts:78` + неэкспортируемая `bigIntKopecksToSafeNumber` (`hamiltonFiscalAdapter.ts:349`); `priceFreezeTokensQuery.ts` игнорирует `planDiscountRub`, `unitPriceKop * qty` без `BigInt`; `CashBoxHardwareSummary` (`clinicFiscalQueries.ts:32-42`) без `balanceKopecks`; `documentQuery.ts:735` и `clinicalSliceExtractors.ts:265` (`Number(quantity) || 1`). **Последние `5` ф. `Number(*Kopecks)` (`B248`):** `inventoryQuery.ts:227,229`, `patientReclamationsQuery.ts:71`, `pricelistBomQueries.ts:58,62`, `pricelistReadQueries.ts:53,173`, `uisSmsChatQuotasQuery.ts:44,106`. Плюс `egiszRoutes.ts:392-399,678-684` (`.limit(1)`), `clinicProfileQueries.ts`, `sbpQrRouteHandlers.ts:228` (`payment_channel` в DDL).
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B209`, `B212`, `B216`, `B219`, `B222`, `B225` ✅):*
> - **✅ `5ad81c3afe` (`B225`, `5/5 mut`, `33/33 ×2`) · `c6eef593a5` (`B222`, `5/5 mut`, `29/29 ×2`) · `4e520f0f51` (`B219`, `5/5 mut`, `32/32 ×2`) · `4ea10d088c` (`B209`, `6/7 mut`, `51/51 ×2`):** `20` API-сьютов переведены на подписанный `issueStaffSession` + `FORCE RLS` (в `clinicWorkflows` mock-TX заменён на живую PG18, `auth08wB` проверяет `/api/auth/user/me 200`). *Живой замер `WT`:* `DENTE_DEV_ALLOW_HEADER_ORG = "1"` = **`51` ф. / `52` хита** (после `B225` `56/57`; `= "0"` = **`64` ф. / `65` хитов**; `x-organization-id` в тестах `apps/api/src` = **`112` ф. / `269` хитов**).
> - **✅ `c62babbf59` (`B212`, `9/9 mut`, `FORCE RLS 4/4 ×2`) · `3d630a8d9b` (`B216`, `12/12 mut`, `FORCE RLS 5/5 ×2`):** домен `duplicate_payment_conflict` в живой таблице `proactive_clinical_alerts` (`0` DDL; таблицы `clinical_ops_tasks` в PG18 нет); `billingLookups` → `BigInt+toSafeKopecksNumber`, `taxDeductionXmlBuilder 409`.
> - **🔴 Открыто (`Wave23`, актуализировано в `Wave24` выше):** `clinical_role` опровергнуто (`[ПРОВЕРЕНО: ЧИСТО]`), `B230` запушен, `waveL4L6 L5.1` починен в **`B237` (`aac167613b` ✅, `7/7 PASS`)**. Остаётся `process.env.AUTH_SECRET` vs `AUTH_TOKEN_SECRET` (`labPortalTokenSecurity.ts:37`, `labScanDirectUpload.ts:83`, `7` тестов).
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B207` + `B204` + `B201` + `B193` ✅ поверх `B185` + `B194`):*
> - **✅ `59f8aefa34` (`B207`, `10/10 mut`, `FORCE RLS 3/3 ×2`) · `1fe619fd4d` (`B193`, `10/10 mut`, `FORCE RLS 3/3 ×2`) · `fdd70630ba` (`B204`, `7/7 mut`, `FORCE RLS 3/3 ×2`):** чтение `payment_fiscal_line_allocations` в `ndflTaxService.ts` и `familyFnsTaxService.ts` (ст. 219 НК РФ); pre-bank `409 CardOrderAlreadyPending` в `sberbankPayRoute.ts` (пропуск `SBPA%`); убраны фантомные фолбэки `portalTaxCertRoutes.ts`.
> - **✅ `8341ddf93a` (`B201`, `5/5 mut`, `2× PASS`):** `5` API-тестов мигрированы на подписанный `issueStaffSession` + `FORCE RLS` spoof-проверки. *Живой замер диска (`apps/api/src`):* `DENTE_DEV_ALLOW_HEADER_ORG = "1"` = **`63` ф. / `64` хита** (`= "0"` в `46` ф.); `x-organization-id` в `*.test.*` = **`95` ф. / `223` хита**.
> - **🔎 Факт схемы PG18 (`rg`):** таблицы **`clinical_ops_tasks` в БД НЕ существует (`0` вхождений)**! Живой Zero-DDL SSOT центра задач — **`proactive_clinical_alerts`** (`apps/api/src/db/schema/aiOps.ts:96-153`). Будущий домен **`duplicate_payment_conflict`** (`B212`) добавляется в неё без DDL.
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 6e642246e7`, `DocsSync-Wave21` — `B185` + `B194` ✅ поверх `B181`/`B170`):*
> - **✅ `6e642246e7` (`Batch185`, `7` ф., `10/10 mut`, `7/7 ×2 FORCE RLS`):** закрыты `11` находок `B170` в `portal/payments/*` (`409 DuplicatePaymentConflict`, B-tree PK `eq(...)`, `preSberTx.invoiceId !== preInv.id` до банка, `502/503` vs `402`, `paidAmountKopecks` + `"deposited"`, UUIDv7 ID, `409 CardOrderAlreadyPending`, `toSafeKopecksNumber`). *В работе `B204`:* `portalTaxCertRoutes`, `sberbankPayRoute:277`, `role9:748`.
> - **✅ `0683b50bf1` (`Batch194`, `5` ф., `6/6 mut`, `29/29 ×2`):** 2FP-удалены `2` мёртвых header-константы (`scheduleTimeReservationsRoutes.ts:55`, `templateManagerRoutes.ts:58,72`), `mdlp.test.ts` и `sync.test.ts` переведены на подписанный `issueStaffSession` + `createTenantTestApp` + `DENTE_DEV_ALLOW_HEADER_ORG = "0"` + `FORCE RLS` spoof-доказательства. *Живой остаток тестов:* `85` не-spoof API-тестов / `180` вхождений `x-organization-id`, `71` ф. / `78` вхождений `DENTE_DEV_ALLOW_HEADER_ORG = "1"` (**в работе `B201` — 5 тестов**).
> - **✅ `734960a86f` (`Batch181`, `19` ф., `16/16 mut`, `2× PASS`):** удалены все `16` оставшихся легаси OpenAPI/Zod header-схем `organizationid`/`x-organization-id` в `apps/api/src/routes` и `apps/web/src` (`0` left; Sber `resolveSberOrderOrganizationId`, `FORCE RLS` spoof-тест + `n3EmptyKey` `400`, `check-route-factories PASS`).
> - **✅ `d721ba2f0d` (`Batch170`, `10/11 mut`, `FORCE RLS` M1, `39/39 + 6/6 ×2`):** декомпозиция `portalPaymentsRoutes.ts` (`1050L → 51L` / `46` non-empty фасад + `5` DAG-модулей в `apps/api/src/routes/portal/payments/`, включая `portalPaymentQueries.ts` `35L` с `BigInt` `computeInvoiceNetPaidKopecks` и `isNotSandboxPaymentSql` / `isNotVoidedOrCancelledInvoicePaymentSql(orgId)`); закрыт `ROT-058` unbounded select в `handleGetPaymentStatus` (`sbpQrAndStatusHandlers.ts:254-315`). *`11` находок `B170` в работе `B185`.*
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = da32d733e5`, `DocsSync-Wave19` — `B173/164/162` + `Wave18`):*
> - **✅ `7ba8ae2a6f` (`Batch173`, `9/9 mut`, `FORCE RLS`) · `723b98ba47` (`Batch164`, `12/12 mut`):** удалён легаси-заголовок `organizationid` из Zod-схем `egisz/outbox/outboxActionHandlers.ts` (+ реальный `FORCE RLS` spoof-тест); `apps/api/src` non-test `#0d9488 = 0`.
> - **🟡 Открытые хвосты БД (`Wave19`):** `apps/api/drizzle/0332_g1_m7_whitelabel_pwa_push_and_migration_trojan.sql:11` (`theme_color` `DEFAULT '#0D9488'` → нужна DDL-миграция на `'#0F766E'`, ждёт решения владельца вместе с `DDL 0365`); `16` non-test файлов / `17` хитов `organizationid` OpenAPI/Zod header-схем в `apps/api/src/routes/`; проверить `dashboard.todayIso` на бэкенде для `activeClinicId`.
>
> *Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = ce3ffb7ec8`, `DocsSync-Wave18`)*
> - **✅ `2d997337c6` (`Batch160`, `11/11 mut`, `FORCE RLS`) · `526d63a243` (`Batch157`, `11/11 mut`, `FORCE RLS`) · `8dd0eef119` (`Batch158`, `12/12 mut`) · `9664dea5df` (`Batch152`, `10/10 mut`):** `POST /api/egisz/outbox/:outboxId/retry` (HTTP вне PG TX) + `sberWebhook/idempotencyHandler.ts` (5 fallback-экспортов); 152-ФЗ `isNull(visitId)` / `owner_non_medical` на `POST /visits/:id/attachments`; `organizationId` двойной demo-lock в `usePaidContractStore`/`primaryVisitPackageGenerator`. *Хвосты:* `apps/api/src/routes/egisz/outbox/outboxActionHandlers.ts:13,22` (`organizationid` header → `B173`), `familyFnsTaxService.ts` (`isNonMedicalGood()` → `B169`).
> - **Предыдущий срез БД (`HEAD = c15675ac3b`):**
> - **✅ `b3ef154fc4` (`Batch143`, `14` ф., `+905/-39`, `14/14 mut`) — P0 RBAC финансового контура:** `FINANCE_CASHBOX_WRITE_PERMISSION` (`apps/api/src/security/financeWriteGuard.ts:11-14`, `39` хитов в `c15675ac3b` `apps/api/src/routes`) защитил `29` фин. мутаций в `10` группах роутов (`team doctor 403`, `solo_doctor ok`, OpenAPI scope + лабораторные клинические права сохранены) и убрал `OpenApiAuthError` double-send. *Хвосты:* `8` оставшихся файлов `finance.write` (у `B149` + `accountingPeriodsRoutes.ts:77,119` Owner Decision), `CASHBOX_WRITE_PERMISSION` без `basePermission` (обёрнут в `financeWriteGuard.ts:11-14`), `n8nNodeContractMatrix.test.ts:162` (`APP_URL` `500 vs 501`).
> - **✅ `2b816665fa` (`Batch140`, `13` ф., `+959/-82`, `11/11 mut`, `FORCE RLS`) — P1 счета/орто-прайс/договоры/сниппеты:** `orthoPricelistResolver` детерминированный `ORDER BY` (`code > 804n` + `>0n`), `listInvoicesHandler` `DISTINCT ON` без 500-eviction, `contractDefault*` двойной демо-замок + `""`, `defaultClinicalSnippets` (`6` брендов сняты); **`packages/shared/dist` пересобран!** *Хвосты:* функциональный индекс `coalesce(invoice_id, document_id)` в план **`DDL 0365`**; `paidContractEngine.test.ts:115,197` + `usePaidContractStore.ts` / `primaryVisitPackageGenerator.ts` `organizationId` (в работе у `B152`); `2` демо-источника реквизитов (`contractDefaultParties.ts` vs `demoClinicLegalRequisites.ts`).
> - **✅ `70482698e3` (`Batch138`, `83` ф., `+885/-469`, `10/10 mut`, `7/7 ×2`) · `1590511011` (`B135`) · `ac2ca74277` (`B133`) · `1c6a43eca6` (`B132`):** клиентский SSOT `apps/web/src/lib/effectiveClinicTimezone.ts` (`explicit → activeBranch → live → draft(Day-1) → default`, Zustand v5 SSR `useSyncExternalStore`; **`106`** импортёров в `c15675ac3b`); `clinicProfileDraft?.timezone` **`71/74 → 5/5`** (`0` прод-затенений) + `2` алиаса + `7` `toLocaleDateString` в `patients/` + UTC `consentConfirmedAt`. *Хвост:* `FamilyWalletTaxSection.tsx:89,452` (`B152`). `periodontogramIndices.ts` очищен от брендов; `rlsTesterRole.ts` (`pg_roles` + `sync_change_log` guard).
> - **✅ `642519b37e` (`Batch131`, `14` ф., `+818/-109`, `17/17 mut`, `FORCE RLS`) — закрытие `ROT-058` unbounded `payments`:** `installmentHelpers.ts` и `refundExecutionEngine.ts` переведены на O(1) SQL-агрегаты без слепого `.limit`; `COALESCE(invoice_id, document_id)` + `isNotVoidedOrCancelledInvoicePaymentSql(orgId)` + sandbox-фильтр добиты в `familyBalanceService.ts`, `payrollDataset{Batch,}Query.ts`, `portalPaymentsRoutes.ts` (`batch131PaymentsTailAndTz6G.test.ts`).
> - **✅ `f4616c0bbf` (`Batch123`):** `ROLE_REGISTRY.admin.labelRu` SSOT (`configAuditSnapshot.ts`). *(Хвост: `rlsTesterRole.ts:41-88`.)*
> - **✅ `cb75088ffd` (`Batch116`, `13` ф., `+1259/-100`, `14/14 mut`, `FORCE RLS`) — P1 `COALESCE(invoice_id, document_id)` + net refund/sandbox/`orgId` SQL:** обновлены `12` API-модулей (`invoiceBalanceReconciler.ts`, `refundLookupAndValidation.ts`, `receiptRefundHandler.ts`, `listInvoicesHandler.ts`, `pendingInvoicesHandler.ts`, `bonusRedemptionUtils.ts`, `certificateRedemption.ts`, `sbpRefundRouteHandler.ts`, `sbpWebhook{Context,Refund,Success}.ts`, `revenueAttributionEngine.ts`) с `GROUP BY` на агрегациях счетов и фильтром `isNull(payments.invoiceId)` для `installmentContractId`/`documentId`; тест `batch116PaymentsInvoiceIdCoalesce6G.test.ts` (`943L`). **Правило `orgId`:** во всех SQL-фильтрах платежей/возвратов (`isNotVoidedOrCancelledInvoicePaymentSql(orgId)`, `coalesce(invoice_id, document_id)`) строго передавать `orgId`!
> - **✅ `5e763144c3` (`Batch111`, `28` ф., `10/10 mut`, `check:i18n`):** org-scoped `LEFT JOIN doctorName` на `/records` (`patientRecordsRoutes.ts`, `patientRecordsDoctorJoinAndAdminLabel6G.test.ts`).
> - **✅ `e291377a5b` (`Batch109`, `4` ф., `12/12 mut`) + `3f5f053bc1` (`Batch97`, `15` ф., `11/11 mut`) — аудит PG18 `pg_indexes` и `EXPLAIN`:**
>   * **Дрейф индексов (ждёт ОК владельца на `DDL 0365`, см. `scratch/proposed_0365_indexes_note.sql`):** в живой PG18 **ОТСУТСТВУЮТ** `payments_document_id_idx` (`billingPaymentsAndFiscalSchema.ts:119`) и **`3` индекса `patient_invoices`** (`patient_invoices_org_status_idx`, `idx_patient_invoices_org_created_desc`, `patient_invoices_org_patient_created_idx`; `billingInvoicesSchema.ts:62-73`), а также `(organization_id, id)` для keyset pagination `payments`.
>   * **Распределение связей `payments` (`1396` строк):** `inv=NULL doc=NULL = 665 (47.6%)`, `inv=doc = 360 (25.8%)`, **`inv-only = 275 (19.7%)`**, **`inv!=doc = 50 (3.6%)`**, `doc-only = 46 (3.3%)`; `patient_invoices` = `758 rows / 1928 kB`.
>   * **Правило `isNotVoidedOrCancelledInvoicePaymentSql(orgId)`:** **всегда передавать `orgId`** — без него SubPlan 2 делает Seq Scan `patient_invoices` всех тенантов (`cost=0.00..34.48`); с `orgId` — `1.533 ms` (`SubPlan 2 = 0.231 ms`). *Хвост:* `marketingCampaignCrudHandlers.ts:210-216` (`crmLeads` без `LIMIT`).
> - **✅ `c8e1a499bf` (`Batch102`, `10` ф., `9/9 mut`):** Roles Commit 3B — унифицированы `StaffRole`/`ROLE_DISPLAY_NAMES`/`staffRoleLabels` из `ROLE_REGISTRY`, переименован `PayrollStaffRole`, сняты фантомный `doctorName` и `Выполнить`.
> - **✅ `413804c5ab` (`Batch95`, `81` ф., `+1005/-225`, `9/9 mut`):** дедуп `quick-writeoff-package` SSOT (`check:route-callers PASS`), честная пометка `0n` счёта и изоляция `orgId`.
> - **✅ `17f0abef24` (`Batch92`, `141` ф., `+930/-308`, `9/9 mut`):** честный Day-1/offline статус кассы и телефонии + 7-локальный ключ.
> - **✅ `e8f1d555e4` (`Batch84`, `5` ф., `+1244/-267`, `9/9 mut`):** `dailyFactsWarehouseService` (фикс PG `42702` `k.resolved_clinic_id`), `marketingCohortService` (1-pass SQL agg O(1) RAM), `-2X` + `COALESCE(invoice_id, document_id)` + `isNotSandboxPaymentSql`, `agentC1C4Routes.ts:118-123` осознанно `solo_doctor`-only.
> - **✅ `258f62e18a` (`Batch77`, `13` ф., `8/8 assert-killed`) + `e9c5e7ed5c` (`Batch93`, `14` ф., `10/10 mut`):** `OWNER_ADMIN_ROLES` vs `CLINIC_ADMIN_ROLES`, `ROLE_LABELS` из `ROLE_REGISTRY`, `taskAssigneeRoleSchema`, fail-closed `normalizeStaffRole*`/`canViewManagementNotes` (`aiAndEgiszSchemas.ts:4-8` реэкспорт).
> - **✅ `ff86bba24a` (`Batch68`, `19` ф., `10/10 mut`, `FORCE RLS` verified):** `08P` Фаза A Zero-DDL — `actionTaskMaterializer.ts` поверх `proactive_clinical_alerts`, скоринг кресла `+94`/`-45`, `dicomRoutes.ts:66` (`=== "solo_doctor"`), чистка `emrSaviorDaemon`/`ztlLookAheadDaemon`.
> - **✅ `3fbf6cf172` (`Batch71`, `7` ф., `8/8 mut`):** `fetchRoleMatrixOverrides` бросает `503` на DB-ошибке (+WS `1011`), `domainToolGuards.ts:33` переведён на `isSoloCashboxClinicMode`, `ledgerIntegrityReconciler` (`paymentFlowSignSql` + `COALESCE invoice_id`).
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** живое чтение `orgScope.ts` + stale race `503`. *Хвост:* `MissingPriceAlertHub`/`SplitCatalogPanel`/`clinicalProcedureCatalogService` без явного `orgId`.
> - **✅ `6fc1b8c8f4` (`Batch80`, `15` ф., `8/8 mut`):** `clinics.timezone` из PG18 в `CallerLookupService` + общий `clinicInstantParsing.ts`.
> - **⚠️ Конфликт политики владельца (`DEFAULT_CLINIC_MODE`):** `apps/api/src/db/schema/_common.ts:388` = `"one_chair"`, `apps/api/src/db/schema/auth.ts:62` `.default(DEFAULT_CLINIC_MODE)`. `dicomRoutes.ts:66-67`, `agentC1C4Routes.ts:118-123,378`, `c1c4Tools.ts:550` требуют `=== "solo_doctor"`, а `cashboxAccessGuard.ts:23-26` и `domainToolGuards.ts:33` разрешают `solo_doctor || one_chair`. *Прочие RBAC-хвосты:* `marketer` `patients.read` (`medicalPrivacyPenTest.test.ts:334`), `curator` `analytics.read` → `finance.reports_pnl` (`permissionChecks.ts:29`), `doctor` `finance.write` (`permissionMatrix.ts:206-214`).
> - **⚠️ Инвариант PG18 ролей и FK:** dev-роль `dental` имеет `rolsuper=true, rolbypassrls=true` (в прод-префлайте обязательны `NOSUPERUSER NOBYPASSRLS`); `sync_tombstones` FK `clinic_id_fkey` = `RESTRICT` (`0000_canonical_baseline.sql:7379` `organization_id` = `CASCADE`).
>
> **📦 Архив 1:1 без потерь (`2026-12-30`, `DocsSync-Wave15`):** исторические срезы `2026-12-28..2026-12-30` (`HEAD = 720592d4ef` `Batch69..Batch13`, `ROT-DDL-0365`, `DDL 0316`, `DDL 0360..0364`, `REINDEX`; бывш. `L55–L148`) перенесены 1:1 (`missingNonEmptyLines=0`) в [`.agents/_archive/DATABASE_ARCHIVE.md`](./_archive/DATABASE_ARCHIVE.md). В рутинной работе архив **НЕ читать**!
>
> *(Ниже — базовый инструментальный замер `2026-12-20`.)*
> **Актуальный срез БД (замерен `2026-12-20`, `npm run check:migration-drift` Exit 0):** **324 таблицы** `pgTable`, **105** файлов схемы в `apps/api/src/db/schema/**/*.ts`, **5091 колонка, 49 enum**, **333 SQL** в `apps/api/drizzle/` (`31` top-level + `302` в `_archive/`, `325` распарсенных DDL-таблиц включая `18` партиций, `0` drift), последняя миграция **`0348`** (`0348_money_check_violations.sql`, следующий свободный слот **`0349`**). Предыдущие замеры (`2026-11-27`: 195 табл./292 SQL; `2026-12-15`: 323 табл./331 SQL/`0346`) устарели и заменены этим. Транзакции RLS разделены на `withTenantReadCtx` (`READ ONLY`) и `withTenantWriteCtx` (`READ WRITE`) + strict DB trap (`DENTE_STRICT_TENANT_DB_TRAP=1`); DR-бэкап `DENTETB2` (`schemaBackupRegistry.ts`) — динамический реестр с fail-fast на неклассифицированных таблицах, тенантных таблиц в реестре 310; вне FORCE RLS 8 таблиц: 7 глобальных каталогов без `organization_id` + осознанно non-RLS `public_route_index` (миграция `0316`); без `session_replication_role` в проде (`0` вызовов вне тестов/комментариев).
>
> *(Историческая справка `2026-08-06` ниже сохранена для контекста эволюции PGlite -> PostgreSQL 18.4; актуальные счётчики и транзакционный слой приведены в абзаце выше.)*

> Re-measured 2026-08-06. Read this block before you trust any number below it.
> Every count in this document is a measurement with a date, not a standing fact. The counts as of
> 2026-08-06 are stated inline below and were taken by running `fd`/`jq`/`wc` and by querying the
> live server. The tree is under concurrent edit by several agents, so re-measure before you quote.
>
> What the 2026-08-06 pass found wrong in the previous revision, and corrected in place: the migration
> count and ordinal range, the claim that the drizzle journal matches zero files, the claim that
> `db:reset-seed` is gated by an environment variable, the claim that `drizzle.config.ts` still declares
> `driver: "pglite"`, the schema size and table count, and the claim that no hardcoded connection string
> survives in the repo. Six statements, all of them load-bearing, all of them stale.

> On "verified 2026-07-27" — do not inherit that stamp. Root `AGENTS.md:9` and
> `.claude/rules/dente-database.md` both carry it. What was actually verified on 2026-07-27 was narrow:
> that the engine is native PostgreSQL 18 reached over TCP on `127.0.0.1:5432` and that
> `@electric-sql/pglite` is not installed. Both of those still hold on 2026-08-06. What was NOT
> verified then, and what those documents got wrong anyway, is which directory on disk is the server's
> data directory — see "The `dente-db` directory is not the data directory" below. Treat the 2026-07-27
> stamp as covering the engine question only, and as covering nothing about counts, migrations, RLS, or
> the ability to stand the database up from scratch.

> Corrected 2026-07-28 (kept as history). Everything above the table registry previously described
> PGlite — an in-process, file-based engine with "no network ports (e.g. 5432)". That was wrong, and
> it was wrong in the most damaging way: an agent ordered to read this document complete was told not to
> look for a port that the application in fact requires. That correction was verified by reading
> `apps/api/src/db/client.ts` and `apps/api/src/scripts/migrate.ts` on disk, not recalled, and it still
> holds. The note that `.agents/AGENTS.md:7` "still carries the stale PGlite claim" is itself now stale:
> that line reads `PGlite is NOT installed` as of 2026-08-06.

---

## ⚙️ Core Engine: native PostgreSQL

DENTE runs against a normal, network-connected PostgreSQL server (PostgreSQL 18.4 on this host,
measured 2026-08-06 with `postgres.exe --version` and confirmed by `select version()` against the live
server), reached over TCP at `127.0.0.1:5432`.

*   **Client setup (`apps/api/src/db/client.ts`, 58 lines as of 2026-08-06) — the actual code:**
    ```typescript
    import { drizzle } from "drizzle-orm/node-postgres";
    import pg from "pg";
    export const pool = new pg.Pool({ connectionString: requireDatabaseUrl() });
    export const dbRaw = drizzle(pool, { schema });
    export const db = new Proxy(dbRaw, { / redirects to the ALS transaction if one is open / });
    ```
*   **`db` is a Proxy, not the drizzle instance.** `dbRaw` is the plain drizzle handle; the exported `db`
    is a `Proxy` that, when an `AsyncLocalStorage` transaction is open in `transactionStorage`, forwards
    every property access to that transaction instead. This is how per-request tenant context reaches the
    same connection the RLS policies read. Import `db`, not `dbRaw`, unless you specifically need to
    escape the request's transaction — and if you think you need that, you almost certainly have a bug.
*   **`DATABASE_URL` is required and has NO default *in `client.ts`*.** `requireDatabaseUrl()` throws at
    boot if it is unset or blank. This is deliberate: a hardcoded fallback connection string used to live
    here, which violated the anti-hardcode rule and made a misconfigured app fail late, on the first
    query, with a confusing "relation does not exist" instead of failing immediately with the real cause.
*   The second hardcoded fallback is gone too, as of 2026-08-06. It used to live at
    `apps/api/src/scripts/migrateStateToDb.ts:16` as
    `process.env.DATABASE_URL ?? "postgres://dental:dental@…/dental_crm"`, credentials inline — worse
    there than in `client.ts`, because that script is the destructive seeder (below) and with
    `DATABASE_URL` unset it silently targeted a local database and wiped it. The seeder no longer builds
    its own pool at all: it imports `pool` from `db/client.ts` and therefore inherits
    `requireDatabaseUrl()`. One place raises the error, one place defines the target. What survives in
    that file is the clinic password, admin PIN and staff PIN defaulting to published literals — those
    are kept on purpose because the demo login, the screenshot scripts and test fixtures depend on the
    exact values, and they are now announced by a warning on every run and refused outright under
    `NODE_ENV=production`. Do not copy that pattern into new code.
*   **Env loading is not `dotenv/config`.** `loadAdditionalServerEnv()` walks up to the repo root,
    because `DATABASE_URL` lives in the ROOT `.env`, not `apps/api/.env`. `db:migrate` uses the same
    loader, so the app and the migrator always agree on the target database.
*   **`registerMoneyTypeParsers()` runs BEFORE the pool is created.** Without it, `numeric` columns
    arrive as JavaScript strings: sums concatenate instead of adding, comparisons run as text, and
    `z.number()` schemas reject valid data. See `apps/api/src/db/moneyTypeParsers.ts`. Do not remove or
    reorder that call.

### 🚫 PGlite is NOT used and NOT installed
*   `@electric-sql/pglite` appears in **no `package.json`** in this monorepo (verified 2026-07-28,
    re-verified 2026-08-06). `node_modules/@electric-sql/` exists as an **empty directory — 0 files
    recursively**. An empty scope directory is not an installation; do not read it as one.
*   `apps/api/drizzle.config.ts` **no longer declares `driver: "pglite"`** — corrected 2026-08-06. It now
    declares `dialect: "postgresql"`, calls `loadAdditionalServerEnv()`, reads `DATABASE_URL` and
    `throw`s when it is unset or blank. The previous revision of this document said the opposite and used
    it as the reason to distrust `db:generate`. That reason is gone; a different reason remains, see
    "Migrations" below.
*   `apps/api/src/services/syncEngine.ts` was deleted from disk 2026-08-06 and no longer exists. It
    imported `@electric-sql/pglite` and `@electric-sql/pglite-sync`, neither of which is installed, so it
    could never execute (`ERR_MODULE_NOT_FOUND` on line 1). It started ElectricSQL CRDT replication of 11
    tenant tables and required a live `PGlite` handle as its argument — an argument no caller in this
    repository can construct, because the engine is native PostgreSQL 18.4. Verified before deletion: zero
    importers repo-wide, zero entries across all four `package.json` (the only `package-lock.json` mention
    is drizzle-orm's optional peer dependency), not matched by the test mask `src/**/*.test.ts`, and
    named in no document as a planned feature — every surviving mention describes it as dead. Three more
    files of that era — `src/scripts/patch-owner-credentials.ts`, `src/scripts/seedPglite.ts` and
    `src/scripts/setup-fresh-db.ts` — were deleted the same day on the same evidence.
*   **`apps/api/tsconfig.json` now carries no by-name exclusions at all**; only the test globs remain. All
    four PGlite-era files are gone from disk and their exclude entries went with them, because an
    exclusion naming a file that does not exist is a dangling record that sends the next agent hunting a
    phantom. `apps/api/tsconfig.tests.json` keeps `"exclude": []` — the empty array is load-bearing:
    `extends` inherits the parent's `exclude` when the child omits the key, so deleting that line would
    silently drop all 204 test files out of the types gate.

### 📁 The `dente-db` directory is NOT the data directory — it is a PGlite corpse
Root `AGENTS.md:9` and `.claude/rules/dente-database.md` describe `apps/api/dente-db` as "that server's
DATA DIRECTORY (`PG_VERSION` 18, live `postmaster.pid`)". That is wrong, and it is wrong in a way
that survives a casual check, because the directory really does contain a `PG_VERSION` file reading `18`.
Measured 2026-08-06:

*   `apps/api/dente-db/postmaster.pid` contains PID **`-42` and data directory `/pglite/data`**. Both
    are literal PGlite constants. No PostgreSQL server ever writes a negative PID or a POSIX path on
    Windows. This is a PGlite sentinel file, not a PostgreSQL pid file.
*   `apps/api/dente-db/base/` contains only OIDs `1`, `4`, `5` — `template1`, `template0`, `postgres`.
    A database named `dental_crm` has never existed in that directory.
*   **The real data directory is `.data/pg18`** at the repo root. Its `postmaster.pid` holds PID `13112`,
    which is the same PID `netstat` shows `LISTENING` on `127.0.0.1:5432`, and its `base/` contains OID
    `16389` in addition to the three templates. That extra OID is `dental_crm`.

So: `dente-db` is a leftover, `.data/pg18` is live. Do not cite `dente-db/postmaster.pid` as evidence of
anything, and do not point a tool at `dente-db` expecting to find data.

### 🧨 The server binaries are NOT declared anywhere — `npm ci` destroys the ability to start the database
This is an undocumented onboarding blocker and it is the single most expensive thing in this file.
Measured 2026-08-06:

*   PostgreSQL 18.4 server binaries are present locally at
    `node_modules/@embedded-postgres/windows-x64/native/bin/` — `postgres.exe`, `initdb.exe`, `pg_ctl.exe`.
    **`psql.exe` is NOT in that package.** Only the localized `psql-18.mo` message catalogs ship there, so
    a `fd psql` hit is not a client binary. To run SQL by hand, go through `node` + the `pg` package that
    the API already depends on; there is no CLI client on this host.
*   The package providing them, `embedded-postgres@18.4.0-beta.17`, is **declared in no `package.json` in
    the monorepo and does not appear in `package-lock.json`.** `npm ls embedded-postgres` reports it as
    **`extraneous`**.
*   Consequence: **`npm ci` deletes it.** `npm ci` reconstructs `node_modules` from the lockfile alone, so
    an unlocked, undeclared package does not come back. After a routine `npm ci` there is no
    `postgres.exe` on this machine and no documented way to obtain one — the database becomes
    unstartable, and nothing in the repository explains why.
*   Until someone decides whether to declare the dependency or to document an external PostgreSQL 18
    install, **do not run `npm ci` on this host** without first confirming you can restore the server.
    `npm install` is the safe form; it leaves extraneous packages alone.

---

## 🚀 Migrations

**The real migration runner is custom: `apps/api/src/scripts/migrate.ts`.** It reads `apps/api/drizzle/*.sql`
in numeric order, applies each in its own transaction, and records the filename plus a **sha256
checksum in the ledger table `_dente_migrations`**.

```bash
npm run db:migrate                  # apply pending migrations
npm run db:migrate:check            # dry run — show what WOULD be applied, change nothing
npm run db:migrate:baseline         # mark all files as applied (for an already-provisioned database)
npm run db:migrate -- --strict      # treat a changed checksum on an applied migration as an error
```

*   Still hand-write migration SQL, but not for the reason this document used to give. The old reason
    — "`drizzle.config.ts` still targets the PGlite driver" — is obsolete; the config is correct now.
    The reason that survives is that the drizzle journal does not describe this repo's migration set and
    the runner does not read it (see next bullet).
*   **`apps/api/drizzle/meta/_journal.json` is partially, not totally, out of sync — the old "matches
    ZERO filenames" claim was wrong. Measured 2026-08-06: the journal holds 34 entries**, of which
    **17 match a real `.sql` file by name** — including every RLS migration (`0157`, `0158`, `0159`) and
    the newest, `0160`. The remaining 17 tags have no file, and **113 `.sql` files are absent from the
    journal**. So it is a stale minority index, not a dead file. Two practical consequences: do not
    "clean up" the journal on the assumption that nothing in it is real, and do not treat presence in the
    journal as proof a migration exists. The runner ignores the journal entirely — it globs
    `apps/api/drizzle/*.sql` and sorts on the leading ordinal. The `.sql` file on disk is the source of
    truth.
*   Current state, measured `2026-12-20`: **333 `.sql` files in `apps/api/drizzle` recursively (`31` top-level + `302` in `_archive/`, head `0348_money_check_violations.sql`)**, **324 Drizzle `pgTable` definitions, 49 enums, 5091 columns** (`325` parsed DDL tables incl. `18` partitions), verified via `npm run check:migration-drift` Exit 0 / 0 drift.
*   The SQL splitter is the thing that used to break a clean rollout. `statementsOf()` in
    `apps/api/src/scripts/migrate.ts` once cut files on bare `;`, ignoring comments and dollar quoting,
    which detonated on any migration containing a `DO $$ … $$` block or a semicolon inside a comment.
    As of 2026-08-06 the splitting logic lives in `apps/api/src/scripts/sqlStatements.ts` (239 lines,
    comment-aware and dollar-quote-aware, deliberately kept out of `migrate.ts` because that module runs
    `main()` at import time). Transactional migrations are split on drizzle's `statement-breakpoint`
    marker; only the `--no-transaction` path goes through the general splitter.
*   **A migration is complete only as `.sql` + ledger entry + proof against the database**
    (`.agents/AGENTS.md` §8b). Run `db:migrate:check` before `db:migrate`, and quote both.
*   Ledger state `2026-12-20`: `_dente_migrations` tracks the canonical baseline (`0000`) plus incremental migrations up to **`0348`** (`31` top-level `.sql` files in `apps/api/drizzle/`, `302` archived). Bilateral schema/DDL parity confirmed 100% synchronized via `npm run check:migration-drift` (Exit 0, `0` drift).

### Seeding / reset
```bash
npm run db:reset-seed               # npx tsx apps/api/src/scripts/migrateStateToDb.ts
```

> **🚨 THE SAFETY GATE NOW EXISTS. Implemented 2026-08-06, and this block replaces the "no gate"
> correction written earlier the same day.** That earlier correction was accurate when written: the
> documented `DENTAL_ALLOW_DESTRUCTIVE_DB_RESET` variable was read by nothing, and `clearDatabase()`
> issued 21 unconditional `db.delete()` calls at `migrateStateToDb.ts:63`. The gate is now real code.
>
> What guards the command today (`apps/api/src/scripts/migrateStateToDb.ts`):
> * The whole seed runs inside ONE transaction with `app.current_tenant` set to the organization from
>   the state file, so the clear is scoped to that tenant — measured: `DELETE FROM patients` removes
>   2 rows of 2 under `app.superuser_bypass`, 1 of 2 under a tenant context, 0 of 2 with no context at
>   all. Other clinics' rows are outside what the seeder can see or delete.
> * Row counts of every affected table are printed before anything is deleted.
> * Empty tenant → no gate. Nothing is destroyed, so a first deployment on a clean machine needs no
>   extra variable. Zero friction there is deliberate.
> * **Non-empty tenant → `DENTAL_ALLOW_DESTRUCTIVE_DB_RESET="YES"` is required.** Without it the script
>   exits 1, prints the counts and rolls back; verified — 22 rows counted, 22 rows still present after
>   the refusal.
> * **`NODE_ENV=production` → refused unconditionally**, flag or no flag, both when the tenant holds
>   rows and when any of `CLINIC_LOGIN` / `CLINIC_PASSWORD` / `ADMIN_PIN` / `STAFF_PIN` falls back to
>   its published default.
>
> What is still true and still load-bearing: the command is destructive by design. It deletes 22
> tables' worth of one tenant's rows — telegram receipts, webhook events, chat links, link codes, bot
> configs, communication events/tasks/templates, payments, generated documents, clinical rules,
> treatment scenarios, treatment items, service catalog, visits, appointments, patient consents,
> patients, chairs, users, clinics, organizations. The hardcoded `DATABASE_URL` fallback at line 16 is
> gone: the script now takes its pool from `db/client.ts`, which throws when `DATABASE_URL` is unset, so
> an unset environment no longer silently targets a local database. **Still: do not point it at a
> database you care about.**

---

## 📋 Core Table Registry & Modular Domain Schema (`apps/api/src/db/schema/`)

> Re-measured `2026-12-20` via `npm run check:migration-drift` (Exit 0) + AST/regex count of `pgTable(`:
> `apps/api/src/db/schema.ts` is a proxy re-exporting `apps/api/src/db/schema/index.ts`.
> The schema lives in **105** source files in `apps/api/src/db/schema/`, declaring **324 `pgTable`** definitions, **49** enums, and **5091** columns, fully synchronized with the **325** parsed DDL tables (incl. 18 partitions) in `apps/api/drizzle/` (**333** `.sql` files: `31` top-level + `302` in `_archive/`, last **`0348`**) without drift.
>
> For the complete HTTP endpoint mapping to these tables, see **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** (`1472` `/api` routes via `check:route-callers`, `1416` OpenAPI paths / `1634` ops, verified via `npm run check:openapi`).

### 🧩 Domain Schema Modules (`apps/api/src/db/schema/*.ts`)
1. **`auth.ts`** (6 tables): `organizations`, `clinics`, `users`, `userInvitations`, `portalOtpCodes`, `clinicWorkflows`.
2. **`patients.ts`** (20 tables): `patients`, `patientConsents`, `recentPatientHistory`, `patientServiceLineages`, `lostPatientsFilters`, `familyGroups`, `familyRecommendationSources`, `patientDuplicateMergeQueues`, `patientTaskTickets`, `patientReclamations`, `patientArchiveReasons`, `patientArchiveReasonsAndBlacklists`, `loyaltyPrograms`, `patientBonusBalances`, `bonusTransactions`, `referralCampaigns`, `patientReferralCodes`, `patientReferrals`, `patientDrugAllergies`, `patientRelationships`.
3. **`schedule.ts`** (16 tables): `chairs`, `appointments`, `cancellationReasonsTwoLevel`, `quickAppointmentConfirmations`, `urgentScheduleRequests`, `confirmationPerformanceReports`, `scheduleClipboardItems`, `scheduleTimeReservations`, `rebookingConversionRules`, `singleSessionEnforcements`, `appointmentWaitlists`, `clinicChairs`, `appointmentChannelInheritances`, `externalScheduleActionLogs`, `yandexCalendarSyncs`, `doctorShiftRosters`.
4. **`billing.ts`** (13 tables): `payments`, `patientInvoices`, `invoiceItems`, `cashLedger`, `cashShifts`, `shiftDiscrepancyReports`, `sbpQrTransactions`, `fiscalReceiptQueue`, `paymentInstallments`, `installmentTranches`, etc.
5. **`clinical.ts`** (47 tables): `diagnoses`, `clinicalRules`, `treatmentPlans`, `treatmentPlanStages`, `treatmentPlanItems`, `visitDiaries`, `signedOutpatientCards`, `anesthesiaLogs`, `implantPassports`, `dentalLabOrders`, `pharmacologyCatalog`, `prescriptions`, `orthodonticCases`, etc.
6. **`imaging.ts`** (13 tables): `attachments`, `imagingStudies`, `aiJobs`, `imagingSeries`, `imagingInstances`, `imagingAnnotations`, `xrayScans`, `imagingViewerSessions`, `dicomWorkbenchBundles`, `patientCtPlannings`, `bulkImageOperationLogs`, `diagnocatAiFindings`, `diagnocatReports`.
7. **`inventory.ts`** (13 tables): `inventoryItems`, `warehouses`, `stockBatches`, `inventoryTransactions`, `procedureMaterialRules`, `procedureTechCards`, `procedureTechCardItems`, `sterilizationLogs`, `preSterilizationCleaningLogs`, `autoclaveDailyTests`, `inventoryTransfers`, `inventoryTransferItems`, `mdlpItems`.
8. **`sanpin.ts`** (8 tables): `sterilizerEquipments`, `bactericidalEquipments`, `bactericidalIrradiatorLogs`, `generalCleaningLogs`, `medicalWasteLogs`, `emergencyBiohazardLogs`, `temperatureHumidityEquipments`, `temperatureHumidityLogs`.
9. **`finance_v2.ts`** (8 tables): `cashBoxes`, `cashBoxShifts`, `cashExpenseReasons`, `cashOperations`, `installmentContracts`, `installmentTranches`, `doctorPaymentRewards`, `doctorPayrollStatements`.
10. **`documents_v2.ts`** (3 tables): `documentTemplateCategories`, `documentTemplates`, `documentTemplateVariables`.
11. **`outpatientCore.ts`** (7 tables): `clinicalTeethCatalog`, `toothDefectsCatalog`, `mkbCategories`, `patientToothDefects`, `outpatientTemplateCategories`, `outpatientTemplates`, `outpatientVerifications`.
12. **`communications.ts`** (28 tables): `communicationEvents`, `communicationTasks`, `messageTemplates`, `outboundMessageQueue`, `smsGateways`, `chatDialogs`, `chatMessages`, `telegramLinkCodes`, `telegramBotConfigs`, etc.
13. **`crm_leak_detector.ts`** (1 table): `crmLeakDetectorConfigs`.
14. **`sync.ts`** (2 tables): `syncIdempotencyRecords`, `syncEntityVectors`.
15. **`copilot.ts`** (4 tables): `copilotSessions`, `copilotMessages`, `copilotAlerts`, `copilotFeedback`.
16. **`rag.ts`** (1 table): `clinicalKnowledgeEmbeddings`.
17. **`aiTelemetry.ts`** (1 table): `aiPromptLogs`.
18. **`system.ts`** (12 tables): `auditEvents`, `systemSettings`, `backgroundJobs`, `featureFlags`, `branchOffices`, `backupLedger`, etc.
19. **`periodontogram.ts`** (3 tables): `periodontogram_snapshots`, `periodontogram_teeth`, `periodontogram_sites` (ADR 0013, реляционная пародонтограмма).
20. **`treatmentConsumables.ts`** (2 tables): `treatment_consumables`, `treatment_consumable_deductions` (автосписание расходников по 804н).
21. **`doctorPreferences.ts`**: Настройки и клинические пресеты врачей.
22. **`staffChat.ts`**: Внутренний корпоративный чат персонала и оповещения.
23. **`idempotency.ts`**: Журнал ключей идемпотентности финансовых и клинических транзакций (UUIDv7).
24. **`warranties.ts`**: Учет гарантийных сроков на оказанные услуги и протезирование (Мандат 8e).
25. **`dentalLabOrders.ts`**: Наряды зуботехнической лаборатории (ЗТЛ), цвета VITA, оттиски и этапы примерки (каноническая таблица `lab_orders`).  
   > ⚠️ **Архитектурный статус `ztl_lab_orders` (`deprecated_legacy`):**  
   > Устаревшая таблица `ztl_lab_orders` (миграция `0006_nostalgic_maverick.sql`, RLS закрыт в `0160_rls_perimeter_orphan_tables.sql`) помечена как `deprecated_legacy`. Единым каноническим SSOT монорепозитория является таблица `lab_orders` (`dentalLabOrders.ts`). Физический DROP таблицы `ztl_lab_orders` намеренно не выполняется для сохранения целостности журнала миграций и обратной совместимости. Все новые фичи, роуты и сторы работают строго через `lab_orders`.
26. **`intraoralScans.ts`**: Интраоральные 3D-сканы челюстей (PLY/STL) и привязка к одонтограмме.
27. **`hardware.ts`**: Фискальные регистраторы ККТ, сетевые сокеты, датчики радиовизиографа (RVG).
28. **`integrations/medflexSchema.ts`**: Схемы внешней синхронизации и интеграционных шлюзов.

### 🧭 Core Orientation Tables
| Table Name | Description | Key Fields / Relations |
| :--- | :--- | :--- |
| `organizations` | Tenant organizations (clinics group) | `id`, `name`, `loginId`, `passwordHash` |
| `clinics` | Individual physical clinic addresses | `id`, `organizationId` (ref `organizations`) |
| `users` | Staff members (doctors, admins, owners) | `id`, `role`, `pinCodeHash` (auth by pin code) |
| `patients` | Patient directory | `id`, `phone`, `firstName`, `lastName`, `status` |
| `appointments` | Scheduled patient visits on chairs | `id`, `patientId`, `clinicId`, `status` |
| `visit_diaries` | Medical diaries written by doctors | `id`, `patientId`, `visitStatus` (`draft` \| `signed`) |
| `payments` | Financial transactions recorded | `id`, `patientId`, `amount`, `paymentMethod` |
| `patient_invoices` | Patient bills generated for services | `id`, `patientId`, `totalAmount`, `status` |
| `treatment_plans` | Global dental treatment plans | `id`, `patientId`, `title` |
| `inventory_items` | Warehouse material stock catalog | `id`, `name`, `stockQuantity`, `category` |
| `sterilization_logs`| SanPiN sterilization pouch records | `id`, `barcode`, `cycleNumber`, `result` |
| `imaging_studies` | DICOM/imaging metadata linked to patients | `id`, `patientId`, `studyInstanceUid` |
| `crm_leads` | Marketing / incoming request funnel leads | `id`, `phone`, `status`, `organizationId` |

---

## 🔒 Row-Level Security — live, enforced, and load-bearing (measured 2026-08-06)

RLS is not a plan in this repo; it is deployed and it is doing work. Inventory taken by querying
`dental_crm` directly on 2026-08-06:

| Measure | Value |
| :--- | :--- |
| Tables in `public` | 148 |
| With `rowsecurity` | 147 |
| With `relforcerowsecurity` | 147 |
| Policies in `public` | 147 (all named `tenant_isolation`, all `FOR ALL`, all `TO public`) |
| Policies with a NULL `WITH CHECK` | **0** |
| Only table outside the perimeter | `_dente_migrations` (the runner's own ledger — correct, it has no tenant) |

**Why `FORCE ROW LEVEL SECURITY` is the whole ballgame here.** The application connects as role `dental`.
That role is not a superuser and does not hold `BYPASSRLS` — but it owns all 148 tables. In
PostgreSQL a table owner is exempt from that table's policies unless `FORCE ROW LEVEL SECURITY` is set.
So on this deployment, `ENABLE ROW LEVEL SECURITY` alone would have been decorative: the one role that
ever connects would have bypassed every policy. `FORCE` is what makes the policies apply to it. If you
add a table, `ENABLE` without `FORCE` gives you nothing. Migration `0159` exists for exactly this.

How the tenant reaches the policy. `apps/api/src/db/rls.ts` opens a transaction and issues
`set_config('app.current_tenant', <organizationId>, …)` on entry, on the same connection, so every
subsequent statement in that transaction is filtered. The exported `db` Proxy in `client.ts` is what
routes ORM calls onto that transaction. A query issued outside a tenant context sees
`current_setting('app.current_tenant', true) = ''`, which `NULLIF` turns into `NULL`, and the comparison
yields no rows — fail-closed, not fail-open.

The read and write rules are deliberately asymmetric — read this before you use the bypass. The
`USING` clause accepts an escape hatch: `current_setting('app.superuser_bypass', true) = 'on'` disables
the row filter for reads. The `WITH CHECK` clause has no such escape. Consequence: even with the
bypass enabled, an `INSERT` or `UPDATE` must still land inside the current tenant. You can read across
tenants with the bypass; you cannot write across them. Do not "fix" that asymmetry — it is the design.

Perimeter history, so nobody re-litigates it. Migrations `0157` (enable + policies), `0158`
(superuser bypass) and `0159` (force + write check) established the perimeter. Seven tables were left
outside it and a cross-tenant read leak was reproduced against them: `patient_anamnesis`,
`signed_outpatient_cards`, `cash_ledger`, `payment_installments`, `ztl_lab_orders`, `doctor_assistants`,
`ingested_patients_mapping`. Migration `0160_rls_perimeter_orphan_tables.sql` closed them; all seven now
report `rowsecurity=true`, `forcerowsecurity=true` and one policy each. Note that tables without their own
`organization_id` are covered by a subquery through their parent — `cash_ledger` joins to
`patient_invoices`, for example — so "no `organization_id` column" is not a reason to skip a table.

> НЕ ПРОВЕРЕНО в этой ревизии: an 11-scenario cross-tenant isolation run reported 11/11 passing, and
> a control showing an owner reading 2 of 2 rows without `FORCE` and 1 of 2 with it. Those были measured
> by another agent; this revision re-verified the inventory above and the role/ownership facts, not
> that experiment. The PostgreSQL owner-exemption semantics it relies on are documented behaviour, but
> the run itself is not reproduced here.

When you add a table, RLS is part of the migration, not a follow-up. `ENABLE ROW LEVEL SECURITY`,
`FORCE ROW LEVEL SECURITY`, and a `tenant_isolation` policy with both `USING` and `WITH CHECK`. A table
that ships without them is a tenant leak, and 0160 is the receipt for what that costs.

---

## 🚨 Database Rules for Agents

1.  Drizzle types: use `eq`, `and`, `or`, `ilike` from `drizzle-orm` rather than raw SQL strings
    wherever possible. Never build a `WHERE` clause by string-interpolating ids.
2.  Explicit organization gating: every query MUST filter by `organizationId` (except global tenant
    authentication), or data leaks between clinics. This rule survived the engine correction unchanged
    and is the most frequently violated rule in this repo. **RLS is a second line of defence, not a
    replacement for it** (see the RLS section above): the policies only bind inside a transaction that
    has set `app.current_tenant`, and `USING` still honours `app.superuser_bypass`. Write the
    `organizationId` filter anyway.
3.  Money: amounts are exact to the kopeck (`.agents/AGENTS.md` §8b). Check the column type before
    writing money code — the repo has been migrating integer-rouble/numeric `*Rub` columns toward
    kopeck precision (`apps/api/drizzle/_archive/0131_payments_amount_kopecks.sql` ... `_archive/0308_rot015_echelon1_drop_rub.sql`).
    In Wave 9 (`_archive/0308_rot015_echelon1_drop_rub.sql`), 17 redundant `*Rub` columns across `uis_sms_chat_quotas`,
    `migration_reconciliations`, `doctor_payroll_statements` (+ orphan view `staff_payroll_settlements`), and
    `advance_deposit_taggings` were dropped; `cash_operations.{balance_before_rub, balance_after_rub}` remain
    temporarily due to raw SQL in `apps/api/src/tests/backupSchemaParity.test.ts:309`. Confirm the live
    column type (`*Kopecks` `BIGINT`) instead of assuming legacy `*Rub`.
4.  Read-only tables are a known defect class, not a feature. A number of `db/*Query.ts` modules are
    one-function SELECTs against tables that nothing ever writes to, so they return empty forever
    and the widgets above them render empty forever. Before building on such a module, grep for
    `db.insert(` on its table. If there is no writer, the honest options are to make it real or to
    delete it — never to ship a panel that cannot ever have data.
    *The previous revision said "roughly 65 modules". Measured 2026-08-06: `fd -g '*Query.ts'` finds
    26 files under `apps/api/src`, five of which are `.test.ts` — about 21 modules. Either the 65 was
    counting exported functions rather than files, or it was never measured. The defect class is real;
    the number was not re-derivable, so do not quote it. Count before you cite.*
5.  **Never run `db:reset-seed` against a database you care about.** It is destructive by design. Since
    2026-08-06 it does have real protection — the clear is scoped to one tenant, a non-empty tenant
    requires `DENTAL_ALLOW_DESTRUCTIVE_DB_RESET="YES"`, and `NODE_ENV=production` is refused
    unconditionally — but protection is not permission. See "Seeding / reset" above.

---

## 🧪 ACID Concurrency & Stress Testing Suite (Red Team Invariants)

Начиная с ноября 2026 в контур бэкенда внедрен выделенный сьют высококонкурентных стресс-тестов на реальном PostgreSQL 18 (`apps/api/src/tests/concurrency/`) без моков изоляции данных:

0. ACID Multi-Domain & Deadlock Stress Suite (`acidTransactionStress.test.ts`):
   * Комплексный 20-поточный стресс-тест транзакционной надежности ядра:
     - 20 параллельных транзакций на слот расписания: ровно 1 успешный `201 Created`, ровно 19 отказов `409 Conflict` со структурированным предложением альтернативных окон (`suggestedSlots`), 0 дублей в `appointments`.
     - 15 параллельных списаний по 3 000 ₽ с семейного баланса 10 000 ₽: ровно 3 успешных списания, ровно 12 отказов `402 Insufficient Funds`, остаток в БД строго 1 000.00 ₽ (100 000 копеек), подтверждая `FOR UPDATE` блокировку.
     - Ликвидация взаимных блокировок (Deadlock Immunity): одновременное списание нескольких материалов в противоположных порядках (`[A, B, C]` vs `[C, B, A]`) с сортировкой `.orderBy(asc(inventoryItems.id))` исключает ошибки `40P01 deadlock detected`.
     - Чистота отката транзакций (Rollback Cleanliness): искусственный сбой посреди создания плана лечения/сметы откатывает 100% изменений, оставляя ровно 0 сиротских строк в `treatment_plans`, `treatment_plan_stages`, `treatment_plan_items_new`.
     - Безопасность пула соединений: `allowExitOnIdle: true` и `endPool()` предотвращают зависание Node.js test runner.
   * Детальный реестр зафиксирован в [`docs/testing/ACID_CONCURRENCY_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/ACID_CONCURRENCY_TEST_REGISTRY.md).

1. Schedule Slot Lock & Anti-Double-Booking Defense (`scheduleSlotLockConcurrency.test.ts`):
   * Эмуляция 15 одновременных параллельных запросов (`Promise.all`) на бронирование одного временного слота у одного врача, в одном кресле, для одного пациента или с одним ассистентом.
   * Ровно 1 запрос возвращает `201 Created`, ровно 14 запросов детерминированно получают `409 Conflict` (`AppointmentCreateRejected`, `reason: resource_overlap`).
   * В базе данных создается строго одна запись (Zero Double-Booking).
2. Billing Double-Spend Defense & Exact Kopeck Arithmetic (`billingDoubleSpendDefense.test.ts`):
   * 15 параллельных одновременных списаний по 4 000 ₽ с депозита 10 000 ₽: пессимистическая блокировка `FOR UPDATE` пропускает ровно 2 списания (200 OK) и отклоняет 13 запросов (402 Insufficient Funds). Остаток в PostgreSQL строго 2 000.00 ₽ (200 000 копеек), ровно 2 строки в `payments`.
   * Multi-Tap Replay Storm: 20 параллельных запросов с идентичным `clientMutationId` исполняют ровно 1 списание (19 идемпотентных реплеев), остаток 0.00 ₽, ровно 1 строка в `payments`.
   * Exact Kopeck Integrity: 20 параллельных дробных пополнений по 133.37 ₽ дают ровно 2 667.40 ₽ (266 740 копеек) без float drift.
3. Inventory Stock Deduction & Deadlock Avoidance (`inventoryStockDeductionStress.test.ts`):
   * 15 одновременных завершений визитов списывают материалы по техкартам: упорядочивание строк по `id ASC` полностью устраняет дедлоки PostgreSQL (`deadlock detected`), остатки списываются строго на 15 * qty, создается ровно 30 записей в `inventory_transactions`.
   * Soft Negative Stock (Мандат 8n): 20 одновременных списаний при дефиците 3 единиц никогда не блокируют врача (все 20 возвращают 200 OK), остаток детерминированно уходит в овердрафт -17.000.
   * Bidirectional Mutations: 10 одновременных приходов (+4) и 10 списаний (-2) гарантируют отсутствие Lost Update аномалий с итоговым балансом +20.000.
4. Fastify Route Contracts & PostgreSQL 22P02 Defense (`apiContractsAndErrorHardening.test.ts`):
   * Полная ликвидация уязвимостей CWE-209 и падений PostgreSQL `SQLSTATE 22P02: invalid input syntax for type uuid`.
   * Префлайт-валидация параметров пути (`:visitId`, `:appointmentId`, `:staffId`, `:itemId`), query-параметров (`doctorId`, `patientId`, `date`) и заголовков `Idempotency-Key` до попадания в SQL Drizzle ORM.
   * Детерминированные структурированные ответы клиенту `400 Bad Request` и `404 Not Found` вместо слепых необработанных сбоев `500 Internal Server Error`.
   * Реестр дефектов и проверок зафиксирован в [`docs/testing/API_ROUTES_INQUISITION_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/API_ROUTES_INQUISITION_REGISTRY.md).
5. Invoice & Cashbox Payment ACID Concurrency Suite (`invoiceAndCashboxAcidStress.test.ts`):
   * Concurrent Cashbox Invoice Payment (5 потоков): параллельная попытка оплаты одного счёта 5 разными кассирами даёт ровно 1 успешный ответ `200 OK` и 4 детерминированных отказа `409 Conflict` (`InvoiceAlreadyPaidConflict`) с пессимистической блокировкой `patientInvoices FOR UPDATE`. В `payments` и `cashOperations` создаётся ровно 1 проводка (Zero Double-Spend & Zero Receipt Duplication).
   * Client Mutation Idempotency (10 потоков): одновременная отправка 10 идентичных запросов с одним `Idempotency-Key` возвращает 10 раз `200 OK` с заголовками `idempotency-replayed: true` / `x-idempotency-replayed: true` и ровно 1 строкой в таблице `payments` под защитой `pg_advisory_xact_lock`.
   * Exact Kopeck Integrity: 10 конкурентных оплат по 123.45 ₽ безналичной картой дают строгое увеличение баланса кассы на 1 234.50 ₽ (123 450 копеек) без float drift.
   * Приоритет кассовых счетов клиники: строгое сопоставление эквайрингового безналичного счета (`type: "cashless"`) перед страховыми счетами ДМС (`type: "dms"`), исключая ошибочное зачисление оплат картой на счета страховых компаний.
   * Error Hardening RFC 7807: несуществующий инвойс возвращает структурированный JSON `404 Not Found` (`InvoiceNotFound`) с нулевой утечкой стектрейсов и внутренних путей файловой системы хоста.
6. Infra RLS & AEAD Backup Hardening (`infraP1SecurityAndRlsProof.test.ts`, `autoBackupVaultRunner.test.mjs`):
   * `workspaceProfileHandlers` и `omnichannelBots/triageModules/triageConversationsQuery.ts` переведены с прямых неконтекстных вызовов `db.select()` на `withTenantReadCtx`/`withTenantWriteCtx` (проверено под `DENTE_STRICT_TENANT_DB_TRAP=1` против `FORCE ROW LEVEL SECURITY`).
   * Кластерный `pgDumpClusterBackup.ts` и десктопный `autoBackupVaultRunner.cjs` используют AEAD `aes-256-gcm` с 12-байтным IV и 16-байтным `AuthTag` (с fail-closed отказом при отсутствии `CLINIC_ENCRYPTION_KEY`).
   * `egisz_outbox` `FORCE RLS` (`c1affb3916`, `2026-12-27`): подтверждено под временной ролью `NOSUPERUSER NOBYPASSRLS` (`relrowsecurity=true`, `relforcerowsecurity=true`, `resolveCalls === 0` на чужих/отсутствующих ID). Заметка: baseline-политика `0000_canonical_baseline.sql:10923-10925` (`egisz_outbox`, и соседние `electronic_prescriptions:10935-10945`) кастуют `GUC::uuid` без regex-гарда (fail-closed через PG `22P02`, а не `0` строк как в DDL `0358`).

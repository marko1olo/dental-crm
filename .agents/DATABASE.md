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

<!-- DOCS_DRIFT_METRICS: measured_at=2026-12-20 schema_files=105 pg_tables=324 pg_enums=49 columns=5091 ddl_top_sql=31 ddl_archive_sql=302 ddl_total_sql=333 ddl_parsed_tables=325 ddl_max=0348 -->

> **Срез синхронизации БД `2026-12-30` (`HEAD = origin/main = 598a3b7a06` — `B137/135/133/132/131/116/111/109/97/102/123` + `DDL 0364 → 0365`):**
> - **✅ `1590511011` (`B135`, `effectiveClinicTimezone` Part 1) · `ac2ca74277` (`B133`) · `1c6a43eca6` (`B132`):** клиентский SSOT `apps/web/src/lib/effectiveClinicTimezone.ts` (`explicit → activeBranch → live → draft(Day-1) → default`, Zustand v5 SSR `useSyncExternalStore`; согласовать с `apps/web/src/features/network-hq/useNetworkHqApi.ts`, не `components/network-hq/`); `periodontogramIndices.ts` очищен от брендов; `rlsTesterRole.ts` (`pg_roles` + `sync_change_log` guard).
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
> **Предыдущий срез синхронизации БД `2026-12-30` (`HEAD = 720592d4ef` — `Batch69` + `Batch65` + `Batch66` + `Batch57/59/48` + `DDL 0364 → 0365`):**
> - **✅ `c50dfc4691` (`Batch69`, `18` ф., `+614/-77`, `9/9 mut KILLED`):** добавлен zod-only SSOT **`packages/shared/src/security/roleRegistry.ts`** (`345L`, `16+2`, `admin.executivePnl=false`), дедуп `system_admin`/`marketer`, снят `"superadmin"` из `DICOM_ADMIN_ROLES` (`dicomReceiverRoutes.ts`), закрыты `3` fail-open нормализатора (`rbacMatrix.ts`, `shell/types.ts`, `sanitizers.ts`) и cockpit fallback (`cockpitService.ts`). *В работе `Batch77`: Commit 2 + дедуп `botConfigs`/`channelOverview`/`connectionTesters`.*
> - **✅ `0ae91d9a5e` (`Batch65`, `14` ф., `7/7 mut`):** **`9 → 0`** `dente_whatsapp_bot_configs` `.limit(1)` → SSOT **`whatsappBotConfigSelector.ts`** (`updated_at DESC NULLS LAST, id ASC`). **DDL-блокер `0365`:** `dente_whatsapp_bot_configs` (`apps/api/src/db/schema/communications/channelsSchema.ts:401-432`) всё ещё **ждёт `UNIQUE (organization_id, provider)`** в `DDL 0365`. *`[ПРОВЕРЕНО: ЧИСТО]`*: `mediaHandlerRoutes:142`, `messageSenderRoutes:107,211` (`patients`/`communicationEvents`).
> - **✅ `38008589d4` (`Batch66`, `9/9 mut`):** `order804nCode` в `planHelpers.ts` под `RLS`, SSOT `findCatalogRowByServiceOrCode` в `invoiceComplianceChecks.ts`.
> - **Вершина миграций PG18:** актуальный максимум **`0364`** → следующий свободный номер **`0365`** (`Batch68` работает как Фаза A Zero-DDL поверх `imaging_studies` + `proactive_clinical_alerts`; Фаза B `imaging_watch_folders` + `imaging_ingest_fingerprints` + `UNIQUE (organization_id, provider)` на `dente_whatsapp_bot_configs` ждут ОК владельца на `DDL 0365`).
> - **✅ `2b66bf51d6` (`Batch57`):** `GET /api/bots/configs` возвращает `whatsappConfigs[]` + маска `greenApiToken`; `SettingsStaffTab.tsx` / `settingsInviteRoles.ts` / `StaffActiveList` / `StaffMemberCard` — fail-closed роль `"unknown"`.
> - **✅ `00a7cb07f6` (`Batch59`):** регистронезависимый resolve кодов `order804n` в `planLedgerSync`/`planApprovedInvoiceService`/`invoiceItemsDbBuilder`.
> - **✅ `d360033497` (`Batch48`):** SSOT `deriveDefaultStaffAuthorityFlags` (`authorityTypes.ts`, `useStaffAddForm.ts`, `useStaffProfileForm.ts:20`, `StaffProfilePayrollSection.tsx`; `head_doctor` → `canSignMedicalRecords`, `senior_admin/accountant/registrar/manager` → `canManageMoney`, fail-closed `StaffRole | ""`).
> - **Дополнение `ROT-ROLES-SSOT-6WAY` (историч. срез до `Batch93 e9c5e7ed5c`):** **`6` словарей русских подписей** (не `4`!), **`4` коллизии имени `StaffRole`** (`aiAndEgiszSchemas.ts`, `staffTasksEngine.ts` — **обе закрыты в `Batch93 e9c5e7ed5c`: реэкспорт `:4-8` и `taskAssigneeRoleSchema`**, `payrollStaffTypes:11`, `identityTypes:7`), дубль `system_admin` в `settingsStaffRoleSchema` (`registryTypes:77-82`), дубль `marketer` в `MatrixRoleId` (`roleMatrixTypes:4-8`), `DICOM_ADMIN_ROLES` (`dicomReceiverRoutes:31` очищен в `Batch69`), fail-open дефолты (`rbacMatrix:718-723`, `shell/types:271-279`, `sanitizers:19-35`), `CREATABLE_STAFF_ROLES` без `curator` (`settingsInviteRoles:104`).
>
> **Предыдущий срез синхронизации БД `2026-12-29 22:18Z` (`HEAD = d7f513ded5` — `Batch45 7082c489`):**
> - **`ROT-ROLES-SSOT-6WAY` (`P1`, `Zero-DDL` — `users.role`/`user_invitations.role` = `text NOT NULL`):** подтверждены **6+ расхождений списков ролей**: `aiAndEgisz:91 (16)`, `staffValidation:18 (16)`, `staffTasksEngine:609 (7, конфликт имени StaffRole!)`, `rbacMatrix:31 (12)`, `roleMatrixConstants:17 (13)`, `MatrixRoleId:4 (14)`, `CANONICAL (6)`, `ROLE_PERMISSIONS (18)`, `routeUtils (16)`, `INVITABLE/CREATABLE (14/12)`, `4` словаря русских подписей.
> - **Опасные утечки (в работе `Batch47`):** `ledgerIntegrityReconciler.ts:199-211` unbounded `SELECT * FROM cash_operations` + `financialPnl.ts:620-628` (`analytics.read`); `ROLE_PERMISSIONS.doctor` (`permissionMatrix.ts:192-212`) выдаёт `finance.write` безусловно (`0` `isSoloDoctor` гардов в `routes/cashbox/`); `chief_doctor` split-brain (`isExecutiveRole=true` vs `roleHasPermission("analytics.pnl")=false`), `NON_EXECUTIVE_ROLES_NO_PNL` без `system_admin`, `staffHelpers.ts:196-198` fail-open `"doctor"`; `ADMIN_ROLES` (`identityTypes.ts:57`) без `senior_admin`. **Снято `[ПРОВЕРЕНО: ЧИСТО]`:** `idbClinicDashboard.ts:209-390`, `escapeLikePattern` (`1` файл), `stripForbiddenAdminSecret` (SSOT), `refundExecutionEngine.ts:59,80`.
>
> **Предыдущий срез синхронизации БД `2026-12-29 21:00Z` (`HEAD = 2d89e376a4` — сверка `Batch37 f57bc3ca`):**
> - **Схема ролей (`auth.ts:160,323`):** `users.role` и `user_invitations.role` = свободный **`text("role").notNull()`** (нет `pgEnum` и нет `CHECK`-ограничения в PG18); валидация держится только в прикладном слое.
> - **Расхождение нормализаторов:** `system_admin → null` в `normalizeStaffRoleStrict` (`packages/shared/src/security/rbacMatrix.ts:642-708`) vs `"unknown"` в `normalizeStaffRoleToCanonical` (`rbacMatrix.ts:861-924`).
> - **`totipotencyAndIdempotencyStress.test.ts:119` (`P2`):** синтетический локальный stub Fastify для `idempotencyPlugin` (`0` прод-ссылок).
>
> **Срез синхронизации БД `2026-12-29 20:18Z` (`HEAD = c178900ea1` — `Batch27` + `Batch23` + `R4` + `Batch20/28`):**
> - **✅ `cd5f0fd617` (`Batch27`):** `apps/web/src/components/onboarding/roleOnboardingCatalog.ts:358` очищен от захардкоженной цифры `"12"` (`"Настройте роли и права сотрудников: …"`, подтверждено `git show cd5f0fd617`).
> - **✅ `2ef7c116ca` (`Batch23`):** org-безопасный `clinicId` ветки в `useConsumablesBatchWriteoff.ts` / `visitConsumablesWriteoffIdempotency.test.ts` + RU fiscal errors в `v3F1F2FiscalAndFleetRoutes.ts`.
> - **🔴 `ROT-PRICELIST-SSOT-DRIFT`:** `pricelistSeedAndReprice.ts:27` всё ещё пишет `"30 услуг"` при `33` API vs `31` Web (`Batch30` в очереди коммита L1).
>
> **Предыдущий срез синхронизации БД `2026-12-29 19:41Z` (`HEAD = da0bf17d77` — `Batch18` дрейф ролей, `Batch13` `clinicId`, `Oraxis P0`):**
> - **Таблица расхождения источников/списков ролей (`Batch18` `da0bf17d77` + сверка `Batch37` `f57bc3ca`, проверено на диске):**
>
>   | Источник `[ФАЙЛ:СТРОКА]` | Кол-во | Состав / примечание |
>   |---|---:|---|
>   | `packages/shared/src/schemas/aiAndEgiszSchemas.ts` (`4-8`, ранее `91-110`) | **16** | **Обновлено `Batch93 e9c5e7ed5c`:** чистый реэкспорт `ROLE_REGISTRY` |
>   | `packages/shared/src/security/staffValidation.ts:17-35` (`staffRoleEnumValues`) | **16** | Дубль `staffRoleSchema` |
>   | `packages/shared/src/staff/staffTasksEngine.ts` (`taskAssigneeRoleSchema`, ранее `609-617`) | **7** | **Обновлено `Batch93 e9c5e7ed5c`:** переименовано в `taskAssigneeRoleSchema` (коллизия снята) |
>   | `packages/shared/src/security/rbacMatrix.ts:17-24` (`CANONICAL_STAFF_ROLES`) | **6** | `owner`, `doctor`, `administrator`, `assistant`, `manager`, `curator` (`normalizeStaffRoleToCanonical` `:861-924` возвращает `"unknown"` для `system_admin`) |
>   | `packages/shared/src/security/rbacMatrix.ts:29-42` (`GRANULAR_STAFF_ROLES`) | **12** | Каноническая RBAC-матрица (`8n`, без `admin/system_admin/manager/administrator`; `normalizeStaffRoleStrict` `:642-708` возвращает `null` для `system_admin`) |
>   | `apps/web/src/components/settings/roleMatrix/roleMatrixConstants.ts:17-31` (`ALL_TWELVE_ROLES`) | **13** | `12` ролей + `system_admin` (UI переведён на `.length`: `13/5/8` в `da0bf17d77`) |
>   | `apps/web/src/components/settings/roleMatrix/roleMatrixTypes.ts:4-8` (`MatrixRoleId`) | **14** | `GranularStaffRole` (`12`) + `lab_technician` + `system_admin` (`marketer` дублируется) |
>   | `apps/web/src/lib/clinicCapabilities.ts:269-304` (`ROLES_BY_MODE`) | **2/4/14/16** | По режиму клиники: `solo_doctor=2`, `one_chair=4`, `small_clinic=14`, `network_clinic=16` |
>   | `apps/web/src/workspaceShellModules/sidebarNavigationData.ts:68-73` → `apps/web/src/utils/routeUtils.ts:80-260` | **16** | Делегирует в `getFilteredAppViews`; текст `roleOnboardingCatalog.ts:358` уже очищен от `"12"` в `cd5f0fd617` |
>   | `apps/api/src/db/schema/auth.ts:160,323` (`users.role`, `user_invitations.role`) | **text** | Свободный `text("role").notNull()` (нет `pgEnum` и нет `CHECK` в БД) |
>
> - **✅ `cc96b2a667` (`Batch13`):** org-проверенный `clinicId` ветки в `quickWriteoffSurgery` (`writeOffBatchDeduction.ts`, `visitConsumablesRoutes.ts`, `surgeryWriteoffService.ts`).
> - **✅ `d48ea49c9b` (`Oraxis P0`):** потоковый `>32 MB` `Range 206/416` в `studiesFileStreamHandler.ts:540,590,636`.
> - **⚙️ Инфра-закон PG18/HDD:** dev-API строго `DENTE_BACKUP_MODE=off` + `DENTE_LOW_SPEC=1` (против `161 GB` фоновых чтений `backupRetentionWorker` в `postgres.exe io_worker`).
>
> **Предыдущий срез синхронизации БД `2026-12-29 19:00Z` (`HEAD = d016582b0d` — гард `check-migration-drift` запушен, `ROT-DDL-0365` ждёт ОК!):**
> - **✅ `d016582b0d` (`scripts/check-migration-drift.mjs` + тест, `1886 ms`, `5/5 ×2`, `3/3 mut`, `205/205`):** ловит новые таблицы без `PK`, missing `UNIQUE` и невалидные `ON CONFLICT` таргеты (`EXIT 1`), предупреждает о **`17` legacy PK + `4` UNIQUE** до `ROT-DDL-0365` (FK-гард пока в бэклоге).
> - **🔴 P0 DDL-БЛОКЕР `ROT-DDL-0365` (read-only аудит `f10d919e`, живая PG18 не изменялась):** в `public` **`338` таблиц** (`relkind IN ('r','p')`), ровно **`17 / 338` таблиц без `PRIMARY KEY`** (`0` скрытых: `13` старых из `0176`/`0000` уже удалены `0316`/`0357`), **`4` missing `UNIQUE`** (`egisz_outbox_org_dedupe_unique`, `egisz_audit_logs_org_seq_unique`, `egisz_audit_logs_org_hash_unique`, `prescriptions_org_number_unique`; плюс косметич. `uniq_outpatient_verif_visit` vs `_visit_id_key`) и **`51` missing `FK`**. **Корневая причина:** `0176_complete_missing_schema_tables.sql` влит в `0000_canonical_baseline.sql` без `PK/UQ/FK`. **Ломает 2 прод-потока с `42P10`:** (1) `EgiszOutboxDispatcher.enqueueSignedPackage` (`outboxQueueProcessor.ts:173`, `egisz_outbox`); (2) **`DENTETB2` restore (`schemaBackupRegistry.ts:421-424,785-801`, `ON CONFLICT ("id")` на `10` непустых таблицах / `1 351` строке!)**. Черновик миграции готов: `scratch/proposed_restore_missing_pks.sql` (`405L`, `0` NULL `id`, `0` дублей `id`, `0` дублей `UNIQUE`; `46` FK чистые, `5` с тестовыми сиротами: `egisz_audit_logs.org=1`, `egisz_audit_logs.patient=2`, `lab_items=413`, `lab_order_events=62`, `mdlp_items=7`). **Ждёт ОК владельца на перенос в `0365`!**
> - **✅ `bf519632df`:** `POST /api/egisz/packages` проверяет `generated_documents` по `(id, organization_id)` (`404 DocumentNotFound` / `400 DocumentVisitMismatch`), `outboxRowSender`/`outboxQueueProcessor` fail-closed на пустых `doctorSignedAt`/`moSignedAt`, снят `"1980-01-01"` в `cda/validator.ts`.
>
> **Предыдущий срез `2026-12-29` (`HEAD = 65e7bb526b` — `DDL 0316` QR vs `formatGostOrderNumber`):**
> - **✅ `65e7bb526b` (`ROT-037`, без новых DDL; вершина `0364 APPLIED`, next free `0365`):** клиентский `formatGostOrderNumber` (`apps/web/src/components/lab/labBarcodeQr.ts:102-128`) переведён на `formatShortEntityCode(rawToken, 6)` для UUID (нижние биты `rand_b`) и `.slice(-6).toUpperCase()` для HMAC-SHA256 гостевых токенов (устранена константа `"EYJVCM"` от общего base64url-префикса `"eyJvcm..."`), с сохранением plain-токенов (`.slice(0, 6)`). **Инвариант `DDL 0316` сохранён (`[ПРОВЕРЕНО: ЧИСТО]`):** PG-триггеры `dente_sync_pri_implant_installations()` (`0316_v29_cleanup_phantom_tables_and_public_route_index.sql:244,249,259,470,550`) и `dente_sync_pri_lab_orders()` (`:271,473`) продолжают индексировать `public_route_index` по `IMP-PASSPORT-*` / `WP-*` для обратной совместимости уже напечатанных бумажных QR (будущий переход на `rand_b` требует отдельной DDL-миграции с таблицей алиасов).
>
> **Актуальный срез БД (`2026-12-29`, `HEAD = d40cf95168`, `7` локальных коммитов ждут TLS, `eb1764d859` ✅, `428329f18b` ✅, `d40cf95168` ✅, `3e661ce2b8` ✅, `b1327ea76c` ✅, `DDL 0364 APPLIED` `f61a05f008`, next free `0365`, `apps/api tsc = 0 @ 4096 MB`, `check-backend-rot = 0 / 3965`, `dente:doctor: 9/0/0`):**
> **✅ `KKT/1C 502/400 + BE DICOM + Backup Prune` (`eb1764d859`, `11` ф., `+436/-37`):** пакетный `pruneOldBackups()` (`backupRetentionWorker.ts` + `tenantSnapshotSerializer.ts`) + `DENTE_BACKUP_MODE=off`; **`backups/` `117 506` ф. / `7 012` брошенных орг**; `tsconfig.tests.json` OOM (`1 069` API-тестов, `4085.2 MB`); `cloudKktRoutes 502`, `enterpriseData1cRoutes 400`, BE DICOM PS3.10 §7.1.
> **✅ `Dual-Stream Log + 14 nil-UUID + 4 Stale API Tests` (`428329f18b`, `18` ф., `+199/-64`):** **`silent-catch: 1 → 0`**, **`nil-UUID: 15 → 0`** в `apps/api/src/tests/` (остался только коммент `dashboardOrphanClinicSession.test.ts:28`), `4` красных теста (`infraP1SecurityAndRlsProof`, `treatmentConsumables`, `billingQuery`, `telegramBotPresetsEngine`) → **`×2 PASS`**.
> **✅ `Wave2B` (`d40cf95168`, `11` ф., `109/109 ×2 PASS`, мут. `KILLED`) + `Sanitize 500 Leaks` (`b1327ea76c`, `14` ф., `9/9 ×2 PASS`) + `ApiDicom/LUT/WebGL` (`3e661ce2b8`, `18` ф., `3/3` мут. `KILLED`).**
> **🟡 В работе (`2026-12-29`):** `47c3a68d` (`V11.2`), `d48a7dd5`, `fc9c4595`, `f4c4d118`, `d52d2d98`, `V11.2 VLM Blind`, `ClinicMaterialStack UiWiring`. *(Хвост `Scout 843faefb`: `inventoryDeductionRunner:182-183`, `executiveDoctorsQuery:177`, `5` nil-UUID тестов вне `apps/api/src/tests` или новые находки, `backups/` `117 506` ф. / `7 012` орг.)*
> **✅ `PrescriptionsBypass + 8 fixtureUuid Tests` (`c3060e5cfe`, `10` ф., запушено в `origin/main`):** в `apps/api/src/routes/prescriptions.ts:28,31` оба `allowAdminSecretBypass` переведены в **`false`** (`GET`/`POST /api/prescriptions` больше **не** принимают `admin_secret` bypass; **единственный** оставшийся `allowAdminSecretBypass: true` в `apps/api/src/routes/` — **`PUT /api/licensing/subscription`** в `apps/api/src/routes/licensingRoutes.ts:118` для Control Plane). Nil-UUID `00000000-0000-0000-0000-000000000001` в `apps/api/src/tests/` снижен с `23 → 15` файлов. *(Открытый хвост утечки на `500`: `warrantyPassportHandler.ts:418-422` `details: err.message`, плюс `11` файлов с `error: "DatabaseError"`.)*
> **✅ `AuditNestedTx 28/28 + Warranty Details Leak` (`7083cd8d06`, `6` ф., `3/3` мут. `KILLED`, `api tsc = 0`, `check-backend-rot = 0 / 3965`):** `2/28` `auditMedicalAccessFromRequest` исправлены (`warrantyPassportIssueHandler.ts` внутрь `runIssueTx(tx)` + убран `details: err.message` на `500`, `prescriptionCreateHandler.ts` явный `tx`), `26/28` + `websocket.ts:815` `[ПРОВЕРЕНО: ЧИСТО]`. Зелёные `×2`: `helium210BypassBatch3 (6/6)`, `revenueAutopilotAndCockpit6G (7/7)`, `endoRoutesInquisition (11/11, fixtureUuid)`, `auditMedicalAccessNestedTx (3/3, pool.connect===1)`.
> **✅ `Diary500Leak + PG SQL Sanitizer` (`61102cf80c`, `11` ф., `5/5` мут. `KILLED`, `api tsc = 0`, `check-backend-rot = 0 / 3965`):** `diaryLockHandler.ts` / `signingRoutes.ts` / `handleSigningError.ts` (`WeakMap` + `onHandlerError` после rollback TX, `PinRejected → 403`, единый `sendDiaryNotSavedReply`), `lifecycleHooks.ts` (`publicApiErrorMessage()` маскирует `SQLSTATE`, RU-ошибки PG, `Failed query:`, `idempotency_keys`/`sync_tombstones`, SQL на `>=500`). `23001 RESTRICT sync_tombstones_clinic_id_fkey` закрыт в `telegramReferralLoyalty`, `managerReportsSuite/fixture.ts`, `helium205AuthGovCommsSecurity`; `patientCardBody` и `warrantyRoutes` изолированы через `fixtureUuid`.
> - **✅ `PostWrite404 + EndoNestedTx` (`ab010e4301`, `7` ф., `4/4 ×2 + 11/11 ×2 + 2/2 ×2`, `3/3` мут. `KILLED`, `api tsc = 0`):** закрыты `procedureRuleRoutes` (`DELETE procedure_material_rules` до `tech_card_items`), `revenueAutopilotRoutes` (`acknowledgeProactiveClinicalAlertInTx` до 38-ФЗ согласий), `leadCrudRoutes` (`PATCH/DELETE`), nested TX `endoRoutes.ts:385,406` (`tx` в `auditMedicalAccessFromRequest`, `pool.connect === 1`), починены `endoRoutesInquisition` (`11/11 ×2`, хвост `fixtureUuid`) и `endoCanalJsonbPersistence` (`2/2 ×2`, `staff_sessions`).
> - **✅ `V31 Catch-3 = 0` (`39e0b7a532`, `4` ф., `3/3 ×2 PASS`, `3/3` мут. `KILLED`):** `endoRoutes.ts` (`503`/`404` через `onHandlerError`, `wsBroker` в `onTenantTxCommit`), `photoRoutes.ts`, `yandexCalendar.ts` (`:608,651` `// dente-allow-tx-reply`).
> - **✅ `Batch 4` (`6436dfbf`, `14` ф., `11/11 ×2` + `20/20 ×2`, `4/4` мут. `KILLED`, `API tsc = 0`):** закрыты **`4` реальных P0/P1 бага** — **`waitlist.ts`** (сирота lightweight `patients` на `404 DoctorNotFound` + `500`), **`appointmentsMutationRoutes.ts`** (partial-commit после savepoint при сбое `reverseAbonementUsageOnVisitCancel` + маскировка PG `23503/23505/22P02` под `409` + проброс `onHandlerError` в `appointmentsStatusRoutes.ts`), **`migrationBundleInteractiveRoutes.ts`** (blanket `catch → 400` с утечкой `err.message` после `UPDATE migration_bundles`), **`clinicalDiagnosisHandlers.ts`** (`DELETE` без отката в `POST /api/hr/recent-patients` + `isValidUuid` против `22P02`); `bookingHubRoutes.ts:272` `[ПРОВЕРЕНО: ЧИСТО]`.
> - **✅ `Batch 5` (`977f3272`, `12` ф., `7/7 ×2` + `11` сьютов `×2`, `3/3` мут. `KILLED`, `API tsc = 0`):** `11` оставшихся роут-файлов переведены на `spec.onHandlerError` (`0` `catch` и `0` `return reply.code(4xx)` внутри `defineTenantMutation`); закрыты partial-commit баги в **`chat.ts`** (`uis_sms_chat_quotas` + outbox без события), **`pediatricDiplomaRoutes.ts`** (сирота `patients` в `legal-representative`), **`agentProactiveAndNudgeRoutes.ts`** (`approve`/`dismiss-alert`) + `reclamationRoutes.ts:95,107,122,255,297`. *(Хвост: `curatorRoutes.ts:46` `fetchRoleMatrixOverrides` вне TX под `FORCE RLS` без `rolbypassrls`.)*
> - **✅ `concurrencyRaceCondition.test.ts:277` + `Batch 3` `spec.onHandlerError` (`9d2160c606`):** перед `DELETE FROM payments` очищается дочерняя `payment_fiscal_line_allocations` (FK `ON DELETE RESTRICT` не ослаблялся, `4/4 ×2 PASS`; *сверка `61102cf80c` по `24` файлам `.delete(payments)`:* **`0` падений FK на `payment_fiscal_line_allocations`**, `23/24 PASS`, `1` несвязанный фейл `revenueAutopilotAndCockpit6G.test.ts:1002` `IdempotencyKeyRequired`). В `Batch 3` закрыты маскировка PG `23503` под `422` (`statutoryForms.ts`) и silent `Number(... ?? 0)` на `psrCode` (`routesPatient.ts` → `parseStrictPsrCode`, `0..4 | null`).
> - **✅ `c09105af0a` (`applySettingsBatchUpdate` 2-фазная атомарность):** добавлена проверка UUID + `SELECT id FROM clinics WHERE id = scopeId AND organization_id = input.organizationId` внутри `tx` и разнесены **Phase 1 (полная валидация всех элементов) → Phase 2 (записи и `pg_notify`)** — закрыт реальный partial-commit баг при catch-and-return-`400` в `resolvedAndBatchRoutes.ts:127-134` (`configBundleRoutes.ts` и `Batch 1..3` закрыты через `spec.onHandlerError`, `Batch 4` в очереди).
> - **`DDL 0364` (`f61a05f008`, `0364_sync_tombstone_seq_trigger_and_hot_fks.sql`, `idx: 108`, `when: 1798933000000`):**
>   - **Закрыт критический P0/P1 баг `dente_sync_record_change()` (`0000_canonical_baseline.sql:9808-9867`):** триггер теперь захватывает `v_seq_id` (`RETURNING "seq_id" INTO v_seq_id`), безопасно извлекает `v_clinic_id` (`to_jsonb(OLD)->>'clinic_id'` + regex UUID — безопасно для всех `15` триггерных таблиц, из которых `clinic_id` есть только у `chairs`, `patient_invoices`, `payments`), пишет UTC ISO `v_hlc_ts` и `ON CONFLICT DO UPDATE` с `COALESCE`!
>   - **`syncStreamTransport.ts:657-754`:** двухфазный fallback для исторических `seq_id IS NULL` строк через `sync_tombstones_org_deleted_id_idx` (`0.223 ms`, `54` hit, `0` seq scan по `"Prof"` `876k`!).
>   - **`12/12` горячих FK-индексов** (`6` full + `6` partial `WHERE col IS NOT NULL`, `7` таблиц): `agent_scheduled_tasks`, `clinic_settings_v2`, `user_onboarding_progress` (`.training_sandbox_patient_id` **`30.1×`**, `.user_id` **`2.9×`**), `cash_box_shifts` (`.opened_by_user_id` **`2.9×`**), `periodontogram_snapshots` (`3` FK), `mdlp_outbox`, `crm_lead_stage_history`.
>   - **Глобально PG18 (`900` FK, `864` non-partition):** `covered_full=535`, `covered_any_incl_partial=544`, `missing_full_nonempty=172`, `missing_any_nonempty=163`, `dup_groups=0`, `invalid_indexes=0`. Пруфы: `0364 ×2`, raw SQL replay (`20` stmt), `dente:doctor: 9/0/0`, `check:migration-drift=0` (`47` DDL / `313` табл. / `4932` кол. / `49` enum), `smoke-schema 5/5` (`299/299` FORCE RLS), мутация бага `oldQueryCount=0` подтверждена, `6/6 ×2`, `5/5 ×2`, `4/4 ×2`, `api tsc=0 @ 4096 MB`.
> - **`DDL 0363` (`671d22e101`, `0363_hot_fk_indexes_and_sync_tombstones_clinic.sql`, `idx: 107`, `when: 1798932000000`):**
>   - Добавлены **`13` горячих индексов** (`0` дублей, `0` `CONCURRENTLY`/`VACUUM`/`REINDEX`): `proactive_clinical_alerts(patient_id)` **`27.679 → 0.098 ms (282×)`**, `(acknowledged_by_user_id)` **`3.741 → 0.060 ms (62×)`**, `staff_sessions(user_id)` `0.670 → 0.089 ms`, `autopilot_sequences(org,patient)/(patient_id)/(clinic_id)`, `appointments(attributed_user_id)` `0.562 → 0.108 ms`, `cash_operations(clinic_id)` + `(reason_id)` **`1.008 → 0.059 ms (17×)`**, `payments(clinic_id)` **`0.774 → 0.055 ms (14×)`**, `patient_invoices(clinic_id)`, `stock_batches(inventory_item_id)`, **partial `sync_tombstones(clinic_id) WHERE clinic_id IS NOT NULL`** (**`8 kB` vs `6.06 MB` = `757×` компактнее**, `0.013 ms`). `patients(merged_into_patient_id)` пропущен намеренно (существующий partial `patients_merged_into_idx` уже `0.039 ms / 1 read`).
>   - **`public` FK-покрытие (`900` FK, `864` non-partition, 0-based `int2vector`):** non-partial `517/383 → 529/371` (`178` nonempty); **с учётом partial `IS NOT NULL`: `532 covered / 368 missing`**.
>   - **`syncWatermarkMaintenanceService.ts`:** добавлен **180-дневный watermark-safe батчевый TTL-прунинг `sync_tombstones`** (`LIMIT <= 1000`, `FOR UPDATE SKIP LOCKED`, `seq=0`/`seq_id > safeMaxSeq`/`MIN(lastPullAt) - 1h`; `syncWatermarkPruning6G 5/5 ×2`, `cloudMultiTenant 5/5`).
>   - **🚨 Найден критический баг офлайн-синхронизации (в работе `DDL 0364`):** **`891 684 / 891 684` (`100%`)** строк `sync_tombstones` имеют `seq_id IS NULL` и `clinic_id IS NULL` (триггер `dente_sync_record_change` не пишет `RETURNING seq_id`, а `syncStreamTransport.ts:666,671` `explicitSinceSeq` фильтрует `gt(seqId, ...)` → тихо теряет триггерные удаления после 7-дневной чистки `sync_change_log`!).
>   - **Досье `"Prof"` (`dce70000-1901-40e3-8b57-dd296fa1b8f4`):** `0` ссылок в репо, брошенный ручной миграционный бенчмарк от `2026-12-03` (`876k` tombstones = `98.2%`, `20k` `sync_change_log`, `13.2k` `patient_duplicate_merge_queues`, `18.8k` append-only `audit_events`, `0` пациентов/визитов/оплат; `6 918` орг в локальной PG18). В миграции не тронута!
>   - **Пруфы `0363`:** `db:migrate` ×2 (`4.32s`/`0.11s`), raw SQL replay (`22` stmt), `dente:doctor: 9/0/0`, `check:migration-drift = 0` (`46` DDL / `313` табл. / `4932` кол. / `49` enum), `smoke-schema` PASS, **`apps/api tsc = 0 @ 4096 MB`** (на `3072 MB` OOM `134`!).
> - **`DDL 0362` (`0362_drop_duplicate_fks_and_sync_autovacuum.sql`, `idx: 106`, `when: 1798931000000`):**
>   - Удалены **`2` legacy-дубля FK** с побитово идентичной сигнатурой (`pg_constraint`: `conrelid`, `confrelid`, `conkey`, `confkey`, `confdeltype`, `confupdtype`, `confmatchtype`, `condeferrable`, `condeferred`, `convalidated`; `0` внешних `pg_depend`, `0` ссылок в коде/тестах; с fail-closed проверкой валидированного канона Drizzle в `DO $$`): `patient_invoices_treatment_plan_id_fkey` (оставлен `patient_invoices_treatment_plan_id_treatment_plans_id_fk`, `ON DELETE SET NULL`) и `family_groups_organization_id_fk` (оставлен `family_groups_organization_id_organizations_id_fk`). **`public` дублей FK: `2 → 0`**.
>   - Per-table `autovacuum` на `public.sync_tombstones`: **`autovacuum_vacuum_scale_factor = 0.02`, `autovacuum_analyze_scale_factor = 0.01`** (порог срабатывания `~17.9k` dead вместо дефолтных `178k`, где `autovacuum_count` стоял на `0`). **Сразу после `DDL 0362`:** фоновый `autovacuum` сам сработал (`autovacuum_count: 0 → 1`, `autoanalyze_count: 1 → 2`, `n_dead_tup: 105 627 → 0`) ещё до ручного `VACUUM (ANALYZE)` (`371 ms`, `heap: 115 261 440 → 114 229 248 B`, `891 684` живых строк сохранено, `0` удалений).
>   - **Пруфы PG18:** `db:migrate:check` (`45` ф., к применению `1`), `db:migrate` ×2 (`0.09s` / `0.10s`), raw SQL replay (`3` выражения в `BEGIN ... ROLLBACK`) PASS, `check:migration-drift` Exit 0 (`45` DDL / `313` табл. / `4932` кол. / `49` enum / `0` drift), `smoke-schema.ts` **5/5 PASS** (`299/299` FORCE RLS), `apps/api tsc --noEmit` = **0**.
> - **✅ PG18 `REINDEX TABLE CONCURRENTLY` (Блок A, вне TX, `2026-12-28`, `0` потерь строк, `17/17` валидных индексов, `−45.96 MiB` за `0.21 s`):** `migration_entity_links` (`111` строк, `32 768 B` heap): **`28.92 → 0.08 MiB` (`30 326 784 → 81 920 B`, `925.50× → 2.50×`)**; `egisz_multiple_diagnoses` (`0` строк, `8 192 B`): **`5.73 → 0.02 MiB` (`6 004 736 → 24 576 B`, `733.00× → 3.00×`)**; `periodontogram_sites` (`1` строка, `8 192 B`): **`1.16 → 0.06 MiB` (`1 220 608 → 65 536 B`, `149.00× → 8.00×`)**; `visit_diaries` (`314` строк, `385 024 B`): **`10.48 → 0.16 MiB` (`10 985 472 → 172 032 B`, `28.53× → 0.45×`)**. **`node scripts/dente-cli.mjs doctor`: `9 passed, 0 warnings, 0 failures`** (вместе с ранее отбитыми `−282.99 MiB` суммарно возвращено **`328.95 MiB`** индексного bloat).
> - **Уточнение FK-аудита PG18 (`int2vector` 0-based bug!) и топ-20 горячих кандидатов на `DDL 0363`:** старая цифра `743 / 902` была завышена багом `(i.indkey::int2[])[1:N]` — `int2vector` в PG18 имеет **`array_lower = 0`**, поэтому `[1:1]` пропускал ведущий индекс (`sync_tombstones_org_kind_entity_idx` с `{2,3,4}` возвращал `[3]` вместо `[2]`). Истинный срез по `(string_to_array(i.indkey::text, ' ')::int2[])[1:N]` + `indnkeyatts >= N`: **`902` FK (`866` без дочерних партиций), покрыты `519` (`483`), реально без ведущего B-tree — `383` (`189` на непустых таблицах)**. Горячие лидеры на `DDL 0363`: `proactive_clinical_alerts(patient_id, acknowledged_by_user_id)` (`seq=41 381`, `live=12 621`), `agent_scheduled_tasks(owner_user_id, skill_id)` (`seq=7 649 855`), `clinic_settings_v2(updated_by_user_id)` (`seq=1 121 691`), `autopilot_sequences(organization_id, clinic_id, patient_id)` (`seq=84 570`, `live=1 008`), `staff_sessions(user_id)` (`seq=19 178`, `live=3 697`), `user_onboarding_progress(user_id, training_sandbox_patient_id)` (`seq=41 381`, `live=1 526`), `appointments(attributed_user_id)` (`live=3 313`), `patient_invoices(clinic_id)` (`live=753`, `seq=43 613`), `cash_box_shifts(opened_by_user_id, closed_by_user_id)` (`live=809`), `periodontogram_snapshots(3 FK)`, `mdlp_outbox(registrar_device_id)`, `crm_lead_stage_history(changed_by_user_id)`. **Отдельная находка retention:** `sync_tombstones` (`891 684` строк) на **`98.2%` (`876 000`)** состоит из бенчмарк-организации `dce70000-1901-40e3-8b57-dd296fa1b8f4` (`"Prof"`, `2026-12-03`), а `syncWatermarkMaintenanceService.ts` чистит только `sync_change_log` и `sync_idempotency_records` (нет TTL-очистки `sync_tombstones`!).
> - **`DDL 0361` (`0361_public_duplicate_indexes_cleanup.sql`, `idx: 105`, `when: 1798930000000`):** перепроверена живая PG18 по `(indrelid, indkey, indcollation, indclass, indoption, indisunique, indpred, indexprs, amname)` + `indnkeyatts`/`indnullsnotdistinct`/`reloptions` (`strictMismatches = 0`). Удалены все **`130` побитово идентичных** не-констрейнт, не-уникальных B-tree дублей в **`78` таблицах (`125` групп → `0`, `0` остатка)**: `0` задетых `pg_constraint.conindid`/`pg_depend`, `0` `UNIQUE`/`PRIMARY`/партиций, сохранены `125/125` имён Drizzle (`0/130` жертв в Drizzle или рантайм-коде). `patient_invoices_treatment_plan_id_fkey` не тронут (удалён позже в `DDL 0362`). PG18: `db:migrate` ×2 (`1.41s` / `0.09s`), повтор raw SQL (`208` выражений в `BEGIN ... ROLLBACK`) = PASS, `idx_count`: **`1577 → 1447` (`−130`)**, `SUM(pg_relation_size)` индексов: **`1 423 089 664 → 1 412 055 040 B` (`−10.52 MiB`)**, `SUM(pg_indexes_size)`: **`1 428 914 176 → 1 417 486 336 B` (`−10.90 MiB`)**, `125/125` keepers `valid+ready`.
> - **`schemaTenantIntegrity.test.ts` (починен без ослабления):** Tier 4 теперь проверяет `0000_canonical_baseline.sql` (вкл. покрывающие `idx_appointments_org_patient_starts_at` и `idx_payments_org_patient_created` взамен `0208` после `0302`/`0314`), сохранность `_archive/0208_hardened_indexes_and_fk_cascades.sql`, а также на **живой PG18** наличие `14` актуальных индексов, отсутствие `2` снятых узких и точные `confdeltype` (`7` `SET NULL`, `1` `RESTRICT`) для `8` FK из `0208`.
> - **`DDL 0360` (`0360_fk_indexes_appointments_visits_and_dedup.sql`, `idx: 104`, `when: 1798929000000`):** закрыты все **`28 → 0`** отсутствовавших ведущих не-частичных B-tree индексов на FK, ссылающихся на `appointments.id` (`10`) и `visits.id` (`18`, итого `51/51` покрыты), включая составной `generated_documents_visit_patient_org_idx (visit_id, patient_id, organization_id)`. Удалены **`11` побитово идентичных** не-констрейнт дублей (`visits`: 4, `generated_documents`: 5, `patient_invoices`: 2; сохранены канонические имена Drizzle; `visits indexes_bytes`: `40.75 MiB → 33.06 MiB`, `−7.69 MiB`). Проверено на живой PG18: `db:migrate` ×2 (`0.27s` / `0.07s`), повторное исполнение сырого SQL (`67` выражений) = PASS, `EXPLAIN ANALYZE DELETE FROM visits` (`ROLLBACK`, default planner): `61.788 ms → 24.488 ms` (`−60.4%`), `appointments(rebooking_source_visit_id)`: `Seq Scan 3 778 rows / 159 hits / 0.581 ms → Index Only Scan / 2 hits / 0.033 ms`. `smoke-schema.ts`: **5/5 PASS** (`313` табл., `49` enum, `9/9` hot-path, `299/299` FORCE RLS). `check:migration-drift`: **Exit 0** (`105` ф., `313` табл., `4932` кол., `49` enum, `44` top-level SQL, `314` распарс. DDL вкл. `18` партиций). В Drizzle синхронизированы `appointments_rebooking_source_visit_id_idx` (`appointmentsTable.ts`) и `generated_documents_visit_patient_org_idx` (`generatedDocumentsTable.ts`).
> - **`timelineDbWriter.ts:369` (`TS2339 = 0`):** корневая причина устранена в `clinicalHistoryGenerator.ts` (явный `treatmentPlanId: null` в ветках пациентов 2 и 4 без кастов). **`npx tsc -p apps/api/tsconfig.json --noEmit` = Exit 0**.
> - **Read-only проверка `org 4a625530-d5c9-486b-b520-60aa329abd64`:** брошенный артефакт прогона `sanpin-1792742835576@dente.local` (`2026-10-23`, `0` ссылок в коде; `4` `inventory_items` с 2 одномиллисекундными дублями `"Пакеты комбинированные термосвариваемые (стерилизация)"`, `18` `inventory_transactions`, `16` `bi_analytics_snapshots`, `9` `sterilization_logs`, `3` `public_route_index`, `2` `chairs`, `2` `proactive_clinical_alerts`, `1` `clinics`/`users`/`sterilizer_equipments`/`audit_events`). Данные не трогались.
> - **✅ PG18 `REINDEX TABLE CONCURRENTLY` (вне TX, `0` потерянных строк, `34/34` валидных индексов, `−282.99 MiB` за `2.8 s`, срез `2026-12-28`):** `migration_staging_records` **`187.91 → 0.25 MiB` (`859.00× → 1.14×`, `145` строк, `224 KiB` heap)**; `visits` **`33.06 → 0.58 MiB` (`62.24× → 1.09×`, `899` строк, `544 KiB` heap)**; `patients` **`65.91 → 3.06 MiB` (`7.61× → 0.35×`, `5 065` строк, `8 864 KiB` heap)**. Корневая причина — массовые `INSERT/DELETE` (`scaleBenchmarkRunner.ts:57-103`) без возврата B-tree/GIN страниц стандартным `autovacuum`. В `npm run dente:doctor` добавлен `checkIndexBloat()` (`>= 1 MiB` и `ratio >= 20×`).
> - **Открытые техдолги (обновлено после `DDL 0362`, `2026-12-28`):** **`383 / 902` FK** (`189` непустых; исправлено с ошибочных `743` из-за `int2vector` 0-based!) без ведущего не-частичного B-tree (топ-20 для `DDL 0363` выше); **`0` дублей FK** (закрыто в `DDL 0362`); **`0` bloat-таблиц** (`dente:doctor: 9/0/0`); ретеншен HDD (`audit_events_y2026q3/q4`: `469 330` / `549 787` строк, `clinical_audit_logs_y2026q3/q4`: `468 429` / `421 518`, `sync_tombstones`: `891 684` live / `0` dead / `autovac=1` / `98.2%` = бенчмарк-орг `"Prof"` `dce70000-1901-40e3-8b57-dd296fa1b8f4` без TTL-чистки в `syncWatermarkMaintenanceService.ts`, `sync_change_log`: `190 143` / `127.48 MiB` idx). Локальная роль `dental` имеет `rolsuper=true, rolbypassrls=true` (прод обязан быть `NOSUPERUSER NOBYPASSRLS`). *(Никогда не ставить `REINDEX TABLE CONCURRENTLY` или `VACUUM` внутри транзакционного `db:migrate`!)*
> - **`65b94f565e` / `6a65d074fb` (без новых DDL):** `storno` + `useInvoicesQuery` + `PatientOpenInvoicesCard` (`ACCEPT 9.6/9.6/9.6`), Guard-Hardener V22 (`nav` both, cyrillic `\b`, case-collision), `shared` V21 brands `48 → 4`.
> - **`8c5bfa2ff7` (без новых DDL):** добавлен идемпотентный `apps/api/src/services/demo/deepSeeder/demoPlanItemsSeeder.ts` — сидит **`37` строк** `treatment_plan_items_new` в **`8` демо-планах** (primary + Plans `1..7`), чистая BigInt `*Kopecks` арифметика, legacy `numeric(12,2)` только через `formatKopecksToRubles` (`0` float `/ 100`), привязка `treatment_items.treatment_plan_item_id`.
> - **`9bb6dc645a` (без новых DDL):** `pg_advisory_xact_lock('lead_dedup')` против дублей лидов (`409 LeadDuplicateError`); `patientFieldRequirements` серверный enforcement на `POST /api/patients` (`solo_doctor`/CITO/anon исключения); явная ревизия `confirmIcd10Default: true` (`Z01.2`) в `visit_diary_revisions`; fail-closed `PAYROLL_BATCH_HARD_CAP = 50_000` и `uniqueDoctorIds` в `payrollDatasetBatchQuery.ts`.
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

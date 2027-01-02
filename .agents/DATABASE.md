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

> **Срез синхронизации БД `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B570/B578/B576/B580/B583` ✅ + `Audit50/51/52/53-RO` + `DDL 0365+`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B570` (`6ed7393b52`)** — `treatmentPlanStatusMachine.ts` + портал фильтры; **`B578` (`0c5c082795`)** — close replay/refund/shift locks; **`B576` (`a7a6a42a73`)** — `control-plane` trade-in guard (комментарий о **`0003+`** `'pending_verification'` в `controlPlaneRepository.ts:556` и `inMemoryControlPlaneRepository.ts:377`); **`B580` (`d751204c2d`)** — `AutoclaveNotFound`, strict Y-M-D даты; **`B583` (`a075257be3`, `HEAD`)** — `lanMeshSyncRoutes.ts` (`verifyClinicBridgeAccess`) и `workstationsRoutes.ts:78` (`requireStaffToken: true`).
> - **🔴 P0/P1 открытия (`Audit50/51/52/53-RO`, `B581..B592` в работе):** **[Blocker]** `GET /api/sync/pull` (`routes/sync/index.ts:79-81,187-212`, `syncStreamTransport.ts:440-1160`) выгружает все ПДн/ЭМК/финансы под pre-PIN `clinic_token`; **[Critical P0]** `deploy/rf-prod/docker-compose.prod.yml:115-255` **без `DENTE_BACKUP_MODE=off`** (с `read_only: true` и без `/backups`/`BACKUP_DATABASE_URL`); **[Major P1]** `backupRoutes.ts:200,357-376,411,489,510-578` (`stat` вместо `lstat`, утечка `finalPath`, тихий `success: true` при сбое медиа, ложь «изменения отменены» после `COMMIT`), `backupSnapshotRoutes.ts:273,315-352` (снапшот до `clusterMeta`, утечка файла), `backupCryptoUtils.ts:275` (`pruneOldBackups` игнорирует `backupDir`), `archiveAndLegacyRestorer.ts:425-427` (256 MiB RAM `DENTETB1`), `crudRoutes.ts:797-801` vs `patientMergeAndArchiveQuery.ts:208` (несовпадение `pg_advisory_xact_lock`), `patientMergeReconciliation.ts:89-125,479-520,631`, unbounded `SELECT` (`labOrderQueryDb`/`shiftReconciliationEngine`/`insuranceAnalyticsHandlers`/`appointmentsNextFreeSlotsRoutes`/`bankStatements`/`utilizationRoutes`/`doctorProfitabilityCalculator`/`bonusBalanceService`/`networkConsolidatedPnlService`). **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit53-RO`):** `DENTETB2` (`0` `readFileSync`, `0` `replica`, Tarjan/Kahn, `AuthTag`), `init-runtime-role.sh`.
> - **🔒 Расширенная очередь `DDL 0365+`:** **`public_route_index` join-table** (вместо JSONB-бомбы `812` ID / `32 520 B`), **`cash_box_shifts` partial unique index**, **`sterilization_packaging_type_check` (`0000_canonical_baseline.sql:4091` + уход от `'ЦСО'`)**, **`trade_in_credits` `'pending_verification'` (`control-plane 0003+`)**, **`proactive_clinical_alerts` GIN/`text_pattern_ops`/severity idx (`aiOps.ts:144-149`)**, **`clinical_ops_tasks` & `unmatched_imaging_inbox`** (+ прежние: `stock_batches.expiration_date NULLABLE`, `schedule_time_reservations.chair_id`, partial `UNIQUE auth_recovery_tokens`, `doctor_shift_rosters.doctor_id text->uuid`, `lead_time_days 3→5`, `parent_transaction_id`, `appointments.clinic_id`, `inventory_supplier_invoices.supplier_id`, `UNIQUE sterilizer_equipments`/`lab_orders`).
>
> *Предыдущий срез синхронизации БД `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B560` `a53421d5e5` ✅, `B562` `89d7f07ff5` ✅, `B563` `f85764219c` ✅, `B564` `b9c3706c6b` ✅, `B565` `9e3d120ea6` ✅, `B567` `9810500fea` ✅, `B579` `abdbd9bcef` ✅):*
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B579` (`abdbd9bcef`, `9/9 PG18, 16/16 mut`)** — атрибуция ЗП (`COALESCE(appt,plan)`, `paidAt`, `NOT EXISTS clawback`), advisory lock на сессиях персонала + двойной `isActive`, tie-breaker и `truncated` в `billingPaymentsHandler`; **`B562` (`89d7f07ff5`, `6/6 PG18, 13/13 mut`)** — `pg_advisory_xact_lock` автоклава/remakeSeq, org-владелец, BigInt `labOrderId` replay; **`B563` (`f85764219c`)** — `409` идемпотентность накладной, `clinicId`/BigInt в прогнозе, снят фантомный сторно; **`B564` (`b9c3706c6b`)** — `deletedAt` + sorted diff в `persistSessionTaintedLabels`; **`B565` (`9e3d120ea6`)** — MWL `orderBy(startsAt,id)`; **`B560` (`a53421d5e5`, `8/8 PG18`)** — `canSpend=false`, хэш `inviteToken`, `one_chair` schema; **`B567` (`9810500fea`)** — `canSpendFamilyWallet=false` и CHECK-комментарий `kraft_*`.
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Wave56`):** **`dicom_ae_routes`** (`apps/api/src/db/schema/hardware.ts:82-122`) не имеет колонки `allowedIps` — ранний check `scpServerEngine.ts:769,813,994,1155` по `this.mwlAllowedIps` легитимен; `curatorQuery.ts:38-41` (fail-closed `bigint`).
> - **🔴 Открыто (`Wave56` / `DDL 0365+` кандидаты):** **`public_route_index`** (`apps/api/src/security/publicRouteIndex.ts:75,170,257`) — JSONB-бомба `dente_sync_pri_organizations` (**`812` `candidateOrgIds` / `32 520 B`** на горячем имени!); **`packages/shared/dist`** (`123` устаревших, `82` сиротских `.js`). **Новые кандидаты `DDL 0365+`:** склад (`4`: `lead_time_days` default `3→5`, `parent_transaction_id`, `appointments.clinic_id`, `inventory_supplier_invoices.supplier_id`), стерилизация/ЗТЛ (`2`: `UNIQUE sterilizer_equipments(org, serial_number)`, `UNIQUE lab_orders(org, order_number)`), CHECK `kraft_*`. *(Суммарно к прошлой очереди: `stock_batches.expiration_date NULLABLE`, `schedule_time_reservations.chair_id`, partial `UNIQUE auth_recovery_tokens`, `doctor_shift_rosters.doctor_id text->uuid`, `unmatched_imaging_inbox`, `clinical_ops_tasks`, `control-plane DDL 0003+`.)*
>
> *Предыдущий срез синхронизации БД `2027-01-02` (`HEAD = 51fd27245b`, `DocsSync-Wave55` — `B555` `17bf268011` ✅, `B557` `913c771e73` ✅ + `Audit44-RO`):*
> - **✅ В `HEAD = 51fd27245b` (`Wave55`):** **`B555` (`17bf268011`, `16/16 mut`)** — `escapeLikePattern` для `ё` (`patientMergeAndArchiveQuery.ts:8,127`), advisory lock по `phone`/`snils`/`name` (`:231,236,241`), **`ensureFamilyLinkInTx`** (`dualSourceMergeService.ts:222,745`), защита главы семьи и `422` для несовершеннолетнего в `patientRelationships.ts`, последовательные запросы в TX (0 `Promise.all` на 1 pg-коннекте в `tx`); **`B557` (`913c771e73`, `15/15 mut`)** — знаковые `BigInt` суммы куратора без `*100n`, `409 CuratorInactive` + аудит **`curator.stage_updated`** (`curatorStageHandler.ts:39,98`), строгие Y-M-D даты.
> - **🔴 Открыто (`Audit44-RO` + `B555` + `B560..B567`):** **`patientRelationshipsSchema.ts:169-175,208`** (близкие родственники по умолчанию получают `canSpendFamilyWallet: true`, алиас `isPrimaryPayer → canSpendFamilyWallet`); **`ROT-AUDIT44-02/03`** (гонка `cycleNumber`/`barcode` автоклава без `pg_advisory_xact_lock`, `expiresAt=NULL` в `shiftCloseAutoclaveSaver`, нет org-проверки `autoclaveId`); **`ROT-AUDIT44-05`** (`copilotEventLogDb.ts:575,588` нет `isNull(deletedAt)`, `crm_call_batch` `Promise.all(6)` против `pg.Pool max:5`); **`ROT-AUDIT44-06/07`** (`labOrder*` FK/replay/BigInt, `inventoryConsumptionSql` `LIMIT` без `ORDER BY` + сторно); **`ROT-AUDIT44-08/09`** (`fioMatcher` `slice(-10)` — +1 к `33` ф., `ingestPipeline` распак до lock, MWL без `ORDER BY`); **`unmatched_imaging_inbox`** физически отсутствует (используется `imaging_studies` `binding_status IN ('unassigned','pending_review')`, gap к `MANDATE §4` / `DDL 0365+`).
> - **🔒 `Hard Locks`:** `control-plane DDL 0003+` (`trade_in_credits` `'pending_verification'` + kill-switch audit), `packages/shared/dist` пересборка в тихом окне, `DDL 0365+` (`stock_batches.expiration_date NULLABLE`, `schedule_time_reservations.chair_id`, partial `UNIQUE auth_recovery_tokens`, `doctor_shift_rosters.doctor_id text->uuid`).
>
> *Предыдущий срез синхронизации БД `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B543+B548` `5d9eb29bed` ✅, `B549` `4c31c142a5` ✅, `B550` `da60af9aff` ✅ + `Audit42-RO`):*
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B548` (`5d9eb29bed`)** — `proactiveAlertsRepository` fail-closed `ELSE false` при пустых `targetRoles`, `clinicFiscalQueries` (`CashBoxNotFoundError 404` + без мутации `"main"`), `actionTaskMaterializer` (`windowStart`/discount/sandbox), `loyaltyFamilyRoutes` (`LoyaltyFamilyHttpError`), `duplicateFuzzyMetrics` E.164; **`B543` (`5d9eb29bed`)** — `recoveryRoutes`/`recoveryOwnerRoutes`/`invitation*`/`budgetLink`/`pep*` (`isValidUuid` закрывает `hash-as-bearer` в `invitationManagementRoutes.ts:485-491`); **`B549` (`4c31c142a5`)** — `FamilyWallet` fail-closed permissions и `duplicateScorer` full E.164; **`B550` (`da60af9aff`)** — `DEFAULT_CLINIC_TIMEZONE` в `ledgerIntegrityReconciler`.
> - **🔴 Открыто (`Audit42-RO` `ROT-AUDIT42-03/07/11/14`, `B555`/`B557`):** **`patientMergeAndArchiveQuery.ts:61,90,110,127,155,190`** (двойной `escapeLikePattern` ломает поиск дублей `е/ё`! + `slice(-10)` advisory lock + `LIKE '%tail%'` seq scan + `.limit(250)` без `ORDER BY`); **`dualSourceMergeService.ts:20-32,68-73,262,266,287-320,402,543,614`** (авто-`isLegalRepresentative`/`isPrimaryPayer` по общему телефону, `+7` на не-РФ `9*`, вырезание не-ASCII букв, вся картотека в RAM, `"Пациент без имени"`); **`patientRelationships.ts:208,232,320-321,330-340,636,730-740`** (дефолт `canSpendFamilyWallet = true`, нет проверки возраста, `365.25`, `Number()` без safe check, неполный `audit_events`, сироты `headPatientId`/`familyGroupId`); **`invitationManagementRoutes.ts:88,220-263,379`** (`senior_admin`, нет `.for("update")`, регистр `owner`, истёкшие `"pending"`); **`curatorStageHandler.ts:30,57-76`** (`users.isActive` + аудит). **`DDL 0365+`:** прежняя очередь без изменений (`stock_batches.expiration_date NULLABLE`, `schedule_time_reservations.chair_id`, partial `UNIQUE auth_recovery_tokens`, `doctor_shift_rosters.doctor_id text->uuid`).
>
> *Предыдущий срез синхронизации БД `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B528` `1417602878` ✅, `B536+540` `18064bed05` ✅, `B537` `1f34e9ba31` ✅, `B538` `d410e18425` ✅, `B544` `23424b2e89` ✅, `B545` `9656ce1cf8` ✅ + `Audit41-RO`):*
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B528` (`1417602878`) + `B536+540` (`18064bed05`)** — атомарный `patchClinicScalePresetRequest` (`409 ExtraChairsConfirmRequired`, `[0..6] workingDays`, `expirationUnknown`, `createIfMissing`); **`B537` (`1f34e9ba31`)** — `/setup/init` + `owner ORDER BY` + `wallet ≠ payer`; **`B538` (`d410e18425`)** — `owner_lifecycle` / `doctorCommissions` история; **`B545` (`9656ce1cf8`)** — `409 NoActiveChair`, `OR`-delete смен, `DESC+limit` резервов, `visitPerioRoutes` strict `visitId`.
> - **🟡 Сдано в WT (`Batch543`) / 🔵 В работе (`B547`/`B548`/`B549`):** `budgetLinkHandler`/`invitation*`/`recovery*` (`Batch543`); `copilotEventLogDb` (`tainted_labels` JSONB cap + mid-turn persist, `B547`); `clinicFiscalQueries:366,437` (`FOR NO KEY UPDATE` на `organizations`, не-мутация `"main"`), `proactiveAlertsRepository:606,650`, `actionTaskMaterializer`, `fiscalQueueWorker`, `loyaltyFamilyRoutes` (`B548`); `familyGroupWriteRoutes:725-757` (`B549`).
> - **🔒 `DDL 0365+` (макс. сейчас `0364_sync_tombstone_seq_trigger_and_hot_fks.sql`):** **`stock_batches.expiration_date NULLABLE`**, **`schedule_time_reservations.chair_id`**, partial **`UNIQUE auth_recovery_tokens(organization_id, token_hash) WHERE channel = 'local_uac'`**, **`doctor_shift_rosters.doctor_id text->uuid`** *(+ прежний список ниже)*.
>
> *Предыдущий срез синхронизации БД `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52`):*
> - **✅ Закрыто в `Wave52` (`d86fd0204f..f59bebb2c6`):** **`B525` (`f59bebb2c6`, `16/16 mut`):** `portalOtpCodes.purpose` (cross-purpose guard), `FOR UPDATE` attempt cap, `900s` `auth_date` replay guard, `createCardOrder` reservation; **`B534` (`384a064e9a`, `13/13 mut`):** разделены **`isPrimaryPayer ≠ canSpendFamilyWallet`** (`familyGroupWriteRoutes`, `patientRelationships`, `portalFamilyRoutes`), блок несовершеннолетнего главы семьи, **`fiscalReceiptQueue FOR UPDATE 409`**; **`B528` (`1f3bdd0ea9`, `8/8 mut`):** SSOT `clinicProfileCatalog.ts` *(незакоммиченная правка **`B536` WT** в `apps/api/src/db/settings/clinicScalePresetQueries.ts:11-13,288-350`: `confirmResetExtraChairs`/`applySchedule`/`hideUnlistedModules` — в `HEAD` ещё НЕТ!)*; **`B532` (`e946c20853`):** `signatureSvg` на `sms_otp`. *Перепроверено на диске:* `patientSearchCore.ts:801-803` уже выставляет `canSpendFamilyWallet: true, isPrimaryPayer: false, canViewRecords: false`.
> - **🔴 Открыто (`Audit38/39-RO`, `Batch543` в работе, `DDL 0365+`):**
>   * **`Audit39-RO` Critical (`IN PROGRESS Batch543`):** **`budgetLinkHandler.ts:56-94` / `budgetSigningService.ts:500-505,723-771`** (nested TX deadlock на `max:5/10` + сырой `gen.token` в `audit_events.reason`); **`invitationRoutes.ts:246-248` / `invitationManagementRoutes.ts:240-303,495-498`** (hash-as-bearer, чужой отзыв `owner`-инвайта, `limit(50)` со старыми `"pending"`); **`recoveryRoutes.ts:104,122,169-256,390` / `recoveryOwnerRoutes.ts:144-195,266-310` / `recoveryHelpers.ts:230-244` / `db/schema/auth.ts:279-313`** (RAM-only replay, `ownerLookup` без `ORDER BY`, проглоченный `bypassActive`, E.164 `slice(-10)` full scan).
>   * **Новые кандидаты `DDL 0365+` (`Audit39-RO`):** partial **`UNIQUE (organization_id, token_hash) WHERE channel = 'local_uac'`** на **`auth_recovery_tokens`**; **`chair_id UUID NULL`** в **`schedule_time_reservations`** (`"Все кресла"`).
>   * **`Audit38-RO` + `Audit39-RO` очередь (`B535..B542` / `Batch544+`):** `/setup/init`, `ownerLookup`, `staffMutationRoutes`, `payoutAccessService`, `aiUndoLedger` (`chairId`), `scheduleDoctorShiftsRoutes` (`OR`-delete, `22P02`), `scheduleTimeReservationsRoutes` (`limit(500)` oldest), `appointmentDefaults` (auto-INSERT `"Кресло 1"`), `staffQueryRoutes` (`doctorCommissions`), `visitPerioRoutes`, `visitConsumablesRoutes`.
>
> *Предыдущий срез синхронизации БД `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B505`, `B511..B514`, `B516`, `B517`, `B521`, `B522`, `B524`, `B526`, `B527` ✅ + `Audit35/36/37-RO`):*
> - **✅ `B524`/`B526`/`B527` (`67e8dad8bb..81c128f16e`):** закрыты `ROT-SYNC-RECONCILE-CASHBOX-BYPASS`, `ROT-SYNC-INVOICE-PAID-STATUS-INJECTION`, `ROT-SYNC-HLC-FUTURE-60S-POISON`, `ROT-RECONCILE-TOMBSTONE-GAP`, `ROT-IDB-CROSS-ORG-CLEAR-AND-SYNC-GAPS`, `ROT-BACKUP-DELTA-REBUILD-PER-PAGE`, `sbpWebhookSuccess` (`resolveVisitBranchClinicId` вместо несуществующего `visits.clinicId`).
> - **🔴 `Audit37-RO` (`patient_relationships` проверено!):** **`ROT-PATIENT-REL-PRIMARY-PAYER-LEAK` [Critical]** (`familyGroupWriteRoutes.ts:84,102,696` + `patientRelationships.ts:390,550` приравнивают `isPrimaryPayer = canSpendFamilyWallet` → ребёнок на обратном ребре выгружает НДФЛ родителя в `portalTaxCertRoutes.ts:299-316`).
> - **✅ Закрыто в `Wave51`:** **`B522` (`67e8dad8bb`):** `resolveAlertVisibilityPolicy` SSOT + `GET /api/clinical/ops-alerts` & `POST /:id/acknowledge` (`FORCE RLS`/expiry/`solo_doctor`); **`B511` (`57180ab4a0`):** batch upsert/30d lookback в `actionTaskMaterializer` + `withSavepoint` в `VisitWorkOrderService`; **`B512` (`9fa3b09466`):** `xray_scans.id=studyId` + advisory locks + `onConflictDoNothing` + STOW atomic; **`B513` (`2d65988630`):** сторно с сохранением `quarantine`/`expired`/`recalled` + 2-step `LIMIT 50` накладных; **`B514` (`9994431d1e`):** PG18 saga state + `clientMutationId` в `paymentFiscalSaga`/Sberbank; **`B516` (`5cac6b5439`):** zero-DDL HMAC `bookingOtpProofToken` + `FOR UPDATE`; **`B517` (`21fa6dec80`):** `vaultLoopbackAuth` (`internal_backup_vault`); **`B521` (`0e80277114`):** `targetRoles` на `sanpin_inventory`.
> - **🔴 Открыто (`Audit36-RO` + `DDL 0365+`):** `ROT-SYNC-RECONCILE-CASHBOX-BYPASS`, `ROT-SYNC-INVOICE-PAID-STATUS-INJECTION`, `ROT-SYNC-HLC-FUTURE-60S-POISON` (`tooth_states.updated_at +60s`), `ROT-RECONCILE-TOMBSTONE-GAP`, `ROT-BACKUP-DELTA-REBUILD-PER-PAGE`, `syncStreamTransport.ts:747-845` (усечение `tombstones`/`vectors`), `loadTreatmentPlan` unbounded `syncTombstones`, направление writer'а `patient_relationships` (`portalTaxCertRoutes.ts:300-316`). **Опц. `DDL 0365+` (из [`08U`](./architecture/v2-horizon/08U_ORTHOGONAL_CLINIC_CAPABILITIES_AND_PRESETS.md)):** `organizations.{capability_profile_jsonb,ownership_format,tax_profile_tag}` (nullable, additive); `DEFAULT_CLINIC_MODE = "one_chair"` (`_common.ts:388`, `auth.ts:62`) **Hard Lock**; баг `_confirmResetExtraChairs` в `clinicScalePresetQueries.ts:156` (всегда деактивирует кресла сверх `1|3|5`).
>
> *Предыдущий срез синхронизации БД `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B494..B507` ✅ + `Audit33-RO`/`Audit34-RO`):*
> - **✅ Закрыто в `Wave50` (`386d948f2b..69cb4f1d46`):**
>   * **`B497` (`c5e5543f73`) + `B507` (`686958148d`):** `idempotencySelfManaged` расширен на Public/Webhook route factories (`routeFactories.ts:45,209,244,287,613,710,782`; `warmLanStandbyRoutes.ts:183,234,276`; `aestheticOrthoPerioRoutes.ts:470,510,552`) и `cryptoProNativeRoutes.ts:899` (**`_idempotencyContext` = `0` вне `idempotencyPlugin.ts`!**); единый advisory lock `retail_placeholder_patient` в `3` точках (`refundExecutionEngine`, `billingLookups`, `acquireLockAndReplayStage`); **булев `isMedicalWorker` всегда эмитится в auth/demo/login JWT**.
>   * **`B495` (`3163c0c318`) + `B496` (`a0998958c5`) + `B498` (`69cb4f1d46`):** `onConflictDoNothing` в облачной ККТ (`CLOUD_KKT_DEDUP_PENDING`), lock order бонусов (`patients → balances → TTL`), сохранение частичных `paidAt`/`cashOperationId` в `installmentTranchePayRoutes`.
>   * **`B500` (`cea3f1c463`):** `isMedicalWorker === false` проверяется первым в `medicalSecrecyWarden` и `statutoryCatalogCache`; `BOOKABLE_CLINICAL_ROLES + isMedicalWorker` в `appointmentDefaults`/`trainingSandbox`/`payrollTypesAndQueries`.
> - **🟡 В работе (`WT`) & `DDL 0365+` (текущий максимум: `0364_sync_tombstone_seq_trigger_and_hot_fks.sql`):**
>   * **Кандидаты `DDL 0365+`:** `auth.ts:217` (`users.is_medical_worker DEFAULT true` → убрать), `system.ts:121-122,143` (`prodoctorov_sync_exports` без `UNIQUE(organization_id)`), `xray_scans.study_id`, **`unmatched_imaging_inbox`**, **`clinical_ops_tasks`** *(факт-чек `Audit34-RO`: Phase A пока пишет в `proactive_clinical_alerts`!)*, `imaging_instances UNIQUE`, `inventory_supplier_invoices UNIQUE`, `stock_batches.expiration_date NULLABLE`, `lab_orders.{clinic_id,treatment_item_id}`, `payment_execution_sagas.fiscalization_owner`, `payment_refund_item_allocations`, `doctor_salary_advances`.
>   * **`IN PROGRESS (WT)`:** `B511` (`actionTaskMaterializer.ts`, `VisitWorkOrderService.ts:534,633` `withSavepoint`), `B512` (`dicomPatientAutoBinder`/`bindingOrchestrator`/`studiesBindingHandler`, `xray_scans.id`, `stowHandler`), `B513` (`stornoBatchRestoration.ts:199,264`, `invoiceDraftAndItems.ts:112` `JOIN LIMIT 200`, `invoiceStatusAndApproval.ts`). **`OPEN`:** `ROT-FISCAL-SAGA-DOUBLE-CHECK` (`paymentFiscalSaga.ts` `23505`/lock/JSONB overwrite).
>
> *Предыдущий срез синхронизации БД `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B480` `6dbd1d6103` ✅, `B488` `d9df84bd25` ✅, `B489` `c0e7294a1c` ✅, `B493` `2e9bc244d8` ✅, `B487` `54912773ee` ✅ + `Audit32-RO`):*
> - **✅ Закрыто в `Wave49`:**
>   * **`B480` (`6dbd1d6103`, `8/8 mut`):** `FOR UPDATE` на мутациях приёмов; `withSavepoint` на `mdlpOutboxService` (`visitDeductionHandler`), интеркоме (`appointmentsMutationRoutes`) и `importDataHelpers`; bounded `dayConfirmations` `reminder:%`; `sync_tombstones` по `seq_id` + лимит `deletedIds`; **`GREATEST(last_value, MAX(col))` sequence restore guard** в `pgRestorerSchemaAndDag.ts`; удалён `SELECT current_setting` из `audit.ts`.
>   * **`B489` (`c0e7294a1c`, `12/12 PG18, 6/6 mut`):** атомарное сохранение `schedule` в `POST /api/onboarding/v2/complete` внутри `executeIdempotentMutationTx` с `idempotencySelfManaged: true` (`routeFactories.ts`, `idempotencyPlugin.ts:155`, `onboardingV2Routes.ts:200`). *(В WT `B497` **`IN PROGRESS`**: `warmLanStandbyRoutes.ts:183,234,276` и `aestheticOrthoPerioRoutes.ts:470,510,552` переводятся на `idempotencySelfManaged: true`.)*
>   * **`B493` (`2e9bc244d8`, `5/5 mut`):** записи `prodoctorov_sync_exports` вынесены из `READ ONLY TX` (`GET /slots` и `GET /pricelist.xml` post-409); `audit.test.ts` разделён на `CrossTenantContextError` vs реальный PG18 FK `23503`. **`B488` (`d9df84bd25`):** keyset `DISTINCT patient_id <=500` (cap `25k`) в `rebookingRoutes`. **`B487` (`54912773ee`):** `rowFieldDispatcher` unknown method → `"other"`, `hasMore`/`truncated` на лимите `1000` приёмов (`appointmentsQueryRoutes.ts:225-228,269-270`).
> - **🔴 Открыто (`DDL 0365+` и `IN PROGRESS (WT)`):** **`apps/api/src/db/schema/system.ts:121-122,143`** (`prodoctorov_sync_exports` имеет только `index`, **нет `UNIQUE(organization_id)`**); **`auth.ts:217`** (`is_medical_worker DEFAULT true` — связка с `statutoryCatalogCache.ts:44-52,69` `IN PROGRESS (WT)`); `cloudKktFactory.ts:668-684` race `23505` (`B495` WT); `refundExecutionEngine.ts:760-769` гонка дублей `"Розничный покупатель"` (`B497` WT); `guaranteeLetterUsageHandlers.ts` (нет `dms_usage_ledger`, `B497` WT).
>
> *Предыдущий срез синхронизации БД `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `B473` `ca5757ffbb` ✅, `B476` `6a81e864dc` ✅ + `Audit30/31-RO`):*
> - **✅ Подтверждено `Audit31-RO`:** **`0`** сырых Fastify HTTP-роутов вне 5 `routeFactories` (`3` WS upgrade: `/api/speech/live`, `/api/ws/schedule`, `/api/ws/telephony`), **`0`** ручных `tenantTxSelfManaged`, **`0`** runtime `db.*` и `(db|tx).transaction(` в прод-роутах, **`0`** `session_replication_role` в прод, `1` прод `onRoute` (`rateLimit.ts:152`). **`B473` (`ca5757ffbb`):** дельты `outcome` применяются строго после выхода из `SAVEPOINT`.
> - **⚠️ `T.A.R.S.` факт-коррекция `Audit31-RO` (`read_file` на диске!):** **`apps/api/src/serverModules/lifecycleHooks.ts` СУЩЕСТВУЕТ (`559 L`)** — строки `:241-242` содержат валидный комментарий о переводе на `routeFactories.ts` и отключении глобального `onRoute` (ссылка в `apps/api/src/db/rls.ts:228` актуальна, удалять не нужно!).
> - **🔴 Критические риски и `DDL 0365+` (`Audit30/31-RO` + `B476`):**
>   * **`users.is_medical_worker DEFAULT true` (`apps/api/src/db/schema/auth.ts:217`, кандидат `DDL 0365+`!):** любой SQL `OR eq(users.isMedicalWorker, true)` молча возвращает `accountant`/`marketer`/`admin` как врачей (в `B476` `medflexIntegrationService` отфильтрован по `BOOKABLE_CLINICAL_ROLES`).
>   * **`ROT-DENTETB2-SHARED-SEQ-SETVAL` [P0 мульти-тенант]:** `pgRestorerSchemaAndDag.ts:510` выполняет `SELECT setval($1::regclass, COALESCE((SELECT MAX(...)), 1), ...)` без `GREATEST(last_value, MAX(col))` на shared `sync_change_log_seq_id_seq` / `sync_tombstones_seq_id_seq` (риск `23505` в соседнем тенанте!). Плюс legacy `DENTETB1` `~512 MiB` RAM (`archiveAndLegacyRestorer.ts:435-465`), нет dir `fsync` на POSIX (`tenantSnapshotSerializer.ts:391-415`), `pruneOldBackups()` не чистит `*.part`.
>   * **`dayConfirmations/queryHandler.ts:160`:** `like(communicationOutbox.dedupeKey, "reminder:%")` без `LIMIT` и без фильтра по `dayAppointmentIds` (риск OOM при 100k+).
>   * **`appointmentsFetchQuery.ts:8-27` + `appointmentsMutationRoutes.ts:392-459`:** добавить `.for("update")` (TOCTOU гонка статусов); **`appointmentsMutationRoutes.ts:580`:** `dispatchPatientArrivedIntercom` внутри `withSavepoint` без `try/catch` (откатывает визит!); **`visitDeductionHandler.ts:100`:** `mdlpOutboxService.enqueueVisitOutbox` в `try/catch` без `withSavepoint` (`25P02`!).
>   * **`syncStreamTransport.ts:816-832,880-890`:** `ORDER BY deleted_at, id` вместо `seq_id ASC, id ASC` в `tombSeqWindow`, нет `LIMIT` в ветке `deletedIds`. **`audit.ts:102-105`:** `SELECT current_setting` внутри TX. **`importDataHelpers.ts:34,108-120`:** поштучный insert без `withSavepoint` (`25P02`).

*Предыдущий срез синхронизации БД `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B441` `6bee23dd7d` ✅, `B445` `68242e9c26` ✅, `B440` `2bc469605c` ✅, `B447` `d8c606105e` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:**
>   * **`B441` (`6bee23dd7d`):** zero-DDL `clinic.legal.tax_office_code` + **системный баг Drizzle `jsonb` сериализации строк** (потеря ведущих нулей исправлена); keyset `networkConsolidatedPnl`.
>   * **`B445` (`68242e9c26`):** удалены `dbRaw` и `hasDirectDbMocks`, DR `RESTRICT` гарды, `runDetachedWithoutTx` (`apps/api/src/db/rls.ts:147`), `PublicRouteIndexNestedTxError` (`apps/api/src/security/publicRouteIndex.ts`), eviction `4xx` из идемпотентности.
>   * **`B440` (`2bc469605c`):** **`BigInt` JSON фикс**, `cashboxLedgerStage.ts:21` импорт `requireSafeKopecksNumber`, `BigInt` `refundedItemAllocations` и advisory lock в `sbpQrService`.
>   * **`B447` (`d8c606105e`):** `aiUndoLedger` переведён на SQL `EXISTS` (`p1` alias, без `.limit(10)`), закрыта утечка сырого SQL в `speechLive`.
> - **🔴 Открыто из `Audit26-RO` & `DDL 0365+`:** `inMemoryBlacklist` (`patientArchiveReasonsAndBlacklistsQuery.ts:10,59,173,187,236` — неограниченный `Set` + ранний `return true` до БД); `modelHealthByName` (`modelHealthEngine.ts:16` — неограниченный `Map`); предложения **`DDL 0365+`** (`tax_office_code`, `doctor_salary_advances`, `payment_execution_sagas.fiscalization_owner`, `payment_refund_item_allocations`, `stock_batches.expiration_date NULLABLE`, `lab_orders.treatment_item_id`, `unmatched_imaging_inbox`, `clinical_ops_tasks`); **`0364` MVCC `seq_id` gap** (`MIG-01`). Живые счётчики диска: **`105`** schema files / **`47`** top-level + **`302`** `_archive` = **`349`** SQL / **`109`** `_journal.json` entries до **`0364`**.
>
> *Предыдущий срез синхронизации БД `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B439` `89d98433e1` ✅, `B444` `078eff533b` ✅, `B448` `da5cd24a94` ✅, `B442` `4d62d01a86` ✅, `B443` `58209cc9f0` ✅ + `Audit25-RO`):*
> - **✅ Закрыто в `Wave45`:** `B439` (`tx` passthrough в `configurator`/`tier0`); `B444` (`expectedFencingEpoch`, split media `mtime` vs db `seqId`, Lease DTO `.strict()`); `B448` (`39` роутов `requireStaffToken`; `git grep` non-test `allowClinicTokenWithoutStaff: true`: `da5cd24a94` = `182/263` [узкий фильтр `B448`: `165/209`], `HEAD = 58209cc9f0` после `B443` = `180/256`, WT = `111/129`); `B442` (`DECEASED` закрывает tasks/autopilot/outbox батчами `205`, статусы `stopped_manual`/`skipped` по `CHECK`); `B443` (PG18 СанПиН флот/черновики, waybill advisory lock & BigInt НДС, `outerTx storno EXISTS`, `hashtextextended` & `16 MB` preview, `DOCUMENT_DRAFT` replay). **`DDL 0365+` из `B443`:** `stock_batches.expiration_date NULLABLE`, `lab_orders.treatment_item_id`, `unmatched_imaging_inbox`, `clinical_ops_tasks`.
> - **🔴 Новое из `Audit25-RO`:** **`ROT-IMPLANT-ALLON4-98-SQL` (`→ B454`)** (`installationRoute.ts:489-650` + `deductImplantScrew` + `installationBillingAndOdontogram` + `odontogramMutationService` = `~94–98` SQL, дубль `FOR UPDATE` и `5× clinicTimeZone` → цель `<=30–35` SQL); **`ROT-AI-UNDO-FISCAL-WT`** (`aiUndoLedgerService.ts:350-369`: в `HEAD` нет проверки `fiscalReceiptQueue`, в WT стоит внутри `if (paymentRows.length > 0)` и с `.limit(10)` → SQL `EXISTS` без лимита); **`ROT-SYNC-DLQ-AND-SNAPSHOT` (`→ B450` WT)** (`syncAdminRouteHandlers.ts:107-125` `"quarantined"`, `requiresFullSnapshot`, `syncConflictResolver.ts:413-453,567`, уточнён `crdt.ts:416-425`); **`cashboxLedgerStage.ts:292`** (`ReferenceError: requireSafeKopecksNumber` в `HEAD`, фикс в WT **`B440`**).
>
> *Предыдущий срез синхронизации БД `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B437` `60bf0c3d8e` ✅ code, `B438` `26302e1b09` ✅, `B417` `ebb07e337f` ✅, `B428` `2b36a6033f` ✅, `B430` `73ce368a5d` ✅, `B434` `d90f4e5777` ✅, `B435` `7013baf2e3` ✅, `B436` `7459eb43dd` ✅ + `Audit14`/`15`/`18`/`22`):*
> - **✅ Закрыто в `Wave44`:** **`B437` (`60bf0c3d8e`, `34` ф., `12/12 mut`, `10/10 redteam13`, `HEAD` — code/commit ✅, ждёт `4-State PNG` для `8` UI-ф.)** (`bound tombSeqWindow`, `UNLOCKED_DRAFT_INVOICE_STATUSES={draft,pending}` в `aiUndoLedgerService` [доп. проверить `fiscal_receipts`], `syncStreamTransport`, `syncClinicalHandlers`/`syncAdministrativeHandlers`); **`B438` (`26302e1b09`, `16/16 mut`)** (`PgOfflineReconcilerStore`: персист `"quarantined"` в `syncIdempotencyRecords`, `isVisitDiaryLocked`/`saveVisitDiary`, `PROTECTED_INVOICE_STATUSES`, `TENANT_ENTITY_ID_COLLISION`, `LIKE ESCAPE` + `orphanCutoff`; инверсия v1 `isRefund → "refunded"`; `STANDBY_STATE_CORRUPTED` + `expectedFencingEpoch`; **остатки:** `syncAdminRouteHandlers.ts:112` пропускает `"quarantined"`, `syncStreamTransport.ts` нужен `requiresFullSnapshot: true` после сброса `lastSyncedSeqId = 0n`, dev PG18 хранит `7 919` организаций — якорить тесты `discoverOrganizationsNeedingSyncMaintenance` в прошлое); `B428` (отмена будущих приёмов при `DECEASED` батчами `200`, `wave8 endPool`+D3); `B430` (`coveredAgg` SQL); `B434` (CryptoPro sign 3-phase idempotency строго вне PG TX, `UUID_REGEX` wave2 `17` ф.+`3`); `B435` (hardening IDOR/AI DB); `B436` (pinned keyset-курсор, атомарный fingerprint `keyRotationEngine`); `B417` (advisory lock и дедуп СанПиН). *(Pre-existing perf-долг из сдачи `B417`: **`neon6BatchSqlPerformance.test.ts` #7 `clinicalImplants batch All-on-4` = `98` PG-запросов вместо `<= 75`**.)*
> - **🔴 Открыто из `Audit14`/`Audit15` (`71.2 KB` + `76.8 KB`):**
>   - **P0 `MIG-01` (`0364` MVCC `BIGSERIAL seq_id` gap):** `0364_sync_tombstone_seq_trigger_and_hot_fks.sql:70-124` + `syncStreamTransport.ts:438-475,650-820` — `T1` получает `seq=100` (не закоммичен), `T2` `seq=101` (коммит) → планшет двигается на `101` → `T1` потерян навсегда! Плюс `COALESCE` вместо `GREATEST` (`0364:113`), нет tombstone на `UPDATE organization_id`, нет `TRUNCATE`/superuser `DELETE`, `directTombstones` сортируются по `(deletedAt, id)` вместо `seqId`.
>   - **P0 `Audit14` `allowClinicTokenWithoutStaff` (живой замер `apps/api/src`, non-test):** `368` хитов / `250` ф. = **`316` `true` (`221` уник. ф.) + `46` `false` (`40` ф.) + `6` defs/checks** (`175` ф./`260` х. крит., `12`/`21` легитим., `34`/`35` спорн.; `B420` закрыл топ-5!). `ROT-RBAC-3LAYER-DRIFT` (`users.permission_overrides_json`, `team.rbac.*_overrides`, `billing.discounts_unlimited`/`billing.cashbox`/`settings.manage`), `ROT-ONE-CHAIR-AS-SOLO` (`11` прод-ф.), `ROT-SESSION-CACHE-REPLICA` (`30s/60s` локальный кэш, `0` `LISTEN dente_settings_changed`), `issueStaffSession` `onConflictDoUpdate` может сбросить `revokedAt=null`.
>   - **Major `Audit15`:** `prodoctorovRouteHandlers.ts:17,116..361` (`dbRaw` внутри `defineWebhookRoute` → тихий `[]` под `FORCE RLS`); `clinicalQuery.ts:34-51` & `patientSearchCore.ts:44-61` (`hasDirectDbMocks()`); `publicRouteIndex.ts:183..315`, `publicTokenResolver.ts:44`, `websocketBroker.ts:632` мимо ALS; `onAppointmentSlotFreed.ts:268` + `appointmentsStatusRoutes.ts:250` (пустая TX, WS до COMMIT); `client.ts:456-480` (Proxy теряет `config`); `unifiedAuthPerimeter.ts:956-978` + `idempotencyStorageEngine.ts:39-52` (`4xx` коммитит БД + evict key); `PatientArchiveReasonService.ts:242-259` (нет `ON CONFLICT`); `appointmentsMutationRoutes.ts:579-588` (нет `try/catch` savepoint); `marketing.ts:430` (seed в GET); **DR `pgRestorerSchemaAndDag.ts:267-273`** (`DELETE FROM users` падает `23503` на `auth_recovery_tokens`/`clinical_audit_logs` `RESTRICT`!), `archiveAndLegacyRestorer.ts:424-455` (`256 MiB` RAM), `tenantSnapshotSerializer.ts:382-395` (без dir `fsync`), `backupRetentionWorker.ts:36-69`; `0354:78-82`, `0355:6-33`, `0359:8-10` (`3 NOT VALID`), `0350/0351`, `0353:61`, `0360..0364` non-`CONCURRENTLY`.
> - **🔒 Полный список `DDL 0365+` (`47` top-level + `302` `_archive` = `349` SQL до `0364`, `109` journal entries):** `0364` MVCC `seq_id` + `GREATEST`; `tax_office_code varchar(4)`; `inventory_supplier_invoices UNIQUE (org, invoice_number, supplier_name)`; `imaging_instances UNIQUE (org, series_id, dicom_sop_instance_uid)`; `payment_refund_item_allocations`; `payment_execution_sagas.fiscalization_owner`; `lab_orders.{clinic_id, treatment_item_id}`; **`patients`/`patient_drug_allergies.stop_factors`** (`hasOwnStopFactorsColumn() = false`, `B438`); `procedure_material_rules.organization_id NOT NULL` + RLS; `auth_recovery_tokens UNIQUE + CHECK`; `idempotency_keys.clinic_id → organization_id` + `CHECK`; `patient_archive_reasons UNIQUE (org, code)`; `copilot_messages.organization_id SET NOT NULL`; `stock_batches.expiration_date` nullable; `0348` `3 NOT VALID` (`1 530` строк); резервы (`0332`, `communication_tasks`, `autopilot_sequences`, `agent_scheduled_tasks`, `patient_recalls`, `treatment_plans` FK, `control-plane/drizzle/0003_*`, `08P` `0365/0372/0373`).
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit14`/`15`):** `routeFactories.ts` (`0` non-factory HTTP), `lifecycleHooks.ts:241-242` (`onRoute` снят), `rls.ts` ALS reentrancy, `client.ts`, `DENTETB2` (`0 replica`, `0 readFileSync`, `AuthTag`, footer, `<65535` binds), lock order `cash_boxes → cash_box_shifts`, `0` global `db` в `tx` (`acquiringGatewayService`/`signingAndEvidenceRoutes`/`PatientArchiveReasonService`/`refundExecutionEngine`), `0352/0356..0363`, `sync.ts`, `attribution/**`.
>
> *Предыдущий срез синхронизации БД `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B421` `4ac9f67c0c` ✅, `B423` `e0849a7426` ✅, `B424` `f459b7e121` ✅, `B425` `6d5187e039` ✅, `B433` `7d9972d529` ✅ + `Audit09-Full-RO` `93.1 KB`):*
> - **✅ Закрыто в `Wave43`:** `B424` (3-TZ `expenses/summary` с keyset `LIMIT 500` и вычетом песочницы/возвратов); `B421` (атомарный DICOM-инжест с `realpath`/symlink-гардом и очередью превью); `B423` (`DISTINCT` tenant kill-switch, канонический DPA SHA-256 — подтверждён чистым в `B433`, `wal-g v3.0.5` SHA-256); `B433` (`autoBackupVaultRunner` проверка URL + redirect error, `SyncNetworkWatcher` org scope).
> - **🔴 Открыто из `Audit09-Full-RO` (`93.1 KB`, волны `B435–B437` в работе, `НЕ DONE`):**
>   - `agentChatRoutes.ts:706,809` (`copilotMessages` без `eq(organizationId)` + `deletedAt IS NULL` + `isForeignUserSession`);
>   - `agentSessionRoutes.ts:269-280` (курсор `(updatedAt, id)` без `pinned` теряет незакреплённые диалоги при `ORDER BY pinned DESC, updatedAt DESC, id DESC`);
>   - `agentC1C4Routes.ts:90,206,311-314` (вызов `searchClinicSettingsForActor`/`routeTier0DeterministicWithDb` без передачи `tx` внутри `defineTenantQuery`);
>   - `aiUndoLedgerService.ts:423,446,643,673,708` (`DELETE treatmentItems` при откате счёта вместо `SET invoice_id = NULL`, пропуск `partially_paid`/`issued`/`refunded`, `DELETE appointments` без `syncTombstones` и проверки `visits`);
>   - `syncStreamTransport.ts:649-656,690-750` (`changedVectors`/`changedTombstones` без верхней границы `pageMaxSeq` при пагинации);
>   - `syncClinicalHandlers.ts:420-430,570,685` и `syncAdministrativeHandlers.ts:103,268,440,476,604` (перезапись подписанных `visits`/`visit_diaries`, проигравший LWW пишет `toothStateHistory.newState`, тихие `0n`/`*Rub`, откат `partially_paid`/`refunded` счетов, неизвестный `method → "card"`, пустой `fullName`).
> - **🔒 Новые DDL-пробелы (`0365+` / `control-plane`):**
>   - `apps/api/src/db/schema/imaging.ts:218-272` — **`imaging_instances` без `UNIQUE (organization_id, series_id, dicom_sop_instance_uid)`** (сейчас только не-уникальные `index()`);
>   - `apps/control-plane/drizzle/` — отсутствует **`0003_*` kill-switch audit DDL** (на диске только `0001_control_plane_baseline.sql` и `0002_fleet_releases.sql`).
> - **🔴 Остаток `Audit11`:** `migrate.ts:389-422` (тихий checksum drift `CANONICAL_BASELINE_FILE`), `dente-wal-push.sh:10-25`, `docker-compose.prod.yml:310` (`pgbouncer || nc -z`). **DDL:** `47` top-level + `302` `_archive` = `349` SQL до `0364`, `109` journal entries, следующий свободный **`0365`**.
>
> *Предыдущий срез синхронизации БД `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B410` `297cf81545` ✅, `B413` `adf6da6f53` ✅, `B415` `aa770b9d9b` ✅, `B422` `d3b10d678a` ✅ + `Audit11`):*
> - **✅ `297cf81545` (`B410`, `16/16 mut`) · `adf6da6f53` (`B413`, `14/14 mut`) · `aa770b9d9b` (`B415`, `15/15 mut`) · `d3b10d678a` (`B422`, `20/20 mut`):** хэш `method+path+query+Buffer` в `idempotency_keys` + `stale in_flight reclaim` + вытеснение `400/404/422`; порядок локов `cash_boxes → shifts` (ABBA); флаг `DENTETB2 dr_restore` + проверка footer + `EXISTS tenantClause`; advisory locks против двойных счетов; запрещён тихий `23505 DELETE` в `patientMergeExecutor`; `DATABASE_MIGRATE_URL` и Valkey `noeviction`.
> - **🔴 Остаток `Audit11`:** `migrate.ts:389-422` (тихий checksum drift `CANONICAL_BASELINE_FILE`), `dente-wal-push.sh:10-25` (отсутствие маркера считается нормой), `docker-compose.prod.yml:310` (`pgbouncer || nc -z`). **DDL:** `47` top-level + `302` `_archive` = `349` SQL до `0364`, `109` journal entries, следующий свободный **`0365`**.
>
> *Предыдущий срез синхронизации БД `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit01`, `Audit02`, `Audit05` `READ-ONLY`):*
> - **Факт-коррекции `Audit01/02`:** (1) глобальный `onRoute` в `apps/api/src/serverModules/lifecycleHooks.ts:241-242` **уже снят** (все HTTP-роуты на 5 `routeFactories`, остались лишь 2 WS-хендлера; комментарии в `audit.ts:41` и `rls.ts:207-211` устарели); (2) `sbpQrRouteHandlers.ts:228` `payment_channel` — **ложная тревога** (колонка только в `hardware.ts:186`); (3) **уточнение `clinicalRole`:** колонки `users.clinical_role` нет и `issueStaffSession` клейм не пишет, **но** его мёртвое чтение (`43+` роутов / `64` ф.) + непереданный `specialties`/`isMedicalWorker` в `historyRoutes`/`clinicalProtocolHandlers`/`cryptoProNativeRoutes` — реальный баг (`Audit02 F-01/F-03`).
> - **🟡 Открыто (`P0/P1`, вне `DDL 0365`):** `unifiedAuthPerimeter.ts:882,893-916,996-1002` + `idempotencyStorageEngine.ts:39-48,182-199` + `idempotencyPlugin.ts:278-286` (`payloadHash` без method/url/params/query/Buffer, гонка `stale lock reclaim`, кэш `400/404/422` на 24ч, `collision` сносит кэш, `200` vs `201`); **ABBA deadlock `40P01`** (`shiftCloseHandler.ts:358-372` `cash_box_shifts → cash_boxes` vs `cash_boxes → cash_box_shifts`); **`DENTETB2`/`DENTETB1` DR:** `pgRestorerSchemaAndDag.ts:242,273` (сброс `app.dente_dr_restore='off'` ДО Pass 1 → шторм `0364` `sync_change_log`!), `:334-340` (`flushDeferredUpdateBatch` без `tenantClause` для `TENANT_OWNED_CHILD`), `:251-255` (`DELETE FROM users` без защиты других `RESTRICT` FK), `:524`, `ndjsonStreamRestorer.ts:160,207-208` (нет сверки `footer.totalTables/totalRows`), `archiveAndLegacyRestorer.ts:427-449` (256 MiB RAM), `tenantSnapshotSerializer.ts:375` (нет dir `fsync`), `backupRetentionWorker.ts:36-69` (бэкапит все орг. incl. test/demo, без cap/`statfs`); `appointmentsMutationRoutes.ts:183-218,308-327` и `marketing.ts:357,374-441` (тихий `withSavepoint` catch); `rls.ts:171-192,365-367,452-455`; `dispatchWorker.ts:171-220` (HOL отключённых орг.); `settlementAndBomStage.ts:220-241`; `idempotency_keys.clinic_id` (хранит `organization_id`); `SELECT current_setting` (`audit.ts:102-104`, `rls.ts:255-256`); `prodoctorovRouteHandlers.ts`/`clinicalQuery.ts`/`patientSearchCore.ts` (`dbRaw`/`hasDirectDbMocks`); `advanceRefundOp.ts:98` (`Number(bigint)`); `speechLive.ts:192` (RAM WS-ticket); `websocket.ts:465-505` (RBAC после `LIMIT 500`); `poolWatchdog.ts:327-350`; `DENTE_STRICT_TENANT_DB_TRAP=0`; `recallSyncService.ts:141,374` (нет `organizationId` в `WHERE`); `r2r3RevenueAutopilot.ts`/`campaignsSchema.ts` Drizzle-дрейф vs `0325`/`0000`.
> - **🔒 `DDL 0365+` (ждёт ОК владельца; на диске `105` schema files, `47` top-level + `302` archived = `349` SQL, `109` journal entries до `0364`):** `procedure_material_rules.organization_id NOT NULL` + RLS `0349:126-128` (`OR (organization_id IS NULL)`); `0332_g1_m7_...sql:11` (`clinic_mobile_apps.theme_color DEFAULT '#0D9488' → '#0F766E'`); индекс `communication_tasks (due_at, organization_id) WHERE status = 'scheduled'`; `autopilot_sequences_snoozed_idx`; `agent_scheduled_tasks.*_kopecks integer → bigint` (`c1c4AiConfigurator.ts:276-282`) + 9 legacy `numeric(12,2)` денежных колонок; partial `UNIQUE patient_recalls(organization_id, warranty_checkup_cycle_id)`; `waitlist_slot_offers/claims` `onDelete: "cascade"`; FK `treatment_plans.{doctor_id,active_price_freeze_token_id}`; `lab_orders.treatment_item_id`; `stock_batches.expiration_date`; `inventory_supplier_invoices` `UNIQUE`; `users.permission_overrides_json` (`auth.ts:224-227` — мёртвый контур); `08P` (`unmatched_imaging_inbox`, `imaging_watch_folders`, `imaging_ingest_fingerprints`, `clinical_ops_tasks`); **`dental` dev-роль `rolsuper=true, rolbypassrls=true`**.
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit01`):** `client.ts` fail-fast `DATABASE_URL` + `registerMoneyTypeParsers` + `force_custom_plan`/timeouts; `moneyTypeParsers.ts`; `safeJson.ts`; `keysetPagination.ts`; `routeFactories` + buffered TX reply; `DENTETB2` pre-TX/pre-COMMIT `AuthTag` + `0` `session_replication_role = 'replica'`; `pgDumpClusterBackup.ts`; KKT Z-report off-TX; `0363`/`0364`; `0332` `FORCE RLS`; `orderBy(asc(id)).for("update")` в `12` денежных файлах.
>
> *Предыдущий срез синхронизации БД `2026-12-31` (`HEAD = 92c845d5c4`, `DocsSync-Wave39` / `Batch392` — `B374`, `B375`, `B381` ✅ поверх `Wave34`):*
> - **✅ `d537a48410` (`B374`, `6` ф., `10/10 mut`, `6/6 ×2`, `toothConnectionsAndTimeline6G 6/6 PASS`) · `8cfe734b7c` (`B375`, `16/16 mut`) · `25c52460bd` (`B381`, `12/12 mut`):** `financialTimeseriesBuilder.ts` переведён на `BigInt` + TZ-безопасный `metadata.expenseDate` (`timestamptz AT TIME ZONE`), **`Number(formatKopecksToRubles(` → `0/0`**, `(field: ...)` в `requireSafeKopecksNumber`, `toothConnectionsAndTimeline6G` мигрирован с `12` legacy `signToken` на `issueStaffSession`; **`check-route-callers` `MAX_MULTIPLE_IMPLEMENTATIONS` затянут `224 → 222`** (`scripts/check-route-callers.mjs:1053`); `kopecksToRub*(Number(` (all prod `api`/`web`/`shared`) = **`0/0`** (`B347`+`B352`+`B360`+`B372`).
> - **🟡 Открыто (`Wave40`):** `apps/api/src/routes/financialPnl.ts:483-484` (`::date` vs `AT TIME ZONE`) и `apps/api/src/routes/expenses.ts:229,234` (ISO `expenseDate` TZ); `packages/shared/src/finance/managerialPnlEngine.ts:322..421` (`0%` вместо `null` при `grossRevenueKop === 0`); Ghost JWT-клейм `clinicalRole` (`staffSessionService.ts:108-123` vs `medicalSecrecyWarden.ts`/`permissionChecks.ts`, `64f/102h` в `routes/`); `DDL 0365` под замком владельца (`313` `pgTable`, `105` ф. схемы, `47` top-level SQL до `0364`).
>
> 📦 **Архив 1:1 (`Batch412`, `2026-12-31`):** срезы `Wave34..Wave18` перенесены без потерь (`missingNonEmptyLines = 0`) в [`.agents/_archive/DATABASE_ARCHIVE.md`](./_archive/DATABASE_ARCHIVE.md). В рутинной работе архив **НЕ читать**!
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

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

> **Срез синхронизации БД `2027-01-02` (`HEAD = 01cd9c9e81`, `DocsSync-Wave58` — `B584/B582/B586/B587/B590/B592` ✅ + `SHARED_BUILD_EXIT=0` + `Audit55/56-RO` + Топ-10 индексов `DDL 0365+`):**
> - **✅ В `HEAD = 01cd9c9e81` (`Wave58`):** `B596` (`01cd9c9e81`) — `DENTETB1` 32/16 MiB + `O_NOFOLLOW`, разделение BIP39, 5-отчётный P&L, точная дельта сторно, `sanpinDaemon` `sumKopecks`; `B584` (`66cab28859`) — `bankStatements` SQL sum, bonus keyset, utilization `GROUP BY`, `itemCatalog PUT`; `B582` (`8de371d29a`) — `labOrderQueryDb` keyset `(createdAt, id)`; `B586` (`b6dc1848b7`) — sandbox SQL-фильтры, keyset 500 Z-отчёт, `READ ONLY` `alreadyPrintedZReport`, transfer `409`; `B587` (`4b33af7955`) — закрыт pre-PIN `sync/pull`; `B590` (`dadd75de89`) — merge/photo `FOR UPDATE`; `B592` (`d3bd1bbd56`) — `rf-prod DENTE_BACKUP_MODE=off`, `lstat` DR + cleanup снапшота; **`packages/shared/dist` пересобран (`SHARED_BUILD_EXIT=0`).**
> - **🔴 Открыто (`Audit55/56-RO`):** `portalProfileMedicalRecords.ts:200-219` (`generatedDocuments` без `orderBy`/`.limit(200)`); `sberWebhook/paymentStateTransition.ts:131` + `acquiringGatewayService.ts:330` (`.limit(500)` вместо SQL `SUM`); `treatmentPlanStatusMachine.ts:104` (`.limit(100)`); `trade_in_credits` CHECK (`0001_control_plane_baseline.sql:169` → `'pending_verification'` в `0003+`); `resourceGovernorService.ts:97-122,179-208` (кросс-тенантная эвикция RAM-лизов).
> - **🔒 Топ-10 композитных индексов `DDL 0365+` (`Audit56-RO`, правило `(organization_id, created_at, id)`):** (1) `cash_operations (organization_id, created_at, id)`; (2) `schedule_time_reservations (organization_id, starts_at, ends_at)` / `(organization_id, chair_id, starts_at)` (дроп дублей `:9125,9127`); (3) `bonus_transactions (organization_id, patient_id, created_at, id)` + expiry; (4) `lab_orders (organization_id, created_at DESC, id DESC)` + дроп дублей (`:8595/8607`, `:8597/8611`); (5) `imaging_studies (organization_id, binding_status, created_at DESC, id DESC)` + дроп дублей (`:8437/8455`, `:8439/8457`, `:8441/8463`); (6) `payments` partial `(organization_id, parent_payment_id) WHERE amount_kopecks < 0`; (7) `bank_statement_transactions (organization_id, statement_id, match_status)`; (8) `patient_invoices (organization_id, status, updated_at DESC, id DESC)` + дроп дублей (`:8841/8847`, `:8843/8849`); (9) `treatment_plans` дроп дублей (`:9341/9357`) + `(organization_id, patient_id, updated_at DESC, id DESC)`; (10) `sberbank_transactions`/`ai_jobs`/`alternative_treatment_plans` (ведущий `organization_id` + дроп дублей `:7655/7663`, `:9109`, `:7673/7675`). Плюс `public_route_index`, `cash_box_shifts`, `sterilization_packaging_type_check` (`:4091`), `proactive_clinical_alerts`.
>
> **Срез синхронизации БД `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B570/B578/B576/B580/B583` ✅ + `Audit50/51/52/53-RO` + `DDL 0365+`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B570` (`6ed7393b52`)** — `treatmentPlanStatusMachine.ts` + портал фильтры; **`B578` (`0c5c082795`)** — close replay/refund/shift locks; **`B576` (`a7a6a42a73`)** — `control-plane` trade-in guard (комментарий о **`0003+`** `'pending_verification'` в `controlPlaneRepository.ts:556` и `inMemoryControlPlaneRepository.ts:377`); **`B580` (`d751204c2d`)** — `AutoclaveNotFound`, strict Y-M-D даты; **`B583` (`a075257be3`, `HEAD`)** — `lanMeshSyncRoutes.ts` (`verifyClinicBridgeAccess`) и `workstationsRoutes.ts:78` (`requireStaffToken: true`).
> - **🔴 P0/P1 открытия (`Audit50/51/52/53-RO`, `B581..B592` в работе):** **[Blocker]** `GET /api/sync/pull` (`routes/sync/index.ts:79-81,187-212`, `syncStreamTransport.ts:440-1160`) выгружает все ПДн/ЭМК/финансы под pre-PIN `clinic_token`; **[Critical P0]** `deploy/rf-prod/docker-compose.prod.yml:115-255` **без `DENTE_BACKUP_MODE=off`** (с `read_only: true` и без `/backups`/`BACKUP_DATABASE_URL`); **[Major P1]** `backupRoutes.ts:200,357-376,411,489,510-578` (`stat` вместо `lstat`, утечка `finalPath`, тихий `success: true` при сбое медиа, ложь «изменения отменены» после `COMMIT`), `backupSnapshotRoutes.ts:273,315-352` (снапшот до `clusterMeta`, утечка файла), `backupCryptoUtils.ts:275` (`pruneOldBackups` игнорирует `backupDir`), `archiveAndLegacyRestorer.ts:425-427` (256 MiB RAM `DENTETB1`), `crudRoutes.ts:797-801` vs `patientMergeAndArchiveQuery.ts:208` (несовпадение `pg_advisory_xact_lock`), `patientMergeReconciliation.ts:89-125,479-520,631`, unbounded `SELECT` (`labOrderQueryDb`/`shiftReconciliationEngine`/`insuranceAnalyticsHandlers`/`appointmentsNextFreeSlotsRoutes`/`bankStatements`/`utilizationRoutes`/`doctorProfitabilityCalculator`/`bonusBalanceService`/`networkConsolidatedPnlService`). **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit53-RO`):** `DENTETB2` (`0` `readFileSync`, `0` `replica`, Tarjan/Kahn, `AuthTag`), `init-runtime-role.sh`.
> - **🔒 Расширенная очередь `DDL 0365+`:** **`public_route_index` join-table** (вместо JSONB-бомбы `812` ID / `32 520 B`), **`cash_box_shifts` partial unique index**, **`sterilization_packaging_type_check` (`0000_canonical_baseline.sql:4091` + уход от `'ЦСО'`)**, **`trade_in_credits` `'pending_verification'` (`control-plane 0003+`)**, **`proactive_clinical_alerts` GIN/`text_pattern_ops`/severity idx (`aiOps.ts:144-149`)**, **`clinical_ops_tasks` & `unmatched_imaging_inbox`** (+ прежние: `stock_batches.expiration_date NULLABLE`, `schedule_time_reservations.chair_id`, partial `UNIQUE auth_recovery_tokens`, `doctor_shift_rosters.doctor_id text->uuid`, `lead_time_days 3→5`, `parent_transaction_id`, `appointments.clinic_id`, `inventory_supplier_invoices.supplier_id`, `UNIQUE sterilizer_equipments`/`lab_orders`).
>
> 📦 **Архив 1:1 (`DocsSync-Wave58`, `2027-01-02`):** срезы `Wave56..Wave35` (`L38..L144`, `107 L`) перенесены без потерь в [`DATABASE_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/DATABASE_ARCHIVE.md) (`missingNonEmptyLines = 0`).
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

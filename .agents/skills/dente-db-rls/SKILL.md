---
name: dente-db-rls
description: >-
  Use BEFORE editing Dental CRM database schema, Drizzle migrations, FORCE RLS,
  routeFactories, pg.Pool, transactions, savepoints, auth sessions, or DENTETB2
  backup/restore (apps/api/src/db, apps/api/src/core, migrations).
---
# DENTE DB, PG18, FORCE RLS & routeFactories

## Mandatory Reading (before coding — STRICT FOR ALL AGENTS & SUBAGENTS)
- `.agents/DATABASE.md`
- `.agents/architecture/v2-horizon/08F_DEEP_TECHNICAL_CONTRACTS_PG18_PGBOUNCER_ZUSTAND_AND_HARDWARE_SPECS.md`

> **ЖЁСТКОЕ ПРАВИЛО (ЗАПРЕТ СКИММИНГА):** До ЛЮБОГО анализа, правки или вывода физически прочитай **КАЖДЫЙ** файл выше ЦЕЛИКОМ (`read_file` чанками до EOF), а также все документы, библии, скиллы и целевые файлы, указанные в ТЗ, плане или сообщении L1. Нельзя «вспоминать по памяти», опираться на сводку или пропускать файл. Если путь не найден — найди через `batch_search` и укажи явно, не скипай молча. При спавне субагентов передавай этот список явно и проверяй факт чтения. В отчёте обязательна строка `Прочитано целиком ДО работы: <пути>` — без неё сдача = БРАК и возврат.

## Core Invariants
1. **Native PostgreSQL 18 only (`127.0.0.1:5432`):** PGlite is NOT used or installed. Folder `dente-db/` is a dead PGlite corpse — never read or write it. Server binaries are NOT declared in `package.json` (`npm ci` will not install PG binaries).
2. **`pg.Pool` (`max: 10` / `LOW_SPEC: 5`) & `FORCE RLS`:** Outside a TX with `SET LOCAL app.current_tenant`, `FORCE RLS` silently returns `[]`. Never disable global `onRoute` until 100% of routes use the 5 `routeFactories` (`READ ONLY` GET, `defineTenantMutation`, `defineStreamRoute` with short `runReadTx`/`runWriteTx` outside LLM/stream I/O, `definePublicRoute`, `defineWebhookRoute`).
3. **Explicit `tx` & Savepoints:** Pass `tx` explicitly inside every transaction (0 `SELECT current_setting`, 0 global `db` inside `tx`). Wrap `withSavepoint` in `try/catch` strictly INSIDE the parent TX — never return `200 OK` after rollback.
4. **Auth & RBAC:** `verifyActiveStaffSession` + `BoundedTtlMap` (evict on logout), `Authorization: staffToken || clinicToken`, ban raw `x-organization-id`/`x-dente-*`, UUIDv7 `Idempotency-Key` stored in the SAME TX; `403` RBAC (`PERMISSIONS` enum) before PKCS#7/crypto.
5. **Migrations & `DENTETB2` DR:** 100% DDL (`npm run check:migration-drift = 0`), dynamic table registry + 2-pass FK-DAG (ban `SET session_replication_role = 'replica'` → `42501`), preserve login hashes, keyset `id > lastId` in `REPEATABLE READ READ ONLY`, batch `<=250` rows (`<65,535` binds), `AuthTag` verified before `COMMIT`, stream `yauzl`/SAX (0 `readFileSync`).
6. **Commands:** `npm run db:generate`, `npm run db:migrate:check`, `npm run db:migrate`, `npm run db:reset-seed` (requires `DENTAL_ALLOW_DESTRUCTIVE_DB_RESET="YES"`).

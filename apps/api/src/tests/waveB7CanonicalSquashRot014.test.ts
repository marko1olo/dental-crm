import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { generateUuidV7 } from "@dental/shared";
import pg from "pg";
import { z } from "zod";
import { pool, requireDatabaseUrl } from "../db/client.js";
import {
	CANONICAL_BASELINE_FILE,
	readMigrationFiles,
	runMigrations,
	SQUASHED_THRESHOLD,
} from "../db/migrate.js";
import { resolveEncryptionKey } from "../services/backup/backupCryptoUtils.js";
import { restoreTenantSnapshotStreaming } from "../services/backup/streamingSnapshotRestorer.js";
import {
	BACKUP_FORMAT_V2,
	BACKUP_V2_HEADER_LEN,
	BACKUP_V2_MAGIC,
} from "../services/backup/tenantSnapshotSerializer.js";
import { isDatabaseUnavailable } from "./support/fixtureOrganizations.js";

const catalogExtSchema = z.object({ extname: z.string() });
const catalogEnumSchema = z.object({
	typname: z.string(),
	labels: z.array(z.string()),
});
const catalogColSchema = z.object({
	relname: z.string(),
	attname: z.string(),
	typ: z.string(),
	attnotnull: z.boolean(),
	def: z.string().nullable(),
});
const catalogPartSchema = z.object({
	parent: z.string(),
	child: z.string(),
	bound: z.string(),
});
const catalogConstraintSchema = z.object({
	relname: z.string(),
	conname: z.string(),
	contype: z.string(),
	condef: z.string(),
});
const catalogIndexSchema = z.object({
	relname: z.string(),
	idxname: z.string(),
	def: z.string(),
});
const catalogViewSchema = z.object({
	table_name: z.string(),
	view_definition: z.string(),
});
const catalogFuncSchema = z.object({
	proname: z.string(),
	args: z.string(),
});
const catalogTriggerSchema = z.object({
	relname: z.string(),
	tgname: z.string(),
	tgenabled: z.string(),
	def: z.string(),
});
const catalogPolicySchema = z.object({
	tablename: z.string(),
	policyname: z.string(),
	cmd: z.string(),
	qual: z.string().nullable(),
	with_check: z.string().nullable(),
});
const catalogRlsSchema = z.object({
	relname: z.string(),
	relrowsecurity: z.boolean(),
	relforcerowsecurity: z.boolean(),
});

function buildTestEncryptedBackup(
	frames: readonly Record<string, unknown>[],
	encryptionKey: Buffer,
): Buffer {
	const ndjson = `${frames.map((f) => JSON.stringify(f)).join("\n")}\n`;
	const compressed = zlib.gzipSync(Buffer.from(ndjson, "utf8"));
	const salt = crypto.randomBytes(16);
	const iv = crypto.randomBytes(12);
	const headerBuf = Buffer.alloc(BACKUP_V2_HEADER_LEN);
	BACKUP_V2_MAGIC.copy(headerBuf, 0);
	salt.copy(headerBuf, 8);
	iv.copy(headerBuf, 24);
	headerBuf.writeUInt32BE(0, 36);
	headerBuf.writeUInt32BE(0, 40);

	const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
	cipher.setAAD(headerBuf);
	const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
	const authTag = cipher.getAuthTag();
	return Buffer.concat([headerBuf, encrypted, authTag]);
}

function buildDbUrlWithName(baseUrlStr: string, dbName: string): string {
	const url = new URL(baseUrlStr);
	url.pathname = `/${dbName}`;
	return url.toString();
}

async function snapshotPgCatalog(client: pg.Client) {
	const exts = z.array(catalogExtSchema).parse(
		(
			await client.query(
				"SELECT extname FROM pg_extension WHERE extname != 'plpgsql' ORDER BY extname",
			)
		).rows,
	);
	const enums = z.array(catalogEnumSchema).parse(
		(
			await client.query(
				"SELECT t.typname, json_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' GROUP BY t.typname ORDER BY t.typname",
			)
		).rows,
	);
	const cols = z.array(catalogColSchema).parse(
		(
			await client.query(
				"SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS typ, a.attnotnull, pg_get_expr(d.adbin, d.adrelid) AS def FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname, a.attnum",
			)
		).rows,
	);
	const parts = z.array(catalogPartSchema).parse(
		(
			await client.query(
				"SELECT p.relname AS parent, c.relname AS child, pg_get_expr(c.relpartbound, c.oid) AS bound FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid JOIN pg_class p ON p.oid=i.inhparent JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND p.relkind IN ('r','p') ORDER BY p.relname, c.relname",
			)
		).rows,
	);
	const cons = z.array(catalogConstraintSchema).parse(
		(
			await client.query(
				"SELECT c.relname, con.conname, con.contype::text AS contype, pg_get_constraintdef(con.oid, true) AS condef FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=con.connamespace WHERE n.nspname='public' AND NOT c.relispartition AND con.conislocal AND con.contype IN ('p','u','c','x','f') ORDER BY c.relname, con.conname",
			)
		).rows,
	);
	const idxs = z.array(catalogIndexSchema).parse(
		(
			await client.query(
				"SELECT c.relname, ic.relname AS idxname, pg_get_indexdef(i.indexrelid) AS def FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT c.relispartition ORDER BY c.relname, ic.relname",
			)
		).rows,
	);
	const views = z.array(catalogViewSchema).parse(
		(
			await client.query(
				"SELECT table_name, view_definition FROM information_schema.views WHERE table_schema='public' ORDER BY table_name",
			)
		).rows,
	);
	const funcs = z.array(catalogFuncSchema).parse(
		(
			await client.query(
				"SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind IN ('f','p') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e') ORDER BY p.proname",
			)
		).rows,
	);
	const trgs = z.array(catalogTriggerSchema).parse(
		(
			await client.query(
				"SELECT c.relname, t.tgname, t.tgenabled::text AS tgenabled, pg_get_triggerdef(t.oid, true) AS def FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal AND NOT c.relispartition ORDER BY c.relname, t.tgname",
			)
		).rows,
	);
	const pols = z.array(catalogPolicySchema).parse(
		(
			await client.query(
				"SELECT tablename, policyname, cmd, qual, with_check FROM pg_policies WHERE schemaname='public' ORDER BY tablename, policyname",
			)
		).rows,
	);
	const rls = z.array(catalogRlsSchema).parse(
		(
			await client.query(
				"SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY c.relname",
			)
		).rows,
	);
	return { exts, enums, cols, parts, cons, idxs, views, funcs, trgs, pols, rls };
}

function resolveTestBackupKey(): { key: Buffer; restore: () => void } {
	const existing = resolveEncryptionKey();
	if ("key" in existing) {
		return { key: existing.key, restore: () => {} };
	}
	const prev = process.env.CLINIC_ENCRYPTION_KEY;
	process.env.CLINIC_ENCRYPTION_KEY = "rot014-canonical-squash-test-key-32b";
	const afterSet = resolveEncryptionKey();
	if (!("key" in afterSet)) {
		throw new Error(afterSet.error);
	}
	return {
		key: afterSet.key,
		restore: () => {
			if (prev === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
			else process.env.CLINIC_ENCRYPTION_KEY = prev;
		},
	};
}

describe("Wave B7 ROT-014: v1.0 Canonical Migration Squash (Clean Bootstrap + Legacy Upgrade + DR Compatibility)", () => {
	let dbAvailable = false;
	let adminUrl = "";
	const createdTempDbs: string[] = [];
	let tempDir = "";

	before(async () => {
		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-rot014-"));
		try {
			await pool.query("SELECT 1");
			dbAvailable = true;
			adminUrl = buildDbUrlWithName(requireDatabaseUrl(), "postgres");
		} catch (err: unknown) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		if (dbAvailable && adminUrl && createdTempDbs.length > 0) {
			const adminClient = new pg.Client({ connectionString: adminUrl });
			await adminClient.connect();
			try {
				for (const dbName of createdTempDbs) {
					await adminClient.query(
						`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`,
					);
				}
			} finally {
				await adminClient.end();
			}
		}
		if (tempDir) {
			await fsp.rm(tempDir, { recursive: true, force: true });
		}
	});

	test("Clean PG18 DB bootstrapped via runMigrations() matches live pg_catalog with ZERO lost objects + working partitions/hash-chain/DR", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 must be available for ROT-014 migration squash tests");

		const files = readMigrationFiles();
		assert.ok(files.length >= 1, "Expected at least 1 active SQL migration in apps/api/drizzle");
		assert.equal(files[0]?.name, CANONICAL_BASELINE_FILE);
		assert.equal(SQUASHED_THRESHOLD, 314);

		const freshDbName = `dente_rot014_fresh_${process.pid}_${Date.now()}`;
		createdTempDbs.push(freshDbName);

		const adminClient = new pg.Client({ connectionString: adminUrl });
		await adminClient.connect();
		try {
			await adminClient.query(`CREATE DATABASE "${freshDbName}"`);
		} finally {
			await adminClient.end();
		}

		const freshUrl = buildDbUrlWithName(requireDatabaseUrl(), freshDbName);

		// 1. Fresh bootstrap via real runMigrations()
		const firstRun = await runMigrations({
			connectionString: freshUrl,
			strict: true,
		});
		assert.equal(firstRun.modeUsed, "baseline-fast");
		assert.equal(firstRun.totalFiles, files.length);
		assert.equal(firstRun.applied, files.length);
		assert.equal(firstRun.skipped, 0);
		assert.equal(firstRun.changed, 0);

		// 2. Idempotent repeat run in strict mode
		const secondRun = await runMigrations({
			connectionString: freshUrl,
			strict: true,
		});
		assert.equal(secondRun.applied, 0);
		assert.equal(secondRun.skipped, files.length);
		assert.equal(secondRun.changed, 0);

		const liveClient = new pg.Client({ connectionString: requireDatabaseUrl() });
		const freshClient = new pg.Client({ connectionString: freshUrl });
		await Promise.all([liveClient.connect(), freshClient.connect()]);

		try {
			const [liveCat, freshCat] = await Promise.all([
				snapshotPgCatalog(liveClient),
				snapshotPgCatalog(freshClient),
			]);

			// Extensions
			assert.deepEqual(
				freshCat.exts.map((e) => e.extname),
				liveCat.exts.map((e) => e.extname),
			);
			assert.ok(freshCat.exts.some((e) => e.extname === "pg_trgm"));
			assert.ok(freshCat.exts.some((e) => e.extname === "btree_gist"));

			// Enums
			assert.deepEqual(freshCat.enums, liveCat.enums);

			// Tables & columns (zero missing against live; clinical_tasks also has Drizzle completed_at/updated_at)
			const freshColMap = new Map(
				freshCat.cols.map((c) => [`${c.relname}.${c.attname}`, c]),
			);
			for (const liveCol of liveCat.cols) {
				const key = `${liveCol.relname}.${liveCol.attname}`;
				const freshCol = freshColMap.get(key);
				assert.ok(freshCol, `Column missing in fresh canonical DB: ${key}`);
				assert.equal(freshCol.typ, liveCol.typ, `Type mismatch on ${key}`);
				assert.equal(
					freshCol.attnotnull,
					liveCol.attnotnull,
					`NOT NULL mismatch on ${key}`,
				);
			}
			assert.ok(freshColMap.has("clinical_tasks.completed_at"));
			assert.ok(freshColMap.has("clinical_tasks.updated_at"));

			// Partitions: fresh canonical DB creates all >= 18 baseline partitions; live DB may also hold daemon-provisioned 2028+ partitions
			assert.equal(freshCat.parts.length, 18);
			const livePartMap = new Map(liveCat.parts.map((p) => [`${p.parent}.${p.child}`, p]));
			for (const freshPart of freshCat.parts) {
				const key = `${freshPart.parent}.${freshPart.child}`;
				const livePart = livePartMap.get(key);
				assert.ok(livePart, `Baseline partition missing in live DB: ${key}`);
				assert.equal(livePart.bound, freshPart.bound);
			}

			// Constraints (PK, UNIQUE, CHECK, EXCLUDE USING gist, FK)
			assert.deepEqual(freshCat.cons, liveCat.cons);

			// Indexes (including pg_trgm GIN)
			assert.deepEqual(freshCat.idxs, liveCat.idxs);
			assert.ok(
				freshCat.idxs.some(
					(i) => i.idxname === "idx_patients_phone_digits_trgm",
				),
			);
			assert.ok(
				freshCat.idxs.some((i) => i.idxname === "idx_patients_search_trgm_gin"),
			);

			// Views, Functions, Triggers (including ENABLE ALWAYS 'A')
			assert.deepEqual(freshCat.views, liveCat.views);
			assert.deepEqual(freshCat.funcs, liveCat.funcs);
			assert.deepEqual(freshCat.trgs, liveCat.trgs);

			// RLS & tenant_isolation policies (zero lost policies compared to live)
			const freshRlsMap = new Map(freshCat.rls.map((r) => [r.relname, r]));
			for (const liveRls of liveCat.rls) {
				const freshRls = freshRlsMap.get(liveRls.relname);
				assert.ok(freshRls, `Table missing in fresh DB: ${liveRls.relname}`);
				if (liveRls.relrowsecurity) {
					assert.equal(
						freshRls.relrowsecurity,
						true,
						`RLS disabled on ${liveRls.relname}`,
					);
				}
				if (liveRls.relforcerowsecurity) {
					assert.equal(
						freshRls.relforcerowsecurity,
						true,
						`FORCE RLS disabled on ${liveRls.relname}`,
					);
				}
			}

			const freshPolMap = new Map(
				freshCat.pols.map((p) => [`${p.tablename}.${p.policyname}`, p]),
			);
			for (const livePol of liveCat.pols) {
				const key = `${livePol.tablename}.${livePol.policyname}`;
				assert.ok(
					freshPolMap.has(key),
					`Policy missing in fresh canonical DB: ${key}`,
				);
			}

			// 3. Runtime verification on fresh DB: partitioned audit_events + hash-chain + WORM guard
			const testOrgId = generateUuidV7();
			await freshClient.query("BEGIN");
			await freshClient.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
				[testOrgId],
			);
			await freshClient.query(
				"INSERT INTO organizations (id, name) VALUES ($1, 'Fresh Squash Org')",
				[testOrgId],
			);
			const ae1 = generateUuidV7();
			const ae2 = generateUuidV7();
			await freshClient.query(
				`INSERT INTO audit_events (id, organization_id, entity_type, entity_id, action, created_at)
				 VALUES
				   ($1, $3, 'patient', 'p1', 'create', '2026-02-15T10:00:00Z'),
				   ($2, $3, 'patient', 'p1', 'update', '2026-11-15T10:00:00Z')`,
				[ae1, ae2, testOrgId],
			);
			const aeRows = await freshClient.query<{
				id: string;
				prev_hash: string | null;
				entry_hash: string | null;
			}>(
				"SELECT id, prev_hash, entry_hash FROM audit_events WHERE organization_id = $1 ORDER BY created_at ASC",
				[testOrgId],
			);
			assert.equal(aeRows.rows.length, 2);
			assert.equal(aeRows.rows[0]?.prev_hash, null);
			assert.ok(aeRows.rows[0]?.entry_hash);
			assert.equal(aeRows.rows[1]?.prev_hash, aeRows.rows[0]?.entry_hash);

			await assert.rejects(
				async () =>
					await freshClient.query(
						"DELETE FROM audit_events WHERE id = $1",
						[ae1],
					),
				/append-only|permission denied|запрещен[ао]|только на дозапись/i,
			);
			await freshClient.query("ROLLBACK");

			// 4. DR Backup Compatibility on fresh squashed DB:
			//    - archive from pre-squash 0314 MUST succeed (head 0000_canonical_baseline === #314)
			//    - archive from future 9999 MUST fail BEFORE BEGIN
			const keyInfo = resolveTestBackupKey();
			try {
				const compatArchive = path.join(tempDir, "compat_0314.dentalbackup");
				await fsp.writeFile(
					compatArchive,
					buildTestEncryptedBackup(
						[
							{
								kind: "header",
								format: BACKUP_FORMAT_V2,
								organizationId: testOrgId,
								createdAt: new Date().toISOString(),
								migrationHead:
									"0314_b7_pg_trgm_index_cleanup_and_audit_partitioning.sql",
								tableOrder: ["organizations"],
							},
							{ kind: "footer", totalTables: 0, totalRows: 0 },
						],
						keyInfo.key,
					),
				);
				await freshClient.query(
					"INSERT INTO organizations (id, name) VALUES ($1, 'DR Target')",
					[testOrgId],
				);
				const compatRes = await restoreTenantSnapshotStreaming({
					archivePath: compatArchive,
					encryptionKey32Bytes: keyInfo.key,
					expectedOrganizationId: testOrgId,
					pgClient: freshClient,
					tempDir,
				});
				assert.equal(compatRes.format, "DENTETB2");

				const futureArchive = path.join(tempDir, "future_9999.dentalbackup");
				await fsp.writeFile(
					futureArchive,
					buildTestEncryptedBackup(
						[
							{
								kind: "header",
								format: BACKUP_FORMAT_V2,
								organizationId: testOrgId,
								createdAt: new Date().toISOString(),
								migrationHead: "9999_future_incompatible.sql",
								tableOrder: ["organizations"],
							},
							{ kind: "footer", totalTables: 0, totalRows: 0 },
						],
						keyInfo.key,
					),
				);
				await assert.rejects(
					async () =>
						await restoreTenantSnapshotStreaming({
							archivePath: futureArchive,
							encryptionKey32Bytes: keyInfo.key,
							expectedOrganizationId: testOrgId,
							pgClient: freshClient,
							tempDir,
						}),
					/Incompatible backup archive.*9999_future_incompatible\.sql/,
				);
			} finally {
				keyInfo.restore();
			}
		} finally {
			await Promise.all([liveClient.end(), freshClient.end()]);
		}
	});

	test("Upgrade simulation DB (with 0001..0314 or stale 0000 checksum in _dente_migrations) passes runMigrations() idempotently without re-running DDL", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 must be available for ROT-014 migration squash tests");

		const upgradeDbName = `dente_rot014_upgrade_${process.pid}_${Date.now()}`;
		createdTempDbs.push(upgradeDbName);

		const adminClient = new pg.Client({ connectionString: adminUrl });
		await adminClient.connect();
		try {
			await adminClient.query(`CREATE DATABASE "${upgradeDbName}"`);
		} finally {
			await adminClient.end();
		}

		const upgradeUrl = buildDbUrlWithName(requireDatabaseUrl(), upgradeDbName);
		const upgradeClient = new pg.Client({ connectionString: upgradeUrl });
		await upgradeClient.connect();
		try {
			await upgradeClient.query(`
				CREATE TABLE "_dente_migrations" (
					"name" text PRIMARY KEY,
					"checksum" text NOT NULL,
					"applied_at" timestamp with time zone NOT NULL DEFAULT now()
				);
			`);
			// Seed historical 0001..0314 ledger entries (without 0000_canonical_baseline.sql and without tables)
			for (let ord = 1; ord <= 314; ord++) {
				const name = `${String(ord).padStart(4, "0")}_historical_step.sql`;
				await upgradeClient.query(
					`INSERT INTO "_dente_migrations" ("name", "checksum") VALUES ($1, $2)`,
					[name, `hist-sha-${ord}`],
				);
			}
		} finally {
			await upgradeClient.end();
		}

		const baselineOnlyDir = path.join(tempDir, "baseline-only-migrations");
		await fsp.mkdir(baselineOnlyDir, { recursive: true });
		const sourceBaselinePath = path.resolve(
			path.dirname(fileURLToPath(import.meta.url)),
			"..",
			"..",
			"drizzle",
			CANONICAL_BASELINE_FILE,
		);
		await fsp.copyFile(
			sourceBaselinePath,
			path.join(baselineOnlyDir, CANONICAL_BASELINE_FILE),
		);

		// Run 1: existing DB without 0000_canonical_baseline.sql in ledger
		const upgradeRes1 = await runMigrations({
			connectionString: upgradeUrl,
			migrationsDir: baselineOnlyDir,
			strict: true,
		});
		assert.equal(upgradeRes1.modeUsed, "existing-compatible");
		assert.equal(upgradeRes1.applied, 0);
		assert.equal(upgradeRes1.changed, 0);
		assert.equal(upgradeRes1.skipped, 1);

		const checkClient = new pg.Client({ connectionString: upgradeUrl });
		await checkClient.connect();
		try {
			// Verify DDL was NOT re-executed
			const regRes = await checkClient.query<{ reg: string | null }>(
				"SELECT to_regclass('public.patients')::text AS reg",
			);
			assert.equal(regRes.rows[0]?.reg, null);

			const baselineRow = await checkClient.query<{ checksum: string }>(
				`SELECT "checksum" FROM "_dente_migrations" WHERE "name" = $1`,
				[CANONICAL_BASELINE_FILE],
			);
			const expectedChecksum = readMigrationFiles()[0]?.checksum;
			assert.equal(baselineRow.rows[0]?.checksum, expectedChecksum);

			// Run 2: simulate stale pre-squash 0000_canonical_baseline.sql checksum (from 0204 era)
			await checkClient.query(
				`UPDATE "_dente_migrations" SET "checksum" = 'legacy-0204-checksum' WHERE "name" = $1`,
				[CANONICAL_BASELINE_FILE],
			);
		} finally {
			await checkClient.end();
		}

		const upgradeRes2 = await runMigrations({
			connectionString: upgradeUrl,
			migrationsDir: baselineOnlyDir,
			strict: true,
		});
		assert.equal(upgradeRes2.modeUsed, "existing-compatible");
		assert.equal(upgradeRes2.applied, 0);
		assert.equal(upgradeRes2.changed, 0);
		assert.equal(upgradeRes2.skipped, 1);

		const verifyClient = new pg.Client({ connectionString: upgradeUrl });
		await verifyClient.connect();
		try {
			const updatedRow = await verifyClient.query<{ checksum: string }>(
				`SELECT "checksum" FROM "_dente_migrations" WHERE "name" = $1`,
				[CANONICAL_BASELINE_FILE],
			);
			assert.equal(
				updatedRow.rows[0]?.checksum,
				readMigrationFiles()[0]?.checksum,
			);
		} finally {
			await verifyClient.end();
		}
	});

	test("DR Compatibility: squashed archive head (0000_canonical_baseline.sql) is rejected by outdated #0308 DB BEFORE BEGIN", async () => {
		assert.ok(dbAvailable, "PostgreSQL 18 must be available for ROT-014 migration squash tests");

		const oldDbName = `dente_rot014_old308_${process.pid}_${Date.now()}`;
		createdTempDbs.push(oldDbName);

		const adminClient = new pg.Client({ connectionString: adminUrl });
		await adminClient.connect();
		try {
			await adminClient.query(`CREATE DATABASE "${oldDbName}"`);
		} finally {
			await adminClient.end();
		}

		const oldUrl = buildDbUrlWithName(requireDatabaseUrl(), oldDbName);
		const oldClient = new pg.Client({ connectionString: oldUrl });
		await oldClient.connect();
		const keyInfo = resolveTestBackupKey();
		try {
			await oldClient.query(`
				CREATE TABLE "_dente_migrations" (
					"name" text PRIMARY KEY,
					"checksum" text NOT NULL,
					"applied_at" timestamp with time zone NOT NULL DEFAULT now()
				);
				INSERT INTO "_dente_migrations" ("name", "checksum")
				VALUES ('0308_rot015_echelon1_drop_rub.sql', 'sha-0308');
			`);
			const testOrgId = generateUuidV7();
			const squashedArchive = path.join(tempDir, "squashed_head.dentalbackup");
			await fsp.writeFile(
				squashedArchive,
				buildTestEncryptedBackup(
					[
						{
							kind: "header",
							format: BACKUP_FORMAT_V2,
							organizationId: testOrgId,
							createdAt: new Date().toISOString(),
							migrationHead: CANONICAL_BASELINE_FILE,
							tableOrder: ["organizations"],
						},
						{ kind: "footer", totalTables: 0, totalRows: 0 },
					],
					keyInfo.key,
				),
			);

			await assert.rejects(
				async () =>
					await restoreTenantSnapshotStreaming({
						archivePath: squashedArchive,
						encryptionKey32Bytes: keyInfo.key,
						expectedOrganizationId: testOrgId,
						pgClient: oldClient,
						tempDir,
					}),
				/Incompatible backup archive.*0000_canonical_baseline\.sql.*migration #314/,
			);
		} finally {
			keyInfo.restore();
			await oldClient.end();
		}
	});
});

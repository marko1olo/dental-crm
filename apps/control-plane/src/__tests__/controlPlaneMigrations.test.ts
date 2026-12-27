import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
	applyControlPlaneBaselineDdl,
	ControlPlaneConfigError,
	ControlPlaneMigrationChecksumError,
	CP_MIGRATIONS_LEDGER_TABLE,
	createControlPlanePool,
	loadControlPlaneBaselineDdlSql,
	runControlPlaneMigrations,
	type ControlPlanePgPool,
} from "../index.js";

function resolvePg18TestDatabaseUrl(): string {
	const fromEnv = process.env.CONTROL_PLANE_DATABASE_URL ?? process.env.DATABASE_URL;
	if (fromEnv && fromEnv.trim().length > 0) {
		return fromEnv.trim();
	}
	const candidates = [
		path.resolve(process.cwd(), ".env"),
		path.resolve(process.cwd(), "../../.env"),
	];
	for (const filePath of candidates) {
		if (!existsSync(filePath)) continue;
		const content = readFileSync(filePath, "utf8");
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (line.startsWith("CONTROL_PLANE_DATABASE_URL=")) {
				return line.slice("CONTROL_PLANE_DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
			if (line.startsWith("DATABASE_URL=")) {
				return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
		}
	}
	throw new Error("PG18 DATABASE_URL / CONTROL_PLANE_DATABASE_URL not found for _cp_migrations test");
}

function sha256Hex(content: string): string {
	return createHash("sha256").update(content, "utf8").digest("hex");
}

describe("ROT-UPD-006: Control Plane incremental _cp_migrations ledger (PG18)", () => {
	const dbUrl = resolvePg18TestDatabaseUrl();
	const schemaInc = `cp_mig_inc_${randomBytes(4).toString("hex")}`;
	const schemaConc = `cp_mig_conc_${randomBytes(4).toString("hex")}`;
	const schemaReal = `cp_mig_real_${randomBytes(4).toString("hex")}`;
	let poolInc: ControlPlanePgPool;
	let poolConc: ControlPlanePgPool;
	let poolReal: ControlPlanePgPool;
	let tempMigDir = "";
	let baselineSql = "";

	before(async () => {
		baselineSql = await loadControlPlaneBaselineDdlSql();
		tempMigDir = await mkdtemp(path.join(tmpdir(), "dente-cp-migrations-"));
		poolInc = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: schemaInc,
			maxConnections: 4,
		});
		poolConc = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: schemaConc,
			maxConnections: 4,
		});
		poolReal = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: schemaReal,
			maxConnections: 4,
		});
	});

	after(async () => {
		for (const [pool, schema] of [
			[poolInc, schemaInc],
			[poolConc, schemaConc],
			[poolReal, schemaReal],
		] as const) {
			if (pool) {
				await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
				await pool.end();
			}
		}
		if (tempMigDir) {
			await rm(tempMigDir, { recursive: true, force: true });
		}
	});

	it("1. Applies 0001 + temporary 0002 sequentially, records exact SHA-256 in _cp_migrations, and is idempotent x2", async () => {
		const mig0002Sql = `
			CREATE TABLE "cp_release_pins_test" (
				"id" uuid PRIMARY KEY DEFAULT uuidv7(),
				"channel" text NOT NULL
			);
			INSERT INTO "cp_release_pins_test" ("channel") VALUES ('stable');
		`;
		await writeFile(path.join(tempMigDir, "0001_control_plane_baseline.sql"), baselineSql, "utf8");
		await writeFile(path.join(tempMigDir, "0002_release_pins_test.sql"), mig0002Sql, "utf8");

		const first = await runControlPlaneMigrations(poolInc, {
			schemaName: schemaInc,
			migrationsDir: tempMigDir,
		});
		assert.equal(first.totalFiles, 2);
		assert.equal(first.applied, 2);
		assert.equal(first.skipped, 0);
		assert.deepEqual(first.appliedFiles, [
			"0001_control_plane_baseline.sql",
			"0002_release_pins_test.sql",
		]);

		// Verify ledger rows & exact SHA-256
		const ledgerRes = await poolInc.query(
			`SELECT "filename", "sha256" FROM "${CP_MIGRATIONS_LEDGER_TABLE}" ORDER BY "filename"`,
		);
		assert.equal(ledgerRes.rows.length, 2);
		assert.equal(Reflect.get(ledgerRes.rows[0] ?? {}, "filename"), "0001_control_plane_baseline.sql");
		assert.equal(Reflect.get(ledgerRes.rows[0] ?? {}, "sha256"), sha256Hex(baselineSql));
		assert.equal(Reflect.get(ledgerRes.rows[1] ?? {}, "filename"), "0002_release_pins_test.sql");
		assert.equal(Reflect.get(ledgerRes.rows[1] ?? {}, "sha256"), sha256Hex(mig0002Sql));

		// Verify table created and row inserted by 0002 exists
		const rowsRes = await poolInc.query(`SELECT "channel" FROM "cp_release_pins_test"`);
		assert.equal(rowsRes.rows.length, 1);
		assert.equal(Reflect.get(rowsRes.rows[0] ?? {}, "channel"), "stable");

		// Second run MUST be 100% idempotent
		const second = await runControlPlaneMigrations(poolInc, {
			schemaName: schemaInc,
			migrationsDir: tempMigDir,
		});
		assert.equal(second.applied, 0);
		assert.equal(second.skipped, 2);
		assert.deepEqual(second.appliedFiles, []);

		// Adding 0003 applies ONLY 0003
		const mig0003Sql = `ALTER TABLE "cp_release_pins_test" ADD COLUMN "pinned_version" text;`;
		await writeFile(path.join(tempMigDir, "0003_add_pinned_version.sql"), mig0003Sql, "utf8");
		const third = await runControlPlaneMigrations(poolInc, {
			schemaName: schemaInc,
			migrationsDir: tempMigDir,
		});
		assert.equal(third.applied, 1);
		assert.equal(third.skipped, 2);
		assert.deepEqual(third.appliedFiles, ["0003_add_pinned_version.sql"]);
	});

	it("2. Throws ControlPlaneMigrationChecksumError when an already-applied migration SHA-256 changes", async () => {
		const tamperedSql = `
			CREATE TABLE "cp_should_never_exist" ("id" integer PRIMARY KEY);
		`;
		await writeFile(path.join(tempMigDir, "0002_release_pins_test.sql"), tamperedSql, "utf8");

		await assert.rejects(
			() =>
				runControlPlaneMigrations(poolInc, {
					schemaName: schemaInc,
					migrationsDir: tempMigDir,
				}),
			(err: unknown) =>
				err instanceof ControlPlaneMigrationChecksumError &&
				err.code === "MIGRATION_CHECKSUM_MISMATCH" &&
				err.filename === "0002_release_pins_test.sql",
		);

		const checkTable = await poolInc.query(
			`SELECT to_regclass($1) AS tbl`,
			[`${schemaInc}.cp_should_never_exist`],
		);
		assert.equal(Reflect.get(checkTable.rows[0] ?? {}, "tbl"), null);

		// Restore 0002 to original SQL for subsequent tests
		await writeFile(
			path.join(tempMigDir, "0002_release_pins_test.sql"),
			`
			CREATE TABLE "cp_release_pins_test" (
				"id" uuid PRIMARY KEY DEFAULT uuidv7(),
				"channel" text NOT NULL
			);
			INSERT INTO "cp_release_pins_test" ("channel") VALUES ('stable');
		`,
			"utf8",
		);
	});

	it("3. Rolls back failed migration transaction atomically and rejects comment-only migration files", async () => {
		await writeFile(
			path.join(tempMigDir, "0004_broken.sql"),
			`CREATE TABLE "cp_rollback_probe" ("id" integer PRIMARY KEY); SELECT * FROM "no_such_table_xyz";`,
			"utf8",
		);
		await assert.rejects(() =>
			runControlPlaneMigrations(poolInc, {
				schemaName: schemaInc,
				migrationsDir: tempMigDir,
			}),
		);
		const probeRes = await poolInc.query(
			`SELECT to_regclass($1) AS tbl`,
			[`${schemaInc}.cp_rollback_probe`],
		);
		assert.equal(Reflect.get(probeRes.rows[0] ?? {}, "tbl"), null);

		const ledgerAfterFail = await poolInc.query(
			`SELECT "filename" FROM "${CP_MIGRATIONS_LEDGER_TABLE}" WHERE "filename" = '0004_broken.sql'`,
		);
		assert.equal(ledgerAfterFail.rows.length, 0);

		await rm(path.join(tempMigDir, "0004_broken.sql"));
		await writeFile(
			path.join(tempMigDir, "0005_empty.sql"),
			`-- only comments\n/* nothing executable */`,
			"utf8",
		);
		await assert.rejects(
			() =>
				runControlPlaneMigrations(poolInc, {
					schemaName: schemaInc,
					migrationsDir: tempMigDir,
				}),
			(err: unknown) =>
				err instanceof ControlPlaneConfigError &&
				err.code === "CONTROL_PLANE_MIGRATION_EMPTY_SQL",
		);
		await rm(path.join(tempMigDir, "0005_empty.sql"));
	});

	it("4. Serializes concurrent startup migrations via pg_advisory_lock without races", async () => {
		const [resA, resB] = await Promise.all([
			runControlPlaneMigrations(poolConc, {
				schemaName: schemaConc,
				migrationsDir: tempMigDir,
			}),
			runControlPlaneMigrations(poolConc, {
				schemaName: schemaConc,
				migrationsDir: tempMigDir,
			}),
		]);
		assert.equal(resA.applied + resB.applied, 3);
		assert.equal(resA.skipped + resB.skipped, 3);
	});

	it("5. Backward-compatible applyControlPlaneBaselineDdl applies real repo drizzle/ migrations via _cp_migrations", async () => {
		await applyControlPlaneBaselineDdl(poolReal, { schemaName: schemaReal });
		await applyControlPlaneBaselineDdl(poolReal, { schemaName: schemaReal });
		const ledgerRes = await poolReal.query(
			`SELECT "filename" FROM "${CP_MIGRATIONS_LEDGER_TABLE}" ORDER BY "filename"`,
		);
		assert.ok(ledgerRes.rows.length >= 1);
		assert.equal(Reflect.get(ledgerRes.rows[0] ?? {}, "filename"), "0001_control_plane_baseline.sql");
	});
});

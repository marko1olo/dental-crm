/**
 * apps/api/src/tests/db/carryOverColumnsFreshDbMigration.test.ts
 *
 * C3/S13-1: миграционный тест на свежей БД. Разворачивает scratch-базу через
 * runMigrations (канонический baseline + инкрементальные патчи, включая
 * 0347_payroll_statement_carry_over_columns) и проверяет, что колонки
 * labor_code_137_deferred_kop / negative_carry_over_kop существуют,
 * BIGINT NOT NULL DEFAULT 0, и что ведомость без них читается с 0n.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { runMigrations } from "../../db/migrate.js";

function requireDatabaseUrl(): string {
	const url = process.env.DATABASE_URL;
	if (!url) throw new Error("DATABASE_URL не задан — тест требует живой PostgreSQL");
	return url;
}

describe("C3/S13-1 fresh-DB migration: carry-over columns on doctor_payroll_statements", () => {
	const baseUrl = requireDatabaseUrl();
	const scratchDbName = `dente_c3_s13_fresh_${randomUUID().slice(0, 8)}`;
	const scratchUrl = new URL(baseUrl);
	scratchUrl.pathname = `/${scratchDbName}`;

	// Админ-коннект к существующей базе из DATABASE_URL: CREATE DATABASE нельзя
	// запускать изнутри создаваемой базы.
	const admin = new pg.Client({ connectionString: baseUrl });

	before(async () => {
		await admin.connect();
		await admin.query(`CREATE DATABASE "${scratchDbName}"`);
		// Свежий кластер требует шим uuidv7 (uuidv7.sql в корне репозитория) —
		// канонический baseline использует uuidv7() как дефолт первичных ключей.
		const uuidv7Sql = readFileSync(
			path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../uuidv7.sql"),
			"utf8",
		);
		const provisioner = new pg.Client({ connectionString: scratchUrl.toString() });
		try {
			await provisioner.connect();
			await provisioner.query(uuidv7Sql);
		} finally {
			await provisioner.end();
		}
	});

	after(async () => {
		await admin.query(
			`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${scratchDbName}' AND pid <> pg_backend_pid()`,
		);
		await admin.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`);
		await admin.end();
	});

	it("applies all migrations to a clean database and creates both carry-over columns", async () => {
		const result = await runMigrations({ connectionString: scratchUrl.toString() });
		assert.ok(result.totalFiles > 0, "migration runner must see the migration files");
		assert.ok(result.applied > 0, "fresh DB must apply the canonical baseline and patches");

		const probe = new pg.Client({ connectionString: scratchUrl.toString() });
		try {
			await probe.connect();
			const columns = await probe.query<{
				data_type: string;
				is_nullable: string;
				column_default: string | null;
			}>(
				`SELECT data_type, is_nullable, column_default
				 FROM information_schema.columns
				 WHERE table_name = 'doctor_payroll_statements'
				   AND column_name IN ('labor_code_137_deferred_kop', 'negative_carry_over_kop')`,
			);
			assert.equal(columns.rows.length, 2, "both carry-over columns must exist after migration");
			for (const row of columns.rows) {
				assert.equal(row.data_type, "bigint");
				assert.equal(row.is_nullable, "NO");
				assert.ok(row.column_default?.includes("0"), "default must be 0 (canonical bigint kop)");
			}

			// Чистая вставка ведомости без новых колонок: NOT NULL DEFAULT 0n.
			const orgId = randomUUID();
			const doctorId = randomUUID();
			await probe.query(`INSERT INTO organizations (id, name) VALUES ('${orgId}', 'C3 мигротест')`);
			await probe.query(
				`INSERT INTO users (id, organization_id, email, password_hash, full_name, role, is_active)
				 VALUES ('${doctorId}', '${orgId}', 'c3-migro-${randomUUID().slice(0, 8)}@dente.ru', 'hash', 'Мигротест Врач', 'doctor', true)`,
			);
			const inserted = await probe.query<{ labor_code_137_deferred_kop: string; negative_carry_over_kop: string }>(
				`INSERT INTO doctor_payroll_statements (organization_id, doctor_id, period)
				 VALUES ('${orgId}', '${doctorId}', '2026-11') RETURNING labor_code_137_deferred_kop, negative_carry_over_kop`,
			);
			assert.equal(inserted.rows[0]?.labor_code_137_deferred_kop, "0", "deferred must default to 0 kop");
			assert.equal(inserted.rows[0]?.negative_carry_over_kop, "0", "carry-over must default to 0 kop");
		} finally {
			await probe.end();
		}
	});
});

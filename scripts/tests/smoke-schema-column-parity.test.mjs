#!/usr/bin/env node
/**
 * Фикстурные тесты для scripts/smoke-schema-column-parity.mjs:
 * проверяет корректный разбор `"public"."table"` в CREATE/ALTER TABLE,
 * игнорирование SQL-комментариев `--` и падение с EXIT 1 при пропущенной колонке.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	checkSchemaColumnParity,
	collectDdl,
	columnsOfCreateTableBody,
} from "../smoke-schema-column-parity.mjs";

const scriptsDirectory = join(dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = resolve(scriptsDirectory, "smoke-schema-column-parity.mjs");
const fixtureParent = join(scriptsDirectory, "..", "node_modules", ".cache");

function runParityOn(files) {
	mkdirSync(fixtureParent, { recursive: true });
	const root = mkdtempSync(join(fixtureParent, "dente-schema-parity-"));
	try {
		mkdirSync(join(root, "apps", "api", "src", "db", "schema"), { recursive: true });
		mkdirSync(join(root, "apps", "api", "drizzle"), { recursive: true });
		for (const [relativePath, content] of Object.entries(files)) {
			const full = join(root, relativePath);
			mkdirSync(dirname(full), { recursive: true });
			writeFileSync(full, content, "utf8");
		}
		const result = spawnSync(process.execPath, [scriptPath], {
			cwd: root,
			encoding: "utf8",
		});
		assert.equal(result.error, undefined, "smoke-schema-column-parity failed to spawn");
		return {
			status: result.status,
			output: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
		};
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test('direct SUT: collectDdl and checkSchemaColumnParity handle quoted "public"."table" and SQL -- comments', () => {
	const ddl = new Map();
	collectDdl(
		`
			-- Comment with tricky (parens); should be ignored
			CREATE TABLE IF NOT EXISTS "public"."portal_otp_codes" (
				"id" uuid PRIMARY KEY,
				"phone" text NOT NULL
			);
			ALTER TABLE "public"."portal_otp_codes"
				ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone,
				ADD COLUMN IF NOT EXISTS "purpose" text;
		`,
		ddl,
		true,
	);
	const bodyCols = columnsOfCreateTableBody('"id" uuid PRIMARY KEY, CONSTRAINT pk PRIMARY KEY ("id")');
	assert.deepEqual([...bodyCols], ["id"]);

	const declaredOk = new Map([
		["portal_otp_codes", new Set(["id", "phone", "verified_at", "purpose"])],
	]);
	assert.deepEqual(checkSchemaColumnParity(declaredOk, ddl), {
		ok: true,
		checkedTables: 1,
		failures: [],
	});

	const declaredMissing = new Map([
		["portal_otp_codes", new Set(["id", "non_existent_col"])],
	]);
	const missingRes = checkSchemaColumnParity(declaredMissing, ddl);
	assert.equal(missingRes.ok, false);
	assert.equal(missingRes.failures.length, 1);
	assert.match(missingRes.failures[0] ?? "", /non_existent_col/);
});

test('recognizes quoted "public"."table" columns from CREATE TABLE + ALTER TABLE ADD COLUMN IF NOT EXISTS', () => {
	const initSql = `
		-- Comment with tricky parens (ignored; not a statement)
		CREATE TABLE IF NOT EXISTS "public"."portal_otp_codes" (
			"id" uuid PRIMARY KEY
		);
	`;
	const alterSql = `
		ALTER TABLE "public"."portal_otp_codes"
			ADD COLUMN IF NOT EXISTS "verified_at" timestamp with time zone,
			ADD COLUMN IF NOT EXISTS "purpose" text;
	`;
	const parsedDdl = new Map();
	collectDdl(initSql, parsedDdl, true);
	collectDdl(alterSql, parsedDdl, true);
	const directParity = checkSchemaColumnParity(
		new Map([["portal_otp_codes", new Set(["id", "verified_at", "purpose"])]]),
		parsedDdl,
	);
	assert.equal(directParity.ok, true);
	assert.equal(directParity.checkedTables, 1);

	const res = runParityOn({
		"apps/api/src/db/schema/auth.ts": `
			export const portalOtpCodes = pgTable("portal_otp_codes", {
				id: uuid("id").primaryKey(),
				verifiedAt: timestamp("verified_at"),
				purpose: text("purpose"),
			});
		`,
		"apps/api/drizzle/0000_init.sql": initSql,
		"apps/api/drizzle/0330_alter.sql": alterSql,
	});
	assert.equal(res.status, 0, `Expected EXIT 0, got ${res.status}:\n${res.output}`);
	const parsed = JSON.parse(res.output.trim());
	assert.equal(parsed.ok, true);
	assert.equal(parsed.checkedTables, 1);
});

test("fails with EXIT 1 when schema.ts declares a column missing from DDL", () => {
	const initSql = `
		CREATE TABLE "public"."portal_otp_codes" (
			"id" uuid PRIMARY KEY
		);
	`;
	const parsedDdl = new Map();
	collectDdl(initSql, parsedDdl, true);
	const directFail = checkSchemaColumnParity(
		new Map([["portal_otp_codes", new Set(["id", "missing_column"])]]),
		parsedDdl,
	);
	assert.equal(directFail.ok, false);
	assert.match(directFail.failures[0] ?? "", /missing_column/);

	const res = runParityOn({
		"apps/api/src/db/schema/auth.ts": `
			export const portalOtpCodes = pgTable("portal_otp_codes", {
				id: uuid("id").primaryKey(),
				missingColumn: text("missing_column"),
			});
		`,
		"apps/api/drizzle/0000_init.sql": initSql,
	});
	assert.equal(res.status, 1, `Expected EXIT 1, got ${res.status}:\n${res.output}`);
	assert.match(res.output, /missing_column/);
});

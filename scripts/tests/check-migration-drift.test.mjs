/**
 * @file scripts/tests/check-migration-drift.test.mjs
 * @description Unit tests for SQL & Migration Drift Guard (scripts/check-migration-drift.mjs).
 *
 * Verifies:
 * 1. 100% parity of live Drizzle ORM schema with PostgreSQL 18 migrations (zero drift).
 * 2. Robust parsing of CREATE TABLE bodies (including complex types like numeric(12, 2), jsonb, ignores constraints).
 * 3. Accurate bracket-balanced extraction of pgEnum definitions and allowed values.
 * 4. Detection of missing tables, columns, and enum values.
 *
 * Run: node --test scripts/tests/check-migration-drift.test.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	checkMigrationDrift,
	parseColumnsFromCreateTable,
	stripSqlComments,
	stripTsComments,
} from "../check-migration-drift.mjs";

test("Migration Drift Guard: Production codebase has 100% bilateral schema-DDL parity", () => {
	const result = checkMigrationDrift();

	assert.equal(
		result.hasDrift,
		false,
		`Expected 0 bilateral drift, but found: ${JSON.stringify(
			{
				missingTables: result.missingTables,
				missingColumns: result.missingColumns,
				missingEnumValues: result.missingEnumValues,
				extraTables: result.extraTables,
				extraEnums: result.extraEnums,
			},
			null,
			2,
		)}`,
	);
	assert.equal(result.missingTables.length, 0);
	assert.equal(result.missingColumns.length, 0);
	assert.equal(result.missingEnumValues.length, 0);
	assert.equal(result.extraTables.length, 0);
	assert.equal(result.extraEnums.length, 0);
	assert.equal(result.missingPrimaryKeys.length, 0);
	assert.equal(result.missingUniqueConstraints.length, 0);
	assert.equal(result.missingOnConflictTargets.length, 0);
	assert.equal(result.legacyMissingPrimaryKeys.length, 17);
	assert.equal(result.legacyMissingUniqueConstraints.length, 4);
	assert.ok(result.schemaTables.size >= 210, "Expected at least 210 tables");
	assert.ok(result.totalCheckedColumns >= 2830, "Expected at least 2830 columns");
	assert.ok(result.schemaEnums.size >= 40, "Expected at least 40 enums");
});

test("Migration Drift Guard: catches NEW table without PK, missing UNIQUE, and unbacked ON CONFLICT target while skipping partitions", () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-drift-pk-uq-"));
	const schemaDir = path.join(tmpRoot, "schema");
	const migrationsDir = path.join(tmpRoot, "drizzle");
	const srcDir = path.join(tmpRoot, "src");
	fs.mkdirSync(schemaDir, { recursive: true });
	fs.mkdirSync(migrationsDir, { recursive: true });
	fs.mkdirSync(srcDir, { recursive: true });

	try {
		fs.writeFileSync(
			path.join(schemaDir, "tables.ts"),
			`
			import { pgTable, uuid, text, timestamp, unique } from "drizzle-orm/pg-core";
			export const goodRows = pgTable("good_rows", {
				id: uuid("id").primaryKey(),
				createdAt: timestamp("created_at").notNull(),
			});
			export const noPkRows = pgTable("no_pk_rows", {
				id: uuid("id").primaryKey(),
				code: text("code").notNull(),
			}, (t) => ({
				codeUnique: unique("no_pk_rows_code_unique").on(t.code),
			}));
			export const legacyRows = pgTable("legacy_rows", {
				id: uuid("id").primaryKey(),
			});
			`,
		);
		fs.writeFileSync(
			path.join(migrationsDir, "0000_init.sql"),
			`
			CREATE TABLE "good_rows" (
				"id" uuid PRIMARY KEY,
				"created_at" timestamptz NOT NULL
			) PARTITION BY RANGE (created_at);
			CREATE TABLE "good_rows_y2026q1" PARTITION OF "good_rows" FOR VALUES FROM ('2026-01-01') TO ('2026-04-01');
			CREATE TABLE "no_pk_rows" (
				"id" uuid NOT NULL,
				"code" text NOT NULL
			);
			CREATE TABLE "legacy_rows" (
				"id" uuid NOT NULL
			);
			`,
		);
		fs.writeFileSync(
			path.join(srcDir, "repo.ts"),
			`
			import { pgTable, uuid, text } from "drizzle-orm/pg-core";
			export const noPkRows = pgTable("no_pk_rows", { id: uuid("id"), code: text("code") });
			export async function upsert(db: { insert: (t: unknown) => { values: (v: unknown) => { onConflictDoNothing: (o: unknown) => Promise<void> } } }) {
				await db.insert(noPkRows).values({ id: "1", code: "A" }).onConflictDoNothing({ target: [noPkRows.code] });
			}
			`,
		);

		const dirty = checkMigrationDrift({
			schemaDir,
			migrationsDir,
			sourceDir: srcDir,
			knownLegacyMissingPk: new Set(["legacy_rows"]),
			knownLegacyMissingUnique: new Set(),
		});
		assert.equal(dirty.hasDrift, true);
		assert.deepEqual(dirty.missingPrimaryKeys, ["no_pk_rows"]);
		assert.deepEqual(dirty.legacyMissingPrimaryKeys, ["legacy_rows"]);
		assert.deepEqual(dirty.missingUniqueConstraints, ["no_pk_rows:no_pk_rows_code_unique"]);
		assert.equal(dirty.missingOnConflictTargets.length, 1);
		assert.ok(dirty.missingOnConflictTargets[0]?.startsWith("no_pk_rows(code)"));

		// Partitions must never trigger a false-positive missing PK
		assert.equal(dirty.missingPrimaryKeys.includes("good_rows_y2026q1"), false);
		assert.equal(dirty.missingPrimaryKeys.includes("good_rows"), false);

		// Adding PK + UNIQUE index clears all new drift errors
		fs.writeFileSync(
			path.join(migrationsDir, "0001_fix_constraints.sql"),
			`
			ALTER TABLE "no_pk_rows" ADD CONSTRAINT "no_pk_rows_pkey" PRIMARY KEY ("id");
			CREATE UNIQUE INDEX "no_pk_rows_code_idx" ON "no_pk_rows" USING btree ("code");
			`,
		);

		const clean = checkMigrationDrift({
			schemaDir,
			migrationsDir,
			sourceDir: srcDir,
			knownLegacyMissingPk: new Set(["legacy_rows"]),
			knownLegacyMissingUnique: new Set(),
		});
		assert.equal(clean.hasDrift, false);
		assert.deepEqual(clean.missingPrimaryKeys, []);
		assert.deepEqual(clean.missingUniqueConstraints, []);
		assert.deepEqual(clean.missingOnConflictTargets, []);
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("Migration Drift Guard: detects extra DDL tables/enums and tracks DROP TABLE / DROP TYPE / PARTITION OF", () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-drift-bilateral-"));
	const schemaDir = path.join(tmpRoot, "schema");
	const migrationsDir = path.join(tmpRoot, "drizzle");
	const srcDir = path.join(tmpRoot, "src");
	fs.mkdirSync(schemaDir, { recursive: true });
	fs.mkdirSync(migrationsDir, { recursive: true });
	fs.mkdirSync(srcDir, { recursive: true });

	try {
		fs.writeFileSync(
			path.join(schemaDir, "tables.ts"),
			`
			import { pgEnum, pgTable, uuid, timestamp } from "drizzle-orm/pg-core";
			export const liveStatus = pgEnum("live_status", ["active"]);
			export const auditRows = pgTable("audit_rows", {
				id: uuid("id").primaryKey(),
				status: liveStatus("status").notNull(),
				createdAt: timestamp("created_at").notNull(),
			});
			`,
		);
		fs.writeFileSync(
			path.join(migrationsDir, "0000_init.sql"),
			`
			CREATE TYPE "live_status" AS ENUM ('active');
			CREATE TYPE "dead_enum" AS ENUM ('legacy');
			CREATE TABLE "audit_rows" (
				"id" uuid PRIMARY KEY,
				"status" live_status NOT NULL,
				"created_at" timestamptz NOT NULL
			) PARTITION BY RANGE (created_at);
			CREATE TABLE "audit_rows_y2026q1" PARTITION OF "audit_rows" FOR VALUES FROM ('2026-01-01') TO ('2026-04-01');
			CREATE TABLE "ghost_table" ("id" uuid PRIMARY KEY);
			`,
		);

		const dirty = checkMigrationDrift({
			schemaDir,
			migrationsDir,
			sourceDir: srcDir,
		});
		assert.equal(dirty.hasDrift, true);
		assert.deepEqual(dirty.extraTables, ["ghost_table"]);
		assert.deepEqual(dirty.extraEnums, ["dead_enum"]);
		assert.equal(dirty.ddlPartitions.has("audit_rows_y2026q1"), true);

		fs.writeFileSync(
			path.join(migrationsDir, "0001_cleanup.sql"),
			`
			DROP TABLE IF EXISTS "ghost_table" CASCADE;
			DROP TYPE IF EXISTS "dead_enum";
			`,
		);

		const clean = checkMigrationDrift({
			schemaDir,
			migrationsDir,
			sourceDir: srcDir,
		});
		assert.equal(clean.hasDrift, false);
		assert.deepEqual(clean.extraTables, []);
		assert.deepEqual(clean.extraEnums, []);
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("Migration Drift Guard: parseColumnsFromCreateTable extracts columns and ignores constraints", () => {
	const ddlBody = `
		"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
		"organization_id" uuid NOT NULL,
		"title" text NOT NULL,
		"price_rub" numeric(12, 2) DEFAULT 0 NOT NULL,
		"is_active" boolean DEFAULT true NOT NULL,
		CONSTRAINT "services_org_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id"),
		PRIMARY KEY ("id"),
		UNIQUE ("organization_id", "title"),
		CHECK ("price_rub" >= 0)
	`;

	const cols = parseColumnsFromCreateTable(ddlBody);

	assert.equal(cols.has("id"), true);
	assert.equal(cols.has("organization_id"), true);
	assert.equal(cols.has("title"), true);
	assert.equal(cols.has("price_rub"), true);
	assert.equal(cols.has("is_active"), true);

	assert.equal(cols.has("constraint"), false);
	assert.equal(cols.has("primary"), false);
	assert.equal(cols.has("unique"), false);
	assert.equal(cols.has("check"), false);
	assert.equal(cols.size, 5);
});

test("Migration Drift Guard: stripSqlComments and stripTsComments correctly remove comments", () => {
	const sql = `
		-- This is a line comment
		CREATE TABLE "sample" (
			/* multi-line comment */
			"col" text
		);
	`;
	const cleanSql = stripSqlComments(sql);
	assert.ok(!cleanSql.includes("line comment"));
	assert.ok(!cleanSql.includes("multi-line comment"));
	assert.ok(cleanSql.includes('CREATE TABLE "sample"'));

	const ts = `
		// single line ts comment
		export const sampleTable = pgTable("sample", {
			/* multi-line ts comment */
			col: text("col"),
		});
	`;
	const cleanTs = stripTsComments(ts);
	assert.ok(!cleanTs.includes("single line ts comment"));
	assert.ok(!cleanTs.includes("multi-line ts comment"));
	assert.ok(cleanTs.includes('col: text("col")'));
});

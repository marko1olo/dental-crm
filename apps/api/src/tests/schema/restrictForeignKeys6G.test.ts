/**
 * restrictForeignKeys6G.test.ts — H-54 / W15 / DDL 0346 real PG18 6G verification.
 *
 * Verifies against live PostgreSQL 18 (127.0.0.1:5432):
 * 1. Every (table, column) FK hardened in DDL 0346 has confdeltype = 'r' (RESTRICT) in pg_constraint.
 * 2. Parent DELETE is rejected with PG 23503/23001 and child rows survive across
 *    finance (bank_statements), EMR/periodontogram, patients, imaging, and BOM tech cards.
 * 3. DDL 0346 executes idempotently inside a rolled-back transaction.
 * 4. AST gate `cascade_delete_in_protected_schema` blocks unannotated cascades,
 *    empty `// SAFE CASCADE:` reasons, and any cascade in protected clinical/finance schemas.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { pool, requireDatabaseUrl } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	bankStatements,
	bankStatementTransactions,
	imagingSeries,
	imagingStudies,
	organizations,
	patients,
	periodontogramSnapshots,
	periodontogramTeeth,
	procedureTechCards,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const NAMESPACE = "restrictForeignKeys6G";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const PATIENT_ID = fixtureUuid(NAMESPACE, 2);
const STATEMENT_ID = fixtureUuid(NAMESPACE, 3);
const STATEMENT_TX_ID = fixtureUuid(NAMESPACE, 4);
const PERIO_SNAP_ID = fixtureUuid(NAMESPACE, 5);
const PERIO_TOOTH_ID = fixtureUuid(NAMESPACE, 6);
const IMAGING_STUDY_ID = fixtureUuid(NAMESPACE, 7);
const IMAGING_SERIES_ID = fixtureUuid(NAMESPACE, 8);
const TECH_CARD_ID = fixtureUuid(NAMESPACE, 9);

function extractPgCode(error: unknown): string | undefined {
	let cur: unknown = error;
	const seen = new Set<unknown>();
	while (cur && typeof cur === "object" && !seen.has(cur)) {
		seen.add(cur);
		if ("code" in cur && typeof cur.code === "string") {
			return cur.code;
		}
		cur = "cause" in cur ? cur.cause : undefined;
	}
	return undefined;
}

interface BackendRotHit {
	rule: string;
	line: number;
}

type ScanBackendRotAstFn = (
	filePath: string,
	content: string,
) => BackendRotHit[];

async function loadScanBackendRotAst(): Promise<ScanBackendRotAstFn> {
	const repoRoot = path.resolve(process.cwd(), "../..");
	const candidates = [
		path.resolve(process.cwd(), "scripts/lib/backend-rot-rules.mjs"),
		path.join(repoRoot, "scripts/lib/backend-rot-rules.mjs"),
	];
	let modulePath: string | undefined;
	for (const candidate of candidates) {
		try {
			readFileSync(candidate, "utf8");
			modulePath = candidate;
			break;
		} catch (error) {
			const errCode = extractPgCode(error);
			if (errCode !== "ENOENT") {
				throw error;
			}
		}
	}
	assert.ok(modulePath, "Could not locate scripts/lib/backend-rot-rules.mjs");
	const loaded: unknown = await import(pathToFileURL(modulePath).href);
	assert.ok(
		loaded && typeof loaded === "object" && "scanBackendRotAst" in loaded,
		"backend-rot-rules.mjs must export scanBackendRotAst",
	);
	const fn = loaded.scanBackendRotAst;
	if (typeof fn !== "function") {
		assert.fail("scanBackendRotAst must be a function");
	}
	return (filePath: string, content: string): BackendRotHit[] => {
		const rawResult: unknown = fn(filePath, content);
		assert.ok(
			Array.isArray(rawResult),
			"scanBackendRotAst must return BackendRotHit[]",
		);
		const hits: BackendRotHit[] = [];
		for (const item of rawResult) {
			if (
				item &&
				typeof item === "object" &&
				"rule" in item &&
				typeof item.rule === "string" &&
				"line" in item &&
				typeof item.line === "number"
			) {
				hits.push({ rule: item.rule, line: item.line });
			}
		}
		return hits;
	};
}

function loadMigration0346Sql(): string {
	const candidates = [
		path.resolve(
			process.cwd(),
			"apps/api/drizzle/0346_restrict_remaining_clinical_finance_fk.sql",
		),
		path.resolve(
			process.cwd(),
			"drizzle/0346_restrict_remaining_clinical_finance_fk.sql",
		),
	];
	for (const candidate of candidates) {
		try {
			return readFileSync(candidate, "utf8");
		} catch (error) {
			if (extractPgCode(error) !== "ENOENT") {
				throw error;
			}
		}
	}
	assert.fail("Could not locate 0346_restrict_remaining_clinical_finance_fk.sql");
}

function parseMigrationTargetPairs(ddlSql: string): Array<[string, string]> {
	const pairs: Array<[string, string]> = [];
	const pairRe = /\('([a-z0-9_]+)',\s*'([a-z0-9_]+)'\)/g;
	for (const match of ddlSql.matchAll(pairRe)) {
		const tbl = match[1];
		const col = match[2];
		if (tbl && col) {
			pairs.push([tbl, col]);
		}
	}
	return pairs;
}

async function expectParentDeleteRestricted(
	action: () => Promise<void>,
	label: string,
): Promise<void> {
	let caught: unknown;
	try {
		await action();
	} catch (error) {
		caught = error;
	}
	assert.ok(caught, `${label}: parent DELETE unexpectedly succeeded without FK violation`);
	const pgCode = extractPgCode(caught);
	assert.ok(
		pgCode === "23503" || pgCode === "23001",
		`${label}: expected PG 23503/23001 FK violation, got ${String(pgCode)} (${String(caught)})`,
	);
}

describe("H-54 / W15 / DDL 0346 — ON DELETE RESTRICT & Backend Rot AST Gate (PG18 6G)", () => {
	before(async () => {
		requireDatabaseUrl();
		await purgeFixtureOrganizations([ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "H-54 Restrict FK Test Clinic",
					loginId: `h54-${ORG_ID.slice(0, 8)}`,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Тестовый Пациент Рестриктов",
					birthDate: "1991-03-14",
					phone: "+79005559988",
				})
				.onConflictDoNothing();

			await tx
				.insert(bankStatements)
				.values({
					id: STATEMENT_ID,
					organizationId: ORG_ID,
					sourceFilename: "statement_test.txt",
					sourceHash: `h54-hash-${STATEMENT_ID}`,
				})
				.onConflictDoNothing();

			await tx
				.insert(bankStatementTransactions)
				.values({
					id: STATEMENT_TX_ID,
					organizationId: ORG_ID,
					statementId: STATEMENT_ID,
					txFingerprint: `h54-fp-${STATEMENT_TX_ID}`,
					documentNumber: "1001",
					documentDate: "2026-08-01",
					direction: "incoming",
					amountKopecks: 250_000n,
				})
				.onConflictDoNothing();

			await tx
				.insert(periodontogramSnapshots)
				.values({
					id: PERIO_SNAP_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "closed",
				})
				.onConflictDoNothing();

			await tx
				.insert(periodontogramTeeth)
				.values({
					id: PERIO_TOOTH_ID,
					snapshotId: PERIO_SNAP_ID,
					toothNumber: 16,
				})
				.onConflictDoNothing();

			await tx
				.insert(imagingStudies)
				.values({
					id: IMAGING_STUDY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "cbct",
					title: "Test CBCT Study",
					capturedAt: new Date("2026-08-01T10:00:00Z"),
					sourceKind: "manual_upload",
					sourceName: "unit-test",
				})
				.onConflictDoNothing();

			await tx
				.insert(imagingSeries)
				.values({
					id: IMAGING_SERIES_ID,
					organizationId: ORG_ID,
					studyId: IMAGING_STUDY_ID,
					dicomSeriesUid: `1.2.826.0.1.3680043.8.498.${IMAGING_SERIES_ID}`,
				})
				.onConflictDoNothing();

			await tx
				.insert(procedureTechCards)
				.values({
					id: TECH_CARD_ID,
					organizationId: ORG_ID,
					title: "Техкарта: Композитная реставрация (тест)",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("all 203 DDL 0346 target foreign keys are ON DELETE RESTRICT ('r') in live pg_constraint", async () => {
		const ddlSql = loadMigration0346Sql();
		const targetPairs = parseMigrationTargetPairs(ddlSql);
		assert.ok(
			targetPairs.length >= 200,
			`Expected at least 200 target FK pairs in 0346 SQL, got ${targetPairs.length}`,
		);

		const result = await pool.query<{
			tbl: string;
			col: string;
			conname: string;
			confdeltype: string;
		}>(
			`WITH expected(tbl, col) AS (VALUES ${targetPairs
				.map((_, idx) => `($${idx * 2 + 1}, $${idx * 2 + 2})`)
				.join(", ")})
			SELECT
				e.tbl,
				e.col,
				c.conname,
				c.confdeltype::text AS confdeltype
			FROM expected e
			JOIN pg_class cl
				ON cl.relname = e.tbl
				AND cl.relnamespace = 'public'::regnamespace
				AND cl.relkind = 'r'
			JOIN pg_attribute att
				ON att.attrelid = cl.oid
				AND att.attname = e.col
				AND NOT att.attisdropped
			JOIN pg_constraint c
				ON c.conrelid = cl.oid
				AND c.contype = 'f'
				AND array_length(c.conkey, 1) = 1
				AND c.conkey[1] = att.attnum`,
			targetPairs.flat(),
		);

		assert.ok(
			result.rows.length >= 200,
			`Expected at least 200 matching pg_constraint rows, found ${result.rows.length}`,
		);

		const nonRestrict = result.rows.filter((row) => row.confdeltype !== "r");
		assert.deepEqual(
			nonRestrict,
			[],
			`Found non-RESTRICT foreign keys after DDL 0346: ${JSON.stringify(nonRestrict)}`,
		);
	});

	test("parent deletion is blocked (PG 23503/23001) and child rows remain intact across protected tables", async () => {
		// 1. Finance: bank_statements -> bank_statement_transactions
		await expectParentDeleteRestricted(
			() =>
				withTenantWriteCtx(ORG_ID, async (tx) => {
					await tx.delete(bankStatements).where(eq(bankStatements.id, STATEMENT_ID));
				}),
			"bank_statements -> bank_statement_transactions",
		);
		const [survivingTx] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: bankStatementTransactions.id })
				.from(bankStatementTransactions)
				.where(eq(bankStatementTransactions.id, STATEMENT_TX_ID)),
		);
		assert.equal(survivingTx?.id, STATEMENT_TX_ID);

		// 2. Periodontogram snapshot -> periodontogram_teeth
		await expectParentDeleteRestricted(
			() =>
				withTenantWriteCtx(ORG_ID, async (tx) => {
					await tx
						.delete(periodontogramSnapshots)
						.where(eq(periodontogramSnapshots.id, PERIO_SNAP_ID));
				}),
			"periodontogram_snapshots -> periodontogram_teeth",
		);
		const [survivingTooth] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: periodontogramTeeth.id })
				.from(periodontogramTeeth)
				.where(eq(periodontogramTeeth.id, PERIO_TOOTH_ID)),
		);
		assert.equal(survivingTooth?.id, PERIO_TOOTH_ID);

		// 3. Patient -> periodontogram_snapshots
		await expectParentDeleteRestricted(
			() =>
				withTenantWriteCtx(ORG_ID, async (tx) => {
					await tx.delete(patients).where(eq(patients.id, PATIENT_ID));
				}),
			"patients -> periodontogram_snapshots",
		);
		const [survivingSnap] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(eq(periodontogramSnapshots.id, PERIO_SNAP_ID)),
		);
		assert.equal(survivingSnap?.id, PERIO_SNAP_ID);

		// 4. Imaging study -> imaging_series
		await expectParentDeleteRestricted(
			() =>
				withTenantWriteCtx(ORG_ID, async (tx) => {
					await tx.delete(imagingStudies).where(eq(imagingStudies.id, IMAGING_STUDY_ID));
				}),
			"imaging_studies -> imaging_series",
		);
		const [survivingSeries] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: imagingSeries.id })
				.from(imagingSeries)
				.where(eq(imagingSeries.id, IMAGING_SERIES_ID)),
		);
		assert.equal(survivingSeries?.id, IMAGING_SERIES_ID);

		// 5. Organization -> procedure_tech_cards
		await expectParentDeleteRestricted(
			async () => {
				await pool.query(`DELETE FROM organizations WHERE id = $1::uuid`, [ORG_ID]);
			},
			"organizations -> procedure_tech_cards",
		);
		const [survivingCard] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: procedureTechCards.id })
				.from(procedureTechCards)
				.where(eq(procedureTechCards.id, TECH_CARD_ID)),
		);
		assert.equal(survivingCard?.id, TECH_CARD_ID);
	});

	test("DDL 0346 executes idempotently inside a rolled-back transaction", async () => {
		const ddlSql = loadMigration0346Sql();
		const targetPairs = parseMigrationTargetPairs(ddlSql);
		assert.ok(targetPairs.length >= 200, "DDL 0346 SQL must contain target FK pairs");
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(ddlSql);
			const check = await client.query<{ cnt: string }>(
				`SELECT count(*)::text AS cnt
				FROM pg_constraint c
				JOIN pg_class cl ON cl.oid = c.conrelid
				WHERE cl.relnamespace = 'public'::regnamespace
					AND c.contype = 'f'
					AND c.confdeltype <> 'r'
					AND (cl.relname, (SELECT attname FROM pg_attribute WHERE attrelid = cl.oid AND attnum = c.conkey[1]))
						IN (${targetPairs.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(", ")})`,
				targetPairs.flat(),
			);
			assert.equal(check.rows[0]?.cnt, "0", "All 0346 target FKs must remain RESTRICT after idempotent re-run");
			await client.query("ROLLBACK");
		} finally {
			client.release();
		}
	});

	test("AST gate rejects unannotated cascades and cascades in protected clinical/finance schemas", async () => {
		const scanBackendRotAst = await loadScanBackendRotAst();

		const unannotated = scanBackendRotAst(
			"apps/api/src/db/schema/auth.ts",
			`import { pgTable, uuid } from "drizzle-orm/pg-core";
			export const t = pgTable("t", {
				orgId: uuid("org_id").references(() => orgs.id, { onDelete: "cascade" }),
			});`,
		);
		assert.ok(
			unannotated.some((h) => h.rule === "cascade_delete_in_protected_schema"),
			"Expected unannotated onDelete: 'cascade' in auth.ts to fail AST gate",
		);

		const emptyReason = scanBackendRotAst(
			"apps/api/src/db/schema/auth.ts",
			`import { pgTable, uuid } from "drizzle-orm/pg-core";
			export const t = pgTable("t", {
				// SAFE CASCADE:   
				orgId: uuid("org_id").references(() => orgs.id, { onDelete: "cascade" }),
			});`,
		);
		assert.ok(
			emptyReason.some((h) => h.rule === "cascade_delete_in_protected_schema"),
			"Expected empty // SAFE CASCADE: reason to fail AST gate",
		);

		const protectedBypass = scanBackendRotAst(
			"apps/api/src/db/schema/bankStatementsTables.ts",
			`import { pgTable, uuid } from "drizzle-orm/pg-core";
			export const t = pgTable("t", {
				// SAFE CASCADE: tried to bypass protected financial table
				orgId: uuid("org_id").references(() => orgs.id, { onDelete: "cascade" }),
			});`,
		);
		assert.ok(
			protectedBypass.some((h) => h.rule === "cascade_delete_in_protected_schema"),
			"Expected // SAFE CASCADE: in protected financial schema to still fail AST gate",
		);

		const validEphemeral = scanBackendRotAst(
			"apps/api/src/db/schema/auth.ts",
			`import { pgTable, uuid } from "drizzle-orm/pg-core";
			export const t = pgTable("t", {
				// SAFE CASCADE: ephemeral session row tied strictly to parent lifecycle
				orgId: uuid("org_id").references(() => orgs.id, { onDelete: "cascade" }),
			});`,
		);
		assert.deepEqual(
			validEphemeral.filter((h) => h.rule === "cascade_delete_in_protected_schema"),
			[],
			"Expected annotated SAFE CASCADE in auth.ts to pass AST gate",
		);
	});
});

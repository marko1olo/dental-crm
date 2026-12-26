/**
 * smoke-schema.ts — Comprehensive PostgreSQL 18 Schema and Baseline Verification.
 *
 * Verifies against live PG18 (post-DDL 0357):
 * 1. All declared Drizzle pgTable definitions are materialized in `public`.
 * 2. All declared Drizzle enum types exist in `pg_type`.
 * 3. Core sync / consumable tables are materialized.
 * 4. Multi-tenant hot-path tables are indexed on `organization_id` (flags real index drift).
 * 5. All non-partition tenant-scoped BASE TABLEs have ENABLE + FORCE RLS and a policy
 *    with non-null `WITH CHECK` (accepts both `tenant_isolation` and `<table>_tenant_isolation`,
 *    excludes SQL views and child partitions whose parent partitioned table enforces RLS).
 */

import pg from "pg";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "./schema/index.js";
import { loadAdditionalServerEnv } from "../env/loadServerEnv.js";

loadAdditionalServerEnv();

const HOT_PATH_TABLES = [
	"dente_telegram_chat_links",
	"dente_telegram_link_codes",
	"dente_telegram_webhook_events",
	"bi_analytics_snapshots",
	"sync_entity_vectors",
	"sync_idempotency_records",
	"clinical_knowledge_embeddings",
	"treatment_consumable_deductions",
	"treatment_consumables",
] as const;

const REQUIRED_GAP_TABLES = [
	"sync_idempotency_records",
	"sync_entity_vectors",
	"treatment_consumables",
	"treatment_consumable_deductions",
] as const;

/**
 * Intentionally non-RLS tables carrying `organization_id`.
 * Keep strictly minimal: `public_route_index` is the zero-PII token lookup table (DDL 0316).
 */
const INTENTIONAL_NON_RLS_ORG_TABLES: ReadonlySet<string> = new Set([
	"public_route_index",
]);

interface SmokeResult {
	name: string;
	status: "PASS" | "FAIL";
	detail: string;
}

export async function runSmokeSchema(connectionString?: string): Promise<boolean> {
	const connStr = connectionString || process.env.DATABASE_URL;
	if (!connStr) {
		process.stderr.write("FATAL: DATABASE_URL is not set.\n");
		process.exit(1);
	}

	const pool = new pg.Pool({ connectionString: connStr });
	const client = await pool.connect();
	const results: SmokeResult[] = [];

	process.stdout.write("================================================================================\n");
	process.stdout.write("          DENTE CRM: POSTGRESQL 18 SCHEMA HARDENING & BASELINE SMOKE            \n");
	process.stdout.write("================================================================================\n\n");

	try {
		const versionRes = await client.query<{ version: string }>("SELECT version();");
		process.stdout.write(`Database Engine: ${versionRes.rows[0]?.version ?? "unknown"}\n`);

		const declaredTables = new Set<string>();
		for (const [, val] of Object.entries(schema)) {
			if (is(val, PgTable)) {
				declaredTables.add(getTableConfig(val).name);
			}
		}

		const declaredEnums = new Set<string>();
		for (const [, val] of Object.entries(schema)) {
			if (
				val &&
				(typeof val === "function" || typeof val === "object") &&
				"enumName" in val
			) {
				const enumName: unknown = Reflect.get(val, "enumName");
				if (typeof enumName === "string") {
					declaredEnums.add(enumName);
				}
			}
		}

		process.stdout.write(`Declared Drizzle Tables: ${declaredTables.size}\n`);
		process.stdout.write(`Declared Drizzle Enums: ${declaredEnums.size}\n\n`);

		// 1. Verify Table Materialization in PostgreSQL
		const dbTablesRes = await client.query<{ table_name: string }>(`
			SELECT table_name
			FROM information_schema.tables
			WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
		`);
		const dbTables = new Set(dbTablesRes.rows.map((r) => r.table_name));
		const missingTables = Array.from(declaredTables).filter((t) => !dbTables.has(t));

		results.push({
			name: `Canonical Schema Tables Materialization (${declaredTables.size} tables)`,
			status: missingTables.length === 0 ? "PASS" : "FAIL",
			detail:
				missingTables.length === 0
					? `All ${declaredTables.size} Drizzle tables materialized in database.`
					: `Missing ${missingTables.length} tables: ${missingTables.join(", ")}`,
		});

		// 2. Verify Core Gap Tables
		const missingGaps = REQUIRED_GAP_TABLES.filter((t) => !dbTables.has(t));
		results.push({
			name: `Materialization of ${REQUIRED_GAP_TABLES.length} Core Sync/Consumable Tables`,
			status: missingGaps.length === 0 ? "PASS" : "FAIL",
			detail:
				missingGaps.length === 0
					? `All ${REQUIRED_GAP_TABLES.length} tables materialized: ${REQUIRED_GAP_TABLES.join(", ")}`
					: `Missing: ${missingGaps.join(", ")}`,
		});

		// 3. Verify Enums Materialization
		const dbEnumsRes = await client.query<{ typname: string }>(`
			SELECT DISTINCT t.typname
			FROM pg_type t
			JOIN pg_enum e ON t.oid = e.enumtypid;
		`);
		const dbEnums = new Set(dbEnumsRes.rows.map((r) => r.typname));
		const missingEnums = Array.from(declaredEnums).filter((e) => !dbEnums.has(e));

		results.push({
			name: `Enum Types Materialization (${declaredEnums.size} enums)`,
			status: missingEnums.length === 0 ? "PASS" : "FAIL",
			detail:
				missingEnums.length === 0
					? `All ${declaredEnums.size} enum types present in pg_type.`
					: `Missing ${missingEnums.length} enums: ${missingEnums.join(", ")}`,
		});

		// 4. Verify Hot-Path organization_id Indexes (does NOT hide real index drift)
		const idxRes = await client.query<{ tablename: string; indexname: string; indexdef: string }>(`
			SELECT tablename, indexname, indexdef
			FROM pg_indexes
			WHERE schemaname = 'public';
		`);

		const missingHotIndexes: string[] = [];
		for (const targetTable of HOT_PATH_TABLES) {
			if (!dbTables.has(targetTable)) {
				missingHotIndexes.push(`${targetTable} (table missing)`);
				continue;
			}
			const tableIndexes = idxRes.rows.filter((r) => r.tablename === targetTable);
			const hasOrgIndex = tableIndexes.some((i) =>
				/\(organization_id\b|\("organization_id"\b/i.test(i.indexdef),
			);
			if (!hasOrgIndex) {
				missingHotIndexes.push(targetTable);
			}
		}

		results.push({
			name: `Hot-Path organization_id Index Coverage (${HOT_PATH_TABLES.length} tables)`,
			status: missingHotIndexes.length === 0 ? "PASS" : "FAIL",
			detail:
				missingHotIndexes.length === 0
					? `All ${HOT_PATH_TABLES.length} hot-path tables have leading organization_id indexes.`
					: `Missing leading organization_id index on ${missingHotIndexes.length} table(s): ${missingHotIndexes.join(", ")}`,
		});

		// 5. Verify FORCE RLS + Policy WITH CHECK on non-partition tenant-scoped BASE TABLEs
		const rlsAuditRes = await client.query<{
			relname: string;
			relrowsecurity: boolean;
			relforcerowsecurity: boolean;
			policy_count: number;
			null_with_check_count: number;
		}>(`
			SELECT
				c.relname,
				c.relrowsecurity,
				c.relforcerowsecurity,
				count(p.polname)::int AS policy_count,
				count(*) FILTER (WHERE p.polname IS NOT NULL AND p.polwithcheck IS NULL)::int AS null_with_check_count
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			LEFT JOIN pg_policy p ON p.polrelid = c.oid
			WHERE n.nspname = 'public'
			  AND c.relkind IN ('r', 'p')
			  AND c.relispartition = false
			  AND (
			    c.relname = 'organizations'
			    OR EXISTS (
			      SELECT 1
			      FROM pg_attribute a
			      WHERE a.attrelid = c.oid
			        AND a.attname = 'organization_id'
			        AND a.attnum > 0
			        AND NOT a.attisdropped
			    )
			  )
			GROUP BY c.relname, c.relrowsecurity, c.relforcerowsecurity
			ORDER BY c.relname;
		`);

		const tenantTables = rlsAuditRes.rows.filter(
			(r) => !INTENTIONAL_NON_RLS_ORG_TABLES.has(r.relname),
		);
		const rlsViolations = tenantTables
			.filter(
				(r) =>
					!r.relrowsecurity ||
					!r.relforcerowsecurity ||
					r.policy_count === 0 ||
					r.null_with_check_count > 0,
			)
			.map((r) => {
				const reasons: string[] = [];
				if (!r.relrowsecurity) reasons.push("no_rls");
				if (!r.relforcerowsecurity) reasons.push("no_force_rls");
				if (r.policy_count === 0) reasons.push("no_policy");
				if (r.null_with_check_count > 0) reasons.push("null_with_check");
				return `${r.relname} (${reasons.join(",")})`;
			});

		results.push({
			name: `Fail-Closed FORCE RLS Tenant Isolation (${tenantTables.length} base tables)`,
			status: rlsViolations.length === 0 ? "PASS" : "FAIL",
			detail:
				rlsViolations.length === 0
					? `All ${tenantTables.length} tenant-scoped base tables enforce FORCE RLS + WITH CHECK (allowlisted non-RLS: ${Array.from(INTENTIONAL_NON_RLS_ORG_TABLES).join(", ")}).`
					: `RLS violations on ${rlsViolations.length} table(s): ${rlsViolations.join(", ")}`,
		});

		process.stdout.write("--------------------------------------------------------------------------------\n");
		let allPass = true;
		for (const r of results) {
			const badge = r.status === "PASS" ? "[PASS]" : "[FAIL]";
			process.stdout.write(`${badge.padEnd(8)} ${r.name}\n`);
			process.stdout.write(`         ${r.detail}\n`);
			if (r.status === "FAIL") allPass = false;
		}
		process.stdout.write("--------------------------------------------------------------------------------\n\n");

		if (allPass) {
			process.stdout.write(">>> ALL POSTGRESQL 18 SCHEMA SMOKE CHECKS PASSED (EXIT CODE 0) <<<\n\n");
			return true;
		}
		process.stderr.write(">>> SCHEMA SMOKE CHECKS FAILED <<<\n\n");
		return false;
	} finally {
		client.release();
		await pool.end();
	}
}

const isMain = process.argv[1]?.endsWith("smoke-schema.ts") || process.argv[1]?.endsWith("smoke-schema.js");
if (isMain) {
	runSmokeSchema()
		.then((passed) => {
			process.exit(passed ? 0 : 1);
		})
		.catch((err) => {
			process.stderr.write(
				`Smoke check error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
			);
			process.exit(1);
		});
}

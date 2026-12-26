/**
 * migration0358SecurityAndIntl6G.test.ts — Real PG18 regression suite for DDL 0358:
 * 1. `money_check_violations_0348` enforces ENABLE + FORCE RLS with canonical PG18 initPlan policy
 *    (USING permits app.superuser_bypass = 'on'; WITH CHECK strictly rejects cross-tenant writes).
 *    Verified under a temporary NOSUPERUSER NOBYPASSRLS role (no reliance on pre-existing dente_rls_tester),
 *    including empty/invalid non-UUID GUC fail-closed probes (0 rows, zero 22P02).
 * 2. Indexes materialized and valid (`indisvalid = true`):
 *    - `clinical_audit_logs`: `idx_clinical_audit_org_entity_created_desc` on parent + all child partitions
 *    - `bi_analytics_snapshots`: `bi_analytics_snapshots_organization_id_idx`, `bi_analytics_snapshots_snapshot_date_idx`
 *    - `clinical_knowledge_embeddings`: `clinical_knowledge_embeddings_org_idx`, `clinical_knowledge_embeddings_org_category_idx`
 *    - `money_check_violations_0348`: `money_check_violations_0348_org_idx`, `money_check_violations_0348_constraint_idx`
 *    And EXPLAIN confirms `idx_clinical_audit_org_entity_created_desc` is usable on `(organization_id, entity_id, created_at DESC)`.
 * 3. `country_fiscal_codes` accepts global ISO alpha-2 codes (`ES`, `DE`, `AE`, `US`) and rejects
 *    invalid codes (`es`, `123`, `USA`, ``) with PG 23514, while preserving `chk_country_fiscal_codes_uz_ikpu`
 *    and `chk_country_fiscal_codes_tax_deduction`.
 * 4. `organizations` accepts `minor_unit_digits` / `display_fraction_digits` in `{0, 2, 3}` (KWD/BHD/OMR)
 *    and rejects `1`, `4`, `-1` with PG 23514.
 * 5. `patient_implant_installations` has NULL default on both `implant_brand` (still NOT NULL -> 23502 when omitted)
 *    and `connection_type` (nullable -> SQL NULL when omitted).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { pool } from "../../db/client.js";
import {
	moneyCheckViolations0348,
	organizations,
	patientImplantInstallations,
	patients,
	serviceCatalogItems,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "migration0358SecurityAndIntl6G";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const ORG_KW = fixtureUuid(FIXTURE, 3);
const ORG_BH = fixtureUuid(FIXTURE, 4);
const ORG_OM = fixtureUuid(FIXTURE, 5);
const ORG_BAD = fixtureUuid(FIXTURE, 6);
const PATIENT_A = fixtureUuid(FIXTURE, 11);
const SERVICE_A = fixtureUuid(FIXTURE, 21);
const MCV_A = fixtureUuid(FIXTURE, 31);
const MCV_B = fixtureUuid(FIXTURE, 32);
const ROW_A = fixtureUuid(FIXTURE, 41);
const ROW_B = fixtureUuid(FIXTURE, 42);

function readPgErrorCode(err: unknown): string | undefined {
	if (!err || typeof err !== "object") return undefined;
	const direct = Reflect.get(err, "code");
	if (typeof direct === "string") return direct;
	const cause = Reflect.get(err, "cause");
	if (cause && typeof cause === "object") {
		const nested = Reflect.get(cause, "code");
		if (typeof nested === "string") return nested;
	}
	return undefined;
}

function collectIndexNamesFromExplainNode(node: unknown, out: Set<string>): void {
	if (!node || typeof node !== "object") return;
	const indexName = Reflect.get(node, "Index Name");
	if (typeof indexName === "string") {
		out.add(indexName);
	}
	const plans = Reflect.get(node, "Plans");
	if (Array.isArray(plans)) {
		for (const child of plans) {
			collectIndexNamesFromExplainNode(child, out);
		}
	}
}

async function cleanupFixtureData(): Promise<void> {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.superuser_bypass', 'on', true)");
		await client.query(
			"DELETE FROM public.money_check_violations_0348 WHERE organization_id = ANY($1::uuid[])",
			[[ORG_A, ORG_B, ORG_KW, ORG_BH, ORG_OM, ORG_BAD]],
		);
		await client.query(
			"DELETE FROM public.country_fiscal_codes WHERE organization_id = ANY($1::uuid[])",
			[[ORG_A, ORG_B, ORG_KW, ORG_BH, ORG_OM, ORG_BAD]],
		);
		await client.query("COMMIT");
	} catch (err) {
		await client.query("ROLLBACK");
		throw err;
	} finally {
		client.release();
	}
	await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_KW, ORG_BH, ORG_OM, ORG_BAD]);
}

describe("Migration 0358 — FORCE RLS on 0348 Audit Table, Indexes, Global ISO & 3-Digit Currencies (6G)", () => {
	before(async () => {
		await cleanupFixtureData();

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Clinic A 0358",
				countryCode: "RU",
				currencyCode: "RUB",
				defaultLocale: "ru",
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Patient A 0358",
				phone: "+79990358001",
			});
			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_A,
				organizationId: ORG_A,
				code: "SVC-0358-A",
				title: "Consultation 0358",
				priceKopecks: 150_000n,
				basePriceKopecks: 150_000n,
				isActive: true,
			});
			await tx.insert(moneyCheckViolations0348).values({
				id: MCV_A,
				organizationId: ORG_A,
				tableName: "cash_operations",
				constraintName: "chk_cash_operations_balance_after_nonneg",
				rowId: ROW_A,
				columnName: "balance_after_kopecks",
				violatingValue: "-100",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Clinic B 0358",
				countryCode: "ES",
				currencyCode: "EUR",
				defaultLocale: "es-ES",
				regulatoryProfile: "custom",
			});
			await tx.insert(moneyCheckViolations0348).values({
				id: MCV_B,
				organizationId: ORG_B,
				tableName: "cash_operations",
				constraintName: "chk_cash_operations_balance_after_nonneg",
				rowId: ROW_B,
				columnName: "balance_after_kopecks",
				violatingValue: "-200",
			});
		});
	});

	after(async () => {
		await cleanupFixtureData();
	});

	test("1. money_check_violations_0348 enforces ENABLE + FORCE RLS and isolates tenants under NOSUPERUSER NOBYPASSRLS role", async () => {
		const client = await pool.connect();
		try {
			const metaRes = await client.query<{
				relrowsecurity: boolean;
				relforcerowsecurity: boolean;
			}>(
				`SELECT c.relrowsecurity, c.relforcerowsecurity
				   FROM pg_class c
				   JOIN pg_namespace n ON n.oid = c.relnamespace
				  WHERE n.nspname = 'public' AND c.relname = 'money_check_violations_0348'`,
			);
			const tableMeta = metaRes.rows[0];
			assert.ok(tableMeta, "money_check_violations_0348 must exist");
			assert.equal(tableMeta.relrowsecurity, true, "ENABLE RLS must be active");
			assert.equal(tableMeta.relforcerowsecurity, true, "FORCE RLS must be active");

			const polRes = await client.query<{
				policyname: string;
				permissive: string;
				cmd: string;
				qual: string | null;
				with_check: string | null;
			}>(
				`SELECT policyname, permissive, cmd, qual, with_check
				   FROM pg_policies
				  WHERE schemaname = 'public'
				    AND tablename = 'money_check_violations_0348'`,
			);
			const pol = polRes.rows.find(
				(p) => p.policyname === "money_check_violations_0348_tenant_isolation",
			);
			assert.ok(pol, "money_check_violations_0348_tenant_isolation policy must exist");
			assert.equal(pol.permissive, "PERMISSIVE");
			assert.equal(pol.cmd, "ALL");
			assert.ok(
				pol.with_check && !/superuser_bypass|bypass_rls/i.test(pol.with_check),
				`WITH CHECK must be non-null and forbid bypass escape, got: ${pol.with_check}`,
			);

			const tempRole = `dente_rls_probe_0358_${process.pid}`;
			await client.query("BEGIN");
			try {
				await client.query(`CREATE ROLE "${tempRole}" NOLOGIN NOSUPERUSER NOBYPASSRLS`);
				await client.query(`GRANT USAGE ON SCHEMA public TO "${tempRole}"`);
				await client.query(
					`GRANT SELECT, INSERT, UPDATE, DELETE ON public.money_check_violations_0348 TO "${tempRole}"`,
				);
				await client.query(`SET LOCAL ROLE "${tempRole}"`);

				// Unset / empty / non-UUID garbage GUC must fail closed with 0 rows and zero 22P02
				await client.query("SELECT set_config('app.superuser_bypass', 'off', true)");
				await client.query("SELECT set_config('app.current_organization_id', '', true), set_config('app.current_tenant', '', true)");
				const emptyRes = await client.query(
					"SELECT id FROM public.money_check_violations_0348 WHERE id = ANY($1::uuid[])",
					[[MCV_A, MCV_B]],
				);
				assert.equal(emptyRes.rows.length, 0, "Empty tenant GUC must return 0 rows");

				await client.query("SELECT set_config('app.current_tenant', 'not-a-uuid', true)");
				const invalidGucRes = await client.query(
					"SELECT id FROM public.money_check_violations_0348 WHERE id = ANY($1::uuid[])",
					[[MCV_A, MCV_B]],
				);
				assert.equal(invalidGucRes.rows.length, 0, "Invalid non-UUID tenant GUC must fail closed with 0 rows");

				// app.current_tenant isolates ORG_B from ORG_A
				await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_B]);
				const bRows = await client.query<{ id: string }>(
					"SELECT id FROM public.money_check_violations_0348 WHERE id = ANY($1::uuid[])",
					[[MCV_A, MCV_B]],
				);
				assert.deepEqual(
					bRows.rows.map((r) => r.id),
					[MCV_B],
					"ORG_B via app.current_tenant must see only its own violation row",
				);

				// app.current_organization_id also isolates ORG_A from ORG_B
				await client.query("SELECT set_config('app.current_tenant', '', true)");
				await client.query("SELECT set_config('app.current_organization_id', $1, true)", [ORG_A]);
				const aRows = await client.query<{ id: string }>(
					"SELECT id FROM public.money_check_violations_0348 WHERE id = ANY($1::uuid[])",
					[[MCV_A, MCV_B]],
				);
				assert.deepEqual(
					aRows.rows.map((r) => r.id),
					[MCV_A],
					"ORG_A via app.current_organization_id must see only its own violation row",
				);

				// Cross-tenant INSERT must fail with PG 42501 even when app.superuser_bypass = 'on'
				await client.query("SELECT set_config('app.superuser_bypass', 'on', true)");
				await client.query("SAVEPOINT sp_cross_insert");
				await assert.rejects(
					client.query(
						`INSERT INTO public.money_check_violations_0348
						 (id, organization_id, table_name, constraint_name, row_id, column_name, violating_value)
						 VALUES ($1::uuid, $2::uuid, 'cash_operations', 'chk_test', $3::uuid, 'balance_after_kopecks', '-999')`,
						[fixtureUuid(FIXTURE, 99), ORG_B, fixtureUuid(FIXTURE, 100)],
					),
					(err: unknown) => readPgErrorCode(err) === "42501",
					"Cross-tenant INSERT must be blocked by WITH CHECK even with app.superuser_bypass = 'on'",
				);
				await client.query("ROLLBACK TO SAVEPOINT sp_cross_insert");

				// Existing read bypass still allows admin/DR SELECT across both fixtures
				const bypassRows = await client.query<{ id: string }>(
					"SELECT id FROM public.money_check_violations_0348 WHERE id = ANY($1::uuid[]) ORDER BY id",
					[[MCV_A, MCV_B]],
				);
				assert.equal(bypassRows.rows.length, 2, "Read bypass in USING must see both rows for admin/DR");
			} finally {
				await client.query("ROLLBACK");
			}
		} finally {
			client.release();
		}
	});

	test("2. Required indexes exist and are valid on money_check_violations_0348, bi_analytics_snapshots, clinical_knowledge_embeddings, and partitioned clinical_audit_logs", async () => {
		const client = await pool.connect();
		try {
			const expectedIndexes: ReadonlyArray<{ table: string; index: string }> = [
				{ table: "money_check_violations_0348", index: "money_check_violations_0348_org_idx" },
				{ table: "money_check_violations_0348", index: "money_check_violations_0348_constraint_idx" },
				{ table: "bi_analytics_snapshots", index: "bi_analytics_snapshots_organization_id_idx" },
				{ table: "bi_analytics_snapshots", index: "bi_analytics_snapshots_snapshot_date_idx" },
				{ table: "clinical_knowledge_embeddings", index: "clinical_knowledge_embeddings_org_idx" },
				{ table: "clinical_knowledge_embeddings", index: "clinical_knowledge_embeddings_org_category_idx" },
				{ table: "clinical_audit_logs", index: "idx_clinical_audit_org_entity_created_desc" },
			];

			const idxRes = await client.query<{
				tablename: string;
				indexname: string;
				indisvalid: boolean;
			}>(
				`SELECT pi.tablename, pi.indexname, ix.indisvalid
				   FROM pg_indexes pi
				   JOIN pg_class c ON c.relname = pi.indexname
				   JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = pi.schemaname
				   JOIN pg_index ix ON ix.indexrelid = c.oid
				  WHERE pi.schemaname = 'public'
				    AND pi.tablename = ANY($1::text[])`,
				[Array.from(new Set(expectedIndexes.map((e) => e.table)))],
			);
			const validMap = new Map(
				idxRes.rows.map((r) => [`${r.tablename}.${r.indexname}`, r.indisvalid]),
			);
			for (const e of expectedIndexes) {
				assert.equal(
					validMap.get(`${e.table}.${e.index}`),
					true,
					`Expected valid index ${e.table}.${e.index}`,
				);
			}

			// Verify propagation to every child partition of clinical_audit_logs
			const partsRes = await client.query<{ partname: string; has_idx: boolean }>(
				`SELECT c.relname AS partname,
				        EXISTS (
				          SELECT 1
				            FROM pg_indexes pi
				           WHERE pi.schemaname = 'public'
				             AND pi.tablename = c.relname
				             AND pi.indexdef LIKE '%(organization_id, entity_id, created_at DESC)%'
				        ) AS has_idx
				   FROM pg_inherits i
				   JOIN pg_class c ON c.oid = i.inhrelid
				  WHERE i.inhparent = 'public.clinical_audit_logs'::regclass
				  ORDER BY c.relname`,
			);
			assert.ok(partsRes.rows.length > 0, "clinical_audit_logs must have child partitions");
			for (const part of partsRes.rows) {
				assert.equal(
					part.has_idx,
					true,
					`Child partition ${part.partname} must inherit (organization_id, entity_id, created_at DESC) index`,
				);
			}

			// Verify planner selects the new composite index on a populated organization_id + entity_id query
			await client.query("BEGIN");
			try {
				await client.query("SELECT set_config('app.superuser_bypass', 'on', true)");
				const sampleRes = await client.query<{ organization_id: string; entity_id: string }>(
					"SELECT organization_id, entity_id FROM public.clinical_audit_logs WHERE entity_id IS NOT NULL LIMIT 1",
				);
				const targetOrg = sampleRes.rows[0]?.organization_id ?? ORG_A;
				const targetEntity = sampleRes.rows[0]?.entity_id ?? "probe-entity-0358";
				const explainRes = await client.query<{ "QUERY PLAN": unknown }>(
					`EXPLAIN (FORMAT JSON)
					 SELECT id, created_at
					   FROM public.clinical_audit_logs
					  WHERE organization_id = $1::uuid
					    AND entity_id = $2
					  ORDER BY created_at DESC
					  LIMIT 20`,
					[targetOrg, targetEntity],
				);
				const usedIndexes = new Set<string>();
				const topPlan = explainRes.rows[0]?.["QUERY PLAN"];
				if (Array.isArray(topPlan) && topPlan[0] && typeof topPlan[0] === "object") {
					collectIndexNamesFromExplainNode(Reflect.get(topPlan[0], "Plan"), usedIndexes);
				}
				const childIdxRes = await client.query<{ relname: string }>(
					`SELECT c.relname
					   FROM pg_inherits i
					   JOIN pg_class c ON c.oid = i.inhrelid
					  WHERE i.inhparent = 'public.idx_clinical_audit_org_entity_created_desc'::regclass`,
				);
				const childIdxNames = new Set(childIdxRes.rows.map((r) => r.relname));
				const usesEntityComposite = Array.from(usedIndexes).some((name) =>
					childIdxNames.has(name),
				);
				assert.equal(
					usesEntityComposite,
					true,
					`Expected EXPLAIN to use a child index of idx_clinical_audit_org_entity_created_desc, got: ${Array.from(usedIndexes).join(", ")}`,
				);
			} finally {
				await client.query("ROLLBACK");
			}
		} finally {
			client.release();
		}
	});

	test("3. country_fiscal_codes accepts global ISO alpha-2 codes and rejects invalid codes while keeping UZ IKPU check", async () => {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_A]);

			for (const [country, code] of [
				["ES", "ES-86.23.01"],
				["DE", "DE-GOZ-1000"],
				["AE", "AE-DHA-123"],
				["US", "D0120"],
				["UZ", "08601001001000000"],
			] as const) {
				await client.query(
					`INSERT INTO public.country_fiscal_codes
					 (organization_id, service_catalog_item_id, country_code, fiscal_code)
					 VALUES ($1::uuid, $2::uuid, $3, $4)`,
					[ORG_A, SERVICE_A, country, code],
				);
			}

			for (const badCountry of ["es", "123", "USA", "E", ""]) {
				await client.query("SAVEPOINT sp_bad_cfc");
				await assert.rejects(
					client.query(
						`INSERT INTO public.country_fiscal_codes
						 (organization_id, service_catalog_item_id, country_code, fiscal_code)
						 VALUES ($1::uuid, $2::uuid, $3, 'CODE')`,
						[ORG_A, SERVICE_A, badCountry],
					),
					(err: unknown) => readPgErrorCode(err) === "23514",
					`Expected PG 23514 for invalid country_code="${badCountry}"`,
				);
				await client.query("ROLLBACK TO SAVEPOINT sp_bad_cfc");
			}

			// UZ IKPU 17-digit check must still hold
			await client.query("SAVEPOINT sp_bad_ikpu");
			await assert.rejects(
				client.query(
					`INSERT INTO public.country_fiscal_codes
					 (organization_id, service_catalog_item_id, country_code, fiscal_code)
					 VALUES ($1::uuid, $2::uuid, 'UZ', 'SHORT')
					 ON CONFLICT (organization_id, service_catalog_item_id, country_code)
					 DO UPDATE SET fiscal_code = EXCLUDED.fiscal_code`,
					[ORG_A, SERVICE_A],
				),
				(err: unknown) => readPgErrorCode(err) === "23514",
				"UZ IKPU check must remain active after country_code loosening",
			);
			await client.query("ROLLBACK TO SAVEPOINT sp_bad_ikpu");

			await client.query("ROLLBACK");
		} finally {
			client.release();
		}
	});

	test("4. organizations accepts minor_unit_digits & display_fraction_digits = 3 (KWD/BHD/OMR) and rejects 1/4/-1", async () => {
		for (const [orgId, name, country, currency, locale] of [
			[ORG_KW, "Kuwait Dental 0358", "KW", "KWD", "ar-KW"],
			[ORG_BH, "Manama Dental 0358", "BH", "BHD", "ar-BH"],
			[ORG_OM, "Muscat Dental 0358", "OM", "OMR", "ar-OM"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name,
					countryCode: country,
					currencyCode: currency,
					defaultLocale: locale,
					minorUnitDigits: 3,
					displayFractionDigits: 3,
					regulatoryProfile: "custom",
				});
			});
		}

		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_BAD]);
			for (const [minor, display] of [
				[1, 2],
				[4, 2],
				[-1, 2],
				[2, 1],
				[2, 4],
				[2, -1],
			] as const) {
				await client.query("SAVEPOINT sp_bad_digits");
				await assert.rejects(
					client.query(
						`INSERT INTO public.organizations
						 (id, name, country_code, currency_code, minor_unit_digits, display_fraction_digits)
						 VALUES ($1::uuid, 'Bad Digits', 'KW', 'KWD', $2, $3)`,
						[ORG_BAD, minor, display],
					),
					(err: unknown) => readPgErrorCode(err) === "23514",
					`Expected PG 23514 for minor=${minor}, display=${display}`,
				);
				await client.query("ROLLBACK TO SAVEPOINT sp_bad_digits");
			}
			await client.query("ROLLBACK");
		} finally {
			client.release();
		}
	});

	test("5. patient_implant_installations has NULL defaults on implant_brand (NOT NULL) and connection_type (nullable)", async () => {
		const client = await pool.connect();
		try {
			const cols = await client.query<{
				column_name: string;
				is_nullable: string;
				column_default: string | null;
			}>(
				`SELECT column_name, is_nullable, column_default
				   FROM information_schema.columns
				  WHERE table_schema = 'public'
				    AND table_name = 'patient_implant_installations'
				    AND column_name IN ('implant_brand', 'connection_type')`,
			);
			const byName = new Map(cols.rows.map((r) => [r.column_name, r]));
			const brandCol = byName.get("implant_brand");
			const connCol = byName.get("connection_type");
			assert.ok(brandCol);
			assert.ok(connCol);
			assert.equal(brandCol.is_nullable, "NO");
			assert.equal(brandCol.column_default, null);
			assert.equal(connCol.is_nullable, "YES");
			assert.equal(connCol.column_default, null);

			await client.query("BEGIN");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_A]);

			// Omitting implant_brand MUST fail with 23502 NOT NULL violation (no silent 'osstem' default)
			await client.query("SAVEPOINT sp_missing_brand");
			await assert.rejects(
				client.query(
					`INSERT INTO public.patient_implant_installations
					 (organization_id, patient_id, tooth_number_fdi, implant_diameter_mm, implant_length_mm, final_insertion_torque_ncm)
					 VALUES ($1::uuid, $2::uuid, 36, 4.00, 10.00, 35.00)`,
					[ORG_A, PATIENT_A],
				),
				(err: unknown) => readPgErrorCode(err) === "23502",
				"Omitting implant_brand must fail with PG 23502 instead of defaulting to 'osstem'",
			);
			await client.query("ROLLBACK TO SAVEPOINT sp_missing_brand");

			await client.query("ROLLBACK");
		} finally {
			client.release();
		}

		await withFixtureTenant(ORG_A, async (tx) => {
			const [row] = await tx
				.insert(patientImplantInstallations)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_A,
					toothNumberFdi: 46,
					implantBrand: "generic_titanium",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					finalInsertionTorqueNcm: "35.00",
				})
				.returning({
					implantBrand: patientImplantInstallations.implantBrand,
					connectionType: patientImplantInstallations.connectionType,
				});
			assert.equal(row?.implantBrand, "generic_titanium");
			assert.equal(row?.connectionType, null);
		});
	});
});

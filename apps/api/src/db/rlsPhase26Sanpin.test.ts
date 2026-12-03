import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { db, pool } from "./client.js";

const PHASE26_SANPIN_TABLES = [
	"anesthesia_logs",
	"autoclave_daily_tests",
	"bactericidal_equipments",
	"bactericidal_irradiator_logs",
	"bonus_transactions",
	"cash_box_shifts",
	"cash_operations",
	"drug_interactions",
	"egisz_audit_logs",
	"egisz_outbox",
	"electronic_prescription_items",
	"electronic_prescriptions",
	"emergency_biohazard_logs",
	"general_cleaning_logs",
	"implant_catalog_items",
	"implant_isq_measurements",
	"procedure_tech_cards",
	"procedure_tech_card_items",
	"lab_items",
	"lab_order_events",
	"mdlp_items",
	"medical_waste_logs",
	"patient_bonus_balances",
	"patient_drug_allergies",
	"patient_implant_installations",
	"patient_referral_codes",
	"patient_referrals",
	"periodontogram_snapshots",
	"pre_sterilization_cleaning_logs",
	"referral_campaigns",
	"temperature_humidity_equipments",
	"temperature_humidity_logs",
	"appointment_action_codes",
	"communication_campaigns",
	"patient_duplicate_decisions",
] as const;

describe("RLS Phase 26 & SanPiN 35 Secondary Tables Tenant Isolation", () => {
	let isDbReady = false;

	before(async () => {
		try {
			await db.execute(sql`SELECT 1`);
			isDbReady = true;
			await db.execute(sql`
				DO $$ BEGIN
					IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
						CREATE ROLE dente_rls_tester NOSUPERUSER NOBYPASSRLS;
					END IF;
				END $$;
				GRANT ALL ON ALL TABLES IN SCHEMA public TO dente_rls_tester;
				GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO dente_rls_tester;
				GRANT USAGE ON SCHEMA public TO dente_rls_tester;
			`);
		} catch {
			isDbReady = false;
		}
	});

	after(async () => {
		if (isDbReady) {
			await db.execute(sql`
				DO $$ BEGIN
					IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
						REVOKE ALL ON ALL TABLES IN SCHEMA public FROM dente_rls_tester;
						REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM dente_rls_tester;
						REVOKE USAGE ON SCHEMA public FROM dente_rls_tester;
						DROP ROLE dente_rls_tester;
					END IF;
				END $$;
			`);
		}
	});

	test("all 35 secondary tables have ROW LEVEL SECURITY and FORCE ROW LEVEL SECURITY enabled", async (ctx) => {
		if (!isDbReady) return ctx.skip("database unavailable");

		const result = await db.execute<{
			relname: string;
			relrowsecurity: boolean;
			relforcerowsecurity: boolean;
		}>(sql`
			SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE n.nspname = 'public'
			  AND c.relname IN (${sql.raw(PHASE26_SANPIN_TABLES.map((t) => `'${t}'`).join(", "))})
		`);

		const rows = (result.rows ?? []) as Array<{
			relname: string;
			relrowsecurity: boolean;
			relforcerowsecurity: boolean;
		}>;
		const coveredMap = new Map(rows.map((r) => [r.relname, r]));

		assert.equal(
			rows.length,
			35,
			`Expected all 35 tables in public schema, found ${rows.length}`,
		);

		for (const tableName of PHASE26_SANPIN_TABLES) {
			const info = coveredMap.get(tableName);
			assert.ok(info, `Table "${tableName}" must exist in pg_class`);
			assert.equal(
				info.relrowsecurity,
				true,
				`Table "${tableName}" must have relrowsecurity = true`,
			);
			assert.equal(
				info.relforcerowsecurity,
				true,
				`Table "${tableName}" must have relforcerowsecurity = true (FORCE RLS)`,
			);
		}
	});

	test("all 35 secondary tables have a valid tenant_isolation policy", async (ctx) => {
		if (!isDbReady) return ctx.skip("database unavailable");

		const result = await db.execute<{
			tablename: string;
			policyname: string;
			permissive: string;
			roles: string[];
			cmd: string;
			qual: string | null;
			with_check: string | null;
		}>(sql`
			SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
			FROM pg_policies
			WHERE schemaname = 'public'
			  AND tablename IN (${sql.raw(PHASE26_SANPIN_TABLES.map((t) => `'${t}'`).join(", "))})
			  AND policyname = 'tenant_isolation'
		`);

		const rows = (result.rows ?? []) as Array<{
			tablename: string;
			policyname: string;
			permissive: string;
			roles: string[];
			cmd: string;
			qual: string | null;
			with_check: string | null;
		}>;
		assert.equal(
			rows.length,
			35,
			`Expected 35 tenant_isolation policies, found ${rows.length}`,
		);

		const policyMap = new Map(rows.map((r) => [r.tablename, r]));
		for (const tableName of PHASE26_SANPIN_TABLES) {
			const policy = policyMap.get(tableName);
			assert.ok(
				policy,
				`Table "${tableName}" must have tenant_isolation policy`,
			);
			assert.equal(policy.permissive, "PERMISSIVE");
			assert.equal(policy.cmd, "ALL");
			assert.ok(
				policy.with_check,
				`Policy on "${tableName}" must define WITH CHECK expression`,
			);
		}
	});

	test("fail-closed logic: empty or absent organization context returns 0 rows and avoids 22P02 syntax errors", async (ctx) => {
		if (!isDbReady) return ctx.skip("database unavailable");

		// Test on a fresh client checkout as non-superuser role outside withTenantCtx / withSuperuserBypass
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SET LOCAL ROLE dente_rls_tester");
			await client.query("SELECT set_config('app.superuser_bypass', 'off', true)");

			// 1. Completely unset setting
			await client.query("RESET app.current_organization_id");
			await client.query("RESET app.current_tenant");
			const res1 = await client.query('SELECT * FROM "anesthesia_logs" LIMIT 1');
			assert.equal(res1.rows.length, 0);

			// 2. Empty string setting (post-reset GUC)
			await client.query(
				"SELECT set_config('app.current_organization_id', '', true), set_config('app.current_tenant', '', true)",
			);
			const res2 = await client.query('SELECT * FROM "anesthesia_logs" LIMIT 1');
			assert.equal(res2.rows.length, 0);

			const res3 = await client.query('SELECT * FROM "drug_interactions" LIMIT 1');
			assert.equal(res3.rows.length, 0);

			const res4 = await client.query('SELECT * FROM "bonus_transactions" LIMIT 1');
			assert.equal(res4.rows.length, 0);

			await client.query("ROLLBACK");
		} catch (e) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackErr) {
				console.warn("Rollback after failure in fail-closed test:", rollbackErr);
			}
			throw e;
		} finally {
			client.release();
		}
	});

	test("tenant isolation: app.current_organization_id and app.current_tenant isolate data strictly between tenants", async (ctx) => {
		if (!isDbReady) return ctx.skip("database unavailable");

		const orgA = "11111111-1111-4111-8111-111111111111";
		const orgB = "22222222-2222-4222-8222-222222222222";

		const client = await pool.connect();
		try {
			await client.query("BEGIN");

			// Ensure test orgs exist in organizations table for FK
			await client.query("SELECT set_config('app.superuser_bypass', 'on', true)");
			await client.query(
				`INSERT INTO "organizations" ("id", "name", "created_at", "updated_at")
				 VALUES ($1, 'Org A', now(), now()), ($2, 'Org B', now(), now())
				 ON CONFLICT ("id") DO NOTHING`,
				[orgA, orgB],
			);

			// 1. Insert row under orgA using app.current_organization_id as non-superuser
			await client.query("SET LOCAL ROLE dente_rls_tester");
			await client.query("SELECT set_config('app.superuser_bypass', 'off', true)");
			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgA]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgA]);

			await client.query(
				`INSERT INTO "drug_interactions" ("id", "organization_id", "drug_a_inn_latin", "drug_b_inn_latin", "severity", "interaction_type", "clinical_effect_ru", "mechanism_description", "management_recommendation", "evidence_level", "is_active")
				 VALUES (gen_random_uuid(), $1, 'TestDrugA', 'TestDrugB', 'warning', 'pharmacokinetic', 'Тестовый эффект', 'Тестовый механизм', 'Тестовая рекомендация', 'established', true)`,
				[orgA],
			);

			// 2. Query under orgA: sees the row
			const checkOrgA = await client.query(
				'SELECT * FROM "drug_interactions" WHERE "drug_a_inn_latin" = \'TestDrugA\'',
			);
			assert.equal(checkOrgA.rows.length, 1);
			assert.equal(checkOrgA.rows[0].organization_id, orgA);

			// 3. Switch to orgB: row for orgA is invisible
			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgB]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgB]);

			const checkOrgB = await client.query(
				'SELECT * FROM "drug_interactions" WHERE "drug_a_inn_latin" = \'TestDrugA\'',
			);
			assert.equal(checkOrgB.rows.length, 0, "Tenant B must not see Tenant A drug interaction item");

			// 4. Verify backward-compatible app.current_tenant also sees orgA data
			await client.query("SELECT set_config('app.current_organization_id', '', true)");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgA]);
			const checkTenantA = await client.query(
				'SELECT * FROM "drug_interactions" WHERE "drug_a_inn_latin" = \'TestDrugA\'',
			);
			assert.equal(checkTenantA.rows.length, 1);

			// 6. Test canonical cash_box_shifts + procedure_tech_card_items (FK subquery isolation via procedure_tech_cards)
			const techCardId = "33333333-3333-4333-8333-333333333333";
			const itemId = "66666666-6666-4666-8666-666666666666";
			const orgC = "44444444-4444-4444-8444-444444444444";
			await client.query("RESET ROLE");
			await client.query("SELECT set_config('app.superuser_bypass', 'on', true)");
			await client.query(
				`INSERT INTO "organizations" ("id", "name", "created_at", "updated_at")
				 VALUES ($1, 'Org C', now(), now())
				 ON CONFLICT ("id") DO NOTHING`,
				[orgC],
			);
			await client.query(
				`INSERT INTO "inventory_items" ("id", "organization_id", "name", "category", "unit", "current_qty", "min_qty")
				 VALUES ($1, $2, 'Бор алмазный', 'material', 'шт', 50, 5)
				 ON CONFLICT ("id") DO NOTHING`,
				[itemId, orgA],
			);
			await client.query("SET LOCAL ROLE dente_rls_tester");
			await client.query("SELECT set_config('app.superuser_bypass', 'off', true)");
			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgA]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgA]);

			await client.query(
				`INSERT INTO "procedure_tech_cards" ("id", "organization_id", "title", "created_at", "updated_at")
				 VALUES ($1, $2, 'Техкарта RLS тест', now(), now())`,
				[techCardId, orgA],
			);
			await client.query(
				`INSERT INTO "procedure_tech_card_items" ("id", "tech_card_id", "inventory_item_id", "quantity", "created_at")
				 VALUES (gen_random_uuid(), $1, $2, 2, now())`,
				[techCardId, itemId],
			);

			const orgACards = await client.query('SELECT * FROM "procedure_tech_cards" WHERE "id" = $1', [techCardId]);
			assert.equal(orgACards.rows.length, 1);
			const orgACardItems = await client.query('SELECT * FROM "procedure_tech_card_items" WHERE "tech_card_id" = $1', [techCardId]);
			assert.equal(orgACardItems.rows.length, 1);

			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgB]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgB]);
			const orgBCards = await client.query('SELECT * FROM "procedure_tech_cards" WHERE "id" = $1', [techCardId]);
			assert.equal(orgBCards.rows.length, 0);
			const orgBCardItems = await client.query('SELECT * FROM "procedure_tech_card_items" WHERE "tech_card_id" = $1', [techCardId]);
			assert.equal(orgBCardItems.rows.length, 0);

			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgC]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgC]);
			const orgCCardItems = await client.query('SELECT * FROM "procedure_tech_card_items" WHERE "tech_card_id" = $1', [techCardId]);
			assert.equal(orgCCardItems.rows.length, 0);

			// 7. Test cash_box_shifts isolation
			const cashBoxId = "55555555-5555-4555-8555-555555555551";
			const shiftId = "55555555-5555-4555-8555-555555555555";
			const userId = "88888888-8888-4888-8888-888888888888";
			await client.query("RESET ROLE");
			await client.query("SELECT set_config('app.superuser_bypass', 'on', true)");
			await client.query(
				`INSERT INTO "users" ("id", "organization_id", "email", "password_hash", "full_name", "role", "created_at")
				 VALUES ($1, $2, 'testcashier@example.com', 'hash', 'Тест Кассир', 'admin', now())
				 ON CONFLICT ("id") DO NOTHING`,
				[userId, orgA],
			);
			await client.query("SET LOCAL ROLE dente_rls_tester");
			await client.query("SELECT set_config('app.superuser_bypass', 'off', true)");
			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgA]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgA]);
			await client.query(
				`INSERT INTO "cash_boxes" ("id", "organization_id", "name", "type", "created_at")
				 VALUES ($1, $2, 'Касса RLS', 'main', now())`,
				[cashBoxId, orgA],
			);
			await client.query(
				`INSERT INTO "cash_box_shifts" ("id", "organization_id", "cash_box_id", "opened_by_user_id", "status", "start_balance_kopecks", "opened_at")
				 VALUES ($1, $2, $3, $4, 'open', 0, now())`,
				[shiftId, orgA, cashBoxId, userId],
			);

			const orgAShifts = await client.query('SELECT * FROM "cash_box_shifts" WHERE "id" = $1', [shiftId]);
			assert.equal(orgAShifts.rows.length, 1);

			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgB]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgB]);
			const orgBShifts = await client.query('SELECT * FROM "cash_box_shifts" WHERE "id" = $1', [shiftId]);
			assert.equal(orgBShifts.rows.length, 0);

			await client.query("ROLLBACK");
		} catch (e) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackErr) {
				console.warn("Rollback after failure in tenant isolation test:", rollbackErr);
			}
			throw e;
		} finally {
			client.release();
		}
	});

	test("WITH CHECK policy strictly rejects unauthorized cross-tenant writes with error 42501", async (ctx) => {
		if (!isDbReady) return ctx.skip("database unavailable");

		const orgA = "11111111-1111-4111-8111-111111111111";
		const orgB = "22222222-2222-4222-8222-222222222222";

		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SET LOCAL ROLE dente_rls_tester");
			await client.query("SELECT set_config('app.superuser_bypass', 'off', true)");
			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [orgA]);
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [orgA]);

			// 1. Direct organization_id table: Attempt to insert row for orgB while in orgA context
			await client.query("SAVEPOINT sp1");
			await assert.rejects(
				client.query(
					`INSERT INTO "anesthesia_logs" ("id", "organization_id", "patient_id", "technique", "drug", "total_dose_mg", "max_allowed_dose_mg")
					 VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'infiltration', 'articaine', 68.0, 500.0)`,
					[orgB],
				),
				(err: unknown) => {
					assert.equal((err as { code?: string })?.code, "42501");
					return true;
				},
			);
			await client.query("ROLLBACK TO sp1");

			// 2. Direct cash_box_shifts table: Attempt to insert shift for orgB while in orgA context
			await client.query("SAVEPOINT sp2");
			await assert.rejects(
				client.query(
					`INSERT INTO "cash_box_shifts" ("id", "organization_id", "cash_box_id", "opened_by_user_id", "status", "start_balance_kopecks", "opened_at")
					 VALUES (gen_random_uuid(), $1, gen_random_uuid(), gen_random_uuid(), 'open', 0, now())`,
					[orgB],
				),
				(err: unknown) => {
					assert.equal((err as { code?: string })?.code, "42501");
					return true;
				},
			);
			await client.query("ROLLBACK TO sp2");

			// 3. Subquery table: Attempt to insert procedure_tech_card_items referencing a non-existent or foreign tech card
			await client.query("SAVEPOINT sp3");
			await assert.rejects(
				client.query(
					`INSERT INTO "procedure_tech_card_items" ("id", "tech_card_id", "inventory_item_id", "quantity", "created_at")
					 VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 1, now())`,
				),
				(err: unknown) => {
					assert.equal((err as { code?: string })?.code, "42501");
					return true;
				},
			);
			await client.query("ROLLBACK TO sp3");

			await client.query("ROLLBACK");
		} catch (e) {
			try {
				await client.query("ROLLBACK");
			} catch (rollbackErr) {
				console.warn("Rollback after failure in WITH CHECK test:", rollbackErr);
			}
			throw e;
		} finally {
			client.release();
		}
	});
});

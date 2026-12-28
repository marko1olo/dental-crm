import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { eq, sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { recordPatientViewInDb } from "../../../db/recentPatientHistoryQuery.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { organizations, patients, recentPatientHistory } from "../../../db/schema.js";
import { fixtureUuid } from "../../../tests/support/fixtureOrganizations.js";
import { cleanDemoShowcaseTables, type DemoCleanupTx } from "../deepSeeder/coreModules/demoStaffAndChairsSeeder.js";

describe("demoStaffAndChairsSeeder SQL Parameterization & Allowlist Safety", () => {
	it("executes parameterized table lookup, locks patients FOR UPDATE before deleting recent_patient_history, and deletes only allowlisted tables", async () => {
		const dialect = new PgDialect();
		const executedQueries: Array<{ sql: string; params: unknown[] }> = [];
		const deleteLog: string[] = [];

		const fakeTx: DemoCleanupTx = {
			async execute(query: SQL) {
				const compiled = dialect.sqlToQuery(query);
				executedQueries.push(compiled);
				if (compiled.sql.includes("information_schema.columns")) {
					return {
						rows: [
							{ table_name: "patients" }, // not in tablesToClean allowlist (handled later via drizzle delete)
							{ table_name: "patients; DROP TABLE users; --" }, // hostile row
							{ table_name: "payment_fake_sql" },
							{ table_name: "payments" },
							{ table_name: "invoices" },
							{ table_name: "treatment_plan_items_new" },
							{ table_name: "treatment_items" },
						],
					};
				}
				return { rows: [] };
			},
			delete(table) {
				const tblSym = Reflect.get(table, Symbol.for("drizzle:Name"));
				return {
					where: async () => {
						deleteLog.push(String(tblSym));
						return [];
					},
				};
			},
		};

		await cleanDemoShowcaseTables(fakeTx);

		assert.ok(executedQueries.length >= 4);
		const discoveryQuery = executedQueries[0];
		assert.ok(discoveryQuery, "Expected discovery query to run");
		assert.ok(discoveryQuery.sql.includes("information_schema.columns"));
		assert.ok(discoveryQuery.params.length > 20, "tablesToClean must be bound as SQL parameters");
		assert.ok(discoveryQuery.params.includes("payments"));
		assert.equal(
			discoveryQuery.params.includes("recent_patient_history"),
			false,
			"recent_patient_history must be deleted right after locking patients FOR UPDATE, not at top of cleanup",
		);

		const lockQuery = executedQueries[executedQueries.length - 1];
		assert.ok(lockQuery, "Expected FOR UPDATE lock query on patients");
		assert.match(
			lockQuery.sql,
			/^SELECT id FROM patients WHERE organization_id = \$1::uuid ORDER BY id ASC FOR UPDATE$/,
		);
		assert.equal(lockQuery.params.length, 1);

		const deleteQueries = executedQueries.filter((q) => /^DELETE FROM /.test(q.sql));
		assert.equal(deleteQueries.length, 4, "Only allowlisted tables from validTableNames may be deleted");
		assert.equal(
			executedQueries.some((q) => q.sql.includes("DROP TABLE") || q.sql.includes("payment_fake_sql")),
			false,
		);
		for (const q of deleteQueries) {
			assert.match(q.sql, /^DELETE FROM "(payments|invoices|treatment_items|treatment_plan_items_new)" WHERE organization_id = \$1::uuid$/);
			assert.equal(q.params.length, 1);
		}
		const treatmentItemsDelIdx = deleteQueries.findIndex((q) => q.sql.includes('"treatment_items"'));
		const planItemsDelIdx = deleteQueries.findIndex((q) => q.sql.includes('"treatment_plan_items_new"'));
		assert.ok(
			treatmentItemsDelIdx !== -1 && planItemsDelIdx !== -1 && treatmentItemsDelIdx < planItemsDelIdx,
			"child treatment_items must be deleted before parent treatment_plan_items_new",
		);
		assert.equal(
			executedQueries.some((q) => q.sql.includes("allow_fixture_cash_ops_purge', 'on'")),
			true,
		);
		assert.equal(
			executedQueries.some((q) => q.sql.includes("allow_fixture_cash_ops_purge', 'off'")),
			true,
		);

		const histIdx = deleteLog.indexOf("recent_patient_history");
		const patIdx = deleteLog.indexOf("patients");
		assert.ok(histIdx !== -1 && patIdx !== -1 && histIdx + 1 === patIdx, "recent_patient_history delete must immediately precede patients delete");
	});

	it("serializes concurrent recordPatientViewInDb (FOR KEY SHARE) with locked patient cleanup without 23503 FK errors", async () => {
		const orgId = fixtureUuid("recentHistoryConcurrencyW5", 1);
		const userId = fixtureUuid("recentHistoryConcurrencyW5", 2);
		const patientId = fixtureUuid("recentHistoryConcurrencyW5", 3);

		try {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.delete(recentPatientHistory).where(eq(recentPatientHistory.organizationId, orgId));
				await tx.delete(patients).where(eq(patients.organizationId, orgId));
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Тест конкурентности истории W5",
						loginId: `rph-w5-${orgId.slice(0, 8)}@dente.local`,
						email: `rph-w5-${orgId.slice(0, 8)}@dente.local`,
						passwordHash: "synthetic-hash-for-test-only",
					})
					.onConflictDoNothing();
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Тестовый Пациент Истории",
				});
			});

			// Run concurrent view writes alongside locked delete (mirrors cleanDemoShowcaseTables lock order).
			const outcomes = await Promise.allSettled([
				recordPatientViewInDb(orgId, userId, patientId),
				recordPatientViewInDb(orgId, userId, patientId),
				withTenantWriteCtx(orgId, async (tx) => {
					await tx.execute(
						sql`SELECT id FROM patients WHERE organization_id = ${orgId}::uuid ORDER BY id ASC FOR UPDATE`,
					);
					await tx.delete(recentPatientHistory).where(eq(recentPatientHistory.organizationId, orgId));
					await tx.delete(patients).where(eq(patients.organizationId, orgId));
					return "cleaned";
				}),
			]);

			for (const outcome of outcomes) {
				assert.equal(
					outcome.status,
					"fulfilled",
					`Expected zero 23503 FK / deadlock errors, got: ${outcome.status === "rejected" ? String(outcome.reason) : ""}`,
				);
			}

			// Post-condition: patients row is deleted and zero orphan history rows remain.
			await withTenantWriteCtx(orgId, async (tx) => {
				const remainingPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, orgId));
				const remainingHistory = await tx
					.select({ id: recentPatientHistory.id })
					.from(recentPatientHistory)
					.where(eq(recentPatientHistory.organizationId, orgId));
				assert.equal(remainingPatients.length, 0);
				assert.equal(remainingHistory.length, 0);
			});
		} finally {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.execute(sql`SELECT id FROM patients WHERE organization_id = ${orgId}::uuid ORDER BY id ASC FOR UPDATE`);
				await tx.delete(recentPatientHistory).where(eq(recentPatientHistory.organizationId, orgId));
				await tx.delete(patients).where(eq(patients.organizationId, orgId));
				await tx.delete(organizations).where(eq(organizations.id, orgId));
			});
		}
	});
});

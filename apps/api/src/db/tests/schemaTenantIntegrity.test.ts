import assert from "node:assert/strict";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { getTableColumns } from "drizzle-orm";
import pg from "pg";
import { CANONICAL_BASELINE_FILE, readMigrationFiles } from "../migrate.js";
import * as schema from "../schema.js";

const DRIZZLE_ARCHIVE_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../../drizzle/_archive",
);

const LIVE_INDEXES_FROM_0208 = [
	"chairs_org_active_idx",
	"idx_appointments_org_status",
	"idx_appointments_org_patient_starts_at",
	"idx_visits_org_patient",
	"idx_visits_org_created_at",
	"idx_visits_org_status",
	"idx_treatment_items_org_patient",
	"idx_treatment_items_org_status",
	"idx_payments_org_patient_created",
	"idx_payments_org_status",
	"cash_operations_org_created_at_idx",
	"cash_operations_org_box_created_at_idx",
	"users_org_role_active_idx",
	"idx_patients_org_status",
] as const;

const SUPERSEDED_0208_INDEXES = [
	"idx_appointments_org_patient",
	"idx_payments_org_patient",
] as const;

const EXPECTED_0208_FK_CASCADES: ReadonlyArray<{ conname: string; onDelete: "n" | "r" }> = [
	{ conname: "appointments_chair_id_chairs_id_fk", onDelete: "n" },
	{ conname: "appointments_assistant_user_id_users_id_fk", onDelete: "n" },
	{ conname: "appointments_doctor_user_id_users_id_fk", onDelete: "n" },
	{ conname: "appointments_patient_id_patients_id_fk", onDelete: "n" },
	{ conname: "visits_appointment_id_appointments_id_fk", onDelete: "n" },
	{ conname: "treatment_items_visit_id_visits_id_fk", onDelete: "n" },
	{ conname: "treatment_items_service_id_service_catalog_items_id_fk", onDelete: "r" },
	{ conname: "payments_visit_id_visits_id_fk", onDelete: "n" },
];

describe("Drizzle Schema & Multi-Tenant Architecture Integrity (4-Tier Scale)", () => {
	test("Tier 1 (Solo Doctor): appointments, chairs, and visits support optional/null bindings without crashing", () => {
		// Verify appointments columns and foreign keys allow nullables where required for solo doctor
		const apptCols = getTableColumns(schema.appointments);
		assert.ok(apptCols.id, "appointments.id must exist");
		assert.ok(apptCols.organizationId, "appointments.organizationId must exist");
		assert.ok(apptCols.chairId, "appointments.chairId must exist");
		assert.ok(apptCols.doctorUserId, "appointments.doctorUserId must exist");
		assert.ok(apptCols.patientId, "appointments.patientId must exist");

		// Chair should allow null patient/assistant in solo practice
		assert.strictEqual(apptCols.assistantUserId.notNull, false, "assistantUserId must be optional for solo doctor");
		assert.strictEqual(apptCols.chairId.notNull, false, "chairId must be nullable to support soft unbinding");
	});

	test("Tier 2 (Small Clinic): multi-chair, multi-doctor scheduling and cash operations", () => {
		const chairCols = getTableColumns(schema.chairs);
		assert.strictEqual(chairCols.clinicId.notNull, true, "chairs.clinicId must be NOT NULL");
		assert.strictEqual(chairCols.isActive.notNull, true, "chairs.isActive must be NOT NULL");
		assert.strictEqual(chairCols.name.notNull, true, "chairs.name must be NOT NULL");

		const cashOpCols = getTableColumns(schema.cashOperations);
		assert.strictEqual(cashOpCols.cashBoxId.notNull, true, "cashOperations.cashBoxId must be NOT NULL");
		assert.strictEqual(cashOpCols.amountKopecks.notNull, true, "cashOperations.amountKopecks must be NOT NULL");
		assert.strictEqual(cashOpCols.balanceBeforeKopecks.notNull, true, "cashOperations.balanceBeforeKopecks must be NOT NULL");
		assert.strictEqual(cashOpCols.balanceAfterKopecks.notNull, true, "cashOperations.balanceAfterKopecks must be NOT NULL");
		assert.strictEqual("amountRub" in cashOpCols, false, "legacy float amountRub column must be absent");
	});

	test("Tier 3 (Network / Multi-Branch): strict organizationId scoping across all clinical and financial entities", () => {
		const tenantTables = [
			schema.appointments,
			schema.visits,
			schema.treatmentItems,
			schema.payments,
			schema.patients,
			schema.chairs,
			schema.cashBoxes,
			schema.cashOperations,
			schema.warehouses,
			schema.stockBatches,
		];

		for (const table of tenantTables) {
			const cols = getTableColumns(table);
			assert.ok(
				cols.organizationId,
				`Table must have organizationId for strict multi-tenant RLS isolation`,
			);
			assert.strictEqual(
				cols.organizationId.notNull,
				true,
				`organizationId must be NOT NULL on multi-tenant table`,
			);
		}
	});

	test("Tier 4 (Master SaaS Server): global schema export, canonical baseline, archived 0208, and live PG18 indexes/cascades", async () => {
		// Verify schema index exports all tables
		assert.ok(schema.organizations, "organizations must be exported");
		assert.ok(schema.clinics, "clinics must be exported");
		assert.ok(schema.users, "users must be exported");
		assert.ok(schema.appointments, "appointments must be exported");
		assert.ok(schema.visits, "visits must be exported");
		assert.ok(schema.treatmentItems, "treatmentItems must be exported");
		assert.ok(schema.payments, "payments must be exported");
		assert.ok(schema.cashBoxes, "cashBoxes must be exported");
		assert.ok(schema.cashOperations, "cashOperations must be exported");

		// Verify top-level baseline replaces archived 0208 in the active migration engine
		const migrations = readMigrationFiles();
		const baseline = migrations.find((m) => m.name === CANONICAL_BASELINE_FILE);
		assert.ok(baseline, `Baseline ${CANONICAL_BASELINE_FILE} must be loaded by migration engine`);
		assert.ok(
			baseline.sql.includes("idx_appointments_org_status"),
			"Baseline must include idx_appointments_org_status",
		);
		assert.ok(
			baseline.sql.includes("idx_visits_org_patient"),
			"Baseline must include idx_visits_org_patient",
		);
		assert.ok(
			baseline.sql.includes("cash_operations_org_created_at_idx"),
			"Baseline must include cash_operations_org_created_at_idx",
		);
		assert.ok(
			baseline.sql.includes("idx_appointments_org_patient_starts_at"),
			"Baseline must include covering replacement idx_appointments_org_patient_starts_at",
		);
		assert.ok(
			baseline.sql.includes("idx_payments_org_patient_created"),
			"Baseline must include covering replacement idx_payments_org_patient_created",
		);

		// Verify historical 0208 stays intact in drizzle/_archive for ledger catch-up/audit
		const archivedMigrations = readMigrationFiles(DRIZZLE_ARCHIVE_DIR);
		const migration0208 = archivedMigrations.find((m) => m.name.startsWith("0208"));
		assert.ok(migration0208, "Historical migration 0208 must remain readable in drizzle/_archive");
		assert.ok(
			migration0208.sql.includes("idx_appointments_org_status"),
			"Archived 0208 must define idx_appointments_org_status",
		);
		assert.ok(
			migration0208.sql.includes("idx_visits_org_patient"),
			"Archived 0208 must define idx_visits_org_patient",
		);
		assert.ok(
			migration0208.sql.includes("cash_operations_org_created_at_idx"),
			"Archived 0208 must define cash_operations_org_created_at_idx",
		);

		// Verify live PostgreSQL 18 actually carries the hardened indexes and FK delete actions
		const connectionString = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
		assert.ok(connectionString, "DATABASE_URL must be configured to verify live PG18 indexes and FK cascades");

		const pool = new pg.Pool({ connectionString, max: 1 });
		try {
			const idxNamesToCheck = [...LIVE_INDEXES_FROM_0208, ...SUPERSEDED_0208_INDEXES];
			const liveIdxRes = await pool.query<{ indexname: string }>(
				`SELECT indexname
				 FROM pg_indexes
				 WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
				[idxNamesToCheck],
			);
			const liveIdxSet = new Set(liveIdxRes.rows.map((row) => row.indexname));
			for (const expectedIdx of LIVE_INDEXES_FROM_0208) {
				assert.ok(
					liveIdxSet.has(expectedIdx),
					`Live PG18 public schema must contain hardened index ${expectedIdx}`,
				);
			}
			for (const droppedIdx of SUPERSEDED_0208_INDEXES) {
				assert.strictEqual(
					liveIdxSet.has(droppedIdx),
					false,
					`Superseded narrow index ${droppedIdx} must stay dropped (replaced by covering compound index in 0302/0314)`,
				);
			}

			const fkNames = EXPECTED_0208_FK_CASCADES.map((item) => item.conname);
			const liveFkRes = await pool.query<{ conname: string; confdeltype: string }>(
				`SELECT conname, confdeltype::text AS confdeltype
				 FROM pg_constraint
				 WHERE contype = 'f'
				   AND connamespace = 'public'::regnamespace
				   AND conname = ANY($1::text[])`,
				[fkNames],
			);
			const fkMap = new Map(liveFkRes.rows.map((row) => [row.conname, row.confdeltype]));
			for (const expectedFk of EXPECTED_0208_FK_CASCADES) {
				assert.strictEqual(
					fkMap.get(expectedFk.conname),
					expectedFk.onDelete,
					`FK ${expectedFk.conname} must have confdeltype='${expectedFk.onDelete}' on live PG18`,
				);
			}
		} finally {
			await pool.end();
		}
	});
});

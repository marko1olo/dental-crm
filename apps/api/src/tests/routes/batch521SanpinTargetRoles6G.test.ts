import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import {
	handleGetClinicOpsSnapshot,
} from "../../ai/dentalTools/databaseModules/patientBillingAndClinicOpsTools.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patients,
	proactiveClinicalAlerts,
	visits,
} from "../../db/schema.js";
import {
	handleWarehouseManualReconciliationJob,
	resolveWarehouseReconciliationTargetRoles,
	WAREHOUSE_MANUAL_RECONCILIATION_TASK,
	WAREHOUSE_QUEUE_NAME,
	WAREHOUSE_RECONCILIATION_MULTI_CHAIR_ROLES,
	WAREHOUSE_RECONCILIATION_SOLO_ROLES,
} from "../../services/tasks/warehouseReconciliationHandler.js";
import type { TaskHandlerContext } from "../../services/tasks/TaskQueueService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const MULTI_ORG_ID = fixtureUuid("batch521SanpinTargetRoles6G", 1);
const MULTI_PATIENT_ID = fixtureUuid("batch521SanpinTargetRoles6G", 2);
const MULTI_VISIT_ID = fixtureUuid("batch521SanpinTargetRoles6G", 3);
const MULTI_ITEM_ID = fixtureUuid("batch521SanpinTargetRoles6G", 4);

const SOLO_ORG_ID = fixtureUuid("batch521SanpinTargetRoles6G", 11);
const SOLO_PATIENT_ID = fixtureUuid("batch521SanpinTargetRoles6G", 12);
const SOLO_VISIT_ID = fixtureUuid("batch521SanpinTargetRoles6G", 13);
const SOLO_ITEM_ID = fixtureUuid("batch521SanpinTargetRoles6G", 14);

function buildToolContext(
	organizationId: string,
	role: string,
	clinicMode: "solo_doctor" | "small_clinic",
): DentalToolContext {
	return {
		organizationId,
		userId: fixtureUuid("batch521SanpinTargetRoles6G", 99),
		userRole: role,
		clinicMode,
		runtimeMode: "web_browser",
		allowStaffMutations: false,
	};
}

function buildFinalAttemptCtx(
	organizationId: string,
	visitId: string,
): TaskHandlerContext {
	const now = new Date();
	return {
		job: {
			id: generateUuidV7(),
			organizationId,
			queueName: WAREHOUSE_QUEUE_NAME,
			taskName: WAREHOUSE_MANUAL_RECONCILIATION_TASK,
			payload: {
				visitId,
				invoiceId: generateUuidV7(),
				reason: "full_refund_storno_failed",
				errorMessage: "simulated exhaustion",
			},
			status: "running",
			priority: 0,
			retryCount: 3,
			maxRetries: 3,
			nextRunAt: now,
			lockedAt: now,
			lockedBy: "batch521-test-worker",
			lastError: null,
			idempotencyKey: `b521_reconcile:${organizationId}:${visitId}:${generateUuidV7()}`,
			createdAt: now,
			updatedAt: now,
		},
		workerId: "batch521-test-worker",
	};
}

async function seedOrgWithPriorStorno(params: {
	orgId: string;
	clinicMode: "solo_doctor" | "small_clinic";
	patientId: string;
	visitId: string;
	itemId: string;
	label: string;
}): Promise<void> {
	await withTenantWriteCtx(params.orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({
				id: params.orgId,
				name: `Тест Batch521 ${params.label}`,
				loginId: `b521-${params.orgId.slice(0, 8)}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
				clinicMode: params.clinicMode,
			})
			.onConflictDoNothing();
		await tx
			.insert(clinics)
			.values({
				organizationId: params.orgId,
				name: `Клиника ${params.label}`,
				timezone: "Europe/Moscow",
			})
			.onConflictDoNothing();
		await tx
			.insert(patients)
			.values({
				id: params.patientId,
				organizationId: params.orgId,
				fullName: `Пациент ${params.label}`,
			})
			.onConflictDoNothing();
		await tx
			.insert(visits)
			.values({
				id: params.visitId,
				organizationId: params.orgId,
				patientId: params.patientId,
				status: "signed",
			})
			.onConflictDoNothing();
		await tx
			.insert(inventoryItems)
			.values({
				id: params.itemId,
				organizationId: params.orgId,
				name: "Артикаин 4%",
				unit: "carpule",
				currentQty: "10",
				minQty: "2",
			})
			.onConflictDoNothing();
		// Prior balanced deduction + storno causes real StornoDomainError(409) when a fresh idempotencyKey runs
		await tx.insert(inventoryTransactions).values([
			{
				organizationId: params.orgId,
				inventoryItemId: params.itemId,
				visitId: params.visitId,
				transactionType: "usage",
				quantityChange: "-2",
				idempotencyKey: `b521_usage_${params.visitId}`,
			},
			{
				organizationId: params.orgId,
				inventoryItemId: params.itemId,
				visitId: params.visitId,
				transactionType: "storno",
				quantityChange: "2",
				idempotencyKey: `b521_storno_${params.visitId}`,
			},
		]);
	});
}

describe("Batch521 — warehouseReconciliationHandler sanpin_inventory targetRoles (6G)", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([MULTI_ORG_ID, SOLO_ORG_ID]);
		await seedOrgWithPriorStorno({
			orgId: MULTI_ORG_ID,
			clinicMode: "small_clinic",
			patientId: MULTI_PATIENT_ID,
			visitId: MULTI_VISIT_ID,
			itemId: MULTI_ITEM_ID,
			label: "MultiChair",
		});
		await seedOrgWithPriorStorno({
			orgId: SOLO_ORG_ID,
			clinicMode: "solo_doctor",
			patientId: SOLO_PATIENT_ID,
			visitId: SOLO_VISIT_ID,
			itemId: SOLO_ITEM_ID,
			label: "SoloDoctor",
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([MULTI_ORG_ID, SOLO_ORG_ID]);
	});

	it("1. resolveWarehouseReconciliationTargetRoles maps solo_doctor -> [doctor] and fails closed for all other modes", () => {
		assert.deepEqual(resolveWarehouseReconciliationTargetRoles("solo_doctor"), ["doctor"]);
		assert.deepEqual(resolveWarehouseReconciliationTargetRoles("solo_doctor"), WAREHOUSE_RECONCILIATION_SOLO_ROLES);
		assert.deepEqual(
			resolveWarehouseReconciliationTargetRoles("clinic"),
			["senior_nurse", "senior_admin", "manager", "owner"],
		);
		assert.deepEqual(
			resolveWarehouseReconciliationTargetRoles(null),
			WAREHOUSE_RECONCILIATION_MULTI_CHAIR_ROLES,
		);
		assert.deepEqual(
			resolveWarehouseReconciliationTargetRoles(undefined),
			WAREHOUSE_RECONCILIATION_MULTI_CHAIR_ROLES,
		);
	});

	it("2. Multi-chair escalation writes explicit targetRoles=[senior_nurse, senior_admin, manager, owner] and filters get_clinic_operations_snapshot accurately", async () => {
		const outcome = await handleWarehouseManualReconciliationJob(
			buildFinalAttemptCtx(MULTI_ORG_ID, MULTI_VISIT_ID),
		);
		assert.equal(outcome.status, "escalated_manual_alert");

		const [alertRow] = await withTenantReadCtx(MULTI_ORG_ID, async (tx) =>
			tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, MULTI_ORG_ID),
						eq(proactiveClinicalAlerts.alertDomain, "sanpin_inventory"),
						eq(proactiveClinicalAlerts.dedupeKey, `warehouse_reconcile:${MULTI_VISIT_ID}`),
					),
				),
		);
		assert.ok(alertRow, "Escalated sanpin_inventory alert must exist in PG18");
		assert.deepEqual(
			alertRow.payloadJson.targetRoles,
			["senior_nurse", "senior_admin", "manager", "owner"],
		);
		assert.equal(alertRow.payloadJson.canCloseShiftWithoutBlocking, true);

		for (const allowedRole of ["senior_nurse", "senior_admin", "manager", "owner"]) {
			const snap = await handleGetClinicOpsSnapshot(
				{ sections: ["alerts"], limitPerSection: 10 },
				buildToolContext(MULTI_ORG_ID, allowedRole, "small_clinic"),
			);
			assert.equal(snap.success, true, `${allowedRole} should succeed`);
			if (snap.success) {
				assert.equal(snap.activeAlerts.length, 1, `${allowedRole} must see escalated alert`);
			}
		}

		for (const excludedRole of ["doctor", "registrar", "assistant", "head_doctor"]) {
			const snap = await handleGetClinicOpsSnapshot(
				{ sections: ["alerts"], limitPerSection: 10 },
				buildToolContext(MULTI_ORG_ID, excludedRole, "small_clinic"),
			);
			if (snap.success) {
				assert.equal(snap.activeAlerts.length, 0, `${excludedRole} must NOT see warehouse reconciliation alert`);
			}
		}
	});

	it("3. solo_doctor escalation writes targetRoles=[doctor] so both doctor and solo owner see the alert (never black-holed)", async () => {
		const outcome = await handleWarehouseManualReconciliationJob(
			buildFinalAttemptCtx(SOLO_ORG_ID, SOLO_VISIT_ID),
		);
		assert.equal(outcome.status, "escalated_manual_alert");

		const [alertRow] = await withTenantReadCtx(SOLO_ORG_ID, async (tx) =>
			tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, SOLO_ORG_ID),
						eq(proactiveClinicalAlerts.alertDomain, "sanpin_inventory"),
						eq(proactiveClinicalAlerts.dedupeKey, `warehouse_reconcile:${SOLO_VISIT_ID}`),
					),
				),
		);
		assert.ok(alertRow, "Escalated solo sanpin_inventory alert must exist in PG18");
		assert.deepEqual(alertRow.payloadJson.targetRoles, ["doctor"]);
		assert.equal(alertRow.payloadJson.canCloseShiftWithoutBlocking, true);

		for (const soloRole of ["doctor", "owner"]) {
			const snap = await handleGetClinicOpsSnapshot(
				{ sections: ["alerts"], limitPerSection: 10 },
				buildToolContext(SOLO_ORG_ID, soloRole, "solo_doctor"),
			);
			assert.equal(snap.success, true, `solo ${soloRole} should succeed`);
			if (snap.success) {
				assert.equal(snap.activeAlerts.length, 1, `solo ${soloRole} must see escalated alert`);
			}
		}
	});
});

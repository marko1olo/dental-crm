import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	generateUuidV7,
	type MergedPatientClinicalSafety,
	type MergedVisitDiary,
	type MutableToothChartSnapshot,
	type PatientClinicalSafetySnapshot,
	type ToothChartSnapshot,
	type TreatmentPlanMergeItem,
	type VisitDiarySnapshot,
} from "@dental/shared";
import {
	OfflineMergeReconcilerService,
	type OfflineReconcileEntityKind,
	type OfflineReconcileMutation,
	type OfflineReconcilerStorePort,
} from "../offlineMergeReconcilerService.js";

class StatefulInMemoryReconcilerStore implements OfflineReconcilerStorePort {
	readonly createdEntities = new Map<string, { kind: OfflineReconcileEntityKind; payload: Record<string, unknown> }>();
	readonly toothCharts = new Map<string, ToothChartSnapshot>();
	readonly visitDiaries = new Map<string, VisitDiarySnapshot>();
	readonly patientSafety = new Map<string, PatientClinicalSafetySnapshot>();
	readonly treatmentPlans = new Map<
		string,
		{ items: readonly TreatmentPlanMergeItem[]; tombstones: readonly string[] }
	>();
	readonly ledgerByIdempotencyKey = new Map<string, { id: string; kind: "payment" | "refund"; payload: Record<string, unknown> }>();
	readonly paidInvoices = new Set<string>();
	readonly failOnCreatePredicate?: ((payload: Record<string, unknown>) => string | null) | undefined;

	constructor(failOnCreatePredicate?: (payload: Record<string, unknown>) => string | null) {
		this.failOnCreatePredicate = failOnCreatePredicate;
	}

	async createEntity(params: {
		readonly organizationId: string;
		readonly entityKind: OfflineReconcileEntityKind;
		readonly suggestedEntityId: string;
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly ok: true; readonly entityId: string } | { readonly ok: false; readonly reasonCode: string }> {
		const failCode = this.failOnCreatePredicate?.(params.payload);
		if (failCode) {
			return { ok: false, reasonCode: failCode };
		}
		this.createdEntities.set(params.suggestedEntityId, {
			kind: params.entityKind,
			payload: { ...params.payload },
		});
		return { ok: true, entityId: params.suggestedEntityId };
	}

	async loadToothChart(_orgId: string, entityId: string): Promise<ToothChartSnapshot> {
		return this.toothCharts.get(entityId) ?? {};
	}

	async saveToothChart(
		_orgId: string,
		entityId: string,
		merged: MutableToothChartSnapshot,
	): Promise<void> {
		this.toothCharts.set(entityId, merged);
	}

	async loadVisitDiary(_orgId: string, entityId: string): Promise<VisitDiarySnapshot> {
		return this.visitDiaries.get(entityId) ?? {};
	}

	async saveVisitDiary(_orgId: string, entityId: string, merged: MergedVisitDiary): Promise<void> {
		this.visitDiaries.set(entityId, merged);
	}

	async loadPatientSafety(_orgId: string, entityId: string): Promise<PatientClinicalSafetySnapshot> {
		return this.patientSafety.get(entityId) ?? {};
	}

	async savePatientSafety(
		_orgId: string,
		entityId: string,
		merged: MergedPatientClinicalSafety,
	): Promise<void> {
		this.patientSafety.set(entityId, merged);
	}

	async loadTreatmentPlan(
		_orgId: string,
		entityId: string,
	): Promise<{ readonly items: readonly TreatmentPlanMergeItem[]; readonly tombstones: readonly string[] }> {
		return this.treatmentPlans.get(entityId) ?? { items: [], tombstones: [] };
	}

	async saveTreatmentPlan(
		_orgId: string,
		entityId: string,
		mergedItems: readonly TreatmentPlanMergeItem[],
	): Promise<void> {
		const prev = this.treatmentPlans.get(entityId);
		this.treatmentPlans.set(entityId, {
			items: mergedItems,
			tombstones: prev?.tombstones ?? [],
		});
	}

	async checkFinancialAppendPreconditions(params: {
		readonly organizationId: string;
		readonly entityKind: "payment" | "refund";
		readonly idempotencyKey: string;
		readonly invoiceId?: string | undefined;
	}) {
		const existing = this.ledgerByIdempotencyKey.get(params.idempotencyKey);
		return {
			alreadyProcessedIdempotencyKey: existing !== undefined,
			invoiceAlreadyPaid: params.invoiceId ? this.paidInvoices.has(params.invoiceId) : false,
			existingLedgerEntryId: existing?.id,
		};
	}

	async appendFinancialLedgerEntry(params: {
		readonly organizationId: string;
		readonly entityKind: "payment" | "refund";
		readonly idempotencyKey: string;
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly ledgerEntryId: string }> {
		const id = generateUuidV7();
		this.ledgerByIdempotencyKey.set(params.idempotencyKey, {
			id,
			kind: params.entityKind,
			payload: { ...params.payload },
		});
		return { ledgerEntryId: id };
	}
}

describe("W21 OfflineMergeReconcilerService (6G Server Coordinator)", () => {
	const orgId = "org-w21-reconcile";

	test("1. Reconciles dependent chain Patient(tmp) -> Visit(tmp) -> ToothChart -> Invoice and rewrites all server UUIDv7 FKs", async () => {
		const store = new StatefulInMemoryReconcilerStore();
		const service = new OfflineMergeReconcilerService(store);

		const mutations: OfflineReconcileMutation[] = [
			{
				mutationId: "m-inv",
				idempotencyKey: generateUuidV7(1_760_100_000_001),
				entityKind: "patient_invoice",
				entityId: "tmp_inv_10",
				action: "create",
				payload: { patientId: "tmp_pat_10", visitId: "tmp_vis_10", totalKopecks: 450_000 },
			},
			{
				mutationId: "m-visit",
				idempotencyKey: generateUuidV7(1_760_100_000_002),
				entityKind: "visit",
				entityId: "tmp_vis_10",
				action: "create",
				payload: { patientId: "tmp_pat_10", complaints: "Боль на холодное 36" },
			},
			{
				mutationId: "m-pat",
				idempotencyKey: generateUuidV7(1_760_100_000_003),
				entityKind: "patient",
				entityId: "tmp_pat_10",
				action: "create",
				payload: { fullName: "Новиков Дмитрий Олегович" },
			},
		];

		const report = await service.reconcileBatch(orgId, mutations);

		assert.equal(report.processedCount, 3);
		assert.equal(report.appliedCount, 3);
		assert.equal(report.quarantinedCount, 0);
		assert.equal(report.blockedCount, 0);

		const realPatId = report.resolvedTempIds["tmp_pat_10"];
		const realVisId = report.resolvedTempIds["tmp_vis_10"];
		const realInvId = report.resolvedTempIds["tmp_inv_10"];
		assert.ok(realPatId && !realPatId.startsWith("tmp_"));
		assert.ok(realVisId && !realVisId.startsWith("tmp_"));
		assert.ok(realInvId && !realInvId.startsWith("tmp_"));

		const storedVisit = store.createdEntities.get(realVisId);
		const storedInvoice = store.createdEntities.get(realInvId);
		assert.equal(storedVisit?.payload.patientId, realPatId);
		assert.equal(storedInvoice?.payload.patientId, realPatId);
		assert.equal(storedInvoice?.payload.visitId, realVisId);
	});

	test("2. Performs per-tooth 3-way merge, lossless diary append, and Grow-Only Set allergy preservation", async () => {
		const store = new StatefulInMemoryReconcilerStore();
		const patientId = generateUuidV7(1_760_100_001_001);
		const visitId = generateUuidV7(1_760_100_001_002);

		store.toothCharts.set(patientId, {
			"11": { crown: "chip" },
			"36": { surface_O: "intact" },
		});
		store.visitDiaries.set(visitId, {
			statusLocalis: "Перкуссия 36 безболезненна. Прикреплён рентген-снимок.",
		});
		store.patientSafety.set(patientId, {
			fullName: "Смирнова Елена Игоревна",
			phone: "+79001112233",
			allergies: ["Лидокаин"],
			stopFactors: ["Беременность"],
		});

		const service = new OfflineMergeReconcilerService(store);
		const report = await service.reconcileBatch(orgId, [
			{
				mutationId: "m-tooth-merge",
				idempotencyKey: generateUuidV7(1_760_100_001_010),
				entityKind: "odontogram_state",
				entityId: patientId,
				action: "update",
				baseSnapshot: { teeth: { "36": { surface_O: "intact" } } },
				payload: { teeth: { "36": { surface_O: "caries" } } },
			},
			{
				mutationId: "m-diary-merge",
				idempotencyKey: generateUuidV7(1_760_100_001_011),
				entityKind: "visit_diary",
				entityId: visitId,
				action: "update",
				clientTimestampLabel: "10:33",
				baseSnapshot: { statusLocalis: "Перкуссия 36 безболезненна." },
				payload: { statusLocalis: "Перкуссия 36 безболезненна. Кариес дентина 36." },
			},
			{
				mutationId: "m-patient-safety",
				idempotencyKey: generateUuidV7(1_760_100_001_012),
				entityKind: "patient",
				entityId: patientId,
				action: "update",
				baseSnapshot: {
					fullName: "Смирнова Елена Игоревна",
					phone: "+79001112233",
					allergies: [],
					stopFactors: [],
				},
				payload: {
					fullName: "Смирнова Елена Игоревна",
					phone: "+79001112233",
					address: "пр. Мира, 5",
					allergies: ["Латекс"],
					stopFactors: [],
				},
			},
		]);

		assert.equal(report.mergedCount, 3);
		assert.equal(report.conflictReviewCount, 0);

		const savedChart = store.toothCharts.get(patientId);
		assert.equal(savedChart?.["36"]?.surface_O, "caries");
		assert.equal(savedChart?.["11"]?.crown, "chip");

		const savedDiary = store.visitDiaries.get(visitId);
		assert.ok(savedDiary?.statusLocalis?.includes("Прикреплён рентген-снимок."));
		assert.ok(savedDiary?.statusLocalis?.includes("[Дополнение · 10:33]"));
		assert.ok(savedDiary?.statusLocalis?.includes("Кариес дентина 36."));

		const savedPatient = store.patientSafety.get(patientId);
		assert.deepEqual(savedPatient?.allergies, ["Лидокаин", "Латекс"]);
		assert.deepEqual(savedPatient?.stopFactors, ["Беременность"]);
		assert.equal(savedPatient?.address, "пр. Мира, 5");
	});

	test("3. Financial invariant: payments/refunds are strictly append-only by UUIDv7 Idempotency-Key; duplicates, overwrites, and already-paid invoices are quarantined", async () => {
		const store = new StatefulInMemoryReconcilerStore();
		const settledInvoiceId = generateUuidV7(1_760_100_002_001);
		const openInvoiceId = generateUuidV7(1_760_100_002_002);
		store.paidInvoices.add(settledInvoiceId);

		const paymentKey = generateUuidV7(1_760_100_002_010);
		const service = new OfflineMergeReconcilerService(store);

		const report = await service.reconcileBatch(orgId, [
			// Valid first payment append
			{
				mutationId: "m-pay-ok",
				idempotencyKey: paymentKey,
				entityKind: "payment",
				entityId: "tmp_pay_1",
				action: "create",
				payload: { invoiceId: openInvoiceId, amountKopecks: 500_000, method: "card" },
			},
			// Duplicate replay with same UUIDv7 Idempotency-Key -> MUST be quarantined (zero double charge!)
			{
				mutationId: "m-pay-dup",
				idempotencyKey: paymentKey,
				entityKind: "payment",
				entityId: "tmp_pay_2",
				action: "create",
				payload: { invoiceId: openInvoiceId, amountKopecks: 500_000, method: "card" },
			},
			// Forbidden overwrite/update on payment -> quarantined
			{
				mutationId: "m-pay-overwrite",
				idempotencyKey: generateUuidV7(1_760_100_002_011),
				entityKind: "payment",
				entityId: generateUuidV7(1_760_100_002_012),
				action: "update",
				payload: { amountKopecks: 100_000 },
			},
			// Payment against invoice already settled on another PC -> quarantined
			{
				mutationId: "m-pay-already-paid",
				idempotencyKey: generateUuidV7(1_760_100_002_013),
				entityKind: "payment",
				entityId: "tmp_pay_3",
				action: "create",
				payload: { invoiceId: settledInvoiceId, amountKopecks: 300_000, method: "cash" },
			},
			// Refund with non-UUIDv7 key -> quarantined
			{
				mutationId: "m-refund-bad-key",
				idempotencyKey: "not-a-uuidv7",
				entityKind: "refund",
				entityId: "tmp_ref_1",
				action: "create",
				payload: { invoiceId: settledInvoiceId, amountKopecks: 100_000 },
			},
		]);

		assert.equal(report.appliedCount, 1);
		assert.equal(report.quarantinedCount, 4);
		assert.equal(store.ledgerByIdempotencyKey.size, 1);

		const byId = new Map(report.results.map((r) => [r.mutationId, r]));
		assert.equal(byId.get("m-pay-ok")?.status, "applied");
		assert.equal(byId.get("m-pay-dup")?.status, "quarantined");
		assert.equal(byId.get("m-pay-dup")?.quarantineReasonCode, "DUPLICATE_FINANCIAL_IDEMPOTENCY_KEY");
		assert.equal(byId.get("m-pay-overwrite")?.quarantineReasonCode, "FINANCIAL_OVERWRITE_FORBIDDEN");
		assert.equal(byId.get("m-pay-already-paid")?.quarantineReasonCode, "INVOICE_ALREADY_PAID");
		assert.equal(byId.get("m-refund-bad-key")?.quarantineReasonCode, "INVALID_UUIDV7_IDEMPOTENCY_KEY");
	});

	test("4. Parent quarantine blocks dependent descendants on server without creating broken child records", async () => {
		const store = new StatefulInMemoryReconcilerStore((payload) =>
			payload.fullName === "" ? "PATIENT_NAME_REQUIRED" : null,
		);
		const service = new OfflineMergeReconcilerService(store);

		const report = await service.reconcileBatch(orgId, [
			{
				mutationId: "m-pat-invalid",
				idempotencyKey: generateUuidV7(1_760_100_003_001),
				entityKind: "patient",
				entityId: "tmp_pat_bad",
				action: "create",
				payload: { fullName: "" },
			},
			{
				mutationId: "m-vis-blocked",
				idempotencyKey: generateUuidV7(1_760_100_003_002),
				entityKind: "visit",
				entityId: "tmp_vis_bad",
				action: "create",
				payload: { patientId: "tmp_pat_bad", complaints: "Боль" },
			},
		]);

		assert.equal(report.quarantinedCount, 1);
		assert.equal(report.blockedCount, 1);
		assert.equal(store.createdEntities.size, 0);

		const blocked = report.results.find((r) => r.mutationId === "m-vis-blocked");
		assert.equal(blocked?.status, "blocked_by_parent_quarantine");
		assert.equal(blocked?.blockedByMutationId, "m-pat-invalid");
		assert.equal(blocked?.blockedByTempId, "tmp_pat_bad");
	});
});

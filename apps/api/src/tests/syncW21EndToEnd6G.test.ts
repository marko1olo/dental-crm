import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { computePayloadHash, createCompositeIdempotencyKey, generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import {
	clinicalTasks,
	organizations,
	patientInvoices,
	patients,
	syncTombstones,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlans,
	visits,
} from "../db/schema.js";
import {
	SUPPORTED_UPCASTER_ENTITY_KINDS,
	defaultOutboxUpcasterRegistry,
} from "../services/sync/outboxUpcasterRegistry.js";
import { SyncGatewayService } from "../services/sync/syncGatewayService.js";
import { SyncStreamTransport } from "../services/sync/syncGateway/syncStreamTransport.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "syncW21EndToEnd6G";
const CHAIN_ORG_ID = fixtureUuid(NS, 1);
const DELETE_ORG_ID = fixtureUuid(NS, 2);
const MERGE_ORG_ID = fixtureUuid(NS, 3);
const QUARANTINE_ORG_ID = fixtureUuid(NS, 4);

describe("W21 + MINE-39 + DDL 0345 End-to-End 6G (PG18 + Strict Tenant Trap)", () => {
	before(async () => {
		await purgeFixtureOrganizations([
			CHAIN_ORG_ID,
			DELETE_ORG_ID,
			MERGE_ORG_ID,
			QUARANTINE_ORG_ID,
		]).catch(() => {});
		for (const [idx, orgId] of [
			CHAIN_ORG_ID,
			DELETE_ORG_ID,
			MERGE_ORG_ID,
			QUARANTINE_ORG_ID,
		].entries()) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: orgId, name: `W21 E2E Clinic ${idx + 1}` })
					.onConflictDoNothing();
			});
		}
	});

	after(async () => {
		await purgeFixtureOrganizations([
			CHAIN_ORG_ID,
			DELETE_ORG_ID,
			MERGE_ORG_ID,
			QUARANTINE_ORG_ID,
		]).catch(() => {});
	});

	it("1. Offline chain Patient(tmp)->Visit(tmp)->ToothChart(tmp)->Invoice(tmp) resolves topologically and pulls via sinceSeq", async () => {
		const baselinePull = await SyncStreamTransport.pullChanges(CHAIN_ORG_ID);
		const sinceSeq = baselinePull.latestSeq ?? 0;

		const tmpPatientId = "tmp_pat_w21_chain";
		const tmpVisitId = "tmp_vis_w21_chain";
		const tmpToothId = "tmp_tooth_w21_chain";
		const tmpInvoiceId = "tmp_inv_w21_chain";

		const invPayload = {
			patientId: tmpPatientId,
			visitId: tmpVisitId,
			totalKopecks: 1_250_000,
			status: "issued",
		};
		const toothPayload = {
			patientId: tmpPatientId,
			visitId: tmpVisitId,
			toothNumber: 36,
			state: "caries",
			surfaces: ["M", "O"],
		};
		const visitPayload = {
			patientId: tmpPatientId,
			complaint: "Боль на холодное 36",
			status: "draft",
		};
		const patPayload = {
			fullName: "Цепочкин Иван Сергеевич",
			phone: "+79991112233",
		};

		const mInv = generateUuidV7(1_760_200_000_001);
		const mTooth = generateUuidV7(1_760_200_000_002);
		const mVisit = generateUuidV7(1_760_200_000_003);
		const mPat = generateUuidV7(1_760_200_000_004);

		// Submit deliberately in reverse dependency order
		const pushRes = await SyncGatewayService.processPushBatch(CHAIN_ORG_ID, {
			syncBatchId: generateUuidV7(1_760_200_000_010),
			clientId: "tablet-chair-w21",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mInv,
					idempotencyKey: createCompositeIdempotencyKey(mInv, invPayload),
					payloadHash: computePayloadHash(invPayload),
					entityKind: "patient_invoice",
					entityId: tmpInvoiceId,
					action: "create",
					payload: invPayload,
					updatedAt: "2026-12-14T10:00:04.000Z",
				},
				{
					mutationId: mTooth,
					idempotencyKey: createCompositeIdempotencyKey(mTooth, toothPayload),
					payloadHash: computePayloadHash(toothPayload),
					entityKind: "odontogram_state",
					entityId: tmpToothId,
					action: "create",
					payload: toothPayload,
					updatedAt: "2026-12-14T10:00:03.000Z",
				},
				{
					mutationId: mVisit,
					idempotencyKey: createCompositeIdempotencyKey(mVisit, visitPayload),
					payloadHash: computePayloadHash(visitPayload),
					entityKind: "visit",
					entityId: tmpVisitId,
					action: "create",
					payload: visitPayload,
					updatedAt: "2026-12-14T10:00:02.000Z",
				},
				{
					mutationId: mPat,
					idempotencyKey: createCompositeIdempotencyKey(mPat, patPayload),
					payloadHash: computePayloadHash(patPayload),
					entityKind: "patient",
					entityId: tmpPatientId,
					action: "create",
					payload: patPayload,
					updatedAt: "2026-12-14T10:00:01.000Z",
				},
			],
		});

		assert.equal(pushRes.rejectedCount, 0);
		assert.equal(pushRes.appliedCount + pushRes.mergedCount, 4);
		assert.equal(pushRes.appliedCount, 3);
		assert.equal(pushRes.mergedCount, 1);
		const realPatId = pushRes.resolvedTempIds?.[tmpPatientId];
		const realVisId = pushRes.resolvedTempIds?.[tmpVisitId];
		const realInvId = pushRes.resolvedTempIds?.[tmpInvoiceId];
		assert.ok(realPatId && !realPatId.startsWith("tmp_"));
		assert.ok(realVisId && !realVisId.startsWith("tmp_"));
		assert.ok(realInvId && !realInvId.startsWith("tmp_"));

		await withFixtureTenant(CHAIN_ORG_ID, async (tx) => {
			const [patRow] = await tx
				.select()
				.from(patients)
				.where(and(eq(patients.organizationId, CHAIN_ORG_ID), eq(patients.id, realPatId)));
			assert.equal(patRow?.fullName, "Цепочкин Иван Сергеевич");

			const [visRow] = await tx
				.select()
				.from(visits)
				.where(and(eq(visits.organizationId, CHAIN_ORG_ID), eq(visits.id, realVisId)));
			assert.equal(visRow?.patientId, realPatId);

			const [toothRow] = await tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, CHAIN_ORG_ID),
						eq(toothStates.patientId, realPatId),
						eq(toothStates.toothNumber, 36),
					),
				);
			assert.equal(toothRow?.state, "caries");

			const histRows = await tx
				.select()
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, CHAIN_ORG_ID),
						eq(toothStateHistory.patientId, realPatId),
						eq(toothStateHistory.toothNumber, 36),
					),
				);
			assert.equal(histRows[0]?.visitId, realVisId);

			const [invRow] = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, CHAIN_ORG_ID), eq(patientInvoices.id, realInvId)));
			assert.equal(invRow?.patientId, realPatId);
			assert.equal(invRow?.visitId, realVisId);
			assert.equal(invRow?.totalPriceKopecks, 1_250_000n);
		});

		const deltaPull = await SyncStreamTransport.pullChanges(CHAIN_ORG_ID, undefined, {
			sinceSeq,
		});
		assert.ok((deltaPull.latestSeq ?? 0) > sinceSeq);
		assert.equal(deltaPull.latestSeq, deltaPull.latestSeqId);
		assert.ok(
			deltaPull.patients.some((p) => (p as { id?: string }).id === realPatId),
			"sinceSeq pull must return created patient",
		);
		assert.ok(
			deltaPull.visits.some((v) => (v as { id?: string }).id === realVisId),
			"sinceSeq pull must return created visit",
		);
	});

	it("2. Quarantined parent patient(tmp) blocks child visit(tmp) without partial DB writes", async () => {
		const badPatPayload = { fullName: "" };
		const childVisitPayload = { patientId: "tmp_pat_bad_w21", complaints: "Боль" };
		const mPat = generateUuidV7(1_760_200_100_001);
		const mVis = generateUuidV7(1_760_200_100_002);

		const res = await SyncGatewayService.processPushBatch(QUARANTINE_ORG_ID, {
			syncBatchId: generateUuidV7(1_760_200_100_010),
			clientId: "tablet-quarantine-test",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mPat,
					idempotencyKey: createCompositeIdempotencyKey(mPat, badPatPayload),
					payloadHash: computePayloadHash(badPatPayload),
					entityKind: "patient",
					entityId: "tmp_pat_bad_w21",
					action: "create",
					payload: badPatPayload,
					updatedAt: "2026-12-14T10:05:00.000Z",
				},
				{
					mutationId: mVis,
					idempotencyKey: createCompositeIdempotencyKey(mVis, childVisitPayload),
					payloadHash: computePayloadHash(childVisitPayload),
					entityKind: "visit",
					entityId: "tmp_vis_bad_w21",
					action: "create",
					payload: childVisitPayload,
					updatedAt: "2026-12-14T10:05:01.000Z",
				},
			],
		});

		assert.equal(res.appliedCount, 0);
		assert.equal(res.rejectedCount, 2);
		const childRes = res.results.find((r) => r.mutationId === mVis);
		assert.equal(childRes?.status, "quarantined");
		assert.equal(childRes?.quarantineReasonCode, "BLOCKED_BY_PARENT_QUARANTINE");

		await withFixtureTenant(QUARANTINE_ORG_ID, async (tx) => {
			const patRows = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, QUARANTINE_ORG_ID));
			const visRows = await tx
				.select()
				.from(visits)
				.where(eq(visits.organizationId, QUARANTINE_ORG_ID));
			assert.equal(patRows.length, 0);
			assert.equal(visRows.length, 0);
		});
	});

	it("3. MINE-39 delete safety: blocks deleting visit-linked/paid treatmentItem and soft-cancels open items + toothState with tombstones", async () => {
		const patientId = fixtureUuid(NS, 301);
		const visitId = fixtureUuid(NS, 302);
		const planId = fixtureUuid(NS, 303);
		const paidItemId = fixtureUuid(NS, 304);
		const openItemId = fixtureUuid(NS, 305);
		const taskId = fixtureUuid(NS, 306);
		const toothId = fixtureUuid(NS, 307);

		await withFixtureTenant(DELETE_ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: patientId,
				organizationId: DELETE_ORG_ID,
				fullName: "Томбстоунов Павел",
				status: "active",
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: DELETE_ORG_ID,
				patientId,
				status: "signed",
			});
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: DELETE_ORG_ID,
				patientId,
				name: "Основной план",
				title: "Основной план",
				status: "Active",
			});
			await tx.insert(treatmentItems).values([
				{
					id: paidItemId,
					organizationId: DELETE_ORG_ID,
					patientId,
					treatmentPlanId: planId,
					visitId,
					title: "Оплаченная пломба 16",
					status: "completed",
					priceKopecks: 500_000n,
				},
				{
					id: openItemId,
					organizationId: DELETE_ORG_ID,
					patientId,
					treatmentPlanId: planId,
					title: "Черновой план 26",
					status: "proposed",
					priceKopecks: 300_000n,
				},
			]);
			await tx.execute(sql`
				INSERT INTO "clinical_tasks" ("id", "organization_id", "patient_id", "task_type", "title", "status")
				VALUES (${taskId}::uuid, ${DELETE_ORG_ID}::uuid, ${patientId}::uuid, 'followup', 'Контрольный осмотр', 'pending'::clinical_task_status)
			`);
			await tx.insert(toothStates).values({
				id: toothId,
				organizationId: DELETE_ORG_ID,
				patientId,
				toothNumber: 46,
				state: "caries",
			});
		});

		const baseline = await SyncStreamTransport.pullChanges(DELETE_ORG_ID);
		const seqBeforeDelete = baseline.latestSeq ?? 0;

		const delPayload = { reason: "Отмена ошибочной записи" };
		const mPaid = generateUuidV7(1_760_200_200_001);
		const mOpenItem = generateUuidV7(1_760_200_200_002);
		const mTask = generateUuidV7(1_760_200_200_003);
		const mTooth = generateUuidV7(1_760_200_200_004);

		const res = await SyncGatewayService.processPushBatch(DELETE_ORG_ID, {
			syncBatchId: generateUuidV7(1_760_200_200_010),
			clientId: "client-mine39-delete",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mPaid,
					idempotencyKey: createCompositeIdempotencyKey(mPaid, delPayload),
					payloadHash: computePayloadHash(delPayload),
					entityKind: "treatment_item",
					entityId: paidItemId,
					action: "delete",
					payload: delPayload,
					updatedAt: "2026-12-14T10:10:00.000Z",
				},
				{
					mutationId: mOpenItem,
					idempotencyKey: createCompositeIdempotencyKey(mOpenItem, delPayload),
					payloadHash: computePayloadHash(delPayload),
					entityKind: "treatment_item",
					entityId: openItemId,
					action: "delete",
					payload: delPayload,
					updatedAt: "2026-12-14T10:10:01.000Z",
				},
				{
					mutationId: mTask,
					idempotencyKey: createCompositeIdempotencyKey(mTask, delPayload),
					payloadHash: computePayloadHash(delPayload),
					entityKind: "clinical_task",
					entityId: taskId,
					action: "delete",
					payload: delPayload,
					updatedAt: "2026-12-14T10:10:02.000Z",
				},
				{
					mutationId: mTooth,
					idempotencyKey: createCompositeIdempotencyKey(mTooth, delPayload),
					payloadHash: computePayloadHash(delPayload),
					entityKind: "odontogram_state",
					entityId: toothId,
					action: "delete",
					payload: delPayload,
					updatedAt: "2026-12-14T10:10:03.000Z",
				},
			],
		});

		assert.equal(res.appliedCount, 3);
		assert.equal(res.rejectedCount, 1);

		const paidResult = res.results.find((r) => r.mutationId === mPaid);
		assert.equal(paidResult?.status, "rejected");

		await withFixtureTenant(DELETE_ORG_ID, async (tx) => {
			// Paid/visit-linked item was NOT deleted or cancelled
			const [paidRow] = await tx
				.select()
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, DELETE_ORG_ID), eq(treatmentItems.id, paidItemId)));
			assert.equal(paidRow?.status, "completed");

			// Open item, clinical task, and tooth state were soft-cancelled (NOT physically deleted)
			const [openRow] = await tx
				.select()
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, DELETE_ORG_ID), eq(treatmentItems.id, openItemId)));
			assert.equal(openRow?.status, "cancelled");

			const [taskRow] = await tx
				.select({ id: clinicalTasks.id, status: clinicalTasks.status })
				.from(clinicalTasks)
				.where(and(eq(clinicalTasks.organizationId, DELETE_ORG_ID), eq(clinicalTasks.id, taskId)));
			assert.equal(taskRow?.status, "cancelled");

			const [toothRow] = await tx
				.select()
				.from(toothStates)
				.where(and(eq(toothStates.organizationId, DELETE_ORG_ID), eq(toothStates.id, toothId)));
			assert.equal(toothRow?.state, "healthy");

			const histRows = await tx
				.select()
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, DELETE_ORG_ID),
						eq(toothStateHistory.patientId, patientId),
						eq(toothStateHistory.toothNumber, 46),
					),
				);
			assert.ok(histRows.length >= 1, "Soft-reset tooth delete must log toothStateHistory audit entry");

			const tombRows = await tx
				.select()
				.from(syncTombstones)
				.where(eq(syncTombstones.organizationId, DELETE_ORG_ID));
			const tombEntityIds = new Set(tombRows.map((t) => t.entityId));
			assert.equal(tombEntityIds.has(paidItemId), false);
			assert.equal(tombEntityIds.has(openItemId), true);
			assert.equal(tombEntityIds.has(taskId), true);
			assert.equal(tombEntityIds.has(toothId), true);
		});

		const pullAfterDelete = await SyncStreamTransport.pullChanges(DELETE_ORG_ID, undefined, {
			sinceSeq: seqBeforeDelete,
		});
		const pulledTombIds = new Set(
			pullAfterDelete.tombstones.map((t) => (t as { entityId?: string }).entityId),
		);
		assert.equal(pulledTombIds.has(openItemId), true);
		assert.equal(pulledTombIds.has(taskId), true);
		assert.equal(pulledTombIds.has(toothId), true);
		for (const tomb of pullAfterDelete.tombstones) {
			const seqVal = (tomb as { seqId?: unknown }).seqId;
			assert.ok(seqVal === null || typeof seqVal === "number");
		}
	});

	it("4. SyncGateway routes baseSnapshot tooth chart edits through PgOfflineReconcilerStore (per-tooth 3-way merge)", async () => {
		const patientId = fixtureUuid(NS, 401);
		await withFixtureTenant(MERGE_ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: patientId,
				organizationId: MERGE_ORG_ID,
				fullName: "Реконсайлов Олег",
				status: "active",
			});
			await tx.insert(toothStates).values({
				id: fixtureUuid(NS, 402),
				organizationId: MERGE_ORG_ID,
				patientId,
				toothNumber: 11,
				state: "chip",
			});
		});

		const mergePayload = {
			patientId,
			teeth: {
				"36": { surface_O: "caries" },
			},
		};
		const mMerge = generateUuidV7(1_760_200_300_001);
		const res = await SyncGatewayService.processPushBatch(MERGE_ORG_ID, {
			syncBatchId: generateUuidV7(1_760_200_300_010),
			clientId: "tablet-merge-w21",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mMerge,
					idempotencyKey: createCompositeIdempotencyKey(mMerge, mergePayload),
					payloadHash: computePayloadHash(mergePayload),
					entityKind: "odontogram_state",
					entityId: patientId,
					action: "update",
					baseSnapshot: {
						teeth: {
							"36": { surface_O: "intact" },
						},
					},
					payload: mergePayload,
					updatedAt: "2026-12-14T10:15:00.000Z",
				},
			],
		});

		assert.equal(res.mergedCount, 1);
		assert.equal(res.rejectedCount, 0);

		await withFixtureTenant(MERGE_ORG_ID, async (tx) => {
			const rows = await tx
				.select()
				.from(toothStates)
				.where(and(eq(toothStates.organizationId, MERGE_ORG_ID), eq(toothStates.patientId, patientId)));
			const byTooth = new Map(rows.map((r) => [r.toothNumber, r]));
			assert.equal(byTooth.get(11)?.state, "chip");
			assert.equal(byTooth.get(36)?.state, "caries");
		});
	});

	it("5. OutboxUpcasterRegistry covers 12/12 SyncGateway entityKinds with strict schema validation", () => {
		const registered = defaultOutboxUpcasterRegistry.listRegisteredEntityKinds();
		assert.equal(registered.length, 12);
		for (const kind of SUPPORTED_UPCASTER_ENTITY_KINDS) {
			assert.ok(registered.includes(kind), `Missing upcaster registration for ${kind}`);
		}

		const sampleV1Payloads: Record<(typeof SUPPORTED_UPCASTER_ENTITY_KINDS)[number], Record<string, unknown>> = {
			visit: { patientId: "p-1", complaint: "Боль", notes: "Лечение" },
			visit_diary: { patientId: "p-1", complaint: "Боль", icd10: "K02.1" },
			odontogram_state: { patientId: "p-1", tooth: 16, condition: "caries", surface: "MO" },
			tooth_state: { patientId: "p-1", tooth: 26, condition: "filling", surface: "O" },
			payment: { patientId: "p-1", amountRub: 1500, paymentType: "card" },
			patient: { fio: "Тестов Тест" },
			appointment: { patientId: "p-1", date: "2026-12-15", startTime: "09:30", duration: 30 },
			patient_invoice: { patientId: "p-1", totalRub: 2500 },
			invoice: { patientId: "p-1", amountRub: 2500 },
			treatment_item: { title: "Пломба", priceRub: 4500 },
			clinical_task: { patientId: "p-1", summary: "Снимок", dueDate: "2026-12-20T10:00:00Z" },
			patient_administrative_profile: {
				preferred_locale: "ru-RU",
				snils: "123-456-789 00",
			},
		};

		for (const kind of SUPPORTED_UPCASTER_ENTITY_KINDS) {
			const res = defaultOutboxUpcasterRegistry.upcastPayload(kind, 1, sampleV1Payloads[kind]);
			assert.equal(res.ok, true, `Expected v1 -> v2 upcast success for ${kind}`);
		}
	});
});

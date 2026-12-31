import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { computePayloadHash, createCompositeIdempotencyKey, generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import {
	computeUndoSnapshotHash,
	executeBatchUndo,
	executeSingleItemUndo,
	projectAppointmentSnapshot,
	projectPatientInvoiceSnapshot,
	projectTreatmentItemSnapshot,
	recordAiActionUndoEntry,
	UndoConflictError,
} from "../ai/harness/aiUndoLedgerService.js";
import {
	appointments,
	organizations,
	patientInvoices,
	patients,
	payments,
	syncChangeLog,
	syncEntityVectors,
	syncTombstones,
	toothStateHistory,
	toothStates,
	treatmentItems,
	users,
	visitDiaries,
	visits,
} from "../db/schema.js";
import { SyncAdministrativeHandlers } from "../services/sync/syncGateway/syncAdministrativeHandlers.js";
import { SyncClinicalHandlers } from "../services/sync/syncGateway/syncClinicalHandlers.js";
import { SyncStreamTransport } from "../services/sync/syncGateway/syncStreamTransport.js";
import { fixtureUuid, purgeFixtureOrganizations, withFixtureTenant } from "./support/fixtureOrganizations.js";

const NS = "batch437Audit09SyncUndoMesh6G";
const ORG_PAG = fixtureUuid(NS, 1);
const ORG_SYNC = fixtureUuid(NS, 2);
const ORG_UNDO = fixtureUuid(NS, 3);

function makeEnvelope(params: {
	entityKind:
		| "visit"
		| "visit_diary"
		| "odontogram_state"
		| "treatment_item"
		| "patient_invoice"
		| "payment"
		| "patient";
	entityId: string;
	action?: "create" | "update" | "delete";
	payload: Record<string, unknown>;
	updatedAt?: string;
}) {
	const mutId = generateUuidV7();
	return {
		mutationId: mutId,
		idempotencyKey: createCompositeIdempotencyKey(mutId, params.payload),
		payloadHash: computePayloadHash(params.payload),
		entityKind: params.entityKind,
		entityId: params.entityId,
		action: params.action ?? "update",
		payload: params.payload,
		updatedAt: params.updatedAt ?? new Date().toISOString(),
	};
}

describe("Batch437 Audit09: Sync Signed EMK, Strict Kopecks, Pagination Upper Bounds & Undo Ledger (PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_PAG, ORG_SYNC, ORG_UNDO]).catch(() => {});
		for (const [orgId, name] of [
			[ORG_PAG, "Batch437 Pagination Org"],
			[ORG_SYNC, "Batch437 Sync Integrity Org"],
			[ORG_UNDO, "Batch437 Undo Ledger Org"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name }).onConflictDoNothing();
			});
		}
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_PAG, ORG_SYNC, ORG_UNDO]).catch(() => {});
	});

	it("1. syncStreamTransport bounds changedTombstones and legacyNull vectors by pageMaxSeq / pageMaxChangedAt when hasMore=true", async () => {
		const baseMs = Date.parse("2026-12-20T08:00:00.000Z");
		let anchorSeq = 0;

		await withFixtureTenant(ORG_PAG, async (tx) => {
			await tx.delete(syncChangeLog).where(eq(syncChangeLog.organizationId, ORG_PAG));
			await tx.delete(syncTombstones).where(eq(syncTombstones.organizationId, ORG_PAG));
			await tx.delete(syncEntityVectors).where(eq(syncEntityVectors.organizationId, ORG_PAG));

			const anchorRows = await tx
				.insert(syncChangeLog)
				.values({
					organizationId: ORG_PAG,
					entityKind: "patient",
					entityId: fixtureUuid(NS, 900),
					op: "upsert",
					changedAt: new Date(baseMs),
				})
				.returning({ seqId: syncChangeLog.seqId });
			anchorSeq = Number(anchorRows[0]?.seqId ?? 0);

			for (let i = 1; i <= 5; i++) {
				const entId = fixtureUuid(NS, 100 + i);
				const changedAt = new Date(baseMs + i * 10_000);
				const [logRow] = await tx
					.insert(syncChangeLog)
					.values({
						organizationId: ORG_PAG,
						entityKind: "patient",
						entityId: entId,
						op: "delete",
						changedAt,
					})
					.returning({ seqId: syncChangeLog.seqId });
				assert.ok(logRow);
				// Tombstone 5 has an older deletedAt (client clock skew) while carrying the highest seqId,
				// proving page 1 relies on lte(syncTombstones.seqId, pageMaxSeq) rather than ORDER BY deletedAt LIMIT 2.
				const tombDeletedAt = i === 5 ? new Date(baseMs - 60_000) : changedAt;
				await tx.insert(syncTombstones).values({
					organizationId: ORG_PAG,
					entityKind: "patient",
					entityId: entId,
					seqId: logRow.seqId,
					deletedAt: tombDeletedAt,
					reason: `Del ${i}`,
				});
				await tx.insert(syncEntityVectors).values({
					organizationId: ORG_PAG,
					entityKind: "patient",
					entityId: entId,
					vectorJson: {},
					updatedAt: changedAt,
				});
			}
		});

		const page1 = await SyncStreamTransport.pullChanges(ORG_PAG, undefined, {
			sinceSeq: anchorSeq,
			limit: 2,
		});
		assert.equal(page1.hasMore, true);
		const p1Tombs = (page1.tombstones as Array<{ entityId: string; seqId: number }>).map((t) => t.entityId);
		assert.deepEqual(p1Tombs, [fixtureUuid(NS, 101), fixtureUuid(NS, 102)], "Page 1 must NOT bleed tombstones 3..5");
		const p1Vecs = (page1.vectors as Array<{ entityId: string }>).map((v) => v.entityId);
		assert.equal(p1Vecs.includes(fixtureUuid(NS, 105)), false, "Page 1 must NOT bleed future vectors");

		const page2 = await SyncStreamTransport.pullChanges(ORG_PAG, undefined, {
			limit: 2,
			cursor: page1.nextCursor ?? undefined,
		});
		assert.equal(page2.hasMore, true);
		const p2Tombs = (page2.tombstones as Array<{ entityId: string }>).map((t) => t.entityId);
		assert.deepEqual(p2Tombs, [fixtureUuid(NS, 103), fixtureUuid(NS, 104)], "Page 2 must emit tombstones 3..4");

		const page3 = await SyncStreamTransport.pullChanges(ORG_PAG, undefined, {
			limit: 2,
			cursor: page2.nextCursor ?? undefined,
		});
		assert.equal(page3.hasMore, false);
		assert.equal(page3.nextCursor, null);
		const p3Tombs = (page3.tombstones as Array<{ entityId: string }>).map((t) => t.entityId);
		assert.deepEqual(p3Tombs, [fixtureUuid(NS, 105)], "Page 3 must emit tombstone 5");

		assert.equal(new Set([...p1Tombs, ...p2Tombs, ...p3Tombs]).size, 5, "All 5 tombstones delivered with zero gaps");
	});

	it("2. SyncClinicalHandlers locks signed visits/diaries, preserves LWW audit newState, and rejects missing/float kopecks", async () => {
		const patientId = fixtureUuid(NS, 201);
		const signedVisitId = fixtureUuid(NS, 202);
		const signedDiaryId = fixtureUuid(NS, 203);
		const draftVisitId = fixtureUuid(NS, 204);
		const lockedDiaryId = fixtureUuid(NS, 205);
		const newDiaryOnSignedId = fixtureUuid(NS, 206);
		const itemBadPriceId = fixtureUuid(NS, 207);
		const itemMissingPriceId = fixtureUuid(NS, 208);

		await withFixtureTenant(ORG_SYNC, async (tx) => {
			await tx.insert(patients).values({
				id: patientId,
				organizationId: ORG_SYNC,
				fullName: "Клинический Тестович",
				status: "active",
			});
			await tx.insert(visits).values([
				{
					id: signedVisitId,
					organizationId: ORG_SYNC,
					patientId,
					status: "signed",
					signedAt: new Date("2026-12-10T10:00:00.000Z"),
					diagnosis: "Исходный подписанный диагноз",
				},
				{
					id: draftVisitId,
					organizationId: ORG_SYNC,
					patientId,
					status: "draft",
				},
			]);
			await tx.insert(visitDiaries).values([
				{
					id: signedDiaryId,
					organizationId: ORG_SYNC,
					visitId: signedVisitId,
					patientId,
					content: "Подписанный текст",
					isLocked: true,
					lockedAt: new Date("2026-12-10T10:05:00.000Z"),
				},
				{
					id: lockedDiaryId,
					organizationId: ORG_SYNC,
					visitId: draftVisitId,
					patientId,
					content: "УКЭП защищённый текст",
					cryptoSignaturePkcs7: "MII-SIGNATURE-SAMPLE",
				},
			]);
			await tx.insert(toothStates).values({
				organizationId: ORG_SYNC,
				patientId,
				toothNumber: 36,
				state: "Crown",
				updatedAt: new Date("2026-12-15T12:00:00.000Z"),
			});

			const visitRes = await SyncClinicalHandlers.handleClinicalMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "visit",
					entityId: signedVisitId,
					payload: { diagnosis: "Перезапись с планшета" },
				}),
				"tablet-1",
			);
			assert.equal(visitRes.status, "rejected");
			assert.equal(visitRes.entity.errorCode, "VISIT_SIGNED_LOCKED");

			const diaryRes = await SyncClinicalHandlers.handleClinicalMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "visit_diary",
					entityId: signedDiaryId,
					payload: { content: "Взлом подписанного дневника" },
				}),
				"tablet-1",
			);
			assert.equal(diaryRes.status, "rejected");
			assert.equal(diaryRes.entity.errorCode, "VISIT_SIGNED_LOCKED");

			const pkcsDiaryRes = await SyncClinicalHandlers.handleClinicalMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "visit_diary",
					entityId: lockedDiaryId,
					payload: { content: "Перезапись УКЭП" },
				}),
				"tablet-1",
			);
			assert.equal(pkcsDiaryRes.status, "rejected");
			assert.equal(pkcsDiaryRes.entity.errorCode, "VISIT_SIGNED_LOCKED");

			const insertOnSignedRes = await SyncClinicalHandlers.handleClinicalMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "visit_diary",
					entityId: newDiaryOnSignedId,
					action: "create",
					payload: { visitId: signedVisitId, patientId, content: "Поздний дневник" },
				}),
				"tablet-1",
			);
			assert.equal(insertOnSignedRes.status, "rejected");
			assert.equal(insertOnSignedRes.entity.errorCode, "VISIT_SIGNED_LOCKED");

			// Losing LWW odontogram mutation must keep newState = serverTooth.state ("Crown"), not "caries"
			const odontoRes = await SyncClinicalHandlers.handleOdontogramMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "odontogram_state",
					entityId: patientId,
					payload: { patientId, toothNumber: 36, state: "caries", notes: "старый оффлайн" },
					updatedAt: "2026-12-01T08:00:00.000Z",
				}),
				"tablet-old",
			);
			assert.ok(odontoRes.status === "conflict_resolved" || odontoRes.status === "applied");

			const [hist] = await tx
				.select()
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, ORG_SYNC),
						eq(toothStateHistory.patientId, patientId),
						eq(toothStateHistory.toothNumber, 36),
					),
				);
			assert.ok(hist, "Audit row for rejected LWW proposal must exist");
			assert.equal(hist.newState, "Crown", "History newState must preserve actual server state on LWW loss");
			assert.equal(hist.previousState, "Crown");
			assert.ok(hist.reason?.includes("Отклонённое офлайн-предложение"));

			// Strict kopecks: float string "100.5" and missing price must throw (no 0n, no SyntaxError)
			await assert.rejects(
				() =>
					SyncClinicalHandlers.handleTreatmentItemMutation(
						tx,
						ORG_SYNC,
						makeEnvelope({
							entityKind: "treatment_item",
							entityId: itemBadPriceId,
							action: "create",
							payload: { patientId, title: "Пломба", unitPriceKopecks: "100.5" },
						}),
						"tablet-1",
					),
				/целым числом копеек/,
			);

			await assert.rejects(
				() =>
					SyncClinicalHandlers.handleTreatmentItemMutation(
						tx,
						ORG_SYNC,
						makeEnvelope({
							entityKind: "treatment_item",
							entityId: itemMissingPriceId,
							action: "create",
							payload: { patientId, title: "Пломба без цены" },
						}),
						"tablet-1",
					),
				/Отсутствует обязательная целочисленная цена/,
			);
		});
	});

	it("3. SyncAdministrativeHandlers protects locked invoices, rejects unknown method, rejects invalid amounts and empty fullName", async () => {
		const patientId = fixtureUuid(NS, 301);
		const emptyPatId = fixtureUuid(NS, 302);
		const partialInvId = fixtureUuid(NS, 303);
		const refundedInvId = fixtureUuid(NS, 304);
		const voidedInvId = fixtureUuid(NS, 305);
		const paidInvId = fixtureUuid(NS, 306);

		await withFixtureTenant(ORG_SYNC, async (tx) => {
			await tx.insert(patients).values({
				id: patientId,
				organizationId: ORG_SYNC,
				fullName: "Админ Пациент",
				status: "active",
			});
			await tx.insert(patientInvoices).values([
				{ id: partialInvId, organizationId: ORG_SYNC, patientId, totalPriceKopecks: 500_000n, status: "partially_paid" },
				{ id: refundedInvId, organizationId: ORG_SYNC, patientId, totalPriceKopecks: 300_000n, status: "refunded" },
				{ id: voidedInvId, organizationId: ORG_SYNC, patientId, totalPriceKopecks: 200_000n, status: "voided" },
				{ id: paidInvId, organizationId: ORG_SYNC, patientId, totalPriceKopecks: 400_000n, status: "paid", paidAt: new Date() },
			]);

			for (const [invId, expectedCode] of [
				[partialInvId, "INVOICE_LOCKED_STATUS"],
				[refundedInvId, "INVOICE_LOCKED_STATUS"],
				[voidedInvId, "INVOICE_LOCKED_STATUS"],
				[paidInvId, "INVOICE_ALREADY_PAID"],
			] as const) {
				const res = await SyncAdministrativeHandlers.handleInvoiceMutation(
					tx,
					ORG_SYNC,
					makeEnvelope({
						entityKind: "patient_invoice",
						entityId: invId,
						payload: { patientId, totalPriceKopecks: 100_000, status: "draft" },
					}),
				);
				assert.equal(res.status, "rejected");
				assert.equal(res.entity.errorCode, expectedCode);
			}

			const badInvAmount = await SyncAdministrativeHandlers.handleInvoiceMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "patient_invoice",
					entityId: fixtureUuid(NS, 307),
					action: "create",
					payload: { patientId, totalPriceKopecks: "123.45", status: "draft" },
				}),
			);
			assert.equal(badInvAmount.status, "rejected");
			assert.equal(badInvAmount.entity.errorCode, "INVALID_AMOUNT_KOPECKS");

			const missingInvAmount = await SyncAdministrativeHandlers.handleInvoiceMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "patient_invoice",
					entityId: fixtureUuid(NS, 308),
					action: "create",
					payload: { patientId, status: "draft" },
				}),
			);
			assert.equal(missingInvAmount.status, "rejected");
			assert.equal(missingInvAmount.entity.errorCode, "INVALID_AMOUNT_KOPECKS");

			const badPayMethod = await SyncAdministrativeHandlers.handlePaymentMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "payment",
					entityId: fixtureUuid(NS, 309),
					action: "create",
					payload: { patientId, amountKopecks: 100_000, method: "unknown_crypto_wallet" },
				}),
			);
			assert.equal(badPayMethod.status, "rejected");
			assert.equal(badPayMethod.entity.errorCode, "INVALID_PAYMENT_METHOD");

			const emptyNameCreate = await SyncAdministrativeHandlers.handlePatientMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "patient",
					entityId: emptyPatId,
					action: "create",
					payload: { fullName: "   " },
				}),
				"tablet-1",
			);
			assert.equal(emptyNameCreate.status, "rejected");
			assert.equal(emptyNameCreate.entity.errorCode, "PATIENT_FULL_NAME_REQUIRED");

			const emptyNameUpdate = await SyncAdministrativeHandlers.handlePatientMutation(
				tx,
				ORG_SYNC,
				makeEnvelope({
					entityKind: "patient",
					entityId: patientId,
					action: "update",
					payload: { fullName: "" },
				}),
				"tablet-1",
			);
			assert.equal(emptyNameUpdate.status, "rejected");
			assert.equal(emptyNameUpdate.entity.errorCode, "PATIENT_FULL_NAME_REQUIRED");
		});
	});

	it("4. aiUndoLedgerService unlinks pre-existing treatmentItems, deletes only same-batch items, guards partial/pending payments, blocks appointments with visits, and writes sync_tombstones", async () => {
		const doctorId = fixtureUuid(NS, 401);
		const patientId = fixtureUuid(NS, 402);
		const preExistingItemId = fixtureUuid(NS, 403);
		const batchItemId = fixtureUuid(NS, 404);
		const invoiceId = fixtureUuid(NS, 405);
		const batchId = fixtureUuid(NS, 406);
		const draftWithPayInvId = fixtureUuid(NS, 407);
		const draftWithPayBatchId = fixtureUuid(NS, 408);
		const issuedInvId = fixtureUuid(NS, 409);
		const issuedBatchId = fixtureUuid(NS, 410);
		const apptWithVisitId = fixtureUuid(NS, 411);
		const apptWithVisitBatchId = fixtureUuid(NS, 412);
		const apptFreeId = fixtureUuid(NS, 413);
		const apptFreeBatchId = fixtureUuid(NS, 414);
		const singleBatchId = fixtureUuid(NS, 415);
		const singleInvId = fixtureUuid(NS, 416);
		const singlePreItemId = fixtureUuid(NS, 417);
		const singleNewItemId = fixtureUuid(NS, 418);
		const badTitleItemId = fixtureUuid(NS, 419);
		const badTitleBatchId = fixtureUuid(NS, 420);

		await withFixtureTenant(ORG_UNDO, async (tx) => {
			await tx.insert(users).values({
				id: doctorId,
				organizationId: ORG_UNDO,
				fullName: "Врач Откатов",
				role: "doctor",
			});
			await tx.insert(patients).values({
				id: patientId,
				organizationId: ORG_UNDO,
				fullName: "Пациент Откатов",
				status: "active",
			});

			// Scenario 4a: batch undo deletes invoice + same-batch item, keeps pre-existing item with invoiceId=null
			await tx.insert(patientInvoices).values({
				id: invoiceId,
				organizationId: ORG_UNDO,
				patientId,
				totalPriceKopecks: 1_500_000n,
				status: "draft",
			});
			const [preItem] = await tx
				.insert(treatmentItems)
				.values({
					id: preExistingItemId,
					organizationId: ORG_UNDO,
					patientId,
					invoiceId,
					title: "Коронка (существовала до ИИ)",
					priceKopecks: 1_000_000n,
					unitPriceKopecks: 1_000_000n,
					discountKopecks: 0n,
				})
				.returning();
			const [batchItem] = await tx
				.insert(treatmentItems)
				.values({
					id: batchItemId,
					organizationId: ORG_UNDO,
					patientId,
					invoiceId,
					title: "Снимок (создан этим пакетом ИИ)",
					priceKopecks: 500_000n,
					unitPriceKopecks: 500_000n,
					discountKopecks: 0n,
				})
				.returning();
			const [invRow] = await tx
				.select()
				.from(patientInvoices)
				.where(eq(patientInvoices.id, invoiceId));
			assert.ok(preItem && batchItem && invRow);

			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: batchId,
				patientId,
				doctorId,
				toolName: "create_invoice_draft",
				actionSummaryRu: "Создан черновик счёта",
				entityType: "patient_invoices",
				entityId: invoiceId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectPatientInvoiceSnapshot(invRow),
			});
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: batchId,
				patientId,
				doctorId,
				toolName: "record_treatment",
				actionSummaryRu: "Добавлен снимок",
				entityType: "treatment_items",
				entityId: batchItemId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectTreatmentItemSnapshot(batchItem),
			});

			const batchRes = await executeBatchUndo(tx, ORG_UNDO, doctorId, batchId, "batch_strict");
			assert.equal(batchRes.revertedCount, 2);

			const [survivingPre] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, preExistingItemId));
			assert.ok(survivingPre, "Pre-existing treatment item MUST survive invoice undo");
			assert.equal(survivingPre.invoiceId, null, "Pre-existing item MUST be unlinked (invoiceId=null)");
			const deletedBatchItem = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, batchItemId));
			assert.equal(deletedBatchItem.length, 0, "Same-batch created item MUST be deleted");
			const deletedInv = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invoiceId));
			assert.equal(deletedInv.length, 0);

			// Scenario 4b: single-item invoice undo also unlinks pre-existing and deletes only same-batch item
			const [sInv] = await tx
				.insert(patientInvoices)
				.values({ id: singleInvId, organizationId: ORG_UNDO, patientId, totalPriceKopecks: 200_000n, status: "draft" })
				.returning();
			await tx.insert(treatmentItems).values({
				id: singlePreItemId,
				organizationId: ORG_UNDO,
				patientId,
				invoiceId: singleInvId,
				title: "Старая позиция",
				priceKopecks: 100_000n,
				unitPriceKopecks: 100_000n,
				discountKopecks: 0n,
			});
			const [sNewItem] = await tx
				.insert(treatmentItems)
				.values({
					id: singleNewItemId,
					organizationId: ORG_UNDO,
					patientId,
					invoiceId: singleInvId,
					title: "Новая позиция пакета",
					priceKopecks: 100_000n,
					unitPriceKopecks: 100_000n,
					discountKopecks: 0n,
				})
				.returning();
			assert.ok(sInv && sNewItem);
			const sInvLedgerId = await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: singleBatchId,
				patientId,
				doctorId,
				toolName: "create_invoice_draft",
				actionSummaryRu: "Черновик",
				entityType: "patient_invoices",
				entityId: singleInvId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectPatientInvoiceSnapshot(sInv),
			});
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: singleBatchId,
				patientId,
				doctorId,
				toolName: "record_treatment",
				actionSummaryRu: "Новая позиция",
				entityType: "treatment_items",
				entityId: singleNewItemId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectTreatmentItemSnapshot(sNewItem),
			});
			await executeSingleItemUndo(tx, ORG_UNDO, doctorId, singleBatchId, sInvLedgerId, "batch_strict");
			const [sPreAfter] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, singlePreItemId));
			assert.ok(sPreAfter);
			assert.equal(sPreAfter.invoiceId, null);
			const sNewAfter = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, singleNewItemId));
			assert.equal(sNewAfter.length, 0);

			// Scenario 4c: draft invoice with existing pending SBP/payment row AND issued invoice must block undo
			const [dPayInv] = await tx
				.insert(patientInvoices)
				.values({ id: draftWithPayInvId, organizationId: ORG_UNDO, patientId, totalPriceKopecks: 300_000n, status: "draft" })
				.returning();
			await tx.insert(payments).values({
				organizationId: ORG_UNDO,
				patientId,
				invoiceId: draftWithPayInvId,
				amountKopecks: 150_000n,
				method: "card",
				status: "planned",
				note: "pending SBP QR",
			});
			assert.ok(dPayInv);
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: draftWithPayBatchId,
				patientId,
				doctorId,
				toolName: "create_invoice_draft",
				actionSummaryRu: "Черновик с платежом",
				entityType: "patient_invoices",
				entityId: draftWithPayInvId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectPatientInvoiceSnapshot(dPayInv),
			});
			await assert.rejects(
				() => executeBatchUndo(tx, ORG_UNDO, doctorId, draftWithPayBatchId, "batch_strict"),
				(err: unknown) => err instanceof UndoConflictError && err.code === "InvoicePaymentLocked",
			);

			const [issInv] = await tx
				.insert(patientInvoices)
				.values({ id: issuedInvId, organizationId: ORG_UNDO, patientId, totalPriceKopecks: 300_000n, status: "issued" })
				.returning();
			assert.ok(issInv);
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: issuedBatchId,
				patientId,
				doctorId,
				toolName: "create_invoice_draft",
				actionSummaryRu: "Выставленный счёт",
				entityType: "patient_invoices",
				entityId: issuedInvId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectPatientInvoiceSnapshot(issInv),
			});
			const safeIssRes = await executeBatchUndo(tx, ORG_UNDO, doctorId, issuedBatchId, "batch_safe");
			assert.equal(safeIssRes.items[0]?.status, "locked_by_payment");

			// Scenario 4d: appointment undo blocks when visit linked; writes sync_tombstones when free
			const now = new Date("2026-12-20T10:00:00.000Z");
			const later = new Date("2026-12-20T10:30:00.000Z");
			const [apptWithVisit] = await tx
				.insert(appointments)
				.values({ id: apptWithVisitId, organizationId: ORG_UNDO, patientId, startsAt: now, endsAt: later, status: "planned" })
				.returning();
			await tx.insert(visits).values({ organizationId: ORG_UNDO, patientId, appointmentId: apptWithVisitId, status: "draft" });
			assert.ok(apptWithVisit);
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: apptWithVisitBatchId,
				patientId,
				doctorId,
				toolName: "create_appointment",
				actionSummaryRu: "Запись с визитом",
				entityType: "appointments",
				entityId: apptWithVisitId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectAppointmentSnapshot(apptWithVisit),
			});
			await assert.rejects(
				() => executeBatchUndo(tx, ORG_UNDO, doctorId, apptWithVisitBatchId, "batch_strict"),
				(err: unknown) => err instanceof UndoConflictError && err.code === "AppointmentHasVisitsLocked",
			);

			const freeStart = new Date("2026-12-20T12:00:00.000Z");
			const freeEnd = new Date("2026-12-20T12:30:00.000Z");
			const [apptFree] = await tx
				.insert(appointments)
				.values({ id: apptFreeId, organizationId: ORG_UNDO, patientId, startsAt: freeStart, endsAt: freeEnd, status: "planned" })
				.returning();
			assert.ok(apptFree);
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: apptFreeBatchId,
				patientId,
				doctorId,
				toolName: "create_appointment",
				actionSummaryRu: "Свободная запись",
				entityType: "appointments",
				entityId: apptFreeId,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectAppointmentSnapshot(apptFree),
			});
			const freeRes = await executeBatchUndo(tx, ORG_UNDO, doctorId, apptFreeBatchId, "batch_strict");
			assert.equal(freeRes.revertedCount, 1);
			const [tomb] = await tx
				.select()
				.from(syncTombstones)
				.where(
					and(
						eq(syncTombstones.organizationId, ORG_UNDO),
						eq(syncTombstones.entityKind, "appointment"),
						eq(syncTombstones.entityId, apptFreeId),
					),
				);
			assert.ok(tomb, "Appointment undo MUST write sync_tombstones row");

			// Scenario 4e: treatment_items update undo without valid before.title rejects instead of fabricating "Услуга"
			const [badItem] = await tx
				.insert(treatmentItems)
				.values({
					id: badTitleItemId,
					organizationId: ORG_UNDO,
					patientId,
					title: "Исходное имя",
					priceKopecks: 100_000n,
					unitPriceKopecks: 100_000n,
					discountKopecks: 0n,
				})
				.returning();
			assert.ok(badItem);
			const afterSnap = projectTreatmentItemSnapshot(badItem);
			await recordAiActionUndoEntry(tx, {
				organizationId: ORG_UNDO,
				undoBatchId: badTitleBatchId,
				patientId,
				doctorId,
				toolName: "record_treatment",
				actionSummaryRu: "Обновление позиции",
				entityType: "treatment_items",
				entityId: badTitleItemId,
				operationKind: "update",
				beforeSnapshot: { ...afterSnap, title: null },
				afterSnapshot: afterSnap,
			});
			await assert.rejects(
				() => executeBatchUndo(tx, ORG_UNDO, doctorId, badTitleBatchId, "batch_strict"),
				(err: unknown) => err instanceof UndoConflictError && err.code === "UndoStateDiverged",
			);
			assert.equal(
				computeUndoSnapshotHash(afterSnap).length,
				64,
			);
		});
	});
});

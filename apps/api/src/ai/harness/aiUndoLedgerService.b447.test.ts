import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { pool } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../tests/support/fixtureOrganizations.js";
import {
	executeSingleItemUndo,
	projectPatientInvoiceSnapshot,
	recordAiActionUndoEntry,
	UndoConflictError,
} from "./aiUndoLedgerService.js";

const ORG_ID = fixtureUuid("batch447UndoFiscalLock", 1);
const DOCTOR_ID = fixtureUuid("batch447UndoFiscalLock", 2);
const PATIENT_ID = fixtureUuid("batch447UndoFiscalLock", 3);

async function insertInvoiceAndUndoItem(params: {
	readonly status: "draft" | "issued" | "paid" | "refunded" | "voided";
	readonly totalPriceKopecks?: bigint;
}) {
	const invoiceId = generateUuidV7();
	const undoBatchId = generateUuidV7();
	return withTenantWriteCtx(ORG_ID, async (tx) => {
		const [inv] = await tx
			.insert(patientInvoices)
			.values({
				id: invoiceId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				totalPriceKopecks: params.totalPriceKopecks ?? 100000n,
				status: params.status,
				paidAt: params.status === "paid" ? new Date() : null,
			})
			.returning();
		assert.ok(inv);
		const ledgerItemId = await recordAiActionUndoEntry(tx, {
			organizationId: ORG_ID,
			undoBatchId,
			doctorId: DOCTOR_ID,
			patientId: PATIENT_ID,
			toolName: "create_invoice_draft",
			actionSummaryRu: "Черновик счёта",
			entityType: "patient_invoices",
			entityId: inv.id,
			operationKind: "insert",
			beforeSnapshot: null,
			afterSnapshot: projectPatientInvoiceSnapshot(inv),
		});
		return { invoiceId: inv.id, undoBatchId, ledgerItemId };
	});
}

describe("Batch447 — aiUndoLedgerService issued/refunded/voided & 11th fiscalized payment lock (PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Тест Batch447 Undo Fiscal",
					loginId: `b447-undo-${ORG_ID.slice(-6)}`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Тест B447",
					role: "doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Тест B447",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await pool.end();
	});

	it("1. detects 11th fiscalized payment via fiscalReceiptQueue without .limit(10) miss", async () => {
		const { invoiceId, undoBatchId, ledgerItemId } = await insertInvoiceAndUndoItem({
			status: "draft",
		});

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			for (let i = 0; i < 10; i += 1) {
				await tx.insert(payments).values({
					id: generateUuidV7(),
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					invoiceId,
					amountKopecks: 1000n,
					method: "card",
					status: "refunded",
				});
			}
			const eleventhPaymentId = generateUuidV7();
			await tx.insert(payments).values({
				id: eleventhPaymentId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				invoiceId,
				amountKopecks: 5000n,
				method: "cash",
				status: "paid",
			});
			await tx.insert(fiscalReceiptQueue).values({
				id: generateUuidV7(),
				organizationId: ORG_ID,
				paymentId: eleventhPaymentId,
				receiptType: "income",
				status: "printed",
				payloadJson: { totalKopecks: "5000" },
			});
		});

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await assert.rejects(
				() => executeSingleItemUndo(tx, ORG_ID, DOCTOR_ID, undoBatchId, ledgerItemId, "batch_strict"),
				(err: unknown) =>
					err instanceof UndoConflictError &&
					err.code === "InvoicePaymentLocked" &&
					err.message.includes("кассовый чек"),
			);
		});
	});

	it("2. detects 11th fiscalized payment via payments.fiscalReceiptNumber without .limit(10) miss", async () => {
		const { invoiceId, undoBatchId, ledgerItemId } = await insertInvoiceAndUndoItem({
			status: "draft",
		});

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			for (let i = 0; i < 10; i += 1) {
				await tx.insert(payments).values({
					id: generateUuidV7(),
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					invoiceId,
					amountKopecks: 1000n,
					method: "card",
					status: "refunded",
				});
			}
			await tx.insert(payments).values({
				id: generateUuidV7(),
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				invoiceId,
				amountKopecks: 5000n,
				method: "card",
				status: "paid",
				fiscalReceiptNumber: "FN-TEST-11",
			});
		});

		const safeRes = await withTenantWriteCtx(ORG_ID, (tx) =>
			executeSingleItemUndo(tx, ORG_ID, DOCTOR_ID, undoBatchId, ledgerItemId, "batch_safe"),
		);
		assert.equal(safeRes.items[0]?.status, "locked_by_payment");
		assert.ok(safeRes.items[0]?.messageRu.includes("кассовый чек"));
	});

	it("3. reports honest messages for issued, refunded, and voided invoices instead of 'Счёт оплачен'", async () => {
		const issuedCase = await insertInvoiceAndUndoItem({ status: "issued" });
		const refundedCase = await insertInvoiceAndUndoItem({ status: "refunded" });
		const voidedCase = await insertInvoiceAndUndoItem({ status: "voided" });

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await assert.rejects(
				() => executeSingleItemUndo(tx, ORG_ID, DOCTOR_ID, issuedCase.undoBatchId, issuedCase.ledgerItemId, "batch_strict"),
				(err: unknown) =>
					err instanceof UndoConflictError &&
					err.message.includes("выставлен") &&
					!err.message.includes("оплачен"),
			);
			await assert.rejects(
				() => executeSingleItemUndo(tx, ORG_ID, DOCTOR_ID, refundedCase.undoBatchId, refundedCase.ledgerItemId, "batch_strict"),
				(err: unknown) =>
					err instanceof UndoConflictError &&
					err.message.includes("возврат") &&
					!err.message.includes("оплачен"),
			);
			await assert.rejects(
				() => executeSingleItemUndo(tx, ORG_ID, DOCTOR_ID, voidedCase.undoBatchId, voidedCase.ledgerItemId, "batch_strict"),
				(err: unknown) =>
					err instanceof UndoConflictError &&
					err.message.includes("аннулирован") &&
					!err.message.includes("оплачен"),
			);
		});
	});
});

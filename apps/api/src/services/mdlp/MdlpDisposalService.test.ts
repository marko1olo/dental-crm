import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import { mdlpItems, mdlpOutboxTable } from "../../db/schema.js";
import { mdlpDisposalService } from "./index.js";

describe("MdlpDisposalService Tests", () => {
	const testOrgId = "a0000000-0000-4000-8000-000000000001";

	test("mdlpDisposalService rejects empty items array in disposeBatch", async () => {
		await assert.rejects(
			() => mdlpDisposalService.disposeBatch(testOrgId, { items: [] }),
			/Не указаны медикаменты/,
		);
	});

	test("mdlpDisposalService scans and recognizes anesthetics", async () => {
		const raw =
			"010340093000001421SEPT00000001\x1d17280531\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234";
		const scanResult = await mdlpDisposalService.scanBarcode(testOrgId, raw, true);

		assert.strictEqual(scanResult.parsed.isValid, true);
		assert.strictEqual(scanResult.parsed.recognizedDrug?.id, "septanest-1-100000");
		assert.strictEqual(scanResult.isRegistered, true);
		assert.strictEqual(scanResult.status, "in_stock");
	});

	test("mdlpDisposalService writes off medication under Schema 10560", async () => {
		const raw =
			"010404671900001221UBIS00000001\x1d17280531\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234";
		// Тест идемпотентен на постоянной базе: guard повторного выбытия (F3, M-2)
		// честно блокирует SGTIN, уже выведенный прошлым прогоном, — свои строки
		// mdlp_items/mdlp_outbox тест убирает ДО выбытия, а не обходит guard.
		// Outbox-строка ссылается на organizations (FK), поэтому тенант сеется явно.
		await withTenantWriteCtx(testOrgId, async (tx) => {
			await tx.execute(sql`INSERT INTO organizations (id, name) VALUES (${testOrgId}::uuid, 'MDLP Disposal Test Org') ON CONFLICT (id) DO NOTHING`);
			await tx
				.delete(mdlpOutboxTable)
				.where(and(eq(mdlpOutboxTable.organizationId, testOrgId), eq(mdlpOutboxTable.documentType, "552")));
			await tx
				.delete(mdlpItems)
				.where(and(eq(mdlpItems.organizationId, testOrgId), eq(mdlpItems.sgtin, "04046719000012UBIS00000001")));
		});
		const disposeRes = await mdlpDisposalService.disposeSingle(testOrgId, {
			rawBarcode: raw,
			costRub: 420,
			docNum: "DISP-001",
			docDate: "2026-08-25",
			reason: "Анестезия при лечении пульпита",
		});

		assert.strictEqual(disposeRes.success, true);
		assert.strictEqual(disposeRes.disposedCount, 1);
		assert.strictEqual(disposeRes.schema10560Document.actionId, 10560);
		assert(disposeRes.schema10560Document.xmlContent.includes('action_id="10560"'));
		assert(disposeRes.schema10560Document.xmlContent.includes("<cost>420.00</cost>"));
	});
});

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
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

	test("mdlpDisposalService writes off medication under Schema 531 by default (no hardware RV)", async () => {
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
				.where(
					and(
						eq(mdlpOutboxTable.organizationId, testOrgId),
						inArray(mdlpOutboxTable.documentType, ["531", "10531", "552"]),
					),
				);
			await tx
				.delete(mdlpItems)
				.where(
					and(
						eq(mdlpItems.organizationId, testOrgId),
						inArray(mdlpItems.sgtin, ["04046719000012UBIS00000001", "03664798000016RV0000000001"]),
					),
				);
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
		assert.strictEqual(disposeRes.schemaCode, "531");
		assert.strictEqual(disposeRes.schemaDocument.actionId, 531);
		assert.strictEqual(disposeRes.schemaDocument.withdrawalType, 1);
		assert(disposeRes.schemaDocument.xmlContent.includes('<health_care_emergency_withdrawal action_id="531">'));
		assert(disposeRes.schemaDocument.xmlContent.includes("<cost>420.00</cost>"));

		// Hardware Registrar (non-UUID serial ID) routes to canonical Schema 10531 without 22P02 UUID crash
		const rvRaw =
			"010366479800001621RV0000000001\x1d17280531\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234";
		const rvRes = await mdlpDisposalService.disposeBatch(testOrgId, {
			registrarDeviceId: "RV-CLINIC-01",
			docNum: "DISP-RV-001",
			docDate: "2026-08-25",
			items: [{ rawBarcode: rvRaw, costKopecks: 12550 }],
		});
		assert.strictEqual(rvRes.success, true);
		assert.strictEqual(rvRes.schemaCode, "10531");
		assert.strictEqual(rvRes.schemaDocument.actionId, 10531);
		assert(rvRes.schemaDocument.xmlContent.includes('<health_care_withdrawal action_id="10531">'));
		assert(rvRes.schemaDocument.xmlContent.includes("<registrar_id>RV-CLINIC-01</registrar_id>"));
		assert(rvRes.schemaDocument.xmlContent.includes("<cost>125.50</cost>"));
	});
});

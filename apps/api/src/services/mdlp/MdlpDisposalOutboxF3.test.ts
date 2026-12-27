/**
 * F3 (досье R17, M-1/M-2): ручное пакетное выбытие МДЛП обязано
 * 1) атомарно ставить задачу в транзакционный outbox «Честный Знак» (каноническая Схема 531
 *    при отсутствии аппаратного РВ) В ТОЙ ЖЕ транзакции, что и бизнес-мутация;
 * 2) блокировать повторное выбытие того же SGTIN ДО складского списания
 *    (двойной скан одного DataMatrix не списывает склад дважды).
 *
 * Прогон по живой PostgreSQL 18 (как в CI tests-api): fixture-клиника сеется
 * через withFixtureTenant, уборка — purgeFixtureOrganizations по каталогу базы.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import { inventoryItems, mdlpOutboxTable } from "../../db/schema.js";
import { mdlpItems } from "../../db/schema.js";
import { mdlpDisposalService } from "../../services/mdlp/index.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../tests/support/fixtureOrganizations.js";

const NAMESPACE = "MdlpDisposalOutboxF3";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const ITEM_ID = fixtureUuid(NAMESPACE, 2);

// Валидный GS1 DataMatrix (GTIN 04046719000012 — корректная контрольная сумма),
// тот же шаблон, что в MdlpDisposalService.test.ts
const RAW_BARCODE =
	"010404671900001221UBIS00000001\x1d17280531\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234";
const SGTIN = "04046719000012UBIS00000001";

async function seedFixtureClinic(): Promise<void> {
	await withFixtureTenant(ORG_ID, async (tx) => {
		await tx.execute(sql`INSERT INTO organizations (id, name) VALUES (${ORG_ID}::uuid, 'F3 MDLP Outbox Fixture') ON CONFLICT (id) DO NOTHING`);
		await tx.insert(inventoryItems).values({
			id: ITEM_ID,
			organizationId: ORG_ID,
			name: "Артикаин ДС 40 мг/мл (F3)",
			barcode: "04046719000012",
			currentQty: "10",
			stockQuantity: "10",
		});
	});
}

describe("MdlpDisposalService.disposeBatch — транзакционный outbox и guard повторного выбытия (F3, R17 M-1/M-2)", () => {
	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_ID]);
			await seedFixtureClinic();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				console.log("SKIP: база недоступна");
				return;
			}
			throw err;
		}
	});

	after(async () => {
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch {
			// уборка после падения не должна маскировать исходный результат теста
		}
	});

	test("первое выбытие SGTIN пишет строку в mdlp_outbox в той же транзакции (M-1)", async () => {
		const res = await mdlpDisposalService.disposeSingle(ORG_ID, {
			rawBarcode: RAW_BARCODE,
			docNum: "F3-OUTBOX-1",
			docDate: "2026-12-16",
			reason: "Оказание медицинской помощи (F3)",
		});

		assert.equal(res.success, true);
		assert.equal(res.disposedCount, 1);

		const [outboxRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.organizationId, ORG_ID)),
		);

		assert.ok(outboxRow, "строка mdlp_outbox обязана существовать после выбытия");
		assert.equal(outboxRow.mdlpSchemaCode, "531");
		assert.equal(outboxRow.status, "pending");

		const payload = outboxRow.payload as {
			schemaCode?: string;
			schemaDoc?: { xmlContent?: string };
		};
		assert.equal(payload.schemaCode, "531");
		assert.ok(
			payload.schemaDoc?.xmlContent?.includes('<health_care_emergency_withdrawal action_id="531">'),
			"payload обязан нести XML Схемы 531 для отправки в ЦРПТ",
		);

		const [disposedRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(mdlpItems)
				.where(and(eq(mdlpItems.organizationId, ORG_ID), eq(mdlpItems.sgtin, SGTIN))),
		);
		assert.equal(disposedRow?.status, "disposed");
	});

	test("повторное выбытие того же SGTIN блокируется ДО складского списания (M-2)", async () => {
		const stockBefore = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ stockQuantity: inventoryItems.stockQuantity })
				.from(inventoryItems)
				.where(eq(inventoryItems.id, ITEM_ID)),
		);

		await assert.rejects(
			() =>
				mdlpDisposalService.disposeSingle(ORG_ID, {
					rawBarcode: RAW_BARCODE,
					docNum: "F3-OUTBOX-2",
					docDate: "2026-12-16",
					reason: "Повторный скан того же DataMatrix",
				}),
			/Повторное выбытие заблокировано/,
		);

		const [stockAfter] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ stockQuantity: inventoryItems.stockQuantity })
				.from(inventoryItems)
				.where(eq(inventoryItems.id, ITEM_ID)),
		);
		assert.ok(stockAfter, "ожидалась запись складского остатка после повторного выбытия");

		assert.equal(
			stockAfter.stockQuantity,
			stockBefore[0]?.stockQuantity,
			"складской остаток не должен измениться при заблокированном повторном выбытии",
		);

		// Дубль-задачи в outbox нет: idempotencyKey + guard не пускают вторую строку
		const outboxRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: mdlpOutboxTable.id })
				.from(mdlpOutboxTable)
				.where(eq(mdlpOutboxTable.organizationId, ORG_ID)),
		);
		assert.equal(outboxRows.length, 1);
	});
});

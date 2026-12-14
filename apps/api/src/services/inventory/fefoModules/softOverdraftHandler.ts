/**
 * @file softOverdraftHandler.ts
 * Закон Soft Negative Stock (Мандаты 8e, 8n): мягкий овердрафт при нехватке остатка
 * и фоновое автосоздание позиций без блокировки клинического процесса врача.
 */

import { and, asc, eq } from "drizzle-orm";
import { inventoryItems } from "../../../db/schema/inventory.js";
import type { DbTransaction } from "./types.js";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Обеспечивает наличие карточки номенклатуры при мягком списании (Мандат 8n).
 */
export async function ensureInventoryItemForDeduction(
	tx: DbTransaction,
	organizationId: string,
	inventoryItemId: string,
	allowOverdraft = true,
): Promise<typeof inventoryItems.$inferSelect> {
	let [inv] = await tx
		.select()
		.from(inventoryItems)
		.where(
			and(
				eq(inventoryItems.id, inventoryItemId),
				eq(inventoryItems.organizationId, organizationId),
			),
		)
		.orderBy(asc(inventoryItems.id))
		.limit(1)
		.for("update");

	if (!inv) {
		const isUuid = UUID_REGEX.test(inventoryItemId);
		const [created] = await tx
			.insert(inventoryItems)
			.values({
				...(isUuid ? { id: inventoryItemId } : {}),
				organizationId,
				name: `Материал ${inventoryItemId}`,
				stockQuantity: "0",
				currentQty: "0",
				criticalThreshold: "0",
				unitCostKopecks: 0n,
				pricePerUnitKopecks: 0n,
			})
			.returning();
		if (created) {
			inv = created;
		}
	}

	if (!inv) {
		const [fallback] = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.id, inventoryItemId),
					eq(inventoryItems.organizationId, organizationId),
				),
			);
		if (fallback) {
			inv = fallback;
		} else {
			throw new Error(`Не удалось инициализировать складскую позицию с ID ${inventoryItemId}.`);
		}
	}

	return inv;
}

/**
 * Рассчитывает закрытие накопленного технического дефицита при поступлении новой партии.
 */
export function resolveDeficitOnReceipt(currentStockQuantity: number, receivedQuantity: number) {
	const deficit = currentStockQuantity < 0 ? Math.abs(currentStockQuantity) : 0;
	const remainingInBatch = Math.max(0, Number((receivedQuantity - deficit).toFixed(3)));
	const isDepletedByDeficit = remainingInBatch <= 0;

	return {
		deficit,
		remainingInBatch,
		isDepletedByDeficit,
		newStock: Number((currentStockQuantity + receivedQuantity).toFixed(3)),
	};
}

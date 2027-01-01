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

export class InventoryItemNotFoundError extends Error {
	readonly statusCode = 404;

	constructor(inventoryItemId: string) {
		super(
			`Складская позиция (${inventoryItemId}) не найдена в текущей клинике. Проверьте выбор материала или оприходуйте накладную.`,
		);
		this.name = "InventoryItemNotFoundError";
	}
}

/**
 * Находит карточку номенклатуры в рамках текущей организации для мягкого списания (Мандат 8n).
 * Не создаёт карточки «Материал <uuid>» при чужом или несуществующем PK.
 */
export async function ensureInventoryItemForDeduction(
	tx: DbTransaction,
	organizationId: string,
	inventoryItemId: string,
	_allowOverdraft = true,
): Promise<typeof inventoryItems.$inferSelect> {
	if (!UUID_REGEX.test(inventoryItemId)) {
		throw new InventoryItemNotFoundError(inventoryItemId);
	}
	const [inv] = await tx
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
		throw new InventoryItemNotFoundError(inventoryItemId);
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

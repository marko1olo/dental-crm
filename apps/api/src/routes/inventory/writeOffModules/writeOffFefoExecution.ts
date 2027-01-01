/**
 * writeOffFefoExecution.ts — Layer 2 / Layer 3: FEFO-партионное списание (Мандат 8b, <= 110L).
 * Реализует Мандаты 8e, 8k, 8n (Doctor Autonomy, Zero Dead-Ends, Soft Overdraft).
 */

import { and, asc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { resolveCostKopecks } from "@dental/shared";
import { inventoryItems } from "../../../db/schema.js";
import { fefoStockService, type FefoDeductionResult } from "../../../services/inventory/fefoStockService.js";
import { requireSafeKopecksNumber } from "../procedureRuleRoutes.js";
import type { inventoryDeductItemSchema } from "../types.js";
import type { DatabaseTransaction } from "./writeOffValidation.js";

export { handleDeductRequest } from "./writeOffFefoParties.js";

export interface FefoBatchDeductionParams {
	organizationId: string;
	items: Array<z.infer<typeof inventoryDeductItemSchema>>;
	commonReason?: string | undefined;
	visitId?: string | undefined;
	allowOverdraftDefault?: boolean | undefined;
	effectiveUserId: string | null;
}

export class InventoryItemNotMatchedError extends Error {
	readonly code = "InventoryItemNotMatched";
	readonly statusCode = 404;
	readonly requestedName: string;

	constructor(requestedName: string) {
		super(
			`Материал «${requestedName}» не найден на складе. Выберите позицию из каталога или передайте createIfMissing: true.`,
		);
		this.name = "InventoryItemNotMatchedError";
		this.requestedName = requestedName;
	}
}

export async function executeFefoBatchDeduction(
	tx: DatabaseTransaction,
	params: FefoBatchDeductionParams,
): Promise<Array<FefoDeductionResult>> {
	const { organizationId, items, commonReason, visitId, allowOverdraftDefault = true, effectiveUserId } = params;
	const results: Array<FefoDeductionResult> = [];

	// Детерминированная сортировка перед FOR UPDATE локами исключает взаимные блокировки PostgreSQL (40P01)
	const sortedItems = [...items].sort((a, b) => {
		const keyA = a.inventoryItemId || a.id || a.itemId || a.name || a.itemName || "";
		const keyB = b.inventoryItemId || b.id || b.itemId || b.name || b.itemName || "";
		return keyA.localeCompare(keyB);
	});

	for (const item of sortedItems) {
		let itemId = item.inventoryItemId || item.id || item.itemId;

		const searchName = (item.name || item.itemName || "").trim();
		if (!itemId && searchName) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:inventory_item:${searchName.toLowerCase()}`}, 0))`,
			);
			const [found] = await tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, organizationId), sql`lower(${inventoryItems.name}) = lower(${searchName})`))
				.orderBy(asc(inventoryItems.id))
				.limit(1)
				.for("update");

			if (found) {
				itemId = found.id;
			} else {
				if (item.createIfMissing !== true) {
					throw new InventoryItemNotMatchedError(searchName);
				}
				const resolvedUnitCostKopecks = requireSafeKopecksNumber(
					resolveCostKopecks(item.unitCostKopecks, item.unitCostRub),
					"unitCostKopecks",
				);
				const [created] = await tx
					.insert(inventoryItems)
					.values({
						organizationId,
						name: searchName,
						stockQuantity: "0",
						currentQty: "0",
						criticalThreshold: null,
						unitCostKopecks: BigInt(resolvedUnitCostKopecks),
						pricePerUnitKopecks: BigInt(resolvedUnitCostKopecks),
					})
					.returning({ id: inventoryItems.id });
				if (created) itemId = created.id;
			}
		}

		if (!itemId) {
			throw new Error(`Не удалось определить позицию склада для «${item.name || "не указано"}»`);
		}

		const res = await fefoStockService.deductFefo(tx, {
			organizationId,
			inventoryItemId: itemId,
			requiredQty: item.quantity,
			allowOverdraft: item.allowOverdraft ?? allowOverdraftDefault,
			notes: item.reason || item.notes || commonReason || "Списание со склада у кресла (FEFO)",
			userId: effectiveUserId,
			visitId: visitId || null,
			transactionType: "treatment_consumable",
		});
		results.push(res);
	}

	return results;
}

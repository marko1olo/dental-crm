/**
 * @file fefoDeductionCore.ts
 * Основная логика списания FEFO, расчет дефицита и обновление баланса карточки (Мандат 8b).
 */

import { and, eq } from "drizzle-orm";
import { onTenantTxCommit } from "../../../db/rls.js";
import { inventoryItems } from "../../../db/schema/inventory.js";
import { selectActiveBatchesForFefo, findNextActiveBatchInfo } from "../fefo/batchSelector.js";
import type { DbTransaction, DeductFefoParams, FefoDeductionResult } from "./types.js";
import { ensureInventoryItemForDeduction } from "./softOverdraftHandler.js";
import { flushInventoryTransactions, type InventoryTransactionInsert } from "./auditLogging.js";
import { deductFromActiveBatches } from "./fefoBatchDeductor.js";
import { resolveDeficitAndOverdraft } from "./fefoDeficitResolver.js";
import { wsBroker } from "../../websocketBroker.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";

const logger = createApiLogger("fefoDeductionCore");

export async function deductFefo(
	tx: DbTransaction,
	params: DeductFefoParams,
): Promise<FefoDeductionResult> {
	const {
		organizationId,
		inventoryItemId,
		requiredQty,
		warehouseId,
		visitId,
		userId,
		// Овердрафт не является дефолтом: клинические пути передают true осознанно
		// (Мандат 8n), складские ручные пути получают отказ (InsufficientStockError).
		allowOverdraft = false,
		notes,
		transactionType = "treatment_consumable",
		metadata,
	} = params;

	if (requiredQty <= 0) {
		return {
			inventoryItemId,
			inventoryItemName: "",
			requiredQty: 0,
			deductedQty: 0,
			batchesUsed: [],
			transactionIds: [],
			isOverdraft: false,
			deficitQty: 0,
		};
	}

	const inv = await ensureInventoryItemForDeduction(tx, organizationId, inventoryItemId, allowOverdraft);
	const activeBatches = await selectActiveBatchesForFefo(tx, { organizationId, inventoryItemId, warehouseId });

	const { needed, batchesUsed, batchTransactions } = await deductFromActiveBatches(tx, {
		organizationId,
		itemId: inv.id,
		activeBatches,
		requiredQty,
		warehouseId: warehouseId ?? null,
		visitId: visitId ?? null,
		userId: userId ?? null,
		transactionType,
		notes: notes ?? null,
		defaultUnitCostKopecks: inv.unitCostKopecks,
		metadata: metadata ?? null,
	});

	const currentStock = Number(inv.stockQuantity ?? inv.currentQty ?? 0);
	const newStock = Number((currentStock - requiredQty).toFixed(4));

	const { additionalTransactions, isOverdraft, deficitQty, warning, purchaseOrderDraft } = resolveDeficitAndOverdraft({
		inv,
		needed,
		currentStock,
		requiredQty,
		allowOverdraft,
		organizationId,
		visitId: visitId ?? null,
		warehouseId: warehouseId ?? null,
		transactionType,
		userId: userId ?? null,
		notes: notes ?? null,
		metadata: metadata ?? null,
	});

	const transactionsToInsert: InventoryTransactionInsert[] = [...batchTransactions, ...additionalTransactions];
	const nextActiveBatch = await findNextActiveBatchInfo(tx, organizationId, inv.id);

	await tx
		.update(inventoryItems)
		.set({
			stockQuantity: String(newStock),
			currentQty: String(newStock),
			lotNumber: nextActiveBatch ? nextActiveBatch.batchNumber : (newStock <= 0 ? null : inv.lotNumber),
			expirationDate: nextActiveBatch ? nextActiveBatch.expirationDate : (newStock <= 0 ? null : inv.expirationDate),
			updatedAt: new Date(),
		})
		.where(and(eq(inventoryItems.id, inv.id), eq(inventoryItems.organizationId, organizationId)));

	const transactionIds = await flushInventoryTransactions(tx, transactionsToInsert);

	const isNegative = newStock < 0;
	const finalWarning = warning ?? (isNegative ? `Внимание: допущен технический перерасход (остаток ${newStock} ед.). Требуется пополнение.` : undefined);

	if (isOverdraft || isNegative) {
		onTenantTxCommit(() => {
			try {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "INVENTORY_DEFICIT_ALERT",
					payload: {
						inventoryItemId: inv.id,
						inventoryItemName: inv.name,
						currentStock: newStock,
						deficitQty: deficitQty > 0 ? deficitQty : Math.abs(newStock),
						unit: inv.unit ?? "шт",
						visitId: visitId ?? null,
						warning: finalWarning,
						purchaseOrder: purchaseOrderDraft ?? null,
					},
				});
			} catch (wsErr: unknown) {
				// Неблокирующий алерт снабженца (Мандат 8aa)
				logger.warn({ err: safeLogError(wsErr), organizationId, inventoryItemId: inv.id }, "Non-blocking inventory deficit broadcast failed");
			}
		});
	}

	return {
		inventoryItemId: inv.id,
		inventoryItemName: inv.name,
		requiredQty,
		deductedQty: requiredQty,
		batchesUsed,
		transactionIds,
		isOverdraft: isOverdraft || isNegative,
		deficitQty: deficitQty > 0 ? deficitQty : (isNegative ? Math.abs(newStock) : 0),
		isNegativeStock: isNegative,
		requiresReplenishment: newStock <= 0,
		warning: finalWarning,
		purchaseOrder: purchaseOrderDraft ?? null,
	};
}

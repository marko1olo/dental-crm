/**
 * @file fefoDeductionCore.ts
 * Основная логика списания FEFO, расчет дефицита и обновление баланса карточки (Мандат 8b).
 */

import { convertInventoryUnit } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { onTenantTxCommit } from "../../../db/rls.js";
import { inventoryItems } from "../../../db/schema/inventory.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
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
		unit,
		unitsPerPack,
		warehouseId,
		visitId,
		userId,
		allowOverdraft = true,
		notes,
		transactionType = "treatment_consumable",
		metadata,
		now,
		prelockedItem,
		clinicTimeZone: providedClinicTimeZone,
	} = params;

	if (!Number.isFinite(requiredQty) || requiredQty <= 0) {
		throw new RangeError("Количество списываемого материала должно быть положительным числом.");
	}
	if (unitsPerPack != null && (!Number.isFinite(unitsPerPack) || unitsPerPack <= 0)) {
		throw new RangeError("Коэффициент пересчёта упаковки (unitsPerPack) должен быть больше 0.");
	}

	const inv =
		prelockedItem &&
		prelockedItem.id === inventoryItemId &&
		prelockedItem.organizationId === organizationId
			? prelockedItem
			: await ensureInventoryItemForDeduction(tx, organizationId, inventoryItemId, allowOverdraft);

	const storedPackageMultiplier = Number(inv.packageMultiplier ?? 1);
	const effectiveMultiplier =
		unitsPerPack != null
			? unitsPerPack
			: Number.isFinite(storedPackageMultiplier) && storedPackageMultiplier > 0
				? storedPackageMultiplier
				: 1;

	const normalizedRequiredQty =
		unit && inv.unit
			? Number(
					convertInventoryUnit(requiredQty, unit, inv.unit, {
						packageMultiplier: effectiveMultiplier,
					}).toFixed(3),
				)
			: Number(requiredQty.toFixed(3));

	if (!Number.isFinite(normalizedRequiredQty) || normalizedRequiredQty <= 0) {
		throw new RangeError("Пересчитанное количество для списания должно быть больше 0.");
	}

	const tz =
		providedClinicTimeZone !== undefined
			? providedClinicTimeZone
			: await clinicTimeZone(organizationId, tx);
	const referenceNow = now ?? new Date();
	const activeBatches = await selectActiveBatchesForFefo(tx, {
		organizationId,
		inventoryItemId: inv.id,
		warehouseId,
		timeZone: tz,
		now: referenceNow,
	});

	const { needed, batchesUsed, batchTransactions, nextActiveBatch: deductedNextActiveBatch } =
		await deductFromActiveBatches(tx, {
		organizationId,
		itemId: inv.id,
		activeBatches,
		requiredQty: normalizedRequiredQty,
		warehouseId: warehouseId ?? null,
		visitId: visitId ?? null,
		userId: userId ?? null,
		transactionType,
		notes: notes ?? null,
		defaultUnitCostKopecks: inv.unitCostKopecks,
		metadata: metadata ?? null,
		timeZone: tz,
		now: referenceNow,
	});

	const currentStock = Number(inv.stockQuantity ?? inv.currentQty ?? 0);
	const newStock = Number((currentStock - normalizedRequiredQty).toFixed(3));

	const { additionalTransactions, isOverdraft, deficitQty, warning, purchaseOrderDraft } = resolveDeficitAndOverdraft({
		inv,
		needed,
		currentStock,
		requiredQty: normalizedRequiredQty,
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
	const nextActiveBatch = warehouseId
		? await findNextActiveBatchInfo(tx, organizationId, inv.id, tz, referenceNow)
		: deductedNextActiveBatch;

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
	const finalWarning = warning ?? (isNegative ? `Остаток ушёл в минус (${newStock} ед.) — приём не блокируется. Внесите приход для пополнения.` : undefined);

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
		requiredQty: normalizedRequiredQty,
		deductedQty: normalizedRequiredQty,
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

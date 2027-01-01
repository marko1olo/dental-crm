/**
 * @file batchReceiving.ts
 * Оприходование партий медикаментов и расходников, закрытие технического дефицита (Мандат 8b).
 */

import { convertInventoryUnit, rublesToKopecks } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { inventoryItems, stockBatches } from "../../../db/schema/inventory.js";
import type { DbTransaction, ReceiveBatchInput } from "./types.js";
import { validateAndNormalizeBatch } from "./batchValidationAndLabeling.js";
import { resolveDeficitOnReceipt } from "./softOverdraftHandler.js";
import { buildReceiptTransaction, flushInventoryTransactions } from "./auditLogging.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";

export async function receiveBatch(
	tx: DbTransaction,
	input: ReceiveBatchInput,
): Promise<typeof stockBatches.$inferSelect> {
	const {
		organizationId,
		inventoryItemId,
		warehouseId,
		quantity,
		unit,
		unitsPerPack,
		purchasePricePerUnit,
		purchasePricePerUnitKopecks,
		userId,
		notes,
	} = input;

	if (!Number.isFinite(quantity) || quantity <= 0) {
		throw new RangeError("Количество приходуемой партии должно быть положительным числом.");
	}
	if (unitsPerPack != null && (!Number.isFinite(unitsPerPack) || unitsPerPack <= 0)) {
		throw new RangeError("Количество базовых единиц в упаковке (unitsPerPack) должно быть больше 0.");
	}
	if (purchasePricePerUnit != null && (!Number.isFinite(purchasePricePerUnit) || purchasePricePerUnit < 0)) {
		throw new RangeError("Закупочная цена партии не может быть отрицательной.");
	}
	if (
		purchasePricePerUnitKopecks != null &&
		(typeof purchasePricePerUnitKopecks === "bigint"
			? purchasePricePerUnitKopecks < 0n
			: !Number.isSafeInteger(purchasePricePerUnitKopecks) || purchasePricePerUnitKopecks < 0)
	) {
		throw new RangeError("Закупочная цена партии в копейках должна быть неотрицательным целым числом.");
	}

	const tz = await clinicTimeZone(organizationId, tx);
	const batchMeta = validateAndNormalizeBatch({
		rawBatchNumber: input.batchNumber,
		rawExpirationDate: input.expirationDate,
		rawManufactureDate: input.manufactureDate ?? null,
		rawBarcode: input.barcode ?? null,
		timeZone: tz,
	});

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
		throw new Error(`Материал с ID ${inventoryItemId} не найден.`);
	}

	const storedMultiplier = Number(inv.packageMultiplier ?? 1);
	const effectiveMultiplier =
		unitsPerPack != null
			? unitsPerPack
			: Number.isFinite(storedMultiplier) && storedMultiplier > 0
				? storedMultiplier
				: 1;

	const baseQuantity =
		unit && inv.unit
			? Number(
					convertInventoryUnit(quantity, unit, inv.unit, {
						packageMultiplier: effectiveMultiplier,
					}).toFixed(3),
				)
			: unitsPerPack != null
				? Number((quantity * unitsPerPack).toFixed(3))
				: Number(quantity.toFixed(3));

	if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) {
		throw new RangeError("Итоговое количество приходуемой партии в базовых единицах должно быть больше 0.");
	}

	const currentStock = Number(inv.stockQuantity ?? inv.currentQty ?? 0);
	const { deficit, remainingInBatch, isDepletedByDeficit, newStock } =
		resolveDeficitOnReceipt(currentStock, baseQuantity);

	const resolvedUnitCostKopecksBig =
		purchasePricePerUnitKopecks != null
			? BigInt(purchasePricePerUnitKopecks)
			: purchasePricePerUnit != null
				? BigInt(rublesToKopecks(purchasePricePerUnit))
				: (inv.unitCostKopecks ?? 0n);
	requireSafeKopecksNumber(resolvedUnitCostKopecksBig, "purchasePricePerUnitKopecks");
	const purchasePriceKopecks = resolvedUnitCostKopecksBig;

	const [createdBatch] = await tx
		.insert(stockBatches)
		.values({
			organizationId,
			warehouseId: warehouseId ?? null,
			inventoryItemId,
			batchNumber: batchMeta.batchNumber,
			expirationDate: batchMeta.expirationDate,
			manufactureDate: batchMeta.manufactureDate ?? null,
			initialQty: String(baseQuantity),
			remainingQty: String(remainingInBatch),
			purchasePricePerUnit:
				purchasePricePerUnit != null ? String(purchasePricePerUnit) : null,
			purchasePricePerUnitKopecks: purchasePriceKopecks,
			status: isDepletedByDeficit ? "depleted" : "active",
			barcode: batchMeta.barcode,
		})
		.returning();

	if (!createdBatch) {
		throw new Error("Не удалось сохранить партию в базе данных.");
	}

	const expirationUnknown =
		batchMeta.expirationUnknown || input.expirationUnknown === true;

	const shouldUpdateCardDate =
		!isDepletedByDeficit &&
		!expirationUnknown &&
		(!inv.expirationDate || batchMeta.expirationDate < inv.expirationDate);

	await tx
		.update(inventoryItems)
		.set({
			stockQuantity: String(newStock),
			currentQty: String(newStock),
			lotNumber:
				shouldUpdateCardDate && batchMeta.batchNumber
					? batchMeta.batchNumber
					: inv.lotNumber,
			expirationDate: shouldUpdateCardDate ? batchMeta.expirationDate : inv.expirationDate,
			unitCostKopecks: resolvedUnitCostKopecksBig,
			pricePerUnitKopecks:
				purchasePricePerUnitKopecks != null || purchasePricePerUnit != null
					? resolvedUnitCostKopecksBig
					: inv.pricePerUnitKopecks,
			updatedAt: new Date(),
		})
		.where(and(eq(inventoryItems.id, inv.id), eq(inventoryItems.organizationId, organizationId)));

	const receiptTx = buildReceiptTransaction({
		organizationId,
		itemId: inv.id,
		batchId: createdBatch.id,
		warehouseId: warehouseId ?? null,
		quantity: baseQuantity,
		unitCostKopecks: resolvedUnitCostKopecksBig,
		userId: userId ?? null,
		notes: expirationUnknown
			? `${notes ? `${notes} • ` : ""}Срок годности не указан`
			: (notes ?? null),
		closedDeficit: deficit,
		...(expirationUnknown ? { metadata: { expirationUnknown: true } } : {}),
	});

	await flushInventoryTransactions(tx, [receiptTx]);
	return createdBatch;
}

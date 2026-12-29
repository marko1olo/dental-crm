/**
 * unifiedStockDeductionEngine.ts — Layer 2: SSOT Stock Deduction Engine with Soft Negative Stock.
 * Complies with Mandates 8e, 8n (Solo Doctor & Small Clinic), and 8aa (Zero Blocking Alarms).
 */

import { parseStrictFiniteNumber } from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import { inventoryItems } from "../../db/schema.js";
import { fefoStockService } from "../inventory/fefoStockService.js";
import type { DbExecutor } from "./types.js";
import { resolveOrAutoCreateItems } from "./unifiedItemResolver.js";
import type {
	UnifiedDeductedItemRecord,
	UnifiedStockDeductionParams,
	UnifiedStockDeductionResult,
} from "./unifiedStockDeductionTypes.js";

export async function executeUnifiedStockDeduction(
	tx: DbExecutor,
	params: UnifiedStockDeductionParams,
): Promise<UnifiedStockDeductionResult> {
	const {
		organizationId,
		items,
		transactionType,
		visitId = null,
		userId = null,
		notes = null,
		reasonPrefix = "Списание со склада",
		metadata,
		idempotencyKey,
		successMessageTemplate,
	} = params;

	const resolved = await resolveOrAutoCreateItems(tx, organizationId, items);
	if (resolved.length === 0) {
		return { success: true, isOverdraft: false, deductedItems: [], warnings: [], message: "Нет позиций для списания." };
	}

	const sortedResolved = [...resolved].sort((a, b) => a.item.id.localeCompare(b.item.id));
	const sortedIds = Array.from(new Set(sortedResolved.map((r) => r.item.id)));
	const lockedRows = await tx
		.select()
		.from(inventoryItems)
		.where(and(inArray(inventoryItems.id, sortedIds), eq(inventoryItems.organizationId, organizationId)))
		.orderBy(asc(inventoryItems.id))
		.for("update");

	const lockedMap = new Map(lockedRows.map((r) => [r.id, r]));
	const runningStockById = new Map<string, number>();
	for (const row of lockedRows) {
		runningStockById.set(
			row.id,
			parseStrictFiniteNumber(row.stockQuantity ?? row.currentQty) ?? 0,
		);
	}
	const deductedItems: UnifiedDeductedItemRecord[] = [];
	const warnings: string[] = [];
	let hasOverdraft = false;

	for (const target of sortedResolved) {
		const inv = lockedMap.get(target.item.id);
		if (!inv) continue;

		const baseStock = runningStockById.get(inv.id) ?? 0;
		const deductQty = Number(target.qty);
		if (!Number.isFinite(deductQty) || deductQty <= 0) {
			continue;
		}
		const safeDeductQty = deductQty;
		const itemLabel = target.label || inv.name;
		const idemTag = idempotencyKey ? ` [idempotencyKey:${idempotencyKey}]` : "";
		const txNote = notes
			? `${notes}${idemTag}`
			: `${reasonPrefix} (${itemLabel})${idemTag}`;

		const fefoRes = await fefoStockService.deductFefo(tx, {
			organizationId,
			inventoryItemId: inv.id,
			requiredQty: safeDeductQty,
			visitId,
			userId,
			allowOverdraft: true,
			transactionType: transactionType === "manual_writeoff" ? "manual_writeoff" : "treatment_consumable",
			notes: txNote,
		});

		const remainingStock = Number((baseStock - safeDeductQty).toFixed(4));
		runningStockById.set(inv.id, remainingStock);
		const isOverdraft = fefoRes.isOverdraft || Boolean(fefoRes.isNegativeStock);
		if (isOverdraft) {
			hasOverdraft = true;
			warnings.push(
				fefoRes.warning ||
					`Позиция «${inv.name}»: списано под операцию, требуется оприходование (остаток: ${remainingStock} ${inv.unit ?? "ед."}).`,
			);
		}

		deductedItems.push({
			itemId: inv.id,
			itemName: inv.name,
			quantity: target.qty,
			unit: inv.unit ?? "шт.",
			remainingStock,
			isOverdraft,
		});
	}

	const message = successMessageTemplate
		? successMessageTemplate(deductedItems.length, hasOverdraft)
		: `Списано позиций: ${deductedItems.length}${hasOverdraft ? " (часть ушла в минус — приём не заблокирован)" : ""}.`;

	return {
		success: true,
		isOverdraft: hasOverdraft,
		...(hasOverdraft ? { warning: "soft_overdraft" } : {}),
		deductedItems,
		warnings,
		message,
	};
}

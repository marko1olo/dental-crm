/**
 * inventoryStornoToolAction.ts — Extracted storno action for manage_inventory_and_lab (Mandate 8b).
 * Keeps full parity with POST /api/inventory/storno (`visitId`, `items`, `services`, `reason`, `notes`)
 * plus backward-compatible `transactionId` reversal, all strictly inside one tenant write TX.
 */

import { and, asc, eq, inArray } from "drizzle-orm";
import { withTenantWriteCtx } from "../../../db/rls.js";
import {
	inventoryItems,
	inventoryTransactions,
	stockBatches,
	visits,
} from "../../../db/schema.js";
import {
	resolveServiceStornoMaterials,
	type StornoMaterialTarget,
} from "../../../routes/inventory/storno/stornoAuditAndJournal.js";
import {
	findOrCreateStornoTargetItem,
	restoreStockAndBatchesForMaterial,
	type RestoredStornoItem,
	STORNO_DEDUCTION_TX_TYPES,
} from "../../../routes/inventory/storno/stornoBatchRestoration.js";
import {
	reverseVisitConsumablesTx,
	StornoDomainError,
} from "../../../routes/inventory/storno/stornoOperationHandlers.js";
import type { DentalToolContext } from "../types.js";
import {
	buildConflictOutcome,
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkTwoPhaseConfirmation,
} from "./domainToolGuards.js";

export interface InventoryStornoActionArgs {
	transactionId?: string | undefined;
	visitId?: string | undefined;
	items?: ReadonlyArray<{
		inventoryItemId?: string | undefined;
		name?: string | undefined;
		quantity: number;
	}> | undefined;
	services?: ReadonlyArray<{
		serviceId?: string | undefined;
		serviceCode?: string | undefined;
		title?: string | undefined;
		quantity: number;
	}> | undefined;
	reason: string;
	notes?: string | undefined;
	confirmed?: boolean | undefined;
}

export async function executeInventoryStornoAction(
	args: InventoryStornoActionArgs,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;
	const hasTransactionId = Boolean(args.transactionId);
	const hasVisitId = Boolean(args.visitId);
	const hasItems = Boolean(args.items && args.items.length > 0);
	const hasServices = Boolean(args.services && args.services.length > 0);

	if (!hasTransactionId && !hasVisitId && !hasItems && !hasServices) {
		return buildValidationOutcome(
			"Укажите visitId, items, services или transactionId для сторно складского списания.",
		);
	}
	if (hasTransactionId && (hasVisitId || hasItems || hasServices)) {
		return buildValidationOutcome(
			"Не смешивайте transactionId с visitId/items/services — передайте либо конкретную проводку transactionId, либо параметры сторно по визиту/материалам.",
		);
	}
	if (args.items?.some((it) => !it.inventoryItemId && !it.name)) {
		return buildValidationOutcome(
			"Для каждой позиции в items укажите inventoryItemId или name.",
		);
	}
	if (args.services?.some((srv) => !srv.serviceId && !srv.serviceCode && !srv.title)) {
		return buildValidationOutcome(
			"Для каждой услуги в services укажите serviceId, serviceCode или title.",
		);
	}

	const confirmTarget = args.transactionId
		? `сторно складской операции ${args.transactionId}`
		: args.visitId
			? `сторно списанных материалов по визиту ${args.visitId}`
			: `сторно складских материалов (${(args.items?.length ?? 0) + (args.services?.length ?? 0)} поз.)`;
	const guard = checkTwoPhaseConfirmation(
		args.confirmed,
		context,
		`${confirmTarget} (${args.reason})`,
	);
	if (guard) return guard;

	const effectiveUserId = context.userId ?? context.doctorId ?? null;
	return withTenantWriteCtx(orgId, async (tx) => {
		if (args.transactionId) {
			const [orig] = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.id, args.transactionId),
						eq(inventoryTransactions.organizationId, orgId),
					),
				)
				.orderBy(asc(inventoryTransactions.id))
				.for("update")
				.limit(1);
			if (!orig) {
				return buildNotFoundOutcome("Складская операция не найдена в текущей клинике.");
			}
			if (orig.transactionType === "storno") {
				return buildConflictOutcome("Нельзя сторнировать уже сторнирующую проводку.");
			}
			const origMeta = orig.metadata ?? {};
			if (origMeta.stornoed === true) {
				return buildConflictOutcome("Эта складская операция уже была сторнирована.");
			}
			const rawDelta = Number(orig.quantityChanged ?? orig.qty ?? 0);
			if (!Number.isFinite(rawDelta) || rawDelta === 0) {
				return buildValidationOutcome("У исходной операции отсутствует корректное количество для сторно.");
			}
			const reversalDelta = -rawDelta;
			const itemId = orig.inventoryItemId ?? orig.itemId;
			if (orig.batchId) {
				const [batch] = await tx
					.select()
					.from(stockBatches)
					.where(and(eq(stockBatches.id, orig.batchId), eq(stockBatches.organizationId, orgId)))
					.orderBy(asc(stockBatches.id))
					.for("update")
					.limit(1);
				if (batch) {
					const nextBatchQty = Number(batch.remainingQty ?? 0) + reversalDelta;
					await tx
						.update(stockBatches)
						.set({
							remainingQty: nextBatchQty.toFixed(3),
							status: nextBatchQty > 0 ? "active" : "depleted",
							updatedAt: new Date(),
						})
						.where(and(eq(stockBatches.id, batch.id), eq(stockBatches.organizationId, orgId)));
				}
			}
			let restoredItemSummary: RestoredStornoItem | null = null;
			if (itemId) {
				const [item] = await tx
					.select()
					.from(inventoryItems)
					.where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.organizationId, orgId)))
					.orderBy(asc(inventoryItems.id))
					.for("update")
					.limit(1);
				if (item) {
					const prevStock = Number(item.currentQty ?? item.stockQuantity ?? 0);
					const nextQty = prevStock + reversalDelta;
					await tx
						.update(inventoryItems)
						.set({
							currentQty: nextQty.toFixed(3),
							stockQuantity: nextQty.toFixed(3),
							updatedAt: new Date(),
						})
						.where(and(eq(inventoryItems.id, item.id), eq(inventoryItems.organizationId, orgId)));
					restoredItemSummary = {
						inventoryItemId: item.id,
						name: item.name,
						quantityRestored: Number(reversalDelta.toFixed(3)),
						previousStock: prevStock,
						newStock: Number(nextQty.toFixed(3)),
						overdraftCleared: prevStock < 0 && nextQty >= 0,
					};
				}
			}
			const [stornoTx] = await tx
				.insert(inventoryTransactions)
				.values({
					organizationId: orgId,
					itemId: itemId ?? null,
					inventoryItemId: itemId ?? null,
					batchId: orig.batchId ?? null,
					warehouseId: orig.warehouseId ?? null,
					visitId: orig.visitId ?? null,
					transactionType: "storno",
					qty: reversalDelta.toFixed(3),
					quantityChanged: reversalDelta.toFixed(3),
					unitCostKopecks: orig.unitCostKopecks,
					userId: effectiveUserId,
					notes: args.notes?.trim()
						? `${args.notes.trim()} (${args.reason})`
						: `Сторно ${orig.id}: ${args.reason}`,
					metadata: { reversedTransactionId: orig.id, reason: args.reason },
				})
				.returning({ id: inventoryTransactions.id });
			await tx
				.update(inventoryTransactions)
				.set({
					metadata: {
						...origMeta,
						stornoed: true,
						stornoTransactionId: stornoTx?.id ?? null,
					},
				})
				.where(and(eq(inventoryTransactions.id, orig.id), eq(inventoryTransactions.organizationId, orgId)));
			return {
				success: true,
				mode: "transaction",
				reversedTransactionId: orig.id,
				stornoTransactionId: stornoTx?.id ?? null,
				quantityDelta: Number(reversalDelta.toFixed(3)),
				stornoCount: restoredItemSummary ? 1 : 0,
				restoredItems: restoredItemSummary ? [restoredItemSummary] : [],
				message: `Выполнено сторно операции ${orig.id}: остаток скорректирован на ${reversalDelta.toFixed(3)}.`,
			};
		}

		if (args.visitId) {
			const [visit] = await tx
				.select({ id: visits.id })
				.from(visits)
				.where(and(eq(visits.id, args.visitId), eq(visits.organizationId, orgId)))
				.limit(1);
			if (!visit) {
				return buildNotFoundOutcome("Визит не найден в текущей клинике.");
			}
		}

		const explicitItemIds = Array.from(
			new Set(
				(args.items ?? [])
					.map((it) => it.inventoryItemId)
					.filter((id): id is string => Boolean(id)),
			),
		).sort();
		if (explicitItemIds.length > 0) {
			const existingItems = await tx
				.select({ id: inventoryItems.id })
				.from(inventoryItems)
				.where(
					and(
						inArray(inventoryItems.id, explicitItemIds),
						eq(inventoryItems.organizationId, orgId),
					),
				);
			const existingSet = new Set(existingItems.map((row) => row.id));
			if (explicitItemIds.some((id) => !existingSet.has(id))) {
				return buildNotFoundOutcome("Позиция склада не найдена в текущей клинике.");
			}
		}

		if (args.visitId && !hasItems && !hasServices) {
			let restoredItems: RestoredStornoItem[];
			try {
				const stornoRes = await reverseVisitConsumablesTx(tx, {
					organizationId: orgId,
					visitId: args.visitId,
					userId: effectiveUserId,
					reason: args.reason,
					...(args.notes !== undefined ? { notes: args.notes } : {}),
				});
				restoredItems = stornoRes.restoredItems;
			} catch (err) {
				if (err instanceof StornoDomainError) {
					return {
						success: false,
						code:
							err.statusCode === 404
								? "NOT_FOUND"
								: err.statusCode === 400
									? "VALIDATION_ERROR"
									: "CONFLICT",
						statusCode: err.statusCode,
						error: err.publicMessage,
						message: err.publicMessage,
						recoverable: true,
					};
				}
				throw err;
			}
			return {
				success: true,
				mode: "visit",
				visitId: args.visitId,
				stornoCount: restoredItems.length,
				restoredItems,
				message:
					restoredItems.length > 0
						? `Выполнено сторно списаний по визиту: возвращено позиций на склад — ${restoredItems.length}.`
						: "По этому визиту нет несторнированных списаний материалов.",
			};
		}

		const initialMaterials: StornoMaterialTarget[] = [];
		for (const it of args.items ?? []) {
			initialMaterials.push({
				inventoryItemId: it.inventoryItemId,
				name: it.name,
				quantity: it.quantity,
				serviceTitle: "Ручное сторно",
			});
		}
		for (const srv of args.services ?? []) {
			const resolved = await resolveServiceStornoMaterials(srv, orgId, tx);
			initialMaterials.push(...resolved);
		}

		const preferredBatchesByItem = new Map<string, Map<string, number>>();
		if (args.visitId) {
			const visitTxs = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, orgId),
						eq(inventoryTransactions.visitId, args.visitId),
					),
				)
				.orderBy(asc(inventoryTransactions.createdAt), asc(inventoryTransactions.id));
			for (const t of visitTxs) {
				const itId = t.itemId ?? t.inventoryItemId;
				if (!itId || !t.batchId) continue;
				const absQty = Math.abs(Number(t.quantityChanged ?? t.qty ?? 0));
				if (!Number.isFinite(absQty) || absQty <= 0) continue;
				if (t.transactionType === "storno") {
					const batchMap = preferredBatchesByItem.get(itId);
					if (batchMap) {
						const rem = Number(((batchMap.get(t.batchId) ?? 0) - absQty).toFixed(4));
						if (rem > 0) batchMap.set(t.batchId, rem);
						else batchMap.delete(t.batchId);
					}
				} else if (Number(t.quantityChanged ?? t.qty ?? 0) < 0 || STORNO_DEDUCTION_TX_TYPES.includes(t.transactionType)) {
					let batchMap = preferredBatchesByItem.get(itId);
					if (!batchMap) {
						batchMap = new Map<string, number>();
						preferredBatchesByItem.set(itId, batchMap);
					}
					batchMap.set(t.batchId, Number(((batchMap.get(t.batchId) ?? 0) + absQty).toFixed(4)));
				}
			}
		}

		const sortedMaterials = [...initialMaterials].sort((a, b) =>
			(a.inventoryItemId || a.name || "")
				.toLowerCase()
				.localeCompare((b.inventoryItemId || b.name || "").toLowerCase()),
		);
		const sortedItemIds = Array.from(
			new Set(sortedMaterials.map((m) => m.inventoryItemId).filter((id): id is string => Boolean(id))),
		).sort();
		const prelockedMap = new Map<string, typeof inventoryItems.$inferSelect>();
		if (sortedItemIds.length > 0) {
			const prelocked = await tx
				.select()
				.from(inventoryItems)
				.where(and(inArray(inventoryItems.id, sortedItemIds), eq(inventoryItems.organizationId, orgId)))
				.orderBy(asc(inventoryItems.id))
				.for("update");
			for (const row of prelocked) prelockedMap.set(row.id, row);
		}

		const restoredItems: RestoredStornoItem[] = [];
		for (const material of sortedMaterials) {
			if (!material.quantity || material.quantity <= 0) continue;
			const targetItem = await findOrCreateStornoTargetItem(tx, orgId, material, prelockedMap);
			if (!targetItem) continue;
			const restored = await restoreStockAndBatchesForMaterial(tx, {
				organizationId: orgId,
				targetItem,
				material,
				safeVisitId: args.visitId ?? null,
				effectiveUserId,
				reason: args.reason,
				notes: args.notes,
				preferredBatchesByItem,
				prelockedMap,
			});
			restoredItems.push(restored);
		}

		return {
			success: true,
			mode: args.visitId ? "visit_materials" : "materials",
			...(args.visitId ? { visitId: args.visitId } : {}),
			stornoCount: restoredItems.length,
			restoredItems,
			message:
				restoredItems.length > 0
					? `Выполнено сторно материалов: возвращено позиций на склад — ${restoredItems.length}.`
					: "Нет материалов для возврата на склад.",
		};
	});
}

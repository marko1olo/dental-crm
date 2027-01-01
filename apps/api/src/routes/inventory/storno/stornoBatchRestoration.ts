/**
 * stornoBatchRestoration.ts — Deadlock-free locking and FEFO batch restoration
 * for storno operations (Mandates 8b, 8e, 8n, 8v).
 */

import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import {
	kopecksToNumericString,
	resolveCostKopecks,
	resolveValidIanaTimeZone,
	toExactKopecks,
} from "@dental/shared";
import { isExpiredInClinicTimeZone } from "@dental/shared/time/clinicTime";
import type { TenantDb } from "../../../db/rls.js";
import {
	inventoryItems,
	inventoryTransactions,
	stockBatches,
} from "../../../db/schema.js";
import { resolveUnknownExpirationPlaceholder } from "../../../services/inventory/fefoStockService.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	buildStornoJournalNote,
	type StornoMaterialTarget,
} from "./stornoAuditAndJournal.js";
import { InventoryItemNotMatchedError } from "../writeOffModules/writeOffFefoExecution.js";
import { chunkBatchRows } from "../../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

export interface RestoredStornoItem {
	inventoryItemId: string;
	name: string;
	quantityRestored: number;
	previousStock: number;
	newStock: number;
	overdraftCleared: boolean;
}

interface PreferredBatchAllocation {
	batchId: string | null;
	qty: number;
}

export const STORNO_DEDUCTION_TX_TYPES = [
	"auto_deduct",
	"emergency_overdraft",
	"treatment_consumable",
	"usage",
	"write_off",
	"manual_writeoff",
	"shift_batch_deduction",
];

const NON_RESTORABLE_BATCH_STATUSES = new Set(["quarantine", "expired", "recalled"]);

export function resolveRestoredBatchStatus(
	batch: Pick<typeof stockBatches.$inferSelect, "status" | "expirationDate">,
	newRemainingQty: number,
	timeZone: string,
	now: Date,
): string {
	const currentStatus = (batch.status ?? "").trim().toLowerCase();
	if (NON_RESTORABLE_BATCH_STATUSES.has(currentStatus)) {
		return batch.status;
	}
	if (newRemainingQty <= 0) {
		return batch.status;
	}
	if (currentStatus === "depleted" || currentStatus === "active") {
		if (batch.expirationDate && isExpiredInClinicTimeZone(batch.expirationDate, timeZone, now)) {
			return "expired";
		}
		return "active";
	}
	return batch.status;
}

export async function findOrCreateStornoTargetItem(
	tx: TenantDb,
	organizationId: string,
	m: StornoMaterialTarget,
	prelockedMap: Map<string, typeof inventoryItems.$inferSelect>,
): Promise<typeof inventoryItems.$inferSelect | undefined> {
	let targetItem = m.inventoryItemId ? prelockedMap.get(m.inventoryItemId) : undefined;

	if (!targetItem && m.inventoryItemId) {
		const [found] = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.id, m.inventoryItemId),
					eq(inventoryItems.organizationId, organizationId),
				),
			)
			.orderBy(asc(inventoryItems.id))
			.for("update");
		targetItem = found;
		if (targetItem) prelockedMap.set(targetItem.id, targetItem);
	}

	if (!targetItem && m.name?.trim()) {
		const searchName = m.name.trim();
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:inventory_item:${searchName.toLowerCase()}`}, 0))`,
		);
		const [foundByName] = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.organizationId, organizationId),
					sql`lower(${inventoryItems.name}) = lower(${searchName})`,
				),
			)
			.orderBy(asc(inventoryItems.id))
			.limit(1)
			.for("update");
		targetItem = foundByName;
	}

	if (!targetItem) {
		throw new InventoryItemNotMatchedError(
			m.name?.trim() || m.inventoryItemId || "не указано",
		);
	}

	return targetItem;
}

export async function restoreStockAndBatchesForMaterial(
	tx: TenantDb,
	params: {
		organizationId: string;
		targetItem: typeof inventoryItems.$inferSelect;
		material: StornoMaterialTarget;
		safeVisitId: string | null;
		effectiveUserId: string | null;
		reason?: string | undefined;
		notes?: string | undefined;
		idempotencyKey?: string | undefined;
		stornoRequestFingerprint?: string | undefined;
		preferredBatchesByItem: Map<string, Map<string, number>>;
		prelockedMap: Map<string, typeof inventoryItems.$inferSelect>;
	},
): Promise<RestoredStornoItem> {
	const {
		organizationId,
		targetItem: initialTarget,
		material: m,
		safeVisitId,
		effectiveUserId,
		reason,
		notes,
		idempotencyKey,
		stornoRequestFingerprint,
		preferredBatchesByItem,
		prelockedMap,
	} = params;

	const prevStock = Number(initialTarget.stockQuantity ?? initialTarget.currentQty ?? 0);
	const newStock = Number((prevStock + m.quantity).toFixed(4));
	const wasOverdraft = prevStock < 0;
	const overdraftCleared = wasOverdraft && newStock >= 0;

	await tx
		.update(inventoryItems)
		.set({
			stockQuantity: String(newStock),
			currentQty: String(newStock),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(inventoryItems.id, initialTarget.id),
				eq(inventoryItems.organizationId, organizationId),
			),
		);

	const targetItem = {
		...initialTarget,
		stockQuantity: String(newStock),
		currentQty: String(newStock),
	};
	prelockedMap.set(targetItem.id, targetItem);

	const itemUnitCostKopecks = resolveCostKopecks(
		targetItem.unitCostKopecks,
		undefined,
		targetItem.pricePerUnitKopecks,
		targetItem.pricePerUnit,
	);
	const resolvedUnitCostRub =
		itemUnitCostKopecks > 0n
			? kopecksToNumericString(toExactKopecks(itemUnitCostKopecks))
			: targetItem.pricePerUnit ?? "0";

	let remainingToRestore = Number(m.quantity);
	const restoredBatchAllocations: PreferredBatchAllocation[] = [];
	const unknownExpBatchIds = new Set<string>();
	const itemPreferredBatches = preferredBatchesByItem.get(targetItem.id);
	const restoreNow = new Date();
	let cachedClinicTz: string | null = null;
	const getClinicTz = async (): Promise<string> => {
		if (cachedClinicTz === null) {
			cachedClinicTz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
		}
		return cachedClinicTz;
	};

	if (itemPreferredBatches && itemPreferredBatches.size > 0) {
		const tz = await getClinicTz();
		const preferredIds = Array.from(itemPreferredBatches.keys()).sort();
		const originalBatches: Array<typeof stockBatches.$inferSelect> = [];
		for (const chunkIds of chunkBatchRows(preferredIds)) {
			const lockedChunk = await tx
				.select()
				.from(stockBatches)
				.where(
					and(
						eq(stockBatches.organizationId, organizationId),
						eq(stockBatches.inventoryItemId, targetItem.id),
						inArray(stockBatches.id, chunkIds),
					),
				)
				.orderBy(asc(stockBatches.id))
				.for("update");
			originalBatches.push(...lockedChunk);
		}

		const batchUpdates: Array<{ id: string; remainingQty: string; status: string }> = [];
		for (const origBatch of originalBatches) {
			if (remainingToRestore <= 0) break;
			const maxForBatch = itemPreferredBatches.get(origBatch.id) ?? 0;
			if (maxForBatch <= 0) continue;
			const takeRestore = Math.min(remainingToRestore, maxForBatch);
			if (takeRestore <= 0) continue;
			const currentBatchRemaining = Number(origBatch.remainingQty ?? 0);
			const newBatchRemaining = Number((currentBatchRemaining + takeRestore).toFixed(3));
			batchUpdates.push({
				id: origBatch.id,
				remainingQty: String(newBatchRemaining),
				status: resolveRestoredBatchStatus(origBatch, newBatchRemaining, tz, restoreNow),
			});
			restoredBatchAllocations.push({ batchId: origBatch.id, qty: takeRestore });
			const leftOnBatch = Number((maxForBatch - takeRestore).toFixed(4));
			if (leftOnBatch > 0) itemPreferredBatches.set(origBatch.id, leftOnBatch);
			else itemPreferredBatches.delete(origBatch.id);
			remainingToRestore = Number((remainingToRestore - takeRestore).toFixed(4));
		}

		const batchUpdateNow = new Date();
		if (batchUpdates.length === 1 && batchUpdates[0]) {
			const upd = batchUpdates[0];
			await tx
				.update(stockBatches)
				.set({
					remainingQty: upd.remainingQty,
					status: upd.status,
					updatedAt: batchUpdateNow,
				})
				.where(
					and(
						eq(stockBatches.id, upd.id),
						eq(stockBatches.organizationId, organizationId),
					),
				);
		} else if (batchUpdates.length > 1) {
			for (const chunk of chunkBatchRows(batchUpdates)) {
				const valuesSql = sql.join(
					chunk.map(
						(u) => sql`(${u.id}::uuid, ${u.remainingQty}::numeric(10,3), ${u.status}::text)`,
					),
					sql`, `,
				);
				await tx.execute(sql`
					UPDATE stock_batches AS sb
					SET
						remaining_qty = v.remaining_qty,
						status = v.status,
						updated_at = ${batchUpdateNow}
					FROM (VALUES ${valuesSql}) AS v(id, remaining_qty, status)
					WHERE sb.id = v.id
						AND sb.organization_id = ${organizationId}::uuid
				`);
			}
		}
	}

	if (remainingToRestore > 0) {
		// Exclude quarantine/expired/recalled batches in fallback so healthy returned stock is never trapped.
		const [existingBatch] = await tx
			.select()
			.from(stockBatches)
			.where(
				and(
					eq(stockBatches.organizationId, organizationId),
					eq(stockBatches.inventoryItemId, targetItem.id),
					notInArray(stockBatches.status, [...NON_RESTORABLE_BATCH_STATUSES]),
				),
			)
			.orderBy(desc(stockBatches.updatedAt), asc(stockBatches.id))
			.limit(1)
			.for("update");

		if (existingBatch) {
			const tz = await getClinicTz();
			const currentBatchRemaining = Number(existingBatch.remainingQty ?? 0);
			const newBatchRemaining = Number((currentBatchRemaining + remainingToRestore).toFixed(3));
			await tx
				.update(stockBatches)
				.set({
					remainingQty: String(newBatchRemaining),
					status: resolveRestoredBatchStatus(existingBatch, newBatchRemaining, tz, restoreNow),
					updatedAt: restoreNow,
				})
				.where(
					and(
						eq(stockBatches.id, existingBatch.id),
						eq(stockBatches.organizationId, organizationId),
					),
				);
			restoredBatchAllocations.push({ batchId: existingBatch.id, qty: remainingToRestore });
		} else {
			const tz = await getClinicTz();
			const explicitItemExp = targetItem.expirationDate?.trim() || "";
			const expirationUnknown = explicitItemExp.length === 0;
			// PG18 schema constraint: stock_batches.batch_number (text NOT NULL) stores "" when omitted;
			// stock_batches.expiration_date (date NOT NULL) uses a TZ-aware placeholder flagged via expirationUnknown (ZERO DDL).
			const defaultExpDate =
				explicitItemExp || resolveUnknownExpirationPlaceholder(tz, restoreNow);
			const initialBatchStatus =
				explicitItemExp && isExpiredInClinicTimeZone(explicitItemExp, tz, restoreNow)
					? "expired"
					: "active";
			const [createdBatch] = await tx
				.insert(stockBatches)
				.values({
					organizationId,
					inventoryItemId: targetItem.id,
					batchNumber: (targetItem.lotNumber ?? "").trim(),
					expirationDate: defaultExpDate,
					initialQty: String(remainingToRestore),
					remainingQty: String(remainingToRestore),
					purchasePricePerUnit: resolvedUnitCostRub,
					purchasePricePerUnitKopecks: itemUnitCostKopecks,
					status: initialBatchStatus,
				})
				.returning();
			if (createdBatch?.id) {
				restoredBatchAllocations.push({ batchId: createdBatch.id, qty: remainingToRestore });
				if (expirationUnknown) {
					unknownExpBatchIds.add(createdBatch.id);
				}
			}
		}
	}

	const allocations =
		restoredBatchAllocations.length > 0
			? restoredBatchAllocations
			: [{ batchId: null, qty: m.quantity }];

	const baseNote = buildStornoJournalNote({
		customNote: notes,
		reason,
		serviceTitle: m.serviceTitle,
		quantity: m.quantity,
		unitName: targetItem.unit ?? undefined,
	});

	const txRowsToInsert: Array<typeof inventoryTransactions.$inferInsert> = allocations.map((alloc) => {
		const isUnknownExp = Boolean(alloc.batchId && unknownExpBatchIds.has(alloc.batchId));
		const meta: Record<string, unknown> = {};
		if (idempotencyKey) meta.stornoIdempotencyKey = idempotencyKey;
		if (stornoRequestFingerprint) meta.stornoRequestFingerprint = stornoRequestFingerprint;
		if (isUnknownExp) meta.expirationUnknown = true;
		return {
			organizationId,
			itemId: targetItem.id,
			inventoryItemId: targetItem.id,
			batchId: alloc.batchId || null,
			visitId: safeVisitId ?? null,
			quantityChanged: String(alloc.qty),
			qty: String(alloc.qty),
			unitCostKopecks: BigInt(itemUnitCostKopecks),
			transactionType: "storno",
			isOverdraft: false,
			metadata: Object.keys(meta).length > 0 ? meta : null,
			notes: baseNote,
			userId: effectiveUserId,
		};
	});
	for (const chunk of chunkBatchRows(txRowsToInsert)) {
		await tx.insert(inventoryTransactions).values(chunk);
	}

	return {
		inventoryItemId: targetItem.id,
		name: targetItem.name,
		quantityRestored: m.quantity,
		previousStock: prevStock,
		newStock,
		overdraftCleared,
	};
}

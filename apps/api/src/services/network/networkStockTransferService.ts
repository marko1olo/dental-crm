import {
	formatShortEntityCode,
	parseStrictFiniteNumber,
	type CreateStockTransferBody,
	type ReceiveStockTransferBody,
} from "@dental/shared";
import { and, asc, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
	encodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import type { TenantDb } from "../../db/rls.js";
import {
	branchStockTransferItems,
	branchStockTransfers,
	clinics,
	interBranchClearingEntries,
	inventoryItems,
	inventoryTransactions,
	organizations,
	stockBatches,
	warehouses,
} from "../../db/schema.js";
import {
	NetworkDomainError,
	resolveClinicLegalInnInTx,
	toExactIntKopecks,
} from "./networkHelpers.js";

function parseQtyNum(raw: string | null | undefined): number {
	if (!raw) return 0;
	return parseStrictFiniteNumber(raw) ?? 0;
}

function formatQty3(qty: number): string {
	return Math.max(0, qty).toFixed(3);
}

async function resolveClinicWarehouseIdInTx(
	tx: TenantDb,
	organizationId: string,
	clinicId: string,
	explicitWarehouseId: string | undefined,
): Promise<string> {
	if (explicitWarehouseId) {
		const [warehouse] = await tx
			.select({ id: warehouses.id, clinicId: warehouses.clinicId })
			.from(warehouses)
			.where(
				and(
					eq(warehouses.organizationId, organizationId),
					eq(warehouses.id, explicitWarehouseId),
				),
			)
			.limit(1);
		if (!warehouse) {
			throw new NetworkDomainError(
				404,
				"WarehouseNotFound",
				`Склад ${explicitWarehouseId} не найден.`,
			);
		}
		if (warehouse.clinicId && warehouse.clinicId !== clinicId) {
			throw new NetworkDomainError(
				400,
				"WarehouseClinicMismatch",
				`Склад ${explicitWarehouseId} привязан к другому филиалу.`,
			);
		}
		return warehouse.id;
	}

	const clinicWarehouses = await tx
		.select({
			id: warehouses.id,
			clinicId: warehouses.clinicId,
			isDefault: warehouses.isDefault,
		})
		.from(warehouses)
		.where(
			and(
				eq(warehouses.organizationId, organizationId),
				eq(warehouses.clinicId, clinicId),
				eq(warehouses.status, "active"),
			),
		)
		.orderBy(desc(warehouses.isDefault), asc(warehouses.id));

	if (clinicWarehouses[0]) {
		return clinicWarehouses[0].id;
	}

	const [clinicRow] = await tx
		.select({ name: clinics.name })
		.from(clinics)
		.where(
			and(
				eq(clinics.organizationId, organizationId),
				eq(clinics.id, clinicId),
			),
		)
		.limit(1);

	const [created] = await tx
		.insert(warehouses)
		.values({
			organizationId,
			clinicId,
			name: `Склад (${clinicRow?.name ?? "филиал"})`,
			status: "active",
			isDefault: true,
		})
		.returning({ id: warehouses.id });

	if (!created) {
		throw new Error("Не удалось инициализировать склад филиала.");
	}
	return created.id;
}

export async function createStockTransferInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		body: CreateStockTransferBody;
	},
) {
	const { fromClinicId, toClinicId, fromWarehouseId, toWarehouseId, notes, items } =
		params.body;

	if (fromClinicId === toClinicId) {
		throw new NetworkDomainError(
			400,
			"SameClinicTransfer",
			"Перемещение склада возможно только между разными филиалами.",
		);
	}

	const foundClinics = await tx
		.select({ id: clinics.id })
		.from(clinics)
		.where(
			and(
				eq(clinics.organizationId, params.organizationId),
				inArray(clinics.id, [fromClinicId, toClinicId]),
			),
		)
		.orderBy(asc(clinics.id));

	if (foundClinics.length !== 2) {
		throw new NetworkDomainError(
			404,
			"ClinicNotFound",
			"Один из филиалов перемещения не найден.",
		);
	}

	const resolvedFromWarehouseId = await resolveClinicWarehouseIdInTx(
		tx,
		params.organizationId,
		fromClinicId,
		fromWarehouseId,
	);
	const resolvedToWarehouseId = await resolveClinicWarehouseIdInTx(
		tx,
		params.organizationId,
		toClinicId,
		toWarehouseId,
	);

	const itemIds = Array.from(new Set(items.map((i) => i.inventoryItemId))).sort();
	const catalogItems = await tx
		.select({
			id: inventoryItems.id,
			unitCostKopecks: inventoryItems.unitCostKopecks,
			pricePerUnitKopecks: inventoryItems.pricePerUnitKopecks,
		})
		.from(inventoryItems)
		.where(
			and(
				eq(inventoryItems.organizationId, params.organizationId),
				inArray(inventoryItems.id, itemIds),
			),
		)
		.orderBy(asc(inventoryItems.id));

	if (catalogItems.length !== itemIds.length) {
		const foundSet = new Set(catalogItems.map((i) => i.id));
		const missingId = itemIds.find((id) => !foundSet.has(id));
		throw new NetworkDomainError(
			404,
			"InventoryItemNotFound",
			`Позиция склада ${missingId ?? ""} не найдена.`,
		);
	}

	const costMap = new Map<string, number>();
	for (const cat of catalogItems) {
		const unitCost = toExactIntKopecks(cat.unitCostKopecks);
		const fallbackCost = toExactIntKopecks(cat.pricePerUnitKopecks);
		costMap.set(cat.id, unitCost > 0 ? unitCost : fallbackCost);
	}

	const [transfer] = await tx
		.insert(branchStockTransfers)
		.values({
			organizationId: params.organizationId,
			fromClinicId,
			toClinicId,
			fromWarehouseId: resolvedFromWarehouseId,
			toWarehouseId: resolvedToWarehouseId,
			status: "draft",
			notes: notes ?? null,
			createdByUserId: params.actorUserId,
		})
		.returning();

	if (!transfer) {
		throw new Error("Не удалось создать черновик перемещения склада.");
	}

	const insertedItems = await tx
		.insert(branchStockTransferItems)
		.values(
			items.map((item) => ({
				organizationId: params.organizationId,
				transferId: transfer.id,
				inventoryItemId: item.inventoryItemId,
				lotNumber: item.lotNumber ?? null,
				expiresAt: item.expiresAt ?? null,
				unitCostKopecks: BigInt(costMap.get(item.inventoryItemId) ?? 0),
				qtyDispatched: formatQty3(item.qtyDispatched),
			})),
		)
		.returning();

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "branch_stock_transfer",
			entityId: transfer.id,
			action: "create_stock_transfer",
			actorUserId: params.actorUserId,
			reason: `Создан черновик межфилиального перемещения (${insertedItems.length} поз.)`,
		},
		tx,
	);

	return formatTransferResponse(transfer, insertedItems);
}

export async function dispatchStockTransferInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		transferId: string;
		notes?: string | undefined;
	},
) {
	const [transfer] = await tx
		.select()
		.from(branchStockTransfers)
		.where(
			and(
				eq(branchStockTransfers.organizationId, params.organizationId),
				eq(branchStockTransfers.id, params.transferId),
			),
		)
		.orderBy(asc(branchStockTransfers.id))
		.for("update");

	if (!transfer) {
		throw new NetworkDomainError(
			404,
			"StockTransferNotFound",
			`Перемещение ${params.transferId} не найдено.`,
		);
	}
	if (transfer.status !== "draft") {
		throw new NetworkDomainError(
			409,
			"InvalidTransferState",
			`Отгрузка возможна только из статуса draft (текущий статус: ${transfer.status}).`,
		);
	}

	const lockedLines = await tx
		.select()
		.from(branchStockTransferItems)
		.where(
			and(
				eq(branchStockTransferItems.organizationId, params.organizationId),
				eq(branchStockTransferItems.transferId, transfer.id),
			),
		)
		.orderBy(asc(branchStockTransferItems.id))
		.for("update");

	if (lockedLines.length === 0) {
		throw new NetworkDomainError(
			400,
			"EmptyStockTransfer",
			"В перемещении отсутствуют позиции.",
		);
	}

	const itemIds = Array.from(
		new Set(lockedLines.map((line) => line.inventoryItemId)),
	).sort();

	// Блокируем карточки номенклатуры и партии в порядке id ASC (защита от 40P01)
	const lockedInventory = await tx
		.select()
		.from(inventoryItems)
		.where(
			and(
				eq(inventoryItems.organizationId, params.organizationId),
				inArray(inventoryItems.id, itemIds),
			),
		)
		.orderBy(asc(inventoryItems.id))
		.for("update");
	const inventoryMap = new Map(lockedInventory.map((i) => [i.id, i]));

	const lockedBatches = await tx
		.select()
		.from(stockBatches)
		.where(
			and(
				eq(stockBatches.organizationId, params.organizationId),
				inArray(stockBatches.inventoryItemId, itemIds),
				eq(stockBatches.status, "active"),
				sql`${stockBatches.remainingQty} > 0`,
			),
		)
		.orderBy(asc(stockBatches.id))
		.for("update");

	const batchRemaining = new Map<string, number>();
	for (const b of lockedBatches) {
		batchRemaining.set(b.id, parseQtyNum(b.remainingQty));
	}

	const updatedDispatchedItems: Array<typeof branchStockTransferItems.$inferSelect> = [];
	const itemTotalsToDeduct = new Map<string, number>();

	for (const line of lockedLines) {
		let needed = parseQtyNum(line.qtyDispatched);
		if (needed <= 0) continue;

		const candidateBatches = lockedBatches
			.filter((b) => {
				if (b.inventoryItemId !== line.inventoryItemId) return false;
				if ((batchRemaining.get(b.id) ?? 0) <= 0.0001) return false;
				if (line.lotNumber && b.batchNumber !== line.lotNumber) return false;
				if (line.expiresAt && b.expirationDate !== line.expiresAt) return false;
				if (
					transfer.fromWarehouseId &&
					b.warehouseId &&
					b.warehouseId !== transfer.fromWarehouseId
				) {
					return false;
				}
				return true;
			})
			.sort((a, b) => {
				const aWarehouseBoost =
					transfer.fromWarehouseId && a.warehouseId === transfer.fromWarehouseId
						? 0
						: 1;
				const bWarehouseBoost =
					transfer.fromWarehouseId && b.warehouseId === transfer.fromWarehouseId
						? 0
						: 1;
				if (aWarehouseBoost !== bWarehouseBoost) {
					return aWarehouseBoost - bWarehouseBoost;
				}
				const expCmp = a.expirationDate.localeCompare(b.expirationDate);
				if (expCmp !== 0) return expCmp;
				const createdCmp = a.createdAt.getTime() - b.createdAt.getTime();
				if (createdCmp !== 0) return createdCmp;
				return a.id.localeCompare(b.id);
			});

		const allocations: Array<{
			batch: typeof stockBatches.$inferSelect;
			takeQty: number;
		}> = [];

		for (const batch of candidateBatches) {
			if (needed <= 0.0001) break;
			const avail = batchRemaining.get(batch.id) ?? 0;
			if (avail <= 0.0001) continue;
			const takeQty = Math.min(avail, needed);
			batchRemaining.set(batch.id, avail - takeQty);
			needed = Math.max(0, needed - takeQty);
			allocations.push({ batch, takeQty });
		}

		if (needed > 0.0001) {
			const itemTitle =
				inventoryMap.get(line.inventoryItemId)?.name ?? line.inventoryItemId;
			throw new NetworkDomainError(
				409,
				"InsufficientBatchStock",
				`Недостаточно активных партий (FEFO) по позиции «${itemTitle}» для отгрузки.`,
			);
		}

		let firstAssigned = false;
		for (const alloc of allocations) {
			const unitCostKop = Number(alloc.batch.purchasePricePerUnitKopecks);
			const effectiveCostKop =
				unitCostKop > 0 ? unitCostKop : toExactIntKopecks(line.unitCostKopecks);
			const prevDeduct = itemTotalsToDeduct.get(line.inventoryItemId) ?? 0;
			itemTotalsToDeduct.set(line.inventoryItemId, prevDeduct + alloc.takeQty);

			if (!firstAssigned) {
				firstAssigned = true;
				const [updatedLine] = await tx
					.update(branchStockTransferItems)
					.set({
						sourceBatchId: alloc.batch.id,
						lotNumber: alloc.batch.batchNumber,
						expiresAt: alloc.batch.expirationDate,
						unitCostKopecks: BigInt(effectiveCostKop),
						qtyDispatched: formatQty3(alloc.takeQty),
					})
					.where(eq(branchStockTransferItems.id, line.id))
					.returning();
				if (updatedLine) updatedDispatchedItems.push(updatedLine);
			} else {
				const [splitLine] = await tx
					.insert(branchStockTransferItems)
					.values({
						organizationId: params.organizationId,
						transferId: transfer.id,
						inventoryItemId: line.inventoryItemId,
						sourceBatchId: alloc.batch.id,
						lotNumber: alloc.batch.batchNumber,
						expiresAt: alloc.batch.expirationDate,
						unitCostKopecks: BigInt(effectiveCostKop),
						qtyDispatched: formatQty3(alloc.takeQty),
					})
					.returning();
				if (splitLine) updatedDispatchedItems.push(splitLine);
			}

			await tx.insert(inventoryTransactions).values({
				organizationId: params.organizationId,
				itemId: line.inventoryItemId,
				inventoryItemId: line.inventoryItemId,
				batchId: alloc.batch.id,
				warehouseId: alloc.batch.warehouseId ?? transfer.fromWarehouseId,
				transactionType: "transfer_out",
				qty: formatQty3(alloc.takeQty),
				quantityChanged: `-${formatQty3(alloc.takeQty)}`,
				unitCostKopecks: BigInt(effectiveCostKop),
				userId: params.actorUserId,
				notes: `Отгрузка перемещения ${transfer.id} (серия ${alloc.batch.batchNumber})`,
			});
		}
	}

	const now = new Date();
	for (const batch of lockedBatches) {
		const initialRem = parseQtyNum(batch.remainingQty);
		const nextRem = batchRemaining.get(batch.id) ?? initialRem;
		if (Math.abs(nextRem - initialRem) > 0.0001) {
			await tx
				.update(stockBatches)
				.set({
					remainingQty: formatQty3(nextRem),
					status: nextRem <= 0.0001 ? "depleted" : "active",
					updatedAt: now,
				})
				.where(eq(stockBatches.id, batch.id));
		}
	}

	for (const [invId, deductQty] of itemTotalsToDeduct.entries()) {
		const inv = inventoryMap.get(invId);
		if (!inv) continue;
		const nextQty = Math.max(0, parseQtyNum(inv.currentQty) - deductQty);
		await tx
			.update(inventoryItems)
			.set({
				currentQty: formatQty3(nextQty),
				stockQuantity: formatQty3(nextQty),
				updatedAt: now,
			})
			.where(eq(inventoryItems.id, invId));
	}

	const [updatedTransfer] = await tx
		.update(branchStockTransfers)
		.set({
			status: "in_transit",
			dispatchedBy: params.actorUserId,
			dispatchedAt: now,
			notes: params.notes ?? transfer.notes,
			updatedAt: now,
		})
		.where(eq(branchStockTransfers.id, transfer.id))
		.returning();

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "branch_stock_transfer",
			entityId: transfer.id,
			action: "dispatch_stock_transfer",
			actorUserId: params.actorUserId,
			reason: `Отгружено перемещение (${updatedDispatchedItems.length} партионных строк)`,
		},
		tx,
	);

	return formatTransferResponse(updatedTransfer ?? transfer, updatedDispatchedItems);
}

export async function receiveStockTransferInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		transferId: string;
		body: ReceiveStockTransferBody;
	},
) {
	const [transfer] = await tx
		.select()
		.from(branchStockTransfers)
		.where(
			and(
				eq(branchStockTransfers.organizationId, params.organizationId),
				eq(branchStockTransfers.id, params.transferId),
			),
		)
		.orderBy(asc(branchStockTransfers.id))
		.for("update");

	if (!transfer) {
		throw new NetworkDomainError(
			404,
			"StockTransferNotFound",
			`Перемещение ${params.transferId} не найдено.`,
		);
	}
	if (transfer.status !== "in_transit") {
		throw new NetworkDomainError(
			409,
			"InvalidTransferState",
			`Приёмка возможна только из статуса in_transit (текущий статус: ${transfer.status}).`,
		);
	}

	const lockedLines = await tx
		.select()
		.from(branchStockTransferItems)
		.where(
			and(
				eq(branchStockTransferItems.organizationId, params.organizationId),
				eq(branchStockTransferItems.transferId, transfer.id),
			),
		)
		.orderBy(asc(branchStockTransferItems.id))
		.for("update");

	const lineMap = new Map(lockedLines.map((l) => [l.id, l]));
	for (const reqItem of params.body.items) {
		const line = lineMap.get(reqItem.itemId);
		if (!line) {
			throw new NetworkDomainError(
				404,
				"StockTransferItemNotFound",
				`Позиция перемещения ${reqItem.itemId} не найдена.`,
			);
		}
		const dispatched = parseQtyNum(line.qtyDispatched);
		if (reqItem.qtyReceived > dispatched + 0.0001) {
			throw new NetworkDomainError(
				400,
				"ReceivedExceedsDispatched",
				`Принятое количество (${reqItem.qtyReceived}) превышает отгруженное (${dispatched}).`,
			);
		}
	}

	const itemIds = Array.from(new Set(lockedLines.map((l) => l.inventoryItemId))).sort();
	const lockedInventory = await tx
		.select()
		.from(inventoryItems)
		.where(
			and(
				eq(inventoryItems.organizationId, params.organizationId),
				inArray(inventoryItems.id, itemIds),
			),
		)
		.orderBy(asc(inventoryItems.id))
		.for("update");
	const inventoryMap = new Map(lockedInventory.map((i) => [i.id, i]));

	const targetWarehouseId =
		transfer.toWarehouseId ??
		(await resolveClinicWarehouseIdInTx(
			tx,
			params.organizationId,
			transfer.toClinicId,
			undefined,
		));

	const reqItemMap = new Map(params.body.items.map((i) => [i.itemId, i]));
	const now = new Date();
	let hasDiscrepancy = false;
	let totalReceivedValueKopecks = 0;
	const itemAdditions = new Map<string, number>();
	const finalLines: Array<typeof branchStockTransferItems.$inferSelect> = [];

	for (const line of lockedLines) {
		const dispatched = parseQtyNum(line.qtyDispatched);
		const reqItem = reqItemMap.get(line.id);
		const qtyReceived = reqItem ? reqItem.qtyReceived : dispatched;
		if (qtyReceived + 0.0001 < dispatched) {
			hasDiscrepancy = true;
		}

		let targetBatchId: string | null = null;
		const unitCostKop = toExactIntKopecks(line.unitCostKopecks);

		if (qtyReceived > 0) {
			const batchNumber = line.lotNumber ?? `TRF-${formatShortEntityCode(transfer.id, 8)}`;
			const expirationDate = line.expiresAt ?? "2099-12-31";
			const [createdBatch] = await tx
				.insert(stockBatches)
				.values({
					organizationId: params.organizationId,
					warehouseId: targetWarehouseId,
					inventoryItemId: line.inventoryItemId,
					batchNumber,
					expirationDate,
					initialQty: formatQty3(qtyReceived),
					remainingQty: formatQty3(qtyReceived),
					purchasePricePerUnitKopecks: BigInt(Math.max(0, unitCostKop)),
					status: "active",
				})
				.returning({ id: stockBatches.id });

			targetBatchId = createdBatch?.id ?? null;
			itemAdditions.set(
				line.inventoryItemId,
				(itemAdditions.get(line.inventoryItemId) ?? 0) + qtyReceived,
			);
			totalReceivedValueKopecks += Math.round(qtyReceived * unitCostKop);

			await tx.insert(inventoryTransactions).values({
				organizationId: params.organizationId,
				itemId: line.inventoryItemId,
				inventoryItemId: line.inventoryItemId,
				batchId: targetBatchId,
				warehouseId: targetWarehouseId,
				transactionType: "transfer_in",
				qty: formatQty3(qtyReceived),
				quantityChanged: formatQty3(qtyReceived),
				unitCostKopecks: BigInt(unitCostKop),
				userId: params.actorUserId,
				notes: `Приёмка перемещения ${transfer.id} (серия ${batchNumber})`,
			});
		}

		const [updatedLine] = await tx
			.update(branchStockTransferItems)
			.set({
				targetBatchId,
				qtyReceived: formatQty3(qtyReceived),
				discrepancyReason: reqItem?.discrepancyReason ?? null,
			})
			.where(eq(branchStockTransferItems.id, line.id))
			.returning();

		if (updatedLine) finalLines.push(updatedLine);

		// Недостача (discrepancy) — документальное списание дельты.
		const shortageQty = dispatched - qtyReceived;
		if (shortageQty > 0.0001) {
			await tx.insert(inventoryTransactions).values({
				organizationId: params.organizationId,
				itemId: line.inventoryItemId,
				inventoryItemId: line.inventoryItemId,
				batchId: line.sourceBatchId,
				warehouseId: transfer.fromWarehouseId,
				transactionType: "transfer_shortage",
				qty: formatQty3(shortageQty),
				quantityChanged: `-${formatQty3(shortageQty)}`,
				unitCostKopecks: BigInt(unitCostKop),
				userId: params.actorUserId,
				metadata: {
					transferId: transfer.id,
					transferItemId: line.id,
					discrepancyReason: reqItem?.discrepancyReason ?? null,
				},
				notes: `Недостача при приёмке перемещения ${transfer.id}`,
			});
		}
	}

	for (const [invId, addQty] of itemAdditions.entries()) {
		const inv = inventoryMap.get(invId);
		if (!inv) continue;
		const nextQty = parseQtyNum(inv.currentQty) + addQty;
		await tx
			.update(inventoryItems)
			.set({
				currentQty: formatQty3(nextQty),
				stockQuantity: formatQty3(nextQty),
				updatedAt: now,
			})
			.where(eq(inventoryItems.id, invId));
	}

	const finalStatus = hasDiscrepancy ? "discrepancy" : "received";
	const [updatedTransfer] = await tx
		.update(branchStockTransfers)
		.set({
			status: finalStatus,
			receivedBy: params.actorUserId,
			receivedAt: now,
			toWarehouseId: targetWarehouseId,
			notes: params.body.notes ?? transfer.notes,
			updatedAt: now,
		})
		.where(eq(branchStockTransfers.id, transfer.id))
		.returning();

	if (params.body.createClearingCharge && totalReceivedValueKopecks > 0) {
		const [orgRow] = await tx
			.select({ inn: organizations.inn })
			.from(organizations)
			.where(eq(organizations.id, params.organizationId))
			.limit(1);
		const clinicRows = await tx
			.select({ id: clinics.id, legalInn: clinics.legalInn })
			.from(clinics)
			.where(
				and(
					eq(clinics.organizationId, params.organizationId),
					inArray(clinics.id, [transfer.fromClinicId, transfer.toClinicId]),
				),
			);
		const fromClinic = clinicRows.find((c) => c.id === transfer.fromClinicId);
		const toClinic = clinicRows.find((c) => c.id === transfer.toClinicId);
		const sourceInn = await resolveClinicLegalInnInTx(
			tx,
			params.organizationId,
			transfer.fromClinicId,
			fromClinic?.legalInn,
			orgRow?.inn,
		);
		const targetInn = await resolveClinicLegalInnInTx(
			tx,
			params.organizationId,
			transfer.toClinicId,
			toClinic?.legalInn,
			orgRow?.inn,
		);
		if (!sourceInn || !targetInn) {
			throw new NetworkDomainError(
				400,
				"MissingClinicLegalInn",
				"Невозможно провести межфилиальное списание (клиринг): не указан ИНН клиники или организации.",
			);
		}

		await tx.insert(interBranchClearingEntries).values({
			organizationId: params.organizationId,
			fromClinicId: transfer.toClinicId,
			toClinicId: transfer.fromClinicId,
			kind: "central_supply_charge",
			amountKopecks: BigInt(totalReceivedValueKopecks),
			sourceLegalInn: targetInn,
			targetLegalInn: sourceInn,
			status: "posted",
			notes: `Складское перемещение ${transfer.id}`,
			createdByUserId: params.actorUserId,
		});
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "branch_stock_transfer",
			entityId: transfer.id,
			action: "receive_stock_transfer",
			actorUserId: params.actorUserId,
			reason: `Приёмка перемещения (${finalStatus}, позиций: ${finalLines.length})`,
		},
		tx,
	);

	return formatTransferResponse(updatedTransfer ?? transfer, finalLines);
}

export async function getStockTransferByIdInTx(
	tx: TenantDb,
	params: { organizationId: string; transferId: string },
) {
	const [transfer] = await tx
		.select()
		.from(branchStockTransfers)
		.where(
			and(
				eq(branchStockTransfers.organizationId, params.organizationId),
				eq(branchStockTransfers.id, params.transferId),
			),
		)
		.limit(1);

	if (!transfer) {
		throw new NetworkDomainError(
			404,
			"StockTransferNotFound",
			`Перемещение ${params.transferId} не найдено.`,
		);
	}

	const items = await tx
		.select()
		.from(branchStockTransferItems)
		.where(
			and(
				eq(branchStockTransferItems.organizationId, params.organizationId),
				eq(branchStockTransferItems.transferId, transfer.id),
			),
		)
		.orderBy(asc(branchStockTransferItems.id));

	return formatTransferResponse(transfer, items);
}

export async function listStockTransfersInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		status?: string | undefined;
		clinicId?: string | undefined;
		afterCursor?: string | undefined;
		limit: number;
	},
) {
	const cursor = decodeTimestampIdCursor(params.afterCursor);
	const conditions = [eq(branchStockTransfers.organizationId, params.organizationId)];
	if (params.status) {
		conditions.push(eq(branchStockTransfers.status, params.status));
	}
	if (params.clinicId) {
		const clinicCond = or(
			eq(branchStockTransfers.fromClinicId, params.clinicId),
			eq(branchStockTransfers.toClinicId, params.clinicId),
		);
		if (clinicCond) conditions.push(clinicCond);
	}
	const keysetCond = buildDescTimestampIdKeysetCondition(
		branchStockTransfers.createdAt,
		branchStockTransfers.id,
		cursor,
	);
	if (keysetCond) conditions.push(keysetCond);

	const rows = await tx
		.select()
		.from(branchStockTransfers)
		.where(and(...conditions))
		.orderBy(desc(branchStockTransfers.createdAt), desc(branchStockTransfers.id))
		.limit(params.limit + 1);

	const hasMore = rows.length > params.limit;
	const sliced = hasMore ? rows.slice(0, params.limit) : rows;
	const last = sliced[sliced.length - 1];

	return {
		items: sliced.map((r) => ({
			id: r.id,
			fromClinicId: r.fromClinicId,
			toClinicId: r.toClinicId,
			fromWarehouseId: r.fromWarehouseId,
			toWarehouseId: r.toWarehouseId,
			status: r.status,
			dispatchedAt: r.dispatchedAt ? r.dispatchedAt.toISOString() : null,
			receivedAt: r.receivedAt ? r.receivedAt.toISOString() : null,
			notes: r.notes,
			createdAt: r.createdAt.toISOString(),
		})),
		nextCursor:
			hasMore && last ? encodeTimestampIdCursor(last.createdAt, last.id) : null,
	};
}

function formatTransferResponse(
	transfer: typeof branchStockTransfers.$inferSelect,
	items: Array<typeof branchStockTransferItems.$inferSelect>,
) {
	return {
		id: transfer.id,
		organizationId: transfer.organizationId,
		fromClinicId: transfer.fromClinicId,
		toClinicId: transfer.toClinicId,
		fromWarehouseId: transfer.fromWarehouseId,
		toWarehouseId: transfer.toWarehouseId,
		status: transfer.status,
		dispatchedBy: transfer.dispatchedBy,
		dispatchedAt: transfer.dispatchedAt
			? transfer.dispatchedAt.toISOString()
			: null,
		receivedBy: transfer.receivedBy,
		receivedAt: transfer.receivedAt ? transfer.receivedAt.toISOString() : null,
		notes: transfer.notes,
		createdAt: transfer.createdAt.toISOString(),
		updatedAt: transfer.updatedAt.toISOString(),
		items: items.map((item) => ({
			id: item.id,
			inventoryItemId: item.inventoryItemId,
			sourceBatchId: item.sourceBatchId,
			targetBatchId: item.targetBatchId,
			lotNumber: item.lotNumber,
			expiresAt: item.expiresAt,
			unitCostKopecks: toExactIntKopecks(item.unitCostKopecks),
			qtyDispatched: item.qtyDispatched,
			qtyReceived: item.qtyReceived,
			discrepancyReason: item.discrepancyReason,
		})),
	};
}

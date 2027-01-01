/**
 * stornoOperationHandlers.ts — Безопасный возврат и аннулирование складских проводок (Мандаты 8e, 8n).
 * Автоматический возврат ТМЦ на склад при удалении услуг из визита или полном возврате оплаты.
 */

import { createHash } from "node:crypto";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { recordAuditWithMetaInTx } from "../../../db/auditQuery.js";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { inventoryItems, inventoryTransactions } from "../../../db/schema.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { inventoryStornoBodySchema, toValidUuid } from "../types.js";
import { isValidUuid, parseStrictFiniteNumber } from "@dental/shared";
import { InventoryItemNotMatchedError } from "../writeOffModules/writeOffFefoExecution.js";
import {
	resolveServiceStornoMaterials,
	type StornoMaterialTarget,
} from "./stornoAuditAndJournal.js";
import {
	findOrCreateStornoTargetItem,
	restoreStockAndBatchesForMaterial,
	type RestoredStornoItem,
	STORNO_DEDUCTION_TX_TYPES,
} from "./stornoBatchRestoration.js";

export type { RestoredStornoItem };

const stornoLogger = createApiLogger("stornoOperationHandlers");

function buildStornoRequestFingerprint(
	safeVisitId: string | null,
	materials: readonly StornoMaterialTarget[],
): string {
	const canonicalItems = [...materials]
		.map((m) => ({
			id: (m.inventoryItemId ?? "").trim().toLowerCase(),
			name: (m.name ?? "").trim().toLowerCase(),
			qty: Number(m.quantity.toFixed(4)),
		}))
		.sort((a, b) => `${a.id}:${a.name}:${a.qty}`.localeCompare(`${b.id}:${b.name}:${b.qty}`));
	return createHash("sha256")
		.update(JSON.stringify({ visitId: safeVisitId ?? null, items: canonicalItems }))
		.digest("hex");
}

export class StornoDomainError extends Error {
	readonly statusCode: 400 | 404 | 409;
	readonly errorCode: string;
	readonly publicMessage: string;

	constructor(statusCode: 400 | 404 | 409, errorCode: string, publicMessage: string) {
		super(publicMessage);
		this.name = "StornoDomainError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
		this.publicMessage = publicMessage;
	}
}

function extractPgErrorCode(err: unknown): string | null {
	if (typeof err !== "object" || err === null) return null;
	if ("code" in err && typeof err.code === "string") {
		return err.code;
	}
	if ("cause" in err && typeof err.cause === "object" && err.cause !== null && "code" in err.cause && typeof err.cause.code === "string") {
		return err.cause.code;
	}
	return null;
}

export interface ReverseVisitConsumablesParams {
	organizationId: string;
	visitId: string;
	userId?: string | null | undefined;
	reason?: string | undefined;
	overrideReason?: string | undefined;
	notes?: string | undefined;
	idempotencyKey?: string | undefined;
	excludeNonReturnableOnRefund?: boolean | undefined;
}

const NON_RETURNABLE_CATEGORIES = new Set([
	"anesthesia",
	"anesthetic",
	"ppe",
	"disposable",
	"disposables",
	"single_use",
	"waste",
]);

const NON_RETURNABLE_NAME_RE =
	/(?:перчатк|салфетк|валик|слюноотсос|пылесос|(?:^|[\s,.;:()\/-])маск[аи](?:$|[\s,.;:()\/-])|бахил|шапочк|шприц|игл[аы](?:$|[\s,.;:()\/-])|карпул|артикаин|мепивакаин|лидокаин|септанест|анестетик|ватн|коффердам|раббердам|платок)/iu;

export function isNonReturnableRefundConsumable(item: {
	readonly category?: string | null | undefined;
	readonly name?: string | null | undefined;
}): boolean {
	const cat = (item.category ?? "").trim().toLowerCase();
	if (cat && NON_RETURNABLE_CATEGORIES.has(cat)) return true;
	const name = (item.name ?? "").trim();
	return name.length > 0 && NON_RETURNABLE_NAME_RE.test(name);
}

async function executeStornoMaterialsTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		safeVisitId: string | null;
		visitLabel?: string | undefined;
		effectiveUserId: string | null;
		ipAddress?: string | null | undefined;
		reason?: string | undefined;
		overrideReason?: string | undefined;
		notes?: string | undefined;
		idempotencyKey?: string | undefined;
		excludeNonReturnableOnRefund?: boolean | undefined;
		initialMaterials: StornoMaterialTarget[];
	},
): Promise<{ restoredItems: RestoredStornoItem[]; alreadyProcessed: boolean }> {
	const {
		organizationId,
		safeVisitId,
		visitLabel,
		effectiveUserId,
		ipAddress,
		reason,
		overrideReason,
		notes,
		idempotencyKey,
		excludeNonReturnableOnRefund = false,
		initialMaterials,
	} = params;

	const requestFingerprint = buildStornoRequestFingerprint(safeVisitId, initialMaterials);

	if (idempotencyKey) {
		const existingIdemRows = await tx
			.select({
				id: inventoryTransactions.id,
				visitId: inventoryTransactions.visitId,
				inventoryItemId: inventoryTransactions.inventoryItemId,
				itemId: inventoryTransactions.itemId,
				quantityChanged: inventoryTransactions.quantityChanged,
				qty: inventoryTransactions.qty,
				metadata: inventoryTransactions.metadata,
			})
			.from(inventoryTransactions)
			.where(
				and(
					eq(inventoryTransactions.organizationId, organizationId),
					eq(inventoryTransactions.transactionType, "storno"),
					sql`(${inventoryTransactions.metadata}->>'stornoIdempotencyKey') = ${idempotencyKey}`,
				),
			)
			.orderBy(asc(inventoryTransactions.id))
			.limit(200);
		if (existingIdemRows.length > 0) {
			const firstExisting = existingIdemRows[0];
			const existingVisitId = firstExisting?.visitId ?? null;
			const existingFingerprint =
				typeof firstExisting?.metadata?.stornoRequestFingerprint === "string"
					? firstExisting.metadata.stornoRequestFingerprint
					: null;
			if (
				existingVisitId !== (safeVisitId ?? null) ||
				(existingFingerprint !== null && existingFingerprint !== requestFingerprint)
			) {
				throw new StornoDomainError(
					409,
					"IdempotencyKeyConflict",
					"Ключ идемпотентности уже использован для другой операции сторно.",
				);
			}
			const replayedItems: RestoredStornoItem[] = existingIdemRows
				.map((row) => {
					const invId = row.inventoryItemId ?? row.itemId ?? "";
					const qtyParsed = parseStrictFiniteNumber(row.quantityChanged ?? row.qty);
					return {
						inventoryItemId: invId,
						name: "",
						quantityRestored: qtyParsed !== null ? Math.abs(qtyParsed) : 0,
						previousStock: 0,
						newStock: 0,
						overdraftCleared: false,
					};
				})
				.filter((it) => it.inventoryItemId.length > 0 && it.quantityRestored > 0);
			return { restoredItems: replayedItems, alreadyProcessed: true };
		}
	}

	const materialsToRestore = [...initialMaterials];
	const preferredBatchesByItem = new Map<string, Map<string, number>>();

	let hasExistingVisitStorno = false;

	if (safeVisitId) {
		const visitTxs = await tx
			.select()
			.from(inventoryTransactions)
			.where(
				and(
					eq(inventoryTransactions.organizationId, organizationId),
					eq(inventoryTransactions.visitId, safeVisitId),
				),
			)
			.orderBy(asc(inventoryTransactions.createdAt), asc(inventoryTransactions.id));

		const deductedByItem = new Map<string, number>();
		for (const t of visitTxs) {
			const itId = t.itemId ?? t.inventoryItemId;
			if (!itId) continue;
			const parsedChange = parseStrictFiniteNumber(t.quantityChanged ?? t.qty);
			if (parsedChange === null) {
				stornoLogger.warn(
					{ organizationId, txId: t.id, rawQty: t.quantityChanged ?? t.qty },
					"[stornoOperationHandlers] Skipping transaction with unparseable quantity",
				);
				continue;
			}
			const change = parsedChange;
			if (t.transactionType === "storno") {
				hasExistingVisitStorno = true;
				const absQty = Math.abs(change);
				deductedByItem.set(itId, (deductedByItem.get(itId) ?? 0) - absQty);
				if (t.batchId && absQty > 0) {
					const batchMap = preferredBatchesByItem.get(itId);
					if (batchMap) {
						const remB = Number(((batchMap.get(t.batchId) ?? 0) - absQty).toFixed(4));
						if (remB > 0) batchMap.set(t.batchId, remB);
						else batchMap.delete(t.batchId);
					}
				}
			} else if (change < 0 || STORNO_DEDUCTION_TX_TYPES.includes(t.transactionType)) {
				const absQty = Math.abs(change);
				deductedByItem.set(itId, (deductedByItem.get(itId) ?? 0) + absQty);
				if (t.batchId && absQty > 0) {
					let batchMap = preferredBatchesByItem.get(itId);
					if (!batchMap) {
						batchMap = new Map<string, number>();
						preferredBatchesByItem.set(itId, batchMap);
					}
					batchMap.set(t.batchId, Number(((batchMap.get(t.batchId) ?? 0) + absQty).toFixed(4)));
				}
			}
		}

		if (materialsToRestore.length === 0) {
			for (const [itId, netDeducted] of deductedByItem.entries()) {
				const roundedNet = Number(netDeducted.toFixed(4));
				if (roundedNet > 0) {
					materialsToRestore.push({
						inventoryItemId: itId,
						quantity: roundedNet,
						serviceTitle: `Отмена визита ${visitLabel ?? safeVisitId}`,
					});
				}
			}
		} else {
			// Для ручного сторно с visitId ограничиваем количество чистым списанным остатком netDeducted,
			// если не передан явный overrideReason (который фиксируется в аудит-журнале).
			const hasOverride = Boolean(overrideReason && overrideReason.trim().length > 0);
			const remainingByItem = new Map<string, number>();
			for (const [itId, net] of deductedByItem.entries()) {
				remainingByItem.set(itId, Math.max(0, Number(net.toFixed(4))));
			}
			const clampedMaterials: StornoMaterialTarget[] = [];
			for (const mat of materialsToRestore) {
				if (hasOverride) {
					clampedMaterials.push(mat);
					continue;
				}
				const key = mat.inventoryItemId;
				if (!key) {
					throw new StornoDomainError(
						409,
						"StornoExceedsDeducted",
						"Для сторно по визиту без привязки к позиции склада укажите причину исключения (overrideReason).",
					);
				}
				const available = remainingByItem.get(key) ?? 0;
				if (mat.quantity > available) {
					throw new StornoDomainError(
						409,
						"StornoExceedsDeducted",
						`Нельзя вернуть ${mat.quantity} ед. по визиту: доступно к сторно ${available} ед. Укажите overrideReason для ручной корректировки.`,
					);
				}
				remainingByItem.set(key, Number((available - mat.quantity).toFixed(4)));
				clampedMaterials.push(mat);
			}
			materialsToRestore.splice(0, materialsToRestore.length, ...clampedMaterials);
		}
	}

	if (materialsToRestore.length === 0) {
		if (hasExistingVisitStorno && initialMaterials.length === 0) {
			throw new StornoDomainError(
				409,
				"StornoAlreadyProcessed",
				"Списания по этому визиту уже были отменены ранее.",
			);
		}
		return { restoredItems: [], alreadyProcessed: false };
	}

	const sortedMaterials = [...materialsToRestore].sort((a, b) =>
		(a.inventoryItemId || a.name || "").toLowerCase().localeCompare((b.inventoryItemId || b.name || "").toLowerCase()),
	);

	const sortedItemIds = Array.from(
		new Set(sortedMaterials.map((m) => m.inventoryItemId).filter((id): id is string => Boolean(id))),
	).sort();

	const prelockedMap = new Map<string, typeof inventoryItems.$inferSelect>();
	if (sortedItemIds.length > 0) {
		const prelocked = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					inArray(inventoryItems.id, sortedItemIds),
					eq(inventoryItems.organizationId, organizationId),
				),
			)
			.orderBy(asc(inventoryItems.id))
			.for("update");
		for (const item of prelocked) prelockedMap.set(item.id, item);
	}

	const restoredItems: RestoredStornoItem[] = [];
	for (const material of sortedMaterials) {
		if (!material.quantity || material.quantity <= 0) continue;
		if (excludeNonReturnableOnRefund) {
			const candidate = material.inventoryItemId
				? prelockedMap.get(material.inventoryItemId)
				: undefined;
			if (
				isNonReturnableRefundConsumable({
					category: candidate?.category,
					name: candidate?.name ?? material.name,
				})
			) {
				continue;
			}
		}
		const targetItem = await findOrCreateStornoTargetItem(tx, organizationId, material, prelockedMap);
		if (!targetItem) continue;
		if (excludeNonReturnableOnRefund && isNonReturnableRefundConsumable(targetItem)) {
			continue;
		}

		const restored = await restoreStockAndBatchesForMaterial(tx, {
			organizationId,
			targetItem,
			material,
			safeVisitId,
			effectiveUserId,
			reason,
			notes,
			idempotencyKey,
			stornoRequestFingerprint: requestFingerprint,
			preferredBatchesByItem,
			prelockedMap,
		});
		restoredItems.push(restored);
	}

	if (restoredItems.length > 0) {
		await recordAuditWithMetaInTx(tx, organizationId, {
			entityType: "inventory_storno",
			entityId: safeVisitId ?? restoredItems[0]?.inventoryItemId ?? organizationId,
			action: "inventory_storno",
			actorUserId: effectiveUserId,
			ipAddress: ipAddress ?? null,
			reason: reason ?? notes ?? "Сторно складских материалов",
			meta: {
				visitId: safeVisitId,
				idempotencyKey: idempotencyKey ?? null,
				overrideReason: overrideReason?.trim() || null,
				oldState: {
					items: restoredItems.map((item) => ({
						inventoryItemId: item.inventoryItemId,
						name: item.name,
						stockQuantity: item.previousStock,
					})),
				},
				newState: {
					items: restoredItems.map((item) => ({
						inventoryItemId: item.inventoryItemId,
						name: item.name,
						stockQuantity: item.newStock,
						quantityRestored: item.quantityRestored,
						overdraftCleared: item.overdraftCleared,
					})),
				},
			},
		});
	}

	return { restoredItems, alreadyProcessed: false };
}

export async function reverseVisitConsumablesTx(
	tx: TenantDb,
	params: ReverseVisitConsumablesParams,
): Promise<{ restoredItems: RestoredStornoItem[]; alreadyProcessed: boolean }> {
	const safeVisitId = toValidUuid(params.visitId);
	if (!safeVisitId) return { restoredItems: [], alreadyProcessed: false };

	return executeStornoMaterialsTx(tx, {
		organizationId: params.organizationId,
		safeVisitId,
		visitLabel: params.visitId,
		effectiveUserId: params.userId ?? null,
		reason: params.reason,
		overrideReason: params.overrideReason,
		notes: params.notes,
		idempotencyKey: params.idempotencyKey,
		excludeNonReturnableOnRefund: params.excludeNonReturnableOnRefund,
		initialMaterials: [],
	});
}

export async function handleStornoRequest(
	organizationId: string,
	rawBody: unknown,
	request: FastifyRequest,
	reply: FastifyReply,
	executor?: TenantDb,
) {
	const rawIdemHeader = request.headers["idempotency-key"];
	const headerIdemStr = Array.isArray(rawIdemHeader) ? rawIdemHeader[0] : rawIdemHeader;
	let idempotencyKey: string | undefined;
	if (headerIdemStr !== undefined) {
		const trimmed = headerIdemStr.trim();
		if (!trimmed || !isValidUuid(trimmed)) {
			return reply.status(400).send({
				error: "InvalidIdempotencyKey",
				message: "Idempotency-Key должен содержать валидный UUID",
			});
		}
		idempotencyKey = trimmed;
	}

	const parsed = inventoryStornoBodySchema.safeParse(rawBody ?? {});
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: parsed.error.errors[0]?.message ?? "Неверные параметры запроса сторно",
			details: parsed.error.errors,
		});
	}

	const data = parsed.data;
	const safeVisitId = toValidUuid(data.visitId);
	const identity = getRequestIdentity(request);
	const effectiveUserId = identity.userId ?? request.user?.id ?? null;

	try {
		const runStorno = async (tx: TenantDb) => {
			const initialMaterials: StornoMaterialTarget[] = [];
			for (const it of data.items ?? data.materials ?? []) {
				initialMaterials.push({
					inventoryItemId: it.inventoryItemId || it.id,
					name: it.name,
					quantity: it.quantity,
					serviceTitle: "Ручное сторно",
				});
			}
			for (const srv of data.services ?? (data.service ? [data.service] : [])) {
				const resolved = await resolveServiceStornoMaterials(srv, organizationId, tx);
				initialMaterials.push(...resolved);
			}

			return executeStornoMaterialsTx(tx, {
				organizationId,
				safeVisitId,
				visitLabel: data.visitId ?? undefined,
				effectiveUserId,
				ipAddress: request.ip ?? null,
				reason: data.reason,
				overrideReason: data.overrideReason,
				notes: data.notes,
				idempotencyKey,
				initialMaterials,
			});
		};
		const { restoredItems: stornoResult, alreadyProcessed } = executor
			? await runStorno(executor)
			: await withTenantWriteCtx(organizationId, runStorno);

		return reply.status(200).send({
			success: true,
			alreadyProcessed,
			stornoCount: stornoResult.length,
			restoredItems: stornoResult,
			message: alreadyProcessed
				? "Повторный запрос сторно дедуплицирован по Idempotency-Key"
				: stornoResult.length > 0
					? `Отмена ошибочного списания: ${stornoResult.length} позиций материалов возвращены на склад`
					: "Нет материалов для отмены списания",
		});
	} catch (err) {
		if (err instanceof InventoryItemNotMatchedError) {
			request.log.warn(
				{ err: safeLogError(err), statusCode: err.statusCode, errorCode: err.code },
				"Storno item not matched",
			);
			return reply.status(err.statusCode).send({
				error: err.code,
				requestedName: err.requestedName,
				message: err.message,
			});
		}

		if (err instanceof StornoDomainError) {
			request.log.warn(
				{ err: safeLogError(err), statusCode: err.statusCode, errorCode: err.errorCode },
				"Storno domain error",
			);
			return reply.status(err.statusCode).send({
				error: err.errorCode,
				message: err.publicMessage,
			});
		}

		if (extractPgErrorCode(err) === "22P02") {
			request.log.warn({ err: safeLogError(err) }, "Storno invalid UUID parameter");
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор материала для отмены списания. Проверьте данные и повторите попытку.",
			});
		}

		request.log.error({ err: safeLogError(err) }, "Storno error");
		return reply.status(500).send({
			error: "StornoFailed",
			message: "Не удалось выполнить отмену списания материалов. Данные склада не изменились — повторите попытку.",
		});
	}
}

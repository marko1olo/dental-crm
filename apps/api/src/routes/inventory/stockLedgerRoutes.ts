import { isValidUuid, kopecksToRubles, resolveCostKopecks } from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import { inventoryItems } from "../../db/schema.js";
import { getRequestIdentity } from "../../security/identity.js";
import {
	fefoStockService,
	getDefaultExpirationDate,
} from "../../services/inventory/fefoStockService.js";
import { InsufficientStockError } from "../../services/treatmentConsumablesService.js";
import { inventoryStockBodySchema } from "./types.js";

const INVENTORY_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

/**
 * Роли, которым разрешено осознанно уводить складской остаток в минус
 * (явный `allowOverdraft: true` вне клинического контекста). У врача/ассистента
 * складские списания идут через визитные пути (Мандат 8n), а не ручной минус.
 */
const OVERDRAFT_AUTHORITY_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"admin",
	"head_doctor",
	"manager",
	"senior_admin",
	"senior_nurse",
]);

async function handleStockAdjustment(
	tx: TenantDb,
	resolvedOrgId: string,
	request: FastifyRequest<{
		Params: { organizationId?: string; itemId: string };
		Body: { adjustment: number };
	}>,
	reply: FastifyReply,
	explicitOrgId?: string,
) {
	const organizationId = explicitOrgId ?? request.params.organizationId ?? resolvedOrgId;
	if (!isValidUuid(organizationId) || !isValidUuid(request.params.itemId)) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректный UUID организации или материала",
		});
	}
	if (resolvedOrgId !== organizationId) {
		return reply.code(403).send({ error: "Forbidden" });
	}

	const { itemId } = request.params;

	const parsedStock = inventoryStockBodySchema.safeParse(request.body);
	if (!parsedStock.success) {
		return reply.status(400).send({
			error: "AdjustmentInvalid",
			message:
				"Количество для склада не разобрано: его нужно указать числом, например 10 для прихода или 10 для списания. Исправьте количество и повторите.",
		});
	}
	const { adjustment } = parsedStock.data;
	if (adjustment === 0) {
		return reply.status(400).send({
			error: "AdjustmentZero",
			message:
				"Количество не указано: ни приход, ни списание не может быть нулевым. Укажите, сколько штук пришло или списано, и повторите.",
		});
	}

	// Read-modify-write on stock must be atomic: lock row FOR UPDATE
	const runAdjust = async () => {
		const [item] = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.id, itemId),
					eq(inventoryItems.organizationId, organizationId),
				),
			)
			.orderBy(asc(inventoryItems.id))
			.limit(1)
			.for("update");

		if (!item) return { notFound: true as const };

		const currentStock = Number(item.stockQuantity ?? 0);
		const actualAdjustment = adjustment;

		if (actualAdjustment > 0) {
			const userContext = request.user;
			const identity = getRequestIdentity(request);
			const effectiveUserId = identity.userId ?? userContext?.id ?? null;
			const batchNumber =
				parsedStock.data.batchNumber ||
				parsedStock.data.lotNumber ||
				item.lotNumber ||
				`BATCH-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
			const expirationDate =
				parsedStock.data.expirationDate ||
				item.expirationDate ||
				getDefaultExpirationDate();
			const itemCostKop = resolveCostKopecks(
				item.unitCostKopecks,
				undefined,
				item.pricePerUnitKopecks,
				item.pricePerUnit,
			);
			const purchasePrice =
				parsedStock.data.purchasePricePerUnit != null
					? parsedStock.data.purchasePricePerUnit
					: itemCostKop > 0n
						? kopecksToRubles(Number(itemCostKop))
						: undefined;

			const createdBatch = await fefoStockService.receiveBatch(tx, {
				organizationId,
				inventoryItemId: itemId,
				batchNumber,
				expirationDate,
				manufactureDate: parsedStock.data.manufactureDate || undefined,
				quantity: actualAdjustment,
				purchasePricePerUnit: purchasePrice,
				barcode: parsedStock.data.barcode || item.barcode || undefined,
				userId: effectiveUserId,
				notes:
					parsedStock.data.reason ||
					`Поступление товара по складу (+${actualAdjustment} ед.)`,
			});

			const [updated] = await tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.id, itemId),
						eq(inventoryItems.organizationId, organizationId),
					),
				)
				.limit(1);

			return { updated: updated ?? item, isOverdraft: false, batch: createdBatch };
		}

		const newStock = currentStock + actualAdjustment;
		const isOverdraft = newStock < 0;
		const identity = getRequestIdentity(request);
		const hasClinicalReason = Boolean(
			parsedStock.data.isClinicalOperation === true ||
				parsedStock.data.visitId,
		);
		const actorRole = identity.role ?? request.user?.role ?? null;
		const requestedOverdraft = parsedStock.data.allowOverdraft === true;
		// Минусовой остаток — не дефолт, а осознанное решение: клинические операции
		// не блокируются (Мандат 8n), технический овердрафт вне клинического
		// контекста требует явного флага от роли со складскими полномочиями.
		const isAllowedOverdraft =
			hasClinicalReason || (requestedOverdraft && OVERDRAFT_AUTHORITY_ROLES.has(actorRole ?? ""));

		if (actualAdjustment < 0) {
			const requiredQty = Math.abs(actualAdjustment);
			const userContext = request.user;
			const effectiveUserId = identity.userId ?? userContext?.id ?? null;

			if (isAllowedOverdraft && !hasClinicalReason) {
				request.log.warn(
					{
						organizationId,
						itemId,
						userId: effectiveUserId,
						role: actorRole,
						currentStock,
						requiredQty,
					},
					"inventory_overdraft_allowed_by_explicit_flag",
				);
			}

			let fefoResult: Awaited<ReturnType<typeof fefoStockService.deductFefo>>;
			try {
				fefoResult = await fefoStockService.deductFefo(tx, {
					organizationId,
					inventoryItemId: itemId,
					requiredQty,
					allowOverdraft: isAllowedOverdraft,
					notes:
						parsedStock.data.reason ||
						(hasClinicalReason
							? `Списание под операцию/приём (мягкий минусовой овердрафт партии, накладная ещё не внесена: дефицит ${Math.abs(newStock)} ед.)`
							: "Списание со склада (FEFO)"),
					userId: effectiveUserId,
					transactionType: hasClinicalReason
						? "treatment_consumable"
						: (isOverdraft ? "emergency_overdraft" : "manual_adjust"),
				});
			} catch (err) {
				if (err instanceof InsufficientStockError) {
					// Прямой минус больше не пишется: недостаток без разрешения
					// на овердрафт — структурированный отказ без мутаций.
					return { insufficient: err };
				}
				throw err;
			}

			const [updated] = await tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.id, itemId),
						eq(inventoryItems.organizationId, organizationId),
					),
				)
				.limit(1);

			const finalUpdated = updated ?? item;
			const isNegative = Number(finalUpdated.stockQuantity ?? 0) < 0;
			return { updated: finalUpdated, isOverdraft: fefoResult.isOverdraft || isNegative, isNegativeStock: isNegative };
		}

		const [updated] = await tx
			.update(inventoryItems)
			.set({
				stockQuantity: String(newStock),
				currentQty: String(newStock),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(inventoryItems.id, itemId),
					eq(inventoryItems.organizationId, organizationId),
				),
			)
			.returning();

		const finalUpdated = updated ?? item;
		const isNegative = Number(finalUpdated.stockQuantity ?? 0) < 0;
		return { updated: finalUpdated, isOverdraft: isNegative, isNegativeStock: isNegative };
	};
	const result = await runAdjust();

	if ("notFound" in result)
		return reply.status(404).send({
			error: "ItemNotFound",
			message:
				"Этот материал на складе клиники не найден: возможно, его уже удалили из списка. Обновите список склада и повторите — если материал нужен, добавьте его заново.",
		});
	if ("insufficient" in result) {
		const e = result.insufficient;
		return reply.status(409).send({
			error: "InsufficientStock",
			message: e.message,
			inventoryItemId: e.inventoryItemId,
			inventoryItemName: e.inventoryItemName,
			availableStock: e.availableStock,
			requiredStock: e.requiredStock,
		});
	}
	const stockQtyNum = Number(result.updated.stockQuantity ?? 0);
	if (result.isOverdraft || stockQtyNum < 0) {
		const deficit = stockQtyNum < 0 ? Math.abs(stockQtyNum) : 0;
		return {
			...result.updated,
			isOverdraft: true,
			isNegativeStock: stockQtyNum < 0,
			deficit,
			requiresReplenishment: stockQtyNum <= 0,
			warning: `Зафиксирован мягкий овердрафт (остаток: ${stockQtyNum} ед., списание проведено без блокировки врача/персонала). Требуется довнести приходную накладную.`,
			warningMessage: `Мягкий овердрафт: остаток ${stockQtyNum} ед. (дефицит: ${deficit}). Процедура не заблокирована, закупщику сформировано уведомление.`,
		};
	}
	return result.updated;
}

const batchStockAdjustBodySchema = z
	.object({
		reason: z.string().max(500).optional(),
		// Осознанный овердрафт при инвентаризации: по умолчанию недостача в минус
		// запрещена (K-2), нужен явный флаг от роли со складскими полномочиями.
		allowOverdraft: z.boolean().optional(),
		items: z
			.array(
				z.object({
					itemId: z.string().uuid(),
					adjustment: z.number().finite().refine((v) => v !== 0, "Корректировка не должна быть равна 0"),
					batchNumber: z.string().max(120).optional(),
					expirationDate: z.string().max(40).optional(),
					purchasePricePerUnit: z.number().nonnegative().optional(),
				}),
			)
			.min(1)
			.max(200),
	})
	.strict();

const optionalOrgParamSchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.strict();

const requiredOrgParamSchema = z
	.object({
		organizationId: z.string().min(1),
	})
	.strict();

async function handleBatchStockAdjustment(
	tx: TenantDb,
	resolvedOrgId: string,
	request: FastifyRequest,
	reply: FastifyReply,
	explicitOrgId?: string,
) {
	const parsedParams = optionalOrgParamSchema.safeParse(request.params ?? {});
	const rawOrgId = explicitOrgId ?? (parsedParams.success ? parsedParams.data.organizationId : undefined);
	const organizationId = !rawOrgId || rawOrgId === "current" ? resolvedOrgId : rawOrgId;
	if (!isValidUuid(organizationId)) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректный UUID организации",
		});
	}
	if (resolvedOrgId !== organizationId) {
		return reply.code(403).send({ error: "Forbidden" });
	}

	const parsed = batchStockAdjustBodySchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: parsed.error.errors[0]?.message ?? "Неверные параметры пакетной корректировки остатков",
		});
	}

	const identity = getRequestIdentity(request);
	const effectiveUserId = identity.userId ?? request.user?.id ?? null;
	const actorRole = identity.role ?? request.user?.role ?? null;
	const hasOverdraftAuthority = OVERDRAFT_AUTHORITY_ROLES.has(actorRole ?? "");
	const allowOverdraftRequested = parsed.data.allowOverdraft === true;
	if (allowOverdraftRequested && !hasOverdraftAuthority) {
		return reply.status(403).send({
			error: "OverdraftNotPermitted",
			message:
				"Списание инвентаризации в минус требует роли со складскими полномочиями (owner/admin/главврач/управляющий/старший админ/старшая медсестра) и явного allowOverdraft: true.",
		});
	}
	// Минус по инвентаризации — осознанное решение (K-2): без флага недостача
	// больше остатка отклоняется целиком, до любых мутаций в транзакции.
	const allowOverdraft = allowOverdraftRequested && hasOverdraftAuthority;
	const reason = parsed.data.reason?.trim() || "Инвентаризация и корректировка остатков";

	const aggregated = new Map<
		string,
		{
			adjustment: number;
			batchNumber?: string | undefined;
			expirationDate?: string | undefined;
			purchasePricePerUnit?: number | undefined;
		}
	>();
	for (const entry of parsed.data.items) {
		const prev = aggregated.get(entry.itemId);
		aggregated.set(entry.itemId, {
			adjustment: Number(((prev?.adjustment ?? 0) + entry.adjustment).toFixed(4)),
			batchNumber: entry.batchNumber ?? prev?.batchNumber,
			expirationDate: entry.expirationDate ?? prev?.expirationDate,
			purchasePricePerUnit: entry.purchasePricePerUnit ?? prev?.purchasePricePerUnit,
		});
	}

	const sortedIds = Array.from(aggregated.keys()).sort();
	const locked = await tx
		.select()
		.from(inventoryItems)
		.where(
			and(
				eq(inventoryItems.organizationId, organizationId),
				inArray(inventoryItems.id, sortedIds),
			),
		)
		.orderBy(asc(inventoryItems.id))
		.for("update");

	const lockedById = new Map(locked.map((row) => [row.id, row]));
	const updatedItems: Array<Record<string, unknown>> = [];
	const missingIds: string[] = [];

	if (!allowOverdraft) {
		const shortfallIds = sortedIds.filter((id) => {
			const adj = aggregated.get(id);
			const item = lockedById.get(id);
			return (
				adj !== undefined &&
				adj.adjustment < 0 &&
				Number(item?.stockQuantity ?? 0) + adj.adjustment < 0
			);
		});
		if (shortfallIds.length > 0) {
			return reply.status(409).send({
				error: "InsufficientStock",
				message: `Инвентаризация не проведена: недостача больше остатка по позициям (${shortfallIds.length} шт.). Скорректируйте количество до фактического остатка либо повторите с явным allowOverdraft: true от роли со складскими полномочиями.`,
				itemIds: shortfallIds,
			});
		}
	}

	for (const itemId of sortedIds) {
		const adj = aggregated.get(itemId);
		const item = lockedById.get(itemId);
		if (!item) {
			missingIds.push(itemId);
			continue;
		}
		if (!adj || adj.adjustment === 0) continue;

		if (adj.adjustment > 0) {
			const itemCostKop = resolveCostKopecks(
				item.unitCostKopecks,
				undefined,
				item.pricePerUnitKopecks,
				item.pricePerUnit,
			);
			const purchasePrice =
				adj.purchasePricePerUnit != null
					? adj.purchasePricePerUnit
					: itemCostKop > 0n
						? kopecksToRubles(Number(itemCostKop))
						: undefined;
			await fefoStockService.receiveBatch(tx, {
				organizationId,
				inventoryItemId: item.id,
				batchNumber:
					adj.batchNumber ||
					item.lotNumber ||
					`INV-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`,
				expirationDate: adj.expirationDate || item.expirationDate || getDefaultExpirationDate(),
				quantity: adj.adjustment,
				purchasePricePerUnit: purchasePrice,
				barcode: item.barcode || undefined,
				userId: effectiveUserId,
				notes: reason,
			});
		} else {
			await fefoStockService.deductFefo(tx, {
				organizationId,
				inventoryItemId: item.id,
				requiredQty: Math.abs(adj.adjustment),
				userId: effectiveUserId,
				allowOverdraft,
				transactionType: "write_off",
				notes: reason,
			});
			if (allowOverdraft) {
				request.log.warn(
					{
						organizationId,
						itemId: item.id,
						userId: effectiveUserId,
						role: actorRole,
						currentStock: Number(item.stockQuantity ?? 0),
						requiredQty: Math.abs(adj.adjustment),
					},
					"inventory_overdraft_allowed_by_explicit_flag",
				);
			}
		}

		const [refreshed] = await tx
			.select()
			.from(inventoryItems)
			.where(and(eq(inventoryItems.id, item.id), eq(inventoryItems.organizationId, organizationId)))
			.limit(1);
		if (refreshed) {
			updatedItems.push({
				...refreshed,
				unitCostKopecks: refreshed.unitCostKopecks != null ? Number(refreshed.unitCostKopecks) : 0,
				pricePerUnitKopecks:
					refreshed.pricePerUnitKopecks != null ? Number(refreshed.pricePerUnitKopecks) : 0,
			});
		}
	}

	return reply.status(200).send({
		success: true,
		adjustedCount: updatedItems.length,
		missingIds,
		items: updatedItems,
	});
}

export const stockLedgerRoutes: FastifyPluginAsync = async (
	server: FastifyInstance,
) => {
	defineTenantMutation(server, {
		method: "POST",
		path: "/:organizationId/stock/batch-adjust",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: requiredOrgParamSchema,
		handler: async ({ tx, organizationId, params, request, reply }) =>
			handleBatchStockAdjustment(tx, organizationId, request, reply, params.organizationId),
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/stock/batch-adjust",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) =>
			handleBatchStockAdjustment(tx, organizationId, request, reply),
	});

	// PATCH adjust stock quantity (staff/admin only)
	defineTenantMutation(server, {
		method: "PATCH",
		path: "/:organizationId/:itemId/stock",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => {
			const typedReq = request as FastifyRequest<{
				Params: { organizationId?: string; itemId: string };
				Body: { adjustment: number };
			}>;
			return handleStockAdjustment(tx, organizationId, typedReq, reply, typedReq.params.organizationId);
		},
	});

	// Dual-Route Parity: unparameterized route using session / token organizationId (Mandate 8n)
	defineTenantMutation(server, {
		method: "PATCH",
		path: "/:itemId/stock",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => {
			const typedReq = request as FastifyRequest<{
				Params: { organizationId?: string; itemId: string };
				Body: { adjustment: number };
			}>;
			return handleStockAdjustment(tx, organizationId, typedReq, reply);
		},
	});
};

import {
	commitEdoUpdBodySchema,
	createInventorySupplierSchema,
	generateSuggestedPurchaseOrdersBodySchema,
	implantScanMarginBodySchema,
	listPurchaseOrdersQuerySchema,
	listSkuMappingsQuerySchema,
	parseEdoUpdBodySchema,
	procurementForecastQuerySchema,
	supplierIdParamsSchema,
	unitEconomicsQuerySchema,
	updateInventorySupplierSchema,
	upsertSupplierSkuMappingSchema,
} from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { Readable } from "node:stream";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	inventorySuppliers,
	purchaseOrderItems,
	purchaseOrders,
	supplierSkuMappings,
} from "../../db/schema.js";
import { isExecutiveRole } from "../../security/permissions.js";
import { requireExecutiveAccess } from "../analytics/executiveAccessGuard.js";
import {
	commitEdoUpd,
	computeProcurementForecast,
	generateSuggestedPurchaseOrders,
	matchAndEnrichEdoUpd,
	parseEdoUpdXmlStream,
	queryUnitEconomicsAnalytics,
	recordImplantScanAndRecomputeMargin,
	stringToChunkedStream,
	SupplyEdoDomainError,
} from "../../services/supplyEdo/index.js";
import { DEFAULT_LEAD_TIME_DAYS } from "../../services/inventory/inventoryConsumptionSql.js";
import { registerEdoGatewayRoutes } from "./edoGatewayRoutes.js";

const STREAM_DECODE_CHUNK_BYTES = 64 * 1024;

function handleSupplyEdoDomainError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof SupplyEdoDomainError) {
		void reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	return false;
}

function base64ToChunkedStream(base64Input: string): Readable {
	const rawBuffer = Buffer.from(base64Input, "base64");
	let offset = 0;
	return new Readable({
		read() {
			if (offset >= rawBuffer.length) {
				this.push(null);
				return;
			}
			const nextEnd = Math.min(offset + STREAM_DECODE_CHUNK_BYTES, rawBuffer.length);
			const slice = rawBuffer.subarray(offset, nextEnd);
			offset = nextEnd;
			this.push(slice);
		},
	});
}

export async function registerSupplyEdoRoutes(
	app: FastifyInstance,
): Promise<void> {
	// 1. Потоковый SAX-разбор XML УПД (5.01 / 5.03) + 3-уровневый матчинг (SKU -> pg_trgm -> Zero-PII LLM вне TX)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/supply/edo/upd/parse",
		permission: "inventory.write",
		authOptions: { requireStaffToken: true },
		bodyLimit: 14 * 1024 * 1024,
		handler: async ({ organizationId, request, reply, runReadTx }) => {
			try {
				let xmlSource: AsyncIterable<Buffer | string>;
				let supplierId: string | undefined;
				let useLlmFallback: boolean | undefined;

				if (typeof request.body === "string") {
					xmlSource = stringToChunkedStream(request.body);
				} else if (Buffer.isBuffer(request.body)) {
					const buf = request.body;
					let offset = 0;
					xmlSource = new Readable({
						read() {
							if (offset >= buf.length) {
								this.push(null);
								return;
							}
							const end = Math.min(offset + STREAM_DECODE_CHUNK_BYTES, buf.length);
							this.push(buf.subarray(offset, end));
							offset = end;
						},
					});
				} else {
					const parsedBody = parseEdoUpdBodySchema.safeParse(request.body);
					if (!parsedBody.success) {
						return reply.code(400).send({
							error: "ValidationError",
							message: "Передайте корректный XML-документ УПД (xmlContent или xmlBase64).",
							details: parsedBody.error.issues,
						});
					}
					supplierId = parsedBody.data.supplierId;
					useLlmFallback = parsedBody.data.useLlmFallback;
					xmlSource = parsedBody.data.xmlBase64
						? base64ToChunkedStream(parsedBody.data.xmlBase64)
						: stringToChunkedStream(parsedBody.data.xmlContent ?? "");
				}

				const rawDoc = await parseEdoUpdXmlStream(xmlSource);
				const enriched = await matchAndEnrichEdoUpd({
					organizationId,
					parsedDoc: rawDoc,
					runReadTx,
					...(supplierId !== undefined ? { supplierId } : {}),
					...(useLlmFallback !== undefined ? { useLlmFallback } : {}),
				});

				return { ok: true, data: enriched };
			} catch (err: unknown) {
				if (handleSupplyEdoDomainError(err, reply)) {
					return reply;
				}
				throw err;
			}
		},
	});

	// 2. Атомарное проведение УПД: партии, упаковка, Soft Negative Stock backfill, закрытие PO
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/supply/edo/upd/commit",
		permission: "inventory.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: commitEdoUpdBodySchema,
		onHandlerError: handleSupplyEdoDomainError,
		handler: async ({ tx, organizationId, principal, body }) => {
			const data = await commitEdoUpd(
				tx,
				organizationId,
				principal.userId,
				body,
			);
			return { ok: true, data };
		},
	});

	// 3. ROP-прогноз закупок (расход 90 дн., срез 30 дн., подтверждённый BOM 14 дн. и страховой запас)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/supply/procurement/forecast",
		permission: "inventory.read",
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: procurementForecastQuerySchema,
		onHandlerError: handleSupplyEdoDomainError,
		handler: async ({ tx, organizationId, query }) => {
			const data = await computeProcurementForecast(tx, organizationId, {
				...(query.clinicId !== undefined ? { clinicId: query.clinicId } : {}),
				...(query.supplierId !== undefined ? { supplierId: query.supplierId } : {}),
				...(query.onlyDeficit !== undefined ? { onlyDeficit: query.onlyDeficit } : {}),
				...(query.limit !== undefined ? { limit: query.limit } : {}),
			});
			return { ok: true, data };
		},
	});

	// 4. Автогенерация suggested purchase_orders по дефициту ROP
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/supply/purchase-orders/generate-suggested",
		permission: "inventory.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: generateSuggestedPurchaseOrdersBodySchema,
		onHandlerError: handleSupplyEdoDomainError,
		handler: async ({ tx, organizationId, principal, body }) => {
			const data = await generateSuggestedPurchaseOrders(
				tx,
				organizationId,
				principal.userId,
				body,
			);
			return { ok: true, data };
		},
	});

	// 5. Список заказов поставщикам с позициями
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/supply/purchase-orders",
		permission: "inventory.read",
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: listPurchaseOrdersQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const orders = await tx
				.select()
				.from(purchaseOrders)
				.where(
					and(
						eq(purchaseOrders.organizationId, organizationId),
						query.status ? eq(purchaseOrders.status, query.status) : undefined,
						query.clinicId ? eq(purchaseOrders.clinicId, query.clinicId) : undefined,
						query.supplierId
							? eq(purchaseOrders.supplierId, query.supplierId)
							: undefined,
					),
				)
				.orderBy(desc(purchaseOrders.createdAt))
				.limit(query.limit ?? 50);

			const orderIds = orders.map((o) => o.id);
			const items =
				orderIds.length > 0
					? await tx
							.select()
							.from(purchaseOrderItems)
							.where(
								and(
									eq(purchaseOrderItems.organizationId, organizationId),
									inArray(purchaseOrderItems.purchaseOrderId, orderIds),
								),
							)
							.orderBy(asc(purchaseOrderItems.createdAt))
					: [];

			const itemsByOrderId = new Map<string, Array<typeof purchaseOrderItems.$inferSelect>>();
			for (const item of items) {
				const list = itemsByOrderId.get(item.purchaseOrderId) ?? [];
				list.push(item);
				itemsByOrderId.set(item.purchaseOrderId, list);
			}

			return {
				ok: true,
				data: orders.map((o) => ({
					...o,
					items: itemsByOrderId.get(o.id) ?? [],
				})),
			};
		},
	});

	// 6. CRUD поставщиков
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/supply/suppliers",
		permission: "inventory.read",
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		handler: async ({ tx, organizationId }) => {
			const rows = await tx
				.select()
				.from(inventorySuppliers)
				.where(eq(inventorySuppliers.organizationId, organizationId))
				.orderBy(asc(inventorySuppliers.name), asc(inventorySuppliers.id))
				.limit(500);
			return { ok: true, data: rows };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/supply/suppliers",
		permission: "inventory.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createInventorySupplierSchema,
		onHandlerError: handleSupplyEdoDomainError,
		handler: async ({ tx, organizationId, body, reply }) => {
			const [created] = await tx
				.insert(inventorySuppliers)
				.values({
					organizationId,
					name: body.name,
					inn: body.inn ?? null,
					kpp: body.kpp ?? null,
					edoOperator: body.edoOperator ?? "manual",
					edoBoxId: body.edoBoxId ?? null,
					leadTimeDays: body.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS,
					paymentTermsDays: body.paymentTermsDays ?? 0,
					phone: body.phone ?? null,
					email: body.email ?? null,
					isActive: body.isActive ?? true,
				})
				.returning();
			reply.code(201);
			return { ok: true, data: created };
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/supply/suppliers/:id",
		permission: "inventory.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: supplierIdParamsSchema,
		bodySchema: updateInventorySupplierSchema,
		onHandlerError: handleSupplyEdoDomainError,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			const [existing] = await tx
				.select()
				.from(inventorySuppliers)
				.where(
					and(
						eq(inventorySuppliers.organizationId, organizationId),
						eq(inventorySuppliers.id, params.id),
					),
				)
				.orderBy(asc(inventorySuppliers.id))
				.for("update")
				.limit(1);

			if (!existing) {
				reply.code(404);
				return { error: "SupplierNotFound", message: "Поставщик не найден." };
			}

			const [updated] = await tx
				.update(inventorySuppliers)
				.set({
					...(body.name !== undefined ? { name: body.name } : {}),
					...(body.inn !== undefined ? { inn: body.inn } : {}),
					...(body.kpp !== undefined ? { kpp: body.kpp } : {}),
					...(body.edoOperator !== undefined ? { edoOperator: body.edoOperator } : {}),
					...(body.edoBoxId !== undefined ? { edoBoxId: body.edoBoxId } : {}),
					...(body.leadTimeDays !== undefined ? { leadTimeDays: body.leadTimeDays } : {}),
					...(body.paymentTermsDays !== undefined
						? { paymentTermsDays: body.paymentTermsDays }
						: {}),
					...(body.phone !== undefined ? { phone: body.phone } : {}),
					...(body.email !== undefined ? { email: body.email } : {}),
					...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(inventorySuppliers.organizationId, organizationId),
						eq(inventorySuppliers.id, params.id),
					),
				)
				.returning();
			return { ok: true, data: updated };
		},
	});

	// 7. CRUD сопоставлений артикулов поставщика (supplier_sku_mappings)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/supply/sku-mappings",
		permission: "inventory.read",
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: listSkuMappingsQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const rows = await tx
				.select()
				.from(supplierSkuMappings)
				.where(
					and(
						eq(supplierSkuMappings.organizationId, organizationId),
						query.supplierId
							? eq(supplierSkuMappings.supplierId, query.supplierId)
							: undefined,
						query.inventoryItemId
							? eq(supplierSkuMappings.inventoryItemId, query.inventoryItemId)
							: undefined,
					),
				)
				.orderBy(desc(supplierSkuMappings.updatedAt), asc(supplierSkuMappings.id))
				.limit(2000);
			return { ok: true, data: rows };
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/supply/sku-mappings",
		permission: "inventory.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: upsertSupplierSkuMappingSchema,
		onHandlerError: handleSupplyEdoDomainError,
		handler: async ({ tx, organizationId, body }) => {
			const [upserted] = await tx
				.insert(supplierSkuMappings)
				.values({
					organizationId,
					supplierId: body.supplierId,
					supplierSku: body.supplierSku,
					supplierItemName: body.supplierItemName,
					inventoryItemId: body.inventoryItemId,
					packMultiplier: body.packMultiplier,
					lastUnitCostKopecks: BigInt(body.lastUnitCostKopecks ?? 0),
					lastMatchedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [
						supplierSkuMappings.organizationId,
						supplierSkuMappings.supplierId,
						supplierSkuMappings.supplierSku,
					],
					set: {
						supplierItemName: body.supplierItemName,
						inventoryItemId: body.inventoryItemId,
						packMultiplier: body.packMultiplier,
						...(body.lastUnitCostKopecks !== undefined
							? { lastUnitCostKopecks: BigInt(body.lastUnitCostKopecks) }
							: {}),
						lastMatchedAt: new Date(),
						updatedAt: new Date(),
					},
				})
				.returning();
			return { ok: true, data: upserted };
		},
	});

	// 8. Быстрый 1-сек контур сканирования UDI/DataMatrix имплантата -> пересчёт маржинальности визита
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/supply/implants/scan-margin",
		permission: "clinical.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: implantScanMarginBodySchema,
		onHandlerError: handleSupplyEdoDomainError,
		handler: async ({ tx, organizationId, principal, body }) => {
			const data = await recordImplantScanAndRecomputeMargin(
				tx,
				organizationId,
				principal.userId,
				body,
			);
			return { ok: true, data };
		},
	});

	// 9. Аналитика юнит-экономики визитов (строгий доступ через SSOT analytics.pnl; соло-врач — через requireExecutiveAccess)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/analytics/unit-economics",
		permission: {
			customCheck: async (principal, request, reply) => {
				const role = (principal.role ?? "").toLowerCase();
				if (role !== "doctor" && !isExecutiveRole(role)) {
					return false;
				}
				return Boolean(await requireExecutiveAccess(request, reply));
			},
		},
		authOptions: { requireStaffToken: true },
		querySchema: unitEconomicsQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const data = await queryUnitEconomicsAnalytics(tx, organizationId, query);
			return { ok: true, data };
		},
	});

	await registerEdoGatewayRoutes(app);
}

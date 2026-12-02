import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { generateUuidV7, isValidUuid } from "@dental/shared";
import {
	defineStreamRoute,
	defineTenantQuery,
	type TenantTxRunner,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import { labItems, labOrders } from "../../db/schema.js";
import { createLabItemSchema, updateLabItemSchema } from "./types.js";
import {
	deleteLabItemTx,
	insertLabItemTx,
	updateLabItemTx,
} from "./orderItemsCrud.js";
import { LAB_READ_AUTH, labClinicalPermission } from "./ordersCrudRoutes.js";

function readRouteParam(rawParams: unknown, key: string): string {
	if (typeof rawParams !== "object" || rawParams === null) return "";
	const value = Reflect.get(rawParams, key);
	return typeof value === "string" ? value : "";
}

const LAB_ITEMS_READ_PERMISSION = labClinicalPermission("clinical.lab_order.read");
const LAB_ITEMS_WRITE_PERMISSION = labClinicalPermission("clinical.lab_order.write");

export async function registerOrderItemsRoutes(app: FastifyInstance) {
	// ─── Multi-Unit Restoration Items CRUD ───────────────────────────────────

	const getOrderItemsHandler = async (
		orgId: string,
		tx: TenantDb,
		rawParams: unknown,
		reply: FastifyReply,
	) => {
		const labOrderId = readRouteParam(rawParams, "id");

		const items = await tx
			.select()
			.from(labItems)
			.where(and(eq(labItems.organizationId, orgId), eq(labItems.labOrderId, labOrderId)))
			.orderBy(labItems.toothFdi);

		return reply.send({ items });
	};

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/lab-orders/:id/items",
		permission: LAB_ITEMS_READ_PERMISSION,
		authOptions: LAB_READ_AUTH,
		handler: async ({ organizationId, tx, request, reply }) =>
			getOrderItemsHandler(organizationId, tx, request.params, reply),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/lab/orders/:id/items",
		permission: LAB_ITEMS_READ_PERMISSION,
		authOptions: LAB_READ_AUTH,
		handler: async ({ organizationId, tx, request, reply }) =>
			getOrderItemsHandler(organizationId, tx, request.params, reply),
	});

	// ─── POST /items: Добавление позиции с неделимой транзакцией и пересчетом родителя (SEV-1 / Мандат 8bo) ───

	const postOrderItemHandler = async (
		orgId: string,
		runWriteTx: TenantTxRunner,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const rawIdempotencyKey =
			(request.headers?.["idempotency-key"] as string | undefined) ??
			(request.headers?.["x-idempotency-key"] as string | undefined) ??
			(request.headers?.["Idempotency-Key"] as string | undefined);

		let idempotencyKey = rawIdempotencyKey?.trim();
		if (!idempotencyKey) {
			idempotencyKey = generateUuidV7();
		} else if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);

		const parsed = createLabItemSchema.safeParse(request.body);
		if (!parsed.success) {
			const firstIssueMessage = parsed.error.issues[0]?.message;
			return reply.code(400).send({
				error: "LabItemValidationError",
				message:
					firstIssueMessage ??
					"Проверьте данные единицы протезирования (номер зуба, материал, цвет).",
				details: parsed.error.format(),
			});
		}

		const labOrderId = readRouteParam(request.params, "id");
		const body = parsed.data;

		const result = await runWriteTx(async (tx) => {
			const [order] = await tx
				.select({ id: labOrders.id })
				.from(labOrders)
				.where(
					and(
						eq(labOrders.id, labOrderId),
						eq(labOrders.organizationId, orgId),
					),
				)
				.orderBy(asc(labOrders.id))
				.for("update")
				.limit(1);

			if (!order) {
				return { kind: "not_found" as const };
			}

			const createdItem = await insertLabItemTx(tx, orgId, labOrderId, body);
			return { kind: "ok" as const, item: createdItem };
		});

		if (result.kind === "not_found") {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Наряд зуботехнической лаборатории не найден в текущей клинике.",
			});
		}

		return reply.status(201).send({ success: true, item: result.item });
	};

	const postItemSchema = {
		headers: {
			type: "object",
			description: "Добавление единицы протезирования с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/items",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: postItemSchema,
		handler: async ({ organizationId, runWriteTx, request, reply }) =>
			postOrderItemHandler(organizationId, runWriteTx, request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/lab/orders/:id/items",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: postItemSchema,
		handler: async ({ organizationId, runWriteTx, request, reply }) =>
			postOrderItemHandler(organizationId, runWriteTx, request, reply),
	});

	// ─── PUT /items/:itemId: Обновление позиции с неделимой транзакцией и пересчетом родителя (SEV-3 / Мандат 8bo) ───

	const putOrderItemHandler = async (
		orgId: string,
		runWriteTx: TenantTxRunner,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const rawIdempotencyKey =
			(request.headers?.["idempotency-key"] as string | undefined) ??
			(request.headers?.["x-idempotency-key"] as string | undefined) ??
			(request.headers?.["Idempotency-Key"] as string | undefined);

		let idempotencyKey = rawIdempotencyKey?.trim();
		if (!idempotencyKey) {
			idempotencyKey = generateUuidV7();
		} else if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);

		const parsed = updateLabItemSchema.safeParse(request.body);
		if (!parsed.success) {
			const firstIssueMessage = parsed.error.issues[0]?.message;
			return reply.code(400).send({
				error: "LabItemValidationError",
				message:
					firstIssueMessage ??
					"Проверьте данные единицы протезирования.",
				details: parsed.error.format(),
			});
		}

		const labOrderId = readRouteParam(request.params, "id");
		const itemId = readRouteParam(request.params, "itemId");
		const body = parsed.data;

		const result = await runWriteTx(async (tx) => {
			const [order] = await tx
				.select({ id: labOrders.id })
				.from(labOrders)
				.where(and(eq(labOrders.id, labOrderId), eq(labOrders.organizationId, orgId)))
				.orderBy(asc(labOrders.id))
				.for("update")
				.limit(1);

			if (!order) {
				return { kind: "order_not_found" as const };
			}

			const updatedItem = await updateLabItemTx(tx, orgId, labOrderId, itemId, body);
			if (!updatedItem) {
				return { kind: "item_not_found" as const };
			}

			return { kind: "ok" as const, item: updatedItem };
		});

		if (result.kind === "order_not_found") {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Наряд зуботехнической лаборатории не найден в текущей клинике.",
			});
		}
		if (result.kind === "item_not_found") {
			return reply.code(404).send({
				error: "LabItemNotFound",
				message: "Позиция изделия ЗТЛ не найдена в указанном наряде.",
			});
		}

		return reply.send({ success: true, item: result.item });
	};

	const putItemSchema = {
		headers: {
			type: "object",
			description: "Обновление единицы протезирования с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/clinical/lab-orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: putItemSchema,
		handler: async ({ organizationId, runWriteTx, request, reply }) =>
			putOrderItemHandler(organizationId, runWriteTx, request, reply),
	});
	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/lab/orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: putItemSchema,
		handler: async ({ organizationId, runWriteTx, request, reply }) =>
			putOrderItemHandler(organizationId, runWriteTx, request, reply),
	});

	// ─── DELETE /items/:itemId: Удаление позиции с неделимой транзакцией и пересчетом родителя (SEV-3 / Мандат 8bo) ───

	const deleteOrderItemHandler = async (
		orgId: string,
		runWriteTx: TenantTxRunner,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const rawIdempotencyKey =
			(request.headers?.["idempotency-key"] as string | undefined) ??
			(request.headers?.["x-idempotency-key"] as string | undefined) ??
			(request.headers?.["Idempotency-Key"] as string | undefined);

		let idempotencyKey = rawIdempotencyKey?.trim();
		if (!idempotencyKey) {
			idempotencyKey = generateUuidV7();
		} else if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);

		const labOrderId = readRouteParam(request.params, "id");
		const itemId = readRouteParam(request.params, "itemId");

		const result = await runWriteTx(async (tx) => {
			const [order] = await tx
				.select({ id: labOrders.id })
				.from(labOrders)
				.where(and(eq(labOrders.id, labOrderId), eq(labOrders.organizationId, orgId)))
				.orderBy(asc(labOrders.id))
				.for("update")
				.limit(1);

			if (!order) {
				return { kind: "order_not_found" as const };
			}

			const deletedItem = await deleteLabItemTx(tx, orgId, labOrderId, itemId);
			if (!deletedItem) {
				return { kind: "item_not_found" as const };
			}

			return { kind: "ok" as const, deletedItem };
		});

		if (result.kind === "order_not_found") {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Наряд зуботехнической лаборатории не найден в текущей клинике.",
			});
		}
		if (result.kind === "item_not_found") {
			return reply.code(404).send({
				error: "LabItemNotFound",
				message: "Позиция изделия ЗТЛ не найдена в указанном наряде.",
			});
		}

		return reply.send({ success: true, deletedId: itemId });
	};

	const deleteItemSchema = {
		headers: {
			type: "object",
			description: "Удаление единицы протезирования с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineStreamRoute(app, {
		method: "DELETE",
		path: "/api/clinical/lab-orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: deleteItemSchema,
		handler: async ({ organizationId, runWriteTx, request, reply }) =>
			deleteOrderItemHandler(organizationId, runWriteTx, request, reply),
	});
	defineStreamRoute(app, {
		method: "DELETE",
		path: "/api/lab/orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		schema: deleteItemSchema,
		handler: async ({ organizationId, runWriteTx, request, reply }) =>
			deleteOrderItemHandler(organizationId, runWriteTx, request, reply),
	});
}

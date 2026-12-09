import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { generateUuidV7, isValidUuid } from "@dental/shared";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import { labItems, labOrders } from "../../db/schema.js";
import { extractIdempotencyKey } from "../../utils/httpIdempotency.js";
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
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const rawIdempotencyKey = extractIdempotencyKey(request);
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
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Наряд зуботехнической лаборатории не найден в текущей клинике.",
			});
		}

		const createdItem = await insertLabItemTx(tx, orgId, labOrderId, body);
		return reply.status(201).send({ success: true, item: createdItem });
	};

	const postItemSchema = {
		headers: {
			type: "object",
			description: "Добавление единицы протезирования с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/lab-orders/:id/items",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: postItemSchema,
		handler: async ({ organizationId, tx, request, reply }) =>
			postOrderItemHandler(organizationId, tx, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab/orders/:id/items",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "optional_header",
		schema: postItemSchema,
		handler: async ({ organizationId, tx, request, reply }) =>
			postOrderItemHandler(organizationId, tx, request, reply),
	});

	// ─── PUT /items/:itemId: Обновление позиции с неделимой транзакцией и пересчетом родителя (SEV-3 / Мандат 8bo) ───

	const putOrderItemHandler = async (
		orgId: string,
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const rawIdempotencyKey = extractIdempotencyKey(request);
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

		const [order] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(and(eq(labOrders.id, labOrderId), eq(labOrders.organizationId, orgId)))
			.orderBy(asc(labOrders.id))
			.for("update")
			.limit(1);

		if (!order) {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Наряд зуботехнической лаборатории не найден в текущей клинике.",
			});
		}

		const updatedItem = await updateLabItemTx(tx, orgId, labOrderId, itemId, body);
		if (!updatedItem) {
			return reply.code(404).send({
				error: "LabItemNotFound",
				message: "Позиция изделия ЗТЛ не найдена в указанном наряде.",
			});
		}

		return reply.send({ success: true, item: updatedItem });
	};

	const putItemSchema = {
		headers: {
			type: "object",
			description: "Обновление единицы протезирования с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/clinical/lab-orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: putItemSchema,
		handler: async ({ organizationId, tx, request, reply }) =>
			putOrderItemHandler(organizationId, tx, request, reply),
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/lab/orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: putItemSchema,
		handler: async ({ organizationId, tx, request, reply }) =>
			putOrderItemHandler(organizationId, tx, request, reply),
	});

	// ─── DELETE /items/:itemId: Удаление позиции с неделимой транзакцией и пересчетом родителя (SEV-3 / Мандат 8bo) ───

	const deleteOrderItemHandler = async (
		orgId: string,
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const rawIdempotencyKey = extractIdempotencyKey(request);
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

		const [order] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(and(eq(labOrders.id, labOrderId), eq(labOrders.organizationId, orgId)))
			.orderBy(asc(labOrders.id))
			.for("update")
			.limit(1);

		if (!order) {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Наряд зуботехнической лаборатории не найден в текущей клинике.",
			});
		}

		const deletedItem = await deleteLabItemTx(tx, orgId, labOrderId, itemId);
		if (!deletedItem) {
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
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/clinical/lab-orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: deleteItemSchema,
		handler: async ({ organizationId, tx, request, reply }) =>
			deleteOrderItemHandler(organizationId, tx, request, reply),
	});
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/lab/orders/:id/items/:itemId",
		permission: LAB_ITEMS_WRITE_PERMISSION,
		authOptions: LAB_READ_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: deleteItemSchema,
		handler: async ({ organizationId, tx, request, reply }) =>
			deleteOrderItemHandler(organizationId, tx, request, reply),
	});
}

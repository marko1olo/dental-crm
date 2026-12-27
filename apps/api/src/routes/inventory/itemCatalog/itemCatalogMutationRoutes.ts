import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import {
	handleCreateInventoryItem,
	handleDeleteInventoryItem,
	handlePatchInventoryItem,
	handleUpdateInventoryItem,
} from "./itemCatalogMutations.js";

const INVENTORY_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: true,
} as const;

const orgOrAliasParamsSchema = z.object({
	organizationId: z.union([z.literal("current"), z.literal("items"), z.string().uuid()]),
});

const orgAliasItemParamsSchema = z.object({
	organizationId: z.union([z.literal("current"), z.string().uuid()]),
	itemId: z.string().min(1),
});

const itemIdOnlyParamsSchema = z.object({
	itemId: z.string().min(1),
});

export const registerItemCatalogMutations = (server: FastifyInstance): void => {
	// POST new inventory item (staff/admin only) — /:organizationId/items и /items удалены по 2FP (канон: POST /:organizationId)
	defineTenantMutation(server, {
		method: "POST",
		path: "/:organizationId",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: resolvedOrgId, request, reply }) => {
			const parsedParams = orgOrAliasParamsSchema.safeParse(request.params ?? {});
			if (!parsedParams.success) {
				return reply.code(400).send({ error: "ValidationError", message: "Некорректный UUID организации" });
			}
			const { organizationId } = parsedParams.data;
			const effectiveOrgId =
				organizationId === "current" || organizationId === "items"
					? resolvedOrgId
					: organizationId;
			if (resolvedOrgId !== effectiveOrgId) {
				return reply.code(403).send({ error: "Forbidden" });
			}

			return handleCreateInventoryItem(effectiveOrgId, request.body, request, reply, tx);
		},
	});

	// PUT update inventory item details (staff/admin only) — /:organizationId/items/:itemId и /items/:itemId удалены по 2FP (канон: PUT /:organizationId/:itemId)
	defineTenantMutation(server, {
		method: "PUT",
		path: "/:organizationId/:itemId",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ tx, organizationId: resolvedOrgId, request, reply }) => {
			const parsedParams = orgAliasItemParamsSchema.safeParse(request.params ?? {});
			if (!parsedParams.success) {
				return reply.code(400).send({ error: "ValidationError", message: "Некорректные параметры запроса" });
			}
			const { organizationId, itemId } = parsedParams.data;
			const targetOrgId = organizationId === "current" ? resolvedOrgId : organizationId;
			if (resolvedOrgId !== targetOrgId) {
				return reply.code(403).send({ error: "Forbidden" });
			}

			return handleUpdateInventoryItem(targetOrgId, itemId, request.body, reply, tx);
		},
	});

	// DELETE inventory item (admin only) — /:organizationId/items/:itemId и /items/:itemId удалены по 2FP (канон: DELETE /:organizationId/:itemId)
	defineTenantMutation(server, {
		method: "DELETE",
		path: "/:organizationId/:itemId",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ tx, organizationId: resolvedOrgId, request, reply }) => {
			const parsedParams = orgAliasItemParamsSchema.safeParse(request.params ?? {});
			if (!parsedParams.success) {
				return reply.code(400).send({ error: "ValidationError", message: "Некорректные параметры запроса" });
			}
			const { organizationId, itemId } = parsedParams.data;
			const targetOrgId = organizationId === "current" ? resolvedOrgId : organizationId;
			if (resolvedOrgId !== targetOrgId) {
				return reply.code(403).send({ error: "Forbidden" });
			}

			return handleDeleteInventoryItem(targetOrgId, itemId, reply, tx);
		},
	});

	// PATCH /items/:itemId — каноническое частичное обновление с orgId из сессии (/:organizationId/items/:itemId и /:organizationId/:itemId удалены по 2FP)
	defineTenantMutation(server, {
		method: "PATCH",
		path: "/items/:itemId",
		permission: "inventory.write",
		authOptions: INVENTORY_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: resolvedOrgId, request, reply }) => {
			const parsedParams = itemIdOnlyParamsSchema.safeParse(request.params ?? {});
			if (!parsedParams.success) {
				return reply.code(400).send({ error: "ValidationError", message: "Не указан itemId" });
			}
			return handlePatchInventoryItem(resolvedOrgId, parsedParams.data.itemId, request.body, reply, tx);
		},
	});
};

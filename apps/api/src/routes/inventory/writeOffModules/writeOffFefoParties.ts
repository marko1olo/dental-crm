/**
 * writeOffFefoParties.ts — Партионный учет FEFO и списание со склада (Мандат 8b, <= 110L).
 * Реализует Mandate 8n (Soft Negative Stock: 0-блокировка врача, отсутствие 422 ошибок).
 */

import { safeLogError } from "../../../observability/logger.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isValidUuid } from "@dental/shared";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { inventoryDeductBatchBodySchema, inventoryDeductItemSchema } from "../types.js";
import { executeFefoBatchDeduction } from "./writeOffFefoExecution.js";

const INVENTORY_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const idempotencyKeyFieldSchema = z
	.object({
		idempotencyKey: z.unknown().optional(),
	})
	.passthrough();

const optionalOrgParamsSchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.strict();

const optionalOrgBodySchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.passthrough();

export async function handleDeductRequest(
	organizationId: string,
	rawBody: unknown,
	request: FastifyRequest,
	reply: FastifyReply,
	executor?: TenantDb,
) {
	const parsedIdem = idempotencyKeyFieldSchema.safeParse(rawBody);
	const bodyIdemKey = parsedIdem.success ? parsedIdem.data.idempotencyKey : null;
	const rawIdemKey = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"] ?? bodyIdemKey;
	const idemKeyStr = Array.isArray(rawIdemKey) ? rawIdemKey[0] : rawIdemKey;
	if (idemKeyStr && typeof idemKeyStr === "string" && idemKeyStr.trim() && !isValidUuid(idemKeyStr.trim())) {
		return reply.status(400).send({ error: "InvalidIdempotencyKey", message: "Idempotency-Key должен содержать валидный UUID" });
	}

	const parsed = inventoryDeductBatchBodySchema.safeParse(rawBody);
	if (!parsed.success) {
		return reply.status(400).send({ error: "ValidationError", message: "Неверный формат данных списания", details: parsed.error.errors });
	}

	let itemsList: z.infer<typeof inventoryDeductItemSchema>[] = [];
	let commonReason: string | undefined;
	let visitId: string | undefined;
	let allowOverdraftDefault = true;

	if (Array.isArray(parsed.data)) {
		itemsList = parsed.data;
	} else if (("items" in parsed.data && Array.isArray(parsed.data.items)) || ("materials" in parsed.data && Array.isArray(parsed.data.materials))) {
		itemsList = parsed.data.materials && parsed.data.materials.length > 0 ? parsed.data.materials : (parsed.data.items ?? []);
		commonReason = parsed.data.reason || parsed.data.notes || (parsed.data.operationTitle ? `Списание под «${parsed.data.operationTitle}» (FEFO)` : undefined);
		visitId = parsed.data.visitId;
		allowOverdraftDefault = parsed.data.allowOverdraft ?? true;
	} else {
		const singleItem = inventoryDeductItemSchema.safeParse(parsed.data);
		if (singleItem.success) {
			itemsList = [singleItem.data];
		}
	}

	if (itemsList.length === 0) return reply.status(400).send({ error: "EmptyDeduction", message: "Список материалов для списания пуст" });

	const identity = getRequestIdentity(request);
	const effectiveUserId = identity.userId ?? request.user?.id ?? null;

	try {
		const runDeduct = async (tx: TenantDb) =>
			executeFefoBatchDeduction(tx, { organizationId, items: itemsList, commonReason, visitId, allowOverdraftDefault, effectiveUserId });
		const results = executor ? await runDeduct(executor) : await withTenantWriteCtx(organizationId, runDeduct);
		const hasOverdraft = results.some((r) => r.isOverdraft);
		return reply.status(200).send({
			success: true,
			count: results.length,
			items: results,
			hasOverdraft,
			isOverdraft: hasOverdraft,
			warning: hasOverdraft ? "Зафиксирован технический перерасход (мягкий овердрафт). Клинический процесс не блокируется." : undefined,
			message: `Списано позиций по FEFO: ${results.length}`,
		});
	} catch (error: unknown) {
		request.log.error({ err: safeLogError(error) }, "Fatal error during FEFO stock deduction in database");
		return reply.status(500).send({
			success: false,
			error: "InternalServerError",
			message: "Внутренняя ошибка сервера при списании",
		});
	}
}

export async function registerFefoPartiesRoutes(server: FastifyInstance): Promise<void> {
	const registerDeduct = (path: string) => {
		defineTenantMutation(server, {
			method: "POST",
			path,
			permission: "inventory.write",
			authOptions: INVENTORY_WRITE_AUTH,
			idempotency: "optional_header",
			paramsSchema: optionalOrgParamsSchema,
			handler: async ({ tx, organizationId: resolvedOrgId, params, request, reply }) => {
				const parsedOrgBody = optionalOrgBodySchema.safeParse(request.body);
				const bodyOrgId = parsedOrgBody.success ? parsedOrgBody.data.organizationId : undefined;
				const targetOrgId = params.organizationId || bodyOrgId || resolvedOrgId;
				if (targetOrgId !== resolvedOrgId) return reply.code(403).send({ error: "Forbidden" });
				return handleDeductRequest(targetOrgId, request.body, request, reply, tx);
			},
		});
	};

	registerDeduct("/:organizationId/deduct");
	registerDeduct("/deduct");
	registerDeduct("/:organizationId/write-off");
	registerDeduct("/write-off");
	registerDeduct("/:organizationId/inventory/write-off");
	registerDeduct("/inventory/write-off");
	registerDeduct("/:organizationId/writeoff");
	registerDeduct("/writeoff");
	registerDeduct("/:organizationId/transactions");
	registerDeduct("/transactions");
	registerDeduct("/:organizationId/quick-deduct-surgical");
	registerDeduct("/quick-deduct-surgical");
}

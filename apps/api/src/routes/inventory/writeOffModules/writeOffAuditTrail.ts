/**
 * writeOffAuditTrail.ts — Проводки, автосписание по визитам и аудит смены (Мандат 8b, <= 110L).
 * Обеспечивает Soft Negative Stock (Мандат 8n) и автономию врача (Мандат 8e).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
	processClinicalMaterialWriteoff,
	type ClinicalMaterialWriteoffResult,
} from "@dental/shared";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { publicApiErrorMessage } from "../../../serverModules/lifecycleHooks.js";
import { TreatmentConsumablesService } from "../../../services/treatmentConsumablesService.js";
import { visitDeductWithOptionalNormsSchema } from "../consumables/types.js";
import { normalizeVisitDeductionBody } from "./writeOffValidation.js";

const INVENTORY_WRITE_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

export async function handleDeductVisitRequest(
	organizationId: string,
	rawBody: unknown,
	request: FastifyRequest,
	reply: FastifyReply,
	executor?: TenantDb,
) {
	const normalizedBody = normalizeVisitDeductionBody(rawBody);
	const parsedBody = visitDeductWithOptionalNormsSchema.safeParse(normalizedBody);
	if (!parsedBody.success) {
		return reply.status(400).send({ error: "ValidationError", message: parsedBody.error.errors[0]?.message ?? "Неверные параметры запроса списания" });
	}

	const data = parsedBody.data;
	const identity = getRequestIdentity(request);
	const effectiveUserId = data.userId ?? identity.userId ?? request.user?.id ?? null;

	try {
		const runDeduct = async (tx: TenantDb) => {
			const clinicalNorms = "clinicalNorms" in data ? data.clinicalNorms : undefined;
			let twoLevelWriteoff: ClinicalMaterialWriteoffResult | undefined;
			let mergedItems = data.items ? [...data.items] : [];

			if (clinicalNorms && clinicalNorms.length > 0) {
				const materialIds = clinicalNorms.map((n) => n.inventoryItemId);
				const dbItems =
					materialIds.length > 0
						? await tx
								.select({
									id: schema.inventoryItems.id,
									stockQuantity: schema.inventoryItems.stockQuantity,
								})
								.from(schema.inventoryItems)
								.where(
									and(
										eq(schema.inventoryItems.organizationId, organizationId),
										inArray(schema.inventoryItems.id, materialIds),
									),
								)
						: [];
				const currentStocks: Record<string, number> = {};
				for (const row of dbItems) {
					currentStocks[row.id] = Number(row.stockQuantity ?? 0);
				}

				twoLevelWriteoff = processClinicalMaterialWriteoff({
					visitId: data.visitId,
					treatmentServiceId:
						("treatmentServiceId" in data ? data.treatmentServiceId : undefined) ??
						"visit-clinical-bom",
					treatmentServiceTitle:
						("treatmentServiceTitle" in data ? data.treatmentServiceTitle : undefined) ??
						"Клиническое списание по приёму",
					norms: clinicalNorms,
					currentStocks,
					allowOverdraft: data.allowOverdraft ?? true,
				});

				const activeNormItems = [
					...twoLevelWriteoff.overheadItems,
					...twoLevelWriteoff.clinicalItems,
				]
					.filter((line) => !line.isOmitted && line.quantity > 0)
					.map((line) => ({
						inventoryItemId: line.inventoryItemId,
						quantity: line.quantity,
						reason:
							line.tier === "cheap_overhead"
								? "Уровень 1 · общеклинический норматив"
								: "Уровень 2 · клинический расходник (ВН/ВИ)",
					}));

				mergedItems = [...mergedItems, ...activeNormItems];
			}

			const deductionRes = await TreatmentConsumablesService.deductForVisit(tx, {
				organizationId,
				visitId: data.visitId,
				clientMutationId:
					data.clientMutationId ??
					(typeof request.headers["idempotency-key"] === "string"
						? request.headers["idempotency-key"]
						: null),
				userId: effectiveUserId,
				...(data.transactionType !== undefined ? { transactionType: data.transactionType } : {}),
				...(data.services !== undefined ? { services: data.services } : {}),
				...(mergedItems.length > 0 ? { items: mergedItems } : {}),
				...(data.carpulesCount !== undefined ? { carpulesCount: data.carpulesCount } : {}),
				...(data.drugName !== undefined ? { drugName: data.drugName } : {}),
				...(data.paperJournalAcknowledged !== undefined
					? { paperJournalAcknowledged: data.paperJournalAcknowledged }
					: {}),
				allowOverdraft: data.allowOverdraft ?? true,
			});

			return twoLevelWriteoff ? { ...deductionRes, twoLevelWriteoff } : deductionRes;
		};
		const result = executor ? await runDeduct(executor) : await withTenantWriteCtx(organizationId, runDeduct);
		return reply.send({ success: true, ...result, is_overdraft: Boolean(result.isOverdraft) });
	} catch (err: unknown) {
		request.log.error(
			{ err, organizationId, visitId: data.visitId },
			"Failed to execute visit inventory deduction",
		);
		return reply.status(500).send({
			error: "InventoryDeductionFailed",
			message: publicApiErrorMessage(err, 500),
		});
	}
}

const optionalOrgParamsSchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.strict();

const optionalOrgBodySchema = z
	.object({
		organizationId: z.unknown().optional(),
	})
	.passthrough();

export async function registerAuditTrailRoutes(server: FastifyInstance): Promise<void> {
	const registerVisit = (path: string) => {
		defineTenantMutation(server, {
			method: "POST",
			path,
			permission: "inventory.write",
			authOptions: INVENTORY_WRITE_AUTH,
			idempotency: "optional_header",
			paramsSchema: optionalOrgParamsSchema,
			handler: async ({ tx, organizationId: resolvedOrgId, params, request, reply }) => {
				const parsedOrgBody = optionalOrgBodySchema.safeParse(request.body);
				const bodyOrg =
					parsedOrgBody.success && typeof parsedOrgBody.data.organizationId === "string"
						? parsedOrgBody.data.organizationId
						: undefined;
				const targetOrgId = params.organizationId || (bodyOrg && /^[0-9a-f-]{36}$/i.test(bodyOrg) ? bodyOrg : resolvedOrgId);
				if (targetOrgId !== resolvedOrgId) return reply.code(403).send({ error: "Forbidden" });
				return handleDeductVisitRequest(targetOrgId, request.body, request, reply, tx);
			},
		});
	};

	registerVisit("/:organizationId/auto-bom-deduct");
	registerVisit("/auto-bom-deduct");
}

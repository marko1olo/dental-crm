import { and, desc, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { generateUuidV7, isValidUuid } from "@dental/shared";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import { labOrderEvents, labOrders } from "../../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../../security/medicalAuditTrail.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { extractIdempotencyKey } from "../../../utils/httpIdempotency.js";
import { evaluateLabClinicalAccess } from "../ordersCrudRoutes.js";
import { createLabOrderEventSchema } from "../types.js";
import { resolveLabEventActor } from "./pipelineStageHandler.js";

const labOrderIdParamSchema = z
	.object({
		id: z.string(),
	})
	.passthrough();

function readLabOrderIdParam(request: FastifyRequest): string {
	const parsed = labOrderIdParamSchema.safeParse(request.params);
	return parsed.success ? parsed.data.id : "";
}

export async function handleGetLabOrderEvents(
	request: FastifyRequest,
	reply: FastifyReply,
	externalTx?: TenantDb,
	preverifiedOrgId?: string,
	afterRead?: (fn: () => Promise<void>) => void,
) {
	let orgId = preverifiedOrgId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.read", {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		});
		if (!principal) return;
		orgId = principal.organizationId;
	}

	const { staffRole, evalAccess } = evaluateLabClinicalAccess(request);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.read",
			role: staffRole,
			message: `Отказ в доступе к журналу этапов ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const labOrderId = readLabOrderIdParam(request);
	if (!isValidUuid(labOrderId)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор заказа ЗТЛ (ожидается UUID).",
		});
	}

	const runQuery = (tx: TenantDb) =>
		tx
			.select()
			.from(labOrderEvents)
			.where(
				and(
					eq(labOrderEvents.organizationId, orgId),
					eq(labOrderEvents.labOrderId, labOrderId),
				),
			)
			.orderBy(desc(labOrderEvents.createdAt));

	const events = externalTx ? await runQuery(externalTx) : await withTenantReadCtx(orgId, runQuery);

	const runAudit = () =>
		auditMedicalAccessFromRequest(request, {
			organizationId: orgId,
			action: "VIEW_LAB_ORDER_EVENTS",
			diagnosis: "Журнал этапов наряд-заказа зуботехнической лаборатории",
			metadata: { labOrderId },
		});
	if (afterRead) {
		afterRead(runAudit);
	} else {
		await runAudit();
	}

	return reply.send({ events });
}

export async function handleCreateLabOrderEvent(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId?: string; tx?: TenantDb; runWriteTx?: TenantTxRunner },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.write", {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		});
		if (!principal) return;
		orgId = principal.organizationId;
	}

	const { staffRole, evalAccess } = evaluateLabClinicalAccess(request);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.write",
			role: staffRole,
			message: `Отказ в фиксации этапа ЗТЛ: ${evalAccess.reason}`,
		});
	}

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
	if (typeof reply.header === "function") {
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const labOrderId = readLabOrderIdParam(request);
	if (!isValidUuid(labOrderId)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор заказа ЗТЛ (ожидается UUID).",
		});
	}
	const parsed = createLabOrderEventSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "LabOrderEventValidationError",
			message: "Проверьте данные этапа наряда ЗТЛ.",
			details: parsed.error.format(),
		});
	}
	const body = parsed.data;

	const runEventTx = async (tx: TenantDb) => {
		const [order] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(
				and(
					eq(labOrders.id, labOrderId),
					eq(labOrders.organizationId, orgId),
				),
			)
			.limit(1);

		if (!order) {
			return { kind: "not_found" as const };
		}

		const resolvedActor = await resolveLabEventActor(request, tx, orgId, staffRole);
		const actorName =
			typeof body.actorName === "string" && body.actorName.trim().length > 0
				? body.actorName.trim()
				: resolvedActor.actorName;
		const actorType = body.actorType ?? resolvedActor.actorType;
		const actorId = body.actorId ?? resolvedActor.actorId;

		const [ev] = await tx
			.insert(labOrderEvents)
			.values({
				organizationId: orgId,
				labOrderId,
				milestone: body.milestone,
				actorType,
				actorId,
				actorName,
				notes: body.notes ?? null,
				barcodeScanned: body.barcodeScanned ?? null,
				photoUrls: body.photoUrls,
				cadPreviewGlbUrl: body.cadPreviewGlbUrl ?? null,
			})
			.returning();

		return { kind: "ok" as const, event: ev };
	};
	const result = ctx?.tx
		? await runEventTx(ctx.tx)
		: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(runEventTx);

	if (result.kind === "not_found") {
		return reply.code(404).send({
			error: "LabOrderNotFound",
			message: "Заказ-наряд ЗТЛ не найден в вашей клинике.",
		});
	}

	return reply.status(201).send({ success: true, event: result.event });
}

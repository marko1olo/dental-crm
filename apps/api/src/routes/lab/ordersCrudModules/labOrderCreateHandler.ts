import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isValidUuid } from "@dental/shared";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { getApiContainerForRequest } from "../../../di/createApiContainer.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { evaluateLabClinicalAccess } from "../ordersCrudRoutes.js";
import { insertLabOrderInDb } from "./labOrderDbOperations.js";
import { createLabOrderSchema } from "./labOrderValidationSchemas.js";

const labCreateIdempotencyBodySchema = z
	.object({
		idempotencyKey: z.string().optional(),
		clientMutationId: z.string().optional(),
	})
	.passthrough();

/**
 * POST /api/lab/orders
 * Создание нового наряд-заказа в зуботехническую лабораторию.
 */
export async function createLabOrderHandler(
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

	const headerIdem =
		typeof request.headers["idempotency-key"] === "string"
			? request.headers["idempotency-key"]
			: typeof request.headers["x-idempotency-key"] === "string"
				? request.headers["x-idempotency-key"]
				: undefined;
	const parsedIdemBody = labCreateIdempotencyBodySchema.safeParse(request.body);
	const rawIdempotencyKey =
		headerIdem ??
		(parsedIdemBody.success
			? (parsedIdemBody.data.idempotencyKey ?? parsedIdemBody.data.clientMutationId)
			: undefined);

	const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : undefined;
	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать корректный UUID (рекомендуется UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const identity = getRequestIdentity(request);
	const { staffRole, evalAccess } = evaluateLabClinicalAccess(request);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.write",
			role: staffRole,
			message: `Отказ в создании наряд-заказа ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const parsed = createLabOrderSchema.safeParse(request.body);
	if (!parsed.success) {
		const firstError = parsed.error.issues[0]?.message ?? "Проверьте корректность заполнения полей заказа ЗТЛ.";
		return reply.code(400).send({
			error: "ValidationError",
			message: firstError,
		});
	}

	const data = parsed.data;
	const currentUserId = identity.userId ?? request.user?.id ?? null;

	const container = getApiContainerForRequest(request);
	const securityDeps = container
		? {
				allowEphemeralSecret: container.policies.allowEphemeralLabPortalSecret,
				ephemeralSecretCache: container.state.labPortalEphemeralSecret,
				clock: container.clock,
			}
		: undefined;

	const result = ctx?.tx
		? await insertLabOrderInDb(ctx.tx, orgId, data, currentUserId, securityDeps)
		: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(async (tx) =>
				insertLabOrderInDb(tx, orgId, data, currentUserId, securityDeps),
			);

	if (result.kind === "patient_not_found") {
		return reply.code(404).send({
			error: "PatientNotFound",
			message: "Пациент не найден в вашей клинике.",
		});
	}

	if (result.kind === "doctor_not_found") {
		return reply.code(400).send({
			error: "DoctorRequired",
			message: "Не указан или не найден лечащий врач в клинике для оформления наряда ЗТЛ.",
		});
	}

	if (result.kind === "ambiguous_doctor") {
		return reply.code(409).send({
			error: "AmbiguousDoctor",
			message: "Найдено несколько активных врачей с таким ФИО — выберите врача явно.",
		});
	}

	if (result.kind === "appointment_not_found") {
		return reply.code(404).send({
			error: "AppointmentNotFound",
			message: "Указанный визит или приём не найден у этого пациента в вашей клинике.",
		});
	}

	if (result.kind === "treatment_plan_not_found") {
		return reply.code(404).send({
			error: "TreatmentPlanNotFound",
			message: "Указанный план лечения не найден у этого пациента в вашей клинике.",
		});
	}

	if (result.kind === "invalid_laboratory_id") {
		return reply.code(400).send({
			error: "InvalidLaboratoryId",
			message: "Идентификатор лаборатории должен быть корректным UUID.",
		});
	}

	if (result.kind === "laboratory_not_found") {
		return reply.code(404).send({
			error: "LabPartnerNotFound",
			message: "Зуботехническая лаборатория не найдена в вашей клинике.",
		});
	}

	if (result.kind === "invalid_due_date") {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректная дата срока выполнения наряда ЗТЛ.",
		});
	}

	if (result.kind === "invalid_amount") {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Стоимость и себестоимость наряда ЗТЛ должны быть корректными неотрицательными целыми числами в копейках.",
		});
	}

	if (result.kind === "material_required") {
		return reply.code(422).send({
			error: "LabMaterialRequired",
			message: "Укажите материал конструкции для выбранных зубов в наряде ЗТЛ.",
		});
	}

	const savedOrder = result.order;
	if (!savedOrder) {
		return reply.code(500).send({
			error: "LabOrderNotSaved",
			message: "Заказ в лабораторию не создан: сервер не сохранил запись. Проверьте данные и повторите попытку.",
		});
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(orgId, {
			type: "LAB_ORDER_UPDATED",
			payload: {
				patientId: savedOrder.patientId,
				orderId: savedOrder.id,
				status: savedOrder.status,
			},
		});
	});

	reply.code(201);
	return reply.send({
		success: true,
		data: savedOrder,
		...savedOrder,
	});
}

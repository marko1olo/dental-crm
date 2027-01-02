import type { FastifyReply, FastifyRequest } from "fastify";
import { isValidUuid } from "@dental/shared";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { getApiContainerForRequest } from "../../../di/createApiContainer.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { evaluateLabClinicalAccess } from "../ordersCrudRoutes.js";
import { updateLabOrderInDb } from "./labOrderDbOperations.js";
import { updateLabOrderSchema } from "./labOrderValidationSchemas.js";

/**
 * PUT /api/lab/orders/:id
 * Обновление заказа ЗТЛ клиникой с проверкой допустимости переходов состояний и идемпотентностью.
 */
export async function putLabOrderHandler(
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
			message: `Отказ в изменении наряд-заказа ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const rawId =
		typeof request.params === "object" && request.params !== null && "id" in request.params
			? request.params.id
			: undefined;
	const id = typeof rawId === "string" ? rawId : "";
	if (!id || id !== id.trim() || !isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор заказа ЗТЛ (ожидается UUID).",
		});
	}

	const rawIdempotencyKey = request.headers["idempotency-key"];
	const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : null;
	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный заголовок Idempotency-Key (ожидается UUID).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const parsed = updateLabOrderSchema.safeParse(request.body);
	if (!parsed.success) {
		const firstError = parsed.error.issues[0]?.message ?? "Некорректные параметры обновления заказа ЗТЛ.";
		return reply.code(400).send({
			error: "ValidationError",
			message: firstError,
		});
	}

	const updateData = parsed.data;
	const container = getApiContainerForRequest(request);
	const securityDeps = container
		? {
				allowEphemeralSecret: container.policies.allowEphemeralLabPortalSecret,
				ephemeralSecretCache: container.state.labPortalEphemeralSecret,
				clock: container.clock,
			}
		: undefined;
	const identity = getRequestIdentity(request);
	const actorNameRaw =
		typeof request.user?.fullName === "string" ? request.user.fullName : null;
	const putActor = {
		userId: identity.userId ?? request.user?.id ?? null,
		fullName: actorNameRaw,
	};

	const result = ctx?.tx
		? await updateLabOrderInDb(ctx.tx, orgId, id, updateData, securityDeps, putActor)
		: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(async (tx) =>
				updateLabOrderInDb(tx, orgId, id, updateData, securityDeps, putActor),
			);

	if (result.kind === "not_found") {
		return reply.code(404).send({ error: "LabOrderNotFound", message: "Заказ ЗТЛ не найден." });
	}

	if (result.kind === "parent_order_not_found") {
		return reply.code(404).send({
			error: "ParentLabOrderNotFound",
			message: "Исходный заказ ЗТЛ не найден в вашей клинике. Проверьте связь с предыдущим нарядом.",
		});
	}

	if (result.kind === "appointment_not_found") {
		return reply.code(404).send({
			error: "AppointmentNotFound",
			message: "Запись на примерку не найдена в вашей клинике. Выберите актуальный визит в расписании.",
		});
	}

	if (result.kind === "laboratory_not_found") {
		return reply.code(404).send({
			error: "LabPartnerNotFound",
			message: "Зуботехническая лаборатория не найдена в вашей клинике. Выберите лабораторию из списка.",
		});
	}

	if (result.kind === "doctor_not_found") {
		return reply.code(404).send({
			error: "DoctorNotFound",
			message: "Указанный врач не найден в вашей клинике. Выберите сотрудника из списка.",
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

	if (result.kind === "locked_installed") {
		return reply.code(409).send({
			error: "locked_installed",
			message: "Заказ ЗТЛ уже зафиксирован в полости рта (установлен) и заблокирован от прямых изменений. Для доработки оформите гарантийную переделку или рекламацию.",
		});
	}

	if (result.kind === "invalid_transition") {
		return reply.code(409).send({
			error: "InvalidStateTransition",
			message: `Недопустимый переход статуса заказа ЗТЛ из «${result.currentStatus}» в «${result.targetStatus}».`,
		});
	}

	const updated = result.updated;
	if (!updated) {
		return reply.code(404).send({ error: "LabOrderNotFound", message: "Заказ ЗТЛ не найден." });
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(orgId, {
			type: "LAB_ORDER_UPDATED",
			payload: {
				patientId: updated.patientId,
				orderId: updated.id,
				status: updated.status,
			},
		});
	});

	return reply.code(200).send({
		success: true,
		data: updated,
		...updated,
		...(result.satelliteOrder ? { satelliteOrder: result.satelliteOrder } : {}),
	});
}

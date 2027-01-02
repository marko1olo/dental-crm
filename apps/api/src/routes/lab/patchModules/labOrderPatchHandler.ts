import type { FastifyReply, FastifyRequest } from "fastify";
import { isValidUuid } from "@dental/shared";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { getApiContainerForRequest } from "../../../di/createApiContainer.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { publicApiErrorMessage } from "../../../serverModules/lifecycleHooks.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { evaluateLabClinicalAccess } from "../ordersCrudRoutes.js";
import { executeLabOrderPatchTx } from "./labOrderPatchDb.js";
import {
	labOrderPatchSchema,
	resolveTargetLabStatus,
} from "./labOrderPatchSchema.js";

export async function patchLabOrderHandler(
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
			message: `Недостаточно прав доступа для обновления наряда лаборатории: ${evalAccess.reason}`,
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

	const parsed = labOrderPatchSchema.safeParse(request.body);
	if (!parsed.success) {
		const firstError = parsed.error.issues[0]?.message ?? "Некорректные параметры обновления заказа ЗТЛ.";
		return reply.code(400).send({
			error: "ValidationError",
			message: firstError,
		});
	}

	const body = parsed.data;
	const targetStatus = resolveTargetLabStatus(body);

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
	const patchActor = {
		userId: identity.userId ?? request.user?.id ?? null,
		fullName: actorNameRaw,
	};

	try {
		const result = ctx?.tx
			? await executeLabOrderPatchTx(ctx.tx, orgId, id, body, targetStatus, securityDeps, patchActor)
			: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(async (tx) =>
					executeLabOrderPatchTx(tx, orgId, id, body, targetStatus, securityDeps, patchActor),
				);

		if (result.kind === "not_found") {
			return reply.code(404).send({
				error: "LabOrderNotFound",
				message: "Заказ ЗТЛ не найден.",
			});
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
				message: "Указанный врач не найден в вашей клинике или неактивен. Выберите сотрудника из списка.",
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
				error: "LabOrderLockedInstalled",
				message: "Заказ-наряд ЗТЛ находится в статусе installed (припасован и сдан) и заблокирован от смены статуса. Клинические заметки и фото разрешены к обновлению.",
			});
		}

		if (result.kind === "invalid_due_date") {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректная дата срока выполнения заказа ЗТЛ.",
			});
		}

		if (result.kind === "invalid_transition") {
			return reply.code(409).send({
				error: "InvalidStateTransition",
				message: `Недопустимый переход статуса заказа ЗТЛ из «${result.currentStatus}» в «${result.targetStatus}».`,
			});
		}

		const updated = result.updated;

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

		return reply.send({
			success: true,
			data: updated,
			order: updated,
			...(result.satelliteOrder ? { satelliteOrder: result.satelliteOrder } : {}),
		});
	} catch (err: unknown) {
		request.log.error(
			{ err, id, orgId },
			"Failed to patch dental laboratory order in patchLabOrderHandler",
		);
		return reply.code(500).send({
			error: "DatabaseError",
			message: publicApiErrorMessage(err, 500),
		});
	}
}

import type { FastifyReply, FastifyRequest } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { deleteLabOrderInDb } from "./labOrderDbOperations.js";

/**
 * DELETE /api/clinical/lab-orders/:id, /api/lab/orders/:id, /api/dental-lab/orders/:id
 * Удаление заказа ЗТЛ (только черновики или отмененные) с атомарной транзакцией и идемпотентностью.
 */
export async function deleteLabOrderHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId?: string; tx?: TenantDb; runWriteTx?: TenantTxRunner },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.write", {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			requireStaffToken: true,
		});
		if (!principal) return;
		orgId = principal.organizationId;
	}

	const identity = getRequestIdentity(request);
	const staffRole = identity.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.write",
			role: staffRole,
			message: `Отказ в удалении наряд-заказа ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const rawId =
		typeof request.params === "object" && request.params !== null && "id" in request.params
			? request.params.id
			: undefined;
	const id = typeof rawId === "string" ? rawId : "";
	const UUID_REGEX =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
	if (!id || !UUID_REGEX.test(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор заказа ЗТЛ (ожидается UUID).",
		});
	}

	const rawIdempotencyKey = request.headers["idempotency-key"];
	let idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : null;
	if (!idempotencyKey) {
		idempotencyKey = generateUuidV7();
	} else if (!UUID_REGEX.test(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный заголовок Idempotency-Key (ожидается UUID/UUIDv7).",
		});
	}
	reply.header("Idempotency-Key", idempotencyKey);

	const result = ctx?.tx
		? await deleteLabOrderInDb(ctx.tx, orgId, id)
		: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(async (tx) =>
				deleteLabOrderInDb(tx, orgId, id),
			);

	if (result.kind === "not_found") {
		return reply.code(404).send({ error: "LabOrderNotFound", message: "Заказ ЗТЛ не найден." });
	}

	if (result.kind === "cannot_delete") {
		return reply.code(409).send({
			error: "CannotDeleteActiveOrder",
			message: `Нельзя удалить заказ со статусом «${result.status}». Сначала отмените заказ.`,
		});
	}

	const deleted = result.deleted;
	if (!deleted) {
		return reply.code(404).send({ error: "LabOrderNotFound", message: "Заказ ЗТЛ не найден." });
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(orgId, {
			type: "LAB_ORDER_DELETED",
			payload: {
				orderId: deleted.id,
				patientId: deleted.patientId,
			},
		});
	});

	return { success: true };
}

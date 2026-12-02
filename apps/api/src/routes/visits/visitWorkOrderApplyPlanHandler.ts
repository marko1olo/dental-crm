import {
	applyPlanItemsToVisitSchema,
	isValidUuid,
} from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantTxRunner, VerifiedPrincipal } from "../../core/routeFactories.js";
import {
	VisitWorkOrderError,
	VisitWorkOrderService,
} from "../../services/clinical/VisitWorkOrderService.js";
import { extractIdempotencyKey } from "../../utils/httpIdempotency.js";

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleApplyPlanItemsToVisit(
	principal: VerifiedPrincipal | null,
	organizationId: string,
	runWriteTx: TenantTxRunner,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const rawVisitId =
		typeof request.params === "object" && request.params !== null
			? Reflect.get(request.params, "visitId")
			: undefined;
	const visitId = typeof rawVisitId === "string" ? rawVisitId : "";
	if (!visitId || !UUID_PATTERN.test(visitId.trim())) {
		reply.code(400);
		return {
			error: "ValidationError",
			message: "Некорректный идентификатор приёма (ожидается UUID).",
		};
	}
	const parsed = applyPlanItemsToVisitSchema.safeParse(request.body);
	if (!parsed.success) {
		reply.code(400);
		return {
			error: "ValidationError",
			message: "Некорректные параметры запроса переноса услуг плана лечения.",
			issues: parsed.error.issues,
		};
	}

	const idempotencyKey = extractIdempotencyKey(request);
	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			reply.code(400);
			return {
				error: "InvalidIdempotencyKey",
				message:
					"Заголовок Idempotency-Key / X-Idempotency-Key должен содержать валидный UUID (рекомендуется UUIDv7).",
			};
		}
		reply.header("Idempotency-Key", idempotencyKey);
	}

	try {
		const result = await runWriteTx(() =>
			VisitWorkOrderService.applyPlanItemsToVisit({
				organizationId,
				visitId,
				planId: parsed.data.planId,
				itemIds: parsed.data.itemIds,
				actorUserId: principal?.userId ?? null,
			}),
		);

		return result;
	} catch (error) {
		if (error instanceof VisitWorkOrderError) {
			reply.code(error.statusCode);
			return { error: error.code, message: error.message };
		}
		request.log.error(
			error,
			"Непредвиденная ошибка переноса позиций плана лечения в наряд приёма",
		);
		reply.code(500);
		return {
			error: "InternalServerError",
			message: "Не удалось перенести позиции плана лечения в наряд приёма.",
		};
	}
}

import {
	threeTierSynthesizeRequestSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	synthesizeThreeTierPlan,
	ThreeTierScopeNotFoundError,
} from "../../services/ai/threeTierPlanSynthesizer.js";

export async function registerThreeTierPlanRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/treatment-plan/synthesize-3tier",
		permission: "clinical.write",
		authOptions: { allowAdminSecretBypass: true },
		bodySchema: threeTierSynthesizeRequestSchema,
		validationErrorCode: "ThreeTierSynthesisValidationError",
		validationErrorMessage:
			"Проверьте параметры синтеза трёх вариантов плана лечения (ID пациента и текст диктовки).",
		handler: async ({ principal, organizationId, body, runReadTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "Unauthorized",
					message: "Контекст клиники не определён.",
				});
			}

			try {
				const result = await synthesizeThreeTierPlan({
					organizationId,
					...(principal?.userId ? { userId: principal.userId } : {}),
					runReadTx,
					request: body,
				});
				return reply.code(200).send(result);
			} catch (err: unknown) {
				if (err instanceof ThreeTierScopeNotFoundError) {
					return reply.code(404).send({
						error: err.code,
						message: err.message,
					});
				}
				request.log.error(
					{ err, patientId: body.patientId },
					"[threeTierPlanRoutes] Failed to synthesize 3-tier treatment plan",
				);
				return reply.code(500).send({
					error: "ThreeTierSynthesisFailed",
					message:
						"Не удалось сформировать три варианта плана лечения. Повторите попытку.",
				});
			}
		},
	});
}

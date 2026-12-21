import type { FastifyInstance } from "fastify";
import {
	cbctImplantCriticRequestSchema,
	radiologyAiFeedbackCreateSchema,
} from "@dental/shared";
import {
	defineStreamRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import {
	CriticPatientMismatchError,
	CriticStudyNotFoundError,
	runCbctImplantCritic,
	type CbctImplantCriticDeps,
} from "../../ai/vision/cbctImplantCriticService.js";
import { recordRadiologyAiFeedback } from "../../ai/vision/radiologyFeedbackService.js";

const CBCT_CRITIC_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const CBCT_CRITIC_WRITE_PERMISSION = {
	anyOf: ["workstation.write" as const, "clinical.write" as const],
};

export interface CbctCriticAndFeedbackRouteDeps {
	readonly criticDeps?: CbctImplantCriticDeps | undefined;
}

export async function registerCbctCriticAndFeedbackRoutes(
	app: FastifyInstance,
	deps?: CbctCriticAndFeedbackRouteDeps,
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/implant-critic",
		permission: CBCT_CRITIC_WRITE_PERMISSION,
		authOptions: CBCT_CRITIC_AUTH_OPTIONS,
		bodyLimit: 12 * 1024 * 1024,
		bodySchema: cbctImplantCriticRequestSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const doctorId = principal.userId || organizationId;
			try {
				const result = await runCbctImplantCritic(
					{
						organizationId,
						doctorId,
						request: body,
					},
					deps?.criticDeps,
				);
				return reply.code(200).send(result);
			} catch (err: unknown) {
				if (err instanceof CriticPatientMismatchError) {
					return reply.code(403).send({
						error: "PatientStudyMismatch",
						message: err.message,
					});
				}
				if (err instanceof CriticStudyNotFoundError) {
					return reply.code(404).send({
						error: "ImagingStudyNotFound",
						message: err.message,
					});
				}
				request.log.error({ err }, "cbct_implant_critic_route_failed");
				return reply.code(500).send({
					error: "CbctImplantCriticFailed",
					message: "Не удалось выполнить навигационную проверку планирования КЛКТ.",
				});
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/ai-feedback",
		permission: CBCT_CRITIC_WRITE_PERMISSION,
		authOptions: CBCT_CRITIC_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: radiologyAiFeedbackCreateSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof Error && err.message === "STUDY_NOT_FOUND") {
				await reply.code(404).send({
					error: "ImagingStudyNotFound",
					message: "Исследование снимков не найдено в текущей клинике.",
				});
				return true;
			}
			return false;
		},
		execute: async ({ tx, principal, organizationId, body }) => {
			const doctorId = principal.userId || organizationId;
			return recordRadiologyAiFeedback(tx, organizationId, doctorId, body);
		},
	});
}

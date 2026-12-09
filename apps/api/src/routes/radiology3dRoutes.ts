import {
	cbctEndoCriticRequestSchema,
	cbctMultiImplantCriticRequestSchema,
	cbctMultiImplantPlanUpsertSchema,
	cbctSinusGbrAssessRequestSchema,
	cbctSinusGbrCriticRequestSchema,
	cbctStlRegistrationUpsertSchema,
	surgicalGuideSendToLabSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { extractIdempotencyKey } from "../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	runEndoCbctCritic,
	runMultiImplantCritic,
	runSinusGbrCritic,
	type Radiology3dCriticDeps,
} from "../services/radiology3d/radiology3dCriticService.js";
import { Radiology3dDomainError } from "../services/radiology3d/radiology3dErrors.js";
import {
	getDigitalPlanSummary,
	recordSinusGbrAssessment,
	upsertMultiImplantPlan,
	upsertStlRegistration,
} from "../services/radiology3d/radiology3dPlanService.js";
import {
	sendSurgicalGuideToLab,
	type SendSurgicalGuideToLabDeps,
} from "../services/radiology3d/surgicalGuideLabBridgeService.js";

const RADIOLOGY_3D_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const RADIOLOGY_3D_READ_PERMISSION = {
	anyOf: ["workstation.read" as const, "clinical.read" as const],
};

const RADIOLOGY_3D_WRITE_PERMISSION = {
	anyOf: ["workstation.write" as const, "clinical.write" as const],
};

const studyIdParamsSchema = z
	.object({ studyId: z.string().uuid() })
	.strict();

export interface Radiology3dRouteDeps {
	readonly criticDeps?: Radiology3dCriticDeps | undefined;
	readonly labBridgeDeps?: SendSurgicalGuideToLabDeps | undefined;
}

async function handleDomainError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof Radiology3dDomainError) {
		await reply.code(err.statusCode).send({
			error: err.errorCode,
			message: err.message,
		});
		return true;
	}
	return false;
}

export async function registerRadiology3dRoutes(
	app: FastifyInstance,
	deps?: Radiology3dRouteDeps,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/imaging/cbct/:studyId/digital-plan",
		permission: RADIOLOGY_3D_READ_PERMISSION,
		authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
		paramsSchema: studyIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			try {
				return await getDigitalPlanSummary(tx, organizationId, params.studyId);
			} catch (err: unknown) {
				if (await handleDomainError(err, reply)) return;
				throw err;
			}
		},
	});

	for (const method of ["PUT", "POST"] as const) {
		defineTenantMutation(app, {
			method,
			path: "/api/imaging/cbct/stl-registration",
			permission: RADIOLOGY_3D_WRITE_PERMISSION,
			authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
			idempotency: "optional_header",
			bodySchema: cbctStlRegistrationUpsertSchema,
			onHandlerError: handleDomainError,
			execute: async ({ tx, principal, organizationId, body }) => {
				return upsertStlRegistration(
					tx,
					organizationId,
					principal.userId || null,
					body,
				);
			},
		});
	}

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/imaging/cbct/:studyId/multi-implant-plan",
		permission: RADIOLOGY_3D_WRITE_PERMISSION,
		authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: studyIdParamsSchema,
		bodySchema: cbctMultiImplantPlanUpsertSchema,
		onHandlerError: handleDomainError,
		execute: async ({ tx, principal, organizationId, params, body }) => {
			return upsertMultiImplantPlan(
				tx,
				organizationId,
				principal.userId || null,
				params.studyId,
				body,
			);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/cbct/sinus-gbr-assess",
		permission: RADIOLOGY_3D_WRITE_PERMISSION,
		authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: cbctSinusGbrAssessRequestSchema,
		onHandlerError: handleDomainError,
		execute: async ({ tx, principal, organizationId, body }) => {
			return recordSinusGbrAssessment(
				tx,
				organizationId,
				principal.userId || null,
				body,
			);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/endo-critic",
		permission: RADIOLOGY_3D_WRITE_PERMISSION,
		authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
		bodyLimit: 20 * 1024 * 1024,
		bodySchema: cbctEndoCriticRequestSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const doctorId = principal.userId || organizationId;
			try {
				const res = await runEndoCbctCritic(
					{ organizationId, doctorId, request: body },
					deps?.criticDeps,
				);
				return reply.code(200).send(res);
			} catch (err: unknown) {
				if (await handleDomainError(err, reply)) return;
				request.log.error({ err }, "cbct_endo_critic_route_failed");
				return reply.code(500).send({
					error: "CbctEndoCriticFailed",
					message: "Не удалось выполнить эндодонтический разбор КЛКТ.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/sinus-gbr-critic",
		permission: RADIOLOGY_3D_WRITE_PERMISSION,
		authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
		bodyLimit: 20 * 1024 * 1024,
		bodySchema: cbctSinusGbrCriticRequestSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const doctorId = principal.userId || organizationId;
			try {
				const res = await runSinusGbrCritic(
					{ organizationId, doctorId, request: body },
					deps?.criticDeps,
				);
				return reply.code(200).send(res);
			} catch (err: unknown) {
				if (await handleDomainError(err, reply)) return;
				request.log.error({ err }, "cbct_sinus_gbr_critic_route_failed");
				return reply.code(500).send({
					error: "CbctSinusGbrCriticFailed",
					message: "Не удалось выполнить разбор пазухи и костной пластики.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/multi-implant-critic",
		permission: RADIOLOGY_3D_WRITE_PERMISSION,
		authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
		bodyLimit: 20 * 1024 * 1024,
		bodySchema: cbctMultiImplantCriticRequestSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const doctorId = principal.userId || organizationId;
			try {
				const res = await runMultiImplantCritic(
					{ organizationId, doctorId, request: body },
					deps?.criticDeps,
				);
				return reply.code(200).send(res);
			} catch (err: unknown) {
				if (await handleDomainError(err, reply)) return;
				request.log.error({ err }, "cbct_multi_implant_critic_route_failed");
				return reply.code(500).send({
					error: "CbctMultiImplantCriticFailed",
					message: "Не удалось выполнить комплексный разбор All-on-4/6 плана.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/:studyId/surgical-guide/send-to-lab",
		permission: RADIOLOGY_3D_WRITE_PERMISSION,
		authOptions: RADIOLOGY_3D_AUTH_OPTIONS,
		bodyLimit: 24 * 1024 * 1024,
		paramsSchema: studyIdParamsSchema,
		bodySchema: surgicalGuideSendToLabSchema,
		handler: async ({
			principal,
			organizationId,
			params,
			body,
			runReadTx,
			runWriteTx,
			request,
			reply,
		}) => {
			const idempKey = extractIdempotencyKey(request) ?? "";
			try {
				const result = await sendSurgicalGuideToLab({
					organizationId,
					doctorId: principal.userId || null,
					studyId: params.studyId,
					idempotencyKey: idempKey,
					rawInput: body,
					runReadTx,
					runWriteTx,
					deps: deps?.labBridgeDeps,
				});
				return reply.code(result.idempotentReplay ? 200 : 201).send(result);
			} catch (err: unknown) {
				if (await handleDomainError(err, reply)) return;
				request.log.error({ err }, "surgical_guide_send_to_lab_failed");
				return reply.code(500).send({
					error: "SurgicalGuideSendToLabFailed",
					message: "Не удалось отправить хирургический шаблон в ЗТЛ.",
				});
			}
		},
	});
}

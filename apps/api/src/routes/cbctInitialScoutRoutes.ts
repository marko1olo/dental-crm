/**
 * cbctInitialScoutRoutes.ts — Fastify stream routes for Initial 1-Shot CBCT Scout,
 * 4–6 OPG Multimodal Batch Analysis, and Background Cross-Section Implant Proposal.
 */

import type { FastifyInstance } from "fastify";
import {
	cbctOneShotScoutCollageRequestSchema,
	implantSlicerCollageRequestSchema,
	opgMultimodalBatchRequestSchema,
} from "@dental/shared";
import { defineStreamRoute } from "../core/routeFactories.js";
import {
	ScoutStudyNotFoundError,
	runBackgroundSlicerProposal,
	runCbctInitialScout,
	type CbctInitialScoutDeps,
} from "../ai/vision/cbctInitialScoutService.js";
import {
	runOpgMultimodalBatchAnalysis,
	type OpgMultimodalBatchDeps,
} from "../ai/vision/opgMultimodalBatchService.js";

const CBCT_SCOUT_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const CBCT_SCOUT_WRITE_PERMISSION = {
	anyOf: ["workstation.write" as const, "clinical.write" as const],
};

export interface CbctInitialScoutRouteDeps {
	readonly scoutDeps?: CbctInitialScoutDeps | undefined;
	readonly opgDeps?: OpgMultimodalBatchDeps | undefined;
}

export async function registerCbctInitialScoutRoutes(
	app: FastifyInstance,
	deps?: CbctInitialScoutRouteDeps,
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/initial-scout",
		permission: CBCT_SCOUT_WRITE_PERMISSION,
		authOptions: CBCT_SCOUT_AUTH_OPTIONS,
		bodyLimit: 18 * 1024 * 1024,
		bodySchema: cbctOneShotScoutCollageRequestSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const doctorId = principal.userId || organizationId;
			try {
				const result = await runCbctInitialScout(
					{ organizationId, doctorId, request: body },
					deps?.scoutDeps,
				);
				return reply.code(200).send(result);
			} catch (err: unknown) {
				if (err instanceof ScoutStudyNotFoundError) {
					return reply.code(404).send({
						error: "ImagingStudyNotFound",
						message: err.message,
					});
				}
				request.log.error({ err }, "cbct_initial_scout_route_failed");
				return reply.code(500).send({
					error: "CbctInitialScoutFailed",
					message: "Не удалось выполнить первичный разбор КЛКТ.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/opg-multimodal-batch",
		permission: CBCT_SCOUT_WRITE_PERMISSION,
		authOptions: CBCT_SCOUT_AUTH_OPTIONS,
		bodyLimit: 24 * 1024 * 1024,
		bodySchema: opgMultimodalBatchRequestSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const doctorId = principal.userId || organizationId;
			try {
				const result = await runOpgMultimodalBatchAnalysis(
					{ organizationId, doctorId, request: body },
					deps?.opgDeps,
				);
				return reply.code(200).send(result);
			} catch (err: unknown) {
				if (err instanceof Error && err.message === "STUDY_NOT_FOUND") {
					return reply.code(404).send({
						error: "ImagingStudyNotFound",
						message: "Исследование не найдено в текущей клинике.",
					});
				}
				request.log.error({ err }, "opg_multimodal_batch_route_failed");
				return reply.code(500).send({
					error: "OpgMultimodalBatchFailed",
					message: "Не удалось выполнить разбор серии панорамных срезов.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/cbct/background-slicer-propose",
		permission: CBCT_SCOUT_WRITE_PERMISSION,
		authOptions: CBCT_SCOUT_AUTH_OPTIONS,
		bodyLimit: 18 * 1024 * 1024,
		bodySchema: implantSlicerCollageRequestSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const doctorId = principal.userId || organizationId;
			try {
				const result = await runBackgroundSlicerProposal(
					{ organizationId, doctorId, request: body },
					deps?.scoutDeps,
				);
				return reply.code(200).send(result);
			} catch (err: unknown) {
				if (err instanceof ScoutStudyNotFoundError) {
					return reply.code(404).send({
						error: "ImagingStudyNotFound",
						message: err.message,
					});
				}
				request.log.error({ err }, "cbct_background_slicer_propose_failed");
				return reply.code(500).send({
					error: "CbctBackgroundSlicerProposalFailed",
					message: "Не удалось сформировать предложение по поперечным срезам.",
				});
			}
		},
	});
}

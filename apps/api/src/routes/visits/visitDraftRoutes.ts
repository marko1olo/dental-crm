import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { handleAcceptVisitDraft } from "./visitDraftAcceptHandler.js";
import {
	handleGetVisitDraft,
	handlePutVisitDraft,
} from "./visitDraftAutosaveHandler.js";
import { handleCompleteVisit } from "./visitDraftCompleteHandler.js";
import { registerVisitHygieneRoutes } from "./visitHygieneRoutes.js";
import { registerVisitPerioRoutes } from "./visitPerioRoutes.js";

const visitMutationRouteSchema: Record<string, unknown> = {
	description:
		"Visit mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			organizationid: { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
};

const VISIT_DRAFT_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export function registerVisitDraftRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/visits/:visitId/draft/autosave",
		permission: "clinical.read",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		handler: async ({ organizationId, runReadTx, request, reply }) =>
			handleGetVisitDraft(organizationId, runReadTx, request, reply),
	});

	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/visits/:visitId/draft/autosave",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		schema: visitMutationRouteSchema,
		handler: async ({ organizationId, request, reply }) =>
			handlePutVisitDraft(organizationId, request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/visits/:visitId/draft/autosave",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		schema: visitMutationRouteSchema,
		handler: async ({ organizationId, request, reply }) =>
			handlePutVisitDraft(organizationId, request, reply),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/visits/:visitId/draft/accept",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		schema: visitMutationRouteSchema,
		handler: async ({ principal, organizationId, request, reply }) =>
			handleAcceptVisitDraft(principal, organizationId, request, reply),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/visits/:visitId/complete",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		schema: visitMutationRouteSchema,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) =>
			handleCompleteVisit(principal, organizationId, runReadTx, runWriteTx, request, reply),
	});
	// Retained temporarily alongside /api/visits/:visitId/complete because apps/web
	// (visitCompletionPipeline.ts) still calls both URLs sequentially.
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/visits/:visitId/complete",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		schema: visitMutationRouteSchema,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) =>
			handleCompleteVisit(principal, organizationId, runReadTx, runWriteTx, request, reply),
	});

	registerVisitHygieneRoutes(app);
	registerVisitPerioRoutes(app);
}

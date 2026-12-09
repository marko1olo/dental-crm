import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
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
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/visits/:visitId/draft/autosave",
		permission: "clinical.read",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, req, reply }) =>
			handleGetVisitDraft(organizationId, tx, req, reply),
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/visits/:visitId/draft/autosave",
		permission: "clinical.write",
		idempotency: "optional_header",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, req, reply }) =>
			handlePutVisitDraft(organizationId, tx, req, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/draft/autosave",
		permission: "clinical.write",
		idempotency: "optional_header",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, req, reply }) =>
			handlePutVisitDraft(organizationId, tx, req, reply),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/draft/accept",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: visitMutationRouteSchema,
		handler: async ({ principal, organizationId, request, reply }) =>
			handleAcceptVisitDraft(principal, organizationId, request, reply),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/complete",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: visitMutationRouteSchema,
		handler: async ({ tx, principal, organizationId, request, reply }) =>
			handleCompleteVisit(principal, organizationId, tx, request, reply),
	});
	// Retained temporarily alongside /api/visits/:visitId/complete because apps/web
	// (visitCompletionPipeline.ts) still calls both URLs sequentially.
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/v1/visits/:visitId/complete",
		permission: "clinical.write",
		authOptions: VISIT_DRAFT_AUTH_OPTIONS,
		idempotency: "optional_header",
		schema: visitMutationRouteSchema,
		handler: async ({ tx, principal, organizationId, request, reply }) =>
			handleCompleteVisit(principal, organizationId, tx, request, reply),
	});

	registerVisitHygieneRoutes(app);
	registerVisitPerioRoutes(app);
}

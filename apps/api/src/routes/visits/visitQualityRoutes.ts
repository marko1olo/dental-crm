import { isValidUuid } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	getVisitsForQualityControlInDb,
	updateVisitQualityControlStatusInDb,
} from "../../db/visitsQuery.js";

const VISIT_QUALITY_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const visitQualityControlBodySchema = z
	.object({
		status: z.enum(["pending", "approved", "rejected", "passed", "failed", "revision_needed"]),
	})
	.strict();

export function registerVisitQualityRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/visits/quality-control",
		permission: "clinical.read",
		authOptions: VISIT_QUALITY_AUTH_OPTIONS,
		handler: async ({ organizationId, tx }) => {
			const visitsList = await getVisitsForQualityControlInDb(organizationId, tx);
			return { visits: visitsList };
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/visits/:visitId/quality-control",
		permission: "clinical.write",
		authOptions: VISIT_QUALITY_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, req, reply }) => {
			const rawVisitId =
				typeof req.params === "object" && req.params !== null
					? Reflect.get(req.params, "visitId")
					: undefined;
			const visitId = typeof rawVisitId === "string" ? rawVisitId : "";
			if (!visitId || !isValidUuid(visitId.trim())) {
				reply.code(400);
				return {
					error: "InvalidVisitId",
					message: "Некорректный идентификатор приёма (ожидается UUID).",
				};
			}

			const parsed = visitQualityControlBodySchema.safeParse(req.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректный статус контроля качества приёма.",
					issues: parsed.error.issues,
				};
			}

			const updated = await updateVisitQualityControlStatusInDb(
				organizationId,
				visitId.trim(),
				parsed.data.status,
				tx,
			);
			if (!updated) {
				reply.code(404);
				return {
					error: "NotFound",
					message: "Приём не найден или недоступен для контроля качества.",
				};
			}
			return { visit: updated };
		},
	});
}

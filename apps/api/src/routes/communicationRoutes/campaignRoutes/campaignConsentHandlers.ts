import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../../core/routeFactories.js";
import { patientCommunicationConsents } from "../../../db/schema.js";
import { patientIdParamSchema } from "../types.js";

export function registerCampaignConsentHandlers(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/communications/campaigns/consents/:patientId",
		permission: { anyOf: ["clinical.read", "communications.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ organizationId, tx, request, reply }) => {
			const paramsParsed = patientIdParamSchema.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента.",
				});
			}
			const { patientId } = paramsParsed.data;

			const consents = await tx
				.select()
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, organizationId),
						eq(patientCommunicationConsents.patientId, patientId),
					),
				)
				.orderBy(desc(patientCommunicationConsents.decidedAt));

			return reply.send({
				success: true,
				patientId,
				consents,
			});
		},
	});
}

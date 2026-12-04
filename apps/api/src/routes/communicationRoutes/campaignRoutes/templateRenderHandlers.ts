import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../../core/routeFactories.js";
import { MessageTemplateEngine } from "../../../services/communications/MessageTemplateEngine.js";
import { renderTemplateRouteSchema } from "../types.js";

export function registerTemplateRenderHandlers(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/communications/templates/render",
		permission: { anyOf: ["clinical.read", "communications.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ organizationId, tx, req, reply }) => {
		const parsed = renderTemplateRouteSchema.safeParse(req.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры для рендеринга шаблона.",
				details: parsed.error.format(),
			});
		}

		const result = await MessageTemplateEngine.render(
			organizationId,
			{
				templateId: parsed.data.templateId ?? undefined,
				templateText: parsed.data.templateText ?? undefined,
				channel: parsed.data.channel,
				patientId: parsed.data.patientId ?? undefined,
				appointmentId: parsed.data.appointmentId ?? undefined,
				visitId: parsed.data.visitId ?? undefined,
				variables: parsed.data.variables ?? undefined,
				allowPreviewFallback: parsed.data.allowPreviewFallback,
				violationHandling: parsed.data.violationHandling,
			},
			tx,
		);

		if (
			result.hasMedicalSecrecyViolation &&
			parsed.data.violationHandling === "block"
		) {
			return reply.code(422).send({
				error: "MedicalSecrecyViolation",
				message: result.error,
				result,
			});
		}

		return reply.send({
			success: true,
			result,
		});
		},
	});
}

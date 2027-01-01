import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { getDocumentById } from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { apiError, buildDocumentAuditFacts } from "./shared.js";

const documentIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

export async function register(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/documents/:id/audit-facts",
		permission: "clinical.read",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsedParams = documentIdParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply
					.code(400)
					.send(
						apiError("Некорректный идентификатор документа (ожидается UUID)"),
					);
			}
			const { id } = parsedParams.data;

			const document = await getDocumentById(orgId, id, tx);
			if (!document) {
				return reply.code(404).send(apiError("Документ не найден"));
			}

			const patient = await getPatientByIdFromDb(orgId, document.patientId, tx);
			if (!patient) {
				return reply.code(404).send(apiError("Пациент не найден"));
			}

			return reply.send(await buildDocumentAuditFacts(document, patient));
		},
	});
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { getDocumentById } from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { getRequestIdentity } from "../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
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
		handler: async ({ organizationId: orgId, tx, request, reply, afterRead }) => {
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

			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});
			if (patient.status === "archived" && !access.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.archived.read",
					role: identity.role,
					message:
						"Отказ в доступе к документам архивированного пациента (152-ФЗ / 323-ФЗ ст. 13).",
				});
			}

			afterRead(() =>
				auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId: document.patientId,
					action: "VIEW_DOCUMENT_AUDIT_FACTS",
					diagnosis: document.title,
				}),
			);

			const facts = await buildDocumentAuditFacts(document, patient);
			if (
				document.kind === "tax_deduction_certificate" &&
				document.status === "issued"
			) {
				const hasXmlSnapshot = Boolean(
					facts.taxXmlSnapshotSha256 || document.taxXmlSnapshot,
				);
				if (hasXmlSnapshot) {
					return reply.send({ ...facts, taxXmlStatus: "ready" as const });
				}
				const taxXmlWarning = !facts.taxXmlSourceSnapshotSha256
					? "Не удалось подготовить снимок данных клиники и пациента для выгрузки XML справки."
					: facts.blockers[0] ||
						"XML-снимок справки не был сформирован при выдаче.";
				return reply.send({
					...facts,
					taxXmlStatus: "unavailable" as const,
					taxXmlWarning,
				});
			}
			return reply.send(facts);
		},
	});
}

/**
 * @dental/api/routes/anesthesia/logsListRoute.ts
 * Patient Anesthesia History Query Route (Mandate 8b, <= 120 lines)
 */

import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { anesthesiaLogs, patients } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { UUID_REGEX } from "./schemas.js";

export function registerLogsListRoute(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/anesthesia/patients/:patientId/logs",
		permission: "clinical.read",
		authOptions: { allowClinicTokenWithoutStaff: false },
		handler: async ({ organizationId: orgId, principal, tx, request, reply, afterRead }) => {
			const staffRole = principal.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
				isMedicalWorker: principal.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.anesthesia.read",
					role: staffRole,
					message: `Отказ в доступе к журналу анестезии (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				});
			}

			const rawParams = request.params;
			const patientId =
				typeof rawParams === "object" && rawParams !== null && "patientId" in rawParams && typeof rawParams.patientId === "string"
					? rawParams.patientId
					: "";
			if (!patientId || !UUID_REGEX.test(patientId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID).",
				});
			}

			const [patient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
				.limit(1);
			if (!patient) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в вашей клинике.",
				});
			}

			const rows = await tx
				.select()
				.from(anesthesiaLogs)
				.where(and(eq(anesthesiaLogs.organizationId, orgId), eq(anesthesiaLogs.patientId, patientId)))
				.orderBy(desc(anesthesiaLogs.createdAt))
				.limit(50);

			if (rows.length > 0) {
				afterRead(() =>
					auditMedicalAccessFromRequest(request, {
						organizationId: orgId,
						patientId,
						action: "VIEW_ANESTHESIA_LOGS",
						diagnosis: "Журнал анестезиологического пособия",
					}),
				);
			}

			return reply.send({
				patientId,
				logs: rows.map((r) => ({
					id: r.id,
					visitId: r.visitId,
					doctorId: r.doctorId,
					technique: r.technique,
					drug: r.drug,
					drugBrandName: r.drugBrandName,
					concentrationPct: Number(r.concentrationPct),
					vasoconstrictor: r.vasoconstrictor,
					carpuleVolumeMl: Number(r.carpuleVolumeMl),
					carpulesAdministered: Number(r.carpulesAdministered),
					totalDoseMg: Number(r.totalDoseMg),
					maxAllowedDoseMg: Number(r.maxAllowedDoseMg),
					epinephrineMg: Number(r.epinephrineMg),
					maxEpinephrineMg: Number(r.maxEpinephrineMg),
					aspirationTestPositive: r.aspirationTestPositive,
					toothNumbers: r.toothNumbers,
					injectionSite: r.injectionSite,
					lotNumber: r.lotNumber,
					expirationDate: r.expirationDate,
					vitalsPre: r.vitalsPre,
					vitalsIntra: r.vitalsIntra,
					vitalsPost: r.vitalsPost,
					notes: r.notes,
					complications: r.complications,
					createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : new Date(r.createdAt).toISOString(),
				})),
			});
		},
	});
}

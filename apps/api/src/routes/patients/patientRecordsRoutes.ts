import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { visitDiaries, visits } from "../../db/schema.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	PATIENT_ID_UUID_PATTERN,
	readPatientRouteParam,
} from "./helpers.js";

/**
 * Регистрация маршрутов для работы с медицинскими записями пациентов
 * с соблюдением 152-ФЗ / 323-ФЗ ст. 13 (врачебная тайна).
 */
export function registerPatientRecordsRoutes(app: FastifyInstance) {
	/**
	 * GET /api/patients/:patientId/records & /api/patients/:patientId/emk
	 * Медицинские записи, протоколы приёмов и дневники медицинской карты приёма пациента
	 * с соблюдением 152-ФЗ / 323-ФЗ ст. 13 (врачебная тайна).
	 */
	const registerRecordsQuery = (path: string) => {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: "clinical.read",
			authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
			handler: async ({ principal, organizationId: orgId, tx, request, reply, afterRead }) => {
				const rawPatientId = readPatientRouteParam(request.params, "patientId");
				if (!rawPatientId || !PATIENT_ID_UUID_PATTERN.test(rawPatientId.trim())) {
					reply.code(400);
					return {
						error: "PatientRouteValidationError",
						message: "Пациент не выбран. Откройте актуальную карту пациента и повторите действие.",
					};
				}
				const patientId = rawPatientId.trim();

				try {
					const patient = await getPatientByIdFromDb(orgId, patientId, tx);
					if (!patient) {
						reply.code(404);
						return {
							error: "PatientNotFound",
							message: "Пациент не найден. Обновите список пациентов и выберите актуальную карту.",
						};
					}

					// 152-ФЗ / 323-ФЗ ст. 13: Проверка прав доступа к медзаписям
					const staffRole =
						principal?.authMode === "staff_token" ? principal.role : null;
					const evalAccess = evaluateClinicalAccess(staffRole, {
						clinicalRole: principal?.clinicalRole ?? null,
						canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
						isMedicalWorker: principal?.isMedicalWorker,
					});

					if (!evalAccess.hasClinicalAccess) {
						afterRead(async () => {
							await auditMedicalAccessFromRequest(request, {
								organizationId: orgId,
								patientId,
								action: "ACCESS_DENIED_MEDICAL_RECORDS",
								diagnosis: "Отказ в доступе к медзаписям неклиническому сотруднику (152-ФЗ)",
							});
						});
						reply.code(403);
						return {
							error: "PermissionDenied",
							permission: "patients.records.read",
							role: staffRole,
							message: `Отказ в доступе к медицинским записям (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
						};
					}

					afterRead(async () => {
						await auditMedicalAccessFromRequest(request, {
							organizationId: orgId,
							patientId,
							action: "VIEW_PATIENT_MEDICAL_RECORDS",
						});
					});

					const patientVisits = await tx
						.select({
							id: visits.id,
							appointmentId: visits.appointmentId,
							patientId: visits.patientId,
							complaint: visits.complaint,
							anamnesis: visits.anamnesis,
							objectiveStatus: visits.objectiveStatus,
							diagnosis: visits.diagnosis,
							treatmentPlan: visits.treatmentPlan,
							status: visits.status,
							createdAt: visits.createdAt,
						})
						.from(visits)
						.where(and(eq(visits.patientId, patientId), eq(visits.organizationId, orgId)))
						.orderBy(desc(visits.createdAt))
						.limit(200);

					const patientDiaries = await tx
						.select({
							id: visitDiaries.id,
							visitId: visitDiaries.visitId,
							patientId: visitDiaries.patientId,
							doctorId: visitDiaries.doctorId,
							authorId: visitDiaries.authorId,
							complaint: visitDiaries.complaint,
							anamnesis: visitDiaries.anamnesis,
							statusLocalis: visitDiaries.statusLocalis,
							diagnosisIcd10: visitDiaries.diagnosisIcd10,
							diagnosisTooth: visitDiaries.diagnosisTooth,
							treatmentDescription: visitDiaries.treatmentDescription,
							complications: visitDiaries.complications,
							comorbidities: visitDiaries.comorbidities,
							content: visitDiaries.content,
							isLocked: visitDiaries.isLocked,
							lockedAt: visitDiaries.lockedAt,
							lockedByUserId: visitDiaries.lockedByUserId,
							version: visitDiaries.version,
							createdAt: visitDiaries.createdAt,
							updatedAt: visitDiaries.updatedAt,
						})
						.from(visitDiaries)
						.where(and(eq(visitDiaries.patientId, patientId), eq(visitDiaries.organizationId, orgId)))
						.orderBy(desc(visitDiaries.createdAt))
						.limit(200);

					return {
						patientId,
						recordsCount: patientVisits.length + patientDiaries.length,
						visits: patientVisits,
						diaries: patientDiaries,
					};
				} catch (e: unknown) {
					request.log.error(e, "[Patients] Error fetching patient records");
					reply.code(500);
					return {
						error: "DatabaseError",
						message: "Не удалось загрузить медицинские записи пациента.",
					};
				}
			},
		});
	};

	registerRecordsQuery("/api/patients/:patientId/records");
	registerRecordsQuery("/api/patients/:patientId/emk");
}

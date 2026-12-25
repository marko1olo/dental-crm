/**
 * visitCdaExport.ts — Fastify route for exporting CDA R2 XML per visit.
 * Mandate 8b compliant (<= 120 lines). Decomposed into ./visitCda/
 */

import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import * as schema from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { isTrainingSandboxRecordInTx } from "../../services/finance/trainingSandboxIsolation.js";
import { generateDentalCdaXml } from "../../services/egiszCdaGenerator.js";
import { extractIcd10, readGatewayConfig, readGenderFromProfile, readSnilsFromProfile, splitFullName } from "./helpers.js";
import { fetchDiaryRow, fetchVisitRow, resolveDoctorFromAppointmentOrDiary } from "./visitCda/fetchVisitCdaData.js";
import { validateVisitCdaPrerequisites } from "./visitCda/validateVisitCdaData.js";
import { assembleVisitCdaParams } from "./visitCda/buildVisitCdaParams.js";
import { checkDoctorVisitOwnershipInTx } from "../medlegal/medlegalRbac.js";

const visitCdaParamsSchema = z.object({ visitId: z.string().uuid() }).strict();

export function registerVisitCdaExportRoute(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/egisz/visits/:visitId/cda",
		permission: "egisz.submit",
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		paramsSchema: visitCdaParamsSchema,
		validationErrorMessage: "Идентификатор приёма должен быть UUID.",
		handler: async ({ principal, organizationId, tx, params, reply }) => {
			if (!organizationId || !principal) {
				return reply.code(401).send({ ok: false, error: "AuthRequired", message: "Требуется авторизация." });
			}
			const staffRole = principal.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, { isMedicalWorker: principal.isMedicalWorker });
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({ ok: false, error: "PermissionDenied", message: `Отказ в выгрузке СЭМД CDA: ${evalAccess.reason}` });
			}

			const { visitId } = params;

			const row = await fetchVisitRow(visitId, organizationId, tx);
			if (!row) return reply.status(404).send({ error: "VisitNotFound", message: "Приём не найден." });
			const diaryRow = await fetchDiaryRow(visitId, organizationId, tx);
			const ownership = await checkDoctorVisitOwnershipInTx(tx, {
				organizationId,
				principal,
				visitId,
				preloadedAppointmentId: row.visit.appointmentId,
				preloadedDiary: diaryRow,
			});
			if (ownership.kind === "forbidden") {
				return reply.code(403).send({
					ok: false,
					error: "PermissionDenied",
					message: "Выгрузка СЭМД CDA чужого приёма ограничена лечащему врачу и руководству клиники.",
				});
			}
			const doctorRes = await resolveDoctorFromAppointmentOrDiary(row.visit.appointmentId, diaryRow, organizationId, tx);
			const [clinicRow] = await tx
				.select({ address: schema.clinics.address, phone: schema.clinics.phone })
				.from(schema.clinics)
				.where(eq(schema.clinics.organizationId, organizationId))
				.limit(1);
			if (row.visit.isTrainingSandbox || row.patient.isTrainingSandbox) {
				return reply.status(403).send({
					ok: false,
					error: "TrainingSandboxBlocked",
					message: "Учебный визит песочницы не может быть выгружен в СЭМД CDA / ЕГИСЗ.",
				});
			}
			const diaryIcd = typeof diaryRow?.diagnosisIcd10 === "string" ? diaryRow.diagnosisIcd10.trim() : "";
			const diaryTooth = typeof diaryRow?.diagnosisTooth === "string" ? diaryRow.diagnosisTooth.trim() : "";
			const diaryDiagnosisParts = [diaryIcd, diaryTooth ? `Зуб ${diaryTooth}` : ""].filter(Boolean);
			const diaryDiagnosisText = diaryDiagnosisParts.join(" | ");
			const visitDiagnosis = typeof row.visit.diagnosis === "string" && row.visit.diagnosis.trim() ? row.visit.diagnosis.trim() : "";
			const effectiveDiagnosis = diaryIcd ? diaryDiagnosisText : (visitDiagnosis || diaryDiagnosisText);

			const encounterDate = doctorRes.encounterDate || row.visit.createdAt;
			const clinicOid = readGatewayConfig().clinicOid;

			const patientSnilsDigits = readSnilsFromProfile(row.patient.administrativeProfile);
			const resolvedIcd10 = diaryIcd || extractIcd10(effectiveDiagnosis);
			const rawBirth = row.patient.birthDate;
			const birthStr = typeof rawBirth === "string" ? rawBirth.trim() : "";
			const birthParsed = birthStr ? new Date(birthStr) : null;
			const patientGender = readGenderFromProfile(row.patient.administrativeProfile);
			const patientFullNameRaw = typeof row.patient.fullName === "string" ? row.patient.fullName : "";
			const patientNameParts = splitFullName(patientFullNameRaw);
			const clinicName = typeof row.organization.name === "string" ? row.organization.name.trim() : "";

			const validationErr = validateVisitCdaPrerequisites({
				diaryRow, effectiveDiagnosis, clinicOid, doctorName: doctorRes.doctorName,
				patientSnilsDigits, resolvedIcd10, birthStr, birthParsed, patientGender,
				patientFullNameRaw, patientNameParts, clinicName,
			});
			if (validationErr) return reply.status(422).send(validationErr);

			const cdaParams = assembleVisitCdaParams({
				row, clinicRow, diaryRow, doctorName: doctorRes.doctorName, doctorContact: doctorRes.doctorContact,
				doctorPosition: doctorRes.doctorPosition, doctorPositionCode: doctorRes.doctorPositionCode,
				resolvedIcd10, effectiveDiagnosis, encounterDate, clinicOid: clinicOid ?? "", clinicName,
				patientNameParts, patientSnilsDigits, birthStr, patientGender: patientGender === "female" ? "female" : "male",
				anamnesis: (typeof diaryRow?.anamnesis === "string" ? diaryRow.anamnesis.trim() : "") || (typeof row.visit.anamnesis === "string" ? row.visit.anamnesis.trim() : ""),
				objectiveStatus: (typeof diaryRow?.statusLocalis === "string" ? diaryRow.statusLocalis.trim() : "") || (typeof row.visit.objectiveStatus === "string" ? row.visit.objectiveStatus.trim() : ""),
				complications: typeof diaryRow?.complications === "string" ? diaryRow.complications.trim() : undefined,
				comorbidities: typeof diaryRow?.comorbidities === "string" ? diaryRow.comorbidities.trim() : undefined,
				instrumentTrayBarcode: typeof diaryRow?.instrumentTrayBarcode === "string" ? diaryRow.instrumentTrayBarcode.trim() : undefined,
				diagnosisTooth: typeof diaryRow?.diagnosisTooth === "string" ? diaryRow.diagnosisTooth.trim() : undefined,
				treatmentPlan: (typeof diaryRow?.treatmentDescription === "string" ? diaryRow.treatmentDescription.trim() : "") || (typeof row.visit.treatmentPlan === "string" ? row.visit.treatmentPlan.trim() : ""),
			});

			const cdaResult = generateDentalCdaXml(cdaParams);
			if (!cdaResult.success) {
				return reply.status(422).send({ error: "CdaGenerationFailed", message: "Ошибка схемы CDA.", details: cdaResult.error.issues });
			}

			return reply.header("content-type", "application/xml; charset=utf-8").header("content-disposition", `attachment; filename="cda-${row.visit.id}.xml"`).status(200).send(cdaResult.xml);
		},
	});
}

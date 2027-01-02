import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import {
	appointments,
	generatedDocuments,
	organizations,
	patientInvoices,
	patients,
	treatmentPlans,
	users,
	visitDiaries,
} from "../../db/schema.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../publicBooking/slotAvailabilityEngine.js";
import { getRequestIdentity } from "../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import {
	evaluateClinicalAccess,
	sanitizeClinicalString,
	stripDiagnosisPayload,
} from "../../security/medicalSecrecyWarden.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	PATIENT_ID_UUID_PATTERN,
	patientMissingRouteMessage,
	patientNotFoundMessage,
	readPatientRouteParam,
	sendPatientNotFound,
	sendPatientRouteValidationError,
} from "./helpers.js";

export function registerPatientTimelineRoutes(app: FastifyInstance) {

	/**
	 * Журнал обращений пациента: звонки и сообщения, прошедшие через клинику.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/communication-timelines",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, tx, req, reply }) => {
			const patientId = readPatientRouteParam(req.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId.trim())) {
				return sendPatientRouteValidationError(reply);
			}

			const requestedLimit =
				typeof req.query === "object" && req.query !== null
					? Reflect.get(req.query, "limit")
					: undefined;

			try {
				const { findPatientCommunicationLog } = await import(
					"../../services/patients/patientCommunicationLog.js"
				);
				const log = await findPatientCommunicationLog(
					orgId,
					patientId.trim(),
					{ limit: requestedLimit },
					tx,
				);
				if (!log) return sendPatientNotFound(reply);
				return reply.status(200).send(log);
			} catch (e) {
				req.log.error(
					{ err: e },
					"[Patients] Ошибка чтения журнала обращений пациента",
				);
				return reply.code(500).send({
					error: "PatientCommunicationLogUnavailable",
					message:
						"Не удалось прочитать звонки и сообщения по этой карте. Не считайте, что обращений не было: повторите чтение, а до этого проверьте раздел «Связь».",
				});
			}
		},
	});

	/**
	 * GET /api/patients/:patientId/portal
	 * Предоставление актуальных данных личного кабинета пациента (профиль, визиты, планы, счета, документы, записи)
	 * для интеграции с PWA/CRM и предпросмотра портала с соблюдением 152-ФЗ.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/portal",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, tx, request, reply, afterRead }) => {
			const patientId = readPatientRouteParam(request.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId)) {
				reply.code(400);
				return {
					error: "PatientRouteValidationError",
					message: patientMissingRouteMessage,
				};
			}

			const [patientRow] = await tx
				.select()
				.from(patients)
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
				.limit(1);

			if (!patientRow) {
				reply.code(404);
				return {
					error: "PatientNotFound",
					message: patientNotFoundMessage,
				};
			}

			const staffRole =
				principal?.authMode === "staff_token" ? principal.role : null;
			const reqIdentity = getRequestIdentity(request);
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				specialties: reqIdentity.specialties ?? null,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			const hasClinicalAccess = evalAccess.hasClinicalAccess;

			if (patientRow.status === "archived" && !hasClinicalAccess) {
				afterRead(async () => {
					await auditMedicalAccessFromRequest(request, {
						organizationId: orgId,
						patientId,
						action: "ACCESS_DENIED_ARCHIVED_PATIENT_PORTAL",
						diagnosis:
							"Попытка извлечения данных портала архивированного пациента неклиническим персоналом (152-ФЗ / 323-ФЗ ст. 13)",
					});
				});
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "patients.archived.portal",
					role: staffRole,
					message:
						"Отказ в доступе к данным портала архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): просмотр неклиническим персоналом запрещён.",
				};
			}

			const visits = hasClinicalAccess
				? await tx
						.select({
							id: visitDiaries.id,
							organizationId: visitDiaries.organizationId,
							visitId: visitDiaries.visitId,
							patientId: visitDiaries.patientId,
							draftAuthorId: visitDiaries.draftAuthorId,
							authorId: visitDiaries.authorId,
							doctorId: visitDiaries.doctorId,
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
							coSignedByUserId: visitDiaries.coSignedByUserId,
							diaryHash: visitDiaries.diaryHash,
							instrumentTrayBarcode: visitDiaries.instrumentTrayBarcode,
							version: visitDiaries.version,
							isSynced: visitDiaries.isSynced,
							updatedAt: visitDiaries.updatedAt,
							createdAt: visitDiaries.createdAt,
						})
						.from(visitDiaries)
						.where(and(eq(visitDiaries.patientId, patientId), eq(visitDiaries.organizationId, orgId)))
						.orderBy(desc(visitDiaries.createdAt))
						.limit(100)
				: [];

			const rawPlans = await tx
				.select()
				.from(treatmentPlans)
				.where(and(eq(treatmentPlans.patientId, patientId), eq(treatmentPlans.organizationId, orgId)))
				.orderBy(desc(treatmentPlans.createdAt))
				.limit(50);

			const rawInvoices = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.patientId, patientId), eq(patientInvoices.organizationId, orgId)))
				.orderBy(desc(patientInvoices.createdAt))
				.limit(100);

			const documents = hasClinicalAccess
				? await tx
						.select({
							id: generatedDocuments.id,
							organizationId: generatedDocuments.organizationId,
							patientId: generatedDocuments.patientId,
							visitId: generatedDocuments.visitId,
							kind: generatedDocuments.kind,
							status: generatedDocuments.status,
							title: generatedDocuments.title,
							storagePath: generatedDocuments.storagePath,
							totalAmountKopecks: generatedDocuments.totalAmountKopecks,
							taxYear: generatedDocuments.taxYear,
							issuedAt: generatedDocuments.issuedAt,
							issuedSnapshotSha256: generatedDocuments.issuedSnapshotSha256,
							issuedSnapshotCreatedAt: generatedDocuments.issuedSnapshotCreatedAt,
							issuedByUserId: generatedDocuments.issuedByUserId,
							voidedAt: generatedDocuments.voidedAt,
							cdaXmlSha256: generatedDocuments.cdaXmlSha256,
							cdaTemplateOid: generatedDocuments.cdaTemplateOid,
							cdaDocumentVersion: generatedDocuments.cdaDocumentVersion,
							doctorSignedAt: generatedDocuments.doctorSignedAt,
							moSignedAt: generatedDocuments.moSignedAt,
							frozenPdfPath: generatedDocuments.frozenPdfPath,
							frozenPdfSha256: generatedDocuments.frozenPdfSha256,
							frozenPdfSizeBytes: generatedDocuments.frozenPdfSizeBytes,
							stampedPdfPath: generatedDocuments.stampedPdfPath,
							stampedPdfSha256: generatedDocuments.stampedPdfSha256,
							legalSignatureClass: generatedDocuments.legalSignatureClass,
							createdAt: generatedDocuments.createdAt,
						})
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.patientId, patientId),
								eq(generatedDocuments.organizationId, orgId),
								eq(generatedDocuments.status, "issued"),
							),
						)
						.orderBy(desc(generatedDocuments.createdAt))
						.limit(100)
				: [];

			const patientAppointments = await tx
				.select({
					id: appointments.id,
					doctorUserId: appointments.doctorUserId,
					chairId: appointments.chairId,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					status: appointments.status,
					reason: appointments.reason,
					comment: appointments.comment,
				})
				.from(appointments)
				.where(and(eq(appointments.patientId, patientId), eq(appointments.organizationId, orgId)))
				.orderBy(desc(appointments.startsAt))
				.limit(100);

			const [orgRow] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);

			const rawClinicDoctors = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					specialties: users.specialties,
					role: users.role,
					isMedicalWorker: users.isMedicalWorker,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, orgId),
						inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
						eq(users.isActive, true),
					),
				)
				.orderBy(asc(users.createdAt), asc(users.id))
				.limit(100);

			const clinicDoctors = rawClinicDoctors
				.filter(
					(d) =>
						d.isMedicalWorker !== false &&
						isBookableClinician(d.role, orgRow?.clinicMode, d.specialties),
				)
				.map(({ id, fullName, specialties }) => ({ id, fullName, specialties }));

			const doctorMap = new Map(clinicDoctors.map((d) => [d.id, d]));
			const enrichedAppointments = patientAppointments.map((apt) => {
				const doc = apt.doctorUserId ? doctorMap.get(apt.doctorUserId) : null;
				const firstSpecialty =
					Array.isArray(doc?.specialties) && typeof doc.specialties[0] === "string"
						? doc.specialties[0]
						: "Стоматолог";
				return {
					...apt,
					doctorName: doc?.fullName?.trim() || "",
					doctorSpecialtyRu: firstSpecialty,
				};
			});

			// 152-ФЗ / Врачебная тайна: Защита от утечки служебных заметок врача/ресепшн
			const { notes: _internalNotes, ...safePatient } = patientRow;
			let safeAdminProfile: unknown = patientRow.administrativeProfile;
			if (safeAdminProfile && typeof safeAdminProfile === "object" && !Array.isArray(safeAdminProfile)) {
				const cleanEntries = Object.entries(safeAdminProfile).filter(
					([k]) =>
						k !== "curatorCommissionPercent" &&
						k !== "curatorNotes" &&
						k !== "dataProcessingBasisNote",
				);
				safeAdminProfile = Object.fromEntries(cleanEntries);
			}
			const sanitizedPatient = {
				...safePatient,
				notes: null,
				administrativeProfile: safeAdminProfile,
			};

			if (!hasClinicalAccess) {
				const normalizedRole = staffRole?.trim().toLowerCase() ?? null;
				const isStrictRole =
					!normalizedRole ||
					normalizedRole === "marketer" ||
					normalizedRole === "marketing" ||
					normalizedRole === "call_center" ||
					normalizedRole === "call_center_operator" ||
					normalizedRole === "network_callcenter" ||
					normalizedRole === "accountant" ||
					normalizedRole === "finance" ||
					normalizedRole === "bookkeeper";
				const sanitizeOpts = { strict: isStrictRole } as const;

				const safePlans = rawPlans.map(
					({
						diagnosisIcd10: _diagIcd10,
						diagnosisTitle: _diagTitle,
						declinedReason: _declinedReason,
						curatorNotes: _curatorNotes,
						patientSignature: _patientSignature,
						...planSummary
					}) => stripDiagnosisPayload(planSummary, sanitizeOpts),
				);
				const safeInvoices = stripDiagnosisPayload(rawInvoices, sanitizeOpts);
				const safeAppointments = enrichedAppointments.map((apt) => ({
					...apt,
					reason:
						typeof apt.reason === "string"
							? sanitizeClinicalString(apt.reason, sanitizeOpts)
							: apt.reason,
					comment:
						typeof apt.comment === "string"
							? sanitizeClinicalString(apt.comment, sanitizeOpts)
							: apt.comment,
				}));

				if (staffRole) {
					afterRead(async () => {
						await auditMedicalAccessFromRequest(request, {
							organizationId: orgId,
							patientId,
							action: "DIAGNOSIS_ACCESS_STRIPPED",
							diagnosis: "Врачебная тайна скрыта в ответе портала согласно 152-ФЗ",
						});
					});
				}

				const minimalPatient = {
					id: patientRow.id,
					organizationId: patientRow.organizationId,
					status: patientRow.status,
					fullName: patientRow.fullName,
					birthDate: patientRow.birthDate,
					familyGroupId: patientRow.familyGroupId,
					homeClinicId: patientRow.homeClinicId,
				};

				return {
					success: true,
					patient: stripDiagnosisPayload(minimalPatient, sanitizeOpts),
					visits: [],
					plans: safePlans,
					invoices: safeInvoices,
					documents: [],
					appointments: safeAppointments,
					doctors: clinicDoctors,
				};
			}

			afterRead(async () => {
				await auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId,
					action: "VIEW_PATIENT_PORTAL",
				});
			});

			return {
				success: true,
				patient: sanitizedPatient,
				visits,
				plans: rawPlans,
				invoices: rawInvoices,
				documents,
				appointments: enrichedAppointments,
				doctors: clinicDoctors,
			};
		},
	});
}

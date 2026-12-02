import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import {
	appointments,
	generatedDocuments,
	patientInvoices,
	patients,
	treatmentPlans,
	users,
	visitDiaries,
} from "../../db/schema.js";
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
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/patients/:patientId/communication-timelines",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			const patientId = readPatientRouteParam(request.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId.trim())) {
				return sendPatientRouteValidationError(reply);
			}

			const requestedLimit =
				typeof request.query === "object" && request.query !== null
					? Reflect.get(request.query, "limit")
					: undefined;

			try {
				const { findPatientCommunicationLog } = await import(
					"../../services/patients/patientCommunicationLog.js"
				);
				const log = await findPatientCommunicationLog(
					orgId,
					patientId.trim(),
					{ limit: requestedLimit },
				);
				if (!log) return sendPatientNotFound(reply);
				return reply.status(200).send(log);
			} catch (e) {
				request.log.error(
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
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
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

			const visits = await tx
				.select()
				.from(visitDiaries)
				.where(and(eq(visitDiaries.patientId, patientId), eq(visitDiaries.organizationId, orgId)));

			const plans = await tx
				.select()
				.from(treatmentPlans)
				.where(and(eq(treatmentPlans.patientId, patientId), eq(treatmentPlans.organizationId, orgId)));

			const invoices = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.patientId, patientId), eq(patientInvoices.organizationId, orgId)));

			const documents = await tx
				.select()
				.from(generatedDocuments)
				.where(
					and(
						eq(generatedDocuments.patientId, patientId),
						eq(generatedDocuments.organizationId, orgId),
						eq(generatedDocuments.status, "issued"),
					),
				);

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
				.orderBy(desc(appointments.startsAt));

			const clinicDoctors = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					specialties: users.specialties,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, orgId),
						eq(users.role, "doctor"),
						eq(users.isActive, true),
					),
				);

			const doctorMap = new Map(clinicDoctors.map((d) => [d.id, d]));
			const enrichedAppointments = patientAppointments.map((apt) => {
				const doc = apt.doctorUserId ? doctorMap.get(apt.doctorUserId) : null;
				const firstSpecialty =
					Array.isArray(doc?.specialties) && typeof doc.specialties[0] === "string"
						? doc.specialties[0]
						: "Стоматолог";
				return {
					...apt,
					doctorName: doc?.fullName || "Лечащий врач",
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

			return {
				success: true,
				patient: sanitizedPatient,
				visits,
				plans,
				invoices,
				documents,
				appointments: enrichedAppointments,
				doctors: clinicDoctors,
			};
		},
	});
}

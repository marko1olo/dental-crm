import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { PatientReclamationReferenceError } from "../../db/patientReclamationsQuery.js";
import { warrantyCertificates } from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { MEDLEGAL_PERMISSIONS } from "../medlegal/medlegalRbac.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	PATIENT_ID_UUID_PATTERN,
	patientMissingRouteMessage,
	readPatientRouteParam,
	sendPatientNotFound,
	sendPatientRouteValidationError,
} from "./helpers.js";
import {
	patientReclamationCreateBodySchema,
	patientReclamationStatusBodySchema,
} from "./types.js";

class PatientReclamationHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "PatientReclamationError"),
		);
		this.name = "PatientReclamationHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleReclamationMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof PatientReclamationHttpError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	if (err instanceof PatientReclamationReferenceError) {
		await reply.code(err.statusCode).send({
			error: err.errorCode,
			message: err.message,
		});
		return true;
	}
	return false;
}

export function registerPatientReclamationRoutes(app: FastifyInstance) {
	/**
	 * РЕКЛАМАЦИИ И ОСЛОЖНЕНИЯ ПО КАРТЕ. Четыре маршрута.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/reclamations",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, tx, req, reply }) => {
			const patientId = readPatientRouteParam(req.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId.trim())) {
				return sendPatientRouteValidationError(reply);
			}

			try {
				const { getPatientReclamationsFromDb } = await import(
					"../../db/patientReclamationsQuery.js"
				);
				const patient = await getPatientByIdFromDb(orgId, patientId.trim(), tx);
				if (!patient) {
					return sendPatientNotFound(reply);
				}

				if (patient.status === "archived") {
					const staffRole =
						principal?.authMode === "staff_token" ? principal.role : null;
					const evalAccess = evaluateClinicalAccess(staffRole, {
						clinicalRole: principal?.clinicalRole ?? null,
						canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
						isMedicalWorker: principal?.isMedicalWorker,
					});
					if (!evalAccess.hasClinicalAccess) {
						return reply.code(403).send({
							error: "PermissionDenied",
							permission: "patients.archived.reclamations",
							role: staffRole,
							message:
								"Отказ в доступе к рекламациям архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): извлечение данных списанного в архив пациента неклиническим персоналом запрещено.",
						});
					}
				}

				const list = await getPatientReclamationsFromDb(orgId, patientId.trim(), tx);
				return reply.status(200).send(list);
			} catch (e: unknown) {
				req.log.error(
					{ err: e },
					"[Patients] Ошибка чтения рекламаций пациента",
				);
				return reply.code(500).send({
					error: "PatientReclamationsUnavailable",
					message:
						"Не удалось прочитать рекламации и осложнения по этой карте. Не считайте, что их нет: повторите чтение перед разговором с пациентом.",
				});
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/reclamations",
		permission: MEDLEGAL_PERMISSIONS.reclamationAdminAction,
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: handleReclamationMutationError,
		handler: async ({ principal, organizationId: orgId, tx, req, reply }) => {
			const patientId = readPatientRouteParam(req.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId.trim())) {
				throw new PatientReclamationHttpError(400, {
					error: "PatientRouteValidationError",
					message: patientMissingRouteMessage,
				});
			}

			const parsedBody = patientReclamationCreateBodySchema.safeParse(
				req.body ?? {},
			);
			if (!parsedBody.success) {
				throw new PatientReclamationHttpError(400, {
					error: "ValidationError",
					message:
						"Не описана суть жалобы или осложнения — без этого запись в карте бесполезна.",
				});
			}
			const body = parsedBody.data;
			const details =
				typeof body.complicationDetails === "string"
					? body.complicationDetails.trim()
					: "";
			if (!details) {
				throw new PatientReclamationHttpError(400, {
					error: "ValidationError",
					message:
						"Не описана суть жалобы или осложнения — без этого запись в карте бесполезна.",
				});
			}
			let doctorId =
				typeof body.doctorId === "string" &&
				PATIENT_ID_UUID_PATTERN.test(body.doctorId.trim())
					? body.doctorId.trim()
					: null;
			if (!doctorId && principal?.userId && PATIENT_ID_UUID_PATTERN.test(principal.userId)) {
				doctorId = principal.userId;
			}
			if (!doctorId) {
				throw new PatientReclamationHttpError(400, {
					error: "ValidationError",
					message:
						"Не выбран врач — автор работы. Без него разобрать рекламацию будет не с кем.",
				});
			}
			const proposedAction =
				typeof body.proposedAction === "string" && body.proposedAction.trim()
					? body.proposedAction.trim()
					: null;

			let toothNumber: number | null = null;
			if (typeof body.toothNumber === "number" && Number.isInteger(body.toothNumber)) {
				toothNumber = body.toothNumber;
			} else if (typeof body.toothNumber === "string") {
				const parsed = Number(body.toothNumber);
				if (Number.isInteger(parsed) && parsed >= 11 && parsed <= 85) {
					toothNumber = parsed;
				}
			}

			let warrantyCertificateId =
				typeof body.warrantyCertificateId === "string" &&
				PATIENT_ID_UUID_PATTERN.test(body.warrantyCertificateId.trim())
					? body.warrantyCertificateId.trim()
					: null;

			const certificateNumber =
				typeof body.certificateNumber === "string" && body.certificateNumber.trim()
					? body.certificateNumber.trim()
					: null;

			const defectType =
				typeof body.defectType === "string" && body.defectType.trim()
					? body.defectType.trim().slice(0, 64)
					: null;

			const { createPatientReclamationInDb } = await import(
				"../../db/patientReclamationsQuery.js"
			);
			const patient = await getPatientByIdFromDb(orgId, patientId.trim(), tx);
			if (!patient) {
				throw new PatientReclamationReferenceError(
					"PatientNotFound",
					"Пациент не найден. Обновите список пациентов и выберите актуальную карту.",
				);
			}

			let effectiveDetails = details;
			if (!warrantyCertificateId && certificateNumber) {
				const [matchedCert] = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(
						and(
							eq(warrantyCertificates.organizationId, orgId),
							eq(warrantyCertificates.patientId, patientId.trim()),
							eq(warrantyCertificates.certificateNumber, certificateNumber),
						),
					)
					.limit(1);
				if (matchedCert?.id) {
					warrantyCertificateId = matchedCert.id;
				} else if (!effectiveDetails.includes(certificateNumber)) {
					effectiveDetails = `${effectiveDetails} [Паспорт: ${certificateNumber}]`;
				}
			}

			const created = await createPatientReclamationInDb(
				orgId,
				patientId.trim(),
				{
					complicationDetails: effectiveDetails,
					proposedAction,
					doctorId,
					toothNumber,
					warrantyCertificateId,
					defectType,
				},
				tx,
			);
			return reply.status(201).send(created);
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/patients/:patientId/reclamations/:reclamationId",
		permission: MEDLEGAL_PERMISSIONS.reclamationAdminAction,
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: handleReclamationMutationError,
		handler: async ({ organizationId: orgId, tx, req, reply }) => {
			const patientId = readPatientRouteParam(req.params, "patientId");
			const reclamationId = readPatientRouteParam(req.params, "reclamationId");
			if (
				!patientId ||
				!PATIENT_ID_UUID_PATTERN.test(patientId.trim()) ||
				!reclamationId ||
				!PATIENT_ID_UUID_PATTERN.test(reclamationId.trim())
			) {
				throw new PatientReclamationHttpError(400, {
					error: "PatientRouteValidationError",
					message: patientMissingRouteMessage,
				});
			}

			const parsedBody = patientReclamationStatusBodySchema.safeParse(
				req.body ?? {},
			);
			if (!parsedBody.success) {
				throw new PatientReclamationHttpError(400, {
					error: "ValidationError",
					message:
						"Не указано новое состояние инцидента: урегулирован или возвращён в работу.",
				});
			}
			const body = parsedBody.data;
			const status =
				body.status === "resolved"
					? "resolved"
					: body.status === "under_review"
						? "under_review"
						: null;
			if (!status) {
				throw new PatientReclamationHttpError(400, {
					error: "ValidationError",
					message:
						"Не указано новое состояние инцидента: урегулирован или возвращён в работу.",
				});
			}

			const { setPatientReclamationStatusInDb } = await import(
				"../../db/patientReclamationsQuery.js"
			);
			const updated = await setPatientReclamationStatusInDb(
				orgId,
				patientId.trim(),
				reclamationId.trim(),
				status,
				tx,
			);
			if (!updated) {
				throw new PatientReclamationHttpError(404, {
					error: "PatientReclamationNotFound",
					message:
						"Запись об инциденте не найдена в этой карте — возможно, её удалил кто-то другой. Обновите журнал.",
				});
			}
			return reply.status(200).send(updated);
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/patients/:patientId/reclamations/:reclamationId",
		permission: MEDLEGAL_PERMISSIONS.reclamationAdminAction,
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: handleReclamationMutationError,
		handler: async ({ organizationId: orgId, tx, req, reply }) => {
			const patientId = readPatientRouteParam(req.params, "patientId");
			const reclamationId = readPatientRouteParam(req.params, "reclamationId");
			if (
				!patientId ||
				!PATIENT_ID_UUID_PATTERN.test(patientId.trim()) ||
				!reclamationId ||
				!PATIENT_ID_UUID_PATTERN.test(reclamationId.trim())
			) {
				throw new PatientReclamationHttpError(400, {
					error: "PatientRouteValidationError",
					message: patientMissingRouteMessage,
				});
			}

			const { deletePatientReclamationFromDb } = await import(
				"../../db/patientReclamationsQuery.js"
			);
			const removed = await deletePatientReclamationFromDb(
				orgId,
				patientId.trim(),
				reclamationId.trim(),
				tx,
			);
			if (!removed) {
				throw new PatientReclamationHttpError(404, {
					error: "PatientReclamationNotFound",
					message:
						"Запись об инциденте не найдена в этой карте — возможно, её уже удалили. Обновите журнал.",
				});
			}
			return reply.status(200).send({ success: true });
		},
	});
}

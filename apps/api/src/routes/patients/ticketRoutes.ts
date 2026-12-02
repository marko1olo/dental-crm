import type { FastifyInstance } from "fastify";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { PatientTaskAssigneeNotFoundError } from "../../db/patientTaskTicketsQuery.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	PATIENT_ID_UUID_PATTERN,
	patientMissingRouteMessage,
	patientNotFoundMessage,
	readPatientRouteParam,
	sendPatientNotFound,
	sendPatientRouteValidationError,
} from "./helpers.js";
import {
	patientTaskTicketCreateBodySchema,
	patientTaskTicketStatusBodySchema,
} from "./types.js";

export function registerPatientTicketRoutes(app: FastifyInstance) {
	/**
	 * ЗАДАЧИ (ПОРУЧЕНИЯ) ПО КАРТЕ. Четыре маршрута.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/tickets",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const patientId = readPatientRouteParam(request.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId.trim())) {
				reply.code(400);
				return {
					error: "PatientRouteValidationError",
					message: patientMissingRouteMessage,
				};
			}

			try {
				const { getPatientTaskTicketsFromDb } = await import(
					"../../db/patientTaskTicketsQuery.js"
				);
				const patient = await getPatientByIdFromDb(orgId, patientId.trim(), tx);
				if (!patient) {
					reply.code(404);
					return {
						error: "PatientNotFound",
						message: patientNotFoundMessage,
					};
				}
				return await getPatientTaskTicketsFromDb(orgId, patientId.trim(), tx);
			} catch (e) {
				request.log.error(
					{ err: e },
					"[Patients] Ошибка чтения задач по пациенту",
				);
				reply.code(500);
				return {
					error: "PatientTaskTicketsUnavailable",
					message:
						"Не удалось прочитать задачи по этой карте. Не считайте, что их нет: повторите чтение и не планируйте день по этому списку.",
				};
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/patients/:patientId/tickets",
		permission: "patients.write",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
		const patientId = readPatientRouteParam(request.params, "patientId");
		if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId.trim())) {
			return sendPatientRouteValidationError(reply);
		}

		const parsedBody = patientTaskTicketCreateBodySchema.safeParse(
			request.body ?? {},
		);
		if (!parsedBody.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message:
					"Не указано, что нужно сделать — без названия задачи поручение никому ничего не говорит.",
			});
		}
		const body = parsedBody.data;
		const title = typeof body.title === "string" ? body.title.trim() : "";
		if (!title) {
			return reply.code(400).send({
				error: "ValidationError",
				message:
					"Не указано, что нужно сделать — без названия задачи поручение никому ничего не говорит.",
			});
		}
		const assignedToId =
			typeof body.assignedToId === "string" &&
			PATIENT_ID_UUID_PATTERN.test(body.assignedToId.trim())
				? body.assignedToId.trim()
				: null;
		if (!assignedToId) {
			return reply.code(400).send({
				error: "ValidationError",
				message:
					"Не выбран ответственный сотрудник. Задача без исполнителя не попадёт ни в чей список дел.",
			});
		}
		const description =
			typeof body.description === "string" && body.description.trim()
				? body.description.trim()
				: null;
		const priority = body.priority ?? "normal";

		try {
			const {
				createPatientTaskTicketInDb,
			} = await import("../../db/patientTaskTicketsQuery.js");
			const created = await runWriteTx(async (tx) => {
				const patient = await getPatientByIdFromDb(orgId, patientId.trim(), tx);
				if (!patient) return null;
				return createPatientTaskTicketInDb(
					orgId,
					patientId.trim(),
					{
						title,
						description,
						assignedToId,
						priority,
					},
					tx,
				);
			});
			if (!created) return sendPatientNotFound(reply);
			return reply.status(201).send(created);
		} catch (e) {
			if (e instanceof PatientTaskAssigneeNotFoundError) {
				return reply.code(400).send({
					error: "ValidationError",
					message: e.message,
				});
			}
			request.log.error(
				{ err: e },
				"[Patients] Ошибка создания задачи по пациенту",
			);
			return reply.code(500).send({
				error: "PatientTaskTicketCreateFailed",
				message:
					"Не удалось создать задачу. Она могла не сохраниться — обновите список перед повторным вводом.",
			});
		}
		},
	});

	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/patients/:patientId/tickets/:ticketId",
		permission: "patients.write",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
			const patientId = readPatientRouteParam(request.params, "patientId");
			const ticketId = readPatientRouteParam(request.params, "ticketId");
			if (
				!patientId ||
				!PATIENT_ID_UUID_PATTERN.test(patientId.trim()) ||
				!ticketId ||
				!PATIENT_ID_UUID_PATTERN.test(ticketId.trim())
			) {
				return sendPatientRouteValidationError(reply);
			}

			const parsedBody = patientTaskTicketStatusBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Не указано новое состояние задачи: выполнена или возвращена в работу.",
				});
			}
			const body = parsedBody.data;
			const status =
				body.status === "completed"
					? "completed"
					: body.status === "pending"
						? "pending"
						: null;
			if (!status) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Не указано новое состояние задачи: выполнена или возвращена в работу.",
				});
			}

			try {
				const { setPatientTaskTicketStatusInDb } = await import(
					"../../db/patientTaskTicketsQuery.js"
				);
				const updated = await runWriteTx((tx) =>
					setPatientTaskTicketStatusInDb(
						orgId,
						patientId.trim(),
						ticketId.trim(),
						status,
						tx,
					),
				);
				if (!updated) {
					return reply.code(404).send({
						error: "PatientTaskTicketNotFound",
						message:
							"Задача не найдена в этой карте — возможно, её удалил кто-то другой. Обновите список.",
					});
				}
				return reply.status(200).send(updated);
			} catch (e) {
				request.log.error(
					{ err: e },
					"[Patients] Ошибка смены состояния задачи по пациенту",
				);
				return reply.code(500).send({
					error: "PatientTaskTicketUpdateFailed",
					message:
						"Не удалось изменить состояние задачи. Показанная отметка может не совпадать с сохранённой — обновите список.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "DELETE",
		path: "/api/patients/:patientId/tickets/:ticketId",
		permission: "patients.write",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
			const patientId = readPatientRouteParam(request.params, "patientId");
			const ticketId = readPatientRouteParam(request.params, "ticketId");
			if (
				!patientId ||
				!PATIENT_ID_UUID_PATTERN.test(patientId.trim()) ||
				!ticketId ||
				!PATIENT_ID_UUID_PATTERN.test(ticketId.trim())
			) {
				return sendPatientRouteValidationError(reply);
			}

			try {
				const { deletePatientTaskTicketFromDb } = await import(
					"../../db/patientTaskTicketsQuery.js"
				);
				const removed = await runWriteTx((tx) =>
					deletePatientTaskTicketFromDb(
						orgId,
						patientId.trim(),
						ticketId.trim(),
						tx,
					),
				);
				if (!removed) {
					return reply.code(404).send({
						error: "PatientTaskTicketNotFound",
						message:
							"Задача не найдена в этой карте — возможно, её уже удалили. Обновите список.",
					});
				}
				return reply.status(200).send({ success: true });
			} catch (e) {
				request.log.error(
					{ err: e },
					"[Patients] Ошибка удаления задачи по пациенту",
				);
				return reply.code(500).send({
					error: "PatientTaskTicketDeleteFailed",
					message:
						"Не удалось удалить задачу. Она осталась в карте — повторите попытку.",
				});
			}
		},
	});
}

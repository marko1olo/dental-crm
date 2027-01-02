import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
import { patients } from "../../../db/schema.js";
import { patientIdParamSchema, sendMessageSchema } from "../types.js";
import { processSendMessage } from "./inboxMessageSender.js";

export function registerInboxSendHandlers(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/inbox/:patientId/send",
		permission: { anyOf: ["communications.write", "clinical.write", "patients.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		handler: async ({ principal, organizationId: orgId, runReadTx, runWriteTx, request, reply }) => {
			const normalizedRole = principal.role.toLowerCase();
			if (normalizedRole === "marketer" || normalizedRole === "marketing") {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "communications.inbox.send",
					role: principal.role,
					message:
						"Отправка сообщений в личный диалог пациента маркетологам запрещена (152-ФЗ / 323-ФЗ ст. 13).",
				});
			}

			const paramsParsed = patientIdParamSchema.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента.",
				});
			}
			const { patientId } = paramsParsed.data;

			const [patient] = await runReadTx((tx) =>
				tx
					.select({ id: patients.id, status: patients.status })
					.from(patients)
					.where(
						and(eq(patients.id, patientId), eq(patients.organizationId, orgId)),
					)
					.limit(1),
			);
			if (!patient) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в клинике.",
				});
			}

			if (patient.status === "archived") {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.archived.communications",
					message:
						"Отказ в отправке сообщения архивированному пациенту (152-ФЗ / 323-ФЗ ст. 13).",
				});
			}

			const bodyParsed = sendMessageSchema.safeParse(request.body);
			if (!bodyParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						bodyParsed.error.issues[0]?.message ||
						"Некорректные параметры сообщения.",
					details: bodyParsed.error.issues,
				});
			}

			const result = await processSendMessage(orgId, patientId, bodyParsed.data, runWriteTx);
			if ("status" in result && result.status) {
				return reply.code(result.status).send(result);
			}

			return reply.send(result);
		},
	});
}

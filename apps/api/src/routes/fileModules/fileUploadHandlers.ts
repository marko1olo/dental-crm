import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { attachments, patients } from "../../db/schema.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { resolveAttachmentStaffAccess, resolveSafeUploadPath } from "./common.js";

const attachmentDownloadParamsSchema = z.object({
	attachmentId: z.string(),
});

/*
 * Выдача файла вложения.
 *
 * Тело ответа — поток файла с диска: строка вложения читается в короткой
 * READ ONLY транзакции (`runReadTx`), транзакция закрывается, и только потом
 * открывается ReadStream (без удержания соединения PG на время передачи).
 */
export function registerFileUploadRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/attachments/:attachmentId/download",
		permission: { anyOf: ["patients.read", "clinical.read"] },
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		paramsSchema: attachmentDownloadParamsSchema,
		handler: async ({ organizationId, principal, runReadTx, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется авторизация рабочего кабинета клиники.",
				});
			}

			const { attachmentId } = params;
			if (!isValidUuid(attachmentId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор вложения (ожидается UUID).",
				});
			}

			const [attachment] = await runReadTx((tx) =>
				tx
					.select()
					.from(attachments)
					.where(
						and(
							eq(attachments.id, attachmentId),
							eq(attachments.organizationId, organizationId),
						),
					)
					.limit(1),
			);

			if (!attachment) {
				return reply.code(404).send({
					error: "AttachmentNotFound",
					message: "Вложение не найдено в этой клинике.",
				});
			}

			// 152-ФЗ / 323-ФЗ ст. 13: Защита при скачивании вложений
			const access = resolveAttachmentStaffAccess(principal, request);

			// Если вложение привязано к приёму — это медицинские фото/снимки лечебного процесса
			if (attachment.visitId && !access.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.attachment.download",
					role: access.role,
					message:
						"Отказ в доступе к клиническому снимку приёма (152-ФЗ / 323-ФЗ ст. 13): скачивание файлов лечебного процесса неклиническим персоналом запрещено.",
				});
			}

			// Если вложение привязано к пациенту, проверяем архивный статус пациента
			let isArchivedPatient = false;
			if (attachment.patientId) {
				const attachmentPatientId = attachment.patientId;
				const [patient] = await runReadTx((tx) =>
					tx
						.select({ id: patients.id, status: patients.status })
						.from(patients)
						.where(
							and(
								eq(patients.id, attachmentPatientId),
								eq(patients.organizationId, organizationId),
							),
						)
						.limit(1),
				);

				isArchivedPatient = patient?.status === "archived";
				if (isArchivedPatient && !access.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "patients.archived.attachment.download",
						role: access.role,
						message:
							"Отказ в доступе к вложению архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): скачивание файлов списанного в архив пациента неклиническим персоналом запрещено.",
					});
				}
			}

			if (!attachment.visitId && !access.canAccessActivePatientDocs) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.attachments.download",
					role: access.role,
					message:
						"Отказ в доступе к вложению пациента (152-ФЗ / 323-ФЗ ст. 13): скачивание документов карты недоступно для вашей роли.",
				});
			}

			if (attachment.patientId) {
				const isMedicalFile = Boolean(attachment.visitId || isArchivedPatient);
				await auditMedicalAccessFromRequest(request, {
					organizationId,
					patientId: attachment.patientId,
					action: isMedicalFile
						? "DOWNLOAD_MEDICAL_ATTACHMENT"
						: "DOWNLOAD_PATIENT_ATTACHMENT",
					...(isMedicalFile
						? {}
						: {
								diagnosis:
									"Документ карточки пациента (без доступа к клиническим данным)",
							}),
					metadata: {
						attachmentId: attachment.id,
						fileName: attachment.fileName,
						visitId: attachment.visitId,
					},
				});
			}

			const filePath = resolveSafeUploadPath(attachment.storagePath);
			if (!filePath) {
				return reply.code(400).send({
					error: "InvalidStoragePath",
					message: "Недопустимый путь к файлу вложения.",
				});
			}
			try {
				await fs.access(filePath);
				reply.header(
					"Content-Disposition",
					`attachment; filename="${encodeURIComponent(attachment.fileName)}"`,
				);
				reply.type(attachment.mimeType);
				return reply.send(createReadStream(filePath));
			} catch (error: unknown) {
				request.log.warn({ err: error, attachmentId, filePath }, "Attachment file missing on disk");
				return reply.code(404).send({
					error: "FileNotFoundOnDisk",
					message:
						"Файл вложения отсутствует на диске сервера. Сообщите администратору клиники.",
				});
			}
		},
	});
}

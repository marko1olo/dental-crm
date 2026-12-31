import crypto from "node:crypto";
import { safeLogError } from "../../observability/logger.js";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { attachments, visitDiaries, visits } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import {
	resolveAttachmentStaffAccess,
	resolveSafeUploadPath,
	sanitizeUploadFilename,
	UPLOADS_DIR,
	validateUploadMagicBytes,
} from "./common.js";

const visitAttachmentParamsSchema = z.object({
	visitId: z.string(),
});

async function removeRejectedVisitUpload(
	request: FastifyRequest,
	storagePath: string,
	reason: string,
): Promise<void> {
	try {
		await fs.rm(storagePath, { force: true });
	} catch (rmErr) {
		request.log.warn(
			{ err: rmErr, storagePath, reason },
			"[visitAttachments] Failed to remove orphaned upload file",
		);
	}
}

export function registerVisitAttachmentsRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/files/visits/:visitId/attachments",
		permission: "clinical.read",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		paramsSchema: visitAttachmentParamsSchema,
		handler: async ({ organizationId, principal, runReadTx, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется авторизация рабочего кабинета клиники.",
				});
			}

			try {
				const { visitId: rawVisitId } = params;
				const visitId = rawVisitId.startsWith("visit-") ? rawVisitId.slice(6) : rawVisitId;
				const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(visitId);
				if (!isUuid) {
					return reply.code(404).send({
						error: "VisitNotFound",
						message: "Приём не найден в этой клинике.",
					});
				}

				const [visitRow] = await runReadTx((tx) =>
					tx
						.select({ id: visits.id, patientId: visits.patientId })
						.from(visits)
						.where(and(eq(visits.id, visitId), eq(visits.organizationId, organizationId)))
						.limit(1),
				);
				if (!visitRow) {
					return reply.code(404).send({
						error: "VisitNotFound",
						message: "Приём не найден в этой клинике.",
					});
				}

				// 152-ФЗ / 323-ФЗ ст. 13: Вложения приёма (снимки, фото зубов) доступны только клиническому персоналу
				const access = resolveAttachmentStaffAccess(principal, request);
				if (!access.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.visit.attachments.read",
						role: access.role,
						message:
							"Доступ к клиническим фото и снимкам приёма ограничен 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
					});
				}

				if (visitRow.patientId) {
					await auditMedicalAccessFromRequest(request, {
						organizationId,
						patientId: visitRow.patientId,
						action: "VIEW_VISIT_ATTACHMENTS",
						metadata: { visitId },
					});
				}

				const visitAttachments = await runReadTx((tx) =>
					tx
						.select()
						.from(attachments)
						.where(
							and(
								eq(attachments.visitId, visitId),
								eq(attachments.organizationId, organizationId),
							),
						),
				);

				return reply.send({
					files: visitAttachments.map((a) => ({
						id: a.id,
						url: `/api/attachments/${a.id}/download`,
						name: a.fileName,
						type: a.mimeType,
					})),
				});
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при чтении снимков и вложений приёма.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/files/visits/:visitId/attachments",
		permission: "clinical.write",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		paramsSchema: visitAttachmentParamsSchema,
		handler: async ({ organizationId, principal, runReadTx, runWriteTx, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется авторизация рабочего кабинета клиники.",
				});
			}

			try {
				const { visitId: rawVisitId } = params;
				const visitId = rawVisitId.startsWith("visit-") ? rawVisitId.slice(6) : rawVisitId;
				const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(visitId);
				if (!isUuid) {
					return reply.code(404).send({
						error: "VisitNotFound",
						message: "Приём не найден в этой клинике.",
					});
				}

				// 152-ФЗ / 323-ФЗ ст. 13: Загрузка снимков/фото визита доступна только медперсоналу
				// (блокирует в т.ч. owner с isMedicalWorker: false).
				const access = resolveAttachmentStaffAccess(principal, request);
				if (!access.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.visit.attachments.write",
						role: access.role,
						message:
							"Загрузка клинических фото и снимков приёма ограничена 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
					});
				}

				const precheck = await runReadTx(async (tx) => {
					const [visitRow] = await tx
						.select({ id: visits.id, patientId: visits.patientId })
						.from(visits)
						.where(and(eq(visits.id, visitId), eq(visits.organizationId, organizationId)))
						.limit(1);
					if (!visitRow) {
						return { kind: "forbidden_visit" as const };
					}
					const [lockedDiary] = await tx
						.select({ id: visitDiaries.id })
						.from(visitDiaries)
						.where(
							and(
								eq(visitDiaries.visitId, visitId),
								eq(visitDiaries.organizationId, organizationId),
								eq(visitDiaries.isLocked, true),
							),
						)
						.limit(1);
					if (lockedDiary) {
						return { kind: "locked_diary" as const };
					}
					return { kind: "ok" as const, visitRow };
				});

				if (precheck.kind === "forbidden_visit") {
					return reply.code(403).send({
						error: "Forbidden",
						message:
							"Приём не найден в этой клинике или относится к другой организации.",
					});
				}
				if (precheck.kind === "locked_diary") {
					return reply.code(409).send({
						error: "DiaryLocked",
						message:
							"Дневник приёма уже подписан. Если необходимо добавить новые клинические фото или рентген-снимки к визиту, внесите правку через ревизию («Исправленному верить»).",
					});
				}
				const { visitRow } = precheck;

				if (typeof request.file !== "function") {
					return reply.code(400).send({
						error: "MissingFilePayload",
						message: "Файл не получен: выберите снимок и повторите загрузку.",
					});
				}
				const data = await request.file();
				if (!data) {
					return reply.code(400).send({
						error: "MissingFilePayload",
						message: "Файл не получен: выберите снимок и повторите загрузку.",
					});
				}

				await fs.mkdir(UPLOADS_DIR, { recursive: true });
				const uniqueSuffix = crypto.randomUUID();
				const safeFilename = sanitizeUploadFilename(data.filename);
				const filename = `${uniqueSuffix}-${safeFilename}`;
				const storagePath = resolveSafeUploadPath(filename);
				if (!storagePath) {
					return reply.code(400).send({
						error: "InvalidStoragePath",
						message: "Некорректное имя загружаемого файла.",
					});
				}

				const hash = crypto.createHash("sha256");
				const headerChunks: Buffer[] = [];
				let headerBytes = 0;
				const writeStream = createWriteStream(storagePath);
				data.file.on("data", (chunk: Buffer) => {
					hash.update(chunk);
					if (headerBytes < 512) {
						headerChunks.push(chunk);
						headerBytes += chunk.length;
					}
				});
				await pipeline(data.file, writeStream);
				const headerBuffer = Buffer.concat(headerChunks).subarray(0, 512);
				if (!validateUploadMagicBytes(headerBuffer, data.mimetype)) {
					await removeRejectedVisitUpload(request, storagePath, "magic_bytes_mismatch");
					return reply.code(400).send({
						error: "UnsupportedFileType",
						message: "Неподдерживаемый или повреждённый формат файла вложения.",
					});
				}
				const sha256 = hash.digest("hex");

				let attachment: typeof attachments.$inferSelect | undefined;
				try {
					const inserted = await runWriteTx((tx) =>
						tx
							.insert(attachments)
							.values({
								organizationId,
								visitId,
								patientId: visitRow.patientId,
								fileName: safeFilename,
								mimeType: data.mimetype,
								storagePath: filename,
								sha256,
							})
							.returning(),
					);
					attachment = inserted[0];
				} catch (dbErr) {
					await removeRejectedVisitUpload(request, storagePath, "db_insert_failed");
					throw dbErr;
				}

				if (!attachment) {
					await removeRejectedVisitUpload(request, storagePath, "missing_returning_row");
					return reply.code(500).send({
						error: "AttachmentNotSaved",
						message:
							"Файл не сохранён: сервер не записал вложение. Повторите загрузку; если снова не выйдет — сообщите администратору клиники.",
					});
				}

				if (visitRow.patientId) {
					await auditMedicalAccessFromRequest(request, {
						organizationId,
						patientId: visitRow.patientId,
						action: "UPLOAD_VISIT_ATTACHMENT",
						metadata: {
							attachmentId: attachment.id,
							fileName: attachment.fileName,
							visitId,
						},
					});
				}

				return reply.code(201).send({
					success: true,
					file: {
						id: attachment.id,
						url: `/api/attachments/${attachment.id}/download`,
						name: attachment.fileName,
						type: attachment.mimeType,
					},
				});
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при прикреплении снимка к приёму.",
				});
			}
		},
	});
}

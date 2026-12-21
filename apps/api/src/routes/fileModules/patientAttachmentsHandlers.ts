import crypto from "node:crypto";
import { safeLogError } from "../../observability/logger.js";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { attachments, patients } from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	resolveSafeUploadPath,
	sanitizeUploadFilename,
	UPLOADS_DIR,
	validateUploadMagicBytes,
} from "./common.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patientAttachmentParamsSchema = z.object({
	patientId: z.string(),
});

async function handleGetPatientAttachments(ctx: {
	tx: TenantDb;
	organizationId: string;
	principal: VerifiedPrincipal | null;
	params: { patientId: string };
	request: FastifyRequest;
	reply: FastifyReply;
}) {
	const { tx, organizationId, principal, params, request, reply } = ctx;
	try {
		const { patientId } = params;
		if (!UUID_PATTERN.test(patientId)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор пациента (ожидается формат UUID).",
			});
		}

		const [patient] = await tx
			.select({ id: patients.id, status: patients.status })
			.from(patients)
			.where(
				and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)),
			)
			.limit(1);

		if (!patient) {
			return reply.code(404).send({
				error: "PatientNotFound",
				message: "Пациент не найден в этой клинике.",
			});
		}

		// 152-ФЗ / 323-ФЗ ст. 13: Защита вложений архивированного пациента
		if (patient.status === "archived") {
			const staffRole = principal?.userId ? principal.role : (request.user?.role ?? null);
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.archived.attachments",
					role: staffRole,
					message:
						"Отказ в доступе к вложениям архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): извлечение файлов списанного в архив пациента неклиническим персоналом запрещено.",
				});
			}
		}

		const rows = await tx
			.select()
			.from(attachments)
			.where(
				and(
					eq(attachments.patientId, patientId),
					eq(attachments.organizationId, organizationId),
				),
			);

		return reply.send({
			files: rows.map((a) => ({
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
			message: "Ошибка при получении списка вложений пациента.",
		});
	}
}

async function removeRejectedUpload(
	request: FastifyRequest,
	storagePath: string,
	reason: string,
): Promise<void> {
	try {
		await fs.rm(storagePath, { force: true });
	} catch (rmErr) {
		request.log.warn(
			{ err: rmErr, storagePath, reason },
			"[patientAttachments] Failed to remove orphaned upload file",
		);
	}
}

async function handlePostPatientAttachments(ctx: {
	organizationId: string | null;
	principal: VerifiedPrincipal | null;
	runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	params: { patientId: string };
	request: FastifyRequest;
	reply: FastifyReply;
}) {
	const { organizationId, principal, runReadTx, runWriteTx, params, request, reply } = ctx;
	if (!organizationId) {
		return reply.code(401).send({
			error: "AuthRequired",
			message: "Требуется авторизация рабочего кабинета клиники.",
		});
	}

	try {
		const { patientId } = params;
		if (!UUID_PATTERN.test(patientId)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор пациента (ожидается формат UUID).",
			});
		}

		const patient = await runReadTx(async (tx) => {
			const [found] = await tx
				.select({ id: patients.id, status: patients.status })
				.from(patients)
				.where(
					and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)),
				)
				.limit(1);
			return found ?? null;
		});

		if (!patient) {
			return reply.code(404).send({
				error: "PatientNotFound",
				message: "Пациент не найден в этой клинике.",
			});
		}

		// 152-ФЗ / 323-ФЗ: Защита от модификации вложений архивированного пациента
		if (patient.status === "archived") {
			const staffRole = principal?.userId ? principal.role : (request.user?.role ?? null);
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.archived.attachments",
					role: staffRole,
					message:
						"Отказ в загрузке вложений архивированному пациенту (152-ФЗ / 323-ФЗ ст. 13): модификация файлов списанного в архив пациента неклиническим персоналом запрещена.",
				});
			}
		}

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

		// Stream file to disk, inspect header magic bytes, and calculate sha256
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
			await removeRejectedUpload(request, storagePath, "magic_bytes_mismatch");
			return reply.code(400).send({
				error: "UnsupportedFileType",
				message: "Неподдерживаемый или повреждённый формат файла вложения.",
			});
		}
		const sha256 = hash.digest("hex");

		let attachment: typeof attachments.$inferSelect | undefined;
		try {
			const inserted = await runWriteTx(async (tx) =>
				tx
					.insert(attachments)
					.values({
						organizationId,
						patientId,
						fileName: safeFilename,
						mimeType: data.mimetype,
						storagePath: filename,
						sha256,
					})
					.returning(),
			);
			attachment = inserted[0];
		} catch (dbErr) {
			await removeRejectedUpload(request, storagePath, "db_insert_failed");
			throw dbErr;
		}

		if (!attachment) {
			await removeRejectedUpload(request, storagePath, "missing_returning_row");
			return reply.code(500).send({
				error: "AttachmentNotSaved",
				message:
					"Файл не сохранён: сервер не записал вложение. Повторите загрузку; если снова не выйдет — сообщите администратору клиники.",
			});
		}

		/*
		 * Ответ в том же виде, что visit-upload: web-панель ждёт file.id/url/name/type
		 * и не разбирает сырой attachment из БД (storagePath/sha256).
		 */
		return reply.code(201).send({
			success: true,
			attachment,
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
			message: "Ошибка при сохранении вложения карточки пациента.",
		});
	}
}

const PATIENT_READ_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
	allowUnverifiedHeaderRead: true,
} as const;

const PATIENT_WRITE_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export function registerPatientAttachmentsRoutes(app: FastifyInstance) {
	for (const path of [
		"/api/patients/:patientId/attachments",
		"/api/files/patients/:patientId/attachments",
	]) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: "patients.read",
			authOptions: PATIENT_READ_AUTH_OPTIONS,
			paramsSchema: patientAttachmentParamsSchema,
			handler: handleGetPatientAttachments,
		});
		defineStreamRoute(app, {
			method: "POST",
			path,
			permission: "patients.write",
			authOptions: PATIENT_WRITE_AUTH_OPTIONS,
			paramsSchema: patientAttachmentParamsSchema,
			handler: handlePostPatientAttachments,
		});
	}
}

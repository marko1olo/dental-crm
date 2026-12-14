import crypto from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyRequest } from "fastify";
import { safeLogError } from "../../observability/logger.js";
import {
	persistAndSanitizePhotoFile,
	type PhotoFilePersistenceResult,
} from "./photoBridgeFilePersister.js";
import {
	hasMultipartParts,
	jsonPhotoPayloadSchema,
	MAX_PHOTO_UPLOAD_BYTES,
	uploadQuerySchema,
} from "./photoBridgeTypes.js";

export type ProcessedPhotoUpload = PhotoFilePersistenceResult;

function isStreamLike(val: unknown): val is NodeJS.ReadableStream {
	return (
		val !== null &&
		typeof val === "object" &&
		"pipe" in val &&
		typeof val.pipe === "function"
	);
}

export async function processIncomingPhotoUpload(
	request: FastifyRequest,
): Promise<ProcessedPhotoUpload> {
	let tempFilePath: string | null = null;
	let magicHeader: Buffer | null = null;
	let sha256 = "";
	let uploadedSizeBytes = 0;
	let fileBuffer: Buffer | null = null;
	let filename = `chairside-${Date.now()}.webp`;
	let mimeType = "image/webp";
	const queryParse = uploadQuerySchema.safeParse(request.query);
	const querySlotId = queryParse.success ? queryParse.data.slotId : undefined;
	const headerSlotRaw = request.headers["x-slot-id"];
	const headerSlotId = typeof headerSlotRaw === "string" ? headerSlotRaw.slice(0, 64) : undefined;
	let slotId = querySlotId || headerSlotId || "frontal_smile";

	const cleanupTempFile = async () => {
		if (tempFilePath) {
			await fs.rm(tempFilePath, { force: true }).catch((rmErr) => {
				request.log.debug(
					{ err: safeLogError(rmErr), tempFilePath },
					"[photo-bridge] Temp file cleanup skipped",
				);
			});
			tempFilePath = null;
		}
	};

	const streamToTempFile = async (source: NodeJS.ReadableStream) => {
		const candidateTemp = path.join(os.tmpdir(), `dente-photo-${crypto.randomUUID()}.bin`);
		tempFilePath = candidateTemp;
		const hash = crypto.createHash("sha256");
		const headChunks: Buffer[] = [];
		let headCaptured = 0;
		let bytesCount = 0;

		const transformer = new Transform({
			transform(rawChunk, _enc, cb) {
				const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
				bytesCount += chunk.length;
				if (bytesCount > MAX_PHOTO_UPLOAD_BYTES) {
					const err: Error & { statusCode?: number; code?: string } = Object.assign(
						new Error("Размер фотографии превышает допустимый лимит 25 МБ."),
						{ statusCode: 413, code: "FST_REQ_FILE_TOO_LARGE" },
					);
					return cb(err);
				}
				hash.update(chunk);
				if (headCaptured < 512) {
					const slice = chunk.subarray(0, 512 - headCaptured);
					headChunks.push(slice);
					headCaptured += slice.length;
				}
				cb(null, chunk);
			},
		});

		await pipeline(source, transformer, createWriteStream(candidateTemp));
		uploadedSizeBytes = bytesCount;
		sha256 = hash.digest("hex");
		magicHeader = Buffer.concat(headChunks);
	};

	try {
		const contentType = String(request.headers["content-type"] || "");
		const isMultipartRequest = contentType.toLowerCase().includes("multipart/form-data");

		// 1. Потоковый @fastify/multipart (поддерживает порядок field `slotId` до/после `file` и лимит 25 МБ)
		if (isMultipartRequest) {
			if (!hasMultipartParts(request)) {
				return {
					ok: false,
					statusCode: 415,
					error: "UnsupportedMediaType",
					message: "Потоковый multipart-парсер не инициализирован.",
				};
			}
			let fileFound = false;
			for await (const part of request.parts({
				limits: {
					files: 1,
					fields: 20,
					fieldSize: 64 * 1024,
					fileSize: MAX_PHOTO_UPLOAD_BYTES,
				},
			})) {
				if (part.type === "field") {
					if (part.fieldname === "slotId" && typeof part.value === "string") {
						const parsedSlot = part.value.trim().slice(0, 64);
						if (parsedSlot && !querySlotId && !headerSlotId) {
							slotId = parsedSlot;
						}
					}
				} else if (part.type === "file") {
					if (fileFound) {
						part.file.resume();
						continue;
					}
					fileFound = true;
					filename = part.filename || filename;
					mimeType = part.mimetype || mimeType;
					await streamToTempFile(part.file);
					if (part.file.truncated) {
						await cleanupTempFile();
						return {
							ok: false,
							statusCode: 413,
							error: "PayloadTooLarge",
							message: "Размер фотографии превышает допустимый лимит 25 МБ.",
						};
					}
				}
			}
		} else if (isStreamLike(request.body)) {
			// 2. Потоковый raw binary body (image/* или application/octet-stream)
			mimeType = contentType.split(";")[0]?.trim() || mimeType;
			await streamToTempFile(request.body);
		} else if (Buffer.isBuffer(request.body)) {
			fileBuffer = request.body;
			mimeType = contentType.split(";")[0]?.trim() || mimeType;
		} else if (request.body && typeof request.body === "object") {
			// 3. JSON (dataUrl или imageBase64)
			const jsonParsed = jsonPhotoPayloadSchema.safeParse(request.body);
			if (!jsonParsed.success) {
				return {
					ok: false,
					statusCode: 400,
					error: "ValidationError",
					message: "Некорректный формат данных снимка.",
				};
			}
			const b = jsonParsed.data;
			const dataUrl = b.dataUrl || b.imageUrl || b.imageBase64;
			if (typeof dataUrl === "string") {
				const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
				const rawBase64 = match?.[2] ?? dataUrl;
				if (Math.ceil((rawBase64.length * 3) / 4) > MAX_PHOTO_UPLOAD_BYTES) {
					return {
						ok: false,
						statusCode: 413,
						error: "PayloadTooLarge",
						message: "Размер фотографии превышает допустимый лимит 25 МБ.",
					};
				}
				if (match?.[1]) {
					mimeType = match[1];
				}
				fileBuffer = Buffer.from(rawBase64, "base64");
			}
			if (b.slotId !== undefined) slotId = String(b.slotId).slice(0, 64);
			if (b.fileName || b.filename) filename = String(b.fileName || b.filename);
		}
	} catch (uploadErr) {
		await cleanupTempFile();
		const errCode =
			uploadErr && typeof uploadErr === "object" && "code" in uploadErr
				? String(uploadErr.code)
				: "";
		const errStatus =
			uploadErr && typeof uploadErr === "object" && "statusCode" in uploadErr
				? Number(uploadErr.statusCode)
				: 0;
		const msg = uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
		if (
			errStatus === 413 ||
			errCode === "FST_REQ_FILE_TOO_LARGE" ||
			msg.includes("лимит 25 МБ") ||
			msg.includes("лимит 64 КБ")
		) {
			return { ok: false, statusCode: 413, error: "PayloadTooLarge", message: msg };
		}
		return {
			ok: false,
			statusCode: 400,
			error: "InvalidPhotoUpload",
			message: "Не удалось обработать загрузку фотографии.",
		};
	}

	if (fileBuffer) {
		if (fileBuffer.length > MAX_PHOTO_UPLOAD_BYTES) {
			return {
				ok: false,
				statusCode: 413,
				error: "PayloadTooLarge",
				message: "Размер фотографии превышает допустимый лимит 25 МБ.",
			};
		}
		uploadedSizeBytes = fileBuffer.length;
		magicHeader = fileBuffer.subarray(0, 512);
		sha256 = crypto.createHash("sha256").update(fileBuffer).digest("hex");
	}

	if (uploadedSizeBytes === 0 || !magicHeader) {
		await cleanupTempFile();
		return {
			ok: false,
			statusCode: 400,
			error: "MissingFilePayload",
			message: "Файл изображения не получен со смартфона. Повторите снимок.",
		};
	}

	return persistAndSanitizePhotoFile({
		request,
		filename,
		mimeType,
		slotId,
		tempFilePath,
		fileBuffer,
		magicHeader,
		initialSha256: sha256,
		initialSizeBytes: uploadedSizeBytes,
		cleanupTempFile,
	});
}

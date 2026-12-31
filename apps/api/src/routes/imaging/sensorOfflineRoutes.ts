import { open, readFile, unlink } from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ImagingStudyKind } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import { patients, visits, xrayScans } from "../../db/schema.js";
import { createImagingStudyInDb } from "../../db/imagingQuery.js";
import { parseDicomHeader } from "./dicomParsing.js";
import { registerChunkedUploadRoutes } from "./chunkedUploadRoutes.js";
import type { DicomHeaderMetadata } from "./imagingConstants.js";
import {
	LocalPacsStorageService,
	InvalidMagicBytesError,
	PathTraversalError,
	TenantIsolationError,
} from "../../services/imaging/localPacsStorageService.js";
import { decodeServerHeicImage } from "../../services/imaging/serverHeicDecoder.js";

interface MultipartUploadPart {
	file: NodeJS.ReadableStream;
	filename: string;
	fields?: Record<string, unknown>;
}

function hasMultipartFileUpload(
	request: FastifyRequest,
): request is FastifyRequest & {
	isMultipart: () => boolean;
	file: () => Promise<MultipartUploadPart | undefined>;
} {
	return (
		"isMultipart" in request &&
		typeof request.isMultipart === "function" &&
		"file" in request &&
		typeof request.file === "function"
	);
}

function isReadableStreamCandidate(value: unknown): value is NodeJS.ReadableStream {
	return (
		value !== null &&
		typeof value === "object" &&
		"pipe" in value &&
		typeof value.pipe === "function"
	);
}

function readMultipartFieldString(
	fields: Record<string, unknown> | undefined,
	key: string,
): string {
	if (!fields || !Object.prototype.hasOwnProperty.call(fields, key)) return "";
	const entry = fields[key];
	if (entry !== null && typeof entry === "object" && "value" in entry && entry.value != null) {
		return String(entry.value);
	}
	return "";
}

function readQueryString(query: unknown, key: string): string {
	if (query === null || typeof query !== "object") return "";
	const descriptors = Object.entries(query);
	for (const [k, v] of descriptors) {
		if (k === key && typeof v === "string") return v;
	}
	return "";
}

function readHeaderString(
	headers: FastifyRequest["headers"],
	key: string,
): string {
	const val = headers[key];
	if (typeof val === "string") return val;
	if (Array.isArray(val) && typeof val[0] === "string") return val[0];
	return "";
}

export function normalizeImagingStudyKind(raw: string | undefined): ImagingStudyKind {
	const val = (raw || "").toLowerCase().trim();
	if (val === "opg" || val === "optg" || val === "panoramic") return "opg";
	if (val === "periapical" || val === "rvg") return "periapical";
	if (val === "bitewing") return "bitewing";
	if (val === "ceph" || val === "cephalometric") return "ceph";
	if (val === "cbct" || val === "ct") return "cbct";
	if (val === "photo" || val === "photo_intraoral" || val === "photo_extraoral") return "photo";
	return "other";
}

export async function registerSensorOfflineRoutes(app: FastifyInstance) {
	const sensorAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	};
	const sensorWritePermission = {
		anyOf: ["clinical.write", "workstation.write"],
	} as const;

	/**
	 * POST /api/imaging/upload
	 * Streams upload of radiology scans, RVG, CBCT, OPG, HEIC, PNG, JPEG with on-the-fly magic bytes verification
	 * and zero memory leaks for multi-gigabyte scans.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/upload",
		permission: sensorWritePermission,
		authOptions: sensorAuthOptions,
		bodyLimit: Number(process.env.DICOM_BODY_LIMIT_BYTES ?? 2 * 1024 * 1024 * 1024),
		handler: async ({ organizationId, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ error: "Unauthorized" });
			}
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "InvalidIdempotencyKey",
					message: "Некорректный заголовок Idempotency-Key (ожидается UUID RFC 9562)",
				});
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			let fileStream: NodeJS.ReadableStream | null = null;
			let filename = "scan.dcm";
			let patientId = "";
			let kind: ImagingStudyKind = "cbct";
			let title = "";
			let toothCode: string | undefined;
			let region: string | undefined;
			let visitId: string | undefined;

			// Handle multipart or raw stream
			if (hasMultipartFileUpload(request) && request.isMultipart()) {
				const part = await request.file();
				if (!part) {
					return reply.status(400).send({
						error: "MissingFilePayload",
						message: "Файл снимка не получен в запросе.",
					});
				}
				fileStream = part.file;
				filename = part.filename;
				const fields = part.fields;
				patientId = readMultipartFieldString(fields, "patientId");
				kind = normalizeImagingStudyKind(
					readMultipartFieldString(fields, "kind") || "cbct",
				);
				title = readMultipartFieldString(fields, "title");
				toothCode = readMultipartFieldString(fields, "toothCode") || undefined;
				region = readMultipartFieldString(fields, "region") || undefined;
				visitId = readMultipartFieldString(fields, "visitId") || undefined;
			} else {
				patientId =
					readQueryString(request.query, "patientId") ||
					readHeaderString(request.headers, "x-patient-id");
				kind = normalizeImagingStudyKind(
					readQueryString(request.query, "kind") ||
						readHeaderString(request.headers, "x-study-kind") ||
						"cbct",
				);
				title =
					readQueryString(request.query, "title") ||
					readHeaderString(request.headers, "x-study-title");
				toothCode = readQueryString(request.query, "toothCode") || undefined;
				region = readQueryString(request.query, "region") || undefined;
				visitId = readQueryString(request.query, "visitId") || undefined;
				filename =
					readQueryString(request.query, "filename") ||
					readHeaderString(request.headers, "x-file-name") ||
					"scan.dcm";
				if (Buffer.isBuffer(request.body)) {
					const { Readable } = await import("node:stream");
					fileStream = Readable.from(request.body);
				} else if (isReadableStreamCandidate(request.body)) {
					fileStream = request.body;
				} else {
					fileStream = request.raw;
				}
			}

			if (!patientId || !isValidUuid(patientId)) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Необходимо указать валидный UUID patientId для загрузки снимка.",
				});
			}
			if (visitId && !isValidUuid(visitId)) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректный UUID visitId.",
				});
			}

			// Validate patient and optional visit ownership inside tenant context
			const scopeError = await runReadTx(async (tx) => {
				const [patient] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, organizationId), eq(patients.id, patientId)))
					.limit(1);
				if (!patient) {
					return { status: 404 as const, error: "PatientNotFound", message: "Пациент не найден в организации клиники." };
				}
				if (visitId) {
					const [visit] = await tx
						.select({ id: visits.id, patientId: visits.patientId })
						.from(visits)
						.where(and(eq(visits.organizationId, organizationId), eq(visits.id, visitId)))
						.limit(1);
					if (!visit) {
						return { status: 404 as const, error: "VisitNotFound", message: "Приём не найден в организации клиники." };
					}
					if (visit.patientId !== patientId) {
						return { status: 409 as const, error: "VisitPatientMismatch", message: "Указанный приём принадлежит другому пациенту." };
					}
				}
				return null;
			});
			if (scopeError) {
				return reply.status(scopeError.status).send({
					error: scopeError.error,
					message: scopeError.message,
				});
			}

			if (!fileStream) {
				return reply.status(400).send({
					error: "MissingFilePayload",
					message: "Поток файла снимка не передан.",
				});
			}

			let storedStoragePath: string | null = null;
			try {
				const stored = await LocalPacsStorageService.storeTenantFileStream(
					organizationId,
					filename,
					fileStream,
					{ maxSizeBytes: 2 * 1024 * 1024 * 1024 }, // 2 GB limit per scan
				);
				storedStoragePath = stored.storagePath;

				let dicomMetadata: DicomHeaderMetadata | null = null;
				let localThumbnailDataUri: string | null = null;

				// If DICOM, parse header safe
				if (stored.detectedFormat === "dicom") {
					try {
						const headBuf = Buffer.alloc(Math.min(stored.fileSizeBytes, 65536));
						const fileHandle = await open(stored.storagePath, "r");
						try {
							await fileHandle.read(headBuf, 0, headBuf.length, 0);
						} finally {
							await fileHandle.close();
						}
						const parsed = parseDicomHeader(headBuf);
						if (parsed.tagsRead > 0) {
							dicomMetadata = parsed;
						}
					} catch (hdrErr) {
						request.log.warn({ err: hdrErr, fileName: filename }, "Non-fatal DICOM header probe error on upload");
					}
				} else if (stored.detectedFormat === "heic") {
					try {
						// Ограничиваем чтение HEIC-буфера 32 МБ под 4 ГБ ОЗУ для защиты от OOM при генерации превью
						if (stored.fileSizeBytes <= 32 * 1024 * 1024) {
							const fileBuf = await readFile(stored.storagePath);
							const decoded = await decodeServerHeicImage(fileBuf, {
								thumbnailSize: 200,
								generateThumbnail: true,
							});
							if (decoded.success && decoded.thumbnailBuffer) {
								localThumbnailDataUri = `data:image/webp;base64,${decoded.thumbnailBuffer.toString("base64")}`;
							}
						}
					} catch (heicErr) {
						request.log.warn({ err: heicErr, fileName: filename }, "Non-fatal HEIC thumbnail decode error on upload");
					}
				}

				const studyTitle = title.trim() || `Снимок ${kind.toUpperCase()}`;
				const study = await runWriteTx(async (tx) => {
					const createdStudy = await createImagingStudyInDb(
						organizationId,
						{
							patientId,
							visitId: visitId || null,
							kind,
							title: studyTitle,
							toothCode: toothCode || null,
							region: region || null,
							sourceKind: "dicom_file",
							sourceName: filename,
							storagePath: stored.relativePath,
							dicomStudyUid: dicomMetadata?.studyInstanceUid ?? undefined,
							dicomSeriesUid: dicomMetadata?.seriesInstanceUid ?? undefined,
							dicomSopInstanceUid: dicomMetadata?.sopInstanceUid ?? undefined,
							aiSummary: localThumbnailDataUri ? "Снимок загружен. Сформировано превью." : null,
						},
						tx,
					);

					if (kind !== "cbct") {
						const xrayKind =
							kind === "bitewing"
								? "bitewing"
								: kind === "opg"
									? "opg"
									: kind === "periapical"
										? "periapical"
										: "other";

						await tx
							.insert(xrayScans)
							.values({
								id: createdStudy.id,
								organizationId,
								patientId,
								visitId: visitId || null,
								storagePath: stored.relativePath,
								fileUrl: `/api/imaging/studies/${createdStudy.id}/file`,
								originalFilename: filename,
								fileSizeBytes: BigInt(stored.fileSizeBytes),
								sha256: stored.sha256,
								mimeType:
									stored.detectedFormat === "png"
										? "image/png"
										: stored.detectedFormat === "jpeg"
											? "image/jpeg"
											: "application/dicom",
								kind: xrayKind,
								toothCode: toothCode || null,
								notes: studyTitle,
								status: "done",
								capturedAt: new Date(),
							})
							.onConflictDoNothing();
					}

					return createdStudy;
				});

				return reply.status(201).send({
					success: true,
					study,
					file: {
						fileName: stored.fileName,
						relativePath: stored.relativePath,
						fileSizeBytes: stored.fileSizeBytes,
						detectedFormat: stored.detectedFormat,
						sha256: stored.sha256,
					},
					dicomMetadata,
				});
			} catch (err) {
				if (storedStoragePath) {
					await unlink(storedStoragePath).catch((unlinkErr) => {
						request.log.warn({ err: unlinkErr, storedStoragePath }, "Failed to unlink orphan scan upload");
					});
				}
				if (err instanceof InvalidMagicBytesError) {
					return reply.status(400).send({
						error: "InvalidMagicBytes",
						message: err.message,
					});
				}
				if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
					request.log.warn({ err, organizationId, fileName: filename }, "Imaging upload storage access denied");
					return reply.status(403).send({
						error: "ImagingStorageAccessDenied",
						message: "Файл снимка выходит за пределы разрешённого хранилища клиники.",
					});
				}
				request.log.error({ err }, "Error during imaging upload");
				return reply.status(500).send({
					error: "UploadFailed",
					message: "Ошибка при сохранении снимка.",
				});
			}
		},
	});

	await registerChunkedUploadRoutes(app);
}

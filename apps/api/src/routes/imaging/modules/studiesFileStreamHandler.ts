import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { PassThrough } from "node:stream";
import path from "node:path";
import { formatShortEntityCode } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { auditStructuredClinicalEventFromRequest } from "../../../clinicalAuditService.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { attachResponseStreamAbortGuard } from "../../../lib/outboundCircuitBreaker.js";
import { imagingStudies, xrayScans } from "../../../db/schema.js";
import { getImagingStudyById } from "../../../db/imagingQuery.js";
import { browserRenderableImageMimeType, isDicomOrRadiographFile } from "../../../imaging/previewFormats.js";
import {
	LocalPacsStorageService,
	PathTraversalError,
	TenantIsolationError,
	assertPacsPathNoSymlinkEscapeInAllowedRoots,
} from "../../../services/imaging/localPacsStorageService.js";
import {
	anonymizeDicomFileHeaderForStream,
	DicomAnonymizerError,
} from "../../../services/imaging/dicomAnonymizer.js";
import {
	ColdMediaHashMismatchError,
	ColdMediaTransientError,
	hydrateColdStudyOnDemand,
} from "../../../services/imaging/coldMediaOffloadWorker.js";
import {
	findColdBackfillJobForStudyInTx,
	resolveStudyMediaAccess,
} from "../../../services/imaging/mediaVaultService.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import { parseHttpRange } from "../../dicomwebHelpers.js";
import {
	ensureClinicalImagingAccess,
	extractRouteIdParam,
	sendImagingStudyNotFound,
	type StudiesReadContext,
} from "../imagingHelpers.js";
import { previewSvg } from "../previewSvg.js";

const PRIVATE_REVALIDATE_CACHE_CONTROL = "private, max-age=86400, must-revalidate";
const PRIVATE_IMMUTABLE_CACHE_CONTROL = "private, max-age=86400, immutable";
const MAX_LEGACY_DATA_URI_BYTES = 32 * 1024 * 1024;
const MAX_LEGACY_DATA_URI_BASE64_CHARS = Math.ceil((MAX_LEGACY_DATA_URI_BYTES * 4) / 3) + 64;

function hasImmutableRevisionMarker(query: Record<string, string | undefined>): boolean {
	return Boolean(query.v || query.hash || query.rev || query.version);
}

function buildFileEtag(size: number, mtimeMs: number): string {
	return `W/"${size}-${Math.floor(mtimeMs)}"`;
}

function matchesIfNoneMatch(headerValue: string | string[] | undefined, etag: string): boolean {
	if (!headerValue) return false;
	const raw = Array.isArray(headerValue) ? headerValue.join(",") : headerValue;
	const normalizedEtag = etag.replace(/^W\//u, "").trim();
	return raw.split(",").some((candidate) => {
		const trimmed = candidate.trim();
		if (trimmed === "*") return true;
		return trimmed === etag || trimmed.replace(/^W\//u, "") === normalizedEtag;
	});
}

function applyPrivateCacheHeaders(
	reply: StudiesReadContext["reply"],
	etag: string,
	options?: { includeRanges?: boolean | undefined; isImmutable?: boolean | undefined },
): void {
	reply.header("ETag", etag);
	reply.header(
		"Cache-Control",
		options?.isImmutable ? PRIVATE_IMMUTABLE_CACHE_CONTROL : PRIVATE_REVALIDATE_CACHE_CONTROL,
	);
	reply.header("Vary", "Authorization");
	if (options?.includeRanges) {
		reply.header("Accept-Ranges", "bytes");
	}
}

const fileStreamQuerySchema = z
	.object({
		raw: z.enum(["true", "false"]).optional(),
		download: z.enum(["true", "false"]).optional(),
		anonymize: z.enum(["true", "false"]).optional(),
		tier: z.enum(["auto", "original", "scout"]).optional(),
		hydrate: z.enum(["true", "false"]).optional(),
		v: z.string().min(1).max(128).optional(),
		hash: z.string().min(1).max(128).optional(),
		rev: z.string().min(1).max(128).optional(),
		version: z.string().min(1).max(128).optional(),
	})
	.strict();

const SAFE_INLINE_LEGACY_MIMES = new Set([
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"image/bmp",
	"application/dicom",
]);

function safeContentDispositionFilename(rawName: string): string {
	return (
		path
			.basename(rawName)
			.replace(/[\x00-\x1f\x7f"\\;]/g, "_")
			.replace(/[. ]+$/, "") || "scan"
	);
}

function attachStreamAbortGuard(
	reply: StudiesReadContext["reply"],
	stream: NodeJS.ReadableStream & {
		readonly destroyed?: boolean | undefined;
		readonly readableEnded?: boolean | undefined;
		destroy: () => void;
	},
) {
	return attachResponseStreamAbortGuard(reply.raw, stream).stream;
}

type ImagingExportAuditMode = "anonymized" | "raw" | "download";

async function recordImagingExportAudit(params: {
	context: StudiesReadContext;
	studyId: string;
	patientId: string | null;
	mode: ImagingExportAuditMode;
	isDownload: boolean;
	anonymizedTagsCount: number;
	throwOnError: boolean;
}): Promise<boolean> {
	const { context, studyId, patientId, mode, isDownload, anonymizedTagsCount, throwOnError } = params;
	const { principal, organizationId, runWriteTx, request } = context;
	const action =
		mode === "anonymized"
			? "EXPORT_IMAGING_ANONYMIZED"
			: mode === "raw"
				? "EXPORT_IMAGING_RAW"
				: "EXPORT_IMAGING_DOWNLOAD";
	const persistAudit = async () => {
		const runner = runWriteTx ?? ((fn) => withTenantWriteCtx(organizationId, fn));
		await runner(async (tx) => {
			await auditStructuredClinicalEventFromRequest(request, {
				organizationId,
				actorUserId: principal?.userId ?? null,
				userId: principal?.userId ?? null,
				patientId,
				eventType: "IMAGING_FILE_EXPORT",
				action,
				resourceType: "imaging_study",
				resourceId: studyId,
				entityType: "imaging_study",
				entityId: studyId,
				meta: {
					studyId,
					mode,
					download: isDownload,
					actorRole: principal?.role ?? null,
					authMode: principal?.authMode ?? null,
					anonymizedTagsCount,
					statusCode: 200,
				},
				tx,
				throwOnError: true,
			});
		});
	};
	try {
		await persistAudit();
		return true;
	} catch (auditErr: unknown) {
		request.log.warn(
			{
				err: auditErr instanceof Error ? auditErr.message : String(auditErr),
				organizationId,
				studyId,
				mode,
				actorUserId: principal?.userId ?? null,
			},
			"Failed to persist 152-FZ imaging export audit log",
		);
		if (throwOnError) {
			return false;
		}
		return true;
	}
}

export async function previewSvgHandler({ principal, organizationId: orgId, runReadTx, request, reply }: StudiesReadContext) {
	if (!ensureClinicalImagingAccess(principal, request, reply, "превью снимка")) {
		return;
	}
	const id = extractRouteIdParam(request.params, "id");
	if (!isValidUuid(id)) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}
	const snapshot = await runReadTx(async (tx) => {
		const found = await getImagingStudyById(orgId, id, tx);
		if (!found) return null;
		const [rowMeta] = await tx
			.select({ previewThumbPath: imagingStudies.previewThumbPath })
			.from(imagingStudies)
			.where(and(eq(imagingStudies.id, id), eq(imagingStudies.organizationId, orgId)))
			.limit(1);
		const coldMatch = await findColdBackfillJobForStudyInTx(orgId, id, found.patientId, tx);
		return { study: found, previewThumbPath: rowMeta?.previewThumbPath ?? null, coldMatch };
	});
	if (!snapshot) return sendImagingStudyNotFound(reply);
	const { study, previewThumbPath, coldMatch } = snapshot;

	// Честный рендеринг реального кадра: если у исследования есть файл снимка на диске (png/jpg/webp), отдаем его
	const storagePath = typeof study.storagePath === "string" ? study.storagePath.trim() : "";
	if (storagePath) {
		try {
			const resolved = LocalPacsStorageService.validateAndResolveLocalFilePath(orgId, storagePath);
			await assertPacsPathNoSymlinkEscapeInAllowedRoots(orgId, resolved);
			const browserMime = browserRenderableImageMimeType(resolved);
			if (browserMime) {
				reply.header("X-Content-Type-Options", "nosniff");
				reply.type(browserMime);
				return reply.send(attachStreamAbortGuard(reply, createReadStream(resolved)));
			}
		} catch (previewErr) {
			request.log.debug({ err: previewErr, studyId: id }, "Checking Tier-1 scout preview fallback");
		}
	}

	if (previewThumbPath || coldMatch) {
		try {
			const scoutAccess = await resolveStudyMediaAccess(
				orgId,
				{
					id: study.id,
					patientId: study.patientId,
					storagePath: study.storagePath ?? null,
					previewThumbPath,
				},
				coldMatch,
				{ preferScout: true },
			);
			if (scoutAccess.tier === "tier1_scout") {
				reply.header("X-Dente-Media-Tier", "tier1-scout");
				reply.header("X-Dente-Cold-State", scoutAccess.coldState);
				reply.header("Content-Length", scoutAccess.fileSizeBytes);
				reply.type(scoutAccess.mimeType);
				return reply.send(scoutAccess.stream);
			}
		} catch (scoutErr) {
			request.log.debug({ err: scoutErr, studyId: id }, "Fallback to informational SVG preview card");
		}
	}

	reply.header("X-Content-Type-Options", "nosniff");
	reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
	return reply.type("image/svg+xml; charset=utf-8").send(previewSvg(study));
}

export async function fileStreamHandler(context: StudiesReadContext) {
	const { principal, organizationId: orgId, runReadTx, request, reply } = context;
	if (!ensureClinicalImagingAccess(principal, request, reply, "файлу снимка")) {
		return;
	}
	const id = extractRouteIdParam(request.params, "id");
	if (!isValidUuid(id)) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}

	const parsedQuery = fileStreamQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректные параметры запроса файла снимка." });
	}

	const { study, previewThumbPath, coldMatch, legacyDataUri, legacyMimeType } = await runReadTx(async (tx) => {
		const foundStudy = await getImagingStudyById(orgId, id, tx);
		if (!foundStudy) {
			return { study: null, previewThumbPath: null, coldMatch: null, legacyDataUri: null, legacyMimeType: null };
		}
		const [rowMeta] = await tx
			.select({ previewThumbPath: imagingStudies.previewThumbPath })
			.from(imagingStudies)
			.where(and(eq(imagingStudies.id, id), eq(imagingStudies.organizationId, orgId)))
			.limit(1);
		const match = await findColdBackfillJobForStudyInTx(orgId, id, foundStudy.patientId, tx);

		if (typeof foundStudy.storagePath === "string" && foundStudy.storagePath.trim().length > 0) {
			return {
				study: foundStudy,
				previewThumbPath: rowMeta?.previewThumbPath ?? null,
				coldMatch: match,
				legacyDataUri: null,
				legacyMimeType: null,
			};
		}
		const [legacyScan] = await tx
			.select({ imageDataUri: xrayScans.imageDataUri, mimeType: xrayScans.mimeType })
			.from(xrayScans)
			.where(and(eq(xrayScans.id, id), eq(xrayScans.organizationId, orgId)))
			.limit(1);
		return {
			study: foundStudy,
			previewThumbPath: rowMeta?.previewThumbPath ?? null,
			coldMatch: match,
			legacyDataUri: legacyScan?.imageDataUri ?? null,
			legacyMimeType: legacyScan?.mimeType ?? null,
		};
	});
	if (!study) return sendImagingStudyNotFound(reply);

	const requestedTier = parsedQuery.data.tier ?? "auto";
	const wantsHydrate = parsedQuery.data.hydrate === "true";

	if (requestedTier === "scout") {
		const scoutAccess = await resolveStudyMediaAccess(
			orgId,
			{
				id: study.id,
				patientId: study.patientId,
				storagePath: study.storagePath ?? null,
				previewThumbPath,
			},
			coldMatch,
			{ preferScout: true },
		);
		if (scoutAccess.tier === "tier1_scout") {
			reply.type(scoutAccess.mimeType);
			reply.header("Content-Length", scoutAccess.fileSizeBytes);
			reply.header("X-Dente-Media-Tier", "tier1-scout");
			reply.header("X-Dente-Cold-State", scoutAccess.coldState);
			return reply.send(scoutAccess.stream);
		}
		return reply.code(404).send({
			error: "ImagingScoutNotFound",
			message: "Локальное скаут-превью снимка не найдено.",
		});
	}

	let storagePath = typeof study.storagePath === "string" ? study.storagePath.trim() : "";

	if (wantsHydrate && coldMatch) {
		try {
			const hydrated = await hydrateColdStudyOnDemand({
				organizationId: orgId,
				studyId: study.id,
			});
			storagePath = hydrated.storagePath;
		} catch (err: unknown) {
			if (err instanceof ColdMediaHashMismatchError) {
				return reply.code(422).send({
					error: "ColdMediaHashMismatch",
					message: err.message,
				});
			}
			if (err instanceof ColdMediaTransientError) {
				return reply.code(503).send({
					error: "ColdMediaTransientUnavailable",
					message: err.message,
				});
			}
			throw err;
		}
	}

	if (!storagePath) {
		if (previewThumbPath || coldMatch) {
			const fallback = await resolveStudyMediaAccess(
				orgId,
				{
					id: study.id,
					patientId: study.patientId,
					storagePath: null,
					previewThumbPath,
				},
				coldMatch,
				{ preferScout: false },
			);
			if (fallback.tier === "tier1_scout") {
				reply.type(fallback.mimeType);
				reply.header("Content-Length", fallback.fileSizeBytes);
				reply.header("X-Dente-Media-Tier", "tier1-scout");
				reply.header("X-Dente-Cold-State", fallback.coldState);
				return reply.send(fallback.stream);
			}
		}
		if (legacyDataUri) {
			const match = legacyDataUri.match(/^data:([^;]+);base64,(.+)$/s);
			const mime = match?.[1] || legacyMimeType || "image/png";
			const base64Body = match?.[2] || legacyDataUri;
			if (base64Body.length > MAX_LEGACY_DATA_URI_BASE64_CHARS) {
				return reply.code(413).send({
					error: "ImagingLegacyDataTooLarge",
					message: "Встроенный файл снимка превышает допустимый размер 32 МБ.",
				});
			}
			const decodedBuf = Buffer.from(base64Body, "base64");
			if (decodedBuf.byteLength > MAX_LEGACY_DATA_URI_BYTES) {
				return reply.code(413).send({
					error: "ImagingLegacyDataTooLarge",
					message: "Встроенный файл снимка превышает допустимый размер 32 МБ.",
				});
			}
			const normalizedMime = mime.trim().toLowerCase();
			const isSafeInlineMime = SAFE_INLINE_LEGACY_MIMES.has(normalizedMime);
			reply.header("X-Content-Type-Options", "nosniff");
			if (isSafeInlineMime) {
				reply.type(normalizedMime);
			} else {
				reply.type("application/octet-stream");
				reply.header("Content-Disposition", 'attachment; filename="scan"');
			}
			reply.header("Content-Length", decodedBuf.length);
			return reply.send(decodedBuf);
		}
		return reply.code(404).send({ error: "ImagingFileMissing", message: "К этому исследованию не приложен файл снимка." });
	}

	let resolved: string;
	try {
		resolved = LocalPacsStorageService.validateAndResolveLocalFilePath(orgId, storagePath);
	} catch (err) {
		if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
			request.log.warn({ orgId, storagePath, err }, "Imaging storage access denied");
			return reply.code(403).send({ error: "ImagingStorageAccessDenied", message: "Файл снимка находится за пределами разрешенного хранилища клиники." });
		}
		return reply.code(400).send({ error: "InvalidPath", message: "Недопустимый путь к файлу снимка." });
	}

	let fileStat: Awaited<ReturnType<typeof stat>>;
	try {
		const verified = await assertPacsPathNoSymlinkEscapeInAllowedRoots(orgId, resolved);
		fileStat = verified.lstat;
		if (!fileStat.isFile()) {
			return reply.code(404).send({ error: "ImagingFileNotFoundOnDisk", message: "Файл снимка не найден на диске клиники." });
		}
	} catch (err) {
		if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
			request.log.warn({ orgId, studyId: id, err }, "Imaging symlink escape blocked");
			return reply.code(403).send({ error: "ImagingStorageAccessDenied", message: "Файл снимка находится за пределами разрешенного хранилища клиники." });
		}
		if (requestedTier !== "original" && (previewThumbPath || coldMatch)) {
			const fallback = await resolveStudyMediaAccess(
				orgId,
				{
					id: study.id,
					patientId: study.patientId,
					storagePath,
					previewThumbPath,
				},
				coldMatch,
				{ preferScout: false },
			);
			if (fallback.tier === "tier1_scout") {
				reply.type(fallback.mimeType);
				reply.header("Content-Length", fallback.fileSizeBytes);
				reply.header("X-Dente-Media-Tier", "tier1-scout");
				reply.header("X-Dente-Cold-State", fallback.coldState);
				return reply.send(fallback.stream);
			}
		}
		request.log.error({ err }, "Failed to access imaging file on disk");
		return reply.code(404).send({ error: "ImagingFileNotFoundOnDisk", message: "Файл снимка не найден на диске клиники." });
	}

	const browserMime = browserRenderableImageMimeType(resolved);
	const isDownload = parsedQuery.data.download === "true" || parsedQuery.data.raw === "true";
	const shouldAnonymize = parsedQuery.data.anonymize === "true";
	const baseName = safeContentDispositionFilename(resolved);
	const fileEtag = buildFileEtag(fileStat.size, fileStat.mtimeMs);
	const mediaTierHeader = wantsHydrate ? "tier0-hydrated" : "tier0-local";
	const isImmutable = hasImmutableRevisionMarker(parsedQuery.data);

	if (shouldAnonymize) {
		let anonResult: Awaited<ReturnType<typeof anonymizeDicomFileHeaderForStream>>;
		try {
			anonResult = await anonymizeDicomFileHeaderForStream(resolved, {
				patientName: "ANONYMIZED^PATIENT",
				patientId: `ANON-${formatShortEntityCode(study.id, 8)}`,
				knownFileSize: fileStat.size,
			});
		} catch (anonErr: unknown) {
			if (anonErr instanceof DicomAnonymizerError) {
				request.log.warn(
					{ orgId, studyId: id, code: anonErr.code, err: anonErr.message },
					"Fail-closed rejection on DICOM anonymization export",
				);
				return reply.code(anonErr.statusCode).send({
					error: anonErr.code,
					message: anonErr.message,
				});
			}
			throw anonErr;
		}
		const range = parseHttpRange(request.headers.range, anonResult.totalFileSize);
		if ("invalid" in range) {
			reply.header("Content-Range", `bytes */${anonResult.totalFileSize}`);
			return reply.code(416).send({
				error: "RangeNotSatisfiable",
				message: "Запрошенный диапазон байт выходит за пределы файла снимка.",
			});
		}
		const auditOk = await recordImagingExportAudit({
			context,
			studyId: study.id,
			patientId: study.patientId ?? null,
			mode: "anonymized",
			isDownload,
			anonymizedTagsCount: anonResult.strippedTagsCount,
			throwOnError: true,
		});
		if (!auditOk) {
			return reply.code(500).send({
				error: "ImagingExportAuditFailed",
				message: "Не удалось зафиксировать выгрузку обезличенного снимка в журнале аудита (152-ФЗ).",
			});
		}
		const ext = path.extname(resolved).toLowerCase();
		const mime = ext === ".dcm" || ext === ".dicom" || ext === ".ima" ? "application/dicom" : (browserMime || "application/octet-stream");
		reply.type(mime);
		reply.header("X-Content-Type-Options", "nosniff");
		reply.header("Accept-Ranges", "bytes");
		reply.header("Cache-Control", "no-store");
		reply.header("Vary", "Authorization");
		reply.header("X-Dente-Anonymized", "152-FZ");
		reply.header("X-Dente-Anonymized-Tags-Count", String(anonResult.strippedTagsCount));
		if (anonResult.hasBurnedInAnnotation) {
			reply.header("X-Dente-Burned-In-Annotation", "YES");
		}
		const filename = isDownload ? `anonymized_${baseName}` : baseName;
		reply.header("Content-Disposition", `${isDownload ? "attachment" : "inline"}; filename="${filename}"`);

		const headerLen = anonResult.headerByteLength;
		const reqStart = range.isPartial ? range.start : 0;
		const reqEnd = range.isPartial ? range.end : anonResult.totalFileSize - 1;
		const totalOutLen = reqEnd - reqStart + 1;
		if (range.isPartial) {
			reply.code(206);
			reply.header("Content-Range", `bytes ${reqStart}-${reqEnd}/${anonResult.totalFileSize}`);
		}
		reply.header("Content-Length", totalOutLen);

		if (reqEnd < headerLen) {
			return reply.send(anonResult.buffer.subarray(reqStart, reqEnd + 1));
		}

		const outStream = new PassThrough();
		const diskStart = Math.max(reqStart, headerLen);
		const diskStream = createReadStream(resolved, { start: diskStart, end: reqEnd });
		let closed = false;
		const cleanupDisk = () => {
			if (!closed) {
				closed = true;
				diskStream.destroy();
			}
		};
		diskStream.once("error", (streamErr) => {
			cleanupDisk();
			outStream.destroy(streamErr);
		});
		outStream.once("close", cleanupDisk);
		attachStreamAbortGuard(reply, outStream);

		if (reqStart < headerLen) {
			outStream.write(anonResult.buffer.subarray(reqStart, headerLen));
		}
		diskStream.pipe(outStream);
		return reply.send(outStream);
	}

	if (browserMime && !isDownload) {
		applyPrivateCacheHeaders(reply, fileEtag, { includeRanges: true, isImmutable });
		reply.header("X-Dente-Media-Tier", mediaTierHeader);
		if (matchesIfNoneMatch(request.headers["if-none-match"], fileEtag)) {
			return reply.code(304).send();
		}
		const range = parseHttpRange(request.headers.range, fileStat.size);
		if ("invalid" in range) {
			reply.header("Content-Range", `bytes */${fileStat.size}`);
			return reply.code(416).send({
				error: "RangeNotSatisfiable",
				message: "Запрошенный диапазон байт выходит за пределы файла снимка.",
			});
		}
		reply.header("X-Content-Type-Options", "nosniff");
		reply.type(browserMime);
		if (range.isPartial) {
			reply.code(206);
			reply.header("Content-Range", `bytes ${range.start}-${range.end}/${fileStat.size}`);
			reply.header("Content-Length", range.chunkSize);
			return reply.send(attachStreamAbortGuard(reply, createReadStream(resolved, { start: range.start, end: range.end })));
		}
		reply.header("Content-Length", fileStat.size);
		return reply.send(attachStreamAbortGuard(reply, createReadStream(resolved)));
	}

	const ext = path.extname(resolved).toLowerCase();
	if (isDicomOrRadiographFile(resolved) || ext === ".dcm" || ext === ".dicom" || ext === ".ima" || isDownload) {
		if (isDownload) {
			const auditOk = await recordImagingExportAudit({
				context,
				studyId: study.id,
				patientId: study.patientId ?? null,
				mode: parsedQuery.data.raw === "true" ? "raw" : "download",
				isDownload: true,
				anonymizedTagsCount: 0,
				throwOnError: true,
			});
			if (!auditOk) {
				return reply.code(500).send({
					error: "ImagingExportAuditFailed",
					message: "Не удалось зафиксировать выгрузку снимка в журнале аудита. Повторите попытку.",
				});
			}
		}
		const mime = ext === ".dcm" || ext === ".dicom" || ext === ".ima" ? "application/dicom" : (browserMime || "application/octet-stream");
		applyPrivateCacheHeaders(reply, fileEtag, { includeRanges: true, isImmutable });
		reply.header("X-Dente-Media-Tier", mediaTierHeader);
		reply.header("Content-Disposition", `${isDownload ? "attachment" : "inline"}; filename="${baseName}"`);
		if (!isDownload && matchesIfNoneMatch(request.headers["if-none-match"], fileEtag)) {
			return reply.code(304).send();
		}
		const range = parseHttpRange(request.headers.range, fileStat.size);
		if ("invalid" in range) {
			reply.header("Content-Range", `bytes */${fileStat.size}`);
			return reply.code(416).send({
				error: "RangeNotSatisfiable",
				message: "Запрошенный диапазон байт выходит за пределы файла снимка.",
			});
		}
		reply.header("X-Content-Type-Options", "nosniff");
		reply.type(mime);
		if (range.isPartial) {
			reply.code(206);
			reply.header("Content-Range", `bytes ${range.start}-${range.end}/${fileStat.size}`);
			reply.header("Content-Length", range.chunkSize);
			return reply.send(attachStreamAbortGuard(reply, createReadStream(resolved, { start: range.start, end: range.end })));
		}
		reply.header("Content-Length", fileStat.size);
		return reply.send(attachStreamAbortGuard(reply, createReadStream(resolved)));
	}

	return reply.code(415).send({ error: "ImagingPreviewUnsupported", message: "Этот формат браузер показать не может. Откройте снимок в просмотрщике DICOM." });
}

import { createReadStream } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import fs from "node:fs/promises";
import path from "node:path";
import dicomParser from "dicom-parser";
import { and, eq, isNotNull } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { db, type TenantDb } from "../db/client.js";
import { withTenantReadCtx } from "../db/rls.js";
import * as schema from "../db/schema.js";
import { getRequestIdentity } from "../security/identity.js";
import { evaluateClinicalAccess } from "../security/medicalSecrecyWarden.js";
import {
	PathTraversalError,
	TenantIsolationError,
	validateAndResolvePacsLocalFilePath,
} from "../services/imaging/localPacsSanitizer.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { cleanDicomText } from "./imaging/dicomParsing.js";

const dicomwebLog = createApiLogger("dicomwebHelpers");


/** DICOM Standard Data Dictionary Tags */
export const TAG_SOP_CLASS_UID = "x00080016";
export const TAG_MEDIA_STORAGE_SOP_CLASS_UID = "x00020002";
export const TAG_SOP_INSTANCE_UID = "x00080018";
export const TAG_STUDY_INSTANCE_UID = "x0020000d";
export const TAG_SERIES_INSTANCE_UID = "x0020000e";
export const TAG_NUMBER_OF_FRAMES = "x00280008";
export const TAG_ROWS = "x00280010";
export const TAG_COLUMNS = "x00280011";
export const TAG_BITS_ALLOCATED = "x00280100";
export const TAG_SAMPLES_PER_PIXEL = "x00280002";
export const TAG_PIXEL_DATA = "x7fe00010";

/** Header inspection probe size (1 MB reads metadata up to series/instance tags) */
export const DICOM_HEADER_PROBE_BYTES = 1024 * 1024;

export const SAMPLE_DICOM_PATH_ENV = "DENTE_DICOM_SAMPLE_PATH";
export const SAMPLE_DICOM_ORGANIZATION_ID_ENV = "DENTE_DICOM_SAMPLE_ORGANIZATION_ID";

export const UUID_SHAPE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface DicomFileIdentity {
	studyUid: string | null;
	seriesUid: string | null;
	sopInstanceUid: string | null;
	numberOfFrames: number;
	rows: number | null;
	columns: number | null;
	bitsAllocated: number | null;
	samplesPerPixel: number | null;
	pixelDataOffset: number | null;
	pixelDataLength: number | null;
}

export interface RangeSpecification {
	start: number;
	end: number;
	chunkSize: number;
	totalSize: number;
	isPartial: boolean;
}

export const DICOM_UID_PATTERN = /^[0-9]+(?:\.[0-9]+)*$/;

/**
 * Normalizes and validates DICOM UIDs according to DICOM PS 3.5.
 * Strictly requires numeric components separated by dots without path traversal (max 64 chars).
 */
export function normalizeUid(value: string | null | undefined): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.replace(/\0+$/u, "").trim();
	if (trimmed.length === 0 || trimmed.length > 64) return null;
	if (!DICOM_UID_PATTERN.test(trimmed)) return null;
	return trimmed;
}

function cleanTagValue(value: string | null | undefined): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.replace(/\0+$/u, "").trim();
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * RFC 7233 / RFC 9110 compliant HTTP Range header parser.
 */
export function parseHttpRange(
	rangeHeader: string | undefined,
	totalSize: number,
): RangeSpecification | { invalid: true } {
	if (!rangeHeader || !rangeHeader.startsWith("bytes=")) {
		return {
			start: 0,
			end: totalSize - 1,
			chunkSize: totalSize,
			totalSize,
			isPartial: false,
		};
	}

	const rawRange = rangeHeader.replace(/^bytes=/u, "").trim();
	const parts = rawRange.split("-");
	if (parts.length !== 2) return { invalid: true };

	const rawStart = parts[0]?.trim();
	const rawEnd = parts[1]?.trim();

	let start: number;
	let end: number;

	if (rawStart && rawEnd) {
		start = Number.parseInt(rawStart, 10);
		end = Number.parseInt(rawEnd, 10);
	} else if (rawStart && !rawEnd) {
		start = Number.parseInt(rawStart, 10);
		end = totalSize - 1;
	} else if (!rawStart && rawEnd) {
		const suffixLength = Number.parseInt(rawEnd, 10);
		if (Number.isNaN(suffixLength) || suffixLength <= 0)
			return { invalid: true };
		start = Math.max(0, totalSize - suffixLength);
		end = totalSize - 1;
	} else {
		return { invalid: true };
	}

	if (
		Number.isNaN(start) ||
		Number.isNaN(end) ||
		start < 0 ||
		end >= totalSize ||
		start > end
	) {
		return { invalid: true };
	}

	return {
		start,
		end,
		chunkSize: end - start + 1,
		totalSize,
		isPartial: true,
	};
}

/**
 * Reads DICOM identification & geometry tags from file header.
 */
export async function readDicomIdentity(
	filePath: string,
	logger?: { error: (obj: unknown, msg?: string) => void },
): Promise<DicomFileIdentity | null> {
	let handle: FileHandle | null = null;
	try {
		handle = await fs.open(filePath, "r");
		const stat = await handle.stat();
		if (!stat.isFile() || stat.size === 0) return null;
		const length = Math.min(stat.size, DICOM_HEADER_PROBE_BYTES);
		const buffer = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buffer, 0, length, 0);
		const dataSet = dicomParser.parseDicom(
			new Uint8Array(buffer.subarray(0, bytesRead)),
		);

		const numFramesStr = dataSet.string(TAG_NUMBER_OF_FRAMES);
		const numFrames = numFramesStr ? Number.parseInt(numFramesStr, 10) : 1;
		const pixelElement = dataSet.elements[TAG_PIXEL_DATA];

		return {
			studyUid: normalizeUid(dataSet.string(TAG_STUDY_INSTANCE_UID)),
			seriesUid: normalizeUid(dataSet.string(TAG_SERIES_INSTANCE_UID)),
			sopInstanceUid: normalizeUid(dataSet.string(TAG_SOP_INSTANCE_UID)),
			numberOfFrames:
				Number.isFinite(numFrames) && numFrames > 0 ? numFrames : 1,
			rows: dataSet.uint16(TAG_ROWS) ?? null,
			columns: dataSet.uint16(TAG_COLUMNS) ?? null,
			bitsAllocated: dataSet.uint16(TAG_BITS_ALLOCATED) ?? null,
			samplesPerPixel: dataSet.uint16(TAG_SAMPLES_PER_PIXEL) ?? null,
			pixelDataOffset: pixelElement ? pixelElement.dataOffset : null,
			pixelDataLength: pixelElement ? pixelElement.length : null,
		};
	} catch (err) {
		logger?.error({ err }, "[Dente] readDicomIdentity failed");
		return null;
	} finally {
		if (handle) {
			try {
				await handle.close();
			} catch (closeErr: unknown) {
				dicomwebLog.warn(
					{ err: safeLogError(closeErr), filePath },
					"Failed to close DICOM file handle after header inspection",
				);
			}
		}
	}
}

export async function fileCarriesRequestedUids(
	filePath: string,
	studyUid: string,
	seriesUid: string,
	instanceUid: string,
): Promise<boolean> {
	const identity = await readDicomIdentity(filePath);
	if (!identity) return false;
	return (
		identity.studyUid === studyUid &&
		identity.seriesUid === seriesUid &&
		identity.sopInstanceUid === instanceUid
	);
}

export function sampleDicomPath(): string {
	const configured = process.env[SAMPLE_DICOM_PATH_ENV]?.trim();
	if (configured) return path.resolve(configured);
	return path.resolve(process.cwd(), "../../.data/dicom/test.dcm");
}

export function sampleDicomOwnerOrganizationId(): string | null {
	const configured = process.env[SAMPLE_DICOM_ORGANIZATION_ID_ENV]?.trim();
	if (!configured || !UUID_SHAPE.test(configured)) return null;
	return configured;
}

export function resolveTenantOrSampleDicomPath(
	organizationId: string,
	candidatePath: string,
): string | null {
	const trimmed = candidatePath.trim();
	if (!trimmed) return null;
	const resolvedSample = sampleDicomPath();
	const sampleOwnerOrgId = sampleDicomOwnerOrganizationId();
	if (
		sampleOwnerOrgId !== null &&
		sampleOwnerOrgId === organizationId &&
		path.resolve(trimmed) === resolvedSample
	) {
		return resolvedSample;
	}
	try {
		return validateAndResolvePacsLocalFilePath(organizationId, trimmed);
	} catch (err: unknown) {
		if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
			dicomwebLog.warn(
				{ err: safeLogError(err), organizationId },
				"Blocked unsafe PACS path resolution",
			);
			return null;
		}
		dicomwebLog.warn(
			{ err: safeLogError(err), organizationId },
			"Failed to resolve tenant PACS path",
		);
		return null;
	}
}

export async function organizationExists(
	organizationId: string,
	targetDb: TenantDb = db,
): Promise<boolean> {
	if (!UUID_SHAPE.test(organizationId)) return false;
	const [row] = await targetDb
		.select({ id: schema.organizations.id })
		.from(schema.organizations)
		.where(eq(schema.organizations.id, organizationId))
		.limit(1);
	return typeof row?.id === "string";
}

export async function resolveInstanceFilePath(
	organizationId: string,
	studyUid: string,
	seriesUid: string,
	instanceUid: string,
	targetDb: TenantDb = db,
): Promise<string | null> {
	const [instanceRow] = await targetDb
		.select({ storagePath: schema.imagingInstances.storagePath })
		.from(schema.imagingInstances)
		.innerJoin(
			schema.imagingSeries,
			eq(schema.imagingSeries.id, schema.imagingInstances.seriesId),
		)
		.innerJoin(
			schema.imagingStudies,
			eq(schema.imagingStudies.id, schema.imagingSeries.studyId),
		)
		.where(
			and(
				eq(schema.imagingInstances.organizationId, organizationId),
				eq(schema.imagingSeries.organizationId, organizationId),
				eq(schema.imagingStudies.organizationId, organizationId),
				eq(schema.imagingStudies.dicomStudyUid, studyUid),
				eq(schema.imagingSeries.dicomSeriesUid, seriesUid),
				eq(schema.imagingInstances.dicomSopInstanceUid, instanceUid),
			),
		)
		.limit(1);

	if (instanceRow?.storagePath) {
		return resolveTenantOrSampleDicomPath(organizationId, instanceRow.storagePath);
	}

	const [studyRow] = await targetDb
		.select({ storagePath: schema.imagingStudies.storagePath })
		.from(schema.imagingStudies)
		.where(
			and(
				eq(schema.imagingStudies.organizationId, organizationId),
				eq(schema.imagingStudies.dicomStudyUid, studyUid),
				isNotNull(schema.imagingStudies.storagePath),
			),
		)
		.limit(1);

	if (studyRow?.storagePath) {
		const studyFilePath = resolveTenantOrSampleDicomPath(
			organizationId,
			studyRow.storagePath,
		);
		if (
			studyFilePath &&
			(await fileCarriesRequestedUids(
				studyFilePath,
				studyUid,
				seriesUid,
				instanceUid,
			))
		) {
			return studyFilePath;
		}
	}

	const sampleOwnerOrgId = sampleDicomOwnerOrganizationId();
	if (sampleOwnerOrgId !== null && sampleOwnerOrgId === organizationId) {
		const samplePath = sampleDicomPath();
		if (
			await fileCarriesRequestedUids(
				samplePath,
				studyUid,
				seriesUid,
				instanceUid,
			)
		) {
			return samplePath;
		}
	}

	return null;
}

/**
 * Streams binary payload with RFC 7233 Range and Content-Range support.
 */
export async function streamDicomFileResponse(
	request: FastifyRequest,
	reply: FastifyReply,
	filePath: string,
	contentType = "application/dicom",
) {
	let size: number;
	try {
		const stat = await fs.stat(filePath);
		if (!stat.isFile()) throw new Error("not a regular file");
		size = stat.size;
	} catch (statError) {
		request.log.error(
			{ err: statError, filePath },
			"[dicomweb] File stat error",
		);
		return reply.code(404).send({
			error: "DicomInstanceFileUnreadable",
			message: "Файл снимка не читается с диска.",
		});
	}

	const rangeHeader = request.headers.range;
	const range = parseHttpRange(rangeHeader, size);

	if ("invalid" in range) {
		reply.header("Content-Range", `bytes */${size}`);
		return reply.code(416).send({
			error: "RangeNotSatisfiable",
			message:
				"Запрошенный диапазон байт выходит за пределы файла снимка.",
		});
	}

	reply.header("Accept-Ranges", "bytes");
	reply.header("Content-Type", contentType);

	if (range.isPartial) {
		reply.code(206);
		reply.header(
			"Content-Range",
			`bytes ${range.start}-${range.end}/${size}`,
		);
		reply.header("Content-Length", range.chunkSize);
		return reply.send(
			createReadStream(filePath, { start: range.start, end: range.end }),
		);
	}

	reply.code(200);
	reply.header("Content-Length", size);
	return reply.send(createReadStream(filePath));
}

/**
 * Доступ к КТ / DICOM исследованиям разрешен только клиническому персоналу.
 */
export function enforceClinicalDicomAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	resourceNameRu: string,
): boolean {
	const identity = getRequestIdentity(request);
	const staffRole = identity.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: identity.clinicalRole ?? null,
		canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
		specialties: identity.specialties ?? null,
		isMedicalWorker: identity.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.dicom.read",
			role: staffRole,
			message: `Доступ к ${resourceNameRu} разрешен только клиническому персоналу.`,
		});
		return false;
	}
	return true;
}

/**
 * Проверка валидности UUID и существования организации.
 */
export async function verifyDicomOrganization(
	organizationId: string,
	reply: FastifyReply,
	customErrorMessage?: string,
): Promise<boolean> {
	if (!UUID_SHAPE.test(organizationId)) {
		reply.code(403).send({
			error: "OrganizationUnknown",
			message: customErrorMessage ?? "Организация из токена не существует.",
		});
		return false;
	}

	if (db) {
		const orgKnown = await withTenantReadCtx(organizationId, async (tx) =>
			organizationExists(organizationId, tx),
		);
		if (!orgKnown) {
			reply.code(403).send({
				error: "OrganizationUnknown",
				message: customErrorMessage ?? "Организация из токена не существует.",
			});
			return false;
		}
	}

	return true;
}

/** DICOM Standard Patient Data Dictionary Tags */
export const TAG_PATIENT_NAME = "x00100010";
export const TAG_PATIENT_ID = "x00100020";
export const TAG_PATIENT_BIRTH_DATE = "x00100030";

/**
 * Normalizes DICOM patient name (converts Caret ^ to spaces, removes multi-spaces).
 */
export function cleanDicomPatientName(rawName: string | null | undefined): string | null {
	if (!rawName || typeof rawName !== "string") return null;
	const cleaned = rawName
		.replace(/\0+$/u, "")
		.replace(/\^/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return cleaned.length > 0 ? cleaned : null;
}

/**
 * Parses raw DICOM buffer and extracts required UIDs, Patient info, and dimensions.
 */
export function parseDicomBufferForStow(buffer: Buffer): {
	studyUid: string | null;
	seriesUid: string | null;
	sopInstanceUid: string | null;
	sopClassUid: string | null;
	dicomPatientId: string | null;
	dicomPatientName: string | null;
	dicomBirthDate: string | null;
	rows: number | null;
	columns: number | null;
} {
	if (buffer.length < 132) {
		return {
			studyUid: null,
			seriesUid: null,
			sopInstanceUid: null,
			sopClassUid: null,
			dicomPatientId: null,
			dicomPatientName: null,
			dicomBirthDate: null,
			rows: null,
			columns: null,
		};
	}

	try {
		const dataSet = dicomParser.parseDicom(new Uint8Array(buffer));
		const getRawTagBytes = (tag: string): Buffer | null => {
			const element = dataSet.elements[tag];
			if (!element || element.length <= 0) return null;
			const start = dataSet.byteArray.byteOffset + element.dataOffset;
			const end = start + element.length;
			if (start < 0 || end > dataSet.byteArray.buffer.byteLength || end < start) {
				return null;
			}
			return Buffer.from(dataSet.byteArray.buffer, start, element.length);
		};
		const rawCharsetBytes = getRawTagBytes("x00080005");
		const specificCharacterSet = rawCharsetBytes
			? rawCharsetBytes.toString("latin1").replace(/\0/g, "").trim() || null
			: null;
		const readDecodedTag = (tag: string): string | null => {
			const rawBytes = getRawTagBytes(tag);
			if (rawBytes) {
				return cleanDicomText(rawBytes, specificCharacterSet);
			}
			return cleanTagValue(dataSet.string(tag));
		};
		return {
			studyUid: normalizeUid(dataSet.string(TAG_STUDY_INSTANCE_UID)),
			seriesUid: normalizeUid(dataSet.string(TAG_SERIES_INSTANCE_UID)),
			sopInstanceUid: normalizeUid(dataSet.string(TAG_SOP_INSTANCE_UID)),
			sopClassUid: normalizeUid(dataSet.string(TAG_SOP_CLASS_UID) ?? dataSet.string(TAG_MEDIA_STORAGE_SOP_CLASS_UID)),
			dicomPatientId: readDecodedTag(TAG_PATIENT_ID),
			dicomPatientName: readDecodedTag(TAG_PATIENT_NAME),
			dicomBirthDate: cleanTagValue(dataSet.string(TAG_PATIENT_BIRTH_DATE)),
			rows: dataSet.uint16(TAG_ROWS) ?? null,
			columns: dataSet.uint16(TAG_COLUMNS) ?? null,
		};
	} catch (err: unknown) {
		dicomwebLog.warn(
			{ err: safeLogError(err) },
			"Failed to parse DICOM buffer during STOW ingestion",
		);
		return {
			studyUid: null,
			seriesUid: null,
			sopInstanceUid: null,
			sopClassUid: null,
			dicomPatientId: null,
			dicomPatientName: null,
			dicomBirthDate: null,
			rows: null,
			columns: null,
		};
	}
}

/**
 * Strips multipart prelude headers and boundary trailer from an in-memory Buffer.
 */
export function stripMultipartWrapperFromBuffer(buffer: Buffer): Buffer {
	const headerEndCrLf = buffer.indexOf("\r\n\r\n");
	const headerEndLf = buffer.indexOf("\n\n");
	let startOffset = 0;
	if (headerEndCrLf !== -1 && headerEndCrLf < 4096) {
		startOffset = headerEndCrLf + 4;
	} else if (headerEndLf !== -1 && headerEndLf < 4096) {
		startOffset = headerEndLf + 2;
	}

	let endOffset = buffer.length;
	let lastBoundary = buffer.lastIndexOf("\r\n--");
	if (lastBoundary === -1) {
		lastBoundary = buffer.lastIndexOf("\n--");
	}
	if (lastBoundary !== -1 && lastBoundary > startOffset) {
		endOffset = lastBoundary;
	}

	return buffer.subarray(startOffset, endOffset);
}


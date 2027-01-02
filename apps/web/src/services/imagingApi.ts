/**
 * imagingApi.ts — Единый типизированный HTTP-транспорт лучевой диагностики и периодонтограммы (H-10 / W11 SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`),
 *   0 вызовов `denteAdminSecretRequestHeaders` и 0 заголовков `x-dente-admin-secret`.
 * - Каждая мутация (`POST` / `PUT` / `PATCH` / `DELETE`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Честный разбор ответа: строгая проверка `res.ok`, `unwrapApiEnvelope`, валидаторы/type-guards
 *   и `readApiErrorMessage` — никаких тихих `.catch(() => null/[])` и ложных успехов при 4xx/5xx.
 * - Поддержка `AbortSignal` для мгновенной отмены при смене пациента/снимка или размонтировании.
 */

import {
	generateUuidV7,
	imagingViewerSessionResponseSchema,
	isValidUuid,
	type ImagingStudy as SharedImagingStudy,
	type ImagingViewerSession,
	type SaveImagingViewerSessionRequestInput,
	imagingStudySchema,
} from "@dental/shared";
import { saveToothStatesBatchCanonicalApi } from "./odontogramApiClient";
import { fetchTelegramChatLinksApi } from "./telegramApi";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	readJsonPayloadStrict,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "./logging/clientLogger";
import { readOptionalStringProp } from "../utils/typeGuards";
import type { ImagingStudy, ViewerRulerMeasurement } from "../components/imaging/types";
import type {
	DicomDaemonStatus,
	PendingStudyItem,
} from "../components/imaging/dicomImportModal/types";

export interface ImagingRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

export function buildImagingReadHeaders(
	extra?: HeadersInit | undefined,
): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...stripForbiddenAdminSecret(extra),
	});
}

export function buildImagingMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
	options?: { readonly contentType?: string | null | undefined },
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
	const merged: Record<string, string> = {
		Accept: "application/json",
		...(options?.contentType === null
			? {}
			: { "Content-Type": options?.contentType ?? "application/json" }),
		...cleaned,
	};
	const resolvedIdempotency =
		idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	merged["Idempotency-Key"] = resolvedIdempotency;
	return denteClinicalMutationHeaders(merged);
}

/**
 * Pure synchronous conversion from a `data:` URI to `Blob` without network `fetch`.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
	const commaIdx = dataUrl.indexOf(",");
	if (!dataUrl.startsWith("data:") || commaIdx === -1) {
		throw new Error("Некорректный формат data URL изображения");
	}
	const meta = dataUrl.slice(5, commaIdx);
	const dataPart = dataUrl.slice(commaIdx + 1);
	const mimeMatch = /^([^;]+)/.exec(meta);
	const mimeType = mimeMatch?.[1]?.trim() || "application/octet-stream";
	const isBase64 = /;base64$/i.test(meta) || meta.toLowerCase().includes(";base64;");

	if (isBase64) {
		const binary = atob(dataPart);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) {
			bytes[i] = binary.charCodeAt(i);
		}
		return new Blob([bytes], { type: mimeType });
	}
	const decodedText = decodeURIComponent(dataPart);
	return new Blob([decodedText], { type: mimeType });
}

export function parseImagingStudyRecord(value: unknown): ImagingStudy | undefined {
	if (!isPlainRecord(value)) return undefined;
	const id = readOptionalStringProp(value, "id");
	const kind = readOptionalStringProp(value, "kind");
	const title = readOptionalStringProp(value, "title");
	const capturedAt = readOptionalStringProp(value, "capturedAt");
	if (!id || !kind || !title || !capturedAt) return undefined;
	return { ...value, id, kind, title, capturedAt };
}

function readNumberProp(obj: unknown, key: string): number | undefined {
	if (!isPlainRecord(obj)) return undefined;
	const val = obj[key];
	if (typeof val === "number" && Number.isFinite(val)) return val;
	if (typeof val === "string" && val.trim() !== "") {
		const num = Number(val);
		if (Number.isFinite(num)) return num;
	}
	return undefined;
}

function parseSafeNonNegativeBigIntBytes(value: unknown): number | null {
	if (typeof value === "number") {
		if (Number.isSafeInteger(value) && value >= 0) return value;
		if (Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER) {
			return Math.floor(value);
		}
		clientLogger.warn("[imagingApi] fileSizeBytes out of safe integer range", { value });
		return null;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (/^\d+$/.test(trimmed)) {
			const bigVal = BigInt(trimmed);
			if (bigVal <= BigInt(Number.MAX_SAFE_INTEGER)) {
				return Number(bigVal);
			}
			clientLogger.warn("[imagingApi] BIGINT string fileSizeBytes exceeds MAX_SAFE_INTEGER", { value: trimmed });
			return null;
		}
		if (trimmed.length > 0) {
			clientLogger.warn("[imagingApi] Non-numeric fileSizeBytes received", { value: trimmed });
		}
	}
	return null;
}

// ============================================================================
// 1. PREVIEW BLOBS & 3D SCAN SESSIONS
// ============================================================================

export async function fetchImagingPreviewBlobApi(
	endpoint: string,
	options?: ImagingRequestOptions,
): Promise<Blob> {
	const res = await fetch(endpoint, {
		method: "GET",
		headers: denteClinicalReadHeaders(stripForbiddenAdminSecret(options?.headers)),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить превью снимка");
		throw new HttpResponseError(msg, res.status);
	}
	return res.blob();
}

export interface ScanSessionManifestResult {
	readonly occlusionMatrix?: readonly number[] | undefined;
	readonly files: ReadonlyArray<{
		readonly fileName: string;
		readonly url: string;
		readonly role: string;
	}>;
}

function buildScanFileFallbackUrl(sessionId: string, fileName: string): string {
	return `/api/v1/scans/files/${encodeURIComponent(sessionId)}/${encodeURIComponent(fileName)}`;
}

export async function fetchScanSessionManifestApi(
	sessionId: string,
	options?: ImagingRequestOptions,
): Promise<ScanSessionManifestResult> {
	const res = await fetch(`/api/v1/scans/sessions/${encodeURIComponent(sessionId)}`, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить 3D-сессию сканирования");
	const payload = unwrapApiEnvelope(raw);
	const record = isPlainRecord(payload) ? payload : isPlainRecord(raw) ? raw : null;
	if (!record) {
		return { files: [] };
	}
	const rawMatrix = record.occlusionMatrix;
	const occlusionMatrix = Array.isArray(rawMatrix)
		? rawMatrix.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
		: undefined;
	const rawFiles = Array.isArray(record.files) ? record.files : [];
	const files: Array<{ fileName: string; url: string; role: string }> = [];
	for (const f of rawFiles) {
		if (!isPlainRecord(f)) continue;
		const fileName = typeof f.fileName === "string" ? f.fileName : "";
		const urlStr = typeof f.url === "string" ? f.url : "";
		const url = urlStr || buildScanFileFallbackUrl(sessionId, fileName);
		const role = typeof f.role === "string" ? f.role.toLowerCase() : "";
		files.push({ fileName, url, role });
	}
	return {
		...(occlusionMatrix && occlusionMatrix.length === 16 ? { occlusionMatrix } : {}),
		files,
	};
}

export interface IntraoralScanSessionSummary {
	readonly id: string;
	readonly patientId?: string | undefined;
	readonly visitId?: string | null | undefined;
	readonly labOrderId?: string | null | undefined;
	readonly vendor?: string | undefined;
	readonly scannerModel?: string | null | undefined;
	readonly status?: string | undefined;
	readonly capturedAt?: string | undefined;
	readonly files: ReadonlyArray<{
		readonly fileName: string;
		readonly url: string;
		readonly role: string;
	}>;
}

export interface UploadIntraoralScanSessionPayload {
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly labOrderId?: string | undefined;
	readonly vendor?: string | undefined;
	readonly scannerModel?: string | undefined;
	readonly zipBase64?: string | undefined;
	readonly files?: ReadonlyArray<{ readonly name: string; readonly contentBase64: string }> | undefined;
	readonly preparationTeethFdi?: readonly number[] | undefined;
	readonly implantTeethFdi?: readonly number[] | undefined;
	readonly materialsPlanned?: Readonly<Record<string, string>> | undefined;
	readonly vitaShade?: string | undefined;
}

function parseScanSessionSummaryRecord(raw: unknown): IntraoralScanSessionSummary | null {
	if (!isPlainRecord(raw) || typeof raw.id !== "string") return null;
	const rawFiles = Array.isArray(raw.files) ? raw.files : [];
	const files: Array<{ fileName: string; url: string; role: string }> = [];
	for (const f of rawFiles) {
		if (!isPlainRecord(f)) continue;
		const fileName = typeof f.fileName === "string" ? f.fileName : "";
		const urlStr = typeof f.url === "string" ? f.url : "";
		const url = urlStr || (fileName ? buildScanFileFallbackUrl(raw.id, fileName) : "");
		const role = typeof f.role === "string" ? f.role.toLowerCase() : "";
		files.push({ fileName, url, role });
	}
	return {
		id: raw.id,
		patientId: readOptionalStringProp(raw, "patientId"),
		visitId: typeof raw.visitId === "string" || raw.visitId === null ? raw.visitId : undefined,
		labOrderId: typeof raw.labOrderId === "string" || raw.labOrderId === null ? raw.labOrderId : undefined,
		vendor: readOptionalStringProp(raw, "vendor"),
		scannerModel: typeof raw.scannerModel === "string" || raw.scannerModel === null ? raw.scannerModel : undefined,
		status: readOptionalStringProp(raw, "status"),
		capturedAt: readOptionalStringProp(raw, "capturedAt"),
		files,
	};
}

export async function listPatientScanSessionsApi(
	patientId: string,
	options?: ImagingRequestOptions,
): Promise<IntraoralScanSessionSummary[]> {
	const res = await fetch(
		`/api/v1/scans/sessions/patient/${encodeURIComponent(patientId)}`,
		{
			method: "GET",
			headers: buildImagingReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readJsonPayloadStrict(
		res,
		"Не удалось загрузить список 3D-сканов пациента",
	);
	const payload = unwrapApiEnvelope(raw);
	const record = isPlainRecord(payload) ? payload : isPlainRecord(raw) ? raw : null;
	const rawSessions = record && Array.isArray(record.sessions) ? record.sessions : [];
	const sessions: IntraoralScanSessionSummary[] = [];
	for (const item of rawSessions) {
		const parsed = parseScanSessionSummaryRecord(item);
		if (parsed) sessions.push(parsed);
	}
	return sessions;
}

export async function uploadIntraoralScanSessionApi(
	input: FormData | UploadIntraoralScanSessionPayload,
	options?: ImagingRequestOptions,
): Promise<IntraoralScanSessionSummary> {
	const isFormData = typeof FormData !== "undefined" && input instanceof FormData;
	const res = await fetch("/api/v1/scans/session", {
		method: "POST",
		headers: buildImagingMutationHeaders(
			options?.headers,
			options?.idempotencyKey,
			isFormData ? { contentType: null } : undefined,
		),
		body: isFormData ? input : JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(
		res,
		"Не удалось загрузить сессию 3D-сканирования",
	);
	const payload = unwrapApiEnvelope(raw);
	const record = isPlainRecord(payload) ? payload : isPlainRecord(raw) ? raw : null;
	const candidate = record && isPlainRecord(record.session) ? record.session : record;
	const parsed = parseScanSessionSummaryRecord(candidate);
	if (!parsed) {
		throw new HttpResponseError(
			"Сервер вернул некорректный формат сессии 3D-сканирования",
			502,
		);
	}
	return parsed;
}

export async function fetchScanMeshBufferApi(
	url: string,
	options?: ImagingRequestOptions,
): Promise<ArrayBuffer> {
	const isLocalStatic = url.startsWith("blob:") || url.startsWith("data:");
	const res = await fetch(url, {
		method: "GET",
		...(isLocalStatic ? {} : { headers: denteClinicalReadHeaders(stripForbiddenAdminSecret(options?.headers)) }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Не удалось загрузить 3D-модель (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	return res.arrayBuffer();
}

// ============================================================================
// 2. DICOM DAEMON & IMPORT QUEUE
// ============================================================================

export interface DicomDaemonStatusResponse extends DicomDaemonStatus {
	readonly enabled?: boolean | undefined;
	readonly autoUnpack?: boolean | undefined;
	readonly pollIntervalMinutes?: number | undefined;
	readonly watchPaths?: string[] | undefined;
	readonly lastScanDurationMs?: number | undefined;
	readonly totalDiscoveredFolders?: number | undefined;
}

export interface DicomDaemonConfigInput {
	readonly watchPaths?: readonly string[] | undefined;
	readonly pollIntervalMinutes?: number | undefined;
	readonly autoUnpack?: boolean | undefined;
	readonly enabled?: boolean | undefined;
}

export interface DicomDaemonActionResponse {
	readonly success: boolean;
	readonly message?: string | undefined;
	readonly status: DicomDaemonStatusResponse | null;
}

function parseDicomDaemonStatus(raw: unknown): DicomDaemonStatusResponse | null {
	if (!isPlainRecord(raw)) return null;
	if (typeof raw.isRunning !== "boolean") return null;
	const activeRoots = Array.isArray(raw.activeRoots)
		? raw.activeRoots.filter((item): item is string => typeof item === "string")
		: Array.isArray(raw.scannedDirectories)
			? raw.scannedDirectories.filter((item): item is string => typeof item === "string")
			: [];
	const watchPaths = Array.isArray(raw.watchPaths)
		? raw.watchPaths.filter((item): item is string => typeof item === "string")
		: undefined;
	return {
		isRunning: raw.isRunning,
		activeRoots,
		lastScanAt: readOptionalStringProp(raw, "lastScanAt") ?? null,
		autoBoundCount: typeof raw.autoBoundCount === "number" ? raw.autoBoundCount : 0,
		pendingReviewCount: typeof raw.pendingReviewCount === "number" ? raw.pendingReviewCount : 0,
		unassignedCount: typeof raw.unassignedCount === "number" ? raw.unassignedCount : 0,
		...(typeof raw.enabled === "boolean" ? { enabled: raw.enabled } : {}),
		...(typeof raw.autoUnpack === "boolean" ? { autoUnpack: raw.autoUnpack } : {}),
		...(typeof raw.pollIntervalMinutes === "number" && Number.isFinite(raw.pollIntervalMinutes)
			? { pollIntervalMinutes: raw.pollIntervalMinutes }
			: {}),
		...(watchPaths ? { watchPaths } : {}),
		...(typeof raw.lastScanDurationMs === "number" ? { lastScanDurationMs: raw.lastScanDurationMs } : {}),
		...(typeof raw.totalDiscoveredFolders === "number" ? { totalDiscoveredFolders: raw.totalDiscoveredFolders } : {}),
	};
}

export async function fetchDicomDaemonStatusApi(
	options?: ImagingRequestOptions,
): Promise<DicomDaemonStatusResponse | null> {
	const res = await fetch("/api/imaging/daemon/status", {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось получить статус службы импорта КТ");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || obj.success === false) {
		const msg = readOptionalStringProp(obj, "message") ?? "Не удалось получить статус службы КТ";
		throw new HttpResponseError(msg, res.status);
	}
	return parseDicomDaemonStatus(obj.status);
}

export interface DicomDaemonPendingResponse {
	readonly pendingStudies: PendingStudyItem[];
	readonly count: number;
}

export async function fetchDicomDaemonPendingApi(
	options?: ImagingRequestOptions,
): Promise<DicomDaemonPendingResponse> {
	const res = await fetch("/api/imaging/daemon/pending", {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось получить очередь КТ-снимков");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || obj.success === false) {
		const msg = readOptionalStringProp(obj, "message") ?? "Не удалось загрузить очередь КТ";
		throw new HttpResponseError(msg, res.status);
	}
	const pendingStudies: PendingStudyItem[] = Array.isArray(obj.pendingStudies)
		? obj.pendingStudies.filter(isPlainRecord).map((s) => ({
				id: readOptionalStringProp(s, "id") ?? "",
				title: readOptionalStringProp(s, "title") ?? "Исследование КТ",
				patientId: readOptionalStringProp(s, "patientId") ?? null,
				patientFullName: readOptionalStringProp(s, "patientFullName") ?? null,
				kind: readOptionalStringProp(s, "kind") ?? "cbct",
				modality: readOptionalStringProp(s, "modality") ?? null,
				capturedAt: readOptionalStringProp(s, "capturedAt") ?? null,
				storagePath: readOptionalStringProp(s, "storagePath") ?? null,
				sliceCount: typeof s.sliceCount === "number" ? s.sliceCount : null,
				dimensions: readOptionalStringProp(s, "dimensions") ?? null,
				voxelSpacing: readOptionalStringProp(s, "voxelSpacing") ?? null,
				fileSizeBytes: parseSafeNonNegativeBigIntBytes(s.fileSizeBytes),
				bindingStatus: readOptionalStringProp(s, "bindingStatus") ?? "unassigned",
				bindingConfidence: typeof s.bindingConfidence === "number" ? s.bindingConfidence : 0,
				dicomPatientName: readOptionalStringProp(s, "dicomPatientName") ?? null,
				dicomPatientId: readOptionalStringProp(s, "dicomPatientId") ?? null,
				dicomBirthDate: readOptionalStringProp(s, "dicomBirthDate") ?? null,
				aiSummary: readOptionalStringProp(s, "aiSummary") ?? null,
			}))
		: [];
	const count = typeof obj.count === "number" ? obj.count : pendingStudies.length;
	return { pendingStudies, count };
}

export async function startDicomDaemonApi(
	options?: ImagingRequestOptions,
): Promise<DicomDaemonActionResponse> {
	const res = await fetch("/api/imaging/daemon/start", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось запустить автопоиск снимков КТ");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || obj.success === false) {
		const msg = readOptionalStringProp(obj, "message") ?? "Не удалось запустить автопоиск снимков КТ";
		throw new HttpResponseError(msg, res.status);
	}
	return {
		success: true,
		message: readOptionalStringProp(obj, "message"),
		status: parseDicomDaemonStatus(obj.status),
	};
}

export async function stopDicomDaemonApi(
	options?: ImagingRequestOptions,
): Promise<DicomDaemonActionResponse> {
	const res = await fetch("/api/imaging/daemon/stop", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось остановить автопоиск снимков КТ");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || obj.success === false) {
		const msg = readOptionalStringProp(obj, "message") ?? "Не удалось остановить автопоиск снимков КТ";
		throw new HttpResponseError(msg, res.status);
	}
	return {
		success: true,
		message: readOptionalStringProp(obj, "message"),
		status: parseDicomDaemonStatus(obj.status),
	};
}

export async function updateDicomDaemonConfigApi(
	config: DicomDaemonConfigInput,
	options?: ImagingRequestOptions,
): Promise<DicomDaemonActionResponse> {
	const bodyPayload: Record<string, unknown> = {};
	if (config.watchPaths !== undefined) bodyPayload.watchPaths = [...config.watchPaths];
	if (config.pollIntervalMinutes !== undefined) bodyPayload.pollIntervalMinutes = config.pollIntervalMinutes;
	if (config.autoUnpack !== undefined) bodyPayload.autoUnpack = config.autoUnpack;
	if (config.enabled !== undefined) bodyPayload.enabled = config.enabled;

	const res = await fetch("/api/imaging/daemon/config", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(bodyPayload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось сохранить настройки автопоиска КТ");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || obj.success === false) {
		const msg = readOptionalStringProp(obj, "message") ?? "Не удалось сохранить настройки автопоиска КТ";
		throw new HttpResponseError(msg, res.status);
	}
	return {
		success: true,
		message: readOptionalStringProp(obj, "message"),
		status: parseDicomDaemonStatus(obj.status),
	};
}

export async function triggerDicomDaemonScanNowApi(
	options?: ImagingRequestOptions,
): Promise<{ readonly success: boolean; readonly message?: string | undefined }> {
	const res = await fetch("/api/imaging/daemon/scan-now", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось запустить сканирование КТ");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || typeof obj.success !== "boolean") {
		throw new HttpResponseError("Сервер вернул некорректный ответ при запуске сканирования КТ", res.status);
	}
	return {
		success: obj.success === true,
		message: readOptionalStringProp(obj, "message"),
	};
}

export async function bindDicomDaemonPatientApi(
	studyId: string,
	patientId: string,
	options?: ImagingRequestOptions,
): Promise<{ readonly success: boolean; readonly message?: string | undefined }> {
	const res = await fetch("/api/imaging/daemon/bind-patient", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ studyId, patientId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось привязать КТ к пациенту");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || typeof obj.success !== "boolean") {
		throw new HttpResponseError("Сервер вернул некорректный ответ при привязке КТ к пациенту", res.status);
	}
	return {
		success: obj.success === true,
		message: readOptionalStringProp(obj, "message"),
	};
}

export async function dismissDicomDaemonStudyApi(
	studyId: string,
	options?: ImagingRequestOptions,
): Promise<{ readonly success: boolean; readonly message?: string | undefined }> {
	const res = await fetch("/api/imaging/daemon/dismiss", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ studyId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось скрыть снимок из очереди");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || typeof obj.success !== "boolean") {
		throw new HttpResponseError("Сервер вернул некорректный ответ при скрытии снимка из очереди", res.status);
	}
	return {
		success: obj.success === true,
		message: readOptionalStringProp(obj, "message"),
	};
}

// ============================================================================
// 3. IMAGING STUDIES UPLOAD, CHUNKED TRANSFER & CREATION
// ============================================================================

export function buildImagingStudyFileUrl(studyId: string): string {
	return `/api/imaging/studies/${encodeURIComponent(studyId)}/file`;
}

export interface AnonymizedStudyDicomDownloadResult {
	readonly blob: Blob;
	readonly filename: string;
	readonly strippedTagsCount: number;
	readonly hasBurnedInAnnotation: boolean;
}

function parseContentDispositionFilename(
	headerValue: string | null,
	fallback: string,
): string {
	if (!headerValue) return fallback;
	const utf8Match = /filename\*=UTF-8''([^;\r\n]+)/i.exec(headerValue);
	if (utf8Match?.[1]) {
		try {
			return decodeURIComponent(utf8Match[1].trim());
		} catch (err: unknown) {
			clientLogger.debug("[imagingApi] Failed to decode UTF-8 Content-Disposition filename", err);
		}
	}
	const plainMatch = /filename="([^"\r\n]+)"|filename=([^;\r\n]+)/i.exec(headerValue);
	const candidate = (plainMatch?.[1] ?? plainMatch?.[2] ?? "").trim();
	return candidate.length > 0 ? candidate : fallback;
}

/**
 * Скачивает обезличенную по 152-ФЗ копию DICOM-исследования через серверный SSOT `dicomAnonymizer`.
 * Возвращает `hasBurnedInAnnotation = true`, если в теге `(0028,0301)` указано `"YES"`.
 */
export async function fetchAnonymizedStudyDicomApi(
	studyId: string,
	options?: ImagingRequestOptions,
): Promise<AnonymizedStudyDicomDownloadResult> {
	const trimmedId = studyId.trim();
	if (!isValidUuid(trimmedId)) {
		throw new Error("Обезличенная копия DICOM доступна для снимка, сохранённого на сервере.");
	}
	const url = `${buildImagingStudyFileUrl(trimmedId)}?download=true&anonymize=true`;
	const res = await fetch(url, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(
			res,
			"Не удалось подготовить обезличенную копию снимка",
		);
		throw new HttpResponseError(message, res.status);
	}
	const blob = await res.blob();
	const tagsRaw = Number.parseInt(res.headers.get("X-Dente-Anonymized-Tags-Count") ?? "", 10);
	const strippedTagsCount = Number.isFinite(tagsRaw) && tagsRaw >= 0 ? tagsRaw : 0;
	const hasBurnedInAnnotation =
		(res.headers.get("X-Dente-Burned-In-Annotation") ?? "").trim().toUpperCase() === "YES";
	const fallbackName = `anonymized_cbct_${trimmedId.slice(0, 8)}.dcm`;
	const filename = parseContentDispositionFilename(
		res.headers.get("Content-Disposition"),
		fallbackName,
	);
	return { blob, filename, strippedTagsCount, hasBurnedInAnnotation };
}

export async function createImagingStudyApi(
	payload: Record<string, unknown>,
	options?: ImagingRequestOptions,
): Promise<{ readonly id?: string | undefined; readonly fileUrl?: string | undefined; readonly study?: ImagingStudy | undefined }> {
	const res = await fetch("/api/imaging/studies", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось сохранить снимок в карту");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const studyCandidate = obj && isPlainRecord(obj.study) ? obj.study : obj;
	return {
		id: readOptionalStringProp(obj, "id") ?? readOptionalStringProp(studyCandidate, "id"),
		fileUrl: readOptionalStringProp(obj, "fileUrl") ?? readOptionalStringProp(studyCandidate, "fileUrl"),
		study: parseImagingStudyRecord(studyCandidate),
	};
}

export async function uploadImagingFileMultipartApi(
	formData: FormData,
	options?: ImagingRequestOptions,
): Promise<ImagingStudy | undefined> {
	const res = await fetch("/api/imaging/upload", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey, {
			contentType: null,
		}),
		body: formData,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить снимок");
	const unwrapped = unwrapApiEnvelope(raw);
	const studyCandidate = isPlainRecord(unwrapped)
		? (unwrapped.study ?? unwrapped)
		: isPlainRecord(raw)
			? raw.study
			: undefined;
	return parseImagingStudyRecord(studyCandidate);
}

export async function initImagingChunkUploadApi(
	payload: Record<string, unknown>,
	options?: ImagingRequestOptions,
): Promise<{ readonly uploadId: string; readonly uploadedChunks: number[] }> {
	const res = await fetch("/api/imaging/chunks/init", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Ошибка инициализации чанковой загрузки");
	const unwrapped = unwrapApiEnvelope(raw);
	const data = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const uploadId = data ? readOptionalStringProp(data, "uploadId") : undefined;
	if (!uploadId) {
		throw new HttpResponseError("Сервер не вернул идентификатор чанковой загрузки", res.status);
	}
	const uploadedChunks = Array.isArray(data?.uploadedChunks)
		? data.uploadedChunks.filter((idx): idx is number => typeof idx === "number")
		: [];
	return { uploadId, uploadedChunks };
}

export async function fetchImagingChunkUploadStatusApi(
	uploadId: string,
	options?: ImagingRequestOptions,
): Promise<{
	readonly uploadId: string;
	readonly totalChunks: number;
	readonly uploadedChunks: number[];
}> {
	const res = await fetch(`/api/imaging/chunks/${encodeURIComponent(uploadId)}`, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось получить статус загрузки снимка");
	const unwrapped = unwrapApiEnvelope(raw);
	const data = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!data) {
		throw new HttpResponseError("Некорректный ответ статуса загрузки снимка", res.status);
	}
	const resolvedUploadId = readOptionalStringProp(data, "uploadId") ?? uploadId;
	const totalChunks = typeof data.totalChunks === "number" ? data.totalChunks : 0;
	const uploadedChunks = Array.isArray(data.uploadedChunks)
		? data.uploadedChunks.filter((idx): idx is number => typeof idx === "number")
		: [];
	return {
		uploadId: resolvedUploadId,
		totalChunks,
		uploadedChunks,
	};
}

export interface AutoBindScanSummaryDto {
	readonly scanned: number;
	readonly autoBound: number;
	readonly pendingReview: number;
	readonly unassigned: number;
}

export async function triggerAutoBindScansApi(
	options?: ImagingRequestOptions,
): Promise<AutoBindScanSummaryDto> {
	const res = await fetch("/api/imaging/studies/auto-bind-scan", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось запустить автопривязку снимков");
	const unwrapped = unwrapApiEnvelope(raw);
	const data = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!data) {
		throw new HttpResponseError("Некорректный ответ автопривязки снимков", res.status);
	}
	return {
		scanned: typeof data.scanned === "number" ? data.scanned : 0,
		autoBound: typeof data.autoBound === "number" ? data.autoBound : 0,
		pendingReview: typeof data.pendingReview === "number" ? data.pendingReview : 0,
		unassigned: typeof data.unassigned === "number" ? data.unassigned : 0,
	};
}

export async function uploadImagingChunkPartApi(
	uploadId: string,
	chunkIndex: number,
	chunkSha: string,
	chunkBuffer: ArrayBuffer,
	options?: ImagingRequestOptions,
): Promise<void> {
	const res = await fetch(
		`/api/imaging/chunks/${encodeURIComponent(uploadId)}/part?index=${chunkIndex}&sha256=${chunkSha}`,
		{
			method: "PUT",
			headers: buildImagingMutationHeaders(
				{
					...stripForbiddenAdminSecret(options?.headers),
					"x-chunk-index": String(chunkIndex),
					"x-chunk-sha256": chunkSha,
				},
				options?.idempotencyKey,
				{ contentType: "application/octet-stream" },
			),
			body: chunkBuffer,
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка передачи фрагмента (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function completeImagingChunkUploadApi(
	uploadId: string,
	options?: ImagingRequestOptions,
): Promise<ImagingStudy | undefined> {
	const res = await fetch(`/api/imaging/chunks/${encodeURIComponent(uploadId)}/complete`, {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Ошибка финализации загрузки снимка");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	return parseImagingStudyRecord(obj?.study);
}

export async function uploadPatientCameraAttachmentApi(
	patientId: string,
	formData: FormData,
	options?: ImagingRequestOptions,
): Promise<string | undefined> {
	const res = await fetch(`/api/files/patients/${encodeURIComponent(patientId)}/attachments`, {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey, {
			contentType: null,
		}),
		body: formData,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить вложение снимка");
	const unwrapped = unwrapApiEnvelope(raw);
	const payload = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	return (
		(payload ? readOptionalStringProp(payload.attachment, "storagePath") : undefined) ??
		(payload ? readOptionalStringProp(payload.file, "url") : undefined)
	);
}

// ============================================================================
// 4. MEASUREMENTS, VIEWER SESSION & AI ANALYSIS
// ============================================================================

export async function fetchStudyMeasurementsApi(
	studyId: string,
	options?: ImagingRequestOptions,
): Promise<ViewerRulerMeasurement[]> {
	const res = await fetch(`/api/imaging/studies/${encodeURIComponent(studyId)}/measurements`, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить измерения снимка");
	const unwrapped = unwrapApiEnvelope(raw);
	const list = Array.isArray(unwrapped) ? unwrapped : Array.isArray(raw) ? raw : [];
	const results: ViewerRulerMeasurement[] = [];
	for (let index = 0; index < list.length; index++) {
		const item = list[index];
		if (!isPlainRecord(item)) continue;
		const id = readOptionalStringProp(item, "id") ?? generateUuidV7();
		const coords = isPlainRecord(item.coordinates) ? item.coordinates : {};
		const startNested = isPlainRecord(coords.start) ? coords.start : undefined;
		const endNested = isPlainRecord(coords.end) ? coords.end : undefined;
		const measures = isPlainRecord(item.measurements) ? item.measurements : {};
		const lengthMm =
			readNumberProp(measures, "lengthMm") ??
			readNumberProp(measures, "distanceMm") ??
			readNumberProp(measures, "value") ??
			0;
		const distanceMm =
			readNumberProp(measures, "distanceMm") ??
			readNumberProp(measures, "lengthMm") ??
			readNumberProp(measures, "value") ??
			0;
		const notes = readOptionalStringProp(item, "notes");
		const toothCode = readOptionalStringProp(item, "toothCode");
		results.push({
			id,
			startX: readNumberProp(coords, "startX") ?? readNumberProp(startNested, "x") ?? 0,
			startY: readNumberProp(coords, "startY") ?? readNumberProp(startNested, "y") ?? 0,
			endX: readNumberProp(coords, "endX") ?? readNumberProp(endNested, "x") ?? 0,
			endY: readNumberProp(coords, "endY") ?? readNumberProp(endNested, "y") ?? 0,
			lengthMm,
			distanceMm,
			label: notes || (toothCode ? `Зуб ${toothCode}` : undefined),
		});
	}
	return results;
}

export async function fetchStudyViewerSessionRawApi(
	studyId: string,
	options?: ImagingRequestOptions,
	errorFallback = "Не удалось загрузить состояние просмотрщика",
): Promise<unknown> {
	const res = await fetch(`/api/imaging/studies/${encodeURIComponent(studyId)}/viewer-session`, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, errorFallback);
}

export async function fetchStudyViewerSessionApi(
	studyId: string,
	options?: ImagingRequestOptions,
): Promise<Record<string, unknown> | undefined> {
	const raw = await fetchStudyViewerSessionRawApi(
		studyId,
		options,
		"Не удалось загрузить состояние просмотрщика",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (obj && isPlainRecord(obj.session) && isPlainRecord(obj.session.state)) {
		return obj.session.state;
	}
	return undefined;
}

export async function fetchStudyViewerSessionFullApi(
	studyId: string,
	options?: ImagingRequestOptions,
): Promise<ImagingViewerSession | undefined> {
	const raw = await fetchStudyViewerSessionRawApi(
		studyId,
		options,
		"Не удалось загрузить сеанс просмотра и замеры",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const candidate = isPlainRecord(unwrapped) ? unwrapped : raw;
	const parsed = imagingViewerSessionResponseSchema.safeParse(candidate);
	if (parsed.success) {
		return parsed.data.session;
	}
	clientLogger.warn("[imagingApi] Ответ viewer-session не прошёл проверку схемы", {
		issues: parsed.error.issues.slice(0, 3),
	});
	return undefined;
}

export async function saveStudyViewerSessionRawApi(
	studyId: string,
	payload: Record<string, unknown>,
	options?: ImagingRequestOptions,
): Promise<{ readonly raw: unknown; readonly status: number }> {
	const res = await fetch(`/api/imaging/studies/${encodeURIComponent(studyId)}/viewer-session`, {
		method: "PUT",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось сохранить замеры и сеанс просмотра");
	return { raw, status: res.status };
}

export async function saveStudyViewerSessionApi(
	studyId: string,
	payload: SaveImagingViewerSessionRequestInput,
	options?: ImagingRequestOptions,
): Promise<ImagingViewerSession> {
	const { raw, status } = await saveStudyViewerSessionRawApi(
		studyId,
		{ ...payload },
		options,
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const candidate = isPlainRecord(unwrapped) ? unwrapped : raw;
	const parsed = imagingViewerSessionResponseSchema.safeParse(candidate);
	if (!parsed.success) {
		throw new HttpResponseError(
			"Ответ сервера при сохранении замеров не удалось прочитать",
			status,
		);
	}
	return parsed.data.session;
}

export async function saveStudyMeasurementsApi(
	studyId: string,
	toothCode: string | null | undefined,
	rulerMeasurements: ViewerRulerMeasurement[],
	options?: ImagingRequestOptions,
): Promise<void> {
	const payload = {
		measurements: rulerMeasurements.map((m) => ({
			id: m.id,
			toothCode: toothCode ?? null,
			annotationType: "distance",
			coordinates: { startX: m.startX, startY: m.startY, endX: m.endX, endY: m.endY },
			measurements: { lengthMm: m.lengthMm, distanceMm: m.distanceMm ?? m.lengthMm },
			notes: m.label ?? null,
		})),
	};
	const res = await fetch(`/api/imaging/studies/${encodeURIComponent(studyId)}/measurements`, {
		method: "PUT",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сохранить измерения снимка");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function analyzeImagingStudyApi(
	studyId: string,
	options?: ImagingRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(`/api/imaging/studies/${encodeURIComponent(studyId)}/analyze`, {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Разбор снимка не выполнен");
	const unwrapped = unwrapApiEnvelope(raw);
	const payloadObj = isPlainRecord(unwrapped)
		? unwrapped
		: isPlainRecord(raw)
			? raw
			: null;
	const analysisResult = payloadObj && isPlainRecord(payloadObj.analysisResult)
		? payloadObj.analysisResult
		: null;
	if (!analysisResult) {
		throw new HttpResponseError("Ответ сервера не удалось прочитать", res.status);
	}
	return analysisResult;
}

export async function analyzeImagingAiPayloadApi(
	payload: Record<string, unknown>,
	options?: ImagingRequestOptions,
): Promise<unknown> {
	const res = await fetch("/api/imaging/ai-analysis", {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Сервис анализа снимков недоступен");
}

export async function analyzeDicomImagePayloadApi(
	imageBase64: string,
	options?: ImagingRequestOptions,
): Promise<{ readonly report: string; readonly toothStates: Record<string, string> }> {
	const raw = await analyzeImagingAiPayloadApi({ imageBase64 }, options);
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const report = readOptionalStringProp(obj, "report") ?? "";
	const rawStates = obj && isPlainRecord(obj.toothStates) ? obj.toothStates : {};
	const toothStates: Record<string, string> = {};
	for (const [key, val] of Object.entries(rawStates)) {
		if (typeof val === "string") {
			toothStates[key] = val;
		}
	}
	return { report, toothStates };
}

export async function saveToothStatesBatchApi(
	patientId: string,
	toothNumbers: readonly number[],
	state: string,
	options?: ImagingRequestOptions,
): Promise<void> {
	await saveToothStatesBatchCanonicalApi(
		patientId,
		{ toothNumbers, state },
		{
			headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
}

export async function fetchActiveTelegramChatLinksCountApi(
	patientId: string,
	options?: ImagingRequestOptions,
): Promise<number> {
	const params = new URLSearchParams({
		subjectType: "patient",
		subjectId: patientId,
	});
	const response = await fetchTelegramChatLinksApi(
		params,
		stripForbiddenAdminSecret(buildImagingReadHeaders(options?.headers)),
		...(options?.signal ? [{ signal: options.signal }] : []),
	);
	return response.chatLinks.filter((item) => item.status === "active").length;
}

export async function savePeriodontogramBatchApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ImagingRequestOptions,
): Promise<void> {
	const res = await fetch(`/api/periodontogram/${encodeURIComponent(patientId)}`, {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Ошибка сохранения статуса пародонта");
		throw new HttpResponseError(msg, res.status);
	}
}

// ============================================================================
// 5. IMAGING STUDIES LIST & COLD MEDIA OFFLOAD / HYDRATION (H-65)
// ============================================================================

export type ColdMediaState =
	| "hot"
	| "pending_offload"
	| "archived"
	| "hydrating"
	| "hydrated"
	| "failed"
	| "quarantined";

export type ColdMediaQueueState =
	| "pending"
	| "in_progress"
	| "completed"
	| "failed"
	| "quarantined"
	| "cancelled";

export type ColdMediaOperation =
	| "cold_archive"
	| "hydrate_original"
	| "external_backfill";

const coldMediaStateSchema = z.enum([
	"hot",
	"pending_offload",
	"archived",
	"hydrating",
	"hydrated",
	"failed",
	"quarantined",
]);

const coldMediaQueueStateSchema = z.enum([
	"pending",
	"in_progress",
	"completed",
	"failed",
	"quarantined",
	"cancelled",
]);

const coldBackfillQueueItemSchema = z.object({
	jobId: z.string(),
	clinicId: z.string().nullable().optional().default(null),
	targetPatientId: z.string(),
	studyId: z.string().nullable().optional().default(null),
	operation: z.enum(["cold_archive", "hydrate_original", "external_backfill"]).nullable().optional().default(null),
	coldState: coldMediaStateSchema.nullable().optional().default(null),
	queueState: coldMediaQueueStateSchema,
	sha256: z.string().nullable().optional().default(null),
	attempts: z.number().int().nonnegative().optional().default(0),
	nextRetryAt: z.string(),
	lastError: z.string().nullable().optional().default(null),
	scoutSizeBytes: z.number().int().nonnegative().nullable().optional().default(null),
	originalSizeBytes: z.number().int().nonnegative().nullable().optional().default(null),
	createdAt: z.string(),
	updatedAt: z.string(),
});

export type ColdBackfillQueueItem = z.infer<typeof coldBackfillQueueItemSchema>;

const coldMediaStatusPageSchema = z.object({
	items: z.array(coldBackfillQueueItemSchema),
	nextCursor: z.string().nullable().optional().default(null),
});

export interface ColdMediaStatusPage {
	readonly items: ColdBackfillQueueItem[];
	readonly nextCursor: string | null;
}

const coldStudyStatusSchema = z.object({
	studyId: z.string(),
	organizationId: z.string(),
	patientId: z.string().nullable().optional().default(null),
	coldState: coldMediaStateSchema,
	queueState: coldMediaQueueStateSchema.nullable().optional().default(null),
	jobId: z.string().nullable().optional().default(null),
	sha256: z.string().nullable().optional().default(null),
	attempts: z.number().int().nonnegative().optional().default(0),
	nextRetryAt: z.string().nullable().optional().default(null),
	lastError: z.string().nullable().optional().default(null),
	localOriginalAvailable: z.boolean(),
	localOriginalPath: z.string().nullable().optional().default(null),
	scoutAvailable: z.boolean(),
	scoutRelativePath: z.string().nullable().optional().default(null),
	scoutSizeBytes: z.number().int().nonnegative().nullable().optional().default(null),
	originalSizeBytes: z.number().int().nonnegative().nullable().optional().default(null),
	archivedAt: z.string().nullable().optional().default(null),
	hydratedAt: z.string().nullable().optional().default(null),
});

export type ColdStudyStatusDto = z.infer<typeof coldStudyStatusSchema>;

const hydrateStudyResultSchema = z.object({
	action: z.enum(["hydrate", "regenerate_scout", "archive"]).optional(),
	studyId: z.string(),
	hydrated: z.boolean().optional(),
	alreadyLocal: z.boolean().optional(),
	storagePath: z.string().nullable().optional(),
	sha256: z.string().nullable().optional(),
	fileSizeBytes: z.number().optional(),
	scoutRelativePath: z.string().nullable().optional(),
	scoutSizeBytes: z.number().optional(),
	coldState: coldMediaStateSchema.optional(),
	queueState: coldMediaQueueStateSchema.optional(),
	localOriginalRemoved: z.boolean().optional(),
});

export type HydrateStudyResponseDto = z.infer<typeof hydrateStudyResultSchema>;

export interface FetchImagingStudiesParams {
	readonly patientId?: string | undefined;
	readonly modality?: string | undefined;
	readonly bindingStatus?: "auto_bound" | "manual_bound" | "pending_review" | "unassigned" | undefined;
	readonly search?: string | undefined;
	readonly limit?: number | undefined;
	readonly offset?: number | undefined;
	readonly cursor?: string | undefined;
}

export async function fetchImagingStudiesRawApi(
	params: FetchImagingStudiesParams = {},
	options?: ImagingRequestOptions,
): Promise<{ readonly raw: unknown; readonly status: number }> {
	const searchParams = new URLSearchParams();
	if (params.patientId) searchParams.set("patientId", params.patientId);
	if (params.modality) searchParams.set("modality", params.modality);
	if (params.bindingStatus) searchParams.set("bindingStatus", params.bindingStatus);
	if (params.search && params.search.trim().length > 0) searchParams.set("search", params.search.trim());
	if (params.limit !== undefined) searchParams.set("limit", String(params.limit));
	if (params.offset !== undefined) searchParams.set("offset", String(params.offset));
	if (params.cursor) searchParams.set("cursor", params.cursor);

	const qs = searchParams.toString();
	const suffix = qs ? `?${qs}` : "";
	const res = await fetch(`/api/imaging/studies${suffix}`, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить список снимков");
	return { raw, status: res.status };
}

export async function fetchImagingStudiesApi(
	params: FetchImagingStudiesParams = {},
	options?: ImagingRequestOptions,
): Promise<SharedImagingStudy[]> {
	const { raw, status } = await fetchImagingStudiesRawApi(params, options);
	const unwrapped = unwrapApiEnvelope(raw);
	const rawList = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.items)
			? unwrapped.items
			: Array.isArray(raw)
				? raw
				: null;
	if (!rawList) {
		throw new HttpResponseError("Некорректный формат списка снимков", status);
	}
	const relaxedStudySchema = imagingStudySchema.passthrough();
	const studies: SharedImagingStudy[] = [];
	for (const item of rawList) {
		const parsed = relaxedStudySchema.safeParse(item);
		if (parsed.success) {
			studies.push(parsed.data);
		}
	}
	return studies;
}

export interface FetchColdMediaStatusParams {
	readonly state?: ColdMediaQueueState | undefined;
	readonly limit?: number | undefined;
	readonly cursor?: string | undefined;
}

export async function fetchColdMediaStatusApi(
	params: FetchColdMediaStatusParams = {},
	options?: ImagingRequestOptions,
): Promise<ColdMediaStatusPage> {
	const searchParams = new URLSearchParams();
	if (params.state) searchParams.set("state", params.state);
	searchParams.set("limit", String(params.limit ?? 50));
	if (params.cursor) searchParams.set("cursor", params.cursor);

	const res = await fetch(`/api/imaging/cold-media/status?${searchParams.toString()}`, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось получить статус архива снимков");
	const unwrapped = unwrapApiEnvelope(raw);
	const candidate = isPlainRecord(unwrapped) ? unwrapped : raw;
	const parsed = coldMediaStatusPageSchema.safeParse(candidate);
	if (!parsed.success) {
		throw new HttpResponseError("Некорректный ответ статуса архива снимков", res.status);
	}
	return {
		items: parsed.data.items,
		nextCursor: parsed.data.nextCursor ?? null,
	};
}

export async function fetchStudyColdStatusApi(
	studyId: string,
	options?: ImagingRequestOptions,
): Promise<ColdStudyStatusDto> {
	const res = await fetch(`/api/imaging/studies/${encodeURIComponent(studyId)}/cold-status`, {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось получить статус файла снимка");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const statusCandidate = obj && "status" in obj ? obj.status : obj;
	const parsed = coldStudyStatusSchema.safeParse(statusCandidate);
	if (!parsed.success) {
		throw new HttpResponseError("Некорректный ответ статуса файла снимка", res.status);
	}
	return parsed.data;
}

export interface HydrateStudyMediaPayload {
	readonly action?: "hydrate" | "regenerate_scout" | "archive" | undefined;
	readonly archiveAfterDays?: number | undefined;
	readonly removeLocalOriginal?: boolean | undefined;
}

export async function hydrateStudyMediaApi(
	studyId: string,
	payload: HydrateStudyMediaPayload = { action: "hydrate" },
	options?: ImagingRequestOptions,
): Promise<HydrateStudyResponseDto> {
	const res = await fetch(`/api/imaging/studies/${encodeURIComponent(studyId)}/hydrate`, {
		method: "POST",
		headers: buildImagingMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			action: payload.action ?? "hydrate",
			...(payload.archiveAfterDays !== undefined ? { archiveAfterDays: payload.archiveAfterDays } : {}),
			...(payload.removeLocalOriginal !== undefined ? { removeLocalOriginal: payload.removeLocalOriginal } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось выполнить операцию с архивом снимка");
	const unwrapped = unwrapApiEnvelope(raw);
	const candidate = isPlainRecord(unwrapped) ? unwrapped : raw;
	const parsed = hydrateStudyResultSchema.safeParse(candidate);
	if (!parsed.success) {
		throw new HttpResponseError("Некорректный ответ операции с архивом снимка", res.status);
	}
	return parsed.data;
}

const aiRecognitionJobsListSchema = z.array(z.record(z.string(), z.unknown()));

export async function fetchAiRecognitionJobsApi(
	options?: ImagingRequestOptions,
): Promise<Record<string, unknown>[]> {
	const res = await fetch("/api/ai/recognition-jobs", {
		method: "GET",
		headers: buildImagingReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить задачи анализа снимков");
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = aiRecognitionJobsListSchema.safeParse(unwrapped);
	if (parsed.success) return parsed.data;
	if (unwrapped !== raw) {
		const rawParsed = aiRecognitionJobsListSchema.safeParse(raw);
		if (rawParsed.success) return rawParsed.data;
	}
	throw new HttpResponseError("Некорректный формат списка задач анализа снимков", res.status);
}

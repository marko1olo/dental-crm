/**
 * cbctTools3DActions.ts — Чистые адаптеры запуска 3D-движков КЛКТ для CbctTools3DMenu.
 *
 * Без дублирования математики: 100% вызовов идут в готовые модули `mpr/*`.
 * Без ПДн в экспортируемых STL/NIfTI заголовках и именах файлов.
 * Без тихих catch, слепых кастов и новых setTimeout для ObjectURL (переиспользуется triggerBinaryDownload).
 */

import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import { triggerBinaryDownload } from "../radiologyDicomExporter";
import { clientLogger } from "../../../services/logging/clientLogger";
import { encodeMeshToBinaryStl, extractBoneSurfaceMesh } from "./cbctBoneMeshStl";
import { Nifti1IoError, classifyNiftiFileName, parseNifti1Volume, serializeVolumeToNifti1 } from "./cbctNiftiIo";
import {
	checkSegmentedToothQuality,
	classifySegmentedStructureKind,
	segmentToothAndAxis,
	type SegmentedStructureKind,
	type ToothArchKey,
} from "./cbctToothAxisSegmentation";
import {
	segmentFullArchTeethEnsemble,
	type FullArchProgressEvent,
	type FullArchToothSegmentationResult,
	type FullArchToothSegmentationSuccess,
} from "./toothArch/archToothSdfEnsemble";
import { deriveAdaptiveMetalBaselineLevels } from "./toothArch/archPanoramicStrip";
import type { DentalArchCurve } from "../archSpline/cbctArchSplineTypes";
import { TMJ_BILATERAL_FOV_THRESHOLD_MM, analyzeTmjCondyle } from "./cbctTmjCondyleMath";
import { alignCbctHeadMidline } from "./cbctHeadMidlineAlign";
import { alignScanMeshToCt, parseScanMeshBuffer } from "./cbctScanMeshLoader";
import {
	computeRigidRegistrationIcp,
	evaluateCompareOverlap,
	evaluateVolumeCompareChecks,
	refineVolumeRegistrationNccHuber,
	sampleBoneSurfacePoints,
} from "./cbctVolumeCompare";
import { computeAdaptiveTissueLevels, computeAutoCameraWindowLevel } from "./cbctHistogramLevels";
import {
	DEFAULT_MANDIBLE_MAX_VOXELS,
	MANDIBLE_MASK_FORMAT,
	encodeBinaryMaskToBase64,
	separateMandibleDraftMask,
	type EncodedBinaryMaskPayload,
} from "./cbctMandibleMaskCodec";
import { segmentMandible3D } from "./mandible/cbctMandibleSegmentation";
import { sanitizePayload, sanitizeString } from "@dental/shared/logging";
import { scrubFrictionText } from "../../../services/telemetry/zeroPhiFrictionTracker";
import {
	buildVolumeGeometryFingerprint,
	createDiagnosticJournalRing,
	isSidecarGeometryCompatible,
	transformIjkToWorldMm,
	type CbctGeometryFingerprint,
	type DiagnosticJournalEntry,
	type Matrix4x4Tuple,
	type Vec3,
} from "./session/cbctSessionSidecar";

export const MAX_CROSSHAIR_SNAPSHOT_ENTRIES = 16;
export const SYSTEM_SLEEP_MONOTONIC_GAP_MS = 5_000;
export const MAX_PERF_SAMPLES_PER_METRIC = 120;

const UUID_PATTERN_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ISO_OR_RU_DATE_RE =
	/(?<!\d)(?:\d{4}[.\-/](?:0[1-9]|1[0-2])[.\-/](?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])[.\-/](?:0[1-9]|1[0-2])[.\-/](?:19|20)\d{2}|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?!\d)/g;
const WIN_USER_SEGMENT_RE =
	/([A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/))([^\s\\/"'<>:;*?|,\]]+)/gi;
const POSIX_USER_SEGMENT_RE =
	/(\/(?:Users|home)(?:\/))([^\s/"'<>:;*?|,\]]+)/gi;
const LABELED_PATIENT_ID_RE =
	/\b(patient[_\-]?id|study[_\-]?id|client[_\-]?id)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;'"}\]]+)/gi;

/**
 * Обезличивает свободный текст (комментарий врача, стектрейс, строки журнала):
 * вырезает ФИО, телефоны, почту, даты рождения, patientId/UUID, токены и пути C:\Users\<name>\ / /home/<name>/.
 */
export function scrubCbctProblemReportText(input: string, maxLen = 1500): string {
	const raw = String(input ?? "");
	const userScrubbed = raw
		.replace(WIN_USER_SEGMENT_RE, "$1[пользователь]")
		.replace(POSIX_USER_SEGMENT_RE, "$1[пользователь]")
		.replace(LABELED_PATIENT_ID_RE, "$1=[скрыто]")
		.replace(UUID_PATTERN_RE, "[ид_скрыт]")
		.replace(ISO_OR_RU_DATE_RE, "[дата_скрыта]");
	const frictionScrubbed = scrubFrictionText(userScrubbed, maxLen);
	const sharedScrubbed = sanitizeString(frictionScrubbed);
	return sharedScrubbed.length > maxLen
		? `${sharedScrubbed.slice(0, maxLen - 1)}…`
		: sharedScrubbed;
}

export interface CbctPerformanceSnapshot {
	readonly dicomLoadMs: number | null;
	readonly archDetectMs: number | null;
	readonly panoRenderMs: number | null;
	readonly sliceScrollFrameMs: number | null;
	readonly volume3dOrbitFps: number | null;
	readonly peakHeapMb: number | null;
	readonly activeSeriesCount: number;
	readonly skippedSleepIntervals: number;
	readonly sampleCounts: {
		readonly sliceScrollFrames: number;
		readonly volume3dOrbitFrames: number;
	};
}

type MutableCbctPerfState = {
	dicomLoadMs: number | null;
	archDetectMs: number | null;
	panoRenderMs: number | null;
	sliceScrollSamples: number[];
	orbitFrameMsSamples: number[];
	peakHeapMb: number | null;
	activeSeriesCount: number;
	skippedSleepIntervals: number;
};

function createEmptyPerfState(): MutableCbctPerfState {
	return {
		dicomLoadMs: null,
		archDetectMs: null,
		panoRenderMs: null,
		sliceScrollSamples: [],
		orbitFrameMsSamples: [],
		peakHeapMb: null,
		activeSeriesCount: 0,
		skippedSleepIntervals: 0,
	};
}

const cbctPerfState: MutableCbctPerfState = createEmptyPerfState();

function roundTiming(value: number | null): number | null {
	if (value === null || !Number.isFinite(value) || value < 0) return null;
	return Number(value.toFixed(1));
}

function readBrowserHeapMb(): number | null {
	if (typeof performance === "undefined") return null;
	const mem = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory;
	const used = mem?.usedJSHeapSize;
	if (typeof used !== "number" || !Number.isFinite(used) || used <= 0) return null;
	return Number((used / (1024 * 1024)).toFixed(1));
}

function samplePeakHeapMb(): void {
	const current = readBrowserHeapMb();
	if (current !== null && (cbctPerfState.peakHeapMb === null || current > cbctPerfState.peakHeapMb)) {
		cbctPerfState.peakHeapMb = current;
	}
}

function medianOf(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length % 2 === 1) {
		return sorted[mid] ?? null;
	}
	const lo = sorted[mid - 1] ?? 0;
	const hi = sorted[mid] ?? lo;
	return (lo + hi) * 0.5;
}

function pushCappedSample(target: number[], valueMs: number): void {
	if (target.length >= MAX_PERF_SAMPLES_PER_METRIC) {
		target.shift();
	}
	target.push(valueMs);
}

/**
 * Регистрирует технический замер производительности (игнорирует паузы сна ПК Δmonotonic > 5 с).
 */
export function recordCbctPerfTiming(
	metric: "dicomLoadMs" | "archDetectMs" | "panoRenderMs" | "sliceScrollFrameMs" | "volume3dOrbitFrameMs",
	durationMs: number,
	options?: { readonly heapUsedMb?: number | undefined; readonly activeSeriesCount?: number | undefined },
): boolean {
	if (!Number.isFinite(durationMs) || durationMs < 0) return false;
	if (durationMs > SYSTEM_SLEEP_MONOTONIC_GAP_MS) {
		cbctPerfState.skippedSleepIntervals += 1;
		return false;
	}
	if (metric === "dicomLoadMs") cbctPerfState.dicomLoadMs = roundTiming(durationMs);
	else if (metric === "archDetectMs") cbctPerfState.archDetectMs = roundTiming(durationMs);
	else if (metric === "panoRenderMs") cbctPerfState.panoRenderMs = roundTiming(durationMs);
	else if (metric === "sliceScrollFrameMs") pushCappedSample(cbctPerfState.sliceScrollSamples, durationMs);
	else if (metric === "volume3dOrbitFrameMs") pushCappedSample(cbctPerfState.orbitFrameMsSamples, durationMs);

	if (typeof options?.heapUsedMb === "number" && Number.isFinite(options.heapUsedMb) && options.heapUsedMb > 0) {
		const rounded = Number(options.heapUsedMb.toFixed(1));
		if (cbctPerfState.peakHeapMb === null || rounded > cbctPerfState.peakHeapMb) {
			cbctPerfState.peakHeapMb = rounded;
		}
	} else {
		samplePeakHeapMb();
	}
	if (
		typeof options?.activeSeriesCount === "number" &&
		Number.isFinite(options.activeSeriesCount) &&
		options.activeSeriesCount >= 0
	) {
		cbctPerfState.activeSeriesCount = Math.floor(options.activeSeriesCount);
	}
	return true;
}

export function setCbctActiveSeriesCount(count: number): void {
	if (!Number.isFinite(count) || count < 0) return;
	cbctPerfState.activeSeriesCount = Math.floor(count);
	samplePeakHeapMb();
}

export function getCbctPerformanceSnapshot(): CbctPerformanceSnapshot {
	samplePeakHeapMb();
	const medianSliceMs = medianOf(cbctPerfState.sliceScrollSamples);
	const medianOrbitMs = medianOf(cbctPerfState.orbitFrameMsSamples);
	const volume3dOrbitFps =
		medianOrbitMs !== null && medianOrbitMs > 0
			? Number(Math.min(240, 1000 / medianOrbitMs).toFixed(1))
			: null;
	return {
		dicomLoadMs: cbctPerfState.dicomLoadMs,
		archDetectMs: cbctPerfState.archDetectMs,
		panoRenderMs: cbctPerfState.panoRenderMs,
		sliceScrollFrameMs: roundTiming(medianSliceMs),
		volume3dOrbitFps,
		peakHeapMb: cbctPerfState.peakHeapMb,
		activeSeriesCount: cbctPerfState.activeSeriesCount,
		skippedSleepIntervals: cbctPerfState.skippedSleepIntervals,
		sampleCounts: {
			sliceScrollFrames: cbctPerfState.sliceScrollSamples.length,
			volume3dOrbitFrames: cbctPerfState.orbitFrameMsSamples.length,
		},
	};
}

export function resetCbctPerformanceMetrics(): void {
	const fresh = createEmptyPerfState();
	cbctPerfState.dicomLoadMs = fresh.dicomLoadMs;
	cbctPerfState.archDetectMs = fresh.archDetectMs;
	cbctPerfState.panoRenderMs = fresh.panoRenderMs;
	cbctPerfState.sliceScrollSamples = fresh.sliceScrollSamples;
	cbctPerfState.orbitFrameMsSamples = fresh.orbitFrameMsSamples;
	cbctPerfState.peakHeapMb = fresh.peakHeapMb;
	cbctPerfState.activeSeriesCount = fresh.activeSeriesCount;
	cbctPerfState.skippedSleepIntervals = fresh.skippedSleepIntervals;
}

export interface CbctProblemReportBundle {
	readonly format: "dente-cbct-problem-report-v1";
	readonly generatedAtIso: string;
	readonly piiScrubbed: true;
	readonly includeCaptureFrame: boolean;
	readonly comment: string;
	readonly timings: CbctPerformanceSnapshot;
	readonly journalEntries: readonly DiagnosticJournalEntry[];
	readonly stackTrace: string | null;
	readonly extraMetadata: Record<string, unknown>;
}

/**
 * Формирует анонимный снимок диагностики для ручного копирования или скачивания (.json / .jsonl).
 * Не отправляет данные в сеть и жёстко вырезает ПДн из комментария, стектрейсов и журнала.
 */
export function buildAnonymizedCbctProblemReport(input?: {
	readonly comment?: string | undefined;
	readonly includeCaptureFrame?: boolean | undefined;
	readonly stackTrace?: string | null | undefined;
	readonly extraJournalEntries?: readonly DiagnosticJournalEntry[] | undefined;
	readonly extraMetadata?: Readonly<Record<string, unknown>> | undefined;
	readonly timingsOverride?: Partial<CbctPerformanceSnapshot> | undefined;
}): CbctProblemReportBundle {
	const baseTimings = getCbctPerformanceSnapshot();
	const timings: CbctPerformanceSnapshot = {
		...baseTimings,
		...(input?.timingsOverride ?? {}),
		sampleCounts: input?.timingsOverride?.sampleCounts ?? baseTimings.sampleCounts,
	};
	const combinedJournal = [
		...cbct3dDiagnosticJournal.snapshot(),
		...(input?.extraJournalEntries ?? []),
	]
		.slice(-200)
		.map((entry) => ({
			timestampIso: entry.timestampIso,
			kind: entry.kind,
			message: scrubCbctProblemReportText(entry.message, 400),
		}));

	const safeMeta: Record<string, unknown> = {};
	if (input?.extraMetadata) {
		const sanitized = sanitizePayload(input.extraMetadata);
		for (const [k, v] of Object.entries(sanitized)) {
			const safeKey = scrubCbctProblemReportText(k, 64);
			if (!safeKey) continue;
			safeMeta[safeKey] = typeof v === "string" ? scrubCbctProblemReportText(v, 240) : v;
		}
	}

	const rawStack = input?.stackTrace ? scrubCbctProblemReportText(input.stackTrace, 4000) : null;

	return {
		format: "dente-cbct-problem-report-v1",
		generatedAtIso: new Date().toISOString(),
		piiScrubbed: true,
		includeCaptureFrame: Boolean(input?.includeCaptureFrame),
		comment: scrubCbctProblemReportText(input?.comment ?? "", 1500),
		timings,
		journalEntries: combinedJournal,
		stackTrace: rawStack && rawStack.length > 0 ? rawStack : null,
		extraMetadata: safeMeta,
	};
}

export function serializeCbctProblemReportJsonl(report: CbctProblemReportBundle): string {
	const headerLine = JSON.stringify({
		type: "summary",
		format: report.format,
		generatedAtIso: report.generatedAtIso,
		piiScrubbed: report.piiScrubbed,
		includeCaptureFrame: report.includeCaptureFrame,
		comment: report.comment,
		timings: report.timings,
		...(report.stackTrace ? { stackTrace: report.stackTrace } : {}),
		...(Object.keys(report.extraMetadata).length > 0 ? { extraMetadata: report.extraMetadata } : {}),
	});
	const entryLines = report.journalEntries.map((entry) =>
		JSON.stringify({ type: "journal", ...entry }),
	);
	return `${[headerLine, ...entryLines].join("\n")}\n`;
}

const latestCrosshairByKey = new Map<string, Point3D>();
const cbct3dDiagnosticJournal = createDiagnosticJournalRing(200);

/** Возвращает обезличенный журнал последних 3D-операций (без ПДн пациентов). */
export function getCbct3DDiagnosticJournalSnapshot(): DiagnosticJournalEntry[] {
	return cbct3dDiagnosticJournal.snapshot().map((entry) => ({
		...entry,
		message: scrubCbctProblemReportText(entry.message, 400),
	}));
}

export function clearCbct3DDiagnosticJournal(): void {
	cbct3dDiagnosticJournal.clear();
}

export function recordCbct3DDiagnosticEntry(
	kind: DiagnosticJournalEntry["kind"],
	message: string,
): void {
	cbct3dDiagnosticJournal.push(kind, scrubCbctProblemReportText(message, 400));
}

export interface CbctGeometrySnapshot {
	readonly fingerprint: CbctGeometryFingerprint;
	readonly centerWorldMm: Vec3;
	readonly matrixIjkToWorld4x4: Matrix4x4Tuple;
}

/**
 * Формирует технический слепок координатной геометрии серии (seriesUid + 4×4 матрица)
 * для защиты от приклейки разметки к другой или переснятой серии КТ.
 */
export function buildCbctGeometrySnapshot(
	volume: CbctVoxelVolume | null | undefined,
	seriesUid?: string | null | undefined,
): CbctGeometrySnapshot | null {
	if (!isValidVolumeData(volume)) return null;
	const fingerprint = buildVolumeGeometryFingerprint(volume, seriesUid);
	if (!fingerprint) return null;
	const centerWorldMm = transformIjkToWorldMm(fingerprint.matrixIjkToWorld4x4, [
		volume.dimensions.width * 0.5,
		volume.dimensions.height * 0.5,
		volume.dimensions.depth * 0.5,
	]);
	return {
		fingerprint,
		centerWorldMm,
		matrixIjkToWorld4x4: fingerprint.matrixIjkToWorld4x4,
	};
}

/** Проверяет, что сохранённый слепок геометрии совпадает с текущим открытым снимком КТ. */
export function verifyCbctVolumeGeometryMatch(
	saved: CbctGeometryFingerprint,
	volume: CbctVoxelVolume | null | undefined,
	seriesUid?: string | null | undefined,
	matrixToleranceMm = 1e-3,
): { readonly compatible: boolean; readonly reasonRu: string | null } {
	const current = buildCbctGeometrySnapshot(volume, seriesUid);
	if (!current) {
		return {
			compatible: false,
			reasonRu: "Сначала загрузите снимок КТ, чтобы проверить совпадение серии.",
		};
	}
	return isSidecarGeometryCompatible(saved, current.fingerprint, matrixToleranceMm);
}

/**
 * Publishes the active MPR crosshair point so sibling controls inside the same CBCT studio
 * (e.g. header 3D menu) read live cursor coordinates without prop-drilling through frozen hosts.
 */
export function publishCbctCrosshairSnapshot(
	key: string | null | undefined,
	point: Point3D | null | undefined,
): void {
	if (!key) return;
	if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
		latestCrosshairByKey.delete(key);
		return;
	}
	if (!latestCrosshairByKey.has(key) && latestCrosshairByKey.size >= MAX_CROSSHAIR_SNAPSHOT_ENTRIES) {
		const oldestKey = latestCrosshairByKey.keys().next().value;
		if (oldestKey !== undefined) {
			latestCrosshairByKey.delete(oldestKey);
		}
	}
	latestCrosshairByKey.set(key, { x: point.x, y: point.y, z: point.z });
}

export function getCbctCrosshairSnapshot(key: string | null | undefined): Point3D | null {
	if (!key) return null;
	return latestCrosshairByKey.get(key) ?? null;
}

export interface EffectiveCrosshairResolution {
	readonly point: Point3D;
	readonly source: "prop" | "cursor" | "center";
}

function isValidVolumeData(volume: CbctVoxelVolume | null | undefined): volume is CbctVoxelVolume {
	return Boolean(
		volume &&
			volume.data &&
			!volume.isDisposed &&
			volume.dimensions.width > 0 &&
			volume.dimensions.height > 0 &&
			volume.dimensions.depth > 0,
	);
}

export function getVolumeCenterMm(volume: CbctVoxelVolume): Point3D {
	return {
		x: volume.originMm.x + (volume.dimensions.width * volume.spacingMm.x) * 0.5,
		y: volume.originMm.y + (volume.dimensions.height * volume.spacingMm.y) * 0.5,
		z: volume.originMm.z + (volume.dimensions.depth * volume.spacingMm.z) * 0.5,
	};
}

export function getEffectiveCrosshairMm(
	volume: CbctVoxelVolume,
	propCrosshair?: Point3D | null | undefined,
	volumeKey?: string | null | undefined,
): EffectiveCrosshairResolution {
	if (
		propCrosshair &&
		Number.isFinite(propCrosshair.x) &&
		Number.isFinite(propCrosshair.y) &&
		Number.isFinite(propCrosshair.z)
	) {
		return { point: propCrosshair, source: "prop" };
	}
	const cached = getCbctCrosshairSnapshot(volumeKey ?? volume.id);
	if (cached) {
		return { point: cached, source: "cursor" };
	}
	return { point: getVolumeCenterMm(volume), source: "center" };
}

export function formatBytesRu(byteLength: number): string {
	if (!Number.isFinite(byteLength) || byteLength <= 0) return "0 КБ";
	const megabytes = byteLength / (1024 * 1024);
	if (megabytes >= 1) {
		return `${megabytes.toFixed(2).replace(".", ",")} МБ`;
	}
	const kilobytes = Math.max(1, Math.round(byteLength / 1024));
	return `${kilobytes} КБ`;
}

function formatDegRu(deg: number): string {
	const safe = Number.isFinite(deg) ? Math.abs(deg) < 0.05 ? 0 : deg : 0;
	return `${safe.toFixed(1).replace(".", ",")}°`;
}

function formatMmRu(mm: number): string {
	const safe = Number.isFinite(mm) ? (Math.abs(mm) < 0.05 ? 0 : mm) : 0;
	return `${safe.toFixed(1).replace(".", ",")} мм`;
}

function formatCm3Ru(cm3: number): string {
	const safe = Number.isFinite(cm3) && cm3 > 0 ? cm3 : 0;
	return `${safe.toFixed(1).replace(".", ",")} см³`;
}

function sanitizeExportStem(raw: string | null | undefined, fallback: string): string {
	const safe = (raw ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.slice(0, 32);
	return safe.length > 0 ? safe : fallback;
}

export function downloadCbctBinaryArtifact(
	buffer: ArrayBuffer,
	filename: string,
	mimeType: string,
): void {
	triggerBinaryDownload(new Blob([buffer], { type: mimeType }), filename, mimeType);
}

export type CbctToolResultTone = "success" | "info" | "warning" | "error";

export interface CbctToolFeedback {
	readonly ok: boolean;
	readonly tone: CbctToolResultTone;
	readonly titleRu: string;
	readonly detailRu: string;
	readonly retryable?: boolean | undefined;
}

export interface BoneStlExportSuccess {
	readonly ok: true;
	readonly buffer: ArrayBuffer;
	readonly filename: string;
	readonly triangleCount: number;
	readonly byteLength: number;
	readonly sizeLabelRu: string;
	readonly durationMs: number;
	readonly headerAscii: string;
	readonly summaryRu: string;
}

export type BoneStlExportResult =
	| BoneStlExportSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runBoneStlExport(
	volume: CbctVoxelVolume | null | undefined,
	studyId?: string | null | undefined,
): BoneStlExportResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы подготовить 3D-модель для печати.",
		};
	}

	const meshRes = extractBoneSurfaceMesh(volume);
	if (!meshRes.ok) {
		return {
			ok: false,
			code: meshRes.code,
			messageRu:
				meshRes.code === "NO_SURFACE_VOXELS"
					? "Не удалось выделить костную поверхность на этом снимке. Проверьте яркость или выберите другое исследование."
					: meshRes.messageRu,
		};
	}

	const stlRes = encodeMeshToBinaryStl(meshRes.mesh, "DENTE CRM 3D Bone Model");
	if (!stlRes.ok) {
		return { ok: false, code: stlRes.code, messageRu: stlRes.messageRu };
	}

	const sizeLabelRu = formatBytesRu(stlRes.byteLength);
	const stem = sanitizeExportStem(studyId, "cbct");
	cbct3dDiagnosticJournal.push(
		"action",
		`stl_export ok tris=${stlRes.triangleCount} bytes=${stlRes.byteLength} ms=${Math.round(meshRes.durationMs)}`,
	);
	return {
		ok: true,
		buffer: stlRes.buffer,
		filename: `dente_3d_bone_${stem}.stl`,
		triangleCount: stlRes.triangleCount,
		byteLength: stlRes.byteLength,
		sizeLabelRu,
		durationMs: meshRes.durationMs,
		headerAscii: stlRes.headerAscii,
		summaryRu: `Модель готова: ${stlRes.triangleCount.toLocaleString("ru-RU")} треуг. · ${sizeLabelRu}`,
	};
}

export interface NiftiExportSuccess {
	readonly ok: true;
	readonly buffer: ArrayBuffer;
	readonly filename: string;
	readonly byteLength: number;
	readonly sizeLabelRu: string;
	readonly summaryRu: string;
}

export type NiftiExportResult =
	| NiftiExportSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runNiftiVolumeExport(
	volume: CbctVoxelVolume | null | undefined,
	studyId?: string | null | undefined,
): NiftiExportResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы выгрузить 3D-объём.",
		};
	}

	try {
		const buffer = serializeVolumeToNifti1(volume);
		const sizeLabelRu = formatBytesRu(buffer.byteLength);
		const stem = sanitizeExportStem(studyId, "cbct");
		cbct3dDiagnosticJournal.push("action", `nifti_export ok bytes=${buffer.byteLength}`);
		return {
			ok: true,
			buffer,
			filename: `dente_volume_${stem}.nii`,
			byteLength: buffer.byteLength,
			sizeLabelRu,
			summaryRu: `Обезличенный 3D-объём готов: ${sizeLabelRu}`,
		};
	} catch (err: unknown) {
		if (err instanceof Nifti1IoError) {
			clientLogger.warn("[cbctTools3DActions] NIfTI export failed", { code: err.code, message: err.message });
			return {
				ok: false,
				code: err.code,
				messageRu: "Не удалось выгрузить 3D-объём. Проверьте, что исследование полностью загружено.",
			};
		}
		clientLogger.warn("[cbctTools3DActions] Unexpected volume export error", err);
		return {
			ok: false,
			code: "EXPORT_ERROR",
			messageRu: "Не удалось подготовить файл 3D-объёма. Попробуйте ещё раз.",
		};
	}
}

export interface HeadMidlineCheckSuccess {
	readonly ok: true;
	readonly yawDeg: number;
	readonly rollDeg: number;
	readonly isLevel: boolean;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type HeadMidlineCheckResult =
	| HeadMidlineCheckSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runHeadMidlineCheck(
	volume: CbctVoxelVolume | null | undefined,
): HeadMidlineCheckResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы проверить положение головы.",
		};
	}

	const res = alignCbctHeadMidline({ volume });
	if (!res.ok) {
		return {
			ok: false,
			code: res.code,
			messageRu:
				res.code === "INSUFFICIENT_BONE_FOR_MIDLINE"
					? "Мало кости на КТ, чтобы найти среднюю линию."
					: "Не удалось проверить положение головы. Проверьте загрузку снимка.",
		};
	}

	const isLevel = Math.abs(res.yawDeg) < 2 && Math.abs(res.rollDeg) < 2;
	return {
		ok: true,
		yawDeg: res.yawDeg,
		rollDeg: res.rollDeg,
		isLevel,
		titleRu: isLevel
			? "Положение головы ровное"
			: `Наклон: поворот ${formatDegRu(res.yawDeg)}, крен ${formatDegRu(res.rollDeg)}`,
		detailRu: isLevel
			? `Отклонения в норме: поворот ${formatDegRu(res.yawDeg)}, крен ${formatDegRu(res.rollDeg)}.`
			: "Учитывайте угол съёмки при оценке симметрии дуги и суставов.",
	};
}

/**
 * Resolves study-level affine-invariant `{ air, dentine }` levels and cancellous bone contact
 * threshold via `computeAdaptiveTissueLevels` + `deriveAdaptiveMetalBaselineLevels` (0 hardcoded HU)
 * for Oraxis `2.2×` metal exclusion and `classifySegmentedStructureKind`.
 * Rejects empty, 1-voxel, NaN/Inf, and flat (`max <= min`) volumes without division by zero.
 */
export function resolveStudyDentineHu(volume: CbctVoxelVolume): {
	readonly dentineHu: number | undefined;
	readonly airHu: number | undefined;
	readonly adaptiveLevels: { readonly air: number; readonly dentine: number } | undefined;
	readonly boneThresholdHu: number | undefined;
} {
	if (!isValidVolumeData(volume) || !volume.data || volume.data.length === 0) {
		return { dentineHu: undefined, airHu: undefined, adaptiveLevels: undefined, boneThresholdHu: undefined };
	}
	const tissue = computeAdaptiveTissueLevels(volume.data, {
		dimensions: volume.dimensions,
		maxSamples: 32_000,
	});
	const adaptiveLevels = deriveAdaptiveMetalBaselineLevels(tissue);
	if (!adaptiveLevels) {
		return { dentineHu: undefined, airHu: undefined, adaptiveLevels: undefined, boneThresholdHu: undefined };
	}
	const dentineHu = Number.isFinite(adaptiveLevels.dentine) && adaptiveLevels.dentine > 0
		? Math.round(adaptiveLevels.dentine)
		: undefined;
	const airHu = Number.isFinite(tissue.air) ? Math.round(tissue.air) : undefined;
	const camLevels = computeAutoCameraWindowLevel(volume);
	const rawBoneThreshold = camLevels
		? camLevels.isUncalibratedGreyscale
			? camLevels.boneThresholdHu
			: Math.min(camLevels.calibration.cancellousBoneThresholdHu, camLevels.boneThresholdHu)
		: tissue.bone;
	const boneThresholdHu = Number.isFinite(rawBoneThreshold) ? rawBoneThreshold : undefined;
	return { dentineHu, airHu, adaptiveLevels, boneThresholdHu };
}

export interface ToothAxisCheckSuccess {
	readonly ok: true;
	readonly lengthMm: number;
	readonly tiltFromVerticalDeg: number;
	readonly hasMetalArtifact: boolean;
	readonly structureKind: SegmentedStructureKind;
	readonly structureHintRu?: string | undefined;
	readonly qualityWarningRu?: string | undefined;
	readonly hasUnusualTilt?: boolean | undefined;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type ToothAxisCheckResult =
	| ToothAxisCheckSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runToothAxisCheck(
	volume: CbctVoxelVolume | null | undefined,
	crosshairMm?: Point3D | null | undefined,
	options?: {
		readonly volumeKey?: string | null | undefined;
		readonly signal?: AbortSignal | undefined;
		readonly toothFdi?: number | string | null | undefined;
		readonly dentineHu?: number | null | undefined;
		readonly adaptiveLevels?: { readonly air: number; readonly dentine: number } | null | undefined;
		readonly archNormal?: Point3D | null | undefined;
		readonly expectedUpVector?: Point3D | null | undefined;
		readonly crownDirection?: "+z" | "-z" | undefined;
	},
): ToothAxisCheckResult {
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Расчёт оси зуба отменён.",
		};
	}
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы измерить ось зуба.",
		};
	}

	const target = getEffectiveCrosshairMm(volume, crosshairMm, options?.volumeKey);
	const hasExplicitDentine =
		options?.dentineHu !== undefined &&
		options?.dentineHu !== null &&
		Number.isFinite(options.dentineHu) &&
		options.dentineHu > 0;
	const hasExplicitAdaptive =
		options?.adaptiveLevels !== undefined &&
		options?.adaptiveLevels !== null &&
		Number.isFinite(options.adaptiveLevels.air) &&
		Number.isFinite(options.adaptiveLevels.dentine) &&
		options.adaptiveLevels.dentine > options.adaptiveLevels.air;
	const histogramLevels = hasExplicitDentine || hasExplicitAdaptive
		? {
				dentineHu: hasExplicitDentine ? (options?.dentineHu ?? undefined) : undefined,
				adaptiveLevels: hasExplicitAdaptive ? (options?.adaptiveLevels ?? undefined) : undefined,
				boneThresholdHu: undefined,
			}
		: resolveStudyDentineHu(volume);

	const res = segmentToothAndAxis(volume, target.point, {
		signal: options?.signal,
		excludeMetalGlare: true,
		...(histogramLevels.dentineHu !== undefined ? { dentineHu: histogramLevels.dentineHu } : {}),
		...(histogramLevels.adaptiveLevels !== undefined ? { adaptiveLevels: histogramLevels.adaptiveLevels } : {}),
		...(options?.crownDirection !== undefined ? { crownDirection: options.crownDirection } : {}),
	});
	if (!res.ok) {
		if (res.code === "SEED_IN_METAL" && !options?.signal?.aborted) {
			const structure = classifySegmentedStructureKind(volume, target.point, {
				...(histogramLevels.dentineHu !== undefined ? { dentineHu: histogramLevels.dentineHu } : {}),
				...(histogramLevels.adaptiveLevels !== undefined ? { adaptiveLevels: histogramLevels.adaptiveLevels } : {}),
				...(histogramLevels.boneThresholdHu !== undefined
					? { boneThresholdHu: histogramLevels.boneThresholdHu }
					: {}),
				...(options?.crownDirection !== undefined ? { crownDirection: options.crownDirection } : {}),
				signal: options?.signal,
			});
			if (structure.hintRu && structure.confidence > 0) {
				return {
					ok: false,
					code: res.code,
					messageRu: structure.hintRu,
				};
			}
		}
		const messageRu =
			res.code === "SEED_BELOW_TOOTH_HU"
				? "В точке курсора мягкая ткань или воздух. Переведите перекрестье на корень или коронку зуба."
				: res.code === "SEED_IN_METAL"
					? "Точка попала в металл (коронку, штифт или имплантат). Сдвиньте перекрестье в ткань зуба."
					: res.code === "TOO_FEW_VOXELS"
						? "В этой точке недостаточно ткани зуба для расчёта оси. Выберите центр корня."
						: res.code === "ABORTED"
							? "Расчёт оси зуба отменён."
							: res.messageRu;
		return { ok: false, code: res.code, messageRu };
	}

	const structure = classifySegmentedStructureKind(volume, target.point, {
		...(histogramLevels.dentineHu !== undefined ? { dentineHu: histogramLevels.dentineHu } : {}),
		...(histogramLevels.adaptiveLevels !== undefined ? { adaptiveLevels: histogramLevels.adaptiveLevels } : {}),
		...(histogramLevels.boneThresholdHu !== undefined
			? { boneThresholdHu: histogramLevels.boneThresholdHu }
			: {}),
		...(options?.crownDirection !== undefined ? { crownDirection: options.crownDirection } : {}),
		signal: options?.signal,
	});
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Расчёт оси зуба отменён.",
		};
	}

	const structureHintRu = structure.hintRu ?? undefined;
	const baseDetail = `Длина ${formatMmRu(res.lengthMm)} · наклон ${formatDegRu(res.tiltFromVerticalDeg)}${
		target.source === "center" ? " (расчёт по центру объёма — наведите курсор на зуб)" : ""
	}`;
	const metalWarning = res.hasMetalArtifact
		? " Рядом есть металл: блики учтены при расчёте, проверьте контур коронки и корня на срезах."
		: "";
	const structureNote = structureHintRu ? ` ${structureHintRu}` : "";

	const quality = checkSegmentedToothQuality(res, options?.toothFdi, {
		...(options?.archNormal !== undefined ? { archNormal: options.archNormal } : {}),
		...(options?.expectedUpVector !== undefined
			? { expectedUpVector: options.expectedUpVector }
			: {}),
	});
	const hasUnusualTilt = quality.flags.includes("unusual_tilt");
	const qualityNote = quality.warningRu ? ` ${quality.warningRu}` : "";

	return {
		ok: true,
		lengthMm: res.lengthMm,
		tiltFromVerticalDeg: res.tiltFromVerticalDeg,
		hasMetalArtifact: res.hasMetalArtifact,
		structureKind: structure.kind,
		...(structureHintRu ? { structureHintRu } : {}),
		...(quality.warningRu ? { qualityWarningRu: quality.warningRu } : {}),
		...(hasUnusualTilt ? { hasUnusualTilt: true } : {}),
		titleRu: `Ось зуба: ${formatMmRu(res.lengthMm)}, наклон ${formatDegRu(res.tiltFromVerticalDeg)}`,
		detailRu: `${baseDetail}.${metalWarning}${structureNote}${qualityNote}`,
	};
}

export type FullArchToothMapCheckSuccess = FullArchToothSegmentationSuccess;
export type FullArchToothMapCheckResult = FullArchToothSegmentationResult;

export interface FullArchToothMapCheckOptions {
	readonly arch?: ToothArchKey | undefined;
	readonly archCurve?: Pick<DentalArchCurve, "jawType" | "splinePointsMm" | "planeZMm" | "centerZMm" | "focalTroughThicknessMm"> | null | undefined;
	readonly archPointsMm?: readonly { readonly x: number; readonly y: number }[] | undefined;
	readonly planeZMm?: number | undefined;
	readonly crownDirection?: "+z" | "-z" | undefined;
	readonly dentineHu?: number | null | undefined;
	readonly adaptiveLevels?: { readonly air: number; readonly dentine: number } | null | undefined;
	readonly metalThresholdHu?: number | null | undefined;
	readonly minToothHu?: number | undefined;
	readonly midlineArcMm?: number | undefined;
	readonly allowCoarseSpacing?: boolean | undefined;
	readonly onProgress?: ((event: FullArchProgressEvent) => void) | undefined;
	readonly signal?: AbortSignal | undefined;
}

/**
 * Pure adapter for running the bounded 3-pass full-arch tooth segmentation ensemble
 * with study-adaptive `2.2 × dentineHu` metal exclusion and anonymized diagnostic logging.
 */
export function runFullArchToothMapCheck(
	volume: CbctVoxelVolume | null | undefined,
	options?: FullArchToothMapCheckOptions | undefined,
): FullArchToothMapCheckResult {
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Построение карты зубов остановлено.",
		};
	}
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы построить карту зубов дуги.",
		};
	}

	const hasExplicitDentine =
		options?.dentineHu !== undefined &&
		options?.dentineHu !== null &&
		Number.isFinite(options.dentineHu) &&
		options.dentineHu > 0;
	const hasExplicitAdaptive =
		options?.adaptiveLevels !== undefined &&
		options?.adaptiveLevels !== null &&
		Number.isFinite(options.adaptiveLevels.air) &&
		Number.isFinite(options.adaptiveLevels.dentine) &&
		options.adaptiveLevels.dentine > options.adaptiveLevels.air;
	const histogramLevels = hasExplicitDentine || hasExplicitAdaptive
		? {
				dentineHu: hasExplicitDentine ? (options?.dentineHu ?? undefined) : undefined,
				adaptiveLevels: hasExplicitAdaptive ? (options?.adaptiveLevels ?? undefined) : undefined,
				boneThresholdHu: undefined,
			}
		: resolveStudyDentineHu(volume);

	const res = segmentFullArchTeethEnsemble(volume, {
		arch: options?.arch,
		archCurve: options?.archCurve,
		archPointsMm: options?.archPointsMm,
		planeZMm: options?.planeZMm,
		crownDirection: options?.crownDirection,
		dentineHu: histogramLevels.dentineHu,
		adaptiveLevels: histogramLevels.adaptiveLevels,
		metalThresholdHu: options?.metalThresholdHu,
		minToothHu: options?.minToothHu,
		boneThresholdHu: histogramLevels.boneThresholdHu,
		midlineArcMm: options?.midlineArcMm,
		allowCoarseSpacing: options?.allowCoarseSpacing,
		onProgress: options?.onProgress,
		signal: options?.signal,
	});
	if (res.ok) {
		cbct3dDiagnosticJournal.push(
			"action",
			`full_arch_teeth ok arch=${res.arch} count=${res.teeth.length} seams=${res.seamCount} ms=${res.elapsedMs}`,
		);
	}
	return res;
}

export interface TmjCondyleCheckSuccess {
	readonly ok: true;
	readonly ajsMm: number | null;
	readonly sjsMm: number | null;
	readonly pjsMm: number | null;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type TmjCondyleCheckResult =
	| TmjCondyleCheckSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

function formatGapMm(value: number | null): string {
	return value === null ? "не определена" : formatMmRu(value);
}

export function runTmjCondyleCheck(
	volume: CbctVoxelVolume | null | undefined,
	crosshairMm?: Point3D | null | undefined,
	volumeKey?: string | null | undefined,
): TmjCondyleCheckResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ для оценки сустава ВНЧС.",
		};
	}

	const target = getEffectiveCrosshairMm(volume, crosshairMm, volumeKey);
	const res = analyzeTmjCondyle({ volume, seedMm: target.point });
	if (!res.ok) {
		const messageRu =
			res.code === "TMJ_OUT_OF_FOV"
				? `Поле этого снимка слишком мало для оценки сустава ВНЧС (нужно от ${TMJ_BILATERAL_FOV_THRESHOLD_MM.widthMm}×${TMJ_BILATERAL_FOV_THRESHOLD_MM.heightMm} мм).`
				: res.code === "SEED_NOT_IN_BONE"
					? "Переведите перекрестье внутрь головки сустава и повторите расчёт."
					: res.reasonRu;
		return { ok: false, code: res.code, messageRu };
	}

	const gapsText = `Передняя: ${formatGapMm(res.ajsMm)} · Верхняя: ${formatGapMm(res.sjsMm)} · Задняя: ${formatGapMm(res.pjsMm)}`;
	return {
		ok: true,
		ajsMm: res.ajsMm,
		sjsMm: res.sjsMm,
		pjsMm: res.pjsMm,
		titleRu: "Щели сустава ВНЧС",
		detailRu: target.source === "center"
			? `${gapsText}. Наведите курсор на головку сустава для точного замера.`
			: gapsText,
	};
}

export const DEFAULT_MANDIBLE_TARGET_VOXELS = 1_500_000;

export interface MandibleDraftIsolationOptions {
	readonly mode?: "draft" | "occlusal_3d" | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly maxVoxels?: number | undefined;
	readonly targetVoxels?: number | undefined;
	readonly allowDownsample?: boolean | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly metalThresholdHu?: number | undefined;
	readonly minComponentVoxels?: number | undefined;
}

export interface MandibleDraftIsolationSuccess {
	readonly ok: true;
	readonly format: typeof MANDIBLE_MASK_FORMAT;
	readonly dimensions: { readonly width: number; readonly height: number; readonly depth: number };
	readonly strideUsed: number;
	readonly voxelCount: number;
	readonly volumeCm3: number;
	readonly componentCount: number;
	readonly excludedSmallComponents: number;
	readonly packedBytes: number;
	readonly packedSizeLabelRu: string;
	readonly encodedPayload: EncodedBinaryMaskPayload;
	readonly touchesBoundary: boolean;
	readonly warningsRu: readonly string[];
	readonly durationMs: number;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type MandibleDraftIsolationResult =
	| MandibleDraftIsolationSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

/**
 * Выделяет черновую 3D-маску нижней челюсти с автоматическим подбором шага сетки
 * под ограничение ОЗУ (4 ГБ / HDD) и компактной упаковкой битовой маски.
 */
export function runMandibleDraftIsolation(
	volume: CbctVoxelVolume | null | undefined,
	options?: MandibleDraftIsolationOptions | undefined,
): MandibleDraftIsolationResult {
	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Выделение нижней челюсти отменено.",
		};
	}
	if (!isValidVolumeData(volume) || !(volume.data instanceof Int16Array)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы выделить нижнюю челюсть.",
		};
	}

	const maxVoxels =
		options?.maxVoxels !== undefined && Number.isFinite(options.maxVoxels) && options.maxVoxels > 0
			? Math.min(DEFAULT_MANDIBLE_MAX_VOXELS, Math.floor(options.maxVoxels))
			: DEFAULT_MANDIBLE_MAX_VOXELS;
	const targetVoxels =
		options?.targetVoxels !== undefined && Number.isFinite(options.targetVoxels) && options.targetVoxels > 0
			? Math.min(maxVoxels, Math.floor(options.targetVoxels))
			: Math.min(maxVoxels, DEFAULT_MANDIBLE_TARGET_VOXELS);

	const { width, height, depth } = volume.dimensions;
	const totalVoxels = width * height * depth;
	if (!Number.isSafeInteger(totalVoxels) || totalVoxels <= 0) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Не удалось прочитать размеры снимка КТ. Перезагрузите исследование.",
		};
	}

	const allowDownsample = options?.allowDownsample !== false;
	if (!allowDownsample && totalVoxels > maxVoxels) {
		return {
			ok: false,
			code: "VOLUME_TOO_LARGE",
			messageRu: "Снимок слишком большой для выделения без уменьшения сетки.",
		};
	}

	const tStart = typeof performance !== "undefined" ? performance.now() : Date.now();
	const strideUsed =
		allowDownsample && totalVoxels > targetVoxels
			? Math.max(1, Math.ceil(Math.cbrt(totalVoxels / targetVoxels)))
			: 1;

	let workingData: Int16Array;
	let workingDim: { readonly width: number; readonly height: number; readonly depth: number };

	if (strideUsed === 1) {
		workingData = volume.data;
		workingDim = { width, height, depth };
	} else {
		const dw = Math.ceil(width / strideUsed);
		const dh = Math.ceil(height / strideUsed);
		const dd = Math.ceil(depth / strideUsed);
		if (dw * dh * dd > maxVoxels) {
			return {
				ok: false,
				code: "VOLUME_TOO_LARGE",
				messageRu: "Снимок слишком большой для быстрого выделения в браузере.",
			};
		}
		const sub = new Int16Array(dw * dh * dd);
		const sliceStride = width * height;
		let outIdx = 0;
		for (let z = 0; z < depth; z += strideUsed) {
			if ((z & 7) === 0 && options?.signal?.aborted) {
				return {
					ok: false,
					code: "ABORTED",
					messageRu: "Выделение нижней челюсти отменено.",
				};
			}
			const zOff = z * sliceStride;
			for (let y = 0; y < height; y += strideUsed) {
				const yOff = zOff + y * width;
				for (let x = 0; x < width; x += strideUsed) {
					sub[outIdx++] = volume.data[yOff + x] ?? -1024;
				}
			}
		}
		workingData = sub;
		workingDim = { width: dw, height: dh, depth: dd };
	}

	if (options?.signal?.aborted) {
		return {
			ok: false,
			code: "ABORTED",
			messageRu: "Выделение нижней челюсти отменено.",
		};
	}

	const levels = computeAdaptiveTissueLevels(workingData, {
		dimensions: workingDim,
		maxSamples: 250_000,
	});
	const hasExplicitBone =
		options?.boneThresholdHu !== undefined && Number.isFinite(options.boneThresholdHu);
	if (!hasExplicitBone && (!Number.isFinite(levels.max) || !Number.isFinite(levels.min) || levels.max - levels.min <= 1e-3)) {
		return {
			ok: false,
			code: "MANDIBLE_TOO_SMALL",
			messageRu: "На снимке недостаточно контраста между воздухом и костью. Проверьте загрузку исследования.",
		};
	}

	const boneThreshold = hasExplicitBone && options.boneThresholdHu !== undefined ? options.boneThresholdHu : levels.bone;
	const metalThreshold =
		options?.metalThresholdHu !== undefined && Number.isFinite(options.metalThresholdHu)
			? options.metalThresholdHu
			: Number.isFinite(levels.metal) && levels.metal > boneThreshold
				? levels.metal
				: undefined;

	if (options?.mode === "occlusal_3d") {
		const occRes = segmentMandible3D(
			{
				data: workingData,
				dimensions: workingDim,
				spacingMm: {
					x: (Number.isFinite(volume.spacingMm.x) && volume.spacingMm.x > 0 ? volume.spacingMm.x : 1) * strideUsed,
					y: (Number.isFinite(volume.spacingMm.y) && volume.spacingMm.y > 0 ? volume.spacingMm.y : 1) * strideUsed,
					z: (Number.isFinite(volume.spacingMm.z) && volume.spacingMm.z > 0 ? volume.spacingMm.z : 1) * strideUsed,
				},
				originMm: volume.originMm,
				isCalibrated: volume.isCalibrated,
				minHU: volume.minHU,
				maxHU: volume.maxHU,
			},
			{
				thresholds: {
					bone: boneThreshold,
					...(Number.isFinite(levels.teeth) ? { teeth: levels.teeth } : {}),
					...(metalThreshold !== undefined ? { metal: metalThreshold } : {}),
				},
				maxVoxels: Math.min(maxVoxels, 250_000),
				...(options.minComponentVoxels !== undefined ? { minMandibleVoxels: options.minComponentVoxels } : {}),
				...(options.signal !== undefined ? { signal: options.signal } : {}),
			},
		);
		if (!occRes.ok) {
			return { ok: false, code: occRes.code, messageRu: occRes.reasonRu };
		}
		const sxOcc = occRes.gridSpacingMm.x;
		const syOcc = occRes.gridSpacingMm.y;
		const szOcc = occRes.gridSpacingMm.z;
		const volumeCm3Occ = (occRes.voxelCount * sxOcc * syOcc * szOcc) / 1000;
		const packedSizeLabelRuOcc = formatBytesRu(occRes.encodedPayload.packedBytes);
		const durationMsOcc = (typeof performance !== "undefined" ? performance.now() : Date.now()) - tStart;
		const occDetailParts = [
			`Объём ≈ ${formatCm3Ru(volumeCm3Occ)} · ${occRes.voxelCount.toLocaleString("ru-RU")} точек · маска ${packedSizeLabelRuOcc}.`,
		];
		if (occRes.narrowFilledVoxels > 0) {
			occDetailParts.push(`Заполнено узких полостей: ${occRes.narrowFilledVoxels}.`);
		}
		if (occRes.warningsRu.length > 0) {
			occDetailParts.push(...occRes.warningsRu);
		}
		cbct3dDiagnosticJournal.push(
			"action",
			`mandible_occlusal3d ok stride=${strideUsed * occRes.downsampleFactor} vox=${occRes.voxelCount} packed=${occRes.encodedPayload.packedBytes} ms=${Math.round(durationMsOcc)}`,
		);
		return {
			ok: true,
			format: MANDIBLE_MASK_FORMAT,
			dimensions: occRes.gridDimensions,
			strideUsed: strideUsed * occRes.downsampleFactor,
			voxelCount: occRes.voxelCount,
			volumeCm3: volumeCm3Occ,
			componentCount: 1,
			excludedSmallComponents: 0,
			packedBytes: occRes.encodedPayload.packedBytes,
			packedSizeLabelRu: packedSizeLabelRuOcc,
			encodedPayload: occRes.encodedPayload,
			touchesBoundary: occRes.touchesBoundary,
			warningsRu: occRes.warningsRu,
			durationMs: durationMsOcc,
			titleRu: "Нижняя челюсть выделена",
			detailRu: occDetailParts.join(" "),
		};
	}

	const res = separateMandibleDraftMask(
		workingData,
		workingDim,
		{
			bone: boneThreshold,
			...(Number.isFinite(levels.teeth) ? { teeth: levels.teeth } : {}),
			...(metalThreshold !== undefined ? { metal: metalThreshold } : {}),
		},
		{
			maxVoxels,
			...(options?.minComponentVoxels !== undefined ? { minComponentVoxels: options.minComponentVoxels } : {}),
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);

	if (!res) {
		if (options?.signal?.aborted) {
			return {
				ok: false,
				code: "ABORTED",
				messageRu: "Выделение нижней челюсти отменено.",
			};
		}
		return {
			ok: false,
			code: "VOLUME_TOO_LARGE",
			messageRu: "Снимок слишком большой для быстрого выделения в браузере.",
		};
	}

	if (res.truncatedOrTooSmall || res.voxelCount === 0) {
		return {
			ok: false,
			code: "MANDIBLE_TOO_SMALL",
			messageRu: "Мало костной ткани на снимке, чтобы выделить нижнюю челюсть. Проверьте область исследования.",
		};
	}

	const encodedPayload = encodeBinaryMaskToBase64(res.mask);
	const sx = Number.isFinite(volume.spacingMm.x) && volume.spacingMm.x > 0 ? volume.spacingMm.x : 1;
	const sy = Number.isFinite(volume.spacingMm.y) && volume.spacingMm.y > 0 ? volume.spacingMm.y : 1;
	const sz = Number.isFinite(volume.spacingMm.z) && volume.spacingMm.z > 0 ? volume.spacingMm.z : 1;
	const voxelVolMm3 = (sx * strideUsed) * (sy * strideUsed) * (sz * strideUsed);
	const volumeCm3 = (res.voxelCount * voxelVolMm3) / 1000;
	const packedSizeLabelRu = formatBytesRu(encodedPayload.packedBytes);
	const durationMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - tStart;

	const detailParts = [
		`Объём ≈ ${formatCm3Ru(volumeCm3)} · ${res.voxelCount.toLocaleString("ru-RU")} точек · маска ${packedSizeLabelRu}.`,
	];
	if (res.componentCount >= 2) {
		detailParts.push("Найдено несколько костных областей — выбрана нижняя.");
	}
	if (res.touchesBoundary) {
		detailParts.push("Контур касается края снимка — часть челюсти может быть не видна.");
	}

	cbct3dDiagnosticJournal.push(
		"action",
		`mandible_mask ok stride=${strideUsed} vox=${res.voxelCount} packed=${encodedPayload.packedBytes} ms=${Math.round(durationMs)}`,
	);

	return {
		ok: true,
		format: MANDIBLE_MASK_FORMAT,
		dimensions: workingDim,
		strideUsed,
		voxelCount: res.voxelCount,
		volumeCm3,
		componentCount: res.componentCount,
		excludedSmallComponents: res.excludedSmallComponents,
		packedBytes: encodedPayload.packedBytes,
		packedSizeLabelRu,
		encodedPayload,
		touchesBoundary: res.touchesBoundary,
		warningsRu: res.warningsRu,
		durationMs,
		titleRu: "Нижняя челюсть выделена",
		detailRu: detailParts.join(" "),
	};
}

export interface ScanMeshImportSuccess {
	readonly ok: true;
	readonly triangleCount: number;
	readonly formatLabelRu: string;
	readonly alignmentRmseMm: number | null;
	readonly alignedWithCt: boolean;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type ScanMeshImportResult =
	| ScanMeshImportSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runScanMeshImport(
	buffer: ArrayBuffer,
	volume: CbctVoxelVolume | null | undefined,
): ScanMeshImportResult {
	const parsed = parseScanMeshBuffer(buffer);
	if (!parsed.ok) {
		return { ok: false, code: parsed.code, messageRu: parsed.messageRu };
	}

	const formatLabelRu = parsed.mesh.format.startsWith("ply") ? "PLY" : "STL";
	const triText = `${parsed.mesh.triangleCount.toLocaleString("ru-RU")} треуг.`;

	if (!isValidVolumeData(volume)) {
		return {
			ok: true,
			triangleCount: parsed.mesh.triangleCount,
			formatLabelRu,
			alignmentRmseMm: null,
			alignedWithCt: false,
			titleRu: `Скан открыт (${formatLabelRu})`,
			detailRu: `${triText}. Загрузите снимок КТ, чтобы автоматически совместить скан с челюстью.`,
		};
	}

	const alignment = alignScanMeshToCt(volume, parsed.mesh);
	if (!alignment.ok) {
		return {
			ok: true,
			triangleCount: parsed.mesh.triangleCount,
			formatLabelRu,
			alignmentRmseMm: null,
			alignedWithCt: false,
			titleRu: `Скан открыт (${formatLabelRu}), но не совмещён`,
			detailRu: `${triText}. ${alignment.warningRu ?? "Не удалось точно совместить скан с поверхностью кости."}`,
		};
	}

	return {
		ok: true,
		triangleCount: parsed.mesh.triangleCount,
		formatLabelRu,
		alignmentRmseMm: alignment.rmseMm,
		alignedWithCt: true,
		titleRu: `Скан совмещён с КТ (${formatLabelRu})`,
		detailRu: `${triText} · точность ${formatMmRu(alignment.rmseMm)}.`,
	};
}

export interface AutoContrastPresetSuccess {
	readonly ok: true;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly isUncalibratedGreyscale: boolean;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type AutoContrastPresetResult =
	| AutoContrastPresetSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runAutoContrastPreset(
	volume: CbctVoxelVolume | null | undefined,
): AutoContrastPresetResult {
	if (!isValidVolumeData(volume)) {
		return {
			ok: false,
			code: "INVALID_VOLUME",
			messageRu: "Сначала загрузите снимок КТ, чтобы подобрать контраст.",
		};
	}

	const levels = computeAutoCameraWindowLevel(volume);
	if (!levels) {
		return {
			ok: false,
			code: "HISTOGRAM_UNAVAILABLE",
			messageRu: "Не удалось рассчитать контраст по этому снимку. Настройте яркость вручную.",
		};
	}

	return {
		ok: true,
		windowWidth: levels.recommendedWindowWidth,
		windowLevel: levels.recommendedWindowLevel,
		isUncalibratedGreyscale: levels.isUncalibratedGreyscale,
		titleRu: "Как в аппарате",
		detailRu: levels.isUncalibratedGreyscale
			? `Применены уровни по снимку (${levels.recommendedWindowWidth} / ${levels.recommendedWindowLevel}).`
			: `Ширина ${levels.recommendedWindowWidth}, уровень ${levels.recommendedWindowLevel}.`,
	};
}

export interface CompareVolumesResultSuccess {
	readonly ok: true;
	readonly rmseMm: number;
	readonly rotationDeg: number;
	readonly translationMm: number;
	readonly inField: boolean;
	readonly overlapPercent: number;
	readonly volumetricRefined?: boolean | undefined;
	readonly warningRu: string | null;
	readonly titleRu: string;
	readonly detailRu: string;
}

export type CompareVolumesResult =
	| CompareVolumesResultSuccess
	| { readonly ok: false; readonly code: string; readonly messageRu: string };

export function runCompareVolumesCheck(
	baseVolume: CbctVoxelVolume | null | undefined,
	secondVolume: CbctVoxelVolume | null | undefined,
	options?: {
		readonly refineVolumetric?: boolean | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): CompareVolumesResult {
	if (!isValidVolumeData(baseVolume)) {
		return {
			ok: false,
			code: "INVALID_BASE_VOLUME",
			messageRu: "Сначала загрузите основной снимок КТ, чтобы сравнить исследования.",
		};
	}
	if (!isValidVolumeData(secondVolume)) {
		return {
			ok: false,
			code: "INVALID_SECOND_VOLUME",
			messageRu: "Выберите второй файл КТ для сравнения «до и после».",
		};
	}

	const fixedPts = sampleBoneSurfacePoints(baseVolume);
	const movingPts = sampleBoneSurfacePoints(secondVolume);
	const icp = computeRigidRegistrationIcp(fixedPts, movingPts, { signal: options?.signal });
	if (!icp.ok) {
		return {
			ok: false,
			code: "ALIGNMENT_FAILED",
			messageRu: icp.warningRu ?? "Не удалось совместить два снимка. Проверьте, что снята одна и та же область.",
		};
	}

	let finalTransform = icp.transform4x4;
	let finalRotationDeg = icp.rotationDeg;
	let finalTranslation = icp.translationMm;
	let volumetricRefined = false;
	if (options?.refineVolumetric !== false && !options?.signal?.aborted) {
		const refined = refineVolumeRegistrationNccHuber(baseVolume, secondVolume, {
			initialTransform: icp.transform4x4,
			signal: options?.signal,
		});
		if (refined.ok && refined.improved) {
			finalTransform = refined.transform4x4;
			finalRotationDeg = refined.rotationDeg;
			finalTranslation = refined.translationMm;
			volumetricRefined = true;
		}
	}

	const compatWarnings = evaluateVolumeCompareChecks(
		{ patientName: baseVolume.patientName, spacingMm: baseVolume.spacingMm },
		{ patientName: secondVolume.patientName, spacingMm: secondVolume.spacingMm },
	);
	const overlap = evaluateCompareOverlap(baseVolume, secondVolume, finalTransform);
	const shiftMm = Math.hypot(finalTranslation.x, finalTranslation.y, finalTranslation.z);
	const overlapPercent = Number.isFinite(overlap.overlapRatioMin)
		? Math.round(overlap.overlapRatioMin * 100)
		: 0;
	const warningRu = overlap.warningRu ?? icp.warningRu ?? compatWarnings[0]?.messageRu ?? null;
	const refinedSuffix = volumetricRefined ? " · уточнено по плотности кости" : "";
	const detailBase = `Точность совмещения ${formatMmRu(icp.rmseMm)} · смещение ${formatMmRu(shiftMm)} · поворот ${formatDegRu(finalRotationDeg)} · общая зона ${overlapPercent}%${refinedSuffix}.`;
	cbct3dDiagnosticJournal.push(
		"action",
		`compare_volumes ok rmse=${icp.rmseMm.toFixed(2)} overlap=${overlapPercent} inField=${overlap.inField} volRefined=${volumetricRefined}`,
	);

	return {
		ok: true,
		rmseMm: icp.rmseMm,
		rotationDeg: finalRotationDeg,
		translationMm: shiftMm,
		inField: overlap.inField,
		overlapPercent,
		volumetricRefined,
		warningRu,
		titleRu: overlap.inField
			? "Снимки «до и после» совмещены"
			: "Снимки совмещены с неполным перекрытием",
		detailRu: warningRu ? `${detailBase} ${warningRu}` : detailBase,
	};
}

export const MAX_COMPARE_VOLUME_BYTES = 160 * 1024 * 1024;

export function runCompareVolumeBuffer(
	baseVolume: CbctVoxelVolume | null | undefined,
	buffer: ArrayBuffer,
	fileName: string,
): CompareVolumesResult {
	if (!isValidVolumeData(baseVolume)) {
		return {
			ok: false,
			code: "INVALID_BASE_VOLUME",
			messageRu: "Сначала загрузите основной снимок КТ, чтобы сравнить исследования.",
		};
	}
	if (buffer.byteLength === 0) {
		return {
			ok: false,
			code: "EMPTY_FILE",
			messageRu: "Выбранный файл исследования пуст. Выгрузите КТ ещё раз.",
		};
	}
	if (buffer.byteLength > MAX_COMPARE_VOLUME_BYTES) {
		return {
			ok: false,
			code: "FILE_TOO_LARGE",
			messageRu: "Файл слишком большой для быстрого сравнения в браузере (максимум 160 МБ).",
		};
	}
	const kind = classifyNiftiFileName(fileName);
	if (kind === "nifti_gzip") {
		return {
			ok: false,
			code: "COMPRESSED_UNSUPPORTED",
			messageRu: "Распакуйте архив .nii.gz в обычный файл .nii и выберите его снова.",
		};
	}
	if (kind !== "nifti") {
		return {
			ok: false,
			code: "UNSUPPORTED_FORMAT",
			messageRu: "Выберите обезличенный файл 3D-объёма (.nii), выгруженный из этой студии.",
		};
	}
	try {
		const secondVolume = parseNifti1Volume(buffer);
		return runCompareVolumesCheck(baseVolume, secondVolume);
	} catch (err: unknown) {
		if (err instanceof Nifti1IoError) {
			clientLogger.warn("[cbctTools3DActions] Compare volume parse failed", { code: err.code, message: err.message });
			return {
				ok: false,
				code: err.code,
				messageRu: "Не удалось прочитать второй снимок. Проверьте, что файл не повреждён.",
			};
		}
		clientLogger.warn("[cbctTools3DActions] Unexpected compare volume error", err);
		return {
			ok: false,
			code: "COMPARE_ERROR",
			messageRu: "Не удалось сравнить снимки. Попробуйте выбрать файл ещё раз.",
		};
	}
}

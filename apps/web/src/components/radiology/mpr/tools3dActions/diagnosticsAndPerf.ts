/**
 * tools3dActions/diagnosticsAndPerf.ts — Layer 1 pure diagnostics, PII scrubbing,
 * performance timing telemetry, and FIFO diagnostic journal ring for CBCT 3D tools.
 * Zero runtime dependencies on sibling `tools3dActions/*` modules.
 */

import { sanitizePayload, sanitizeString } from "@dental/shared/logging";
import { scrubFrictionText } from "../../../../services/telemetry/zeroPhiFrictionTracker";
import {
	createDiagnosticJournalRing,
	type DiagnosticJournalEntry,
} from "../session/cbctSessionSidecar";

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
const cbct3dDiagnosticJournal = createDiagnosticJournalRing(200);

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

/** Internal sibling helper for fixed non-PHI action telemetry lines. */
export function appendCbct3DDiagnosticAction(message: string): void {
	cbct3dDiagnosticJournal.push("action", message);
}

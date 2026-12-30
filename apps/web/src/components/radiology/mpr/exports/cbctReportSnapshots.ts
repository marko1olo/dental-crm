/**
 * cbctReportSnapshots.ts — Хранилище и чистые операции над кадрами (`shots`) для отчёта КЛКТ А4.
 *
 * Переиспользует SSOT:
 * - `StudySnapshotShot` из `../session/cbctSessionSidecar` (только метаданные — без base64 в JSON).
 * - `captureCompressedCanvasDataUrl` и `captureSliceFromDOMOrRef` из `./cbctCanvasCapture`.
 * - `sanitizeReportImageUrl` из `../../cbctReportHtmlTemplate`.
 * - `formatInClinicTz`, `DEFAULT_CLINIC_TIMEZONE`, `isValidIanaTimeZone` из `@dental/shared/time/clinicTime`.
 */

import type React from "react";
import { generateUuidV7 } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { CbctReportGalleryShot } from "../../cbctExportEngine";
import { sanitizeReportImageUrl } from "../../cbctReportHtmlTemplate";
import type { StudySnapshotShot } from "../session/cbctSessionSidecar";
import { captureCompressedCanvasDataUrl, captureSliceFromDOMOrRef } from "./cbctCanvasCapture";
import { clientLogger } from "../../../../services/logging/clientLogger";

export const MAX_REPORT_SNAPSHOTS = 12;
export const MAX_SNAPSHOT_DATA_URL_BYTES = 350_000;
export const MAX_TOTAL_SNAPSHOTS_BYTES = 3_000_000;
export const MAX_SNAPSHOT_LABEL_CHARS = 80;
const MAX_CACHED_STUDIES = 4;

export type ReportShotViewport = StudySnapshotShot["viewport"];

export interface CbctReportShotItem extends StudySnapshotShot {
	readonly dataUrl: string;
	readonly included: boolean;
	readonly toothFdi?: string | null | undefined;
}

export interface AddReportSnapshotResult {
	readonly ok: boolean;
	readonly shots: readonly CbctReportShotItem[];
	readonly added?: CbctReportShotItem | undefined;
	readonly code?: "INVALID_IMAGE" | "LIMIT_REACHED" | "SHOT_TOO_LARGE" | "TOTAL_SIZE_LIMIT" | undefined;
	readonly messageRu?: string | undefined;
}

const VIEWPORT_LABEL_RU: Readonly<Record<ReportShotViewport, string>> = {
	axial: "Аксиальный срез",
	coronal: "Корональный срез",
	sagittal: "Сагиттальный срез",
	panoramic: "Панорама",
	cross_section: "Кросс-секция",
	volume3d: "3D-объём",
};

const PHONE_SCRUB_RE = /(?<!\d)(?:\+7|8)[\s\-()_]*\d{3}[\s\-()_]*\d{3}[\s\-()_]*\d{2}[\s\-()_]*\d{2}(?!\d)/g;
const SNILS_SCRUB_RE = /(?<!\d)\d{3}[-\s_]?\d{3}[-\s_]?\d{3}[-\s_]?\d{2}(?!\d)/g;

const PROTECTED_CLINICAL_WORDS = new Set([
	"аксиальный",
	"корональный",
	"сагиттальный",
	"панорама",
	"кросс",
	"секция",
	"срез",
	"объём",
	"объем",
	"зуб",
	"канал",
	"нерв",
	"кость",
	"имплант",
	"имплантат",
	"корень",
	"гребень",
	"пазуха",
	"внчс",
	"справа",
	"слева",
	"верхняя",
	"нижняя",
	"челюсть",
	"снимок",
	"контроль",
	"план",
]);

const studySnapshotsMemoryCache = new Map<string, readonly CbctReportShotItem[]>();

export function getViewportLabelRu(viewport: ReportShotViewport): string {
	return VIEWPORT_LABEL_RU[viewport] ?? "Срез КЛКТ";
}

export function resolveSnapshotTimezone(clinicTimezone?: string | null): string {
	const trimmed = clinicTimezone?.trim() ?? "";
	return trimmed && isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_CLINIC_TIMEZONE;
}

export function formatSnapshotTimestampInClinicTz(
	iso: string,
	clinicTimezone?: string | null,
): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "";
	return formatInClinicTz(parsed, resolveSnapshotTimezone(clinicTimezone), "DD.MM.YYYY HH:mm");
}

export function sanitizeShotLabelRu(raw: string): string {
	return raw
		.replace(/[\x00-\x1f\x7f]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_SNAPSHOT_LABEL_CHARS);
}

export function buildDefaultShotLabelRu(params: {
	readonly viewport: ReportShotViewport;
	readonly toothFdi?: string | null | undefined;
	readonly capturedAtIso: string;
	readonly clinicTimezone?: string | null | undefined;
}): string {
	const base = getViewportLabelRu(params.viewport);
	const cleanTooth = params.toothFdi?.trim();
	if (cleanTooth && /^\d{2}$/.test(cleanTooth)) {
		return sanitizeShotLabelRu(`${base} · зуб #${cleanTooth}`);
	}
	const stamp = formatSnapshotTimestampInClinicTz(params.capturedAtIso, params.clinicTimezone);
	return sanitizeShotLabelRu(stamp ? `${base} · ${stamp}` : base);
}

export function estimateDataUrlBytes(dataUrl: string): number {
	return dataUrl.length;
}

function makeShotId(capturedAtIso: string, indexHint: number): string {
	const ms = Date.parse(capturedAtIso);
	const stamp = Number.isFinite(ms) ? ms : Date.now();
	return `shot-${stamp}-${indexHint}-${generateUuidV7(stamp)}`;
}

export function addReportSnapshot(
	current: readonly CbctReportShotItem[],
	input: {
		readonly viewport: ReportShotViewport;
		readonly dataUrl: string;
		readonly labelRu?: string | undefined;
		readonly toothFdi?: string | null | undefined;
		readonly capturedAtIso?: string | undefined;
		readonly clinicTimezone?: string | null | undefined;
	},
): AddReportSnapshotResult {
	const safeUrl = sanitizeReportImageUrl(input.dataUrl);
	if (!safeUrl) {
		return {
			ok: false,
			shots: current,
			code: "INVALID_IMAGE",
			messageRu: "Не удалось сохранить кадр: изображение повреждено или не поддерживается.",
		};
	}

	if (current.length >= MAX_REPORT_SNAPSHOTS) {
		return {
			ok: false,
			shots: current,
			code: "LIMIT_REACHED",
			messageRu: `Достигнут лимит кадров для отчёта (${MAX_REPORT_SNAPSHOTS}). Удалите лишний кадр, чтобы добавить новый.`,
		};
	}

	const shotBytes = estimateDataUrlBytes(safeUrl);
	if (shotBytes > MAX_SNAPSHOT_DATA_URL_BYTES) {
		return {
			ok: false,
			shots: current,
			code: "SHOT_TOO_LARGE",
			messageRu: "Кадр слишком большой для памяти рабочей станции. Попробуйте меньшее окно просмотра.",
		};
	}

	const totalBytes = current.reduce((acc, item) => acc + estimateDataUrlBytes(item.dataUrl), 0);
	if (totalBytes + shotBytes > MAX_TOTAL_SNAPSHOTS_BYTES) {
		return {
			ok: false,
			shots: current,
			code: "TOTAL_SIZE_LIMIT",
			messageRu: "Превышен общий лимит памяти под кадры отчёта. Удалите ненужные кадры.",
		};
	}

	const capturedAtIso = input.capturedAtIso ?? new Date().toISOString();
	const id = makeShotId(capturedAtIso, current.length + 1);
	const rawLabel = input.labelRu !== undefined ? sanitizeShotLabelRu(input.labelRu) : "";
	const labelRu =
		rawLabel ||
		buildDefaultShotLabelRu({
			viewport: input.viewport,
			toothFdi: input.toothFdi,
			capturedAtIso,
			clinicTimezone: input.clinicTimezone,
		});

	const added: CbctReportShotItem = {
		id,
		labelRu,
		viewport: input.viewport,
		capturedAtIso,
		assetRef: `cbct-shot:${id}`,
		dataUrl: safeUrl,
		included: true,
		...(input.toothFdi ? { toothFdi: input.toothFdi.trim() } : {}),
	};

	return {
		ok: true,
		shots: [...current, added],
		added,
	};
}

export function renameReportSnapshot(
	current: readonly CbctReportShotItem[],
	id: string,
	nextLabel: string,
): readonly CbctReportShotItem[] {
	const cleaned = sanitizeShotLabelRu(nextLabel);
	return current.map((item) => {
		if (item.id !== id) return item;
		return {
			...item,
			labelRu: cleaned || getViewportLabelRu(item.viewport),
		};
	});
}

export function removeReportSnapshot(
	current: readonly CbctReportShotItem[],
	id: string,
): readonly CbctReportShotItem[] {
	return current.filter((item) => item.id !== id);
}

export function toggleReportSnapshotIncluded(
	current: readonly CbctReportShotItem[],
	id: string,
): readonly CbctReportShotItem[] {
	return current.map((item) => (item.id === id ? { ...item, included: !item.included } : item));
}

export function moveReportSnapshot(
	current: readonly CbctReportShotItem[],
	id: string,
	direction: "up" | "down",
): readonly CbctReportShotItem[] {
	const index = current.findIndex((item) => item.id === id);
	if (index < 0) return current;
	const targetIndex = direction === "up" ? index - 1 : index + 1;
	if (targetIndex < 0 || targetIndex >= current.length) return current;
	const copy = [...current];
	const currentItem = copy[index];
	const targetItem = copy[targetIndex];
	if (!currentItem || !targetItem) return current;
	copy[index] = targetItem;
	copy[targetIndex] = currentItem;
	return copy;
}

/** Extracts metadata-only snapshots for `CbctSessionSidecarV1` without inline base64 blobs. */
export function toSidecarSnapshots(
	current: readonly CbctReportShotItem[],
): StudySnapshotShot[] {
	return current.map(({ id, labelRu, viewport, capturedAtIso, assetRef }) => ({
		id,
		labelRu,
		viewport,
		capturedAtIso,
		assetRef,
	}));
}

function escapeRegExp(literal: string): string {
	return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scrubShotCaptionForAnonymization(
	rawLabel: string,
	patientDisplayName?: string | null,
): string {
	let result = rawLabel
		.replace(PHONE_SCRUB_RE, "[скрыто]")
		.replace(SNILS_SCRUB_RE, "[скрыто]");

	const fullName = patientDisplayName?.trim();
	if (fullName && fullName.length >= 2) {
		result = result.replace(new RegExp(escapeRegExp(fullName), "gi"), "[пациент]");
		const tokens = fullName
			.split(/[\s,.;:()]+/)
			.map((t) => t.trim())
			.filter((t) => t.length >= 3 && !PROTECTED_CLINICAL_WORDS.has(t.toLowerCase()));
		for (const token of tokens) {
			if (/^[А-ЯЁа-яёA-Za-z-]+$/.test(token)) {
				result = result.replace(new RegExp(escapeRegExp(token), "gi"), "[скрыто]");
			}
		}
	}
	return sanitizeShotLabelRu(result);
}

/**
 * Prepares checked report shots for `renderCbctReportHtml`, strictly validating URLs
 * and scrubbing patient identifiers when `isAnonymized` is enabled (152-ФЗ).
 */
export function resolveShotsForReport(
	current: readonly CbctReportShotItem[],
	options: {
		readonly isAnonymized?: boolean | undefined;
		readonly patientDisplayName?: string | null | undefined;
		readonly clinicTimezone?: string | null | undefined;
	} = {},
): CbctReportGalleryShot[] {
	const isAnon = Boolean(options.isAnonymized);
	const out: CbctReportGalleryShot[] = [];
	for (const item of current) {
		if (!item.included) continue;
		const safeUrl = sanitizeReportImageUrl(item.dataUrl);
		if (!safeUrl) continue;
		const labelRu = isAnon
			? scrubShotCaptionForAnonymization(item.labelRu, options.patientDisplayName)
			: sanitizeShotLabelRu(item.labelRu);
		out.push({
			id: item.id,
			labelRu: labelRu || getViewportLabelRu(item.viewport),
			viewport: item.viewport,
			capturedAtIso: isAnon ? "" : item.capturedAtIso,
			capturedAtLabel: isAnon
				? "[СКРЫТО]"
				: formatSnapshotTimestampInClinicTz(item.capturedAtIso, options.clinicTimezone),
			dataUrl: safeUrl,
		});
	}
	return out;
}

export function loadStudyReportSnapshots(scopeKey: string): readonly CbctReportShotItem[] {
	return studySnapshotsMemoryCache.get(scopeKey) ?? [];
}

export function saveStudyReportSnapshots(
	scopeKey: string,
	shots: readonly CbctReportShotItem[],
): void {
	if (!scopeKey) return;
	if (!studySnapshotsMemoryCache.has(scopeKey) && studySnapshotsMemoryCache.size >= MAX_CACHED_STUDIES) {
		const oldestKey = studySnapshotsMemoryCache.keys().next().value;
		if (oldestKey !== undefined) {
			studySnapshotsMemoryCache.delete(oldestKey);
		}
	}
	studySnapshotsMemoryCache.set(scopeKey, shots);
}

export function clearStudyReportSnapshots(scopeKey?: string): void {
	if (scopeKey) {
		studySnapshotsMemoryCache.delete(scopeKey);
		return;
	}
	studySnapshotsMemoryCache.clear();
}

export function captureViewportShotDataUrl(params: {
	readonly viewport: ReportShotViewport;
	readonly axialBaseCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly axialOverlayCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly coronalBaseCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly coronalOverlayCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly sagittalBaseCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly sagittalOverlayCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly panoBaseCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly panoOverlayCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly crossSectionBaseCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly crossSectionOverlayCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
}): string | null {
	let baseRef: React.RefObject<HTMLCanvasElement | null> | undefined;
	let overlayRef: React.RefObject<HTMLCanvasElement | null> | undefined;
	if (params.viewport === "axial") {
		baseRef = params.axialBaseCanvasRef;
		overlayRef = params.axialOverlayCanvasRef;
	} else if (params.viewport === "coronal") {
		baseRef = params.coronalBaseCanvasRef;
		overlayRef = params.coronalOverlayCanvasRef;
	} else if (params.viewport === "sagittal") {
		baseRef = params.sagittalBaseCanvasRef;
		overlayRef = params.sagittalOverlayCanvasRef;
	} else if (params.viewport === "panoramic") {
		baseRef = params.panoBaseCanvasRef;
		overlayRef = params.panoOverlayCanvasRef;
	} else {
		baseRef = params.crossSectionBaseCanvasRef;
		overlayRef = params.crossSectionOverlayCanvasRef;
	}

	const base = baseRef?.current ?? null;
	if (!base) {
		return captureSliceFromDOMOrRef(params.crossSectionBaseCanvasRef);
	}

	const overlay = overlayRef?.current ?? null;
	if (!overlay || typeof document === "undefined") {
		try {
			return captureCompressedCanvasDataUrl(base);
		} catch (err: unknown) {
			clientLogger.warn("[cbctReportSnapshots] Direct base canvas capture failed", err, {
				module: "cbctReportSnapshots",
			});
			return null;
		}
	}

	try {
		const width = Math.max(1, base.width || 512);
		const height = Math.max(1, base.height || 512);
		const maxEdge = 960;
		const scale = Math.max(width, height) > maxEdge ? maxEdge / Math.max(width, height) : 1;
		const composite = document.createElement("canvas");
		composite.width = Math.max(1, Math.round(width * scale));
		composite.height = Math.max(1, Math.round(height * scale));
		const ctx = composite.getContext("2d");
		if (!ctx) {
			return captureCompressedCanvasDataUrl(base);
		}
		ctx.fillStyle = "#090d16";
		ctx.fillRect(0, 0, composite.width, composite.height);
		ctx.drawImage(base, 0, 0, composite.width, composite.height);
		if (overlay.width > 0 && overlay.height > 0) {
			ctx.drawImage(overlay, 0, 0, composite.width, composite.height);
		}
		return captureCompressedCanvasDataUrl(composite);
	} catch (err: unknown) {
		clientLogger.warn("[cbctReportSnapshots] Composite viewport capture failed, falling back to base", err, {
			module: "cbctReportSnapshots",
		});
		try {
			return captureCompressedCanvasDataUrl(base);
		} catch (fallbackErr: unknown) {
			clientLogger.warn("[cbctReportSnapshots] Fallback base capture failed", fallbackErr, {
				module: "cbctReportSnapshots",
			});
			return null;
		}
	}
}

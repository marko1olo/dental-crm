/**
 * cbctLinksHelpers.ts — Чистые хелперы фильтрации, сортировки и форматирования
 * для панели «Связи» и встроенного 2D-сравнения внутри КЛКТ-студии.
 *
 * Переиспользует:
 * - `DEFAULT_CLINIC_TIMEZONE`, `formatInClinicTz`, `isValidIanaTimeZone` из `@dental/shared/time/clinicTime`
 * - `matchesTactileModality` из `../../radiologyPatientSearch/types`
 * - `is3DScanUrl` из `../../../lab/attachScanModules/labScanUrlUtils`
 */

import type { ImagingStudy } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
	type ClinicDateFormatPattern,
} from "@dental/shared/time/clinicTime";
import { is3DScanUrl } from "../../../lab/attachScanModules/labScanUrlUtils";
import { resolveStudyPreviewEndpoint } from "../../../imaging/studyPreviewResolver";
import { matchesTactileModality } from "../../radiologyPatientSearch/types";

export type CbctLinksXrayFilter = "all" | "rvg" | "opg" | "trg";

export type CbctLinksSectionKey = "xray2d" | "stl" | "compare" | "card";

export interface CbctLinksClassifiedStudies {
	readonly xray2d: readonly ImagingStudy[];
	readonly stl3d: readonly ImagingStudy[];
	readonly otherCbct: readonly ImagingStudy[];
}

export const CBCT_LINKS_FILTER_OPTIONS: ReadonlyArray<{
	readonly value: CbctLinksXrayFilter;
	readonly label: string;
	readonly testId: string;
}> = [
	{ value: "all", label: "Все", testId: "cbct-links-filter-all" },
	{ value: "rvg", label: "RVG", testId: "cbct-links-filter-rvg" },
	{ value: "opg", label: "ОПТГ", testId: "cbct-links-filter-opg" },
	{ value: "trg", label: "ТРГ", testId: "cbct-links-filter-trg" },
];

export const CBCT_LINKS_FDI_OPTIONS: ReadonlyArray<{
	readonly value: string;
	readonly label: string;
}> = [
	{ value: "", label: "Без зуба" },
	...[
		18, 17, 16, 15, 14, 13, 12, 11,
		21, 22, 23, 24, 25, 26, 27, 28,
		48, 47, 46, 45, 44, 43, 42, 41,
		31, 32, 33, 34, 35, 36, 37, 38,
	].map((fdi) => ({ value: String(fdi), label: `#${fdi}` })),
];

export function resolveClinicTimezone(tz: string | undefined): string {
	if (tz && isValidIanaTimeZone(tz)) return tz;
	return DEFAULT_CLINIC_TIMEZONE;
}

export function getStudyTimestampRaw(study: ImagingStudy): string | null {
	const raw = study.capturedAt || study.studyDate || null;
	if (!raw || raw.trim().length === 0) return null;
	return raw;
}

export function getStudyTimestampMs(study: ImagingStudy): number {
	const raw = getStudyTimestampRaw(study);
	if (!raw) return 0;
	const ms = new Date(raw).getTime();
	return Number.isFinite(ms) ? ms : 0;
}

export function formatStudyDateInClinicTz(
	study: Pick<ImagingStudy, "capturedAt" | "studyDate">,
	clinicTimezone: string | undefined,
	pattern: ClinicDateFormatPattern = "DD.MM.YYYY",
): string | null {
	const raw = study.capturedAt || study.studyDate;
	if (!raw || raw.trim().length === 0) return null;
	const parsed = new Date(raw);
	if (Number.isNaN(parsed.getTime())) return null;
	return formatInClinicTz(parsed, resolveClinicTimezone(clinicTimezone), pattern);
}

/**
 * Переводит эффективную дозу исследования из мЗв в мкЗв (1 мЗв = 1000 мкЗв).
 * Возвращает `null`, если реальной положительной дозы нет (никаких придуманных цифр).
 */
export function getStudyDoseMicroSv(
	study: Pick<ImagingStudy, "effectiveDoseMsv" | "doseMsv">,
): number | null {
	const candidate = study.effectiveDoseMsv ?? study.doseMsv;
	if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate <= 0) {
		return null;
	}
	return candidate * 1000;
}

export function formatDoseMicroSv(microSv: number): string {
	const rounded = microSv >= 10 ? Math.round(microSv) : Number(microSv.toFixed(1));
	return `${String(rounded).replace(".", ",")} мкЗв`;
}

export function isStlOrSurfaceScanStudy(study: ImagingStudy): boolean {
	const kindNorm = String(study.kind || "").toLowerCase();
	const modalityNorm = String(study.modality || "").toUpperCase();
	if (kindNorm === "scan_3d") return true;
	if (modalityNorm === "STL" || modalityNorm === "PLY" || modalityNorm === "OBJ") return true;
	if (is3DScanUrl(study.previewUrl) || is3DScanUrl(study.viewerUrl)) return true;
	if (/\.(stl|ply|obj)($|[?#])/i.test(study.title || "")) return true;
	return false;
}

export function getStudyModalityHint(study: ImagingStudy): string {
	return [study.kind, study.modality, study.title, study.seriesDescription]
		.filter((part): part is string => typeof part === "string" && part.trim().length > 0)
		.join(" ")
		.toLowerCase();
}

export function isCbctStudy(study: ImagingStudy): boolean {
	if (isStlOrSurfaceScanStudy(study)) return false;
	if (study.kind === "cbct") return true;
	const modality = String(study.modality || "").toLowerCase();
	return matchesTactileModality(modality, "cbct");
}

export function isRvgStudy(study: ImagingStudy): boolean {
	if (isStlOrSurfaceScanStudy(study) || isCbctStudy(study)) return false;
	if (study.kind === "periapical" || study.kind === "bitewing") return true;
	return matchesTactileModality(getStudyModalityHint(study), "periapical");
}

export function isOpgStudy(study: ImagingStudy): boolean {
	if (isStlOrSurfaceScanStudy(study) || isCbctStudy(study)) return false;
	if (study.kind === "opg") return true;
	const hint = getStudyModalityHint(study);
	return matchesTactileModality(hint, "opg") || hint.includes("optg") || hint.includes("оптг");
}

export function isTrgStudy(study: ImagingStudy): boolean {
	if (isStlOrSurfaceScanStudy(study) || isCbctStudy(study)) return false;
	if (study.kind === "ceph") return true;
	return matchesTactileModality(getStudyModalityHint(study), "ceph");
}

export function getStudyShortTypeLabel(study: ImagingStudy): string {
	if (isStlOrSurfaceScanStudy(study)) {
		const mod = String(study.modality || "").toUpperCase();
		if (mod === "STL" || mod === "PLY" || mod === "OBJ") return mod;
		return "3D-скан";
	}
	if (isCbctStudy(study)) return "КЛКТ";
	if (isTrgStudy(study)) return "ТРГ";
	if (isOpgStudy(study)) return "ОПТГ";
	if (isRvgStudy(study)) return "RVG";
	if (study.kind === "photo") return "Фото";
	return "Снимок";
}

export function normalizeToothFdiToken(raw: string | number | null | undefined): string | null {
	if (raw === null || raw === undefined) return null;
	const digits = String(raw).replace(/\D/g, "");
	if (digits.length !== 2) return null;
	return digits;
}

export function extractStudyToothTokens(toothCode: string | null | undefined): readonly string[] {
	if (!toothCode) return [];
	const parts = toothCode.split(/[\s,;+/]+/);
	const tokens: string[] = [];
	for (const part of parts) {
		const normalized = normalizeToothFdiToken(part);
		if (normalized && !tokens.includes(normalized)) {
			tokens.push(normalized);
		}
	}
	return tokens;
}

export function studyMatchesToothFdi(
	study: Pick<ImagingStudy, "toothCode">,
	activeToothFdi: string | number | null | undefined,
): boolean {
	const target = normalizeToothFdiToken(activeToothFdi);
	if (!target) return true;
	return extractStudyToothTokens(study.toothCode).includes(target);
}

export function classifyPatientStudiesForCbct(
	studies: readonly ImagingStudy[],
	currentStudyId?: string | null | undefined,
): CbctLinksClassifiedStudies {
	const sorted = [...studies].sort((a, b) => getStudyTimestampMs(b) - getStudyTimestampMs(a));
	const xray2d: ImagingStudy[] = [];
	const stl3d: ImagingStudy[] = [];
	const otherCbct: ImagingStudy[] = [];

	for (const study of sorted) {
		if (isStlOrSurfaceScanStudy(study)) {
			stl3d.push(study);
			continue;
		}
		if (isCbctStudy(study)) {
			if (!currentStudyId || study.id !== currentStudyId) {
				otherCbct.push(study);
			}
			continue;
		}
		if (isRvgStudy(study) || isOpgStudy(study) || isTrgStudy(study)) {
			xray2d.push(study);
		}
	}

	return { xray2d, stl3d, otherCbct };
}

export function filterXray2DStudies(
	studies: readonly ImagingStudy[],
	filter: CbctLinksXrayFilter,
	onlyActiveTooth: boolean,
	activeToothFdi: string | number | null | undefined,
): readonly ImagingStudy[] {
	const hasTargetTooth = normalizeToothFdiToken(activeToothFdi) !== null;
	return studies.filter((study) => {
		if (filter === "rvg" && !isRvgStudy(study)) return false;
		if (filter === "opg" && !isOpgStudy(study)) return false;
		if (filter === "trg" && !isTrgStudy(study)) return false;
		if (onlyActiveTooth && hasTargetTooth && !studyMatchesToothFdi(study, activeToothFdi)) {
			return false;
		}
		return true;
	});
}

export function resolveSyncStaticPreviewUrl(study: ImagingStudy): string | null {
	const raw = typeof study.previewUrl === "string" ? study.previewUrl.trim() : "";
	if (!raw) return null;
	if (raw.startsWith("blob:") || raw.startsWith("data:")) return raw;
	const resolved = resolveStudyPreviewEndpoint(study, raw);
	return resolved.isStatic ? resolved.endpoint : null;
}

export function buildStudyCaptionMeta(
	study: ImagingStudy,
	clinicTimezone: string | undefined,
): string {
	const parts: string[] = [getStudyShortTypeLabel(study)];
	const dateLabel = formatStudyDateInClinicTz(study, clinicTimezone, "DD.MM.YYYY");
	if (dateLabel) parts.push(dateLabel);
	const doseMicroSv = getStudyDoseMicroSv(study);
	if (doseMicroSv !== null) parts.push(formatDoseMicroSv(doseMicroSv));
	return parts.join(" · ");
}

export function isAbortLikeError(err: unknown): boolean {
	if (err instanceof DOMException && err.name === "AbortError") return true;
	if (err instanceof Error && err.name === "AbortError") return true;
	return false;
}

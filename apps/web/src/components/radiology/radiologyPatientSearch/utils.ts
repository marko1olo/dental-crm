/**
 * utils.ts — Layer 1: Чистые функции группировки и фильтрации визитов для рентгеновского архива.
 */

import {
	formatDateKeyInTimeZone,
	formatDateRu,
	normalizeDateOnlyString,
	resolveValidIanaTimeZone,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	type ImagingStudy,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	DEFAULT_VISIOGRAPHY_VISITS,
	matchesDatePreset,
	type ClinicalVisiographyVisit,
	type TactileDatePreset,
} from "./types";

export interface BuildVisiographyVisitsOptions {
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | undefined;
}

function resolveStudyDateKey(study: ImagingStudy, timeZone: string): string {
	if (typeof study.studyDate === "string" && study.studyDate.trim().length > 0) {
		const normalized = normalizeDateOnlyString(study.studyDate);
		if (normalized) return normalized;
		const parsedStudyDate = new Date(study.studyDate);
		if (!Number.isNaN(parsedStudyDate.getTime())) {
			return formatDateKeyInTimeZone(parsedStudyDate, timeZone);
		}
	}
	if (typeof study.capturedAt === "string" && study.capturedAt.trim().length > 0) {
		const parsedCapturedAt = new Date(study.capturedAt);
		if (!Number.isNaN(parsedCapturedAt.getTime())) {
			return formatDateKeyInTimeZone(parsedCapturedAt, timeZone);
		}
	}
	return "";
}

function readOptionalStudyDoctorName(study: ImagingStudy | undefined): string {
	if (!study || typeof study !== "object") return "Не указан";
	if (
		"doctorName" in study &&
		typeof study.doctorName === "string" &&
		study.doctorName.trim().length > 0
	) {
		return study.doctorName.trim();
	}
	if (
		"prescribedByName" in study &&
		typeof study.prescribedByName === "string" &&
		study.prescribedByName.trim().length > 0
	) {
		return study.prescribedByName.trim();
	}
	return "Не указан";
}

function resolveRelativeVisitLabel(
	dateKey: string,
	todayKey: string,
	yesterdayKey: string,
): string {
	if (!dateKey) return "Дата не указана";
	if (dateKey === todayKey) return "Сегодня (Текущий приём)";
	if (dateKey === yesterdayKey) return "Вчера";
	return "Архивный визит";
}

export function buildVisiographyVisitsList(
	studies?: readonly ImagingStudy[] | undefined,
	options?: BuildVisiographyVisitsOptions | undefined,
): readonly ClinicalVisiographyVisit[] {
	if (!studies || studies.length === 0) {
		return isDemoShowcaseMode() ? DEFAULT_VISIOGRAPHY_VISITS : [];
	}
	const effectiveTimeZone = resolveValidIanaTimeZone(options?.clinicTimezone);
	const referenceDate = options?.referenceDate ?? new Date();
	const todayKey = todayDateKeyInTimeZone(effectiveTimeZone, referenceDate);
	const yesterdayKey = shiftCalendarDay(todayKey, -1);

	const groups = new Map<string, ImagingStudy[]>();
	for (const s of studies) {
		const d = resolveStudyDateKey(s, effectiveTimeZone);
		let list = groups.get(d);
		if (!list) {
			list = [];
			groups.set(d, list);
		}
		list.push(s);
	}
	return Array.from(groups.entries())
		.map(([d, stList]) => {
			const leadStudy = stList[0];
			const resolvedDoctor = readOptionalStudyDoctorName(leadStudy);
			return {
				id: d ? `visit-${d}` : "visit-unknown-date",
				dateStr: d,
				displayDate: d ? formatDateRu(d, effectiveTimeZone) : "",
				relativeLabel: resolveRelativeVisitLabel(d, todayKey, yesterdayKey),
				doctorName: resolvedDoctor,
				specialty: "Стоматолог-терапевт",
				teeth: Array.from(
					new Set(
						stList
							.map((s) => s.toothCode)
							.filter((code): code is string => typeof code === "string" && code.length > 0),
					),
				),
				shotCount: stList.length,
				clinicalNote: leadStudy?.title || "Прицельная визиография RVG",
				previewThumbnails: stList
					.map((s) => s.previewUrl)
					.filter((url): url is string => typeof url === "string" && url.length > 0),
			};
		})
		.sort((a, b) => {
			if (!a.dateStr && b.dateStr) return 1;
			if (a.dateStr && !b.dateStr) return -1;
			return b.dateStr.localeCompare(a.dateStr);
		});
}

export function filterVisiographyVisits(
	visits: readonly ClinicalVisiographyVisit[],
	searchQuery: string,
	datePreset: TactileDatePreset,
	customDateFrom: string,
	customDateTo: string,
	options?: BuildVisiographyVisitsOptions | undefined,
): readonly ClinicalVisiographyVisit[] {
	const q = searchQuery.toLowerCase().trim();
	return visits.filter((v) => {
		if (
			!matchesDatePreset(
				v.dateStr,
				datePreset,
				customDateFrom,
				customDateTo,
				options?.referenceDate,
				options?.clinicTimezone,
			)
		) {
			return false;
		}
		if (!q) return true;
		return (
			v.teeth.some((t) => t.toLowerCase().includes(q)) ||
			v.doctorName.toLowerCase().includes(q) ||
			v.clinicalNote.toLowerCase().includes(q) ||
			v.displayDate.includes(q)
		);
	});
}

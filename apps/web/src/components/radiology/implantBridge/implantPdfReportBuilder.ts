/**
 * implantPdfReportBuilder.ts — генератор печатного протокола КЛКТ-планирования и отчёта PDF.
 * Mandate 8b: Модульность, строго < 120 строк.
 * Mandate 8e: Doctor Autonomy (печать в любой момент, экономия тонера).
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import {
	type AlveolarRidgeEnvelope,
	auditAlveolarBoneContainment,
	generateForm043CbctDiary,
} from "../implantSafetyEngine";
import { buildCbctReportData, openCbctReportPrintWindow } from "../cbctExportEngine";
import type { ExportPdfReportParams } from "./implantBridgeTypes";

export function resolveImplantPdfStudyDate(
	studyDate: string | null | undefined,
	clinicTimezone?: string | null | undefined,
	now: Date | string | number = new Date(),
): string {
	const existing = studyDate?.trim();
	if (existing) return existing;
	const trimmed = clinicTimezone?.trim() ?? "";
	const tz = trimmed && isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_CLINIC_TIMEZONE;
	return formatInClinicTz(now, tz, "DD.MM.YYYY");
}

/**
 * Экспорт протокола КЛКТ-планирования в печатный вид / PDF (A4)
 */
export function exportPdfImplantReport(params: ExportPdfReportParams): void {
	let derivedEnvelope: AlveolarRidgeEnvelope | undefined = params.envelope ?? undefined;
	let effectiveRidgeHeightMm: number | null =
		typeof params.ridgeHeightMm === "number" ? params.ridgeHeightMm : null;
	let effectiveRidgeWidthMm: number | null =
		typeof params.ridgeWidthMm === "number" ? params.ridgeWidthMm : null;

	if (params.activeCaliper) {
		const cal = params.activeCaliper;
		effectiveRidgeHeightMm = cal.heightMm;
		effectiveRidgeWidthMm = cal.crestWidthMm;
		derivedEnvelope = {
			crestPoint: cal.crestPoint,
			basePoint: cal.basePoint,
			buccalCrestPoint: cal.crestWidthLeft ?? { x: cal.crestPoint.x - cal.crestWidthMm / 2, y: cal.crestPoint.y },
			lingualCrestPoint: cal.crestWidthRight ?? { x: cal.crestPoint.x + cal.crestWidthMm / 2, y: cal.crestPoint.y },
			ridgeWidthMm: cal.crestWidthMm,
			ridgeHeightMm: cal.heightMm,
		};
	} else if (!derivedEnvelope && effectiveRidgeHeightMm !== null && effectiveRidgeWidthMm !== null) {
		derivedEnvelope = {
			crestPoint: { x: 0, y: 0 },
			basePoint: { x: 0, y: effectiveRidgeHeightMm },
			buccalCrestPoint: { x: -effectiveRidgeWidthMm / 2, y: 0 },
			lingualCrestPoint: { x: effectiveRidgeWidthMm / 2, y: 0 },
			ridgeWidthMm: effectiveRidgeWidthMm,
			ridgeHeightMm: effectiveRidgeHeightMm,
		};
	}

	const containment = derivedEnvelope
		? auditAlveolarBoneContainment(params.currentImplantPose, derivedEnvelope)
		: undefined;

	const resolvedClinicName = params.clinicName?.trim() || "Стоматологическая клиника";

	const diaryText = generateForm043CbctDiary({
		toothFdi: params.targetTooth,
		implantPose: params.currentImplantPose,
		canal: params.currentCanal,
		envelope: derivedEnvelope ?? null,
		huSampling: params.huSamplingResult,
		patientName: params.patientDisplayName,
		clinicName: resolvedClinicName,
	});

	const reportData = buildCbctReportData({
		patientName: params.patientDisplayName,
		clinicName: resolvedClinicName,
		doctorName: params.study?.doctorName ? `Врач: ${params.study.doctorName}` : "Лечащий врач-стоматолог",
		studyDate: resolveImplantPdfStudyDate(params.study?.studyDate, params.clinicTimezone),
		targetToothFdi: params.targetTooth,
		implantPose: params.currentImplantPose,
		mischResult: params.mischClassification,
		huSampling: params.huSamplingResult,
		ridgeHeightMm: effectiveRidgeHeightMm,
		ridgeWidthMm: effectiveRidgeWidthMm,
		containment,
		nerveSafety: params.nerveAuditResult,
		...(params.galleryShots && params.galleryShots.length > 0 ? { galleryShots: params.galleryShots } : {}),
		...(params.isAnonymized !== undefined ? { isAnonymized: params.isAnonymized } : {}),
		...(params.clinicTimezone !== undefined ? { clinicTimezone: params.clinicTimezone } : {}),
		diary043Text: diaryText,
		tonerSaving: true,
	});

	openCbctReportPrintWindow(reportData, {
		tonerSaving: true,
		...(params.isAnonymized !== undefined ? { isAnonymized: params.isAnonymized } : {}),
	});
	const toothLabel = Number.isFinite(params.targetTooth) && params.targetTooth > 0
		? `зуба #${params.targetTooth}`
		: "не указанного зуба";
	showToast(
		`Протокол КЛКТ-планирования для ${toothLabel} сформирован для печати / PDF (A4)`,
		"success",
	);
}

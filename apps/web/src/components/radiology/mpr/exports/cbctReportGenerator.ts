/**
 * DENTE CRM — CBCT Laboratory Order, PDF Report & 300 DPI Export Engine
 * Generates CAD/CAM surgical guide lab drafts, Misch bone density PDF summaries, and print-ready HD snapshots.
 * Standards: Mandate 8b (Sweet Spot 140-180 lines), Mandate 8e (Doctor Autonomy).
 */

import type React from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { showToast } from "../../../GlobalToast";
import type { DentalLabOrderData } from "../../../lab/labMath";
import { buildPendingLabOrderDraftStorageKey } from "../../../lab/labStorageKeys";
import type { VirtualImplantSpec, CrossSectionImplantPose, MandibularCanalCrossSection, NerveSafetyAuditResult } from "../../implantSafetyEngine";
import type { HUZoneSampling, MischClassificationResult } from "../../boneDensityMischMath";
import type { CrossSectionSliceData } from "../../dentalCurveEngine";
import type { AlveolarRidgeCaliperMeasurement } from "../../cbctCaliperNerveMath";
import type { RadiologyStudy } from "../../types";
import { exportPdfImplantReport } from "../../ctImplantIntegrationBridge";
import { exportCleanViewportSnapshot } from "../../cbctSnapshotExportMath";
import { captureSliceFromDOMOrRef } from "./cbctCanvasCapture";
import {
	normalizeCbctPatientId,
	rememberPendingLabOrderDraft,
	stripBase64DataImageUrl,
} from "./cbctAttachmentMemoryStore";
import { resolveShotsForReport, type CbctReportShotItem } from "./cbctReportSnapshots";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { FALLBACK_SURGICAL_GUIDE_LAB_RUB } from "../../radiologyPriceFallback";

export interface CbctReportGeneratorParams {
	readonly patientId?: string | undefined;
	readonly patientDisplayName: string;
	readonly isAnonymized: boolean;
	readonly study?: RadiologyStudy | null | undefined;
	readonly activeCrossSection: CrossSectionSliceData | null;
	readonly activeCaliper?: AlveolarRidgeCaliperMeasurement | null | undefined;
	readonly effectiveRidgeHeightMm: number | null;
	readonly effectiveRidgeWidthMm: number | null;
	readonly currentImplantSpec: VirtualImplantSpec;
	readonly currentImplantPose: CrossSectionImplantPose;
	readonly currentCanal: MandibularCanalCrossSection | null;
	readonly implantAngulationDeg: number;
	readonly displayBoneClass: string;
	readonly displayMeanHU: number | null;
	readonly displayNerveClearanceMm: number | null;
	readonly displayTorque: string;
	readonly displayDrillingProtocol: string;
	readonly nerveAuditResult: NerveSafetyAuditResult;
	readonly huSamplingResult: HUZoneSampling;
	readonly mischClassification: MischClassificationResult;
	readonly onOpenLabOrder?: ((draft: DentalLabOrderData) => void) | undefined;
	readonly crossSectionCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
	readonly reportShots?: readonly CbctReportShotItem[] | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly clinicName?: string | undefined;
}

/**
 * Creates a CAD/CAM surgical guide order draft for dental laboratory with attached CBCT slice.
 */
export function executeExportToLab(params: CbctReportGeneratorParams): DentalLabOrderData {
	const {
		patientId,
		patientDisplayName,
		study,
		activeCrossSection,
		currentImplantSpec,
		implantAngulationDeg,
		effectiveRidgeHeightMm,
		effectiveRidgeWidthMm,
		displayBoneClass,
		displayMeanHU,
		displayNerveClearanceMm,
		displayTorque,
		displayDrillingProtocol,
		huSamplingResult,
		mischClassification,
		crossSectionCanvasRef,
		onOpenLabOrder,
	} = params;

	const parsedTooth = activeCrossSection?.nearestToothFdi
		? Number.parseInt(activeCrossSection.nearestToothFdi, 10)
		: Number.NaN;
	const hasTooth = Number.isFinite(parsedTooth) && parsedTooth > 0;
	const targetTooth = hasTooth ? parsedTooth : 0;
	const toothLabelText = hasTooth ? `зуб #${targetTooth}` : "зуб не указан";
	const isMaxilla = hasTooth && targetTooth < 30;
	const effectivePatientId = normalizeCbctPatientId(patientId);
	const sliceDataUrl = captureSliceFromDOMOrRef(crossSectionCanvasRef);

	const hStr = typeof effectiveRidgeHeightMm === "number" ? `H=${effectiveRidgeHeightMm.toFixed(1)} мм` : "H: —";
	const wStr = typeof effectiveRidgeWidthMm === "number" ? `W=${effectiveRidgeWidthMm.toFixed(1)} мм` : "W: —";
	const nerveStr = displayNerveClearanceMm !== null ? `${displayNerveClearanceMm.toFixed(1)} мм` : "не определена";
	const hasMeanHu = displayMeanHU !== null && Number.isFinite(displayMeanHU);
	const densitySummary = hasMeanHu
		? `${displayBoneClass && displayBoneClass !== "—" ? `${displayBoneClass} ` : ""}(${Math.round(displayMeanHU)} HU)`
		: (huSamplingResult.status === "measured"
				? `${displayBoneClass && displayBoneClass !== "—" ? `${displayBoneClass} ` : ""}(${Math.round(huSamplingResult.overallMeanHU)} HU)`
				: "не измерялась");

	const clinicalNotes =
		`3D КЛКТ-планирование навигационного хирургического шаблона (${toothLabelText}):\n` +
		`• Имплантационная система: ${currentImplantSpec.brandName} (Ø${currentImplantSpec.diameterMm} × ${currentImplantSpec.lengthMm} мм, угол наклона: ${implantAngulationDeg.toFixed(1)}°)\n` +
		`• Костный гребень: ${hStr}, ${wStr}\n` +
		`• Плотность костной ткани: ${densitySummary}\n` +
		`• Безопасный зазор до IAN / синуса: ${nerveStr}\n` +
		`• Хирургический протокол: ${mischClassification?.clinicalDrillingRecommendation || displayDrillingProtocol}\n` +
		`• Ожидаемый торк: ${displayTorque}`;

	const labDraft: DentalLabOrderData = {
		id: `lab-cbct-guide-${hasTooth ? targetTooth : "unassigned"}-${Date.now()}`,
		patientId: effectivePatientId,
		patientName: patientDisplayName,
		doctorId: study?.doctorId ?? null,
		doctorName: study?.doctorName ?? null,
		toothFdi: hasTooth ? String(targetTooth) : "",
		selectedTeeth: hasTooth ? [targetTooth] : [],
		jawScope: isMaxilla ? "upper" : "lower",
		constructionType: "surgical_guide",
		material: "Биосовместимый фотополимер (Surgical Guide 3D Resin)",
		impressionType: "cbct_dicom",
		clinicalNotes,
		attachedImageUrl: sliceDataUrl,
		status: "draft",
		// FALLBACK_UNTIL_PRICEBOOK: наряд ЗТЛ — не позиция 804н, кода в прайс-листе нет;
		// фолбэк 7500 ₽ — в radiologyPriceFallback.ts (до появления позиции в прайс-листе).
		priceRub: FALLBACK_SURGICAL_GUIDE_LAB_RUB,
		createdAt: new Date().toISOString(),
	};

	if (typeof window !== "undefined") {
		try {
			rememberPendingLabOrderDraft(labDraft);
			const storageSafeDraft: DentalLabOrderData = {
				...labDraft,
				attachedImageUrl: stripBase64DataImageUrl(labDraft.attachedImageUrl),
			};
			window.localStorage.setItem(buildPendingLabOrderDraftStorageKey(), JSON.stringify(storageSafeDraft));
			emitClinicEvent("lab:open-order", labDraft);
		} catch (err: unknown) {
			clientLogger.warn("[cbctReportGenerator] Failed to save pending lab order draft", err, {
				module: "cbctReportGenerator",
			});
			showToast("Не удалось сохранить черновик наряда локально. Наряд открыт напрямую.", "warning");
		}
	}

	if (onOpenLabOrder) {
		onOpenLabOrder(labDraft);
	}

	showToast(
		`Наряд ЗТЛ на хирургический навигационный шаблон (${toothLabelText}) сформирован с КЛКТ-данными и срезом!`,
		"success",
		4500,
	);

	return labDraft;
}

/**
 * Generates printable PDF implant report with Misch bone density and alveolar caliper measurements.
 */
export function executeExportPdfReport(params: CbctReportGeneratorParams): void {
	const parsedTooth = params.activeCrossSection?.nearestToothFdi
		? Number.parseInt(params.activeCrossSection.nearestToothFdi, 10)
		: Number.NaN;
	const targetTooth = Number.isFinite(parsedTooth) && parsedTooth > 0 ? parsedTooth : 0;
	const galleryShots = resolveShotsForReport(params.reportShots ?? [], {
		isAnonymized: params.isAnonymized,
		patientDisplayName: params.patientDisplayName,
		clinicTimezone: params.clinicTimezone,
	});
	exportPdfImplantReport({
		targetTooth,
		currentImplantPose: params.currentImplantPose,
		currentCanal: params.currentCanal,
		huSamplingResult: params.huSamplingResult,
		patientDisplayName: params.isAnonymized ? "АНОНИМИЗИРОВАН (152-ФЗ / КОНСИЛИУМ)" : params.patientDisplayName,
		study: params.study,
		mischClassification: params.mischClassification,
		nerveAuditResult: params.nerveAuditResult,
		activeCaliper: params.activeCaliper,
		ridgeHeightMm: params.effectiveRidgeHeightMm,
		ridgeWidthMm: params.effectiveRidgeWidthMm,
		galleryShots,
		isAnonymized: params.isAnonymized,
		clinicTimezone: params.clinicTimezone,
		...(params.clinicName !== undefined ? { clinicName: params.clinicName } : {}),
	});
}

export function resolveCbctStudyDateLabel(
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
 * Exports clean diagnostic viewport snapshot at 300 DPI resolution.
 */
export async function executeExport300DpiSnapshot(
	params: CbctReportGeneratorParams,
	canvas?: HTMLCanvasElement | null,
	title = "КЛКТ Срез (300 DPI)",
): Promise<void> {
	if (!canvas) {
		showToast("Холст среза не найден для экспорта", "error");
		return;
	}

	const parsedTooth = params.activeCrossSection?.nearestToothFdi
		? Number.parseInt(params.activeCrossSection.nearestToothFdi, 10)
		: Number.NaN;
	const targetTooth = Number.isFinite(parsedTooth) && parsedTooth > 0 ? parsedTooth : 0;
	const spacing = 0.4;
	const dataUrl = await exportCleanViewportSnapshot(canvas, title, spacing, {
		patientName: params.isAnonymized ? "АНОНИМИЗИРОВАН (152-ФЗ)" : params.patientDisplayName,
		studyDate: params.isAnonymized
			? "[СКРЫТО]"
			: resolveCbctStudyDateLabel(params.study?.studyDate, params.clinicTimezone),
		targetToothFdi: targetTooth,
		isAnonymized: params.isAnonymized,
		targetDpi: 300,
		fov: "8×8 см",
		cleanForReport: true,
	});

	if (typeof window !== "undefined" && typeof document !== "undefined") {
		const link = document.createElement("a");
		link.href = dataUrl;
		link.download = `CBCT_Snapshot_300DPI_${params.isAnonymized ? "ANONYMIZED" : params.patientDisplayName.replace(/\s+/g, "_")}_${targetTooth > 0 ? `FDI${targetTooth}` : "no_tooth"}.png`;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
	}

	showToast("Снимок 300 DPI сохранён", "success");
}

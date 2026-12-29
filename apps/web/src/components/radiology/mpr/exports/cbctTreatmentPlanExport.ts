/**
 * DENTE CRM — CBCT Treatment Plan & Visit Diary Export Handlers
 * Standards: Mandate 8b (Sweet Spot 180-240 lines), Mandate 8e (Doctor Autonomy), Mandate 8x/8ap (Pure clinical terms).
 */

import type React from "react";
import { kopecksToRubles } from "@dental/shared";
import { showToast } from "../../../GlobalToast";
import type { TreatmentPlanItem } from "../../../treatment-plans/types";
import {
	buildImplantProstheticSuite,
	type VirtualImplantSpec,
	type NerveSafetyAuditResult,
} from "../../implantSafetyEngine";
import type { HUZoneSampling, MischClassificationResult } from "../../boneDensityMischMath";
import type { CrossSectionSliceData } from "../../dentalCurveEngine";
import type { AlveolarRidgeCaliperMeasurement } from "../../cbctCaliperNerveMath";
import type { RadiologyStudy } from "../../types";
import {
	addCbctServiceToTreatmentPlan,
	addCbctSurgicalToVisitFinance,
	exportImplantToScheduleDraft,
	exportImplantToVisitDiary,
	savePersistedCustomPlanItem,
	updateOdontogramToothToPlannedImplant,
} from "../../ctImplantIntegrationBridge";
import { captureSliceFromDOMOrRef } from "./cbctCanvasCapture";
import {
	normalizeCbctPatientId,
	rememberCbctEmrAttachment,
	rememberCbctPlanAttachment,
	stripBase64DataImageUrl,
} from "./cbctAttachmentMemoryStore";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { buildOrgScopedStorageKey } from "../../../../lib/orgScope";
import { clientLogger } from "../../../../services/logging/clientLogger";

export interface CbctTreatmentPlanExportParams {
	readonly patientId?: string | undefined;
	readonly patientDisplayName: string;
	readonly study?: RadiologyStudy | null | undefined;
	readonly activeCrossSection: CrossSectionSliceData | null;
	readonly activeCaliper?: AlveolarRidgeCaliperMeasurement | null | undefined;
	readonly effectiveRidgeHeightMm: number | null;
	readonly effectiveRidgeWidthMm: number | null;
	readonly currentImplantSpec: VirtualImplantSpec;
	readonly implantAngulationDeg: number;
	readonly displayBoneClass: string;
	readonly displayMeanHU: number | null;
	readonly displayNerveClearanceMm: number | null;
	readonly displayTorque: string;
	readonly displayDrillingProtocol: string;
	readonly nerveAuditResult: NerveSafetyAuditResult;
	readonly huSamplingResult: HUZoneSampling;
	readonly mischClassification: MischClassificationResult;
	readonly onApplyToPlan?: ((item: TreatmentPlanItem) => void) | undefined;
	readonly onApplyToDiary?: ((summary: string) => void) | undefined;
	readonly crossSectionCanvasRef?: React.RefObject<HTMLCanvasElement | null> | undefined;
}

/**
 * Exports complete 3-position implant suite (fixture + healing abutment + custom crown) to patient's treatment plan.
 */
export function executeExportToPlan(params: CbctTreatmentPlanExportParams): void {
	const {
		patientId,
		activeCrossSection,
		currentImplantSpec,
		effectiveRidgeHeightMm,
		effectiveRidgeWidthMm,
		displayBoneClass,
		displayMeanHU,
		displayNerveClearanceMm,
		displayTorque,
		displayDrillingProtocol,
		huSamplingResult,
		mischClassification,
		onApplyToPlan,
		crossSectionCanvasRef,
	} = params;

	const parsedTooth = activeCrossSection?.nearestToothFdi
		? Number.parseInt(activeCrossSection.nearestToothFdi, 10)
		: Number.NaN;
	if (!Number.isFinite(parsedTooth) || parsedTooth <= 0) {
		showToast("Выберите зуб на срезе перед добавлением имплантата в план лечения", "warning");
		return;
	}
	const targetTooth = parsedTooth;
	const isMaxilla = targetTooth < 30;
	const anatomyLabel = isMaxilla ? "пазухи" : "канала IAN";
	const nerveStatus =
		displayNerveClearanceMm !== null
			? `дистанция до ${anatomyLabel}: ${displayNerveClearanceMm.toFixed(1)} мм`
			: "дистанция не определена";
	const ridgeHStr =
		typeof effectiveRidgeHeightMm === "number"
			? `H=${effectiveRidgeHeightMm.toFixed(1)} мм`
			: "H: —";
	const ridgeWStr =
		typeof effectiveRidgeWidthMm === "number"
			? `W=${effectiveRidgeWidthMm.toFixed(1)} мм`
			: "W: —";

	const clinicalRationale =
		`КЛКТ-планирование (зуб #${targetTooth}): гребень ${ridgeHStr}, ${ridgeWStr}. ` +
		(displayMeanHU !== null && Number.isFinite(displayMeanHU)
			? `Плотность кости: Misch ${displayBoneClass} (${Math.round(displayMeanHU)} HU). `
			: huSamplingResult.status === "measured"
				? `Плотность кости: Misch ${displayBoneClass} (гребень ${Math.round(huSamplingResult.coronalCrestalHU)} HU, тело ${Math.round(huSamplingResult.trabecularCoreHU)} HU, апекс ${Math.round(huSamplingResult.apicalBaseHU)} HU, среднее ${Math.round(huSamplingResult.overallMeanHU)} HU). `
				: "Плотность кости: не измерялась. ") +
		`${nerveStatus}. Протокол: ${mischClassification?.clinicalDrillingRecommendation || displayDrillingProtocol}. Ожидаемый торк: ${displayTorque}.`;

	const sliceDataUrl = captureSliceFromDOMOrRef(crossSectionCanvasRef);
	const suite = buildImplantProstheticSuite(currentImplantSpec, targetTooth, clinicalRationale);

	const planItems: TreatmentPlanItem[] = suite.suiteItems.map((item, idx) => ({
		id: `plan-implant-suite-${targetTooth}-${idx}-${Date.now()}`,
		toothNumber: targetTooth,
		serviceCode: item.code804n || `IMPLANT-${targetTooth}-${idx}`,
		code804n: item.code804n,
		name: item.name,
		category: item.category,
		priceRub: item.priceRub ?? 0,
		unitPriceRub: item.priceRub ?? 0,
		discountRub: 0,
		quantity: 1,
		phase: item.phase,
		stageKind: item.stageKind,
		isAuto: false,
		fromCatalog: item.fromCatalog ?? false,
		isDraft: item.priceRub === null,
		requiresManualPricing: item.priceRub === null,
		materials: item.materials,
		clinicalRationale: item.clinicalRationale,
	}));

	const cleanPatientId = normalizeCbctPatientId(patientId);
	if (cleanPatientId && typeof window !== "undefined") {
		for (const pItem of planItems) {
			savePersistedCustomPlanItem(cleanPatientId, pItem);
		}

		if (sliceDataUrl) {
			try {
				const planAttachment = {
					id: `plan-cbct-slice-${targetTooth}-${Date.now()}`,
					patientId: cleanPatientId,
					toothNumber: targetTooth,
					title: `КЛКТ срез для хирургического этапа (зуб #${targetTooth})`,
					sliceUrl: sliceDataUrl,
					capturedAt: new Date().toISOString(),
					implantInfo: `${currentImplantSpec.brandName} Ø${currentImplantSpec.diameterMm}x${currentImplantSpec.lengthMm}`,
				};
				// Полное превью среза храним в ограниченном памяти-буфере сессии, в localStorage — только метаданные (0 base64 / QuotaExceededError)
				rememberCbctPlanAttachment(cleanPatientId, planAttachment);
				const attachKey = buildOrgScopedStorageKey(`dente_patient_treatment_plan_attachments_${cleanPatientId}`);
				const existingAttachRaw = window.localStorage.getItem(attachKey);
				const parsedExisting: unknown = existingAttachRaw ? JSON.parse(existingAttachRaw) : [];
				const existingAttaches = Array.isArray(parsedExisting) ? parsedExisting : [];
				existingAttaches.push({
					...planAttachment,
					sliceUrl: stripBase64DataImageUrl(planAttachment.sliceUrl),
				});
				window.localStorage.setItem(attachKey, JSON.stringify(existingAttaches));
				emitClinicEvent("treatment-plan:attachment-added", planAttachment);
			} catch (err) {
				clientLogger.warn("[cbctTreatmentPlanExport] Failed to save plan slice attachment", err);
				showToast("Не удалось сохранить срез КЛКТ к плану лечения. Попробуйте ещё раз.", "warning");
			}
		}
	}

	updateOdontogramToothToPlannedImplant(targetTooth);

	if (typeof window !== "undefined") {
		for (const pItem of planItems) {
			try {
				emitClinicEvent("treatment-plan:add-item", {
							item: pItem,
							toothNumber: targetTooth,
							patientId: cleanPatientId || undefined,
							sliceDataUrl,
						});
			} catch (err) {
				clientLogger.warn("[cbctTreatmentPlanExport] Failed to emit treatment-plan:add-item", err);
			}
		}
	}

	if (onApplyToPlan && planItems[0]) {
		onApplyToPlan(planItems[0]);
	}

	if (suite.totalPriceRub !== null && suite.implantPriceKopecks !== null) {
		const totalRub = suite.totalPriceRub.toLocaleString("ru-RU");
		showToast(
			`Хирургический этап #${targetTooth} со срезом КЛКТ: имплантат (${kopecksToRubles(suite.implantPriceKopecks).toLocaleString("ru-RU")} ₽) + формирователь + абатмент = ${totalRub} ₽ добавлен в план лечения!`,
			"success",
			5000,
		);
	} else {
		showToast(
			`Хирургический этап #${targetTooth} со срезом КЛКТ добавлен в план лечения — цены из прейскуранта не заданы`,
			"success",
			5000,
		);
	}
}

/**
 * Exports implant parameters as a drafted slot into appointment scheduling.
 */
export function executeExportToSchedule(params: CbctTreatmentPlanExportParams): void {
	const parsedTooth = params.activeCrossSection?.nearestToothFdi
		? Number.parseInt(params.activeCrossSection.nearestToothFdi, 10)
		: Number.NaN;
	if (!Number.isFinite(parsedTooth) || parsedTooth <= 0) {
		showToast("Выберите зуб на срезе перед созданием черновика записи", "warning");
		return;
	}
	const targetTooth = parsedTooth;
	exportImplantToScheduleDraft({
		patientId: params.patientId,
		patientName: params.patientDisplayName,
		toothFdi: targetTooth,
		implantSpec: params.currentImplantSpec,
		angulationDeg: params.implantAngulationDeg,
		ridgeHeightMm: params.effectiveRidgeHeightMm,
		ridgeWidthMm: params.effectiveRidgeWidthMm,
		mischClass: params.displayBoneClass,
		meanHU: params.displayMeanHU,
		nerveClearanceMm: params.displayNerveClearanceMm,
		recommendedTorqueNcm: params.displayTorque,
		drillingProtocol: params.displayDrillingProtocol,
	});
}

/**
 * Exports clinical protocol and diagnostic slice to patient's Electronic Medical Record & Visit Diary.
 */
export function executeExportToEmr(params: CbctTreatmentPlanExportParams): void {
	const {
		patientId,
		patientDisplayName,
		study,
		activeCrossSection,
		currentImplantSpec,
		implantAngulationDeg,
		effectiveRidgeHeightMm,
		effectiveRidgeWidthMm,
		activeCaliper,
		displayBoneClass,
		displayMeanHU,
		displayNerveClearanceMm,
		displayTorque,
		displayDrillingProtocol,
		nerveAuditResult,
		huSamplingResult,
		mischClassification,
		crossSectionCanvasRef,
		onApplyToDiary,
	} = params;

	const parsedTooth = activeCrossSection?.nearestToothFdi
		? Number.parseInt(activeCrossSection.nearestToothFdi, 10)
		: Number.NaN;
	if (!Number.isFinite(parsedTooth) || parsedTooth <= 0) {
		showToast("Выберите зуб на срезе перед сохранением протокола в медкарту", "warning");
		return;
	}
	const targetTooth = parsedTooth;
	const cleanPatientId = normalizeCbctPatientId(patientId);
	const sliceDataUrl = captureSliceFromDOMOrRef(crossSectionCanvasRef);

	const measuredMeanHu =
		displayMeanHU !== null && Number.isFinite(displayMeanHU)
			? Math.round(displayMeanHU)
			: huSamplingResult.status === "measured"
				? Math.round(huSamplingResult.overallMeanHU)
				: null;
	if (sliceDataUrl && typeof window !== "undefined") {
		try {
			const emrAttachment = {
				id: `emr-cbct-slice-${targetTooth}-${Date.now()}`,
				patientId: cleanPatientId,
				patientName: patientDisplayName,
				title: `КЛКТ срез (300 DPI) — планирование имплантата #${targetTooth} (${currentImplantSpec.brandName} Ø${currentImplantSpec.diameterMm}x${currentImplantSpec.lengthMm})`,
				kind: "cbct" as const,
				toothCode: String(targetTooth),
				teethFdi: [String(targetTooth)],
				previewUrl: sliceDataUrl,
				viewerUrl: sliceDataUrl,
				capturedAt: new Date().toISOString(),
				effectiveDoseMicrosv: 15,
				status: "available",
				notes: `Плотность ${measuredMeanHu !== null ? `${displayBoneClass} (${measuredMeanHu} HU)` : "не измерялась"}, зазор до канала: ${displayNerveClearanceMm ?? "—"} мм`,
			};

			if (cleanPatientId) {
				rememberCbctEmrAttachment(cleanPatientId, emrAttachment);
				const storageKey = buildOrgScopedStorageKey(`dente_patient_emr_attachments_${cleanPatientId}`);
				const existingRaw = window.localStorage.getItem(storageKey);
				const parsedExisting: unknown = existingRaw ? JSON.parse(existingRaw) : [];
				const existing = Array.isArray(parsedExisting) ? parsedExisting : [];
				existing.push({
					...emrAttachment,
					previewUrl: stripBase64DataImageUrl(emrAttachment.previewUrl),
					viewerUrl: stripBase64DataImageUrl(emrAttachment.viewerUrl),
				});
				window.localStorage.setItem(storageKey, JSON.stringify(existing));
			}

			emitClinicEvent("radiology:add-imaging-study", emrAttachment);
			emitClinicEvent("emk:attachment", emrAttachment);
		} catch (err) {
			clientLogger.warn("[cbctTreatmentPlanExport] Failed to save EMR slice attachment", err);
			showToast("Не удалось прикрепить метаданные среза КЛКТ к медкарте.", "warning");
		}
	}

	exportImplantToVisitDiary(
		{
			patientId,
			patientName: patientDisplayName,
			doctorId: study?.doctorId,
			doctorName: study?.doctorName,
			toothFdi: targetTooth,
			implantSpec: currentImplantSpec,
			angulationDeg: implantAngulationDeg,
			ridgeHeightMm: effectiveRidgeHeightMm,
			ridgeWidthMm: effectiveRidgeWidthMm,
			ridgeW2Mm: activeCaliper?.crestWidthMm ?? effectiveRidgeWidthMm,
			ridgeW6Mm: activeCaliper?.midWidthMm ?? null,
			mischClass: measuredMeanHu !== null ? displayBoneClass : null,
			meanHU: measuredMeanHu,
			nerveClearanceMm: displayNerveClearanceMm,
			recommendedTorqueNcm: displayTorque,
			drillingProtocol: mischClassification?.clinicalDrillingRecommendation || displayDrillingProtocol,
			isNerveWarning: nerveAuditResult.isWarning,
			isNerveDanger: nerveAuditResult.isDangerous,
		},
		onApplyToDiary,
	);

	showToast(
		`Протокол и срез КЛКТ сохранены в медкарту пациента ${patientDisplayName}`,
		"success",
		4500,
	);
}

/**
 * Direct export of surgical service and CBCT to visit invoice.
 */
export function executeExportCbctToFinance(params: {
	readonly patientId?: string | undefined;
	readonly activeCrossSection: CrossSectionSliceData | null;
	readonly currentImplantSpec: VirtualImplantSpec;
	readonly effectiveRidgeHeightMm: number | null;
	readonly effectiveRidgeWidthMm: number | null;
	readonly doctorName?: string | undefined;
}): void {
	const parsedTooth = params.activeCrossSection?.nearestToothFdi
		? Number.parseInt(params.activeCrossSection.nearestToothFdi, 10)
		: Number.NaN;
	if (!Number.isFinite(parsedTooth) || parsedTooth <= 0) {
		showToast("Выберите зуб на срезе перед добавлением позиции в смету", "warning");
		return;
	}
	const targetTooth = parsedTooth;
	addCbctSurgicalToVisitFinance({
		patientId: params.patientId,
		toothFdi: targetTooth,
		implantSpec: params.currentImplantSpec,
		ridgeHeightMm: params.effectiveRidgeHeightMm,
		ridgeWidthMm: params.effectiveRidgeWidthMm,
		doctorName: params.doctorName,
	});
	addCbctServiceToTreatmentPlan({
		patientId: params.patientId,
		toothFdi: targetTooth,
		doctorName: params.doctorName,
	});
}

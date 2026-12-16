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
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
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

	const targetTooth = Number.parseInt(activeCrossSection?.nearestToothFdi ?? "46", 10) || 46;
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
		`Плотность кости: Misch ${displayBoneClass} (гребень ${Math.round(huSamplingResult.coronalCrestalHU)} HU, тело ${Math.round(huSamplingResult.trabecularCoreHU)} HU, апекс ${Math.round(huSamplingResult.apicalBaseHU)} HU, среднее ${Math.round(displayMeanHU ?? huSamplingResult.overallMeanHU)} HU). ` +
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
		priceRub: item.priceRub,
		// Канон копеек (мандат 43): canonical цена дублируется в *Kopecks из копеечного источника движка.
		priceKopecks: item.priceKopecks,
		unitPriceRub: item.priceRub,
		discountRub: 0,
		quantity: 1,
		phase: item.phase,
		stageKind: item.stageKind,
		isAuto: false,
		materials: item.materials,
		clinicalRationale: item.clinicalRationale,
	}));

	if (patientId && typeof window !== "undefined") {
		for (const pItem of planItems) {
			savePersistedCustomPlanItem(patientId, pItem);
		}

		if (sliceDataUrl) {
			// Zero-PHI (мандат 22/152-ФЗ): срез КЛКТ с ФИО не пишется в plaintext localStorage —
			// вложение уходит в живую ЭМК через событие; постоянное хранение — сервер, не браузер.
			const planAttachment = {
				id: `plan-cbct-slice-${targetTooth}-${Date.now()}`,
				patientId,
				toothNumber: targetTooth,
				title: `КЛКТ срез для хирургического этапа (зуб #${targetTooth})`,
				sliceUrl: sliceDataUrl,
				capturedAt: new Date().toISOString(),
				implantInfo: `${currentImplantSpec.brandName} Ø${currentImplantSpec.diameterMm}x${currentImplantSpec.lengthMm}`,
			};
			emitClinicEvent("treatment-plan:attachment-added", planAttachment);
		}
	}

	updateOdontogramToothToPlannedImplant(targetTooth);

	if (typeof window !== "undefined") {
		for (const pItem of planItems) {
			try {
				emitClinicEvent("treatment-plan:add-item", {
							item: pItem,
							toothNumber: targetTooth,
							patientId,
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

	const totalRub = suite.totalPriceRub.toLocaleString("ru-RU");
	showToast(
		`Хирургический этап #${targetTooth} со срезом КЛКТ: имплантат (${kopecksToRubles(suite.implantPriceKopecks).toLocaleString("ru-RU")} ₽) + формирователь + абатмент = ${totalRub} ₽ добавлен в план лечения!`,
		"success",
		5000,
	);
}

/**
 * Exports implant parameters as a drafted slot into appointment scheduling.
 */
export function executeExportToSchedule(params: CbctTreatmentPlanExportParams): void {
	const targetTooth = Number.parseInt(params.activeCrossSection?.nearestToothFdi ?? "46", 10) || 46;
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

	const targetTooth = Number.parseInt(activeCrossSection?.nearestToothFdi ?? "46", 10) || 46;
	const effectivePatientId = patientId || "cbct-patient";
	const sliceDataUrl = captureSliceFromDOMOrRef(crossSectionCanvasRef);

	if (sliceDataUrl) {
		// Zero-PHI (мандат 22/152-ФЗ): срез КЛКТ с ФИО не пишется в plaintext localStorage
		// (dente_patient_emr_attachments_*/dente_imaging_studies были write-only копиями без
		// единого ридера) — вложение уходит в живую ЭМК через события, постоянное хранение — сервер.
		const emrAttachment = {
			id: `emr-cbct-slice-${targetTooth}-${Date.now()}`,
			patientId: effectivePatientId,
			patientName: patientDisplayName,
			title: `КЛКТ срез (300 DPI) — планирование имплантата #${targetTooth} (${currentImplantSpec.brandName} Ø${currentImplantSpec.diameterMm}x${currentImplantSpec.lengthMm})`,
			kind: "cbct",
			toothCode: String(targetTooth),
			teethFdi: [String(targetTooth)],
			previewUrl: sliceDataUrl,
			viewerUrl: sliceDataUrl,
			capturedAt: new Date().toISOString(),
			// Честная доза (мандат 8bi): только реально записанная дозиметрия исследования,
			// без выдуманного числа; потребители честно обрабатывают отсутствие.
			...(study && typeof study.effectiveDoseMicrosv === "number" ? { effectiveDoseMicrosv: study.effectiveDoseMicrosv } : {}),
			status: "available",
			notes: `Плотность Misch ${displayBoneClass} (${Math.round(displayMeanHU ?? huSamplingResult.overallMeanHU)} HU), зазор до канала: ${displayNerveClearanceMm ?? "—"} мм`,
		};

		emitClinicEvent("radiology:add-imaging-study", emrAttachment);
		emitClinicEvent("emk:attachment", emrAttachment);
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
			mischClass: displayBoneClass,
			meanHU: Math.round(displayMeanHU ?? huSamplingResult.overallMeanHU),
			nerveClearanceMm: displayNerveClearanceMm,
			recommendedTorqueNcm: displayTorque,
			drillingProtocol: mischClassification?.clinicalDrillingRecommendation || displayDrillingProtocol,
			isNerveWarning: nerveAuditResult.isWarning,
			isNerveDanger: nerveAuditResult.isDangerous,
		},
		onApplyToDiary,
	);

	showToast(
		`Клинический протокол и срез КЛКТ высокого разрешения успешно сохранены в медицинскую карту пациента ${patientDisplayName}!`,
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
	const targetTooth = Number.parseInt(params.activeCrossSection?.nearestToothFdi ?? "46", 10) || 46;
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

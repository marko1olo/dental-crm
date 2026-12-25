/**
 * dentalLabApiMapper.ts — Maps raw PostgreSQL 18 JSON response into typed DentalLabWorkflowOrder.
 */

import { kopecksToRubles } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { DentalLabWorkflowOrder, LabWorkflowStatus, OrthopedicWorkTypeId } from "./dentalLabWorkflowEngine";
import { checkLabDeadlineAndAlert } from "./dentalLabWorkflowEngine";
import type { DentalLabOrderData } from "./labMath";
import { parseStrictFiniteNumber, parseStrictRublesToKopecks } from "../../utils/strictNumberParsing";
import { isPlainRecord } from "../../utils/typeGuards";

export interface RawDentalLabOrderApiRecord {
	readonly id?: string | null | undefined;
	readonly orderNumber?: string | null | undefined;
	readonly order_number?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly patient_id?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly patient_name?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly doctor_id?: string | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly doctor_name?: string | null | undefined;
	readonly clinicName?: string | null | undefined;
	readonly clinic_name?: string | null | undefined;
	readonly labName?: string | null | undefined;
	readonly lab_name?: string | null | undefined;
	readonly workTypeId?: string | null | undefined;
	readonly constructionType?: string | null | undefined;
	readonly materialName?: string | null | undefined;
	readonly materialId?: string | null | undefined;
	readonly material?: string | null | undefined;
	readonly toothFdi?: string | number | null | undefined;
	readonly shadeSystem?: "classical" | "3d_master" | "bleach" | null | undefined;
	readonly shadeCode?: string | null | undefined;
	readonly colorVita?: string | null | undefined;
	readonly stumpShadeCode?: string | null | undefined;
	readonly shadeStump?: string | null | undefined;
	readonly translucency?: "HT" | "MT" | "LT" | "MO" | "HO" | string | null | undefined;
	readonly surfaceTexture?: "high_gloss" | "microtexture" | "matte" | string | null | undefined;
	readonly currentStage?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly stageHistory?: readonly unknown[] | null | undefined;
	readonly createdAt?: string | null | undefined;
	readonly updatedAt?: string | null | undefined;
	readonly orderDateIso?: string | null | undefined;
	readonly dueDate?: string | null | undefined;
	readonly expectedLabDateIso?: string | null | undefined;
	readonly scheduledVisitDateIso?: string | null | undefined;
	readonly scheduledVisitDate?: string | null | undefined;
	readonly fittingDate?: string | null | undefined;
	readonly fittingDateIso?: string | null | undefined;
	readonly appointmentId?: string | null | undefined;
	readonly patientPriceRub?: number | null | undefined;
	readonly priceRub?: number | null | undefined;
	readonly patientPriceKopecks?: number | string | null | undefined;
	readonly priceKopecks?: number | string | null | undefined;
	readonly labCostRub?: number | null | undefined;
	readonly costRub?: number | null | undefined;
	readonly costKopecks?: number | string | null | undefined;
	readonly labCostKopecks?: number | string | null | undefined;
}

function normalizeWorkTypeId(rawId?: string | null): OrthopedicWorkTypeId {
	switch (rawId) {
		case "crown_zirconia":
		case "crown_emax":
		case "metal_ceramic":
		case "temporary_pmma":
		case "clasp_prosthesis":
		case "custom_abutment":
		case "removable_acrylic":
		case "aligners":
			return rawId;
		case "single_crown":
		case "crown":
		case "bridge":
			return "crown_zirconia";
		case "veneer":
		case "inlay_onlay":
			return "crown_emax";
		case "clasp_denture":
		case "denture":
			return "clasp_prosthesis";
		case "implant_abutment":
		case "implant":
			return "custom_abutment";
		case "aligner_nightguard":
		case "aligners_nightguard":
		case "orthodontic":
			return "aligners";
		default:
			return "crown_zirconia";
	}
}

function normalizeLabWorkflowStatus(rawStage?: string | null): LabWorkflowStatus {
	switch (rawStage) {
		case "draft":
		case "sent_to_lab":
		case "in_progress":
		case "fitting_scheduled":
		case "ready_in_clinic":
		case "installed_completed":
		case "warranty_rework":
			return rawStage;
		case "sent":
		case "impression_sent":
		case "impression":
		case "impression_scan":
		case "scan_sent":
		case "shipped":
			return "sent_to_lab";
		case "in_production":
		case "cad_design":
		case "cad_cam":
		case "model_cad_design":
		case "milling_wax_up":
		case "framework_wax_milling":
		case "sintering_ceramic_layering":
		case "ceramic_layering":
			return "in_progress";
		case "fitting":
		case "framework_fitting":
		case "try_in_fitting":
		case "fitting_in_mouth":
		case "refitting":
			return "fitting_scheduled";
		case "ready":
		case "final_glaze":
		case "glaze_finish":
		case "received":
		case "in_clinic":
		case "delivered_to_clinic":
		case "ready_fixation":
			return "ready_in_clinic";
		case "completed":
		case "installed":
		case "installed_in_mouth":
		case "delivered":
		case "delivered_completed":
		case "fitted":
		case "fixed":
		case "patient_fixation":
			return "installed_completed";
		case "rejected_remake":
		case "rework":
		case "correction_remake":
		case "correction_required":
			return "warranty_rework";
		default:
			return "draft";
	}
}

function normalizeTranslucency(t?: string | null): "HT" | "MT" | "LT" | "MO" | "HO" {
	switch (t) {
		case "HT":
		case "MT":
		case "LT":
		case "MO":
		case "HO":
			return t;
		default:
			return "MT";
	}
}

function normalizeSurfaceTexture(s?: string | null): "high_gloss" | "microtexture" | "matte" {
	switch (s) {
		case "high_gloss":
		case "microtexture":
		case "matte":
			return s;
		default:
			return "microtexture";
	}
}

function normalizeStageHistory(
	history: readonly unknown[] | null | undefined,
	currentStage: LabWorkflowStatus,
	createdAtIso: string,
	doctorName: string,
): DentalLabWorkflowOrder["stageHistory"] {
	if (!Array.isArray(history) || history.length === 0) {
		return [
			{
				stage: currentStage,
				timestampIso: createdAtIso,
				authorName: doctorName,
				note: "Импортировано из медицинской карты",
			},
		];
	}
	return history.map((item) => {
		if (isPlainRecord(item)) {
			const rawStage = typeof item.stage === "string" ? item.stage : undefined;
			const timestampIso = typeof item.timestampIso === "string" ? item.timestampIso : typeof item.timestamp === "string" ? item.timestamp : createdAtIso;
			const authorName = typeof item.authorName === "string" ? item.authorName : doctorName;
			const note = typeof item.note === "string" ? item.note : undefined;
			return {
				stage: normalizeLabWorkflowStatus(rawStage),
				timestampIso,
				authorName,
				note,
			};
		}
		return {
			stage: currentStage,
			timestampIso: createdAtIso,
			authorName: doctorName,
			note: undefined,
		};
	});
}

function resolveMapperClinicTz(clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

function toClinicYmdOrUndefined(value: string | null | undefined, tz: string): string | undefined {
	if (!value) return undefined;
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
	const parsed = new Date(trimmed);
	if (!Number.isNaN(parsed.getTime())) {
		return formatDateIsoInTimeZone(parsed, tz);
	}
	return trimmed.slice(0, 10);
}

export function mapRawApiOrderToWorkflowOrder(
	raw: RawDentalLabOrderApiRecord | DentalLabOrderData,
	idx: number,
	defaultPatientId?: string,
	defaultPatientName?: string,
	defaultDoctorName?: string,
	clinicTimezone?: string | null,
): DentalLabWorkflowOrder {
	const tz = resolveMapperClinicTz(clinicTimezone);
	const todayYmd = getClinicTodayYmd(tz);
	const explicitTeeth =
		"selectedTeeth" in raw && Array.isArray(raw.selectedTeeth) && raw.selectedTeeth.length > 0
			? raw.selectedTeeth
			: "teeth" in raw && Array.isArray(raw.teeth) && raw.teeth.length > 0
				? raw.teeth
				: null;
	const teethArr = explicitTeeth
		? explicitTeeth
				.map((t) => parseStrictFiniteNumber(t))
				.filter((n): n is number => n !== null && Number.isInteger(n) && n >= 11 && n <= 85)
		: raw.toothFdi
			? String(raw.toothFdi)
					.split(",")
					.map((t: string) => parseStrictFiniteNumber(t))
					.filter((n): n is number => n !== null && Number.isInteger(n) && n >= 11 && n <= 85)
			: [];

	const resolveKopecksValue = (
		kopCandidates: readonly (number | string | null | undefined)[],
		rubCandidates: readonly (number | string | null | undefined)[],
	): number => {
		for (const cand of kopCandidates) {
			if (cand !== null && cand !== undefined && cand !== "") {
				const parsed = parseStrictFiniteNumber(cand);
				if (parsed !== null && parsed >= 0) return Math.round(parsed);
			}
		}
		for (const rub of rubCandidates) {
			if (rub !== null && rub !== undefined && rub !== "") {
				const parsedKop = parseStrictRublesToKopecks(rub);
				if (parsedKop !== null && parsedKop >= 0) return parsedKop;
			}
		}
		return 0;
	};

	const totalPatientPriceKopecks = resolveKopecksValue(
		[raw.patientPriceKopecks, raw.priceKopecks],
		[raw.patientPriceRub, raw.priceRub],
	);

	const totalLabCostKopecks = resolveKopecksValue(
		[raw.labCostKopecks, raw.costKopecks],
		[raw.labCostRub, raw.costRub],
	);

	const count = teethArr.length > 0 ? teethArr.length : 1;
	const isCompleted = ["fitted", "completed", "installed", "fixed"].includes(String(raw.currentStage || raw.status || "").toLowerCase());

	const pricePerUnitKopecks = count > 0 ? Math.round(totalPatientPriceKopecks / count) : totalPatientPriceKopecks;
	const costPerUnitKopecks = count > 0 ? Math.round(totalLabCostKopecks / count) : totalLabCostKopecks;
	const clinicGrossMarginKopecks = Math.max(0, totalPatientPriceKopecks - totalLabCostKopecks);
	const marginPercent = totalPatientPriceKopecks > 0
		? Math.round((clinicGrossMarginKopecks / totalPatientPriceKopecks) * 1000) / 10
		: 0;

	const delayAlert = checkLabDeadlineAndAlert({
		expectedLabDate: raw.expectedLabDateIso || raw.dueDate || raw.orderDateIso || raw.createdAt || new Date().toISOString(),
		scheduledVisitDate: raw.scheduledVisitDateIso || raw.scheduledVisitDate || null,
		fittingDate: raw.fittingDateIso || raw.fittingDate || null,
		appointmentId: raw.appointmentId || undefined,
		isInstalledOrCompleted: isCompleted,
		orderNumber: String(raw.orderNumber || raw.order_number || `ЗТЛ-${1000 + idx}`),
		patientName: (raw.patientName || raw.patient_name || defaultPatientName) ?? undefined,
		doctorName: (raw.doctorName || raw.doctor_name || defaultDoctorName) ?? undefined,
		labName: (raw.labName || raw.lab_name) ?? undefined,
	});

	return {
		id: raw.id || `live-ztl-${idx}`,
		orderNumber: String(raw.orderNumber || raw.order_number || `ЗТЛ-${1000 + idx}`),
		patientId: raw.patientId || raw.patient_id || defaultPatientId || "",
		patientName: raw.patientName || raw.patient_name || defaultPatientName || "",
		doctorId: raw.doctorId || raw.doctor_id || "",
		doctorName: raw.doctorName || raw.doctor_name || defaultDoctorName || "",
		clinicName: raw.clinicName || raw.clinic_name || "",
		labName: raw.labName || raw.lab_name || "",
		workTypeId: normalizeWorkTypeId(raw.workTypeId || raw.constructionType),
		materialName: raw.materialName || raw.material || "Диоксид циркония",
		selectedTeeth: teethArr,
		shadeSystem: raw.shadeSystem || "classical",
		shadeCode: raw.shadeCode || raw.colorVita || "",
		stumpShadeCode: raw.stumpShadeCode || raw.shadeStump || undefined,
		translucency: normalizeTranslucency(raw.translucency),
		surfaceTexture: normalizeSurfaceTexture(raw.surfaceTexture),
		currentStage: normalizeLabWorkflowStatus(raw.currentStage || raw.status),
		stageHistory: normalizeStageHistory(
			raw.stageHistory,
			normalizeLabWorkflowStatus(raw.currentStage || raw.status),
			typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
			typeof raw.doctorName === "string" ? raw.doctorName : defaultDoctorName || "",
		),
		orderDateIso: toClinicYmdOrUndefined(raw.orderDateIso || raw.createdAt, tz) ?? todayYmd,
		expectedLabDateIso: toClinicYmdOrUndefined(raw.expectedLabDateIso || raw.dueDate, tz) ?? todayYmd,
		scheduledVisitDateIso: toClinicYmdOrUndefined(raw.scheduledVisitDateIso, tz),
		fittingDate: toClinicYmdOrUndefined(raw.fittingDate, tz),
		fittingDateIso: toClinicYmdOrUndefined(raw.fittingDateIso || raw.fittingDate, tz),
		appointmentId: raw.appointmentId || undefined,
		financials: {
			unitsCount: count,
			pricePerUnitKopecks,
			costPerUnitKopecks,
			patientPriceTotalKopecks: totalPatientPriceKopecks,
			labCostKopecks: totalLabCostKopecks,
			labCostTotalKopecks: totalLabCostKopecks,
			clinicGrossMarginKopecks,
			grossMarginPercent: marginPercent,
			doctorPercent: 20,
			doctorWageBaseKopecks: clinicGrossMarginKopecks,
			doctorWageKopecks: Math.round(clinicGrossMarginKopecks * 0.2),
			clinicNetProfitKopecks: Math.round(clinicGrossMarginKopecks * 0.8),
			patientPriceTotalRub: kopecksToRubles(totalPatientPriceKopecks),
			labCostTotalRub: kopecksToRubles(totalLabCostKopecks),
			clinicGrossMarginRub: kopecksToRubles(clinicGrossMarginKopecks),
			doctorWageRub: kopecksToRubles(Math.round(clinicGrossMarginKopecks * 0.2)),
			clinicNetProfitRub: kopecksToRubles(Math.round(clinicGrossMarginKopecks * 0.8)),
			isBalanced: true,
		},
		delayAlert,
		isDelayedAlert: delayAlert.isDelayedAlert,
		createdAtIso: raw.createdAt || new Date().toISOString(),
		updatedAtIso: raw.updatedAt || new Date().toISOString(),
	};
}

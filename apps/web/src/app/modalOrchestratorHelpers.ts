/**
 * apps/web/src/app/modalOrchestratorHelpers.ts
 *
 * Типобезопасные нормализаторы и type guards для ModalOrchestrator (Mandate 8be, 8b).
 * Устраняют blind `as` касты на границах URL/store payload.
 */

import { dsdAnalysisDataSchema, rublesToKopecks, type DentalSpecialty, type DsdAnalysisData } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	ORCHESTRATED_PRIMARY_MODAL_IDS,
	type DicomViewerModalPayload,
	type DoctorPayrollPayload,
	type LabOrderModalPayload,
	type LoyaltyModalContext,
	type OrchestratedModalSurface,
} from "../store/modalOrchestratorStore.js";
import type { PrimaryModalState } from "../store/uiSurfaceStore.js";
import type { PatientCardTab } from "../components/patients/patientCardModalModules/patientCardModalTypes.js";
import type { RecordTabType } from "../components/emr/types/recordDataTypes.js";
import type { ClinicalGuideTab } from "../components/help/index.js";
import type { DentalLabStudioModalProps } from "../components/lab/DentalLabStudioModal.js";
import type { PayrollServiceOrder } from "../components/payroll/payrollCatalogData.js";
import type { ImagingStudy } from "../components/imaging/types.js";
import type { EgiszHubActiveDocType, EgiszHubModalTab } from "../components/egisz/EgiszRemdHubModal.js";

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function readPayloadString(payload: unknown, key: string): string | undefined {
	if (!isRecord(payload)) return undefined;
	const value = Reflect.get(payload, key);
	return typeof value === "string" ? value : undefined;
}

export function readPayloadNumber(payload: unknown, key: string): number | undefined {
	if (!isRecord(payload)) return undefined;
	const value = Reflect.get(payload, key);
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readPayloadTeeth(payload: Record<string, unknown>, keys: readonly string[]): number[] | undefined {
	for (const key of keys) {
		const raw = Reflect.get(payload, key);
		if (!Array.isArray(raw)) continue;
		const parsed = raw
			.map((item) => (typeof item === "number" ? item : typeof item === "string" && item.trim() ? Number(item.trim()) : Number.NaN))
			.filter((n) => Number.isInteger(n) && n >= 11 && n <= 85);
		if (parsed.length > 0) return parsed;
	}
	return undefined;
}

function readPayloadToothFdi(payload: Record<string, unknown>, keys: readonly string[]): string | undefined {
	for (const key of keys) {
		const raw = Reflect.get(payload, key);
		if (typeof raw === "string" && raw.trim()) return raw.trim();
		if (typeof raw === "number" && Number.isInteger(raw) && raw >= 11 && raw <= 85) return String(raw);
	}
	return undefined;
}

function readDsdAnalysis(payload: Record<string, unknown>): Partial<DsdAnalysisData> | undefined {
	const raw = Reflect.get(payload, "dsdAnalysis");
	if (!isRecord(raw)) return undefined;
	const parsed = dsdAnalysisDataSchema.partial().safeParse(raw);
	if (!parsed.success) return undefined;
	const data = parsed.data;
	const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(raw, key) && Reflect.get(raw, key) !== undefined;
	return {
		...(hasOwn("id") && data.id !== undefined ? { id: data.id } : {}),
		...(hasOwn("photoUrl") && data.photoUrl !== undefined ? { photoUrl: data.photoUrl } : {}),
		...(hasOwn("slotId") && data.slotId !== undefined ? { slotId: data.slotId } : {}),
		...(hasOwn("calibratedMmPerPx") && data.calibratedMmPerPx !== undefined ? { calibratedMmPerPx: data.calibratedMmPerPx } : {}),
		...(hasOwn("calibrationDistancePx") && data.calibrationDistancePx !== undefined ? { calibrationDistancePx: data.calibrationDistancePx } : {}),
		...(hasOwn("calibrationKnownMm") && data.calibrationKnownMm !== undefined ? { calibrationKnownMm: data.calibrationKnownMm } : {}),
		...(hasOwn("bipupillaryTiltDegrees") && data.bipupillaryTiltDegrees !== undefined ? { bipupillaryTiltDegrees: data.bipupillaryTiltDegrees } : {}),
		...(hasOwn("facialMidlineOffsetMm") && data.facialMidlineOffsetMm !== undefined ? { facialMidlineOffsetMm: data.facialMidlineOffsetMm } : {}),
		...(hasOwn("incisalCantingDegrees") && data.incisalCantingDegrees !== undefined ? { incisalCantingDegrees: data.incisalCantingDegrees } : {}),
		...(hasOwn("smileArcCurvature") && data.smileArcCurvature !== undefined ? { smileArcCurvature: data.smileArcCurvature } : {}),
		...(hasOwn("smileArcSymmetryPercent") && data.smileArcSymmetryPercent !== undefined ? { smileArcSymmetryPercent: data.smileArcSymmetryPercent } : {}),
		...(hasOwn("teethMetrics") && data.teethMetrics !== undefined ? { teethMetrics: data.teethMetrics } : {}),
		...(hasOwn("recommendedMaterial") && data.recommendedMaterial !== undefined ? { recommendedMaterial: data.recommendedMaterial } : {}),
		...(hasOwn("recommendedVitaShade") && data.recommendedVitaShade !== undefined ? { recommendedVitaShade: data.recommendedVitaShade } : {}),
		...(hasOwn("translucencyLevel") && data.translucencyLevel !== undefined ? { translucencyLevel: data.translucencyLevel } : {}),
		...(hasOwn("doctorNotes") && data.doctorNotes !== undefined ? { doctorNotes: data.doctorNotes } : {}),
		...(hasOwn("createdAt") && data.createdAt !== undefined ? { createdAt: data.createdAt } : {}),
	};
}

export function extractLabOrderPayload(payload: unknown): LabOrderModalPayload | undefined {
	if (!isRecord(payload)) return undefined;
	const initialTeeth = readPayloadTeeth(payload, ["initialTeeth", "teeth", "selectedTeeth"]);
	const teeth = readPayloadTeeth(payload, ["teeth", "initialTeeth", "selectedTeeth"]);
	const initialToothFdi = readPayloadToothFdi(payload, ["initialToothFdi", "toothFdi", "toothNumber"]);
	const toothFdi = readPayloadToothFdi(payload, ["toothFdi", "initialToothFdi", "toothNumber"]);
	const materialId = readPayloadString(payload, "materialId");
	const material = readPayloadString(payload, "material");
	const shadeCode = readPayloadString(payload, "shadeCode");
	const colorVita = readPayloadString(payload, "colorVita");
	const notes = readPayloadString(payload, "notes");
	const clinicalNotes = readPayloadString(payload, "clinicalNotes");
	const dsdAnalysis = readDsdAnalysis(payload);
	return {
		...payload,
		orderId: readPayloadString(payload, "orderId"),
		patientId: readPayloadString(payload, "patientId"),
		patientName: readPayloadString(payload, "patientName"),
		doctorId: readPayloadString(payload, "doctorId"),
		doctorName: readPayloadString(payload, "doctorName"),
		toothFdi,
		initialToothFdi,
		teeth,
		treatmentPlanId: readPayloadString(payload, "treatmentPlanId"),
		stageNumber: readPayloadNumber(payload, "stageNumber"),
		stageTitle: readPayloadString(payload, "stageTitle"),
		initialTeeth,
		material,
		materialId,
		colorVita,
		shadeCode,
		notes,
		clinicalNotes,
		dsdAnalysis,
		initialTab: readPayloadString(payload, "initialTab"),
	};
}

export function extractDentalLabModalProps(
	payload: LabOrderModalPayload | undefined,
): Partial<DentalLabStudioModalProps> {
	if (!payload) return {};
	const tab = payload.initialTab;
	const validInitialTab: DentalLabStudioModalProps["initialTab"] =
		tab === "new_order" ||
		tab === "registry" ||
		tab === "print_blank" ||
		tab === "main" ||
		tab === "shades" ||
		tab === "stages" ||
		tab === "print"
			? tab
			: tab === "new" || tab === "create"
				? "new_order"
				: undefined;
	const resolvedToothFdi =
		payload.initialToothFdi?.trim() ||
		(typeof payload.toothFdi === "string" && payload.toothFdi.trim()
			? payload.toothFdi.trim()
			: typeof payload.toothFdi === "number" && Number.isFinite(payload.toothFdi)
				? String(payload.toothFdi)
				: undefined);
	const resolvedTeeth =
		payload.initialTeeth && payload.initialTeeth.length > 0
			? [...payload.initialTeeth]
			: payload.teeth && payload.teeth.length > 0
				? [...payload.teeth]
				: undefined;
	const resolvedMaterial = payload.materialId?.trim() || payload.material?.trim() || undefined;
	const resolvedShade = payload.shadeCode?.trim() || payload.colorVita?.trim() || undefined;
	const resolvedNotes = payload.notes?.trim() || payload.clinicalNotes?.trim() || undefined;
	return {
		...(payload.patientId !== undefined ? { patientId: payload.patientId } : {}),
		...(payload.patientName !== undefined ? { patientName: payload.patientName } : {}),
		...(payload.doctorId !== undefined ? { doctorId: payload.doctorId } : {}),
		...(payload.doctorName !== undefined ? { doctorName: payload.doctorName } : {}),
		...(resolvedToothFdi !== undefined ? { initialToothFdi: resolvedToothFdi } : {}),
		...(payload.treatmentPlanId !== undefined ? { treatmentPlanId: payload.treatmentPlanId } : {}),
		...(payload.stageNumber !== undefined ? { stageNumber: payload.stageNumber } : {}),
		...(payload.stageTitle !== undefined ? { stageTitle: payload.stageTitle } : {}),
		...(resolvedTeeth !== undefined ? { initialTeeth: resolvedTeeth } : {}),
		...(resolvedMaterial !== undefined ? { initialMaterial: resolvedMaterial } : {}),
		...(resolvedShade !== undefined ? { initialShade: resolvedShade } : {}),
		...(resolvedNotes !== undefined ? { initialNotes: resolvedNotes } : {}),
		...(payload.dsdAnalysis !== undefined ? { dsdAnalysis: payload.dsdAnalysis } : {}),
		...(validInitialTab ? { initialTab: validInitialTab } : {}),
	};
}

export function extractDicomViewerPayload(payload: unknown): DicomViewerModalPayload | undefined {
	if (!isRecord(payload)) return undefined;
	return {
		...payload,
		patientId: readPayloadString(payload, "patientId"),
		studyId: readPayloadString(payload, "studyId"),
		patientName: readPayloadString(payload, "patientName"),
	};
}

export function extractLoyaltyPayload(payload: unknown): LoyaltyModalContext | null {
	if (!isRecord(payload)) return null;
	return {
		patientId: readPayloadString(payload, "patientId"),
		patientName: readPayloadString(payload, "patientName"),
		initialPointsBalance: readPayloadNumber(payload, "initialPointsBalance"),
		currentInvoiceAmountKop: readPayloadNumber(payload, "currentInvoiceAmountKop"),
		medicalCardNumber: readPayloadString(payload, "medicalCardNumber"),
	};
}

export function mapPrimaryModalToSurface(primaryModal: PrimaryModalState | null): OrchestratedModalSurface | null {
	if (!primaryModal || !ORCHESTRATED_PRIMARY_MODAL_IDS.has(primaryModal.id)) {
		return null;
	}
	const payload = isRecord(primaryModal.payload) ? primaryModal.payload : undefined;

	switch (primaryModal.id) {
		case "loyalty":
			return {
				kind: "loyalty",
				patientId: readPayloadString(payload, "patientId"),
			};
		case "duplicate_merge":
			return {
				kind: "duplicate_merge",
				patientId: readPayloadString(payload, "patientId"),
			};
		case "emergency_rescue":
			return { kind: "emergency_rescue" };
		case "doctor_payroll":
		case "payroll":
			return { kind: "doctor_payroll" };
		case "lab_order":
		case "dental_lab":
		case "lab":
		case "lab_hub":
			return {
				kind: "lab_order",
				payload: extractLabOrderPayload(payload),
			};
		case "dicom_viewer":
			return {
				kind: "dicom_viewer",
				payload: extractDicomViewerPayload(payload),
			};
		case "cbct_implant_studio":
			return {
				kind: "cbct_direct",
				patientId: readPayloadString(payload, "patientId"),
				studyId: readPayloadString(payload, "studyId"),
			};
		case "medical_record":
			return {
				kind: "emr_record",
				patientId: readPayloadString(payload, "patientId"),
			};
		default:
			return null;
	}
}

export function withSurfacePatientId(
	surface: OrchestratedModalSurface,
	patientId: string,
): OrchestratedModalSurface {
	switch (surface.kind) {
		case "patient_card":
		case "cashbox":
		case "quick_booking":
		case "emr_record":
		case "odontogram_fullscreen":
		case "perio":
		case "endo":
		case "surgery":
		case "orthopedics":
		case "orthodontics":
		case "dsd":
		case "gnathology":
		case "hygiene":
		case "pediatric":
		case "photo_protocol":
		case "rvg_capture":
		case "copilot":
		case "prescriptions":
		case "recalls":
		case "warranty":
		case "consents":
		case "ukep":
		case "dms":
		case "loyalty":
		case "duplicate_merge":
		case "visiograph_comparison":
		case "imaging_export":
		case "cbct_direct":
		case "clinical_tasks":
		case "ct_selector":
		case "treatment_plan_presenter":
			return { ...surface, patientId };
		default:
			return surface;
	}
}

export function normalizePatientCardTab(value: string | undefined): PatientCardTab {
	switch (value) {
		case "general":
		case "formula":
		case "perio":
		case "anamnesis":
		case "visits":
		case "documents":
		case "radiology":
		case "family":
		case "finance":
		case "treatmentPlans":
		case "photos":
		case "reclamations":
		case "labOrders":
			return value;
		default:
			return "general";
	}
}

export function normalizeRecordTab(value: string | undefined): RecordTabType {
	switch (value) {
		case "overview":
		case "passport":
		case "anamnesis":
		case "odontogram":
		case "diaries":
		case "epicrisis":
			return value;
		default:
			return "overview";
	}
}

export function normalizeClinicalGuideTab(value: string | undefined): string {
	switch (value) {
		case "quick_start":
		case "schedule":
		case "odontogram":
		case "odontogram_plans":
		case "medical_record":
		case "cashier":
		case "cashbox":
		case "imaging":
		case "imaging_cbct":
		case "treatment_plans":
		case "dental_lab":
		case "inventory":
		case "sanpin":
		case "warehouse_sanpin":
		case "leads":
		case "ai_copilot":
		case "lan_mesh":
		case "lan_backup":
		case "analytics":
		case "analytics_payroll":
			return value;
		default:
			return "quick_start";
	}
}

export function normalizePayrollCategory(value: string | undefined): PayrollServiceOrder["category"] {
	switch (value) {
		case "therapy":
		case "endo":
			return "therapy";
		case "hygiene":
			return "hygiene";
		case "surgery":
		case "implant":
			return "surgery";
		case "ortho":
		case "orthopedics":
			return "orthopedics";
		case "orthodontics":
			return "orthodontics";
		default:
			return "therapy";
	}
}

export function normalizeEgiszDocType(value: string | undefined): EgiszHubActiveDocType {
	return value === "fns_tax" ? "fns_tax" : "cda_semd";
}

export function normalizeEgiszModalTab(value: string | undefined): EgiszHubModalTab {
	switch (value) {
		case "clinical":
		case "tax_deduction":
		case "preflight":
		case "signature":
		case "xml_preview":
		case "journal":
		case "xml":
		case "signing":
			return value;
		default:
			return "signature";
	}
}

export function normalizeDentalSpecialty(value: unknown): DentalSpecialty {
	switch (value) {
		case "therapist":
		case "orthopedist":
		case "surgeon":
		case "orthodontist":
		case "periodontist":
		case "hygienist":
		case "pediatric":
		case "implantologist":
		case "radiologist":
		case "universal":
			return value;
		default:
			return "universal";
	}
}

function isPayrollServiceOrder(item: unknown): item is PayrollServiceOrder {
	if (!isRecord(item)) return false;
	return (
		typeof Reflect.get(item, "id") === "string" &&
		typeof Reflect.get(item, "serviceNameRu") === "string" &&
		typeof Reflect.get(item, "grossKopecks") === "number"
	);
}

export function buildDoctorPayrollDetailProps(detail: DoctorPayrollPayload | undefined) {
	const doc = detail?.doctor;
	const fallbackRawOrders = detail?.orders ?? detail?.services;
	const fallbackOrders: readonly PayrollServiceOrder[] | undefined = Array.isArray(fallbackRawOrders)
		? fallbackRawOrders.filter(isPayrollServiceOrder)
		: undefined;

	const initialServices: readonly PayrollServiceOrder[] | undefined = doc?.visits
		? doc.visits.map((v, idx) => ({
				id: v.visitId || `srv-${idx}`,
				orderNumber: v.orderNumber || `ОРТ-${idx + 100}`,
				dateIso: v.closedAt?.slice(0, 10) || getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE),
				patientName: v.patientName || "",
				medicalCardNumber: v.patientCardNumber || "Карта пациента",
				serviceNameRu: v.serviceName || "Стоматологическая услуга",
				category: normalizePayrollCategory(v.serviceCategory),
				categoryLabelRu: v.categoryLabelRu || "Терапия",
				grossKopecks:
					v.patientPaidKopecks ?? v.grossRevenueKop ?? rublesToKopecks(v.patientPaidRub || 0),
				labCostKopecks:
					v.labCostKopecks ?? v.labCostKop ?? rublesToKopecks(v.withheldLabRub || 0),
				materialCostKopecks:
					v.materialCostKopecks ?? v.materialCostKop ?? rublesToKopecks(v.withheldMaterialRub || 0),
				isPaid54Fz: Boolean(v.isPaid54Fz ?? true),
				paidKopecks:
					v.patientPaidKopecks ?? v.grossRevenueKop ?? rublesToKopecks(v.patientPaidRub || 0),
				doctorId: doc?.doctorUserId || detail?.doctorId || "",
		  }))
		: fallbackOrders;

	const doctorsList = doc
		? [
				{
					id: doc.doctorUserId || "",
					name: doc.doctorName || "Врач",
					specialtyId: doc.specialtyId || (doc.role === "doctor" ? "solo-doctor" : doc.role || "doctor"),
					commissionPercent: doc.commissionPct,
					commissionRateConfigured: doc.state !== "rate_missing" && doc.commissionPct !== null,
				},
		  ].filter((d) => Boolean(d.id && d.name))
		: undefined;

	return {
		doc,
		initialDoctorId: doc?.doctorUserId || detail?.doctorId,
		doctorsList,
		orders: initialServices,
	};
}

export function resolveExportStudy(params: {
	readonly allStudies: readonly ImagingStudy[];
	readonly selectedImagingStudyId: string | null | undefined;
	readonly resolvedPatientId: string | undefined;
	readonly activeToothNumber: number | null | undefined;
}): ImagingStudy | undefined {
	const { allStudies, selectedImagingStudyId, resolvedPatientId, activeToothNumber } = params;
	if (selectedImagingStudyId) {
		const found = allStudies.find((st) => String(st.id) === String(selectedImagingStudyId));
		if (found) {
			return {
				...found,
				kind: found.kind,
				title: found.title || "Снимок",
				capturedAt: found.capturedAt || new Date().toISOString(),
			};
		}
	}
	if (resolvedPatientId) {
		const patientStudies = allStudies.filter((st) => String(st.patientId) === String(resolvedPatientId));
		const matched =
			(activeToothNumber
				? patientStudies.find((st) => String(st.toothCode) === String(activeToothNumber))
				: undefined) ?? patientStudies[0];
		if (matched) {
			return {
				...matched,
				kind: matched.kind,
				title: matched.title || "Снимок",
				capturedAt: matched.capturedAt || new Date().toISOString(),
			};
		}
		return {
			id: `study-patient-${resolvedPatientId}`,
			patientId: resolvedPatientId,
			title: activeToothNumber
				? `Прицельный снимок визиографа (зуб ${activeToothNumber})`
				: "Прицельный снимок визиографа",
			toothCode: activeToothNumber ? String(activeToothNumber) : undefined,
			capturedAt: new Date().toISOString(),
			date: new Date().toISOString(),
			kind: "rvg",
		};
	}
	return undefined;
}

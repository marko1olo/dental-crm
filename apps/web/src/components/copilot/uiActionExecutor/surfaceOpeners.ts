/**
 * surfaceOpeners.ts — Declarative surface/studio opener registry for Copilot
 * `navigate_crm_ui` commands (Layer 1 of the uiActionExecutor DAG).
 */

import { emitClinicEvent, navigateToStudio } from "../../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";

export interface SurfaceOpenContext {
	readonly resolvedSurfacePatientId: string | undefined;
	readonly initialTab: string | undefined;
	readonly articleSlug: string | undefined;
	readonly scheduleDate: string | undefined;
	readonly toothNumber: number | undefined;
	readonly emittedEvents: string[];
}

export type SurfaceOpener = (ctx: SurfaceOpenContext) => void;

type OrthodonticsInitialTab =
	| "brackets"
	| "aligners"
	| "ipr_tad"
	| "remote_inbox"
	| "photo_trg"
	| "timelapse"
	| "stages_retention"
	| "biometrics"
	| "diary";

function parseSanpinInitialTab(raw: string | undefined): "autoclave" | "kraft" | "cleaning" | undefined {
	if (raw === "autoclave" || raw === "kraft" || raw === "cleaning") return raw;
	return undefined;
}

function parseSurgeryInitialTab(raw: string | undefined): "protocol" | "passport" | undefined {
	if (raw === "protocol" || raw === "passport") return raw;
	return undefined;
}

function parseOrthodonticsInitialTab(raw: string | undefined): OrthodonticsInitialTab | undefined {
	switch (raw) {
		case "brackets":
		case "aligners":
		case "ipr_tad":
		case "remote_inbox":
		case "photo_trg":
		case "timelapse":
		case "stages_retention":
		case "biometrics":
		case "diary":
			return raw;
		default:
			return undefined;
	}
}

function parsePediatricMode(raw: string | undefined): "dentition" | "diploma" | undefined {
	if (raw === "dentition" || raw === "diploma") return raw;
	return undefined;
}

function parsePhotoProtocolMode(raw: string | undefined): "grid" | "qr" | "dsd" | undefined {
	if (raw === "grid" || raw === "qr" || raw === "dsd") return raw;
	return undefined;
}

const openPatientCardSurface: SurfaceOpener = (ctx) => {
	navigateToStudio({
		kind: "patient_card",
		mode: ctx.resolvedSurfacePatientId ? "edit" : "create",
		...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
	});
	ctx.emittedEvents.push("studio:open:patient_card");
};

const openCbctViewerSurface: SurfaceOpener = (ctx) => {
	useModalOrchestratorStore.getState().open({
		kind: "cbct_direct",
		...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
	});
	ctx.emittedEvents.push("studio:open:cbct_direct");
};

const openVoiceSurface: SurfaceOpener = (ctx) => {
	emitClinicEvent("voice:open", undefined);
	ctx.emittedEvents.push("voice:open");
};

export const SURFACE_OPENERS = new Map<string, SurfaceOpener>([
	["patient_card", openPatientCardSurface],
	["patient_card_modal", openPatientCardSurface],
	["cashbox", (ctx) => {
		navigateToStudio({
			kind: "cashbox",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:cashbox");
	}],
	["cbct_viewer", openCbctViewerSurface],
	["radiology_viewer", openCbctViewerSurface],
	["voice_stenographer", openVoiceSurface],
	["voice", openVoiceSurface],
	["new_appointment", (ctx) => {
		navigateToStudio({
			kind: "quick_booking",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.scheduleDate ? { slotIso: `${ctx.scheduleDate}T10:00:00` } : {}),
		});
		ctx.emittedEvents.push("studio:open:quick_booking");
	}],
	["knowledge_base", (ctx) => {
		navigateToStudio({
			kind: "knowledge_base",
			...(ctx.articleSlug || ctx.initialTab ? { initialTab: ctx.articleSlug ?? ctx.initialTab } : {}),
		});
		ctx.emittedEvents.push("studio:open:knowledge_base");
	}],
	["sanpin", (ctx) => {
		const sanpinTab = parseSanpinInitialTab(ctx.initialTab);
		navigateToStudio({
			kind: "sanpin",
			...(sanpinTab ? { initialTab: sanpinTab } : {}),
		});
		ctx.emittedEvents.push("studio:open:sanpin");
	}],
	["telephony", (ctx) => {
		navigateToStudio({ kind: "telephony" });
		ctx.emittedEvents.push("studio:open:telephony");
	}],
	["egisz_remd", (ctx) => {
		useModalOrchestratorStore.getState().open({
			kind: "egisz_remd",
			...(ctx.initialTab ? { initialTab: ctx.initialTab } : {}),
		});
		ctx.emittedEvents.push("studio:open:egisz_remd");
	}],
	["documents_studio", (ctx) => {
		navigateToStudio({
			kind: "consents",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.initialTab ? { docId: ctx.initialTab } : {}),
		});
		ctx.emittedEvents.push("studio:open:documents_studio");
	}],
	["lab_order", (ctx) => {
		useModalOrchestratorStore.getState().open({
			kind: "lab_order",
			payload: {
				...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
				...(ctx.initialTab ? { initialTab: ctx.initialTab } : {}),
			},
		});
		ctx.emittedEvents.push("studio:open:lab_order");
	}],
	["clinical_tasks", (ctx) => {
		useModalOrchestratorStore.getState().open({
			kind: "clinical_tasks",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:clinical_tasks");
	}],
	["treatment_plan_presenter", (ctx) => {
		useModalOrchestratorStore.getState().open({
			kind: "treatment_plan_presenter",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:treatment_plan_presenter");
	}],
	["emr_record", (ctx) => {
		navigateToStudio({
			kind: "emr_record",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.initialTab ? { initialTab: ctx.initialTab } : {}),
		});
		ctx.emittedEvents.push("studio:open:emr_record");
	}],
	["odontogram_fullscreen", (ctx) => {
		navigateToStudio({
			kind: "odontogram_fullscreen",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.toothNumber !== undefined ? { toothFdi: ctx.toothNumber } : {}),
		});
		ctx.emittedEvents.push("studio:open:odontogram_fullscreen");
	}],
	["shift_close", (ctx) => {
		navigateToStudio({ kind: "shift_close" });
		ctx.emittedEvents.push("studio:open:shift_close");
	}],
	["doctor_payroll", (ctx) => {
		navigateToStudio({ kind: "doctor_payroll" });
		ctx.emittedEvents.push("studio:open:doctor_payroll");
	}],
	["perio", (ctx) => {
		navigateToStudio({
			kind: "perio",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:perio");
	}],
	["endo", (ctx) => {
		navigateToStudio({
			kind: "endo",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.toothNumber !== undefined ? { toothFdi: ctx.toothNumber } : {}),
		});
		ctx.emittedEvents.push("studio:open:endo");
	}],
	["surgery", (ctx) => {
		const surgeryTab = parseSurgeryInitialTab(ctx.initialTab);
		navigateToStudio({
			kind: "surgery",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.toothNumber !== undefined ? { toothFdi: ctx.toothNumber } : {}),
			...(surgeryTab ? { initialTab: surgeryTab } : {}),
		});
		ctx.emittedEvents.push("studio:open:surgery");
	}],
	["orthopedics", (ctx) => {
		navigateToStudio({
			kind: "orthopedics",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.toothNumber !== undefined ? { toothFdi: ctx.toothNumber } : {}),
		});
		ctx.emittedEvents.push("studio:open:orthopedics");
	}],
	["orthodontics", (ctx) => {
		const orthoTab = parseOrthodonticsInitialTab(ctx.initialTab);
		navigateToStudio({
			kind: "orthodontics",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(orthoTab ? { initialTab: orthoTab } : {}),
		});
		ctx.emittedEvents.push("studio:open:orthodontics");
	}],
	["pediatric", (ctx) => {
		const pedMode = parsePediatricMode(ctx.initialTab);
		navigateToStudio({
			kind: "pediatric",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(pedMode ? { mode: pedMode } : {}),
		});
		ctx.emittedEvents.push("studio:open:pediatric");
	}],
	["recalls", (ctx) => {
		navigateToStudio({
			kind: "recalls",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:recalls");
	}],
	["warranty", (ctx) => {
		navigateToStudio({
			kind: "warranty",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:warranty");
	}],
	["dms", (ctx) => {
		navigateToStudio({
			kind: "dms",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:dms");
	}],
	["loyalty", (ctx) => {
		navigateToStudio({
			kind: "loyalty",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
		});
		ctx.emittedEvents.push("studio:open:loyalty");
	}],
	["photo_protocol", (ctx) => {
		const photoMode = parsePhotoProtocolMode(ctx.initialTab);
		navigateToStudio({
			kind: "photo_protocol",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(photoMode ? { mode: photoMode } : {}),
		});
		ctx.emittedEvents.push("studio:open:photo_protocol");
	}],
	["rvg_capture", (ctx) => {
		navigateToStudio({
			kind: "rvg_capture",
			...(ctx.resolvedSurfacePatientId ? { patientId: ctx.resolvedSurfacePatientId } : {}),
			...(ctx.toothNumber !== undefined ? { toothFdi: ctx.toothNumber } : {}),
		});
		ctx.emittedEvents.push("studio:open:rvg_capture");
	}],
]);

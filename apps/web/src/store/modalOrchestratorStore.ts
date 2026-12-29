/**
 * apps/web/src/store/modalOrchestratorStore.ts
 *
 * Единый глобальный стор оркестрации модальных окон и клинических студий (Wave F1-B).
 * Заменяет 5 старых модальных хостов одним инвариантом:
 * - Max Modal Depth = 1 (строго 1 активная поверхность в DOM в любой момент)
 * - Типобезопасный LIFO backStack при переходе между студиями
 * - Keyed Remount и принудительный сброс черновика (draftResetNonce) при закрытии или смене пациента
 * - Синхронизация URL и data-ct-active без разрозненных useState и CustomEvent
 */

import { create } from "zustand";
import type { DsdAnalysisData, PrimaryWorkspaceView, WorkspaceOverlayStudio } from "@dental/shared";
import { onClinicEvent, emitClinicEvent } from "../lib/clinicEventBus.js";
import {
	clearStudioFromBrowserUrl,
	EXTRA_URL_PARAMS_TO_CLEAR,
	extractPatientIdFromLocation,
	parseTopLevelSurface,
	resolveClinicRoute,
} from "../router/routeResolver.js";
import { hasLocationToken, isCbctDirectActive } from "../appModules/appRoutingHelpers.js";
import { usePatientStore } from "./patientStore.js";
import { useAppStore } from "./appStore.js";
import { useActivePatientWorkspaceStore } from "./useActivePatientWorkspaceStore.js";
import { useUiSurfaceStore } from "./uiSurfaceStore.js";

export interface LoyaltyModalContext {
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly initialPointsBalance?: number | undefined;
	readonly currentInvoiceAmountKop?: number | undefined;
	readonly medicalCardNumber?: string | undefined;
}

export interface LabOrderModalPayload {
	readonly orderId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly toothFdi?: string | number | undefined;
	readonly initialToothFdi?: string | undefined;
	readonly teeth?: readonly number[] | undefined;
	readonly treatmentPlanId?: string | undefined;
	readonly stageNumber?: number | undefined;
	readonly stageTitle?: string | undefined;
	readonly initialTeeth?: readonly number[] | undefined;
	readonly material?: string | undefined;
	readonly materialId?: string | undefined;
	readonly colorVita?: string | undefined;
	readonly shadeCode?: string | undefined;
	readonly notes?: string | undefined;
	readonly clinicalNotes?: string | undefined;
	readonly dsdAnalysis?: Partial<DsdAnalysisData> | undefined;
	readonly initialTab?: string | undefined;
	readonly [key: string]: unknown;
}

export interface DicomViewerModalPayload {
	readonly patientId?: string | undefined;
	readonly studyId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly [key: string]: unknown;
}

export interface DoctorPayrollVisitSummary {
	readonly visitId?: string | undefined;
	readonly orderNumber?: string | undefined;
	readonly closedAt?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientCardNumber?: string | undefined;
	readonly serviceName?: string | undefined;
	readonly serviceCategory?: string | undefined;
	readonly categoryLabelRu?: string | undefined;
	readonly patientPaidKopecks?: number | undefined;
	readonly grossRevenueKop?: number | undefined;
	readonly patientPaidRub?: number | undefined;
	readonly labCostKopecks?: number | undefined;
	readonly labCostKop?: number | undefined;
	readonly withheldLabRub?: number | undefined;
	readonly materialCostKopecks?: number | undefined;
	readonly materialCostKop?: number | undefined;
	readonly withheldMaterialRub?: number | undefined;
	readonly isPaid54Fz?: boolean | undefined;
}

export interface DoctorPayrollPayload {
	readonly doctorId?: string | undefined;
	readonly doctor?: {
		readonly doctorUserId?: string | undefined;
		readonly doctorName?: string | undefined;
		readonly role?: string | undefined;
		readonly specialtyId?: string | undefined;
		readonly commissionPct?: number | null | undefined;
		readonly state?: string | undefined;
		readonly visits?: readonly DoctorPayrollVisitSummary[] | undefined;
	} | undefined;
	readonly orders?: readonly unknown[] | undefined;
	readonly services?: readonly unknown[] | undefined;
}

export type OrchestratedModalSurface =
	| WorkspaceOverlayStudio
	| { readonly kind: "lab_order"; readonly payload?: LabOrderModalPayload | undefined }
	| { readonly kind: "dicom_viewer"; readonly payload?: DicomViewerModalPayload | undefined }
	| {
			readonly kind: "visiograph_comparison";
			readonly patientId?: string | undefined;
			readonly toothFdi?: number | undefined;
	  }
	| {
			readonly kind: "imaging_export";
			readonly patientId?: string | undefined;
			readonly toothFdi?: number | undefined;
	  }
	| {
			readonly kind: "cbct_direct";
			readonly patientId?: string | undefined;
			readonly studyId?: string | undefined;
	  }
	| {
			readonly kind: "egisz_remd";
			readonly initialDocType?: string | undefined;
			readonly initialTab?: string | undefined;
	  }
	| { readonly kind: "rapid_onboarding" }
	| { readonly kind: "onboarding_wizard" }
	| {
			readonly kind: "role_welcome";
			readonly role?: string | undefined;
			readonly clinicMode?: string | undefined;
			readonly staffName?: string | undefined;
	  }
	| { readonly kind: "emergency_rescue" }
	| { readonly kind: "doctor_mobile_shift"; readonly doctorId?: string | undefined }
	| { readonly kind: "clinical_tasks"; readonly patientId?: string | null | undefined }
	| { readonly kind: "tooth_context"; readonly toothNumber?: number | undefined }
	| { readonly kind: "ct_selector"; readonly patientId?: string | undefined }
	| { readonly kind: "doctor_wallet" }
	| {
			readonly kind: "treatment_plan_presenter";
			readonly patientId?: string | undefined;
			readonly planId?: string | undefined;
	  }
	| {
			readonly kind: "shift_studio";
			readonly mode?: "current" | "journal" | "closing" | undefined;
	  }
	| {
			readonly kind: "doctor_payroll_detail";
			readonly detail?: DoctorPayrollPayload | undefined;
	  }
	| {
			readonly kind: "duplicate_merge";
			readonly patientId?: string | undefined;
	  };

const CT_MODAL_KINDS = new Set<OrchestratedModalSurface["kind"]>([
	"cbct_direct",
	"dicom_viewer",
	"ct_selector",
	"rvg_capture",
]);

export const ORCHESTRATED_PRIMARY_MODAL_IDS = new Set<string>([
	"loyalty",
	"duplicate_merge",
	"emergency_rescue",
	"doctor_payroll",
	"payroll",
	"lab_order",
	"dental_lab",
	"lab",
	"lab_hub",
	"dicom_viewer",
	"cbct_implant_studio",
	"medical_record",
]);

function clearOrchestratedUrlParams(): void {
	clearStudioFromBrowserUrl();
	if (typeof window === "undefined" || !window.location?.href) return;
	const url = new URL(window.location.href);
	let changed = false;
	for (const key of EXTRA_URL_PARAMS_TO_CLEAR) {
		if (url.searchParams.has(key)) {
			url.searchParams.delete(key);
			changed = true;
		}
	}
	if (changed && window.history?.replaceState) {
		window.history.replaceState({}, "", url.pathname + (url.search || "") + url.hash);
	}
}

function syncCtActiveAttribute(surface: OrchestratedModalSurface | null): void {
	if (typeof document === "undefined") return;
	const active = surface ? CT_MODAL_KINDS.has(surface.kind) : false;
	document.documentElement.setAttribute("data-ct-active", active ? "true" : "false");
}

function buildActiveSurfaceSnapshot(
	surface: OrchestratedModalSurface | null,
	boundPatientId: string | null,
): {
	studioKind: string;
	subTab?: string | undefined;
	entityId?: string | undefined;
	entityType?: string | undefined;
	activeStudyUid?: string | undefined;
} | null {
	if (!surface) return null;
	const subTab =
		"initialTab" in surface && typeof surface.initialTab === "string"
			? surface.initialTab
			: "section" in surface && typeof surface.section === "string"
				? surface.section
				: "mode" in surface && typeof surface.mode === "string"
					? surface.mode
					: "initialDocType" in surface && typeof surface.initialDocType === "string"
						? surface.initialDocType
						: undefined;
	const studyUid =
		"studyId" in surface && typeof surface.studyId === "string"
			? surface.studyId
			: "payload" in surface &&
				  surface.payload &&
				  typeof surface.payload === "object" &&
				  "studyId" in surface.payload &&
				  typeof surface.payload.studyId === "string"
				? surface.payload.studyId
				: undefined;
	const orderId =
		"payload" in surface &&
		surface.payload &&
		typeof surface.payload === "object" &&
		"orderId" in surface.payload &&
		typeof surface.payload.orderId === "string" &&
		surface.payload.orderId.trim()
			? surface.payload.orderId.trim()
			: "orderId" in surface && typeof surface.orderId === "string" && surface.orderId.trim()
				? surface.orderId.trim()
				: undefined;
	const toothNumber =
		"toothNumber" in surface &&
		typeof surface.toothNumber === "number" &&
		Number.isInteger(surface.toothNumber) &&
		((surface.toothNumber >= 11 && surface.toothNumber <= 48) ||
			(surface.toothNumber >= 51 && surface.toothNumber <= 85))
			? String(surface.toothNumber)
			: undefined;
	const doctorId =
		"detail" in surface &&
		surface.detail &&
		typeof surface.detail === "object" &&
		"doctorId" in surface.detail &&
		typeof surface.detail.doctorId === "string" &&
		surface.detail.doctorId.trim()
			? surface.detail.doctorId.trim()
			: "doctorId" in surface && typeof surface.doctorId === "string" && surface.doctorId.trim()
				? surface.doctorId.trim()
				: undefined;
	const invoiceId =
		"invoiceId" in surface && typeof surface.invoiceId === "string" && surface.invoiceId.trim()
			? surface.invoiceId.trim()
			: undefined;
	const planId =
		"planId" in surface && typeof surface.planId === "string" && surface.planId.trim()
			? surface.planId.trim()
			: undefined;
	const patientId =
		("patientId" in surface && typeof surface.patientId === "string" && surface.patientId.trim()) ||
		("payload" in surface &&
			surface.payload &&
			typeof surface.payload === "object" &&
			"patientId" in surface.payload &&
			typeof surface.payload.patientId === "string" &&
			surface.payload.patientId.trim()) ||
		boundPatientId?.trim() ||
		undefined;
	let entityId: string | undefined;
	let entityType: string | undefined;
	if (invoiceId) {
		entityId = invoiceId;
		entityType = "invoice";
	} else if (planId) {
		entityId = planId;
		entityType = "treatment_plan";
	} else if (orderId) {
		entityId = orderId;
		entityType = "lab_order";
	} else if (toothNumber) {
		entityId = toothNumber;
		entityType = "tooth";
	} else if (doctorId) {
		entityId = doctorId;
		entityType = "doctor_payroll";
	} else if (patientId) {
		entityId = patientId;
		entityType = "patient";
	}
	return {
		studioKind: surface.kind,
		...(subTab ? { subTab } : {}),
		...(entityId ? { entityId } : {}),
		...(entityType ? { entityType } : {}),
		...(studyUid ? { activeStudyUid: studyUid } : {}),
	};
}

function syncAppActiveSurfaceSnapshot(
	surface: OrchestratedModalSurface | null,
	boundPatientId: string | null,
): void {
	useAppStore
		.getState()
		.setActiveSurfaceSnapshot(buildActiveSurfaceSnapshot(surface, boundPatientId));
}

function captureOpenerElement(): HTMLElement | null {
	if (typeof document === "undefined") return null;
	const el = document.activeElement;
	return el instanceof HTMLElement ? el : null;
}

function restoreOpenerFocus(el: HTMLElement | null): void {
	if (!el || typeof document === "undefined") return;
	if (!document.contains(el)) return;
	if (typeof el.focus === "function") {
		el.focus({ preventScroll: true });
	}
}

function currentLocationSignature(): string | null {
	if (typeof window === "undefined" || !window.location) return null;
	return `${window.location.pathname ?? ""}|${window.location.search ?? ""}|${window.location.hash ?? ""}`;
}

export function resolveModalSurfaceFromLocation(
	rawSearch: string,
	rawHash: string,
): OrchestratedModalSurface | null {
	const topLevel = parseTopLevelSurface({ search: rawSearch, hash: rawHash });
	if (topLevel.surface === "public_portal") {
		return null;
	}

	const studio = resolveClinicRoute(rawSearch, rawHash).studio;
	const urlPatientId = extractPatientIdFromLocation(rawSearch, rawHash);
	if (studio) return studio;

	if (isCbctDirectActive(rawSearch, rawHash)) {
		return { kind: "cbct_direct", ...(urlPatientId ? { patientId: urlPatientId } : {}) };
	}
	if (hasLocationToken(rawSearch, rawHash, ["ct-selector", "ct_selector"])) {
		return { kind: "ct_selector", ...(urlPatientId ? { patientId: urlPatientId } : {}) };
	}
	if (hasLocationToken(rawSearch, rawHash, ["egisz", "remd"])) {
		return { kind: "egisz_remd" };
	}
	if (hasLocationToken(rawSearch, rawHash, ["visiograph", "rvg", "direct-rvg"])) {
		return { kind: "rvg_capture", ...(urlPatientId ? { patientId: urlPatientId } : {}) };
	}
	if (hasLocationToken(rawSearch, rawHash, ["imaging-export"])) {
		return { kind: "imaging_export", ...(urlPatientId ? { patientId: urlPatientId } : {}) };
	}
	if (hasLocationToken(rawSearch, rawHash, ["lab-create"])) {
		return { kind: "lab_order" };
	}
	if (hasLocationToken(rawSearch, rawHash, ["tooth-drawer", "tooth-card"])) {
		return { kind: "tooth_context" };
	}
	if (hasLocationToken(rawSearch, rawHash, ["tasks", "clinical-tasks"])) {
		return { kind: "clinical_tasks", ...(urlPatientId ? { patientId: urlPatientId } : {}) };
	}
	if (hasLocationToken(rawSearch, rawHash, ["doctor-portal", "mobile-shift"])) {
		return { kind: "doctor_mobile_shift" };
	}
	if (hasLocationToken(rawSearch, rawHash, ["wallet", "doctor-wallet", "payout"])) {
		return { kind: "doctor_wallet" };
	}
	if (hasLocationToken(rawSearch, rawHash, ["rapid-onboarding"])) {
		return { kind: "rapid_onboarding" };
	}
	if (hasLocationToken(rawSearch, rawHash, ["shift-journal"])) {
		return { kind: "shift_studio", mode: "journal" };
	}
	if (hasLocationToken(rawSearch, rawHash, ["shift-closing", "z-report", "zreport"])) {
		return { kind: "shift_close" };
	}
	return null;
}

export interface OpenModalOptions {
	readonly pushBack?: boolean | OrchestratedModalSurface | undefined;
	readonly patientId?: string | null | undefined;
}

export interface ModalOrchestratorStore {
	readonly active: OrchestratedModalSurface | null;
	readonly backStack: readonly OrchestratedModalSurface[];
	readonly boundPatientId: string | null;
	readonly draftResetNonce: number;
	readonly openerElement: HTMLElement | null;
	readonly openedFromLocation: boolean;
	readonly openedAtLocation: string | null;

	readonly open: (surface: OrchestratedModalSurface, options?: OpenModalOptions) => void;
	readonly openStudio: (
		studio: WorkspaceOverlayStudio,
		pushBackStack?: WorkspaceOverlayStudio,
	) => void;
	readonly back: () => void;
	readonly close: (options?: { readonly clearStack?: boolean | undefined }) => void;
	readonly closeAll: () => void;
	readonly syncFromLocation: () => void;
	readonly onPatientChanged: (nextPatientId: string | null) => void;
}

export const useModalOrchestratorStore = create<ModalOrchestratorStore>((set, get) => ({
	active: null,
	backStack: [],
	boundPatientId: null,
	draftResetNonce: 0,
	openerElement: null,
	openedFromLocation: false,
	openedAtLocation: null,

	open: (surface, options) => {
		const prev = get();
		const nextBackStack = [...prev.backStack];
		if (options?.pushBack === true && prev.active) {
			nextBackStack.push(prev.active);
		} else if (options?.pushBack && typeof options.pushBack === "object") {
			nextBackStack.push(options.pushBack);
		}

		const currentSurfaceModal = useUiSurfaceStore.getState().primaryModal;
		if (currentSurfaceModal && ORCHESTRATED_PRIMARY_MODAL_IDS.has(currentSurfaceModal.id)) {
			useUiSurfaceStore.getState().closePrimaryModal(currentSurfaceModal.id);
		}

		const resolvedPatientId =
			options?.patientId !== undefined
				? options.patientId
				: "patientId" in surface && typeof surface.patientId === "string"
					? surface.patientId
					: usePatientStore.getState().selectedPatientId ??
						useAppStore.getState().activePatientId ??
						null;

		const openerElement = prev.active ? prev.openerElement : captureOpenerElement();

		set({
			active: surface,
			backStack: nextBackStack,
			boundPatientId: resolvedPatientId,
			openerElement,
			openedFromLocation: false,
			openedAtLocation: currentLocationSignature(),
		});
		syncCtActiveAttribute(surface);
		syncAppActiveSurfaceSnapshot(surface, resolvedPatientId);
		emitClinicEvent("studio:opened", { kind: surface.kind });
	},

	openStudio: (studio, pushBackStack) => {
		get().open(studio, pushBackStack ? { pushBack: pushBackStack } : undefined);
	},

	back: () => {
		const prev = get();
		if (prev.backStack.length > 0) {
			const nextStack = prev.backStack.slice(0, -1);
			const previousSurface = prev.backStack[prev.backStack.length - 1] ?? null;
			set({
				active: previousSurface,
				backStack: nextStack,
				draftResetNonce: prev.draftResetNonce + 1,
			});
			syncCtActiveAttribute(previousSurface);
			syncAppActiveSurfaceSnapshot(previousSurface, prev.boundPatientId);
			return;
		}
		get().closeAll();
	},

	close: (options) => {
		if (options?.clearStack) {
			get().closeAll();
			return;
		}
		get().back();
	},

	closeAll: () => {
		const prev = get();
		const closedKind = prev.active?.kind;
		const opener = prev.openerElement;
		set({
			active: null,
			backStack: [],
			draftResetNonce: prev.draftResetNonce + 1,
			openerElement: null,
			openedFromLocation: false,
			openedAtLocation: null,
		});
		syncCtActiveAttribute(null);
		syncAppActiveSurfaceSnapshot(null, null);
		clearOrchestratedUrlParams();

		const currentSurfaceModal = useUiSurfaceStore.getState().primaryModal;
		if (currentSurfaceModal && ORCHESTRATED_PRIMARY_MODAL_IDS.has(currentSurfaceModal.id)) {
			useUiSurfaceStore.getState().closePrimaryModal(currentSurfaceModal.id);
		}

		restoreOpenerFocus(opener);
		emitClinicEvent("studio:closed", { kind: closedKind });
	},

	syncFromLocation: () => {
		if (typeof window === "undefined") return;
		const locSig = currentLocationSignature();
		const urlPatientId = extractPatientIdFromLocation(
			window.location.search ?? "",
			window.location.hash ?? "",
		);
		if (urlPatientId) {
			if (usePatientStore.getState().selectedPatientId !== urlPatientId) {
				usePatientStore.getState().setSelectedPatientId(urlPatientId);
			}
			if (useAppStore.getState().activePatientId !== urlPatientId) {
				useAppStore.getState().setActivePatientId(urlPatientId);
			}
			if (useActivePatientWorkspaceStore.getState().activePatientId !== urlPatientId) {
				useActivePatientWorkspaceStore.getState().setActivePatientId(urlPatientId);
			}
		}
		const surface = resolveModalSurfaceFromLocation(window.location.search, window.location.hash);
		if (surface) {
			const surfacePatientId =
				"patientId" in surface && typeof surface.patientId === "string"
					? surface.patientId
					: urlPatientId;
			set((prev) => ({
				active: surface,
				backStack: [],
				boundPatientId: surfacePatientId ?? prev.boundPatientId,
				draftResetNonce: prev.draftResetNonce + 1,
				openedFromLocation: true,
				openedAtLocation: locSig,
			}));
			syncCtActiveAttribute(surface);
			syncAppActiveSurfaceSnapshot(surface, surfacePatientId ?? get().boundPatientId);
			return;
		}
		const prev = get();
		if (!prev.active) {
			if (prev.openedFromLocation || prev.openedAtLocation !== null) {
				set({ openedFromLocation: false, openedAtLocation: null });
			}
			return;
		}
		const navigatedAway =
			prev.openedFromLocation ||
			(prev.openedAtLocation !== null && prev.openedAtLocation !== locSig);
		if (!navigatedAway) {
			return;
		}
		const closedKind = prev.active.kind;
		const opener = prev.openerElement;
		set({
			active: null,
			backStack: [],
			draftResetNonce: prev.draftResetNonce + 1,
			openerElement: null,
			openedFromLocation: false,
			openedAtLocation: null,
		});
		syncCtActiveAttribute(null);
		syncAppActiveSurfaceSnapshot(null, null);
		const currentSurfaceModal = useUiSurfaceStore.getState().primaryModal;
		if (currentSurfaceModal && ORCHESTRATED_PRIMARY_MODAL_IDS.has(currentSurfaceModal.id)) {
			useUiSurfaceStore.getState().closePrimaryModal(currentSurfaceModal.id);
		}
		restoreOpenerFocus(opener);
		emitClinicEvent("studio:closed", { kind: closedKind });
	},

	onPatientChanged: (nextPatientId) => {
		const prev = get();
		if (prev.boundPatientId === nextPatientId) return;
		set({
			boundPatientId: nextPatientId,
			draftResetNonce: prev.draftResetNonce + 1,
		});
	},
}));

onClinicEvent("studio:open", ({ studio, pushBackStack }) => {
	useModalOrchestratorStore.getState().openStudio(studio, pushBackStack);
});

onClinicEvent("studio:close", () => {
	useModalOrchestratorStore.getState().closeAll();
});

onClinicEvent("ui:close-modals", () => {
	useModalOrchestratorStore.getState().closeAll();
});

onClinicEvent("ui:close-all-surfaces", () => {
	useModalOrchestratorStore.getState().closeAll();
});

onClinicEvent("patient:open-recalls-hub", (detail) => {
	const store = useModalOrchestratorStore.getState();
	if (store.active?.kind === "recalls") {
		return;
	}
	const patientId =
		detail && typeof detail === "object" && "patientId" in detail && typeof detail.patientId === "string" && detail.patientId.trim()
			? detail.patientId.trim()
			: undefined;
	store.open({
		kind: "recalls",
		...(patientId ? { patientId } : {}),
	});
});

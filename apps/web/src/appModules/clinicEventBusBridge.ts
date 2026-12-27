/**
 * apps/web/src/appModules/clinicEventBusBridge.ts
 *
 * W14: Канонический мост жизненно важных событий `clinicEventBus`:
 * - `workspace:navigate` -> валидированный переход по allowlist маршрутов (`PrimaryWorkspaceView` -> `AppView` + `hashRouteBus`)
 * - `cashbox:updated` -> ретрансляция в живой `cashbox:refresh` для обновления смены и счетов
 * - `desktop:open-*` -> открытие соответствующих экранов / студий по горячим клавишам десктопа
 *
 * Каждый слушатель строго проверяет payload, запрещает open-redirect/мусорные `#hash`,
 * и возвращает idempotent cleanup для `useEffect`.
 */

import type { PrimaryWorkspaceView } from "@dental/shared";
import { emitClinicEvent, onClinicEvent } from "../lib/clinicEventBus.js";
import { navigateClinicHash } from "../router/hashRouteBus.js";
import { primaryViewToAppView } from "../router/routeResolver.js";
import { useClinicShellStore } from "../store/useClinicShellStore.js";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore.js";
import { usePatientStore } from "../store/patientStore.js";
import { useUiSurfaceStore } from "../store/uiSurfaceStore.js";
import { isAppView, type AppView } from "../utils/routeUtils.js";

const ALLOWED_PRIMARY_VIEWS: ReadonlySet<string> = new Set<PrimaryWorkspaceView>([
	"shift",
	"schedule",
	"patients",
	"visit",
	"treatment_plans",
	"documents",
	"finance",
	"inventory",
	"warehouse",
	"analytics",
	"communications",
	"leads",
	"lab",
	"imaging",
	"settings",
	"marketing",
	"scanner",
	"pricelist",
]);

const UNSAFE_NAV_TOKEN_RE = /^(?:https?:|javascript:|data:|\/\/)/i;

function readCleanString(record: Record<string, unknown>, key: string): string | undefined {
	const raw = record[key];
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (!trimmed || UNSAFE_NAV_TOKEN_RE.test(trimmed)) return undefined;
	return trimmed;
}

function readSafeRouteSegment(record: Record<string, unknown>, key: string): string | undefined {
	const val = readCleanString(record, key);
	if (!val) return undefined;
	if (!/^[a-zA-Z0-9_-]{1,64}$/.test(val)) return undefined;
	return val;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface WorkspaceNavigateResult {
	readonly applied: boolean;
	readonly targetView?: AppView | undefined;
	readonly subTab?: string | undefined;
	readonly patientId?: string | undefined;
}

export function resolveSafeWorkspaceNavigation(payload: unknown): WorkspaceNavigateResult {
	if (!isPlainRecord(payload)) return { applied: false };
	const rawView = readCleanString(payload, "view");
	if (!rawView || !ALLOWED_PRIMARY_VIEWS.has(rawView)) {
		return { applied: false };
	}

	const primaryView = rawView as PrimaryWorkspaceView;
	const targetView = primaryViewToAppView(primaryView);
	if (!isAppView(targetView)) {
		return { applied: false };
	}

	const rawSubTab = readSafeRouteSegment(payload, "subTab");
	const subTab = primaryView === "pricelist" ? "prices" : rawSubTab;
	const entityId = readCleanString(payload, "entityId");
	const patientId =
		readCleanString(payload, "patientId") ??
		(primaryView === "patients" ? entityId : undefined);

	return {
		applied: true,
		targetView,
		...(subTab !== undefined ? { subTab } : {}),
		...(patientId !== undefined ? { patientId } : {}),
	};
}

export function applyWorkspaceNavigateEvent(payload: unknown): WorkspaceNavigateResult {
	const resolved = resolveSafeWorkspaceNavigation(payload);
	if (!resolved.applied || !resolved.targetView) {
		return { applied: false };
	}

	const shellStore = useClinicShellStore.getState();
	if (shellStore.currentView !== resolved.targetView) {
		shellStore.setCurrentView(resolved.targetView);
	}
	if (resolved.targetView === "settings" && resolved.subTab) {
		shellStore.setSettingsTab(resolved.subTab);
	}
	if (resolved.patientId) {
		usePatientStore.getState().setSelectedPatientId(resolved.patientId);
	}

	navigateClinicHash({
		view: resolved.targetView,
		...(resolved.subTab !== undefined ? { subTab: resolved.subTab } : {}),
		...(resolved.patientId !== undefined ? { patientId: resolved.patientId } : {}),
		preserveParams: true,
	});

	return resolved;
}

function readOptionalPatientId(payload: unknown): string | undefined {
	if (!isPlainRecord(payload)) return undefined;
	return readCleanString(payload, "patientId");
}

/**
 * Подключает корневые обработчики `clinicEventBus` в смонтированном workspace shell.
 * Возвращает idempotent cleanup для `useEffect`.
 */
export function attachClinicEventBusBridge(): () => void {
	const unsubs: Array<() => void> = [];

	unsubs.push(
		onClinicEvent("workspace:navigate", (payload) => {
			applyWorkspaceNavigateEvent(payload);
		}),
	);

	// Мост кассовых обновлений из планов лечения (`useStudioPlanLifecycle`) в живой `cashbox:refresh`
	unsubs.push(
		onClinicEvent("cashbox:updated", (payload) => {
			emitClinicEvent("cashbox:refresh", payload);
		}),
	);

	// Горячие клавиши десктопа (F4/F7/F8/F9/F10/F12) + PatientHeaderActionsMenu/TreatmentPlansTab
	unsubs.push(
		onClinicEvent("desktop:open-odontogram", (payload) => {
			const patientId = readOptionalPatientId(payload);
			if (patientId) usePatientStore.getState().setSelectedPatientId(patientId);
			applyWorkspaceNavigateEvent({
				view: "visit",
				...(patientId ? { patientId } : {}),
			});
			emitClinicEvent("visit:tab-change", { tab: "formula", ...(patientId ? { patientId } : {}) });
		}),
	);

	unsubs.push(
		onClinicEvent("desktop:open-visiograph", (payload) => {
			const patientId = readOptionalPatientId(payload);
			if (patientId) usePatientStore.getState().setSelectedPatientId(patientId);
			applyWorkspaceNavigateEvent({
				view: "imaging",
				...(patientId ? { patientId } : {}),
			});
		}),
	);

	unsubs.push(
		onClinicEvent("desktop:open-treatment-plan", (payload) => {
			const patientId = readOptionalPatientId(payload);
			if (patientId) usePatientStore.getState().setSelectedPatientId(patientId);
			const planId = isPlainRecord(payload) ? readCleanString(payload, "planId") : undefined;
			applyWorkspaceNavigateEvent({
				view: "treatment_plans",
				...(patientId ? { patientId } : {}),
				...(planId ? { entityId: planId } : {}),
			});
		}),
	);

	unsubs.push(
		onClinicEvent("desktop:open-checkout", (payload) => {
			const patientId = readOptionalPatientId(payload);
			if (patientId) usePatientStore.getState().setSelectedPatientId(patientId);
			useUiSurfaceStore.getState().openPrimaryModal("cashbox", {
				mode: "checkout",
				...(patientId ? { patientId } : {}),
			});
		}),
	);

	unsubs.push(
		onClinicEvent("desktop:open-documents", (payload) => {
			const patientId = readOptionalPatientId(payload);
			if (patientId) usePatientStore.getState().setSelectedPatientId(patientId);
			applyWorkspaceNavigateEvent({
				view: "documents",
				...(patientId ? { patientId } : {}),
			});
		}),
	);

	unsubs.push(
		onClinicEvent("desktop:print-active-diary", () => {
			if (typeof window !== "undefined" && typeof window.print === "function") {
				window.print();
			}
		}),
	);

	unsubs.push(
		onClinicEvent("desktop:clinical-rules", () => {
			useModalOrchestratorStore.getState().openStudio({
				kind: "knowledge_base",
				initialTab: useClinicShellStore.getState().currentView || "quick_start",
			});
		}),
	);

	return () => {
		for (const unsub of unsubs) {
			unsub();
		}
	};
}

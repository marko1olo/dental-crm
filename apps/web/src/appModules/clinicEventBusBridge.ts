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
import { emitClinicEvent, navigateToStudio, onClinicEvent } from "../lib/clinicEventBus.js";
import { attachDesktopHardwareWatchBridge } from "../services/hardware/desktopHardwareWatchBridge.js";
import { navigateClinicHash } from "../router/hashRouteBus.js";
import { primaryViewToAppView } from "../router/routeResolver.js";
import { useClinicShellStore } from "../store/useClinicShellStore.js";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore.js";
import { usePatientStore } from "../store/patientStore.js";
import { useUiSurfaceStore } from "../store/uiSurfaceStore.js";
import { isAppView, type AppView } from "../utils/routeUtils.js";

const ALLOWED_PRIMARY_VIEWS: ReadonlySet<PrimaryWorkspaceView> = new Set<PrimaryWorkspaceView>([
	"shift",
	"schedule",
	"patients",
	"visit",
	"treatment_plans",
	"documents",
	"finance",
	"warehouse",
	"analytics",
	"communications",
	"leads",
	"lab",
	"imaging",
	"settings",
	"pricelist",
]);

const ALLOWED_DIRECT_APP_VIEWS: ReadonlySet<AppView> = new Set<AppView>([
	"inventory",
	"marketing",
	"scanner",
]);

function isAllowedPrimaryView(value: string): value is PrimaryWorkspaceView {
	for (const item of ALLOWED_PRIMARY_VIEWS) {
		if (item === value) return true;
	}
	return false;
}

function isAllowedDirectAppView(value: string): value is AppView {
	for (const item of ALLOWED_DIRECT_APP_VIEWS) {
		if (item === value) return true;
	}
	return false;
}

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
	if (!rawView) {
		return { applied: false };
	}

	let targetView: AppView | null = null;
	if (isAllowedPrimaryView(rawView)) {
		const mapped = primaryViewToAppView(rawView);
		if (isAppView(mapped)) targetView = mapped;
	} else if (isAllowedDirectAppView(rawView) && isAppView(rawView)) {
		targetView = rawView;
	}
	if (!targetView) {
		return { applied: false };
	}

	const rawSubTab = readSafeRouteSegment(payload, "subTab");
	const subTab = rawView === "pricelist" ? "prices" : rawSubTab;
	const entityId = readCleanString(payload, "entityId");
	const patientId =
		readCleanString(payload, "patientId") ??
		(rawView === "patients" ? entityId : undefined);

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

function readOptionalIsoDate(payload: unknown): string | undefined {
	if (!isPlainRecord(payload)) return undefined;
	const raw = readCleanString(payload, "date");
	if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
	return raw;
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
		onClinicEvent("desktop:new-appointment", (payload) => {
			const patientId = readOptionalPatientId(payload);
			const date = readOptionalIsoDate(payload);
			navigateToStudio({
				kind: "quick_booking",
				...(patientId ? { patientId } : {}),
				...(date ? { slotIso: `${date}T10:00:00` } : {}),
			});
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

	// Фоновая досылка медиа (mediaSyncQueue.ts) -> обновление миниатюр снимков и фотопротокола визита
	unsubs.push(
		onClinicEvent("desktop:media-synced", (payload) => {
			if (!isPlainRecord(payload)) return;
			const mediaId = readCleanString(payload, "mediaId");
			const patientId = readOptionalPatientId(payload);
			if (!mediaId || !patientId) return;
			const remoteUrl = readCleanString(payload, "remoteUrl");
			const rawTooth = payload.toothNumber;
			const toothNumber =
				typeof rawTooth === "number" && Number.isInteger(rawTooth) && rawTooth >= 11 && rawTooth <= 85
					? rawTooth
					: undefined;
			const detail = {
				mediaId,
				patientId,
				...(toothNumber !== undefined ? { toothNumber } : {}),
				...(remoteUrl ? { remoteUrl } : {}),
				source: "media-sync-queue",
			};
			emitClinicEvent("radiology:xray-updated", detail);
			emitClinicEvent("odontogram:photo-captured", detail);
		}),
	);

	// Пробуждение по push-уведомлению (pushNotificationsBridge.ts) -> обновление расписания
	unsubs.push(
		onClinicEvent("desktop:fcm-wake-up", (payload) => {
			const pushType =
				isPlainRecord(payload) && isPlainRecord(payload.data)
					? readCleanString(payload.data, "type")
					: undefined;
			emitClinicEvent("schedule:refresh", {
				source: "fcm-wake-up",
				...(pushType ? { type: pushType } : {}),
			});
		}),
	);

	// Мост локального Watch Folder Electron (`dente:dicom-file-detected` / `dente:hardware-file-detected`)
	unsubs.push(attachDesktopHardwareWatchBridge());

	return () => {
		for (const unsub of unsubs) {
			unsub();
		}
	};
}

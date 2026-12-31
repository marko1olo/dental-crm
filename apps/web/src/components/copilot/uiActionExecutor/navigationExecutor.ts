/**
 * navigationExecutor.ts — CRM view navigation, studio surface dispatch, and deep-link
 * payload resolution for Copilot UI commands (Layer 2 of the uiActionExecutor DAG).
 */

import type { PrimaryWorkspaceView } from "@dental/shared";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useVisitStore } from "../../../store/visitStore";
import { isAppView, type AppView } from "../../../utils/routeUtils";
import { readOptionalStringProp } from "../../../utils/typeGuards";
import {
	invalidateKeys,
	readOptionalToothNumber,
	type CopilotToolSideEffectOutcome,
} from "./sharedHelpers";
import { SURFACE_OPENERS } from "./surfaceOpeners";

const WORKSPACE_VIEW_ALIAS: Readonly<Record<AppView, PrimaryWorkspaceView>> = {
	shift: "shift",
	schedule: "schedule",
	patients: "patients",
	pipeline: "treatment_plans",
	imaging: "imaging",
	visit: "visit",
	documents: "documents",
	finance: "finance",
	analytics: "analytics",
	communications: "communications",
	inventory: "warehouse",
	lab: "lab",
	scanner: "warehouse",
	leads: "leads",
	settings: "settings",
	marketing: "analytics",
};

const DEEP_LINK_STATIC_VIEW_MAP = new Map<string, string>([
	["billing", "finance"],
	["plans", "pipeline"],
	["emr", "visit"],
	["patients", "patients"],
	["imaging", "imaging"],
	["documents", "documents"],
	["lab", "lab"],
	["inventory", "inventory"],
	["settings", "settings"],
]);

function normalizeSettingsSubTab(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	const lower = raw.trim().toLowerCase();
	if (lower === "general") return "clinic";
	if (lower === "pricing") return "prices";
	return raw.trim();
}

function dispatchRefreshQueries(
	rawQueries: unknown,
	invalidatedKeys: string[],
	emittedEvents: string[],
): void {
	const refreshQueries = Array.isArray(rawQueries)
		? rawQueries.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
		: [];
	if (refreshQueries.length === 0) return;

	invalidateKeys(refreshQueries, invalidatedKeys);
	if (refreshQueries.includes("appointments")) {
		emitClinicEvent("schedule:refresh", undefined);
		emittedEvents.push("schedule:refresh");
	}
	if (refreshQueries.includes("invoices")) {
		emitClinicEvent("invoices:updated", undefined);
		emittedEvents.push("invoices:updated");
	}
	if (refreshQueries.includes("inventory")) {
		emitClinicEvent("inventory:reload", undefined);
		emittedEvents.push("inventory:reload");
	}
	if (refreshQueries.includes("labOrders")) {
		emitClinicEvent("labOrder:updated", undefined);
		emittedEvents.push("labOrder:updated");
	}
}

export function executeNavigateCrmUiAction(
	resultRec: Record<string, unknown>,
	invalidatedKeys: string[],
	emittedEvents: string[],
): Partial<CopilotToolSideEffectOutcome> {
	const appStore = useAppStore.getState();
	const patientStore = usePatientStore.getState();
	const visitStore = useVisitStore.getState();

	const rawTargetView = readOptionalStringProp(resultRec, "targetView");
	const patientId = readOptionalStringProp(resultRec, "patientId");
	const patientName = readOptionalStringProp(resultRec, "patientName");
	const subTab = readOptionalStringProp(resultRec, "subTab");
	const openSurface = readOptionalStringProp(resultRec, "openSurface");
	const articleSlug = readOptionalStringProp(resultRec, "articleSlug");
	const initialTab = readOptionalStringProp(resultRec, "initialTab") ?? subTab;
	const scheduleDate = readOptionalStringProp(resultRec, "scheduleDate");
	const toothNumber = readOptionalToothNumber(resultRec.toothNumber);

	let navigatedView: string | undefined;
	let selectedPatientId: string | undefined;
	let openedSurface: string | undefined;

	if (patientId) {
		selectedPatientId = patientId;
		if (patientStore.selectedPatientId !== patientId) {
			patientStore.setSelectedPatientId(patientId);
		}
		if (appStore.activePatientId !== patientId) {
			appStore.setActivePatientId(patientId);
		}
		emitClinicEvent("patient:select", {
			patientId,
			...(patientName ? { patientName } : {}),
		});
		emittedEvents.push("patient:select");
	}

	if (toothNumber !== undefined) {
		appStore.setActiveTooth(toothNumber);
		visitStore.setActiveToothNumber(toothNumber);
		emitClinicEvent("odontogram:select-tooth", { toothNumber, patientId: patientId ?? appStore.activePatientId });
		emittedEvents.push("odontogram:select-tooth");
	}

	if (rawTargetView === "pricelist") {
		navigatedView = "pricelist";
		appStore.setCurrentView("settings");
		appStore.setSettingsTab("prices");
		navigateClinicHash({
			view: "settings",
			subTab: "prices",
			...(patientId ? { patientId } : {}),
			...(scheduleDate ? { date: scheduleDate } : {}),
		});
		emitClinicEvent("workspace:navigate", {
			view: "pricelist",
			subTab: "prices",
			...(patientId ? { entityId: patientId } : {}),
		});
		emittedEvents.push("workspace:navigate");
	} else if (rawTargetView && isAppView(rawTargetView)) {
		navigatedView = rawTargetView;
		appStore.setCurrentView(rawTargetView);
		const normalizedSubTab =
			rawTargetView === "settings" ? normalizeSettingsSubTab(subTab) : subTab;
		if (rawTargetView === "settings" && normalizedSubTab) {
			appStore.setSettingsTab(normalizedSubTab);
		}
		const effectiveSubTab =
			rawTargetView === "marketing"
				? normalizedSubTab && normalizedSubTab !== "marketing_view"
					? normalizedSubTab.startsWith("marketing:")
						? normalizedSubTab
						: `marketing:${normalizedSubTab}`
					: "marketing_view"
				: normalizedSubTab ??
					(rawTargetView === "scanner" ? "sterilization" : undefined);
		navigateClinicHash({
			view: rawTargetView,
			...(effectiveSubTab ? { subTab: effectiveSubTab } : {}),
			...(patientId ? { patientId } : {}),
			...(scheduleDate ? { date: scheduleDate } : {}),
		});
		emitClinicEvent("workspace:navigate", {
			view: WORKSPACE_VIEW_ALIAS[rawTargetView],
			...(effectiveSubTab ? { subTab: effectiveSubTab } : {}),
			...(patientId ? { entityId: patientId } : {}),
		});
		emittedEvents.push("workspace:navigate");
	}

	if (scheduleDate) {
		emitClinicEvent("schedule:date-change", { date: scheduleDate });
		emittedEvents.push("schedule:date-change");
	}

	if (openSurface) {
		openedSurface = openSurface;
		const opener = SURFACE_OPENERS.get(openSurface);
		if (opener) {
			opener({
				resolvedSurfacePatientId: patientId ?? appStore.activePatientId ?? undefined,
				initialTab,
				articleSlug,
				scheduleDate,
				toothNumber,
				emittedEvents,
			});
		}
	}

	dispatchRefreshQueries(resultRec.refreshQueries, invalidatedKeys, emittedEvents);

	return {
		navigatedView,
		selectedPatientId,
		selectedTooth: toothNumber,
		openedSurface,
	};
}

export function buildDeepLinkNavigationPayload(
	rawTarget: string,
	resolvedPatientId: string | undefined,
): Record<string, unknown> | null {
	const target = rawTarget.trim();
	if (!target) return null;

	const [rawPrefix, rawArg] = target.split(":");
	const prefix = (rawPrefix ?? "").trim().toLowerCase();
	const arg = (rawArg ?? "").trim();

	const navPayload: Record<string, unknown> = {
		...(resolvedPatientId ? { patientId: resolvedPatientId } : {}),
	};

	if (prefix === "odontogram") {
		const tooth = readOptionalToothNumber(arg);
		navPayload.targetView = "visit";
		if (tooth !== undefined) {
			navPayload.toothNumber = tooth;
		}
		return navPayload;
	}
	if (prefix === "schedule") {
		navPayload.targetView = "schedule";
		if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
			navPayload.scheduleDate = arg;
		}
		return navPayload;
	}
	if (prefix === "cashbox") {
		navPayload.targetView = "finance";
		navPayload.openSurface = "cashbox";
		return navPayload;
	}

	const staticView = DEEP_LINK_STATIC_VIEW_MAP.get(prefix);
	if (staticView) {
		navPayload.targetView = staticView;
		return navPayload;
	}
	if (isAppView(prefix)) {
		navPayload.targetView = prefix;
		return navPayload;
	}
	return null;
}

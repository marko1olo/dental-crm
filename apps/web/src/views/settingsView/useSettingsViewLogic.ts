/**
 * @file apps/web/src/views/settingsView/useSettingsViewLogic.ts
 * @description Logic helpers for SettingsView tab filtering and routing.
 */

import type React from "react";
import {
	type SettingsTab as SettingsTabId,
	settingsTabs,
} from "../../AppConstants";
import { resolveLegacyTabToSettingsTarget } from "../../utils/routeUtils";
import { navigateClinicHash } from "../../router/hashRouteBus";
import type {
	SettingsStaffUser,
	SettingsTabItem,
	SettingsViewFeatureFlags,
} from "./types.js";

export function useFilteredSettingsTabs(
	rawSettingsTabs: SettingsTabItem[] | null | undefined,
	flags: SettingsViewFeatureFlags,
	activeStaffUser?: SettingsStaffUser | null,
): SettingsTabItem[] {
	let typed: SettingsTabItem[] =
		Array.isArray(rawSettingsTabs) && rawSettingsTabs.length > 0
			? rawSettingsTabs
			: settingsTabs.map((t) => ({ id: t.id, title: t.title, group: t.group }));

	if (!flags.hasMarketingModule) typed = typed.filter((t) => t.id !== "marketing");
	if (!flags.hasAnalyticsModule) typed = typed.filter((t) => t.id !== "reporting");
	if (!flags.hasBpmWorkflows) typed = typed.filter((t) => t.id !== "bpmn");
	if (!flags.hasClinicalRules) typed = typed.filter((t) => t.id !== "rules");
	if (!flags.hasInsuranceCoPay) typed = typed.filter((t) => t.id !== "insurance");
	if (activeStaffUser?.role === "doctor") typed = typed.filter((t) => t?.id !== "telegram");

	return typed;
}

export function selectSettingsTabHelper(
	tabId: SettingsTabId | string,
	setSettingsTab?: (tab: string) => void,
) {
	const canonicalTab = tabId === "messengers" ? "telegram" : tabId;
	setSettingsTab?.(canonicalTab);
	if (typeof window !== "undefined") {
		const target = resolveLegacyTabToSettingsTarget(canonicalTab);
		navigateClinicHash({ view: "settings", subTab: target.section, preserveParams: true });
	}
}

export function handleSettingsTabKeyboardNav(
	event: React.KeyboardEvent<HTMLButtonElement>,
	tabId: SettingsTabId,
	typedSettingsTabs: Array<{ id: SettingsTabId }>,
	onSelect: (tabId: SettingsTabId | string) => void,
) {
	const currentIndex = typedSettingsTabs.findIndex((tab) => tab.id === tabId);
	if (currentIndex < 0) return;
	const lastIndex = typedSettingsTabs.length - 1;
	const nextIndex =
		event.key === "ArrowRight" || event.key === "ArrowDown"
			? currentIndex === lastIndex ? 0 : currentIndex + 1
			: event.key === "ArrowLeft" || event.key === "ArrowUp"
				? currentIndex === 0 ? lastIndex : currentIndex - 1
				: null;
	if (nextIndex === null) return;
	event.preventDefault();
	const targetTab = typedSettingsTabs[nextIndex];
	if (!targetTab) return;
	onSelect(targetTab.id);
	window.setTimeout(() => document.getElementById(`settings-tab-${targetTab.id}`)?.focus(), 0);
}

export function buildSettingsViewLogicBag(appLogic: Record<string, unknown> | null | undefined): Record<string, unknown> {
	return {
		...(appLogic ?? {}),
		pricelistImageNote: appLogic?.pricelistImageNote ?? undefined,
		pricelistWarningsText: (w: unknown[]) => {
			const fn = appLogic?.pricelistWarningsText;
			if (typeof fn !== "function") return "";
			const res = fn(w.filter((x): x is string => typeof x === "string"));
			return typeof res === "string" ? res : "";
		},
		pricelistItemMaterialText: (it: unknown) => {
			const fn = appLogic?.pricelistItemMaterialText;
			if (!it || typeof it !== "object" || typeof fn !== "function") return "";
			const res = fn(it);
			return typeof res === "string" ? res : "";
		},
		pricelistMaterialSummaryText: (s: unknown) => {
			const fn = appLogic?.pricelistMaterialSummaryText;
			if (!s || typeof s !== "object" || typeof fn !== "function") return "";
			const res = fn(s);
			return typeof res === "string" ? res : "";
		},
	};
}

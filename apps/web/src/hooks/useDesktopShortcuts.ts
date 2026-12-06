/**
 * DENTE CRM — React Hook for Desktop Keyboard Shortcuts (A11y & Fast Operations)
 *
 * Делегирует в единый стек приоритетов HotkeyScopeRegistry без дублирующих
 * слушателей window.addEventListener("keydown").
 */

import { useEffect, useRef } from "react";
import { emitClinicEvent } from "../lib/clinicEventBus";
import {
	hotkeyScopeRegistry,
	isEditableEventTarget,
	type HotkeyBindingDescriptor,
} from "../lib/hotkeys/HotkeyScopeRegistry";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";

export interface UseDesktopShortcutsOptions {
	onSave?: () => void | Promise<void>;
	onEscape?: () => void;
	onCloseModal?: () => void;
	onSubmit?: () => void;
	onPrint?: () => void;
	onShortcutsOverlay?: () => void;
	onOpenHelpDrawer?: () => void;
	onF1Help?: () => void;
	onSearchPatient?: () => void;
	onNewAppointment?: () => void;
	onF4Odontogram?: () => void;
	onRefreshSchedule?: () => void;
	onF6ClinicalRules?: () => void;
	onF7Visiograph?: () => void;
	onF8TreatmentPlan?: () => void;
	onF9Checkout?: () => void;
	onF10Documents?: () => void;
	onF11ToggleKiosk?: () => void;
	onF12PrintDiary?: () => void;
	onCtrlFSearch?: () => void;
	onEmergencyRescue?: () => void;
	onSwitchTab?: (tabIndex: number) => void;
	interceptBrowserF5?: boolean;
	interceptBrowserF11?: boolean;
	interceptBrowserF12?: boolean;
	enabled?: boolean;
	ignoreInputsForSingleKeys?: boolean;
}

function isDesktopEnv(): boolean {
	if (typeof window === "undefined") return false;
	if (
		"denteDesktopNative" in window &&
		typeof window.denteDesktopNative === "object" &&
		window.denteDesktopNative !== null
	) {
		const bridge = window.denteDesktopNative;
		if ("isDesktop" in bridge && Boolean(bridge.isDesktop)) {
			return true;
		}
	}
	if ("electron" in window && window.electron !== undefined) return true;
	if ("__TAURI__" in window && window.__TAURI__ !== undefined) return true;
	if (
		"process" in window &&
		typeof window.process === "object" &&
		window.process !== null &&
		"versions" in window.process
	) {
		const versions = window.process.versions;
		if (
			typeof versions === "object" &&
			versions !== null &&
			"electron" in versions &&
			versions.electron !== undefined
		) {
			return true;
		}
	}
	return false;
}

export function isTypingInInputElement(target: EventTarget | null): boolean {
	return isEditableEventTarget(target);
}

export function dispatchDesktopShortcut(
	shortcut:
		| "f1"
		| "f2"
		| "f3"
		| "f4"
		| "f5"
		| "f6"
		| "f7"
		| "f8"
		| "f9"
		| "f10"
		| "f11"
		| "f12"
		| "escape"
		| "save"
		| "print"
		| "ctrl_f"
		| "tab_1"
		| "tab_2"
		| "tab_3"
		| "tab_4"
		| "tab_5"
		| "shortcuts_overlay"
		| "help_drawer"
		| "emergency_rescue",
): void {
	emitClinicEvent("desktop:shortcut", { shortcut });
}

export function useDesktopShortcuts(options: UseDesktopShortcutsOptions = {}): void {
	const { enabled = true, ignoreInputsForSingleKeys = true } = options;
	const optionsRef = useRef(options);
	optionsRef.current = options;

	useEffect(() => {
		if (!enabled || typeof window === "undefined") return;

		const scope = optionsRef.current.onCloseModal ? "modal" : "view";
		const bindings: HotkeyBindingDescriptor[] = [
			{
				id: "desktop-f1",
				combo: "f1",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					const cur = optionsRef.current;
					if (cur.onF1Help) {
						cur.onF1Help();
						dispatchDesktopShortcut("f1");
						return true;
					}
					if (cur.onShortcutsOverlay) {
						cur.onShortcutsOverlay();
						dispatchDesktopShortcut("shortcuts_overlay");
						return true;
					}
					return false;
				},
			},
			{
				id: "desktop-question-overlay",
				combo: "shift+?",
				scope,
				priority: 4,
				allowInInputs: !ignoreInputsForSingleKeys,
				handler: () => {
					const cur = optionsRef.current;
					if (!cur.onShortcutsOverlay) return false;
					cur.onShortcutsOverlay();
					dispatchDesktopShortcut("shortcuts_overlay");
					return true;
				},
			},
			{
				id: "desktop-f2",
				combo: "f2",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onSearchPatient) return false;
					optionsRef.current.onSearchPatient();
					dispatchDesktopShortcut("f2");
					return true;
				},
			},
			{
				id: "desktop-f3",
				combo: "f3",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onNewAppointment) return false;
					optionsRef.current.onNewAppointment();
					dispatchDesktopShortcut("f3");
					return true;
				},
			},
			{
				id: "desktop-f4",
				combo: "f4",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onF4Odontogram) return false;
					optionsRef.current.onF4Odontogram();
					dispatchDesktopShortcut("f4");
					return true;
				},
			},
			{
				id: "desktop-f5",
				combo: "f5",
				scope,
				priority: 4,
				allowInInputs: true,
				preventDefault: optionsRef.current.interceptBrowserF5 ?? isDesktopEnv(),
				stopPropagation: optionsRef.current.interceptBrowserF5 ?? isDesktopEnv(),
				handler: () => {
					if (!optionsRef.current.onRefreshSchedule) return false;
					optionsRef.current.onRefreshSchedule();
					dispatchDesktopShortcut("f5");
					return true;
				},
			},
			{
				id: "desktop-f6",
				combo: "f6",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onF6ClinicalRules) return false;
					optionsRef.current.onF6ClinicalRules();
					dispatchDesktopShortcut("f6");
					return true;
				},
			},
			{
				id: "desktop-f7",
				combo: "f7",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onF7Visiograph) return false;
					optionsRef.current.onF7Visiograph();
					dispatchDesktopShortcut("f7");
					return true;
				},
			},
			{
				id: "desktop-f8",
				combo: "f8",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onF8TreatmentPlan) return false;
					optionsRef.current.onF8TreatmentPlan();
					dispatchDesktopShortcut("f8");
					return true;
				},
			},
			{
				id: "desktop-f9",
				combo: "f9",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onF9Checkout) return false;
					optionsRef.current.onF9Checkout();
					dispatchDesktopShortcut("f9");
					return true;
				},
			},
			{
				id: "desktop-f10",
				combo: "f10",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onF10Documents) return false;
					optionsRef.current.onF10Documents();
					dispatchDesktopShortcut("f10");
					return true;
				},
			},
			{
				id: "desktop-f11",
				combo: "f11",
				scope,
				priority: 4,
				allowInInputs: true,
				preventDefault: optionsRef.current.interceptBrowserF11 ?? isDesktopEnv(),
				stopPropagation: optionsRef.current.interceptBrowserF11 ?? isDesktopEnv(),
				handler: () => {
					if (!optionsRef.current.onF11ToggleKiosk) return false;
					optionsRef.current.onF11ToggleKiosk();
					dispatchDesktopShortcut("f11");
					return true;
				},
			},
			{
				id: "desktop-f12",
				combo: "f12",
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.interceptBrowserF12 || !optionsRef.current.onF12PrintDiary) {
						return false;
					}
					optionsRef.current.onF12PrintDiary();
					dispatchDesktopShortcut("f12");
					return true;
				},
			},
			{
				id: "desktop-mod-s",
				combo: "mod+s",
				scope,
				priority: 5,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onSave) return false;
					void optionsRef.current.onSave();
					dispatchDesktopShortcut("save");
					return true;
				},
			},
			{
				id: "desktop-mod-f",
				combo: "mod+f",
				scope,
				priority: 5,
				allowInInputs: true,
				handler: () => {
					const cur = optionsRef.current;
					if (!cur.onCtrlFSearch && !cur.onSearchPatient) return false;
					if (cur.onCtrlFSearch) {
						cur.onCtrlFSearch();
					} else if (cur.onSearchPatient) {
						cur.onSearchPatient();
					}
					dispatchDesktopShortcut("ctrl_f");
					return true;
				},
			},
			{
				id: "desktop-mod-alt-e",
				combo: "mod+alt+e",
				scope,
				priority: 6,
				allowInInputs: true,
				handler: () => {
					if (optionsRef.current.onEmergencyRescue) {
						optionsRef.current.onEmergencyRescue();
					} else {
						useModalOrchestratorStore.getState().open({ kind: "emergency_rescue" });
					}
					dispatchDesktopShortcut("emergency_rescue");
					return true;
				},
			},
			{
				id: "desktop-mod-p",
				combo: "mod+p",
				scope,
				priority: 5,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onPrint) return false;
					optionsRef.current.onPrint();
					dispatchDesktopShortcut("print");
					return true;
				},
			},
			{
				id: "desktop-mod-enter",
				combo: "mod+enter",
				scope,
				priority: 5,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onSubmit) return false;
					optionsRef.current.onSubmit();
					return true;
				},
			},
			{
				id: "desktop-escape",
				combo: "escape",
				scope,
				priority: 5,
				allowInInputs: true,
				handler: () => {
					const closeHandler = optionsRef.current.onCloseModal || optionsRef.current.onEscape;
					if (!closeHandler) return false;
					closeHandler();
					dispatchDesktopShortcut("escape");
					return true;
				},
			},
			{
				id: "desktop-enter",
				combo: "enter",
				scope,
				priority: 2,
				allowInInputs: false,
				handler: () => {
					if (!optionsRef.current.onSubmit) return false;
					optionsRef.current.onSubmit();
					return true;
				},
			},
		];

		for (const idx of [1, 2, 3, 4, 5] as const) {
			bindings.push({
				id: `desktop-alt-${idx}`,
				combo: `alt+${idx}`,
				scope,
				priority: 4,
				allowInInputs: true,
				handler: () => {
					if (!optionsRef.current.onSwitchTab) return false;
					optionsRef.current.onSwitchTab(idx);
					dispatchDesktopShortcut(`tab_${idx}`);
					return true;
				},
			});
		}

		return hotkeyScopeRegistry.registerMany(bindings);
	}, [enabled, ignoreInputsForSingleKeys]);
}

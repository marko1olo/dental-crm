/**
 * DENTE CRM — Doctor Hotkey Dispatcher & Safe Keyboard Shortcuts
 */

import {
	hotkeyScopeRegistry,
	type HotkeyBindingDescriptor,
} from "../../lib/hotkeys/HotkeyScopeRegistry";

export interface DoctorHotkeyHandlers {
	onF1Help?: () => void;
	onF2SearchPatient?: () => void;
	onSearch?: () => void;
	onF3NewAppointment?: () => void;
	onF4Odontogram?: () => void;
	onF5RefreshSchedule?: () => void;
	onF6ClinicalRules?: () => void;
	onF7Visiograph?: () => void;
	onF8TreatmentPlan?: () => void;
	onF9Checkout?: () => void;
	onF10Documents?: () => void;
	onF11ToggleKiosk?: () => void;
	onF12PrintDiary?: () => void;
	onSave?: () => void | Promise<void>;
	onEscape?: () => void;
}

type HotkeyFn = () => void | Promise<void>;

function matchFunctionKey(k: string, c: string, h: DoctorHotkeyHandlers): HotkeyFn | undefined {
	const fMap: Record<string, HotkeyFn | undefined> = {
		F1: h.onF1Help,
		F2: h.onSearch ?? h.onF2SearchPatient,
		F3: h.onF3NewAppointment,
		F4: h.onF4Odontogram,
		F5: h.onF5RefreshSchedule,
		F6: h.onF6ClinicalRules,
		F7: h.onF7Visiograph,
		F8: h.onF8TreatmentPlan,
		F9: h.onF9Checkout,
		F10: h.onF10Documents,
		F11: h.onF11ToggleKiosk,
		F12: h.onF12PrintDiary,
	};
	return fMap[k] ?? fMap[c];
}

export function registerDoctorHotkeys(
	handlers: DoctorHotkeyHandlers,
	options: { target?: Window | HTMLElement | EventTarget; enabled?: boolean } = {},
): () => void {
	if (options.enabled === false) return () => {};
	const defaultWindow = typeof window !== "undefined" ? window : undefined;
	const useUnifiedRegistry = !options.target || options.target === defaultWindow;

	if (useUnifiedRegistry) {
		const bindings: HotkeyBindingDescriptor[] = [];
		const fnEntries: Array<[string, HotkeyFn | undefined]> = [
			["f1", handlers.onF1Help],
			["f2", handlers.onSearch ?? handlers.onF2SearchPatient],
			["f3", handlers.onF3NewAppointment],
			["f4", handlers.onF4Odontogram],
			["f5", handlers.onF5RefreshSchedule],
			["f6", handlers.onF6ClinicalRules],
			["f7", handlers.onF7Visiograph],
			["f8", handlers.onF8TreatmentPlan],
			["f9", handlers.onF9Checkout],
			["f10", handlers.onF10Documents],
			["f11", handlers.onF11ToggleKiosk],
			["f12", handlers.onF12PrintDiary],
		];

		for (const [combo, fn] of fnEntries) {
			if (!fn) continue;
			bindings.push({
				id: `doctor-${combo}`,
				combo,
				scope: "view",
				allowInInputs: true,
				handler: () => {
					void fn();
				},
			});
		}

		const searchFn = handlers.onSearch ?? handlers.onF2SearchPatient;
		if (searchFn) {
			bindings.push({
				id: "doctor-mod-k",
				combo: "mod+k",
				scope: "view",
				priority: 5,
				allowInInputs: true,
				handler: () => {
					searchFn();
				},
			});
		}
		if (handlers.onSave) {
			const saveFn = handlers.onSave;
			bindings.push({
				id: "doctor-mod-s",
				combo: "mod+s",
				scope: "view",
				allowInInputs: true,
				handler: () => {
					void saveFn();
				},
			});
		}
		if (handlers.onEscape) {
			const escFn = handlers.onEscape;
			bindings.push({
				id: "doctor-escape",
				combo: "escape",
				scope: "view",
				allowInInputs: true,
				handler: () => {
					escFn();
				},
			});
		}
		return hotkeyScopeRegistry.registerMany(bindings);
	}

	const target = options.target;
	if (!target || typeof (target as { addEventListener?: unknown }).addEventListener !== "function") {
		return () => {};
	}

	const handleKeyDown = (e: KeyboardEvent) => {
		const key = e.key ? e.key.toLowerCase() : "";
		const code = e.code || "";
		const isCtrlOrMeta = e.ctrlKey || e.metaKey;

		const fAction = matchFunctionKey(e.key, code, handlers);
		if (fAction) {
			e.preventDefault();
			e.stopPropagation();
			void fAction();
			return;
		}

		if (isCtrlOrMeta && (key === "k" || key === "л" || code === "KeyK") && !e.altKey && !e.shiftKey) {
			const search = handlers.onSearch ?? handlers.onF2SearchPatient;
			if (search) {
				e.preventDefault();
				e.stopPropagation();
				search();
				return;
			}
		}

		if (handlers.onSave && isCtrlOrMeta && (key === "s" || key === "ы" || code === "KeyS") && !e.altKey && !e.shiftKey) {
			e.preventDefault();
			e.stopPropagation();
			void handlers.onSave();
			return;
		}

		if ((e.key === "Escape" || code === "Escape") && handlers.onEscape) {
			e.preventDefault();
			e.stopPropagation();
			handlers.onEscape();
		}
	};

	target.addEventListener("keydown", handleKeyDown as EventListener, true);
	return () => {
		target.removeEventListener("keydown", handleKeyDown as EventListener, true);
	};
}

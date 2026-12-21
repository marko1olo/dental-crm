/**
 * useClinicShellStore.ts — Изолированный Zustand v5 стор оболочки клиники (Wave W22 / 08F).
 *
 * Владеет низкочастотным состоянием каркаса приложения:
 * - тема и доступность (`themeMode`, `isAccessibilityMode`, `a11yFontSize`)
 * - активный маршрут и вкладка (`currentView`, `settingsTab`, `activeWorkspaceShell`)
 * - роль и филиал (`selectedWorkspaceRole`, `activeBranchId`, `clinicMode`, `uiLanguage`)
 * - параметры производительности и chrome (`lowSpecMode`, `sidebarCollapsed`, `workspaceComplexityMode`)
 *
 * Правило React 19 + Zustand v5:
 * - НИКОГДА не вызывать `const { a, b } = useClinicShellStore()` без селектора.
 * - Для примитивов использовать модульные селекторы `selectCurrentView` и т.п.
 * - Для составных объектов использовать `useShallow` из `"zustand/react/shallow"`.
 */

import type { ClinicMode, StaffRole, UiLanguage } from "@dental/shared";
import { create } from "zustand";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../lib/safeLocalStorage";
import { defaultUiPreferences, loadUiPreferences } from "../utils/preferencesUtils";
import { type AppView, type SettingsTab, settingsTabFromHash, viewFromHash } from "../utils/routeUtils";
import type { A11yFontSize, ThemeMode } from "./themeStore";
import { type Updater, resolveUpdater } from "./updater";

export type WorkspaceShellKind = "clinic_workspace" | "public_portal" | "aux_popout";
export type WorkspaceComplexityMode = "first_day_5_screens" | "full";

const ACTIVE_BRANCH_STORAGE_KEY = "dente_active_branch_id";
const ONBOARDING_STRIP_DISMISSED_KEY = "dente_onboarding_strip_dismissed";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "dente_sidebar_collapsed";
const LOW_SPEC_STORAGE_KEY = "dente:low-spec-mode";

function detectInitialLowSpecMode(): boolean {
	if (typeof document !== "undefined" && document.documentElement.classList.contains("low-spec-mode")) {
		return true;
	}
	const stored = safeLocalStorageGetItem(LOW_SPEC_STORAGE_KEY);
	return stored === "true" || stored === "1";
}

function readInitialBranchId(): string | null {
	const raw = safeLocalStorageGetItem(ACTIVE_BRANCH_STORAGE_KEY);
	return raw && raw.trim().length > 0 ? raw.trim() : null;
}

function readInitialSidebarCollapsed(): boolean {
	return safeLocalStorageGetItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
}

function readInitialOnboardingStripDismissed(): boolean {
	return safeLocalStorageGetItem(ONBOARDING_STRIP_DISMISSED_KEY) === "true";
}

export interface ClinicShellState {
	readonly themeMode: ThemeMode;
	readonly isAccessibilityMode: boolean;
	readonly a11yFontSize: A11yFontSize;
	readonly currentView: AppView;
	readonly settingsTab: SettingsTab | string;
	readonly selectedWorkspaceRole: StaffRole;
	readonly activeBranchId: string | null;
	readonly activeWorkspaceShell: WorkspaceShellKind;
	readonly lowSpecMode: boolean;
	readonly sidebarCollapsed: boolean;
	readonly defaultClinicNoticeHidden: boolean;
	readonly isOnboardingStripDismissed: boolean;
	readonly isTabletHandoffOpen: boolean;
	readonly workspaceComplexityMode: WorkspaceComplexityMode;
	readonly clinicMode: ClinicMode;
	readonly uiLanguage: UiLanguage;

	readonly setThemeMode: (mode: ThemeMode) => void;
	readonly setAccessibilityState: (isAccessibilityMode: boolean, a11yFontSize: A11yFontSize) => void;
	readonly setCurrentView: (val: Updater<AppView>) => void;
	readonly setSettingsTab: (val: Updater<SettingsTab | string>) => void;
	readonly setSelectedWorkspaceRole: (role: StaffRole) => void;
	readonly setActiveBranchId: (branchId: string | null) => void;
	readonly setActiveWorkspaceShell: (shell: WorkspaceShellKind) => void;
	readonly setLowSpecMode: (enabled: boolean) => void;
	readonly setSidebarCollapsed: (val: Updater<boolean>) => void;
	readonly toggleSidebarCollapsed: () => void;
	readonly setDefaultClinicNoticeHidden: (val: Updater<boolean>) => void;
	readonly setOnboardingStripDismissed: (val: Updater<boolean>) => void;
	readonly setTabletHandoffOpen: (val: Updater<boolean>) => void;
	readonly setWorkspaceComplexityMode: (mode: WorkspaceComplexityMode) => void;
	readonly setClinicMode: (mode: ClinicMode) => void;
	readonly setUiLanguage: (lang: UiLanguage) => void;
	readonly resetForSessionSwitch: (nextRole: StaffRole, nextView?: AppView) => void;
}

function createInitialClinicShellData(): Pick<
	ClinicShellState,
	| "themeMode"
	| "isAccessibilityMode"
	| "a11yFontSize"
	| "currentView"
	| "settingsTab"
	| "selectedWorkspaceRole"
	| "activeBranchId"
	| "activeWorkspaceShell"
	| "lowSpecMode"
	| "sidebarCollapsed"
	| "defaultClinicNoticeHidden"
	| "isOnboardingStripDismissed"
	| "isTabletHandoffOpen"
	| "workspaceComplexityMode"
	| "clinicMode"
	| "uiLanguage"
> {
	const prefs = loadUiPreferences() ?? defaultUiPreferences;
	return {
		themeMode: "auto",
		isAccessibilityMode: false,
		a11yFontSize: "normal",
		currentView: viewFromHash(),
		settingsTab: settingsTabFromHash(),
		selectedWorkspaceRole: prefs.selectedWorkspaceRole,
		activeBranchId: readInitialBranchId(),
		activeWorkspaceShell: "clinic_workspace",
		lowSpecMode: detectInitialLowSpecMode(),
		sidebarCollapsed: readInitialSidebarCollapsed(),
		defaultClinicNoticeHidden: false,
		isOnboardingStripDismissed: readInitialOnboardingStripDismissed(),
		isTabletHandoffOpen: false,
		workspaceComplexityMode: "full",
		clinicMode: "solo_doctor",
		uiLanguage: prefs.uiLanguage,
	};
}

export const useClinicShellStore = create<ClinicShellState>((set) => ({
	...createInitialClinicShellData(),

	setThemeMode: (themeMode) =>
		set((state) => (state.themeMode === themeMode ? state : { themeMode })),

	setAccessibilityState: (isAccessibilityMode, a11yFontSize) =>
		set((state) =>
			state.isAccessibilityMode === isAccessibilityMode &&
			state.a11yFontSize === a11yFontSize
				? state
				: { isAccessibilityMode, a11yFontSize },
		),

	setCurrentView: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.currentView);
			return state.currentView === next ? state : { currentView: next };
		}),

	setSettingsTab: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.settingsTab);
			return state.settingsTab === next ? state : { settingsTab: next };
		}),

	setSelectedWorkspaceRole: (selectedWorkspaceRole) =>
		set((state) =>
			state.selectedWorkspaceRole === selectedWorkspaceRole
				? state
				: { selectedWorkspaceRole },
		),

	setActiveBranchId: (branchId) => {
		const normalized = branchId && branchId.trim().length > 0 ? branchId.trim() : null;
		if (normalized) {
			safeLocalStorageSetItem(ACTIVE_BRANCH_STORAGE_KEY, normalized);
		}
		set((state) =>
			state.activeBranchId === normalized ? state : { activeBranchId: normalized },
		);
	},

	setActiveWorkspaceShell: (activeWorkspaceShell) =>
		set((state) =>
			state.activeWorkspaceShell === activeWorkspaceShell
				? state
				: { activeWorkspaceShell },
		),

	setLowSpecMode: (lowSpecMode) =>
		set((state) => (state.lowSpecMode === lowSpecMode ? state : { lowSpecMode })),

	setSidebarCollapsed: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.sidebarCollapsed);
			if (state.sidebarCollapsed === next) return state;
			safeLocalStorageSetItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? "true" : "false");
			return { sidebarCollapsed: next };
		}),

	toggleSidebarCollapsed: () =>
		set((state) => {
			const next = !state.sidebarCollapsed;
			safeLocalStorageSetItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? "true" : "false");
			return { sidebarCollapsed: next };
		}),

	setDefaultClinicNoticeHidden: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.defaultClinicNoticeHidden);
			return state.defaultClinicNoticeHidden === next
				? state
				: { defaultClinicNoticeHidden: next };
		}),

	setOnboardingStripDismissed: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.isOnboardingStripDismissed);
			if (state.isOnboardingStripDismissed === next) return state;
			safeLocalStorageSetItem(ONBOARDING_STRIP_DISMISSED_KEY, next ? "true" : "false");
			return { isOnboardingStripDismissed: next };
		}),

	setTabletHandoffOpen: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.isTabletHandoffOpen);
			return state.isTabletHandoffOpen === next ? state : { isTabletHandoffOpen: next };
		}),

	setWorkspaceComplexityMode: (workspaceComplexityMode) =>
		set((state) =>
			state.workspaceComplexityMode === workspaceComplexityMode
				? state
				: { workspaceComplexityMode },
		),

	setClinicMode: (clinicMode) =>
		set((state) => (state.clinicMode === clinicMode ? state : { clinicMode })),

	setUiLanguage: (uiLanguage) =>
		set((state) => (state.uiLanguage === uiLanguage ? state : { uiLanguage })),

	resetForSessionSwitch: (nextRole, nextView) =>
		set((state) => ({
			selectedWorkspaceRole: nextRole,
			currentView: nextView ?? state.currentView,
			isTabletHandoffOpen: false,
			defaultClinicNoticeHidden: false,
		})),
}));

// Модульные чистые селекторы (React 19 + Zustand v5, 0 аллокаций на каждый рендер)
export const selectCurrentView = (s: ClinicShellState): AppView => s.currentView;
export const selectSettingsTab = (s: ClinicShellState): SettingsTab | string => s.settingsTab;
export const selectSelectedWorkspaceRole = (s: ClinicShellState): StaffRole => s.selectedWorkspaceRole;
export const selectSidebarCollapsed = (s: ClinicShellState): boolean => s.sidebarCollapsed;
export const selectLowSpecMode = (s: ClinicShellState): boolean => s.lowSpecMode;
export const selectActiveBranchId = (s: ClinicShellState): string | null => s.activeBranchId;
export const selectThemeMode = (s: ClinicShellState): ThemeMode => s.themeMode;
export const selectActiveWorkspaceShell = (s: ClinicShellState): WorkspaceShellKind =>
	s.activeWorkspaceShell;

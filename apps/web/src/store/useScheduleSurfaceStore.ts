/**
 * useScheduleSurfaceStore.ts — Изолированный Zustand v5 стор поверхности расписания (Wave W22 / 08F).
 *
 * Владеет высокочастотным состоянием расписания:
 * - активная дата `selectedDateYmd`
 * - режим отображения `viewMode` (`day | week | feed`)
 * - фильтры врачей, кабинетов/кресел и статусов (`selectedDoctorIds[]`, `selectedCabinetIds[]`, `statusFilter`)
 * - редактируемая запись, буфер обмена и drill-down свободных окон KPI
 *
 * Полностью изолирован от `useClinicShellStore`, `useClinicalDialogsStore` и `useRealtimeSyncAndToastStore`,
 * чтобы переключение даты/кресел давало **0 ре-рендеров** сайдбара, шапки и модалок.
 */

import type { Appointment } from "@dental/shared";
import { create } from "zustand";
import { defaultUiPreferences, loadUiPreferences } from "../utils/preferencesUtils";
import { type Updater, resolveUpdater } from "./updater";

export type ScheduleSurfaceViewMode = "day" | "week" | "feed";

export interface FreeSlotsModalState {
	readonly isOpen: boolean;
	readonly doctorId: string | null;
	readonly dateYmd: string | null;
	readonly sourceKpiPct: number | null;
}

export const EMPTY_SCHEDULE_FILTER_IDS: readonly string[] = Object.freeze([]);

const INITIAL_FREE_SLOTS_MODAL_STATE: FreeSlotsModalState = Object.freeze({
	isOpen: false,
	doctorId: null,
	dateYmd: null,
	sourceKpiPct: null,
});

function formatLocalTodayYmd(): string {
	const now = new Date();
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, "0");
	const d = String(now.getDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

export interface ScheduleSurfaceState {
	readonly selectedDateYmd: string;
	readonly viewMode: ScheduleSurfaceViewMode;
	readonly selectedDoctorIds: readonly string[];
	readonly selectedCabinetIds: readonly string[];
	readonly statusFilter: Appointment["status"] | "all";
	readonly editingAppointmentId: string | null;
	readonly newAppointmentError: string | null;
	readonly clipboardAppointmentId: string | null;
	readonly freeSlotsModalState: FreeSlotsModalState;

	readonly setSelectedDateYmd: (val: Updater<string>) => void;
	readonly setViewMode: (mode: ScheduleSurfaceViewMode) => void;
	readonly setSelectedDoctorIds: (ids: readonly string[]) => void;
	readonly toggleDoctorFilter: (doctorId: string) => void;
	readonly setSelectedCabinetIds: (ids: readonly string[]) => void;
	readonly toggleCabinetFilter: (cabinetId: string) => void;
	readonly setStatusFilter: (status: Appointment["status"] | "all") => void;
	readonly setEditingAppointmentId: (id: string | null) => void;
	readonly setNewAppointmentError: (error: string | null) => void;
	readonly setClipboardAppointmentId: (appointmentId: string | null) => void;
	readonly openFreeSlotsModal: (params: {
		readonly doctorId?: string | null | undefined;
		readonly dateYmd?: string | null | undefined;
		readonly sourceKpiPct?: number | null | undefined;
	}) => void;
	readonly closeFreeSlotsModal: () => void;
	readonly resetFilters: () => void;
}

function createInitialScheduleSurfaceData() {
	const prefs = loadUiPreferences() ?? defaultUiPreferences;
	const initialDoctors: readonly string[] = prefs.scheduleDoctorFilterId
		? [prefs.scheduleDoctorFilterId]
		: EMPTY_SCHEDULE_FILTER_IDS;
	const initialCabinets: readonly string[] = prefs.scheduleChairFilterId
		? [prefs.scheduleChairFilterId]
		: EMPTY_SCHEDULE_FILTER_IDS;

	return {
		selectedDateYmd: prefs.scheduleDateFilter || formatLocalTodayYmd(),
		viewMode: "day" as ScheduleSurfaceViewMode,
		selectedDoctorIds: initialDoctors,
		selectedCabinetIds: initialCabinets,
		statusFilter: prefs.scheduleStatusFilter,
		editingAppointmentId: null,
		newAppointmentError: null,
		clipboardAppointmentId: null,
		freeSlotsModalState: INITIAL_FREE_SLOTS_MODAL_STATE,
	};
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

export const useScheduleSurfaceStore = create<ScheduleSurfaceState>((set) => ({
	...createInitialScheduleSurfaceData(),

	setSelectedDateYmd: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.selectedDateYmd);
			return state.selectedDateYmd === next ? state : { selectedDateYmd: next };
		}),

	setViewMode: (viewMode) =>
		set((state) => (state.viewMode === viewMode ? state : { viewMode })),

	setSelectedDoctorIds: (ids) =>
		set((state) => {
			const normalized = ids.length === 0 ? EMPTY_SCHEDULE_FILTER_IDS : [...ids];
			return areStringArraysEqual(state.selectedDoctorIds, normalized)
				? state
				: { selectedDoctorIds: normalized };
		}),

	toggleDoctorFilter: (doctorId) =>
		set((state) => {
			const exists = state.selectedDoctorIds.includes(doctorId);
			const next = exists
				? state.selectedDoctorIds.filter((id) => id !== doctorId)
				: [...state.selectedDoctorIds, doctorId];
			return {
				selectedDoctorIds: next.length === 0 ? EMPTY_SCHEDULE_FILTER_IDS : next,
			};
		}),

	setSelectedCabinetIds: (ids) =>
		set((state) => {
			const normalized = ids.length === 0 ? EMPTY_SCHEDULE_FILTER_IDS : [...ids];
			return areStringArraysEqual(state.selectedCabinetIds, normalized)
				? state
				: { selectedCabinetIds: normalized };
		}),

	toggleCabinetFilter: (cabinetId) =>
		set((state) => {
			const exists = state.selectedCabinetIds.includes(cabinetId);
			const next = exists
				? state.selectedCabinetIds.filter((id) => id !== cabinetId)
				: [...state.selectedCabinetIds, cabinetId];
			return {
				selectedCabinetIds: next.length === 0 ? EMPTY_SCHEDULE_FILTER_IDS : next,
			};
		}),

	setStatusFilter: (statusFilter) =>
		set((state) => (state.statusFilter === statusFilter ? state : { statusFilter })),

	setEditingAppointmentId: (editingAppointmentId) =>
		set((state) =>
			state.editingAppointmentId === editingAppointmentId
				? state
				: { editingAppointmentId },
		),

	setNewAppointmentError: (newAppointmentError) =>
		set((state) =>
			state.newAppointmentError === newAppointmentError
				? state
				: { newAppointmentError },
		),

	setClipboardAppointmentId: (clipboardAppointmentId) =>
		set((state) =>
			state.clipboardAppointmentId === clipboardAppointmentId
				? state
				: { clipboardAppointmentId },
		),

	openFreeSlotsModal: (params) =>
		set({
			freeSlotsModalState: {
				isOpen: true,
				doctorId: params.doctorId ?? null,
				dateYmd: params.dateYmd ?? null,
				sourceKpiPct: params.sourceKpiPct ?? null,
			},
		}),

	closeFreeSlotsModal: () =>
		set((state) =>
			!state.freeSlotsModalState.isOpen
				? state
				: { freeSlotsModalState: INITIAL_FREE_SLOTS_MODAL_STATE },
		),

	resetFilters: () =>
		set({
			selectedDoctorIds: EMPTY_SCHEDULE_FILTER_IDS,
			selectedCabinetIds: EMPTY_SCHEDULE_FILTER_IDS,
			statusFilter: "all",
			editingAppointmentId: null,
			newAppointmentError: null,
			clipboardAppointmentId: null,
			freeSlotsModalState: INITIAL_FREE_SLOTS_MODAL_STATE,
		}),
}));

export const selectSelectedDateYmd = (s: ScheduleSurfaceState): string => s.selectedDateYmd;
export const selectScheduleViewMode = (s: ScheduleSurfaceState): ScheduleSurfaceViewMode =>
	s.viewMode;
export const selectSelectedDoctorIds = (s: ScheduleSurfaceState): readonly string[] =>
	s.selectedDoctorIds;
export const selectSelectedCabinetIds = (s: ScheduleSurfaceState): readonly string[] =>
	s.selectedCabinetIds;
export const selectScheduleStatusFilter = (
	s: ScheduleSurfaceState,
): Appointment["status"] | "all" => s.statusFilter;
export const selectFreeSlotsModalState = (s: ScheduleSurfaceState): FreeSlotsModalState =>
	s.freeSlotsModalState;

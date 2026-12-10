/**
 * useActivePatientWorkspaceStore.ts — Изолированный Zustand v5 стор активного пациента и визита (Wave W22 / 08F).
 *
 * Владеет контекстом текущего пациента у кресла:
 * - `activePatientId`, `activeVisitId`
 * - `isVisitDraftDirty`, `isPatientProfileDirty` (используется `ChairsideSessionBarrier` FE-01)
 * - `activeEmkTab`, `selectedTeethFdi[]`, `activeTooth`
 * - `voiceDictationState`, `parkedDraftBanner`
 *
 * Инвариант безопасности (152-ФЗ / BOLA):
 * - При смене пациента или вызове `clearForSessionBarrier()` все клинические поля
 *   сбрасываются атомарно, исключая утечку данных Пациента А в карточку Пациента Б.
 */

import { create } from "zustand";
import { type Updater, resolveUpdater } from "./updater";

export type VoiceDictationState = "idle" | "listening" | "processing" | "offline_fallback";

export interface ParkedDraftBannerState {
	readonly draftKey: string;
	readonly visitId: string;
	readonly parkedAtIso: string;
}

export const EMPTY_TEETH_FDI: readonly string[] = Object.freeze([]);

export interface ActivePatientWorkspaceState {
	readonly activePatientId: string | null;
	readonly activeVisitId: string | null;
	readonly isVisitDraftDirty: boolean;
	readonly isPatientProfileDirty: boolean;
	readonly activeEmkTab: string;
	readonly selectedTeethFdi: readonly string[];
	readonly activeTooth: number | string | null;
	readonly voiceDictationState: VoiceDictationState;
	readonly parkedDraftBanner: ParkedDraftBannerState | null;

	readonly setActivePatientId: (val: Updater<string | null>) => void;
	readonly setActiveVisitId: (val: Updater<string | null>) => void;
	readonly setVisitDraftDirty: (dirty: boolean) => void;
	readonly setPatientProfileDirty: (dirty: boolean) => void;
	readonly setActiveEmkTab: (tab: string) => void;
	readonly setSelectedTeethFdi: (teeth: readonly string[]) => void;
	readonly toggleToothFdi: (toothFdi: string) => void;
	readonly setActiveTooth: (val: Updater<number | string | null>) => void;
	readonly setVoiceDictationState: (state: VoiceDictationState) => void;
	readonly setParkedDraftBanner: (banner: ParkedDraftBannerState | null) => void;
	readonly hasUnsavedClinicalDraft: () => boolean;
	readonly clearForSessionBarrier: () => void;
}

export const useActivePatientWorkspaceStore = create<ActivePatientWorkspaceState>((set, get) => ({
	activePatientId: null,
	activeVisitId: null,
	isVisitDraftDirty: false,
	isPatientProfileDirty: false,
	activeEmkTab: "odontogram",
	selectedTeethFdi: EMPTY_TEETH_FDI,
	activeTooth: null,
	voiceDictationState: "idle",
	parkedDraftBanner: null,

	setActivePatientId: (val) =>
		set((state) => {
			const nextId = resolveUpdater(val, state.activePatientId);
			if (state.activePatientId === nextId) return state;
			// При смене пациента сбрасываем локальные выделения зубов и визит, чтобы исключить контаминацию
			return {
				activePatientId: nextId,
				activeVisitId: nextId === null ? null : state.activeVisitId,
				activeTooth: null,
				selectedTeethFdi: EMPTY_TEETH_FDI,
				isVisitDraftDirty: false,
				isPatientProfileDirty: false,
				parkedDraftBanner: null,
			};
		}),

	setActiveVisitId: (val) =>
		set((state) => {
			const nextId = resolveUpdater(val, state.activeVisitId);
			return state.activeVisitId === nextId ? state : { activeVisitId: nextId };
		}),

	setVisitDraftDirty: (isVisitDraftDirty) =>
		set((state) =>
			state.isVisitDraftDirty === isVisitDraftDirty ? state : { isVisitDraftDirty },
		),

	setPatientProfileDirty: (isPatientProfileDirty) =>
		set((state) =>
			state.isPatientProfileDirty === isPatientProfileDirty
				? state
				: { isPatientProfileDirty },
		),

	setActiveEmkTab: (activeEmkTab) =>
		set((state) => (state.activeEmkTab === activeEmkTab ? state : { activeEmkTab })),

	setSelectedTeethFdi: (teeth) =>
		set((state) => {
			const normalized: readonly string[] = teeth.length === 0 ? EMPTY_TEETH_FDI : [...teeth];
			if (
				state.selectedTeethFdi.length === normalized.length &&
				state.selectedTeethFdi.every((item, idx) => item === normalized[idx])
			) {
				return state;
			}
			return { selectedTeethFdi: normalized };
		}),

	toggleToothFdi: (toothFdi) =>
		set((state) => {
			const exists = state.selectedTeethFdi.includes(toothFdi);
			const next = exists
				? state.selectedTeethFdi.filter((code) => code !== toothFdi)
				: [...state.selectedTeethFdi, toothFdi];
			return {
				selectedTeethFdi: next.length === 0 ? EMPTY_TEETH_FDI : next,
			};
		}),

	setActiveTooth: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.activeTooth);
			return state.activeTooth === next ? state : { activeTooth: next };
		}),

	setVoiceDictationState: (voiceDictationState) =>
		set((state) =>
			state.voiceDictationState === voiceDictationState
				? state
				: { voiceDictationState },
		),

	setParkedDraftBanner: (parkedDraftBanner) => set({ parkedDraftBanner }),

	hasUnsavedClinicalDraft: () => {
		const s = get();
		return s.isVisitDraftDirty || s.isPatientProfileDirty;
	},

	clearForSessionBarrier: () =>
		set({
			activePatientId: null,
			activeVisitId: null,
			isVisitDraftDirty: false,
			isPatientProfileDirty: false,
			activeEmkTab: "odontogram",
			selectedTeethFdi: EMPTY_TEETH_FDI,
			activeTooth: null,
			voiceDictationState: "idle",
			parkedDraftBanner: null,
		}),
}));

export const selectActivePatientId = (s: ActivePatientWorkspaceState): string | null =>
	s.activePatientId;
export const selectActiveVisitId = (s: ActivePatientWorkspaceState): string | null =>
	s.activeVisitId;
export const selectIsVisitDraftDirty = (s: ActivePatientWorkspaceState): boolean =>
	s.isVisitDraftDirty;
export const selectActiveTooth = (s: ActivePatientWorkspaceState): number | string | null =>
	s.activeTooth;
export const selectSelectedTeethFdi = (s: ActivePatientWorkspaceState): readonly string[] =>
	s.selectedTeethFdi;
export const selectVoiceDictationState = (s: ActivePatientWorkspaceState): VoiceDictationState =>
	s.voiceDictationState;

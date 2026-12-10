/**
 * useClinicalDialogsStore.ts — Изолированный Zustand v5 стор модалок, шторок и LIFO Esc (Wave W22 / 08F).
 *
 * Гарантирует:
 * - `Max Modal Depth = 1`: одновременно в DOM не более 1 активного диалога (`activeDialog`).
 * - Стек возврата `dialogBackStack` хранит историю переходов без матрёшки поверхностей.
 * - Единый детерминированный LIFO-метод `popTopOverlay()` для клавиши `Escape`:
 *   закрывает ровно 1 верхний слой за нажатие (Omnibar -> Shortcuts -> MobileMore -> Dialog -> Drawer).
 * - `draftResetNonce` инкрементируется при закрытии/смене пациента для keyed remount.
 */

import { create } from "zustand";
import type { DrawerSurfaceId } from "./uiSurfaceStore";

export interface ClinicalDialogEntry {
	readonly id: string;
	readonly key: string;
	readonly payload?: unknown;
	readonly canCloseOnEsc: boolean;
	readonly openedAtMs: number;
}

export interface OpenClinicalDialogOptions {
	readonly key?: string | undefined;
	readonly payload?: unknown;
	readonly canCloseOnEsc?: boolean | undefined;
	readonly pushBack?: boolean | undefined;
	readonly boundPatientId?: string | null | undefined;
}

export const EMPTY_DIALOG_BACK_STACK: readonly ClinicalDialogEntry[] = Object.freeze([]);

export interface ClinicalDialogsState {
	readonly activeDialog: ClinicalDialogEntry | null;
	readonly dialogBackStack: readonly ClinicalDialogEntry[];
	readonly activeDrawer: DrawerSurfaceId | null;
	readonly isOmnibarOpen: boolean;
	readonly isShortcutsModalOpen: boolean;
	readonly isHelpDrawerOpen: boolean;
	readonly activeHelpDrawerTab: string;
	readonly isMobileMoreDrawerOpen: boolean;
	readonly draftResetNonce: number;
	readonly boundPatientId: string | null;

	readonly openDialog: (id: string, options?: OpenClinicalDialogOptions) => void;
	readonly closeTopDialog: (options?: { readonly clearStack?: boolean | undefined }) => void;
	readonly popTopOverlay: () => boolean;
	readonly openDrawer: (drawerId: DrawerSurfaceId) => void;
	readonly closeDrawer: (drawerId?: DrawerSurfaceId) => void;
	readonly setOmnibarOpen: (open: boolean) => void;
	readonly setShortcutsModalOpen: (open: boolean) => void;
	readonly setHelpDrawerOpen: (open: boolean) => void;
	readonly setActiveHelpDrawerTab: (tab: string) => void;
	readonly setMobileMoreDrawerOpen: (open: boolean) => void;
	readonly onPatientChanged: (nextPatientId: string | null) => void;
	readonly closeAllDialogs: () => void;
}

let dialogKeyCounter = 0;

export const useClinicalDialogsStore = create<ClinicalDialogsState>((set, get) => ({
	activeDialog: null,
	dialogBackStack: EMPTY_DIALOG_BACK_STACK,
	activeDrawer: null,
	isOmnibarOpen: false,
	isShortcutsModalOpen: false,
	isHelpDrawerOpen: false,
	activeHelpDrawerTab: "odontogram",
	isMobileMoreDrawerOpen: false,
	draftResetNonce: 0,
	boundPatientId: null,

	openDialog: (id, options) =>
		set((state) => {
			dialogKeyCounter += 1;
			const nextEntry: ClinicalDialogEntry = {
				id,
				key: options?.key ?? `${id}:${dialogKeyCounter}`,
				payload: options?.payload,
				canCloseOnEsc: options?.canCloseOnEsc ?? true,
				openedAtMs: Date.now(),
			};
			const nextBackStack: readonly ClinicalDialogEntry[] =
				options?.pushBack && state.activeDialog
					? [...state.dialogBackStack, state.activeDialog]
					: EMPTY_DIALOG_BACK_STACK;

			return {
				activeDialog: nextEntry,
				dialogBackStack: nextBackStack,
				// Anti-Matryoshka: открытие первичного диалога закрывает конкурирующие боковые шторки
				activeDrawer: null,
				isMobileMoreDrawerOpen: false,
				boundPatientId:
					options?.boundPatientId !== undefined
						? options.boundPatientId
						: state.boundPatientId,
			};
		}),

	closeTopDialog: (options) =>
		set((state) => {
			if (!state.activeDialog && state.dialogBackStack.length === 0) {
				return state;
			}
			if (options?.clearStack || state.dialogBackStack.length === 0) {
				return {
					activeDialog: null,
					dialogBackStack: EMPTY_DIALOG_BACK_STACK,
					draftResetNonce: state.draftResetNonce + 1,
				};
			}
			const previous = state.dialogBackStack[state.dialogBackStack.length - 1] ?? null;
			const remaining = state.dialogBackStack.slice(0, -1);
			return {
				activeDialog: previous,
				dialogBackStack: remaining.length === 0 ? EMPTY_DIALOG_BACK_STACK : remaining,
				draftResetNonce: state.draftResetNonce + 1,
			};
		}),

	popTopOverlay: () => {
		const state = get();
		if (state.isOmnibarOpen) {
			set({ isOmnibarOpen: false });
			return true;
		}
		if (state.isShortcutsModalOpen) {
			set({ isShortcutsModalOpen: false });
			return true;
		}
		if (state.isMobileMoreDrawerOpen) {
			set({ isMobileMoreDrawerOpen: false });
			return true;
		}
		if (state.activeDialog) {
			if (!state.activeDialog.canCloseOnEsc) {
				return false;
			}
			get().closeTopDialog();
			return true;
		}
		if (state.isHelpDrawerOpen) {
			set({ isHelpDrawerOpen: false });
			return true;
		}
		if (state.activeDrawer !== null) {
			set({ activeDrawer: null });
			return true;
		}
		return false;
	},

	openDrawer: (drawerId) =>
		set((state) =>
			state.activeDrawer === drawerId
				? state
				: {
						activeDrawer: drawerId,
						isMobileMoreDrawerOpen: false,
					},
		),

	closeDrawer: (drawerId) =>
		set((state) => {
			if (state.activeDrawer === null) return state;
			if (drawerId !== undefined && state.activeDrawer !== drawerId) return state;
			return { activeDrawer: null };
		}),

	setOmnibarOpen: (isOmnibarOpen) =>
		set((state) => (state.isOmnibarOpen === isOmnibarOpen ? state : { isOmnibarOpen })),

	setShortcutsModalOpen: (isShortcutsModalOpen) =>
		set((state) =>
			state.isShortcutsModalOpen === isShortcutsModalOpen
				? state
				: { isShortcutsModalOpen },
		),

	setHelpDrawerOpen: (isHelpDrawerOpen) =>
		set((state) =>
			state.isHelpDrawerOpen === isHelpDrawerOpen ? state : { isHelpDrawerOpen },
		),

	setActiveHelpDrawerTab: (activeHelpDrawerTab) =>
		set((state) =>
			state.activeHelpDrawerTab === activeHelpDrawerTab
				? state
				: { activeHelpDrawerTab },
		),

	setMobileMoreDrawerOpen: (isMobileMoreDrawerOpen) =>
		set((state) =>
			state.isMobileMoreDrawerOpen === isMobileMoreDrawerOpen
				? state
				: { isMobileMoreDrawerOpen },
		),

	onPatientChanged: (nextPatientId) =>
		set((state) => {
			if (state.boundPatientId === nextPatientId) return state;
			return {
				boundPatientId: nextPatientId,
				draftResetNonce: state.draftResetNonce + 1,
			};
		}),

	closeAllDialogs: () =>
		set((state) => ({
			activeDialog: null,
			dialogBackStack: EMPTY_DIALOG_BACK_STACK,
			activeDrawer: null,
			isOmnibarOpen: false,
			isShortcutsModalOpen: false,
			isHelpDrawerOpen: false,
			isMobileMoreDrawerOpen: false,
			draftResetNonce: state.draftResetNonce + 1,
		})),
}));

export const selectActiveDialog = (s: ClinicalDialogsState): ClinicalDialogEntry | null =>
	s.activeDialog;
export const selectHasAnyOpenDialog = (s: ClinicalDialogsState): boolean =>
	s.activeDialog !== null || s.isOmnibarOpen || s.isShortcutsModalOpen;
export const selectIsOmnibarOpen = (s: ClinicalDialogsState): boolean => s.isOmnibarOpen;
export const selectIsMobileMoreDrawerOpen = (s: ClinicalDialogsState): boolean =>
	s.isMobileMoreDrawerOpen;
export const selectDialogDraftResetNonce = (s: ClinicalDialogsState): number =>
	s.draftResetNonce;

/**
 * apps/web/src/store/appSessionBridgeStore.ts
 *
 * Реактивный мост между AppSessionProviders (внутри App.tsx) и глобальным
 * ModalOrchestrator (смонтированным один раз в AppShell.tsx).
 * Гарантирует, что ленивые студии вроде PatientCardModal и OdontogramModule
 * получают живой AppLogicContext и AuthContext без дублирования хостов модалок.
 */

import { create } from "zustand";
import type { AppLogicContextType } from "../contexts/AppLogicContext.js";
import type { AppSessionAuthState } from "../appModules/appStateTypes.js";

export interface BridgedAppSession {
	readonly appLogic: AppLogicContextType;
	readonly sessionAuth?: AppSessionAuthState | undefined;
}

interface AppSessionBridgeStore {
	readonly session: BridgedAppSession | null;
	readonly setSession: (session: BridgedAppSession | null) => void;
}

export const useAppSessionBridgeStore = create<AppSessionBridgeStore>((set) => ({
	session: null,
	setSession: (session) => set({ session }),
}));

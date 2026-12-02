/**
 * DENTE Dental CRM — Application Session Providers (Layer 4)
 * Mandate 8b (Layer 4 UI Subcomponents), Mandate 8e (Doctor Autonomy).
 */

import React, { useEffect } from "react";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { AuthProvider } from "../contexts/AuthContext";
import { useChairsideErgonomics } from "../hooks/useChairsideErgonomics";
import { useTelephonyRealtime } from "../hooks/useTelephonyRealtime";
import { useAppSessionBridgeStore } from "../store/appSessionBridgeStore";
import type { AppSessionAuthState } from "./appStateTypes";
import type { useAppLogic } from "../useAppLogic";

interface AppSessionProvidersProps {
	appLogic: ReturnType<typeof useAppLogic>;
	sessionAuth?: AppSessionAuthState | undefined;
	children: React.ReactNode;
}

export function AppSessionProviders({ appLogic, sessionAuth, children }: AppSessionProvidersProps) {
	useChairsideErgonomics();
	useTelephonyRealtime();

	useEffect(() => {
		useAppSessionBridgeStore.getState().setSession({ appLogic, sessionAuth });
	}, [appLogic, sessionAuth]);

	useEffect(() => {
		return () => {
			useAppSessionBridgeStore.getState().setSession(null);
		};
	}, []);

	return (
		<AppLogicProvider value={appLogic}>
			<AuthProvider>{children}</AuthProvider>
		</AppLogicProvider>
	);
}

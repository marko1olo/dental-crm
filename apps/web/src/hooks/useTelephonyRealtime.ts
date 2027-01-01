import { useEffect } from "react";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { denteClinicalReadHeaders } from "../lib/denteRequestHeaders";
import { fetchTelephonySipStatusApi } from "../services/communicationsApi";
import { clientLogger } from "../services/logging/clientLogger";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { useWebsocket } from "./useWebsocket";
import { useAppStore } from "../store/appStore";
import {
	type IncomingCallPayload,
	type TelephonyAtsConnectionSnapshot,
	resolveTelephonyFallbackWsUrl,
	resolveTelephonyWsUrl,
	useTelephonyStore,
} from "../store/telephonyStore";
import { onClinicEvent } from "../lib/clinicEventBus";

export interface HydrateTelephonySipStatusDeps {
	readonly isDoctorMode: boolean;
	readonly isDemoMode: boolean;
	readonly hasAuthHeader: boolean;
	readonly signal?: AbortSignal | undefined;
	readonly fetchStatus: (options: { signal?: AbortSignal | undefined }) => Promise<TelephonyAtsConnectionSnapshot>;
	readonly setSipStatus: (status: TelephonyAtsConnectionSnapshot | null) => void;
	readonly onDebug?: ((msg: string, err?: unknown) => void) | undefined;
	readonly onWarn?: ((msg: string, err: unknown) => void) | undefined;
}

export async function hydrateTelephonySipStatus(
	deps: HydrateTelephonySipStatusDeps,
): Promise<TelephonyAtsConnectionSnapshot | null> {
	if (deps.isDoctorMode || deps.isDemoMode || !deps.hasAuthHeader) {
		deps.setSipStatus(null);
		return null;
	}
	try {
		const status = await deps.fetchStatus(deps.signal ? { signal: deps.signal } : {});
		if (deps.signal?.aborted) {
			return null;
		}
		deps.setSipStatus(status);
		return status;
	} catch (err: unknown) {
		if (
			deps.signal?.aborted ||
			(err instanceof Error && (err.name === "AbortError" || err.name === "CanceledError"))
		) {
			return null;
		}
		if (err instanceof HttpResponseError && (err.status === 401 || err.status === 403)) {
			deps.onDebug?.("[useTelephonyRealtime] SIP status skipped due to auth/RBAC", err);
			deps.setSipStatus(null);
			return null;
		}
		deps.onWarn?.("[useTelephonyRealtime] Failed to hydrate telephony SIP/ATS status", err);
		deps.setSipStatus(null);
		return null;
	}
}

/**
 * useTelephonyRealtime: Connects the application to `/api/ws/telephony`
 * and hydrates call history from PostgreSQL 18 (`/api/telephony/calls`).
 * Respects Mandate 8e (Doctor Autonomy): stays silent during clinical visits.
 */
export function useTelephonyRealtime() {
	const currentView = useAppStore((s) => s.currentView);
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const hash = typeof window !== "undefined" ? window.location.hash : "";
	const isDoctorMode =
		selectedWorkspaceRole === "doctor" ||
		["visit", "odontogram", "periodontics", "xray", "radiology", "cbct"].includes(currentView as string) ||
		/#(visit|odontogram|periodontics|xray|radiology|cbct)/.test(hash);

	const triggerIncomingCall = useTelephonyStore((s) => s.triggerIncomingCall);
	const setWsConnected = useTelephonyStore((s) => s.setWsConnected);
	const setSipStatus = useTelephonyStore((s) => s.setSipStatus);
	const fetchCallHistory = useTelephonyStore((s) => s.fetchCallHistory);

	// Hydrate call history from PostgreSQL on initial mount / F5 reload
	useEffect(() => {
		void fetchCallHistory();
	}, [fetchCallHistory]);

	const wsUrl = !isDoctorMode ? resolveTelephonyWsUrl() : "";
	const wsFallbackUrl = !isDoctorMode ? resolveTelephonyFallbackWsUrl() : "";
	const { lastMessage, isConnected } = useWebsocket(wsUrl, wsFallbackUrl || undefined);

	useEffect(() => {
		setWsConnected(isConnected);
	}, [isConnected, setWsConnected]);

	useEffect(() => {
		const controller = new AbortController();
		const headers = denteClinicalReadHeaders();
		const authHeader = headers.Authorization ?? headers.authorization;
		void hydrateTelephonySipStatus({
			isDoctorMode,
			isDemoMode: isDemoShowcaseMode(),
			hasAuthHeader: typeof authHeader === "string" && authHeader.trim().length > 0,
			signal: controller.signal,
			fetchStatus: (opts) => fetchTelephonySipStatusApi(opts),
			setSipStatus,
			onDebug: (msg, err) => clientLogger.debug(msg, err),
			onWarn: (msg, err) => clientLogger.warn(msg, err),
		});
		return () => {
			controller.abort();
		};
	}, [isDoctorMode, isConnected, setSipStatus]);

	useEffect(() => {
		if (!lastMessage || isDoctorMode) return;

		if (
			lastMessage.type === "TELEPHONY_INCOMING_CALL" &&
			lastMessage.payload &&
			typeof lastMessage.payload === "object"
		) {
			const p = lastMessage.payload as Partial<IncomingCallPayload>;
			triggerIncomingCall({
				phone: p.phone || "",
				patientId: p.patientId || null,
				patientName: p.patientName || "Неизвестный номер",
				callId: p.callId,
				...(p.provider ? { provider: p.provider } : {}),
				timestamp: p.timestamp || new Date().toISOString(),
				status: "ringing",
				recordingUrl: p.recordingUrl,
				callStartedAt: Date.now(),
				virtualNumber: p.virtualNumber,
				calledDid: p.calledDid,
				utmSource: p.utmSource,
				utmCampaign: p.utmCampaign,
				utmMedium: p.utmMedium,
				advertisingChannel: p.advertisingChannel,
				leadId: p.leadId,
			});
		} else if (lastMessage.type === "TELEPHONY_CALL_ANSWERED") {
			useTelephonyStore.getState().connectCall();
			void fetchCallHistory();
		} else if (lastMessage.type === "TELEPHONY_CALL_ENDED") {
			useTelephonyStore.getState().endCall();
			void fetchCallHistory();
		} else if (lastMessage.type === "TELEPHONY_CALL_STATUS") {
			const status = (typeof lastMessage.payload === "object" && lastMessage.payload !== null && "status" in lastMessage.payload)
				? String((lastMessage.payload as { status?: unknown }).status)
				: undefined;
			if (status === "connected" || status === "answered") {
				useTelephonyStore.getState().connectCall();
			} else if (status === "ended" || status === "hangup" || status === "rejected") {
				useTelephonyStore.getState().endCall();
			}
			void fetchCallHistory();
		} else if (
			lastMessage.type === "TELEPHONY_MISSED_CALL" ||
			lastMessage.type === "TELEPHONY_CALL_TRANSFERRED"
		) {
			void fetchCallHistory();
		}
	}, [lastMessage, triggerIncomingCall, isDoctorMode, fetchCallHistory]);

	useEffect(() => {
		if (process.env.NODE_ENV === "production" && !isDemoShowcaseMode()) {
			return;
		}
		return onClinicEvent("telephony:mock-incoming", (detail) => {
			if (process.env.NODE_ENV === "production" && !isDemoShowcaseMode()) return;
			if (detail && typeof detail === "object" && "phone" in detail) {
				triggerIncomingCall(detail as IncomingCallPayload);
			}
		});
	}, [triggerIncomingCall]);

	return { isConnected };
}

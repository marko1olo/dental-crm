/**
 * @file useClinicSystemStatus.ts
 * @description Hook managing network telemetry, offline store, and cash shift (Mandate 8b <= 120 lines).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { defaultClinicI18nStore, useClinicLocale, type ShellTranslateFn } from "../../../i18n";
import { globalCircuitBreaker } from "../../../lib/resilience/apiClientResilience.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { probeServerHealthApi } from "../../../services/systemStatusApi.js";
import { useOfflineStore } from "../../../store/offlineStore.js";
import { useTelephonyStore, isTelephonyAtsConnected } from "../../../store/telephonyStore.js";
import { useL2StorageStatus } from "../../../services/storage/clinicalIndexedDbL2.js";
import { showToast } from "../../GlobalToast.js";
import { executeCloseShiftDbTransaction, executeOpenShiftDbTransaction } from "../../shift/cashShiftService.js";
import type { AgentTelephonyState, ClinicSystemStatus } from "./headerStatusTypes.js";
import { useShallow } from "zustand/react/shallow";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope.js";

const SHIFT_STORAGE_KEY_BASE = "dente_active_shift";
const HEARTBEAT_INTERVAL_MS = 15_000;

export function resolveAgentTelephonyState(value: unknown, isConnected?: boolean): AgentTelephonyState {
	if (isConnected === false) {
		return "offline";
	}
	if (value === "online" || value === "dnd" || value === "pause" || value === "offline") {
		return value;
	}
	return "offline";
}

export interface ShiftToggleDeps {
	readonly closeShift: (payload: { shiftNumber: number }) => Promise<boolean>;
	readonly openShift: (payload: Record<string, never>) => Promise<boolean>;
	readonly writeStorage: (raw: string) => void;
	readonly notify: (text: string, type: "success" | "error") => void;
	readonly logWarn: (message: string, err: unknown) => void;
	readonly nowMs: () => number;
	readonly t?: ShellTranslateFn | undefined;
}

export interface ShiftToggleResult {
	readonly changed: boolean;
	readonly isShiftOpen: boolean;
	readonly shiftNumber: number;
	readonly shiftOpenedAtMs: number | null;
}

export async function performClinicShiftToggle(
	state: { readonly isShiftOpen: boolean; readonly shiftNumber: number; readonly shiftOpenedAtMs: number | null },
	deps: ShiftToggleDeps,
): Promise<ShiftToggleResult> {
	const translate: ShellTranslateFn = deps.t ?? defaultClinicI18nStore.t;
	if (state.isShiftOpen) {
		try {
			const closed = await deps.closeShift({ shiftNumber: state.shiftNumber });
			if (!closed) {
				deps.notify(translate("nav.ccShiftCloseErr", { number: state.shiftNumber }), "error");
				return { changed: false, ...state };
			}
			deps.writeStorage(JSON.stringify({ isOpen: false }));
			deps.notify(translate("nav.ccShiftClosedToast", { number: state.shiftNumber }), "success");
			return {
				changed: true,
				isShiftOpen: false,
				shiftNumber: state.shiftNumber,
				shiftOpenedAtMs: null,
			};
		} catch (err: unknown) {
			deps.logWarn("[useClinicSystemStatus] Close shift failed", err);
			deps.notify(
				err instanceof Error ? err.message : translate("nav.ccShiftCloseErr", { number: state.shiftNumber }),
				"error",
			);
			return { changed: false, ...state };
		}
	}

	const opened = await deps.openShift({});
	if (!opened) {
		deps.notify(translate("nav.ccShiftOpenErr"), "error");
		return { changed: false, ...state };
	}
	const nextNum = state.shiftNumber + 1;
	const now = deps.nowMs();
	deps.writeStorage(JSON.stringify({ isOpen: true, shiftNumber: nextNum, openedAtMs: now }));
	deps.notify(translate("nav.ccShiftOpenedToast", { number: nextNum }), "success");
	return {
		changed: true,
		isShiftOpen: true,
		shiftNumber: nextNum,
		shiftOpenedAtMs: now,
	};
}

export function useClinicSystemStatus(): ClinicSystemStatus {
	const { t, staffUiLocale, clinicTimeZone } = useClinicLocale();
	const [isBrowserOnline, setIsBrowserOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
	const [isServerReachable, setIsServerReachable] = useState(false);
	const [isReconnecting, setIsReconnecting] = useState(false);
	const [syncLatencyMs, setSyncLatencyMs] = useState<number | null>(null);
	const [isLocalSyncing, setIsLocalSyncing] = useState(false);
	const [lastSyncTime, setLastSyncTime] = useState<Date>(() => new Date());
	const [shiftNumber, setShiftNumber] = useState(1);
	const [isShiftOpen, setIsShiftOpen] = useState(false);
	const [shiftOpenedAtMs, setShiftOpenedAtMs] = useState<number | null>(null);
	const [shiftDurationSeconds, setShiftDurationSeconds] = useState(0);

	const isStoreSyncing = useOfflineStore((s) => s.isSyncing);
	const pendingMutationCount = useOfflineStore((s) => s.pendingMutationCount);
	const storeLastSyncAt = useOfflineStore((s) => s.lastSyncAt);
	const syncOutbox = useOfflineStore((s) => s.syncOutbox);
	const refreshQueue = useOfflineStore((s) => s.refreshQueue);
	const l2Status = useL2StorageStatus();
	const tel = useTelephonyStore(useShallow((s) => s));

	const measureLatency = useCallback(async () => {
		if (typeof navigator !== "undefined" && navigator.onLine === false) {
			setIsBrowserOnline(false);
			setIsServerReachable(false);
			setIsReconnecting(false);
			setSyncLatencyMs(null);
			return;
		}
		try {
			const probe = await probeServerHealthApi();
			if (probe.ok) {
				setSyncLatencyMs(probe.latencyMs);
				setIsServerReachable(true);
				setIsReconnecting(false);
				return;
			}
			setIsServerReachable(false);
			setIsReconnecting(true);
		} catch (err: unknown) {
			clientLogger.warn("[useClinicSystemStatus] Health probe failed", err);
			setSyncLatencyMs(null);
			setIsServerReachable(false);
			setIsReconnecting(typeof navigator === "undefined" || navigator.onLine);
		}
	}, []);

	useEffect(() => {
		void refreshQueue();
		void measureLatency();
		const heartbeatTimer = setInterval(() => {
			void measureLatency();
		}, HEARTBEAT_INTERVAL_MS);
		const unsubscribeBreaker = globalCircuitBreaker.subscribe((cb) => {
			if (cb.state === "half-open") {
				setIsReconnecting(true);
			} else if (cb.state === "open" || cb.state === "offline-cache") {
				setIsServerReachable(false);
				setIsReconnecting(true);
			} else if (cb.state === "closed" && cb.lastSuccessTime) {
				setIsServerReachable(true);
				setIsReconnecting(false);
			}
		});
		try {
			const raw = localStorage.getItem(buildOrgScopedStorageKey(SHIFT_STORAGE_KEY_BASE));
			const parsed: unknown = raw ? JSON.parse(raw) : null;
			if (parsed && typeof parsed === "object") {
				const isOpenVal = Reflect.get(parsed, "isOpen");
				const openedAtVal = Reflect.get(parsed, "openedAtMs");
				const shiftNumVal = Reflect.get(parsed, "shiftNumber");
				if (isOpenVal === true && typeof openedAtVal === "number" && Number.isFinite(openedAtVal)) {
					setIsShiftOpen(true);
					setShiftNumber(typeof shiftNumVal === "number" && Number.isFinite(shiftNumVal) ? shiftNumVal : 1);
					setShiftOpenedAtMs(openedAtVal);
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[useClinicSystemStatus] Failed to restore active shift from localStorage", err);
		}
		return () => {
			clearInterval(heartbeatTimer);
			unsubscribeBreaker();
		};
	}, [refreshQueue, measureLatency]);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onOnline = () => {
			setIsBrowserOnline(true);
			setIsReconnecting(true);
			void measureLatency();
			showToast(t("nav.ccToastOnline"), "success");
		};
		const onOffline = () => {
			setIsBrowserOnline(false);
			setIsServerReachable(false);
			setIsReconnecting(false);
			setSyncLatencyMs(null);
			showToast(t("nav.ccToastOffline"), "warning");
		};
		window.addEventListener("online", onOnline);
		window.addEventListener("offline", onOffline);
		return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
	}, [measureLatency, t]);

	useEffect(() => {
		if (!isShiftOpen || !shiftOpenedAtMs) { setShiftDurationSeconds(0); return; }
		const update = () => setShiftDurationSeconds(Math.max(0, Math.floor((Date.now() - shiftOpenedAtMs) / 1000)));
		update();
		const timer = setInterval(update, 1000);
		return () => clearInterval(timer);
	}, [isShiftOpen, shiftOpenedAtMs]);

	const formattedShiftTime = useMemo(() => {
		if (!isShiftOpen) return t("nav.ccShiftClosedShort");
		const hrs = Math.floor(shiftDurationSeconds / 3600);
		const mins = Math.floor((shiftDurationSeconds % 3600) / 60);
		return `${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`;
	}, [isShiftOpen, shiftDurationSeconds, t]);

	const formattedLastSync = useMemo(() => {
		const targetDate = storeLastSyncAt ? new Date(storeLastSyncAt) : lastSyncTime;
		return new Intl.DateTimeFormat(staffUiLocale, {
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			timeZone: clinicTimeZone,
		}).format(targetDate);
	}, [storeLastSyncAt, lastSyncTime, staffUiLocale, clinicTimeZone]);

	const handleManualSync = useCallback(async () => {
		setIsLocalSyncing(true);
		await measureLatency();
		try {
			const syncResult = await syncOutbox();
			setLastSyncTime(new Date());
			showToast(t("nav.ccToastSynced", { count: syncResult.syncedCount }), "success");
		} catch (err: unknown) {
			clientLogger.warn("[useClinicSystemStatus] Manual outbox sync failed", err);
			showToast(t("nav.ccToastSyncError"), "error");
		}
		finally { setIsLocalSyncing(false); }
	}, [measureLatency, syncOutbox, t]);

	const handleToggleShift = useCallback(async () => {
		const outcome = await performClinicShiftToggle(
			{ isShiftOpen, shiftNumber, shiftOpenedAtMs },
			{
				closeShift: executeCloseShiftDbTransaction,
				openShift: executeOpenShiftDbTransaction,
				writeStorage: (raw) => localStorage.setItem(buildOrgScopedStorageKey(SHIFT_STORAGE_KEY_BASE), raw),
				notify: (text, type) => showToast(text, type),
				logWarn: (message, err) => clientLogger.warn(message, err),
				nowMs: () => Date.now(),
				t,
			},
		);
		if (!outcome.changed) return;
		setShiftNumber(outcome.shiftNumber);
		setIsShiftOpen(outcome.isShiftOpen);
		setShiftOpenedAtMs(outcome.shiftOpenedAtMs);
	}, [isShiftOpen, shiftNumber, shiftOpenedAtMs, t]);

	const isOnline = isBrowserOnline && isServerReachable;
	const connectionLabel = !isBrowserOnline
		? t("common.offline")
		: isReconnecting
			? t("common.connecting")
			: isOnline
				? t("nav.ccClinicOnline")
				: t("nav.ccOfflineMode");
	// Real PBX/cloud-webhook ATS connectivity (bare Fastify WS does NOT prove PBX is connected)
	const isAtsConnected = isTelephonyAtsConnected(tel.sipStatus);
	const effectiveAgentState = resolveAgentTelephonyState(tel.agentState, isAtsConnected);
	const agentStateLabel =
		effectiveAgentState === "online"
			? t("common.online")
			: effectiveAgentState === "dnd"
				? t("nav.ccAgentBusy")
				: effectiveAgentState === "pause"
					? t("nav.ccAgentPause")
					: t("common.offline");

	return {
		isOnline, isReconnecting, connectionLabel, syncLatencyMs, isSyncing: isLocalSyncing || isStoreSyncing, lastSyncTime,
		formattedLastSync, pendingMutationCount, l2PatientSnapshotsCount: l2Status.patientSnapshotsCount,
		isShiftOpen, shiftNumber, shiftDurationSeconds, formattedShiftTime, activeCall: tel.activeCall,
		agentState: effectiveAgentState, agentStateLabel, isTelephonyConnected: isAtsConnected, isFiscalVerified: false, activeLineId: tel.activeLineId, isMuted: tel.isMuted,
		handleManualSync, handleToggleShift, setAgentState: tel.setAgentState, switchLine: tel.switchLine, toggleMute: tel.toggleMute,
	};
}

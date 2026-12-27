import { useState, useEffect, useMemo } from "react";
import { generateUuidV7, getAppointmentDoctorId, type Dashboard } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../lib/denteRequestHeaders";
import {
	closeCashboxShiftRequest,
	fetchCashboxShiftRawRequest,
	openCashboxShiftRequest,
} from "../services/cashboxApi";
import { unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { buildOrgScopedStorageKey } from "../lib/orgScope";
import { safeLocalStorageGetItem, safeLocalStorageSetItem, safeLocalStorageRemoveItem } from "../lib/safeLocalStorage";
import { staffTelemetryService } from "./../services/logging/staffTelemetryService";
import { navigateClinicHash, subscribeClinicHashRoute } from "../router/hashRouteBus";
import { logger } from "../utils/logger";
import {
	type ShiftCloseSummary,
	type ShiftFinancialMode,
	type ShiftRecommendedAction,
	type ShiftViewStats,
	getDashboardRuntimeMeta,
} from "./shiftViewTypes";
import { useShiftFinancialModeState } from "./useShiftFinancialModeState";

export const DEFAULT_MAX_SHIFT_DURATION_HOURS = 12;
export const DEFAULT_MAX_SHIFT_DURATION_MS = DEFAULT_MAX_SHIFT_DURATION_HOURS * 60 * 60 * 1000;
export const SHIFT_START_TIME_KEY = "dente_doctor_shift_start_time";

export function resolveShiftStartTimeStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(SHIFT_START_TIME_KEY, explicitOrgId);
}

export function resolveShiftActiveStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey("dente_doctor_shift_active", explicitOrgId);
}

export function canRoleSyncShiftCashbox(
	userRole: string | null | undefined,
	isSoloDoctor = false,
): boolean {
	if (!userRole) return false;
	const normalized = userRole.trim().toLowerCase();
	if (
		isSoloDoctor &&
		(normalized === "doctor" || normalized === "owner" || normalized === "solo_doctor")
	) {
		return true;
	}
	return (
		normalized === "owner" ||
		normalized === "admin" ||
		normalized === "administrator" ||
		normalized === "senior_admin" ||
		normalized === "manager"
	);
}

export interface UseShiftViewControllerOptions {
	dashboard?: Dashboard | undefined;
	inChairAppointment: unknown;
	staffById: Map<string, unknown>;
	shiftStats: ShiftViewStats;
	patientsById: Map<string, unknown>;
	setSelectedPatientId?: ((id: string | null) => void) | undefined;
	maxShiftDurationMs?: number;
	userRole?: string | undefined;
}

export function useShiftViewController({
	dashboard, inChairAppointment, staffById, shiftStats, patientsById, setSelectedPatientId, maxShiftDurationMs, userRole,
}: UseShiftViewControllerOptions) {
	const isSoloMode = dashboard?.clinicSettings?.profile?.mode === "solo_doctor";
	const canSyncCashboxShift = canRoleSyncShiftCashbox(userRole, isSoloMode);
	const [isQueueBoardModalOpen, setIsQueueBoardModalOpen] = useState(false);
	const [isPayrollModalOpen, setIsPayrollModalOpen] = useState(false);
	const [isTimesheetT13ModalOpen, setIsTimesheetT13ModalOpen] = useState(false);
	const [isShiftCloseModalOpen, setIsShiftCloseModalOpen] = useState(false);
	const fin = useShiftFinancialModeState();

	const activeDoctorFullName = useMemo(() => {
		const meta = getDashboardRuntimeMeta(dashboard);
		if (meta?.activeDoctor?.fullName) return meta.activeDoctor.fullName;
		const docId = getAppointmentDoctorId(inChairAppointment) || "";
		if (docId && staffById.has(docId)) {
			const staffMember = staffById.get(docId);
			if (typeof staffMember === "object" && staffMember && "fullName" in staffMember) {
				const name = Reflect.get(staffMember, "fullName");
				if (typeof name === "string" && name.trim()) return name.trim();
			}
		}
		return "Лечащий врач";
	}, [dashboard, inChairAppointment, staffById]);

	const [isShiftOpen, setIsShiftOpen] = useState<boolean>(() => {
		try {
			const s = safeLocalStorageGetItem(resolveShiftActiveStorageKey());
			return s !== null ? s === "true" : true;
		} catch (err) {
			logger.warn("[useShiftViewController] Failed to read shift state:", err);
			return true;
		}
	});

	const handleAutoCloseShift = async (reason = "auto_close_timeout") => {
		setIsShiftOpen(false);
		setIsShiftCloseModalOpen(false);
		try {
			safeLocalStorageSetItem(resolveShiftActiveStorageKey(), "false");
			safeLocalStorageRemoveItem(resolveShiftStartTimeStorageKey());
		} catch (err) {
			logger.warn("[useShiftViewController] Failed to clear shift storage:", err);
		}
		const meta = getDashboardRuntimeMeta(dashboard);
		staffTelemetryService.logShiftClose("SHIFT-ACTIVE", meta?.activeAppointment?.doctorId, meta?.activeAppointment?.doctorName, {
			totalAppointments: shiftStats?.totalAppointments ?? 0,
			completedCount: shiftStats?.completedCount ?? 0,
			totalRevenueRub: shiftStats?.totalRevenueRub ?? 0,
			estimatedDoctorPayoutRub: shiftStats?.estimatedDoctorPayoutRub ?? 0,
			autoClosedByTimeout: true,
			reason,
		});
		if (canSyncCashboxShift) {
			try {
				await closeCashboxShiftRequest({
					force: true,
					closedByUserId: meta?.activeAppointment?.doctorId,
				});
			} catch (err) {
				logger.warn("[useShiftViewController] Auto-close shift request failed:", err);
			}
		}
	};

	// Anti-Hang Shift Law: Auto-close shift if limit exceeded or past midnight
	useEffect(() => {
		if (!isShiftOpen) return;

		const limitMs = maxShiftDurationMs ?? DEFAULT_MAX_SHIFT_DURATION_MS;

		const checkShiftTimeout = () => {
			try {
				const startTimeKey = resolveShiftStartTimeStorageKey();
				const startTimeStr = safeLocalStorageGetItem(startTimeKey);
				if (!startTimeStr) {
					safeLocalStorageSetItem(startTimeKey, String(Date.now()));
					return;
				}
				const startTime = Number(startTimeStr);
				if (!Number.isFinite(startTime)) return;

				const now = Date.now();
				const elapsed = now - startTime;

				if (elapsed >= limitMs) {
					void handleAutoCloseShift("auto_close_timeout_duration");
					return;
				}

				const startDate = new Date(startTime).toDateString();
				const currentDate = new Date(now).toDateString();
				if (startDate !== currentDate && elapsed > 60_000) {
					void handleAutoCloseShift("auto_close_timeout_midnight");
				}
			} catch (err) {
				logger.warn("[useShiftViewController] Shift timeout check error:", err);
			}
		};

		checkShiftTimeout();
		const intervalId = setInterval(checkShiftTimeout, 10_000);
		return () => clearInterval(intervalId);
	}, [isShiftOpen, maxShiftDurationMs]);

	useEffect(() => {
		let isCancelled = false;
		const controller = new AbortController();
		async function sync() {
			if (!canSyncCashboxShift) {
				return;
			}
			try {
				try {
					await fetch("/api/shifts/auto-close-check", {
						method: "POST",
						headers: denteClinicalMutationHeaders({
							"Idempotency-Key": generateUuidV7(),
						}),
						signal: controller.signal,
					});
				} catch (err) {
					if (err instanceof Error && err.name === "AbortError") return;
					logger.warn("[useShiftViewController] auto-close-check failed:", err);
				}
				const res = await fetchCashboxShiftRawRequest({
					signal: controller.signal,
				});
				if (!res.ok) return;
				const unwrapped = unwrapApiEnvelope(await res.json());
				const rawHasOpen =
					unwrapped &&
					typeof unwrapped === "object" &&
					"hasOpenShift" in unwrapped
						? Reflect.get(unwrapped, "hasOpenShift")
						: null;
				const hasOpenShift = typeof rawHasOpen === "boolean" ? rawHasOpen : null;
				if (!isCancelled && hasOpenShift !== null) {
					setIsShiftOpen(hasOpenShift);
					try {
						safeLocalStorageSetItem(resolveShiftActiveStorageKey(), String(hasOpenShift));
					} catch (storageErr) {
						logger.warn("[useShiftViewController] Failed to save shift active flag:", storageErr);
					}
				}
			} catch (err) {
				if (err instanceof Error && err.name === "AbortError") return;
				logger.warn("[useShiftViewController] Shift reconciliation sync failed:", err);
			}
		}
		void sync();
		const unsubRoute = subscribeClinicHashRoute(
			(snap) => {
				if (["#queue", "#/queue"].includes(snap.hash.toLowerCase())) {
					setIsQueueBoardModalOpen(true);
				}
			},
			{ immediate: true },
		);
		return () => {
			isCancelled = true;
			controller.abort();
			unsubRoute();
		};
	}, [canSyncCashboxShift]);

	const handleToggleShift = async () => {
		if (isShiftOpen) {
			setIsShiftCloseModalOpen(true);
		} else {
			setIsShiftOpen(true);
			const now = Date.now();
			try {
				safeLocalStorageSetItem(resolveShiftActiveStorageKey(), "true");
				safeLocalStorageSetItem(resolveShiftStartTimeStorageKey(), String(now));
			} catch (err) {
				logger.warn("[useShiftViewController] Failed to persist shift start:", err);
			}
			const meta = getDashboardRuntimeMeta(dashboard);
			staffTelemetryService.logShiftOpen("SHIFT-ACTIVE", meta?.activeAppointment?.doctorId, meta?.activeAppointment?.doctorName);
			if (canSyncCashboxShift) {
				try {
					await openCashboxShiftRequest({
						openedByUserId: meta?.activeAppointment?.doctorId,
					});
				} catch (err) {
					logger.warn("[useShiftViewController] Shift open request failed:", err);
				}
			}
		}
	};

	const handleConfirmCloseShift = async (summary?: ShiftCloseSummary) => {
		setIsShiftOpen(false);
		setIsShiftCloseModalOpen(false);
		try {
			safeLocalStorageSetItem(resolveShiftActiveStorageKey(), "false");
			safeLocalStorageRemoveItem(resolveShiftStartTimeStorageKey());
		} catch (err) {
			logger.warn("[useShiftViewController] Failed to clear shift start:", err);
		}
		const meta = getDashboardRuntimeMeta(dashboard);
		staffTelemetryService.logShiftClose("SHIFT-ACTIVE", meta?.activeAppointment?.doctorId, meta?.activeAppointment?.doctorName, {
			totalAppointments: shiftStats.totalAppointments,
			completedCount: shiftStats.completedCount,
			totalRevenueRub: shiftStats.totalRevenueRub,
			estimatedDoctorPayoutRub: summary?.calculatedPayoutRub ?? shiftStats.estimatedDoctorPayoutRub ?? 0,
			countedCashRub: summary?.countedCashRub,
		});
		if (canSyncCashboxShift) {
			try {
				await closeCashboxShiftRequest({
					force: true,
					closedByUserId: meta?.activeAppointment?.doctorId,
					countedCashRub: summary?.countedCashRub,
					incomeCashRub: shiftStats?.cashBreakdown?.cashRub,
					incomeElectronicRub: shiftStats?.cashBreakdown?.cardRub,
					incomeSbpRub: shiftStats?.cashBreakdown?.sbpRub,
					advanceOffsetRub: shiftStats?.cashBreakdown?.depositRub,
					netRevenueRub: shiftStats?.totalRevenueRub,
				});
			} catch (err) {
				logger.warn("[useShiftViewController] Shift close request failed:", err);
			}
		}
	};

	function runRecommendedAction(action: ShiftRecommendedAction | null | undefined) {
		const validPatientId =
			action?.patientId &&
			action.patientId !== "00000000-0000-0000-0000-000000000000" &&
			patientsById.has(action.patientId)
				? action.patientId
				: undefined;
		if (validPatientId) {
			setSelectedPatientId?.(validPatientId);
		}
		const targetSection = typeof action?.section === "string" && action.section ? action.section : "shift";
		if (validPatientId && !targetSection.includes("patientId=")) {
			const separator = targetSection.includes("?") ? "&" : "?";
			navigateClinicHash(`${targetSection}${separator}patientId=${encodeURIComponent(validPatientId)}`);
			return;
		}
		navigateClinicHash(targetSection);
	}

	return {
		isQueueBoardModalOpen, setIsQueueBoardModalOpen, isPayrollModalOpen, setIsPayrollModalOpen,
		isTimesheetT13ModalOpen, setIsTimesheetT13ModalOpen, isShiftCloseModalOpen, setIsShiftCloseModalOpen,
		...fin,
		activeDoctorFullName, isShiftOpen, handleToggleShift, handleConfirmCloseShift, handleAutoCloseShift, runRecommendedAction,
	};
}

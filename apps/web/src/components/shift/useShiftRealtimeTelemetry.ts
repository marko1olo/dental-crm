import { useMemo } from "react";
import { kopecksToRubles } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { useClinicLocale, type ShellTranslateFn } from "../../i18n";
import { clientLogger } from "../../services/logging/clientLogger";
import { parseStrictRublesToKopecks } from "../../utils/strictNumberParsing";
import type { MobileShiftAppointmentSummary } from "./MobileShiftCockpit";
import { formatClockTime } from "./shiftPrintStatements";

export interface ShiftTelemetryPatient {
	readonly id: string;
	readonly fullName: string;
}

export interface ShiftTelemetryAppointment {
	readonly id: string | number;
	readonly patientId?: string | null | undefined;
	readonly startsAt?: string | null | undefined;
	readonly endsAt?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly appointmentStatus?: string | null | undefined;
	readonly state?: string | null | undefined;
	readonly reason?: string | null | undefined;
	readonly treatmentDescription?: string | null | undefined;
	readonly serviceTitle?: string | null | undefined;
	readonly patientFullName?: string | null | undefined;
	readonly priceRub?: number | string | undefined;
	readonly costRub?: number | string | undefined;
	readonly totalRub?: number | string | undefined;
	readonly amountRub?: number | string | undefined;
	readonly protocolCompleted?: boolean | undefined;
	readonly emrSigned?: boolean | undefined;
	readonly diaryRecorded?: boolean | undefined;
}

export interface UseShiftRealtimeTelemetryOptions {
	readonly todayAppointments: readonly ShiftTelemetryAppointment[];
	readonly inChairAppointments?: readonly ShiftTelemetryAppointment[] | undefined;
	readonly patientsById: ReadonlyMap<string, ShiftTelemetryPatient>;
	readonly currentPatient?: ShiftTelemetryPatient | null | undefined;
	readonly todayIso: string;
	readonly clinicTimezone?: string | null | undefined;
}

export interface ShiftRealtimeTelemetry {
	readonly totalAppointments: number;
	readonly completedCount: number;
	readonly inProgressCount: number;
	readonly completedProtocolsCount: number;
	readonly chairOccupancyPct: number;
	readonly hasActiveOvertime: boolean;
	readonly mobileAppointments: readonly MobileShiftAppointmentSummary[];
}

function parseTelemetryPriceRub(app: ShiftTelemetryAppointment): number {
	const candidates = [app.priceRub, app.costRub, app.totalRub, app.amountRub];
	const present = candidates.find(
		(val) => val !== undefined && val !== null && (typeof val !== "string" || val.trim() !== ""),
	);
	if (present === undefined) return 0;
	const parsedKop = parseStrictRublesToKopecks(present);
	if (parsedKop === null) {
		clientLogger.warn("[useShiftRealtimeTelemetry] Invalid appointment price value", {
			appointmentId: String(app.id),
			rawValue: present,
		});
		return 0;
	}
	return kopecksToRubles(parsedKop);
}

function resolveStatus(
	statusRaw: string,
	t: ShellTranslateFn,
): { key: "in_chair" | "waiting" | "payment" | "completed"; label: string } {
	if (["in_chair", "in_treatment", "in_progress"].includes(statusRaw)) {
		return { key: "in_chair", label: t("nav.shiftStatusInChairShort") };
	}
	if (["completed", "done"].includes(statusRaw)) {
		return { key: "completed", label: t("nav.shiftStatusCompleted") };
	}
	if (["payment", "billing", "checkout"].includes(statusRaw)) {
		return { key: "payment", label: t("nav.shiftStatusAwaitingPayment") };
	}
	return { key: "waiting", label: t("nav.shiftStatusWaiting") };
}

export function useShiftRealtimeTelemetry({
	todayAppointments,
	patientsById,
	currentPatient,
	clinicTimezone,
}: UseShiftRealtimeTelemetryOptions): ShiftRealtimeTelemetry {
	const { t, staffUiLocale, clinicTimeZone: activeClinicTimeZone } = useClinicLocale();
	const completedCount = useMemo(
		() => todayAppointments.filter((app: ShiftTelemetryAppointment) => ["completed", "done"].includes(String(app.status || "").toLowerCase())).length,
		[todayAppointments],
	);

	const inProgressCount = useMemo(
		() => todayAppointments.filter((app: ShiftTelemetryAppointment) => ["in_chair", "in_treatment", "in_progress"].includes(String(app.status || "").toLowerCase())).length,
		[todayAppointments],
	);

	const completedProtocolsCount = useMemo(() => {
		return todayAppointments.filter((app: ShiftTelemetryAppointment) => {
			const isDone = ["completed", "done"].includes(String(app.status || "").toLowerCase());
			return isDone || Boolean(app.protocolCompleted || app.emrSigned || app.diaryRecorded);
		}).length;
	}, [todayAppointments]);

	const chairOccupancyPct = useMemo(() => {
		if (todayAppointments.length === 0) return 0;
		return Math.min(100, Math.round(((completedCount + inProgressCount) / todayAppointments.length) * 100));
	}, [todayAppointments.length, completedCount, inProgressCount]);

	const hasActiveOvertime = useMemo(() => {
		const trimmedTz = clinicTimezone?.trim() ?? "";
		const resolvedTz = trimmedTz && isValidIanaTimeZone(trimmedTz) ? trimmedTz : DEFAULT_CLINIC_TIMEZONE;
		return getClinicWallClockParts(new Date(), resolvedTz).hour >= 21;
	}, [clinicTimezone]);

	const mobileAppointments = useMemo((): readonly MobileShiftAppointmentSummary[] => {
		const effectiveTz = clinicTimezone?.trim() || activeClinicTimeZone;
		return todayAppointments.map((app: ShiftTelemetryAppointment) => {
			const st = resolveStatus(String(app.status || app.appointmentStatus || app.state || "").toLowerCase(), t);
			const patient = patientsById.get(app.patientId ?? "") ?? (app.patientId === currentPatient?.id ? currentPatient : null);
			const patientName = patient?.fullName?.trim() || app.patientFullName?.trim() || "";
			const cost = parseTelemetryPriceRub(app);

			return {
				id: String(app.id),
				patientId: String(app.patientId || ""),
				patientName,
				timeStart: formatClockTime(app.startsAt, staffUiLocale, effectiveTz),
				timeEnd: formatClockTime(app.endsAt ?? app.startsAt, staffUiLocale, effectiveTz),
				serviceTitle: String(app.reason || app.treatmentDescription || app.serviceTitle || t("nav.shiftServiceFallback")),
				statusKey: st.key,
				statusLabel: st.label,
				priceRub: cost,
			};
		});
	}, [todayAppointments, patientsById, currentPatient, clinicTimezone, activeClinicTimeZone, staffUiLocale, t]);

	return {
		totalAppointments: todayAppointments.length,
		completedCount,
		inProgressCount,
		completedProtocolsCount,
		chairOccupancyPct,
		hasActiveOvertime,
		mobileAppointments,
	};
}

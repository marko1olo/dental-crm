import { useMemo, useCallback } from "react";
import { todayDateKeyInTimeZone, type DoctorShiftAppointment } from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { getEffectiveClinicTimezoneFromStore } from "../../../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { buildEmergencyAppointment } from "../shiftApiUtils";

const SHIFT_MONTH_SHORT_RU = [
	"янв.",
	"февр.",
	"мар.",
	"апр.",
	"мая",
	"июн.",
	"июл.",
	"авг.",
	"сент.",
	"окт.",
	"нояб.",
	"дек.",
] as const;

export function formatShiftDateShortLabel(
	initialShiftDateIso: string | null | undefined,
	clinicTimezone?: string | null | undefined,
	now: Date = new Date(),
): string {
	const effectiveTz = getEffectiveClinicTimezoneFromStore({
		explicitTimezone: clinicTimezone,
	});
	const shiftDate = (initialShiftDateIso ?? "").trim() || todayDateKeyInTimeZone(effectiveTz, now);
	try {
		const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(shiftDate);
		if (dateOnlyMatch) {
			const year = Number(dateOnlyMatch[1]);
			const month = Number(dateOnlyMatch[2]);
			const day = Number(dateOnlyMatch[3]);
			const probe = new Date(Date.UTC(year, month - 1, day));
			if (
				probe.getUTCFullYear() !== year ||
				probe.getUTCMonth() !== month - 1 ||
				probe.getUTCDate() !== day
			) {
				return shiftDate;
			}
			const monthLabel = SHIFT_MONTH_SHORT_RU[month - 1];
			return monthLabel ? `${day} ${monthLabel}` : shiftDate;
		}
		const parsed = new Date(shiftDate);
		if (Number.isNaN(parsed.getTime())) return shiftDate;
		const wall = getClinicWallClockParts(parsed, effectiveTz);
		const monthLabel = SHIFT_MONTH_SHORT_RU[wall.month - 1];
		return monthLabel ? `${wall.day} ${monthLabel}` : shiftDate;
	} catch (err: unknown) {
		clientLogger.warn("[useShiftEmergencyVisit] Failed to format shift date", {
			shiftDate,
			error: err instanceof Error ? err.message : String(err),
		});
		return shiftDate;
	}
}

export interface UseShiftEmergencyVisitParams {
	initialDoctorId: string;
	initialDoctorName: string;
	initialShiftDateIso: string;
	clinicTimezone?: string | undefined;
	commissionPercent?: number | undefined;
	appointments: readonly DoctorShiftAppointment[];
	setAppointments: React.Dispatch<React.SetStateAction<readonly DoctorShiftAppointment[]>>;
	onAppointmentUpdate?: ((appointments: readonly DoctorShiftAppointment[]) => void) | undefined;
	onEmergencyVisit?: (() => void) | undefined;
	onShiftClose?: (() => void) | undefined;
	onClose: () => void;
}

export interface UseShiftEmergencyVisitReturn {
	formattedShiftDate: string;
	handleConfirmCloseShift: () => void;
	handleEmergencyVisit: () => void;
}

/**
 * Emergency unscheduled visit intake and shift wrap-up actions.
 */
export function useShiftEmergencyVisit({
	initialDoctorId,
	initialDoctorName,
	initialShiftDateIso,
	clinicTimezone,
	commissionPercent = 0,
	appointments,
	setAppointments,
	onAppointmentUpdate,
	onEmergencyVisit,
	onShiftClose,
	onClose,
}: UseShiftEmergencyVisitParams): UseShiftEmergencyVisitReturn {
	const handleEmergencyVisit = useCallback(() => {
		if (onEmergencyVisit) {
			onEmergencyVisit();
			return;
		}
		const emergencyApt = buildEmergencyAppointment(
			initialDoctorId,
			initialDoctorName,
			initialShiftDateIso,
			commissionPercent,
			clinicTimezone,
		);
		const updated = [emergencyApt, ...appointments];
		setAppointments(updated);
		onAppointmentUpdate?.(updated);
		showToast("Экстренный пациент принят в кресло (острая боль)", "success");
	}, [
		onEmergencyVisit,
		initialDoctorId,
		initialDoctorName,
		initialShiftDateIso,
		clinicTimezone,
		commissionPercent,
		appointments,
		onAppointmentUpdate,
		setAppointments,
	]);

	const formattedShiftDate = useMemo(
		() => formatShiftDateShortLabel(initialShiftDateIso, clinicTimezone),
		[initialShiftDateIso, clinicTimezone],
	);

	const handleConfirmCloseShift = useCallback(() => {
		showToast("Смена врача завершена", "success");
		onShiftClose?.();
		onClose();
	}, [onShiftClose, onClose]);

	return {
		formattedShiftDate,
		handleConfirmCloseShift,
		handleEmergencyVisit,
	};
}

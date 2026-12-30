import { useMemo, useCallback } from "react";
import { todayDateKeyInTimeZone, type DoctorShiftAppointment } from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { buildEmergencyAppointment } from "../shiftApiUtils";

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

	const formattedShiftDate = useMemo(() => {
		const shiftDate = initialShiftDateIso || todayDateKeyInTimeZone();
		try {
			const datePart = shiftDate.split("T")[0] ?? shiftDate;
			const d = new Date(`${datePart}T00:00:00`);
			if (Number.isNaN(d.getTime())) return shiftDate;
			return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
		} catch (err: unknown) {
			clientLogger.warn("[useShiftEmergencyVisit] Failed to format shift date", {
				shiftDate,
				error: err instanceof Error ? err.message : String(err),
			});
			return shiftDate;
		}
	}, [initialShiftDateIso]);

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

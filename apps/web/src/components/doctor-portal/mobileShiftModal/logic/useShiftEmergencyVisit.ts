import { useState, useMemo, useCallback } from "react";
import { todayDateKeyInTimeZone, type DoctorShiftAppointment } from "@dental/shared";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";

function buildEmergencyAppointment(
	doctorId: string,
	doctorName: string,
	shiftDateIso?: string | undefined,
): DoctorShiftAppointment {
	const now = new Date();
	const nowTimeStr = now.toTimeString().slice(0, 5);
	const endHour = new Date(now.getTime() + 30 * 60 * 1000).toTimeString().slice(0, 5);
	const shiftDate = shiftDateIso ?? todayDateKeyInTimeZone();

	return {
		id: `apt-emerg-${now.getTime()}`,
		doctorId,
		doctorFullName: doctorName,
		patientId: `pat-emerg-${now.getTime()}`,
		patientFullName: "Экстренный пациент (Острая боль)",
		cardNumber: `ЭКСТР-${now.getTime().toString().slice(-4)}`,
		startsAtIso: `${shiftDate}T${nowTimeStr}:00`,
		endsAtIso: `${shiftDate}T${endHour}:00`,
		chairName: "Кресло № 1",
		status: "in_chair",
		treatmentDescription: "Экстренная стоматологическая помощь (острая боль)",
		services: [
			{
				id: `srv-emerg-${now.getTime()}`,
				code804n: "A16.07.001",
				nameRu: "Первичный осмотр и купирование острой зубной боли",
				category: "therapy",
				quantity: 1,
				unitPriceKop: 0,
				totalCostKop: 0,
				discountKop: 0,
				finalRevenueKop: 0,
				commissionPercent: 25,
				directLabZtlCostKop: 0,
				directMaterialCostKop: 0,
				earnedDoctorPayoutKop: 0,
			},
		],
		emrCard043uStatus: "draft",
	};
}

export interface UseShiftEmergencyVisitParams {
	initialDoctorId: string;
	initialDoctorName: string;
	initialShiftDateIso: string;
	appointments: readonly DoctorShiftAppointment[];
	setAppointments: React.Dispatch<React.SetStateAction<readonly DoctorShiftAppointment[]>>;
	onAppointmentUpdate?: ((appointments: readonly DoctorShiftAppointment[]) => void) | undefined;
	onEmergencyVisit?: (() => void) | undefined;
	onShiftClose?: (() => void) | undefined;
	onClose: () => void;
}

export interface UseShiftEmergencyVisitReturn {
	isCloseModalOpen: boolean;
	setIsCloseModalOpen: (open: boolean) => void;
	formattedShiftDate: string;
	handleConfirmCloseShift: () => void;
	handleEmergencyVisit: () => void;
}

/**
 * useShiftEmergencyVisit
 *
 * Emergency unscheduled visit intake and shift wrap-up actions.
 * Complies with Mandate 8n (Solo Doctor Sovereignty):
 * - 1-Click acute pain emergency admission into the active chair.
 * - Zero administrative barrier or mandatory assistant requirement.
 */
export function useShiftEmergencyVisit({
	initialDoctorId,
	initialDoctorName,
	initialShiftDateIso,
	appointments,
	setAppointments,
	onAppointmentUpdate,
	onEmergencyVisit,
	onShiftClose,
	onClose,
}: UseShiftEmergencyVisitParams): UseShiftEmergencyVisitReturn {
	const [isCloseModalOpen, setIsCloseModalOpen] = useState<boolean>(false);

	// Emergency patient admission in 1-click
	const handleEmergencyVisit = useCallback(() => {
		if (onEmergencyVisit) {
			onEmergencyVisit();
			return;
		}
		const emergencyApt = buildEmergencyAppointment(
			initialDoctorId,
			initialDoctorName,
			initialShiftDateIso,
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
		appointments,
		onAppointmentUpdate,
		setAppointments,
	]);

	// Dynamically formatted shift date in Russian locale
	const formattedShiftDate = useMemo(() => {
		const shiftDate = initialShiftDateIso ?? todayDateKeyInTimeZone();
		try {
			const datePart = shiftDate.split("T")[0] ?? shiftDate;
			const d = new Date(datePart + "T00:00:00");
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
		setIsCloseModalOpen(false);
		showToast("Смена врача успешно закрыта. Акт сдачи-приемки сформирован.", "success");
		onShiftClose?.();
		onClose();
	}, [onShiftClose, onClose]);

	return {
		isCloseModalOpen,
		setIsCloseModalOpen,
		formattedShiftDate,
		handleConfirmCloseShift,
		handleEmergencyVisit,
	};
}

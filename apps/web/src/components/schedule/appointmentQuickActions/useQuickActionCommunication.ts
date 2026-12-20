import { useCallback } from "react";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import {
	type AppointmentMessageType,
	generateAppointmentWhatsAppMessage,
} from "../generateAppointmentWhatsAppMessage";

export interface UseQuickActionCommunicationParams {
	patientName: string;
	patientPhone?: string | null | undefined;
	doctorName?: string | null | undefined;
	doctorSpecialty?: string | null | undefined;
	startsAt?: string | undefined;
	clinicName?: string | null | undefined;
	clinicAddress?: string | null | undefined;
	clinicPhone?: string | null | undefined;
	treatmentReason?: string | null | undefined;
	cabinetName?: string | null | undefined;
	onWhatsAppConfirm?: (() => void) | undefined;
}

export function useQuickActionCommunication({
	patientName,
	patientPhone,
	doctorName,
	doctorSpecialty,
	startsAt,
	clinicName,
	clinicAddress,
	clinicPhone,
	treatmentReason,
	cabinetName,
	onWhatsAppConfirm,
}: UseQuickActionCommunicationParams) {
	const handleSendWhatsApp = useCallback(
		async (
			messageType: AppointmentMessageType = "reminder_24h",
			shiftedMinutes?: number,
		) => {
			if (!startsAt) return;
			const text = generateAppointmentWhatsAppMessage({
				patientName,
				doctorName: doctorName ?? null,
				doctorSpecialty: doctorSpecialty ?? null,
				appointmentStartsAt: startsAt,
				clinicName: clinicName ?? null,
				clinicAddress: clinicAddress ?? null,
				clinicPhone: clinicPhone ?? null,
				treatmentReason: treatmentReason ?? null,
				cabinetName: cabinetName ?? null,
				messageType,
				shiftedMinutes,
			});
			if (!patientPhone) {
				const ok = await copyToClinicClipboard(text);
				showToast(
					ok
						? "Укажите телефон пациента в карточке; текст сообщения скопирован в буфер обмена"
						: "Укажите телефон пациента в карточке (скопировать текст не удалось — выделите вручную)",
					"warning",
				);
				return;
			}
			openWhatsAppChat(patientPhone, text);
			if (onWhatsAppConfirm) onWhatsAppConfirm();
		},
		[
			patientPhone,
			startsAt,
			patientName,
			doctorName,
			doctorSpecialty,
			clinicName,
			clinicAddress,
			clinicPhone,
			treatmentReason,
			cabinetName,
			onWhatsAppConfirm,
		],
	);

	const handleCopySmsReminder = useCallback(
		async (messageType: AppointmentMessageType = "reminder_24h") => {
			if (!startsAt) return;
			const text = generateAppointmentWhatsAppMessage({
				patientName,
				doctorName: doctorName ?? null,
				doctorSpecialty: doctorSpecialty ?? null,
				appointmentStartsAt: startsAt,
				clinicName: clinicName ?? null,
				clinicAddress: clinicAddress ?? null,
				clinicPhone: clinicPhone ?? null,
				treatmentReason: treatmentReason ?? null,
				cabinetName: cabinetName ?? null,
				messageType,
			});
			const ok = await copyToClinicClipboard(text);
			showToast(
				ok
					? `Текст напоминания для ${patientName} скопирован в буфер обмена`
					: "Не удалось скопировать — выделите и скопируйте вручную",
				ok ? "success" : "warning",
			);
		},
		[
			startsAt,
			patientName,
			doctorName,
			doctorSpecialty,
			clinicName,
			clinicAddress,
			clinicPhone,
			treatmentReason,
			cabinetName,
		],
	);

	return { handleSendWhatsApp, handleCopySmsReminder };
}

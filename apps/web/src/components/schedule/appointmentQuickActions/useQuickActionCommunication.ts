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

export async function executeAppointmentWhatsAppAction(params: {
	readonly patientName: string;
	readonly patientPhone?: string | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly doctorSpecialty?: string | null | undefined;
	readonly startsAt?: string | undefined;
	readonly clinicName?: string | null | undefined;
	readonly clinicAddress?: string | null | undefined;
	readonly clinicPhone?: string | null | undefined;
	readonly treatmentReason?: string | null | undefined;
	readonly cabinetName?: string | null | undefined;
	readonly messageType?: AppointmentMessageType | undefined;
	readonly shiftedMinutes?: number | undefined;
	readonly onWhatsAppConfirm?: (() => void) | undefined;
	readonly copyFn?: ((text: string) => Promise<boolean>) | undefined;
	readonly openChatFn?: ((phone: string, text: string) => void) | undefined;
}): Promise<{ readonly status: "skipped" | "copied_no_phone" | "opened"; readonly text: string }> {
	const {
		patientName, patientPhone, doctorName, doctorSpecialty, startsAt,
		clinicName, clinicAddress, clinicPhone, treatmentReason, cabinetName,
		messageType = "reminder_24h", shiftedMinutes, onWhatsAppConfirm,
		copyFn = copyToClinicClipboard, openChatFn = openWhatsAppChat,
	} = params;
	if (!startsAt) return { status: "skipped", text: "" };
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
		const ok = await copyFn(text);
		showToast(
			ok
				? "Укажите телефон пациента в карточке; текст сообщения скопирован в буфер обмена"
				: "Укажите телефон пациента в карточке (скопировать текст не удалось — выделите вручную)",
			"warning",
		);
		return { status: "copied_no_phone", text };
	}
	openChatFn(patientPhone, text);
	if (onWhatsAppConfirm) onWhatsAppConfirm();
	return { status: "opened", text };
}

export async function executeAppointmentCopySmsAction(params: {
	readonly patientName: string;
	readonly doctorName?: string | null | undefined;
	readonly doctorSpecialty?: string | null | undefined;
	readonly startsAt?: string | undefined;
	readonly clinicName?: string | null | undefined;
	readonly clinicAddress?: string | null | undefined;
	readonly clinicPhone?: string | null | undefined;
	readonly treatmentReason?: string | null | undefined;
	readonly cabinetName?: string | null | undefined;
	readonly messageType?: AppointmentMessageType | undefined;
	readonly copyFn?: ((text: string) => Promise<boolean>) | undefined;
}): Promise<{ readonly status: "skipped" | "copied" | "failed"; readonly text: string }> {
	const {
		patientName, doctorName, doctorSpecialty, startsAt, clinicName, clinicAddress,
		clinicPhone, treatmentReason, cabinetName, messageType = "reminder_24h",
		copyFn = copyToClinicClipboard,
	} = params;
	if (!startsAt) return { status: "skipped", text: "" };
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
	const ok = await copyFn(text);
	showToast(
		ok
			? `Текст напоминания для ${patientName} скопирован в буфер обмена`
			: "Не удалось скопировать — выделите и скопируйте вручную",
		ok ? "success" : "warning",
	);
	return { status: ok ? "copied" : "failed", text };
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
			await executeAppointmentWhatsAppAction({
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
				messageType,
				shiftedMinutes,
				onWhatsAppConfirm,
			});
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
			await executeAppointmentCopySmsAction({
				patientName,
				doctorName,
				doctorSpecialty,
				startsAt,
				clinicName,
				clinicAddress,
				clinicPhone,
				treatmentReason,
				cabinetName,
				messageType,
			});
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

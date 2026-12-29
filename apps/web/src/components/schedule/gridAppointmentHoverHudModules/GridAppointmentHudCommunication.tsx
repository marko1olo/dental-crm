import { sanitizeTelHref, type Appointment, type Dashboard, type Patient, type User } from "@dental/shared";
import { openSanitizedTelHref } from "../../../utils/inputSanitation";
import { CalendarPlus, MessageSquare, Phone } from "lucide-react";
import React from "react";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { generateAppointmentWhatsAppMessage } from "../generateAppointmentWhatsAppMessage";

interface GridAppointmentHudCommunicationProps {
	appointment: Appointment;
	patObj?: Patient | null | undefined;
	docObj?: User | null | undefined;
	chair: { id: string; name: string };
	aStart: string;
	dashboard: Dashboard;
	onFreeSlotToWaitlist?: ((appt: Appointment) => void) | undefined;
}

export function GridAppointmentHudCommunication({
	appointment: a,
	patObj,
	docObj,
	chair,
	aStart,
	dashboard,
	onFreeSlotToWaitlist,
}: GridAppointmentHudCommunicationProps) {
	const phone = patObj?.phone;
	const telHref = sanitizeTelHref(phone);

	const handleWhatsApp = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (!phone) {
			showToast("У пациента не указан номер телефона", "error");
			return;
		}
		const clinicName = dashboard?.clinicSettings?.profile?.clinicName?.trim() || "";
		const text = generateAppointmentWhatsAppMessage({
			patientName: patObj?.fullName?.trim() || "",
			appointmentStartsAt: a.startsAt || aStart,
			doctorName: docObj?.fullName,
			clinicName,
		});
		openWhatsAppChat(phone, text);
		showToast("WhatsApp открыт", "success");
	};

	const handleCall = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (!openSanitizedTelHref(phone)) {
			showToast("У пациента не указан корректный номер телефона", "error");
		}
	};

	return (
		<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
			{telHref && (
				<div className="grid grid-cols-2 gap-1.5 w-full">
					<DenteButton
						variant="secondary"
						size="sm"
						fullWidth
						onClick={handleCall}
						title={`Позвонить: ${phone}`}
						leftIcon={<Phone />}
					>
						Позвонить
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						fullWidth
						onClick={handleWhatsApp}
						title="Написать в WhatsApp"
						leftIcon={<MessageSquare />}
					>
						WhatsApp
					</DenteButton>
				</div>
			)}
			{onFreeSlotToWaitlist && (
				<DenteButton
					variant="secondary"
					size="sm"
					fullWidth
					onClick={(e) => {
						e.stopPropagation();
						onFreeSlotToWaitlist(a);
					}}
					title="Освободить слот для листа ожидания"
					leftIcon={<CalendarPlus />}
				>
					В лист ожидания
				</DenteButton>
			)}
		</div>
	);
}

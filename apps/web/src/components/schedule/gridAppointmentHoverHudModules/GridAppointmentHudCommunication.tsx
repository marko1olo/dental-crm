import type { Appointment, Dashboard, Patient, User } from "@dental/shared";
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

	const handleWhatsApp = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (!phone) {
			showToast("У пациента не указан номер телефона", "error");
			return;
		}
		const clinicName = dashboard?.clinicSettings?.profile?.clinicName || "Клиника";
		const text = generateAppointmentWhatsAppMessage({
			patientName: patObj?.fullName || "Пациент",
			appointmentStartsAt: a.startsAt || aStart,
			doctorName: docObj?.fullName,
			clinicName,
		});
		openWhatsAppChat(phone, text);
		showToast("WhatsApp открыт", "success");
	};

	const handleCall = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (!phone) {
			showToast("У пациента не указан номер телефона", "error");
			return;
		}
		window.location.href = `tel:${phone.replace(/[^\d+]/g, "")}`;
	};

	return (
		<div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--line)]">
			{phone && (
				<>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleCall}
						className="flex-1 min-w-0"
						title={`Позвонить: ${phone}`}
						leftIcon={<Phone />}
					>
						Позвонить
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleWhatsApp}
						className="flex-1 min-w-0"
						title="Написать в WhatsApp"
						leftIcon={<MessageSquare />}
					>
						WhatsApp
					</DenteButton>
				</>
			)}
			{onFreeSlotToWaitlist && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						onFreeSlotToWaitlist(a);
					}}
					className="shrink-0"
					title="Освободить слот для листа ожидания"
					leftIcon={<CalendarPlus />}
				>
					<span className="hidden sm:inline">Лист ожидания</span>
				</DenteButton>
			)}
		</div>
	);
}

import type { Appointment, Dashboard, Patient, User } from "@dental/shared";
import { CalendarPlus, MessageSquare, Phone } from "lucide-react";
import React from "react";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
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
					<button
						type="button"
						onClick={handleCall}
						className="flex-1 min-w-0 min-h-[32px] max-md:min-h-[44px] px-2 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--line)]/50 text-[var(--ink)] font-semibold text-xs flex items-center justify-center gap-1 whitespace-nowrap border border-[var(--line)] cursor-pointer transition-all"
						title={`Позвонить: ${phone}`}
					>
						<Phone className="w-3.5 h-3.5 text-[var(--teal)] shrink-0" />
						<span>Позвонить</span>
					</button>
					<button
						type="button"
						onClick={handleWhatsApp}
						className="flex-1 min-w-0 min-h-[32px] max-md:min-h-[44px] px-2 rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--line)]/50 text-[var(--ink)] font-semibold text-xs flex items-center justify-center gap-1 whitespace-nowrap border border-[var(--line)] cursor-pointer transition-all"
						title="Написать в WhatsApp"
					>
						<MessageSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
						<span>WhatsApp</span>
					</button>
				</>
			)}
			{onFreeSlotToWaitlist && (
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						onFreeSlotToWaitlist(a);
					}}
					className="shrink-0 min-h-[32px] max-md:min-h-[44px] px-2 rounded-xl bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] font-semibold text-xs flex items-center justify-center gap-1 whitespace-nowrap border border-[var(--line)] cursor-pointer transition-all"
					title="Освободить слот для листа ожидания"
				>
					<CalendarPlus className="w-3.5 h-3.5 text-amber-500 shrink-0" />
					<span className="hidden sm:inline">Лист ожидания</span>
				</button>
			)}
		</div>
	);
}

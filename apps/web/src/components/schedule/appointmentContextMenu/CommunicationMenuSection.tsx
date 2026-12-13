import React from "react";
import { MessageSquare, Phone } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { generateAppointmentWhatsAppMessage } from "../generateAppointmentWhatsAppMessage";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import type { AppointmentCardContextMenuProps } from "./types";

export function CommunicationMenuSection({
	appointment,
	dashboard,
	appointmentPatient,
	appointmentPatientName,
	appointmentDoctor,
	onClose,
}: Pick<
	AppointmentCardContextMenuProps,
	"appointment" | "dashboard" | "appointmentPatient" | "appointmentPatientName" | "appointmentDoctor"
> & { onClose: () => void }) {
	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-t border-[var(--line)] mt-1 pt-1">
				Связь и напоминания
			</div>
			{appointmentPatient?.phone ? (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-[var(--ink)]"
					role="menuitem"
					onClick={() => {
						onClose();
						window.location.href = `tel:${appointmentPatient.phone}`;
					}}
					title={`Позвонить пациенту ${appointmentPatient.phone}`}
					leftIcon={<Phone />}
				>
					Позвонить ({appointmentPatient.phone})
				</DenteButton>
			) : null}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-[var(--ink)]"
				role="menuitem"
				onClick={() => {
					onClose();
					const text = generateAppointmentWhatsAppMessage({
						patientName: appointmentPatientName,
						doctorName: appointmentDoctor?.fullName,
						doctorSpecialty: appointmentDoctor?.role,
						appointmentStartsAt: appointment.startsAt,
						clinicName: dashboard?.clinicSettings?.profile?.clinicName,
						clinicAddress: dashboard?.clinicSettings?.profile?.address,
						clinicPhone: dashboard?.clinicSettings?.profile?.phone,
						treatmentReason: appointment.reason,
					});
					if (appointmentPatient?.phone) {
						openWhatsAppChat(appointmentPatient.phone, text);
					} else if (typeof navigator !== "undefined" && navigator.clipboard) {
						void navigator.clipboard.writeText(text);
						showToast(`Текст напоминания для ${appointmentPatientName} скопирован в буфер`, "success");
					}
				}}
				leftIcon={<MessageSquare />}
			>
				Напомнить в WhatsApp / СМС
			</DenteButton>
		</>
	);
}

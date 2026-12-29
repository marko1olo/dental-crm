import React from "react";
import { sanitizeTelHref } from "@dental/shared";
import { openSanitizedTelHref } from "../../../utils/inputSanitation";
import { MessageSquare, Phone } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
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
	const telHref = sanitizeTelHref(appointmentPatient?.phone);
	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-t border-[var(--line)] mt-1 pt-1">
				Связь и напоминания
			</div>
			{telHref ? (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-[var(--ink)]"
					role="menuitem"
					onClick={() => {
						onClose();
						openSanitizedTelHref(appointmentPatient?.phone);
					}}
					title={`Позвонить пациенту ${appointmentPatient?.phone ?? ""}`}
					leftIcon={<Phone />}
				>
					Позвонить ({appointmentPatient?.phone ?? ""})
				</DenteButton>
			) : null}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-[var(--ink)]"
				role="menuitem"
				onClick={async () => {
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
					} else {
						const ok = await copyToClinicClipboard(text);
						showToast(
							ok
								? `Текст напоминания для ${appointmentPatientName} скопирован в буфер`
								: "Не удалось скопировать — выделите и скопируйте вручную",
							ok ? "success" : "warning",
						);
					}
				}}
				leftIcon={<MessageSquare />}
			>
				Напомнить в WhatsApp / СМС
			</DenteButton>
		</>
	);
}

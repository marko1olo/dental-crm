import React from "react";
import { Copy, MessageSquare, UserMinus } from "lucide-react";
import type { Appointment, Dashboard } from "@dental/shared";
import { generateAppointmentWhatsAppMessage } from "../generateAppointmentWhatsAppMessage";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { showRollbackToast, showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

interface Props {
	appointment: Appointment;
	pName: string;
	patObj?: { phone?: string | null; [key: string]: unknown } | null | undefined;
	docObj?: { fullName?: string | null; role?: string | null; [key: string]: unknown } | null | undefined;
	dashboard: Dashboard;
	onCloseMenu: () => void;
	onFreeSlotToWaitlist: (appt: Appointment) => void;
}

export const GridAppointmentCommunicationSubmenu: React.FC<Props> = ({
	appointment: a,
	pName,
	patObj,
	docObj,
	dashboard,
	onCloseMenu,
	onFreeSlotToWaitlist,
}) => {
	const handleWhatsApp = () => {
		const text = generateAppointmentWhatsAppMessage({
			patientName: pName,
			doctorName: docObj?.fullName ?? undefined,
			doctorSpecialty: docObj?.role ?? undefined,
			appointmentStartsAt: a.startsAt,
			clinicName: dashboard.clinicSettings?.profile?.clinicName,
			clinicAddress: dashboard.clinicSettings?.profile?.address,
			clinicPhone: dashboard.clinicSettings?.profile?.phone,
			treatmentReason: a.reason,
		});
		if (patObj?.phone) {
			openWhatsAppChat(patObj.phone, text);
		}
		onCloseMenu();
	};

	const handleCopySms = async () => {
		const text = generateAppointmentWhatsAppMessage({
			patientName: pName,
			doctorName: docObj?.fullName,
			doctorSpecialty: docObj?.role,
			appointmentStartsAt: a.startsAt,
			clinicName: dashboard.clinicSettings?.profile?.clinicName,
			clinicAddress: dashboard.clinicSettings?.profile?.address,
			clinicPhone: dashboard.clinicSettings?.profile?.phone,
			treatmentReason: a.reason,
		});
		const ok = await copyToClinicClipboard(text);
		showToast(
			ok
				? `Текст напоминания для ${pName} скопирован в буфер`
				: "Не удалось скопировать — выделите и скопируйте вручную",
			ok ? "success" : "warning",
		);
		onCloseMenu();
	};

	const handleFreeSlot = () => {
		onCloseMenu();
		onFreeSlotToWaitlist(a);
		showRollbackToast(`Слот освобожден и передан в лист ожидания`, () => {
			showToast(`Восстановление слота: визит возвращен`, "info");
		}, 5000, "Вернуть");
	};

	return (
		<>
			{patObj?.phone && (
				<div className="border-t border-[var(--line)] pt-1 space-y-0.5">
					<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
						Связь
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						fullWidth
						onClick={handleWhatsApp}
						className="justify-start text-[var(--ink)]"
						leftIcon={<MessageSquare />}
					>
						WhatsApp напоминание
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						fullWidth
						onClick={handleCopySms}
						className="justify-start text-[var(--ink)]"
						leftIcon={<Copy />}
					>
						Скопировать SMS
					</DenteButton>
				</div>
			)}
			<div className="border-t border-[var(--line)] pt-1 space-y-0.5">
				<DenteButton
					variant="destructive-ghost"
					size="sm"
					fullWidth
					data-testid={`menu-free-slot-waitlist-${a.id}`}
					onClick={handleFreeSlot}
					className="justify-start font-semibold"
					title="Освободить слот в лист ожидания"
					leftIcon={<UserMinus />}
				>
					Освободить слот в лист ожидания
				</DenteButton>
			</div>
		</>
	);
};

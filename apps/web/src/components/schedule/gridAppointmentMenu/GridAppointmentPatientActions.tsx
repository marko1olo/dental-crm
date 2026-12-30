import React from "react";
import { CalendarCheck, CreditCard, Phone, User } from "lucide-react";
import { sanitizeTelHref, type Appointment } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

interface Props {
	appointment: Appointment;
	pName: string;
	patObj?: { id?: string; phone?: string | null; [key: string]: unknown } | null | undefined;
	onAppointmentClick: (appt: Appointment) => void;
	onCloseMenu: () => void;
}

export const GridAppointmentPatientActions: React.FC<Props> = ({
	appointment: a,
	pName,
	patObj,
	onAppointmentClick,
	onCloseMenu,
}) => {
	const patPhone = typeof patObj?.phone === "string" ? patObj.phone : null;
	const telHref = sanitizeTelHref(patPhone);
	const handleCheckout = () => {
		onCloseMenu();
		if (patObj?.id) {
			usePatientStore.getState().setSelectedPatientId(patObj.id);
		}
		useAppStore.getState().setCurrentView("finance");
		showToast(`Касса: расчёт ${pName}`, "info");
	};

	return (
		<div className="space-y-0.5 pb-1 border-b border-[var(--line)]">
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				onClick={() => {
					onAppointmentClick(a);
					onCloseMenu();
				}}
				className="justify-start text-[var(--primary-text)] font-semibold"
				title={`Открыть профиль ${pName}`}
				aria-label={`Открыть профиль ${pName}`}
				data-testid={`menu-profile-btn-${a.id}`}
				leftIcon={<User />}
			>
				Профиль пациента
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				onClick={() => {
					onAppointmentClick(a);
					onCloseMenu();
				}}
				className="justify-start text-[var(--ink)]"
				title={`Открыть прием ${pName}`}
				aria-label={`Открыть прием ${pName}`}
				data-testid={`menu-treatment-btn-${a.id}`}
				leftIcon={<CalendarCheck />}
			>
				Приём (детали)
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				onClick={handleCheckout}
				className="justify-start text-[var(--ink)]"
				title={`Оплата визита (касса): ${pName}`}
				aria-label={`Оплата визита ${pName}`}
				data-testid={`menu-pay-btn-${a.id}`}
				leftIcon={<CreditCard />}
			>
				Оплата на кассе
			</DenteButton>
			{telHref && patPhone && (
				<a
					href={telHref}
					onClick={() => onCloseMenu()}
					className="w-full text-left min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded-lg flex items-center gap-2 hover:bg-[var(--paper-soft)] text-[var(--ink)] font-medium transition-colors cursor-pointer"
					title={`Позвонить ${pName}: ${patPhone}`}
					aria-label={`Позвонить ${pName}`}
					data-testid={`menu-call-btn-${a.id}`}
				>
					<Phone size={14} className="text-[var(--ink-muted)] shrink-0" />
					<span className="truncate">Позвонить ({patPhone})</span>
				</a>
			)}
		</div>
	);
};

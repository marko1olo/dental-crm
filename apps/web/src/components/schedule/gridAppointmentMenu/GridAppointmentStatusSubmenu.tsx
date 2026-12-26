import React from "react";
import { CalendarCheck, CheckCircle2, PhoneCall, UserCheck, UserX } from "lucide-react";
import type { Appointment } from "@dental/shared";
import { isAppointmentInChair } from "../appointmentCardHelpers";
import { showRollbackToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

interface Props {
	appointment: Appointment;
	onQuickStatusChange?: ((id: string, status: Appointment["status"]) => void) | undefined;
	onCloseMenu: () => void;
}

export const GridAppointmentStatusSubmenu: React.FC<Props> = ({
	appointment: a,
	onQuickStatusChange,
	onCloseMenu,
}) => {
	if (!onQuickStatusChange) return null;

	const handleStatus = (newStatus: Appointment["status"], title: string) => {
		const prevStatus = a.status;
		onQuickStatusChange(a.id, newStatus);
		onCloseMenu();
		showRollbackToast(`Статус визита изменен: ${title}`, () => {
			onQuickStatusChange(a.id, prevStatus);
		}, 5000, "Вернуть");
	};

	const items: Array<{
		status: Appointment["status"];
		title: string;
		icon: typeof PhoneCall;
		activeClass: string;
		inactiveClass: string;
		active: boolean;
	}> = [
		{ status: "confirmed", title: "Подтвержден", icon: PhoneCall, activeClass: "bg-violet-500 text-white font-bold", inactiveClass: "hover:bg-[var(--paper-soft)] text-violet-700 dark:text-violet-300", active: a.status === "confirmed" },
		{ status: "arrived", title: "Пришел", icon: UserCheck, activeClass: "bg-emerald-500 text-white font-bold", inactiveClass: "hover:bg-[var(--paper-soft)] text-emerald-700 dark:text-emerald-300", active: a.status === "arrived" },
		{ status: "in_treatment", title: "В кресле", icon: CalendarCheck, activeClass: "bg-[var(--teal,var(--brand-primary))] text-white font-bold", inactiveClass: "hover:bg-[var(--paper-soft)] text-[var(--primary-text,var(--teal))]", active: isAppointmentInChair(a.status) },
		{ status: "completed", title: "Завершен", icon: CheckCircle2, activeClass: "bg-slate-600 text-white font-bold", inactiveClass: "hover:bg-[var(--paper-soft)] text-slate-700 dark:text-slate-300", active: a.status === "completed" },
		{ status: "no_show", title: "Не явился", icon: UserX, activeClass: "bg-rose-500 text-white font-bold", inactiveClass: "hover:bg-[var(--paper-soft)] text-rose-700 dark:text-rose-300", active: a.status === "no_show" },
	];

	return (
		<div className="space-y-0.5">
			<div className="px-2 py-1 text-[11px] font-semibold text-[var(--ink-muted)] border-b border-[var(--line)] pb-1">
				Статус визита
			</div>
			{items.map((item) => {
				const Icon = item.icon;
				const activeVariant =
					item.status === "no_show"
						? "destructive"
						: item.status === "completed"
							? "secondary"
							: "primary";
				return (
					<DenteButton
						key={item.status}
						type="button"
						variant={item.active ? activeVariant : "ghost"}
						size="sm"
						fullWidth
						title={item.title}
						onClick={() => handleStatus(item.status, item.title)}
						className={`justify-start text-left ${item.active ? "font-bold" : item.inactiveClass}`}
						leftIcon={<Icon size={14} />}
					>
						{item.title}
					</DenteButton>
				);
			})}
		</div>
	);
};

import type { Appointment } from "@dental/shared";
import {
	Ban,
	CalendarCheck,
	CheckCircle2,
	PhoneCall,
	UserCheck,
	UserX,
} from "lucide-react";

export interface StatusConfigItem {
	status: Appointment["status"];
	label: string;
	icon: typeof CalendarCheck;
	activeClass: string;
	idleClass: string;
}

export const APPOINTMENT_STATUS_CONFIG: StatusConfigItem[] = [
	{
		status: "planned",
		label: "Запланирован",
		icon: CalendarCheck,
		activeClass: "bg-[var(--primary)] text-[var(--primary-fg)] font-bold",
		idleClass: "hover:bg-[var(--paper-soft)] text-[var(--ink)]",
	},
	{
		status: "confirmed",
		label: "Подтверждён",
		icon: PhoneCall,
		activeClass: "bg-[var(--primary)] text-[var(--primary-fg)] font-bold",
		idleClass: "hover:bg-[var(--paper-soft)] text-[var(--ink)]",
	},
	{
		status: "arrived",
		label: "В холле (ожидает)",
		icon: UserCheck,
		activeClass: "bg-[var(--primary)] text-[var(--primary-fg)] font-bold",
		idleClass: "hover:bg-[var(--paper-soft)] text-[var(--ink)]",
	},
	{
		status: "in_treatment",
		label: "В кресле (приём)",
		icon: CalendarCheck,
		activeClass: "bg-[var(--primary)] text-[var(--primary-fg)] font-bold",
		idleClass: "hover:bg-[var(--paper-soft)] text-[var(--ink)]",
	},
	{
		status: "completed",
		label: "Завершён",
		icon: CheckCircle2,
		activeClass: "bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] font-bold",
		idleClass: "hover:bg-[var(--paper-soft)] text-[var(--ink)]",
	},
	{
		status: "cancelled",
		label: "Отменён",
		icon: Ban,
		activeClass: "bg-[var(--paper-soft)] text-[var(--muted)] font-bold border border-[var(--line)]",
		idleClass: "hover:bg-[var(--paper-soft)] text-[var(--muted)]",
	},
	{
		status: "no_show",
		label: "Не явился",
		icon: UserX,
		activeClass: "bg-[var(--bad-bg)] text-[var(--bad-fg)] font-bold border border-[var(--bad-line)]",
		idleClass: "hover:bg-[var(--bad-bg)] text-[var(--bad-fg)]",
	},
];

import React from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { AlertTriangle, Clock, Truck, CheckCircle2 } from "lucide-react";
import type { DentalLabOrderData } from "../labMath";

export type LabDueStatus = "burning" | "today" | "in_transit" | "ready" | "normal";

export function getLabDueStatus(
	order?: DentalLabOrderData | null,
	clinicTimezone?: string | null,
	referenceDate: Date | string | number = new Date(),
): { status: LabDueStatus; label: string; dateStr: string } {
	if (!order) return { status: "normal", label: "—", dateStr: "—" };
	const candidateTz = clinicTimezone?.trim();
	const tz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const st = (order.status || "").toLowerCase();
	const isDeliveredOrInstalled = st === "completed" || st === "delivered_to_patient" || st === "installed_completed" || st === "patient_fixation";
	const isReadyInClinic =
		st === "ready" ||
		st === "ready_in_clinic" ||
		st === "in_clinic" ||
		st === "received";
	const isInTransit = st === "shipped" || st === "delivered" || st === "courier";

	if (isDeliveredOrInstalled || isReadyInClinic) {
		return { status: "ready", label: "Готов", dateStr: order.dueDate ? new Date(order.dueDate).toLocaleDateString("ru-RU", { timeZone: tz }) : "В клинике" };
	}
	if (isInTransit) {
		return { status: "in_transit", label: "В пути", dateStr: order.dueDate ? new Date(order.dueDate).toLocaleDateString("ru-RU", { timeZone: tz }) : "Курьер" };
	}

	if (!order.dueDate) {
		return { status: "normal", label: "Срок уточняется", dateStr: "—" };
	}

	const dueDateObj = new Date(order.dueDate);
	const dueTime = dueDateObj.getTime();
	if (Number.isNaN(dueTime)) {
		return { status: "normal", label: "—", dateStr: "—" };
	}

	const nowInstant = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
	const diffHours = (dueTime - nowInstant.getTime()) / (1000 * 60 * 60);
	const dueYmd = /^\d{4}-\d{2}-\d{2}$/.test(order.dueDate.trim())
		? order.dueDate.trim()
		: formatDateIsoInTimeZone(dueDateObj, tz);
	const todayYmd = getClinicTodayYmd(tz, nowInstant);
	const isSameDay = dueYmd === todayYmd;

	const formattedDate = dueDateObj.toLocaleDateString("ru-RU", { timeZone: tz });

	if (diffHours < 0) {
		return { status: "burning", label: "Просрочен", dateStr: formattedDate };
	}
	if (diffHours <= 12) {
		return { status: "burning", label: "Горит", dateStr: formattedDate };
	}
	if (isSameDay || (diffHours > 0 && diffHours <= 24)) {
		return { status: "today", label: "Сегодня", dateStr: formattedDate };
	}

	return { status: "normal", label: formattedDate, dateStr: formattedDate };
}

export function renderLabDueBadge(
	order?: DentalLabOrderData | null,
	clinicTimezone?: string | null,
): React.JSX.Element {
	const info = getLabDueStatus(order, clinicTimezone);

	switch (info.status) {
		case "burning":
			return (
				<span className="inline-flex items-center whitespace-nowrap gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger-line)]" data-testid="lab-due-burning">
					<AlertTriangle className="w-3 h-3 text-[var(--danger-ink)] shrink-0 animate-pulse" />
					<span>Горит · {info.dateStr}</span>
				</span>
			);
		case "today":
			return (
				<span className="inline-flex items-center whitespace-nowrap gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]" data-testid="lab-due-today">
					<Clock className="w-3 h-3 text-[var(--warning-ink)] shrink-0" />
					<span>Сегодня</span>
				</span>
			);
		case "in_transit":
			return (
				<span className="inline-flex items-center whitespace-nowrap gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)]" data-testid="lab-due-in-transit">
					<Truck className="w-3 h-3 text-[var(--primary-text)] shrink-0" />
					<span>В пути · {info.dateStr}</span>
				</span>
			);
		case "ready":
			return (
				<span className="inline-flex items-center whitespace-nowrap gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)]" data-testid="lab-due-ready">
					<CheckCircle2 className="w-3 h-3 text-[var(--success-ink)] shrink-0" />
					<span>Готов · {info.dateStr}</span>
				</span>
			);
		default:
			return (
				<span className="text-[11px] font-mono text-[var(--muted)]">
					{info.dateStr}
				</span>
			);
	}
}

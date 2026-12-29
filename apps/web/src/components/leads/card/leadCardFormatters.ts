/**
 * DENTE Dental CRM — Lead Card Date & Formatting Helpers
 * Mandate 8b (<= 120 lines)
 */

import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";

export function formatLeadWhatsAppMessage(
	leadName: string,
	clinicName?: string | undefined,
	reason?: string | undefined,
): string {
	const name = leadName.trim();
	const resolvedClinic = (
		clinicName ??
		useAppStore.getState().dashboard?.clinicSettings?.profile?.clinicName ??
		useAppStore.getState().dashboard?.clinicName ??
		""
	).trim();
	const greeting = name ? `Здравствуйте, ${name}!` : "Здравствуйте!";
	const sender = resolvedClinic ? `стоматологии «${resolvedClinic}»` : "стоматологической клиники";
	const tail = reason?.trim() ? ` ${reason.trim()}` : "";
	return `${greeting} Пишем из ${sender}${tail}.`;
}

export function formatLeadTimestamp(val?: string | Date | null): string {
	if (!val) return "";
	try {
		const d = typeof val === "string" ? new Date(val) : val;
		if (Number.isNaN(d.getTime())) return "";
		const isToday = d.toDateString() === new Date().toDateString();
		const timeStr = d.toLocaleTimeString("ru-RU", {
			hour: "2-digit",
			minute: "2-digit",
		});
		return isToday
			? `Сегодня, ${timeStr}`
			: `${d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}, ${timeStr}`;
	} catch (err: unknown) {
		clientLogger.warn("[leadCardFormatters] Ошибка форматирования даты лида", err, { module: "Leads" });
		return "";
	}
}

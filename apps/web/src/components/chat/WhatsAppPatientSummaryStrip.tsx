import { Calendar, CalendarCheck, CreditCard, Shield } from "lucide-react";

export interface WhatsAppPatientSummaryStripProps {
	upcomingAppointment?: {
		formattedDate: string;
		formattedTime: string;
		doctorName?: string | null | undefined;
	} | null | undefined;
	financialSummary: {
		hasDebt?: boolean;
		formattedDebt?: string;
		hasInsurance?: boolean;
	};
}

/**
 * Clinical summary strip: upcoming visit and financial indicators.
 * Strictly adheres to WCAG AAA contrast in light and dark themes.
 */
export function WhatsAppPatientSummaryStrip({
	upcomingAppointment,
	financialSummary,
}: WhatsAppPatientSummaryStripProps) {
	return (
		<div className="px-4 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs">
			<div className="flex items-center gap-3 flex-wrap">
				{upcomingAppointment ? (
					<div className="inline-flex items-center gap-1.5 font-semibold text-[var(--primary-text)]">
						<CalendarCheck size={14} className="text-[var(--primary-text)]" />
						<span>
							Приём: {upcomingAppointment.formattedDate} в {upcomingAppointment.formattedTime}
							{upcomingAppointment.doctorName ? ` (${upcomingAppointment.doctorName})` : ""}
						</span>
					</div>
				) : (
					<div className="inline-flex items-center gap-1.5 text-[var(--muted,#94a3b8)]">
						<Calendar size={13} />
						<span>Предстоящих визитов не запланировано</span>
					</div>
				)}
			</div>

			<div className="flex items-center gap-3">
				{financialSummary.hasDebt && (
					<span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--bad-fg)] bg-[var(--bad-bg)] border border-[var(--bad-fg)]/25 px-2 py-0.5 rounded-md">
						<CreditCard size={11} /> Долг {financialSummary.formattedDebt}
					</span>
				)}
				{financialSummary.hasInsurance && (
					<span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--info-fg)] bg-[var(--info-bg)] border border-[var(--info-fg)]/25 px-2 py-0.5 rounded-md">
						<Shield size={11} /> ДМС
					</span>
				)}
			</div>
		</div>
	);
}

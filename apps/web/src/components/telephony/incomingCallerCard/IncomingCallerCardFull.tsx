import React from "react";
import { CalendarCheck, Check, Clock, Copy, Send, UserPlus } from "lucide-react";
import type { IncomingCallerCardProps } from "./types";
import type { TelephonyPatientCategory } from "../../../store/telephonyTypes";
import { DenteButton } from "../../ui/DenteButton";
import { IncomingCallerStatusBadge } from "./IncomingCallerStatusBadge";
import { IncomingCallerFinancialStatus } from "./IncomingCallerFinancialStatus";
import { IncomingCallerSomaticAlerts } from "./IncomingCallerSomaticAlerts";
import { IncomingCallerLeadCapture } from "./IncomingCallerLeadCapture";

interface FullProps extends IncomingCallerCardProps {
	resolvedCategory: TelephonyPatientCategory;
	hasDebt: boolean;
	hasDms: boolean;
}

export const IncomingCallerCardFull: React.FC<FullProps> = ({
	callerName, formattedPhone, initials, avatarColors, isKnownPatient, resolvedCategory,
	birthDate, financialSummary, hasDebt, hasDms, somaticAlerts, upcomingAppointment,
	lastVisitSummary, callAttribution, isLeadCaptured, isCapturingLead, onCopyPhone,
	onSendWhatsApp, onCopySms, onCaptureLead, smsCopied, className = "",
}) => {
	return (
		<div className={`space-y-3.5 text-xs ${className}`}>
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center gap-3">
				<div
					className="w-12 h-12 rounded-2xl flex items-center justify-center text-base font-black shrink-0 shadow-xs border border-[var(--line-strong)]"
					style={{ backgroundColor: avatarColors.bg, color: avatarColors.text }}
				>
					{initials}
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2 flex-wrap">
						<h3 className="text-base font-bold text-[var(--ink)] break-words leading-tight" title={callerName}>
							{callerName}
						</h3>
						<IncomingCallerStatusBadge isKnownPatient={isKnownPatient} resolvedCategory={resolvedCategory} />
					</div>
					<div className="flex items-center gap-2 mt-0.5 flex-wrap">
						<span className="font-mono font-bold text-xs text-[var(--primary-text)]">{formattedPhone}</span>
						{onCopyPhone && (
							<DenteButton variant="ghost" size="sm" multiline type="button" onClick={onCopyPhone} className="h-auto min-h-0 px-1 py-0 max-md:min-h-[44px] max-md:px-2 text-[10px] text-[var(--muted)] hover:text-[var(--ink)] underline">
								<Copy size={11} className="shrink-0 text-current" /> копировать
							</DenteButton>
						)}
					</div>
					{birthDate && <span className="text-[11px] text-[var(--muted)] block mt-0.5">Дата рождения: {birthDate}</span>}
				</div>
			</div>

			{!isKnownPatient && (
				<div className="p-3.5 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] space-y-1 shadow-xs" data-testid="incoming-call-new-patient-banner">
					<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--warn-fg)]">
						<UserPlus size={14} className="shrink-0 text-current" />
						<span>Новый пациент</span>
					</div>
					<p className="text-[11px] text-[var(--ink)] leading-relaxed">
						Номер <strong className="font-mono">{formattedPhone}</strong> не найден в базе CRM клиники. Создайте карту пациента или оформите запись на приём без ручного ввода номера.
					</p>
				</div>
			)}

			<IncomingCallerSomaticAlerts somaticAlerts={somaticAlerts} />
			<IncomingCallerFinancialStatus financialSummary={financialSummary} isKnownPatient={isKnownPatient} hasDebt={hasDebt} hasDms={hasDms} />

			{upcomingAppointment && (
				<div className="p-3.5 rounded-xl bg-[var(--teal-soft)] border border-[var(--teal-border)] space-y-2">
					<div className="flex items-center justify-between gap-2">
						<span className="font-semibold text-xs text-[var(--primary-text)] flex items-center gap-1.5">
							<CalendarCheck size={13} className="shrink-0 text-current" /> Предстоящий приём:
						</span>
						<div className="flex items-center gap-1">
							<span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)]">
								{upcomingAppointment.isToday ? "Сегодня" : upcomingAppointment.isTomorrow ? "Завтра" : upcomingAppointment.formattedDate}
							</span>
							{onSendWhatsApp && (
								<DenteButton
									variant="secondary"
									size="sm"
									type="button"
									onClick={onSendWhatsApp}
									leftIcon={<Send size={13} className="shrink-0 text-current" />}
									className="bg-[var(--paper)] hover:bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
									title="WhatsApp"
									aria-label="WhatsApp"
								/>
							)}
							{onCopySms && (
								<DenteButton
									variant="secondary"
									size="sm"
									type="button"
									onClick={onCopySms}
									leftIcon={smsCopied ? <Check size={13} className="shrink-0 text-[var(--ok-fg)]" /> : <Copy size={13} className="shrink-0 text-current" />}
									title="SMS"
									aria-label="SMS"
								/>
							)}
						</div>
					</div>
					<div className="text-xs text-[var(--ink)] space-y-0.5">
						<div className="font-bold">Время: {upcomingAppointment.formattedTime}</div>
						<div className="text-[var(--ink-2)]">Врач: {upcomingAppointment.doctorName}</div>
					</div>
				</div>
			)}

			{lastVisitSummary && (
				<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1">
					<span className="font-semibold text-[11px] text-[var(--muted)] flex items-center gap-1">
						<Clock size={11} className="shrink-0 text-[var(--primary-text)]" /> Предыдущий визит:
					</span>
					<div className="text-xs text-[var(--ink)]">
						<span className="font-semibold">{lastVisitSummary.formattedLastVisit}</span>
						{lastVisitSummary.doctorName && <span className="text-[var(--muted)]"> · Врач: {lastVisitSummary.doctorName}</span>}
					</div>
				</div>
			)}

			{!isKnownPatient && callAttribution && (
				<IncomingCallerLeadCapture callAttribution={callAttribution} isLeadCaptured={isLeadCaptured} isCapturingLead={isCapturingLead} onCaptureLead={onCaptureLead} />
			)}
		</div>
	);
};

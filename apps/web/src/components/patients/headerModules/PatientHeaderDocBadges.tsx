import {
	Clock,
	FileCheck,
	FileText,
	ShieldAlert,
	ShieldCheck,
} from "lucide-react";
import React from "react";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";

export interface PatientHeaderDocBadgesProps {
	readonly contractStatus: "issued" | "draft" | "none";
	readonly consentStatus: "issued" | "draft" | "none";
	readonly nextAppointment?: { startsAt?: string } | null;
	readonly diagnosisText?: string;
}

const CONTRACT_CONFIG = {
	issued: {
		cls: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
		icon: <FileCheck size={11} className="text-current shrink-0" aria-hidden="true" />,
		label: "Договор: Подписан",
		title: "Договор на оказание медицинских услуг подписан",
	},
	draft: {
		cls: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		icon: <FileText size={11} className="text-current shrink-0" aria-hidden="true" />,
		label: "Договор: Черновик",
		title: "Договор в статусе черновика",
	},
	none: {
		cls: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)]",
		icon: <FileText size={11} className="text-current shrink-0" aria-hidden="true" />,
		label: "Договор: Не оформлен",
		title: "Договор не оформлен",
	},
};

const CONSENT_CONFIG = {
	issued: {
		cls: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
		icon: <ShieldCheck size={11} className="text-current shrink-0" aria-hidden="true" />,
		label: "ИДС: Подписано",
		title: "Информированное добровольное согласие на лечение подписано",
	},
	draft: {
		cls: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		icon: <Clock size={11} className="text-current shrink-0" aria-hidden="true" />,
		label: "ИДС: Черновик",
		title: "Информированное добровольное согласие на лечение в статусе черновика",
	},
	none: {
		cls: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		icon: <ShieldAlert size={11} className="text-current shrink-0" aria-hidden="true" />,
		label: "ИДС: Требуется",
		title: "Требуется оформить согласие на лечение перед началом приёма",
	},
};

export const PatientHeaderDocBadges: React.FC<PatientHeaderDocBadgesProps> = ({
	contractStatus,
	consentStatus,
	nextAppointment,
	diagnosisText,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const c = CONTRACT_CONFIG[contractStatus] || CONTRACT_CONFIG.none;
	const s = CONSENT_CONFIG[consentStatus] || CONSENT_CONFIG.none;
	const rawNextDate = nextAppointment?.startsAt ? new Date(nextAppointment.startsAt) : null;
	const nextDate = rawNextDate && !Number.isNaN(rawNextDate.getTime()) ? rawNextDate : null;

	return (
		<>
			<span
				className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 shrink-0 ${c.cls}`}
				title={c.title}
				data-testid="badge-contract-status"
			>
				{c.icon}
				<span>{c.label}</span>
			</span>
			<span
				className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 shrink-0 ${s.cls}`}
				title={s.title}
				data-testid="badge-consent-status"
			>
				{s.icon}
				<span>{s.label}</span>
			</span>
			{nextDate && (
				<span
					className="px-1.5 py-0.5 rounded-md bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)] text-[10px] font-bold inline-flex items-center gap-1 shrink-0"
					title={`Следующий приём: ${nextDate.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: clinicTimezone })}`}
					data-testid="header-next-appointment-badge"
				>
					<Clock size={10} className="text-current shrink-0" aria-hidden="true" />
					<span className="truncate max-w-[170px] sm:max-w-[240px]">
						Приём: {nextDate.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: clinicTimezone })} {nextDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: clinicTimezone })}
					</span>
				</span>
			)}
			{diagnosisText && (
				<span
					className="px-1.5 py-0.5 rounded-md bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] text-[10px] font-semibold truncate max-w-[140px]"
					title={`Диагноз: ${diagnosisText}`}
					data-testid="header-diagnosis-badge"
				>
					{diagnosisText}
				</span>
			)}
		</>
	);
};

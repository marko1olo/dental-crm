import { formatKopecksHumanRu, rublesToKopecks, type Appointment, type Patient } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { Clock } from "lucide-react";
import React from "react";

export interface MobilePatientHeroInfoProps {
	readonly patient: Patient;
	readonly fullName: string;
	readonly initials: string;
	readonly birthDateStr: string;
	readonly isCurrentlyInVisit: boolean;
	readonly upcomingAppointment: Appointment | null;
	readonly clinicTimezone?: string | null | undefined;
	readonly balanceRub?: number | undefined;
	readonly money?: ((amountRub: number) => string) | undefined;
}

export function MobilePatientHeroInfo({
	patient,
	fullName,
	initials,
	birthDateStr,
	isCurrentlyInVisit,
	upcomingAppointment,
	clinicTimezone,
	balanceRub = 0,
	money,
}: MobilePatientHeroInfoProps) {
	const resolvedTimezone =
		typeof clinicTimezone === "string" && isValidIanaTimeZone(clinicTimezone.trim())
			? clinicTimezone.trim()
			: DEFAULT_CLINIC_TIMEZONE;
	const cardNumber =
		"cardNumber" in patient && typeof patient.cardNumber === "string" && patient.cardNumber.trim()
			? patient.cardNumber.trim()
			: "medicalCardNumber" in patient &&
				  typeof patient.medicalCardNumber === "string" &&
				  patient.medicalCardNumber.trim()
				? patient.medicalCardNumber.trim()
				: null;
	const hasNonZeroBalance = Number.isFinite(balanceRub) && balanceRub !== 0 && typeof money === "function";
	return (
		<div className="flex items-start gap-2.5 min-w-0">
			<div
				className="w-10 h-10 rounded-xl bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--primary)]/20 font-bold text-sm flex items-center justify-center shrink-0"
				aria-hidden="true"
			>
				{initials}
			</div>

			<div className="min-w-0 flex-1">
				<h1 className="text-[15px] font-bold text-[var(--ink)] leading-tight break-words m-0" data-testid="mobile-patient-fullname">
					{fullName}
				</h1>

				<p className="text-[11px] text-[var(--ink-muted)] mt-0.5 m-0 font-medium leading-snug">
					{birthDateStr || "Дата рождения не указана"}
				</p>

				<div className="flex items-center gap-1.5 flex-wrap mt-1">
					{isCurrentlyInVisit ? (
						<span
							className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)]"
							data-testid="mobile-patient-in-visit-badge"
						>
							<span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" aria-hidden="true" />
							На приёме
						</span>
					) : upcomingAppointment && upcomingAppointment.startsAt ? (
						<span
							className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--primary)]/20"
							data-testid="mobile-patient-upcoming-visit-badge"
						>
							<Clock size={11} className="shrink-0" aria-hidden="true" />
							<span>
								{new Date(upcomingAppointment.startsAt).toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: resolvedTimezone })} в {new Date(upcomingAppointment.startsAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: resolvedTimezone })}
							</span>
						</span>
					) : upcomingAppointment ? (
						<span
							className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--primary)]/20"
							data-testid="mobile-patient-upcoming-visit-badge"
						>
							<Clock size={11} className="shrink-0" aria-hidden="true" />
							<span>Есть запись</span>
						</span>
					) : null}

					{hasNonZeroBalance ? (
						<span
							className={`dente-money inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold font-sans tabular-nums border ${
								balanceRub > 0
									? "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"
									: "bg-[var(--danger-soft)] text-[var(--danger-ink)] border-[var(--danger-line)]"
							}`}
							data-testid="mobile-patient-header-balance-chip"
						>
							{balanceRub > 0
								? `Аванс +${formatKopecksHumanRu(rublesToKopecks(balanceRub))}`
								: `Долг ${formatKopecksHumanRu(rublesToKopecks(Math.abs(balanceRub)))}`}
						</span>
					) : null}

					{cardNumber ? (
						<span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)] whitespace-nowrap">
							{`№ ${cardNumber}`}
						</span>
					) : null}
				</div>
			</div>
		</div>
	);
}

/**
 * Honest briefing facts strip for 103 / 112 call card.
 * Never fabricates doctors, phones, addresses, vitals, or administered medications.
 * Mobile (<=639px): single compact summary card so Stop warning + steps 1-2 fit above the fold.
 */

import React from 'react';
import { AlertTriangle, MapPin, Phone, User } from 'lucide-react';
import type { EmergencyScenario } from './emergencyRescuePresets';

export interface EmergencyBriefingGridProps {
	readonly clinicAddress?: string | undefined;
	readonly cabinetNumber?: string | undefined;
	readonly accessDetails?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly patientFullName?: string | undefined;
	readonly activeScenario: EmergencyScenario;
}

export function EmergencyBriefingGrid({
	clinicAddress = '',
	cabinetNumber = '',
	accessDetails = '',
	clinicPhone = '',
	doctorFullName = '',
	patientFullName = '',
	activeScenario,
}: EmergencyBriefingGridProps) {
	const trimmedAddress = clinicAddress.trim();
	const trimmedCabinet = cabinetNumber.trim();
	const trimmedAccess = accessDetails.trim();
	const trimmedPhone = clinicPhone.trim();
	const trimmedDoctor = doctorFullName.trim();
	const trimmedPatient = patientFullName.trim();

	const cabinetLine = [
		trimmedCabinet ? `Кабинет ${trimmedCabinet}` : '',
		trimmedAccess,
	]
		.filter(Boolean)
		.join(' · ');

	const mobileAddressSummary = [
		trimmedAddress || 'Адрес клиники не указан',
		cabinetLine,
	]
		.filter(Boolean)
		.join(' · ');

	return (
		<>
			{/* Mobile compact summary card (<= 639px): 2-3 lines so Stop + steps 1-2 stay above the fold */}
			<div
				className={`sm:hidden rounded-xl border p-2.5 space-y-1 text-xs min-w-0 ${
					trimmedAddress
						? 'bg-[var(--paper-soft)] border-[var(--line)]'
						: 'bg-[var(--bad-bg)] border-[var(--bad-fg)]/40'
				}`}
				data-testid="emergency-mobile-summary-card"
			>
				<div className="flex items-start justify-between gap-2 min-w-0">
					<span
						className={`font-semibold break-words min-w-0 ${
							trimmedAddress ? 'text-[var(--ink)]' : 'text-[var(--bad-fg)]'
						}`}
					>
						{mobileAddressSummary}
					</span>
					<span className="font-mono font-semibold text-[var(--ink)] bg-[var(--bad-bg)] border border-[var(--bad-fg)]/35 rounded px-1.5 py-0.5 shrink-0">
						{activeScenario.icd10Code}
					</span>
				</div>
				<div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[var(--ink-2)]">
					{trimmedPhone ? <span>{trimmedPhone}</span> : null}
					{trimmedPatient ? <span>Пациент: {trimmedPatient}</span> : null}
					{trimmedDoctor ? <span>Врач: {trimmedDoctor}</span> : null}
				</div>
			</div>

			{/* Desktop / Tablet 4-card briefing grid (>= 640px) */}
			<div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
				<div
					className={`rounded-xl border p-2.5 min-w-0 ${
						trimmedAddress
							? 'bg-[var(--paper-soft)] border-[var(--line)]'
							: 'bg-[var(--bad-bg)] border-[var(--bad-fg)]/40'
					}`}
				>
					<div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] mb-0.5">
						<MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						<span>Адрес для скорой</span>
					</div>
					{trimmedAddress ? (
						<div className="text-sm font-semibold text-[var(--ink)] break-words">
							{trimmedAddress}
						</div>
					) : (
						<div
							className="text-xs font-medium text-[var(--bad-fg)] break-words"
							data-testid="emergency-missing-address-alert"
						>
							Адрес клиники не указан — добавьте в настройках или продиктуйте диспетчеру 112
						</div>
					)}
					{cabinetLine ? (
						<div className="text-xs text-[var(--ink-2)] mt-0.5 break-words">{cabinetLine}</div>
					) : null}
				</div>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 min-w-0">
					<div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] mb-0.5">
						<Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						<span>Телефон клиники</span>
					</div>
					<div className="text-sm font-semibold text-[var(--ink)] break-words">
						{trimmedPhone || '—'}
					</div>
				</div>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 min-w-0">
					<div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] mb-0.5">
						<User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						<span>Пациент</span>
					</div>
					<div className="text-sm font-semibold text-[var(--ink)] break-words">
						{trimmedPatient || '—'}
					</div>
					{trimmedDoctor ? (
						<div className="text-xs text-[var(--ink-2)] mt-0.5 break-words">
							Врач: {trimmedDoctor}
						</div>
					) : null}
				</div>

				<div className="rounded-xl border border-[var(--bad-fg)]/35 bg-[var(--bad-bg)] p-2.5 min-w-0">
					<div className="flex items-center gap-1.5 text-xs font-medium text-[var(--bad-fg)] mb-0.5">
						<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						<span>Повод вызова</span>
					</div>
					<div className="text-sm font-semibold text-[var(--ink)] break-words">
						{activeScenario.nameRu}
					</div>
					<div className="text-xs font-medium text-[var(--ink)] mt-0.5 font-mono">
						{activeScenario.icd10Code}
					</div>
				</div>
			</div>
		</>
	);
}

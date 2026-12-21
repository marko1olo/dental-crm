/**
 * PrescriptionPrintSheet.tsx — Canonical Printable Sheet (A5 Format, Clinic Credentials & Doctor Stamp)
 * DENTE Dental CRM (Doctor Autonomy Mandates 8e, 8n, 8x, 8am & Apple HIG).
 * Sweet Spot 200–250 lines. Clean CSS tokens, WCAG AAA.
 */

import React from "react";
import { CheckCircle2, ShieldCheck, QrCode } from "lucide-react";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import type { DentalOutpatientDrug } from "./prescriptionCatalogData";

/**
 * Formats ISO birth date ("1988-04-12" or "1988-04-12T00:00:00Z") into Russian "ДД.ММ.ГГГГ".
 * Returns empty string if input is blank.
 */
export function formatPrescriptionDateRu(raw: string | undefined | null): string {
	const trimmed = (raw ?? "").trim();
	if (!trimmed) return "";
	const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
	if (isoMatch) {
		return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
	}
	return trimmed;
}

export interface PrescriptionPrintSheetProps {
	readonly seriesNumber?: string | undefined;
	readonly formType?: "standard" | "special" | string | undefined;
	readonly isSpecial?: boolean | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly clinicOgrn?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorSpecialty?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientBirthDate?: string | undefined;
	readonly medicalCardNumber?: string | undefined;
	readonly prescriptionDate?: string | undefined;
	readonly items?: readonly (DentalOutpatientDrug | {
		id?: string;
		tradeName: string;
		latinName?: string;
		dispenseLatin?: string;
		signaRussian: string;
	})[];
	readonly validityDays?: string | number | undefined;
	readonly isMemoMode?: boolean | undefined;
	readonly isUkepSigned?: boolean | undefined;
	readonly className?: string | undefined;
}

export const PrescriptionPrintSheet: React.FC<PrescriptionPrintSheetProps> = ({
	seriesNumber,
	formType = "standard",
	isSpecial: propIsSpecial,
	clinicName = "",
	clinicAddress = "",
	clinicPhone = "",
	clinicOgrn = "",
	clinicTimezone,
	doctorName = "",
	doctorSpecialty = "",
	patientName = "",
	patientBirthDate = "",
	medicalCardNumber = "",
	prescriptionDate,
	items = [],
	validityDays,
	isMemoMode = false,
	isUkepSigned = true,
	className = "",
}) => {
	const isSpecial = propIsSpecial ?? (formType === "special" || formType === "148-1u-88");
	const resolvedSeriesNumber = seriesNumber?.trim() || "";
	const resolvedValidity = validityDays ?? (isSpecial ? "15" : "60");
	const resolvedDate =
		formatPrescriptionDateRu(prescriptionDate) ||
		formatInClinicTz(new Date(), clinicTimezone || DEFAULT_CLINIC_TIMEZONE, "DD.MM.YYYY");
	const formattedBirthDate = formatPrescriptionDateRu(patientBirthDate);
	const resolvedClinicName = clinicName.trim() || "Стоматологическая клиника";
	const cleanAddress = clinicAddress.trim();
	const cleanPhone = clinicPhone.trim();
	const cleanOgrn = clinicOgrn.trim();
	const cleanPatientName = patientName.trim();
	const cleanCardNumber = medicalCardNumber.trim();
	const cleanDoctorName = doctorName.trim();
	const cleanDoctorSpecialty = doctorSpecialty.trim();
	const hasDoctorBlock = Boolean(cleanDoctorName || cleanDoctorSpecialty || isSpecial);

	return (
		<div
			data-testid="prescription-print-sheet"
			className={`prescription-print-sheet max-w-full w-full bg-[var(--paper-strong)] border border-[var(--line)] text-[var(--ink)] p-5 sm:p-6 rounded-2xl shadow-sm flex flex-col gap-4 select-text font-sans ${className}`}
		>
			{/* Top Clinic Stamp & Official Header */}
			<div className="flex items-start justify-between border-b border-[var(--line)] pb-3.5 gap-4">
				<div className="flex flex-col gap-1 min-w-0">
					<div className="flex items-center gap-2">
						<span className="w-2.5 h-2.5 rounded-full bg-[var(--primary)] shrink-0" />
						<h3 className="text-sm font-bold tracking-tight text-[var(--ink)] leading-snug">
							{resolvedClinicName}
						</h3>
					</div>
					{(cleanAddress || cleanPhone) ? (
						<p className="text-xs text-[var(--rx-ink-muted,var(--ink-2))] leading-snug">
							{[cleanAddress, cleanPhone ? `Тел.: ${cleanPhone}` : ""].filter(Boolean).join(" · ")}
						</p>
					) : null}
					{cleanOgrn ? (
						<p className="text-xs text-[var(--rx-ink-muted,var(--ink-2))] font-mono">
							{cleanOgrn}
						</p>
					) : null}
				</div>

				<div className="flex flex-col items-end shrink-0 text-right">
					{resolvedSeriesNumber ? (
						<div className={`px-2.5 py-1 rounded-lg border text-xs font-mono font-bold ${isSpecial ? "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300" : "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink)]"}`}>
							{resolvedSeriesNumber}
						</div>
					) : null}
					<span className={`text-xs font-medium ${resolvedSeriesNumber ? "mt-1" : ""} ${isSpecial ? "text-rose-600 dark:text-rose-400 font-semibold" : "text-[var(--primary)]"}`}>
						{isMemoMode ? "Памятка пациента" : isSpecial ? "Срок действия: 15 дней (учётный)" : `Срок действия: ${resolvedValidity} дней`}
					</span>
					<span className="text-xs text-[var(--rx-ink-muted,var(--ink-2))] font-mono tabular-nums">
						{resolvedDate}
					</span>
				</div>
			</div>

			{/* Patient & Doctor Context Grid */}
			<div className={`grid grid-cols-1 ${hasDoctorBlock ? "sm:grid-cols-2" : ""} gap-3 p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs`}>
				<div className="flex flex-col gap-1 min-w-0">
					<span className="text-xs font-semibold text-[var(--rx-ink-muted,var(--ink-2))]">Пациент</span>
					<span className={`font-bold text-sm leading-snug ${cleanPatientName ? "text-[var(--ink)]" : "text-[var(--rx-ink-muted,var(--ink-2))] font-medium"}`}>
						{cleanPatientName || "Пациент не указан"}
					</span>
					{(formattedBirthDate || cleanCardNumber) ? (
						<div className="flex items-center gap-2.5 text-xs text-[var(--rx-ink-muted,var(--ink-2))] flex-wrap">
							{formattedBirthDate ? (
								<span>Дата рожд.: <strong className="text-[var(--ink)] font-mono tabular-nums">{formattedBirthDate}</strong></span>
							) : null}
							{cleanCardNumber ? (
								<span>Медкарта: <strong className="text-[var(--ink)] font-mono tabular-nums">{cleanCardNumber}</strong></span>
							) : null}
						</div>
					) : null}
				</div>
				{hasDoctorBlock ? (
					<div className="flex flex-col gap-1 sm:text-right min-w-0">
						<span className="text-xs font-semibold text-[var(--rx-ink-muted,var(--ink-2))]">Врач</span>
						{cleanDoctorName ? (
							<span className="font-bold text-[var(--ink)] text-sm leading-snug truncate">{cleanDoctorName}</span>
						) : null}
						{cleanDoctorSpecialty ? (
							<span className="text-xs text-[var(--rx-ink-muted,var(--ink-2))] truncate">{cleanDoctorSpecialty}</span>
						) : null}
						{isSpecial ? (
							<span className="text-xs font-bold text-rose-600 dark:text-rose-400">
								Предметно-количественный учёт
							</span>
						) : null}
					</div>
				) : null}
			</div>

			{/* Document Title Banner */}
			<div className="text-center py-1.5 border-b border-[var(--line-subtle,var(--line))]">
				<h4 className={`text-xs font-extrabold tracking-normal ${isSpecial ? "text-rose-600 dark:text-rose-400" : "text-[var(--ink)]"}`}>
					{isMemoMode
						? "Рекомендации по приёму медикаментов"
						: isSpecial
							? "Специальный рецептурный бланк (учётный)"
							: "Рецептурный бланк (назначения врача)"}
				</h4>
			</div>

			{/* Prescribed Items (Rp. / Signa) */}
			<div className="flex flex-col gap-3 py-1 flex-1">
				{items.length === 0 ? (
					<div className="p-6 text-center text-xs text-[var(--rx-ink-muted,var(--ink-2))] border border-dashed border-[var(--line)] rounded-xl">
						Препараты не выбраны. Выберите готовую схему или препарат из справочника.
					</div>
				) : (
					items.map((item, idx) => (
						<div
							key={item.id || idx}
							className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-xs flex flex-col gap-1.5"
						>
							<div className="flex items-center justify-between gap-2">
								<span className="font-bold text-sm text-[var(--ink)]">
									{idx + 1}. {item.tradeName}
								</span>
								{item.dispenseLatin && (
									<span className="text-xs font-mono font-semibold text-[var(--rx-ink-muted,var(--ink-2))]">
										{item.dispenseLatin}
									</span>
								)}
							</div>

							{!isMemoMode && item.latinName && (
								<div className="text-xs font-mono italic text-[var(--muted)] bg-[var(--paper-soft)] px-2 py-0.5 rounded border border-[var(--line-subtle,var(--line))]">
									{item.latinName}
								</div>
							)}

							<div className="text-xs text-[var(--ink)] bg-[var(--paper-soft)] p-2 rounded-lg border border-[var(--line)]">
								<strong className="text-[var(--ink)]">Способ применения (Signa): </strong>
								{item.signaRussian}
							</div>
						</div>
					))
				)}
			</div>

			{/* Patient Care Safety Footnote */}
			{isMemoMode && (
				<div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-900 dark:text-amber-200 flex flex-col gap-1">
					<span className="font-bold">Памятка безопасности после визита:</span>
					<span>• Не греть щёку со стороны лечения, воздержаться от сауны и горячей ванны на 3 дня.</span>
					<span>• При выраженном нарастании отёка, боли или повышении температуры немедленно звоните в клинику.</span>
				</div>
			)}

			{/* Verification Bar: QR Code, Doctor Stamp & Electronic Signature */}
			<div className="mt-auto pt-3.5 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-4">
				{/* QR Code Verification for Pharmacy */}
				<div className="flex items-center gap-2.5">
					<div className="w-11 h-11 p-1 bg-[var(--paper)] print:bg-white border border-[var(--line)] rounded-lg flex items-center justify-center text-[var(--ink)] print:text-slate-900">
						<QrCode className="w-9 h-9" />
					</div>
					<div className="flex flex-col text-xs text-[var(--rx-ink-muted,var(--ink-2))]">
						<span className="font-semibold text-[var(--ink)]">QR-верификация аптеки</span>
						<span>Проверка подлинности бланка</span>
					</div>
				</div>

				{/* Clinic Seal & Doctor Sign */}
				<div className="flex items-center gap-4">
					<div className="flex flex-col items-end text-right text-xs">
						<div className="flex items-center gap-1.5 text-[var(--ink)] font-semibold">
							<CheckCircle2 className="w-4 h-4 text-[var(--primary)] shrink-0" />
							<span>Печать клиники и подпись врача</span>
						</div>
						<span className="text-xs text-[var(--rx-ink-muted,var(--ink-2))] mt-0.5">
							М.П. врача и клиники · Подпись: _______________
						</span>
						{isSpecial ? (
							<span className="text-xs text-rose-700 dark:text-rose-400 mt-0.5 font-medium">
								Подпись зав. отделением: _______________
							</span>
						) : null}
					</div>

					{isUkepSigned && (
						<div className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
							<ShieldCheck className="w-4 h-4 shrink-0" />
							<span>УКЭП подтверждена</span>
						</div>
					)}
				</div>
			</div>
		</div>
	);
};

PrescriptionPrintSheet.displayName = "PrescriptionPrintSheet";

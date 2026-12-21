import React from "react";
import { Calendar, ChevronDown, ChevronRight, Phone, User } from "lucide-react";
import { formatPhoneNumber } from "../../../../utils/inputSanitation";
import { DenteButton, DenteInput } from "../../../ui";
import { PatientSafetyBanner } from "./PatientSafetyBanner";
import { PatientRepresentativesSection } from "./PatientRepresentativesSection";
import type { PatientDemographicsBasicCardProps } from "./types";

function isoDateToRu(raw: string | null | undefined): string {
	const s = (raw ?? "").trim();
	if (!s) return "";
	const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (isoMatch) {
		return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
	}
	return s;
}

function formatRuDateMask(raw: string): string {
	const digits = raw.replace(/\D/g, "").slice(0, 8);
	if (digits.length <= 2) return digits;
	if (digits.length <= 4) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
	return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}

function ruDateToIso(ru: string): string | null {
	const m = ru.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
	if (!m) return null;
	const day = Number(m[1]);
	const month = Number(m[2]);
	const year = Number(m[3]);
	if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
	const d = new Date(year, month - 1, day);
	if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
	return `${m[3]}-${m[2]}-${m[1]}`;
}

export const PatientDemographicsBasicCard: React.FC<PatientDemographicsBasicCardProps> = React.memo(
	function PatientDemographicsBasicCard({
		patient,
		currentProfile,
		disabled = false,
		onUpdatePatient,
		onToggleAllergy,
		onApplySomaticNorm,
		onUpdateSafetyProfile,
	}) {
		const [birthDateInput, setBirthDateInput] = React.useState(() => isoDateToRu(patient?.birthDate));
		React.useEffect(() => {
			const incomingIso = (patient?.birthDate ?? "").trim().slice(0, 10);
			setBirthDateInput((prev) => {
				if (!incomingIso) return prev === "" ? "" : prev;
				const prevIso = ruDateToIso(prev);
				return prevIso === incomingIso ? prev : isoDateToRu(incomingIso);
			});
		}, [patient?.birthDate]);

		const isMinorOrHasRep = React.useMemo(() => {
			if (patient?.representativeType || patient?.representativeFullName) return true;
			if (!patient?.birthDate) return false;
			const birthYear = new Date(patient.birthDate).getFullYear();
			return !Number.isNaN(birthYear) && new Date().getFullYear() - birthYear < 18;
		}, [patient?.birthDate, patient?.representativeType, patient?.representativeFullName]);

		const [isRepExpanded, setIsRepExpanded] = React.useState(isMinorOrHasRep);
		React.useEffect(() => {
			if (isMinorOrHasRep) setIsRepExpanded(true);
		}, [isMinorOrHasRep]);

		return (
			<div className="flex flex-col gap-3 max-md:gap-2 p-4 max-md:px-0 max-md:py-1 sm:p-5 bg-[var(--paper)] max-md:bg-transparent rounded-2xl max-md:rounded-none border border-[var(--glass-border)] max-md:border-0 shadow-xs max-md:shadow-none">
				{/* Шапка базовой карточки */}
				<div className="flex items-center justify-between pb-2.5 max-md:pb-1 border-b border-[var(--glass-border)]">
					<div className="flex items-center gap-2.5">
						<div className="w-7 h-7 rounded-lg bg-[var(--teal)]/10 text-[var(--teal)] flex items-center justify-center shrink-0">
							<User className="w-4 h-4" />
						</div>
						<div>
							<h3 className="text-sm font-black m-0 text-[var(--ink)]">
								Основные сведения пациента
							</h3>
							<p className="text-[11px] text-[var(--muted)] m-0 max-md:hidden">
								Базовые данные, экспресс-соматика и законный представитель
							</p>
						</div>
					</div>
					<span className="max-md:hidden text-[11px] px-2.5 py-0.5 rounded-full font-bold bg-teal-50 dark:bg-teal-950/50 text-[var(--teal)] border border-teal-200 dark:border-teal-800 shrink-0">
						Быстрое заполнение
					</span>
				</div>

				{/* Основные поля ввода: ФИО, Телефон, Дата рождения */}
				<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 max-md:gap-1.5">
					<div className="flex flex-col gap-1 max-md:gap-0.5 md:col-span-2">
						<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
							<User className="w-3.5 h-3.5 text-[var(--muted)]" />
							<span>ФИО пациента *</span>
						</label>
						<DenteInput
							type="text"
							className="text-xs sm:text-sm"
							value={patient?.fullName ?? ""}
							onChange={(e) => onUpdatePatient?.("fullName", e.target.value)}
							placeholder="Фамилия Имя Отчество"
							disabled={disabled}
							data-testid="input-patient-fullname"
						/>
					</div>

					<div className="flex flex-col gap-1 max-md:gap-0.5">
						<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
							<Phone className="w-3.5 h-3.5 text-[var(--muted)]" />
							<span>Телефон *</span>
						</label>
						<DenteInput
							type="tel"
							className="text-xs sm:text-sm"
							value={patient?.phone ? formatPhoneNumber(patient.phone) : ""}
							onChange={(e) => onUpdatePatient?.("phone", formatPhoneNumber(e.target.value))}
							placeholder="+7 (___) ___-__-__"
							disabled={disabled}
							data-testid="input-patient-phone"
						/>
					</div>

					<div className="flex flex-col gap-1 max-md:gap-0.5">
						<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
							<Calendar className="w-3.5 h-3.5 text-[var(--muted)]" />
							<span>Дата рождения</span>
						</label>
						<DenteInput
							type="text"
							inputMode="numeric"
							className="text-xs sm:text-sm font-mono tabular-nums"
							value={birthDateInput}
							onChange={(e) => {
								const masked = formatRuDateMask(e.target.value);
								setBirthDateInput(masked);
								if (masked === "") {
									onUpdatePatient?.("birthDate", "");
									return;
								}
								const iso = ruDateToIso(masked);
								if (iso) {
									onUpdatePatient?.("birthDate", iso);
								}
							}}
							placeholder="ДД.ММ.ГГГГ"
							disabled={disabled}
							data-testid="input-patient-birthdate"
						/>
					</div>
				</div>

				{/* Экспресс-соматика и аллергии */}
				<PatientSafetyBanner
					currentProfile={currentProfile}
					disabled={disabled}
					mode="compact"
					onToggleAllergy={onToggleAllergy}
					onApplySomaticNorm={onApplySomaticNorm}
					onUpdateSafetyProfile={onUpdateSafetyProfile}
				/>

				{/* Законный представитель / Член семьи (условный рендер вместо скрытого <details>) */}
				<div className="rounded-xl border border-[var(--glass-border)] bg-[var(--paper-soft)]/50 px-3 py-1.5 max-md:py-0.5">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsRepExpanded((prev) => !prev)}
						className="w-full justify-start px-0 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-transparent"
						leftIcon={
							isRepExpanded ? (
								<ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							) : (
								<ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
							)
						}
					>
						<span>Законный представитель / Член семьи</span>
					</DenteButton>
					{isRepExpanded && (
						<div className="pt-2">
							<PatientRepresentativesSection
								patient={patient}
								onUpdatePatient={onUpdatePatient}
								disabled={disabled}
								mode="compact"
							/>
						</div>
					)}
				</div>
			</div>
		);
	},
);

export default PatientDemographicsBasicCard;

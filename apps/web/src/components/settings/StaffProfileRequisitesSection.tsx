/**
 * apps/web/src/components/settings/StaffProfileRequisitesSection.tsx
 *
 * Column 1 of StaffProfileCard: Personal details, HR requisites, SNILS/INN validation,
 * medical books, accreditation, clinical & management notes.
 *
 * Mandate 8b: Strictly <= 800 lines.
 * Mandate 8f: Fully tokenized theme variables (zero hardcoded slate/white).
 */

import React from "react";
import { User, FileText, CheckCircle2, X, AlertCircle, Lock } from "lucide-react";
import { DenteDateInput, DenteInput, DenteTextarea } from "../ui";
import { getSamplePhoneForCountry, useClinicLocale } from "../../i18n";
import type {
	validateStaffSnils,
	validateStaffInn,
	validateMedicalBook,
	validateMinzdravAccreditation,
} from "@dental/shared";

export interface StaffProfileRequisitesSectionProps {
	readonly fullName: string;
	readonly setFullName: (v: string) => void;
	readonly phone: string;
	readonly setPhone: (v: string) => void;
	readonly email: string;
	readonly setEmail: (v: string) => void;
	readonly snils: string;
	readonly setSnils: (v: string) => void;
	readonly inn: string;
	readonly setInn: (v: string) => void;
	readonly medicalBookNumber: string;
	readonly setMedicalBookNumber: (v: string) => void;
	readonly medicalBookCheckupDate: string;
	readonly setMedicalBookCheckupDate: (v: string) => void;
	readonly minzdravAccreditationDate: string;
	readonly setMinzdravAccreditationDate: (v: string) => void;
	readonly clinicalNotes: string;
	readonly setClinicalNotes: (v: string) => void;
	readonly managementNotes: string;
	readonly setManagementNotes: (v: string) => void;
	readonly canSeeManagementNotes: boolean;
	readonly snilsValidation: ReturnType<typeof validateStaffSnils> | null;
	readonly innValidation: ReturnType<typeof validateStaffInn> | null;
	readonly medicalBookValidation: ReturnType<typeof validateMedicalBook> | null;
	readonly accreditationValidation: ReturnType<typeof validateMinzdravAccreditation> | null;
	readonly activeTabMobile: "requisites" | "payroll" | "security";
	readonly clinicTimezone?: string | null | undefined;
}

export const StaffProfileRequisitesSection: React.FC<StaffProfileRequisitesSectionProps> = ({
	fullName,
	setFullName,
	phone,
	setPhone,
	email,
	setEmail,
	snils,
	setSnils,
	inn,
	setInn,
	medicalBookNumber,
	setMedicalBookNumber,
	medicalBookCheckupDate,
	setMedicalBookCheckupDate,
	minzdravAccreditationDate,
	setMinzdravAccreditationDate,
	clinicalNotes,
	setClinicalNotes,
	managementNotes,
	setManagementNotes,
	canSeeManagementNotes,
	snilsValidation,
	innValidation,
	medicalBookValidation,
	accreditationValidation,
	activeTabMobile,
	clinicTimezone,
}) => {
	const { countryCode } = useClinicLocale();
	return (
		<div
			className={`staff-profile-column ${
				activeTabMobile !== "requisites" ? "hidden md:flex" : ""
			}`}
		>
			<section className="staff-profile-card-section">
				<h4 className="staff-profile-section-title">
					<span className="staff-profile-section-title-left">
						<User className="w-4 h-4" />
						<span>Персональные данные</span>
					</span>
				</h4>

				<div className="staff-profile-form-group">
					<DenteInput
						id="staff-fullname"
						label="ФИО сотрудника *"
						type="text"
						value={fullName}
						onChange={(e) => setFullName(e.target.value)}
						placeholder="Иванов Иван Иванович"
						required
					/>
				</div>

				<div className="grid grid-cols-1 gap-3">
					<DenteInput
						id="staff-phone"
						label="Телефон"
						type="tel"
						value={phone}
						onChange={(e) => setPhone(e.target.value)}
						placeholder={getSamplePhoneForCountry(countryCode)}
					/>
					<DenteInput
						id="staff-email"
						label="Email для входа"
						type="email"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						placeholder="doctor@clinic.ru"
					/>
				</div>
			</section>

			<section className="staff-profile-card-section">
				<h4 className="staff-profile-section-title">
					<span className="staff-profile-section-title-left">
						<FileText className="w-4 h-4" />
						<span>Реквизиты и документы РФ</span>
					</span>
				</h4>

				{/* СНИЛС */}
				<div className="staff-profile-form-group">
					<label htmlFor="staff-snils">
						<span>СНИЛС (ЕГИСЗ / ФРМР)</span>
						{snilsValidation && (
							<span
								className={`text-[11px] font-medium inline-flex items-center ${
									snilsValidation.isValid
										? "text-emerald-600 dark:text-emerald-400"
										: "text-rose-600 dark:text-rose-400"
								}`}
							>
								{snilsValidation.isValid ? (
									<>
										<CheckCircle2 size={13} className="inline mr-1 shrink-0" />
										<span>Контрольное число совпадает</span>
									</>
								) : (
									<>
										<X size={13} className="inline mr-1 shrink-0" />
										<span>Ошибка</span>
									</>
								)}
							</span>
						)}
					</label>
					<DenteInput
						id="staff-snils"
						type="text"
						value={snils}
						onChange={(e) => setSnils(e.target.value)}
						placeholder="000-000-000 00"
						maxLength={14}
					/>
				</div>

				{/* ИНН */}
				<div className="staff-profile-form-group">
					<label htmlFor="staff-inn">
						<span>ИНН (ФНС)</span>
						{innValidation && (
							<span
								className={`text-[11px] font-medium inline-flex items-center ${
									innValidation.isValid
										? "text-emerald-600 dark:text-emerald-400"
										: "text-rose-600 dark:text-rose-400"
								}`}
							>
								{innValidation.isValid ? (
									<>
										<CheckCircle2 size={13} className="inline mr-1 shrink-0" />
										<span>Валиден (ФНС)</span>
									</>
								) : (
									<>
										<X size={13} className="inline mr-1 shrink-0" />
										<span>Неверный ИНН</span>
									</>
								)}
							</span>
						)}
					</label>
					<DenteInput
						id="staff-inn"
						type="text"
						value={inn}
						onChange={(e) => setInn(e.target.value)}
						placeholder="12-значный ИНН физлица"
						maxLength={12}
					/>
				</div>

				{/* Медкнижка */}
				<div className="grid grid-cols-1 gap-3">
					<DenteInput
						id="staff-medbook"
						label="Медкнижка"
						type="text"
						value={medicalBookNumber}
						onChange={(e) => setMedicalBookNumber(e.target.value)}
						placeholder="ЛМК-000000"
					/>
					<DenteDateInput
						id="staff-medbook-date"
						label="Медосмотр до"
						mode="date"
						value={medicalBookCheckupDate}
						onChange={setMedicalBookCheckupDate}
						clinicTimezone={clinicTimezone ?? undefined}
					/>
				</div>

				{medicalBookValidation && (
					<div
						data-testid="staff-medbook-validation-badge"
						className={`staff-compliance-status-box ${
							medicalBookValidation.status === "valid"
								? "valid"
								: medicalBookValidation.status === "expiring_soon"
									? "expiring"
									: "expired"
						}`}
					>
						{medicalBookValidation.status === "valid" ? (
							<CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
						) : (
							<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
						)}
						<span>{medicalBookValidation.message}</span>
					</div>
				)}

				{/* Периодическая аккредитация Минздрава */}
				<DenteDateInput
					id="staff-accreditation-date"
					label="Дата аккредитации Минздрава РФ"
					mode="date"
					value={minzdravAccreditationDate}
					onChange={setMinzdravAccreditationDate}
					clinicTimezone={clinicTimezone ?? undefined}
				/>

				{accreditationValidation && (
					<div
						data-testid="staff-accreditation-validation-badge"
						className={`staff-compliance-status-box ${
							accreditationValidation.status === "valid"
								? "valid"
								: accreditationValidation.status === "expiring_soon"
									? "expiring"
									: "expired"
						}`}
					>
						{accreditationValidation.status === "valid" ? (
							<CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
						) : (
							<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
						)}
						<span>{accreditationValidation.message}</span>
					</div>
				)}
			</section>

			{/* Заметки и разграничение доступа */}
			<section className="staff-profile-card-section">
				<h4 className="staff-profile-section-title">
					<span className="staff-profile-section-title-left">
						<FileText className="w-4 h-4" />
						<span>Клинические и внутренние заметки</span>
					</span>
				</h4>

				<DenteTextarea
					id="staff-clinical-notes"
					label="Общие клинические заметки (видны администраторам)"
					value={clinicalNotes}
					onChange={(e) => setClinicalNotes(e.target.value)}
					placeholder="График стажировок, особенности ассистирования..."
				/>

				{canSeeManagementNotes ? (
					<div className="staff-management-notes-box">
						<div className="staff-management-notes-header">
							<Lock className="w-3.5 h-3.5" />
							<span>Заметки руководства (Главврач / Директор)</span>
						</div>
						<DenteTextarea
							value={managementNotes}
							onChange={(e) => setManagementNotes(e.target.value)}
							placeholder="Конфиденциальные HR-заметки, испытательный срок, персональные условия..."
							className="text-xs"
						/>
					</div>
				) : (
					<div className="text-xs text-[var(--muted)] italic p-2.5 bg-[var(--paper-soft)] rounded-lg border border-[var(--line)] flex items-center gap-2">
						<Lock className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
						<span>Заметки руководства скрыты (доступны только руководству и директору).</span>
					</div>
				)}
			</section>
		</div>
	);
};

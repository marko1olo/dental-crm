import { ShieldCheck, UserPlus } from "lucide-react";
import type React from "react";
import { getSamplePhoneForCountry, useClinicLocale } from "../../../i18n";
import { DoctorSnilsValidationWidget } from "../DoctorSnilsValidationWidget";
import { CREATABLE_STAFF_ROLES, staffRoleTitle } from "../settingsInviteRoles";
import type { SettingsAccessHeaders } from "../staffMutationRequest";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";
import { useStaffAddForm } from "./useStaffAddForm";

interface StaffAddFormProps {
	accessHeaders?: SettingsAccessHeaders | undefined;
	loadDashboard?: (() => Promise<unknown>) | undefined;
}

export const StaffAddForm: React.FC<StaffAddFormProps> = ({ accessHeaders, loadDashboard }) => {
	const { countryCode } = useClinicLocale();
	const phonePlaceholder = getSamplePhoneForCountry(countryCode);
	const {
		loading,
		checkingDuplicates,
		duplicateWarning,
		checkDuplicates,
		name,
		setName,
		role,
		setRole,
		phone,
		setPhone,
		email,
		setEmail,
		snils,
		setSnils,
		handleSubmit,
	} = useStaffAddForm(accessHeaders, loadDashboard);

	return (
		<article className="settings-card min-w-0" data-testid="staff-add-form-card">
			<div className="settings-card-header mb-2.5">
				<h4 className="flex items-center gap-2 m-0 text-sm font-semibold text-[var(--ink)]">
					<UserPlus size={18} className="text-[var(--teal-text)] shrink-0" /> Добавить сотрудника
				</h4>
			</div>
			<form noValidate onSubmit={handleSubmit} className="settings-card-body space-y-2.5">
				<div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
					<DenteInput
						label="ФИО"
						type="text"
						placeholder="Петрова Анна Сергеевна"
						value={name}
						onChange={(e) => setName(e.target.value)}
						required
					/>
					<DenteSelect
						label="Должность"
						value={role}
						onChange={(val) => {
							const matched = CREATABLE_STAFF_ROLES.find((r) => r === val);
							if (matched) setRole(matched);
						}}
						options={CREATABLE_STAFF_ROLES.map((r) => ({
							value: r,
							label: staffRoleTitle(r),
						}))}
					/>
					<DenteInput
						label="Телефон"
						type="tel"
						inputMode="tel"
						placeholder={phonePlaceholder}
						value={phone}
						onChange={(e) => setPhone(e.target.value)}
					/>
					<DenteInput
						label="Email для входа"
						type="email"
						placeholder="doctor@clinic.com"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
					/>
				</div>
				{role === "doctor" && (
					<DoctorSnilsValidationWidget initialSnils={snils} onValidSnils={(val) => setSnils(val)} />
				)}
				{duplicateWarning && (
					<div
						className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2 text-xs text-[var(--ink)]"
						role="alert"
						data-testid="staff-duplicate-warning"
					>
						{duplicateWarning}
					</div>
				)}
				<div className="pt-1 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						className="w-full sm:w-auto max-md:min-h-[44px] max-md:h-11"
						onClick={() => {
							void checkDuplicates();
						}}
						disabled={checkingDuplicates || loading}
						data-testid="btn-staff-check-duplicates"
					>
						<span>{checkingDuplicates ? "Проверяем дубли" : "Найти дубликаты"}</span>
					</DenteButton>
					<DenteButton
						variant="primary"
						clinicalAutonomy={false}
						className="w-full sm:w-auto min-h-[44px] md:min-h-[36px]"
						type="submit"
						disabled={loading}
						leftIcon={<ShieldCheck size={16} className="text-current shrink-0" />}
					>
						<span>Создать сотрудника</span>
					</DenteButton>
				</div>
			</form>
		</article>
	);
};

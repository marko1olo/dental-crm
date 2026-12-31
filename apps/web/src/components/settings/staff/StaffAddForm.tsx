import type { StaffRole } from "@dental/shared";
import { ShieldCheck, UserPlus } from "lucide-react";
import type React from "react";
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
		<article className="settings-card" data-testid="staff-add-form-card">
			<div className="settings-card-header mb-3">
				<h4 className="flex items-center gap-2 m-0 text-sm font-semibold text-[var(--ink)]">
					<UserPlus size={18} className="text-[var(--teal-text)] shrink-0" /> Добавить сотрудника
				</h4>
			</div>
			<form noValidate onSubmit={handleSubmit} className="settings-card-body space-y-3">
				<DenteInput
					label="ФИО"
					type="text"
					placeholder="Иванов Иван Иванович"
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
					placeholder="+7 (999) 000-00-00"
					value={phone}
					onChange={(e) => setPhone(e.target.value)}
				/>
				<DenteInput
					label="Email (логин)"
					type="email"
					placeholder="doctor@clinic.com"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
				/>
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
				<div className="pt-2 flex flex-col gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						className="w-full"
						onClick={() => {
							void checkDuplicates();
						}}
						disabled={checkingDuplicates || loading}
						data-testid="btn-staff-check-duplicates"
					>
						<span>{checkingDuplicates ? "Проверяем дубли" : "Проверить на совпадения"}</span>
					</DenteButton>
					<DenteButton
						variant="primary"
						clinicalAutonomy={false}
						className="w-full min-h-[44px] md:min-h-[36px]"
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

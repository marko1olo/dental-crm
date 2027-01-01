import { User } from "lucide-react";
import type React from "react";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { staffRoleTitle } from "../settingsInviteRoles";
import type { StaffProfile } from "../settingsProfileLoad";

interface Props {
	profile: StaffProfile;
}

export const ProfilePersonalDataSection: React.FC<Props> = ({ profile }) => {
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const isAdminRole =
		profile.role === "owner" ||
		profile.role === "head_doctor" ||
		profile.role === "system_admin";
	const hintText =
		clinicMode === "solo_doctor"
			? "Данные привязаны к вашей учётной записи входа и документам."
			: isAdminRole
				? "ФИО и почту меняют в разделе «Команда и права»."
				: "Чтобы изменить ФИО или почту, обратитесь к владельцу клиники.";

	return (
		<section className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 sm:p-5 shadow-xs">
			<div className="flex items-center gap-2.5 pb-2.5 border-b border-[var(--line)] mb-1">
				<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
					<User size={16} aria-hidden="true" />
				</div>
				<h3 className="text-sm font-bold text-[var(--ink)] m-0">Личные данные</h3>
			</div>

			<dl className="m-0 divide-y divide-[var(--line-subtle)]">
				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 py-2.5 min-w-0">
					<dt className="text-xs font-medium text-[var(--ink-muted)] shrink-0">
						ФИО сотрудника
					</dt>
					<dd className="m-0 text-sm font-medium text-[var(--ink)] sm:text-right break-words min-w-0">
						{profile.fullName}
					</dd>
				</div>
				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 py-2.5 min-w-0">
					<dt className="text-xs font-medium text-[var(--ink-muted)] shrink-0">
						Электронная почта
					</dt>
					<dd className="m-0 text-sm font-medium text-[var(--ink)] sm:text-right break-all min-w-0">
						{profile.email || "Не указана"}
					</dd>
				</div>
				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-4 py-2.5 min-w-0">
					<dt className="text-xs font-medium text-[var(--ink-muted)] shrink-0">
						Роль в клинике
					</dt>
					<dd className="m-0 text-sm font-medium text-[var(--ink)] sm:text-right break-words min-w-0">
						{staffRoleTitle(profile.role)}
					</dd>
				</div>
			</dl>

			<p className="mt-2.5 text-xs text-[var(--muted)] m-0">
				{hintText}
			</p>
		</section>
	);
};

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
			? "Учётные данные профиля привязаны к вашей основной учётной записи входа и документам."
			: isAdminRole
				? "Изменить ФИО или почту сотрудников и владельца можно в разделе «Команда и права»."
				: "Для изменения ФИО или электронной почты обратитесь к владельцу клиники (раздел «Команда и права»).";

	return (
		<section className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 shadow-xs">
			<div className="flex items-center gap-3 pb-3 border-b border-[var(--line)] mb-4">
				<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center text-[var(--primary-text)]">
					<User size={18} aria-hidden="true" />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">Личные данные</h3>
					<p className="text-xs text-[var(--muted)] m-0">Основные сведения учетной записи сотрудника</p>
				</div>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
				<div className="md:col-span-2 flex flex-col gap-1.5 min-w-0">
					<span className="text-xs font-medium leading-4 text-[var(--ink-2)]">
						ФИО сотрудника
					</span>
					<div
						role="textbox"
						aria-readonly="true"
						aria-label="ФИО сотрудника"
						className="min-h-[36px] max-md:min-h-[44px] w-full rounded-lg max-md:rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-sm leading-5 text-[var(--ink-muted)] break-words flex items-center"
					>
						{profile.fullName}
					</div>
				</div>
				<div className="flex flex-col gap-1.5 min-w-0">
					<span className="text-xs font-medium leading-4 text-[var(--ink-2)]">
						Электронная почта
					</span>
					<div
						role="textbox"
						aria-readonly="true"
						aria-label="Электронная почта"
						className="min-h-[36px] max-md:min-h-[44px] w-full rounded-lg max-md:rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-sm leading-5 text-[var(--ink-muted)] break-all flex items-center"
					>
						{profile.email || "Не указана"}
					</div>
				</div>
				<div className="flex flex-col gap-1.5 min-w-0">
					<span className="text-xs font-medium leading-4 text-[var(--ink-2)]">
						Роль в клинике
					</span>
					<div
						role="textbox"
						aria-readonly="true"
						aria-label="Роль в клинике"
						className="min-h-[36px] max-md:min-h-[44px] w-full rounded-lg max-md:rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-sm leading-5 text-[var(--ink-muted)] break-words flex items-center"
					>
						{staffRoleTitle(profile.role)}
					</div>
				</div>
			</div>

			<p className="mt-3.5 text-xs text-[var(--muted)] m-0">
				{hintText}
			</p>
		</section>
	);
};

/**
 * @file apps/web/src/views/settingsView/settingsNavigationMenu.tsx
 * @description Top navigation bar with role switcher and overflow menu.
 */
import React from "react";
import { Building2, SlidersHorizontal, Stethoscope, UserCheck } from "lucide-react";
import { DenteSegmented } from "../../components/ui/DenteSegmented";
import type { SettingsRoleMode, SettingsStaffUser } from "./types.js";
import { SettingsMoreActionsDropdown } from "./SettingsMoreActionsDropdown.js";

export interface SettingsNavigationMenuProps {
	roleMode: SettingsRoleMode;
	setRoleMode: (mode: SettingsRoleMode) => void;
	selectSettingsTab: (tabId: string) => void;
	reopenOnboarding?: (() => void) | undefined;
	activeStaffUser?: SettingsStaffUser | null | undefined;
}

export const SettingsNavigationMenu: React.FC<SettingsNavigationMenuProps> = ({
	roleMode,
	setRoleMode,
	selectSettingsTab,
	reopenOnboarding,
	activeStaffUser,
}) => {
	return (
		<div
			className="settings-heading col-span-full flex items-center justify-between gap-3 min-h-[48px] max-h-[52px] pb-2.5 border-b border-[var(--line)] mb-3 flex-nowrap"
			style={{ gridColumn: "1 / -1" }}
		>
			<div className="flex items-center gap-2.5 min-w-0">
				<div className="w-8 h-8 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center shrink-0">
					<SlidersHorizontal
						size={18}
						className="w-5 h-5 text-[var(--primary)] shrink-0"
						aria-hidden="true"
					/>
				</div>
				<h2
					className="text-lg font-bold tracking-tight text-[var(--ink)] m-0 whitespace-nowrap"
					title="Раздел административных настроек: управление персоналом, прейскурантом услуг, интеграцией с государственными и фискальными сервисами"
				>
					Настройки клиники
				</h2>
			</div>

			<div className="flex items-center gap-2.5 shrink-0">
				<div className="hidden md:flex">
					<DenteSegmented
						ariaLabel="Режим настроек"
						size="sm"
						className="settings-segmented-strip h-9 min-h-[36px] max-h-[36px] p-0.5 rounded-xl"
						value={roleMode}
						onChange={(mode) => {
							setRoleMode(mode);
							if (mode === "doctor") selectSettingsTab("preferences");
							else if (mode === "admin") selectSettingsTab("staff");
							else if (mode === "owner") selectSettingsTab("clinic");
						}}
						options={[
							{
								value: "doctor",
								label: "Врач",
								icon: <Stethoscope size={14} className="shrink-0" />,
								testId: "btn-settings-role-doctor",
							},
							{
								value: "admin",
								label: "Администратор",
								icon: <UserCheck size={14} className="shrink-0" />,
								testId: "btn-settings-role-admin",
							},
							{
								value: "owner",
								label: "Владелец",
								icon: <Building2 size={14} className="shrink-0" />,
								testId: "btn-settings-role-owner",
							},
							{
								value: "all",
								label: "Все",
								icon: <SlidersHorizontal size={14} className="shrink-0" />,
								testId: "btn-settings-role-all",
							},
						]}
					/>
				</div>

				<SettingsMoreActionsDropdown
					reopenOnboarding={reopenOnboarding}
					activeStaffUser={activeStaffUser}
				/>
			</div>
		</div>
	);
};

export default SettingsNavigationMenu;

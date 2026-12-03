import type React from "react";
import { ADMIN_TABS, type AdminSubTab } from "./AdminSettingsTypes";
import { DenteButton } from "../../ui";

interface AdminSettingsSubNavProps {
	readonly activeSubTab: AdminSubTab;
	readonly onTabChange: (tabId: AdminSubTab) => void;
}

export const AdminSettingsSubNav: React.FC<AdminSettingsSubNavProps> = ({
	activeSubTab,
	onTabChange,
}) => {
	return (
		<div
			className="settings-subnav-strip overflow-x-auto pb-1 border-b border-[var(--line)]"
			role="tablist"
			aria-label="Разделы настроек администратора"
		>
			{ADMIN_TABS.map((tab) => {
				const Icon = tab.icon;
				const isSelected = activeSubTab === tab.id;
				return (
					<DenteButton
						key={tab.id}
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={isSelected}
						onClick={() => onTabChange(tab.id)}
						title={tab.description}
						className={`settings-subnav-btn h-auto min-h-0 ${isSelected ? "active" : ""}`}
						data-testid={`admin-tab-${tab.id}`}
						leftIcon={<Icon size={14} className="shrink-0" />}
					>
						<span className="whitespace-nowrap">{tab.label}</span>
					</DenteButton>
				);
			})}
		</div>
	);
};

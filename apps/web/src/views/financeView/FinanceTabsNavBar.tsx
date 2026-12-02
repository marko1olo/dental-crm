import React from "react";
import { DenteSegmented } from "../../components/ui";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../lib/demoMode";

export interface FinanceTabsNavBarProps {
	readonly activeTab: "cashbox" | "doctor_payroll" | "shift_journal";
	readonly onSelectTab: (tab: "cashbox" | "doctor_payroll" | "shift_journal") => void;
	readonly mobileActionsSlot?: React.ReactNode | undefined;
}

export function FinanceTabsNavBar({
	activeTab,
	onSelectTab,
	mobileActionsSlot,
}: FinanceTabsNavBarProps): React.JSX.Element {
	const { hasPayrollModule } = useWorkspaceProfile();
	const isCompactScreen = useIsMobile(640);
	const showPayrollTab = hasPayrollModule || isDemoShowcaseMode();

	const options = [
		{
			value: "cashbox" as const,
			label: isCompactScreen ? "Касса" : "Касса и платежи",
		},
		...(showPayrollTab
			? [
					{
						value: "doctor_payroll" as const,
						label: isCompactScreen ? "Зарплата" : "Зарплата врачей",
						testId: "tab-doctor-payroll",
					},
				]
			: []),
		{
			value: "shift_journal" as const,
			label: isCompactScreen ? "Смены" : "Журнал смен",
			testId: "tab-shift-journal",
		},
	];

	return (
		<div className="finance-tabs-nav-bar mb-1.5 sm:mb-3 max-w-full flex items-center justify-between gap-1.5 sm:pb-2.5 sm:border-b sm:border-[var(--line)]">
			<DenteSegmented
				options={options}
				value={activeTab}
				onChange={onSelectTab}
				size="sm"
				ariaLabel="Вкладки финансового раздела"
				className="flex-1 sm:flex-initial"
			/>
			{mobileActionsSlot && <div className="sm:hidden shrink-0">{mobileActionsSlot}</div>}
		</div>
	);
}

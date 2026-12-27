import React from "react";
import { canViewAllDoctorPayrolls, type StaffRole } from "@dental/shared";
import { DenteSegmented } from "../../components/ui";
import { useActiveBranchContext } from "../../features/network-hq/useNetworkHqApi";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useAppStore } from "../../store/appStore";

export type FinanceActiveTab = "cashbox" | "doctor_payroll" | "shift_journal" | "clearing";

export interface FinanceTabsNavBarProps {
	readonly activeTab: FinanceActiveTab;
	readonly onSelectTab: (tab: FinanceActiveTab) => void;
	readonly mobileActionsSlot?: React.ReactNode | undefined;
	readonly userRole?: StaffRole | string | undefined;
}

export function FinanceTabsNavBar({
	activeTab,
	onSelectTab,
	mobileActionsSlot,
	userRole,
}: FinanceTabsNavBarProps): React.JSX.Element {
	const { hasPayrollModule } = useWorkspaceProfile();
	const { isSoloDoctor, isMultiBranch } = useActiveBranchContext();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const effectiveRole = userRole ?? selectedWorkspaceRole;
	const isCompactScreen = useIsMobile(769);
	const showPayrollTab =
		!isSoloDoctor &&
		(hasPayrollModule || isDemoShowcaseMode()) &&
		canViewAllDoctorPayrolls(effectiveRole);
	const showClearingTab = !isSoloDoctor && isMultiBranch;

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
		...(showClearingTab
			? [
					{
						value: "clearing" as const,
						label: isCompactScreen ? "Расчёты" : "Взаимозачёт филиалов",
						testId: "tab-network-clearing",
					},
				]
			: []),
	];

	return (
		<div
			className="finance-tabs-nav-bar mb-0 sm:mb-1 max-w-full flex items-center justify-between gap-1.5 sm:pb-1 sm:border-b sm:border-[var(--line)]"
			data-tabs-count={options.length}
		>
			<DenteSegmented
				options={options}
				value={activeTab}
				onChange={onSelectTab}
				size="sm"
				fullWidth={true}
				ariaLabel="Вкладки финансового раздела"
				className="finance-tabs-segmented flex-1 min-w-0 sm:flex-initial max-md:p-0 max-md:gap-0 max-[769px]:[&_[role=tab]]:min-h-[44px] max-[769px]:[&_[role=tab]]:h-11"
			/>
			{mobileActionsSlot && <div className="min-[769px]:hidden shrink-0">{mobileActionsSlot}</div>}
		</div>
	);
}

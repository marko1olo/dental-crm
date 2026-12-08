/**
 * Patient Personal Portal - Navigation Bars
 * (LAYER 4: PRESENTATION SUBCOMPONENT)
 *
 * Provides desktop segmented navigation and mobile bottom navigation (390px PWA)
 * with badge counters for active plans, unpaid invoices, and pending consents.
 */

import React from "react";
import { Activity, Calendar, CreditCard, FileText, Layers, User } from "lucide-react";
import type { PatientCabinetTab } from "./types.js";
import { DenteButton } from "../../../ui/DenteButton";

export interface PatientCabinetNavTabsProps {
	readonly activeTab: PatientCabinetTab;
	readonly onSelectTab: (tab: PatientCabinetTab) => void;
	readonly activePlansCount?: number | undefined;
	readonly unpaidInvoicesCount?: number | undefined;
	readonly pendingConsentsCount?: number | undefined;
}

export const PatientCabinetNavTabs: React.FC<PatientCabinetNavTabsProps> = ({
	activeTab,
	onSelectTab,
	activePlansCount = 0,
	unpaidInvoicesCount = 0,
	pendingConsentsCount = 0,
}) => {
	const desktopNavItems = [
		{ tab: "overview" as const, label: "Обзор", icon: Activity },
		{ tab: "appointments" as const, label: "Записи", icon: Calendar },
		{
			tab: "plans" as const,
			label: "План лечения",
			icon: Layers,
			isMatch: (t: string) => t === "plans" || t === "passport" || t === "treatment_plan" || t === "treatmentPlans",
			count: activePlansCount,
		},
		{
			tab: "invoices" as const,
			label: "Счета и оплата",
			icon: CreditCard,
			count: unpaidInvoicesCount,
		},
		{
			tab: "documents" as const,
			label: "Документы",
			icon: FileText,
			isMatch: (t: string) => t === "documents" || t === "care",
			count: pendingConsentsCount,
		},
		{ tab: "family" as const, label: "Семья", icon: User },
	];

	return (
		<nav className="pc-nav-bar" aria-label="Разделы личного кабинета">
			<div className="pc-nav-segmented">
				{desktopNavItems.map((item) => {
					const Icon = item.icon;
					const active = item.isMatch ? item.isMatch(activeTab) : activeTab === item.tab;
					return (
						<DenteButton
							key={item.tab}
							variant="ghost"
							size="sm"
							data-testid={`tab-${item.tab}`}
							leftIcon={<Icon className="w-4 h-4 shrink-0" />}
							className={`pc-tab-btn gap-2 ${active ? "active" : ""}`}
							onClick={() => onSelectTab(item.tab)}
						>
							<span>{item.label}</span>
							{typeof item.count === "number" && item.count > 0 && (
								<span className="pc-tab-counter">
									{item.count}
								</span>
							)}
						</DenteButton>
					);
				})}
			</div>
		</nav>
	);
};

export { PatientCabinetMobileNav, type PatientCabinetMobileNavProps } from "./PatientCabinetMobileNav";
export default PatientCabinetNavTabs;

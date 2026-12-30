/**
 * Patient Personal Portal - Mobile Bottom Navigation
 * (LAYER 4: PRESENTATION SUBCOMPONENT <= 120 lines)
 */

import React from "react";
import { Activity, Calendar, CreditCard, FileText, Layers, User } from "lucide-react";
import type { PatientCabinetTab } from "./types.js";
import { DenteButton } from "../../../ui/DenteButton";

export interface PatientCabinetMobileNavProps {
	readonly activeTab: PatientCabinetTab;
	readonly onSelectTab: (tab: PatientCabinetTab) => void;
}

export const PatientCabinetMobileNav: React.FC<PatientCabinetMobileNavProps> = ({
	activeTab,
	onSelectTab,
}) => {
	const mobileNavItems = [
		{ tab: "overview" as const, label: "Обзор", icon: Activity },
		{ tab: "appointments" as const, label: "Записи", icon: Calendar },
		{
			tab: "plans" as const,
			label: "План",
			icon: Layers,
			isMatch: (t: string) => t === "plans" || t === "passport" || t === "treatment_plan" || t === "treatmentPlans",
		},
		{ tab: "invoices" as const, label: "Счета", icon: CreditCard },
		{
			tab: "documents" as const,
			label: "Документы",
			icon: FileText,
			isMatch: (t: string) => t === "documents" || t === "care",
		},
		{ tab: "family" as const, label: "Семья", icon: User },
	];

	return (
		<nav className="pc-mobile-tab-bar" aria-label="Мобильная навигация">
			{mobileNavItems.map((item) => {
				const Icon = item.icon;
				const active = item.isMatch ? item.isMatch(activeTab) : activeTab === item.tab;
				return (
					<DenteButton
						key={item.tab}
						variant="ghost"
						size="sm"
						data-testid={`mobile-tab-${item.tab}`}
						className={`pc-mobile-tab-btn !h-auto !min-h-[44px] flex-col !gap-0.5 !px-0.5 !py-1.5 ${active ? "active !text-[var(--primary-text)] font-semibold" : ""}`}
						onClick={() => onSelectTab(item.tab)}
					>
						<Icon className="w-4 h-4 shrink-0" />
						<span>{item.label}</span>
					</DenteButton>
				);
			})}
		</nav>
	);
};

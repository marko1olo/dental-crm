/**
 * DENTE CRM — Mobile Patient Tabs Bar
 * (Apple HIG & Anti-Desktop-Squeeze Mandate, Segmented Bar >= 44x44px Touch Targets)
 *
 * Layer 4: Segmented Bar Navigation for Sovereign Mobile Patient Profile Tabs.
 */

import {
	Activity,
	Calendar,
	Camera,
	CreditCard,
	FileText,
	Printer,
	ShieldAlert,
} from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { MobilePatientTab } from "./types";

export interface MobilePatientTabsBarProps {
	activeTab: MobilePatientTab;
	onTabChange: (tab: MobilePatientTab) => void;
	visitsCount: number;
	scansCount: number;
	plansCount?: number | undefined;
}

export const MobilePatientTabsBar: React.FC<MobilePatientTabsBarProps> = ({
	activeTab,
	onTabChange,
	visitsCount,
	scansCount,
	plansCount,
}) => {
	return (
		<nav
			className="mobile-profile-chips-scroller"
			role="tablist"
			aria-label="Вкладки профиля пациента"
			data-testid="mobile-profile-tabs-nav"
		>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				role="tab"
				aria-selected={activeTab === "card"}
				className={`mobile-tab-chip px-2.5 text-xs gap-1 ${activeTab === "card" ? "active" : ""}`}
				onClick={() => onTabChange("card")}
				leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-card"
			>
				<span>Медкарта</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				role="tab"
				aria-selected={activeTab === "visits"}
				className={`mobile-tab-chip px-2.5 text-xs gap-1 ${activeTab === "visits" ? "active" : ""}`}
				onClick={() => onTabChange("visits")}
				leftIcon={<Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-visits"
			>
				<span>Визиты ({visitsCount})</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				role="tab"
				aria-selected={activeTab === "finance"}
				className={`mobile-tab-chip px-2.5 text-xs gap-1 ${activeTab === "finance" ? "active" : ""}`}
				onClick={() => onTabChange("finance")}
				leftIcon={<CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-finance"
			>
				<span>Финансы</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				role="tab"
				aria-selected={activeTab === "documents"}
				className={`mobile-tab-chip px-2.5 text-xs gap-1 ${activeTab === "documents" ? "active" : ""}`}
				onClick={() => onTabChange("documents")}
				leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-documents"
			>
				<span>Документы</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				role="tab"
				aria-selected={activeTab === "scans"}
				className={`mobile-tab-chip px-2.5 text-xs gap-1 ${activeTab === "scans" ? "active" : ""}`}
				onClick={() => onTabChange("scans")}
				leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-scans"
			>
				<span>Снимки ({scansCount})</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				role="tab"
				aria-selected={activeTab === "reclamations"}
				className={`mobile-tab-chip px-2.5 text-xs gap-1 ${activeTab === "reclamations" ? "active" : ""}`}
				onClick={() => onTabChange("reclamations")}
				leftIcon={<ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-reclamations"
			>
				<span>Рекламации</span>
			</DenteButton>

			{typeof plansCount === "number" && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					role="tab"
					aria-selected={activeTab === "plans"}
					className={`mobile-tab-chip px-2.5 text-xs gap-1 ${activeTab === "plans" ? "active" : ""}`}
					onClick={() => onTabChange("plans")}
					leftIcon={<Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					data-testid="mobile-tab-plans"
				>
					<span>Планы ({plansCount})</span>
				</DenteButton>
			)}
		</nav>
	);
};

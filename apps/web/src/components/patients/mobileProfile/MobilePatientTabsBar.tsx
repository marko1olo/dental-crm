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

function formatTabCountLabel(label: string, count: number): string {
	return count > 0 ? `${label} (${count})` : label;
}

function getMobileTabClassName(isActive: boolean): string {
	return isActive
		? "mobile-tab-chip px-2.5 text-xs gap-1 font-bold shadow-xs"
		: "mobile-tab-chip px-2.5 text-xs gap-1 font-medium";
}

function getMobileTabStyle(isActive: boolean): React.CSSProperties {
	return isActive
		? {
				backgroundColor: "color-mix(in srgb, var(--primary) 16%, var(--paper))",
				borderColor: "var(--primary)",
				color: "var(--primary-text)",
			}
		: {
				backgroundColor: "var(--paper)",
				borderColor: "var(--line)",
				color: "var(--ink-muted)",
			};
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
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={activeTab === "card"}
				className={getMobileTabClassName(activeTab === "card")}
				style={getMobileTabStyle(activeTab === "card")}
				onClick={() => onTabChange("card")}
				leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-card"
			>
				<span>Медкарта</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={activeTab === "visits"}
				className={getMobileTabClassName(activeTab === "visits")}
				style={getMobileTabStyle(activeTab === "visits")}
				onClick={() => onTabChange("visits")}
				leftIcon={<Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-visits"
			>
				<span>{formatTabCountLabel("Визиты", visitsCount)}</span>
			</DenteButton>

			{typeof plansCount === "number" && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={activeTab === "plans"}
					className={getMobileTabClassName(activeTab === "plans")}
					style={getMobileTabStyle(activeTab === "plans")}
					onClick={() => onTabChange("plans")}
					leftIcon={<Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					data-testid="mobile-tab-plans"
				>
					<span>{formatTabCountLabel("Планы", plansCount)}</span>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={activeTab === "finance"}
				className={getMobileTabClassName(activeTab === "finance")}
				style={getMobileTabStyle(activeTab === "finance")}
				onClick={() => onTabChange("finance")}
				leftIcon={<CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-finance"
			>
				<span>Финансы</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={activeTab === "documents"}
				className={getMobileTabClassName(activeTab === "documents")}
				style={getMobileTabStyle(activeTab === "documents")}
				onClick={() => onTabChange("documents")}
				leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-documents"
			>
				<span>Документы</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={activeTab === "scans"}
				className={getMobileTabClassName(activeTab === "scans")}
				style={getMobileTabStyle(activeTab === "scans")}
				onClick={() => onTabChange("scans")}
				leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-scans"
			>
				<span>{formatTabCountLabel("Снимки", scansCount)}</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="tab"
				aria-selected={activeTab === "reclamations"}
				className={getMobileTabClassName(activeTab === "reclamations")}
				style={getMobileTabStyle(activeTab === "reclamations")}
				onClick={() => onTabChange("reclamations")}
				leftIcon={<ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				data-testid="mobile-tab-reclamations"
			>
				<span>Рекламации</span>
			</DenteButton>
		</nav>
	);
};

/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyWalletNavTabs.tsx
 * Segmented Navigation Tabs for Family Wallet.
 * Mandate 8b: strictly <= 120 lines.
 */

import {
	FileText,
	RefreshCw,
	Wallet,
} from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { DenteButton } from "../../../ui";
import type { FamilyWalletTab } from "./types";

export interface FamilyWalletNavTabsProps {
	readonly activeTab: FamilyWalletTab;
	readonly setActiveTab: (tab: FamilyWalletTab) => void;
	readonly inline?: boolean | undefined;
}

const TAB_BTN_BASE =
	"min-h-[44px] md:min-h-[34px] h-11 md:h-9 px-3 text-xs font-semibold rounded-lg gap-1.5 shrink-0 whitespace-nowrap";
const TAB_ACTIVE =
	"bg-[var(--paper)] text-[var(--ink)] border border-[var(--primary)]/40 shadow-xs";
const TAB_INACTIVE =
	"border border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70";

export const FamilyWalletNavTabs: React.FC<FamilyWalletNavTabsProps> =
	React.memo(function FamilyWalletNavTabs({ activeTab, setActiveTab, inline = false }) {
		const clinicLocale = useClinicLocale();
		const isRubClinic = clinicLocale.currencyCode === "RUB";
		const isInfoActive = activeTab === "info" || activeTab === "overview";

		return (
			<div className="flex items-center gap-2 shrink-0 px-3 pt-2 sm:px-4">
				{/* View tabs (read-only navigation) */}
				<div
					role="tablist"
					aria-label="Разделы семейного депозита"
					className="inline-flex items-center p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] gap-1 shrink-0"
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={isInfoActive}
						data-testid="tab-family-wallet-overview"
						onClick={() => setActiveTab("info")}
						className={`${TAB_BTN_BASE} ${isInfoActive ? TAB_ACTIVE : TAB_INACTIVE}`}
						leftIcon={<Wallet className="w-3.5 h-3.5 shrink-0" />}
					>
						<span className="hidden sm:inline">Состав семьи</span>
						<span className="sm:hidden inline">Семья</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={activeTab === "history"}
						data-testid="tab-family-wallet-history"
						onClick={() => setActiveTab("history")}
						className={`${TAB_BTN_BASE} ${activeTab === "history" ? TAB_ACTIVE : TAB_INACTIVE}`}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>История</span>
					</DenteButton>
					{!inline && isRubClinic && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={activeTab === "tax"}
							data-testid="tab-family-wallet-tax"
							onClick={() => setActiveTab("tax")}
							className={`${TAB_BTN_BASE} ${activeTab === "tax" ? TAB_ACTIVE : TAB_INACTIVE}`}
							leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
						>
							<span className="hidden sm:inline">Справки (13%)</span>
							<span className="sm:hidden inline">Справки</span>
						</DenteButton>
					)}
				</div>
			</div>
		);
	});

/**
 * DENTE Dental CRM — Leads Mobile Top Header & Search Bar
 * Mandate 8b (<= 120 lines)
 */

import { Search, X } from "lucide-react";
import React from "react";
import { LeadsMobileMenuDropdown } from "./LeadsMobileMenuDropdown";
import { DenteButton } from "../../ui/DenteButton";

interface LeadsMobileTopBarProps {
	isSearchOpen: boolean;
	setIsSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
	searchQuery: string;
	setSearchQuery: (q: string) => void;
	onOpenAnalytics?: (() => void) | undefined;
	onOpenLeakDetector?: (() => void) | undefined;
}

export const LeadsMobileTopBar: React.FC<LeadsMobileTopBarProps> = ({
	isSearchOpen,
	setIsSearchOpen,
	searchQuery,
	setSearchQuery,
	onOpenAnalytics,
	onOpenLeakDetector,
}) => {
	return (
		<>
			<div className="leads-mobile-header">
				<div className="leads-mobile-header-left">
					<h2
						className="leads-mobile-title"
						title="Воронка обращений и звонков"
					>
						Обращения
					</h2>
					<div
						className="leads-mobile-telemetry"
						title="Сквозная телеметрия обращений и телефонии активна"
					>
						<span className="leads-mobile-telemetry-dot" />
						<span>CRM Live</span>
					</div>
				</div>

				<div className="leads-mobile-header-actions">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setIsSearchOpen((prev) => !prev)}
						className="leads-mobile-icon-btn !px-0"
						aria-label={isSearchOpen ? "Скрыть поиск" : "Открыть поиск"}
						data-testid="mobile-leads-search-toggle"
					>
						<Search className="w-4 h-4" />
					</DenteButton>

					<LeadsMobileMenuDropdown
						onOpenAnalytics={onOpenAnalytics}
						onOpenLeakDetector={onOpenLeakDetector}
					/>
				</div>
			</div>

			{isSearchOpen && (
				<div className="leads-mobile-search-bar">
					<div className="dente-search-wrap leads-mobile-search-input-wrap">
						<Search size={16} className="dente-search-icon" />
						<input
							type="text"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder="Поиск по имени, телефону или жалобе..."
							className="dente-search-input leads-mobile-search-input"
							data-testid="mobile-leads-search-input"
						/>
						{searchQuery && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => setSearchQuery("")}
								className="dente-search-clear !w-7 !h-7 !min-h-0 !px-0"
								aria-label="Очистить поиск"
							>
								<X className="w-3.5 h-3.5" />
							</DenteButton>
						)}
					</div>
				</div>
			)}
		</>
	);
};

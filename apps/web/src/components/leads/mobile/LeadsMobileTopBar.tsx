/**
 * DENTE Dental CRM — Leads Mobile Top Header & Search Bar
 * Mandate 8b (<= 120 lines)
 */

import { Search, X } from "lucide-react";
import React from "react";
import { LeadsMobileMenuDropdown } from "./LeadsMobileMenuDropdown";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";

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
				</div>

				<div className="leads-mobile-header-actions">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setIsSearchOpen((prev) => !prev)}
						className="leads-mobile-icon-btn !px-0"
						aria-label={isSearchOpen ? "Скрыть поиск" : "Открыть поиск"}
						data-testid="mobile-leads-search-toggle"
						leftIcon={<Search className="w-4 h-4 shrink-0 text-current" />}
					/>

					<LeadsMobileMenuDropdown
						onOpenAnalytics={onOpenAnalytics}
						onOpenLeakDetector={onOpenLeakDetector}
					/>
				</div>
			</div>

			{isSearchOpen && (
				<div className="leads-mobile-search-bar">
					<DenteInput
						type="text"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						placeholder="Поиск по имени, телефону или жалобе..."
						containerClassName="w-full"
						leftIcon={<Search className="w-4 h-4 shrink-0" />}
						rightSlot={
							searchQuery ? (
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => setSearchQuery("")}
									className="w-7 h-7 min-h-0 px-0"
									aria-label="Очистить поиск"
									leftIcon={<X className="w-3.5 h-3.5 shrink-0 text-current" />}
								/>
							) : undefined
						}
						data-testid="mobile-leads-search-input"
					/>
				</div>
			)}
		</>
	);
};

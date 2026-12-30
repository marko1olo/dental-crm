/**
 * DENTE Dental CRM — Leads Mobile Header More Menu Dropdown
 * Mandate 8b (<= 120 lines)
 */

import { BarChart3, MoreVertical, RotateCcw } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { DenteButton } from "../../ui/DenteButton";

interface LeadsMobileMenuDropdownProps {
	onOpenAnalytics?: (() => void) | undefined;
	onOpenLeakDetector?: (() => void) | undefined;
}

export const LeadsMobileMenuDropdown: React.FC<LeadsMobileMenuDropdownProps> = ({
	onOpenAnalytics,
	onOpenLeakDetector,
}) => {
	const [isOpen, setIsOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handleClickOutside = (e: MouseEvent) => {
			if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
				setIsOpen(false);
			}
		};
		if (isOpen) document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [isOpen]);

	if (!onOpenAnalytics && !onOpenLeakDetector) return null;

	return (
		<div className="relative inline-flex" ref={menuRef}>
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => setIsOpen((prev) => !prev)}
				className="leads-mobile-icon-btn !px-0"
				aria-label="Дополнительные функции воронки"
				data-testid="mobile-leads-more-btn"
				title="Дополнительные функции"
				leftIcon={<MoreVertical className="w-4 h-4 shrink-0 text-current" />}
			/>

			{isOpen && (
				<div className="leads-mobile-menu-dropdown" role="menu">
					{onOpenAnalytics && (
						<DenteButton
							variant="ghost"
							size="md"
							fullWidth
							className="leads-mobile-menu-item !justify-start"
							leftIcon={<BarChart3 className="w-4 h-4 text-[var(--primary-text)]" />}
							onClick={() => {
								setIsOpen(false);
								onOpenAnalytics();
							}}
							data-testid="mobile-open-analytics-btn"
						>
							Аналитика воронки
						</DenteButton>
					)}
					{onOpenLeakDetector && (
						<DenteButton
							variant="ghost"
							size="md"
							fullWidth
							className="leads-mobile-menu-item !justify-start"
							leftIcon={<RotateCcw className="w-4 h-4 text-[var(--primary-text)]" />}
							onClick={() => {
								setIsOpen(false);
								onOpenLeakDetector();
							}}
							data-testid="mobile-open-leak-detector-btn"
						>
							Детектор оттока (&gt;210 дней)
						</DenteButton>
					)}
				</div>
			)}
		</div>
	);
};

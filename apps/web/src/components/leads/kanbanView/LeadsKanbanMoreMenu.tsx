/**
 * DENTE Dental CRM — Leads Kanban Secondary More Menu (...)
 * Analytics, Churn & CRM Leak Detector
 * Mandate 8b (<= 120 lines)
 */

import { BarChart3, MoreHorizontal, RotateCcw } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { DenteButton } from "../../ui/DenteButton";

interface LeadsKanbanMoreMenuProps {
	onOpenAnalytics: () => void;
	onOpenLeakDetector: () => void;
}

export const LeadsKanbanMoreMenu: React.FC<LeadsKanbanMoreMenuProps> = ({
	onOpenAnalytics,
	onOpenLeakDetector,
}) => {
	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handleClickOutside = (e: MouseEvent) => {
			if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
				setIsMenuOpen(false);
			}
		};
		if (isMenuOpen) document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [isMenuOpen]);

	return (
		<div
			className="leads-more-menu-container relative inline-flex"
			ref={menuRef}
		>
			<DenteButton
				variant="secondary"
				size="md"
				className="leads-more-menu-btn h-9 w-9 min-h-[36px] min-w-[36px] !px-0 rounded-xl hover:!border-[var(--primary)] hover:!text-[var(--primary-text)]"
				onClick={() => setIsMenuOpen((prev) => !prev)}
				aria-label="Дополнительные функции воронки"
				data-testid="btn-leads-more-menu"
				title="Дополнительные функции воронки"
				leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0 text-current" />}
			/>

			{isMenuOpen && (
				<div
					className="leads-more-menu-dropdown absolute right-0 top-[calc(100%+4px)] z-50 min-w-[210px] bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl shadow-lg p-1.5 flex flex-col gap-1"
					role="menu"
				>
					<DenteButton
						variant="ghost"
						size="sm"
						fullWidth
						className="leads-more-menu-item !justify-start text-xs font-medium"
						onClick={() => {
							setIsMenuOpen(false);
							onOpenAnalytics();
						}}
						leftIcon={<BarChart3 className="w-4 h-4 text-[var(--primary-text)]" />}
						role="menuitem"
						data-testid="btn-open-analytics"
					>
						Аналитика воронки
					</DenteButton>

					<DenteButton
						variant="ghost"
						size="sm"
						fullWidth
						className="leads-more-menu-item !justify-start text-xs font-medium"
						onClick={() => {
							setIsMenuOpen(false);
							onOpenLeakDetector();
						}}
						leftIcon={<RotateCcw className="w-4 h-4 text-[var(--primary-text)]" />}
						role="menuitem"
						data-testid="btn-open-leak-detector"
					>
						Детектор оттока (&gt;210 дней)
					</DenteButton>
				</div>
			)}
		</div>
	);
};

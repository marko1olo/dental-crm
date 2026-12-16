/**
 * DENTE Dental CRM — Leads Kanban Secondary More Menu (...)
 * Analytics, Churn & CRM Leak Detector
 * Mandate 8b (<= 120 lines)
 */

import { BarChart3, MoreHorizontal, RotateCcw } from "lucide-react";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
	const buttonRef = useRef<HTMLButtonElement>(null);
	const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 0, right: 8 });

	useLayoutEffect(() => {
		if (!isMenuOpen) return;
		const rect = buttonRef.current?.getBoundingClientRect();
		if (rect) {
			setMenuPos({
				top: Math.round(rect.bottom + 4),
				right: Math.max(8, Math.round(window.innerWidth - rect.right)),
			});
		}
	}, [isMenuOpen]);

	useEffect(() => {
		const handleClickOutside = (e: MouseEvent) => {
			if (e.target instanceof Element && e.target.closest(".leads-more-menu-dropdown")) return;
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
				ref={buttonRef}
				variant="secondary"
				size="md"
				className="leads-more-menu-btn h-9 w-9 min-h-[36px] min-w-[36px] !px-0 rounded-xl hover:!border-[var(--primary)] hover:!text-[var(--primary)]"
				onClick={() => setIsMenuOpen((prev) => !prev)}
				aria-label="Дополнительные функции воронки"
				data-testid="btn-leads-more-menu"
				title="Дополнительные функции воронки"
			>
				<MoreHorizontal className="w-4 h-4" />
			</DenteButton>

			{isMenuOpen && typeof document !== "undefined" && document.body &&
				createPortal(
				<div
					className="leads-more-menu-dropdown fixed top-auto min-w-[210px] bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl shadow-lg p-1.5 flex flex-col gap-1 z-[140]"
					style={{ top: `${menuPos.top}px`, right: `${menuPos.right}px` }}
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
						leftIcon={<BarChart3 className="w-4 h-4 text-[var(--primary)]" />}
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
						leftIcon={<RotateCcw className="w-4 h-4 text-[var(--primary)]" />}
						role="menuitem"
						data-testid="btn-open-leak-detector"
					>
						Детектор оттока (&gt;210 дней)
					</DenteButton>
				</div>,
				document.body,
			)}
		</div>
	);
};

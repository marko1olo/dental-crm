import React, { useState, useRef, useEffect } from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { DenteButton } from "../../ui";
import { DoctorShiftActionsDropdown } from "./DoctorShiftActionsDropdown";

export interface DoctorShiftActionsMenuProps {
	readonly onPrintPreliminaryReport?: (() => void) | undefined;
	readonly onCallAssistant?: (() => void) | undefined;
	readonly onOpenT13Timesheet?: (() => void) | undefined;
	readonly className?: string | undefined;
}

export const DoctorShiftActionsMenu: React.FC<DoctorShiftActionsMenuProps> = React.memo(({
	onPrintPreliminaryReport,
	onCallAssistant,
	onOpenT13Timesheet,
	className = "",
}) => {
	const [isOpen, setIsOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!isOpen) return;
		const handleClickOutside = (e: MouseEvent) => {
			if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
				setIsOpen(false);
			}
		};
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsOpen(false);
		};
		document.addEventListener("mousedown", handleClickOutside);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isOpen]);

	return (
		<div ref={menuRef} className={`doctor-shift-actions-menu relative ${className}`.trim()} style={{ position: "relative", display: "inline-block" }}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				aria-haspopup="menu"
				aria-expanded={isOpen}
				onClick={() => setIsOpen((prev) => !prev)}
				title="Дополнительные действия смены"
				data-testid="shift-actions-menu-trigger"
				leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" />}
				rightIcon={<ChevronDown
					className="w-3.5 h-3.5 shrink-0 transition-transform"
					style={{ transform: isOpen ? "rotate(180deg)" : "rotate(0deg)" }}
				/>}
			>
				<span>Ещё</span>
			</DenteButton>

			{isOpen && (
				<DoctorShiftActionsDropdown
					onPrintPreliminaryReport={onPrintPreliminaryReport}
					onCallAssistant={onCallAssistant}
					onOpenT13Timesheet={onOpenT13Timesheet}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</div>
	);
});

DoctorShiftActionsMenu.displayName = "DoctorShiftActionsMenu";

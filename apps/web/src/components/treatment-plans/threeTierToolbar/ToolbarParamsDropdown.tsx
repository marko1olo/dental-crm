import React, { useState, useRef, useEffect } from "react";
import { ChevronDown, Settings } from "lucide-react";
import { ToolbarParamsMenuItems } from "./ToolbarParamsMenuItems";
import { DenteButton } from "../../ui/DenteButton";

export interface ToolbarParamsDropdownProps {
	readonly showNdflBreakdown: boolean;
	readonly onToggleNdflBreakdown: () => void;
	readonly onOpenComparatorStudio?: (() => void) | undefined;
	readonly onOpenStagePaymentStudio?: (() => void) | undefined;
	readonly onOpenPriceValidatorStudio?: (() => void) | undefined;
	readonly initialParamsOpen?: boolean;
}

export const ToolbarParamsDropdown: React.FC<ToolbarParamsDropdownProps> = ({
	showNdflBreakdown,
	onToggleNdflBreakdown,
	onOpenComparatorStudio,
	onOpenStagePaymentStudio,
	onOpenPriceValidatorStudio,
	initialParamsOpen = false,
}) => {
	const [isParamsOpen, setIsParamsOpen] = useState(initialParamsOpen);
	const dropdownRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handleClickOutside = (e: MouseEvent) => {
			if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
				setIsParamsOpen(false);
			}
		};
		if (isParamsOpen) {
			document.addEventListener("mousedown", handleClickOutside);
		}
		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [isParamsOpen]);

	return (
		<div className="relative inline-flex items-center" ref={dropdownRef}>
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => setIsParamsOpen((prev) => !prev)}
				className="whitespace-nowrap shrink-0"
				title="Параметры сметы: налоговый вычет 13%, студия сравнения, эскроу, валидация цен"
				aria-label="Параметры сметы"
				aria-expanded={isParamsOpen}
				data-testid="tp-3tier-params-btn"
				leftIcon={<Settings className="w-3.5 h-3.5 text-[var(--primary)]" />}
				rightIcon={
					<ChevronDown
						className={`w-3.5 h-3.5 text-[var(--ink-muted)] transition-transform duration-200 ${
							isParamsOpen ? "rotate-180" : ""
						}`}
					/>
				}
			>
				Параметры сметы
			</DenteButton>

			<div
				className={`absolute right-0 top-full mt-1.5 z-50 flex flex-col gap-0.5 p-1.5 bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl shadow-2xl min-w-[260px] text-xs ${
					isParamsOpen ? "animate-in fade-in zoom-in-95 duration-100" : "hidden"
				}`}
				role="menu"
				aria-hidden={!isParamsOpen}
			>
				<ToolbarParamsMenuItems
					showNdflBreakdown={showNdflBreakdown}
					onToggleNdflBreakdown={onToggleNdflBreakdown}
					onOpenComparatorStudio={onOpenComparatorStudio}
					onOpenStagePaymentStudio={onOpenStagePaymentStudio}
					onOpenPriceValidatorStudio={onOpenPriceValidatorStudio}
					onClose={() => setIsParamsOpen(false)}
				/>
			</div>
		</div>
	);
};

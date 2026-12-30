/**
 * CbctSidebarToothSelector.tsx — Селектор зубов формулы FDI для мгновенного фокуса (Мандаты 8e, 8b).
 */

import React, { useState } from "react";
import { ChevronDown } from "lucide-react";
import { isValidFdiToothNumber } from "@dental/shared";
import { parseStrictFiniteNumber } from "../../../../utils/strictNumberParsing";
import { DenteButton } from "../../../ui";

const UPPER_JAW_TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] as const;
const LOWER_JAW_TEETH = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] as const;

export interface CbctSidebarToothSelectorProps {
	readonly onSelectTooth: (fdi: number) => void;
	readonly activeToothFdi?: string | number | undefined;
}

export const CbctSidebarToothSelector: React.FC<CbctSidebarToothSelectorProps> = ({
	onSelectTooth,
	activeToothFdi,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const parsedActiveTooth =
		activeToothFdi !== undefined && String(activeToothFdi).trim() !== ""
			? parseStrictFiniteNumber(activeToothFdi)
			: null;
	const activeNum =
		parsedActiveTooth !== null && isValidFdiToothNumber(parsedActiveTooth)
			? parsedActiveTooth
			: null;

	const renderToothBtn = (fdi: number) => {
		const isSelected = activeNum !== null && activeNum === fdi;
		return (
			<DenteButton
				key={fdi}
				type="button"
				variant={isSelected ? "primary" : "secondary"}
				size="sm"
				onClick={() => onSelectTooth(fdi)}
				aria-pressed={isSelected}
				className={`shrink-0 md:w-full min-w-[44px] md:min-w-0 h-11 md:h-7 px-1 md:px-0 text-xs md:text-[11px] font-mono ${
					isSelected ? "font-bold shadow-xs" : "font-semibold"
				}`}
				title={`Зуб ${fdi} (фокус)`}
			>
				{fdi}
			</DenteButton>
		);
	};

	return (
		<div
			className="rounded-lg bg-[var(--paper)] border border-[var(--line)] overflow-hidden"
			data-testid="cbct-sidebar-tooth-selector"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				onClick={() => setIsExpanded((v) => !v)}
				aria-expanded={isExpanded}
				data-testid="cbct-tooth-formula-toggle"
				className="justify-between px-2.5 py-2 max-md:min-h-[44px] text-xs bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] rounded-none"
			>
				<span className="flex items-center gap-2 min-w-0">
					<span className="font-medium text-[var(--ink-muted)]">Зуб</span>
					{activeNum !== null ? (
						<span className="px-1.5 py-0.5 rounded bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] font-mono font-semibold">
							#{activeNum}
						</span>
					) : (
						<span className="px-1.5 py-0.5 rounded bg-[var(--paper)] text-[var(--ink-muted)] font-medium">
							Не выбран
						</span>
					)}
				</span>
				<span className="flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)] shrink-0">
					<span>Формула (32)</span>
					<ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`} />
				</span>
			</DenteButton>

			{isExpanded && (
				<div className="p-2 border-t border-[var(--line)] flex flex-col gap-1.5">
					<div className="flex justify-between items-center text-[10px] text-[var(--ink-muted)] font-medium">
						<span>Верхняя челюсть</span>
						<span>18 - 28</span>
					</div>
					<div className="flex md:grid md:grid-cols-8 overflow-x-auto no-scrollbar gap-1 pb-0.5">
						{UPPER_JAW_TEETH.map(renderToothBtn)}
					</div>

					<div className="flex justify-between items-center text-[10px] text-[var(--ink-muted)] font-medium mt-0.5">
						<span>Нижняя челюсть</span>
						<span>48 - 38</span>
					</div>
					<div className="flex md:grid md:grid-cols-8 overflow-x-auto no-scrollbar gap-1 pb-0.5">
						{LOWER_JAW_TEETH.map(renderToothBtn)}
					</div>
				</div>
			)}
		</div>
	);
};

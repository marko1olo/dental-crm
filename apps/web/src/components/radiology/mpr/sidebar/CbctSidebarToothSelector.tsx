/**
 * CbctSidebarToothSelector.tsx — Селектор зубов формулы FDI для мгновенного фокуса (Мандаты 8e, 8b).
 */

import React from "react";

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
	const activeNum = activeToothFdi ? Number(activeToothFdi) : null;

	const renderToothBtn = (fdi: number) => {
		const isSelected = activeNum === fdi;
		return (
			<button
				key={fdi}
				type="button"
				onClick={() => onSelectTooth(fdi)}
				aria-pressed={isSelected}
				className={`appearance-none w-full h-7 max-md:min-h-[44px] max-md:h-11 px-0 inline-flex items-center justify-center text-[11px] max-md:text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
					isSelected
						? "bg-[var(--primary)] text-white border-[var(--primary)] font-bold shadow-xs"
						: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--primary)] hover:bg-[var(--paper-strong)]"
				}`}
				title={`Зуб ${fdi} (фокус)`}
			>
				{fdi}
			</button>
		);
	};

	return (
		<div className="flex flex-col gap-1.5 p-2 bg-[var(--paper)] rounded-lg border border-[var(--line)]">
			<div className="flex justify-between items-center text-[10px] text-[var(--ink-muted)] font-medium">
				<span>Верхняя челюсть</span>
				<span>18 - 28</span>
			</div>
			<div className="grid grid-cols-8 gap-1">
				{UPPER_JAW_TEETH.map(renderToothBtn)}
			</div>

			<div className="flex justify-between items-center text-[10px] text-[var(--ink-muted)] font-medium mt-1">
				<span>Нижняя челюсть</span>
				<span>48 - 38</span>
			</div>
			<div className="grid grid-cols-8 gap-1">
				{LOWER_JAW_TEETH.map(renderToothBtn)}
			</div>
		</div>
	);
};

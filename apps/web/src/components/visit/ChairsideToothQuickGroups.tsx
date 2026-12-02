/**
 * ChairsideToothQuickGroups.tsx
 * Quick anatomical groups for multi-tooth selection.
 */

import React from "react";
import { FDI_LOWER_TEETH, FDI_UPPER_TEETH } from "./completedServicesPlan.js";
import { DenteButton } from "../ui";

interface ChairsideToothQuickGroupsProps {
	onSelectGroup: (teeth: readonly number[]) => void;
	onClear: () => void;
	hasSelectedTeeth: boolean;
}

export const ChairsideToothQuickGroups: React.FC<ChairsideToothQuickGroupsProps> = ({
	onSelectGroup,
	onClear,
	hasSelectedTeeth,
}) => {
	return (
		<div className="mb-2.5 p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center gap-1.5 text-xs">
			<span className="text-[11px] font-semibold text-[var(--ink-muted)] mr-1">
				Быстрые группы:
			</span>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectGroup([13, 12, 11, 21, 22, 23])}
				className="hover:border-[var(--teal)]"
			>
				Фронт в/ч (13–23)
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectGroup([43, 42, 41, 31, 32, 33])}
				className="hover:border-[var(--teal)]"
			>
				Фронт н/ч (33–43)
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectGroup(FDI_UPPER_TEETH)}
				className="hover:border-[var(--teal)]"
			>
				Вся в/ч (18–28)
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onSelectGroup(FDI_LOWER_TEETH)}
				className="hover:border-[var(--teal)]"
			>
				Вся н/ч (48–38)
			</DenteButton>
			{hasSelectedTeeth && (
				<DenteButton
					type="button"
					variant="destructive"
					size="sm"
					onClick={onClear}
					className="ml-auto"
				>
					Сбросить
				</DenteButton>
			)}
		</div>
	);
};

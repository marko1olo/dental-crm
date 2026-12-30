/**
 * ChairsideToothFdiGrid.tsx
 * Expandable 32 FDI anatomical dual-arch tooth strip (18–11/21–28 and 48–41/31–38).
 * Compliant with Mandate 8b (<= 120 lines) and Apple HIG touch ergonomics.
 */

import React, { useId } from "react";
import { FDI_LOWER_TEETH, FDI_UPPER_TEETH } from "./completedServicesPlan.js";
import { getToothBadgeColor, toAnatomicalToothState } from "./chairsideToothColors.js";
import { AnatomicalTooth } from "../odontogram/gate0/AnatomicalTooth";
import {
	OdontogramGlobalSharedDefs,
	OdontogramIdPrefixContext,
	OdontogramSharedDefsContext,
} from "../odontogram/gate0/OdontogramSharedDefsContext";
import { toothDataToGate0Flags } from "../odontogram/gate0/gate0ToothFlagsConverter";
import type { ToothState } from "../../store/visitStore";
import { DenteButton } from "../ui";

interface ChairsideToothFdiGridProps {
	selectedTeethList: string[];
	toothStateByCode: Record<string, ToothState | undefined>;
	onToothClick: (tooth: number) => void;
}

export const ChairsideToothFdiGrid: React.FC<ChairsideToothFdiGridProps> = ({
	selectedTeethList,
	toothStateByCode,
	onToothClick,
}) => {
	const gridPrefix = `fdigrid-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
	const renderRow = (teeth: readonly number[]) => (
		<div className="flex flex-wrap gap-1.5 items-center" dir="ltr">
			{teeth.map((t) => {
				const active = selectedTeethList.includes(String(t));
				const state = toothStateByCode[String(t)];
				const badgeColor = getToothBadgeColor(state);
				const anatomicalState = toAnatomicalToothState(state);
				return (
					<DenteButton
						key={t}
						type="button"
						variant="secondary"
						size="sm"
						multiline
						onClick={() => onToothClick(t)}
						className={`min-w-[42px] min-h-[50px] px-1 py-1 font-mono font-bold flex-col justify-between gap-0.5 ${
							active
								? "bg-[var(--teal-soft)] text-[var(--teal-text)] border-[var(--teal-border)] ring-2 ring-[var(--teal-ring)] shadow-xs"
								: "hover:border-[var(--teal-border)] hover:bg-[var(--teal-surface)]"
						}`}
						title={state ? `Зуб ${t} (${state})` : `Зуб ${t}`}
					>
						<span className="flex flex-col items-center justify-between gap-0.5 w-full text-center">
							<span className="text-[11px] leading-none">{t}</span>
							<div className="w-6 h-7 flex items-center justify-center overflow-hidden pointer-events-none">
								<AnatomicalTooth
									toothNumber={t}
									layers={toothDataToGate0Flags({ toothNumber: t, state: anatomicalState })}
									zoom={0.32}
									showBadge={false}
								/>
							</div>
							<div className="h-1 flex items-center justify-center">
								{badgeColor ? (
									<span
										className="w-1.5 h-1.5 rounded-full shrink-0"
										style={{ backgroundColor: badgeColor }}
									/>
								) : (
									<span className="w-1.5 h-1.5 opacity-0" />
								)}
							</div>
						</span>
					</DenteButton>
				);
			})}
		</div>
	);

	return (
		<OdontogramIdPrefixContext.Provider value={gridPrefix}>
			<OdontogramSharedDefsContext.Provider value={true}>
				<div className="mt-3 pt-2.5 border-t border-[var(--line)] space-y-2">
					<OdontogramGlobalSharedDefs idPrefix={gridPrefix} />
					<div className="text-[11px] text-[var(--muted)] font-semibold flex items-center gap-1.5">
						<span>Верхняя челюсть (18–11, 21–28):</span>
					</div>
					{renderRow(FDI_UPPER_TEETH)}
					<div className="text-[11px] text-[var(--muted)] font-semibold flex items-center gap-1.5 pt-1">
						<span>Нижняя челюсть (48–41, 31–38):</span>
					</div>
					{renderRow(FDI_LOWER_TEETH)}
				</div>
			</OdontogramSharedDefsContext.Provider>
		</OdontogramIdPrefixContext.Provider>
	);
};

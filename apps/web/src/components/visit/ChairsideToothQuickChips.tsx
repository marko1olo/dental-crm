/**
 * ChairsideToothQuickChips.tsx
 * Quick 1-tap anatomical tooth chips (11, 16, 21, 26, 31, 36, 41, 46) + "Без зуба".
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React, { useId } from "react";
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

interface ChairsideToothQuickChipsProps {
	selectedTeethList: string[];
	toothStateByCode: Record<string, ToothState | undefined>;
	onClear: () => void;
	onToothClick: (t: number) => void;
}

export const ChairsideToothQuickChips: React.FC<ChairsideToothQuickChipsProps> = ({
	selectedTeethList,
	toothStateByCode,
	onClear,
	onToothClick,
}) => {
	const chipStripPrefix = `chips-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
	return (
		<OdontogramIdPrefixContext.Provider value={chipStripPrefix}>
			<OdontogramSharedDefsContext.Provider value={true}>
				<div className="flex flex-wrap items-center gap-1.5" dir="ltr">
					<OdontogramGlobalSharedDefs idPrefix={chipStripPrefix} />
					<DenteButton
						type="button"
						variant={selectedTeethList.length === 0 ? "primary" : "secondary"}
						size="sm"
						onClick={onClear}
						className={`dente-filter-chip min-w-[44px] min-h-[44px] px-2.5 py-1 ${
							selectedTeethList.length === 0 ? "font-bold shadow-xs" : "hover:border-[var(--teal)]"
						}`}
					>
						Без зуба
					</DenteButton>
					{[11, 16, 21, 26, 31, 36, 41, 46].map((t) => {
						const active = selectedTeethList.includes(String(t));
						const state = toothStateByCode[String(t)];
						const badgeColor = getToothBadgeColor(state);
						const anatomicalState = toAnatomicalToothState(state);
						return (
							<DenteButton
								key={t}
								type="button"
								variant={active ? "primary" : "secondary"}
								size="sm"
								onClick={() => onToothClick(t)}
								className={`dente-filter-chip min-w-[44px] min-h-[44px] px-2 py-1 font-mono gap-1.5 ${
									active ? "font-bold shadow-xs" : "font-semibold hover:border-[var(--teal)]"
								}`}
								title={state ? `Зуб ${t} (${state})` : `Зуб ${t}`}
							>
								<div className="w-4 h-6 flex items-center justify-center overflow-hidden pointer-events-none">
									<AnatomicalTooth
										toothNumber={t}
										layers={toothDataToGate0Flags({ toothNumber: t, state: anatomicalState })}
										zoom={0.24}
										showBadge={false}
									/>
								</div>
								<span>{t}</span>
								{badgeColor && (
									<span className="inline-block align-middle w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: badgeColor }} />
								)}
							</DenteButton>
						);
					})}
				</div>
			</OdontogramSharedDefsContext.Provider>
		</OdontogramIdPrefixContext.Provider>
	);
};

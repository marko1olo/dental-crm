/**
 * SelfCheckinKioskModeTiles.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * 3 High-contrast Kiosk Mode Selection Tiles:
 * 1. «Я по записи» (scheduled visit)
 * 2. «Первичный визит» (first-time patient)
 * 3. «Острая боль / Экстренно» (emergency triage)
 */

import React, { memo } from "react";
import { AlertCircle, Calendar, UserPlus } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { triggerHaptic } from "../../../native/mobileBridge";

export type KioskSelectionMode = "scheduled" | "first_time" | "emergency";

export interface SelfCheckinKioskModeTilesProps {
	readonly activeMode: KioskSelectionMode;
	readonly onSelectMode: (mode: KioskSelectionMode) => void;
}

export const SelfCheckinKioskModeTiles: React.FC<SelfCheckinKioskModeTilesProps> = memo(({
	activeMode,
	onSelectMode,
}) => {
	const handleSelect = (mode: KioskSelectionMode) => {
		triggerHaptic("selection");
		onSelectMode(mode);
	};

	return (
		<div
			className="kiosk-mode-tiles-grid grid grid-cols-3 gap-1.5 sm:gap-2 my-1 sm:my-1.5"
		>
			<DenteButton
				variant="secondary"
				size="md"
				multiline
				onClick={() => handleSelect("scheduled")}
				data-testid="kiosk-tile-scheduled"
				className={`min-h-[46px] sm:min-h-[60px] !h-auto py-1 sm:py-2 px-1.5 sm:px-2 rounded-[14px] border-2 ${
					activeMode === "scheduled"
						? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-hover,#0f766e)] dark:text-[#5eead4]"
						: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
				}`}
			>
				<div className="flex flex-col items-center justify-center gap-1 w-full text-center">
					<Calendar className="w-5 h-5 shrink-0" strokeWidth={1.75} />
					<span className="text-xs sm:text-sm font-bold leading-tight">Я по записи</span>
				</div>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				multiline
				onClick={() => handleSelect("first_time")}
				data-testid="kiosk-tile-first-time"
				className={`min-h-[46px] sm:min-h-[60px] !h-auto py-1 sm:py-2 px-1.5 sm:px-2 rounded-[14px] border-2 ${
					activeMode === "first_time"
						? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-hover,#0f766e)] dark:text-[#5eead4]"
						: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
				}`}
			>
				<div className="flex flex-col items-center justify-center gap-1 w-full text-center">
					<UserPlus className="w-5 h-5 shrink-0" strokeWidth={1.75} />
					<span className="text-xs sm:text-sm font-bold leading-tight">Первичный</span>
				</div>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				multiline
				onClick={() => handleSelect("emergency")}
				data-testid="kiosk-tile-emergency"
				className={`min-h-[46px] sm:min-h-[60px] !h-auto py-1 sm:py-2 px-1.5 sm:px-2 rounded-[14px] border-2 ${
					activeMode === "emergency"
						? "border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)] dark:text-[#fbbf24]"
						: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
				}`}
			>
				<div className="flex flex-col items-center justify-center gap-1 w-full text-center">
					<AlertCircle className="w-5 h-5 shrink-0" strokeWidth={1.75} />
					<span className="text-xs sm:text-sm font-bold leading-tight">Острая боль</span>
				</div>
			</DenteButton>
		</div>
	);
});

SelfCheckinKioskModeTiles.displayName = "SelfCheckinKioskModeTiles";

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
			className="kiosk-mode-tiles-grid grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5 my-3"
		>
			<DenteButton
				variant="secondary"
				size="lg"
				onClick={() => handleSelect("scheduled")}
				data-testid="kiosk-tile-scheduled"
				className={`min-h-[72px] h-auto py-3 px-2 rounded-[14px] flex-col gap-1.5 border-2 ${
					activeMode === "scheduled"
						? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]"
						: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
				}`}
			>
				<Calendar size={22} />
				<span className="text-sm font-bold">Я по записи</span>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="lg"
				onClick={() => handleSelect("first_time")}
				data-testid="kiosk-tile-first-time"
				className={`min-h-[72px] h-auto py-3 px-2 rounded-[14px] flex-col gap-1.5 border-2 ${
					activeMode === "first_time"
						? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]"
						: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
				}`}
			>
				<UserPlus size={22} />
				<span className="text-sm font-bold">Первичный</span>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="lg"
				onClick={() => handleSelect("emergency")}
				data-testid="kiosk-tile-emergency"
				className={`min-h-[72px] h-auto py-3 px-2 rounded-[14px] flex-col gap-1.5 border-2 ${
					activeMode === "emergency"
						? "border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]"
						: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
				}`}
			>
				<AlertCircle size={22} />
				<span className="text-sm font-bold">Острая боль</span>
			</DenteButton>
		</div>
	);
});

SelfCheckinKioskModeTiles.displayName = "SelfCheckinKioskModeTiles";

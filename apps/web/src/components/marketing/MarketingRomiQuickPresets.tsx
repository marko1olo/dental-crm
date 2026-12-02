/**
 * MarketingRomiQuickPresets.tsx — Quick Add Channel Preset Buttons.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e & 8n (Solo Doctor Fast Actions).
 */

import React from "react";
import { QUICK_CHANNEL_PRESETS, type QuickChannelPreset } from "./marketingRomiPresets.js";
import { DenteButton } from "../ui/DenteButton";

export interface MarketingRomiQuickPresetsProps {
	readonly onSelectPreset: (preset: QuickChannelPreset) => void;
}

export function MarketingRomiQuickPresets({ onSelectPreset }: MarketingRomiQuickPresetsProps) {
	return (
		<div className="mb-3">
			<span className="text-[11px] font-bold text-[var(--muted)] block mb-1.5">
				Быстрое добавление типового канала:
			</span>
			<div className="flex flex-wrap gap-1.5">
				{QUICK_CHANNEL_PRESETS.map((p) => (
					<DenteButton
						key={p.nameRu}
						variant="secondary"
						size="sm"
						onClick={() => onSelectPreset(p)}
						title={`Добавить ${p.nameRu} (${p.categoryRu})`}
					>
						+ {p.nameRu}
					</DenteButton>
				))}
			</div>
		</div>
	);
}

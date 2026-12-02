import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface CabinetLampDurationSelectorProps {
	readonly selectedDurationMinutes: number;
	readonly setSelectedDurationMinutes: (mins: number) => void;
}

export function CabinetLampDurationSelector({
	selectedDurationMinutes,
	setSelectedDurationMinutes,
}: CabinetLampDurationSelectorProps) {
	return (
		<div>
			<label className="text-xs font-semibold text-[var(--ink-muted)] block mb-1.5">
				Режим экспозиции:
			</label>
			<div className="flex gap-1.5 flex-wrap">
				{[15, 30, 60].map((mins) => (
					<DenteButton
						key={mins}
						type="button"
						variant="secondary"
						size="md"
						onClick={() => setSelectedDurationMinutes(mins)}
						className={
							selectedDurationMinutes === mins
								? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] font-semibold"
								: ""
						}
					>
						{mins} минут
					</DenteButton>
				))}
			</div>
		</div>
	);
}

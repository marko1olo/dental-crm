import React from "react";
import { CheckCircle2, Clock, Flame, Zap } from "lucide-react";
import { DenteCard } from "../../ui/index.js";
import { CLINICAL_AUTOCLAVE_1CLICK_PRESETS } from "./sterilizationCycleTypes";

export interface CyclePresetsSelectorProps {
	readonly selectedRegimeId: string;
	readonly onSelectPreset: (preset: (typeof CLINICAL_AUTOCLAVE_1CLICK_PRESETS)[number]) => void;
}

export function CyclePresetsSelector({ selectedRegimeId, onSelectPreset }: CyclePresetsSelectorProps) {
	return (
		<div className="sanpin-form-group m-0">
			<label className="sanpin-form-label mb-1.5 font-semibold">
				Клинические пресеты цикла
			</label>
			<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
				{CLINICAL_AUTOCLAVE_1CLICK_PRESETS.map((p, idx) => {
					const isSelected = selectedRegimeId === p.regimeOptionId;
					const IconComponent = idx === 0 ? Flame : idx === 1 ? Clock : Zap;
					return (
						<DenteCard
							key={p.id}
							as="div"
							interactive
							padding="sm"
							role="button"
							tabIndex={0}
							onClick={() => onSelectPreset(p)}
							onKeyDown={(e) => {
								if (e.key === "Enter" || e.key === " ") {
									e.preventDefault();
									onSelectPreset(p);
								}
							}}
							className={`flex flex-col gap-1 ${
								isSelected
									? "border-[var(--primary)] bg-[var(--primary)]/10 ring-1 ring-[var(--primary)]/20"
									: "bg-[var(--paper-soft)]"
							}`}
							data-testid={`preset-click-${p.id}`}
						>
							<div className="flex items-center justify-between gap-1.5">
								<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
									<IconComponent size={13} className="text-[var(--primary)] shrink-0" />
									<span>{p.title}</span>
								</span>
								{isSelected && <CheckCircle2 size={13} className="text-[var(--primary)] shrink-0" />}
							</div>
							<span className="text-[11px] text-[var(--ink-muted)]">{p.subtitle}</span>
						</DenteCard>
					);
				})}
			</div>
		</div>
	);
}

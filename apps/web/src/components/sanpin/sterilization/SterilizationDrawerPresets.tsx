/**
 * apps/web/src/components/sterilization/SterilizationDrawerPresets.tsx
 *
 * Карточки 3 клинических пресетов автоклава в 1 клик.
 * Мандат 8b: строго <= 120 строк.
 */

import React from "react";
import { Check, Clock, Flame, Zap } from "lucide-react";
import { DenteBadge, DenteCard } from "../../ui/index.js";
import { CLINICAL_AUTOCLAVE_1CLICK_PRESETS } from "../sterilizationModules/sterilizationCycleTypes";

export interface SterilizationDrawerPresetsProps {
	readonly selectedPresetId: string;
	readonly onSelectPreset: (id: string) => void;
}

export function SterilizationDrawerPresets({
	selectedPresetId,
	onSelectPreset,
}: SterilizationDrawerPresetsProps) {
	return (
		<div className="flex flex-col gap-1.5">
			<div className="text-xs font-semibold text-[var(--ink-muted)]">
				Клинический режим автоклава:
			</div>
			<div className="grid grid-cols-1 gap-2">
				{CLINICAL_AUTOCLAVE_1CLICK_PRESETS.map((preset, idx) => {
					const isSelected = selectedPresetId === preset.id;
					const IconCmp = idx === 0 ? Flame : idx === 1 ? Clock : Zap;
					return (
						<DenteCard
							key={preset.id}
							as="div"
							interactive
							padding="sm"
							role="button"
							tabIndex={0}
							onClick={() => onSelectPreset(preset.id)}
							onKeyDown={(e) => {
								if (e.key === "Enter" || e.key === " ") {
									e.preventDefault();
									onSelectPreset(preset.id);
								}
							}}
							className={`flex items-center justify-between gap-3 min-h-[52px] ${
								isSelected
									? "border-[var(--primary)] bg-[var(--primary)]/10 ring-1 ring-[var(--primary)]/20"
									: "bg-[var(--paper-soft)]"
							}`}
							data-testid={`drawer-preset-btn-${preset.id}`}
						>
							<div className="flex items-center gap-3 min-w-0">
								<div
									className={`p-2 rounded-lg shrink-0 ${
										isSelected ? "bg-[var(--primary)] text-white" : "bg-[var(--paper)] text-[var(--ink-muted)]"
									}`}
								>
									<IconCmp size={18} />
								</div>
								<div className="flex flex-col min-w-0 flex-1">
									<span className="text-sm font-semibold text-[var(--ink)] leading-tight whitespace-normal break-words">
										{preset.title}
									</span>
									<span className="text-xs text-[var(--ink-muted)] leading-snug whitespace-normal break-words">
										{preset.subtitle}
									</span>
								</div>
							</div>
							{isSelected && (
								<DenteBadge tone="accent" icon={<Check className="w-3 h-3" />}>
									Выбран
								</DenteBadge>
							)}
						</DenteCard>
					);
				})}
			</div>
		</div>
	);
}

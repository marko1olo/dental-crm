import React from "react";
import { Check, CheckCircle2, Clock } from "lucide-react";
import { DenteButton } from "../../ui";
import type { SovereignPresetDefinition } from "./scalePresetsTypesAndConstants";

export interface SovereignPresetCardItemProps {
	readonly preset: SovereignPresetDefinition;
	readonly isSelected: boolean;
	readonly isApplying: boolean;
	readonly compactMode?: boolean | undefined;
	readonly onSelect: (preset: SovereignPresetDefinition) => void;
}

export const SovereignPresetCardItem: React.FC<SovereignPresetCardItemProps> = React.memo(({
	preset,
	isSelected,
	isApplying,
	compactMode = false,
	onSelect,
}) => {
	const Icon = preset.icon;

	return (
		<DenteButton
			type="button"
			variant="ghost"
			multiline
			className={`w-full min-h-[44px] p-3.5 sm:p-4 overflow-hidden sovereign-preset-box text-left rounded-2xl border flex flex-col items-stretch justify-between cursor-pointer transition-colors ${
				isSelected
					? "border-[var(--primary)] bg-[var(--paper-card)] shadow-[0_2px_6px_rgba(0,0,0,0.08)]"
					: "border-[var(--line)] bg-[var(--paper-card)] hover:border-[var(--line-strong)] shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
			}`}
			style={{
				backgroundColor: "var(--paper-card)",
				borderColor: isSelected ? "var(--primary)" : "var(--line)",
				borderWidth: "1px",
			}}
			onClick={() => onSelect(preset)}
			disabled={isApplying}
			data-testid={`preset-card-${preset.id}`}
			data-preset-selected={isSelected ? "true" : "false"}
		>
			<div className="flex w-full flex-col flex-1 justify-between">
				<div className="w-full">
					<div className="flex items-start gap-2.5 mb-2.5">
						<div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]">
							<Icon size={18} aria-hidden="true" />
						</div>
						<div className="min-w-0 flex-1">
							<strong className="block text-sm font-bold text-[var(--ink)] leading-snug">
								{preset.title}
							</strong>
							<p className="m-0 mt-0.5 text-xs text-[var(--ink-muted)] leading-snug font-normal">
								{preset.chairsCountText}
							</p>
						</div>
					</div>

					{!compactMode && (
						<ul className="text-xs text-[var(--ink-muted)] space-y-1.5 mb-2 pl-0 list-none font-normal">
							{preset.features.slice(0, 3).map((f) => (
								<li key={f} className="flex items-start gap-1.5 leading-snug">
									<CheckCircle2 size={12} className="text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
									<span>{f}</span>
								</li>
							))}
						</ul>
					)}
				</div>

				<div className="w-full pt-2.5 mt-2 border-t border-[var(--line)] flex flex-wrap items-center justify-end gap-2 text-xs min-w-0">
					<span
						data-testid={isSelected ? `preset-card-selected-${preset.id}` : undefined}
						className={[
							"inline-flex items-center justify-center gap-1.5 min-h-[36px] max-md:min-h-[44px] w-full px-2.5 py-1.5 rounded-lg font-semibold text-center leading-tight transition-colors",
							isSelected
								? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
								: "bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)]",
						].join(" ")}
					>
						{isSelected ? (
							<>
								<Check size={13} aria-hidden="true" />
								Выбран
							</>
						) : isApplying ? (
							<>
								<Clock size={13} className="animate-spin" aria-hidden="true" />
								Применяем
							</>
						) : (
							"Выбрать профиль"
						)}
					</span>
				</div>
			</div>
		</DenteButton>
	);
});

SovereignPresetCardItem.displayName = "SovereignPresetCardItem";

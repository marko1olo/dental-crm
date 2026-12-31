import React from "react";
import { Check } from "lucide-react";
import type { JawFindingPreset } from "./jawOcclusionTypes";

export interface JawOcclusionPresetCardProps {
	readonly preset: JawFindingPreset;
	readonly isSelected: boolean;
	readonly onSelect: (presetId: string) => void;
}

export const JawOcclusionPresetCard: React.FC<JawOcclusionPresetCardProps> = ({
	preset,
	isSelected,
	onSelect,
}) => {
	return (
		<div
			onClick={() => onSelect(preset.id)}
			className={`p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col gap-1.5 touch-manipulation ${
				isSelected
					? "bg-[var(--primary-soft)] border-[var(--primary)] ring-2 ring-[var(--primary-ring)] shadow-xs"
					: preset.isNorm
						? "bg-[var(--odontogram-paper)] hover:bg-[var(--odontogram-surface-hover)] border-[var(--ok-border)]"
						: "bg-[var(--odontogram-paper)] hover:bg-[var(--odontogram-surface-hover)] border-[var(--odontogram-border-subtle)]"
			}`}
			data-testid={`jaw-preset-${preset.id}`}
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<div
						className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
							isSelected
								? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]"
								: preset.isNorm
									? "border-[var(--ok-border)] text-[var(--ok-fg)]"
									: "border-[var(--odontogram-border)] text-transparent"
						}`}
					>
						<Check size={12} className="text-current shrink-0" />
					</div>
					<span className="text-sm font-black text-[var(--odontogram-ink)] truncate">
						{preset.titleRu}
					</span>
				</div>

				<div className="flex items-center gap-1.5 shrink-0">
					{preset.mkb10Code && (
						<span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--odontogram-surface)] border border-[var(--odontogram-border-subtle)] text-[var(--odontogram-ink-muted)]">
							{preset.mkb10Code}
						</span>
					)}
					{preset.isNorm && (
						<span className="inline-flex rounded bg-[var(--paper)] shrink-0">
							<span className="text-[11px] font-black px-2 py-0.5 rounded bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]">
								Норма
							</span>
						</span>
					)}
				</div>
			</div>

			<p className="text-xs text-[var(--odontogram-ink-muted)] pl-7">
				{preset.descriptionRu}
			</p>
		</div>
	);
};

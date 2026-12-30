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
	const subtitleParts = preset.subtitle.split(" • ").filter(Boolean);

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
				borderWidth: isSelected ? "2px" : "1px",
			}}
			onClick={() => onSelect(preset)}
			disabled={isApplying}
			data-testid={`preset-card-${preset.id}`}
		>
			<div className="flex w-full flex-col">
			<div className="w-full">
				<div className="flex items-center justify-between gap-2 mb-2">
					<div
						className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
							isSelected
								? "bg-[var(--primary)] text-[var(--primary-fg)] shadow-2xs"
								: "bg-[var(--paper-soft)] text-[var(--ink)]"
						}`}
					>
						<Icon size={18} aria-hidden="true" />
					</div>

					{isSelected && (
						<div className="w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
							<Check size={12} aria-hidden="true" />
						</div>
					)}
				</div>

				<div className="min-w-0 mb-2.5">
					<strong className="block text-sm font-bold text-[var(--ink)] leading-snug">
						{preset.title}
					</strong>
					<div className="flex flex-wrap items-center gap-1 mt-1.5">
						{subtitleParts.map((part) => (
							<span
								key={part}
								className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[11px] text-[var(--ink-muted)] leading-tight"
							>
								{part}
							</span>
						))}
					</div>
				</div>

				<div className="mb-2.5">
					<span className="inline-block text-xs font-semibold px-2 py-0.5 rounded-md bg-[var(--paper-soft)] text-[var(--ink)]">
						{preset.chairsCountText}
					</span>
				</div>

				{!compactMode && (
					<ul className="text-xs text-[var(--ink-muted)] space-y-1.5 mb-2 pl-0 list-none">
						{preset.features.slice(0, 3).map((f, i) => (
							<li key={i} className="flex items-start gap-1.5 leading-snug">
								<CheckCircle2 size={12} className="text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
								<span>{f}</span>
							</li>
						))}
					</ul>
				)}
			</div>

			<div className="w-full pt-2.5 mt-2 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
				<span className="text-[var(--muted)] font-medium min-w-0">
					{isSelected ? "Активный профиль" : "Формат работы"}
				</span>
				<span
					className={[
						"inline-flex items-center justify-center gap-1.5 min-h-[36px] max-md:min-h-[44px] max-w-full px-2.5 py-1.5 rounded-lg font-semibold text-center leading-tight transition-colors",
						isSelected
							? "bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]"
							: "bg-[var(--paper)] dark:bg-[rgba(255,255,255,0.05)] border border-[var(--line)] text-[var(--ink)]",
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

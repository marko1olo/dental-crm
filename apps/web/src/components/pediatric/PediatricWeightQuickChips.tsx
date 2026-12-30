import React, { useCallback } from "react";
import { Scale } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";

export interface PediatricWeightQuickChipsProps {
	readonly weightKg: number;
	readonly onWeightChange: (weight: number) => void;
	readonly patientAgeYears?: number | undefined;
	readonly className?: string | undefined;
}

export const PEDIATRIC_WEIGHT_PRESETS = [
	{ label: "12–15 кг", weight: 14 },
	{ label: "16–20 кг", weight: 18 },
	{ label: "21–25 кг", weight: 23 },
	{ label: "26–30 кг", weight: 28 },
] as const;

export const PediatricWeightQuickChips: React.FC<PediatricWeightQuickChipsProps> = ({
	weightKg,
	onWeightChange,
	patientAgeYears,
	className = "",
}) => {
	const handleInputChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const val = Number.parseFloat(e.target.value);
			if (!Number.isNaN(val) && val > 0) onWeightChange(val);
		},
		[onWeightChange],
	);

	return (
		<div className={`flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-2.5 ${className}`.trim()}>
			<div className="flex items-center gap-2">
				<div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--teal-surface)] text-[var(--primary-text)] shrink-0">
					<Scale className="h-4 w-4" />
				</div>
				<div>
					<h4 className="text-xs sm:text-sm font-semibold text-[var(--ink)]">
						Вес ребенка: <span className="text-[var(--primary-text)] font-mono">{weightKg} кг</span>
						{typeof patientAgeYears === "number" && (
							<span className="text-[11px] font-normal text-[var(--ink-muted)] ml-1">({patientAgeYears} лет)</span>
						)}
					</h4>
					<p className="text-[10px] text-[var(--ink-muted)]">Выбор весовой категории для дозировки</p>
				</div>
			</div>

			<div className="flex flex-wrap items-center gap-1.5">
				{PEDIATRIC_WEIGHT_PRESETS.map((preset) => {
					const isActive = Math.abs(weightKg - preset.weight) <= 2;
					return (
						<DenteButton
							key={preset.label}
							variant="secondary"
							size="sm"
							onClick={() => onWeightChange(preset.weight)}
							className={`${
								isActive
									? "border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)] ring-1 ring-[var(--teal-ring)] font-semibold"
									: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)]"
							}`}
							data-testid={`btn-weight-preset-${preset.weight}`}
						>
							{preset.label}
						</DenteButton>
					);
				})}
				<div className="flex items-center gap-1 ml-1">
					<DenteInput
						id="pediatric-weight-input"
						type="number"
						min={5}
						max={100}
						value={weightKg}
						onChange={handleInputChange}
						containerClassName="max-w-16 w-full shrink-0"
						className="px-2 text-xs font-mono font-medium text-center"
						title="Точный вес ребенка в кг"
						data-testid="pediatric-weight-input"
					/>
					<span className="text-xs font-medium text-[var(--ink-muted)]">кг</span>
				</div>
			</div>
		</div>
	);
};

export default PediatricWeightQuickChips;

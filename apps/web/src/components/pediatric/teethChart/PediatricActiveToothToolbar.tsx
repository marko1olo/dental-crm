import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import type {
	ToothClinicalFinding,
	ToothSurfaceCode,
} from "./pediatricTeethTypes";
import { isPrimaryTooth, type ResorptionStagePercent } from "@dental/shared";

interface PediatricActiveToothToolbarProps {
	readonly activeTooth: number;
	readonly toothFindings: Readonly<Record<number, ToothClinicalFinding>>;
	readonly onToothFindingChange?: ((tooth: number, finding: ToothClinicalFinding) => void) | undefined;
	readonly toothSurfaces?: Readonly<Record<number, readonly ToothSurfaceCode[]>> | undefined;
	readonly onSurfaceToggle?: ((tooth: number, surface: ToothSurfaceCode) => void) | undefined;
	readonly resorptionStages?: Readonly<Record<number, ResorptionStagePercent>> | undefined;
	readonly onResorptionChange?: ((tooth: number, stage: ResorptionStagePercent) => void) | undefined;
}

const FINDINGS: readonly { id: ToothClinicalFinding; label: string }[] = [
	{ id: "Healthy", label: "Здоров" },
	{ id: "Caries", label: "Кариес" },
	{ id: "Filled", label: "Пломба" },
	{ id: "EndoTreated", label: "Пульпотомия" },
	{ id: "Watch", label: "Фтор" },
	{ id: "Crown", label: "Коронка" },
	{ id: "Extracted", label: "Удалён" },
];

export const PediatricActiveToothToolbar: React.FC<PediatricActiveToothToolbarProps> = ({
	activeTooth,
	toothFindings,
	onToothFindingChange,
	toothSurfaces,
	onSurfaceToggle,
	resorptionStages,
	onResorptionChange,
}) => {
	const currentFinding = toothFindings[activeTooth] ?? "Healthy";

	return (
		<div className="mt-3 pt-2.5 border-t border-[var(--line)] flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between" data-testid="pediatric-active-tooth-toolbar">
			<div className="flex flex-col gap-1.5 sm:flex-row sm:items-center min-w-0">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)] shrink-0">Зуб {activeTooth}:</span>
				{onToothFindingChange && (
					<div className="flex flex-wrap items-center gap-1.5" data-testid="active-tooth-findings-group">
						{FINDINGS.map((st) => (
							<DenteButton
								key={st.id}
								variant="secondary"
								size="sm"
								onClick={() => onToothFindingChange(activeTooth, st.id)}
								className={`select-none ${
									currentFinding === st.id
										? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] font-semibold ring-1 ring-[var(--teal-ring)]"
										: ""
								}`}
								data-testid={`active-tooth-finding-${st.id}`}
							>
								{st.label}
							</DenteButton>
						))}
					</div>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-2">
				{onSurfaceToggle && (
					<details className="group/surfaces relative rounded-xl sm:rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1 text-xs shrink-0" data-testid="pediatric-surfaces-disclosure">
						<summary className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] list-none">
							<span>Поверхности</span>
							<span className="text-[8px] text-[var(--ink-muted)] transition-transform group-open/surfaces:rotate-180">▼</span>
						</summary>
						<div className="flex flex-wrap items-center gap-1 pt-1.5 pb-0.5" data-testid="active-tooth-surfaces-group">
							{(["O", "V", "L", "M", "D"] as const).map((sf) => {
								const isSelected = (toothSurfaces?.[activeTooth] || []).includes(sf);
								return (
									<DenteButton
										key={sf}
										variant="secondary"
										size="sm"
										onClick={() => onSurfaceToggle(activeTooth, sf)}
										className={`min-w-[44px] sm:min-w-[32px] px-2 font-mono ${
											isSelected ? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] font-semibold" : "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:bg-[var(--paper-strong)]"
										}`}
										data-testid={`active-tooth-surface-${sf}`}
									>
										{sf}
									</DenteButton>
								);
							})}
						</div>
					</details>
				)}

				{isPrimaryTooth(activeTooth) && onResorptionChange && (
					<div className="flex items-center gap-1 shrink-0" data-testid="active-tooth-resorption-group">
						<span className="text-[11px] font-semibold text-[var(--ink-muted)] mr-0.5">Резорбция:</span>
						{([0, 25, 50, 75, 100] as const).map((r) => {
							const isCurrent = (resorptionStages?.[activeTooth] ?? 0) === r;
							return (
								<DenteButton
									key={r}
									variant="secondary"
									size="sm"
									onClick={() => onResorptionChange(activeTooth, r)}
									className={`min-w-[44px] sm:min-w-[32px] px-2 font-mono ${
										isCurrent ? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--danger)] font-semibold" : ""
									}`}
									data-testid={`active-tooth-resorption-${r}`}
								>
									{r}%
								</DenteButton>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
};

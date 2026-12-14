/**
 * @dental/web/components/anesthesia/quickBar/AnesthesiaDosageStepper.tsx
 * Carpule Dosage Stepper & Aspiration Guard for Chairside Anesthesia (Mandates 8e, 8am, 8ze)
 * 1-click dose presets, min-h-[44px] touch target, zero cartoon emojis.
 */

import React from "react";
import { DenteButton, DenteCheckbox } from "../../ui";
import { CARPULE_PRESETS } from "../anesthesiaCatalogData";

export interface AnesthesiaDosageStepperProps {
	readonly carpulesCount: number;
	readonly onSelectCount: (count: number) => void;
	readonly onDecrease: () => void;
	readonly onIncrease: () => void;
	readonly isAspirationNegative: boolean;
	readonly onToggleAspiration: () => void;
}

export function AnesthesiaDosageStepper({
	carpulesCount,
	onSelectCount,
	onDecrease,
	onIncrease,
	isAspirationNegative,
	onToggleAspiration,
}: AnesthesiaDosageStepperProps) {
	return (
		<div className="flex items-center gap-1.5 flex-wrap min-w-0" data-testid="anesthesia-dosage-stepper-container">
			<fieldset className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-0.5 shrink-0 m-0 gap-0.5" aria-label="Быстрый выбор карпул">
				{CARPULE_PRESETS.map((cp) => (
					<DenteButton
						key={cp.count}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onSelectCount(cp.count)}
						data-testid={cp.id}
						className={`min-h-[44px] min-w-[44px] ${carpulesCount === cp.count ? "bg-[var(--teal-surface)] text-[var(--teal-strong)] font-bold border-[var(--teal)]" : ""}`}
					>
						{cp.label}
					</DenteButton>
				))}
			</fieldset>

			<div className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-0.5 shrink-0" aria-label="Счётчик карпул">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onDecrease}
					className="min-h-[44px] min-w-[44px] px-0"
					data-testid="btn-decrease-carpules"
					aria-label="Уменьшить дозу"
				>
					−
				</DenteButton>
				<span className="px-2 text-xs font-bold font-mono text-[var(--ink)] select-none whitespace-nowrap" data-testid="selected-carpules-display">
					{carpulesCount} карп. ({(carpulesCount * 1.7).toFixed(1)} мл)
				</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onIncrease}
					className="min-h-[44px] min-w-[44px] px-0"
					data-testid="btn-increase-carpules"
					aria-label="Увеличить дозу"
				>
					+
				</DenteButton>
			</div>

			<div data-testid="label-aspiration-negative-norm" className="inline-flex items-center px-2 py-1 min-h-[44px] rounded-xl border border-[var(--line)] bg-[var(--paper)]">
				<DenteCheckbox
					checked={isAspirationNegative}
					onCheckedChange={onToggleAspiration}
					data-testid="checkbox-aspiration-negative-norm"
					label="Аспирация (−)"
				/>
			</div>
		</div>
	);
}

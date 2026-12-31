/**
 * apps/web/src/components/visit/intakeCockpitModules/IntakeSomaticCheckboxesGrid.tsx
 *
 * Сетка быстрых переключателей соматических патологий, стоп-факторов и аллергий
 * из @dental/shared (somaticCatalog.ts) с тач-таргетами >= 44x44px и 1-клик нормой.
 * Строго 0 мультяшных эмодзи (Мандат 8d, Грех №7).
 */

import React from "react";
import { AlertTriangle, Check, ShieldCheck } from "lucide-react";
import {
	CANONICAL_SOMATIC_HEALTHY_NORM_TEXT,
	DENTAL_ALLERGEN_CATALOG,
	DENTAL_SOMATIC_STOP_FACTOR_CATALOG,
	SOMATIC_QUICK_CHIPS,
} from "@dental/shared";
import { DenteButton } from "../../ui";
import type {
	IntakeSomaticCheckboxesGridProps,
	IntakeSomaticQuestionnaireState,
} from "./intakeCockpitTypes";

/**
 * Создаёт начальное состояние анкеты здоровья по умолчанию (физиологическая норма).
 */
export function createDefaultHealthyIntakeSomaticState(): IntakeSomaticQuestionnaireState {
	return {
		isHealthyNorm: true,
		selectedAllergenIds: [],
		selectedStopFactorIds: [],
		selectedQuickChipIds: [],
		customAllergyNote: "",
		summaryAnamnesisTextRu: CANONICAL_SOMATIC_HEALTHY_NORM_TEXT,
	};
}

/**
 * Собирает сводный клинический текст анамнеза по отмеченным аллергенам, стоп-факторам и быстрым чипам.
 */
export function buildIntakeSomaticSummaryText(
	selectedAllergenIds: readonly string[],
	selectedStopFactorIds: readonly string[],
	selectedQuickChipIds: readonly string[],
	customAllergyNote = "",
): string {
	const parts: string[] = [];

	for (const allergenId of selectedAllergenIds) {
		const found = DENTAL_ALLERGEN_CATALOG.find((a) => a.id === allergenId);
		if (found) {
			const detail = found.tradeNamesHint ? ` (${found.tradeNamesHint})` : "";
			parts.push(`Аллергия на ${found.name}${detail}`);
		}
	}

	for (const factorId of selectedStopFactorIds) {
		const found = DENTAL_SOMATIC_STOP_FACTOR_CATALOG.find(
			(f) => f.id === factorId,
		);
		if (found) {
			const detail = found.shortBadge ? ` [${found.shortBadge}]` : "";
			parts.push(`${found.label}${detail}`);
		}
	}

	for (const chipId of selectedQuickChipIds) {
		const found = SOMATIC_QUICK_CHIPS.find((c) => c.id === chipId);
		if (
			found &&
			!parts.some((p) =>
				p.toLowerCase().includes(found.label.toLowerCase()),
			)
		) {
			parts.push(found.label);
		}
	}

	if (customAllergyNote.trim()) {
		parts.push(customAllergyNote.trim());
	}

	return parts.length > 0
		? `${parts.join(". ")}.`
		: CANONICAL_SOMATIC_HEALTHY_NORM_TEXT;
}

/**
 * Переключает соматический чип из SOMATIC_QUICK_CHIPS и пересчитывает состояние анкеты.
 */
export function toggleIntakeSomaticChip(
	state: IntakeSomaticQuestionnaireState,
	chipId: string,
): IntakeSomaticQuestionnaireState {
	const exists = state.selectedQuickChipIds.includes(chipId);
	const nextQuickChipIds = exists
		? state.selectedQuickChipIds.filter((id) => id !== chipId)
		: [...state.selectedQuickChipIds, chipId];

	const hasAnyPathology =
		state.selectedAllergenIds.length > 0 ||
		state.selectedStopFactorIds.length > 0 ||
		nextQuickChipIds.length > 0 ||
		Boolean(state.customAllergyNote.trim());

	return {
		...state,
		isHealthyNorm: !hasAnyPathology,
		selectedQuickChipIds: nextQuickChipIds,
		summaryAnamnesisTextRu: buildIntakeSomaticSummaryText(
			state.selectedAllergenIds,
			state.selectedStopFactorIds,
			nextQuickChipIds,
			state.customAllergyNote,
		),
	};
}

/**
 * Переключает стоматологический аллерген из DENTAL_ALLERGEN_CATALOG.
 */
export function toggleIntakeAllergen(
	state: IntakeSomaticQuestionnaireState,
	allergenId: string,
): IntakeSomaticQuestionnaireState {
	const exists = state.selectedAllergenIds.includes(allergenId);
	const nextAllergenIds = exists
		? state.selectedAllergenIds.filter((id) => id !== allergenId)
		: [...state.selectedAllergenIds, allergenId];

	const hasAnyPathology =
		nextAllergenIds.length > 0 ||
		state.selectedStopFactorIds.length > 0 ||
		state.selectedQuickChipIds.length > 0 ||
		Boolean(state.customAllergyNote.trim());

	return {
		...state,
		isHealthyNorm: !hasAnyPathology,
		selectedAllergenIds: nextAllergenIds,
		summaryAnamnesisTextRu: buildIntakeSomaticSummaryText(
			nextAllergenIds,
			state.selectedStopFactorIds,
			state.selectedQuickChipIds,
			state.customAllergyNote,
		),
	};
}

/**
 * Переключает соматический стоп-фактор из DENTAL_SOMATIC_STOP_FACTOR_CATALOG.
 */
export function toggleIntakeStopFactor(
	state: IntakeSomaticQuestionnaireState,
	factorId: string,
): IntakeSomaticQuestionnaireState {
	const exists = state.selectedStopFactorIds.includes(factorId);
	const nextStopFactorIds = exists
		? state.selectedStopFactorIds.filter((id) => id !== factorId)
		: [...state.selectedStopFactorIds, factorId];

	const hasAnyPathology =
		state.selectedAllergenIds.length > 0 ||
		nextStopFactorIds.length > 0 ||
		state.selectedQuickChipIds.length > 0 ||
		Boolean(state.customAllergyNote.trim());

	return {
		...state,
		isHealthyNorm: !hasAnyPathology,
		selectedStopFactorIds: nextStopFactorIds,
		summaryAnamnesisTextRu: buildIntakeSomaticSummaryText(
			state.selectedAllergenIds,
			nextStopFactorIds,
			state.selectedQuickChipIds,
			state.customAllergyNote,
		),
	};
}

export function IntakeSomaticCheckboxesGrid({
	state,
	onToggleQuickChip,
	onToggleAllergen,
	onToggleStopFactor,
	onApplyHealthyNorm,
}: IntakeSomaticCheckboxesGridProps) {
	return (
		<div
			className="space-y-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)]"
			data-testid="intake-somatic-checkboxes-grid"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<ShieldCheck
						size={16}
						className={
							state.isHealthyNorm
								? "text-[var(--ok-fg)] shrink-0"
								: "text-[var(--warn-fg)] shrink-0"
						}
					/>
					<span className="text-xs font-bold text-[var(--ink)]">
						Экспресс-анкета здоровья и аллергостатус:
					</span>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					aria-pressed={state.isHealthyNorm}
					onClick={onApplyHealthyNorm}
					className={`max-md:min-h-[44px] ${
						state.isHealthyNorm
							? "bg-[var(--ok-bg)] hover:opacity-90 text-[var(--ok-fg)] border-[var(--ok-fg)]/70"
							: "bg-[var(--paper)] text-[var(--ok-fg)] border-[var(--ok-fg)]/45"
					}`}
					data-testid="btn-intake-somatic-norm-one-click"
					leftIcon={<Check className="w-4 h-4 shrink-0 text-current" />}
				>
					<span>Соматически здоров / Норма</span>
				</DenteButton>
			</div>

			{/* Сетка быстрых переключателей соматических рисков и аллергий (>= 44x44px на мобильных) */}
			<div
				className="grid grid-cols-2 sm:grid-cols-4 gap-2"
				role="group"
				aria-label="Переключатели соматических патологий и аллергий"
			>
				{SOMATIC_QUICK_CHIPS.map((chip) => {
					const isSelected = state.selectedQuickChipIds.includes(chip.id);
					return (
						<DenteButton
							key={chip.id}
							type="button"
							variant="secondary"
							multiline
							aria-pressed={isSelected}
							onClick={() => onToggleQuickChip(chip.id)}
							className={`max-md:min-h-[44px] py-2 px-3 text-xs justify-between text-left ${
								isSelected
									? chip.riskLevel === "critical"
										? "bg-[var(--bad-bg)] hover:opacity-90 text-[var(--bad-fg)] border-[var(--bad-fg)]/70"
										: "bg-[var(--warn-bg)] hover:opacity-90 text-[var(--warn-fg)] border-[var(--warn-fg)]/70"
									: "bg-[var(--paper-soft)]"
							}`}
							data-testid={`intake-somatic-toggle-${chip.id}`}
							title={chip.label}
						>
							<span className="flex items-center justify-between gap-2 w-full min-w-0">
								<span className="leading-tight break-words">{chip.label}</span>
								{isSelected ? (
									<AlertTriangle className="w-3.5 h-3.5 shrink-0 text-current" />
								) : (
									<span className="w-3.5 h-3.5 rounded border border-[var(--line)] shrink-0" />
								)}
							</span>
						</DenteButton>
					);
				})}
			</div>

			{/* Дополнительные критические аллергены и стоп-факторы */}
			<div className="flex flex-wrap items-center gap-1.5 pt-1">
				{DENTAL_ALLERGEN_CATALOG.slice(0, 3).map((allergen) => {
					const isSelected = state.selectedAllergenIds.includes(allergen.id);
					return (
						<DenteButton
							key={allergen.id}
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={isSelected}
							onClick={() => onToggleAllergen(allergen.id)}
							className={`max-md:min-h-[44px] text-xs ${
								isSelected
									? "bg-[var(--bad-bg)] hover:opacity-90 text-[var(--bad-fg)] border-[var(--bad-fg)]/70"
									: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)]"
							}`}
							data-testid={`intake-allergen-toggle-${allergen.id}`}
							title={allergen.tradeNamesHint || allergen.name}
							leftIcon={isSelected ? <AlertTriangle className="w-3 h-3 shrink-0 text-current" /> : undefined}
						>
							<span>{allergen.name}</span>
						</DenteButton>
					);
				})}

				{DENTAL_SOMATIC_STOP_FACTOR_CATALOG.slice(0, 3).map((factor) => {
					const isSelected = state.selectedStopFactorIds.includes(factor.id);
					return (
						<DenteButton
							key={factor.id}
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={isSelected}
							onClick={() => onToggleStopFactor(factor.id)}
							className={`max-md:min-h-[44px] text-xs ${
								isSelected
									? "bg-[var(--warn-bg)] hover:opacity-90 text-[var(--warn-fg)] border-[var(--warn-fg)]/70"
									: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)]"
							}`}
							data-testid={`intake-stop-factor-toggle-${factor.id}`}
							title={factor.hint || factor.label}
							leftIcon={isSelected ? <AlertTriangle className="w-3 h-3 shrink-0 text-current" /> : undefined}
						>
							<span>{factor.shortBadge || factor.label}</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}

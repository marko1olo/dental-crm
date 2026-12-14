/**
 * apps/web/src/components/visit/anamnesisTab/AllergenChipItem.tsx
 *
 * Интерактивный чип аллергена с выбором типа клинической реакции (Мандат 8e).
 */

import React from "react";
import { Check, Plus } from "lucide-react";
import { ALLERGY_REACTIONS, type DentalAllergen } from "./types";
import { DenteButton, DenteSelect } from "../../ui";

export interface AllergenChipItemProps {
	readonly item: DentalAllergen;
	readonly isSelected: boolean;
	readonly currentReaction: string;
	readonly onToggle: () => void;
	readonly onReactionChange: (reaction: string) => void;
}

export const AllergenChipItem: React.FC<AllergenChipItemProps> = ({
	item,
	isSelected,
	currentReaction,
	onToggle,
	onReactionChange,
}) => {
	if (!isSelected) {
		return (
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onToggle}
				className="anamnesis-chip"
				title={item.tradeNamesHint}
				data-testid={`toggle-allergy-${item.id}`}
				leftIcon={<Plus className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
			>
				<span>{item.name}</span>
			</DenteButton>
		);
	}

	return (
		<div className="anamnesis-allergen-item">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onToggle}
				className="anamnesis-chip anamnesis-chip--active-danger"
				title={item.tradeNamesHint}
				data-testid={`toggle-allergy-${item.id}`}
				leftIcon={<Check className="w-3.5 h-3.5 shrink-0 text-[var(--danger)]" />}
			>
				<span>{item.name}</span>
			</DenteButton>
			<DenteSelect
				ariaLabel={`Тип реакции на ${item.name}`}
				value={currentReaction}
				options={ALLERGY_REACTIONS.map((reaction) => ({
					value: reaction,
					label: reaction,
				}))}
				onChange={onReactionChange}
				className="min-w-[140px]"
			/>
		</div>
	);
};

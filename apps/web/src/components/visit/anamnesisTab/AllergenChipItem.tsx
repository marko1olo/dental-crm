/**
 * apps/web/src/components/visit/anamnesisTab/AllergenChipItem.tsx
 *
 * Интерактивный чип аллергена с выбором типа клинической реакции (Мандат 8e).
 */

import React from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import { ALLERGY_REACTIONS, type DentalAllergen } from "./types";
import { DenteButton } from "../../ui";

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
			<div className="anamnesis-reaction-selector" title="Тип аллергической реакции">
				<span>{currentReaction}</span>
				<ChevronDown className="anamnesis-reaction-arrow" />
				<select
					value={currentReaction}
					onChange={(e) => onReactionChange(e.target.value)}
					className="anamnesis-reaction-select"
					title="Тип аллергической реакции"
					aria-label={`Тип реакции на ${item.name}`}
				>
					{ALLERGY_REACTIONS.map((reaction) => (
						<option
							key={reaction}
							value={reaction}
							className="text-[var(--ink)] bg-[var(--paper)]"
						>
							{reaction}
						</option>
					))}
				</select>
			</div>
		</div>
	);
};

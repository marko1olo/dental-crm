import React from "react";
import { AlertTriangle } from "lucide-react";
import type { ScheduleSuggestion } from "@dental/shared";
import { DenteButton } from "../../ui";

export function SuggestionsMenuSection({
	suggestions,
	onSelect,
}: {
	suggestions?: readonly ScheduleSuggestion[] | undefined;
	onSelect: (section: string) => void;
}) {
	if (!suggestions || suggestions.length === 0) return null;

	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--warning-ink)]">
				Рекомендации
			</div>
			{suggestions.map((suggestion) => (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					key={suggestion.id}
					className="justify-start text-left text-[var(--ink)] hover:bg-[var(--paper-hover,var(--paper-soft))]"
					role="menuitem"
					leftIcon={<AlertTriangle size={14} className="text-[var(--warn-fg,var(--amber))] shrink-0" />}
					onClick={() => onSelect(suggestion.section)}
				>
					{suggestion.title}
				</DenteButton>
			))}
		</>
	);
}

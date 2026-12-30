import React from "react";
import { DentalCrown } from "../../icons/DentalIcons.js";
import { PREPARATION_MARGIN_PRESETS } from "../orthopedicCatalogData.js";
import { DenteButton } from "../../ui/DenteButton.js";

export interface ZtlPrepMarginSelectorProps {
	readonly preparationMargin: string;
	readonly onSelectPreparationMargin: (marginId: string, marginLabel: string) => void;
}

export function ZtlPrepMarginSelector({
	preparationMargin,
	onSelectPreparationMargin,
}: ZtlPrepMarginSelectorProps) {
	return (
		<div className="mb-2.5 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] min-w-0 overflow-hidden" data-testid="prep-margin-section">
			<div className="flex flex-wrap items-center justify-between gap-1 mb-2">
				<div className="flex items-center gap-1.5 min-w-0">
					<DentalCrown size={15} className="text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)] truncate">
						Граница препарирования:
					</span>
				</div>
				<span className="text-[11px] text-[var(--ink-muted)] truncate">
					Тип уступа для прецизионного прилегания
				</span>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
				{PREPARATION_MARGIN_PRESETS.map((margin) => {
					const isSelected = preparationMargin === margin.id;
					return (
						<DenteButton
							key={margin.id}
							type="button"
							variant="ghost"
							size="md"
							onClick={() => onSelectPreparationMargin(margin.id, margin.labelRu)}
							className={`min-h-[48px] !h-auto p-2 rounded-lg text-xs font-bold text-left border flex flex-col items-stretch justify-between min-w-0 whitespace-normal [&>span]:flex [&>span]:flex-col [&>span]:gap-0.5 [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full ${
								isSelected
									? "bg-[var(--teal-soft)] border-[var(--teal-border)] text-[var(--ink)] ring-1 ring-[var(--teal-ring)] shadow-xs"
									: "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper-subtle)]"
							}`}
							data-testid={`prep-margin-${margin.id}`}
							title={margin.description}
						>
							<span className="text-xs font-bold text-[var(--ink)] leading-snug break-words">
								{margin.labelRu}
							</span>
							<span className="text-[11px] text-[var(--ink-muted)] font-mono leading-tight mt-1 font-normal">
								{margin.shortBadge}
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}

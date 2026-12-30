/**
 * @dental/web/components/hygiene/HygienePanelPresetsFooter.tsx
 *
 * Нижняя панель быстрых пресетов и Primary CTA («В дневник приёма»)
 * для калькулятора стоматологических индексов гигиены.
 * Мандаты: 8e (Автономия врача, 0 disabled), 8am (Ровно 1 Primary CTA).
 */

import React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface HygienePanelPresetsFooterProps {
	readonly onSetIdealOhis: () => void;
	readonly onSetGingivitisPreset: () => void;
	readonly onSetMildPeriodontitisPreset: () => void;
	readonly onSetPeriodontitisPreset: () => void;
	readonly onSetProHygienePreset: () => void;
	readonly onInsertToProtocol: () => void;
}

export const HygienePanelPresetsFooter: React.FC<HygienePanelPresetsFooterProps> = ({
	onSetIdealOhis,
	onSetGingivitisPreset,
	onSetMildPeriodontitisPreset,
	onSetPeriodontitisPreset,
	onSetProHygienePreset,
	onInsertToProtocol,
}) => {
	return (
		<div className="flex items-center gap-2 pt-1 border-t border-[var(--line-subtle)] text-xs flex-wrap">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="hygiene-preset-norm"
				onClick={onSetIdealOhis}
				className="h-auto px-2.5 py-1 rounded-md"
			>
				Норма (OHI-S 0.0)
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="hygiene-preset-gingivitis"
				onClick={onSetGingivitisPreset}
				className="h-auto px-2.5 py-1 rounded-md"
			>
				Гингивит
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="hygiene-preset-mild-periodontitis"
				onClick={onSetMildPeriodontitisPreset}
				className="h-auto px-2.5 py-1 rounded-md"
			>
				Пародонтит легкий
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="hygiene-preset-periodontitis"
				onClick={onSetPeriodontitisPreset}
				className="h-auto px-2.5 py-1 rounded-md"
			>
				Пародонтит
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="hygiene-preset-pro-hygiene"
				onClick={onSetProHygienePreset}
				className="h-auto px-2.5 py-1 rounded-md border-[var(--primary)]/40 bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold"
			>
				Профгигиена
			</DenteButton>

			{/* Primary CTA (Мандат 8e: НИКОГДА не disabled, Мандат 8am: ровно 1 Primary CTA) */}
			<DenteButton
				type="button"
				variant="primary"
				size="md"
				data-testid="hygiene-insert-to-protocol-btn"
				data-legacy-testid="hygiene-insert-to-043-btn"
				onClick={onInsertToProtocol}
				className="ml-auto px-3.5 py-1.5 text-xs font-bold rounded-lg shadow-xs min-h-[36px]"
			>
				В дневник приёма
			</DenteButton>
		</div>
	);
};

HygienePanelPresetsFooter.displayName = "HygienePanelPresetsFooter";

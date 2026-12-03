/**
 * PerioPresetActions.tsx — Быстрые клинические пресеты и макро-батчи челюстей пародонтологии.
 * Вынесено из PerioStudioModal в рамках декомпозиции по Мандату 8b (Sweet Spot 200–300 строк).
 */

import React from "react";
import { Check, Sparkles } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";

export interface PerioPresetActionsProps {
	readonly onSetAllIntact: () => void;
	readonly onApplyPreset: (presetId: string) => void;
	readonly onApplyUpperJawNorm: () => void;
	readonly onApplyLowerJawNorm: () => void;
	readonly onApplyZeroBop: () => void;
	readonly onApplyZeroCalculus: () => void;
}

export const PerioPresetActions: React.FC<PerioPresetActionsProps> = React.memo(({
	onSetAllIntact,
	onApplyPreset,
	onApplyUpperJawNorm,
	onApplyLowerJawNorm,
	onApplyZeroBop,
	onApplyZeroCalculus,
}) => {
	const [showMobileMacros, setShowMobileMacros] = React.useState(false);
	const secondaryPresetClass =
		"touch-manipulation min-h-[44px] min-w-[44px] sm:min-h-[36px] !h-auto sm:min-w-0 px-3 sm:px-2.5 py-2 sm:py-1.5 rounded-xl bg-[var(--paper)] text-[var(--ink)] font-medium text-xs sm:text-[11.5px] lg:text-xs border border-[var(--line)] hover:border-[var(--primary)] hover:bg-[var(--paper-soft)] flex items-center justify-start sm:justify-center gap-1.5 cursor-pointer transition-colors w-full sm:w-auto whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full";
	const pillClass =
		"dente-btn-pill touch-manipulation min-h-[44px] min-w-[44px] sm:min-h-[32px] !h-auto sm:min-w-0 px-3 sm:px-2.5 py-1.5 rounded-full bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] hover:border-[var(--primary)] font-medium text-xs sm:text-[11px] lg:text-xs cursor-pointer transition-colors flex items-center justify-center w-full sm:w-auto whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full";

	return (
		<div className="flex flex-col gap-1.5 sm:gap-2 p-2 sm:p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
			<div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onSetAllIntact}
					data-testid="perio-toolbar-norm-btn"
					data-preset-card="perio-preset-norm-card"
					className="col-span-2 sm:col-span-1 touch-manipulation min-h-[44px] min-w-[44px] sm:min-h-[36px] !h-auto sm:min-w-0 px-3 sm:px-2.5 py-1.5 rounded-xl text-[var(--ink)] font-semibold text-xs sm:text-[11.5px] lg:text-xs hover:border-[var(--primary)] justify-start sm:justify-center w-full sm:w-auto whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full"
				>
					<span data-testid="psr-all-intact-btn" className="flex items-center gap-1.5">
						<Check className="w-4 h-4 shrink-0" /> Здоровый пародонт (Норма)
						<span className="sr-only">Норма (PSR 0) Пародонт в норме</span>
					</span>
				</DenteButton>
				<div className={`${showMobileMacros ? "col-span-2 grid grid-cols-1 gap-1.5" : "hidden"} sm:contents`}>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onApplyPreset("gingivitis_express")}
					data-testid="psr-gingivitis-preset-btn"
					className={secondaryPresetClass}
				>
					Гингивит (PSR 1–2)
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onApplyPreset("pro_hygiene_express")}
					data-testid="perio-toolbar-prophy-btn"
					className={secondaryPresetClass}
				>
					<span data-testid="psr-hygiene-preset-btn" className="flex items-center gap-1.5">
						<Sparkles className="w-4 h-4 shrink-0" /> Профгигиена УЗ + порошковая полировка
					</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onApplyPreset("periodontitis_mild_express")}
					data-testid="psr-periodontitis-preset-btn"
					className={secondaryPresetClass}
				>
					Пародонтит легкий (PSR 2–3)
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onApplyPreset("periodontitis_severe_express")}
					data-testid="perio-preset-severe-btn"
					className={secondaryPresetClass}
				>
					Пародонтит тяжелый (6-8 мм)
				</DenteButton>
				</div>
			</div>
			<div className="sm:hidden border-t border-[var(--line)]/60 pt-1">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setShowMobileMacros((prev) => !prev)}
					className="w-full px-3 min-h-[44px] text-xs font-semibold text-[var(--primary)] [&>span]:flex [&>span]:w-full [&>span]:items-center [&>span]:justify-between [&>span]:gap-2 [&>span]:whitespace-normal"
				>
					<span>Пресеты и быстрый выбор (8)</span>
					<span className="shrink-0">{showMobileMacros ? "Скрыть" : "Показать"}</span>
				</DenteButton>
				{showMobileMacros && (
					<div className="grid grid-cols-2 gap-1.5 pt-1 text-xs">
						<DenteButton type="button" variant="secondary" size="sm" onClick={onApplyUpperJawNorm} className={pillClass}>✓ ВЧ 1–2 мм</DenteButton>
						<DenteButton type="button" variant="secondary" size="sm" onClick={onApplyLowerJawNorm} className={pillClass}>✓ НЧ 1–2 мм</DenteButton>
						<DenteButton type="button" variant="secondary" size="sm" onClick={onApplyZeroBop} className={pillClass}>✓ BOP 0%</DenteButton>
						<DenteButton type="button" variant="secondary" size="sm" onClick={onApplyZeroCalculus} className={`${pillClass} [&>span]:overflow-visible [&>span]:whitespace-normal`}>✓ Без налета и камня</DenteButton>
					</div>
				)}
			</div>
			<div className="hidden sm:flex sm:flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--line)]/60 text-xs">
				<span className="text-[11px] text-[var(--muted)] font-semibold shrink-0">Быстрый выбор:</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyUpperJawNorm}
					data-testid="perio-macro-upper-jaw-btn"
					className={pillClass}
				>
					✓ ВЧ 1–2 мм
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyLowerJawNorm}
					data-testid="perio-macro-lower-jaw-btn"
					className={pillClass}
				>
					✓ НЧ 1–2 мм
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyZeroBop}
					data-testid="perio-macro-zero-bop-btn"
					className={pillClass}
				>
					✓ BOP 0%
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyZeroCalculus}
					data-testid="perio-macro-zero-calculus-btn"
					className={`${pillClass} [&>span]:overflow-visible [&>span]:whitespace-normal`}
				>
					✓ Без налета и камня
				</DenteButton>
			</div>
		</div>
	);
});

PerioPresetActions.displayName = "PerioPresetActions";

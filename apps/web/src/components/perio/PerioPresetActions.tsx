/**
 * PerioPresetActions.tsx — Быстрые клинические пресеты и макро-батчи челюстей пародонтологии.
 * Вынесено из PerioStudioModal в рамках декомпозиции по Мандату 8b (Sweet Spot 200–300 строк).
 */

import React from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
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
	const [showRefinements, setShowRefinements] = React.useState(false);

	return (
		<div className="flex flex-col gap-2">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onSetAllIntact}
						data-testid="perio-toolbar-norm-btn"
						data-preset-card="perio-preset-norm-card"
						leftIcon={<Check className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
						className="max-md:min-h-[44px] font-medium"
					>
						<span data-testid="psr-all-intact-btn">
							Норма (здоров)
							<span className="sr-only">Здоровый пародонт (Норма) PSR 0</span>
						</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset("gingivitis_express")}
						data-testid="psr-gingivitis-preset-btn"
						className="max-md:min-h-[44px]"
					>
						Гингивит
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset("pro_hygiene_express")}
						data-testid="perio-toolbar-prophy-btn"
						className="max-md:min-h-[44px]"
					>
						<span data-testid="psr-hygiene-preset-btn">Профгигиена</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset("periodontitis_mild_express")}
						data-testid="psr-periodontitis-preset-btn"
						className="max-md:min-h-[44px]"
					>
						Пародонтит
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setShowRefinements((prev) => !prev)}
					rightIcon={showRefinements ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
					className="text-xs text-[var(--ink-muted)] max-md:min-h-[44px]"
				>
					Уточнить по челюстям
				</DenteButton>
			</div>

			<div className={showRefinements ? "flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--line)]/60" : "hidden"}>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onApplyPreset("periodontitis_severe_express")}
					data-testid="perio-preset-severe-btn"
					className="max-md:min-h-[44px]"
				>
					Пародонтит тяжёлый
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyUpperJawNorm}
					data-testid="perio-macro-upper-jaw-btn"
					className="max-md:min-h-[44px]"
				>
					Верхняя челюсть: норма
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyLowerJawNorm}
					data-testid="perio-macro-lower-jaw-btn"
					className="max-md:min-h-[44px]"
				>
					Нижняя челюсть: норма
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyZeroBop}
					data-testid="perio-macro-zero-bop-btn"
					className="max-md:min-h-[44px]"
				>
					Без кровоточивости
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onApplyZeroCalculus}
					data-testid="perio-macro-zero-calculus-btn"
					className="max-md:min-h-[44px]"
				>
					Без налёта и камня
				</DenteButton>
			</div>
		</div>
	);
});

PerioPresetActions.displayName = "PerioPresetActions";

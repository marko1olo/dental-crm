/**
 * StudioModalFooter.tsx — Подвал студии планов лечения (SSOT).
 * Мандат 8am: РОВНО ОДНА Primary CTA кнопка #0d9488 на видимый экран.
 * Мандат 8e: Кнопка сохранения черновика и кнопка утверждения НИКОГДА не disabled.
 */

import React from "react";
import { CheckCircle2, Save } from "lucide-react";
import { formatRubles } from "../treatmentPlanTypes";
import { DenteButton } from "../../ui/DenteButton";

export interface StudioModalFooterProps {
	readonly sanitizedActiveTitle: string;
	readonly activeTierTotalRub: number;
	readonly handleSaveDraft: () => void;
	readonly handleApprove: () => void;
	readonly isCompactMobile?: boolean | undefined;
}

export const StudioModalFooter: React.FC<StudioModalFooterProps> = ({
	sanitizedActiveTitle,
	activeTierTotalRub,
	handleSaveDraft,
	handleApprove,
	isCompactMobile = false,
}) => {

	return (
		<footer className="tp-studio-footer relative z-10 flex items-center justify-between flex-wrap gap-2 sm:gap-3 px-3 sm:px-6 py-2 sm:py-2.5 pb-[max(10px,env(safe-area-inset-bottom))] bg-[var(--paper)] text-[var(--ink)] border-t border-[var(--line)] shrink-0">
			<div className="flex flex-col min-w-0">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)] block">Выбранный вариант:</span>
				<span className="text-sm sm:text-lg font-black text-[var(--ink)] truncate">«{sanitizedActiveTitle}» — {formatRubles(activeTierTotalRub)}</span>
			</div>

			<div className="flex items-center gap-2 w-full sm:w-auto">
				{/* Сохранить черновик в любой момент без блокировок (Мандат 8e) */}
				<DenteButton
					variant="secondary"
					size="md"
					onClick={handleSaveDraft}
					className="max-md:min-h-[44px]"
					title="Сохранить черновик плана в карту пациента"
					data-testid="save-draft-btn"
					leftIcon={<Save className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />}
				>
					<span>{isCompactMobile ? "Черновик" : "Сохранить черновик"}</span>
				</DenteButton>

				{/* ЕДИНСТВЕННЫЙ PRIMARY CTA КНОПКА ПО МАНДАТУ 8am (ВСЕГДА АКТИВНА, ДИЗАБЛИТЬ ЗАПРЕЩЕНО) */}
				<DenteButton
					variant="primary"
					size="lg"
					onClick={handleApprove}
					className="tp-primary-cta-btn min-h-[52px] sm:min-h-[48px] flex-1 sm:flex-initial w-full sm:w-auto px-3 sm:px-8 whitespace-nowrap"
					data-testid="approve-treatment-plan-btn"
					leftIcon={<CheckCircle2 className="w-5 h-5 shrink-0" />}
				>
					<span>
						{isCompactMobile
							? `Утвердить · ${formatRubles(activeTierTotalRub)}`
							: `Утвердить выбранный план («${sanitizedActiveTitle}»)`}
					</span>
				</DenteButton>
			</div>
		</footer>
	);
};

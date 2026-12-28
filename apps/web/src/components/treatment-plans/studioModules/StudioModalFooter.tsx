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
	readonly hasItems?: boolean | undefined;
	readonly isCompactMobile?: boolean | undefined;
}

export const StudioModalFooter: React.FC<StudioModalFooterProps> = ({
	sanitizedActiveTitle,
	activeTierTotalRub,
	handleSaveDraft,
	handleApprove,
	hasItems,
	isCompactMobile = false,
}) => {
	const isEmptyPlan = hasItems === undefined ? activeTierTotalRub <= 0 : !hasItems;

	return (
		<footer className="tp-studio-footer w-full relative z-10 flex items-center justify-between flex-wrap gap-1.5 sm:gap-3 text-[var(--ink)]">
			<div className="flex flex-row sm:flex-col items-baseline sm:items-start justify-between sm:justify-start gap-2 sm:gap-0 min-w-0 w-full sm:w-auto">
				{isEmptyPlan ? (
					<span
						className="text-xs sm:text-sm font-medium text-[var(--ink-muted)]"
						data-testid="studio-footer-empty-hint"
					>
						План пока пуст
					</span>
				) : (
					<>
						<span className="text-[11px] font-semibold text-[var(--ink-muted)] shrink-0">Выбранный вариант:</span>
						<span className="text-sm sm:text-lg font-black text-[var(--ink)] truncate">«{sanitizedActiveTitle}» — {formatRubles(activeTierTotalRub)}</span>
					</>
				)}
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
					className="tp-primary-cta-btn min-h-[48px] flex-1 sm:flex-initial w-full sm:w-auto px-3 sm:px-8 whitespace-nowrap"
					data-testid="approve-treatment-plan-btn"
					leftIcon={<CheckCircle2 className="w-5 h-5 shrink-0" />}
				>
					<span>Утвердить план</span>
				</DenteButton>
			</div>
		</footer>
	);
};

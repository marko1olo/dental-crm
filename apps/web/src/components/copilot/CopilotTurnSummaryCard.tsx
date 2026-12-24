/**
 * CopilotTurnSummaryCard.tsx — Компактная структурированная карточка итога работы ассистента
 * (08S §13: Выводы · Результаты · Требует внимания · Источники · Следующие шаги).
 *
 * Инварианты UX (8am, 8ba, Mobile HIG):
 * - 0px шума: если сводка пуста — возвращает null.
 * - Ровно 1 Primary CTA на экране: внутри карточки только Secondary / Ghost элементы.
 * - Без тройных заборов рамок на 390×844: мягкий фон `var(--paper-soft)` + тонкие разделители.
 * - Тач-цели `>= 44×44px` на мобильных (`max-md:min-h-[44px]`), `0px` горизонтального скролла.
 */

import React from "react";
import type { AgentTurnSummary } from "@dental/shared";
import { AlertTriangle, ArrowRight, CheckCircle2, FileText, Sparkles } from "lucide-react";
import { DenteButton } from "../ui/index.js";

export interface CopilotTurnSummaryCardProps {
	summary?: AgentTurnSummary | null | undefined;
	onSelectNextStep?: ((prompt: string) => void) | undefined;
}

export function hasVisibleTurnSummaryContent(
	summary?: AgentTurnSummary | null | undefined,
): summary is AgentTurnSummary {
	if (!summary) return false;
	return Boolean(
		(summary.findings && summary.findings.length > 0) ||
			(summary.results && summary.results.length > 0) ||
			(summary.attention && summary.attention.length > 0) ||
			(summary.sources && summary.sources.length > 0) ||
			(summary.nextSteps && summary.nextSteps.length > 0),
	);
}

export const CopilotTurnSummaryCard: React.FC<CopilotTurnSummaryCardProps> = ({
	summary,
	onSelectNextStep,
}) => {
	if (!hasVisibleTurnSummaryContent(summary)) {
		return null;
	}

	const findings = summary.findings ?? [];
	const results = summary.results ?? [];
	const attention = summary.attention ?? [];
	const sources = summary.sources ?? [];
	const nextSteps = summary.nextSteps ?? [];

	return (
		<section
			className="mt-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] max-md:border-0 divide-y divide-[var(--line)] overflow-hidden text-xs min-w-0"
			data-testid="copilot-turn-summary-card"
			aria-label="Итог работы ассистента"
		>
			{findings.length > 0 && (
				<div className="px-3 py-2.5 space-y-1.5 min-w-0" data-testid="copilot-summary-findings">
					<div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-muted)]">
						<Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text,var(--primary))]" aria-hidden="true" />
						<span>Выводы</span>
					</div>
					<ul className="space-y-1 list-none m-0 p-0">
						{findings.map((item, idx) => (
							<li key={`f-${idx}`} className="flex items-start gap-2 text-[var(--ink)] leading-snug break-words min-w-0">
								<span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[var(--ink-muted)]/60 shrink-0" aria-hidden="true" />
								<span className="min-w-0 flex-1 break-words">{item}</span>
							</li>
						))}
					</ul>
				</div>
			)}

			{results.length > 0 && (
				<div className="px-3 py-2.5 space-y-1.5 min-w-0" data-testid="copilot-summary-results">
					<div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-muted)]">
						<CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
						<span>Результаты</span>
					</div>
					<ul className="space-y-1 list-none m-0 p-0">
						{results.map((item, idx) => (
							<li key={`r-${idx}`} className="flex items-start gap-2 text-[var(--ink)] leading-snug break-words min-w-0">
								<CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
								<span className="min-w-0 flex-1 break-words font-mono-safe tabular-nums">{item}</span>
							</li>
						))}
					</ul>
				</div>
			)}

			{attention.length > 0 && (
				<div
					className="px-3 py-2.5 space-y-1.5 bg-[var(--warn-soft)]/50 min-w-0"
					data-testid="copilot-summary-attention"
				>
					<div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--warn)]">
						<AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--warn)]" aria-hidden="true" />
						<span>Требует внимания</span>
					</div>
					<ul className="space-y-1 list-none m-0 p-0">
						{attention.map((item, idx) => (
							<li key={`a-${idx}`} className="flex items-start gap-2 text-[var(--ink)] leading-snug break-words min-w-0">
								<span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[var(--warn)] shrink-0" aria-hidden="true" />
								<span className="min-w-0 flex-1 break-words">{item}</span>
							</li>
						))}
					</ul>
				</div>
			)}

			{sources.length > 0 && (
				<div className="px-3 py-2 flex items-center gap-1.5 flex-wrap min-w-0" data-testid="copilot-summary-sources">
					<span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ink-muted)] mr-1 shrink-0">
						<FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
						<span>Источники:</span>
					</span>
					{sources.map((src, idx) => (
						<span
							key={`s-${idx}`}
							className="px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-[11px] text-[var(--ink-muted)] break-words max-w-full"
						>
							{src}
						</span>
					))}
				</div>
			)}

			{nextSteps.length > 0 && (
				<div className="px-3 py-2.5 space-y-1.5 min-w-0" data-testid="copilot-summary-next-steps">
					<div className="text-[11px] font-semibold text-[var(--ink-muted)]">
						Следующие шаги
					</div>
					<div className="flex flex-wrap gap-1.5 min-w-0">
						{nextSteps.map((step, idx) => (
							<DenteButton
								key={`n-${idx}`}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onSelectNextStep?.(step)}
								className="h-auto min-h-8 max-md:min-h-[44px] py-1.5 px-2.5 rounded-lg text-xs font-medium text-left whitespace-normal break-words max-w-full"
								rightIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />}
								data-testid="copilot-summary-next-step-btn"
							>
								{step}
							</DenteButton>
						))}
					</div>
				</div>
			)}
		</section>
	);
};

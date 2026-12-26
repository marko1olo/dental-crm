/**
 * CopilotExecutedStepsSummary.tsx — Компактная сворачиваемая сводка выполненных
 * шагов ассистента над готовым ответом в ленте диалога.
 */

import React, { useState } from "react";
import {
	AlertTriangle,
	ArrowUpRight,
	BarChart3,
	Calendar,
	CheckCircle2,
	ChevronDown,
	MessageSquareText,
	Monitor,
	Receipt,
	Settings,
	ShieldAlert,
	Smartphone,
	Sparkles,
	Stethoscope,
} from "lucide-react";
import { DenteButton } from "../ui/index.js";
import {
	type CopilotLiveStep,
	type CopilotToolCategory,
	formatStepDurationRu,
	formatStepsCountRu,
} from "./copilotToolHumanLabels";

export interface CopilotExecutedStepsSummaryProps {
	steps: readonly CopilotLiveStep[];
	showTechnicalKeys?: boolean | undefined;
	defaultExpanded?: boolean | undefined;
	onDeepLinkClick?: ((target: string) => void) | undefined;
}

export function renderCopilotCategoryIcon(category: CopilotToolCategory): React.ReactNode {
	const iconProps = { className: "w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]", "aria-hidden": true as const };
	switch (category) {
		case "clinical":
			return <Stethoscope {...iconProps} />;
		case "schedule":
			return <Calendar {...iconProps} />;
		case "finance":
			return <Receipt {...iconProps} />;
		case "settings":
			return <Settings {...iconProps} />;
		case "desktop":
			return <Monitor {...iconProps} />;
		case "mobile":
			return <Smartphone {...iconProps} />;
		case "analytics":
			return <BarChart3 {...iconProps} />;
		default:
			return <Sparkles {...iconProps} />;
	}
}

function formatAwaitingStepLabel(step: CopilotLiveStep): string {
	const base = step.labelInProgressRu.replace(/\.+$/, "").trim();
	const normalized = base
		.replace(/^Обновляю(?![\p{L}\p{N}_])/iu, "Обновление")
		.replace(/^Создаю(?![\p{L}\p{N}_])/iu, "Создание")
		.replace(/^Удаляю(?![\p{L}\p{N}_])/iu, "Удаление")
		.replace(/^Записываю(?![\p{L}\p{N}_])/iu, "Запись")
		.replace(/^Оформляю(?![\p{L}\p{N}_])/iu, "Оформление")
		.replace(/^Отправляю(?![\p{L}\p{N}_])/iu, "Отправка")
		.replace(/^Применяю(?![\p{L}\p{N}_])/iu, "Применение");
	return normalized || step.labelDoneRu;
}

export const CopilotExecutedStepsSummary: React.FC<CopilotExecutedStepsSummaryProps> = ({
	steps,
	showTechnicalKeys = false,
	defaultExpanded = false,
	onDeepLinkClick,
}) => {
	const [expanded, setExpanded] = useState(defaultExpanded);

	if (steps.length === 0) return null;

	const toolSteps = steps.filter((s) => s.kind !== "note");
	const countedSteps = toolSteps.length > 0 ? toolSteps : steps;

	const totalDurationMs = countedSteps.reduce(
		(acc, step) => acc + (typeof step.durationMs === "number" && step.durationMs > 0 ? step.durationMs : 0),
		0,
	);
	const totalDurationLabel =
		totalDurationMs >= 1000 || (showTechnicalKeys && totalDurationMs > 0)
			? formatStepDurationRu(totalDurationMs)
			: null;
	const hasErrors = countedSteps.some((s) => s.status === "error");
	const awaitingCount = countedSteps.filter((s) => s.status === "awaiting_confirm").length;
	const baseSummary =
		awaitingCount > 0
			? `Шагов: ${countedSteps.length} · ждут подтверждения: ${awaitingCount}`
			: `Выполнено ${formatStepsCountRu(countedSteps.length)}`;
	const summaryTitle = totalDurationLabel
		? `${baseSummary} · ${totalDurationLabel}`
		: baseSummary;

	return (
		<div
			className="mb-2.5 rounded-xl border border-[var(--line)] max-md:border-0 bg-[var(--paper-soft)] overflow-hidden"
			data-testid="copilot-executed-steps-summary"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => setExpanded((prev) => !prev)}
				className="w-full min-h-8 h-auto py-1.5 max-md:min-h-[44px] px-2.5 justify-between gap-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--paper)]/70 rounded-none"
				aria-expanded={expanded}
				data-testid="copilot-executed-steps-toggle"
			>
				<span className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-left">
					{hasErrors ? (
						<AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--danger)]" aria-hidden="true" />
					) : awaitingCount > 0 ? (
						<ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[var(--warn)]" aria-hidden="true" />
					) : (
						<CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
					)}
					<span className="whitespace-normal break-words leading-snug font-mono-safe tabular-nums">
						{summaryTitle}
					</span>
				</span>
				<ChevronDown
					className={`w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)] transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
					aria-hidden="true"
				/>
			</DenteButton>

			{expanded && (
				<ol
					className="border-t border-[var(--line)] divide-y divide-[var(--line)]/60 list-none m-0 p-0"
					data-testid="copilot-executed-steps-list"
				>
					{steps.map((step) => {
						if (step.kind === "note") {
							const noteText = step.narrationRu || step.labelDoneRu;
							return (
								<li
									key={step.id}
									className="flex items-start gap-2 px-2.5 py-2 text-xs text-[var(--ink-muted)]"
									data-testid="copilot-executed-step-note"
									data-step-kind="note"
								>
									<MessageSquareText className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--primary-text,var(--primary))]" aria-hidden="true" />
									<span className="min-w-0 flex-1 leading-snug break-words">{noteText}</span>
								</li>
							);
						}

						const stepDuration =
							(typeof step.durationMs === "number" && step.durationMs >= 1000) ||
							(showTechnicalKeys && typeof step.durationMs === "number" && step.durationMs > 0)
								? formatStepDurationRu(step.durationMs)
								: null;
						const outcome = step.outcome;
						const label =
							step.status === "running"
								? step.narrationRu || step.labelInProgressRu
								: step.status === "awaiting_confirm"
									? outcome?.whatDoneRu || formatAwaitingStepLabel(step)
									: outcome?.whatDoneRu || step.labelDoneRu;
						const intentSubText =
							step.narrationRu &&
							step.narrationRu.trim().toLowerCase() !== label.trim().toLowerCase()
								? step.narrationRu
								: null;
						const subText =
							!outcome &&
							step.resultSummaryRu &&
							step.resultSummaryRu.trim().toLowerCase() !== label.trim().toLowerCase()
								? step.resultSummaryRu
								: !outcome && step.status === "awaiting_confirm"
									? "Ожидает подтверждения врача"
									: null;
						const deepLink = outcome?.deepLink;

						return (
							<li
								key={step.id}
								className="flex items-start gap-2 px-2.5 py-2 text-xs"
								data-step-status={step.status}
							>
								<span className="mt-0.5 shrink-0" aria-hidden="true">
									{step.status === "error" ? (
										<AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)]" />
									) : step.status === "awaiting_confirm" ? (
										<ShieldAlert className="w-3.5 h-3.5 text-[var(--warn)]" />
									) : (
										<CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)]" />
									)}
								</span>
								<span className="mt-0.5 shrink-0">{renderCopilotCategoryIcon(step.category)}</span>
								<div className="min-w-0 flex-1 space-y-1">
									<div className="text-[var(--ink)] font-medium leading-snug break-words">{label}</div>
									{intentSubText && (
										<div className="text-[11px] text-[var(--ink-muted)] leading-snug break-words">
											{intentSubText}
										</div>
									)}
									{subText && (
										<div className="text-[11px] text-[var(--ink-muted)] leading-snug break-words">
											{subText}
										</div>
									)}
									{outcome?.diff && (outcome.diff.before || outcome.diff.after) && (
										<div
											className="text-[11px] font-medium text-[var(--ink-muted)] leading-snug break-words"
											data-testid="copilot-step-diff"
										>
											{outcome.diff.before && outcome.diff.after
												? `${outcome.diff.before} → ${outcome.diff.after}`
												: outcome.diff.after || outcome.diff.before}
										</div>
									)}
									{outcome?.chips && outcome.chips.length > 0 && (
										<div className="flex flex-wrap gap-1 pt-0.5" data-testid="copilot-step-chips">
											{outcome.chips.map((chip, chipIdx) => (
												<span
													key={`${step.id}-chip-${chipIdx}`}
													className="px-1.5 py-0.5 rounded-md bg-[var(--paper)] text-[11px] text-[var(--ink)] font-mono-safe tabular-nums"
												>
													{chip}
												</span>
											))}
										</div>
									)}
									{outcome?.priceBasisRu && (
										<div className="text-[11px] text-[var(--ink-muted)] leading-snug break-words">
											{outcome.priceBasisRu}
										</div>
									)}
									{outcome?.warnings && outcome.warnings.length > 0 && (
										<div className="text-[11px] text-[var(--warn)] leading-snug break-words">
											{outcome.warnings.join(" · ")}
										</div>
									)}
									{deepLink && onDeepLinkClick && (
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => onDeepLinkClick(deepLink.target)}
											className="h-6 max-md:min-h-[44px] px-1.5 -ml-1.5 text-[11px] font-medium text-[var(--primary-text,var(--primary))]"
											rightIcon={<ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />}
											data-testid="copilot-step-deeplink"
										>
											{deepLink.label}
										</DenteButton>
									)}
									{showTechnicalKeys && step.technicalCode && (
										<details className="mt-1">
											<summary className="text-[10px] text-[var(--ink-muted)] cursor-pointer select-none">
												Технический код
											</summary>
											<div className="mt-0.5 font-mono text-[10px] text-[var(--ink-muted)] break-all">
												{step.technicalCode}
											</div>
										</details>
									)}
								</div>
								{stepDuration && (
									<span className="font-mono tabular-nums text-[11px] text-[var(--ink-muted)] shrink-0 mt-0.5">
										{stepDuration}
									</span>
								)}
							</li>
						);
					})}
				</ol>
			)}
		</div>
	);
};

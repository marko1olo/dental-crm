/**
 * CopilotThinkingIndicator.tsx — Карточка живой работы ассистента:
 * честный статус, пошаговая лента реальных действий, таймер и кнопка остановки.
 */

import React, { useEffect, useState } from "react";
import {
	AlertTriangle,
	ArrowUpRight,
	Check,
	CheckCircle2,
	ChevronDown,
	Loader2,
	MessageSquareText,
	ShieldAlert,
	Square,
} from "lucide-react";
import { DenteButton } from "../ui/index.js";
import { renderCopilotCategoryIcon } from "./CopilotExecutedStepsSummary";
import {
	type CopilotLiveStep,
	formatStepDurationRu,
	resolveToolHumanLabel,
	sanitizeHumanStepText,
} from "./copilotToolHumanLabels";

export type ClinicalPhaseType = "thinking" | "tool_call" | "synthesis";

export interface CopilotThinkingIndicatorProps {
	isThinking: boolean;
	activeTooth?: number | null | undefined;
	icd10Code?: string | null | undefined;
	thoughtProcess?: string | undefined;
	thoughtLog?: string | undefined;
	speedMode?: "turbo" | "deep_reasoning" | undefined;
	showThinkingProcess?: boolean | undefined;
	currentToolName?: string | null | undefined;
	phaseOverride?: string | null | undefined;
	liveSteps?: readonly CopilotLiveStep[] | undefined;
	onStop?: (() => void) | undefined;
	onDeepLinkClick?: ((target: string) => void) | undefined;
	showTechnicalKeys?: boolean | undefined;
}

const DEFAULT_IDLE_STATUS = "Анализирую запрос и контекст экрана...";
const LEGACY_PLACEHOLDER_THOUGHT = "Анализ клинического контекста...";

export function getClinicalThinkingPhase(
	elapsed: number,
	includeSeconds = false,
	toolName?: string | null,
	phaseOverride?: string | null,
	thoughtProcess?: string | null,
): string {
	let label = DEFAULT_IDLE_STATUS;
	if (toolName && toolName.trim().length > 0) {
		label = resolveToolHumanLabel(toolName).inProgressRu;
	} else if (phaseOverride && phaseOverride.trim().length > 0) {
		const sanitized = sanitizeHumanStepText(phaseOverride);
		label = sanitized || DEFAULT_IDLE_STATUS;
	} else if (thoughtProcess && thoughtProcess.trim().length > 0) {
		const trimmed = thoughtProcess.trim();
		if (trimmed !== LEGACY_PLACEHOLDER_THOUGHT) {
			const firstLine = trimmed.split("\n").find((line) => line.trim().length > 0)?.trim();
			if (firstLine) {
				label = firstLine.length > 110 ? `${firstLine.slice(0, 107)}...` : firstLine;
			}
		}
	}
	return includeSeconds && elapsed > 0 ? `${label} (${elapsed.toFixed(1)} с)` : label;
}

export function CopilotThinkingIndicator({
	isThinking,
	activeTooth,
	icd10Code,
	thoughtProcess,
	thoughtLog,
	speedMode = "turbo",
	showThinkingProcess = true,
	currentToolName,
	phaseOverride,
	liveSteps,
	onStop,
	onDeepLinkClick,
	showTechnicalKeys = false,
}: CopilotThinkingIndicatorProps) {
	const resolvedThought = thoughtLog || thoughtProcess || DEFAULT_IDLE_STATUS;
	const [elapsedMs, setElapsedMs] = useState(0);
	const [isExpanded, setIsExpanded] = useState(false);

	useEffect(() => {
		if (!isThinking) {
			setElapsedMs(0);
			return;
		}
		const start = performance.now();
		const isLowSpec =
			typeof document !== "undefined" &&
			document.documentElement.classList.contains("low-spec-mode");
		const tickMs = isLowSpec ? 500 : 250;
		const timerId = setInterval(() => {
			setElapsedMs(Math.round(performance.now() - start));
		}, tickMs);
		return () => clearInterval(timerId);
	}, [isThinking]);

	if (!isThinking) return null;

	const elapsedSec = elapsedMs / 1000;
	const durationText = `${elapsedSec.toFixed(1)} с`;

	const effectiveSteps: readonly CopilotLiveStep[] =
		liveSteps && liveSteps.length > 0
			? liveSteps
			: currentToolName && currentToolName.trim().length > 0
				? [
						(() => {
							const meta = resolveToolHumanLabel(currentToolName);
							return {
								id: `live-fallback-${currentToolName}`,
								toolName: currentToolName,
								category: meta.category,
								labelInProgressRu: meta.inProgressRu,
								labelDoneRu: meta.doneRu,
								status: "running" as const,
								startedAtMs: 0,
								...(meta.technicalCode ? { technicalCode: meta.technicalCode } : {}),
							};
						})(),
					]
				: [];

	const toolSteps = effectiveSteps.filter((s) => s.kind !== "note");
	const activeRunningStep =
		[...toolSteps].reverse().find((s) => s.status === "running" || s.status === "awaiting_confirm") ??
		null;
	const doneStepsCount = toolSteps.filter((s) => s.status === "done").length;
	const latestNoteStep =
		[...effectiveSteps].reverse().find((s) => s.kind === "note") ?? null;

	const headlineLabel = activeRunningStep
		? activeRunningStep.status === "awaiting_confirm"
			? `Ожидает подтверждения: ${(activeRunningStep.outcome?.whatDoneRu || activeRunningStep.labelDoneRu).toLowerCase()}`
			: activeRunningStep.narrationRu || activeRunningStep.labelInProgressRu
		: latestNoteStep?.narrationRu ||
			latestNoteStep?.labelDoneRu ||
			getClinicalThinkingPhase(elapsedSec, false, currentToolName, phaseOverride, thoughtProcess);

	const hasContextBadges = Boolean(activeTooth || icd10Code);
	const hasReasoningDetail =
		Boolean(thoughtLog && thoughtLog.trim().length > 0) ||
		Boolean(thoughtProcess && thoughtProcess.trim().length > 0 && thoughtProcess.trim() !== LEGACY_PLACEHOLDER_THOUGHT);

	return (
		<div
			className="copilot-live-card copilot-thinking-card my-2 rounded-xl overflow-hidden shadow-xs text-xs"
			data-testid="copilot-thinking-indicator"
			role="status"
			aria-live="polite"
		>
			<div className="copilot-agent-shimmer-bar" aria-hidden="true" />

			<div className="px-3 py-2.5 flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 bg-[var(--paper-soft)]">
				<div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
					<span className="copilot-agent-pulse-wrap mt-0.5 sm:mt-0" aria-hidden="true">
						<span className="copilot-agent-pulse-ring" />
						<span className="copilot-agent-pulse-dot" />
					</span>

					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)] leading-snug">
							<span className="line-clamp-2 break-words">{headlineLabel}</span>
							<span
								className="copilot-agent-cursor inline-block w-1.5 h-3.5 bg-[var(--primary)] rounded-[1px] shrink-0"
								data-testid="copilot-thinking-cursor"
								aria-hidden="true"
							/>
						</div>

						<div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--ink-muted)]">
							{toolSteps.length > 0 ? (
								<span className="break-words">
									{activeRunningStep
										? `Шаг ${Math.min(doneStepsCount + 1, toolSteps.length)} из ${toolSteps.length}`
										: `Выполнено шагов: ${doneStepsCount}`}
								</span>
							) : (
								<span className="break-words">
									{speedMode === "deep_reasoning"
										? "Консилиум · Печатает"
										: "Ассистент работает · Печатает"}
								</span>
							)}
						</div>
					</div>
				</div>

				<div className={`flex items-center gap-1.5 shrink-0 ${onStop ? "max-sm:w-full max-sm:justify-between" : ""}`}>
					<span
						className="font-mono tabular-nums text-[11px] text-[var(--ink-muted)] px-1.5 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)]"
						data-testid="copilot-thinking-timer"
					>
						{durationText}
					</span>

					{onStop && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onStop}
							className="h-7 px-2.5 max-md:min-h-[44px] max-md:min-w-[44px] max-md:px-3.5 rounded-lg text-xs"
							leftIcon={<Square className="w-3 h-3 shrink-0 fill-current" aria-hidden="true" />}
							data-testid="copilot-stop-stream-btn"
						>
							Остановить
						</DenteButton>
					)}
				</div>
			</div>

			{effectiveSteps.length > 0 && (
				<ol
					className="px-3 py-2 border-t border-[var(--line)] bg-[var(--paper)] space-y-1.5 list-none m-0"
					data-testid="copilot-live-steps-list"
				>
					{effectiveSteps.map((step) => {
						if (step.kind === "note") {
							const noteText = step.narrationRu || step.labelDoneRu;
							return (
								<li
									key={step.id}
									className="flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-xs bg-[var(--paper-soft)]/70 text-[var(--ink-muted)]"
									data-testid="copilot-live-step-note"
									data-step-kind="note"
								>
									<MessageSquareText className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--primary-text,var(--primary))]" aria-hidden="true" />
									<span className="min-w-0 flex-1 leading-snug break-words">{noteText}</span>
								</li>
							);
						}

						const rowClass =
							step.status === "running"
								? "copilot-live-step-row--running"
								: step.status === "error"
									? "copilot-live-step-row--error"
									: step.status === "awaiting_confirm"
										? "copilot-live-step-row--awaiting"
										: "copilot-live-step-row--done";
						const stepDuration = formatStepDurationRu(step.durationMs);
						const outcome = step.outcome;
						const stepLabel =
							step.status === "running"
								? step.narrationRu || step.labelInProgressRu
								: step.status === "awaiting_confirm"
									? outcome?.whatDoneRu || `Ожидает подтверждения: ${step.labelDoneRu.toLowerCase()}`
									: outcome?.whatDoneRu || step.labelDoneRu;
						const subText =
							step.status !== "running" &&
							step.resultSummaryRu &&
							step.resultSummaryRu.trim().toLowerCase() !== stepLabel.trim().toLowerCase()
								? step.resultSummaryRu
								: null;

						return (
							<li
								key={step.id}
								className={`copilot-live-step-row ${rowClass} flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs`}
								data-testid="copilot-live-step"
								data-step-status={step.status}
							>
								<span className="mt-0.5 shrink-0" aria-hidden="true">
									{step.status === "running" ? (
										<Loader2 className="w-3.5 h-3.5 text-[var(--primary-text,var(--primary))] copilot-agent-step-spinner" />
									) : step.status === "done" ? (
										<CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)]" />
									) : step.status === "error" ? (
										<AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)]" />
									) : (
										<ShieldAlert className="w-3.5 h-3.5 text-[var(--warn)]" />
									)}
								</span>

								<span className="mt-0.5 shrink-0">{renderCopilotCategoryIcon(step.category)}</span>

								<div className="min-w-0 flex-1 space-y-1">
									<div className="text-[var(--ink)] font-medium leading-snug break-words">
										{stepLabel}
									</div>
									{subText && (
										<div className="text-[11px] text-[var(--ink-muted)] leading-snug break-words">
											{subText}
										</div>
									)}
									{outcome?.diff && (outcome.diff.before || outcome.diff.after) && (
										<div className="text-[11px] text-[var(--ink-muted)] leading-snug break-words">
											{outcome.diff.before && outcome.diff.after
												? `${outcome.diff.before} → ${outcome.diff.after}`
												: outcome.diff.after || outcome.diff.before}
										</div>
									)}
									{outcome?.chips && outcome.chips.length > 0 && (
										<div className="flex flex-wrap gap-1 pt-0.5">
											{outcome.chips.map((chip, chipIdx) => (
												<span
													key={`${step.id}-c-${chipIdx}`}
													className="px-1.5 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] text-[var(--ink)] font-mono-safe tabular-nums"
												>
													{chip}
												</span>
											))}
										</div>
									)}
									{outcome?.warnings && outcome.warnings.length > 0 && (
										<div className="text-[11px] text-[var(--warn)] leading-snug break-words">
											{outcome.warnings[0]}
										</div>
									)}
									{outcome?.deepLink && onDeepLinkClick && (() => {
										const dl = outcome.deepLink;
										return (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => onDeepLinkClick(dl.target)}
												className="h-6 max-md:min-h-[44px] px-1.5 text-[11px] font-medium text-[var(--primary-text,var(--primary))]"
												rightIcon={<ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />}
												data-testid="copilot-step-deeplink"
											>
												{dl.label}
											</DenteButton>
										);
									})()}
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

			{(hasContextBadges || showThinkingProcess) && (
				<div className="px-3 py-1.5 border-t border-[var(--line)] bg-[var(--paper-soft)]/70 flex items-center justify-between gap-2 flex-wrap text-[11px]">
					<div className="flex items-center gap-1.5 min-w-0 flex-wrap">
						{activeTooth ? (
							<span className="px-1.5 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-[var(--primary-text,var(--primary))] font-medium whitespace-nowrap inline-flex items-center gap-1">
								<Check className="w-3 h-3 shrink-0" aria-hidden="true" />
								<span>{`FDI ${activeTooth}`}</span>
							</span>
						) : null}
						{icd10Code ? (
							<span className="px-1.5 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-[var(--primary-text,var(--primary))] font-medium whitespace-nowrap inline-flex items-center gap-1">
								<Check className="w-3 h-3 shrink-0" aria-hidden="true" />
								<span>{`МКБ-10 ${icd10Code}`}</span>
							</span>
						) : null}
					</div>

					{showThinkingProcess && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setIsExpanded((prev) => !prev)}
							className="h-6 max-md:min-h-[44px] px-1.5 text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] ml-auto"
							aria-expanded={isExpanded}
							data-testid="copilot-thinking-accordion-toggle"
							rightIcon={
								<ChevronDown
									className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`}
									aria-hidden="true"
								/>
							}
						>
							{`Мышление модели · ${isExpanded ? "Свернуть" : "Раскрыть"}`}
						</DenteButton>
					)}
				</div>
			)}

			<div className="sr-only" data-testid="copilot-thought-log">
				{resolvedThought}
			</div>

			{showThinkingProcess && isExpanded && (
				<div className="px-3 pb-2.5 pt-2 border-t border-[var(--line)] bg-[var(--paper)]">
					<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] font-mono leading-relaxed text-[var(--ink)] whitespace-pre-wrap max-h-40 overflow-y-auto">
						{hasReasoningDetail ? resolvedThought : DEFAULT_IDLE_STATUS}
					</div>
				</div>
			)}
		</div>
	);
}

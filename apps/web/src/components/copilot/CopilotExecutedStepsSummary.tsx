/**
 * CopilotExecutedStepsSummary.tsx — Компактная сворачиваемая сводка выполненных
 * шагов ассистента над готовым ответом в ленте диалога.
 */

import React, { useState } from "react";
import {
	AlertTriangle,
	BarChart3,
	Calendar,
	CheckCircle2,
	ChevronDown,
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
		.replace(/^Обновляю\b/i, "Обновление")
		.replace(/^Создаю\b/i, "Создание")
		.replace(/^Удаляю\b/i, "Удаление")
		.replace(/^Записываю\b/i, "Запись")
		.replace(/^Оформляю\b/i, "Оформление")
		.replace(/^Отправляю\b/i, "Отправка")
		.replace(/^Применяю\b/i, "Применение");
	return normalized || step.labelDoneRu;
}

export const CopilotExecutedStepsSummary: React.FC<CopilotExecutedStepsSummaryProps> = ({
	steps,
	showTechnicalKeys = false,
	defaultExpanded = false,
}) => {
	const [expanded, setExpanded] = useState(defaultExpanded);

	if (steps.length === 0) return null;

	const totalDurationMs = steps.reduce(
		(acc, step) => acc + (typeof step.durationMs === "number" && step.durationMs > 0 ? step.durationMs : 0),
		0,
	);
	const totalDurationLabel =
		totalDurationMs >= 1000 || (showTechnicalKeys && totalDurationMs > 0)
			? formatStepDurationRu(totalDurationMs)
			: null;
	const hasErrors = steps.some((s) => s.status === "error");
	const awaitingCount = steps.filter((s) => s.status === "awaiting_confirm").length;
	const baseSummary =
		awaitingCount > 0
			? `Шагов: ${steps.length} · ждут подтверждения: ${awaitingCount}`
			: `Выполнено ${formatStepsCountRu(steps.length)}`;
	const summaryTitle = totalDurationLabel
		? `${baseSummary} · ${totalDurationLabel}`
		: baseSummary;

	return (
		<div
			className="mb-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden"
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
					className="px-2.5 pb-2.5 pt-1.5 border-t border-[var(--line)] space-y-1.5 list-none m-0"
					data-testid="copilot-executed-steps-list"
				>
					{steps.map((step) => {
						const stepDuration =
							(typeof step.durationMs === "number" && step.durationMs >= 1000) ||
							(showTechnicalKeys && typeof step.durationMs === "number" && step.durationMs > 0)
								? formatStepDurationRu(step.durationMs)
								: null;
						const label =
							step.status === "running"
								? step.labelInProgressRu
								: step.status === "awaiting_confirm"
									? formatAwaitingStepLabel(step)
									: step.labelDoneRu;
						const subText =
							step.resultSummaryRu &&
							step.resultSummaryRu.trim().toLowerCase() !== label.trim().toLowerCase()
								? step.resultSummaryRu
								: step.status === "awaiting_confirm"
									? "Ожидает подтверждения врача"
									: null;
						return (
							<li
								key={step.id}
								className="flex items-start gap-2 rounded-lg px-2 py-1.5 bg-[var(--paper)] border border-[var(--line)] text-xs"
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
								<div className="min-w-0 flex-1">
									<div className="text-[var(--ink)] font-medium leading-snug break-words">{label}</div>
									{subText && (
										<div className="text-[11px] text-[var(--ink-muted)] leading-snug break-words mt-0.5">
											{subText}
										</div>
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

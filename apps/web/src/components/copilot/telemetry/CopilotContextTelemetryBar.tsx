/**
 * @file CopilotContextTelemetryBar.tsx
 * @description Compact Antigravity Context Telemetry Bar for DENTE AI Copilot.
 * Mandate 8b: <= 200 lines (80..200). Mandate 8wy: Zero mock leaks. Zero cartoon emojis.
 */

import React from "react";
import { User, Cpu, Globe, HardDrive, Sparkles, ShieldAlert, Minimize2 } from "lucide-react";
import { useCopilotStore } from "../../../store/copilotStore";
import { isNegativeAllergyStatement } from "../../../utils/somaticNorm";
import { formatCompactPatientName } from "../../../utils/formatCompactPatientName";
import { DenteButton } from "../../ui/index.js";

export interface CopilotContextTelemetryBarProps {
	patientName?: string | null;
	patientId?: string | null;
	activeTooth?: number | null;
	activeDoctor?: string | null;
	activeView?: string | null;
	allergies?: string[] | null;
	messageCount?: number | undefined;
	isStreaming?: boolean | undefined;
	onCompactContext?: (() => void) | undefined;
	rightSlot?: React.ReactNode | undefined;
	compact?: boolean;
	className?: string | undefined;
}

export const CopilotContextTelemetryBar: React.FC<CopilotContextTelemetryBarProps> = ({
	patientName: propPatientName,
	patientId: propPatientId,
	activeTooth: propActiveTooth,
	activeDoctor,
	activeView,
	allergies,
	messageCount = 0,
	isStreaming = false,
	onCompactContext,
	rightSlot,
	compact = false,
	className,
}) => {
	const liveTelemetry = useCopilotStore((s) => s.telemetry);
	const liveSettings = useCopilotStore((s) => s.settings);
	const telemetry = typeof window === "undefined" ? useCopilotStore.getState().telemetry : liveTelemetry;
	const settings = typeof window === "undefined" ? useCopilotStore.getState().settings : liveSettings;

	const resolvedPatientName = propPatientName !== undefined ? propPatientName : telemetry.patientName;
	const resolvedPatientId = propPatientId !== undefined ? propPatientId : telemetry.patientId;
	const resolvedActiveTooth = propActiveTooth !== undefined ? propActiveTooth : telemetry.activeTooth;

	const activeTokens = typeof telemetry.activeTokens === "number" ? telemetry.activeTokens : 0;
	const maxTokens =
		(typeof telemetry.workingContextBudgetTokens === "number" && telemetry.workingContextBudgetTokens > 0
			? telemetry.workingContextBudgetTokens
			: telemetry.maxTokens) || 128000;
	const explicitFillPct =
		typeof telemetry.contextFillPct === "number" && Number.isFinite(telemetry.contextFillPct)
			? Math.min(100, Math.max(0, Math.round(telemetry.contextFillPct)))
			: undefined;
	const tokenRatio =
		explicitFillPct !== undefined
			? explicitFillPct / 100
			: Math.min(1, Math.max(0, activeTokens / maxTokens));
	const tokenPercent = explicitFillPct !== undefined ? explicitFillPct : Math.round(tokenRatio * 100);
	const cachedTokens =
		typeof telemetry.cachedTokens === "number" && Number.isFinite(telemetry.cachedTokens) && telemetry.cachedTokens > 0
			? telemetry.cachedTokens
			: 0;
	const cacheDenominator =
		typeof telemetry.promptTokens === "number" && Number.isFinite(telemetry.promptTokens) && telemetry.promptTokens > 0
			? telemetry.promptTokens
			: activeTokens;
	const cachedRatio =
		cachedTokens > 0 && cacheDenominator > 0
			? Math.min(100, Math.round((cachedTokens / cacheDenominator) * 100))
			: 0;
	const showCompactMeter = tokenPercent > 0 || activeTokens > 0 || cachedRatio > 0 || messageCount >= 4;
	const canShowCompactAction = Boolean(onCompactContext) && (tokenPercent >= 50 || messageCount >= 4);
	const contextTooltip =
		cachedRatio > 0
			? `Заполнение контекста: ${tokenPercent}% (${activeTokens.toLocaleString("ru-RU")} из ${maxTokens.toLocaleString("ru-RU")}) · Повторно из кэша: ${cachedRatio}%`
			: `Заполнение контекста: ${tokenPercent}% (${activeTokens.toLocaleString("ru-RU")} из ${maxTokens.toLocaleString("ru-RU")})`;

	const isLocal =
		settings.runtimeMode === "desktop_native" ||
		telemetry.gatewayStatus === "local_deterministic";
	const modelLabel =
		settings.modelRoutingMode === "custom_byok"
			? settings.byokModel || settings.model || "Личный профиль"
			: "Ассистент ДЕНТА";
	const isSlidingWindow = tokenRatio >= 0.85;
	const isPruning = tokenRatio >= 0.7 && !isSlidingWindow;
	const progressColor = isSlidingWindow
		? "var(--danger, #e11d48)"
		: isPruning
			? "var(--warn, #d97706)"
			: "var(--primary, #0f766e)";

	return (
		<div
			className={[
				"copilot-context-bar copilot-context-telemetry-bar w-full px-3 py-1.5",
				"border-b border-[var(--line)] bg-[var(--paper-soft)]",
				"text-xs text-[var(--ink)] flex flex-wrap items-center gap-x-2 gap-y-1 transition-colors",
				compact ? "text-xs py-1.5" : "",
				className ?? "",
			].filter(Boolean).join(" ")}
			data-testid="copilot-context-telemetry-bar"
			data-patient-id={resolvedPatientId ?? undefined}
		>
			<div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-1">
				{activeView && (
					<span className="copilot-context-chip active-view px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] shrink-0">
						{activeView}
					</span>
				)}
				<div className="flex items-center gap-1.5 min-w-0 max-w-full flex-nowrap">
					<div className="flex items-center gap-1 font-medium text-[var(--ink)] min-w-0">
						<User size={12} className="text-[var(--primary-text)] shrink-0" />
						<span className="break-words whitespace-nowrap">
							{resolvedPatientName ? (
								<>
									<span className="hidden sm:inline">Пациент: </span>
									{compact ? formatCompactPatientName(resolvedPatientName) : resolvedPatientName}
								</>
							) : (
								<span className="text-[var(--muted)] font-normal">Пациент не выбран</span>
							)}
						</span>
					</div>
				{resolvedActiveTooth && (resolvedPatientName || propActiveTooth !== undefined) ? (
					<span
						className="copilot-telemetry-tooth-badge px-1.5 py-0.5 rounded text-xs font-medium bg-[var(--paper)] text-[var(--ink-2,var(--ink))] border border-[var(--line)] shrink-0"
						title={`Зуб ${resolvedActiveTooth}`}
						data-tooth={`Зуб ${resolvedActiveTooth}`}
					>
						<span>{`Зуб ${resolvedActiveTooth}`}</span>
						<span className="sr-only" aria-hidden="true">{`Зуб #${resolvedActiveTooth}`}</span>
					</span>
				) : null}
			</div>
			</div>
			{(() => {
				const realAllergies = (allergies || []).filter((a) => !isNegativeAllergyStatement(a));
				if (realAllergies.length === 0) return null;
				return (
					<span
						className={[
							"copilot-context-chip copilot-context-chip--warn px-1.5 py-0.5 rounded text-xs",
							"font-semibold bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/25",
							"flex items-center gap-1 shrink-0",
						].join(" ")}
						title={realAllergies.join(", ")}
					>
						<ShieldAlert size={11} className="shrink-0" />
						<span>{`Аллергии (${realAllergies.length})`}</span>
					</span>
				);
			})()}
			{activeDoctor && (
				<span className="copilot-context-chip doctor text-xs text-[var(--muted)] font-medium shrink-0">
					{activeDoctor}
				</span>
			)}
			{!compact && (
				<>
					<span className="hidden sm:inline text-[var(--line)] shrink-0 select-none">•</span>
					<div
						className={[
							"flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--paper)]",
							"border border-[var(--line)] text-xs font-semibold text-[var(--ink)] shrink-0 ml-auto sm:ml-0",
						].join(" ")}
						title="Клинический ассистент"
					>
						<Sparkles size={11} className="text-[var(--primary-text)] shrink-0" />
						<span>{modelLabel}</span>
					</div>
				</>
			)}
			{compact && showCompactMeter && (
				<div
					className="flex items-center gap-1.5 ml-auto shrink-0 flex-wrap"
					data-testid="copilot-compact-context-meter"
				>
					{(tokenPercent > 0 || activeTokens > 0) && (
						<div
							className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-xs shrink-0"
							title={contextTooltip}
							data-testid="copilot-context-fill-pill"
						>
							<div className="w-10 h-1.5 rounded-full bg-[var(--line)] overflow-hidden flex shrink-0">
								<div
									className="h-full rounded-full transition-all duration-300"
									style={{ width: `${tokenPercent}%`, backgroundColor: progressColor }}
								/>
							</div>
							<span className="font-mono tabular-nums text-[11px] font-medium text-[var(--ink)]">
								{`${tokenPercent}%`}
							</span>
						</div>
					)}
					{cachedRatio > 0 && (
						<span
							className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success)]/25 font-mono tabular-nums shrink-0"
							title={`Повторно использовано из кэша: ${cachedRatio}%`}
							data-testid="copilot-cache-efficiency-badge"
						>
							{`Кэш ${cachedRatio}%`}
						</span>
					)}
					{canShowCompactAction && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								if (!isStreaming) onCompactContext?.();
							}}
							aria-busy={isStreaming || undefined}
							className="h-7 px-2.5 max-md:min-h-[44px] max-md:px-3 rounded-lg text-xs shrink-0"
							leftIcon={<Minimize2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							data-testid="copilot-compact-context-btn"
							title="Сжать историю диалога и освободить место для новых шагов"
						>
							Сжать контекст
						</DenteButton>
					)}
				</div>
			)}
			{compact && rightSlot ? (
				<div className={`shrink-0 ${showCompactMeter ? "" : "ml-auto"}`}>{rightSlot}</div>
			) : null}
			{!compact && (
				<>
					<span className="text-[var(--line)] shrink-0 select-none">•</span>
					<div
						className="flex items-center gap-2 px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-xs shrink-0"
						title={contextTooltip}
						data-testid="copilot-context-fill-pill"
					>
						<Cpu size={11} className="text-[var(--muted)] shrink-0" />
						<span className="font-mono text-xs text-[var(--ink)]">
							{activeTokens === 0 && explicitFillPct === undefined
								? "0 / 128k"
								: `${activeTokens.toLocaleString("ru-RU")} / ${maxTokens.toLocaleString("ru-RU")} (${tokenPercent}%)`}
						</span>
						<div className="w-12 h-1.5 rounded-full bg-[var(--line)] overflow-hidden flex shrink-0">
							<div className="h-full rounded-full transition-all duration-300" style={{ width: `${tokenPercent}%`, backgroundColor: progressColor }} />
						</div>
						{cachedRatio > 0 && (
							<span
								className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success)]/25 font-mono tabular-nums shrink-0"
								title={`Повторно использовано из кэша: ${cachedRatio}%`}
								data-testid="copilot-cache-efficiency-badge"
							>
								{`Кэш ${cachedRatio}%`}
							</span>
						)}
						{isSlidingWindow && (
							<span
								className={[
									"px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--danger-soft)]",
									"text-[var(--danger)] border border-[var(--danger)]/30 animate-pulse shrink-0",
								].join(" ")}
								data-testid="marker-sliding-window"
							>
								Скользящее окно
							</span>
						)}
						{isPruning && (
							<span className="px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn)]/30 shrink-0" data-testid="marker-pruning">
								Сжатие контекста
							</span>
						)}
						{canShowCompactAction && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									if (!isStreaming) onCompactContext?.();
								}}
								aria-busy={isStreaming || undefined}
								className="h-7 px-2.5 max-md:min-h-[44px] max-md:px-3 rounded-lg text-xs shrink-0"
								leftIcon={<Minimize2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								data-testid="copilot-compact-context-btn"
							>
								Сжать контекст
							</DenteButton>
						)}
					</div>
					<div
						className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-xs font-medium shrink-0 ml-auto"
						data-testid="copilot-gateway-status"
					>
						{isLocal ? (
							<><HardDrive size={11} className="text-[var(--primary-text)] shrink-0" /><span className="text-[var(--ink)]">Локальный режим</span></>
						) : (
							<>
								<Globe size={11} className="text-[var(--success)] shrink-0" />
								<span className="text-[var(--ink)] flex items-center gap-1">
									Облачный режим
									<span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--success)] animate-pulse" />
								</span>
							</>
						)}
					</div>
				</>
			)}
		</div>
	);
};

export default CopilotContextTelemetryBar;

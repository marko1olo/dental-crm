/**
 * DENTE CRM — CBCT Mandibular Nerve Tracing HUD Overlay
 * Planmeca Romexis / 3Shape Implant Studio clinical workflow
 *
 * Visual & Ergonomic Invariants:
 * 1. Zero idle HUD pollution: Renders STRICTLY when activeTool === "nerve".
 * 2. Doctor Autonomy (Mandate 8e): 1-click fallback between [ ⚡ Авто (2 клика) | ✏️ Вручную ].
 * 3. Clinical Russian terminology (zero engineering jargon):
 *    - Step 1: «Шаг 1: Укажите ментальное отверстие»
 *    - Step 2: «Шаг 2: Укажите нижнечелюстное отверстие»
 *    - Completed: «Нижнечелюстной нерв: XX.X мм» (static badge, not clickable pseudo-button)
 *    - Sides: Segmented Bar [ Правый ] | [ Левый ]
 *    - Reset: «↺ Сбросить»
 * 4. Dense, non-blocking floating bar with backdrop blur and WCAG AAA contrast.
 *
 * Mandate 8b compliant (strictly <= 800 lines).
 */

import { Check, Info, RotateCcw, Trash2 } from "lucide-react";
import React, { useState } from "react";
import type { Point3D } from "./cbctMprMath.js";
import { formatNerveStepStatus } from "./mpr/cbctNerveHitTest.js";
import type { NerveCanalSide, NerveTracingMode } from "./mpr/cbctStudioTypes.js";
import { DenteButton } from "../ui";

export interface CbctNerveTracingHudProps {
	readonly activeTool: string;
	readonly activeSide: NerveCanalSide;
	readonly onSwitchSide: (side: NerveCanalSide) => void;
	readonly tracingMode?: NerveTracingMode | undefined;
	readonly onSwitchTracingMode?: ((mode: NerveTracingMode) => void) | undefined;
	readonly nervePoints: readonly Point3D[];
	readonly nerveTotalLengthMm: number;
	readonly selectedNerveNodeIdx?: number | null | undefined;
	readonly onResetNerve: () => void;
	readonly onDeleteSelectedNode?: (() => void) | undefined;
	readonly className?: string | undefined;
}

export const CbctNerveTracingHud: React.FC<CbctNerveTracingHudProps> = ({
	activeTool,
	activeSide,
	onSwitchSide,
	tracingMode,
	onSwitchTracingMode,
	nervePoints,
	nerveTotalLengthMm,
	selectedNerveNodeIdx,
	onResetNerve,
	onDeleteSelectedNode,
	className = "",
}) => {
	const [internalMode, setInternalMode] = useState<NerveTracingMode>("auto");

	// HUD отображается ТОЛЬКО когда активен инструмент трассировки нерва
	if (activeTool !== "nerve") {
		return null;
	}

	const effectiveMode = tracingMode ?? internalMode;
	const handleModeChange = (mode: NerveTracingMode) => {
		if (onSwitchTracingMode) {
			onSwitchTracingMode(mode);
		} else {
			setInternalMode(mode);
		}
	};

	const status = formatNerveStepStatus(
		nervePoints.length,
		nerveTotalLengthMm,
		activeSide,
		effectiveMode,
	);

	return (
		<div
			className={`absolute top-4 left-1/2 -translate-x-1/2 z-40 pointer-events-auto select-none flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--paper-strong)]/95 border border-[var(--line)] backdrop-blur-md shadow-xl transition-all w-max max-w-[calc(100%-16px)] shrink-0 ${className}`}
			style={{ width: "max-content", maxWidth: "calc(100% - 16px)" }}
			data-testid="cbct-nerve-tracing-hud"
			data-nerve-step={status.step}
			data-nerve-side={activeSide}
			data-nerve-mode={effectiveMode}
		>
			{/* 1. БИЛАТЕРАЛЬНЫЙ ПЕРЕКЛЮЧАТЕЛЬ СТОРОНЫ */}
			<div
				className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] shrink-0"
				role="group"
				aria-label="Сторона нижнечелюстного канала"
			>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSwitchSide("right")}
					className={`h-auto px-2.5 py-0.5 rounded-md font-medium whitespace-nowrap shrink-0 text-[11px] ${
						activeSide === "right"
							? "bg-[var(--primary)] text-[var(--primary-fg)] font-semibold shadow-xs"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
					title="Правый нижнечелюстной канал (квадрант 4)"
					data-testid="cbct-nerve-hud-side-right-btn"
				>
					Правый
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSwitchSide("left")}
					className={`h-auto px-2.5 py-0.5 rounded-md font-medium whitespace-nowrap shrink-0 text-[11px] ${
						activeSide === "left"
							? "bg-[var(--primary)] text-[var(--primary-fg)] font-semibold shadow-xs"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
					title="Левый нижнечелюстной канал (квадрант 3)"
					data-testid="cbct-nerve-hud-side-left-btn"
				>
					Левый
				</DenteButton>
			</div>

			{/* 2. РЕЖИМ ТРАССИРОВКИ */}
			<div
				className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] shrink-0"
				role="group"
				aria-label="Режим трассировки канала"
			>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => handleModeChange("auto")}
					className={`h-auto px-2 py-0.5 rounded-md font-medium whitespace-nowrap shrink-0 text-[11px] gap-1 ${
						effectiveMode === "auto"
							? "bg-[var(--paper)] text-[var(--ink)] font-semibold shadow-xs border border-[var(--line)]"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
					title="Автоматическая трассировка (2 точки: ментальное к нижнечелюстному отверстию)"
					data-testid="cbct-nerve-hud-mode-auto-btn"
				>
					<span>Авто (2 точки)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => handleModeChange("manual")}
					className={`h-auto px-2 py-0.5 rounded-md font-medium whitespace-nowrap shrink-0 text-[11px] gap-1 ${
						effectiveMode === "manual"
							? "bg-[var(--paper)] text-[var(--ink)] font-semibold shadow-xs border border-[var(--line)]"
							: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
					}`}
					title="Ручная разметка: кликайте по срезам вдоль канала, перетаскивайте узлы мышью"
					data-testid="cbct-nerve-hud-mode-manual-btn"
				>
					<span>Вручную</span>
				</DenteButton>
			</div>

			{/* 3. ИНДИКАТОР ТЕКУЩЕГО ШАГА / РЕЗУЛЬТАТА */}
			<div className="flex items-center gap-1.5 shrink-0">
				<div
					className={`px-2.5 py-0.5 rounded-md text-xs font-medium border flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${status.badgeClass}`}
					data-testid="cbct-nerve-hud-step-badge"
					title={status.hintRu}
				>
					{status.step === 1 && (
						<span className="w-2 h-2 rounded-full bg-[var(--palette-teal-300)] shrink-0" />
					)}
					{status.step === 2 && (
						<span className="w-2 h-2 rounded-full bg-[var(--warning)] shrink-0" />
					)}
					{status.step === 3 && (
						<Check className="w-3.5 h-3.5 text-[var(--palette-teal-300)] shrink-0 stroke-[2.5]" />
					)}
					<span className="whitespace-nowrap">{status.titleRu}</span>
				</div>
			</div>

			{/* 4. КНОПКИ УПРАВЛЕНИЯ ТРАССОЙ */}
			<div className="flex items-center gap-1 pl-1 border-l border-[var(--line)] shrink-0">
				{selectedNerveNodeIdx !== null &&
					selectedNerveNodeIdx !== undefined &&
					onDeleteSelectedNode && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onDeleteSelectedNode}
							className="h-7 min-h-[28px] px-2 rounded-md bg-[var(--danger-soft,rgba(239,68,68,0.1))] hover:bg-[var(--danger-soft,rgba(239,68,68,0.2))] border border-[var(--danger)]/40 text-[var(--danger)] text-xs font-medium gap-1 shrink-0"
							style={{ whiteSpace: "nowrap" }}
							title={`Удалить выбранный узел #${selectedNerveNodeIdx + 1} (Backspace)`}
							data-testid="cbct-nerve-hud-delete-node-btn"
							leftIcon={<Trash2 className="w-3 h-3" />}
						>
							<span>Узел #{selectedNerveNodeIdx + 1}</span>
						</DenteButton>
					)}

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onResetNerve}
					className="h-7 min-h-[28px] px-2.5 rounded-md bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)] text-xs font-medium gap-1 shrink-0"
					style={{ whiteSpace: "nowrap" }}
					title="Сбросить трассировку канала"
					data-testid="cbct-nerve-hud-reset-btn"
					leftIcon={<RotateCcw className="w-3 h-3 text-[var(--ink-muted)]" />}
				>
					<span>Сбросить</span>
				</DenteButton>
			</div>

			{/* 5. ТИХАЯ ПОДСКАЗКА ВРАЧУ О ПОДГОНКЕ */}
			{status.isCompleted && (
				<div
					className="hidden xl:flex items-center gap-1 text-[10px] text-[var(--ink-muted)] pl-1 border-l border-[var(--line)] shrink-0"
					title="Перетащите любой узел мышью или нажмите на срезе, чтобы добавить точку"
				>
					<Info className="w-3 h-3 text-[var(--palette-teal-300)] shrink-0" />
					<span className="whitespace-nowrap">Тяните узел для подгонки</span>
				</div>
			)}
		</div>
	);
};

export default CbctNerveTracingHud;

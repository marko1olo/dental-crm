/**
 * DicomQuickAccessActions.tsx — Правая панель действий (ИИ-анализ, кнопка Норма, метаданные, полный экран)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Maximize2, Minimize2, Sparkles, X, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";

export interface DicomQuickAccessActionsProps {
	onAiAnalyze?: (() => void) | undefined;
	isAiAnalyzing?: boolean | undefined;
	aiReport?: unknown;
	hasAiFindings?: boolean | undefined;
	onToggleFindingsDrawer?: (() => void) | undefined;
	onNormaClick?: (() => void) | undefined;
	isNormaApplied?: boolean | undefined;
	patientName?: string | undefined;
	isFullscreen?: boolean | undefined;
	onToggleFullscreen: () => void;
	onClose?: (() => void) | undefined;
}

export const DicomQuickAccessActions: React.FC<DicomQuickAccessActionsProps> = ({
	onAiAnalyze,
	isAiAnalyzing = false,
	aiReport,
	hasAiFindings = false,
	onToggleFindingsDrawer,
	onNormaClick,
	isNormaApplied = false,
	patientName,
	isFullscreen = false,
	onToggleFullscreen,
	onClose,
}) => {
	return (
		<div className="flex items-center gap-1.5 shrink-0">
			{onAiAnalyze && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-dicom-run-ai"
					onClick={onAiAnalyze}
					loading={isAiAnalyzing}
					title="Подсветить области внимания на снимке"
					leftIcon={<Sparkles size={13} />}
				>
					{isAiAnalyzing ? "Анализируем" : aiReport ? "ИИ-повтор" : "ИИ-анализ"}
				</DenteButton>
			)}
			{hasAiFindings && onToggleFindingsDrawer && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleFindingsDrawer}
					title="Показать / скрыть панель областей внимания"
					leftIcon={<Sparkles size={13} />}
				>
					Находки ИИ
				</DenteButton>
			)}
			{onNormaClick && (
				<DenteButton
					type="button"
					variant={isNormaApplied ? "secondary" : "primary"}
					size="sm"
					data-testid="btn-dicom-norma-043"
					onClick={onNormaClick}
					className={isNormaApplied ? "border-[var(--success-soft)] bg-[var(--success-soft)] text-[var(--success)]" : ""}
					title="Внести заключение «Рентген-норма» в дневник приёма"
					leftIcon={<Zap size={13} />}
				>
					{isNormaApplied ? "Норма внесена" : "Норма: патологии нет"}
				</DenteButton>
			)}
			{patientName?.trim() ? (
				<div className="text-xs text-[var(--ink)] font-medium font-mono px-2.5 py-1 rounded-md bg-[var(--paper-soft)] border border-[var(--line)]">
					{patientName.trim()}
				</div>
			) : null}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onToggleFullscreen}
				title="Полноэкранный режим (F11)"
				aria-label="Полноэкранный режим"
				leftIcon={isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
			/>
			{onClose && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					title="Закрыть (Esc)"
					aria-label="Закрыть"
					leftIcon={<X size={17} />}
				/>
			)}
		</div>
	);
};

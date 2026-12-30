import React from "react";
import {
	Activity,
	Eye,
	Hand,
	Move,
	RefreshCw,
	RotateCcw,
	Ruler,
	Sliders,
	Sparkles,
	SunMedium,
	ZoomIn,
} from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import type { ImagingViewportControlsProps } from "./imagingViewTypes";

/**
 * Layer 4: Панель инструментов радиодиагностики (Clinical Radiology Toolbar).
 * Соответствует стандарту плотной эргономики клиники (1 строка 32–36px, 8px сетка, 0 цветового шума).
 */
export function ImagingViewportControls(props: ImagingViewportControlsProps) {
	const {
		isRulerActive, setIsRulerActive, isPanActive, setIsPanActive, enhancementOn, setEnhancementOn,
		rulerMeasurements = [], onClearMeasurements, currentPixelSpacingMm, onAnalyzeAI, isAnalyzingAI,
		onOpenCbctStudio, onLoadFromDicomweb, isDicomwebLoading, dicomwebLoadProgress, hasDicomwebSource, className = "",
	} = props;

	return (
		<div className={`imaging-viewport-controls flex items-center justify-between gap-2 p-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] min-h-[36px] ${className}`} data-testid="imaging-viewport-controls" role="toolbar" aria-label="Панель инструментов рентгенодиагностики">
			<div className="flex items-center gap-1.5 flex-wrap">
				<DenteButton
					variant={isRulerActive ? "primary" : "secondary"}
					size="sm"
					data-testid="btn-tool-ruler"
					onClick={() => setIsRulerActive((prev) => !prev)}
					title={isRulerActive ? "Выключить линейку" : "Включить линейку (измерение расстояния в мм)"}
					leftIcon={<Ruler size={14} className="shrink-0" />}
				>
					<span>Линейка</span>
					{currentPixelSpacingMm ? (<span className="text-[10px] opacity-75 hidden sm:inline">({currentPixelSpacingMm} мм/пкс)</span>) : null}
					{rulerMeasurements.length > 0 ? (<span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-white/20 text-white ml-0.5">{rulerMeasurements.length}</span>) : null}
				</DenteButton>

				{rulerMeasurements.length > 0 && onClearMeasurements ? (
					<DenteButton
						variant="ghost"
						size="sm"
						data-testid="btn-clear-ruler"
						onClick={onClearMeasurements}
						className="hover:text-[var(--danger)]"
						title="Сбросить измерения линейки"
						leftIcon={<RotateCcw size={12} />}
					>
						<span className="hidden sm:inline">Сброс</span>
					</DenteButton>
				) : null}

				<DenteButton
					variant={isPanActive ? "primary" : "secondary"}
					size="sm"
					data-testid="btn-tool-pan"
					onClick={() => setIsPanActive((prev) => !prev)}
					title={isPanActive ? "Выключить перемещение" : "Перемещение снимка (панорамирование)"}
					leftIcon={<Hand size={14} className="shrink-0" />}
				>
					<span className="hidden sm:inline">Рука</span>
				</DenteButton>

				<DenteButton
					variant={enhancementOn ? "primary" : "secondary"}
					size="sm"
					data-testid="btn-tool-enhance"
					onClick={() => setEnhancementOn((prev) => !prev)}
					title={enhancementOn ? "Выключить усиление контрастности" : "Оптическое усиление костных структур"}
					leftIcon={<SunMedium size={14} className="shrink-0" />}
				>
					<span className="hidden sm:inline">Контраст</span>
				</DenteButton>
			</div>

			<div className="flex items-center gap-1.5">
				{onAnalyzeAI ? (
					<DenteButton
						variant="secondary"
						size="sm"
						data-testid="btn-imaging-ai-analyze"
						onClick={onAnalyzeAI}
						loading={isAnalyzingAI}
						title="ИИ-поиск патологий (кариес, периодонтит, костные карманы)"
						leftIcon={<Activity size={13} className={`text-[var(--primary)] shrink-0 ${isAnalyzingAI ? "animate-pulse" : ""}`} />}
					>
						{isAnalyzingAI ? "Анализируем" : "ИИ-разметка"}
					</DenteButton>
				) : null}

				{onOpenCbctStudio ? (
					<DenteButton
						variant="secondary"
						size="sm"
						data-testid="btn-open-cbct-studio-toolbar"
						onClick={onOpenCbctStudio}
						title="Открыть 3D студию мультипланарной реконструкции"
						leftIcon={<Sparkles size={13} className="text-[var(--primary)] shrink-0" />}
					>
						<span className="hidden md:inline">3D Студия</span>
					</DenteButton>
				) : null}

				{hasDicomwebSource && onLoadFromDicomweb ? (
					<DenteButton
						variant="secondary"
						size="sm"
						data-testid="btn-pacs-refresh"
						onClick={onLoadFromDicomweb}
						loading={isDicomwebLoading}
						title="Синхронизировать с PACS архивом"
						leftIcon={<RefreshCw size={13} className={isDicomwebLoading ? "animate-spin" : ""} />}
					>
						<span className="hidden lg:inline">{dicomwebLoadProgress || "PACS"}</span>
					</DenteButton>
				) : null}
			</div>
		</div>
	);
}

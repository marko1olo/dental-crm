import React from "react";
import { Contrast, Ruler, Sparkles } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens.js";
import type { ImagingViewerState, ViewerRulerMeasurement } from "../types.js";

export interface ImagingFilterRulerGroupProps {
	readonly imagingViewerState: ImagingViewerState;
	readonly setImagingViewerState: React.Dispatch<React.SetStateAction<ImagingViewerState>>;
	readonly enhancementOn: boolean;
	readonly setEnhancementOn: React.Dispatch<React.SetStateAction<boolean>>;
	readonly isRulerActive: boolean;
	readonly setIsRulerActive: React.Dispatch<React.SetStateAction<boolean>>;
	readonly setIsPanActive: React.Dispatch<React.SetStateAction<boolean>> | ((active: boolean) => void);
	readonly rulerMeasurements: ViewerRulerMeasurement[];
	readonly setRulerMeasurements: (m: ViewerRulerMeasurement[]) => void;
}

export const ImagingFilterRulerGroup: React.FC<ImagingFilterRulerGroupProps> = ({
	imagingViewerState,
	setImagingViewerState,
	enhancementOn,
	setEnhancementOn,
	isRulerActive,
	setIsRulerActive,
	setIsPanActive,
	rulerMeasurements,
	setRulerMeasurements,
}) => {
	const btnBase = "h-8 px-3 rounded-lg text-xs font-semibold gap-1.5 transition-all inline-flex items-center justify-center cursor-pointer shrink-0 bg-transparent border border-transparent";
	const isInverted = Boolean(imagingViewerState.inverted);
	const isBoneActive = Math.abs((imagingViewerState.contrast ?? 1) - 1.45) < 0.05 && Math.abs((imagingViewerState.brightness ?? 1) - 1.10) < 0.05;
	const isEndoActive = Math.abs((imagingViewerState.contrast ?? 1) - 1.60) < 0.05 && Math.abs((imagingViewerState.brightness ?? 1) - 1.15) < 0.05;

	const activeToggleCls = "border border-[var(--palette-teal-500)] bg-[var(--palette-teal-900)] text-[var(--palette-teal-100)] shadow-2xs font-bold";
	const idleToggleCls = "text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]";

	return (
		<div
			className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--palette-graphite-900)] p-0.5 shadow-2xs shrink-0 gap-0.5"
			role="group"
			aria-label="Фильтры контраста и измерения"
			data-radiology-darkroom="true"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
		>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${isInverted ? activeToggleCls : idleToggleCls}`}
				type="button"
				data-testid="filter-preset-invert"
				title="Инверсия (Негатив для верхушек корней)"
				aria-label="Инвертировать снимок в негатив"
				aria-pressed={isInverted}
				onClick={() => setImagingViewerState((state) => ({ ...state, inverted: !state.inverted }))}
				leftIcon={<Contrast size={14} aria-hidden="true" />}
			>
				Негатив
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${isBoneActive ? activeToggleCls : idleToggleCls}`}
				type="button"
				data-testid="filter-preset-bone"
				title="Контраст кости (145% контраст для кортикальной пластинки)"
				aria-label="Пресет контраста костной ткани"
				aria-pressed={isBoneActive}
				onClick={() => setImagingViewerState((state) => ({
					...state,
					contrast: isBoneActive ? 1.0 : 1.45,
					brightness: isBoneActive ? 1.0 : 1.10,
				}))}
			>
				Кость
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${isEndoActive ? activeToggleCls : idleToggleCls}`}
				type="button"
				data-testid="filter-preset-endo"
				title="Эндодонтия (Резкость апекса, 160% контраст для каналов)"
				aria-label="Пресет эндодонтической резкости"
				aria-pressed={isEndoActive}
				onClick={() => setImagingViewerState((state) => ({
					...state,
					contrast: isEndoActive ? 1.0 : 1.60,
					brightness: isEndoActive ? 1.0 : 1.15,
				}))}
			>
				Эндо
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${enhancementOn ? activeToggleCls : idleToggleCls}`}
				type="button"
				title="Улучшение контраста костных структур"
				aria-label="Переключить локальную чёткость снимка"
				aria-pressed={enhancementOn}
				onClick={() => setEnhancementOn((prev: boolean) => !prev)}
				leftIcon={<Sparkles size={14} aria-hidden="true" />}
			>
				Чёткость
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				className={`${btnBase} ${isRulerActive ? activeToggleCls : idleToggleCls}`}
				type="button"
				title="Калиброванная линейка (измерение расстояний в мм)"
				aria-label="Включить режим калиброванной линейки"
				aria-pressed={isRulerActive}
				onClick={() => {
					setIsRulerActive((prev: boolean) => !prev);
					if (!isRulerActive) setIsPanActive(false);
				}}
				leftIcon={<Ruler size={14} aria-hidden="true" />}
			>
				<span>Линейка</span>
				{rulerMeasurements.length > 0 && (
					<span className="ml-0.5 px-1.5 py-0.5 bg-[var(--palette-teal-700)] text-[10px] rounded-full text-white font-bold">
						{rulerMeasurements.length}
					</span>
				)}
			</DenteButton>
			{rulerMeasurements.length > 0 && (
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					className="h-8 px-2 rounded-lg text-xs text-[var(--palette-graphite-300)] hover:text-rose-400 hover:bg-[var(--palette-graphite-750)] font-semibold"
					title="Удалить все измерения линейки"
					onClick={() => setRulerMeasurements([])}
				>
					Очистить
				</DenteButton>
			)}
		</div>
	);
};

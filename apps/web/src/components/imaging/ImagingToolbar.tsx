/**
 * ImagingToolbar.tsx — Панель инструментов просмотра снимка (зум, панорамирование, фильтры, экспорт)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import {
	Contrast,
	FlipHorizontal,
	Hand,
	RefreshCw,
	RotateCcw,
	RotateCw,
	Ruler,
	Sparkles,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import { DenteButton } from "../ui/DenteButton.js";
import { DARKROOM_TOKEN_SCOPE } from "./darkroomTokens.js";
import type { ImagingStudy, ImagingViewerState, ViewerRulerMeasurement } from "./types.js";
import { ImagingOrientationGroup } from "./imagingToolbar/ImagingOrientationGroup.js";
import { ImagingZoomPanGroup } from "./imagingToolbar/ImagingZoomPanGroup.js";
import { ImagingFilterRulerGroup } from "./imagingToolbar/ImagingFilterRulerGroup.js";
import { ImagingBrightnessContrastSliders } from "./imagingToolbar/ImagingBrightnessContrastSliders.js";
import { ImagingSessionNotesSection } from "./imagingToolbar/ImagingSessionNotesSection.js";
import { ImagingToolbarRightActions } from "./imagingToolbar/ImagingToolbarRightActions.js";

export interface ImagingToolbarProps {
	selectedImagingStudy?: ImagingStudy | null | undefined;
	imagingViewerState: ImagingViewerState;
	setImagingViewerState: React.Dispatch<React.SetStateAction<ImagingViewerState>>;
	enhancementOn: boolean;
	setEnhancementOn: React.Dispatch<React.SetStateAction<boolean>>;
	isRulerActive: boolean;
	setIsRulerActive: React.Dispatch<React.SetStateAction<boolean>>;
	isPanActive: boolean;
	setIsPanActive: React.Dispatch<React.SetStateAction<boolean>>;
	rulerMeasurements: ViewerRulerMeasurement[];
	setRulerMeasurements: (measurements: ViewerRulerMeasurement[]) => void;
	onReset: () => void;
	imagingViewerNote: string;
	setImagingViewerNote: (note: string) => void;
	imagingViewerSaveState: "saved" | "saving" | "unsaved" | "error" | string;
	imagingViewerSaveTitle: Record<string, string>;
	imagingViewerSaveDetail: string;
	imagingViewerNoteReady: boolean;
	imagingViewerSessionReady: boolean;
	canRetryImagingViewerSave?: boolean | undefined;
	retryImagingViewerSessionSave?: (() => void) | undefined;
	addImagingViewerNoteAnnotation?: (() => void) | undefined;
	imagingViewerAnnotations?: Array<{ id: string; label: string; toothCode?: string | null | undefined; updatedAt: string }> | undefined;
	formatShortDate?: ((date: string) => string) | undefined;
	activeAppointment?: { id: string; date?: string; patientName?: string } | null | undefined;
	activePatient?: { readonly id?: string | undefined; readonly fullName?: string | undefined; readonly name?: string | undefined } | null | undefined;
	effectivePreviewUrl?: string | null | undefined;
	onAttachToTooth?: ((toothCode: string) => Promise<void> | void) | undefined;
	onAttachToVisit?: ((visitId: string) => Promise<void> | void) | undefined;
	showNotes?: boolean;
	isCorrectionOpen?: boolean | undefined;
}

export function ImagingToolbar(props: ImagingToolbarProps) {
	const {
		selectedImagingStudy, imagingViewerState, setImagingViewerState, enhancementOn, setEnhancementOn,
		isRulerActive, setIsRulerActive, isPanActive, setIsPanActive, rulerMeasurements, setRulerMeasurements,
		onReset, imagingViewerNote, setImagingViewerNote, imagingViewerSaveState, imagingViewerSaveTitle,
		imagingViewerSaveDetail, imagingViewerNoteReady, imagingViewerSessionReady, canRetryImagingViewerSave,
		retryImagingViewerSessionSave, addImagingViewerNoteAnnotation, imagingViewerAnnotations, formatShortDate,
		activeAppointment, activePatient, effectivePreviewUrl, onAttachToTooth, onAttachToVisit,
		showNotes = true,
	} = props;

	const previewSrc = effectivePreviewUrl || selectedImagingStudy?.previewUrl;
	const { isCorrectionOpen = false } = props;
	const railBtnCls = "rounded-lg justify-center text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]";
	const activeRailCls = "rounded-lg justify-center border border-[var(--palette-teal-500)] bg-[var(--palette-teal-900)] text-[var(--palette-teal-100)]";

	return (
		<div
			className="imaging-darkroom-rail-wrap flex h-full shrink-0"
			role="toolbar"
			aria-label="Настройки снимка"
			data-radiology-darkroom="true"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
		>
			{/* Компактная вертикальная левая рейка Darkroom (без многоэтажной стены над снимком) */}
			<div className="imaging-darkroom-rail w-11 shrink-0 flex flex-col items-center gap-1 py-2 px-1 bg-[var(--palette-graphite-900)] border-r border-[var(--line)] overflow-y-auto">
				<DenteButton
					variant="ghost"
					size="sm"
					className={railBtnCls}
					type="button"
					title="Повернуть влево"
					aria-label="Повернуть снимок влево"
					onClick={() => setImagingViewerState((state) => ({ ...state, rotationDeg: (state.rotationDeg || 0) - 90 }))}
					leftIcon={<RotateCcw size={14} aria-hidden="true" />}
				/>
				<DenteButton
					variant="ghost"
					size="sm"
					className={railBtnCls}
					type="button"
					title="Повернуть вправо"
					aria-label="Повернуть снимок вправо"
					onClick={() => setImagingViewerState((state) => ({ ...state, rotationDeg: (state.rotationDeg || 0) + 90 }))}
					leftIcon={<RotateCw size={14} aria-hidden="true" />}
				/>
				<DenteButton
					variant="ghost"
					size="sm"
					className={imagingViewerState.flipHorizontal ? activeRailCls : railBtnCls}
					type="button"
					title="Отразить горизонтально"
					aria-label="Отразить снимок по горизонтали"
					aria-pressed={Boolean(imagingViewerState.flipHorizontal)}
					onClick={() => setImagingViewerState((state) => ({ ...state, flipHorizontal: !state.flipHorizontal }))}
					leftIcon={<FlipHorizontal size={14} aria-hidden="true" />}
				/>
				<div className="w-6 h-px bg-[var(--line)] my-0.5 shrink-0" />
				<DenteButton
					variant="ghost"
					size="sm"
					className={railBtnCls}
					type="button"
					title="Увеличить"
					aria-label="Увеличить снимок"
					onClick={() => setImagingViewerState((state) => ({ ...state, zoom: Math.min(3.0, Number(((state.zoom || 1) + 0.15).toFixed(2))) }))}
					leftIcon={<ZoomIn size={14} aria-hidden="true" />}
				/>
				<DenteButton
					variant="ghost"
					size="sm"
					className={railBtnCls}
					type="button"
					title="Уменьшить"
					aria-label="Уменьшить снимок"
					onClick={() => setImagingViewerState((state) => ({ ...state, zoom: Math.max(0.75, Number(((state.zoom || 1) - 0.15).toFixed(2))) }))}
					leftIcon={<ZoomOut size={14} aria-hidden="true" />}
				/>
				<DenteButton
					variant="ghost"
					size="sm"
					className={isPanActive ? activeRailCls : railBtnCls}
					type="button"
					title="Перемещение снимка (Пан)"
					aria-label="Режим перемещения снимка"
					aria-pressed={isPanActive}
					onClick={() => {
						setIsPanActive((prev) => !prev);
						if (!isPanActive) setIsRulerActive(false);
					}}
					leftIcon={<Hand size={14} aria-hidden="true" />}
				/>
				<div className="w-6 h-px bg-[var(--line)] my-0.5 shrink-0" />
				<DenteButton
					variant="ghost"
					size="sm"
					className={imagingViewerState.inverted ? activeRailCls : railBtnCls}
					type="button"
					title="Негатив"
					aria-label="Инверсия снимка (негатив)"
					aria-pressed={Boolean(imagingViewerState.inverted)}
					onClick={() => setImagingViewerState((state) => ({ ...state, inverted: !state.inverted }))}
					leftIcon={<Contrast size={14} aria-hidden="true" />}
				/>
				<DenteButton
					variant="ghost"
					size="sm"
					className={enhancementOn ? activeRailCls : railBtnCls}
					type="button"
					title="Чёткость костных структур"
					aria-label="Переключить локальную чёткость снимка"
					aria-pressed={enhancementOn}
					onClick={() => setEnhancementOn((prev) => !prev)}
					leftIcon={<Sparkles size={14} aria-hidden="true" />}
				/>
				<DenteButton
					variant="ghost"
					size="sm"
					className={isRulerActive ? activeRailCls : railBtnCls}
					type="button"
					title="Калиброванная линейка (мм)"
					aria-label="Включить режим калиброванной линейки"
					aria-pressed={isRulerActive}
					onClick={() => {
						setIsRulerActive((prev) => !prev);
						if (!isRulerActive) setIsPanActive(false);
					}}
					leftIcon={<Ruler size={14} aria-hidden="true" />}
				/>
				<div className="w-6 h-px bg-[var(--line)] my-0.5 shrink-0" />
				<DenteButton
					variant="ghost"
					size="sm"
					className={railBtnCls}
					type="button"
					title="Сбросить все параметры просмотра"
					aria-label="Сбросить настройки снимка"
					onClick={onReset}
					leftIcon={<RefreshCw size={14} aria-hidden="true" />}
				/>
			</div>

			{/* Свёрнутая по умолчанию боковая панель тонкой коррекции, пресетов и привязки */}
			{isCorrectionOpen && (
				<div className="w-[236px] shrink-0 bg-[var(--palette-graphite-900)] border-r border-[var(--line)] p-2.5 flex flex-col gap-3 overflow-y-auto text-[var(--palette-graphite-100)]">
					<ImagingBrightnessContrastSliders imagingViewerState={imagingViewerState} setImagingViewerState={setImagingViewerState} />
					<div className="flex flex-wrap gap-1.5">
						<ImagingOrientationGroup imagingViewerState={imagingViewerState} setImagingViewerState={setImagingViewerState} />
						<ImagingZoomPanGroup imagingViewerState={imagingViewerState} setImagingViewerState={setImagingViewerState} isPanActive={isPanActive} setIsPanActive={setIsPanActive} setIsRulerActive={setIsRulerActive} />
						<ImagingFilterRulerGroup imagingViewerState={imagingViewerState} setImagingViewerState={setImagingViewerState} enhancementOn={enhancementOn} setEnhancementOn={setEnhancementOn} isRulerActive={isRulerActive} setIsRulerActive={setIsRulerActive} setIsPanActive={setIsPanActive} rulerMeasurements={rulerMeasurements} setRulerMeasurements={setRulerMeasurements} />
					</div>
					<ImagingToolbarRightActions
						selectedImagingStudy={selectedImagingStudy}
						activeAppointment={activeAppointment}
						activePatient={activePatient}
						previewSrc={previewSrc}
						rulerMeasurementsCount={rulerMeasurements.length}
						onAttachToTooth={onAttachToTooth}
						onAttachToVisit={onAttachToVisit}
						onReset={onReset}
					/>
				</div>
			)}

			{showNotes && (
				<>
					<ImagingSessionNotesSection
						selectedImagingStudy={selectedImagingStudy} imagingViewerNote={imagingViewerNote}
						setImagingViewerNote={setImagingViewerNote} imagingViewerSaveState={imagingViewerSaveState}
						imagingViewerSaveTitle={imagingViewerSaveTitle} imagingViewerSaveDetail={imagingViewerSaveDetail}
						imagingViewerNoteReady={imagingViewerNoteReady} imagingViewerSessionReady={imagingViewerSessionReady}
						canRetryImagingViewerSave={canRetryImagingViewerSave} retryImagingViewerSessionSave={retryImagingViewerSessionSave}
						addImagingViewerNoteAnnotation={addImagingViewerNoteAnnotation}
					/>
					{imagingViewerAnnotations && imagingViewerAnnotations.length > 0 && (
						<section className="viewer-annotation-list" aria-label="Разметки к снимку">
							{imagingViewerAnnotations.slice(0, 3).map((a) => (
								<article key={a.id}>
									<strong>{a.label}</strong>
									<span>{a.toothCode ?? selectedImagingStudy?.region ?? "Снимок"} · {formatShortDate ? formatShortDate(a.updatedAt) : a.updatedAt}</span>
								</article>
							))}
						</section>
					)}
				</>
			)}
		</div>
	);
}

export default ImagingToolbar;

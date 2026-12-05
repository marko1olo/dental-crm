/**
 * ImagingDarkroomComparisonGrid.tsx — Сетка сравнения 2x1 / 2x2 в тёмной комнате (#090d0c)
 * Поддерживает синхронный Zoom/Pan между всеми слотами и выбор снимка на каждый экран.
 */

import React, { useEffect, useMemo, useState } from "react";
import { ClinicalImageViewer } from "../ClinicalImageViewer.js";
import { useImagingPreviewBlob } from "../useImagingPreviewBlob.js";
import { RvgSensorVectorVisualizer } from "../viewport/RvgSensorVectorVisualizer.js";
import { imagingStudyHasFile } from "../types.js";
import type { ImagingStudy, ImagingViewerState } from "../types.js";

export type DarkroomLayoutMode = "1x1" | "2x1" | "2x2";

export interface ImagingDarkroomComparisonGridProps {
	readonly layoutMode: Exclude<DarkroomLayoutMode, "1x1">;
	readonly studies: readonly ImagingStudy[];
	readonly primaryStudy: ImagingStudy | null | undefined;
	readonly syncZoomPan: boolean;
	readonly imagingViewerState: ImagingViewerState;
	readonly setImagingViewerState: React.Dispatch<React.SetStateAction<ImagingViewerState>>;
	readonly computedViewerImageStyle: React.CSSProperties;
	readonly enhancementOn: boolean;
	readonly isPanActive: boolean;
	readonly imagingKindLabels: Record<string, string>;
	readonly imagingPreviewSource?: ((study: ImagingStudy) => string | undefined) | undefined;
	readonly auth?: {
		readonly denteClinicalReadHeaders?: () => Record<string, string>;
		readonly [key: string]: unknown;
	} | null | undefined;
	readonly onAttachFile?: (() => void) | undefined;
}

interface PaneLocalViewport {
	readonly zoom: number;
	readonly pan: { readonly x: number; readonly y: number };
}

interface DarkroomPaneProps {
	readonly slotIndex: number;
	readonly study: ImagingStudy | null;
	readonly allStudies: readonly ImagingStudy[];
	readonly isPrimarySlot: boolean;
	readonly syncZoomPan: boolean;
	readonly sharedViewerState: ImagingViewerState;
	readonly setSharedViewerState: React.Dispatch<React.SetStateAction<ImagingViewerState>>;
	readonly sharedStyle: React.CSSProperties;
	readonly enhancementOn: boolean;
	readonly isPanActive: boolean;
	readonly imagingKindLabels: Record<string, string>;
	readonly imagingPreviewSource?: ((study: ImagingStudy) => string | undefined) | undefined;
	readonly auth?: ImagingDarkroomComparisonGridProps["auth"];
	readonly onSelectStudyId: (slotIndex: number, studyId: string) => void;
	readonly onAttachFile?: (() => void) | undefined;
}

const DarkroomPane: React.FC<DarkroomPaneProps> = ({
	slotIndex,
	study,
	allStudies,
	isPrimarySlot,
	syncZoomPan,
	sharedViewerState,
	setSharedViewerState,
	sharedStyle,
	enhancementOn,
	isPanActive,
	imagingKindLabels,
	imagingPreviewSource,
	auth,
	onSelectStudyId,
	onAttachFile,
}) => {
	const [localViewport, setLocalViewport] = useState<PaneLocalViewport>({
		zoom: 1,
		pan: { x: 0, y: 0 },
	});

	const { effectivePreviewUrl, isPreviewLoading, previewLoadError } = useImagingPreviewBlob({
		selectedImagingStudy: study ?? null,
		...(imagingPreviewSource ? { imagingPreviewSource } : {}),
		auth,
	});

	const activePan = syncZoomPan ? sharedViewerState.pan || { x: 0, y: 0 } : localViewport.pan;
	const activeZoom = syncZoomPan ? sharedViewerState.zoom || 1 : localViewport.zoom;

	const paneViewerStyle: React.CSSProperties = useMemo(() => {
		if (syncZoomPan) return sharedStyle;
		return {
			...sharedStyle,
			transform: `translate(${localViewport.pan.x}px, ${localViewport.pan.y}px) scale(${localViewport.zoom})`,
		};
	}, [syncZoomPan, sharedStyle, localViewport]);

	const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
		e.preventDefault();
		const delta = e.deltaY < 0 ? 0.1 : -0.1;
		if (syncZoomPan) {
			setSharedViewerState((prev) => ({
				...prev,
				zoom: Math.min(3, Math.max(0.4, Number(((prev.zoom || 1) + delta).toFixed(2)))),
			}));
			return;
		}
		setLocalViewport((prev) => ({
			...prev,
			zoom: Math.min(3, Math.max(0.4, Number((prev.zoom + delta).toFixed(2)))),
		}));
	};

	const handlePanChange = (nextPan: { x: number; y: number }) => {
		if (syncZoomPan) {
			setSharedViewerState((prev) => ({ ...prev, pan: nextPan }));
			return;
		}
		setLocalViewport((prev) => ({ ...prev, pan: nextPan }));
	};

	const studyHasFile = Boolean(study && imagingStudyHasFile(study));
	const studyLabel = study ? `${study.toothCode ? `#${study.toothCode} · ` : ""}${study.title || "Снимок"}` : "Выберите снимок";

	return (
		<div
			className={`relative flex flex-col min-h-[260px] h-full rounded-xl overflow-hidden bg-[#090d0c] border ${
				isPrimarySlot ? "border-[#0d9488]" : "border-[#1f2926]"
			}`}
			data-radiology-darkroom="true"
			data-testid={`darkroom-pane-${slotIndex}`}
			onWheel={handleWheel}
		>
			<div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#090d0c] border-b border-white/10 text-[#f1f5f9] shrink-0">
				<span className="text-xs font-semibold text-[#94a3b8] shrink-0">
					Слот {slotIndex + 1} · {Math.round(activeZoom * 100)}%
				</span>
				{allStudies.length > 0 ? (
					<select
						aria-label={`Выбор снимка для слота ${slotIndex + 1}`}
						className="h-7 flex-1 min-w-0 max-w-full rounded-md border border-white/15 bg-[#111715] px-2 text-xs text-[#f1f5f9] focus:outline-none focus:border-[#0d9488]"
						value={study?.id ?? ""}
						onChange={(e) => onSelectStudyId(slotIndex, e.target.value)}
					>
						{allStudies.map((candidate) => {
							const kindText = imagingKindLabels[candidate.kind] || candidate.title || "Снимок";
							const compactLabel = candidate.toothCode
								? `#${candidate.toothCode} · ${kindText.split(" ")[0]}`
								: (candidate.title || kindText);
							return (
								<option key={candidate.id} value={candidate.id}>
									{compactLabel}
								</option>
							);
						})}
					</select>
				) : (
					<span className="text-xs text-[#94a3b8]">{studyLabel}</span>
				)}
			</div>

			<div className="flex-1 min-h-0 flex flex-col bg-[#090d0c]">
				{effectivePreviewUrl && !previewLoadError && study ? (
					<ClinicalImageViewer
						imageUrl={effectivePreviewUrl}
						enhanced={enhancementOn}
						viewerStyle={paneViewerStyle}
						isPanActive={isPanActive || syncZoomPan}
						pan={activePan}
						onPanChange={handlePanChange}
					/>
				) : (
					<RvgSensorVectorVisualizer
						study={study ?? null}
						loading={isPreviewLoading}
						hasFile={studyHasFile}
						viewerStyle={paneViewerStyle}
						kindLabels={imagingKindLabels}
						{...(onAttachFile ? { onAttachFile } : {})}
					/>
				)}
			</div>
		</div>
	);
};

export const ImagingDarkroomComparisonGrid: React.FC<ImagingDarkroomComparisonGridProps> = ({
	layoutMode,
	studies,
	primaryStudy,
	syncZoomPan,
	imagingViewerState,
	setImagingViewerState,
	computedViewerImageStyle,
	enhancementOn,
	isPanActive,
	imagingKindLabels,
	imagingPreviewSource,
	auth,
	onAttachFile,
}) => {
	const slotCount = layoutMode === "2x2" ? 4 : 2;
	const [slotStudyIds, setSlotStudyIds] = useState<string[]>([]);

	useEffect(() => {
		const orderedPool: string[] = [];
		if (primaryStudy?.id) orderedPool.push(primaryStudy.id);
		for (const s of studies) {
			if (!orderedPool.includes(s.id)) orderedPool.push(s.id);
		}
		setSlotStudyIds((prev) => {
			const next: string[] = [];
			for (let idx = 0; idx < 4; idx += 1) {
				const existing = prev[idx];
				if (existing && studies.some((s) => s.id === existing)) {
					next.push(existing);
				} else {
					const fallback = orderedPool[idx] ?? orderedPool[0] ?? "";
					next.push(fallback);
				}
			}
			return next;
		});
	}, [primaryStudy?.id, studies]);

	const handleSelectStudyId = (slotIndex: number, studyId: string) => {
		setSlotStudyIds((prev) => prev.map((val, idx) => (idx === slotIndex ? studyId : val)));
	};

	const gridClass =
		layoutMode === "2x2"
			? "grid grid-cols-1 md:grid-cols-2 grid-rows-2 gap-2.5 flex-1 min-h-[520px] p-2.5 bg-[#090d0c]"
			: "grid grid-cols-1 md:grid-cols-2 gap-2.5 flex-1 min-h-[460px] p-2.5 bg-[#090d0c]";

	return (
		<div
			className={gridClass}
			data-radiology-darkroom="true"
			data-testid={`darkroom-grid-${layoutMode}`}
		>
			{Array.from({ length: slotCount }, (_, slotIndex) => {
				const chosenId = slotStudyIds[slotIndex];
				const slotStudy =
					studies.find((s) => s.id === chosenId) ??
					(slotIndex === 0 ? primaryStudy ?? studies[0] ?? null : studies[slotIndex] ?? primaryStudy ?? studies[0] ?? null);
				return (
					<DarkroomPane
						key={`darkroom-slot-${slotIndex}`}
						slotIndex={slotIndex}
						study={slotStudy}
						allStudies={studies}
						isPrimarySlot={slotIndex === 0}
						syncZoomPan={syncZoomPan}
						sharedViewerState={imagingViewerState}
						setSharedViewerState={setImagingViewerState}
						sharedStyle={computedViewerImageStyle}
						enhancementOn={enhancementOn}
						isPanActive={isPanActive}
						imagingKindLabels={imagingKindLabels}
						imagingPreviewSource={imagingPreviewSource}
						auth={auth}
						onSelectStudyId={handleSelectStudyId}
						onAttachFile={onAttachFile}
					/>
				);
			})}
		</div>
	);
};

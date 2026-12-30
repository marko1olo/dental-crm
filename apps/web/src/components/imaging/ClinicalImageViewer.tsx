import React, { useEffect, useRef, useState } from "react";
import { useSafeObjectUrl } from "../../hooks/useMemoryLeakGuard.js";
import {
	DARKROOM_TOKEN_SCOPE,
	type DarkroomTokenScope,
} from "./darkroomTokens.js";
import {
	type ClinicalImageViewerProps,
	type ViewerRulerMeasurement,
} from "./clinicalImageViewer/types.js";
import { extractTransformParams } from "./clinicalImageViewer/transformHelpers.js";
import { ClinicalRulerOverlay } from "./clinicalImageViewer/ClinicalRulerOverlay.js";
import { ClinicalEmptyDropzone } from "./clinicalImageViewer/ClinicalEmptyDropzone.js";
import { useClinicalImageInteractions } from "./clinicalImageViewer/useClinicalImageInteractions.js";
import { VisionOverlayLayer } from "./VisionOverlayLayer.js";
import { DenteButton } from "../ui/DenteButton.js";

export type { ClinicalImageViewerProps, ViewerRulerMeasurement };
export { extractTransformParams };

export interface ClinicalViewerContainerStyle extends DarkroomTokenScope {
	"--clinical-viewer-filter": string;
	"--clinical-viewer-transform": string;
}

export function ClinicalImageViewer({
	imageUrl,
	viewerStyle,
	autoRevokeBlobUrl,
	isRulerActive = false,
	pixelSpacingMm = 0.04,
	isCalibrated,
	measurements,
	onMeasurementsChange,
	isPanActive = false,
	pan,
	onPanChange,
	studyTitle,
	studyId,
	deviceModel,
	toothCode,
	attentionZones,
	showAttentionOverlay,
	onMeasureApexLength,
}: ClinicalImageViewerProps) {
	const resolvedImageUrl = useSafeObjectUrl(imageUrl, { autoRevokeBlobStrings: autoRevokeBlobUrl });
	const [imageLoadError, setImageLoadError] = useState(false);
	const [overlayVisible, setOverlayVisible] = useState(showAttentionOverlay ?? true);
	const containerRef = useRef<HTMLDivElement>(null);
	const imageRef = useRef<HTMLImageElement>(null);

	useEffect(() => {
		setImageLoadError(false);
	}, [resolvedImageUrl]);

	const viewerTransform = typeof viewerStyle?.transform === "string" ? viewerStyle.transform : undefined;

	const {
		activeMeasurements,
		drawingRuler,
		handleMouseDown,
		deleteMeasurement,
		isPanning,
	} = useClinicalImageInteractions({
		containerRef,
		imageRef,
		transformStr: viewerTransform,
		isRulerActive,
		isPanActive,
		pan,
		onPanChange,
		measurements,
		onMeasurementsChange,
		pixelSpacingMm,
		toothCode,
		onMeasureApexLength,
	});

	if (!resolvedImageUrl || !resolvedImageUrl.trim() || imageLoadError) {
		return <ClinicalEmptyDropzone imageLoadError={imageLoadError} containerRef={containerRef} />;
	}

	const viewerFilter = typeof viewerStyle?.filter === "string" && viewerStyle.filter ? viewerStyle.filter : "none";
	const cursorStyle = isRulerActive ? "crosshair" : isPanActive ? (isPanning ? "grabbing" : "grab") : "default";
	const containerStyle: ClinicalViewerContainerStyle = {
		...DARKROOM_TOKEN_SCOPE,
		colorScheme: "dark",
		backgroundColor: "var(--palette-graphite-950)",
		"--clinical-viewer-filter": viewerFilter,
		"--clinical-viewer-transform": viewerTransform ?? "none",
		cursor: cursorStyle,
	};

	return (
		<div
			className="clinical-image-container relative w-full h-full min-h-[240px] max-h-full flex-1 flex flex-col overflow-hidden bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] rounded-xl border border-[var(--line)] shadow-inner"
			data-radiology-darkroom="true"
			ref={containerRef}
			role={isRulerActive || isPanActive ? "region" : "img"}
			tabIndex={0}
			aria-label={isRulerActive ? "Измерение длины корневого канала" : isPanActive ? "Панорамирование снимка" : "Просмотрщик снимка"}
			onMouseDown={handleMouseDown}
			style={containerStyle}
		>
			{(toothCode || studyTitle || isRulerActive || (studyId && attentionZones && attentionZones.length > 0)) && (
				<div className="clinical-darkroom-passport shrink-0 flex items-center justify-between gap-2 px-3 py-1 bg-[var(--palette-graphite-900)] border-b border-[var(--line)] text-xs">
					<div className="flex items-center gap-2 min-w-0">
						{toothCode && <span className="text-[var(--palette-teal-300)] font-mono font-bold shrink-0">Зуб #{toothCode}</span>}
						{(toothCode || studyTitle) && (
							<span className="text-[var(--palette-graphite-200)] truncate">{studyTitle || "Рентген-снимок"}</span>
						)}
					</div>
					<div className="flex items-center gap-2 shrink-0">
						{isRulerActive && (
							<span className={isCalibrated === false ? "text-amber-400 font-medium" : "text-[var(--palette-teal-300)] font-mono font-medium"}>
								{isCalibrated === false
									? `⚠️ Требуется калибровка (${pixelSpacingMm} мм/пкс)`
									: `Калибровка: ${pixelSpacingMm} мм/пкс`}
							</span>
						)}
						{studyId && attentionZones && attentionZones.length > 0 && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setOverlayVisible((prev) => !prev)}
								data-testid="vision-overlay-toggle-btn"
								className="px-2 py-0.5 rounded-md bg-[var(--palette-graphite-850)] border border-[var(--primary)]/40 text-[var(--palette-graphite-100)] text-xs font-medium hover:bg-[var(--palette-graphite-800)]"
							>
								{overlayVisible
									? `Скрыть области (${attentionZones.length})`
									: `Подсветка снимка (${attentionZones.length})`}
							</DenteButton>
						)}
					</div>
				</div>
			)}

			<div className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden bg-[var(--palette-graphite-950)]">
				<img
					ref={imageRef}
					src={resolvedImageUrl}
					alt={studyTitle || "Рентгеновский снимок"}
					decoding="async"
					className="clinical-xray-img max-w-none transition-transform duration-75 select-none"
					style={{
						filter: viewerFilter,
						transform: viewerTransform ?? "none",
						transformOrigin: "center center",
					}}
					onError={() => setImageLoadError(true)}
				/>

				<ClinicalRulerOverlay
					activeMeasurements={activeMeasurements}
					isRulerActive={isRulerActive}
					transformStr={viewerTransform}
					drawingRuler={drawingRuler}
					onDeleteMeasurement={deleteMeasurement}
				/>

				{studyId && attentionZones && attentionZones.length > 0 && (
					<VisionOverlayLayer
						studyId={studyId}
						deviceModel={deviceModel}
						zones={attentionZones}
						visible={overlayVisible}
					/>
				)}
			</div>
		</div>
	);
}

export default ClinicalImageViewer;

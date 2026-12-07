import React, { type CSSProperties, useEffect, useRef, useState } from "react";
import { useSafeObjectUrl } from "../../hooks/useMemoryLeakGuard.js";
import {
	type ClinicalImageViewerProps,
	type ViewerRulerMeasurement,
} from "./clinicalImageViewer/types.js";
import { extractTransformParams } from "./clinicalImageViewer/transformHelpers.js";
import { ClinicalRulerOverlay } from "./clinicalImageViewer/ClinicalRulerOverlay.js";
import { ClinicalEmptyDropzone } from "./clinicalImageViewer/ClinicalEmptyDropzone.js";
import { useClinicalImageInteractions } from "./clinicalImageViewer/useClinicalImageInteractions.js";
import { VisionOverlayLayer } from "./VisionOverlayLayer.js";

export type { ClinicalImageViewerProps, ViewerRulerMeasurement };
export { extractTransformParams };

export interface ClinicalViewerContainerStyle extends CSSProperties {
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
		backgroundColor: "#090d0c",
		"--clinical-viewer-filter": viewerFilter,
		"--clinical-viewer-transform": viewerTransform ?? "none",
		cursor: cursorStyle,
	};

	return (
		<div
			className="clinical-image-container relative w-full h-full min-h-[300px] max-h-full flex-1 flex items-center justify-center overflow-hidden bg-[#090d0c] text-[#f1f5f9] rounded-xl border border-[#1f2926] shadow-inner"
			data-radiology-darkroom="true"
			ref={containerRef}
			role={isRulerActive || isPanActive ? "region" : "img"}
			tabIndex={0}
			aria-label={isRulerActive ? "Измерение длины корневого канала" : isPanActive ? "Панорамирование снимка" : "Просмотрщик снимка"}
			onMouseDown={handleMouseDown}
			style={containerStyle}
		>
			{(toothCode || studyTitle) && (
				<div className="clinical-darkroom-hud absolute top-2 left-2 z-20 pointer-events-none px-2.5 py-1 rounded-md bg-[#090d0c]/88 border border-[var(--primary)]/40 text-[#f1f5f9] text-xs font-semibold flex items-center gap-2 shadow-xs">
					{toothCode && <span className="text-[#5eead4] font-mono font-bold">Зуб #{toothCode}</span>}
					<span className="text-[#cbd5e1] font-normal max-w-[260px]">{studyTitle || "Рентген-снимок"}</span>
				</div>
			)}

			{isRulerActive && (
				<div className="clinical-darkroom-hud absolute top-2 right-2 z-20 pointer-events-none px-2.5 py-1 rounded-md bg-[#090d0c]/88 border border-white/15 text-[#f1f5f9] text-xs flex items-center gap-1.5 shadow-xs">
					{isCalibrated === false ? (
						<span className="text-amber-400 font-medium">⚠️ Требуется калибровка ({pixelSpacingMm} мм/пкс)</span>
					) : (
						<span className="text-[#5eead4] font-mono font-medium">Калибровка: {pixelSpacingMm} мм/пкс</span>
					)}
				</div>
			)}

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
				<>
					<button
						type="button"
						onClick={() => setOverlayVisible((prev) => !prev)}
						data-testid="vision-overlay-toggle-btn"
						className="absolute top-2 right-2 z-20 px-2.5 py-1 max-md:min-h-[44px] max-md:px-3 rounded-md bg-[#090d0c]/88 border border-[var(--primary)]/40 text-[#f1f5f9] text-xs font-medium cursor-pointer hover:bg-[#151d1b]"
					>
						{overlayVisible
							? `Скрыть области (${attentionZones.length})`
							: `Подсветка снимка (${attentionZones.length})`}
					</button>
					<VisionOverlayLayer
						studyId={studyId}
						deviceModel={deviceModel}
						zones={attentionZones}
						visible={overlayVisible}
					/>
				</>
			)}
		</div>
	);
}

export default ClinicalImageViewer;

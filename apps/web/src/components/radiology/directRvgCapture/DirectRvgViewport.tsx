import React from "react";
import { Scan, UploadCloud, Zap } from "lucide-react";
import { DirectRvgViewportToolbar } from "../DirectRvgViewportToolbar";
import { RvgFiltersToolbar, DEFAULT_RVG_FILTERS } from "../RvgFiltersToolbar";
import { PROJECTION_TYPES } from "../directRvgTypes";
import type { DirectRvgViewportProps } from "./types";
import { DARKROOM_TOKEN_SCOPE } from "../../imaging/darkroomTokens";
import { DenteButton } from "../../ui";

export const DirectRvgViewport: React.FC<DirectRvgViewportProps> = ({
	modalId,
	sensorStatus,
	acquisitionProgress,
	capturedImage,
	selectedTeeth,
	projectionType,
	panZoom,
	filters,
	onFiltersChange,
	activePresetId,
	onSelectPresetId,
	isSplitCompare,
	onToggleSplitCompare,
	canvasRef,
	isWebGL,
	isDragOver,
	onViewportDragOver,
	onViewportDragLeave,
	onViewportDrop,
	onTriggerCapture,
	onUploadClick,
	onLoadDemo,
	isDemo,
	cssFilterStyle,
	calibratedPixelSpacingMm,
}) => {
	const currentProjection = PROJECTION_TYPES.find((p) => p.id === projectionType);
	const showHud = Boolean(capturedImage) || selectedTeeth.length > 0;

	return (
		<div
			className="rvg-viewport-pane"
			data-radiology-darkroom="true"
			style={DARKROOM_TOKEN_SCOPE}
			data-testid="rvg-viewport-pane"
		>
			{/* Top Float Toolbar with Rotate CW/CCW and Mirror X/Y */}
			<DirectRvgViewportToolbar
				zoom={panZoom.zoom}
				flipH={panZoom.flipH}
				flipV={panZoom.flipV}
				isSplitCompare={isSplitCompare}
				onZoomIn={panZoom.handleZoomIn}
				onZoomOut={panZoom.handleZoomOut}
				onRotate={panZoom.handleRotateCw}
				onRotateCcw={panZoom.handleRotateCcw}
				onToggleFlipH={panZoom.handleToggleFlipH}
				onToggleFlipV={panZoom.handleToggleFlipV}
				onResetTransform={panZoom.handleResetTransform}
				extraSlot={
					<RvgFiltersToolbar
						filters={filters}
						onChange={onFiltersChange}
						activePresetId={activePresetId}
						onSelectPreset={(p) => onSelectPresetId(p.id)}
						isSplitCompare={isSplitCompare}
						onToggleSplitCompare={onToggleSplitCompare}
						onReset={() => {
							onFiltersChange(DEFAULT_RVG_FILTERS);
							onSelectPresetId("standard");
						}}
						layout="toolbar"
					/>
				}
			/>

			{/* Acquiring Animation Overlay */}
			{sensorStatus === "acquiring" && (
				<div className="rvg-acquiring-overlay" data-testid="rvg-acquiring-overlay">
					<div className="rvg-scanner-beam" />
					<Scan className="w-16 h-16 animate-pulse text-[var(--palette-teal-300)]" />
					<div className="text-center">
						<p className="text-sm font-bold tracking-wide text-[var(--palette-teal-200)]">
							Получение снимка с датчика...
						</p>
						<p className="text-xs font-mono text-[var(--palette-teal-200)] mt-1">
							Передача данных {acquisitionProgress}%
						</p>
					</div>
				</div>
			)}

			{/* Viewport Canvas Container with Drag-and-Drop Dropzone Support */}
			<div
				className={`rvg-canvas-container ${panZoom.isDragging ? "grabbing" : ""} ${isDragOver ? "dragover" : ""}`}
				onMouseDown={panZoom.handleMouseDown}
				onMouseMove={panZoom.handleMouseMove}
				onMouseUp={panZoom.handleMouseUp}
				onMouseLeave={panZoom.handleMouseUp}
				onWheel={panZoom.handleWheel}
				onTouchStart={panZoom.handleTouchStart}
				onTouchMove={panZoom.handleTouchMove}
				onTouchEnd={panZoom.handleTouchEnd}
				onTouchCancel={panZoom.handleTouchEnd}
				onDragOver={onViewportDragOver}
				onDragLeave={onViewportDragLeave}
				onDrop={onViewportDrop}
				data-testid="rvg-canvas-container"
			>
				{isDragOver && (
					<div className="rvg-drop-overlay" data-testid="rvg-drop-overlay">
						<UploadCloud className="w-12 h-12 text-[var(--palette-teal-300)] shrink-0" aria-hidden="true" />
						<span className="text-sm font-bold text-[var(--palette-teal-200)]">
							Отпустите файл для загрузки снимка (DICOM, TIFF, PNG, JPG)
						</span>
					</div>
				)}

				{!capturedImage && (
					<div
						className="rvg-empty-sensor-state flex flex-col items-center justify-center w-full p-6 text-center z-10"
						data-testid="rvg-empty-sensor-state"
					>
						{sensorStatus === "not_detected" ? (
							<>
								<div className="w-12 h-12 rounded-full bg-[var(--warn-bg)] border border-[rgba(251,191,36,0.40)] flex items-center justify-center mb-3 text-[var(--warn-fg)]">
									<Zap className="w-6 h-6 text-current shrink-0" />
								</div>
								<h3 className="text-base font-semibold text-[var(--palette-graphite-100)] mb-1.5">
									Нет подключённого датчика
								</h3>
								<p className="text-xs max-w-md leading-relaxed text-[var(--palette-graphite-200)] mb-4">
									Подключите визиограф, выберите папку приёма снимков, перетащите файл сюда или вставьте снимок из буфера.
								</p>
							</>
						) : (
							<>
								<div className="w-12 h-12 rounded-full bg-[rgba(94,234,212,0.14)] border border-[rgba(94,234,212,0.40)] flex items-center justify-center mb-3 text-[var(--palette-teal-200)]">
									<Zap className="w-6 h-6 animate-pulse text-current shrink-0" />
								</div>
								<h3 className="text-base font-semibold text-[var(--palette-graphite-100)] mb-1.5">
									Готов к приёму снимка
								</h3>
								<p className="text-xs max-w-md leading-relaxed text-[var(--palette-graphite-200)] mb-4">
									Выполните снимок на аппарате — кадр появится автоматически. Также можно перетащить файл сюда или вставить из буфера.
								</p>
							</>
						)}
						<div className="rvg-empty-actions flex gap-2.5 items-center flex-wrap justify-center">
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="btn-rvg-trigger-empty-capture"
								onClick={(e) => {
									e.stopPropagation();
									onTriggerCapture();
								}}
								className="rvg-empty-btn-secondary shrink-0"
								title="Выполнить захват с датчика (клавиша пробел)"
								leftIcon={<Zap className="w-4 h-4 shrink-0" />}
							>
								<span>Захват снимка</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								data-testid="btn-rvg-upload-disk"
								onClick={(e) => {
									e.stopPropagation();
									onUploadClick();
								}}
								className="rvg-empty-btn-secondary shrink-0"
								leftIcon={<UploadCloud className="w-4 h-4 shrink-0" />}
							>
								<span>Загрузить с диска</span>
							</DenteButton>
							{isDemo && (
								<DenteButton
									type="button"
									variant="ghost"
									data-testid="btn-rvg-load-demo"
									onClick={(e) => {
										e.stopPropagation();
										onLoadDemo();
									}}
									className="rvg-empty-btn-demo shrink-0"
								>
									<span>Показать демо-снимок</span>
								</DenteButton>
							)}
						</div>
					</div>
				)}

				{capturedImage && isWebGL ? (
					<canvas
						ref={canvasRef}
						className="rvg-render-canvas"
						style={{
							transform: `translate(${panZoom.pan.x}px, ${panZoom.pan.y}px) scale(${panZoom.zoom}) rotate(${panZoom.rotation}deg) scaleX(${panZoom.flipH ? -1 : 1}) scaleY(${panZoom.flipV ? -1 : 1})`,
							filter: isSplitCompare ? "none" : undefined,
							maxWidth: "92%",
							maxHeight: "92%",
							objectFit: "contain",
							borderRadius: "0.5rem",
							boxShadow: "0 10px 40px rgba(0, 0, 0, 0.8)",
						}}
						data-testid="rvg-render-canvas"
					/>
				) : capturedImage ? (
					<>
						<img
							src={capturedImage}
							alt={`Снимок зуба ${selectedTeeth.join(", ")}`}
							className="rvg-render-canvas"
							style={{
								transform: `translate(${panZoom.pan.x}px, ${panZoom.pan.y}px) scale(${panZoom.zoom}) rotate(${panZoom.rotation}deg) scaleX(${panZoom.flipH ? -1 : 1}) scaleY(${panZoom.flipV ? -1 : 1})`,
								filter: isSplitCompare ? "none" : cssFilterStyle,
								maxWidth: "92%",
								maxHeight: "92%",
								objectFit: "contain",
								borderRadius: "0.5rem",
								boxShadow: "0 10px 40px rgba(0, 0, 0, 0.8)",
							}}
							data-testid="rvg-render-canvas"
						/>
						<canvas
							ref={canvasRef}
							style={{ display: "none" }}
						/>
					</>
				) : (
					<canvas
						ref={canvasRef}
						style={{ display: "none" }}
					/>
				)}
			</div>

			{/* Viewport HUD Telemetry (0px calibration noise when no image or sensor) */}
			{showHud && (
				<div className="rvg-hud-overlay">
					<div className="rvg-hud-card font-sans">
						{selectedTeeth.length > 0 ? (
							<>
								<span className="text-[var(--palette-teal-300)] font-bold tabular-nums">Зуб {selectedTeeth.join(", ")}</span>{" · "}
							</>
						) : null}
						<span>{currentProjection?.shortLabel ?? "Прицельный"}</span>
					</div>
					{capturedImage && calibratedPixelSpacingMm !== undefined ? (
						<div className="rvg-hud-card text-right" data-testid="rvg-calibration-badge">
							<span>Калибровка: {calibratedPixelSpacingMm} мм/пикс</span>
						</div>
					) : null}
				</div>
			)}
		</div>
	);
};

export default DirectRvgViewport;

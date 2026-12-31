import React from "react";
import { Scan } from "lucide-react";
import { RadiologyClinicalHud } from "../RadiologyClinicalHud.js";
import { RadiologyCalibratedScaleRuler } from "../RadiologyCalibratedScaleRuler.js";
import { showToast } from "../../GlobalToast.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { detectConnectedSensors } from "../sensorGateway/hardwareDetection.js";
import type { SensorViewerState, SensorStudyViewerProps } from "./types.js";
import { DenteButton, DenteFileDropzone } from "../../ui";

export interface ViewerCanvasViewportProps {
	readonly state: SensorViewerState;
	readonly props: SensorStudyViewerProps;
}

export const ViewerCanvasViewport: React.FC<ViewerCanvasViewportProps> = ({ state, props }) => {
	const {
		containerRef,
		canvasRef,
		activeStudy,
		activeImageUrl,
		effectiveTooth,
		isFullscreen,
		setIsFullscreen,
		handleClose,
		zoom,
		pixelPitchMicrons,
		activeTool,
		handleProcessUploadedFile,
		handleWheel,
		handleMouseDown,
		handleMouseMove,
		handleMouseLeave,
		handleMouseUp,
		handleCanvasClick,
		handleTouchStart,
		handleTouchMove,
		handleTouchEnd,
		handleTouchCancel,
		isMobile,
	} = state;

	const {
		patientName,
		patientBirthDate,
		patientAge,
		patientGender,
		medicalCardNumber,
		onConnectRvg,
	} = props;

	const [isCheckingRvg, setIsCheckingRvg] = React.useState(false);
	const isCheckingRvgRef = React.useRef(false);
	const isMountedRef = React.useRef(true);

	React.useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
		};
	}, []);

	const handleConnectRvg = React.useCallback(async () => {
		if (onConnectRvg) {
			onConnectRvg();
			return;
		}
		if (isCheckingRvgRef.current) return;
		isCheckingRvgRef.current = true;
		setIsCheckingRvg(true);
		try {
			const res = await detectConnectedSensors();
			if (!isMountedRef.current) return;
			if (res.isDetected) {
				showToast(`Обнаружен датчик: ${res.sensorModelName}`, "success");
			} else {
				showToast(
					"Датчик визиографа не найден. Подключите его по USB или загрузите снимок из файла.",
					"info",
				);
			}
		} catch (err) {
			if (isMountedRef.current) {
				clientLogger.warn("[ViewerCanvasViewport] Не удалось проверить датчик визиографа", err, {
					module: "Radiology",
				});
				showToast(
					"Не удалось проверить датчик визиографа. Повторите попытку или загрузите снимок из файла.",
					"warning",
				);
			}
		} finally {
			isCheckingRvgRef.current = false;
			if (isMountedRef.current) {
				setIsCheckingRvg(false);
			}
		}
	}, [onConnectRvg]);

	return (
		<div
			ref={containerRef}
			style={{
				flex: 1,
				position: "relative",
				overflow: "hidden",
				backgroundColor: "var(--paper-strong, #020617)",
			}}
			className="sensor-viewport-container"
		>
			{/* Fullscreen Clinical HUD (Top-Left) — Telemetry without kV/mA */}
			{(!isMobile || isFullscreen) && (
				<RadiologyClinicalHud
					patientName={
						(activeStudy && "patientName" in activeStudy ? activeStudy.patientName : undefined) ||
						patientName
					}
					patientBirthDate={
						(activeStudy && "patientBirthDate" in activeStudy ? activeStudy.patientBirthDate : undefined) ||
						patientBirthDate
					}
					patientAge={patientAge}
					patientGender={patientGender}
					medicalCardNumber={
						(activeStudy && "medicalCardNumber" in activeStudy ? activeStudy.medicalCardNumber : undefined) ||
						medicalCardNumber
					}
					toothFdi={effectiveTooth}
					modalityLabel={activeStudy?.modalityLabel || "IO-СЕНСОР (ВНУТРИРОТОВОЙ СЕНСОР)"}
					studyDate={activeStudy?.studyDate}
					isFullscreen={isFullscreen}
					onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
					onClose={handleClose}
				/>
			)}

			{/* Vertical 5 mm Calibrated Ladder Scale Ruler (Left Edge, when image loaded) */}
			{Boolean(activeImageUrl) && (
				<RadiologyCalibratedScaleRuler
					zoom={zoom}
					pixelPitchMicrons={pixelPitchMicrons}
					sensorModelOrDevice={
						(activeStudy && "apparatusModel" in activeStudy && activeStudy.apparatusModel) ||
						(activeStudy && "metadata" in activeStudy && activeStudy.metadata?.apparatusModel) ||
						"vatech_ezsensor"
					}
					targetLengthMm={5.0}
					position="left"
				/>
			)}

			{/* Empty state when no image is loaded */}
			{!activeImageUrl && (
				<div
					className="absolute inset-0 flex flex-col items-center justify-center max-md:justify-start max-md:pt-6 max-md:pb-48 max-md:overflow-y-auto p-6 text-[var(--ink)] gap-4 z-10"
					data-testid="sensor-viewer-empty-placeholder"
				>
					<div className="w-14 h-14 rounded-2xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center shadow-sm">
						<Scan size={32} className="text-[var(--palette-teal-200)]" />
					</div>
					<div className="text-center max-w-sm">
						<h3 className="text-sm font-semibold text-[var(--ink)] mb-1">Снимки пока не загружены</h3>
						<p className="text-xs text-[var(--ink-muted)]">
							Выберите снимок в истории исследований пациента, загрузите локальный файл или выполните захват с визиографа
						</p>
					</div>
					<div className="flex flex-wrap items-center justify-center gap-2">
						<DenteFileDropzone
							compact
							accept="image/*,.dcm,application/dicom"
							selectLabel="+ Загрузить снимок или DICOM"
							testId="btn-empty-upload-image"
							onFilesSelected={(files) => {
								const file = files[0];
								if (file) handleProcessUploadedFile(file);
							}}
						/>
						<DenteButton
							variant="secondary"
							onClick={() => void handleConnectRvg()}
							aria-busy={isCheckingRvg}
							className="px-3.5 text-xs font-medium gap-2"
							data-testid="btn-empty-connect-rvg"
						>
							<span className="inline-block align-middle w-2 h-2 rounded-full bg-[var(--ok-fg)]" aria-hidden="true" />
							<span>{isCheckingRvg ? "Проверяем датчик" : "Подключить визиограф"}</span>
						</DenteButton>
					</div>
				</div>
			)}

			{/* Active Canvas Layer */}
			<canvas
				ref={canvasRef}
				data-testid="sensor-viewer-canvas"
				style={{
					width: "100%",
					height: "100%",
					display: "block",
					touchAction: "none",
					cursor:
						activeTool === "ruler" || activeTool === "curved_canal"
							? "crosshair"
							: activeTool === "magnifier"
							? "crosshair"
							: "grab",
				}}
				onWheel={handleWheel}
				onMouseDown={handleMouseDown}
				onMouseMove={handleMouseMove}
				onMouseLeave={handleMouseLeave}
				onMouseUp={handleMouseUp}
				onClick={handleCanvasClick}
				onTouchStart={handleTouchStart}
				onTouchMove={handleTouchMove}
				onTouchEnd={handleTouchEnd}
				onTouchCancel={handleTouchCancel}
				onContextMenu={(e) => e.preventDefault()}
			/>
		</div>
	);
};

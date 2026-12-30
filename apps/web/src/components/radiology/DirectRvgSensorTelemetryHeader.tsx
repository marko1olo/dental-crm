import React from "react";
import { Camera, CheckCircle2, HardDrive, UploadCloud, X, Zap } from "lucide-react";
import type { SensorCaptureStatus } from "./directRvgTypes";
import { DenteButton, DenteSelect } from "../ui";

export interface DirectRvgSensorItem {
	id: string;
	name: string;
	resolution: string;
	pixelSpacing: number;
	brandName?: string | undefined;
}

export interface DirectRvgSensorTelemetryHeaderProps {
	readonly modalId?: string;
	readonly patientName?: string;
	readonly patientCardNumber?: string;
	readonly doctorName?: string;
	readonly onClose?: () => void;
	readonly sensorStatus: SensorCaptureStatus;
	readonly acquisitionProgress: number;
	readonly selectedSensorModel: string;
	readonly onSelectSensorModel: (modelId: string) => void;
	readonly availableSensors: DirectRvgSensorItem[];
	readonly radiationDoseText?: string;
	readonly onTriggerCapture: () => void;
	readonly uploadAction?: React.ReactNode;
	readonly onUploadClick?: () => void;
	readonly onAutoDetectSensor?: (() => void) | undefined;
	readonly onTestSensorConnection?: (() => void) | undefined;
	readonly onOpenCatalog?: (() => void) | undefined;
	readonly isDetectingSensor?: boolean | undefined;
	readonly sensorStatusMessage?: string | undefined;
	readonly hasImage?: boolean | undefined;
}

/**
 * DirectRvgSensorTelemetryHeader
 *
 * Compact Apple HIG telemetry and control header for RVG intraoral sensor capture.
 * Displays:
 * - Patient / Doctor metadata
 * - Quiet equipment status pill: "Vatech EzSensor — Датчик готов (Auto-Trigger)"
 * - Direct capture trigger and disk upload buttons
 *
 * Governed by Mandate 8e (Doctor Autonomy) and Mandate 8zd (Rebuild Rotten Seeds Law).
 */
function formatHeaderCardLabel(rawCard?: string): string {
	const trimmed = rawCard?.trim() ?? "";
	if (!trimmed || trimmed === "Карта не выбрана") return "";
	const withoutPrefix = trimmed.replace(/^ЭМК\s*№?\s*/i, "").replace(/^043\/[уy]-?/i, "").trim();
	// Suppress raw UUID / 8-hex-char internal ID prefixes from visible clinic header
	if (/^[0-9a-f]{8}(?:-[0-9a-f-]{4,})?$/i.test(withoutPrefix)) return "";
	if (trimmed.startsWith("ЭМК")) return trimmed;
	return `Карта №${withoutPrefix}`;
}

export const DirectRvgSensorTelemetryHeader: React.FC<DirectRvgSensorTelemetryHeaderProps> = ({
	modalId,
	patientName,
	patientCardNumber,
	doctorName,
	onClose,
	sensorStatus,
	acquisitionProgress,
	selectedSensorModel,
	onSelectSensorModel,
	availableSensors,
	onTriggerCapture,
	uploadAction,
	onUploadClick,
	onAutoDetectSensor,
	onTestSensorConnection,
	onOpenCatalog,
	isDetectingSensor,
	sensorStatusMessage,
	hasImage = true,
}) => {
	const currentSensor = availableSensors.find((s) => s.id === selectedSensorModel) || availableSensors[0];
	const isSensorDetected = selectedSensorModel && selectedSensorModel !== "none" && sensorStatus !== "not_detected";
	const sensorDisplayName = currentSensor?.name
		? (currentSensor.name.split("(")[0]?.trim() || "Визиограф RVG")
		: "Визиограф RVG";
	const formattedCard = formatHeaderCardLabel(patientCardNumber);
	const displayPatient = patientName?.trim() || "";
	const rawDoctor = doctorName?.trim() ?? "";
	const displayDoctor = rawDoctor && rawDoctor !== "—" && rawDoctor !== "Лечащий врач" ? rawDoctor : "";
	const subtitleTitle = [
		displayPatient,
		formattedCard,
		displayDoctor ? `Врач: ${displayDoctor}` : "",
	].filter(Boolean).join(" · ");

	return (
		<div className="rvg-capture-header">
			{/* Left: Modality Title & Patient Meta */}
			<div className="rvg-header-title-group">
				<div className="rvg-sensor-icon-box">
					<Camera className="w-5 h-5 text-[var(--palette-teal-300)]" />
				</div>
				<div className="rvg-header-titles">
					<h2 id={modalId ? `${modalId}-title` : undefined} className="rvg-header-title">
						<span>Прицельный снимок</span>
						<span
							className="rvg-badge-autotrigger"
							title="Ожидание снимка в папке приёма · без конфликта с ПО визиографа"
							data-testid="rvg-non-conflicting-badge"
						>
							Автоприём с датчика
						</span>
					</h2>
					<p
						className="rvg-header-subtitle"
						title={subtitleTitle}
					>
						{displayPatient}
						{formattedCard ? <span className="max-sm:hidden"> · {formattedCard}</span> : null}
						{displayDoctor ? <span className="max-sm:hidden"> · Врач: {displayDoctor}</span> : null}
					</p>
				</div>
			</div>

			{/* Center: Quiet Equipment Telemetry Banner (single status SSOT) */}
			<div
				className={`rvg-sensor-status-banner rvg-status-${sensorStatus} ${!isSensorDetected ? "rvg-status-not_detected" : ""}`}
				data-testid="rvg-sensor-status-banner"
			>
				<div
					className="rvg-sensor-status-state"
					data-testid="rvg-sensor-health-chip"
					title={sensorStatusMessage || (isSensorDetected ? "Датчик готов" : "Датчик не подключён")}
				>
					<div className="rvg-status-indicator-dot" />
					<span className="rvg-status-badge">
						{isSensorDetected ? (
							<>
								{availableSensors.length > 1 ? "" : `${sensorDisplayName} — `}
								{sensorStatus === "ready" && (sensorStatusMessage || "Датчик готов")}
								{sensorStatus === "acquiring" && `Получение данных (${acquisitionProgress}%)`}
								{sensorStatus === "captured" && "Кадр получен"}
							</>
						) : (
							<span title={sensorStatusMessage || "Датчик не подключён"}>Датчик не подключён</span>
						)}
					</span>
				</div>

				{/* Discreet sensor model select dropdown */}
				{availableSensors.length > 1 && (
					<div className="rvg-telemetry-chip rvg-sensor-model-chip" title="Модель активного датчика">
						<HardDrive className="w-3.5 h-3.5 text-[var(--palette-teal-300)] shrink-0" />
						<DenteSelect
							value={selectedSensorModel}
							options={[
								{ value: "none", label: "Автопоиск" },
								...availableSensors.map((sensor) => ({
									value: sensor.id,
									label: sensor.name,
								})),
							]}
							onChange={onSelectSensorModel}
							testId="rvg-sensor-device-select"
							ariaLabel="Выбор модели датчика"
						/>
					</div>
				)}

				{/* Discreet Hardware diagnostics actions */}
				<div className="rvg-diagnostics-actions">
					{onAutoDetectSensor && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onAutoDetectSensor}
							className="rvg-chip-btn shrink-0"
							data-testid="btn-rvg-auto-detect-sensor"
							title="Найти подключённый датчик"
						>
							{isDetectingSensor ? "Поиск" : "Найти"}
						</DenteButton>
					)}
					{onTestSensorConnection && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onTestSensorConnection}
							className="rvg-chip-btn shrink-0"
							data-testid="btn-rvg-test-connection"
							title="Проверить связь и калибровку датчика"
						>
							Проверить
						</DenteButton>
					)}
					{onOpenCatalog && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onOpenCatalog}
							className="rvg-chip-btn shrink-0"
							data-testid="btn-rvg-open-catalog"
							title="Каталог моделей визиографов"
						>
							Каталог
						</DenteButton>
					)}
				</div>
			</div>

			{/* Right: Actions (hidden while empty canvas already shows Capture/Upload; pinned Close always visible) */}
			<div className="rvg-header-actions">
				{hasImage && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onTriggerCapture}
						className="rvg-trigger-btn shrink-0"
						data-testid="rvg-trigger-exposure-btn"
						title={
							sensorStatus === "acquiring"
								? "Идёт передача кадра с датчика"
								: "Захват с датчика (клавиша пробел)"
						}
						leftIcon={<Zap className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>
							{sensorStatus === "acquiring" ? "Передача" : "Захват"}
						</span>
					</DenteButton>
				)}

				{/* Disk Upload Button (or hidden file input when empty canvas shows its own button) */}
				{hasImage
					? (uploadAction ?? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onUploadClick}
							className="rvg-trigger-btn shrink-0"
							data-testid="rvg-upload-file-btn"
							title="Загрузить снимок с диска (DICOM, TIFF, PNG, JPG)"
							leftIcon={<UploadCloud className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Загрузить</span>
						</DenteButton>
					))
					: uploadAction}

				{/* Close Button — strictly shrink-0 so it never clips outside header */}
				{onClose && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="rvg-close-btn px-0 shrink-0"
						aria-label="Закрыть окно захвата"
						data-testid="rvg-modal-close-btn"
					>
						<X className="w-4 h-4 shrink-0" />
					</DenteButton>
				)}
			</div>
		</div>
	);
};

export default DirectRvgSensorTelemetryHeader;

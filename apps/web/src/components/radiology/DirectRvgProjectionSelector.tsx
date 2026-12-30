import React from "react";
import { Activity, Layers } from "lucide-react";
import { PROJECTION_TYPES, type ProjectionAngleType, type SensorCaptureStatus } from "./directRvgTypes";
import { DenteButton } from "../ui";

export type AnatomicalZone = "incisor" | "premolar" | "molar";
export type PatientCategory = "adult" | "child";

export interface DirectRvgProjectionSelectorProps {
	projectionType: ProjectionAngleType;
	onSelectProjectionType: (projId: ProjectionAngleType, typicalExposureSec?: number | undefined) => void;
	patientCategory?: PatientCategory | undefined;
	onChangePatientCategory?: ((category: PatientCategory) => void) | undefined;
	anatomicalZone?: AnatomicalZone | undefined;
	onChangeAnatomicalZone?: ((zone: AnatomicalZone) => void) | undefined;
	sensorStatus?: SensorCaptureStatus | undefined;
	isSensorDetected?: boolean | undefined;
	// Backward-compatibility props (no longer used in UI)
	voltageKv?: number | undefined;
	onChangeVoltageKv?: ((val: number) => void) | undefined;
	currentMa?: number | undefined;
	onChangeCurrentMa?: ((val: number) => void) | undefined;
	exposureSec?: number | undefined;
	onChangeExposureSec?: ((val: number) => void) | undefined;
}

const ANATOMICAL_ZONES: Array<{ id: AnatomicalZone; label: string; hint: string }> = [
	{ id: "incisor", label: "Резцы / Клыки", hint: "Фронтальная группа" },
	{ id: "premolar", label: "Премоляры", hint: "Малые коренные" },
	{ id: "molar", label: "Моляры", hint: "Жевательная группа" },
];

export const DirectRvgProjectionSelector: React.FC<DirectRvgProjectionSelectorProps> = ({
	projectionType,
	onSelectProjectionType,
	anatomicalZone = "molar",
	onChangeAnatomicalZone,
	sensorStatus,
	isSensorDetected,
}) => {
	const isDetected = isSensorDetected ?? (sensorStatus ? sensorStatus !== "not_detected" : true);
	return (
		<div className="rvg-dock-section" data-testid="rvg-projection-dock-section">
			<div className="rvg-section-header">
				<span className="rvg-section-header-title">
					<Layers className="w-3.5 h-3.5 text-[var(--palette-teal-300)]" />
					Анатомическая зона и проекция
				</span>
			</div>

			{/* 1. 1-Click Anatomical Zone Presets (Incisor / Premolar / Molar) */}
			<div className="mb-2">
				<span className="text-[11px] font-semibold text-[var(--muted,#94a3b8)] block mb-1">Анатомическая группа:</span>
				<div className="rvg-zone-presets" data-testid="rvg-anatomical-zone-presets">
					{ANATOMICAL_ZONES.map((zone) => {
						const isActive = anatomicalZone === zone.id;
						return (
							<DenteButton
								key={zone.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChangeAnatomicalZone?.(zone.id)}
								className={`rvg-zone-btn ${isActive ? "active" : ""}`}
								data-testid={`rvg-zone-${zone.id}`}
								title={zone.hint}
							>
								<span className="truncate">{zone.label}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* 2. Clinical Projection Angles (Periapical / Bitewing / Occlusal) */}
			<div className="mb-2.5">
				<span className="text-[11px] font-semibold text-[var(--muted,#94a3b8)] block mb-1">Угол проекции:</span>
				<div className="rvg-projection-chips" data-testid="rvg-projection-chips">
					{PROJECTION_TYPES.map((proj) => {
						const isActive = projectionType === proj.id;
						return (
							<DenteButton
								key={proj.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onSelectProjectionType(proj.id, proj.typicalExposureSec)}
								className={`rvg-projection-btn ${isActive ? "active" : ""}`}
								data-testid={`rvg-projection-${proj.id}`}
							>
								<span className="text-xs font-semibold truncate">
									{proj.label}
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* 3. Sensor readiness note (shown only when connected — no 3x duplicate of disconnected status) */}
			{isDetected && (
				<div
					className="flex items-center gap-2 p-2 rounded-lg bg-[rgba(94,234,212,0.14)] border border-[rgba(94,234,212,0.40)] text-[var(--palette-teal-200)]"
					data-testid="rvg-auto-trigger-status"
				>
					<Activity className="w-4 h-4 text-[var(--palette-teal-300)] shrink-0" />
					<div className="min-w-0 flex-1 flex items-center justify-between gap-2">
						<span className="text-xs font-medium truncate">
							Ожидание снимка из папки приёма
						</span>
						<span className="text-[11px] px-1.5 py-0.5 rounded bg-[rgba(94,234,212,0.18)] text-[var(--palette-teal-200)] font-semibold shrink-0">
							Готов
						</span>
					</div>
				</div>
			)}
		</div>
	);
};

export default DirectRvgProjectionSelector;

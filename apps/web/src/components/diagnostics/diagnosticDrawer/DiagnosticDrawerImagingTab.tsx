import React, { useState } from "react";
import { ClinicalPhotoProtocolModal } from "../../photography/ClinicalPhotoProtocolModal";
import { DirectRvgCaptureModal } from "../../radiology/DirectRvgCaptureModal";
import { SensorStudyViewer } from "../../radiology/SensorStudyViewer";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { detectConnectedSensors } from "../../radiology/sensorGateway/hardwareDetection";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useVisitStore } from "../../../store/visitStore";
import { DiagnosticImagingMetricsGrid } from "./DiagnosticImagingMetricsGrid";
import { DiagnosticImagingSensorsList } from "./DiagnosticImagingSensorsList";
import { ResponsiveModalSurface } from "../../ui";
import { DARKROOM_TOKEN_SCOPE } from "../../imaging/darkroomTokens";

export interface DiagnosticDrawerImagingTabProps {
	readonly onOverlayActiveChange?: ((active: boolean) => void) | undefined;
}

export const DiagnosticDrawerImagingTab: React.FC<DiagnosticDrawerImagingTabProps> = ({
	onOverlayActiveChange,
}) => {
	const [isPhotoOpen, setIsPhotoOpen] = useState(false);
	const [isRvgOpen, setIsRvgOpen] = useState(false);
	const [isViewerOpen, setIsViewerOpen] = useState(false);
	const [isCheckingSensors, setIsCheckingSensors] = useState(false);
	const [sensorStatus, setSensorStatus] = useState<string>("Готов к съёмке с датчика");

	React.useEffect(() => {
		onOverlayActiveChange?.(isPhotoOpen || isRvgOpen || isViewerOpen);
		return () => onOverlayActiveChange?.(false);
	}, [isPhotoOpen, isRvgOpen, isViewerOpen, onOverlayActiveChange]);

	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const patientCoreDraft = usePatientStore((s) => s.patientCoreDraft);
	const activeToothNumber = useVisitStore((s) => s.activeToothNumber);
	const activeDoctorName = useAppStore((s) => s.activeDoctorName)?.trim() || undefined;

	const patientName = patientCoreDraft.fullName?.trim() || undefined;
	const patientId = selectedPatientId || undefined;
	const activeTooth = activeToothNumber ? String(activeToothNumber) : undefined;

	const handleCheckSensors = async () => {
		setIsCheckingSensors(true);
		try {
			const res = await detectConnectedSensors();
			setIsCheckingSensors(false);
			if (res.isDetected) {
				setSensorStatus(`${res.sensorModelName} — Активен (${res.calibratedResolution})`);
				showToast(`Обнаружен датчик: ${res.sensorModelName}`, "success", 3000);
			} else {
				setSensorStatus("Датчик не обнаружен (USB / Hot Folder)");
				showToast("Аппаратный датчик визиографа не обнаружен", "info", 3000);
			}
		} catch (err) {
			setIsCheckingSensors(false);
			setSensorStatus("Датчик не обнаружен");
			clientLogger.warn("Sensor detection failed", err, { module: "DiagnosticDrawerImagingTab" });
			showToast("Ошибка опроса оборудования", "warning", 3000);
		}
	};

	return (
		<div className="dente-diagnostic-imaging-tab" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
			<DiagnosticImagingMetricsGrid
				sensorStatus={sensorStatus}
				isCheckingSensors={isCheckingSensors}
				onOpenPhoto={() => setIsPhotoOpen(true)}
				onOpenRvg={() => setIsRvgOpen(true)}
				onOpenViewer={() => setIsViewerOpen(true)}
				onCheckSensors={handleCheckSensors}
			/>

			<DiagnosticImagingSensorsList />

			<ResponsiveModalSurface
				open={isViewerOpen}
				onClose={() => setIsViewerOpen(false)}
				title="Просмотрщик 2D-снимков"
				subtitle={patientName}
				size="xl"
				testId="modal-visiograph-study-viewer"
			>
				<div
					className="w-full h-[620px] max-h-[75vh] rounded-xl overflow-hidden bg-[var(--palette-graphite-950)]"
					data-radiology-darkroom="true"
					style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
				>
					<SensorStudyViewer
						patientName={patientName ?? ""}
						toothFdiCode={activeTooth}
						onConnectRvg={() => {
							setIsViewerOpen(false);
							setIsRvgOpen(true);
						}}
						onClose={() => setIsViewerOpen(false)}
					/>
				</div>
			</ResponsiveModalSurface>

			{isPhotoOpen && (
				<ClinicalPhotoProtocolModal
					isOpen={true}
					onClose={() => setIsPhotoOpen(false)}
					patientName={patientName}
					patientId={patientId}
					doctorName={activeDoctorName}
				/>
			)}

			{isRvgOpen && (
				<DirectRvgCaptureModal
					isOpen={true}
					onClose={() => setIsRvgOpen(false)}
					patientName={patientName}
					patientId={patientId}
					initialToothFdi={activeTooth}
					doctorName={activeDoctorName}
				/>
			)}
		</div>
	);
};

export default DiagnosticDrawerImagingTab;

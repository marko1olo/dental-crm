import React from "react";
import { DirectRvgSensorTelemetryHeader } from "../DirectRvgSensorTelemetryHeader";
import type { DirectRvgDeviceSelectorProps } from "./types";
import { DenteFileDropzone } from "../../ui";

export const DirectRvgDeviceSelector: React.FC<DirectRvgDeviceSelectorProps & { readonly onProcessFile?: ((file: File) => Promise<boolean>) | undefined }> = ({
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
	onAutoDetectSensor,
	onTestSensorConnection,
	isDetectingSensor,
	sensorStatusMessage,
	onProcessFile,
	onOpenCatalog,
}) => {
	const uploadActionSlot = (
		<div data-testid="rvg-upload-file-btn" title="Загрузить снимок с диска (DICOM, TIFF, PNG, JPG)">
			<DenteFileDropzone
				compact
				accept=".dcm,.dicom,.tif,.tiff,.png,.jpg,.jpeg,.webp,image/*"
				selectLabel="Загрузить"
				testId="rvg-file-input"
				onFilesSelected={(files) => {
					const file = files[0];
					if (file) void onProcessFile?.(file);
				}}
			/>
		</div>
	);

	return (
		<DirectRvgSensorTelemetryHeader
			modalId={modalId}
			patientName={patientName}
			patientCardNumber={patientCardNumber}
			doctorName={doctorName}
			onClose={onClose}
			sensorStatus={sensorStatus}
			acquisitionProgress={acquisitionProgress}
			selectedSensorModel={selectedSensorModel}
			onSelectSensorModel={onSelectSensorModel}
			availableSensors={availableSensors}
			onTriggerCapture={onTriggerCapture}
			onAutoDetectSensor={onAutoDetectSensor}
			onTestSensorConnection={onTestSensorConnection}
			isDetectingSensor={isDetectingSensor}
			sensorStatusMessage={sensorStatusMessage}
			onOpenCatalog={onOpenCatalog}
			uploadAction={uploadActionSlot}
		/>
	);
};

export default DirectRvgDeviceSelector;

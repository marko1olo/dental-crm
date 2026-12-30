import React from "react";
import { DirectRvgSensorTelemetryHeader } from "../DirectRvgSensorTelemetryHeader";
import { MAX_SINGLE_RVG_FILE_BYTES } from "../directRvgFileValidation";
import type { DirectRvgDeviceSelectorProps } from "./types";
import { showToast } from "../../GlobalToast";
import { DenteFileDropzone } from "../../ui";

export const DirectRvgDeviceSelector: React.FC<
	DirectRvgDeviceSelectorProps & { readonly onProcessFile?: ((file: File) => Promise<boolean>) | undefined }
> = ({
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
	hasImage = true,
}) => {
	const uploadActionSlot = (
		<div
			className={hasImage ? "rvg-header-dropzone shrink-0" : "hidden"}
			data-testid={hasImage ? "rvg-upload-file-btn" : undefined}
			title="Загрузить снимок с диска (DICOM, TIFF, PNG, JPG)"
		>
			<DenteFileDropzone
				compact={hasImage}
				headless={!hasImage}
				accept=".dcm,.dicom,.tif,.tiff,.png,.jpg,.jpeg,.webp,image/*"
				maxBytes={MAX_SINGLE_RVG_FILE_BYTES}
				selectLabel="Загрузить"
				testId="rvg-file-input"
				className="w-auto"
				onReject={(reason) => showToast(reason, "error")}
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
			hasImage={hasImage}
		/>
	);
};

export default DirectRvgDeviceSelector;

import React, { useState } from "react";
import type { DentalSensorModel } from "../../radiology/sensorGateway/index.js";
import type {
	HardwareDeviceCategory,
	HardwareDeviceConfig,
	HardwarePreset,
} from "../../../services/hardware/hardwarePresets.js";
import { HardwareToolbar, type ImagingSubTab } from "./HardwareToolbar.js";
import { HardwarePresetsGrid } from "./HardwarePresetsGrid.js";
import { HardwareSensorGatewayCard } from "./HardwareSensorGatewayCard.js";
import { HardwareDevicesList } from "./HardwareDevicesList.js";
import { DicomAeRoutesCard } from "./imaging/DicomAeRoutesCard.js";
import { ExternalCtMediaImportCard } from "./imaging/ExternalCtMediaImportCard.js";

interface Props {
	devices: HardwareDeviceConfig[];
	filteredDevices: HardwareDeviceConfig[];
	filterCategory: HardwareDeviceCategory | "all";
	stats: { ready: number; notFound: number; untested: number };
	testingDeviceIds: Set<string>;
	isPresetsPickerOpen: boolean;
	presets: readonly HardwarePreset[];
	selectedNewPresetId: string;
	activeGatewaySensorId: string;
	isDetectingSensor: boolean;
	gatewayStatusMessage: string;
	selectedGatewaySensor?: DentalSensorModel | undefined;
	activeDeviceId: string | null;
	clinicTimezone?: string | null | undefined;
	onFilterChange: (cat: HardwareDeviceCategory | "all") => void;
	onTestAll: () => void;
	onTogglePresetsPicker: () => void;
	onSelectPreset: (id: string) => void;
	onAddDevice: (presetId: string) => void;
	onSensorSelect: (id: string) => void;
	onAutoDetectSensor: () => void;
	onTestSensorHealth: () => void;
	onSetActiveDeviceId: (id: string | null) => void;
	onTestConnection: (id: string, e?: React.MouseEvent) => void;
	onProbeTcpDevice?: ((id: string, ip: string, port?: number) => Promise<{ readonly ok: boolean; readonly message: string }>) | undefined;
	onSimulateScan: (dev: HardwareDeviceConfig, e?: React.MouseEvent) => void;
	onUpdateDevice: (id: string, patch: Partial<HardwareDeviceConfig>) => void;
	onResetDefaults: (id: string, name: string) => void;
	onRemoveDevice: (id: string, name: string, e?: React.MouseEvent) => void;
}

export const HardwareImagingSection: React.FC<Props> = ({
	devices,
	filteredDevices,
	filterCategory,
	stats,
	testingDeviceIds,
	isPresetsPickerOpen,
	presets,
	selectedNewPresetId,
	activeGatewaySensorId,
	isDetectingSensor,
	gatewayStatusMessage,
	selectedGatewaySensor,
	activeDeviceId,
	clinicTimezone,
	onFilterChange,
	onTestAll,
	onTogglePresetsPicker,
	onSelectPreset,
	onAddDevice,
	onSensorSelect,
	onAutoDetectSensor,
	onTestSensorHealth,
	onSetActiveDeviceId,
	onTestConnection,
	onProbeTcpDevice,
	onSimulateScan,
	onUpdateDevice,
	onResetDefaults,
	onRemoveDevice,
}) => {
	const [imagingSubTab, setImagingSubTab] = useState<ImagingSubTab>("devices");

	return (
		<>
			<HardwareToolbar
				devices={devices}
				filterCategory={filterCategory}
				stats={stats}
				testingDeviceIds={testingDeviceIds}
				isPresetsPickerOpen={isPresetsPickerOpen}
				imagingSubTab={imagingSubTab}
				onSelectImagingSubTab={setImagingSubTab}
				onFilterChange={onFilterChange}
				onTestAll={onTestAll}
				onTogglePresetsPicker={onTogglePresetsPicker}
			/>

			{imagingSubTab === "devices" && (
				<>

					{isPresetsPickerOpen && (
						<HardwarePresetsGrid
							presets={presets}
							selectedPresetId={selectedNewPresetId}
							onSelectPreset={onSelectPreset}
							onAddDevice={onAddDevice}
						/>
					)}

					<HardwareSensorGatewayCard
						activeGatewaySensorId={activeGatewaySensorId}
						isDetectingSensor={isDetectingSensor}
						gatewayStatusMessage={gatewayStatusMessage}
						selectedGatewaySensor={selectedGatewaySensor}
						onSensorSelect={onSensorSelect}
						onAutoDetect={onAutoDetectSensor}
						onTestHealth={onTestSensorHealth}
					/>

					<HardwareDevicesList
						devices={filteredDevices}
						activeDeviceId={activeDeviceId}
						testingDeviceIds={testingDeviceIds}
						clinicTimezone={clinicTimezone}
						onSetActiveDeviceId={onSetActiveDeviceId}
						onOpenPresetsPicker={onTogglePresetsPicker}
						onTestConnection={onTestConnection}
						onProbeTcpDevice={onProbeTcpDevice}
						onSimulateScan={onSimulateScan}
						onUpdateDevice={onUpdateDevice}
						onResetDefaults={onResetDefaults}
						onRemoveDevice={onRemoveDevice}
					/>
				</>
			)}

			{imagingSubTab === "dicom_ae" && <DicomAeRoutesCard />}

			{imagingSubTab === "ct_import" && <ExternalCtMediaImportCard />}
		</>
	);
};

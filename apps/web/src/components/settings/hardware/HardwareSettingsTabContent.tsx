import React, { useEffect, useState, useMemo } from "react";
import { UNIVERSAL_SENSOR_CATALOG, autoDetectConnectedSensor, testSensorConnection } from "../../radiology/sensorGateway/index.js";
import { useHardwareSettings } from "../../../hooks/useHardwareSettings.js";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone.js";
import { getCachedActiveStaffUser } from "../../../services/offline/offlineStorage.js";
import {
	canAccessWorkstationPassportInfra,
	extractCachedStaffRole,
} from "../../../native/workstation/workstationStandbyAndLeaseClient.js";
import type { HardwareDeviceConfig } from "../../../services/hardware/hardwarePresets.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { showToast } from "../../GlobalToast.js";
import { HardwareCockpitBar } from "./HardwareCockpitBar.js";
import { HardwareKktSection } from "./HardwareKktSection.js";
import { HardwareScannerSection } from "./HardwareScannerSection.js";
import { HardwareLabelPrinterSection } from "./HardwareLabelPrinterSection.js";
import { HardwareAudioSection } from "./HardwareAudioSection.js";
import { HardwareDomainTabs, type HardwareDomainTab } from "./HardwareDomainTabs.js";
import { HardwareImagingSection } from "./HardwareImagingSection.js";
import { WorkstationPassportAndSelfHealCard } from "./WorkstationPassportAndSelfHealCard.js";

export type { HardwareDomainTab };

function resolveHardwareDomainFromHash(): HardwareDomainTab | undefined {
	if (typeof window === "undefined") return undefined;
	const hash = window.location.hash || "";
	const qIndex = hash.indexOf("?");
	if (qIndex === -1) return undefined;
	const domain = new URLSearchParams(hash.slice(qIndex + 1)).get("domain")?.trim().toLowerCase();
	if (
		domain === "workstation" ||
		domain === "imaging" ||
		domain === "kkt" ||
		domain === "scanners" ||
		domain === "labels" ||
		domain === "audio"
	) {
		return domain;
	}
	return undefined;
}

export function HardwareSettingsTabContent({
	hideCockpitBar = false,
	initialDomain,
}: {
	readonly hideCockpitBar?: boolean | undefined;
	readonly initialDomain?: HardwareDomainTab | undefined;
} = {}) {
	const [activeDomain, setActiveDomain] = useState<HardwareDomainTab>(
		() => initialDomain ?? resolveHardwareDomainFromHash() ?? "imaging",
	);

	useEffect(() => {
		const next = initialDomain ?? resolveHardwareDomainFromHash();
		if (next) {
			setActiveDomain(next);
		}
	}, [initialDomain]);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const activeStaff = getCachedActiveStaffUser();
	const activeStaffRole = extractCachedStaffRole(activeStaff);
	const canViewWorkstationInfra = canAccessWorkstationPassportInfra({
		role: activeStaffRole,
		clinicMode,
		isSoloDoctor: clinicMode === "solo_doctor",
	});
	const hw = useHardwareSettings();
	const clinicTimezone = useEffectiveClinicTimezone();
	const [isPresetsPickerOpen, setIsPresetsPickerOpen] = useState(false);
	const [selectedNewPresetId, setSelectedNewPresetId] = useState(hw.presets[0]?.id || "vatech_ezdent");
	const [activeGatewaySensorId, setActiveGatewaySensorId] = useState<string>("vatech_ezsensor_hd");
	const [isDetectingSensor, setIsDetectingSensor] = useState<boolean>(false);
	const [gatewayStatusMessage, setGatewayStatusMessage] = useState<string>("Статус: Датчик не обнаружен (проверьте подключение)");

	const selectedGatewaySensor = useMemo(() => {
		return UNIVERSAL_SENSOR_CATALOG.find((s) => s.id === activeGatewaySensorId) || UNIVERSAL_SENSOR_CATALOG[0];
	}, [activeGatewaySensorId]);

	const handleAutoDetectSensor = async () => {
		setIsDetectingSensor(true);
		try {
			const res = await autoDetectConnectedSensor();
			if (res.isDetected) {
				setActiveGatewaySensorId(res.sensorModelId);
				setGatewayStatusMessage(`Статус: ${res.sensorModelName} готов к экспозиции`);
				showToast(`Обнаружен сенсор: ${res.sensorModelName} (${res.calibratedResolution})`, "success");
			} else {
				setGatewayStatusMessage("Статус: Датчик не обнаружен (проверьте подключение)");
				showToast("Датчик не обнаружен (проверьте подключение)", "info");
			}
		} catch {
			setGatewayStatusMessage("Статус: Датчик не обнаружен (проверьте подключение)");
			showToast("Датчик не обнаружен (проверьте подключение)", "info");
		} finally {
			setIsDetectingSensor(false);
		}
	};

	const handleTestSensorHealth = async () => {
		const res = await testSensorConnection(activeGatewaySensorId);
		setGatewayStatusMessage(res.statusText);
		showToast(`${res.statusText} (${res.latencyMs} мс)`, "success");
	};

	const handleAddDevice = (presetId: string) => {
		const newConfig = hw.addDeviceFromPreset(presetId);
		showToast(`Аппарат «${newConfig.name}» добавлен с путями по умолчанию`, "success");
		setIsPresetsPickerOpen(false);
	};

	const handleSimulateScan = (dev: HardwareDeviceConfig, e?: React.MouseEvent) => {
		e?.stopPropagation();
		const result = hw.triggerTestScan(dev.id);
		if (result) {
			showToast(`Тестовый снимок «${result.fileName}» (${result.modality}) отправлен в приёмник медкарты`, "success");
		}
	};

	return (
		<div className="hw-studio-container" data-testid="hardware-studio-container">
			<HardwareDomainTabs
				activeDomain={activeDomain}
				onSelectDomain={setActiveDomain}
				hideWorkstationTab={!canViewWorkstationInfra}
			/>
			{!hideCockpitBar ? (
				<HardwareCockpitBar onTestHotFolder={() => { void hw.testAllDevices(); }} />
			) : null}
			{activeDomain === "workstation" && canViewWorkstationInfra && (
				<WorkstationPassportAndSelfHealCard
					workstation={hw.workstation}
					isSelfHealing={hw.isSelfHealing}
					selfHealResult={hw.selfHealResult}
					selfHealError={hw.selfHealError}
					visibility={{
						role: activeStaffRole,
						clinicMode,
						isSoloDoctor: clinicMode === "solo_doctor",
					}}
					onChangeNodeRole={(role) => {
						void hw.setNodeRole(role);
					}}
					onChangeLowSpecMode={(mode) => {
						void hw.setLowSpecMode(mode);
					}}
					onRunSelfHeal={(actions) => {
						void hw.runSelfHeal(actions);
					}}
				/>
			)}
			{activeDomain === "kkt" && <HardwareKktSection />}
			{activeDomain === "scanners" && <HardwareScannerSection />}
			{activeDomain === "labels" && <HardwareLabelPrinterSection />}
			{activeDomain === "audio" && <HardwareAudioSection />}
			{activeDomain === "imaging" && (
				<HardwareImagingSection
					devices={hw.devices} filteredDevices={hw.filteredDevices} filterCategory={hw.filterCategory}
					stats={hw.stats} testingDeviceIds={hw.testingDeviceIds} isPresetsPickerOpen={isPresetsPickerOpen}
					presets={hw.presets} selectedNewPresetId={selectedNewPresetId} activeGatewaySensorId={activeGatewaySensorId}
					isDetectingSensor={isDetectingSensor} gatewayStatusMessage={gatewayStatusMessage} selectedGatewaySensor={selectedGatewaySensor}
					activeDeviceId={hw.activeDeviceId} clinicTimezone={clinicTimezone} onFilterChange={hw.setFilterCategory} onTestAll={() => { void hw.testAllDevices(); }}
					onTogglePresetsPicker={() => setIsPresetsPickerOpen((prev) => !prev)} onSelectPreset={setSelectedNewPresetId}
					onAddDevice={handleAddDevice} onSensorSelect={setActiveGatewaySensorId} onAutoDetectSensor={handleAutoDetectSensor}
					onTestSensorHealth={handleTestSensorHealth} onSetActiveDeviceId={hw.setActiveDeviceId}
					onTestConnection={(id, e) => { e?.stopPropagation(); void hw.testDeviceConnection(id); }}
					onProbeTcpDevice={hw.probeTcpDevice}
					onSimulateScan={handleSimulateScan} onUpdateDevice={hw.updateDevice}
					onResetDefaults={(id, name) => { hw.resetDeviceToDefaults(id); showToast(`Стандартные пути Windows для «${name}» восстановлены`, "info"); }}
					onRemoveDevice={(id, name, e) => { e?.stopPropagation(); hw.removeDevice(id); showToast(`Аппарат «${name}» удалён из профиля клиники`, "info"); }}
				/>
			)}
		</div>
	);
}

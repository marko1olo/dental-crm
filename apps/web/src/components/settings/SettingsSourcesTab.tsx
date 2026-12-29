import React, { useEffect } from "react";
import { useSettingsV2 } from "../../features/settings-onboarding/shell/useSettingsV2";
import { useImagingStore } from "../../store/imagingStore";
import { EgiszBlankPermissionsWidget } from "../integrations/egiszModules/EgiszBlankPermissionsWidget";
import { DicomServerConfigPanel } from "./sources/dicomCapability/DicomServerConfigPanel";
import { SourcesConnectorGrid } from "./sources/SourcesConnectorGrid";
import { SourcesDicomCapability } from "./sources/SourcesDicomCapability";
import { SourcesIntegrationPresets } from "./sources/SourcesIntegrationPresets";
import { MedflexSettingsTab } from "./integrations/MedflexSettingsTab";
import { AggregatorsIntegrationCard } from "./integrations/AggregatorsIntegrationCard";
import { BookingChannelsSettingsCard } from "./integrations/BookingChannelsSettingsCard";

export const DICOM_PG18_SETTING_KEYS = {
	endpoint: "hardware.imaging.dicomweb_endpoint",
	host: "hardware.imaging.pacs_host",
	port: "hardware.imaging.pacs_port",
	aeTitle: "hardware.imaging.pacs_ae_title",
} as const;

export interface DicomServerConfigSavePayload {
	host: string;
	port?: number | null | undefined;
	aeTitle: string;
	endpointUrl?: string | undefined;
	presetId?: string | undefined;
}

export function resolveDicomEndpointFromConfig(cfg: DicomServerConfigSavePayload): string {
	const explicit = typeof cfg.endpointUrl === "string" ? cfg.endpointUrl.trim() : "";
	if (explicit) return explicit;
	const safeHost = cfg.host.trim();
	if (!safeHost) return "";
	if (typeof cfg.port !== "number" || !Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) {
		return "";
	}
	return `http://${safeHost}:${cfg.port}/dicom-web`;
}

export function buildDicomServerSettingsEntries(
	cfg: DicomServerConfigSavePayload,
): ReadonlyArray<readonly [string, string | number | null]> {
	const safeHost = cfg.host.trim();
	const safePort =
		typeof cfg.port === "number" && Number.isInteger(cfg.port) && cfg.port >= 1 && cfg.port <= 65535
			? cfg.port
			: null;
	const safeAeTitle = cfg.aeTitle.trim();
	const nextEndpoint = resolveDicomEndpointFromConfig(cfg);
	return [
		[DICOM_PG18_SETTING_KEYS.endpoint, nextEndpoint],
		[DICOM_PG18_SETTING_KEYS.host, safeHost],
		[DICOM_PG18_SETTING_KEYS.port, safePort],
		[DICOM_PG18_SETTING_KEYS.aeTitle, safeAeTitle],
	];
}

export interface SettingsSourcesTabProps {
	getEffectiveSettingValue?: ((key: string) => unknown) | undefined;
	onChangeRegistryValue?: ((key: string, value: unknown) => void) | undefined;
}

interface SettingsSourcesTabViewProps {
	getEffectiveSettingValue: (key: string) => unknown;
	onChangeRegistryValue: (key: string, value: unknown) => void;
}

function readStringSetting(value: unknown, fallback: string): string {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function readPortSetting(value: unknown): number | undefined {
	return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535
		? value
		: undefined;
}

function SettingsSourcesTabView({
	getEffectiveSettingValue,
	onChangeRegistryValue,
}: SettingsSourcesTabViewProps) {
	const initialEndpointUrl = readStringSetting(
		getEffectiveSettingValue(DICOM_PG18_SETTING_KEYS.endpoint),
		"",
	);
	const initialHost = readStringSetting(
		getEffectiveSettingValue(DICOM_PG18_SETTING_KEYS.host),
		"",
	);
	const initialPort = readPortSetting(
		getEffectiveSettingValue(DICOM_PG18_SETTING_KEYS.port),
	);
	const initialAeTitle = readStringSetting(
		getEffectiveSettingValue(DICOM_PG18_SETTING_KEYS.aeTitle),
		"",
	);

	useEffect(() => {
		useImagingStore.getState().setDicomWebEndpointUrl(initialEndpointUrl);
	}, [initialEndpointUrl]);

	const handleSaveConfig = (cfg: DicomServerConfigSavePayload) => {
		const entries = buildDicomServerSettingsEntries(cfg);
		for (const [key, value] of entries) {
			onChangeRegistryValue(key, value);
		}
		const nextEndpoint = resolveDicomEndpointFromConfig(cfg);
		useImagingStore.getState().setDicomWebEndpointUrl(nextEndpoint);
	};

	const hydratedKey = `${initialEndpointUrl}|${initialHost}|${initialPort ?? ""}|${initialAeTitle}`;

	return (
		<>
			<div className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-4 items-start">
				<DicomServerConfigPanel
					key={hydratedKey}
					initialHost={initialHost}
					initialPort={initialPort}
					initialAeTitle={initialAeTitle}
					initialEndpointUrl={initialEndpointUrl}
					onSaveConfig={handleSaveConfig}
				/>
				<div className="[&>div]:!my-0">
					<EgiszBlankPermissionsWidget />
				</div>
			</div>
			<div className="mb-6 space-y-4">
				<MedflexSettingsTab />
				<AggregatorsIntegrationCard />
				<BookingChannelsSettingsCard />
			</div>
			<SourcesConnectorGrid />
			<SourcesDicomCapability />
			<SourcesIntegrationPresets />
		</>
	);
}

function SettingsSourcesTabWithSettingsV2() {
	const settingsV2 = useSettingsV2();
	return (
		<SettingsSourcesTabView
			getEffectiveSettingValue={(key) => settingsV2.getEffectiveEntry(key).value}
			onChangeRegistryValue={settingsV2.updateSetting}
		/>
	);
}

export function SettingsSourcesTab({
	getEffectiveSettingValue,
	onChangeRegistryValue,
}: SettingsSourcesTabProps = {}) {
	if (getEffectiveSettingValue && onChangeRegistryValue) {
		return (
			<SettingsSourcesTabView
				getEffectiveSettingValue={getEffectiveSettingValue}
				onChangeRegistryValue={onChangeRegistryValue}
			/>
		);
	}
	return <SettingsSourcesTabWithSettingsV2 />;
}

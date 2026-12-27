import "./integrationsSection.css";
import React, { useEffect, useState } from "react";
import type { SettingDefinition } from "@dental/shared/settings";
import { MedflexSettingsTab } from "../../../../components/settings/integrations/MedflexSettingsTab";
import { BookingChannelsSettingsCard } from "../../../../components/settings/integrations/BookingChannelsSettingsCard";
import { CalendarSyncSettingsCard } from "../../../../components/settings/integrations/CalendarSyncSettingsCard";
import { PublicBookingLinkPanel } from "../../../../components/settings/PublicBookingLinkPanel";
import { SettingsMarketingTab } from "../../../../components/settings/SettingsMarketingTab";
import { SettingsBpmnTab } from "../../../../components/settings/SettingsBpmnTab";
import { EgiszMonitor } from "../../../../components/EgiszMonitor";
import { DenteButton, DenteSelect } from "../../../../components/ui";
import type { SettingsViewFeatureFlags } from "../../../../views/settingsView/types.js";
import { isSoloClinicContext, type SettingsVisibilityContext } from "../../shell/types.js";
import {
	AutopilotSettingsPanel,
	isAutopilotIntegrationSetting,
} from "./AutopilotSettingsPanel";
import { IntegrationsOverviewGrid } from "./IntegrationsOverviewGrid";
import { MaxChannelPanel, type MaxChannelStaffOption } from "./MaxChannelPanel";
import { MessageTemplatesPanel } from "./MessageTemplatesPanel";
import { ReminderCadencePanel } from "./ReminderCadencePanel";
import { TelegramChannelPanel } from "./TelegramChannelPanel";
import { TelephonyAndDadataPanel } from "./TelephonyAndDadataPanel";
import { VkChannelPanel } from "./VkChannelPanel";
import { WhatsappChannelPanel } from "./WhatsappChannelPanel";
import type { ChannelId } from "./integrationsApi";

type ChannelWorkspaceTab =
	| ChannelId
	| "telephony"
	| "cadence"
	| "templates"
	| "autopilot"
	| "booking_channels";

export interface IntegrationsSectionProps {
	readonly resolvedSubTab: string;
	readonly initialChannelTab?: string | undefined;
	readonly channelTabSyncNonce?: number | undefined;
	readonly flags: SettingsViewFeatureFlags;
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly clinicName?: string | undefined;
	readonly staffOptions?: readonly MaxChannelStaffOption[] | undefined;
	readonly onSelectSubTab?: ((subTabId: string) => void) | undefined;
	readonly integrationsSubTabs?: ReadonlyArray<{ readonly id: string; readonly label: string }> | undefined;
	readonly getEffectiveSettingValue?: ((key: string) => unknown) | undefined;
	readonly onChangeRegistryValue?: ((key: string, value: unknown) => void) | undefined;
	readonly renderRegistryList: (
		keysFilter?: (def: SettingDefinition) => boolean,
	) => React.ReactNode;
}

/**
 * Домен 7 (S4-B): Консолидированный центр интеграций и каналов связи.
 * Объединяет Telegram, WhatsApp, ВКонтакте, MAX, телефонию, DaData, Cloud Relay,
 * каденцию напоминаний, шаблоны сообщений, онлайн-запись и МедФлекс/ПроДокторов.
 */
function parseChannelWorkspaceTab(val: string): ChannelWorkspaceTab {
	if (
		val === "telegram" ||
		val === "whatsapp" ||
		val === "vk" ||
		val === "max" ||
		val === "sms" ||
		val === "telephony" ||
		val === "cadence" ||
		val === "templates" ||
		val === "autopilot" ||
		val === "booking_channels"
	) {
		return val;
	}
	return "telegram";
}

export const IntegrationsSection: React.FC<IntegrationsSectionProps> = ({
	resolvedSubTab,
	initialChannelTab,
	channelTabSyncNonce,
	flags,
	visibility,
	clinicName = "Клиника DENTE",
	staffOptions = [],
	onSelectSubTab,
	integrationsSubTabs = [],
	getEffectiveSettingValue,
	onChangeRegistryValue,
	renderRegistryList,
}) => {
	const [channelTab, setChannelTab] = useState<ChannelWorkspaceTab>(() =>
		initialChannelTab ? parseChannelWorkspaceTab(initialChannelTab) : "telegram",
	);
	useEffect(() => {
		if (initialChannelTab) {
			setChannelTab(parseChannelWorkspaceTab(initialChannelTab));
		} else if (channelTabSyncNonce && channelTabSyncNonce > 0) {
			setChannelTab("telegram");
		}
	}, [initialChannelTab, channelTabSyncNonce]);
	const [isEgiszOpen, setIsEgiszOpen] = useState(false);
	const canViewEgiszPanel =
		!visibility ||
		(!visibility.isSoloDoctor &&
			visibility.clinicMode !== "solo_doctor" &&
			visibility.role !== "doctor" &&
			visibility.role !== "assistant" &&
			visibility.role !== "registrar");

	const egiszCollapsibleSection = canViewEgiszPanel ? (
		<details
			open={isEgiszOpen}
			onToggle={(e) => setIsEgiszOpen(e.currentTarget.open)}
			data-testid="integrations-egisz-monitor-section"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5"
		>
			<summary className="cursor-pointer select-none flex items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
				<span>Отчётность в ЕГИСЗ и выгрузка СЭМД</span>
				<span className="text-xs font-normal text-[var(--ink-muted)]">
					{isEgiszOpen ? "Скрыть" : "Показать статус"}
				</span>
			</summary>
			{isEgiszOpen ? <EgiszMonitor secondaryActionOnly /> : null}
		</details>
	) : null;

	const resolvedPublicUrl = getEffectiveSettingValue?.(
		"integrations.telegram.public_webhook_base_url",
	);
	const publicWebhookBaseUrl =
		typeof resolvedPublicUrl === "string" ? resolvedPublicUrl : "";

	const resolvedTelephonyProvider = getEffectiveSettingValue?.(
		"integrations.telephony.provider",
	);
	const telephonyProvider =
		typeof resolvedTelephonyProvider === "string"
			? resolvedTelephonyProvider
			: undefined;

	const handleTelephonyProviderChange = onChangeRegistryValue
		? (nextProvider: string) => {
				onChangeRegistryValue(
					"integrations.telephony.provider",
					nextProvider,
				);
			}
		: undefined;

	const handlePublicUrlChange = (nextUrl: string) => {
		onChangeRegistryValue?.(
			"integrations.telegram.public_webhook_base_url",
			nextUrl,
		);
	};

	if (resolvedSubTab === "marketing") {
		return (
			<div className="space-y-6" data-testid="settings-domain-integrations-marketing">
				<PublicBookingLinkPanel />
				<BookingChannelsSettingsCard primaryAction={false} />
				<SettingsMarketingTab />
			</div>
		);
	}

	if (resolvedSubTab === "medflex") {
		return (
			<div className="space-y-6" data-testid="settings-domain-integrations-medflex">
				<MedflexSettingsTab />
			</div>
		);
	}

	if (resolvedSubTab === "bpmn" && !(visibility && isSoloClinicContext(visibility))) {
		return (
			<div className="space-y-6" data-testid="settings-domain-integrations-bpmn">
				<SettingsBpmnTab />
			</div>
		);
	}

	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-integrations-parameters">
				<TelephonyAndDadataPanel
					publicWebhookBaseUrl={publicWebhookBaseUrl}
					onChangePublicWebhookBaseUrl={handlePublicUrlChange}
					telephonyProvider={telephonyProvider}
					onChangeTelephonyProvider={handleTelephonyProviderChange}
				/>
				{egiszCollapsibleSection}
				{renderRegistryList()}
			</div>
		);
	}

	const activeOverviewChannel: ChannelId | "cadence" | "templates" =
		channelTab === "telephony" ||
		channelTab === "autopilot" ||
		channelTab === "booking_channels"
			? "sms"
			: channelTab;

	const channelOptions = [
		{ value: "telegram", label: "Telegram", shortLabel: "Telegram", testId: "integrations-tab-telegram" },
		{ value: "whatsapp", label: "WhatsApp", shortLabel: "WhatsApp", testId: "integrations-tab-whatsapp" },
		{ value: "vk", label: "ВКонтакте", shortLabel: "ВК", testId: "integrations-tab-vk" },
		{ value: "max", label: "MAX", shortLabel: "MAX", testId: "integrations-tab-max" },
		{ value: "telephony", label: "Телефония", shortLabel: "Телефония", testId: "integrations-tab-telephony" },
		{ value: "booking_channels", label: "Запись и календарь", shortLabel: "Запись", testId: "integrations-tab-booking-channels" },
		{ value: "cadence", label: "Авторассылки", shortLabel: "Рассылки", testId: "integrations-tab-cadence" },
		{ value: "templates", label: "Шаблоны", shortLabel: "Шаблоны", testId: "integrations-tab-templates" },
		{ value: "autopilot", label: "Автопилот", shortLabel: "Автопилот", testId: "integrations-tab-autopilot" },
	] as const;

	const mobileChannelOptions = [
		...channelOptions.map((o) => ({ value: o.value, label: o.label })),
		...(onSelectSubTab
			? integrationsSubTabs
					.filter((t) => t.id !== "messengers")
					.map((t) => ({ value: `__subtab_${t.id}`, label: t.label }))
			: []),
	];

	const desktopChannelSwitcher = (
		<div
			className="dente-integrations-channels-row hidden sm:flex flex-wrap items-center gap-0.5"
			role="group"
			aria-label="Выбор канала связи или раздела интеграций"
		>
			{channelOptions.map((opt) => {
				const isActive = channelTab === opt.value;
				return (
					<DenteButton
						key={opt.value}
						type="button"
						variant={isActive ? "secondary" : "ghost"}
						size="sm"
						aria-pressed={isActive}
						title={opt.label}
						data-testid={opt.testId}
						onClick={() => setChannelTab(parseChannelWorkspaceTab(opt.value))}
						className={
							isActive
								? "bg-[var(--paper)] border-[var(--primary)] text-[var(--ink)] font-semibold shadow-2xs"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}
					>
						{opt.shortLabel}
					</DenteButton>
				);
			})}
		</div>
	);

	return (
		<div
			className="dente-integrations-shell"
			data-testid="settings-domain-integrations"
		>
			<div className="sm:hidden">
				<DenteSelect
					ariaLabel="Выбор канала связи или раздела интеграций"
					value={channelTab}
					onChange={(val) => {
						if (val.startsWith("__subtab_")) {
							onSelectSubTab?.(val.slice("__subtab_".length));
							return;
						}
						setChannelTab(parseChannelWorkspaceTab(val));
					}}
					options={mobileChannelOptions}
					testId="integrations-mobile-channel-select"
				/>
			</div>

			<IntegrationsOverviewGrid
				activeChannel={activeOverviewChannel}
				onSelectChannel={(ch) => setChannelTab(ch)}
				channelSwitcher={desktopChannelSwitcher}
				hideHeaderBarOnMobile
			/>

			{channelTab === "telegram" ? (
				<TelegramChannelPanel
					clinicName={clinicName}
					publicWebhookBaseUrl={publicWebhookBaseUrl}
					onChangePublicWebhookBaseUrl={handlePublicUrlChange}
				/>
			) : channelTab === "whatsapp" ? (
				<WhatsappChannelPanel publicWebhookBaseUrl={publicWebhookBaseUrl} />
			) : channelTab === "vk" ? (
				<VkChannelPanel publicWebhookBaseUrl={publicWebhookBaseUrl} />
			) : channelTab === "max" ? (
				<MaxChannelPanel
					publicWebhookBaseUrl={publicWebhookBaseUrl}
					staffOptions={staffOptions}
				/>
			) : channelTab === "telephony" ? (
				<TelephonyAndDadataPanel
					publicWebhookBaseUrl={publicWebhookBaseUrl}
					onChangePublicWebhookBaseUrl={handlePublicUrlChange}
					telephonyProvider={telephonyProvider}
					onChangeTelephonyProvider={handleTelephonyProviderChange}
				/>
			) : channelTab === "booking_channels" ? (
				<div className="space-y-6">
					<BookingChannelsSettingsCard />
					<CalendarSyncSettingsCard />
				</div>
			) : channelTab === "cadence" ? (
				<ReminderCadencePanel onChangeRegistryValue={onChangeRegistryValue} />
			) : channelTab === "autopilot" ? (
				<AutopilotSettingsPanel renderRegistryList={renderRegistryList} />
			) : (
				<MessageTemplatesPanel />
			)}

			{egiszCollapsibleSection}

			{channelTab !== "autopilot" &&
				renderRegistryList((def) => !isAutopilotIntegrationSetting(def))}
		</div>
	);
};

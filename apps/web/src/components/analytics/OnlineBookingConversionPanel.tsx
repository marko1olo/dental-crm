import React from "react";
import { AlertCircle } from "lucide-react";
import "./executiveDashboard.css";
import "./onlineBookingAnalytics.css";
import { type ClinicMode, useSettingsStore } from "../../store/settingsStore";
import { DenteButton, DenteSegmented } from "../ui";
import { OnlineBookingAdminComparison } from "./OnlineBookingAdminComparison";
import { OnlineBookingChannelsTable } from "./OnlineBookingChannelsTable";
import { OnlineBookingFunnelView } from "./OnlineBookingFunnelView";
import { OnlineBookingKpiCards } from "./onlineBookingModules/OnlineBookingKpiCards";
import type { OnlineBookingPeriod } from "./onlineBookingModules/onlineBookingTypes";
import { useOnlineBookingData } from "./onlineBookingModules/useOnlineBookingData";

export type {
	AdminPhoneFunnelMetric,
	OnlineBookingPeriod,
	SelfBookingChannelMetric,
} from "./onlineBookingModules/onlineBookingTypes";

export function OnlineBookingConversionPanel({
	period: externalPeriod,
	onPeriodChange,
	clinicMode: externalClinicMode,
}: {
	readonly mobileHeaderPrefix?: React.ReactNode | undefined;
	readonly period?: OnlineBookingPeriod | undefined;
	readonly onPeriodChange?: ((p: OnlineBookingPeriod) => void) | undefined;
	readonly clinicMode?: ClinicMode | null | undefined;
} = {}) {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const isSoloDoctor = (externalClinicMode ?? storeClinicMode) === "solo_doctor";
	const {
		selectedChannelKey,
		setSelectedChannelKey,
		activeTab,
		setActiveTab,
		channels,
		adminFunnel,
		onlineSummary,
		comparison,
		loading,
		error,
		retry,
	} = useOnlineBookingData(externalPeriod, onPeriodChange);
	const effectiveActiveTab = isSoloDoctor && activeTab === "admin_comparison" ? "self_booking" : activeTab;

	const selectedChannel =
		selectedChannelKey === "all"
			? null
			: channels.find((ch) => ch.key === selectedChannelKey) ?? null;

	const subTabsControl = (
		<DenteSegmented
			options={[
				{
					value: "self_booking",
					label: `Каналы (${channels.length})`,
					shortLabel: `Каналы (${channels.length})`,
				},
				...(!isSoloDoctor
					? [
							{
								value: "admin_comparison" as const,
								label: "Администраторы",
								shortLabel: "Админы",
							},
						]
					: []),
				{
					value: "funnel",
					label: "Воронка виджета",
					shortLabel: "Воронка",
				},
			]}
			value={effectiveActiveTab}
			onChange={setActiveTab}
			size="sm"
			className="w-full md:w-auto [&_[role=tablist]]:w-full md:[&_[role=tablist]]:w-auto [&_[role=tablist]]:gap-1 [&_[role=tab]]:flex-1 md:[&_[role=tab]]:flex-none [&_[role=tab]]:px-2.5"
			ariaLabel="Разделы онлайн-записи"
		/>
	);

	return (
		<div className="space-y-2 sm:space-y-3 max-md:pb-24" data-testid="online-booking-conversion-panel">
			{error && !loading && (
				<div
					className="p-3.5 rounded-xl border border-[var(--danger-line,var(--danger-soft))] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-between gap-3 text-sm"
					role="alert"
					data-testid="online-booking-error-banner"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span className="truncate">{error}</span>
					</div>
					<DenteButton variant="secondary" size="sm" onClick={retry} clinicalAutonomy>
						Повторить
					</DenteButton>
				</div>
			)}

			<OnlineBookingKpiCards onlineSummary={onlineSummary} comparison={comparison} hasError={Boolean(error)} />

			{effectiveActiveTab === "self_booking" && (
				<OnlineBookingChannelsTable
					channels={channels}
					selectedChannelKey={selectedChannelKey}
					onSelectChannelKey={setSelectedChannelKey}
					onOpenChannelFunnel={(channelKey) => {
						setSelectedChannelKey(channelKey);
						setActiveTab("funnel");
					}}
					subTabsSlot={subTabsControl}
					savedHours={comparison.savedHours}
					onlineSummary={onlineSummary}
				/>
			)}

			{!isSoloDoctor && effectiveActiveTab === "admin_comparison" && (
				<OnlineBookingAdminComparison
					comparison={comparison}
					onlineSummary={onlineSummary}
					adminFunnel={adminFunnel}
					subTabsSlot={subTabsControl}
				/>
			)}

			{effectiveActiveTab === "funnel" && (
				<OnlineBookingFunnelView
					onlineSummary={onlineSummary}
					subTabsSlot={subTabsControl}
					selectedChannelName={selectedChannel?.nameRu ?? null}
					onResetChannel={() => {
						setSelectedChannelKey("all");
					}}
					onBackToChannels={() => setActiveTab("self_booking")}
				/>
			)}
		</div>
	);
}

export default OnlineBookingConversionPanel;

import React from "react";
import "./executiveDashboard.css";
import "./onlineBookingAnalytics.css";
import { DenteSegmented } from "../ui";
import { OnlineBookingAdminComparison } from "./OnlineBookingAdminComparison";
import { OnlineBookingChannelsTable } from "./OnlineBookingChannelsTable";
import { OnlineBookingFunnelView } from "./OnlineBookingFunnelView";
import { OnlineBookingHeader } from "./onlineBookingModules/OnlineBookingHeader";
import { OnlineBookingKpiCards } from "./onlineBookingModules/OnlineBookingKpiCards";
import { useOnlineBookingData } from "./onlineBookingModules/useOnlineBookingData";

export type {
	AdminPhoneFunnelMetric,
	OnlineBookingPeriod,
	SelfBookingChannelMetric,
} from "./onlineBookingModules/onlineBookingTypes";

export function OnlineBookingConversionPanel() {
	const {
		period,
		setPeriod,
		selectedChannelKey,
		setSelectedChannelKey,
		activeTab,
		setActiveTab,
		channels,
		adminFunnel,
		onlineSummary,
		comparison,
	} = useOnlineBookingData();

	return (
		<div className="space-y-4 max-md:pb-24" data-testid="online-booking-conversion-panel">
			<OnlineBookingHeader period={period} onPeriodChange={setPeriod} />

			<OnlineBookingKpiCards onlineSummary={onlineSummary} comparison={comparison} />

			<DenteSegmented
				options={[
					{
						value: "self_booking",
						label: `Каналы онлайн-самозаписи (${channels.length})`,
						shortLabel: `Каналы (${channels.length})`,
					},
					{
						value: "admin_comparison",
						label: "Онлайн и Администраторы (АТС)",
						shortLabel: "Онлайн и АТС",
					},
					{
						value: "funnel",
						label: "Воронка конверсии виджета",
						shortLabel: "Воронка",
					},
				]}
				value={activeTab}
				onChange={setActiveTab}
				size="sm"
				className="max-md:flex-wrap max-md:w-full"
				ariaLabel="Разделы онлайн-записи"
			/>

			{activeTab === "self_booking" && (
				<OnlineBookingChannelsTable
					channels={channels}
					selectedChannelKey={selectedChannelKey}
					onSelectChannelKey={setSelectedChannelKey}
					savedHours={comparison.savedHours}
					onlineSummary={onlineSummary}
				/>
			)}

			{activeTab === "admin_comparison" && (
				<OnlineBookingAdminComparison
					comparison={comparison}
					onlineSummary={onlineSummary}
					adminFunnel={adminFunnel}
				/>
			)}

			{activeTab === "funnel" && <OnlineBookingFunnelView onlineSummary={onlineSummary} />}
		</div>
	);
}

export default OnlineBookingConversionPanel;

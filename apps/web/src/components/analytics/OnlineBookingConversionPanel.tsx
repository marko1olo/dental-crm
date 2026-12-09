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

export function OnlineBookingConversionPanel({
	mobileHeaderPrefix,
}: {
	readonly mobileHeaderPrefix?: React.ReactNode | undefined;
} = {}) {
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
		<div className="space-y-2 sm:space-y-4 max-md:pb-24" data-testid="online-booking-conversion-panel">
			<OnlineBookingHeader
				period={period}
				onPeriodChange={setPeriod}
				mobilePrefix={mobileHeaderPrefix}
			/>

			<OnlineBookingKpiCards onlineSummary={onlineSummary} comparison={comparison} />

			<DenteSegmented
				options={[
					{
						value: "self_booking",
						label: `Каналы (${channels.length})`,
						shortLabel: `Каналы (${channels.length})`,
					},
					{
						value: "admin_comparison",
						label: "Администраторы",
						shortLabel: "Администраторы",
					},
					{
						value: "funnel",
						label: "Воронка виджета",
						shortLabel: "Воронка",
					},
				]}
				value={activeTab}
				onChange={setActiveTab}
				size="sm"
				className="w-full md:w-auto [&_[role=tablist]]:w-full md:[&_[role=tablist]]:w-auto [&_[role=tablist]]:gap-1.5 [&_[role=tab]]:flex-1 md:[&_[role=tab]]:flex-none [&_[role=tab]]:px-3"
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

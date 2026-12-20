import React from "react";
import type {
	AdminPhoneFunnelMetric,
	OnlineBookingComparisonData,
	OnlineBookingSummary,
} from "./onlineBookingModules/onlineBookingTypes";
import { AdminTelephonyCard } from "./onlineBookingModules/AdminTelephonyCard";
import { OnlineSelfBookingCard } from "./onlineBookingModules/OnlineSelfBookingCard";

export interface OnlineBookingAdminComparisonProps {
	readonly comparison: OnlineBookingComparisonData;
	readonly onlineSummary: OnlineBookingSummary;
	readonly adminFunnel: AdminPhoneFunnelMetric;
	readonly subTabsSlot?: React.ReactNode | undefined;
}

export function OnlineBookingAdminComparison({
	comparison,
	onlineSummary,
	adminFunnel,
	subTabsSlot,
}: OnlineBookingAdminComparisonProps) {
	return (
		<div className="space-y-3">
			{subTabsSlot && (
				<div className="flex items-center justify-between gap-2">
					{subTabsSlot}
				</div>
			)}
			<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
				<OnlineSelfBookingCard
					comparison={comparison}
					onlineSummary={onlineSummary}
				/>
				<AdminTelephonyCard
					comparison={comparison}
					adminFunnel={adminFunnel}
				/>
			</div>
		</div>
	);
}

export default OnlineBookingAdminComparison;

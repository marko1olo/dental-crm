/**
 * packages/shared/src/analytics/callTracking/callTrackingCore.ts
 *
 * Core Call Tracking Aggregations, 5-Stage Marketing Funnel & Clinic Presets.
 */

import { formatKopecksRu } from "../../money.js";
import type {
	AdvertisingChannelPerformanceInput,
	AdvertisingChannelPerformanceMetric,
	MarketingFunnelSummary,
	FunnelStageMetric,
} from "./types.js";
import {
	calculateConversionRates,
	calculateChannelPerformance,
} from "./roiAndFunnelCalculator.js";

// ─── 1. MARKETING CHANNELS PERFORMANCE AGGREGATOR ────────────────────────────

/**
 * Aggregates summary funnel and performance metrics across all channels.
 */
export function calculateMarketingChannelsPerformance(
	channels: readonly AdvertisingChannelPerformanceInput[],
): {
	channels: AdvertisingChannelPerformanceMetric[];
	summary: MarketingFunnelSummary;
} {
	const calculatedChannels = channels.map(calculateChannelPerformance);

	let totalAdSpendKopecks = 0;
	let totalClicksCount = 0;
	let totalCallsCount = 0;
	let totalBookedAppointmentsCount = 0;
	let totalAttendedVisitsCount = 0;
	let totalPaidPlansCount = 0;
	let totalRevenueKopecks = 0;

	let profitableCount = 0;
	let lossCount = 0;
	let organicCount = 0;
	let activeCount = 0;

	let maxRevenue = -1;
	let topChannelName: string | null = null;

	for (const ch of calculatedChannels) {
		totalAdSpendKopecks += ch.adSpendKopecks;
		totalClicksCount += ch.clicksCount;
		totalCallsCount += ch.callsCount;
		totalBookedAppointmentsCount += ch.bookedAppointmentsCount;
		totalAttendedVisitsCount += ch.attendedVisitsCount;
		totalPaidPlansCount += ch.paidPlansCount;
		totalRevenueKopecks += ch.revenueKopecks;

		if (
			ch.adSpendKopecks > 0 ||
			ch.callsCount > 0 ||
			ch.revenueKopecks > 0 ||
			ch.clicksCount > 0
		) {
			activeCount++;
		}

		if (ch.romiStatus === "organic") {
			organicCount++;
		} else if (
			ch.romiStatus === "super_profitable" ||
			ch.romiStatus === "profitable"
		) {
			profitableCount++;
		} else if (ch.romiStatus === "loss") {
			lossCount++;
		}

		if (ch.revenueKopecks > maxRevenue && ch.revenueKopecks > 0) {
			maxRevenue = ch.revenueKopecks;
			topChannelName = ch.nameRu;
		}
	}

	const totalProfitKopecks = totalRevenueKopecks - totalAdSpendKopecks;

	let overallRomiPercent: number | null = null;
	if (totalAdSpendKopecks > 0) {
		overallRomiPercent = Number(
			(((totalProfitKopecks) / totalAdSpendKopecks) * 100).toFixed(1),
		);
	}

	let overallCplKopecks: number | null = null;
	if (totalCallsCount > 0) {
		overallCplKopecks = Math.round(totalAdSpendKopecks / totalCallsCount);
	}

	let overallCpaKopecks: number | null = null;
	if (totalBookedAppointmentsCount > 0) {
		overallCpaKopecks = Math.round(
			totalAdSpendKopecks / totalBookedAppointmentsCount,
		);
	}

	let overallCacKopecks: number | null = null;
	if (totalPaidPlansCount > 0) {
		overallCacKopecks = Math.round(totalAdSpendKopecks / totalPaidPlansCount);
	} else if (totalAttendedVisitsCount > 0) {
		overallCacKopecks = Math.round(
			totalAdSpendKopecks / totalAttendedVisitsCount,
		);
	}

	let overallAverageCheckKopecks: number | null = null;
	if (totalPaidPlansCount > 0) {
		overallAverageCheckKopecks = Math.round(
			totalRevenueKopecks / totalPaidPlansCount,
		);
	} else if (totalAttendedVisitsCount > 0) {
		overallAverageCheckKopecks = Math.round(
			totalRevenueKopecks / totalAttendedVisitsCount,
		);
	}

	let overallRomiFormatted = "—";
	if (overallRomiPercent !== null) {
		overallRomiFormatted = `${overallRomiPercent > 0 ? "+" : ""}${overallRomiPercent.toFixed(1)}%`;
	} else if (totalRevenueKopecks > 0 && totalAdSpendKopecks === 0) {
		overallRomiFormatted = "100% Органика";
	}

	const conversionRates = calculateConversionRates(
		totalClicksCount,
		totalCallsCount,
		totalBookedAppointmentsCount,
		totalAttendedVisitsCount,
		totalPaidPlansCount,
	);

	// Build 5-Stage Visual Funnel metrics
	const firstStageCount = totalClicksCount > 0 ? totalClicksCount : totalCallsCount;

	const funnelStages: FunnelStageMetric[] = [
		{
			stage: "click",
			stageLabelRu: "1. Трафик / Клики",
			count: totalClicksCount,
			conversionFromPrevious: 100.0,
			conversionFromFirst: 100.0,
			dropOffCount: Math.max(0, totalClicksCount - totalCallsCount),
			dropOffPercent:
				totalClicksCount > 0
					? Number(
							(
								((totalClicksCount - totalCallsCount) / totalClicksCount) *
								100
							).toFixed(1),
						)
					: 0,
			unitCostKopecks:
				totalClicksCount > 0
					? Math.round(totalAdSpendKopecks / totalClicksCount)
					: null,
			unitCostFormatted:
				totalClicksCount > 0
					? formatKopecksRu(Math.round(totalAdSpendKopecks / totalClicksCount))
					: "—",
		},
		{
			stage: "call",
			stageLabelRu: "2. Звонки / Лиды (SIP)",
			count: totalCallsCount,
			conversionFromPrevious:
				totalClicksCount > 0
					? Number(((totalCallsCount / totalClicksCount) * 100).toFixed(1))
					: 100.0,
			conversionFromFirst:
				firstStageCount > 0
					? Number(((totalCallsCount / firstStageCount) * 100).toFixed(1))
					: 0,
			dropOffCount: Math.max(0, totalCallsCount - totalBookedAppointmentsCount),
			dropOffPercent:
				totalCallsCount > 0
					? Number(
							(
								((totalCallsCount - totalBookedAppointmentsCount) /
									totalCallsCount) *
								100
							).toFixed(1),
						)
					: 0,
			unitCostKopecks: overallCplKopecks,
			unitCostFormatted:
				overallCplKopecks !== null ? formatKopecksRu(overallCplKopecks) : "—",
		},
		{
			stage: "booked",
			stageLabelRu: "3. Записи на приём",
			count: totalBookedAppointmentsCount,
			conversionFromPrevious:
				totalCallsCount > 0
					? Number(
							(
								(totalBookedAppointmentsCount / totalCallsCount) *
								100
							).toFixed(1),
						)
					: 0,
			conversionFromFirst:
				firstStageCount > 0
					? Number(
							(
								(totalBookedAppointmentsCount / firstStageCount) *
								100
							).toFixed(1),
						)
					: 0,
			dropOffCount: Math.max(
				0,
				totalBookedAppointmentsCount - totalAttendedVisitsCount,
			),
			dropOffPercent:
				totalBookedAppointmentsCount > 0
					? Number(
							(
								((totalBookedAppointmentsCount - totalAttendedVisitsCount) /
									totalBookedAppointmentsCount) *
								100
							).toFixed(1),
						)
					: 0,
			unitCostKopecks: overallCpaKopecks,
			unitCostFormatted:
				overallCpaKopecks !== null ? formatKopecksRu(overallCpaKopecks) : "—",
		},
		{
			stage: "attended",
			stageLabelRu: "4. Явки в клинику",
			count: totalAttendedVisitsCount,
			conversionFromPrevious:
				totalBookedAppointmentsCount > 0
					? Number(
							(
								(totalAttendedVisitsCount / totalBookedAppointmentsCount) *
								100
							).toFixed(1),
						)
					: 0,
			conversionFromFirst:
				firstStageCount > 0
					? Number(
							(
								(totalAttendedVisitsCount / firstStageCount) *
								100
							).toFixed(1),
						)
					: 0,
			dropOffCount: Math.max(
				0,
				totalAttendedVisitsCount - totalPaidPlansCount,
			),
			dropOffPercent:
				totalAttendedVisitsCount > 0
					? Number(
							(
								((totalAttendedVisitsCount - totalPaidPlansCount) /
									totalAttendedVisitsCount) *
								100
							).toFixed(1),
						)
					: 0,
			unitCostKopecks:
				totalAttendedVisitsCount > 0
					? Math.round(totalAdSpendKopecks / totalAttendedVisitsCount)
					: null,
			unitCostFormatted:
				totalAttendedVisitsCount > 0
					? formatKopecksRu(
							Math.round(totalAdSpendKopecks / totalAttendedVisitsCount),
						)
					: "—",
		},
		{
			stage: "paid_plan",
			stageLabelRu: "5. Оплаченные планы",
			count: totalPaidPlansCount,
			conversionFromPrevious:
				totalAttendedVisitsCount > 0
					? Number(
							(
								(totalPaidPlansCount / totalAttendedVisitsCount) *
								100
							).toFixed(1),
						)
					: 0,
			conversionFromFirst:
				firstStageCount > 0
					? Number(
							(
								(totalPaidPlansCount / firstStageCount) *
								100
							).toFixed(1),
						)
					: 0,
			dropOffCount: 0,
			dropOffPercent: 0,
			unitCostKopecks: overallCacKopecks,
			unitCostFormatted:
				overallCacKopecks !== null ? formatKopecksRu(overallCacKopecks) : "—",
		},
	];

	const summary: MarketingFunnelSummary = {
		totalChannelsCount: calculatedChannels.length,
		activeChannelsCount: activeCount,
		totalAdSpendKopecks,
		totalClicksCount,
		totalCallsCount,
		totalBookedAppointmentsCount,
		totalAttendedVisitsCount,
		totalPaidPlansCount,
		totalRevenueKopecks,
		totalProfitKopecks,
		overallRomiPercent,
		overallCplKopecks,
		overallCpaKopecks,
		overallCacKopecks,
		overallAverageCheckKopecks,
		conversionRates,
		funnelStages,
		profitableChannelsCount: profitableCount,
		lossChannelsCount: lossCount,
		organicChannelsCount: organicCount,
		topChannelName,
		totalAdSpendFormatted: formatKopecksRu(totalAdSpendKopecks),
		totalRevenueFormatted: formatKopecksRu(totalRevenueKopecks),
		totalProfitFormatted: formatKopecksRu(totalProfitKopecks),
		overallCplFormatted:
			overallCplKopecks !== null ? formatKopecksRu(overallCplKopecks) : "—",
		overallCpaFormatted:
			overallCpaKopecks !== null ? formatKopecksRu(overallCpaKopecks) : "—",
		overallCacFormatted:
			overallCacKopecks !== null ? formatKopecksRu(overallCacKopecks) : "—",
		overallAverageCheckFormatted:
			overallAverageCheckKopecks !== null
				? formatKopecksRu(overallAverageCheckKopecks)
				: "—",
		overallRomiFormatted,
	};

	return {
		channels: calculatedChannels,
		summary,
	};
}

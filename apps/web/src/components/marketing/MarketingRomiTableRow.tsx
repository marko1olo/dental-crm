/**
 * MarketingRomiTableRow.tsx — Table Row for Single Marketing Channel.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e, 8am (Unified Design System).
 */

import React from "react";
import { Trash2 } from "lucide-react";
import { type AdvertisingChannelMetric } from "@dental/shared";
import { DenteButton } from "../ui/DenteButton";
import { DenteBadge } from "../ui/DenteBadge";

export type RomiFieldKey = "spent" | "leads" | "patients" | "revenue" | "repeatVisits";

export function isMarketingChannelWithoutBudget(metric: AdvertisingChannelMetric): boolean {
	return metric.spentKopecks <= 0 && metric.romiPercent === null;
}

export function getRomiBadgeTone(
	romiStatus: AdvertisingChannelMetric["romiStatus"],
): "info" | "success" | "danger" | "neutral" {
	if (romiStatus === "organic") return "info";
	if (romiStatus === "super_profitable" || romiStatus === "profitable") return "success";
	if (romiStatus === "loss") return "danger";
	return "neutral";
}

export function MarketingRomiStatusBadge({ metric }: { readonly metric: AdvertisingChannelMetric }) {
	const label = isMarketingChannelWithoutBudget(metric) ? "Без бюджета" : metric.romiFormatted;
	return (
		<DenteBadge
			tone={isMarketingChannelWithoutBudget(metric) ? "neutral" : getRomiBadgeTone(metric.romiStatus)}
			className="tabular-nums font-mono"
		>
			{label}
		</DenteBadge>
	);
}

export function MarketingRomiRemoveButton({
	metric,
	onRemoveChannel,
}: {
	readonly metric: AdvertisingChannelMetric;
	readonly onRemoveChannel: (id: string) => void;
}) {
	return (
		<DenteButton
			variant="ghost"
			size="sm"
			onClick={() => onRemoveChannel(metric.id)}
			className="romi-delete-btn !px-0"
			title={`Удалить канал ${metric.nameRu}`}
			aria-label={`Удалить канал ${metric.nameRu}`}
			leftIcon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
		/>
	);
}

/**
 * MarketingRomiTableRow.tsx — Table Row for Single Marketing Channel.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e, 8am (Unified Design System).
 */

import React from "react";
import { Trash2 } from "lucide-react";
import { type AdvertisingChannelMetric } from "@dental/shared";
import { DenteButton } from "../ui/DenteButton";
import { DenteBadge } from "../ui/DenteBadge";

export type RomiFieldKey = "spentRub" | "leads" | "patients" | "revenueRub" | "repeatVisits";

export function getRomiBadgeTone(
	romiStatus: AdvertisingChannelMetric["romiStatus"],
): "info" | "success" | "danger" | "neutral" {
	if (romiStatus === "organic") return "info";
	if (romiStatus === "super_profitable" || romiStatus === "profitable") return "success";
	if (romiStatus === "loss") return "danger";
	return "neutral";
}

export function MarketingRomiStatusBadge({ metric }: { readonly metric: AdvertisingChannelMetric }) {
	return (
		<DenteBadge tone={getRomiBadgeTone(metric.romiStatus)} className="tabular-nums font-mono">
			{metric.romiFormatted}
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
			className="romi-delete-btn sm:!h-7 sm:!w-7 !px-0"
			title={`Удалить канал ${metric.nameRu}`}
			aria-label={`Удалить канал ${metric.nameRu}`}
			leftIcon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
		/>
	);
}

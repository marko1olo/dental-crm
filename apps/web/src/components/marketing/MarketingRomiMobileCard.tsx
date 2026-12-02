/**
 * MarketingRomiMobileCard.tsx — Mobile Card View for Marketing ROMI Channel.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8ze (Apple HIG Touch Ergonomics >= 44px).
 */

import React from "react";
import { X } from "lucide-react";
import { type AdvertisingChannelMetric, kopecksToRubles } from "@dental/shared";
import type { RomiFieldKey } from "./MarketingRomiTableRow.js";
import { DenteButton } from "../ui/DenteButton";
import { DenteBadge } from "../ui/DenteBadge";

export interface MarketingRomiMobileCardProps {
	readonly metric: AdvertisingChannelMetric;
	readonly getInputValue: (id: string, field: RomiFieldKey, def: string) => string;
	readonly onInputChange: (id: string, field: RomiFieldKey, val: string) => void;
	readonly onInputBlur: (id: string, field: RomiFieldKey) => void;
	readonly onRemoveChannel: (id: string) => void;
}

export function MarketingRomiMobileCard({
	metric,
	getInputValue,
	onInputChange,
	onInputBlur,
	onRemoveChannel,
}: MarketingRomiMobileCardProps) {
	const spentVal = getInputValue(metric.id, "spentRub", kopecksToRubles(metric.spentKopecks).toString());
	const patientsVal = getInputValue(metric.id, "patients", metric.primaryPatientsCount.toString());
	const revVal = getInputValue(metric.id, "revenueRub", kopecksToRubles(metric.revenueKopecks).toString());

	const badgeTone =
		metric.romiStatus === "organic"
			? "info"
			: metric.romiStatus === "super_profitable" || metric.romiStatus === "profitable"
				? "success"
				: metric.romiStatus === "loss"
					? "danger"
					: "neutral";

	return (
		<div className="romi-mobile-card" data-testid={`romi-mobile-card-${metric.id}`}>
			<div className="romi-mobile-card-header">
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-1.5 flex-wrap">
						<span className="romi-mobile-card-title">{metric.nameRu}</span>
						<span className="romi-mobile-card-category">{metric.categoryRu}</span>
					</div>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteBadge tone={badgeTone} className="tabular-nums font-mono">ROMI: {metric.romiFormatted}</DenteBadge>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onRemoveChannel(metric.id)}
						className="romi-delete-btn max-md:min-w-[44px] max-md:min-h-[44px] !px-0"
						title={`Удалить ${metric.nameRu}`}
						aria-label={`Удалить ${metric.nameRu}`}
						leftIcon={<X className="w-4 h-4" />}
					/>
				</div>
			</div>

			<div className="romi-mobile-card-grid">
				<div className="romi-mobile-field">
					<span className="romi-mobile-field-lbl">Потрачено (₽)</span>
					<input
						type="number"
						value={spentVal}
						onChange={(e) => onInputChange(metric.id, "spentRub", e.target.value)}
						onBlur={() => onInputBlur(metric.id, "spentRub")}
						className="romi-table-input w-full min-h-[40px]"
					/>
				</div>
				<div className="romi-mobile-field">
					<span className="romi-mobile-field-lbl">Первичных (чел)</span>
					<input
						type="number"
						value={patientsVal}
						onChange={(e) => onInputChange(metric.id, "patients", e.target.value)}
						onBlur={() => onInputBlur(metric.id, "patients")}
						className="romi-table-input w-full min-h-[40px]"
					/>
				</div>
				<div className="romi-mobile-field">
					<span className="romi-mobile-field-lbl">Выручка (₽)</span>
					<input
						type="number"
						value={revVal}
						onChange={(e) => onInputChange(metric.id, "revenueRub", e.target.value)}
						onBlur={() => onInputBlur(metric.id, "revenueRub")}
						className="romi-table-input w-full min-h-[40px]"
					/>
				</div>
				<div className="romi-mobile-field">
					<span className="romi-mobile-field-lbl">CAC / LTV</span>
					<div className="text-[12.5px] font-semibold text-[var(--ink)] pt-1.5">
						CAC: {metric.cacFormatted} <br />
						LTV: {metric.ltvFormatted}
					</div>
				</div>
			</div>
		</div>
	);
}

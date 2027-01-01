/**
 * MarketingRomiMobileCard.tsx — Mobile Card View for Marketing ROMI Channel.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8ze (Apple HIG Touch Ergonomics >= 44px).
 */

import React from "react";
import { Trash2 } from "lucide-react";
import {
	type AdvertisingChannelMetric,
	minorToMajorNumber,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { getCurrencyInputMeta } from "../../i18n/formatDisplayMoney";
import type { RomiFieldKey } from "./MarketingRomiTableRow.js";
import { DenteButton } from "../ui/DenteButton";
import { DenteBadge } from "../ui/DenteBadge";
import { DenteInput } from "../ui/DenteInput";
import { DenteMoney } from "../ui/DenteMoney";

export interface MarketingRomiMobileCardProps {
	readonly metric: AdvertisingChannelMetric;
	readonly getInputValue: (id: string, field: RomiFieldKey, def: string) => string;
	readonly onInputChange: (id: string, field: RomiFieldKey, val: string) => void;
	readonly onInputBlur: (id: string, field: RomiFieldKey) => void;
	readonly onRemoveChannel: (id: string) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function MarketingRomiMobileCard({
	metric,
	getInputValue,
	onInputChange,
	onInputBlur,
	onRemoveChannel,
	currencyCode,
	locale,
}: MarketingRomiMobileCardProps) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyProps = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const spentVal = getInputValue(metric.id, "spent", minorToMajorNumber(metric.spentKopecks, effectiveCurrency).toString());
	const patientsVal = getInputValue(metric.id, "patients", metric.primaryPatientsCount.toString());
	const revVal = getInputValue(metric.id, "revenue", minorToMajorNumber(metric.revenueKopecks, effectiveCurrency).toString());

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
					<DenteBadge tone={badgeTone} className="tabular-nums font-sans">Окупаемость: {metric.romiFormatted}</DenteBadge>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onRemoveChannel(metric.id)}
						className="romi-delete-btn max-md:!w-11 max-md:!h-11 max-md:!min-w-[44px] max-md:!min-h-[44px] !px-0 shrink-0"
						title={`Удалить канал ${metric.nameRu}`}
						aria-label={`Удалить канал ${metric.nameRu}`}
						leftIcon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
					/>
				</div>
			</div>

			<div className="romi-mobile-card-grid">
				<div className="romi-mobile-field">
					<DenteInput
						label={`Расход, ${inputMeta.symbol}`}
						type="number"
						min="0"
						step={inputMeta.step}
						inputMode={inputMeta.inputMode}
						placeholder={inputMeta.placeholder}
						value={spentVal}
						onChange={(e) => onInputChange(metric.id, "spent", e.target.value)}
						onBlur={() => onInputBlur(metric.id, "spent")}
						className="font-sans tabular-nums"
					/>
				</div>
				<div className="romi-mobile-field">
					<DenteInput
						label="Первичных (чел.)"
						type="number"
						value={patientsVal}
						onChange={(e) => onInputChange(metric.id, "patients", e.target.value)}
						onBlur={() => onInputBlur(metric.id, "patients")}
						className="font-sans tabular-nums"
					/>
				</div>
				<div className="romi-mobile-field">
					<DenteInput
						label={`Выручка, ${inputMeta.symbol}`}
						type="number"
						min="0"
						step={inputMeta.step}
						inputMode={inputMeta.inputMode}
						placeholder={inputMeta.placeholder}
						value={revVal}
						onChange={(e) => onInputChange(metric.id, "revenue", e.target.value)}
						onBlur={() => onInputBlur(metric.id, "revenue")}
						className="font-sans tabular-nums"
					/>
				</div>
				<div className="romi-mobile-field">
					<span className="romi-mobile-field-lbl">Цена пациента / Ценность</span>
					<div className="text-[12.5px] font-semibold text-[var(--ink)] pt-1.5 space-y-0.5">
						<div className="flex items-center gap-1">
							<span>Пациент:</span>
							<DenteMoney kopecks={metric.cacKopecks} size="xs" align="left" {...moneyProps} />
						</div>
						<div className="flex items-center gap-1">
							<span>Ценность:</span>
							<DenteMoney kopecks={metric.ltvKopecks} size="xs" align="left" {...moneyProps} />
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

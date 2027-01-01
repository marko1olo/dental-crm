/**
 * DENTE Dental CRM — Comparison Row & Price Delta Presentation
 * Unified SSOT Presentation Module (Mandates 8b, 8zi, 8e, 8am)
 */

import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { ArrowRight, Check, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../../ui";
import type { IngestedMappingItem } from "../types";
import { calculateItemPriceDiff, type ItemPriceDiffResult } from "./usePriceDiffPanesState";

export interface PriceDiffComparisonRowProps {
	readonly item: IngestedMappingItem;
	readonly diffResult?: ItemPriceDiffResult | undefined;
	readonly formatPrice: (rub: number) => string;
	readonly isSelected?: boolean | undefined;
	readonly onToggleSelect?: (() => void) | undefined;
	readonly onModifyDelta?: ((deltaRub: number) => void) | undefined;
	readonly onSetZero?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const PriceDiffComparisonRow: React.FC<PriceDiffComparisonRowProps> = ({
	item,
	diffResult,
	formatPrice,
	isSelected = item.isApproved,
	onToggleSelect,
	onModifyDelta,
	onSetZero,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const formatStep = (amount: number): string =>
		formatMajorDisplayMoney(amount, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			trimWholeFraction: true,
		});
	const safeFormatPrice = (amount: number): string =>
		effectiveCurrency === "RUB" && currencyCode === undefined && locale === undefined
			? formatPrice(amount)
			: formatStep(amount);
	const zeroLabel = formatStep(0);
	const step100Label = formatStep(100);
	const diff = diffResult ?? calculateItemPriceDiff(item);
	const isWarranty = item.priceRub === 0;

	const renderDeltaBadge = () => {
		if (diff.trend === "unknown") {
			return (
				<span className="pricelist-diff-action-tag" title="Цена не указана">
					—
				</span>
			);
		}
		if (diff.trend === "new") {
			return (
				<span className="pricelist-diff-action-tag create" title="Новая позиция каталога">
					<Sparkles size={11} style={{ display: "inline", marginRight: 3 }} />
					Новая
				</span>
			);
		}
		if (diff.trend === "increase" && diff.deltaRub !== null && diff.deltaPercent !== null) {
			return (
				<span
					className="pricelist-diff-confidence-badge medium"
					title={`Повышение цены на ${safeFormatPrice(diff.deltaRub)} (+${diff.deltaPercent}%)`}
				>
					<TrendingUp size={11} style={{ display: "inline", marginRight: 3 }} />
					{`+${safeFormatPrice(diff.deltaRub)} (+${diff.deltaPercent}%)`}
				</span>
			);
		}
		if (diff.trend === "decrease" && diff.deltaRub !== null && diff.deltaPercent !== null) {
			return (
				<span
					className="pricelist-diff-confidence-badge high"
					title={`Снижение цены на ${safeFormatPrice(Math.abs(diff.deltaRub))} (${diff.deltaPercent}%)`}
				>
					<TrendingDown size={11} style={{ display: "inline", marginRight: 3 }} />
					{`${safeFormatPrice(diff.deltaRub)} (${diff.deltaPercent}%)`}
				</span>
			);
		}
		return (
			<span className="pricelist-diff-action-tag" title="Цена не изменилась">
				Без изменений
			</span>
		);
	};

	return (
		<div
			className={`pricelist-diff-mapped-row ${!isSelected ? "is-dismissed" : ""}`}
			data-testid={`diff-comparison-row-${item.id}`}
		>
			<div className="pricelist-diff-mapped-header">
				<div className="pricelist-diff-badges-wrap">
					<span className="pricelist-diff-statutory-code" title={item.statutoryTitle804n}>
						{item.code804n}
					</span>
					{renderDeltaBadge()}
				</div>

				<div className="pricelist-diff-mapped-title-block">
					<div className="pricelist-diff-commercial-title" title={item.cleanedTitle}>
						{item.cleanedTitle}
					</div>
					<div className="pricelist-diff-statutory-title" title={item.statutoryTitle804n}>
						{item.statutoryTitle804n}
					</div>
				</div>
			</div>

			<div className="pricelist-diff-price-col">
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: "0.375rem",
						fontSize: "0.8125rem",
						fontWeight: 700,
					}}
				>
					{diff.oldPriceRub !== null && diff.oldPriceRub > 0 ? (
						<span style={{ color: "var(--muted)", textDecoration: "line-through" }}>
							{safeFormatPrice(diff.oldPriceRub)}
						</span>
					) : (
						<span style={{ color: "var(--muted)" }}>—</span>
					)}
					<ArrowRight size={12} style={{ color: "var(--muted)" }} />
					<span style={{ color: isWarranty ? "var(--ok-fg)" : "var(--ink)" }}>
						{diff.newPriceRub === null
							? "—"
							: isWarranty
								? `${zeroLabel} (Гарантия)`
								: safeFormatPrice(diff.newPriceRub)}
					</span>
				</div>

				{onModifyDelta && onSetZero && (
					<div className="pricelist-diff-price-modifiers">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onModifyDelta(-100)}
							title={`Уменьшить цену на ${step100Label}`}
						>
							{`${RU_MONEY_MINUS}${step100Label}`}
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onModifyDelta(100)}
							title={`Увеличить цену на ${step100Label}`}
						>
							{`+${step100Label}`}
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							className={isWarranty ? "border-[var(--ok-fg)] text-[var(--ok-fg)]" : ""}
							onClick={onSetZero}
							title={`Установить ${zeroLabel} (Гарантийный случай / бесплатно)`}
						>
							{zeroLabel}
						</DenteButton>
					</div>
				)}
			</div>

			{onToggleSelect && (
				<div className="pricelist-diff-row-actions">
					<DenteButton
						variant={isSelected ? "secondary" : "ghost"}
						size="sm"
						className={isSelected ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}
						onClick={onToggleSelect}
						title={isSelected ? "Услуга включена в прейскурант" : "Услуга исключена"}
						aria-label={isSelected ? "Исключить услугу" : "Включить услугу"}
						leftIcon={<Check className="w-3.5 h-3.5" />}
					/>
				</div>
			)}
		</div>
	);
};

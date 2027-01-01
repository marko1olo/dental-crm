/**
 * WalletAdjustmentsSection.tsx — Возвраты/удержания и разбивка прогрессивного НДФЛ.
 * По правилу 0px шума (8ba) ничего не рисует, если возвратов и повышенных ставок нет.
 */

import React from "react";
import {
	type DoctorPayrollStornoLineItem,
	type DoctorRefundDeductionItem,
	type NdflRateBreakdownKop,
} from "@dental/shared";
import { DenteMoney } from "../../ui";
import { formatRuDate } from "./ReconciliationModal.js";
import type { EarningsDataState } from "./types.js";

export interface WalletAdjustmentsSectionProps {
	readonly data: EarningsDataState;
	readonly isSoloDoctor?: boolean | undefined;
}

interface NdflTierRow {
	readonly rate: 13 | 15 | 18 | 20 | 22;
	readonly kopecks: number;
}

function collectActiveNdflTiers(
	breakdown: NdflRateBreakdownKop | undefined,
): readonly NdflTierRow[] {
	if (!breakdown) return [];
	const candidates: readonly NdflTierRow[] = [
		{ rate: 13, kopecks: breakdown.rate13Kop },
		{ rate: 15, kopecks: breakdown.rate15Kop },
		{ rate: 18, kopecks: breakdown.rate18Kop },
		{ rate: 20, kopecks: breakdown.rate20Kop },
		{ rate: 22, kopecks: breakdown.rate22Kop },
	];
	return candidates.filter(
		(tier) => Number.isFinite(tier.kopecks) && tier.kopecks > 0,
	);
}

function collectUnmatchedRefunds(
	stornoItems: readonly DoctorPayrollStornoLineItem[],
	refundDeductions: readonly DoctorRefundDeductionItem[],
): readonly DoctorRefundDeductionItem[] {
	if (refundDeductions.length === 0) return [];
	const seenServiceIds = new Set<string>();
	const seenReceipts = new Set<string>();
	for (const item of stornoItems) {
		if (item.serviceId) seenServiceIds.add(item.serviceId);
		if (item.receiptNumber && item.receiptNumber !== "б/н") {
			seenReceipts.add(item.receiptNumber);
		}
	}
	return refundDeductions.filter((ref) => {
		if (ref.serviceId && seenServiceIds.has(ref.serviceId)) return false;
		if (
			ref.receiptNumber &&
			ref.receiptNumber !== "б/н" &&
			seenReceipts.has(ref.receiptNumber)
		) {
			return false;
		}
		return Number.isFinite(ref.refundedGrossKop) && ref.refundedGrossKop > 0;
	});
}

export const WalletAdjustmentsSection: React.FC<
	WalletAdjustmentsSectionProps
> = ({ data, isSoloDoctor = false }) => {
	if (isSoloDoctor) return null;

	const { summary } = data;
	const stornoItems = data.stornoItems ?? [];
	const refundDeductions = data.refundDeductions ?? [];
	const unmatchedRefunds = collectUnmatchedRefunds(
		stornoItems,
		refundDeductions,
	);

	const totalRefundDeductionsKop = summary.totalRefundDeductionsKop ?? 0;
	const totalRefundClawbackKop = summary.totalRefundClawbackKop ?? 0;
	const showRefundsSection =
		stornoItems.length > 0 ||
		unmatchedRefunds.length > 0 ||
		totalRefundDeductionsKop > 0 ||
		totalRefundClawbackKop > 0;

	const stornoGrossSum = stornoItems.reduce(
		(acc, item) => acc + Math.max(0, item.refundedGrossKop),
		0,
	);
	const unmatchedGrossSum = unmatchedRefunds.reduce(
		(acc, item) => acc + Math.max(0, item.refundedGrossKop),
		0,
	);
	const displayRefundTotalKop =
		totalRefundDeductionsKop > 0
			? totalRefundDeductionsKop
			: stornoGrossSum + unmatchedGrossSum;

	const stornoClawbackSum = stornoItems.reduce(
		(acc, item) => acc + Math.max(0, item.stornoCommissionKop),
		0,
	);
	const displayClawbackTotalKop =
		totalRefundClawbackKop > 0 ? totalRefundClawbackKop : stornoClawbackSum;

	const isSelfEmployedOrRental =
		summary.taxRegime === "self_employed" ||
		summary.payoutModel === "chair_rental";
	const ndflBreakdown =
		summary.ndflBreakdownByRateKop ?? data.ndflBreakdownByRateKop;
	const activeNdflTiers = collectActiveNdflTiers(ndflBreakdown);
	const higherTiersKop = activeNdflTiers
		.filter((tier) => tier.rate > 13)
		.reduce((acc, tier) => acc + tier.kopecks, 0);
	const showNdflSection =
		!isSelfEmployedOrRental &&
		(summary.isProgressiveTaxApplied === true || higherTiersKop > 0) &&
		activeNdflTiers.length > 0;

	const tiersSumKop = activeNdflTiers.reduce(
		(acc, tier) => acc + tier.kopecks,
		0,
	);
	const displayTotalNdflKop =
		typeof summary.ndflTaxKop === "number" &&
		Number.isFinite(summary.ndflTaxKop) &&
		summary.ndflTaxKop > 0
			? summary.ndflTaxKop
			: tiersSumKop;
	const cumulativeYtdGrossKop = summary.cumulativeYtdGrossKop ?? 0;

	if (!showRefundsSection && !showNdflSection) return null;

	return (
		<div className="dpr-adjustments-section">
			{showRefundsSection ? (
				<section
					className="dpr-adjustments-card"
					data-testid="dpr-refunds-storno-section"
					aria-label="Возвраты и удержания"
				>
					<div className="dpr-adjustments-header">
						<div className="min-w-0">
							<h3 className="dpr-adjustments-title">Возвраты и удержания</h3>
							<div className="dpr-adjustments-subtitle inline-flex items-center gap-1 flex-wrap">
								{displayRefundTotalKop > 0 ? (
									<>
										<span>Возвраты по чекам:</span>
										<DenteMoney
											kopecks={displayRefundTotalKop}
											size="xs"
											align="left"
											emphasize="muted"
										/>
									</>
								) : (
									"Корректировка комиссии по прошлым чекам"
								)}
							</div>
						</div>
						{displayClawbackTotalKop > 0 ? (
							<div className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-muted)] shrink-0">
								<span>Удержано:</span>
								<DenteMoney
									kopecks={-displayClawbackTotalKop}
									size="sm"
									emphasize="debt"
								/>
							</div>
						) : null}
					</div>

					{stornoItems.length > 0 || unmatchedRefunds.length > 0 ? (
						<div className="dpr-adjustments-list">
							{stornoItems.map((item) => {
								const cleanReceipt =
									item.receiptNumber && item.receiptNumber !== "б/н"
										? `Чек №${item.receiptNumber}`
										: "";
								const metaParts = [
									formatRuDate(item.dateIso),
									cleanReceipt,
									item.reasonRu.trim(),
								].filter(Boolean);
								return (
									<div
										key={item.id}
										className="dpr-adjustments-row"
										data-testid="dpr-storno-item-row"
									>
										<div className="min-w-0 flex-1">
											<div className="text-xs font-semibold text-[var(--ink)] break-words">
												{item.serviceNameRu}
											</div>
											{metaParts.length > 0 ? (
												<div className="text-xs text-[var(--ink-muted)] mt-0.5 break-words">
													{metaParts.join(" · ")}
												</div>
											) : null}
										</div>
										<div className="text-right shrink-0 flex flex-col items-end gap-0.5">
											<span className="inline-flex items-center gap-1 text-xs text-[var(--ink-muted)]">
												Возврат:
												<DenteMoney
													kopecks={-item.refundedGrossKop}
													size="xs"
													emphasize="muted"
												/>
											</span>
											{item.stornoCommissionKop > 0 ? (
												<span className="inline-flex items-center gap-1 text-xs text-[var(--bad-fg)]">
													Удержано:
													<DenteMoney
														kopecks={-item.stornoCommissionKop}
														size="xs"
														emphasize="debt"
													/>
												</span>
											) : null}
										</div>
									</div>
								);
							})}

							{unmatchedRefunds.map((ref, idx) => {
								const cleanReceipt =
									ref.receiptNumber && ref.receiptNumber !== "б/н"
										? `Чек №${ref.receiptNumber}`
										: "";
								const metaParts = [
									ref.dateIso ? formatRuDate(ref.dateIso) : "",
									cleanReceipt,
									(ref.reasonRu ?? "").trim(),
								].filter(Boolean);
								return (
									<div
										key={`${ref.serviceId ?? "refund"}-${idx}`}
										className="dpr-adjustments-row"
										data-testid="dpr-refund-deduction-row"
									>
										<div className="min-w-0 flex-1">
											<div className="text-xs font-semibold text-[var(--ink)] break-words">
												{ref.serviceNameRu ?? "Возврат по чеку"}
											</div>
											{metaParts.length > 0 ? (
												<div className="text-xs text-[var(--ink-muted)] mt-0.5 break-words">
													{metaParts.join(" · ")}
												</div>
											) : null}
										</div>
										<div className="text-right shrink-0">
											<span className="inline-flex items-center gap-1 text-xs text-[var(--ink-muted)]">
												Возврат:
												<DenteMoney
													kopecks={-ref.refundedGrossKop}
													size="xs"
													emphasize="muted"
												/>
											</span>
										</div>
									</div>
								);
							})}
						</div>
					) : null}
				</section>
			) : null}

			{showNdflSection ? (
				<section
					className="dpr-adjustments-card"
					data-testid="dpr-ndfl-breakdown"
					aria-label="НДФЛ по прогрессивной шкале"
				>
					<div className="dpr-adjustments-header">
						<div className="min-w-0">
							<h3 className="dpr-adjustments-title">
								НДФЛ по прогрессивной шкале
							</h3>
							{cumulativeYtdGrossKop > 0 ? (
								<div className="dpr-adjustments-subtitle inline-flex items-center gap-1 flex-wrap">
									<span>Доход с начала года:</span>
									<DenteMoney
										kopecks={cumulativeYtdGrossKop}
										size="xs"
										align="left"
										emphasize="muted"
									/>
								</div>
							) : null}
						</div>
						<div className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-muted)] shrink-0">
							<span>Итого НДФЛ:</span>
							<DenteMoney
								kopecks={displayTotalNdflKop}
								size="sm"
								emphasize="default"
							/>
						</div>
					</div>
					<div className="dpr-ndfl-grid">
						{activeNdflTiers.map((tier) => (
							<div
								key={tier.rate}
								className="dpr-ndfl-tier"
								data-testid={`dpr-ndfl-tier-${tier.rate}`}
							>
								<span className="font-medium text-[var(--ink)]">
									Ставка {tier.rate}%
								</span>
								<DenteMoney kopecks={tier.kopecks} size="xs" align="right" />
							</div>
						))}
					</div>
				</section>
			) : null}
		</div>
	);
};

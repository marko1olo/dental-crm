/**
 * apps/web/src/components/cashbox/studioModules/checkout/CheckoutMixedVatPreviewPanel.tsx
 *
 * Live V3-F1 Mixed VAT preview block inside CashRegisterCheckoutSection / CheckoutFiscalReceiptOptions.
 * Splits medical services (exempt from VAT, tax-deductible) and retail goods (5%/7%/22% VAT)
 * strictly in integer kopecks via POST /api/cashbox/mixed-receipt/preview.
 * Zero dev jargon, zero FFD/54-FZ/KND codes, never blocks Primary CTA (Mandates 8e, 8x, 8zg, 8bm).
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, ReceiptText, RefreshCw } from "lucide-react";
import type { MixedReceiptLineInputSchemaType } from "@dental/shared";
import { DenteBadge } from "../../../ui/DenteBadge.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteMoney } from "../../../ui/DenteMoney.js";
import { DenteSelect } from "../../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../../ui/DenteStatusBanner.js";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import {
	formatFiscalCategoryHumanLabel,
	formatTaxSystemHumanLabel,
	formatVatRateHumanLabel,
	previewMixedReceipt,
	type MixedReceiptPreviewResponse,
} from "../../v3F1F2CashboxApi.js";

export interface CheckoutMixedVatPreviewPanelProps {
	readonly effectiveTotalKopecks: bigint;
	readonly fiscalize: boolean;
	readonly serviceTitle?: string | undefined;
	readonly clinicId?: string | null | undefined;
	readonly receiptItems?: readonly MixedReceiptLineInputSchemaType[] | undefined;
	readonly embedded?: boolean | undefined;
	readonly onHasVatChange?: ((hasVat: boolean) => void) | undefined;
	readonly tenders: {
		readonly cashKopecks: bigint;
		readonly cardKopecks: bigint;
		readonly sbpKopecks: bigint;
		readonly advanceKopecks: bigint;
		readonly creditKopecks: bigint;
	};
}

export const CheckoutMixedVatPreviewPanel: React.FC<CheckoutMixedVatPreviewPanelProps> = ({
	effectiveTotalKopecks,
	fiscalize,
	serviceTitle,
	clinicId,
	receiptItems,
	embedded = false,
	onHasVatChange,
	tenders,
}) => {
	const clinicLocale = useClinicLocale();
	const isRubClinic = clinicLocale.currencyCode === "RUB";
	const [expanded, setExpanded] = useState(false);
	const [singleItemMode, setSingleItemMode] = useState<"medical_service" | "retail_goods">(
		"medical_service",
	);
	const [loading, setLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [preview, setPreview] = useState<MixedReceiptPreviewResponse | null>(null);
	const [retryCounter, setRetryCounter] = useState(0);

	const totalNumber = useMemo(() => {
		if (effectiveTotalKopecks <= 0n) return 0;
		return Number(effectiveTotalKopecks);
	}, [effectiveTotalKopecks]);

	const normalizedTenders = useMemo(() => {
		const rawCash = Math.max(0, Number(tenders.cashKopecks));
		const rawCard = Math.max(0, Number(tenders.cardKopecks));
		const rawSbp = Math.max(0, Number(tenders.sbpKopecks));
		const rawAdvance = Math.max(0, Number(tenders.advanceKopecks));
		const rawCredit = Math.max(0, Number(tenders.creditKopecks));
		const sum = rawCash + rawCard + rawSbp + rawAdvance + rawCredit;
		if (sum === totalNumber && totalNumber > 0) {
			return {
				cashKopecks: rawCash,
				cardKopecks: rawCard,
				sbpKopecks: rawSbp,
				advanceKopecks: rawAdvance,
				creditKopecks: rawCredit,
			};
		}
		return {
			cashKopecks: 0,
			cardKopecks: totalNumber,
			sbpKopecks: 0,
			advanceKopecks: 0,
			creditKopecks: 0,
		};
	}, [tenders, totalNumber]);

	const requestItems = useMemo<MixedReceiptLineInputSchemaType[]>(() => {
		if (receiptItems && receiptItems.length > 0) {
			return [...receiptItems];
		}
		if (totalNumber <= 0) return [];
		return [
			{
				lineId: "checkout-primary-line",
				name: serviceTitle?.trim() || "Стоматологическая услуга",
				fiscalCategory: singleItemMode,
				unitPriceKopecks: totalNumber,
				quantity: 1,
				lineDiscountKopecks: 0,
				allowCheckDiscount: singleItemMode === "medical_service",
				isMedicalTaxDeductible: singleItemMode === "medical_service",
			},
		];
	}, [receiptItems, totalNumber, serviceTitle, singleItemMode]);

	const requestTendersKey = `${normalizedTenders.cashKopecks}:${normalizedTenders.cardKopecks}:${normalizedTenders.sbpKopecks}:${normalizedTenders.advanceKopecks}:${normalizedTenders.creditKopecks}`;

	const loadPreview = useCallback(async () => {
		if (!isRubClinic || !fiscalize || totalNumber <= 0 || requestItems.length === 0) {
			setPreview(null);
			setErrorText(null);
			return;
		}
		setLoading(true);
		setErrorText(null);
		try {
			const res = await previewMixedReceipt({
				...(clinicId ? { clinicId } : {}),
				globalDiscountKopecks: 0,
				loyaltyBonusKopecks: 0,
				tenders: normalizedTenders,
				items: requestItems,
			});
			setPreview(res);
		} catch (err: unknown) {
			setErrorText(
				err instanceof Error
					? err.message
					: "Не удалось рассчитать ставки НДС в чеке",
			);
		} finally {
			setLoading(false);
		}
	}, [isRubClinic, fiscalize, totalNumber, clinicId, requestItems, normalizedTenders]);

	useEffect(() => {
		if (!isRubClinic || typeof fetch !== "function" || !fiscalize || totalNumber <= 0) {
			setPreview(null);
			setErrorText(null);
			return;
		}
		let cancelled = false;
		const timer = window.setTimeout(() => {
			if (!cancelled) {
				void loadPreview();
			}
		}, 120);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [isRubClinic, fiscalize, totalNumber, requestTendersKey, retryCounter, loadPreview]);

	const hasVatCharge = Boolean(fiscalize && totalNumber > 0 && preview && preview.totals.totalVatKopecks > 0);
	const hasMixedCategories = Boolean(
		fiscalize &&
			totalNumber > 0 &&
			preview &&
			new Set(preview.lines.map((line) => line.vatRate)).size > 1,
	);
	useEffect(() => {
		onHasVatChange?.(hasVatCharge);
	}, [hasVatCharge, onHasVatChange]);

	if (!fiscalize || totalNumber <= 0 || !isRubClinic) {
		return null;
	}

	const isDetailedVisible = expanded || hasVatCharge || hasMixedCategories;

	return (
		<div
			className={
				embedded
					? "pt-2 border-t border-[var(--line-subtle)] space-y-2 text-xs"
					: "py-1 px-2 sm:px-2.5 sm:py-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2 text-xs"
			}
			data-testid="checkout-mixed-vat-preview"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<ReceiptText className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span className="font-semibold text-[var(--ink)] whitespace-nowrap">
						Ставки НДС в чеке
					</span>
					{preview && (isDetailedVisible || hasVatCharge) ? (
						<DenteBadge tone={hasVatCharge ? "info" : "neutral"} className="hidden sm:inline-flex">
							{formatTaxSystemHumanLabel(
								preview.profile.taxSystem,
								preview.profile.usnVatRegime,
							)}
						</DenteBadge>
					) : null}
				</div>

				<div className="flex items-center gap-2 shrink-0">
					{preview && hasVatCharge ? (
						<span className="text-[var(--ink-muted)] inline-flex items-center gap-1 whitespace-nowrap">
							<span>НДС:</span>
							<DenteMoney
								kopecks={preview.totals.totalVatKopecks}
								showKopecks
								size="xs"
								emphasize="default"
							/>
						</span>
					) : null}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setExpanded((prev) => !prev)}
						rightIcon={
							isDetailedVisible ? (
								<ChevronUp className="w-3.5 h-3.5 shrink-0" />
							) : (
								<ChevronDown className="w-3.5 h-3.5 shrink-0" />
							)
						}
						className="whitespace-nowrap max-[769px]:min-h-[44px] max-[769px]:h-11"
						data-testid="btn-toggle-mixed-vat-details"
					>
						{isDetailedVisible ? "Свернуть" : "Подробнее"}
					</DenteButton>
				</div>
			</div>

			{errorText ? (
				<DenteStatusBanner
					tone="warning"
					message={errorText}
					actionLabel="Повторить"
					onAction={() => setRetryCounter((c) => c + 1)}
				/>
			) : null}

			{isDetailedVisible ? (
				<div className="space-y-2 pt-2 border-t border-[var(--line-subtle)]">
					{(!receiptItems || receiptItems.length === 0) ? (
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-[var(--ink-muted)]">
								Тип расчёта для позиции:
							</span>
							<div className="w-56">
								<DenteSelect
									ariaLabel="Тип позиции для расчёта НДС"
									testId="select-mixed-vat-category"
									value={singleItemMode}
									onChange={(val) => {
										if (val === "medical_service" || val === "retail_goods") {
											setSingleItemMode(val);
										}
									}}
									options={[
										{ value: "medical_service", label: "Медицинская услуга (Без НДС)" },
										{ value: "retail_goods", label: "Розничный товар (с НДС)" },
									]}
								/>
							</div>
						</div>
					) : null}

					{loading && !preview ? (
						<div className="text-[var(--ink-muted)] inline-flex items-center gap-1.5 py-1">
							<RefreshCw className="w-3.5 h-3.5 animate-spin" />
							<span>Считаем ставки НДС…</span>
						</div>
					) : null}

					{preview ? (
						<>
							<div className="space-y-1.5" data-testid="mixed-vat-preview-lines">
								{preview.lines.map((line) => (
									<div
										key={line.sourceLineId}
										className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)]"
									>
										<div className="min-w-0 flex-1">
											<div className="font-medium text-[var(--ink)] truncate">
												{line.name}
											</div>
											<div className="text-[11px] text-[var(--ink-muted)] flex flex-wrap items-center gap-1.5">
												<span>{formatFiscalCategoryHumanLabel(line.fiscalCategory)}</span>
												<span aria-hidden="true">·</span>
												<span>{formatVatRateHumanLabel(line.vatRate)}</span>
												{isRubClinic && line.isMedicalTaxDeductible ? (
													<>
														<span aria-hidden="true">·</span>
														<span className="text-[var(--ok-fg)]">Для вычета НДФЛ</span>
													</>
												) : null}
											</div>
										</div>
										<div className="flex items-center gap-3 shrink-0">
											<div className="text-right">
												<div className="text-[11px] text-[var(--ink-muted)]">Сумма</div>
												<DenteMoney kopecks={line.lineNetKopecks} showKopecks size="xs" />
											</div>
											<div className="text-right min-w-[76px]">
												<div className="text-[11px] text-[var(--ink-muted)]">НДС</div>
												<DenteMoney
													kopecks={line.vatAmountKopecks}
													showKopecks
													size="xs"
													emphasize={line.vatAmountKopecks > 0 ? "default" : "muted"}
												/>
											</div>
										</div>
									</div>
								))}
							</div>

							<div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[var(--ink-muted)]">
								{isRubClinic ? (
									<span className="inline-flex items-center gap-1">
										<span>База налогового вычета по медуслугам:</span>
										<DenteMoney
											kopecks={preview.totals.knd1151156MedicalBaseKopecks}
											showKopecks
											size="xs"
											emphasize="positive"
										/>
									</span>
								) : <span />}
								<span className="inline-flex items-center gap-1">
									<span>Всего НДС в чеке:</span>
									<DenteMoney
										kopecks={preview.totals.totalVatKopecks}
										showKopecks
										size="xs"
									/>
								</span>
							</div>
						</>
					) : null}
				</div>
			) : null}
		</div>
	);
};

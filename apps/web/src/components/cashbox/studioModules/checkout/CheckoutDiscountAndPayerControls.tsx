/**
 * apps/web/src/components/cashbox/studioModules/checkout/CheckoutDiscountAndPayerControls.tsx
 *
 * Dedicated Doctor Discounts & Payer Type Selection controls for CashRegisterCheckoutSection.
 * Governed by Mandates 8e, 8n, 8am, 8ap, 8bm.
 */

import React, { useState } from "react";
import { useIsMobile } from "../../../../hooks/useIsMobile.js";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import {
	type CashboxTenderType,
	type ClientPayerType,
	DOCTOR_DISCOUNT_PRESETS,
} from "../../cashRegisterCatalogData.js";

export interface CheckoutDiscountAndPayerControlsProps {
	readonly isWarranty: boolean;
	readonly setIsWarranty: (val: boolean) => void;
	readonly discountPercent: number;
	readonly setDiscountPercent: (val: number) => void;
	readonly setCashReceivedKopecks?: ((val: bigint) => void) | undefined;
	readonly setSplitCashKopecks?: ((val: bigint) => void) | undefined;
	readonly setSplitCardKopecks?: ((val: bigint) => void) | undefined;
	/** @deprecated Legacy ruble callback bridge for out-of-scope callers */
	readonly setCashReceivedRub?: ((val: number) => void) | undefined;
	/** @deprecated Legacy ruble callback bridge for out-of-scope callers */
	readonly setSplitCashRub?: ((val: number) => void) | undefined;
	/** @deprecated Legacy ruble callback bridge for out-of-scope callers */
	readonly setSplitCardRub?: ((val: number) => void) | undefined;
	readonly setMethod: (val: CashboxTenderType) => void;
	readonly payerType: ClientPayerType;
	readonly setPayerType: (val: ClientPayerType) => void;
	readonly buyerInn: string;
	readonly setBuyerInn: (val: string) => void;
	readonly embedded?: boolean | undefined;
}

export const CheckoutDiscountAndPayerControls: React.FC<CheckoutDiscountAndPayerControlsProps> = ({
	isWarranty,
	setIsWarranty,
	discountPercent,
	setDiscountPercent,
	setCashReceivedKopecks,
	setSplitCashKopecks,
	setSplitCardKopecks,
	setCashReceivedRub,
	setSplitCashRub,
	setSplitCardRub,
	setMethod,
	payerType,
	setPayerType,
	buyerInn,
	setBuyerInn,
	embedded = false,
}) => {
	const isCompactScreen = useIsMobile(640);
	const clinicLocale = useClinicLocale();
	const isRubClinic = clinicLocale.currencyCode === "RUB";
	const [showExtraDiscounts, setShowExtraDiscounts] = useState(
		() => discountPercent === 5 || discountPercent === 15 || discountPercent === 50,
	);
	const primaryDiscounts = DOCTOR_DISCOUNT_PRESETS.filter(
		(d) => d.percent === 0 || d.percent === 10 || d.percent === 20 || Boolean(d.isWarranty),
	);
	const visibleDiscounts = showExtraDiscounts ? DOCTOR_DISCOUNT_PRESETS : primaryDiscounts;

	return (
		<div className={embedded ? "space-y-3" : "space-y-2"}>
			<div className="space-y-1.5" data-testid="payment-modal-presets-bar">
				<div className="flex items-center justify-between">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Скидка врача
					</span>
					{discountPercent > 0 && !isWarranty && (
						<span className="text-xs font-semibold text-[var(--primary-text)]" data-testid="badge-discount-active">
							Применена скидка {discountPercent}%
						</span>
					)}
					{isWarranty && (
						<span className="text-xs font-semibold text-[var(--success-ink)]">
							100% Гарантия врача
						</span>
					)}
				</div>
				<div className="flex flex-wrap items-center gap-1 sm:gap-1.5 w-full">
					{visibleDiscounts.map((d) => (
						<DenteButton
							key={d.label}
							variant="secondary"
							size="sm"
							data-testid={d.isWarranty ? "preset-warranty-100" : `preset-discount-${d.percent}`}
							onClick={() => {
								setIsWarranty(Boolean(d.isWarranty));
								setDiscountPercent(d.percent);
								if (d.isWarranty) {
									setCashReceivedKopecks?.(0n);
									setSplitCashKopecks?.(0n);
									setSplitCardKopecks?.(0n);
									setCashReceivedRub?.(0);
									setSplitCashRub?.(0);
									setSplitCardRub?.(0);
									setMethod("warranty");
								}
							}}
							className={`px-2 sm:px-3 max-md:min-h-[44px] max-md:h-11 md:min-h-[32px] md:h-8 rounded-lg text-xs font-medium [&>span]:overflow-visible ${
								discountPercent === d.percent
									? "dente-pill-active"
									: ""
							}`}
						>
							{isCompactScreen
								? d.percent === 0
									? "0%"
									: d.isWarranty
										? "Гарантия"
										: `${d.percent}%`
								: d.percent === 0
									? "Без скидки"
									: d.isWarranty
										? "Гарантия 100%"
										: `${d.percent}%`}
						</DenteButton>
					))}
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setShowExtraDiscounts((prev) => !prev)}
						className={`px-2 sm:px-2.5 max-md:min-h-[44px] max-md:h-11 md:min-h-[32px] md:h-8 rounded-lg text-xs font-medium ${
							showExtraDiscounts
								? "dente-pill-active"
								: ""
						}`}
						data-testid="toggle-extra-discounts-btn"
					>
						{showExtraDiscounts ? "Скрыть" : isCompactScreen ? "Ещё" : "Другая"}
					</DenteButton>
				</div>
				<input
					type="hidden"
					data-testid="input-discount-custom-percent"
					value={discountPercent}
					readOnly
				/>
			</div>

			<div className={embedded ? "space-y-1.5 pt-2.5 border-t border-[var(--line-subtle)]" : "space-y-1"} data-testid="payer-selection-section">
				<div className="flex items-center justify-between min-h-[24px] sm:min-h-[28px]">
					<div className="flex items-center gap-2">
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							Плательщик:
						</span>
						<span className="text-xs font-semibold text-[var(--ink)]">
							{payerType === "physical_person"
								? "Пациент"
								: payerType === "legal_entity"
									? "Юридическое лицо"
									: "Индивидуальный предприниматель"}
						</span>
					</div>

					{payerType === "physical_person" ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => setPayerType("legal_entity")}
							className="text-xs font-medium max-md:min-h-[44px] max-md:h-11 shrink-0"
							data-testid="toggle-corporate-payer"
						>
							{isRubClinic ? "Организация / ИП" : "Организация"}
						</DenteButton>
					) : (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => setPayerType("physical_person")}
							className="text-xs font-medium max-md:min-h-[44px] max-md:h-11 shrink-0"
							data-testid="toggle-physical-payer"
						>
							Пациент
						</DenteButton>
					)}
				</div>

				{payerType !== "physical_person" ? (
					<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
						{isRubClinic && (
							<div className="p-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)] grid grid-cols-2 gap-1 max-w-xs">
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => setPayerType("legal_entity")}
									className={`px-3 rounded-md text-xs font-semibold border-0 ${
										payerType === "legal_entity"
											? "dente-pill-active shadow-xs"
											: "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
									}`}
								>
									Юрлицо (10 цифр)
								</DenteButton>
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => setPayerType("sole_proprietor")}
									className={`px-3 rounded-md text-xs font-semibold border-0 ${
										payerType === "sole_proprietor"
											? "dente-pill-active shadow-xs"
											: "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
									}`}
								>
									ИП (12 цифр)
								</DenteButton>
							</div>
						)}

						<DenteInput
							type="text"
							inputMode={isRubClinic ? "numeric" : "text"}
							label={
								isRubClinic
									? payerType === "legal_entity"
										? "ИНН организации (10 цифр для безналичного расчёта)"
										: "ИНН индивидуального предпринимателя (12 цифр)"
									: "Налоговый номер организации"
							}
							value={buyerInn}
							onChange={(e) =>
								setBuyerInn(isRubClinic ? e.target.value.replace(/\D/g, "") : e.target.value)
							}
							maxLength={isRubClinic ? (payerType === "legal_entity" ? 10 : 12) : 32}
							placeholder={
								isRubClinic
									? payerType === "legal_entity"
										? "Введите 10 цифр ИНН"
										: "Введите 12 цифр ИНН"
									: "Введите налоговый номер"
							}
							className="font-mono"
							autoFocus
						/>
					</div>
				) : (
					<input
						type="hidden"
						data-testid="input-buyer-inn-physical"
						value=""
						readOnly
					/>
				)}
			</div>
		</div>
	);
};

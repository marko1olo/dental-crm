/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterStudioFooter.tsx
 *
 * Sticky Floating Bottom Action Bar for CashRegisterStudioModal.
 * Mandate 8am: Exactly ONE Primary CTA (var(--primary)) per visible view.
 * Apple HIG: Natural Thumb Zone (min-h-[44px], safe-area padding).
 */

import React from "react";
import { Receipt, ShieldCheck, Printer } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { useIsMobile } from "../../../hooks/useIsMobile.js";
import { DenteButton } from "../../ui/DenteButton.js";
import type { CashRegisterStudioTab } from "../cashRegisterCatalogData.js";

export interface CashRegisterStudioFooterProps {
	readonly activeTab: CashRegisterStudioTab;
	readonly isShiftActive: boolean;
	readonly isSubmitting: boolean;
	readonly effectiveTotalKopecks: bigint;
	readonly calculatedNetRevenueKopecks: bigint;
	readonly shiftNumber: number;
	readonly isWarranty: boolean;
	readonly submitButtonTestId?: string | undefined;
	readonly onClose: () => void;
	readonly onExecutePayment: () => void;
	readonly onToggleShift: () => void;
	readonly onPrintXReport: () => void;
	readonly onCopyTape: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CashRegisterStudioFooter: React.FC<CashRegisterStudioFooterProps> = ({
	activeTab,
	isShiftActive,
	isSubmitting,
	effectiveTotalKopecks,
	calculatedNetRevenueKopecks,
	shiftNumber,
	isWarranty,
	submitButtonTestId = "btn-confirm-checkout-payment",
	onClose,
	onExecutePayment,
	onToggleShift,
	onPrintXReport,
	onCopyTape,
	currencyCode,
	locale,
}) => {
	const isMobile = useIsMobile(768);
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		trimWholeFraction: true,
	};
	const zeroLabel = formatMinorDisplayMoney(0n, moneyOpts);
	const warrantyLabel = `Оформить по гарантии (${zeroLabel})`;
	const formattedDue = formatMinorDisplayMoney(effectiveTotalKopecks, moneyOpts);
	const checkoutButtonLabel = isWarranty
		? warrantyLabel
		: effectiveTotalKopecks === 0n
			? "Принять оплату"
			: isMobile
				? `Оплатить ${formattedDue}`
				: `Принять оплату ${formattedDue}`;
	const shiftButtonLabel = isShiftActive
		? isMobile
			? "Снять Z-отчёт"
			: "Закрыть смену и напечатать Z-отчёт"
		: "Открыть кассовую смену";

	return (
		<div className="w-full flex flex-col sm:flex-row items-center justify-between gap-2 sm:gap-3 pb-[env(safe-area-inset-bottom)] sm:pb-0">
			<div className="dente-money text-xs text-[var(--ink-muted)] font-sans tabular-nums hidden sm:block">
				{activeTab === "checkout" && `К оплате: ${formattedDue}`}
				{activeTab === "shift" && `Выручка смены: ${formatMinorDisplayMoney(calculatedNetRevenueKopecks, moneyOpts)}`}
				{activeTab === "tape" && `Лента смены №${shiftNumber}`}
			</div>

			<div className="flex items-center gap-2 w-full sm:w-auto">
				{activeTab === "shift" && isShiftActive && (
					<DenteButton
						variant="secondary"
						size="lg"
						data-testid="btn-print-x-report-footer"
						onClick={onPrintXReport}
						className="px-3 sm:px-4 max-[769px]:min-h-[44px] max-[769px]:h-11 rounded-xl font-semibold text-xs shrink-0"
					>
						X-отчёт
					</DenteButton>
				)}

				<DenteButton
					variant="secondary"
					size={isMobile ? "lg" : "md"}
					onClick={onClose}
					className="px-4 max-md:min-h-[52px] max-md:h-[52px] md:min-h-[36px] md:h-9 rounded-xl md:rounded-lg font-semibold md:font-medium text-sm shrink-0"
				>
					Отмена
				</DenteButton>

				{(activeTab === "checkout" || activeTab === "shift") && (
					<DenteButton
						variant="primary"
						size={isMobile ? "lg" : "md"}
						data-testid={
							activeTab === "checkout"
								? submitButtonTestId
								: isShiftActive
									? "btn-close-shift-z-report"
									: "btn-open-shift"
						}
						aria-label={
							activeTab === "checkout"
								? isWarranty
									? warrantyLabel
									: effectiveTotalKopecks === 0n
										? "Принять оплату и напечатать чек"
										: `Принять оплату ${formattedDue} и напечатать чек`
								: shiftButtonLabel
						}
						onClick={activeTab === "checkout" ? onExecutePayment : onToggleShift}
						loading={isSubmitting}
						leftIcon={
							activeTab === "checkout" ? (
								<Receipt className="w-4 h-4 shrink-0" />
							) : (
								<ShieldCheck className="w-4 h-4 shrink-0" />
							)
						}
						style={{ backgroundColor: "var(--primary)", color: "var(--primary-fg)" }}
						className="cashier-primary-cta flex-1 sm:flex-none px-4 sm:px-5 max-md:min-h-[52px] max-md:h-[52px] md:min-h-[36px] md:h-9 rounded-xl md:rounded-lg font-semibold md:font-medium text-sm shadow-md dente-btn-primary"
					>
						{activeTab === "checkout" ? (
							<>
								<span className="whitespace-nowrap font-sans tabular-nums">
									{checkoutButtonLabel}
								</span>
								<span data-testid="btn-submit-checkout-54fz" className="sr-only" aria-hidden="true" />
							</>
						) : (
							<>
								<span data-testid="btn-close-shift-z-report-label" className="truncate">
									{shiftButtonLabel}
								</span>
								<span data-testid="btn-confirm-close-shift-z-report" className="sr-only" aria-hidden="true" />
							</>
						)}
					</DenteButton>
				)}

				{activeTab === "tape" && (
					<DenteButton
						variant="secondary"
						size="lg"
						onClick={onCopyTape}
						leftIcon={<Printer className="w-4 h-4 shrink-0" />}
						className="flex-1 sm:flex-none px-4 sm:px-6 max-[769px]:min-h-[44px] max-[769px]:h-11 rounded-xl font-semibold text-xs sm:text-sm"
					>
						{isMobile ? "Печать ленты" : "Распечатать контрольную ленту"}
					</DenteButton>
				)}
			</div>
		</div>
	);
};

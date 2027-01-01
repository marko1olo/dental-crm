import { type WorldCurrencyCode } from "@dental/shared";
import { Printer, Receipt, ShieldCheck, Zap } from "lucide-react";
import type React from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../i18n/formatDisplayMoney";
import { DenteButton } from "../ui";

export interface LiveInvoiceSummaryFooterProps {
	readonly grossTotalPrice: number;
	readonly totalDiscountKopecks: number;
	readonly netTotalPrice: number;
	readonly discountPercent: number;
	readonly onCreateInvoice: () => void;
	readonly onOpenFiscalModal: () => void;
	readonly onExportToPlan: () => void;
	readonly onPrint: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const LiveInvoiceSummaryFooter: React.FC<
	LiveInvoiceSummaryFooterProps
> = ({
	grossTotalPrice,
	totalDiscountKopecks,
	netTotalPrice,
	discountPercent,
	onCreateInvoice,
	onOpenFiscalModal,
	onExportToPlan,
	onPrint,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	return (
		<div className="p-3.5 border-t border-[var(--line)] bg-[var(--paper-soft)] space-y-3">
			<div className="space-y-1">
				{totalDiscountKopecks > 0 && (
					<div className="flex items-center justify-between text-xs text-[var(--muted)] font-medium">
						<span>Сумма без скидки:</span>
						<span className="dente-money line-through font-sans tabular-nums">
							{formatMajorDisplayMoney(grossTotalPrice, moneyOpts)}
						</span>
					</div>
				)}
				{totalDiscountKopecks > 0 && (
					<div className="flex items-center justify-between text-xs text-[var(--ok-fg)] font-semibold">
						<span>Скидка ({discountPercent}%):</span>
						<span className="dente-money font-sans tabular-nums">
							−{formatMinorDisplayMoney(totalDiscountKopecks, moneyOpts)}
						</span>
					</div>
				)}
				<div className="flex items-center justify-between text-sm font-bold pt-1 border-t border-[var(--line)]">
					<span className="text-[var(--ink)]">Итого к оплате:</span>
					<span className="dente-money text-lg font-black text-[var(--ok-fg)] font-sans tabular-nums">
						{formatMajorDisplayMoney(netTotalPrice, moneyOpts)}
					</span>
				</div>
			</div>

			<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCreateInvoice}
					title="Создать официальный счёт на оплату в кассу"
					leftIcon={<Receipt className="w-4 h-4 shrink-0 text-current" />}
				>
					<span>В кассу</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onOpenFiscalModal}
					title="Принять оплату и выдать кассовый чек"
					leftIcon={<ShieldCheck className="w-4 h-4 shrink-0 text-current" />}
				>
					<span>Кассовый чек</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onExportToPlan}
					title="Перенести услуги сметы в комплексный план лечения пациента"
					leftIcon={<Zap className="w-4 h-4 shrink-0 text-current" />}
				>
					<span>В план</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onPrint}
					title="Распечатать смету или сохранить в PDF"
					leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" />}
				>
					<span>Печать</span>
				</DenteButton>
			</div>
		</div>
	);
};

import React from "react";
import { getCurrencySpec, majorToMinorUnits, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { CashRegisterStudioModal } from "../cashbox/CashRegisterStudioModal";
import { showToast } from "../GlobalToast";
import type { LiveInvoiceItem } from "./odontogramLiveInvoiceCalculations";

export interface LiveInvoiceFiscalBridgeProps {
	readonly isOpen: boolean;
	readonly baseItems: readonly LiveInvoiceItem[];
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly netTotalPrice: number;
	readonly netTotalKopecks?: bigint | number | undefined;
	readonly onClose: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const LiveInvoiceFiscalBridge: React.FC<
	LiveInvoiceFiscalBridgeProps
> = ({
	isOpen,
	baseItems,
	patientId,
	patientName,
	netTotalPrice,
	netTotalKopecks,
	onClose,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	if (!isOpen) return null;

	if (!patientId) {
		showToast("Для проведения оплаты привяжите пациента к приёму", "warning");
		onClose();
		return null;
	}

	const serviceTitle = baseItems.length > 0
		? baseItems.map((b) => b.title).join(", ")
		: undefined;

	const spec = getCurrencySpec(effectiveCurrency);
	const effectiveKopecks =
		netTotalKopecks !== undefined
			? BigInt(netTotalKopecks)
			: Number.isFinite(netTotalPrice)
				? majorToMinorUnits(netTotalPrice.toFixed(spec.minorUnitDigits), effectiveCurrency)
				: 0n;

	return (
		<CashRegisterStudioModal
			isOpen={isOpen}
			mode="checkout"
			initialTab="checkout"
			totalDueKopecks={effectiveKopecks}
			amountKopecks={effectiveKopecks}
			patientId={patientId}
			patientName={patientName?.trim() || undefined}
			serviceTitle={serviceTitle}
			onClose={onClose}
			onSuccess={() => {
				const formattedTotal = formatMinorDisplayMoney(effectiveKopecks, {
					currencyCode: effectiveCurrency,
					locale: effectiveLocale,
					trimWholeFraction: true,
				});
				showToast(`Оплата на сумму ${formattedTotal} проведена`, "success");
				onClose();
			}}
		/>
	);
};

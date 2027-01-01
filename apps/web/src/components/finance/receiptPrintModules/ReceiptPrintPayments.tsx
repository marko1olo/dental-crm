import React from "react";
import {
	type Ffd12VatRate,
	type WorldCurrencyCode,
	rublesToKopecks,
} from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { formatReceiptVatLabel } from "../fiscalEngine/receiptItemMapper.js";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine.js";

export interface ReceiptPrintPaymentsProps {
	readonly receipt: FiscalReceipt54FzResult;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ReceiptPrintPayments: React.FC<ReceiptPrintPaymentsProps> = ({
	receipt,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const compactMoneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const exactMoneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
	};
	const { payments } = receipt;
	const vat20Kopecks =
		receipt.vat20Kopecks !== undefined
			? receipt.vat20Kopecks
			: receipt.vat20Rub !== undefined
				? rublesToKopecks(receipt.vat20Rub)
				: 0;
	const vatEntries: Array<{ readonly rate: Ffd12VatRate; readonly kopecks: number; readonly label: string }> =
		receipt.vatByRateKopecks && Object.keys(receipt.vatByRateKopecks).length > 0
			? Object.entries(receipt.vatByRateKopecks).flatMap(([rate, amount]) => {
					const kop = typeof amount === "number" ? amount : 0;
					return kop > 0
						? [{ rate: rate as Ffd12VatRate, kopecks: kop, label: formatReceiptVatLabel(rate) }]
						: [];
				})
			: vat20Kopecks > 0
				? [{ rate: "vat_20", kopecks: vat20Kopecks, label: formatReceiptVatLabel("vat_20") }]
				: [];
	const retailVatHeaderLabel =
		vatEntries.length > 0
			? `Товары розницы (${vatEntries.map((entry) => entry.label).join(", ")})`
			: "Товары розницы";
	return (
		<div className="py-3 space-y-2 border-b border-dashed border-[var(--border,#cbd5e1)]">
			<div className="flex justify-between items-baseline font-black text-sm sm:text-base text-[var(--ink)] pt-1">
				<span>{receipt.operationType === "income_return" ? "Итого к возврату" : "Итого к оплате"}</span>
				<span className="dente-money font-sans tabular-nums font-black text-[var(--ok-fg)] print:text-emerald-800 text-base sm:text-lg">
					={formatMinorDisplayMoney(receipt.totalKopecks, compactMoneyOpts)}
				</span>
			</div>

			<div className="pt-2 space-y-1.5 text-xs text-[var(--ink)]">
				{payments.cashKopecks > 0 && (
					<>
						<div className="flex justify-between">
							<span className="text-[var(--muted,#64748b)]">Наличными</span>
							<span className="dente-money font-sans tabular-nums font-bold">{formatMinorDisplayMoney(payments.cashKopecks, compactMoneyOpts)}</span>
						</div>
						{payments.receivedCashKopecks > payments.cashKopecks && (
							<>
								<div className="flex justify-between text-[var(--muted,#64748b)]">
									<span>Получено наличными</span>
									<span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(payments.receivedCashKopecks, compactMoneyOpts)}</span>
								</div>
								<div className="flex justify-between text-[var(--ok-fg)] print:text-emerald-800 font-bold">
									<span>Сдача</span>
									<span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(payments.changeKopecks, compactMoneyOpts)}</span>
								</div>
							</>
						)}
					</>
				)}
				{payments.cardKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Безналичными / карта</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--info-fg)]">{formatMinorDisplayMoney(payments.cardKopecks, compactMoneyOpts)}</span>
					</div>
				)}
				{payments.sbpKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">СБП / оплата QR</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--primary-text)]">{formatMinorDisplayMoney(payments.sbpKopecks, compactMoneyOpts)}</span>
					</div>
				)}
				{payments.insuranceKopecks > 0 && (
					<div className="flex justify-between text-[var(--primary-text)] bg-[var(--teal-surface)] px-2 py-1 rounded-lg border border-[var(--teal-border)]">
						<span>ДМС страховая {receipt.guaranteeLetterNumber ? `(ГП №${receipt.guaranteeLetterNumber})` : "(безнал)"}</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--primary-text)]">{formatMinorDisplayMoney(payments.insuranceKopecks, compactMoneyOpts)}</span>
					</div>
				)}
				{payments.insuranceKopecks > 0 && payments.patientCoPayKopecks > 0 && (
					<div className="flex justify-between font-semibold text-[var(--ink)] pt-0.5">
						<span className="text-[var(--muted,#64748b)]">Доплата пациента в кассу</span>
						<span className="dente-money font-sans tabular-nums font-bold">{formatMinorDisplayMoney(payments.patientCoPayKopecks, compactMoneyOpts)}</span>
					</div>
				)}
				{payments.depositKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Предоплата / аванс</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--warn-fg)]">{formatMinorDisplayMoney(payments.depositKopecks, compactMoneyOpts)}</span>
					</div>
				)}
				{payments.familyWalletKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Семейный баланс</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--violet-700)]">{formatMinorDisplayMoney(payments.familyWalletKopecks, compactMoneyOpts)}</span>
					</div>
				)}
				{payments.certificateKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Сертификат</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--warn-fg)]">{formatMinorDisplayMoney(payments.certificateKopecks, compactMoneyOpts)}</span>
					</div>
				)}
				{receipt.hasMixedItems ? (
					<div className="pt-2 border-t border-dotted border-[var(--border,#cbd5e1)] text-[11px] space-y-1">
						<div className="flex justify-between text-[var(--muted,#64748b)]">
							<span>Медуслуги (без НДС)</span>
							<span className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">{formatMinorDisplayMoney(receipt.medicalTotalKopecks || receipt.vatNoneKopecks || 0, compactMoneyOpts)}</span>
						</div>
						<div className="flex justify-between text-[var(--muted,#64748b)]">
							<span>{retailVatHeaderLabel}</span>
							<span className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">{formatMinorDisplayMoney(receipt.retailTotalKopecks || 0, compactMoneyOpts)}</span>
						</div>
						{vatEntries.map((entry) => (
							<div key={entry.rate} className="flex justify-between font-bold text-[var(--ink)]">
								<span>В том числе {entry.label}</span>
								<span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(entry.kopecks, exactMoneyOpts)}</span>
							</div>
						))}
					</div>
				) : (
					vatEntries.length > 0 ? (
						<div className="pt-1 border-t border-dotted border-[var(--border,#cbd5e1)] space-y-1">
							{vatEntries.map((entry) => (
								<div key={entry.rate} className="flex justify-between text-xs font-bold">
									<span>В том числе {entry.label}</span>
									<span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(entry.kopecks, exactMoneyOpts)}</span>
								</div>
							))}
						</div>
					) : null
				)}
			</div>
		</div>
	);
};

/**
 * apps/web/src/components/billing/invoices/InvoiceCardIdentity.tsx
 *
 * Left section of InvoiceCardItem: ID, date, status, patient, doctor, payment method.
 * Strictly <= 120 lines per Mandate 8b.
 */

import React from "react";
import { CheckCircle2, ShieldCheck, Clock } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { FiscalReceiptStatusBadge } from "../../finance/FiscalReceiptStatusBadge.js";
import type { BillingInvoice } from "../invoiceTypes.js";

interface InvoiceCardIdentityProps {
	readonly invoice: BillingInvoice;
	readonly isPaid: boolean;
	readonly isWarranty: boolean;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const InvoiceCardIdentity: React.FC<InvoiceCardIdentityProps> = ({
	invoice: inv,
	isPaid,
	isWarranty,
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
	const zeroLabel = formatMinorDisplayMoney(0n, {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		trimWholeFraction: true,
	});
	const methodLabel =
		inv.paymentMethod === "card_terminal"
			? "Карта"
			: inv.paymentMethod === "cash"
			? "Наличные"
			: inv.paymentMethod === "sbp"
			? "СБП QR"
			: inv.paymentMethod ? "Сплит" : null;

	return (
		<div className="flex items-start gap-3 min-w-0 flex-1">
			<div
				className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 border ${
					isPaid
						? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
						: isWarranty
						? "bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)]"
						: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
				}`}
			>
				{isPaid ? <CheckCircle2 size={20} className="text-current shrink-0" aria-hidden="true" /> : isWarranty ? <ShieldCheck size={20} className="text-current shrink-0" aria-hidden="true" /> : <Clock size={20} className="text-current shrink-0" aria-hidden="true" />}
			</div>

			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2 flex-wrap">
					<span className="font-mono text-xs font-extrabold text-[var(--ink)]">{inv.number}</span>
					<span className="text-xs text-[var(--muted)]">• {inv.date}</span>
					<span
						className={`px-2 py-0.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1 ${
							isPaid
								? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
								: isWarranty
								? "bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)]"
								: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
						}`}
					>
						{isPaid ? "Оплачено" : isWarranty ? `Гарантия 100% (${zeroLabel})` : "К оплате"}
					</span>
				</div>

				<h4 className="text-sm font-bold text-[var(--ink)] mt-0.5 truncate" title={inv.patientName}>
					{inv.patientName}
				</h4>

				<div className="flex items-center gap-2 text-xs text-[var(--muted)] mt-0.5 flex-wrap">
					<span>Врач: <strong className="text-[var(--ink)] font-medium">{inv.doctorName}</strong></span>
					<span>•</span>
					<span>Услуг: {(inv.items || []).length}</span>
					{methodLabel && (
						<>
							<span>•</span>
							<span className="text-[var(--teal-text)] font-medium">{methodLabel}</span>
						</>
					)}
				</div>
				<div className="mt-1">
					<FiscalReceiptStatusBadge
						status={inv.fiscalStatus ?? (isPaid ? "fiscalized" : "pending")}
					/>
				</div>
			</div>
		</div>
	);
};

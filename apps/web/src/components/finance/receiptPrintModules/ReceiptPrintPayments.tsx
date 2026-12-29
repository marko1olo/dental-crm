import React from "react";
import { formatKopecksHumanRu, formatKopecksToRublesDisplay, rublesToKopecks } from "@dental/shared";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine.js";

export interface ReceiptPrintPaymentsProps {
	readonly receipt: FiscalReceipt54FzResult;
}

export const ReceiptPrintPayments: React.FC<ReceiptPrintPaymentsProps> = ({ receipt }) => {
	const { payments } = receipt;
	const vat20Kopecks =
		receipt.vat20Kopecks !== undefined
			? receipt.vat20Kopecks
			: receipt.vat20Rub !== undefined
				? rublesToKopecks(receipt.vat20Rub)
				: 0;
	return (
		<div className="py-3 space-y-2 border-b border-dashed border-[var(--border,#cbd5e1)]">
			<div className="flex justify-between items-baseline font-black text-sm sm:text-base text-[var(--ink,#0f172a)] pt-1">
				<span>{receipt.operationType === "income_return" ? "Итого к возврату" : "Итого к оплате"}</span>
				<span className="dente-money font-sans tabular-nums font-black text-[var(--ok-fg,#059669)] text-base sm:text-lg">
					={formatKopecksHumanRu(receipt.totalKopecks)}
				</span>
			</div>

			<div className="pt-2 space-y-1.5 text-xs text-[var(--ink,#0f172a)]">
				{payments.cashKopecks > 0 && (
					<>
						<div className="flex justify-between">
							<span className="text-[var(--muted,#64748b)]">Наличными</span>
							<span className="dente-money font-sans tabular-nums font-bold">{formatKopecksHumanRu(payments.cashKopecks)}</span>
						</div>
						{payments.receivedCashKopecks > payments.cashKopecks && (
							<>
								<div className="flex justify-between text-[var(--muted,#64748b)]">
									<span>Получено наличными</span>
									<span className="dente-money font-sans tabular-nums">{formatKopecksHumanRu(payments.receivedCashKopecks)}</span>
								</div>
								<div className="flex justify-between text-[var(--ok-fg,#059669)] font-bold">
									<span>Сдача</span>
									<span className="dente-money font-sans tabular-nums">{formatKopecksHumanRu(payments.changeKopecks)}</span>
								</div>
							</>
						)}
					</>
				)}
				{payments.cardKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Безналичными / карта</span>
						<span className="dente-money font-sans tabular-nums font-bold text-blue-700 dark:text-blue-300">{formatKopecksHumanRu(payments.cardKopecks)}</span>
					</div>
				)}
				{payments.sbpKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">СБП / оплата QR</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--teal,#0d9488)]">{formatKopecksHumanRu(payments.sbpKopecks)}</span>
					</div>
				)}
				{payments.insuranceKopecks > 0 && (
					<div className="flex justify-between text-[var(--brand-primary,#0d9488)] bg-[var(--brand-primary-soft,#f0fdfa)] px-2 py-1 rounded-lg border border-[var(--brand-primary,#0d9488)]/20">
						<span>ДМС страховая {receipt.guaranteeLetterNumber ? `(ГП №${receipt.guaranteeLetterNumber})` : "(безнал)"}</span>
						<span className="dente-money font-sans tabular-nums font-bold text-[var(--brand-primary,#0d9488)]">{formatKopecksHumanRu(payments.insuranceKopecks)}</span>
					</div>
				)}
				{payments.insuranceKopecks > 0 && payments.patientCoPayKopecks > 0 && (
					<div className="flex justify-between font-semibold text-[var(--ink,#0f172a)] pt-0.5">
						<span className="text-[var(--muted,#64748b)]">Доплата пациента в кассу</span>
						<span className="dente-money font-sans tabular-nums font-bold">{formatKopecksHumanRu(payments.patientCoPayKopecks)}</span>
					</div>
				)}
				{payments.depositKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Предоплата / аванс</span>
						<span className="dente-money font-sans tabular-nums font-bold text-amber-700 dark:text-amber-300">{formatKopecksHumanRu(payments.depositKopecks)}</span>
					</div>
				)}
				{payments.familyWalletKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Семейный баланс</span>
						<span className="dente-money font-sans tabular-nums font-bold text-purple-700 dark:text-purple-300">{formatKopecksHumanRu(payments.familyWalletKopecks)}</span>
					</div>
				)}
				{payments.certificateKopecks > 0 && (
					<div className="flex justify-between">
						<span className="text-[var(--muted,#64748b)]">Сертификат</span>
						<span className="dente-money font-sans tabular-nums font-bold text-amber-700 dark:text-amber-300">{formatKopecksHumanRu(payments.certificateKopecks)}</span>
					</div>
				)}
				{receipt.hasMixedItems ? (
					<div className="pt-2 border-t border-dotted border-[var(--border,#cbd5e1)] text-[11px] space-y-1">
						<div className="flex justify-between text-[var(--muted,#64748b)]">
							<span>Медуслуги (без НДС)</span>
							<span className="dente-money font-sans tabular-nums font-semibold text-[var(--ink,#0f172a)]">{formatKopecksHumanRu(receipt.medicalTotalKopecks || receipt.vatNoneKopecks || 0)}</span>
						</div>
						<div className="flex justify-between text-[var(--muted,#64748b)]">
							<span>Товары розницы (НДС 20%)</span>
							<span className="dente-money font-sans tabular-nums font-semibold text-[var(--ink,#0f172a)]">{formatKopecksHumanRu(receipt.retailTotalKopecks || 0)}</span>
						</div>
						<div className="flex justify-between font-bold text-[var(--ink,#0f172a)]">
							<span>В том числе НДС 20%</span>
							<span className="dente-money font-sans tabular-nums">{formatKopecksToRublesDisplay(vat20Kopecks)}</span>
						</div>
					</div>
				) : (
					vat20Kopecks > 0 && (
						<div className="flex justify-between text-xs font-bold pt-1 border-t border-dotted border-[var(--border,#cbd5e1)]">
							<span>В том числе НДС 20%</span>
							<span className="dente-money font-sans tabular-nums">{formatKopecksToRublesDisplay(vat20Kopecks)}</span>
						</div>
					)
				)}
			</div>
		</div>
	);
};

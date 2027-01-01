import React, { useMemo } from "react";
import { Banknote, Coins, CreditCard, QrCode } from "lucide-react";
import {
	rublesToKopecks,
	sumKopecks,
	type Payment,
	type PaymentMethod,
} from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { countLabel } from "../../lib/russianPlural";

export interface ShiftChannelsTotals {
	readonly totalKopecks: number;
	readonly cashKopecks: number;
	readonly cardKopecks: number;
	readonly sbpKopecks: number;
	readonly depositKopecks: number;
	readonly paidCount: number;
}

export type ShiftChannelPaymentInput = Pick<Payment, "amountRub" | "method"> & {
	readonly status?: string | undefined;
};

export function computeShiftChannelsTotals(
	payments: readonly ShiftChannelPaymentInput[],
): ShiftChannelsTotals {
	const cashItems: number[] = [];
	const cardItems: number[] = [];
	const sbpItems: number[] = [];
	const depositItems: number[] = [];
	let paidCount = 0;

	for (const payment of payments) {
		const status = String(payment.status ?? "paid").toLowerCase();
		if (status === "refunded" || status === "cancelled" || status === "voided") {
			continue;
		}
		if (!Number.isFinite(payment.amountRub) || payment.amountRub <= 0) {
			continue;
		}
		const kop = rublesToKopecks(payment.amountRub);
		if (kop <= 0) continue;
		paidCount += 1;

		const method = String(payment.method ?? "").toLowerCase();
		if (method === "cash") {
			cashItems.push(kop);
		} else if (method === "sbp" || method === "qr" || method === "sbp_qr") {
			sbpItems.push(kop);
		} else if (method === "deposit" || method === "advance" || method === "family_deposit") {
			depositItems.push(kop);
		} else {
			cardItems.push(kop);
		}
	}

	const cashKopecks = sumKopecks(cashItems);
	const cardKopecks = sumKopecks(cardItems);
	const sbpKopecks = sumKopecks(sbpItems);
	const depositKopecks = sumKopecks(depositItems);
	const totalKopecks = sumKopecks([cashKopecks, cardKopecks, sbpKopecks, depositKopecks]);

	return {
		totalKopecks,
		cashKopecks,
		cardKopecks,
		sbpKopecks,
		depositKopecks,
		paidCount,
	};
}

export interface FinanceShiftChannelsStripProps {
	readonly dayPayments: readonly ShiftChannelPaymentInput[];
	readonly methodLabels?: Partial<Record<PaymentMethod, string>> | undefined;
}

export const FinanceShiftChannelsStrip: React.FC<FinanceShiftChannelsStripProps> = ({
	dayPayments,
	methodLabels,
}) => {
	const clinicLocale = useClinicLocale();
	const fmtMoney = (kopecks: number) =>
		formatMinorDisplayMoney(kopecks, {
			currencyCode: clinicLocale.currencyCode,
			locale: clinicLocale.staffUiLocale,
			trimWholeFraction: true,
		});
	const totals = useMemo(() => computeShiftChannelsTotals(dayPayments), [dayPayments]);

	// 0px шума: если за смену нет реальных оплат, не рисуем пустую «0 ₽» полосу.
	if (totals.paidCount === 0 || totals.totalKopecks <= 0) {
		return null;
	}

	const channels = [
		{ id: "card", label: methodLabels?.card ?? "Карта", kopecks: totals.cardKopecks, icon: CreditCard },
		{ id: "sbp", label: "СБП", kopecks: totals.sbpKopecks, icon: QrCode },
		{ id: "cash", label: methodLabels?.cash ?? "Наличные", kopecks: totals.cashKopecks, icon: Banknote },
		{ id: "deposit", label: "Авансы", kopecks: totals.depositKopecks, icon: Coins },
	];

	return (
		<section
			className="mb-2.5 sm:mb-3.5 rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-3.5 py-3 sm:px-4 sm:py-3.5 shadow-xs"
			aria-label="Выручка смены по каналам оплаты"
			data-testid="finance-shift-channels-strip"
		>
			<div className="flex items-baseline justify-between gap-2 flex-wrap mb-2.5">
				<div className="flex items-center gap-2 min-w-0">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">Выручка смены</span>
					<span className="text-[11px] font-sans tabular-nums text-[var(--ink-muted)]">
						· {countLabel(totals.paidCount, "платёж", "платежа", "платежей")}
					</span>
				</div>
				<strong
					className="dente-money font-sans tabular-nums text-lg sm:text-xl font-extrabold text-[var(--ink)]"
					data-testid="finance-shift-channels-total"
				>
					{fmtMoney(totals.totalKopecks)}
				</strong>
			</div>

			<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
				{channels.map((channel) => {
					const Icon = channel.icon;
					const isZero = channel.kopecks === 0;
					return (
						<div
							key={channel.id}
							className={`rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 flex flex-col gap-0.5 min-w-0 ${
								isZero ? "opacity-55" : ""
							}`}
							data-testid={`finance-shift-channel-${channel.id}`}
						>
							<span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-muted)] truncate">
								<Icon className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text,var(--primary))]" aria-hidden="true" />
								<span className="truncate">{channel.label}</span>
							</span>
							<strong className="dente-money font-sans tabular-nums text-sm font-bold text-[var(--ink)] text-left">
								{fmtMoney(channel.kopecks)}
							</strong>
						</div>
					);
				})}
			</div>
		</section>
	);
};

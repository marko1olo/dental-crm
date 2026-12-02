/**
 * apps/web/src/components/analytics/ExecutiveFinancialSummary.tsx
 *
 * Сводный финансовый пульт руководителя клиники (SSOT).
 * Целочисленные копейки через DenteMoney, периоды на DenteSegmented, кнопки на DenteButton.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	CreditCard,
	DollarSign,
	FileText,
	QrCode,
	Receipt,
	RefreshCw,
	TrendingUp,
	Wallet,
} from "lucide-react";
import { z } from "zod";
import { rublesToKopecks } from "@dental/shared";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteCard, DenteMoney, DenteSegmented } from "../ui";

export interface PaymentBreakdownItem {
	readonly method: "cash" | "card" | "sbp" | "deposit";
	readonly label: string;
	readonly amountRub: number;
	readonly amountKopecks: number;
	readonly percent: number;
	readonly count: number;
}

export interface FinancialSummaryData {
	readonly totalRevenueRub: number;
	readonly totalRevenueKopecks: number;
	readonly cashInflowRub?: number | undefined;
	readonly cashInflowKopecks?: number | undefined;
	readonly depositRealizedRub?: number | undefined;
	readonly depositRealizedKopecks?: number | undefined;
	readonly invoicesCount: number;
	readonly totalInvoicedRub: number;
	readonly totalInvoicedKopecks: number;
	readonly averageCheckRub: number;
	readonly averageCheckKopecks: number;
	readonly paymentBreakdown: {
		readonly cash: PaymentBreakdownItem;
		readonly card: PaymentBreakdownItem;
		readonly sbp: PaymentBreakdownItem;
		readonly deposit: PaymentBreakdownItem;
	};
	readonly isEmpty: boolean;
}

export interface ExecutiveFinancialSummaryProps {
	readonly period?: string | undefined;
	readonly onPeriodChange?: ((period: string) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
}

const paymentBreakdownItemSchema = z.object({
	method: z.enum(["cash", "card", "sbp", "deposit"]),
	label: z.string(),
	amountRub: z.number(),
	amountKopecks: z.number(),
	percent: z.number(),
	count: z.number(),
});

const financialSummarySchema = z.object({
	totalRevenueRub: z.number(),
	totalRevenueKopecks: z.number(),
	cashInflowRub: z.number().optional(),
	cashInflowKopecks: z.number().optional(),
	depositRealizedRub: z.number().optional(),
	depositRealizedKopecks: z.number().optional(),
	invoicesCount: z.number(),
	totalInvoicedRub: z.number(),
	totalInvoicedKopecks: z.number(),
	averageCheckRub: z.number(),
	averageCheckKopecks: z.number(),
	paymentBreakdown: z.object({
		cash: paymentBreakdownItemSchema,
		card: paymentBreakdownItemSchema,
		sbp: paymentBreakdownItemSchema,
		deposit: paymentBreakdownItemSchema,
	}),
	isEmpty: z.boolean(),
});

function resolveKopecks(kopecks?: number, rubFallback?: number): number {
	if (typeof kopecks === "number" && !Number.isNaN(kopecks) && kopecks !== 0) {
		return kopecks;
	}
	if (typeof rubFallback === "number" && !Number.isNaN(rubFallback)) {
		return rublesToKopecks(rubFallback);
	}
	return kopecks ?? 0;
}

const createEmptySummary = (): FinancialSummaryData => ({
	totalRevenueRub: 0,
	totalRevenueKopecks: 0,
	invoicesCount: 0,
	totalInvoicedRub: 0,
	totalInvoicedKopecks: 0,
	averageCheckRub: 0,
	averageCheckKopecks: 0,
	paymentBreakdown: {
		cash: { method: "cash", label: "Наличные (Касса)", amountRub: 0, amountKopecks: 0, percent: 0, count: 0 },
		card: { method: "card", label: "Банковские карты", amountRub: 0, amountKopecks: 0, percent: 0, count: 0 },
		sbp: { method: "sbp", label: "Оплата по QR (СБП)", amountRub: 0, amountKopecks: 0, percent: 0, count: 0 },
		deposit: { method: "deposit", label: "Списание с авансов/депозитов", amountRub: 0, amountKopecks: 0, percent: 0, count: 0 },
	},
	isEmpty: true,
});

const PERIOD_LABELS: Readonly<Record<string, string>> = {
	day: "Сегодня",
	week: "Неделя",
	month: "Месяц",
	quarter: "Квартал",
	year: "Год",
};

const PERIOD_OPTIONS = [
	{ value: "day", label: "Сегодня" },
	{ value: "week", label: "Неделя" },
	{ value: "month", label: "Месяц" },
	{ value: "quarter", label: "Квартал" },
	{ value: "year", label: "Год" },
] as const;

export const ExecutiveFinancialSummary: React.FC<ExecutiveFinancialSummaryProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
}) => {
	const [activePeriod, setActivePeriod] = useState<string>(period);
	const [loading, setLoading] = useState<boolean>(true);
	const [summary, setSummary] = useState<FinancialSummaryData | null>(null);

	const handlePeriodSelect = useCallback(
		(p: string) => {
			setActivePeriod(p);
			if (onPeriodChange) onPeriodChange(p);
		},
		[onPeriodChange],
	);

	const fetchSummary = useCallback(async (p: string) => {
		setLoading(true);
		try {
			const res = await fetch(`/api/v1/manager/reports/financial?period=${encodeURIComponent(p)}`, {
				headers: denteClinicalReadHeaders(),
			});
			if (res.ok) {
				const parsed = await parseJsonEnvelope(
					res,
					financialSummarySchema,
					"Ошибка чтения финансовой сводки",
				);
				setSummary(parsed);
				setLoading(false);
				return;
			} else {
				clientLogger.warn(
					"Failed to fetch executive financial summary",
					{ status: res.status, period: p },
					{ module: "ExecutiveFinancialSummary" },
				);
			}
			if (!isDemoShowcaseMode()) {
				showToast("Не удалось загрузить финансовую сводку", "warning");
			}
		} catch (err: unknown) {
			clientLogger.warn(
				"Failed to fetch summary, fallback to empty state",
				err,
				{ module: "ExecutiveFinancialSummary" },
			);
			if (!isDemoShowcaseMode()) {
				showToast("Не удалось загрузить финансовую сводку", "warning");
			}
		}

		setSummary(createEmptySummary());
		setLoading(false);
	}, []);

	useEffect(() => {
		void fetchSummary(activePeriod);
	}, [activePeriod, fetchSummary]);

	const data = summary;

	return (
		<div className="space-y-6" data-testid="executive-financial-summary">
			<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 p-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
				<DenteSegmented
					options={[...PERIOD_OPTIONS]}
					value={activePeriod}
					onChange={handlePeriodSelect}
					size="sm"
					ariaLabel="Период финансовой сводки"
					className="w-full sm:w-auto"
				/>

				<div className="flex items-center justify-end gap-2 shrink-0">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void fetchSummary(activePeriod)}
						clinicalAutonomy
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />}
						title="Обновить данные"
						aria-label="Обновить данные"
					/>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onPrint ?? (() => window.print())}
						clinicalAutonomy
						leftIcon={<Receipt className="w-3.5 h-3.5" />}
					>
						<span>Распечатать сводку</span>
					</DenteButton>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] mb-1">
						<span>Выручка кассы</span>
						<DollarSign className="w-4 h-4 text-[var(--primary)]" />
					</div>
					<div className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						{loading ? (
							"..."
						) : (
							<DenteMoney
								kopecks={resolveKopecks(data?.totalRevenueKopecks, data?.totalRevenueRub)}
								size="hero"
								align="left"
							/>
						)}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-1">
						Фактически поступило за {PERIOD_LABELS[activePeriod]?.toLowerCase() || "период"}
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] mb-1">
						<span>Оформлено нарядов</span>
						<FileText className="w-4 h-4 text-[var(--primary)]" />
					</div>
					<div className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight font-mono tabular-nums">
						{loading ? "..." : (data?.invoicesCount || 0).toLocaleString("ru-RU")}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-1 flex items-center gap-1 flex-wrap">
						<span>Всего выставлено на сумму</span>
						<DenteMoney
							kopecks={resolveKopecks(data?.totalInvoicedKopecks, data?.totalInvoicedRub)}
							size="xs"
							align="left"
						/>
					</div>
				</DenteCard>

				<DenteCard padding="md">
					<div className="flex items-center justify-between text-xs font-medium text-[var(--ink-muted)] mb-1">
						<span>Средний чек</span>
						<TrendingUp className="w-4 h-4 text-[var(--primary)]" />
					</div>
					<div className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						{loading ? (
							"..."
						) : (
							<DenteMoney
								kopecks={resolveKopecks(data?.averageCheckKopecks, data?.averageCheckRub)}
								size="hero"
								align="left"
							/>
						)}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-1">
						Выручка на один завершённый наряд
					</div>
				</DenteCard>
			</div>

			<DenteCard padding="md">
				<div className="flex items-center justify-between mb-4">
					<h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
						<Wallet className="w-4 h-4 text-[var(--primary)]" />
						<span>Разбивка оплат по способам расчёта</span>
					</h3>
					<div className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1">
						<span>Итого:</span>
						<DenteMoney
							kopecks={resolveKopecks(data?.totalRevenueKopecks, data?.totalRevenueRub)}
							size="xs"
						/>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
					<div className="p-3.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)] space-y-2">
						<div className="flex items-center justify-between">
							<span className="text-xs font-medium text-[var(--ink)] flex items-center gap-1.5">
								<Receipt className="w-3.5 h-3.5 text-[var(--primary)]" />
								<span>Наличные (Касса)</span>
							</span>
							<span className="text-xs font-bold font-mono tabular-nums text-[var(--ink)]">
								{data?.paymentBreakdown.cash.percent || 0}%
							</span>
						</div>
						<div>
							<DenteMoney
								kopecks={resolveKopecks(
									data?.paymentBreakdown.cash.amountKopecks,
									data?.paymentBreakdown.cash.amountRub,
								)}
								size="md"
								align="left"
							/>
						</div>
						<div className="w-full bg-[var(--line)] h-1.5 rounded-full overflow-hidden">
							<div
								className="bg-[var(--primary)] h-full transition-all duration-300"
								style={{ width: `${Math.min(100, data?.paymentBreakdown.cash.percent || 0)}%` }}
							/>
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							Чеков: {data?.paymentBreakdown.cash.count || 0}
						</div>
					</div>

					<div className="p-3.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)] space-y-2">
						<div className="flex items-center justify-between">
							<span className="text-xs font-medium text-[var(--ink)] flex items-center gap-1.5">
								<CreditCard className="w-3.5 h-3.5 text-[var(--primary)]" />
								<span>Банковские карты</span>
							</span>
							<span className="text-xs font-bold font-mono tabular-nums text-[var(--ink)]">
								{data?.paymentBreakdown.card.percent || 0}%
							</span>
						</div>
						<div>
							<DenteMoney
								kopecks={resolveKopecks(
									data?.paymentBreakdown.card.amountKopecks,
									data?.paymentBreakdown.card.amountRub,
								)}
								size="md"
								align="left"
							/>
						</div>
						<div className="w-full bg-[var(--line)] h-1.5 rounded-full overflow-hidden">
							<div
								className="bg-[var(--primary)] h-full transition-all duration-300"
								style={{ width: `${Math.min(100, data?.paymentBreakdown.card.percent || 0)}%` }}
							/>
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							Операций: {data?.paymentBreakdown.card.count || 0}
						</div>
					</div>

					<div className="p-3.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)] space-y-2">
						<div className="flex items-center justify-between">
							<span className="text-xs font-medium text-[var(--ink)] flex items-center gap-1.5">
								<QrCode className="w-3.5 h-3.5 text-[var(--primary)]" />
								<span>Оплата по QR (СБП)</span>
							</span>
							<span className="text-xs font-bold font-mono tabular-nums text-[var(--ink)]">
								{data?.paymentBreakdown.sbp.percent || 0}%
							</span>
						</div>
						<div>
							<DenteMoney
								kopecks={resolveKopecks(
									data?.paymentBreakdown.sbp.amountKopecks,
									data?.paymentBreakdown.sbp.amountRub,
								)}
								size="md"
								align="left"
							/>
						</div>
						<div className="w-full bg-[var(--line)] h-1.5 rounded-full overflow-hidden">
							<div
								className="bg-[var(--primary)] h-full transition-all duration-300"
								style={{ width: `${Math.min(100, data?.paymentBreakdown.sbp.percent || 0)}%` }}
							/>
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							Транзакций: {data?.paymentBreakdown.sbp.count || 0}
						</div>
					</div>

					<div className="p-3.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)] space-y-2">
						<div className="flex items-center justify-between">
							<span className="text-xs font-medium text-[var(--ink)] flex items-center gap-1.5">
								<Wallet className="w-3.5 h-3.5 text-[var(--primary)]" />
								<span>Авансы и депозиты</span>
							</span>
							<span className="text-xs font-bold font-mono tabular-nums text-[var(--ink)]">
								{data?.paymentBreakdown.deposit.percent || 0}%
							</span>
						</div>
						<div>
							<DenteMoney
								kopecks={resolveKopecks(
									data?.paymentBreakdown.deposit.amountKopecks,
									data?.paymentBreakdown.deposit.amountRub,
								)}
								size="md"
								align="left"
							/>
						</div>
						<div className="w-full bg-[var(--line)] h-1.5 rounded-full overflow-hidden">
							<div
								className="bg-[var(--primary)] h-full transition-all duration-300"
								style={{ width: `${Math.min(100, data?.paymentBreakdown.deposit.percent || 0)}%` }}
							/>
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							Списаний: {data?.paymentBreakdown.deposit.count || 0}
						</div>
					</div>
				</div>
			</DenteCard>
		</div>
	);
};

/**
 * @file DemoCaseFinancialSummary.tsx
 * @description Смета клинического кейса: расчет по прейскуранту услуг, материалы, экономия пациента.
 * Layer 4: Презентационный компонент финансовых расчетов (МАНДАТ 8y, МАНДАТ 8n).
 */

import React, { useState } from "react";
import {
	CreditCard,
	QrCode,
	ShieldCheck,
	TrendingDown,
} from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import type { DemoFinancialItem } from "./types.js";
import { showToast } from "../../GlobalToast.js";
import { DenteButton, DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";

export interface DemoCaseFinancialSummaryProps {
	readonly items: DemoFinancialItem[];
	readonly totalGrossRub: number;
	readonly totalDiscountRub: number;
	readonly totalNetRub: number;
	readonly patientSavingsRub: number;
	readonly estimateNumber?: string;
	readonly estimateDateIso?: string;
}

const DEMO_ESTIMATE_COLUMNS: readonly DenteVirtualColumn<DemoFinancialItem>[] = [
	{
		key: "code",
		header: "Код услуги",
		widthClass: "w-28",
		render: (item) => <span className="font-mono text-xs text-[var(--primary-text,var(--accent-text))]">{item.code}</span>,
	},
	{
		key: "name",
		header: "Наименование услуги",
		widthClass: "min-w-[180px]",
		render: (item) => <span className="font-medium text-[var(--ink)]">{item.name}</span>,
	},
	{
		key: "tooth",
		header: "Зуб",
		align: "center",
		widthClass: "w-16",
		render: (item) => <span className="font-mono text-[var(--muted)]">{item.toothNumber ? String(item.toothNumber) : "—"}</span>,
	},
	{
		key: "qty",
		header: "Кол-во",
		align: "center",
		widthClass: "w-16",
		render: (item) => <span className="font-mono">{item.quantity}</span>,
	},
	{
		key: "unitPrice",
		header: "Цена",
		align: "right",
		render: (item) => <DenteMoney kopecks={rublesToKopecks(item.unitPriceRub)} size="xs" />,
	},
	{
		key: "discount",
		header: "Скидка",
		align: "right",
		render: (item) => (
			<DenteMoney
				kopecks={item.discountRub > 0 ? -rublesToKopecks(item.discountRub) : 0}
				showSign={item.discountRub > 0}
				size="xs"
				emphasize={item.discountRub > 0 ? "positive" : "muted"}
			/>
		),
	},
	{
		key: "total",
		header: "Сумма",
		align: "right",
		render: (item) => <DenteMoney kopecks={rublesToKopecks(item.totalRub)} size="xs" />,
	},
];

export const DemoCaseFinancialSummary: React.FC<DemoCaseFinancialSummaryProps> = ({
	items,
	totalGrossRub,
	totalDiscountRub,
	totalNetRub,
	patientSavingsRub,
	estimateNumber = "СМ-2026/041",
	estimateDateIso = new Date().toISOString(),
}) => {
	const [paidViaSbp, setPaidViaSbp] = useState(false);

	const handlePaySbp = () => {
		setPaidViaSbp(true);
		showToast("Симуляция: оплата через СБП 0% комиссии подтверждена", "success");
	};

	const handleInstallment = () => {
		const monthly = Math.round(totalNetRub / 12);
		showToast(`Оформлена рассрочка 0-0-12: по ${monthly.toLocaleString("ru-RU")} ₽ в месяц`, "success");
	};

	return (
		<div
			data-testid="demo-financial-summary"
			className="p-4 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-3.5"
		>
			<div className="flex justify-between items-center flex-wrap gap-2">
				<div>
					<div className="font-semibold text-sm text-[var(--ink)]">
						Смета плана лечения {estimateNumber} от {estimateDateIso.slice(0, 10)}
					</div>
					<div className="text-xs text-[var(--muted)] mt-0.5">
						Расчёт по клиническому прейскуранту услуг
					</div>
				</div>

				<div className="flex items-center gap-1.5 text-xs text-[var(--ok-fg)] font-semibold">
					<ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
					<span>Согласовано пациентом</span>
				</div>
			</div>

			<div data-testid="demo-estimate-table">
				<DenteVirtualTable
					rows={items}
					columns={DEMO_ESTIMATE_COLUMNS}
					getRowKey={(item) => item.code}
					rowHeightPx={44}
					containerHeightPx={320}
					ariaLabel="Смета клинического кейса"
					renderMobileCard={(item) => (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1 text-xs">
							<div className="flex items-start justify-between gap-2">
								<span className="font-semibold text-[var(--ink)]">{item.name}</span>
								<DenteMoney kopecks={rublesToKopecks(item.totalRub)} size="sm" />
							</div>
							<div className="flex items-center justify-between text-[var(--muted)]">
								<span className="font-mono">{item.code}{item.toothNumber ? ` · Зуб ${item.toothNumber}` : ""}</span>
								<span>{item.quantity} шт.</span>
							</div>
						</div>
					)}
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
				<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
					<div className="text-xs text-[var(--muted)]">Сумма по прейскуранту</div>
					<div className="mt-1">
						<DenteMoney kopecks={rublesToKopecks(totalGrossRub)} size="md" align="left" />
					</div>
				</div>

				<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
					<div className="text-xs text-[var(--ok-fg)] flex items-center gap-1">
						<TrendingDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						<span>Экономия пациента</span>
					</div>
					<div className="mt-1">
						<DenteMoney kopecks={rublesToKopecks(patientSavingsRub || totalDiscountRub)} size="md" align="left" emphasize="positive" />
					</div>
				</div>

				<div className="p-3 rounded-lg bg-[var(--teal-surface)] border border-[var(--primary)]">
					<div className="text-xs text-[var(--primary-text,var(--accent-text))] font-semibold">Итого к оплате</div>
					<div className="mt-1">
						<DenteMoney kopecks={rublesToKopecks(totalNetRub)} size="md" align="left" />
					</div>
				</div>
			</div>

			<div className="flex justify-between items-center pt-1 flex-wrap gap-2">
				<div className="flex gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant="primary"
						onClick={handlePaySbp}
						leftIcon={<QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>{paidViaSbp ? "Оплачено по СБП" : "Симулировать оплату через СБП"}</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						onClick={handleInstallment}
						leftIcon={<CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Рассрочка 0-0-12</span>
					</DenteButton>
				</div>

				<div className="text-xs text-[var(--muted)]">
					Кассовый чек и проведение оплаты
				</div>
			</div>
		</div>
	);
};

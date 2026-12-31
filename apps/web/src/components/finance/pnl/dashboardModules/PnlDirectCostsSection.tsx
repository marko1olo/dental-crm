import type React from "react";
import { TrendingDown } from "lucide-react";
import { rublesToKopecks, type ManagerialPnlReport } from "@dental/shared";
import { DenteBadge, DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui";
import { formatPnlPercentOrDash } from "./pnlRevenueModel";

export interface PnlDirectCostsSectionProps {
	readonly report: ManagerialPnlReport;
}

type ExpenseRow = ManagerialPnlReport["statutoryExpenses"][number];

const EXPENSE_COLUMNS: readonly DenteVirtualColumn<ExpenseRow>[] = [
	{
		key: "reasonId",
		header: "№",
		widthClass: "w-16",
		render: (exp) => <span className="font-mono font-bold text-[var(--muted)]">{exp.reasonId}</span>,
	},
	{
		key: "title",
		header: "Статья расхода",
		widthClass: "min-w-[200px]",
		render: (exp) => (
			<div className="flex items-center gap-2">
				<span className="font-semibold text-[var(--ink)]">{exp.titleRu}</span>
				{exp.isLocked && <DenteBadge tone="neutral">Системная</DenteBadge>}
			</div>
		),
	},
	{
		key: "nature",
		header: "Категория затрат",
		render: (exp) => (
			<DenteBadge
				tone={exp.costNature === "direct_cogs" ? "warning" : exp.costNature === "taxes" ? "danger" : "info"}
			>
				{exp.costNature === "direct_cogs"
					? "Прямая себестоимость"
					: exp.costNature === "taxes"
						? "Налоги и сборы"
						: "Операционные расходы"}
			</DenteBadge>
		),
	},
	{
		key: "amountRub",
		header: "Сумма расхода",
		align: "right",
		render: (exp) => <DenteMoney kopecks={rublesToKopecks(exp.amountRub)} size="xs" />,
	},
	{
		key: "share",
		header: "Доля",
		align: "right",
		render: (exp) => <span className="font-mono tabular-nums">{formatPnlPercentOrDash(exp.shareOfExpensesPct)}</span>,
	},
];

export const PnlDirectCostsSection: React.FC<PnlDirectCostsSectionProps> = ({ report }) => {
	return (
		<div className="pnl-section-block space-y-2">
			<h3 className="pnl-section-title">
				<TrendingDown className="w-4 h-4 text-[var(--bad-fg)] shrink-0" aria-hidden="true" />
				<span>3. Расходы клиники по статьям ({report.statutoryExpenses.length})</span>
			</h3>
			<DenteVirtualTable
				rows={report.statutoryExpenses}
				columns={EXPENSE_COLUMNS}
				getRowKey={(exp) => String(exp.reasonId)}
				rowHeightPx={46}
				containerHeightPx={360}
				ariaLabel="Расходы клиники по статьям"
				renderMobileCard={(exp) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1.5 text-xs">
						<div className="flex items-center justify-between gap-2">
							<span className="font-semibold text-[var(--ink)]">{exp.titleRu}</span>
							<DenteMoney kopecks={rublesToKopecks(exp.amountRub)} size="sm" />
						</div>
						<div className="flex items-center justify-between gap-2 text-[var(--muted)]">
							<span>Доля: {formatPnlPercentOrDash(exp.shareOfExpensesPct)}</span>
							{exp.isLocked && <DenteBadge tone="neutral">Системная</DenteBadge>}
						</div>
					</div>
				)}
			/>
			<div className="flex items-center justify-between px-4 py-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs font-bold">
				<span className="text-[var(--ink)]">Итого расходов клиники</span>
				<div className="flex items-center gap-4">
					<DenteMoney kopecks={rublesToKopecks(report.totalExpensesRub)} size="sm" />
					<span className="font-mono text-[var(--muted)]">{report.totalExpensesRub > 0 ? "100%" : "—"}</span>
				</div>
			</div>
		</div>
	);
};

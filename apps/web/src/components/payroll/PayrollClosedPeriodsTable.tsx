import React, { useMemo } from "react";
import { History, Printer, RotateCcw } from "lucide-react";
import type { ClosedPayrollPeriodItem } from "./payrollCatalogData";
import {
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";

export interface PayrollClosedPeriodsTableProps {
	readonly periods: readonly ClosedPayrollPeriodItem[];
	readonly onPrintPayslip: () => void;
	readonly onReopenPeriod?: ((period: ClosedPayrollPeriodItem) => void) | undefined;
	readonly reopeningPeriodId?: string | null | undefined;
}

export const PayrollClosedPeriodsTable: React.FC<PayrollClosedPeriodsTableProps> = ({
	periods,
	onPrintPayslip,
	onReopenPeriod,
	reopeningPeriodId = null,
}) => {
	const columns = useMemo<readonly DenteVirtualColumn<ClosedPayrollPeriodItem>[]>(
		() => [
			{
				key: "period",
				header: "Период",
				render: (p) => <span className="font-semibold text-[var(--ink)]">{p.periodLabelRu}</span>,
			},
			{
				key: "dateClosed",
				header: "Дата закрытия",
				render: (p) => <span className="text-[var(--ink-muted)]">{p.dateClosedIso}</span>,
			},
			{
				key: "doctor",
				header: "Врач",
				render: (p) => <span className="font-medium text-[var(--ink)]">{p.doctorName}</span>,
			},
			{
				key: "receipt",
				header: "Кассовый чек",
				render: (p) => (
					<span className="font-mono text-xs text-[var(--primary-text)]">
						{p.rkoReceiptNumber.replace(/^РКО-/, "Чек №")}
					</span>
				),
			},
			{
				key: "gross",
				header: "Выручка",
				align: "right",
				render: (p) => <DenteMoney kopecks={p.grossKopecks} size="xs" />,
			},
			{
				key: "lab",
				header: "ЗТЛ",
				align: "right",
				render: (p) => (
					<span className="inline-flex items-center gap-0.5 text-[var(--danger)]">
						<span>−</span>
						<DenteMoney kopecks={p.labCostKopecks} size="xs" emphasize="debt" />
					</span>
				),
			},
			{
				key: "netBase",
				header: "Чистая база",
				align: "right",
				render: (p) => <DenteMoney kopecks={p.netBaseKopecks} size="xs" className="font-medium" />,
			},
			{
				key: "payout",
				header: "Выплачено",
				align: "right",
				render: (p) => (
					<DenteMoney
						kopecks={p.payoutKopecks}
						size="xs"
						emphasize="positive"
						className="font-bold text-[var(--primary-text)]"
					/>
				),
			},
			{
				key: "print",
				header: "Действия",
				align: "center",
				render: (p) => (
					<div className="inline-flex items-center justify-center gap-1.5">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onPrintPayslip}
							clinicalAutonomy
							leftIcon={<Printer className="w-3.5 h-3.5" />}
						>
							Листок
						</DenteButton>
						{onReopenPeriod ? (
							<DenteButton
								variant="ghost"
								size="sm"
								loading={reopeningPeriodId === p.id}
								onClick={() => onReopenPeriod(p)}
								clinicalAutonomy
								data-testid={`payroll-reopen-period-${p.id}`}
								leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
							>
								Открыть
							</DenteButton>
						) : null}
					</div>
				),
			},
		],
		[onPrintPayslip, onReopenPeriod, reopeningPeriodId],
	);

	return (
		<DenteVirtualTable
			rows={periods}
			columns={columns}
			getRowKey={(p) => p.id}
			rowHeightPx={52}
			containerHeightPx={380}
			ariaLabel="Закрытые расчётные периоды"
			emptyState={
				<DenteEmptyState
					icon={<History className="w-8 h-8" />}
					title="Нет закрытых расчётных периодов"
					description="Закрытые ведомости и расчётные чеки отобразятся после фиксации периода."
				/>
			}
			renderMobileCard={(p) => (
				<div className="space-y-2">
					<div className="flex items-start justify-between gap-2">
						<div className="min-w-0">
							<div className="font-bold text-xs text-[var(--ink)] truncate">{p.doctorName}</div>
							<div className="text-[11px] text-[var(--ink-muted)]">
								{p.periodLabelRu} • {p.dateClosedIso}
							</div>
						</div>
						<DenteMoney
							kopecks={p.payoutKopecks}
							size="sm"
							emphasize="positive"
							className="font-bold text-[var(--primary-text)]"
						/>
					</div>
					<div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)] pt-1.5 border-t border-[var(--line)]">
						<span className="font-mono text-[var(--primary-text)]">
							{p.rkoReceiptNumber.replace(/^РКО-/, "Чек №")}
						</span>
						<div className="inline-flex items-center gap-1.5">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onPrintPayslip}
								clinicalAutonomy
								leftIcon={<Printer className="w-3.5 h-3.5" />}
							>
								Листок
							</DenteButton>
							{onReopenPeriod ? (
								<DenteButton
									variant="ghost"
									size="sm"
									loading={reopeningPeriodId === p.id}
									onClick={() => onReopenPeriod(p)}
									clinicalAutonomy
									leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
								>
									Открыть
								</DenteButton>
							) : null}
						</div>
					</div>
				</div>
			)}
		/>
	);
};

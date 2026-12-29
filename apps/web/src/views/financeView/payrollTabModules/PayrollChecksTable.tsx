import React, { useMemo } from "react";
import { Receipt } from "lucide-react";
import { formatShortEntityCode } from "@dental/shared";
import { calculateDoctorCommissionKopecks, type DoctorCompletedServiceItem } from "@dental/shared/payroll";
import {
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../components/ui";

export interface PayrollChecksTableProps {
	readonly services: readonly DoctorCompletedServiceItem[];
	readonly commissionPercent: number;
}

interface ComputedCheckRow {
	readonly item: DoctorCompletedServiceItem;
	readonly paidKop: number;
	readonly labKop: number;
	readonly matKop: number;
	readonly netBaseKop: number;
	readonly rate: number;
	readonly earnedKop: number;
}

export function PayrollChecksTable({
	services,
	commissionPercent,
}: PayrollChecksTableProps): React.JSX.Element {
	const paidRows = useMemo<readonly ComputedCheckRow[]>(() => {
		return services
			.filter(
				(item) =>
					!(item.isPaid === false || item.isDebt === true || item.invoiceStatus === "unpaid"),
			)
			.map((item) => {
				const paidKop =
					item.actuallyPaidGrossKop ??
					(item.paidAmountKop !== undefined
						? Math.min(item.grossRevenueKop, item.paidAmountKop)
						: item.grossRevenueKop);
				const labKop = item.labCostKop || 0;
				const matKop = item.materialCostKop || 0;
				const netBaseKop = Math.max(0, paidKop - labKop - matKop);
				const rate = item.customCommissionPercent ?? commissionPercent;
				const earnedKop = calculateDoctorCommissionKopecks(netBaseKop, rate);
				return { item, paidKop, labKop, matKop, netBaseKop, rate, earnedKop };
			});
	}, [services, commissionPercent]);

	const columns = useMemo<readonly DenteVirtualColumn<ComputedCheckRow>[]>(
		() => [
			{
				key: "date",
				header: "Дата",
				render: ({ item }) => (
					<span className="font-mono text-[var(--ink-muted)] whitespace-nowrap">{item.dateIso}</span>
				),
			},
			{
				key: "patient",
				header: "Пациент (карта)",
				render: ({ item }) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{item.patientName}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">{item.medicalCardNumber}</div>
					</div>
				),
			},
			{
				key: "service",
				header: "Услуга",
				render: ({ item }) => (
					<div>
						<div className="text-[var(--ink)] font-medium">
							{item.toothCode ? `Зуб ${item.toothCode}: ` : ""}
							{item.serviceNameRu}
						</div>
						{item.order804nCode && (
							<span className="text-[11px] font-mono text-[var(--ink-muted)]">{item.order804nCode}</span>
						)}
					</div>
				),
			},
			{
				key: "receipt",
				header: "Чек №",
				align: "center",
				render: ({ item }) => (
					<span className="font-mono text-[var(--ink-muted)]">
						{item.receiptNumber || formatShortEntityCode(item.id, 6)}
					</span>
				),
			},
			{
				key: "paid",
				header: "Оплачено",
				align: "right",
				render: ({ paidKop }) => <DenteMoney kopecks={paidKop} size="xs" className="font-semibold" />,
			},
			{
				key: "lab",
				header: "ЗТЛ",
				align: "right",
				render: ({ labKop }) =>
					labKop > 0 ? (
						<span className="inline-flex items-center gap-0.5 text-[var(--warn-fg)]">
							<span>−</span>
							<DenteMoney kopecks={labKop} size="xs" />
						</span>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "materials",
				header: "Материалы",
				align: "right",
				render: ({ matKop }) =>
					matKop > 0 ? (
						<span className="inline-flex items-center gap-0.5 text-[var(--ink-muted)]">
							<span>−</span>
							<DenteMoney kopecks={matKop} size="xs" emphasize="muted" />
						</span>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "netBase",
				header: "Чистая база",
				align: "right",
				render: ({ netBaseKop }) => (
					<DenteMoney kopecks={netBaseKop} size="xs" className="font-bold text-[var(--primary)]" />
				),
			},
			{
				key: "earned",
				header: "Начислено",
				align: "right",
				render: ({ earnedKop }) => (
					<DenteMoney kopecks={earnedKop} size="xs" emphasize="positive" className="font-bold" />
				),
			},
		],
		[],
	);

	return (
		<div data-testid="payroll-checks-table">
			<DenteVirtualTable
				rows={paidRows}
				columns={columns}
				getRowKey={({ item }) => item.id}
				rowHeightPx={54}
				containerHeightPx={440}
				ariaLabel="Реестр закрытых чеков врача"
				emptyState={
					<DenteEmptyState
						icon={<Receipt className="w-8 h-8" />}
						title="За выбранный период оплаченных услуг не зафиксировано"
						description="Оплаченные в кассе приёмы и наряды появятся в ведомости автоматически."
					/>
				}
				renderMobileCard={({ item, paidKop, labKop, matKop, rate, earnedKop }) => (
					<div className="space-y-2">
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0">
								<div className="font-bold text-sm text-[var(--ink)] truncate">{item.patientName}</div>
								<div className="text-xs text-[var(--ink)] font-medium mt-0.5 truncate">
									{item.toothCode ? `Зуб ${item.toothCode}: ` : ""}
									{item.serviceNameRu}
								</div>
							</div>
							<div className="text-right shrink-0">
								<span className="inline-flex items-center gap-0.5 text-sm font-black text-[var(--ok-fg)]">
									<span>+</span>
									<DenteMoney kopecks={earnedKop} size="sm" emphasize="positive" />
								</span>
								<div className="text-[11px] text-[var(--ink-muted)] font-mono">{rate}%</div>
							</div>
						</div>

						<div className="flex flex-wrap items-center justify-between gap-1 pt-2 border-t border-[var(--line)] text-xs">
							<div className="flex items-center gap-1.5 text-[var(--ink-muted)]">
								<span className="font-mono">{item.dateIso}</span>
								<span>· Чек №{item.receiptNumber || formatShortEntityCode(item.id, 6)}</span>
							</div>
							<div className="flex items-center gap-2 text-xs">
								<span className="inline-flex items-center gap-1 text-[var(--ink)] font-semibold">
									Оплачено: <DenteMoney kopecks={paidKop} size="xs" />
								</span>
								{labKop + matKop > 0 && (
									<span className="inline-flex items-center gap-0.5 text-[var(--warn-fg)] text-[11px]">
										Затраты: −<DenteMoney kopecks={labKop + matKop} size="xs" />
									</span>
								)}
							</div>
						</div>
					</div>
				)}
			/>
		</div>
	);
}

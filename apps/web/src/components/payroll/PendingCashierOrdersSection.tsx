/**
 * PendingCashierOrdersSection.tsx — Секция выполненных приёмов, ожидающих оплаты в кассе.
 */

import React, { useMemo } from "react";
import type { PayrollServiceOrder } from "./payrollCatalogData";
import {
	DenteBadge,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";

export interface PendingCashierOrdersSectionProps {
	readonly pendingOrders: readonly PayrollServiceOrder[];
	readonly rub: (kopecks: number) => string;
}

export const PendingCashierOrdersSection: React.FC<PendingCashierOrdersSectionProps> = ({
	pendingOrders,
}) => {
	const totalGrossKop = pendingOrders.reduce((acc, o) => acc + o.grossKopecks, 0);

	const columns = useMemo<readonly DenteVirtualColumn<PayrollServiceOrder>[]>(
		() => [
			{
				key: "order",
				header: "Наряд / Дата",
				render: (ord) => (
					<div className="font-mono text-xs text-[var(--ink-muted)]">
						<div>{ord.orderNumber}</div>
						<div className="text-[11px]">{ord.dateIso}</div>
					</div>
				),
			},
			{
				key: "patient",
				header: "Пациент",
				render: (ord) => (
					<div className="font-medium">
						<div>{ord.patientName}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">Карта: {ord.medicalCardNumber}</div>
					</div>
				),
			},
			{
				key: "service",
				header: "Услуга",
				render: (ord) => (
					<div>
						<div className="truncate max-w-[200px]">{ord.serviceNameRu}</div>
						<DenteBadge tone="neutral">{ord.categoryLabelRu}</DenteBadge>
					</div>
				),
			},
			{
				key: "gross",
				header: "Сумма наряда",
				align: "right",
				render: (ord) => <DenteMoney kopecks={ord.grossKopecks} size="xs" className="font-medium" />,
			},
			{
				key: "lab",
				header: "ЗТЛ",
				align: "right",
				render: (ord) =>
					ord.labCostKopecks > 0 ? (
						<DenteMoney kopecks={ord.labCostKopecks} size="xs" emphasize="muted" />
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "materials",
				header: "Материалы",
				align: "right",
				render: (ord) =>
					ord.materialCostKopecks > 0 ? (
						<DenteMoney kopecks={ord.materialCostKopecks} size="xs" emphasize="muted" />
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "status",
				header: "Статус кассы",
				align: "center",
				render: () => <DenteBadge tone="warning">Ожидает оплаты в кассе</DenteBadge>,
			},
		],
		[],
	);

	if (pendingOrders.length === 0) return null;

	return (
		<div
			className="flex flex-col gap-2.5 pt-3 border-t border-[var(--line)]"
			data-testid="payroll-pending-cashier-orders"
		>
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<span className="w-2 h-2 rounded-full bg-[var(--warning)] shrink-0" />
					<span>Выполненные приёмы, ожидающие оплаты в кассе ({pendingOrders.length})</span>
				</div>
				<span className="text-[11px] text-[var(--ink-muted)] inline-flex items-center gap-1">
					Ожидает кассы: <DenteMoney kopecks={totalGrossKop} size="xs" />
				</span>
			</div>
			<div className="text-[11px] text-[var(--ink-muted)] leading-tight">
				Приёмы проведены врачом, наряды сформированы. Комиссия начисляется автоматически при оплате чека в кассе.
			</div>

			<DenteVirtualTable
				rows={pendingOrders}
				columns={columns}
				getRowKey={(ord) => ord.id}
				rowHeightPx={52}
				containerHeightPx={300}
				ariaLabel="Наряды, ожидающие оплаты в кассе"
				renderMobileCard={(ord) => (
					<div className="space-y-1.5">
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0">
								<div className="font-bold text-xs text-[var(--ink)] truncate">{ord.patientName}</div>
								<div className="text-[11px] text-[var(--ink-muted)] truncate">{ord.serviceNameRu}</div>
							</div>
							<DenteMoney kopecks={ord.grossKopecks} size="xs" className="font-bold text-[var(--warning)]" />
						</div>
						<div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] pt-1 border-t border-[var(--line)]">
							<span>
								{ord.dateIso} • {ord.categoryLabelRu}
							</span>
							<DenteBadge tone="warning">Ожидает кассы</DenteBadge>
						</div>
					</div>
				)}
			/>
		</div>
	);
};

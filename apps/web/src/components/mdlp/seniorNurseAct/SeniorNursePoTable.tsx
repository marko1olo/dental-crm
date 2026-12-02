import React, { useMemo } from "react";
import { ShoppingCart } from "lucide-react";
import {
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import type { SupplierPurchaseOrderView } from "../../inventory/inventoryMath.js";

type PurchaseOrderLineItem = SupplierPurchaseOrderView["items"][number];

export interface SeniorNursePoTableProps {
	readonly po: SupplierPurchaseOrderView;
}

export const SeniorNursePoTable: React.FC<SeniorNursePoTableProps> = ({ po }) => {
	const columns = useMemo<readonly DenteVirtualColumn<PurchaseOrderLineItem>[]>(
		() => [
			{
				key: "material",
				header: "Материал",
				render: (item) => <span className="font-semibold text-[var(--ink)]">{item.materialName}</span>,
			},
			{
				key: "unit",
				header: "Ед.",
				align: "center",
				render: (item) => <span>{item.unit}</span>,
			},
			{
				key: "stock",
				header: "Остаток",
				align: "right",
				render: (item) => <span className="tabular-nums">{item.currentStock}</span>,
			},
			{
				key: "orderQty",
				header: "К заказу",
				align: "right",
				render: (item) => (
					<span className="font-bold text-[var(--primary)] tabular-nums">
						{item.suggestedOrderQuantity}
					</span>
				),
			},
			{
				key: "total",
				header: "Сумма",
				align: "right",
				render: (item) => (
					<span className="font-semibold font-mono tabular-nums">
						{item.totalCostFormatted}
					</span>
				),
			},
		],
		[],
	);

	return (
		<>
			<DenteVirtualTable
				rows={po.items}
				columns={columns}
				getRowKey={(item) => item.sku}
				rowHeightPx={44}
				containerHeightPx={340}
				ariaLabel="Заказ поставщику на пополнение неснижаемого остатка"
				emptyState={
					<DenteEmptyState
						icon={<ShoppingCart className="w-8 h-8" />}
						title="Позиций к заказу нет"
					/>
				}
				renderMobileCard={(item) => (
					<div className="space-y-1.5 text-xs">
						<div className="font-semibold text-[var(--ink)]">{item.materialName}</div>
						<div className="flex items-center justify-between text-[var(--ink-muted)]">
							<span>
								Остаток: <strong className="text-[var(--ink)]">{item.currentStock}</strong> {item.unit}
							</span>
							<span>
								К заказу: <strong className="text-[var(--primary)]">{item.suggestedOrderQuantity}</strong>
							</span>
							<span className="font-mono font-semibold text-[var(--ink)]">
								{item.totalCostFormatted}
							</span>
						</div>
					</div>
				)}
			/>

			<div className="mt-4 flex justify-end gap-5 text-sm font-bold">
				<div>Позиций: {po.totalItemsCount}</div>
				<div className="text-[var(--primary)]">Итого: {po.totalCostFormatted}</div>
			</div>
		</>
	);
};

export default SeniorNursePoTable;

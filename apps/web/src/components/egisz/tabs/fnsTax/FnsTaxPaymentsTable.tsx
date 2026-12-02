/**
 * FnsTaxPaymentsTable.tsx — Payments voucher table with integer kopecks precision
 */

import React from "react";
import { Plus, Trash2 } from "lucide-react";
import { formatKopecksToRubles, type FnsTaxPaymentItem } from "../../egiszRemdEngine";
import { DenteButton, DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui";

export interface FnsTaxPaymentsTableProps {
	readonly taxPayments: readonly FnsTaxPaymentItem[];
	readonly onAddTaxPayment: () => void;
	readonly onRemoveTaxPayment: (idx: number) => void;
	readonly onUpdateTaxPaymentDate: (idx: number, date: string) => void;
	readonly onUpdateTaxPaymentServiceCode: (idx: number, code: "1" | "2") => void;
	readonly onUpdateTaxPaymentDescription: (idx: number, desc: string) => void;
	readonly onUpdateTaxPaymentAmount: (idx: number, rublesStr: string) => void;
}

type TaxPaymentRow = FnsTaxPaymentItem & { readonly __idx: number };

export const FnsTaxPaymentsTable: React.FC<FnsTaxPaymentsTableProps> = ({
	taxPayments,
	onAddTaxPayment,
	onRemoveTaxPayment,
	onUpdateTaxPaymentDate,
	onUpdateTaxPaymentServiceCode,
	onUpdateTaxPaymentDescription,
	onUpdateTaxPaymentAmount,
}) => {
	const totalKopecks = taxPayments.reduce((s, p) => s + (p.amountKopecks || 0), 0);
	const rows: readonly TaxPaymentRow[] = taxPayments.map((pay, __idx) => ({ ...pay, __idx }));

	const inputClass =
		"h-8 max-md:h-11 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/25";

	const columns: readonly DenteVirtualColumn<TaxPaymentRow>[] = [
		{
			key: "date",
			header: "Дата",
			widthClass: "w-[148px]",
			render: (pay) => (
				<input
					type="date"
					value={String(pay.date).slice(0, 10)}
					onChange={(e) => onUpdateTaxPaymentDate(pay.__idx, e.target.value)}
					className={inputClass}
					aria-label="Дата оплаты"
				/>
			),
		},
		{
			key: "serviceCode",
			header: "Код услуги",
			widthClass: "w-[196px]",
			render: (pay) => (
				<select
					value={pay.serviceCode}
					onChange={(e) => onUpdateTaxPaymentServiceCode(pay.__idx, e.target.value === "2" ? "2" : "1")}
					className={`${inputClass} w-full`}
					aria-label="Код услуги"
				>
					<option value="1">1 (Обычное лечение)</option>
					<option value="2">2 (Дорогостоящее лечение)</option>
				</select>
			),
		},
		{
			key: "description",
			header: "Описание",
			render: (pay) => (
				<input
					type="text"
					value={pay.serviceDescription || ""}
					onChange={(e) => onUpdateTaxPaymentDescription(pay.__idx, e.target.value)}
					className={`${inputClass} w-full`}
					aria-label="Описание услуги"
				/>
			),
		},
		{
			key: "amount",
			header: "Сумма (руб.)",
			align: "right",
			widthClass: "w-[132px]",
			render: (pay) => (
				<input
					type="text"
					value={formatKopecksToRubles(pay.amountKopecks)}
					onChange={(e) => onUpdateTaxPaymentAmount(pay.__idx, e.target.value)}
					className={`${inputClass} w-[112px] text-right font-mono tabular-nums`}
					aria-label="Сумма в рублях"
				/>
			),
		},
		{
			key: "actions",
			header: "",
			align: "right",
			widthClass: "w-[56px]",
			render: (pay) => (
				<DenteButton
					variant="destructive-ghost"
					size="sm"
					onClick={() => onRemoveTaxPayment(pay.__idx)}
					aria-label="Удалить платёж"
					leftIcon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
				/>
			),
		},
	];

	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4 space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="text-sm font-semibold text-[var(--ink)]">
					3. Произведённые оплаты (учёт в копейках)
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onAddTaxPayment}
					leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Добавить платёж
				</DenteButton>
			</div>

			<DenteVirtualTable<TaxPaymentRow>
				rows={rows}
				columns={columns}
				getRowKey={(row) => String(row.__idx)}
				rowHeightPx={52}
				containerHeightPx={320}
				renderMobileCard={(pay) => (
					<div className="space-y-2.5">
						<div className="flex items-center justify-between gap-2">
							<input
								type="date"
								value={String(pay.date).slice(0, 10)}
								onChange={(e) => onUpdateTaxPaymentDate(pay.__idx, e.target.value)}
								className={`${inputClass} flex-1`}
								aria-label="Дата оплаты"
							/>
							<DenteButton
								variant="destructive-ghost"
								size="sm"
								onClick={() => onRemoveTaxPayment(pay.__idx)}
								aria-label="Удалить платёж"
								leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
							/>
						</div>
						<select
							value={pay.serviceCode}
							onChange={(e) => onUpdateTaxPaymentServiceCode(pay.__idx, e.target.value === "2" ? "2" : "1")}
							className={`${inputClass} w-full`}
							aria-label="Код услуги"
						>
							<option value="1">1 (Обычное лечение)</option>
							<option value="2">2 (Дорогостоящее лечение)</option>
						</select>
						<input
							type="text"
							value={pay.serviceDescription || ""}
							onChange={(e) => onUpdateTaxPaymentDescription(pay.__idx, e.target.value)}
							className={`${inputClass} w-full`}
							aria-label="Описание услуги"
						/>
						<input
							type="text"
							value={formatKopecksToRubles(pay.amountKopecks)}
							onChange={(e) => onUpdateTaxPaymentAmount(pay.__idx, e.target.value)}
							className={`${inputClass} w-full text-right font-mono tabular-nums`}
							aria-label="Сумма в рублях"
						/>
					</div>
				)}
			/>

			<div className="flex items-center justify-end gap-2 pt-1 text-sm font-semibold text-[var(--ink)]">
				<span>Итого к налоговому вычету:</span>
				<DenteMoney kopecks={totalKopecks} showKopecks emphasize="positive" size="md" />
			</div>
		</div>
	);
};

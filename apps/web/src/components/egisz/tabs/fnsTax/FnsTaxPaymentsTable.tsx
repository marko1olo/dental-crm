/**
 * FnsTaxPaymentsTable.tsx — Payments voucher table with integer kopecks precision
 */

import React from "react";
import { Plus, Trash2 } from "lucide-react";
import { formatKopecksToRubles, type FnsTaxPaymentItem } from "../../egiszRemdEngine";
import {
	DenteButton,
	DenteDateInput,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../ui";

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

const SERVICE_CODE_OPTIONS = [
	{ value: "1", label: "1 (Обычное лечение)" },
	{ value: "2", label: "2 (Дорогостоящее лечение)" },
] as const;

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

	const columns: readonly DenteVirtualColumn<TaxPaymentRow>[] = [
		{
			key: "date",
			header: "Дата",
			widthClass: "w-[164px]",
			render: (pay) => (
				<DenteDateInput
					mode="date"
					value={String(pay.date).slice(0, 10)}
					onChange={(val) => onUpdateTaxPaymentDate(pay.__idx, val)}
					aria-label="Дата оплаты"
				/>
			),
		},
		{
			key: "serviceCode",
			header: "Код услуги",
			widthClass: "w-[210px]",
			render: (pay) => (
				<DenteSelect
					value={pay.serviceCode}
					options={[...SERVICE_CODE_OPTIONS]}
					onChange={(val) => onUpdateTaxPaymentServiceCode(pay.__idx, val === "2" ? "2" : "1")}
					ariaLabel="Код услуги"
				/>
			),
		},
		{
			key: "description",
			header: "Описание",
			render: (pay) => (
				<DenteInput
					type="text"
					value={pay.serviceDescription || ""}
					onChange={(e) => onUpdateTaxPaymentDescription(pay.__idx, e.target.value)}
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
				<DenteInput
					type="text"
					value={formatKopecksToRubles(pay.amountKopecks)}
					onChange={(e) => onUpdateTaxPaymentAmount(pay.__idx, e.target.value)}
					className="text-right font-mono tabular-nums"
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
							<DenteDateInput
								mode="date"
								value={String(pay.date).slice(0, 10)}
								onChange={(val) => onUpdateTaxPaymentDate(pay.__idx, val)}
								containerClassName="flex-1"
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
						<DenteSelect
							value={pay.serviceCode}
							options={[...SERVICE_CODE_OPTIONS]}
							onChange={(val) => onUpdateTaxPaymentServiceCode(pay.__idx, val === "2" ? "2" : "1")}
							ariaLabel="Код услуги"
						/>
						<DenteInput
							type="text"
							value={pay.serviceDescription || ""}
							onChange={(e) => onUpdateTaxPaymentDescription(pay.__idx, e.target.value)}
							aria-label="Описание услуги"
						/>
						<DenteInput
							type="text"
							value={formatKopecksToRubles(pay.amountKopecks)}
							onChange={(e) => onUpdateTaxPaymentAmount(pay.__idx, e.target.value)}
							className="text-right font-mono tabular-nums"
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

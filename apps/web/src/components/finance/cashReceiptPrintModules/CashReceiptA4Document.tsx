import React from "react";
import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import { DenteMoney, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine.js";

export interface CashReceiptA4DocumentProps {
	readonly effectiveReceipt: FiscalReceipt54FzResult;
	readonly attendingDoctorName: string;
}

type ReceiptItemRow = FiscalReceipt54FzResult["items"][number] & { readonly index: number };

const RECEIPT_COLUMNS: readonly DenteVirtualColumn<ReceiptItemRow>[] = [
	{
		key: "num",
		header: "№",
		widthClass: "w-10",
		render: (item) => <span className="text-[var(--muted)]">{item.index + 1}</span>,
	},
	{
		key: "code",
		header: "Код услуги",
		widthClass: "w-28",
		render: (item) => <span className="font-mono text-xs text-[var(--primary-text,var(--accent-text))]">{item.code804n}</span>,
	},
	{
		key: "name",
		header: "Наименование услуги",
		widthClass: "min-w-[160px]",
		render: (item) => <span className="font-medium text-[var(--ink)]">{item.name}</span>,
	},
	{
		key: "qty",
		header: "Кол-во",
		align: "center",
		widthClass: "w-16",
		render: (item) => <span className="text-[var(--ink)] font-mono">{item.quantity}</span>,
	},
	{
		key: "unitPrice",
		header: "Цена",
		align: "right",
		render: (item) => <DenteMoney kopecks={rublesToKopecks(item.unitPriceRub)} showKopecks size="xs" />,
	},
	{
		key: "amount",
		header: "Сумма",
		align: "right",
		render: (item) => <DenteMoney kopecks={rublesToKopecks(item.amountRub)} showKopecks size="xs" />,
	},
];

export const CashReceiptA4Document: React.FC<CashReceiptA4DocumentProps> = ({
	effectiveReceipt,
	attendingDoctorName,
}) => {
	const indexedItems: ReceiptItemRow[] = effectiveReceipt.items.map((item, index) => ({
		...item,
		index,
	}));

	return (
		<div
			className="w-full max-w-xl bg-[var(--paper)] border border-[var(--line)] rounded-xl p-6 text-xs space-y-4 shadow-sm"
			data-testid="a4-receipt-document"
		>
			<div className="border-b border-[var(--line)] pb-4 space-y-1">
				<div className="flex justify-between items-start gap-3">
					<div>
						<h2 className="text-base font-extrabold text-[var(--ink)] tracking-wide">
							{effectiveReceipt.clinicLegalName}
						</h2>
						<p className="text-xs text-[var(--muted)]">
							{effectiveReceipt.clinicInn ? `ИНН: ${effectiveReceipt.clinicInn} · ` : ""}
							{effectiveReceipt.clinicAddress}
						</p>
					</div>
					<div className="text-right">
						<span className="font-mono font-bold text-sm text-[var(--primary-text,var(--accent-text))]">
							{effectiveReceipt.isWarrantyZeroAct
								? `Акт гарантии № ${effectiveReceipt.receiptNumber}`
								: `Квитанция № ${effectiveReceipt.receiptNumber}`}
						</span>
						<p className="text-xs text-[var(--muted)]">{effectiveReceipt.receiptDateRu}</p>
					</div>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1 border-b border-[var(--line)] text-xs">
				<div>
					<span className="text-[var(--muted)] block">Пациент:</span>
					<strong className="text-[var(--ink)] text-sm">{effectiveReceipt.patientName}</strong>
				</div>
				<div>
					<span className="text-[var(--muted)] block">
						{attendingDoctorName.trim() && effectiveReceipt.cashierFullName.trim()
							? "Лечащий врач и кассир:"
							: attendingDoctorName.trim()
								? "Лечащий врач:"
								: effectiveReceipt.cashierFullName.trim()
									? "Кассир:"
									: "Исполнитель:"}
					</span>
					<strong className="text-[var(--ink)]">
						{[attendingDoctorName.trim(), effectiveReceipt.cashierFullName.trim()]
							.filter(Boolean)
							.join(" · ") || "—"}
					</strong>
				</div>
			</div>

			<DenteVirtualTable
				rows={indexedItems}
				columns={RECEIPT_COLUMNS}
				getRowKey={(item) => item.id || `receipt-item-${item.index}`}
				rowHeightPx={42}
				containerHeightPx={1600}
				ariaLabel="Позиции квитанции"
				renderMobileCard={(item) => (
					<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1 text-xs">
						<div className="flex items-start justify-between gap-2">
							<span className="font-medium text-[var(--ink)]">{item.name}</span>
							<DenteMoney kopecks={rublesToKopecks(item.amountRub)} showKopecks size="xs" />
						</div>
						<div className="text-[var(--muted)] font-mono">
							{item.code804n} · {item.quantity} шт.
						</div>
					</div>
				)}
			/>

			<div className="border-t-2 border-[var(--line)] pt-3 space-y-1.5">
				<div className="flex justify-between items-baseline text-base font-extrabold text-[var(--ink)]">
					<span>Итого к оплате:</span>
					<DenteMoney kopecks={rublesToKopecks(effectiveReceipt.totalRub)} showKopecks size="md" emphasize="positive" />
				</div>
				<div className="flex justify-between text-xs text-[var(--muted)]">
					<span>Способ расчета:</span>
					<span className="font-semibold text-[var(--ink)]">
						{effectiveReceipt.isWarrantyZeroAct
							? "Безвозмездное гарантийное обслуживание (скидка 100%)"
							: effectiveReceipt.payments.cardRub > 0
								? `Банковская карта (${formatKopecksToRub(rublesToKopecks(effectiveReceipt.payments.cardRub))})`
								: effectiveReceipt.payments.cashRub > 0
									? `Наличные (${formatKopecksToRub(rublesToKopecks(effectiveReceipt.payments.cashRub))})`
									: effectiveReceipt.payments.sbpRub > 0
										? `СБП QR (${formatKopecksToRub(rublesToKopecks(effectiveReceipt.payments.sbpRub))})`
										: "Безналичный расчет"}
					</span>
				</div>
			</div>
		</div>
	);
};

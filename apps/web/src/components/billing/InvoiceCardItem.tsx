/**
 * apps/web/src/components/billing/InvoiceCardItem.tsx
 *
 * DENTE Dental CRM — Compact Fiscal Invoice Card Item.
 */

import React, { useRef } from "react";
import { CreditCard, MoreVertical, Printer } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../ui";
import type { BillingInvoice } from "./invoiceTypes.js";
import { InvoiceCardContextMenu } from "./invoices/InvoiceCardContextMenu.js";
import { InvoiceCardIdentity } from "./invoices/InvoiceCardIdentity.js";

export interface InvoiceCardItemProps {
	invoice: BillingInvoice;
	isMenuOpen: boolean;
	onToggleMenu: () => void;
	onPay: () => void;
	onPrintInvoice: () => void;
	onPrintAct: () => void;
	onApplyWarranty: () => void;
	onPrepareFnsTaxDeduction: () => void;
	readonly onPrintReceipt?: () => void;
	readonly onRefund?: () => void;
	readonly onBankInstallment?: () => void;
	readonly onSplitPay?: () => void;
}

export const InvoiceCardItem: React.FC<InvoiceCardItemProps> = (props) => {
	const {
		invoice: inv,
		isMenuOpen,
		onToggleMenu,
		onPay,
		onPrintInvoice,
		onPrintAct,
		onApplyWarranty,
		onPrepareFnsTaxDeduction,
		onPrintReceipt,
		onRefund,
		onBankInstallment,
		onSplitPay,
	} = props;

	const isPaid = inv.status === "paid";
	const isWarranty = inv.status === "warranty_100";
	const isPending = !isPaid && !isWarranty;
	const menuButtonRef = useRef<HTMLButtonElement | null>(null);
	const totalKopecks = inv.totalAmountKopecks ?? rublesToKopecks(inv.totalAmountRub ?? 0);

	return (
		<div
			className="invoice-card rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 sm:p-3.5 shadow-2xs hover:border-[var(--teal-border)] transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 relative"
			data-testid={`invoice-card-${inv.id}`}
			style={isMenuOpen ? { zIndex: 30 } : { contentVisibility: "auto", containIntrinsicSize: "1px 48px" }}
		>
			<InvoiceCardIdentity invoice={inv} isPaid={isPaid} isWarranty={isWarranty} />

			<div className="text-left sm:text-right shrink-0 px-2 sm:px-4">
				<div className="font-mono text-base sm:text-lg font-black text-[var(--ink)] tabular-nums">
					<DenteMoney kopecks={isWarranty ? 0 : totalKopecks} size="md" align="left" />
				</div>
				<div className="text-[11px] text-[var(--ink-muted)]">
					{isPaid ? "Оплачено полностью" : isWarranty ? "Гарантийная скидка 100%" : "Остаток к оплате"}
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
				{isPending && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onPay}
						clinicalAutonomy
						data-testid={`btn-pay-invoice-${inv.id}`}
						title="Принять оплату (касса / карта / сплит)"
						leftIcon={<CreditCard className="w-4 h-4 text-[var(--primary-text)]" />}
					>
						Оплатить
					</DenteButton>
				)}

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onPrintInvoice}
					clinicalAutonomy
					data-testid={`btn-print-invoice-${inv.id}`}
					title="Печать счета на оплату"
					leftIcon={<Printer className="w-4 h-4 text-[var(--ink-muted)]" />}
				>
					<span className="hidden md:inline">Счет</span>
				</DenteButton>

				<div className="relative">
					<DenteButton
						ref={menuButtonRef}
						variant="secondary"
						size="sm"
						onClick={onToggleMenu}
						clinicalAutonomy
						className="w-8 px-0"
						aria-label="Дополнительные действия"
						data-testid={`btn-invoice-menu-${inv.id}`}
						leftIcon={<MoreVertical className="w-4 h-4" />}
					/>

					{isMenuOpen && (
						<InvoiceCardContextMenu
							invoice={inv}
							anchorRef={menuButtonRef}
							isPending={isPending}
							isPaid={isPaid}
							onPrintAct={onPrintAct}
							onPrintReceipt={onPrintReceipt}
							onSplitPay={onSplitPay}
							onBankInstallment={onBankInstallment}
							onApplyWarranty={onApplyWarranty}
							onRefund={onRefund}
							onPrepareFnsTaxDeduction={onPrepareFnsTaxDeduction}
						/>
					)}
				</div>
			</div>
		</div>
	);
};

export default InvoiceCardItem;

/**
 * apps/web/src/components/billing/invoices/InvoicesList.tsx
 *
 * Virtualized sliced invoices list with DOM protection.
 * Strictly <= 120 lines per Mandate 8b.
 */

import React from "react";
import { InvoiceCardItem } from "../InvoiceCardItem.js";
import { DenteVirtualList } from "../../ui/index.js";
import type { DomListSliceResult } from "../../../utils/domVirtualizationHelper.js";
import type { BillingInvoice } from "../invoiceTypes.js";

interface InvoicesListProps {
	readonly invoices?: readonly BillingInvoice[] | undefined;
	readonly listSlice?: DomListSliceResult<BillingInvoice> | undefined;
	readonly activeMenuInvoiceId: string | null;
	readonly setActiveMenuInvoiceId: React.Dispatch<React.SetStateAction<string | null>>;
	readonly onPayInvoice: (inv: BillingInvoice) => void;
	readonly onPrintInvoice: (inv: BillingInvoice) => void;
	readonly onPrintAct: (inv: BillingInvoice) => void;
	readonly onOpenSplit: (inv: BillingInvoice) => void;
	readonly onOpenReceipt: (inv: BillingInvoice) => void;
	readonly onApplyWarranty100: (inv: BillingInvoice) => void;
	readonly onOpenRefund: (inv: BillingInvoice) => void;
	readonly onOpenBankInstallment: (inv: BillingInvoice) => void;
}

export const InvoicesList: React.FC<InvoicesListProps> = ({
	invoices,
	listSlice,
	activeMenuInvoiceId,
	setActiveMenuInvoiceId,
	onPayInvoice,
	onPrintInvoice,
	onPrintAct,
	onOpenSplit,
	onOpenReceipt,
	onApplyWarranty100,
	onOpenRefund,
	onOpenBankInstallment,
}) => {
	const resolvedInvoices = invoices ?? listSlice?.visibleItems ?? [];

	return (
		<DenteVirtualList
			items={resolvedInvoices}
			itemHeightPx={118}
			containerHeightPx={620}
			getItemKey={(inv) => inv.id}
			className="flex-1 min-h-0 p-2 sm:p-3"
			listClassName="space-y-2"
			dataTestId="invoices-virtual-list"
			renderItem={(inv) => (
				<InvoiceCardItem
					invoice={inv}
					isMenuOpen={activeMenuInvoiceId === inv.id}
					onToggleMenu={() => setActiveMenuInvoiceId((prev) => (prev === inv.id ? null : inv.id))}
					onPay={() => onPayInvoice(inv)}
					onPrintInvoice={() => onPrintInvoice(inv)}
					onPrintAct={() => onPrintAct(inv)}
					onApplyWarranty={() => onApplyWarranty100(inv)}
					onPrepareFnsTaxDeduction={() => onPrintInvoice(inv)}
					onPrintReceipt={() => onOpenReceipt(inv)}
					onRefund={() => onOpenRefund(inv)}
					onBankInstallment={() => onOpenBankInstallment(inv)}
					onSplitPay={() => onOpenSplit(inv)}
				/>
			)}
		/>
	);
};

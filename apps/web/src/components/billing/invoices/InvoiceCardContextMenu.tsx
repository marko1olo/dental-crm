/**
 * apps/web/src/components/billing/invoices/InvoiceCardContextMenu.tsx
 *
 * Context menu dropdown for InvoiceCardItem.
 */

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CreditCard, FileCheck, FileText, QrCode, Receipt, RotateCcw, ShieldCheck } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { DenteButton } from "../../ui";
import type { BillingInvoice } from "../invoiceTypes.js";

interface InvoiceCardContextMenuProps {
	readonly invoice: BillingInvoice;
	readonly anchorRef?: React.RefObject<HTMLButtonElement | null> | undefined;
	readonly isPending: boolean;
	readonly isPaid: boolean;
	readonly onPrintAct: () => void;
	readonly onPrintReceipt?: (() => void) | undefined;
	readonly onSplitPay?: (() => void) | undefined;
	readonly onBankInstallment?: (() => void) | undefined;
	readonly onApplyWarranty: () => void;
	readonly onRefund?: (() => void) | undefined;
	readonly onPrepareFnsTaxDeduction: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const InvoiceCardContextMenu: React.FC<InvoiceCardContextMenuProps> = (props) => {
	const {
		invoice: inv,
		anchorRef,
		isPending,
		isPaid,
		onPrintAct,
		onPrintReceipt,
		onSplitPay,
		onBankInstallment,
		onApplyWarranty,
		onRefund,
		onPrepareFnsTaxDeduction,
		currencyCode,
		locale,
	} = props;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const zeroLabel = formatMinorDisplayMoney(0n, {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		trimWholeFraction: true,
	});

	const computePos = (): { top: number; right: number } | null => {
		if (typeof window === "undefined" || !anchorRef?.current) return null;
		const rect = anchorRef.current.getBoundingClientRect();
		return {
			top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 280)),
			right: Math.max(8, window.innerWidth - rect.right),
		};
	};

	const [portalPos, setPortalPos] = useState<{ top: number; right: number } | null>(computePos);

	useEffect(() => {
		const update = () => setPortalPos(computePos());
		update();
		window.addEventListener("resize", update);
		window.addEventListener("scroll", update, true);
		return () => {
			window.removeEventListener("resize", update);
			window.removeEventListener("scroll", update, true);
		};
	}, [anchorRef]);

	const menuNode = (
		<div
			className={
				portalPos
					? "fixed w-56 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-xl z-[80] p-1 text-xs text-[var(--ink)] flex flex-col gap-0.5"
					: "absolute right-0 top-full mt-1 w-56 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-xl z-[80] p-1 text-xs text-[var(--ink)] flex flex-col gap-0.5"
			}
			style={portalPos ? { top: `${portalPos.top}px`, right: `${portalPos.right}px` } : undefined}
			role="menu"
		>
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onPrintAct}
				clinicalAutonomy
				className="w-full justify-start"
				role="menuitem"
				data-testid={`menu-print-act-${inv.id}`}
				leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
			>
				Акт выполненных услуг
			</DenteButton>

			{onPrintReceipt && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onPrintReceipt}
					clinicalAutonomy
					className="w-full justify-start"
					role="menuitem"
					data-testid={`menu-print-receipt-${inv.id}`}
					leftIcon={<Receipt className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					Кассовый чек / Квитанция
				</DenteButton>
			)}

			{isPending && onSplitPay && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onSplitPay}
					clinicalAutonomy
					className="w-full justify-start"
					role="menuitem"
					data-testid={`menu-split-pay-${inv.id}`}
					leftIcon={<CreditCard className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					Сплит-оплата (нал + карта)
				</DenteButton>
			)}

			{isPending && onBankInstallment && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onBankInstallment}
					clinicalAutonomy
					className="w-full justify-start"
					role="menuitem"
					data-testid={`menu-bank-installment-${inv.id}`}
					leftIcon={<QrCode className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					Банковская рассрочка (QR)
				</DenteButton>
			)}

			{isPending && (
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onApplyWarranty}
					clinicalAutonomy
					className="w-full justify-start"
					role="menuitem"
					data-testid={`menu-apply-warranty-${inv.id}`}
					leftIcon={<ShieldCheck className="w-3.5 h-3.5 text-[var(--ok-fg)]" />}
				>
					Гарантия 100% ({zeroLabel})
				</DenteButton>
			)}

			{(isPaid || inv.status === "partially_paid") && onRefund && (
				<DenteButton
					variant="destructive-ghost"
					size="sm"
					onClick={onRefund}
					clinicalAutonomy
					className="w-full justify-start"
					role="menuitem"
					data-testid={`menu-refund-${inv.id}`}
					leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
				>
					Оформить возврат
				</DenteButton>
			)}

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onPrepareFnsTaxDeduction}
				clinicalAutonomy
				className="w-full justify-start"
				role="menuitem"
				data-testid={`menu-fns-deduction-${inv.id}`}
				leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
			>
				Справка на налоговый вычет
			</DenteButton>
		</div>
	);

	if (typeof document !== "undefined" && portalPos) {
		return createPortal(menuNode, document.body);
	}
	return menuNode;
};

import { Check, Copy, Printer, ShoppingCart, X } from "lucide-react";
import React, { useState } from "react";
import { DenteButton } from "../../ui";
import { formatSupplierPurchaseOrderTextRu, type SupplierPurchaseOrderView } from "../../inventory/inventoryMath.js";
import { SeniorNursePoTable } from "./SeniorNursePoTable.js";

export interface SeniorNursePurchaseOrderModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly purchaseOrder: SupplierPurchaseOrderView;
}

export const SeniorNursePurchaseOrderModal: React.FC<SeniorNursePurchaseOrderModalProps> = ({
	isOpen,
	onClose,
	purchaseOrder: po,
}) => {
	const [copiedPo, setCopiedPo] = useState(false);

	if (!isOpen) return null;

	const handleCopyPoText = () => {
		const text = formatSupplierPurchaseOrderTextRu(po);
		if (typeof navigator !== "undefined" && navigator.clipboard) {
			navigator.clipboard.writeText(text);
		}
		setCopiedPo(true);
		setTimeout(() => setCopiedPo(false), 2500);
	};

	const handlePrintPo = () => {
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			data-testid="senior-nurse-po-modal"
		>
			<div
				className="w-full max-w-[800px] bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] rounded-2xl shadow-2xl overflow-hidden flex flex-col"
				onClick={(e) => e.stopPropagation()}
			>
				<header className="h-14 px-6 border-b border-[var(--line)] flex items-center justify-between shrink-0">
					<div className="flex items-center gap-3 min-w-0">
						<ShoppingCart size={20} className="text-[var(--primary)] shrink-0" />
						<div className="min-w-0">
							<div className="font-semibold text-sm truncate">Заказ поставщику {po.orderNumber}</div>
							<div className="text-xs text-[var(--muted)] truncate">
								Автоматическое пополнение неснижаемого остатка (СанПиН 3.3686-21)
							</div>
						</div>
					</div>
					<DenteButton
						variant="ghost"
						size="md"
						onClick={onClose}
						aria-label="Назад к акту списания"
						leftIcon={<X className="w-4 h-4" />}
					/>
				</header>

				<div className="p-6 overflow-y-auto max-h-[70vh]">
					<SeniorNursePoTable po={po} />
				</div>

				<footer className="h-16 px-6 border-t border-[var(--line)] bg-[var(--paper-soft)]/50 flex items-center justify-between gap-3 shrink-0">
					<div className="flex gap-2">
						<DenteButton
							variant="secondary"
							size="md"
							onClick={handleCopyPoText}
							leftIcon={copiedPo ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
						>
							{copiedPo ? "Скопировано" : "Копировать"}
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="md"
							onClick={handlePrintPo}
							leftIcon={<Printer className="w-4 h-4" />}
						>
							Печать
						</DenteButton>
					</div>
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						onClick={onClose}
					>
						Готово
					</DenteButton>
				</footer>
			</div>
		</div>
	);
};

export default SeniorNursePurchaseOrderModal;

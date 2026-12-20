import { Check, Copy, Printer } from "lucide-react";
import React, { useState } from "react";
import { DenteButton, ResponsiveModalSurface, copyToClinicClipboard } from "../../ui";
import { showToast } from "../../GlobalToast.js";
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

	const handleCopyPoText = () => {
		const text = formatSupplierPurchaseOrderTextRu(po);
		void copyToClinicClipboard(text).then((ok) => {
			if (ok) {
				setCopiedPo(true);
				setTimeout(() => setCopiedPo(false), 2500);
			} else {
				showToast("Не удалось скопировать заказ поставщику", "warning");
			}
		});
	};

	const handlePrintPo = () => {
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={`Заказ поставщику ${po.orderNumber}`}
			subtitle="Автоматическое пополнение неснижаемого остатка (СанПиН 3.3686-21)"
			size="lg"
			testId="senior-nurse-po-modal"
			footer={(
				<div className="flex w-full items-center justify-between gap-3">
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
				</div>
			)}
		>
			<SeniorNursePoTable po={po} />
		</ResponsiveModalSurface>
	);
};

export default SeniorNursePurchaseOrderModal;

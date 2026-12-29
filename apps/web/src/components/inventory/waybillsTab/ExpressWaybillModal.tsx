import { Truck } from "lucide-react";
import type React from "react";
import { DenteButton, ResponsiveModalSurface } from "../../ui/index.js";
import { ExpressWaybillFormBody } from "./ExpressWaybillFormBody.js";
import type { ExpressWaybillModalProps } from "./types.js";

export const ExpressWaybillModal: React.FC<ExpressWaybillModalProps> = ({
	isOpen,
	supplierId,
	waybillNum,
	receiptDate,
	amountRub,
	amountError,
	onSupplierIdChange,
	onWaybillNumChange,
	onReceiptDateChange,
	onAmountRubChange,
	onClose,
	onSubmit,
}) => {
	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Экспресс-приход накладной"
			subtitle="Быстрый приход, чтобы закрыть отрицательные остатки"
			size="md"
			testId="modal-express-waybill"
			footer={
				<div className="flex items-center justify-end gap-3 w-full">
					<DenteButton type="button" variant="secondary" size="md" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						leftIcon={<Truck className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						onClick={onSubmit}
						data-testid="btn-submit-express-wb"
					>
						Принять накладную
					</DenteButton>
				</div>
			}
		>
			<ExpressWaybillFormBody
				supplierId={supplierId}
				waybillNum={waybillNum}
				receiptDate={receiptDate}
				amountRub={amountRub}
				amountError={amountError}
				onSupplierIdChange={onSupplierIdChange}
				onWaybillNumChange={onWaybillNumChange}
				onReceiptDateChange={onReceiptDateChange}
				onAmountRubChange={onAmountRubChange}
			/>
		</ResponsiveModalSurface>
	);
};

export default ExpressWaybillModal;

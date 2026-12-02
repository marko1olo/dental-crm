import type React from "react";
import { DenteButton, DenteMoney } from "../../ui/index.js";
import type { WaybillEditorModalProps } from "./types.js";
import { WaybillEditorSupplierFields } from "./WaybillEditorSupplierFields.js";
import { WaybillItemsGrid } from "./WaybillItemsGrid.js";

export { ExpressWaybillModal } from "./ExpressWaybillModal.js";

export const WaybillEditorModal: React.FC<WaybillEditorModalProps> = ({
	draftWaybill,
	onChangeSupplier,
	onChangeWaybillNumber,
	onChangeReceiptDate,
	onAddTemplateItem,
	onRemoveDraftItem,
	onCancel,
	onSubmit,
}) => {
	return (
		<div
			className="flex-1 flex flex-col min-h-0 overflow-hidden"
			data-testid="waybill-create-form"
		>
			<div className="p-3 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between shrink-0">
				<div>
					<h4 className="text-xs font-bold text-[var(--ink)]">
						Новая приходная накладная
					</h4>
					<p className="text-xs text-[var(--ink-muted)]">
						Пополнение склада и погашение отрицательных остатков
					</p>
				</div>
				<DenteButton variant="secondary" size="sm" onClick={onCancel}>
					Отмена
				</DenteButton>
			</div>

			<WaybillEditorSupplierFields
				supplier={draftWaybill.supplier}
				waybillNumber={draftWaybill.waybillNumber}
				receiptDate={draftWaybill.receiptDate}
				onChangeSupplier={onChangeSupplier}
				onChangeWaybillNumber={onChangeWaybillNumber}
				onChangeReceiptDate={onChangeReceiptDate}
				onAddTemplateItem={onAddTemplateItem}
			/>

			<div className="flex-1 overflow-y-auto p-3">
				<WaybillItemsGrid
					items={draftWaybill.items}
					mode="draft"
					onRemoveItem={onRemoveDraftItem}
				/>
			</div>

			<div className="p-3 border-t border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between shrink-0 text-xs">
				<div className="flex items-center gap-1.5">
					<span>Итого с НДС:</span>
					<DenteMoney kopecks={draftWaybill.totals.totalCostKopecks} size="sm" />
					<span className="text-xs text-[var(--ink-muted)] ml-1">
						({draftWaybill.items.length} поз.)
					</span>
				</div>
				<div className="flex items-center gap-2">
					<DenteButton variant="secondary" size="sm" onClick={onCancel}>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="sm"
						onClick={() => onSubmit(draftWaybill)}
						data-testid="btn-confirm-post-waybill"
					>
						Провести накладную
					</DenteButton>
				</div>
			</div>
		</div>
	);
};

export default WaybillEditorModal;

import { CheckCircle2 } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput, DenteSelect } from "../../ui/index.js";
import type { InventoryItem } from "../inventoryDataMappers.js";
import { MobileInboundQuantitySection } from "./MobileInboundQuantitySection.js";

export interface MobileInboundFormBodyProps {
	readonly drawerTargetItem: InventoryItem | null;
	readonly items: readonly InventoryItem[];
	readonly drawerQuantity: number;
	readonly setDrawerQuantity: React.Dispatch<React.SetStateAction<number>>;
	readonly drawerLotNumber: string;
	readonly setDrawerLotNumber: (val: string) => void;
	readonly drawerExpDate: string;
	readonly setDrawerExpDate: (val: string) => void;
	readonly onSelectTargetItem: (it: InventoryItem) => void;
	readonly onSubmitInbound: (e: React.FormEvent) => void;
	readonly isSubmittingInbound: boolean;
	readonly onOpenInboundInvoice?: (() => void) | undefined;
	readonly onClose: () => void;
	readonly triggerHaptic: () => void;
}

export const MobileInboundFormBody: React.FC<MobileInboundFormBodyProps> = ({
	drawerTargetItem, items, drawerQuantity, setDrawerQuantity, drawerLotNumber, setDrawerLotNumber,
	drawerExpDate, setDrawerExpDate, onSelectTargetItem, onSubmitInbound, isSubmittingInbound,
	onOpenInboundInvoice, onClose, triggerHaptic,
}) => {
	return (
		<form onSubmit={onSubmitInbound} className="mobile-inventory-drawer-body">
			{!drawerTargetItem && (
				<div className="mobile-inventory-field-group" data-testid="drawer-material-select">
					<DenteSelect
						label="Материал со склада"
						placeholder="Выберите материал для пополнения"
						value=""
						onChange={(val) => {
							const found = items.find((it) => it.id === val);
							if (found) {
								onSelectTargetItem(found);
							}
						}}
						options={items.map((it) => ({
							value: it.id,
							label: `${it.name} (остаток: ${it.stockQuantity} ${it.unit || "шт."})`,
						}))}
					/>
				</div>
			)}

			<MobileInboundQuantitySection
				drawerQuantity={drawerQuantity}
				setDrawerQuantity={setDrawerQuantity}
				triggerHaptic={triggerHaptic}
			/>

			<div className="grid grid-cols-2 gap-3">
				<DenteInput
					label="Партия / Серия"
					value={drawerLotNumber}
					onChange={(e) => setDrawerLotNumber(e.target.value)}
					placeholder="LOT-2026..."
					data-testid="drawer-input-lot"
				/>
				<DenteInput
					label="Срок годности (FEFO)"
					type="date"
					value={drawerExpDate}
					onChange={(e) => setDrawerExpDate(e.target.value)}
					data-testid="drawer-input-expdate"
				/>
			</div>

			<div className="mobile-inventory-drawer-footer flex flex-col gap-2">
				<DenteButton
					type="submit"
					variant="primary"
					size="lg"
					fullWidth
					loading={isSubmittingInbound}
					leftIcon={<CheckCircle2 strokeWidth={1.75} />}
					className="mobile-inventory-drawer-submit"
					data-testid="drawer-btn-submit"
				>
					{isSubmittingInbound
						? "Приём на склад..."
						: `Принять на склад · +${drawerQuantity} шт`}
				</DenteButton>

				{onOpenInboundInvoice && (
					<DenteButton
						variant="ghost"
						size="md"
						fullWidth
						className="mobile-inventory-drawer-secondary-link"
						onClick={() => {
							onClose();
							onOpenInboundInvoice();
						}}
					>
						Оформить приходную накладную поставщика
					</DenteButton>
				)}
			</div>
		</form>
	);
};

export default MobileInboundFormBody;

/**
 * MobileInventoryInboundDrawer.tsx
 * DENTE Dental CRM — Нативная iOS Bottom Sheet шторка оприходования партии материалов.
 * Apple HIG Touch Ergonomics, Мандаты 8b, 8e, 8n.
 * Декомпозирован до <= 120 строк.
 */

import React from "react";
import { DenteButton, ResponsiveModalSurface } from "../ui/index.js";
import type { InventoryItem } from "./inventoryDataMappers.js";
import { MobileInboundFormBody } from "./inboundDrawer/MobileInboundFormBody.js";

export interface MobileInventoryInboundDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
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
	readonly inboundError?: string | null | undefined;
	readonly onRetryInbound?: (() => void) | undefined;
	readonly onOpenInboundInvoice?: (() => void) | undefined;
	readonly triggerHaptic: () => void;
}

export const MobileInventoryInboundDrawer: React.FC<
	MobileInventoryInboundDrawerProps
> = ({
	isOpen,
	onClose,
	drawerTargetItem,
	items,
	drawerQuantity,
	setDrawerQuantity,
	drawerLotNumber,
	setDrawerLotNumber,
	drawerExpDate,
	setDrawerExpDate,
	onSelectTargetItem,
	onSubmitInbound,
	isSubmittingInbound,
	inboundError = null,
	onRetryInbound,
	onOpenInboundInvoice,
	triggerHaptic,
}) => {
	if (!isOpen) return null;
	const handleSafeClose = () => {
		if (!isSubmittingInbound) onClose();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleSafeClose}
			title="Оприходовать партию"
			subtitle={
				drawerTargetItem
					? drawerTargetItem.name
					: "Поступление расходных материалов"
			}
			size="sm"
			mobilePresentation="bottom-sheet"
			initialFocus="surface"
			closeOnBackdrop={!isSubmittingInbound}
			testId="mobile-inventory-drawer"
		>
			{inboundError ? (
				<div
					role="alert"
					data-testid="mobile-inbound-submit-error"
					className="mb-3 p-3 rounded-xl border border-[var(--bad-line,var(--danger))] bg-[var(--bad-bg)] text-xs text-[var(--ink)] flex items-center justify-between gap-2"
				>
					<span className="break-words">{inboundError}</span>
					{onRetryInbound ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="shrink-0 min-h-[44px]"
							onClick={onRetryInbound}
							data-testid="mobile-inbound-retry-btn"
						>
							Повторить
						</DenteButton>
					) : null}
				</div>
			) : null}

			<MobileInboundFormBody
				drawerTargetItem={drawerTargetItem}
				items={items}
				drawerQuantity={drawerQuantity}
				setDrawerQuantity={setDrawerQuantity}
				drawerLotNumber={drawerLotNumber}
				setDrawerLotNumber={setDrawerLotNumber}
				drawerExpDate={drawerExpDate}
				setDrawerExpDate={setDrawerExpDate}
				onSelectTargetItem={onSelectTargetItem}
				onSubmitInbound={onSubmitInbound}
				isSubmittingInbound={isSubmittingInbound}
				onOpenInboundInvoice={onOpenInboundInvoice}
				onClose={handleSafeClose}
				triggerHaptic={triggerHaptic}
			/>
		</ResponsiveModalSurface>
	);
};

export default MobileInventoryInboundDrawer;

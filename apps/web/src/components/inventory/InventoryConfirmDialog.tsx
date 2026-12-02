/**
 * Окно подтверждения удаления на складе.
 * Построено на едином ResponsiveModalSurface (Depth=1, Escape, Focus-Trap,
 * Mobile BottomSheet) без вложенных <button> внутри <button>.
 */
import React from "react";
import { DenteButton, ResponsiveModalSurface } from "../ui/index.js";

type InventoryConfirmDialogProps = {
	readonly title: string;
	readonly message: string;
	readonly confirmLabel?: string | undefined;
	readonly onConfirm: () => void;
	readonly onCancel: () => void;
};

export function InventoryConfirmDialog({
	title,
	message,
	confirmLabel = "Удалить",
	onConfirm,
	onCancel,
}: InventoryConfirmDialogProps) {
	return (
		<ResponsiveModalSurface
			open={true}
			onClose={onCancel}
			title={title}
			size="sm"
			testId="inventory-confirm-dialog"
			footer={
				<div className="flex items-center justify-end gap-2 w-full">
					{/*
					  Отмена стоит первой и получает фокус: случайный Enter или
					  пробел сразу после нажатия на корзину не должен удалять материал.
					*/}
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onCancel}
						data-testid="inventory-confirm-cancel"
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="destructive"
						size="md"
						onClick={onConfirm}
						data-testid="inventory-confirm-danger"
					>
						{confirmLabel}
					</DenteButton>
				</div>
			}
		>
			<p className="m-0 text-sm leading-relaxed text-[var(--ink-2)]">{message}</p>
		</ResponsiveModalSurface>
	);
}

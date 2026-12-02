import React from "react";
import { DenteButton, ResponsiveModalSurface } from "../ui/index.js";
import {
	BactericidalAddEquipmentFormFields,
	type BactericidalAddEquipmentFormFieldsProps,
} from "./bactericidal/BactericidalAddEquipmentFormFields";

export interface BactericidalAddEquipmentModalProps extends BactericidalAddEquipmentFormFieldsProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSubmit: (e: React.FormEvent) => void;
	readonly submitting: boolean;
}

export function BactericidalAddEquipmentModal({
	isOpen,
	onClose,
	onSubmit,
	submitting,
	...fieldProps
}: BactericidalAddEquipmentModalProps) {
	if (!isOpen) return null;

	const formId = "bactericidal-add-equipment-form";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Регистрация бактерицидного облучателя"
			subtitle="Санитарный режим • Паспорт установки и учет наработки часов"
			size="md"
			testId="bactericidal-add-equipment-modal"
			footer={
				<div className="flex items-center justify-end gap-3 w-full">
					<DenteButton type="button" variant="secondary" size="md" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form={formId}
						variant="primary"
						size="md"
						loading={submitting}
					>
						Поставить на учет в журнале
					</DenteButton>
				</div>
			}
		>
			<form id={formId} onSubmit={onSubmit}>
				<BactericidalAddEquipmentFormFields {...fieldProps} />
			</form>
		</ResponsiveModalSurface>
	);
}

export { BactericidalAddEquipmentFormFields } from "./bactericidal/BactericidalAddEquipmentFormFields";

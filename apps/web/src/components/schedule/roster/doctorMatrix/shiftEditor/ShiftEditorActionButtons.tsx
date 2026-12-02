/**
 * DENTE Dental CRM — Shift Editor Action Buttons
 * 1 Primary CTA (Mandate 8am), Full Edit & Cancel (Mandates 8e, 8n)
 */

import React from "react";
import { Check, Clock, Trash2 } from "lucide-react";
import { DenteButton } from "../../../../ui";

export interface ShiftEditorActionButtonsProps {
	onSaveShift: () => void;
	onFullEdit: () => void;
	onClose: () => void;
	onClearShift: () => void;
}

export const ShiftEditorActionButtons: React.FC<ShiftEditorActionButtonsProps> = ({
	onSaveShift,
	onFullEdit,
	onClose,
	onClearShift,
}) => {
	return (
		<div className="shift-editor-footer">
			<div className="flex items-center gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					data-testid="popover-full-edit-btn"
					onClick={onFullEdit}
					style={{ minHeight: "44px" }}
					leftIcon={<Clock className="w-4 h-4" />}
				>
					Подробно
				</DenteButton>
				<DenteButton
					variant="destructive-ghost"
					size="md"
					data-testid="shift-editor-delete-btn"
					onClick={onClearShift}
					style={{ minHeight: "44px" }}
					title="Очистить смену"
					leftIcon={<Trash2 className="w-4 h-4" />}
				>
					Очистить
				</DenteButton>
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					data-testid="shift-editor-cancel-btn"
					onClick={onClose}
					style={{ minHeight: "44px" }}
				>
					Отмена
				</DenteButton>
				{/* Mandate 8e & 8am: Exactly 1 Primary CTA, NEVER disabled */}
				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					data-testid="shift-editor-save-btn"
					onClick={onSaveShift}
					style={{ minHeight: "44px" }}
					leftIcon={<Check className="w-4 h-4" />}
				>
					Сохранить смену
				</DenteButton>
			</div>
		</div>
	);
};

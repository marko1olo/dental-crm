/**
 * DENTE Dental CRM — Doctor Chair Footer Actions (Layer 4)
 *
 * Unassign chair button, cancel button, and confirm assignment button.
 */

import React from "react";
import { Check, Trash2 } from "lucide-react";
import { DenteButton } from "../../ui";

export interface DoctorChairFooterActionsProps {
	hasActiveAssignment: boolean;
	onUnassign: () => void;
	onClose: () => void;
	onConfirm: () => void;
}

export const DoctorChairFooterActions: React.FC<DoctorChairFooterActionsProps> = ({
	hasActiveAssignment,
	onUnassign,
	onClose,
	onConfirm,
}) => {
	return (
		<div className="flex items-center justify-between gap-2 w-full">
			{hasActiveAssignment ? (
				<DenteButton
					variant="destructive"
					size="md"
					onClick={onUnassign}
					data-testid="btn-unassign-chair-doctor"
					title="Снять назначение врача с кресла"
					leftIcon={<Trash2 />}
				>
					Снять назначение
				</DenteButton>
			) : (
				<div />
			)}
			<div className="flex items-center gap-2">
				<DenteButton variant="secondary" size="md" onClick={onClose}>
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					onClick={onConfirm}
					data-testid="btn-confirm-chair-doctor"
					leftIcon={<Check />}
				>
					Закрепить за креслом
				</DenteButton>
			</div>
		</div>
	);
};

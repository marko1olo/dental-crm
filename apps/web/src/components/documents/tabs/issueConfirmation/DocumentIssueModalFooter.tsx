import React from "react";
import { CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";

export interface DocumentIssueModalFooterProps {
	saving: boolean;
	onClose: () => void;
	onConfirm: () => void;
}

export const DocumentIssueModalFooter: React.FC<DocumentIssueModalFooterProps> = React.memo(
	function DocumentIssueModalFooter({ saving, onClose, onConfirm }) {
		return (
			<div className="document-package-modal-footer flex items-center justify-end gap-3 p-3 px-4 border-t border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => {
						if (saving) return;
						onClose();
					}}
				>
					Вернуться
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					aria-busy={saving || undefined}
					onClick={() => {
						if (saving) return;
						onConfirm();
					}}
					data-testid="btn-confirm-issue-primary"
					leftIcon={<CheckCircle2 className="w-4 h-4" />}
				>
					{saving ? "Выдаю документ..." : "Выдать и подтвердить"}
				</DenteButton>
			</div>
		);
	},
);

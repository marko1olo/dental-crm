import React from "react";
import { DenteButton } from "../../../ui/index.js";

export interface DocumentVoidModalFooterProps {
	saving: boolean;
	ready: boolean;
	guidanceId: string;
	onClose: () => void;
	onConfirm: () => Promise<void> | void;
}

export const DocumentVoidModalFooter: React.FC<DocumentVoidModalFooterProps> = ({
	saving,
	ready,
	guidanceId,
	onClose,
	onConfirm,
}) => {
	return (
		<div className="flex items-center justify-end gap-3 p-3 px-4 border-t border-[var(--line)] bg-[var(--paper-soft)]">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				aria-busy={saving || undefined}
				onClick={() => {
					if (saving) return;
					onClose();
				}}
			>
				Вернуться
			</DenteButton>
			<DenteButton
				type="button"
				variant="destructive"
				size="md"
				aria-busy={saving || undefined}
				aria-describedby={!ready ? guidanceId : undefined}
				onClick={() => {
					if (saving) return;
					void onConfirm();
				}}
			>
				{saving ? "Аннулирую документ..." : "Аннулировать с причиной"}
			</DenteButton>
		</div>
	);
};

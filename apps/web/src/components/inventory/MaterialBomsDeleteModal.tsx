import type React from "react";
import { DenteButton, ResponsiveModalSurface } from "../ui/index.js";

export interface MaterialBomsDeleteModalProps {
	readonly confirmDeleteId: string | null;
	readonly onClose: () => void;
	readonly onConfirm: (id: string) => void;
}

export const MaterialBomsDeleteModal: React.FC<MaterialBomsDeleteModalProps> = ({
	confirmDeleteId,
	onClose,
	onConfirm,
}) => {
	return (
		<ResponsiveModalSurface
			open={Boolean(confirmDeleteId)}
			onClose={onClose}
			title="Удалить норму расхода?"
			size="sm"
			testId="material-boms-delete-modal"
			footer={
				<div className="flex items-center justify-end gap-2 w-full">
					<DenteButton variant="secondary" size="md" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						variant="destructive"
						size="md"
						onClick={() => {
							if (confirmDeleteId) onConfirm(confirmDeleteId);
						}}
					>
						Удалить
					</DenteButton>
				</div>
			}
		>
			<p className="m-0 text-sm leading-relaxed text-[var(--ink-2)]">
				При закрытии приёма этот материал перестанет списываться со склада.
			</p>
		</ResponsiveModalSurface>
	);
};

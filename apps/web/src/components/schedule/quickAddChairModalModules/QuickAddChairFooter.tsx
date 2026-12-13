import { Check, Copy, Plus } from "lucide-react";
import { DenteButton } from "../../ui";

interface QuickAddChairFooterProps {
	isEditMode: boolean;
	isSubmitting: boolean;
	onClose: () => void;
	onSubmit: () => void;
	onDuplicate?: () => void;
}

export function QuickAddChairFooter({
	isEditMode,
	isSubmitting,
	onClose,
	onSubmit,
	onDuplicate,
}: QuickAddChairFooterProps) {
	return (
		<div className="flex flex-col sm:flex-row items-center justify-between gap-3 w-full">
			<div className="flex items-center gap-2 w-full sm:w-auto">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onClose}
					data-testid="quick-add-chair-cancel-btn"
					className="w-full sm:w-auto"
				>
					Отмена
				</DenteButton>
				{isEditMode && onDuplicate && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onDuplicate}
						data-testid="quick-add-chair-duplicate-btn"
						title="Создать копию этого кресла"
						leftIcon={<Copy />}
						className="w-full sm:w-auto"
					>
						Дублировать
					</DenteButton>
				)}
			</div>

			<DenteButton
				variant="primary"
				size="md"
				clinicalAutonomy
				loading={isSubmitting}
				onClick={onSubmit}
				data-testid="quick-add-chair-submit-btn"
				leftIcon={isEditMode ? <Check /> : <Plus />}
				className="w-full sm:w-auto"
			>
				{isSubmitting
					? "Сохраняю..."
					: isEditMode
						? "Сохранить изменения"
						: "+ Добавить кресло"}
			</DenteButton>
		</div>
	);
}

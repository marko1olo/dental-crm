import React from "react";
import { Loader2, Trash2 } from "lucide-react";
import { DenteButton } from "../../ui";

interface MobilePriceDrawerFooterProps {
	isSaving: boolean;
	isNew: boolean;
	isDeleting: boolean;
	onDelete?: () => void;
}

export const MobilePriceDrawerFooter: React.FC<MobilePriceDrawerFooterProps> = ({
	isSaving,
	isNew,
	isDeleting,
	onDelete,
}) => {
	return (
		<div className="p-4 border-t border-[var(--line)] bg-[var(--paper)] space-y-2 shrink-0 pb-[max(16px,env(safe-area-inset-bottom))]">
			<DenteButton
				form="mobile-price-form"
				type="submit"
				variant="primary"
				size="lg"
				disabled={isSaving}
				className="w-full min-h-[52px] rounded-xl text-base font-semibold shadow-md gap-2"
				data-testid="btn-save-mobile-price"
				leftIcon={isSaving ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" /> : undefined}
			>
				<span>{isSaving ? "Сохранение..." : isNew ? "Добавить услугу" : "Сохранить изменения"}</span>
			</DenteButton>

			{!isNew && onDelete && (
				<DenteButton
					type="button"
					variant="ghost"
					disabled={isDeleting}
					onClick={() => {
						if (!isDeleting) onDelete();
					}}
					className="w-full min-h-[44px] h-11 rounded-xl text-sm font-medium text-[var(--danger,#e11d48)] hover:bg-[var(--danger-soft,rgba(225,29,72,0.1))] gap-2"
					data-testid="btn-delete-mobile-price"
					leftIcon={isDeleting ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" /> : <Trash2 className="w-4 h-4 shrink-0" />}
				>
					<span>{isDeleting ? "Удаление..." : "Удалить услугу из прейскуранта"}</span>
				</DenteButton>
			)}
		</div>
	);
};

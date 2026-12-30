import React from "react";
import { Layers, X } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface CreateStageModalHeaderProps {
	readonly onClose: () => void;
}

export const CreateStageModalHeader: React.FC<CreateStageModalHeaderProps> = ({
	onClose,
}) => {
	return (
		<div className="flex items-center justify-between p-4 border-b border-[var(--line,var(--border,#cbd5e1))]">
			<div className="flex items-center gap-2.5">
				<div className="p-2 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--primary)]/20">
					<Layers size={18} />
				</div>
				<div>
					<h3 id="create-stage-modal-title" className="text-sm font-black text-[var(--ink,#0f172a)]">
						Новый этап плана лечения
					</h3>
					<p className="text-[11px] text-[var(--ink-muted,#64748b)]">
						Выберите профиль или создайте индивидуальный этап
					</p>
				</div>
			</div>
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onClose}
				className="!px-2"
				aria-label="Закрыть окно"
				leftIcon={<X className="w-4 h-4" />}
			/>
		</div>
	);
};

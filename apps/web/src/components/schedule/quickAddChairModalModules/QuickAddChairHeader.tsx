import React from "react";
import { X } from "lucide-react";
import { DentalChairUnit } from "../../icons/DentalIcons";
import { DenteButton } from "../../ui";

interface QuickAddChairHeaderProps {
	isEditMode: boolean;
	onClose: () => void;
}

export function QuickAddChairHeader({ isEditMode, onClose }: QuickAddChairHeaderProps): React.ReactElement {
	return (
		<div className="p-4 sm:p-5 border-b border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex items-center justify-between shrink-0">
			<div className="flex items-center gap-3">
				<div className="w-10 h-10 rounded-2xl bg-[var(--teal-soft,#f0fdfa)] text-[var(--teal,#0d9488)] flex items-center justify-center border border-[var(--teal,#0d9488)]/20 shrink-0">
					<DentalChairUnit className="w-5 h-5" aria-hidden="true" />
				</div>
				<div>
					<h2
						id="quick-add-chair-modal-title"
						className="text-base sm:text-lg font-bold text-[var(--ink,#0f172a)] leading-tight"
					>
						{isEditMode ? "Редактировать кресло" : "Добавить кресло в расписание"}
					</h2>
					<p className="text-xs text-[var(--muted,#64748b)] mt-0.5">
						{isEditMode ? "Параметры рабочего места и активность" : "Быстрое добавление рабочего места"}
					</p>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				onClick={onClose}
				className="rounded-xl text-[var(--muted,#64748b)] hover:border-[var(--line,#e2e8f0)] hover:bg-[var(--paper,#ffffff)] hover:text-[var(--ink,#0f172a)]"
				aria-label="Закрыть окно"
				data-testid="quick-add-chair-close-btn"
				style={{ minHeight: "44px", minWidth: "44px" }}
				leftIcon={<X className="h-5 w-5" aria-hidden="true" />}
			/>
		</div>
	);
}

import { FileText, Plus, Save } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface SterilizerModalFooterActionsProps {
	isEditing: boolean;
	submitting: boolean;
	onClose: () => void;
	onQuickCycle?: () => void;
	onExportSanpinJournal?: () => void;
}

export function SterilizerModalFooterActions({
	isEditing,
	submitting,
	onClose,
	onQuickCycle,
	onExportSanpinJournal,
}: SterilizerModalFooterActionsProps) {
	return (
		<div className="mt-auto pt-3 border-t border-[var(--line)] flex items-center justify-between gap-2 flex-wrap">
			<div className="flex items-center gap-1.5 flex-wrap">
				{onQuickCycle && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={onQuickCycle}
						leftIcon={<Plus className="text-[var(--primary-text)]" strokeWidth={1.75} />}
						title="Внести запись в журнал автоклавирования"
					>
						Внести запись в журнал автоклавирования
					</DenteButton>
				)}

				{onExportSanpinJournal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={onExportSanpinJournal}
						leftIcon={<FileText strokeWidth={1.75} />}
						title="Сформировать печатный журнал автоклавирования"
					>
						Журнал стерилизации
					</DenteButton>
				)}
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={submitting}
					onClick={onClose}
				>
					Закрыть
				</DenteButton>

				<DenteButton
					type="submit"
					variant="primary"
					size="md"
					loading={submitting}
					leftIcon={<Save strokeWidth={1.75} />}
				>
					{isEditing ? "Сохранить изменения" : "Поставить аппарат на учет"}
				</DenteButton>
			</div>
		</div>
	);
}

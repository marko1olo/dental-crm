import { SlidersHorizontal, Trash2 } from "lucide-react";
import React from "react";
import { DenteButton, DenteCheckbox } from "../ui";

export interface DisplayModesSelectionProps {
	readonly isFastExtractMode: boolean;
	readonly setIsFastExtractMode: React.Dispatch<React.SetStateAction<boolean>>;
	readonly isMultiSelectMode: boolean | undefined;
	readonly onToggleMultiSelect?: ((checked: boolean) => void) | undefined;
}

export const DisplayModesSelection: React.FC<DisplayModesSelectionProps> = ({
	isFastExtractMode,
	setIsFastExtractMode,
	isMultiSelectMode,
	onToggleMultiSelect,
}) => {
	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsFastExtractMode((prev) => !prev)}
				className={`!h-auto min-h-[36px] max-md:min-h-[44px] !w-full !justify-between !text-left !whitespace-normal !px-2.5 !py-1.5 ${
					isFastExtractMode
						? "!bg-[var(--teal-surface)] !border-[var(--primary)]"
						: ""
				}`}
				title="Режим быстрого удаления зубов (экспресс-экстракция)"
				data-testid="btn-odontogram-fast-extract"
			>
				<span className="flex items-center gap-2.5 min-w-0">
					<Trash2
						className={`w-4 h-4 shrink-0 ${isFastExtractMode ? "text-[var(--primary)]" : "text-[var(--ink-muted)]"}`}
					/>
					<div className="flex flex-col text-left min-w-0">
						<span
							className={`font-bold text-xs leading-tight ${isFastExtractMode ? "text-[var(--primary-text,var(--primary))]" : "text-[var(--ink)]"}`}
						>
							Быстрое удаление зубов
						</span>
						<span
							className={`text-[11px] font-normal truncate ${isFastExtractMode ? "text-[var(--primary-text,var(--primary))]" : "text-[var(--ink-muted)]"}`}
						>
							Экспресс-экстракция кликом по зубу
						</span>
					</div>
				</span>
				<span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] shrink-0 ml-2 border border-[var(--line)]">
					{isFastExtractMode ? "ВКЛ" : "ВЫКЛ"}
				</span>
			</DenteButton>

			{onToggleMultiSelect && (
				<div
					className={`flex items-center justify-between min-h-[36px] max-md:min-h-[44px] px-2.5 py-1.5 rounded-lg border transition-colors ${
						isMultiSelectMode
							? "bg-[var(--teal-soft,rgba(13,148,136,0.12))] border-[var(--teal,#0d9488)]"
							: "bg-[var(--paper,#ffffff)] border-[var(--line,#e2e8f0)] hover:bg-[var(--paper-soft,#f8fafc)]"
					}`}
					data-testid="label-odontogram-multiselect"
				>
					<label
						htmlFor="odontogram-multiselect-checkbox"
						className="flex items-center gap-2.5 min-w-0 cursor-pointer select-none"
					>
						<SlidersHorizontal
							size={16}
							className="text-[var(--teal,#0d9488)] shrink-0"
						/>
						<div className="flex flex-col text-left min-w-0">
							<span className="font-bold text-[12px] leading-tight text-[var(--ink,#0f172a)]">
								Групповое выделение (Shift)
							</span>
							<span className="text-[10px] font-normal text-[var(--ink-muted,#64748b)] truncate">
								Выбор нескольких зубов кликом
							</span>
						</div>
					</label>
					<DenteCheckbox
						id="odontogram-multiselect-checkbox"
						checked={isMultiSelectMode ?? false}
						onCheckedChange={onToggleMultiSelect}
						containerClassName="shrink-0 ml-2"
						data-testid="checkbox-odontogram-multiselect"
					/>
				</div>
			)}
		</>
	);
};

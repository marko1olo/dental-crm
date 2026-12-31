import React from "react";
import { AlertTriangle, X, Zap } from "lucide-react";
import { DenteButton } from "../../ui";

export interface SlotConflictInlineViewProps {
	readonly isDoctorConflict: boolean;
	readonly isChairConflict: boolean;
	readonly onClose: () => void;
	readonly onOverbook?: (() => void) | undefined;
	readonly children: React.ReactNode;
}

export const SlotConflictInlineView: React.FC<SlotConflictInlineViewProps> = ({
	isDoctorConflict,
	isChairConflict,
	onClose,
	onOverbook,
	children,
}) => (
	<div
		className="w-full bg-[var(--paper)] border-2 border-[var(--warn-border)] rounded-2xl shadow-md text-[var(--ink)] flex flex-col overflow-hidden animate-fade-in"
		data-testid="slot-conflict-modal"
		role="region"
		aria-label="Конфликт времени записи"
	>
		<div className="p-3 sm:p-4 border-b border-[var(--line)] bg-[var(--warn-bg)] flex items-center justify-between">
			<div className="flex items-center gap-2.5">
				<div className="w-8 h-8 rounded-lg bg-[var(--paper)] text-[var(--warn-fg)] border border-[var(--warn-border)] flex items-center justify-center shrink-0">
					<AlertTriangle className="w-4 h-4 text-current shrink-0" />
				</div>
				<div>
					<h4 className="text-sm font-bold text-[var(--ink)] m-0 leading-tight">
						{isDoctorConflict
							? "Врач занят в это время"
							: isChairConflict
								? "Кресло занято в это время"
								: "Выбранное время уже занято"}
					</h4>
					<p className="text-[11px] text-[var(--ink-2)] m-0">
						Сдвиньте время, перенесите на свободное кресло или запишите внахлёст (острая боль)
					</p>
				</div>
			</div>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onClose}
				aria-label="Закрыть предупреждение"
				leftIcon={<X className="text-current shrink-0" />}
			/>
		</div>

		<div className="p-3 sm:p-4">{children}</div>

		<div className="p-3 border-t border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-2">
			<DenteButton variant="secondary" size="sm" onClick={onClose}>
				Закрыть
			</DenteButton>

			{onOverbook && (
				<DenteButton
					variant="primary"
					size="sm"
					clinicalAutonomy
					data-testid="slot-conflict-overbook-btn"
					onClick={() => { onOverbook(); onClose(); }}
					title="Записать в это же время (совмещение слотов для острой боли)"
					leftIcon={<Zap className="text-current shrink-0" />}
				>
					Записать всё равно (острая боль)
				</DenteButton>
			)}
		</div>
	</div>
);

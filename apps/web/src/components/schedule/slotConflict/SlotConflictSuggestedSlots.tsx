import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton } from "../../ui";

export interface SlotConflictSuggestedSlotsProps {
	readonly suggestedSlots: readonly (string | { timeDisplay?: string; label?: string; startsAt?: string; endsAt?: string })[];
	readonly onSelectSlot: (slotTime: string) => void;
	readonly onClose: () => void;
}

export const SlotConflictSuggestedSlots: React.FC<SlotConflictSuggestedSlotsProps> = ({
	suggestedSlots,
	onSelectSlot,
	onClose,
}) => (
	<div className="space-y-1.5" data-testid="slot-conflict-suggested-slots-section">
		<label className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
			<Calendar className="w-3.5 h-3.5 text-[var(--primary-text)]" />
			<span>Выбрать другое свободное окно:</span>
		</label>
		{suggestedSlots && suggestedSlots.length > 0 ? (
			<div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 pt-0.5">
				{suggestedSlots.map((rawSlot, idx) => {
					const slotLabel = typeof rawSlot === "string" ? rawSlot : rawSlot?.timeDisplay || rawSlot?.label || "Свободное окно";
					const slotValue = typeof rawSlot === "string" ? rawSlot : rawSlot?.timeDisplay || (rawSlot?.startsAt ? new Date(rawSlot.startsAt).toISOString().slice(11, 16) : "") || rawSlot?.label || "";
					const key = typeof rawSlot === "string" ? rawSlot : rawSlot?.startsAt || rawSlot?.timeDisplay || `slot-${idx}`;
					return (
						<DenteButton
							key={key}
							type="button"
							variant="secondary"
							size="sm"
							data-slot-btn="true"
							data-testid="suggested-slot-btn"
							data-autofocus={idx === 0 ? "true" : undefined}
							onClick={() => { onSelectSlot(slotValue); onClose(); }}
							className="group secondary-button select-none touch-manipulation active:scale-[0.98]"
							title={`Записать на ${slotLabel}`}
							aria-label={`Выбрать альтернативное время ${slotLabel}`}
							leftIcon={<Calendar className="h-3.5 w-3.5 opacity-70 group-hover:opacity-100" />}
						>
							{slotLabel}
						</DenteButton>
					);
				})}
			</div>
		) : (
			<p className="text-xs text-[var(--ink-muted)] italic">
				Ближайшие окна не найдены. Выберите время вручную в сетке расписания.
			</p>
		)}
	</div>
);

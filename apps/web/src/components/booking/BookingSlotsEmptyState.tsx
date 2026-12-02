import { Clock } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface BookingSlotsEmptyStateProps {
	readonly onJoinWaitlist?: (() => void) | undefined;
}

export const BookingSlotsEmptyState: React.FC<BookingSlotsEmptyStateProps> = ({
	onJoinWaitlist,
}) => {
	return (
		<div className="dbw-slots-section" aria-live="polite">
			<div
				className="dbw-slots-empty-container text-center p-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/50"
				data-testid="booking-slots-empty-state"
			>
				<Clock size={36} className="text-[var(--ink-muted)] mb-3" aria-hidden="true" />
				<div className="text-sm font-bold text-[var(--ink)]">
					На выбранную дату нет свободных окон для записи
				</div>
				<div className="text-xs text-[var(--ink-muted)] mt-1 max-w-sm">
					Выберите другой день в ленте выше или оставьте заявку в лист ожидания — администратор свяжется с вами при отмене записи
				</div>
				{onJoinWaitlist && (
					<DenteButton
						variant="primary"
						size="md"
						type="button"
						className="mt-4 primary-button min-h-[44px]"
						data-testid="join-waitlist-btn"
						onClick={onJoinWaitlist}
					>
						<span>Оставить заявку в лист ожидания</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
};

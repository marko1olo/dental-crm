import type React from "react";
import { DenteButton } from "../ui/DenteButton";
import { DenteEmptyState } from "../ui/DenteEmptyState";

export interface NextOpenBookingDate {
	readonly dateStr: string;
	readonly label: string;
}

export interface BookingSlotsEmptyStateProps {
	readonly onJoinWaitlist?: (() => void) | undefined;
}

export const BookingSlotsEmptyState: React.FC<BookingSlotsEmptyStateProps> = ({
	onJoinWaitlist,
}) => {
	return (
		<div className="dbw-slots-section" aria-live="polite">
			<DenteEmptyState
				illustration="schedule"
				compact
				testId="booking-slots-empty-state"
				className="dbw-slots-empty-container border-dashed"
				title="На выбранную дату нет свободных окон для записи"
				description="Выберите другой день в ленте выше или оставьте заявку в лист ожидания — администратор свяжется с вами при отмене записи"
			>
				{onJoinWaitlist ? (
					<div className="pt-1.5">
						<DenteButton
							variant="primary"
							size="md"
							type="button"
							data-testid="join-waitlist-btn"
							onClick={onJoinWaitlist}
						>
							Оставить заявку в лист ожидания
						</DenteButton>
					</div>
				) : null}
			</DenteEmptyState>
		</div>
	);
};

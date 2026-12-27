import { CheckCircle2, Clock } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface BookingSubmitButtonProps {
	readonly isSubmitting: boolean;
}

export const BookingSubmitButton: React.FC<BookingSubmitButtonProps> = ({
	isSubmitting,
}) => {
	return (
		<div className="dbw-submit-row pt-2">
			<DenteButton
				variant="secondary"
				size="lg"
				type="submit"
				clinicalAutonomy={!isSubmitting}
				aria-busy={isSubmitting ? "true" : undefined}
				disabled={isSubmitting}
				className="dbw-btn-confirm w-full min-h-[48px]"
				data-testid="step4-confirm-btn"
				aria-label="Подтвердить запись и записаться на приём"
				leftIcon={
					isSubmitting ? (
						<Clock className="w-4 h-4 shrink-0 animate-spin" />
					) : (
						<CheckCircle2 className="w-4 h-4 shrink-0" />
					)
				}
			>
				{isSubmitting ? "Записываем" : "Записаться на приём"}
			</DenteButton>
		</div>
	);
};

import type React from "react";
import { ArrowRight } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { formatRussianDate } from "../bookingUtils";
import type { BookingFloatingBottomBarProps } from "./types";

export const BookingFloatingBottomBar: React.FC<BookingFloatingBottomBarProps> = ({
	selectedCategory,
	selectedDate,
	selectedSlot,
	patientName,
	patientPhone,
	isSubmitting,
	onSubmit,
}) => {
	const needsSlotStep = !selectedSlot;
	const needsContactStep = Boolean(selectedSlot) && (!patientName.trim() || !patientPhone.trim());

	const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
		if (needsSlotStep && typeof document !== "undefined") {
			const target = document.getElementById("dbw-step-slots") ?? document.getElementById("dbw-step-doctor");
			target?.scrollIntoView({ behavior: "smooth", block: "start" });
			return;
		}
		if (!patientName.trim()) {
			if (typeof document !== "undefined") {
				const nameInput = document.getElementById("patient-name-input");
				nameInput?.focus();
				nameInput?.scrollIntoView({ behavior: "smooth", block: "center" });
			}
			return;
		}
		if (!patientPhone.trim()) {
			if (typeof document !== "undefined") {
				const phoneInput = document.getElementById("patient-phone-input");
				phoneInput?.focus();
				phoneInput?.scrollIntoView({ behavior: "smooth", block: "center" });
			}
			return;
		}
		onSubmit(e);
	};

	return (
		<aside
			className="dbw-floating-bottom-bar"
			aria-label="Быстрое действие записи"
			data-testid="floating-bottom-bar"
		>
			<div className="dbw-floating-bar-inner">
				<div className="dbw-floating-bar-summary min-w-0 flex-1">
					<div className="dbw-floating-summary-service truncate text-xs font-bold text-[var(--ink)]">
						{selectedCategory.title}
					</div>
					<div className="dbw-floating-summary-meta text-[11px] text-[var(--ink-muted)] truncate flex items-center gap-1.5">
						<span className="font-semibold text-[var(--primary)] dark:text-teal-300">
							{selectedCategory.priceLabel}
						</span>
						<span>•</span>
						<span>
							{selectedSlot
								? `${formatRussianDate(selectedDate)} в ${selectedSlot.time}`
								: "Подбор времени"}
						</span>
					</div>
				</div>

				<DenteButton
					variant="primary"
					size="lg"
					type="button"
					onClick={handleClick}
					disabled={isSubmitting}
					className="dbw-floating-cta-btn primary-button shrink-0"
					data-testid="floating-primary-cta"
					aria-label={needsSlotStep || needsContactStep ? "Далее к выбору времени" : "Записаться на приём"}
				>
					{isSubmitting ? (
						<span>Оформление...</span>
					) : needsSlotStep || needsContactStep ? (
						<>
							<span>Далее</span>
							<ArrowRight size={16} />
						</>
					) : (
						<>
							<span>Записаться<span className="hidden sm:inline"> на приём</span></span>
							<ArrowRight size={16} />
						</>
					)}
				</DenteButton>
			</div>
		</aside>
	);
};

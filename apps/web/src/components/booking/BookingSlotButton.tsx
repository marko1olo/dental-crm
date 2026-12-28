import { Check } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";
import type { BookingSlotItem } from "./contracts/bookingContracts";

export interface BookingSlotButtonProps {
	readonly slot: BookingSlotItem;
	readonly isSelected: boolean;
	readonly onSelectSlot: (slot: BookingSlotItem) => void;
}

export const BookingSlotButton: React.FC<BookingSlotButtonProps> = ({
	slot,
	isSelected,
	onSelectSlot,
}) => {
	return (
		<DenteButton
			variant="secondary"
			size="md"
			type="button"
			key={slot.time}
			className={`dbw-slot-btn ${isSelected ? "selected border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
			onClick={() => onSelectSlot(slot)}
			aria-pressed={isSelected}
			rightIcon={
				isSelected ? (
					<Check className="w-3.5 h-3.5 shrink-0 dbw-slot-check" aria-hidden="true" />
				) : undefined
			}
		>
			{slot.time}
		</DenteButton>
	);
};

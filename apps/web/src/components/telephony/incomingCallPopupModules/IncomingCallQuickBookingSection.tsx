import { Zap } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import { IncomingCallQuickBooking } from "../IncomingCallQuickBooking";
import type { IncomingCallQuickBookingSectionProps } from "./types";

export function IncomingCallQuickBookingSection({
	ctrl,
}: IncomingCallQuickBookingSectionProps): React.JSX.Element | null {
	const {
		somaticAlerts,
		quickSlots,
		showQuickBooking,
		setShowQuickBooking,
		handleQuickBook,
	} = ctrl;

	const hasAcutePain = somaticAlerts.some((a) => a.category === "pain");

	if (!hasAcutePain && !showQuickBooking) return null;

	return (
		<>
			{/* Острая боль — быстрый внеочередной приём */}
			{hasAcutePain && (
				<DenteButton
					variant="destructive"
					size="sm"
					type="button"
					onClick={() => handleQuickBook("today_urgent")}
					className="w-full justify-between px-2.5 py-1.5 rounded-lg text-xs font-bold"
					data-testid="badge-action-cito-banner"
					title="Предложить ближайший внеочередной приём при острой боли"
				>
					<div className="flex items-center gap-1.5">
						<Zap size={14} className="text-[var(--bad-fg)] shrink-0" />
						<span className="font-bold text-[var(--bad-fg)]">Острая боль — внеочередной приём</span>
					</div>
					<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--bad-line)] text-[var(--bad-fg)]">
						{quickSlots[0]?.time || "Срочно"}
					</span>
				</DenteButton>
			)}

			{showQuickBooking && (
				<IncomingCallQuickBooking
					slots={quickSlots}
					onSelectSlot={(slotType) => handleQuickBook(slotType)}
					onClose={() => setShowQuickBooking(false)}
				/>
			)}
		</>
	);
}

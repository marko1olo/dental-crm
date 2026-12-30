import React from "react";
import { Zap } from "lucide-react";
import type { Appointment } from "@dental/shared";
import { WaitlistMatchesBlock } from "../waitlist/WaitlistMatchesBlock";
import { DenteButton } from "../../ui";

export interface AppointmentCardWaitlistRecoveryProps {
	appointment: Appointment;
	onOpenSmartRecovery: () => void;
}

export function AppointmentCardWaitlistRecovery({
	appointment,
	onOpenSmartRecovery,
}: AppointmentCardWaitlistRecoveryProps) {
	if (
		!(
			(appointment?.status === "cancelled" || appointment?.status === "no_show") &&
			appointment?.startsAt &&
			new Date(appointment.startsAt).getTime() > Date.now()
		)
	) {
		return null;
	}

	return (
		<div
			style={{
				marginTop: 4,
				padding: "8px 10px",
				borderRadius: 10,
				border: "1px solid var(--line)",
				background: "var(--paper-soft)",
			}}
			data-testid="appointment-card-waitlist-matches"
		>
			<div className="flex items-center justify-between gap-1.5 mb-2 flex-wrap">
				<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1">
					<Zap className="w-3.5 h-3.5 text-[var(--teal-text)]" />
					<span>Окно свободно</span>
				</span>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						onOpenSmartRecovery();
					}}
					className="border-[var(--primary)]/30 bg-[var(--primary-soft)] font-semibold text-[var(--primary-text)] hover:bg-[var(--primary)] hover:text-[var(--primary-fg)]"
					data-testid="smart-slot-recovery-open-btn"
				>
					Умный подбор
				</DenteButton>
			</div>
			<WaitlistMatchesBlock appointmentId={appointment.id} compact />
		</div>
	);
}

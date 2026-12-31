import React from "react";
import type { Appointment } from "@dental/shared";
import { Clock, FastForward } from "lucide-react";
import { DenteButton } from "../../ui";

interface GridAppointmentHudTimeAdjustersProps {
	appointment: Appointment;
	onAdjustDuration: (appt: Appointment, deltaMinutes: number) => void;
	onShiftLateness: (appt: Appointment, deltaMinutes: number) => void;
}

export function GridAppointmentHudTimeAdjusters({
	appointment: a,
	onAdjustDuration,
	onShiftLateness,
}: GridAppointmentHudTimeAdjustersProps) {
	return (
		<div className="space-y-1.5 pt-1 border-t border-[var(--line)]">
			<span className="block text-[11px] font-semibold text-[var(--ink-muted)]">
				Корректировка времени
			</span>
			<div className="flex items-center gap-1.5 flex-wrap">
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hover-duration-plus-15-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onAdjustDuration(a, 15);
					}}
					className="flex-1 px-1.5"
					title="Продлить приём на 15 минут"
					leftIcon={<Clock />}
				>
					+15
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hover-duration-plus-30-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onAdjustDuration(a, 30);
					}}
					className="flex-1 px-1.5"
					title="Продлить приём на 30 минут"
					leftIcon={<Clock />}
				>
					+30
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hover-duration-minus-15-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onAdjustDuration(a, -15);
					}}
					className="flex-1 px-1.5"
					title="Сократить приём на 15 минут"
					leftIcon={<Clock />}
				>
					-15
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hover-shift-late-15-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onShiftLateness(a, 15);
					}}
					className="shrink-0 bg-[var(--warn-bg)] border-[var(--warn-fg)]/70 text-[var(--warn-fg)] max-md:min-h-[44px]"
					title="Пациент опаздывает: сдвинуть начало на 15 минут вперед"
					leftIcon={<FastForward />}
				>
					Опаздывает
				</DenteButton>
			</div>
		</div>
	);
}

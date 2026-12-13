import React from "react";
import { Clock, FastForward } from "lucide-react";
import type { Appointment } from "@dental/shared";
import { showRollbackToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

interface Props {
	appointment: Appointment;
	onCloseMenu: () => void;
	onAdjustDuration: (appt: Appointment, deltaMinutes: number) => void;
	onShiftLateness: (appt: Appointment, deltaMinutes: number) => void;
}

export const GridAppointmentRescheduleDuration: React.FC<Props> = ({
	appointment: a,
	onCloseMenu,
	onAdjustDuration,
	onShiftLateness,
}) => {
	const handleAdjust = (delta: number) => {
		onAdjustDuration(a, delta);
		onCloseMenu();
		showRollbackToast(`Длительность изменена на ${delta > 0 ? "+" : ""}${delta} мин`, () => {
			onAdjustDuration(a, -delta);
		}, 5000, "Вернуть");
	};

	const handleLateness = (delta: number) => {
		onShiftLateness(a, delta);
		onCloseMenu();
		showRollbackToast(`Время визита сдвинуто на +${delta} мин (опоздание)`, () => {
			onShiftLateness(a, -delta);
		}, 5000, "Вернуть");
	};

	return (
		<>
			<div className="border-t border-[var(--line)] pt-1 space-y-0.5">
				<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
					Длительность
				</div>
				<div className="grid grid-cols-3 gap-1 px-1">
					{[
						{ delta: 15, label: "+15 мин", testId: `menu-duration-plus-15-${a.id}` },
						{ delta: 30, label: "+30 мин", testId: `menu-duration-plus-30-${a.id}` },
						{ delta: -15, label: "-15 мин", testId: `menu-duration-minus-15-${a.id}` },
					].map((item) => (
						<DenteButton
							key={item.label}
							variant="secondary"
							size="sm"
							data-testid={item.testId}
							onClick={() => handleAdjust(item.delta)}
							className="px-1.5"
							title={item.label}
							leftIcon={<Clock />}
						>
							{item.label}
						</DenteButton>
					))}
				</div>
			</div>
			<div className="border-t border-[var(--line)] pt-1 space-y-0.5">
				<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
					Опоздание
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					data-testid={`menu-shift-late-15-${a.id}`}
					onClick={() => handleLateness(15)}
					className="justify-start text-amber-700 dark:text-amber-300 font-semibold"
					title="Сдвинуть на +15 мин (опоздание)"
					leftIcon={<FastForward />}
				>
					Сдвинуть на +15 мин (опоздание)
				</DenteButton>
			</div>
		</>
	);
};

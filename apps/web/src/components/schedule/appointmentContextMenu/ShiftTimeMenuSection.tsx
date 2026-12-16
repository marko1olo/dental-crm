import React from "react";
import { DenteButton } from "../../ui";

export function ShiftTimeMenuSection({
	isQuickStatusUpdating,
	handleShiftAppointmentTime,
	onClose,
}: {
	isQuickStatusUpdating: boolean;
	handleShiftAppointmentTime: (minutes: number) => Promise<void> | void;
	onClose: () => void;
}) {
	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-t border-[var(--line)] mt-1 pt-1">
				Опоздание (сдвиг времени)
			</div>
			<div className="grid grid-cols-3 gap-1 px-1 py-0.5">
				{[15, 30, 45].map((m) => (
					<DenteButton
						key={m}
						type="button"
						variant="secondary"
						size="sm"
						disabled={isQuickStatusUpdating}
						onClick={() => {
							onClose();
							void handleShiftAppointmentTime(m);
						}}
						className="px-1.5 font-bold disabled:opacity-40"
						title={`Сдвинуть на +${m} минут`}
					>
						+{m}м
					</DenteButton>
				))}
			</div>
		</>
	);
}

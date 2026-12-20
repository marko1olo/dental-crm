import React from "react";
import { Calendar, CreditCard, Zap } from "lucide-react";
import { DenteButton } from "../../ui";

export interface DoctorKickoffActionsProps {
	readonly appointmentsCount?: number | undefined;
	readonly isShiftOpen?: boolean | undefined;
	readonly isCashReady?: boolean | undefined;
	readonly onToggleShift?: (() => void) | undefined;
	readonly onOpenSchedule?: (() => void) | undefined;
	readonly onOpenCheckout?: (() => void) | undefined;
}

export function DoctorKickoffActions({
	appointmentsCount = 0,
	isShiftOpen = true,
	isCashReady = true,
	onToggleShift,
	onOpenSchedule,
	onOpenCheckout,
}: DoctorKickoffActionsProps) {
	return (
		<div className="doctor-kickoff-actions">
			{onToggleShift && (
				<DenteButton
					type="button"
					variant={isShiftOpen ? "secondary" : "primary"}
					size="md"
					clinicalAutonomy
					onClick={onToggleShift}
					className={`kickoff-action-btn max-md:min-h-[44px] ${isShiftOpen ? "btn-shift-active" : "btn-shift-open"}`}
					title={
						isShiftOpen
							? "Рабочая смена врача активна (нажмите для завершения)"
							: "Открыть смену врача"
					}
					leftIcon={<Zap size={15} aria-hidden="true" />}
				>
					<span>{isShiftOpen ? "Смена открыта" : "Открыть смену"}</span>
				</DenteButton>
			)}

			{onOpenSchedule && (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					clinicalAutonomy
					onClick={onOpenSchedule}
					className="kickoff-action-btn max-md:min-h-[44px]"
					title="Перейти к расписанию на сегодня"
					leftIcon={<Calendar size={15} aria-hidden="true" />}
				>
					<span>Расписание ({appointmentsCount})</span>
				</DenteButton>
			)}

			{onOpenCheckout && (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					clinicalAutonomy
					onClick={onOpenCheckout}
					className="kickoff-action-btn max-md:min-h-[44px]"
					title="Перейти к кассе клиники"
					leftIcon={<CreditCard size={15} aria-hidden="true" />}
				>
					<span>{isCashReady ? "Касса готова" : "Касса"}</span>
				</DenteButton>
			)}
		</div>
	);
}

import React from "react";
import type { Appointment, AppointmentStatus } from "@dental/shared";
import { CheckCircle2, User, UserCheck, UserX } from "lucide-react";
import { DenteButton } from "../../ui";

interface GridAppointmentHudStatusActionsProps {
	appointment: Appointment;
	onQuickStatusChange?: ((id: string, status: AppointmentStatus) => void) | undefined;
}

export function GridAppointmentHudStatusActions({
	appointment: a,
	onQuickStatusChange,
}: GridAppointmentHudStatusActionsProps) {
	if (!onQuickStatusChange) return null;

	return (
		<div className="space-y-1.5 pt-1 border-t border-[var(--line)]">
			<span className="block text-[11px] font-semibold text-[var(--ink-muted)]">
				Сменить статус
			</span>
			<div className="grid grid-cols-2 gap-1.5">
				{a.status !== "in_treatment" && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							onQuickStatusChange(a.id, "in_treatment");
						}}
						leftIcon={<UserCheck />}
					>
						В кресле
					</DenteButton>
				)}
				{a.status !== "completed" && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							onQuickStatusChange(a.id, "completed");
						}}
						leftIcon={<CheckCircle2 />}
					>
						Завершён
					</DenteButton>
				)}
				{a.status !== "arrived" && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							onQuickStatusChange(a.id, "arrived");
						}}
						leftIcon={<User />}
					>
						Прибыл
					</DenteButton>
				)}
				{a.status !== "no_show" && (
					<DenteButton
						variant="destructive"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							onQuickStatusChange(a.id, "no_show");
						}}
						leftIcon={<UserX />}
					>
						Неявка
					</DenteButton>
				)}
			</div>
		</div>
	);
}

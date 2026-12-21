import { CreditCard } from "lucide-react";
import React from "react";
import { DenteBadge } from "../../ui";

export function AppointmentBalanceBadge({
	balance,
}: {
	balance: number | null;
}) {
	if (balance === null) return null;
	if (balance < 0) {
		const absFormatted = Math.abs(balance).toLocaleString("ru-RU");
		return (
			<span
				title={`Задолженность пациента: ${absFormatted} ₽`}
				data-testid="appointment-debt-badge"
				className="inline-flex shrink-0"
			>
				<DenteBadge
					tone="danger"
					icon={<CreditCard className="w-3 h-3 shrink-0" />}
					className="tabular-nums bg-rose-500/15 border-rose-500/35"
				>
					Долг: {absFormatted} ₽
				</DenteBadge>
			</span>
		);
	}
	if (balance > 0) {
		const formatted = balance.toLocaleString("ru-RU");
		return (
			<span
				title={`Аванс/депозит пациента: ${formatted} ₽`}
				className="inline-flex shrink-0"
			>
				<DenteBadge
					tone="success"
					className="tabular-nums bg-emerald-500/15 border-emerald-500/35"
				>
					Аванс: {formatted} ₽
				</DenteBadge>
			</span>
		);
	}
	return null;
}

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
					icon={<CreditCard className="w-3 h-3 text-current shrink-0" />}
					className="tabular-nums border-[var(--bad-line)]"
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
					className="tabular-nums border-[var(--ok-border)]"
				>
					Аванс: {formatted} ₽
				</DenteBadge>
			</span>
		);
	}
	return null;
}

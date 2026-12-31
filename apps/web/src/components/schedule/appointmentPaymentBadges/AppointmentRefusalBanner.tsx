import type { Appointment } from "@dental/shared";
import { APPOINTMENT_REFUSAL_REASONS_CATALOG } from "@dental/shared";
import React from "react";
import { DenteButton } from "../../ui";

export function AppointmentRefusalBanner({
	appointment,
	isQuickStatusUpdating,
	appointmentHasOpenVisit,
	onQuickStatusChange,
}: {
	appointment: Appointment;
	isQuickStatusUpdating: boolean;
	appointmentHasOpenVisit: boolean;
	onQuickStatusChange: (
		status: Appointment["status"],
		noteAppend?: string,
	) => Promise<void>;
}) {
	if (
		appointment?.status !== "cancelled" &&
		appointment?.status !== "no_show"
	) {
		return null;
	}

	const text = `${appointment.reason || ""} ${appointment.comment || ""}`;
	const match = text.match(/\[Отмена: ([^\]]+)\]/);
	const hasReason = /\[Отмена: [^\]]+\]/.test(text);

	return (
		<div
			className={`mt-1.5 p-2 rounded-xl border text-xs flex flex-col gap-1.5 ${
				appointment.status === "cancelled"
					? "border-[var(--bad-line)] bg-[var(--bad-bg)] text-[var(--ink)]"
					: "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--ink)]"
			}`}
			data-testid="appointment-card-refusal-banner"
		>
			<div className="flex items-center justify-between gap-1 flex-wrap">
				<span
					className={`font-semibold text-xs ${
						appointment.status === "cancelled"
							? "text-[var(--bad-fg)]"
							: "text-[var(--warn-fg)]"
					}`}
				>
					{appointment.status === "cancelled"
						? "Запись отменена"
						: "Пациент не явился"}
				</span>
				{match && match[1] && (
					<span
						className={`font-medium text-xs bg-[var(--paper)] px-1.5 py-0.5 rounded-md border ${
							appointment.status === "cancelled"
								? "text-[var(--bad-fg)] border-[var(--bad-line)]"
								: "text-[var(--warn-fg)] border-[var(--warn-border)]"
						}`}
					>
						{match[1]}
					</span>
				)}
			</div>
			{!hasReason && (
				<div
					className="flex flex-wrap gap-1 mt-0.5"
					data-testid="appointment-card-refusal-chips"
				>
					<span className="text-[11px] text-[var(--muted)] w-full">
						Причина отказа:
					</span>
					{APPOINTMENT_REFUSAL_REASONS_CATALOG.slice(0, 4).map((refuse) => (
						<DenteButton
							key={refuse.code}
							type="button"
							variant="secondary"
							size="sm"
							disabled={isQuickStatusUpdating || appointmentHasOpenVisit}
							className={`active:scale-95 ${
								appointment.status === "cancelled"
									? "hover:border-[var(--bad-line)]! hover:bg-[var(--bad-bg)]!"
									: "hover:border-[var(--warn-border)]! hover:bg-[var(--warn-bg)]!"
							}`}
							data-testid={`appointment-card-refusal-chip-${refuse.code}`}
							onClick={(e) => {
								e.stopPropagation();
								const statusToSet =
									appointment.status === "no_show" ? "no_show" : "cancelled";
								void onQuickStatusChange(
									statusToSet,
									`[Отмена: ${refuse.nameRu}]`,
								);
							}}
						>
							{refuse.nameRu}
						</DenteButton>
					))}
				</div>
			)}
		</div>
	);
}

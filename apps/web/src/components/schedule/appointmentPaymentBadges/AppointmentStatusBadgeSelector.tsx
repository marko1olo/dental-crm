import { appointmentStatusSchema, type Appointment } from "@dental/shared";
import { Check } from "lucide-react";
import React, { useMemo } from "react";
import { DenteSelect } from "../../ui";

export interface AppointmentStatusBadgeSelectorProps {
	appointmentId: string;
	displayStatus: Appointment["status"];
	appointmentLabels?: Record<Appointment["status"], string> | undefined;
	isQuickStatusUpdating: boolean;
	isLocked: boolean;
	compactMicro?: boolean | undefined;
	onStatusChange: (newStatus: Appointment["status"]) => void;
}

export function AppointmentStatusBadgeSelector({
	appointmentId,
	displayStatus,
	appointmentLabels,
	isQuickStatusUpdating,
	isLocked,
	compactMicro = false,
	onStatusChange,
}: AppointmentStatusBadgeSelectorProps) {
	const statusOptions = useMemo(() => {
		const opts: Array<{ value: string; label: string; disabled?: boolean }> = [];
		for (const rawKey of Object.keys(appointmentLabels ?? {})) {
			const parsed = appointmentStatusSchema.safeParse(rawKey);
			if (!parsed.success) continue;
			const status = parsed.data;
			const rawLabel = appointmentLabels?.[status] ?? status;
			const normalizedLabel =
				rawLabel === "Подтвержден"
					? "Подтверждён"
					: rawLabel === "Отменен"
						? "Отменён"
						: rawLabel;
			opts.push({
				value: status,
				label: normalizedLabel,
				disabled: isLocked,
			});
		}
		return opts;
	}, [appointmentLabels, isLocked]);

	return (
		<span
			className={`inline-flex bg-[var(--paper)] shrink-0 ${
				compactMicro ? "rounded-md" : "rounded-xl"
			}`}
		>
			<div
				className={`appointment-status-badge-selector relative inline-flex items-center gap-1 ${
					compactMicro
						? "h-7 min-h-[28px] max-h-7 px-1.5 py-0 rounded-md text-[11px]"
						: "min-h-[44px] md:min-h-0 md:h-8 px-2 py-0.5 rounded-xl text-xs"
				} font-bold border transition-colors shrink-0 ${
					displayStatus === "in_treatment"
						? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)] font-black"
						: displayStatus === "confirmed"
							? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]"
							: displayStatus === "arrived"
								? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)] font-black"
								: displayStatus === "completed"
									? "bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line-strong)]"
									: displayStatus === "cancelled" || displayStatus === "no_show"
										? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"
										: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]"
				}`}
				data-testid={`appointment-status-badge-${appointmentId}`}
				onClick={(e) => e.stopPropagation()}
			>
				{displayStatus === "in_treatment" ? (
					<span
						className="w-1.5 h-1.5 rounded-full bg-[var(--ok-fg)] shrink-0"
						aria-hidden="true"
					/>
				) : displayStatus === "completed" ? (
					<Check
						size={compactMicro ? 11 : 12}
						className="shrink-0 text-current"
						aria-hidden="true"
					/>
				) : (
					<span
						className={`w-1.5 h-1.5 rounded-full shrink-0 ${
							displayStatus === "confirmed"
								? "bg-[var(--primary-text)]"
								: displayStatus === "arrived"
									? "bg-[var(--warn-fg)]"
									: displayStatus === "cancelled" || displayStatus === "no_show"
										? "bg-[var(--bad-fg)]"
										: displayStatus === "planned"
											? "bg-[var(--info-fg)]"
											: "bg-[var(--line-strong)]"
						}`}
						aria-hidden="true"
					/>
				)}
				<DenteSelect
					value={displayStatus}
					options={statusOptions}
					disabled={isQuickStatusUpdating || isLocked}
					onChange={(val) => {
						const parsed = appointmentStatusSchema.safeParse(val);
						if (parsed.success) {
							onStatusChange(parsed.data);
						}
					}}
					ariaLabel="Изменить статус приёма"
					className={`[&_button]:border-0 [&_button]:bg-transparent [&_button]:shadow-none [&_button]:text-current [&_button]:font-bold [&_button]:px-0.5 ${
						compactMicro
							? "[&_button]:h-5 [&_button]:min-h-[20px] [&_button]:text-[11px]"
							: "[&_button]:min-h-[44px] md:[&_button]:h-7 md:[&_button]:min-h-[28px] [&_button]:text-xs"
					}`}
				/>
			</div>
		</span>
	);
}

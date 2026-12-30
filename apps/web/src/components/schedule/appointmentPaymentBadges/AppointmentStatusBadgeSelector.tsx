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
		<div
			className={`appointment-status-badge-selector relative inline-flex items-center gap-1 ${
				compactMicro
					? "h-6 min-h-[24px] max-h-6 px-1.5 py-0 rounded-md text-[11px]"
					: "min-h-[44px] sm:min-h-0 sm:h-8 px-2 py-0.5 rounded-xl text-xs"
			} font-bold border transition-colors shrink-0 ${
				displayStatus === "in_treatment"
					? "bg-emerald-500/20 text-emerald-900 dark:text-emerald-200 border-emerald-500/60 font-black"
					: displayStatus === "confirmed"
						? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]"
						: displayStatus === "arrived"
							? "bg-amber-500/20 text-amber-900 dark:text-amber-100 border-amber-500/40 font-black"
							: displayStatus === "completed"
								? "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30"
								: displayStatus === "cancelled" || displayStatus === "no_show"
									? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40"
									: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30"
			}`}
			data-testid={`appointment-status-badge-${appointmentId}`}
			onClick={(e) => e.stopPropagation()}
		>
			{displayStatus === "in_treatment" ? (
				<span
					className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping shrink-0"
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
							? "bg-[var(--primary)]"
							: displayStatus === "arrived"
								? "bg-amber-500"
								: displayStatus === "cancelled" || displayStatus === "no_show"
									? "bg-rose-500"
									: displayStatus === "planned"
										? "bg-blue-500"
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
				ariaLabel="Изменить статус приема"
				className={`[&_button]:border-0 [&_button]:bg-transparent [&_button]:shadow-none [&_button]:text-current [&_button]:font-bold [&_button]:px-0.5 ${
					compactMicro
						? "[&_button]:h-5 [&_button]:min-h-[20px] [&_button]:text-[11px]"
						: "[&_button]:h-7 [&_button]:min-h-[28px] [&_button]:text-xs"
				}`}
			/>
		</div>
	);
}

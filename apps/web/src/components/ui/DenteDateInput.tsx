import React, { useId } from "react";
import { Calendar, Clock } from "lucide-react";
import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { hasExplicitBaseWidth } from "./DenteInput";
import "./uiPrimitives.css";

export type DenteDateInputMode = "date" | "time" | "datetime-local";

export interface DenteDateInputProps
	extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "size"> {
	readonly mode?: DenteDateInputMode | undefined;
	readonly value?: string | undefined;
	readonly onChange: (value: string) => void;
	readonly clinicTimezone?: string | undefined;
	readonly label?: string | undefined;
	readonly hint?: string | undefined;
	readonly error?: string | undefined;
	readonly showQuickToday?: boolean | undefined;
	readonly todayLabel?: string | undefined;
	readonly hideRuOverlay?: boolean | undefined;
	readonly containerClassName?: string | undefined;
}

/**
 * Formats an instant strictly in `clinicTimezone` (or local machine TZ when omitted),
 * never using raw UTC `.toISOString().slice(0, 10)` which shifts calendar days around midnight.
 */
export function formatInstantForDateInput(
	instant: Date | string | number,
	clinicTimezone?: string | null,
	mode: DenteDateInputMode = "date",
): string {
	const d = instant instanceof Date ? instant : new Date(instant);
	if (Number.isNaN(d.getTime())) return "";

	const dateKey = formatDateKeyInTimeZone(d, clinicTimezone);
	if (mode === "date") {
		return dateKey;
	}

	const trimmedTz = clinicTimezone?.trim();
	let hour = String(d.getHours()).padStart(2, "0");
	let minute = String(d.getMinutes()).padStart(2, "0");
	if (trimmedTz) {
		const validTz = resolveValidIanaTimeZone(trimmedTz, "");
		if (validTz) {
			const parts = new Intl.DateTimeFormat("en-CA", {
				timeZone: validTz,
				hour: "2-digit",
				minute: "2-digit",
				hour12: false,
			}).formatToParts(d);
			const rawHour = parts.find((p) => p.type === "hour")?.value ?? hour;
			hour = rawHour === "24" ? "00" : rawHour.padStart(2, "0");
			minute = (parts.find((p) => p.type === "minute")?.value ?? minute).padStart(2, "0");
		}
	}

	if (mode === "time") {
		return `${hour}:${minute}`;
	}
	return `${dateKey}T${hour}:${minute}`;
}

export function formatIsoDateKeyRu(value?: string | null): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
	return trimmed.split("-").reverse().join(".");
}

export function getTodayForDateInput(
	clinicTimezone?: string | null,
	mode: DenteDateInputMode = "date",
): string {
	return formatInstantForDateInput(new Date(), clinicTimezone, mode);
}

/**
 * Clinic-timezone-safe date / time / datetime-local input primitive.
 */
export const DenteDateInput = React.forwardRef<HTMLInputElement, DenteDateInputProps>(
	function DenteDateInput(
		{
			mode = "date",
			value,
			onChange,
			clinicTimezone,
			label,
			hint,
			error,
			showQuickToday = false,
			todayLabel,
			disabled = false,
			hideRuOverlay = false,
			id: externalId,
			containerClassName = "",
			className = "",
			...rest
		},
		ref,
	) {
		const autoId = useId();
		const inputId = externalId || autoId;
		const metaId = useId();

		const quickText = todayLabel ?? (mode === "date" ? "Сегодня" : "Сейчас");
		const wrapperWidthClass = hasExplicitBaseWidth(containerClassName) ? "" : "w-full";
		const safeValue = typeof value === "string" ? value : "";
		const formattedRuDate = mode === "date" && !hideRuOverlay ? formatIsoDateKeyRu(safeValue) : null;
		const ruDateOverlay = mode === "date" && !hideRuOverlay ? (formattedRuDate ?? "ДД.ММ.ГГГГ") : null;
		const isEmptyDateOverlay = mode === "date" && !hideRuOverlay && formattedRuDate === null;

		return (
			<div className={`flex flex-col gap-1.5 min-w-0 ${wrapperWidthClass} ${containerClassName}`.replace(/\s+/g, " ").trim()}>
				{label || showQuickToday ? (
					<div className="flex items-center justify-between gap-2 min-w-0">
						{label ? (
							<label
								htmlFor={inputId}
								className="text-xs font-medium leading-4 text-[var(--ink-2)] truncate"
							>
								{label}
							</label>
						) : (
							<span />
						)}
						{showQuickToday && !disabled ? (
							<button
								type="button"
								onClick={() => onChange(getTodayForDateInput(clinicTimezone, mode))}
								className="dente-ui-control appearance-none border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] px-2 h-6 max-md:min-h-[44px] max-md:h-11 max-md:px-3 rounded-md text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)] cursor-pointer shrink-0"
							>
								{quickText}
							</button>
						) : null}
					</div>
				) : null}

				<div className="relative flex items-center min-w-0 w-full">
					<input
						ref={ref}
						id={inputId}
						type={mode}
						value={safeValue}
						disabled={disabled}
						aria-invalid={error ? "true" : undefined}
						aria-describedby={error || hint ? metaId : undefined}
						onChange={(e) => onChange(e.target.value)}
						className={[
							"dente-date-input box-border font-[inherit] font-mono tabular-nums w-full min-w-0 h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] pl-3 pr-10",
							"rounded-lg max-md:rounded-xl border bg-[var(--paper-soft)] text-sm leading-5",
							ruDateOverlay ? "dente-date-input--ru-overlay text-transparent" : "text-[var(--ink)]",
							"transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20",
							error
								? "border-[var(--bad-fg)] focus:border-[var(--bad-fg)]"
								: "border-[var(--line)] focus:border-[var(--primary)]",
							"disabled:opacity-50 disabled:cursor-not-allowed",
							className,
						]
							.filter(Boolean)
							.join(" ")}
						{...rest}
					/>
					{ruDateOverlay ? (
						<span
							aria-hidden="true"
							data-testid="dente-date-ru-display"
							className={[
								"dente-date-ru-display pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono tabular-nums text-sm leading-5 whitespace-nowrap",
								isEmptyDateOverlay ? "text-[var(--ink-muted)]" : "text-[var(--ink)]",
							].join(" ")}
						>
							{ruDateOverlay}
						</span>
					) : null}
					<span
						aria-hidden="true"
						className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 inline-flex items-center justify-center text-[var(--ink-muted)]"
					>
						{mode === "time" ? (
							<Clock className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						) : (
							<Calendar className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						)}
					</span>
				</div>

				{error ? (
					<p id={metaId} className="m-0 text-xs leading-4 text-[var(--bad-fg)]">
						{error}
					</p>
				) : hint ? (
					<p id={metaId} className="m-0 text-xs leading-4 text-[var(--ink-muted)]">
						{hint}
					</p>
				) : null}
			</div>
		);
	},
);

import React, { useId } from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import "./uiPrimitives.css";

export interface DenteSliderProps {
	readonly value: number;
	readonly onChange: (value: number) => void;
	readonly min?: number | undefined;
	readonly max?: number | undefined;
	readonly step?: number | undefined;
	readonly label?: string | undefined;
	readonly unit?: string | undefined;
	readonly locale?: string | undefined;
	readonly formatValue?: ((value: number) => string) | undefined;
	readonly showValueBadge?: boolean | undefined;
	readonly showMinMax?: boolean | undefined;
	readonly hint?: string | undefined;
	readonly error?: string | undefined;
	readonly disabled?: boolean | undefined;
	readonly id?: string | undefined;
	readonly testId?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

/**
 * Accessible range slider for radiology W/L, audio volume, and zoom controls.
 * Renders a 44px mobile touch target under <=768px / html.mobile-touch-shell without (pointer: coarse).
 */
export const DenteSlider: React.FC<DenteSliderProps> = ({
	value,
	onChange,
	min = 0,
	max = 100,
	step = 1,
	label,
	unit = "",
	locale,
	formatValue,
	showValueBadge = true,
	showMinMax = false,
	hint,
	error,
	disabled = false,
	id: externalId,
	testId,
	ariaLabel,
	className = "",
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveLocale = locale?.trim() || clinicLocale.staffUiLocale;
	const autoId = useId();
	const sliderId = externalId || autoId;
	const metaId = useId();

	const safeMin = Number.isFinite(min) ? min : 0;
	const safeMax = Number.isFinite(max) && max > safeMin ? max : safeMin + 100;
	const clampedVal = Number.isFinite(value)
		? Math.min(safeMax, Math.max(safeMin, value))
		: safeMin;
	const fillPct = ((clampedVal - safeMin) / (safeMax - safeMin)) * 100;

	const formattedValue = formatValue
		? formatValue(clampedVal)
		: `${clampedVal.toLocaleString(effectiveLocale)}${unit ? ` ${unit}` : ""}`;

	return (
		<div className={`flex flex-col gap-1.5 min-w-0 w-full ${className}`}>
			{label || showValueBadge ? (
				<div className="flex items-center justify-between gap-2 min-w-0">
					{label ? (
						<label
							htmlFor={sliderId}
							className="text-xs font-medium leading-4 text-[var(--ink-2)] truncate"
						>
							{label}
						</label>
					) : (
						<span />
					)}
					{showValueBadge ? (
						<span className="inline-flex items-center h-6 px-2 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-sans tabular-nums font-medium text-[var(--ink)] shrink-0">
							{formattedValue}
						</span>
					) : null}
				</div>
			) : null}

			<div className="flex items-center min-w-0 w-full">
				<input
					id={sliderId}
					data-testid={testId}
					type="range"
					min={safeMin}
					max={safeMax}
					step={step}
					value={clampedVal}
					disabled={disabled}
					aria-label={!label ? ariaLabel ?? "Регулятор значения" : undefined}
					aria-valuetext={formattedValue}
					aria-describedby={error || hint ? metaId : undefined}
					onChange={(e) => {
						const next = Number(e.target.value);
						if (Number.isFinite(next)) {
							onChange(next);
						}
					}}
					style={{
						"--dente-slider-pct": `${fillPct.toFixed(1)}%`,
					} as React.CSSProperties}
					className="dente-slider-input"
				/>
			</div>

			{showMinMax ? (
				<div className="flex items-center justify-between text-[11px] leading-4 font-sans tabular-nums text-[var(--ink-muted)]">
					<span>{`${safeMin.toLocaleString(effectiveLocale)}${unit ? ` ${unit}` : ""}`}</span>
					<span>{`${safeMax.toLocaleString(effectiveLocale)}${unit ? ` ${unit}` : ""}`}</span>
				</div>
			) : null}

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
};

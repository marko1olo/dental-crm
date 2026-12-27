import React, { useId } from "react";
import "./uiPrimitives.css";

export interface DenteSwitchProps {
	readonly checked: boolean;
	readonly onCheckedChange: (checked: boolean) => void;
	readonly label?: React.ReactNode | undefined;
	readonly description?: string | undefined;
	readonly disabled?: boolean | undefined;
	readonly size?: "sm" | "md" | undefined;
	readonly id?: string | undefined;
	readonly testId?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

/**
 * Accessible toggle switch (`role="switch"`, `aria-checked`) with >=44px mobile touch area
 * and clean Light/Dark contrast on semantic tokens.
 */
export const DenteSwitch: React.FC<DenteSwitchProps> = ({
	checked,
	onCheckedChange,
	label,
	description,
	disabled = false,
	size = "md",
	id: externalId,
	testId,
	ariaLabel,
	className = "",
}) => {
	const autoId = useId();
	const switchId = externalId || autoId;
	const labelId = useId();
	const descId = useId();

	const trackSizeClass = size === "sm" ? "w-9 h-5" : "w-11 h-6";
	const thumbSizeClass = size === "sm" ? "w-4 h-4" : "w-5 h-5";
	const thumbTranslateClass =
		size === "sm"
			? checked
				? "translate-x-4"
				: "translate-x-0.5"
			: checked
				? "translate-x-5"
				: "translate-x-0.5";

	const toggle = () => {
		if (!disabled) {
			onCheckedChange(!checked);
		}
	};

	const switchButton = (
		<button
			id={switchId}
			type="button"
			role="switch"
			aria-checked={checked}
			aria-labelledby={label ? labelId : undefined}
			aria-label={!label ? ariaLabel ?? "Переключатель" : undefined}
			aria-describedby={description ? descId : undefined}
			data-testid={testId}
			disabled={disabled}
			onClick={toggle}
			className="dente-ui-control appearance-none relative inline-flex items-center justify-center shrink-0 bg-transparent border-0 p-0 cursor-pointer min-h-[28px] disabled:opacity-100 disabled:cursor-not-allowed max-md:min-w-[44px] max-md:min-h-[44px]"
		>
			<span
				aria-hidden="true"
				className={[
					"relative inline-flex items-center shrink-0 rounded-full border transition-colors duration-150",
					trackSizeClass,
					checked
						? "bg-[var(--primary)] border-[var(--primary)]"
						: disabled
							? "bg-[var(--paper)] border-[var(--muted)]"
							: "bg-[var(--paper-soft)] border-[var(--muted)]",
				].join(" ")}
			>
				<span
					className={[
						"pointer-events-none inline-block rounded-full shadow-xs transition-transform duration-150",
						checked ? "bg-[var(--switch-thumb)]" : "bg-[var(--muted)]",
						thumbSizeClass,
						thumbTranslateClass,
					].join(" ")}
				/>
			</span>
		</button>
	);

	if (!label && !description) {
		return (
			<span className={`inline-flex items-center justify-center ${className}`.trim()}>
				{switchButton}
			</span>
		);
	}

	return (
		<div
			className={[
				"flex items-center justify-between gap-3 min-w-0 max-md:min-h-[44px] py-1",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<label
				htmlFor={switchId}
				id={labelId}
				className={`min-w-0 flex-1 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
			>
				{label ? (
					<span
						className={`block text-sm leading-5 font-medium break-words ${disabled ? "text-[var(--ink-muted)]" : "text-[var(--ink)]"}`}
					>
						{label}
					</span>
				) : null}
				{description ? (
					<span
						id={descId}
						className="block text-xs leading-4 text-[var(--ink-muted)] mt-0.5 break-words"
					>
						{description}
					</span>
				) : null}
			</label>
			<span className="inline-flex items-center justify-center shrink-0 max-md:min-w-[44px] max-md:min-h-[44px]">
				{switchButton}
			</span>
		</div>
	);
};

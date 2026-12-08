import React, { useId, useRef } from "react";
import "./uiPrimitives.css";

export interface DenteRadioOption<T extends string = string> {
	readonly value: T;
	readonly label: string;
	readonly description?: string | undefined;
	readonly badge?: React.ReactNode | undefined;
	readonly disabled?: boolean | undefined;
	readonly testId?: string | undefined;
}

export interface DenteRadioGroupProps<T extends string = string> {
	readonly options: readonly DenteRadioOption<T>[];
	readonly value: T;
	readonly onChange: (value: T) => void;
	readonly label?: string | undefined;
	readonly hint?: string | undefined;
	readonly error?: string | undefined;
	readonly variant?: "inline" | "card" | undefined;
	readonly orientation?: "vertical" | "horizontal" | undefined;
	readonly name?: string | undefined;
	readonly disabled?: boolean | undefined;
	readonly className?: string | undefined;
}

/**
 * Accessible radio group (`role="radiogroup"`) supporting compact inline and card options,
 * arrow-key navigation, and 44px mobile touch targets without Primary CTA color spam.
 */
export function DenteRadioGroup<T extends string = string>({
	options,
	value,
	onChange,
	label,
	hint,
	error,
	variant = "inline",
	orientation = "vertical",
	name,
	disabled = false,
	className = "",
}: DenteRadioGroupProps<T>): React.ReactElement {
	const autoName = useId();
	const groupLabelId = useId();
	const metaId = useId();
	const radioRefs = useRef<Array<HTMLInputElement | null>>([]);
	const groupName = name || `dente-radio-${autoName}`;

	const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>, currentIndex: number) => {
		const enabledIndices = options
			.map((opt, idx) => (opt.disabled || disabled ? -1 : idx))
			.filter((idx) => idx >= 0);
		if (enabledIndices.length === 0) return;

		const currentPos = enabledIndices.indexOf(currentIndex);
		let nextIndex: number | undefined;
		if (event.key === "ArrowDown" || event.key === "ArrowRight") {
			nextIndex = enabledIndices[(currentPos + 1) % enabledIndices.length];
		} else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
			nextIndex = enabledIndices[(currentPos - 1 + enabledIndices.length) % enabledIndices.length];
		}
		if (nextIndex === undefined) return;

		const targetOpt = options[nextIndex];
		if (!targetOpt) return;
		event.preventDefault();
		onChange(targetOpt.value);
		radioRefs.current[nextIndex]?.focus();
	};

	const layoutClass =
		orientation === "horizontal"
			? "flex flex-wrap items-stretch gap-2"
			: "flex flex-col gap-2";

	return (
		<div
			role="radiogroup"
			aria-labelledby={label ? groupLabelId : undefined}
			aria-describedby={error || hint ? metaId : undefined}
			className={`flex flex-col gap-1.5 min-w-0 w-full ${className}`}
		>
			{label ? (
				<span
					id={groupLabelId}
					className="text-xs font-medium leading-4 text-[var(--ink-2)]"
				>
					{label}
				</span>
			) : null}

			<div className={layoutClass}>
				{options.map((opt, idx) => {
					const isSelected = opt.value === value;
					const isDisabled = disabled || Boolean(opt.disabled);
					const optionId = `${groupName}-${idx}`;

					return (
						<label
							key={opt.value}
							htmlFor={optionId}
							data-testid={opt.testId}
							className={[
								"group relative flex items-start gap-2.5 min-w-0 select-none transition-colors",
								"max-md:min-h-[44px]",
								isDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
								variant === "card"
									? [
											"p-3 rounded-xl border",
											orientation === "horizontal" ? "flex-1 min-w-[160px]" : "w-full",
											isSelected
												? "bg-[var(--teal-surface)] border-[var(--primary)]"
												: "bg-[var(--paper)] border-[var(--line)] hover:border-[var(--line-strong)]",
										].join(" ")
									: "py-1 px-1 rounded-lg",
							].join(" ")}
						>
							<input
								ref={(el) => {
									radioRefs.current[idx] = el;
								}}
								id={optionId}
								type="radio"
								name={groupName}
								value={opt.value}
								checked={isSelected}
								disabled={isDisabled}
								onChange={() => {
									if (!isDisabled) onChange(opt.value);
								}}
								onKeyDown={(e) => handleKeyDown(e, idx)}
								className="peer sr-only"
							/>
							<span
								aria-hidden="true"
								className={[
									"mt-0.5 w-4 h-4 max-md:w-5 max-md:h-5 rounded-full border inline-flex items-center justify-center shrink-0 transition-colors",
									"peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--primary)] peer-focus-visible:outline-offset-2",
									isSelected
										? "border-[var(--primary)] bg-[var(--paper)]"
										: "border-[var(--line-strong)] bg-[var(--paper-soft)] group-hover:border-[var(--primary)]",
								].join(" ")}
							>
								{isSelected ? (
									<span className="w-2 h-2 max-md:w-2.5 max-md:h-2.5 rounded-full bg-[var(--primary)]" />
								) : null}
							</span>

							<span className="min-w-0 flex-1">
								<span className="flex items-center justify-between gap-2 min-w-0">
									<span className="text-sm leading-5 font-medium text-[var(--ink)] break-words">
										{opt.label}
									</span>
									{opt.badge}
								</span>
								{opt.description ? (
									<span className="block text-xs leading-4 text-[var(--ink-muted)] mt-0.5 break-words">
										{opt.description}
									</span>
								) : null}
							</span>
						</label>
					);
				})}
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
}

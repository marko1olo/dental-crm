import React, { useEffect, useId, useRef } from "react";
import { Check, Minus } from "lucide-react";
import "./uiPrimitives.css";

export interface DenteCheckboxProps
	extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
	readonly label?: React.ReactNode | undefined;
	readonly description?: string | undefined;
	readonly error?: string | undefined;
	readonly indeterminate?: boolean | undefined;
	readonly onCheckedChange?: ((checked: boolean) => void) | undefined;
	readonly containerClassName?: string | undefined;
}

/**
 * Accessible checkbox primitive with 44x44px mobile touch wrapper (<=768px),
 * indeterminate state, and semantic DENTE tokens.
 */
export const DenteCheckbox = React.forwardRef<HTMLInputElement, DenteCheckboxProps>(
	function DenteCheckbox(
		{
			label,
			description,
			error,
			indeterminate = false,
			checked = false,
			disabled = false,
			onCheckedChange,
			onChange,
			id: externalId,
			containerClassName = "",
			className = "",
			...rest
		},
		forwardedRef,
	) {
		const autoId = useId();
		const checkboxId = externalId || autoId;
		const descId = useId();
		const errId = useId();
		const internalRef = useRef<HTMLInputElement | null>(null);

		useEffect(() => {
			if (internalRef.current) {
				internalRef.current.indeterminate = Boolean(indeterminate);
			}
		}, [indeterminate]);

		const setRefs = (node: HTMLInputElement | null) => {
			internalRef.current = node;
			if (typeof forwardedRef === "function") {
				forwardedRef(node);
			} else if (forwardedRef) {
				forwardedRef.current = node;
			}
		};

		const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
			onChange?.(event);
			onCheckedChange?.(event.target.checked);
		};

		const isActive = Boolean(checked) || Boolean(indeterminate);

		return (
			<div className={`flex flex-col gap-1 min-w-0 ${containerClassName}`}>
				<label
					htmlFor={checkboxId}
					className={[
						"group inline-flex items-start gap-2.5 min-w-0 select-none max-md:min-h-[44px] max-md:py-2",
						disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
						className,
					]
						.filter(Boolean)
						.join(" ")}
				>
					<span className="relative inline-flex items-center justify-center shrink-0 mt-0.5 max-md:mt-0 w-5 h-5 max-md:w-6 max-md:h-6">
						<input
							ref={setRefs}
							id={checkboxId}
							type="checkbox"
							checked={checked}
							disabled={disabled}
							aria-invalid={error ? "true" : undefined}
							aria-describedby={
								[description ? descId : "", error ? errId : ""]
									.filter(Boolean)
									.join(" ") || undefined
							}
							onChange={handleChange}
							className="peer sr-only"
							{...rest}
						/>
						<span
							aria-hidden="true"
							className={[
								"w-[18px] h-[18px] max-md:w-5 max-md:h-5 rounded-md border inline-flex items-center justify-center transition-colors",
								"peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--primary)] peer-focus-visible:outline-offset-2",
								isActive
									? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]"
									: error
										? "bg-[var(--paper-soft)] border-[var(--bad-fg)] text-transparent"
										: "bg-[var(--paper-soft)] border-[var(--line-strong)] group-hover:border-[var(--primary)] text-transparent",
							].join(" ")}
						>
							{indeterminate ? (
								<Minus className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
							) : isActive ? (
								<Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
							) : null}
						</span>
					</span>

					{label || description ? (
						<span className="min-w-0 flex-1">
							{label ? (
								<span className="block text-sm leading-5 font-medium text-[var(--ink)] break-words">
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
						</span>
					) : null}
				</label>

				{error ? (
					<p id={errId} className="m-0 text-xs leading-4 text-[var(--bad-fg)] pl-7">
						{error}
					</p>
				) : null}
			</div>
		);
	},
);

import React, { useId } from "react";
import { HelpCircle } from "lucide-react";
import { DenteTooltip } from "./DenteTooltip";
import "./uiPrimitives.css";

export interface DenteFormFieldProps {
	readonly label?: string | undefined;
	readonly htmlFor?: string | undefined;
	readonly required?: boolean | undefined;
	readonly hint?: string | undefined;
	/** Validation message from client or `extractApiFieldErrors(err)` */
	readonly error?: string | undefined;
	readonly tooltip?: React.ReactNode | undefined;
	readonly headerRight?: React.ReactNode | undefined;
	readonly className?: string | undefined;
	readonly children: React.ReactNode;
}

/**
 * Standardized form field wrapper linking label, optional tooltip, hint,
 * and server/client validation error messages without border-in-border soup.
 */
export const DenteFormField: React.FC<DenteFormFieldProps> = ({
	label,
	htmlFor,
	required = false,
	hint,
	error,
	tooltip,
	headerRight,
	className = "",
	children,
}) => {
	const metaId = useId();

	return (
		<div className={`flex flex-col gap-1.5 min-w-0 w-full ${className}`}>
			{label || tooltip || headerRight ? (
				<div className="flex items-center justify-between gap-2 min-w-0">
					<div className="flex items-center gap-1.5 min-w-0">
						{label ? (
							<label
								htmlFor={htmlFor}
								className="text-xs font-medium leading-4 text-[var(--ink-2)] truncate"
							>
								{label}
								{required ? (
									<span aria-hidden="true" className="text-[var(--bad-fg)] ml-0.5">
										*
									</span>
								) : null}
							</label>
						) : null}
						{tooltip ? (
							<DenteTooltip content={tooltip}>
								<button
									type="button"
									aria-label="Пояснение к полю"
									className="dente-ui-control appearance-none border-0 bg-transparent p-0 inline-flex items-center justify-center w-5 h-5 max-md:min-w-[44px] max-md:min-h-[44px] rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
								>
									<HelpCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
								</button>
							</DenteTooltip>
						) : null}
					</div>
					{headerRight ? (
						<div className="shrink-0">{headerRight}</div>
					) : null}
				</div>
			) : null}

			<div className="min-w-0 w-full">{children}</div>

			{error ? (
				<p id={metaId} role="status" className="m-0 text-xs leading-4 text-[var(--bad-fg)]">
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

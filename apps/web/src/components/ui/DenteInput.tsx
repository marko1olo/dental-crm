import React, { useId } from "react";
import { Mic, X } from "lucide-react";
import "./uiPrimitives.css";

export interface DenteInputProps
	extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
	readonly label?: string | undefined;
	readonly hint?: string | undefined;
	readonly error?: string | undefined;
	readonly leftIcon?: React.ReactNode | undefined;
	readonly rightSlot?: React.ReactNode | undefined;
	readonly onClear?: (() => void) | undefined;
	/** Context identifier passed to onVoiceTrigger for chairside voice dictation */
	readonly voiceContext?: string | undefined;
	readonly onVoiceTrigger?: ((context: string) => void) | undefined;
	readonly isVoiceListening?: boolean | undefined;
	readonly containerClassName?: string | undefined;
}

const BASE_WIDTH_UTILITY_RE = /^(?:!)?w-(?:auto|full|screen|svw|lvw|dvw|min|max|fit|px|(?:\d+(?:\.\d+)?)|(?:\d+\/\d+)|(?:\[.+\])|(?:3xs|2xs|xs|sm|md|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl))$/;

export function hasExplicitBaseWidth(className: string): boolean {
	return className
		.trim()
		.split(/\s+/)
		.some((tok) => tok.length > 0 && BASE_WIDTH_UTILITY_RE.test(tok));
}

/**
 * Canonical text/search input primitive.
 * Matches button height (`h-9` desktop, `h-11` mobile), guarantees `pl-10` when `leftIcon`
 * is present (preventing icon-text overlap), and supports inline voice dictation.
 */
export const DenteInput = React.forwardRef<HTMLInputElement, DenteInputProps>(
	function DenteInput(
		{
			label,
			hint,
			error,
			leftIcon,
			rightSlot,
			onClear,
			voiceContext,
			onVoiceTrigger,
			isVoiceListening = false,
			containerClassName = "",
			className = "",
			id: externalId,
			value,
			type = "text",
			...rest
		},
		ref,
	) {
		const generatedId = useId();
		const inputId = externalId || generatedId;
		const metaId = useId();

		const hasValue = typeof value === "string" ? value.length > 0 : Boolean(value);
		const showClear = Boolean(onClear && hasValue);
		const showVoice = Boolean(onVoiceTrigger);
		const hasRightControls = showClear || showVoice || Boolean(rightSlot);

		const paddingLeftClass = leftIcon ? "pl-10" : "pl-3";
		const paddingRightClass =
			showClear && showVoice
				? "pr-20 max-md:pr-24"
				: hasRightControls
					? "pr-10 max-md:pr-12"
					: "pr-3";

		const wrapperWidthClass = hasExplicitBaseWidth(containerClassName) ? "" : "w-full";

		return (
			<div className={`flex flex-col gap-1.5 min-w-0 ${wrapperWidthClass} ${containerClassName}`.replace(/\s+/g, " ").trim()}>
				{label ? (
					<label
						htmlFor={inputId}
						className="text-xs font-medium leading-4 text-[var(--ink-2)]"
					>
						{label}
					</label>
				) : null}

				<div className="relative flex items-center min-w-0 w-full">
					{leftIcon ? (
						<span
							aria-hidden="true"
							className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 inline-flex items-center justify-center text-[var(--ink-muted)] [&>svg]:w-4 [&>svg]:h-4 [&>svg]:shrink-0"
						>
							{leftIcon}
						</span>
					) : null}

					<input
						ref={ref}
						id={inputId}
						type={type}
						value={value}
						aria-invalid={error ? "true" : undefined}
						aria-describedby={error || hint ? metaId : undefined}
						className={[
							"box-border font-[inherit] w-full min-w-0 h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px]",
							"rounded-lg max-md:rounded-xl border bg-[var(--paper-soft)] text-sm leading-5 text-[var(--ink)]",
							"placeholder:text-[var(--ink-muted)] transition-colors duration-150",
							"focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20",
							error
								? "border-[var(--bad-fg)] focus:border-[var(--bad-fg)]"
								: "border-[var(--line)] focus:border-[var(--primary)]",
							"disabled:opacity-100 disabled:text-[var(--ink-2)] disabled:bg-[var(--paper-soft)] disabled:cursor-not-allowed",
							paddingLeftClass,
							paddingRightClass,
							className,
						]
							.filter(Boolean)
							.join(" ")}
						{...rest}
					/>

					{hasRightControls ? (
						<div className="absolute right-1 max-md:right-0 top-1/2 -translate-y-1/2 flex items-center gap-1">
							{showClear ? (
								<button
									type="button"
									onClick={onClear}
									aria-label="Очистить поле"
									className="dente-ui-control appearance-none border-0 bg-transparent inline-flex items-center justify-center w-7 h-7 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)] cursor-pointer"
								>
									<X className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
								</button>
							) : null}
							{showVoice && onVoiceTrigger ? (
								<button
									type="button"
									onClick={() => onVoiceTrigger(voiceContext || inputId)}
									aria-label={isVoiceListening ? "Остановить диктовку" : "Голосовой ввод"}
									aria-pressed={isVoiceListening}
									className={[
										"dente-ui-control appearance-none border-0 inline-flex items-center justify-center w-7 h-7 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] rounded-md cursor-pointer transition-colors",
										isVoiceListening
											? "bg-[var(--bad-bg)] text-[var(--bad-fg)]"
											: "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]",
									].join(" ")}
								>
									<Mic className="w-4 h-4 shrink-0" strokeWidth={1.75} />
								</button>
							) : null}
							{rightSlot}
						</div>
					) : null}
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

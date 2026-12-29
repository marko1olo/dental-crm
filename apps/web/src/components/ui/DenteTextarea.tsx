import React, { useId, useRef } from "react";
import { Mic } from "lucide-react";
import { hasExplicitBaseWidth } from "./DenteInput";
import "./uiPrimitives.css";

export interface DenteTextareaProps
	extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
	readonly label?: string | undefined;
	readonly hint?: string | undefined;
	readonly error?: string | undefined;
	readonly onVoiceInsert?: ((insertText: (text: string) => void) => void) | undefined;
	readonly onValueChange?: ((value: string) => void) | undefined;
	readonly isVoiceListening?: boolean | undefined;
	readonly containerClassName?: string | undefined;
}

/**
 * Tokenized multi-line clinical textarea with optional chairside voice insertion.
 */
export const DenteTextarea = React.forwardRef<HTMLTextAreaElement, DenteTextareaProps>(
	function DenteTextarea(
		{
			label,
			hint,
			error,
			onVoiceInsert,
			onValueChange,
			isVoiceListening = false,
			containerClassName = "",
			className = "",
			id: externalId,
			rows = 3,
			onChange,
			value,
			...rest
		},
		ref,
	) {
		const generatedId = useId();
		const textareaId = externalId || generatedId;
		const metaId = useId();
		const internalRef = useRef<HTMLTextAreaElement | null>(null);

		const setCombinedRef = (node: HTMLTextAreaElement | null) => {
			internalRef.current = node;
			if (typeof ref === "function") {
				ref(node);
			} else if (ref) {
				ref.current = node;
			}
		};

		const handleVoiceClick = () => {
			if (!onVoiceInsert) return;
			onVoiceInsert((dictatedText: string) => {
				const el = internalRef.current;
				const currentVal =
					typeof value === "string" ? value : el?.value ?? "";
				const nextVal = currentVal.trim().length > 0
					? `${currentVal.trimEnd()} ${dictatedText.trim()}`
					: dictatedText.trim();
				if (el) {
					const nativeSetter = Object.getOwnPropertyDescriptor(
						window.HTMLTextAreaElement.prototype,
						"value",
					)?.set;
					if (nativeSetter) {
						nativeSetter.call(el, nextVal);
					} else {
						el.value = nextVal;
					}
					el.dispatchEvent(new Event("input", { bubbles: true }));
				}
				onValueChange?.(nextVal);
			});
		};

		const wrapperWidthClass =
			hasExplicitBaseWidth(containerClassName) || hasExplicitBaseWidth(className)
				? ""
				: "w-full";

		return (
			<div className={`flex flex-col gap-1.5 min-w-0 ${wrapperWidthClass} ${containerClassName}`.replace(/\s+/g, " ").trim()}>
				{label || onVoiceInsert ? (
					<div className="flex items-center justify-between gap-2 min-w-0">
						{label ? (
							<label
								htmlFor={textareaId}
								className="text-xs font-medium leading-4 text-[var(--ink-2)]"
							>
								{label}
							</label>
						) : (
							<span />
						)}
						{onVoiceInsert ? (
							<button
								type="button"
								onClick={handleVoiceClick}
								aria-label={isVoiceListening ? "Остановить диктовку" : "Диктовать текст"}
								aria-pressed={isVoiceListening}
								className={[
									"dente-ui-control inline-flex items-center gap-1.5 h-7 px-2.5 max-md:min-h-[44px] max-md:h-11 max-md:px-3 rounded-lg text-xs font-medium border cursor-pointer transition-colors",
									isVoiceListening
										? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/25"
										: "bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--ink)] border-[var(--line)]",
								].join(" ")}
							>
								<Mic className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
								<span>{isVoiceListening ? "Идёт запись" : "Диктовать"}</span>
							</button>
						) : null}
					</div>
				) : null}

				<textarea
					ref={setCombinedRef}
					id={textareaId}
					rows={rows}
					value={value}
					onChange={onChange}
					aria-invalid={error ? "true" : undefined}
					aria-describedby={error || hint ? metaId : undefined}
					className={[
						"box-border font-[inherit] w-full min-w-0 p-3 rounded-xl border bg-[var(--paper-soft)] text-sm leading-relaxed text-[var(--ink)]",
						"placeholder:text-[var(--ink-muted)] transition-colors duration-150 resize-y",
						"focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20",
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

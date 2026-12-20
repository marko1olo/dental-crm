import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { logger } from "../../utils/logger";

export interface CopyableValueProps {
	/** Отображаемое значение */
	readonly value: string;
	/** Значение, которое попадает в буфер обмена (если отличается от отображаемого) */
	readonly copyText?: string | undefined;
	/** Подсказка для экранного диктора и title */
	readonly label?: string | undefined;
	/** Делает значение моноширинным (удобно для телефонов, номеров карт и кодов) */
	readonly mono?: boolean | undefined;
	/** Опциональная ссылка tel: или mailto: на самом тексте */
	readonly href?: string | undefined;
	readonly className?: string | undefined;
	readonly testId?: string | undefined;
}

export async function copyToClinicClipboard(text: string): Promise<boolean> {
	if (!text) return false;
	try {
		if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch (err: unknown) {
		logger.warn("[CopyableValue] navigator.clipboard failed, using fallback", err);
	}

	if (typeof document === "undefined") return false;
	try {
		const textarea = document.createElement("textarea");
		textarea.value = text;
		textarea.setAttribute("readonly", "true");
		textarea.style.position = "fixed";
		textarea.style.opacity = "0";
		textarea.style.pointerEvents = "none";
		document.body.appendChild(textarea);
		textarea.select();
		textarea.setSelectionRange(0, text.length);
		const ok = document.execCommand("copy");
		document.body.removeChild(textarea);
		return ok;
	} catch (err: unknown) {
		logger.warn("[CopyableValue] fallback copy failed", err);
		return false;
	}
}

/**
 * Копируемое значение (F11-C Craft Base):
 * показывает аккуратную кнопку копирования и подтверждение «Скопировано» на 1.4 секунды.
 */
export const CopyableValue: React.FC<CopyableValueProps> = ({
	value,
	copyText,
	label,
	mono = true,
	href,
	className = "",
	testId,
}) => {
	const [copied, setCopied] = useState(false);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (timerRef.current) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
			}
		};
	}, []);

	const textToCopy = copyText ?? value;
	const keepSingleLineOnMobile = mono && value.length <= 24;
	const valueWrapClass = keepSingleLineOnMobile
		? "whitespace-nowrap"
		: "max-md:whitespace-normal max-md:[overflow-wrap:anywhere] md:truncate";

	const handleCopy = useCallback(
		async (event: React.MouseEvent<HTMLButtonElement>) => {
			event.stopPropagation();
			event.preventDefault();
			const ok = await copyToClinicClipboard(textToCopy);
			if (!ok) return;
			setCopied(true);
			if (timerRef.current) {
				clearTimeout(timerRef.current);
			}
			timerRef.current = setTimeout(() => {
				setCopied(false);
			}, 1400);
		},
		[textToCopy],
	);

	return (
		<span
			data-testid={testId}
			className={`group/copy inline-flex items-center gap-1 min-w-0 max-w-full ${className}`.trim()}
			onClick={(e) => e.stopPropagation()}
		>
			{href ? (
				<a
					href={href}
					className={`${valueWrapClass} hover:underline text-[var(--ink)] ${mono ? "font-mono tabular-nums" : ""}`}
					title={label ? `${label}: ${value}` : value}
				>
					{value}
				</a>
			) : (
				<span
					className={`${valueWrapClass} select-all ${mono ? "font-mono tabular-nums" : ""}`}
					title={label ? `${label}: ${value}` : value}
				>
					{value}
				</span>
			)}

			<button
				type="button"
				onClick={handleCopy}
				aria-label={copied ? "Скопировано" : `Скопировать ${label ?? value}`}
				title={copied ? "Скопировано" : `Скопировать ${label ?? value}`}
				className={`dente-ui-control inline-flex items-center justify-center gap-1 px-1.5 min-w-[28px] h-7 min-h-[28px] max-md:min-h-[44px] max-md:min-w-[44px] max-md:px-2.5 rounded-md border text-xs transition-all cursor-pointer shrink-0 ${
					copied
						? "bg-[var(--success-soft)] border-[var(--success)]/40 text-[var(--ok-fg)]"
						: "bg-transparent border-transparent text-[var(--ink-muted)] hover:bg-[var(--paper-soft)] hover:border-[var(--line)] hover:text-[var(--ink)]"
				}`}
			>
				{copied ? (
					<>
						<Check className="w-3.5 h-3.5 shrink-0" />
						<span className="whitespace-nowrap font-medium">Скопировано</span>
					</>
				) : (
					<Copy className="w-3.5 h-3.5 shrink-0" />
				)}
			</button>
		</span>
	);
};

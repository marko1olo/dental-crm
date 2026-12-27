import React from "react";
import "./uiPrimitives.css";

export type DenteBadgeTone =
	| "neutral"
	| "success"
	| "warning"
	| "danger"
	| "info"
	| "accent";

export interface DenteBadgeProps
	extends Omit<React.ComponentPropsWithoutRef<"span">, "children" | "className"> {
	readonly tone?: DenteBadgeTone | undefined;
	readonly dot?: boolean | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly children: React.ReactNode;
	readonly className?: string | undefined;
}

const TONE_CLASSES: Readonly<Record<DenteBadgeTone, string>> = {
	neutral:
		"bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)]",
	success:
		"bg-[var(--success-soft)] text-[var(--ok-fg)] border-[var(--ok-fg)]/20",
	warning:
		"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/20",
	danger:
		"bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)]/20",
	info:
		"bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/20",
	accent:
		"bg-[var(--teal-surface)] text-[var(--accent-text)] dark:text-[var(--teal-2)] border-[var(--accent-text)]/30",
};

const DOT_COLOR_CLASSES: Readonly<Record<DenteBadgeTone, string>> = {
	neutral: "bg-[var(--ink-muted)]",
	success: "bg-[var(--ok-fg)]",
	warning: "bg-[var(--warn-fg)]",
	danger: "bg-[var(--bad-fg)]",
	info: "bg-[var(--info-fg)]",
	accent: "bg-[var(--primary)]",
};

/**
 * Calm clinical status pill (`h-6 px-2 text-xs rounded-full`, Sentence case).
 */
export const DenteBadge: React.FC<DenteBadgeProps> = ({
	tone = "neutral",
	dot = false,
	icon,
	children,
	className = "",
	...rest
}) => {
	return (
		<span
			{...rest}
			className={[
				"inline-flex items-center gap-1.5 h-6 px-2 text-xs leading-4 font-medium rounded-full border whitespace-nowrap shrink-0",
				TONE_CLASSES[tone],
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			{dot ? (
				<span
					aria-hidden="true"
					data-badge-dot="true"
					className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_COLOR_CLASSES[tone]}`}
				/>
			) : null}
			{icon ? (
				<span
					aria-hidden="true"
					className="inline-flex items-center justify-center shrink-0 [&>svg]:w-3 [&>svg]:h-3 [&>svg]:shrink-0 text-current"
				>
					{icon}
				</span>
			) : null}
			<span>{children}</span>
		</span>
	);
};

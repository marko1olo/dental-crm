import React from "react";
import "./uiPrimitives.css";

export type DenteCardVariant = "flat" | "subtle" | "elevated";

export interface DenteCardProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
	readonly as?: "section" | "article" | "div" | undefined;
	readonly variant?: DenteCardVariant | undefined;
	readonly title?: React.ReactNode | undefined;
	readonly subtitle?: React.ReactNode | undefined;
	readonly headerActions?: React.ReactNode | undefined;
	readonly padding?: "none" | "sm" | "md" | "lg" | undefined;
	readonly interactive?: boolean | undefined;
	readonly children: React.ReactNode;
}

const VARIANT_CLASSES: Readonly<Record<DenteCardVariant, string>> = {
	flat: "border border-[var(--line)] bg-[var(--paper)]",
	subtle: "border border-[var(--line-subtle)] bg-[var(--paper-soft)]",
	elevated: "border border-[var(--line)] bg-[var(--paper-elevated)] shadow-[var(--shadow-1)]",
};

const PADDING_CLASSES: Readonly<Record<NonNullable<DenteCardProps["padding"]>, string>> = {
	none: "p-0",
	sm: "p-3",
	md: "p-4",
	lg: "p-5",
};

/**
 * Single-depth card surface (`border-depth = 1`, `min-w-0` containment).
 * Supports `flat` (default 1px border), `subtle` (nested sections without border soup), and `elevated`.
 */
export const DenteCard: React.FC<DenteCardProps> = ({
	as = "section",
	variant = "flat",
	title,
	subtitle,
	headerActions,
	padding = "md",
	interactive = false,
	className = "",
	children,
	...rest
}) => {
	const Tag = as;
	const hasHeader = title !== undefined || subtitle !== undefined || headerActions !== undefined;

	return (
		<Tag
			data-card-variant={variant}
			className={[
				"dente-ui-card box-border rounded-xl text-[var(--ink)] min-w-0",
				VARIANT_CLASSES[variant],
				interactive
					? "transition-colors hover:border-[var(--line-strong)] hover:bg-[var(--paper-soft)]/50"
					: "",
				PADDING_CLASSES[padding],
				className,
			]
				.filter(Boolean)
				.join(" ")}
			{...rest}
		>
			{hasHeader ? (
				<div className="flex flex-wrap items-start justify-between gap-3 mb-3 min-w-0">
					<div className="min-w-0 flex-1">
						{title !== undefined ? (
							<h2 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)] break-words">
								{title}
							</h2>
						) : null}
						{subtitle !== undefined ? (
							<p className="m-0 mt-0.5 text-xs leading-relaxed text-[var(--ink-muted)] break-words">
								{subtitle}
							</p>
						) : null}
					</div>
					{headerActions !== undefined ? (
						<div className="flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full">
							{headerActions}
						</div>
					) : null}
				</div>
			) : null}
			<div className="min-w-0">{children}</div>
		</Tag>
	);
};

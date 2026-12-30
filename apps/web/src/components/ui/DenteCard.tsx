import React from "react";
import "./uiPrimitives.css";

export type DenteCardVariant = "flat" | "subtle" | "elevated";

export interface DenteCardProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
	readonly as?: "section" | "article" | "div" | undefined;
	readonly variant?: DenteCardVariant | undefined;
	readonly title?: React.ReactNode | undefined;
	readonly subtitle?: React.ReactNode | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly badge?: React.ReactNode | undefined;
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
	icon,
	badge,
	headerActions,
	padding = "md",
	interactive = false,
	className = "",
	children,
	...rest
}) => {
	const Tag = as;
	const hasHeader =
		title !== undefined ||
		subtitle !== undefined ||
		icon !== undefined ||
		badge !== undefined ||
		headerActions !== undefined;

	return (
		<Tag
			data-card-variant={variant}
			className={[
				"dente-ui-card box-border rounded-xl text-[var(--ink)] min-w-0",
				VARIANT_CLASSES[variant],
				interactive
					? "dente-ui-card--interactive hover:bg-[var(--paper-soft)]/50"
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
					<div className="flex items-start gap-2.5 min-w-0 flex-1">
						{icon !== undefined ? (
							<span
								aria-hidden="true"
								className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--paper-soft)] text-[var(--primary-text)] shrink-0 [&>svg]:w-4 [&>svg]:h-4"
							>
								{icon}
							</span>
						) : null}
						<div className="min-w-0 flex-1 text-start">
							{title !== undefined || badge !== undefined ? (
								<div className="flex flex-wrap items-center gap-2 min-w-0 w-full">
									{title !== undefined ? (
										<h2 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)] text-start break-words">
											{title}
										</h2>
									) : null}
									{badge !== undefined ? (
										<span className="inline-flex items-center shrink-0">{badge}</span>
									) : null}
								</div>
							) : null}
							{subtitle !== undefined ? (
								<p className="m-0 mt-0.5 w-full text-xs leading-relaxed text-[var(--ink-muted)] text-start break-words">
									{subtitle}
								</p>
							) : null}
						</div>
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

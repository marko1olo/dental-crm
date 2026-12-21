import React from "react";
import { DenteButton } from "./DenteButton";
import {
	EmptyStateIllustration,
	type EmptyStateIllustrationKind,
} from "./emptyStates/EmptyStateIllustrations";
import "./uiPrimitives.css";

export interface DenteEmptyStateProps {
	readonly icon?: React.ReactNode | undefined;
	readonly illustration?: EmptyStateIllustrationKind | undefined;
	readonly title: string;
	readonly description?: string | undefined;
	readonly actionLabel?: string | undefined;
	readonly onAction?: (() => void) | undefined;
	readonly actionIcon?: React.ReactNode | undefined;
	readonly compact?: boolean | undefined;
	readonly variant?: "card" | "plain" | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
	readonly children?: React.ReactNode | undefined;
}

/**
 * Calm empty state primitive without backdrop blur or inline style soup.
 * Supports 8 thin-line clinical SVG illustrations (strokeWidth={1.25}, currentColor).
 */
export const DenteEmptyState: React.FC<DenteEmptyStateProps> = ({
	icon,
	illustration = "generic",
	title,
	description,
	actionLabel,
	onAction,
	actionIcon,
	compact = false,
	variant = "card",
	testId,
	className = "",
	children,
}) => {
	return (
		<div
			data-testid={testId}
			className={[
				"box-border flex flex-col items-center justify-center text-center rounded-xl",
				compact ? "py-6 px-4 gap-2" : "py-10 px-6 gap-3",
				variant === "plain"
					? "bg-transparent border-0 text-[var(--ink)] min-w-0"
					: "bg-[var(--surface-l2,var(--paper-soft))] border border-[var(--line)] text-[var(--ink)] min-w-0",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div
				aria-hidden="true"
				className="w-10 h-10 flex items-center justify-center text-[var(--ink-muted)] [&>svg]:w-10 [&>svg]:h-10 [&>svg]:shrink-0"
			>
				{icon ?? <EmptyStateIllustration kind={illustration} className="w-10 h-10" />}
			</div>
			<h3 className="m-0 text-base font-semibold leading-snug text-[var(--ink)] max-w-md break-words">
				{title}
			</h3>
			{description ? (
				<p className="m-0 text-sm leading-relaxed text-[var(--ink-muted)] max-w-sm break-words">
					{description}
				</p>
			) : null}
			{actionLabel && onAction ? (
				<div className="pt-1.5">
					<DenteButton
						variant="secondary"
						size="md"
						leftIcon={actionIcon}
						onClick={onAction}
					>
						{actionLabel}
					</DenteButton>
				</div>
			) : null}
			{children}
		</div>
	);
};

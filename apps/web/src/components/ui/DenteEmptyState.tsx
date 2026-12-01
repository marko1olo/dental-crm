import React from "react";
import { Inbox } from "lucide-react";
import { DenteButton } from "./DenteButton";
import "./uiPrimitives.css";

export interface DenteEmptyStateProps {
	readonly icon?: React.ReactNode | undefined;
	readonly title: string;
	readonly description?: string | undefined;
	readonly actionLabel?: string | undefined;
	readonly onAction?: (() => void) | undefined;
	readonly actionIcon?: React.ReactNode | undefined;
	readonly className?: string | undefined;
	readonly children?: React.ReactNode | undefined;
}

/**
 * Calm empty state primitive without backdrop blur or inline style soup.
 */
export const DenteEmptyState: React.FC<DenteEmptyStateProps> = ({
	icon,
	title,
	description,
	actionLabel,
	onAction,
	actionIcon,
	className = "",
	children,
}) => {
	return (
		<div
			className={[
				"box-border py-12 px-6 flex flex-col items-center justify-center text-center gap-2.5 rounded-xl",
				"bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] min-w-0",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div
				aria-hidden="true"
				className="w-10 h-10 flex items-center justify-center text-[var(--ink-muted)] [&>svg]:w-10 [&>svg]:h-10 [&>svg]:shrink-0"
			>
				{icon ?? <Inbox className="w-10 h-10" strokeWidth={1.5} />}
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

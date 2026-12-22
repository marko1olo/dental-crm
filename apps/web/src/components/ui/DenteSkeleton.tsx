import React from "react";
import "./uiPrimitives.css";

export type DenteSkeletonVariant = "line" | "card" | "row" | "avatar";

export interface DenteSkeletonProps {
	readonly variant?: DenteSkeletonVariant | undefined;
	readonly lines?: number | undefined;
	readonly heightClass?: string | undefined;
	readonly widthClass?: string | undefined;
	readonly className?: string | undefined;
}

/**
 * Tokenized loading placeholder. Shimmer is GPU-composited and automatically
 * disabled on `.low-spec-mode` and `prefers-reduced-motion: reduce`.
 */
export const DenteSkeleton: React.FC<DenteSkeletonProps> = ({
	variant = "line",
	lines = 1,
	heightClass,
	widthClass,
	className = "",
}) => {
	if (variant === "avatar") {
		return (
			<div
				aria-hidden="true"
				className={[
					"dente-skeleton rounded-full shrink-0",
					widthClass || "w-10",
					heightClass || "h-10",
					className,
				]
					.filter(Boolean)
					.join(" ")}
			/>
		);
	}

	if (variant === "card") {
		return (
			<div
				aria-hidden="true"
				className={[
					"rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4 space-y-3 min-w-0",
					widthClass || "w-full",
					className,
				]
					.filter(Boolean)
					.join(" ")}
			>
				<div className="dente-skeleton h-4 w-2/5 rounded-md" />
				<div className="dente-skeleton h-3.5 w-4/5 rounded-md" />
				<div className="dente-skeleton h-3.5 w-3/5 rounded-md" />
			</div>
		);
	}

	if (variant === "row") {
		return (
			<div
				aria-hidden="true"
				className={[
					"flex items-center gap-3 px-3 py-2.5 rounded-lg bg-[var(--paper-soft)]/40 min-w-0",
					widthClass || "w-full",
					className,
				]
					.filter(Boolean)
					.join(" ")}
			>
				<div className="dente-skeleton w-8 h-8 rounded-full shrink-0" />
				<div className="flex-1 min-w-0 space-y-2">
					<div className="dente-skeleton h-3.5 w-1/3 rounded-md" />
					<div className="dente-skeleton h-3 w-1/2 rounded-md" />
				</div>
				<div className="dente-skeleton h-4 w-20 rounded-md shrink-0" />
			</div>
		);
	}

	const count = Math.max(1, Math.min(12, Math.trunc(lines)));
	return (
		<div aria-hidden="true" className={`space-y-2 min-w-0 ${widthClass || "w-full"} ${className}`}>
			{Array.from({ length: count }, (_, idx) => (
				<div
					key={idx}
					className={[
						"dente-skeleton rounded-md",
						heightClass || "h-3.5",
						idx === count - 1 && count > 1 ? "w-3/4" : "w-full",
					].join(" ")}
				/>
			))}
		</div>
	);
};

export interface DenteModalLoadingFallbackProps {
	readonly label?: string | undefined;
}

/**
 * SSOT fallback для ленивых модальных окон и клинических студий.
 * Использует канонический слой --z-modal-overlay (110) без перекрытия --z-toast (200).
 */
export const DenteModalLoadingFallback: React.FC<DenteModalLoadingFallbackProps> = ({
	label = "Открываем окно",
}) => (
	<div
		className="fixed inset-0 z-[var(--z-modal-overlay,110)] flex items-center justify-center bg-black/40"
		data-fullscreen-backdrop="true"
		data-testid="dente-modal-loading-fallback"
		role="status"
		aria-live="polite"
	>
		<div className="px-5 py-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-sm text-[var(--ink)] shadow-lg flex items-center gap-2.5">
			<span
				aria-hidden="true"
				className="inline-block w-4 h-4 rounded-full border-2 border-[var(--primary)] border-t-transparent animate-spin shrink-0"
			/>
			<span>{label}</span>
		</div>
	</div>
);

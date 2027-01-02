import React from "react";
import { Loader2 } from "lucide-react";
import { logger } from "../../utils/logger";
import "./uiPrimitives.css";

export type DenteButtonVariant =
	| "primary"
	| "secondary"
	| "ghost"
	| "destructive"
	| "destructive-ghost";

export type DenteButtonSize = "sm" | "md" | "lg";

export interface DenteButtonProps
	extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "color"> {
	/** Strictly <= 1 primary CTA per screen/modal; tables and cards use secondary/ghost/destructive */
	readonly variant?: DenteButtonVariant | undefined;
	/** Desktop: sm=32px, md=36px, lg=44px. Mobile (<=768px): >=44px (lg=52px sticky CTA) */
	readonly size?: DenteButtonSize | undefined;
	/** Optional circular pin geometry for compact screenshot callout markers (08T §3.1) */
	readonly shape?: "default" | "pin" | undefined;
	readonly loading?: boolean | undefined;
	readonly leftIcon?: React.ReactNode | undefined;
	readonly rightIcon?: React.ReactNode | undefined;
	/** Mandate 8e: keeps clinical Primary CTAs unlocked instead of disabled */
	readonly clinicalAutonomy?: boolean | undefined;
	readonly fullWidth?: boolean | undefined;
	/** Allows multi-line card buttons (e.g., theme/pack cards) without .truncate or fixed height */
	readonly multiline?: boolean | undefined;
}

const VARIANT_CLASSES: Readonly<Record<DenteButtonVariant, string>> = {
	primary:
		"bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)] border border-transparent shadow-xs",
	secondary:
		"bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] shadow-xs",
	ghost:
		"bg-transparent hover:bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] border border-transparent",
	destructive:
		"bg-[var(--bad-bg)] hover:opacity-90 text-[var(--bad-fg)] border border-[var(--bad-fg)]/25 shadow-xs",
	"destructive-ghost":
		"bg-transparent hover:bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-transparent",
};

/* Sizing/padding/radius/font-size live in uiPrimitives.css under :where(.dente-ui-btn[data-size=...])
 * inside @layer components so consumer Tailwind utilities win cleanly without [&.dente-ui-btn]: overrides. */
const ICON_ONLY_MARKER_CLASSES: Readonly<Record<DenteButtonSize, string>> = {
	sm: "dente-ui-btn--icon-only",
	md: "dente-ui-btn--icon-only",
	lg: "dente-ui-btn--icon-only",
};

const ICON_SIZE_CLASSES: Readonly<Record<DenteButtonSize, string>> = {
	sm: "[&>svg]:w-3.5 [&>svg]:h-3.5",
	md: "[&>svg]:w-4 [&>svg]:h-4",
	lg: "[&>svg]:w-4 [&>svg]:h-4",
};

const BASE_DISPLAY_CLASSES: ReadonlySet<string> = new Set([
	"hidden",
	"block",
	"inline",
	"inline-block",
	"inline-flex",
	"flex",
	"grid",
	"inline-grid",
]);

export interface DenteButtonAutonomyResolution {
	readonly isAutonomous: boolean;
	readonly effectiveDisabled: boolean;
	readonly shouldWarnIgnoredDisabled: boolean;
}

export function resolveDenteButtonAutonomy(params: {
	readonly variant: DenteButtonVariant;
	readonly clinicalAutonomy?: boolean | undefined;
	readonly disabled: boolean;
	readonly loading: boolean;
}): DenteButtonAutonomyResolution {
	const isAutonomous = params.clinicalAutonomy ?? params.variant === "primary";
	const effectiveDisabled = isAutonomous ? false : Boolean(params.disabled || params.loading);
	const shouldWarnIgnoredDisabled = isAutonomous && params.disabled && !params.loading;
	return { isAutonomous, effectiveDisabled, shouldWarnIgnoredDisabled };
}

/**
 * Canonical button primitive for DENTE CRM.
 * Enforces desktop density (32/36px), mobile Apple HIG targets (>=44px under max-md:),
 * monochrome currentColor icons, and Mandate 8e clinical CTA autonomy.
 */
export const DenteButton = React.forwardRef<HTMLButtonElement, DenteButtonProps>(
	function DenteButton(
		{
			variant = "secondary",
			size = "md",
			shape = "default",
			loading = false,
			leftIcon,
			rightIcon,
			clinicalAutonomy,
			fullWidth = false,
			multiline = false,
			disabled = false,
			type = "button",
			className = "",
			children,
			onClick,
			...rest
		},
		ref,
	) {
		const { effectiveDisabled, shouldWarnIgnoredDisabled } = resolveDenteButtonAutonomy({
			variant,
			clinicalAutonomy,
			disabled: Boolean(disabled),
			loading: Boolean(loading),
		});
		const ariaLabel = rest["aria-label"];

		React.useEffect(() => {
			if (!shouldWarnIgnoredDisabled) return;
			if (!import.meta.env?.DEV) return;
			logger.warn(
				"[DenteButton] disabled={true} ignored on autonomous/primary CTA (Mandate 8e). Pass loading={true} for in-flight guard or clinicalAutonomy={false} only when strictly non-clinical.",
				{ variant, label: typeof children === "string" ? children : (ariaLabel ?? variant) },
			);
		}, [shouldWarnIgnoredDisabled, variant, children, ariaLabel]);

		const isIconOnly = children === undefined || children === null || children === false;
		const iconSlotClass = `inline-flex items-center justify-center shrink-0 text-current [&>svg]:shrink-0 ${ICON_SIZE_CLASSES[size]}`;

		const handleClick: React.MouseEventHandler<HTMLButtonElement> = (event) => {
			if (loading) {
				event.preventDefault();
				return;
			}
			onClick?.(event);
		};

		const isPin = shape === "pin";
		const resolvedSizeClass = isPin
			? "w-8 h-8 min-w-[32px] min-h-[32px] max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] p-0 gap-0 rounded-full bg-transparent hover:bg-transparent border-0 shadow-none"
			: isIconOnly
				? ICON_ONLY_MARKER_CLASSES[size]
				: "";

		const classTokens = className.length > 0 ? className.split(/\s+/) : [];
		const hasExplicitBaseDisplay = classTokens.some((cls) => BASE_DISPLAY_CLASSES.has(cls));
		const isSrOnly = classTokens.includes("sr-only");

		return (
			<button
				ref={ref}
				type={type}
				disabled={effectiveDisabled}
				aria-busy={loading ? "true" : undefined}
				data-size={isPin ? undefined : size}
				data-multiline={!isPin && !isIconOnly && multiline ? "true" : undefined}
				data-icon-only={!isPin && isIconOnly ? "true" : undefined}
				data-shape={isPin ? "pin" : undefined}
				onClick={handleClick}
				className={[
					"dente-ui-btn box-border appearance-none font-[inherit] items-center justify-center shrink-0 font-medium leading-tight cursor-pointer",
					hasExplicitBaseDisplay ? "" : "inline-flex",
					multiline ? "whitespace-normal" : "whitespace-nowrap",
					"disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none",
					VARIANT_CLASSES[variant],
					resolvedSizeClass,
					fullWidth ? "w-full" : "",
					className,
				]
					.filter(Boolean)
					.join(" ")}
				{...rest}
			>
				{loading ? (
					<span className={iconSlotClass} aria-hidden="true">
						<Loader2 className="animate-spin" strokeWidth={1.75} />
					</span>
				) : leftIcon ? (
					<span className={iconSlotClass} aria-hidden="true">
						{leftIcon}
					</span>
				) : null}
				{!isIconOnly ? (
					<span
						className={
							isPin
								? "inline-flex items-center justify-center leading-none"
								: multiline
									? "w-full min-w-0 whitespace-normal text-left"
									: isSrOnly
										? "truncate"
										: "whitespace-nowrap"
						}
					>
						{children}
					</span>
				) : null}
				{!loading && rightIcon ? (
					<span className={iconSlotClass} aria-hidden="true">
						{rightIcon}
					</span>
				) : null}
			</button>
		);
	},
);

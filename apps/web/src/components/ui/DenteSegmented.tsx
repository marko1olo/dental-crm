import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./uiPrimitives.css";

export interface DenteSegmentedOption<T extends string> {
	readonly value: T;
	readonly label: string;
	readonly shortLabel?: string | undefined;
	readonly title?: string | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly count?: number | string | undefined;
	readonly disabled?: boolean | undefined;
	readonly testId?: string | undefined;
}

export interface DenteSegmentedProps<T extends string> {
	readonly options: readonly DenteSegmentedOption<T>[];
	readonly value: T | null;
	readonly onChange: (value: T) => void;
	readonly size?: "sm" | "md" | undefined;
	readonly fullWidth?: boolean | undefined;
	readonly mobileLayout?: "default" | "grid2" | "grid3" | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

interface PillGeometry {
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly height: number;
}

/**
 * Apple-style Segmented Control with GPU sliding indicator pill (02-motion.css).
 * Uses neutral elevated pill (`bg-[var(--paper)] shadow-xs`) on `bg-[var(--paper-soft)]`
 * and never competes with the screen's single Primary CTA.
 */
export function DenteSegmented<T extends string>({
	options,
	value,
	onChange,
	size = "md",
	fullWidth = false,
	mobileLayout = "default",
	ariaLabel = "Переключатель режимов",
	className = "",
}: DenteSegmentedProps<T>): React.ReactElement {
	const barRef = useRef<HTMLDivElement | null>(null);
	const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const [pill, setPill] = useState<PillGeometry | null>(null);

	const activeIndex = options.findIndex((opt) => opt.value === value);
	const firstEnabledIndex = options.findIndex((opt) => !opt.disabled);

	const measurePill = useCallback(() => {
		const bar = barRef.current;
		const activeTab = activeIndex >= 0 ? tabRefs.current[activeIndex] : null;
		if (!bar || !activeTab) {
			setPill(null);
			return;
		}
		const width = activeTab.offsetWidth;
		const height = activeTab.offsetHeight;
		const left = activeTab.offsetLeft;
		const top = activeTab.offsetTop;
		if (width <= 0 || height <= 0) {
			setPill(null);
			return;
		}
		setPill((prev) =>
			prev &&
			prev.left === left &&
			prev.top === top &&
			prev.width === width &&
			prev.height === height
				? prev
				: { left, top, width, height },
		);
	}, [activeIndex]);

	useLayoutEffect(() => {
		measurePill();
	}, [measurePill, options.length]);

	useEffect(() => {
		const bar = barRef.current;
		if (!bar || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => measurePill());
		observer.observe(bar);
		for (const tab of tabRefs.current) {
			if (tab) observer.observe(tab);
		}
		return () => observer.disconnect();
	}, [measurePill, options.length]);

	const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
		const enabledIndices = options
			.map((opt, idx) => (opt.disabled ? -1 : idx))
			.filter((idx) => idx >= 0);

		if (enabledIndices.length === 0) return;

		const currentPos = enabledIndices.indexOf(currentIndex);
		let nextIndex: number | undefined;

		if (event.key === "ArrowRight") {
			nextIndex = enabledIndices[(currentPos + 1) % enabledIndices.length];
		} else if (event.key === "ArrowLeft") {
			nextIndex = enabledIndices[(currentPos - 1 + enabledIndices.length) % enabledIndices.length];
		} else if (event.key === "Home") {
			nextIndex = enabledIndices[0];
		} else if (event.key === "End") {
			nextIndex = enabledIndices[enabledIndices.length - 1];
		}

		if (nextIndex === undefined) return;
		const nextOption = options[nextIndex];
		if (!nextOption) return;

		event.preventDefault();
		onChange(nextOption.value);
		tabRefs.current[nextIndex]?.focus();
	};

	const tabSizeClass =
		size === "sm"
			? "md:h-7 md:min-h-[28px] px-2.5 text-xs max-md:min-h-[44px] max-md:min-w-[44px] max-md:h-11 max-md:px-2 max-md:text-xs"
			: "md:h-8 md:min-h-[32px] px-3 text-[13px] max-md:min-h-[44px] max-md:min-w-[44px] max-md:h-11 max-md:px-2 max-md:text-xs";

	const isGrid2Mobile = mobileLayout === "grid2";
	const isGrid3Mobile = mobileLayout === "grid3";
	const isGridMobile = isGrid2Mobile || isGrid3Mobile;

	return (
		<div
			ref={barRef}
			role="tablist"
			aria-label={ariaLabel}
			className={[
				"dente-segmented-bar box-border p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]",
				"items-center gap-1 max-w-full",
				isGridMobile
					? `grid ${isGrid3Mobile ? "grid-cols-3" : "grid-cols-2"} w-full ${fullWidth ? "md:flex md:w-full" : "md:inline-flex md:w-auto md:overflow-x-auto"}`
					: fullWidth
						? "flex w-full overflow-x-auto"
						: "inline-flex overflow-x-auto",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			{pill && !isGridMobile ? (
				<span
					aria-hidden="true"
					className="dente-segmented-pill"
					style={{
						width: `${pill.width}px`,
						height: `${pill.height}px`,
						transform: `translate3d(${pill.left}px, ${pill.top}px, 0)`,
					}}
				/>
			) : null}
			{options.map((opt, index) => {
				const isActive = opt.value === value;
				const hasDistinctShortLabel = Boolean(opt.shortLabel && opt.shortLabel !== opt.label);
				return (
					<button
						key={opt.value}
						ref={(el) => {
							tabRefs.current[index] = el;
						}}
						type="button"
						role="tab"
						aria-selected={isActive}
						{...(hasDistinctShortLabel ? { "aria-label": opt.label } : {})}
						tabIndex={isActive || (activeIndex === -1 && index === firstEnabledIndex) ? 0 : -1}
						disabled={opt.disabled}
						title={opt.title}
						data-testid={opt.testId}
						data-active={isActive ? "true" : "false"}
						onClick={() => {
							if (!opt.disabled) onChange(opt.value);
						}}
						onKeyDown={(e) => handleKeyDown(e, index)}
						className={[
							"dente-ui-control appearance-none border-0 font-[inherit] inline-flex items-center justify-center gap-1.5 rounded-lg font-medium cursor-pointer",
							isGridMobile
								? "max-md:w-full max-md:whitespace-normal max-md:text-center max-md:leading-tight max-md:px-2 md:whitespace-nowrap md:shrink-0"
								: "whitespace-nowrap shrink-0",
							"transition-colors duration-150 disabled:opacity-45 disabled:cursor-not-allowed",
							fullWidth ? "flex-1 min-w-0" : "",
							tabSizeClass,
							isActive
								? pill && !isGridMobile
									? "bg-transparent text-[var(--ink)] font-semibold"
									: "dente-segmented-tab--active-surface text-[var(--ink)] font-semibold"
								: "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]",
						]
							.filter(Boolean)
							.join(" ")}
					>
						{opt.icon ? (
							<span
								aria-hidden="true"
								className="inline-flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 [&>svg]:shrink-0 text-current"
							>
								{opt.icon}
							</span>
						) : null}
						{hasDistinctShortLabel ? (
							<>
								<span aria-hidden="true" className="hidden lg:inline">{opt.label}</span>
								<span aria-hidden="true" className="lg:hidden">{opt.shortLabel}</span>
							</>
						) : (
							<span>{opt.label}</span>
						)}
						{opt.count !== undefined ? (
							<span
								className={[
									"inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-xs font-mono tabular-nums",
									isActive
										? "bg-[var(--paper-soft)] text-[var(--ink)]"
										: "bg-[var(--paper)]/60 text-[var(--ink-muted)]",
								].join(" ")}
							>
								{opt.count}
							</span>
						) : null}
					</button>
				);
			})}
		</div>
	);
}

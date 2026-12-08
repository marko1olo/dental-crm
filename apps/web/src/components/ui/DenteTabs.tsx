import React, { useId, useRef } from "react";
import "./uiPrimitives.css";

export interface DenteTabItem<T extends string = string> {
	readonly value: T;
	readonly label: string;
	readonly shortLabel?: string | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly count?: number | undefined;
	readonly disabled?: boolean | undefined;
	readonly testId?: string | undefined;
}

export interface DenteTabsProps<T extends string = string> {
	readonly items: readonly DenteTabItem<T>[];
	readonly value: T;
	readonly onChange: (value: T) => void;
	readonly variant?: "underline" | "pills" | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

/**
 * Horizontal navigation tabs (`underline` | `pills`) with high-contrast Dark Mode inactive tabs,
 * zero clipping horizontal scroll on 390px viewports, and keyboard Arrow/Home/End navigation.
 */
export function DenteTabs<T extends string = string>({
	items,
	value,
	onChange,
	variant = "underline",
	ariaLabel = "Вкладки раздела",
	className = "",
}: DenteTabsProps<T>): React.ReactElement {
	const baseId = useId();
	const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

	const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
		const enabledIndices = items
			.map((item, idx) => (item.disabled ? -1 : idx))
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
		const nextItem = items[nextIndex];
		if (!nextItem) return;
		event.preventDefault();
		onChange(nextItem.value);
		tabRefs.current[nextIndex]?.focus();
	};

	return (
		<div
			role="tablist"
			aria-label={ariaLabel}
			className={[
				"dente-tabs-scroll flex items-center gap-1 max-w-full overflow-x-auto",
				variant === "underline"
					? "border-b border-[var(--line)]"
					: "p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]",
				className,
			].join(" ")}
		>
			{items.map((item, idx) => {
				const isActive = item.value === value;
				const tabId = `${baseId}-tab-${idx}`;
				return (
					<button
						key={item.value}
						ref={(el) => {
							tabRefs.current[idx] = el;
						}}
						id={tabId}
						type="button"
						role="tab"
						aria-selected={isActive}
						tabIndex={isActive ? 0 : -1}
						disabled={item.disabled}
						data-testid={item.testId}
						onClick={() => {
							if (!item.disabled) onChange(item.value);
						}}
						onKeyDown={(e) => handleKeyDown(e, idx)}
						className={[
							"dente-ui-control appearance-none font-[inherit] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
							"h-9 min-h-[36px] px-3 text-sm max-md:min-h-[44px] max-md:h-11 max-md:px-3.5",
							"disabled:opacity-45 disabled:cursor-not-allowed",
							variant === "underline"
								? [
										"border-0 border-b-2 rounded-t-lg bg-transparent -mb-px",
										isActive
											? "border-[var(--primary)] text-[var(--ink)] font-semibold"
											: "border-transparent text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]/70 font-medium",
									].join(" ")
								: [
										"rounded-lg border",
										isActive
											? "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] font-semibold shadow-xs"
											: "bg-transparent border-transparent text-[var(--ink-2)] hover:text-[var(--ink)] font-medium",
									].join(" "),
						].join(" ")}
					>
						{item.icon ? (
							<span
								aria-hidden="true"
								className="inline-flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 text-current"
							>
								{item.icon}
							</span>
						) : null}
						{item.shortLabel ? (
							<>
								<span className="max-sm:hidden">{item.label}</span>
								<span className="sm:hidden">{item.shortLabel}</span>
							</>
						) : (
							<span>{item.label}</span>
						)}
						{item.count !== undefined ? (
							<span
								className={[
									"inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-xs font-mono tabular-nums",
									isActive
										? "bg-[var(--teal-surface)] text-[var(--primary-text)]"
										: "bg-[var(--paper-soft)] text-[var(--ink-2)]",
								].join(" ")}
							>
								{item.count}
							</span>
						) : null}
					</button>
				);
			})}
		</div>
	);
}

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { OVERLAY_PRIORITY, pushModalBackHandler } from "../../native/mobile/modalBackStack";
import { hasExplicitBaseWidth } from "./DenteInput";
import "./uiPrimitives.css";

export interface DenteSelectOption {
	readonly value: string;
	readonly label: string;
	readonly description?: string | undefined;
	readonly disabled?: boolean | undefined;
}

export interface DenteSelectProps {
	readonly options: readonly DenteSelectOption[];
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly placeholder?: string | undefined;
	readonly label?: string | undefined;
	readonly hint?: string | undefined;
	readonly error?: string | undefined;
	readonly searchable?: boolean | undefined;
	readonly searchPlaceholder?: string | undefined;
	readonly emptySearchText?: string | undefined;
	readonly disabled?: boolean | undefined;
	readonly id?: string | undefined;
	readonly testId?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
	readonly menuPlacement?: "below" | "right" | undefined;
}

interface PortalRect {
	readonly top: number;
	readonly left: number;
	readonly width: number;
	readonly openUpward: boolean;
	readonly insideModal: boolean;
	readonly isDark: boolean;
	readonly isRadiologyDarkroom: boolean;
}

/**
 * Portal-backed accessible Select/Listbox (`createPortal(..., document.body)`).
 * Never clipped by toolbar `overflow-hidden`, supports ArrowUp/Down/Home/End/Enter/Escape.
 */
export const DenteSelect: React.FC<DenteSelectProps> = ({
	options,
	value,
	onChange,
	placeholder = "Выберите значение",
	label,
	hint,
	error,
	searchable = false,
	searchPlaceholder = "Поиск в списке...",
	emptySearchText = "Ничего не найдено",
	disabled = false,
	id: externalId,
	testId,
	ariaLabel,
	className = "",
	menuPlacement = "below",
}) => {
	const autoId = useId();
	const triggerId = externalId || autoId;
	const listboxId = useId();
	const metaId = useId();
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const searchInputRef = useRef<HTMLInputElement | null>(null);
	const [isOpen, setIsOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [activeIndex, setActiveIndex] = useState(0);
	const [portalRect, setPortalRect] = useState<PortalRect | null>(null);

	const selectedOption = options.find((opt) => opt.value === value);
	const filteredOptions = useMemo(() => {
		if (!searchable || !searchQuery.trim()) return options;
		const needle = searchQuery.trim().toLowerCase();
		return options.filter(
			(opt) =>
				opt.label.toLowerCase().includes(needle) ||
				(opt.description ? opt.description.toLowerCase().includes(needle) : false),
		);
	}, [options, searchable, searchQuery]);

	const updatePosition = useCallback(() => {
		const trigger = triggerRef.current;
		if (!trigger || typeof window === "undefined") return;
		const rect = trigger.getBoundingClientRect();
		const width = Math.max(rect.width, 180);
		const insideModal = Boolean(trigger.closest("[role='dialog'], [data-dente-modal-surface]"));
		const isRadiologyDarkroom = Boolean(trigger.closest("[data-radiology-darkroom='true']"));
		const isDark = isRadiologyDarkroom || Boolean(trigger.closest("[data-theme='dark'], .dark"));
		if (menuPlacement === "right" && rect.right + 12 + width <= window.innerWidth - 8) {
			const clampedTop = Math.max(8, Math.min(window.innerHeight - 368, rect.top - 8));
			setPortalRect({
				top: clampedTop,
				left: rect.right + 14,
				width,
				openUpward: false,
				insideModal,
				isDark,
				isRadiologyDarkroom,
			});
			return;
		}
		const spaceBelow = window.innerHeight - rect.bottom;
		const openUpward = spaceBelow < 360 && rect.top > spaceBelow;
		const clampedLeft = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left));
		setPortalRect({
			top: openUpward ? Math.max(8, rect.top - 6) : Math.min(window.innerHeight - 16, rect.bottom + 6),
			left: clampedLeft,
			width,
			openUpward,
			insideModal,
			isDark,
			isRadiologyDarkroom,
		});
	}, [menuPlacement]);

	useLayoutEffect(() => {
		if (!isOpen) return;
		updatePosition();
	}, [isOpen, updatePosition]);

	useEffect(() => {
		if (!isOpen) return;
		const handleReposition = () => updatePosition();
		const handlePointerDown = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
				return;
			}
			setIsOpen(false);
		};
		const unregisterBack = pushModalBackHandler(
			`dente-select-${listboxId}`,
			() => {
				setIsOpen(false);
				triggerRef.current?.focus();
				return true;
			},
			OVERLAY_PRIORITY.POPOVER,
		);
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		document.addEventListener("mousedown", handlePointerDown);
		return () => {
			unregisterBack();
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			document.removeEventListener("mousedown", handlePointerDown);
		};
	}, [isOpen, listboxId, updatePosition]);

	const openMenu = () => {
		if (disabled) return;
		setSearchQuery("");
		const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
		const firstEnabledIdx = options.findIndex((o) => !o.disabled);
		setActiveIndex(selectedIdx >= 0 ? selectedIdx : Math.max(0, firstEnabledIdx));
		setIsOpen(true);
		if (searchable && typeof window !== "undefined") {
			window.requestAnimationFrame(() => searchInputRef.current?.focus());
		}
	};

	const moveActiveIndex = (step: 1 | -1) => {
		if (filteredOptions.length === 0) return;
		let idx = activeIndex;
		for (let i = 0; i < filteredOptions.length; i++) {
			idx = (idx + step + filteredOptions.length) % filteredOptions.length;
			const candidate = filteredOptions[idx];
			if (candidate && !candidate.disabled) {
				setActiveIndex(idx);
				return;
			}
		}
	};

	const selectByIndex = (idx: number) => {
		const opt = filteredOptions[idx];
		if (!opt || opt.disabled) return;
		onChange(opt.value);
		setIsOpen(false);
		setSearchQuery("");
		triggerRef.current?.focus();
	};

	const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
		if (disabled) return;
		if (event.key === "ArrowDown") {
			event.preventDefault();
			if (!isOpen) {
				openMenu();
			} else {
				moveActiveIndex(1);
			}
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			if (!isOpen) {
				openMenu();
			} else {
				moveActiveIndex(-1);
			}
		} else if (event.key === "Home" && isOpen) {
			event.preventDefault();
			const first = filteredOptions.findIndex((o) => !o.disabled);
			if (first >= 0) setActiveIndex(first);
		} else if (event.key === "End" && isOpen) {
			event.preventDefault();
			for (let i = filteredOptions.length - 1; i >= 0; i--) {
				if (!filteredOptions[i]?.disabled) {
					setActiveIndex(i);
					break;
				}
			}
		} else if ((event.key === "Enter" || event.key === " ") && isOpen) {
			event.preventDefault();
			selectByIndex(activeIndex);
		} else if (event.key === "Escape" && isOpen) {
			event.preventDefault();
			setIsOpen(false);
		}
	};

	const menuNode =
		isOpen && portalRect ? (
			<div
				ref={menuRef}
				id={listboxId}
				role="listbox"
				aria-labelledby={triggerId}
				data-theme={portalRect.isDark ? "dark" : undefined}
				data-radiology-darkroom={portalRect.isRadiologyDarkroom ? "true" : undefined}
				style={{
					position: "fixed",
					left: portalRect.left,
					top: portalRect.top,
					width: portalRect.width,
					transform: portalRect.openUpward ? "translateY(-100%)" : undefined,
					colorScheme: portalRect.isDark ? "dark" : undefined,
					backgroundColor: portalRect.isRadiologyDarkroom ? "var(--palette-graphite-900)" : undefined,
					borderColor: portalRect.isRadiologyDarkroom ? "rgba(150, 180, 172, 0.34)" : undefined,
					zIndex: portalRect.insideModal ? 170 : undefined,
				}}
				className={[
					"dente-popover-panel max-h-[360px] overflow-y-auto p-1.5 rounded-xl border",
					portalRect.isRadiologyDarkroom
						? "border-[rgba(150,180,172,0.34)] bg-[var(--palette-graphite-900)] text-[var(--palette-graphite-100)] shadow-[0_20px_48px_rgba(0,0,0,0.75)]"
						: "border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] shadow-lg",
					portalRect.insideModal ? "dente-popover-panel--in-modal" : "",
				]
					.filter(Boolean)
					.join(" ")}
			>
				{searchable ? (
					<div
						className={[
							"p-1 pb-1.5 mb-1 border-b sticky top-0 z-10",
							portalRect.isRadiologyDarkroom
								? "border-[rgba(150,180,172,0.22)] bg-[var(--palette-graphite-900)]"
								: "border-[var(--line)] bg-[var(--paper-strong)]",
						].join(" ")}
					>
						<div className="relative flex items-center">
							<Search
								className={[
									"w-3.5 h-3.5 absolute left-2.5 pointer-events-none",
									portalRect.isRadiologyDarkroom
										? "text-[var(--palette-graphite-300)]"
										: "text-[var(--ink-muted)]",
								].join(" ")}
								strokeWidth={1.75}
								aria-hidden="true"
							/>
							<input
								ref={searchInputRef}
								type="text"
								value={searchQuery}
								onChange={(e) => {
									setSearchQuery(e.target.value);
									setActiveIndex(0);
								}}
								placeholder={searchPlaceholder}
								aria-label={searchPlaceholder}
								className={[
									"box-border font-[inherit] w-full h-8 max-md:h-10 pl-8 pr-2.5 rounded-lg border text-xs max-md:text-sm focus:outline-none",
									portalRect.isRadiologyDarkroom
										? "border-[rgba(150,180,172,0.22)] bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-100)] placeholder:text-[var(--palette-graphite-300)] focus:border-[var(--palette-teal-500)]"
										: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[var(--primary)]",
								].join(" ")}
							/>
						</div>
					</div>
				) : null}
				{filteredOptions.length === 0 ? (
					<div
						className={[
							"px-3 py-4 text-center text-xs",
							portalRect.isRadiologyDarkroom
								? "text-[var(--palette-graphite-300)]"
								: "text-[var(--ink-muted)]",
						].join(" ")}
					>
						{emptySearchText}
					</div>
				) : (
					filteredOptions.map((opt, idx) => {
						const isSelected = opt.value === value;
						const isFocused = idx === activeIndex;
						return (
							<button
								key={opt.value}
								type="button"
								role="option"
								aria-selected={isSelected}
								disabled={opt.disabled}
								onMouseEnter={() => setActiveIndex(idx)}
								onClick={() => selectByIndex(idx)}
								className={[
									"appearance-none border-0 font-[inherit] w-full flex items-center justify-between gap-2 px-3 py-2 min-h-[36px] max-md:min-h-[44px]",
									"rounded-lg text-left text-sm leading-5 transition-colors cursor-pointer",
									"disabled:opacity-45 disabled:cursor-not-allowed",
									isFocused
										? portalRect.isRadiologyDarkroom
											? "bg-[var(--palette-graphite-750)]"
											: "bg-[var(--paper-soft)]"
										: "bg-transparent",
									isSelected
										? portalRect.isRadiologyDarkroom
											? "font-semibold text-[var(--palette-graphite-100)] bg-[var(--palette-teal-900)]/45"
											: "font-semibold text-[var(--ink)]"
										: portalRect.isRadiologyDarkroom
											? "text-[var(--palette-graphite-200)]"
											: "text-[var(--ink-2)]",
								].join(" ")}
							>
								<span className="min-w-0 flex-1">
									<span className="block break-words">{opt.label}</span>
									{opt.description ? (
										<span className="block text-xs text-[var(--ink-muted)] mt-0.5 break-words">
											{opt.description}
										</span>
									) : null}
								</span>
								{isSelected ? (
									<Check
										className="w-4 h-4 shrink-0 text-[var(--primary-text)]"
										strokeWidth={1.75}
										aria-hidden="true"
									/>
								) : null}
							</button>
						);
					})
				)}
			</div>
		) : null;

	const wrapperWidthClass = hasExplicitBaseWidth(className) ? "" : "w-full";

	return (
		<div className={`flex flex-col gap-1.5 min-w-0 ${wrapperWidthClass} ${className}`.replace(/\s+/g, " ").trim()}>
			{label ? (
				<label
					htmlFor={triggerId}
					className="text-xs font-medium leading-4 text-[var(--ink-2)]"
				>
					{label}
				</label>
			) : null}

			<button
				ref={triggerRef}
				id={triggerId}
				data-testid={testId}
				type="button"
				disabled={disabled}
				aria-label={!label ? ariaLabel || placeholder : undefined}
				aria-haspopup="listbox"
				aria-expanded={isOpen}
				aria-controls={isOpen ? listboxId : undefined}
				aria-invalid={error ? "true" : undefined}
				aria-describedby={error || hint ? metaId : undefined}
				onClick={() => (isOpen ? setIsOpen(false) : openMenu())}
				onKeyDown={handleTriggerKeyDown}
				className={[
					"dente-ui-control box-border appearance-none font-[inherit] w-full min-w-0 h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] px-3",
					"inline-flex items-center justify-between gap-2 rounded-lg max-md:rounded-xl border",
					"bg-[var(--paper-soft)] text-sm leading-5 text-left text-[var(--ink)] cursor-pointer transition-colors",
					error ? "border-[var(--bad-fg)]" : "border-[var(--line)] hover:border-[var(--line-strong)]",
					"disabled:opacity-50 disabled:cursor-not-allowed",
				].join(" ")}
			>
				<span
					className={[
						"min-w-0 flex-1 truncate",
						selectedOption ? "text-[var(--ink)]" : "text-[var(--ink-muted)]",
					].join(" ")}
				>
					{selectedOption ? selectedOption.label : placeholder}
				</span>
				<ChevronDown
					className={[
						"w-4 h-4 shrink-0 text-[var(--ink-muted)] transition-transform duration-150",
						isOpen ? "rotate-180" : "",
					].join(" ")}
					strokeWidth={1.75}
					aria-hidden="true"
				/>
			</button>

			{error ? (
				<p id={metaId} className="m-0 text-xs leading-4 text-[var(--bad-fg)]">{error}</p>
			) : hint ? (
				<p id={metaId} className="m-0 text-xs leading-4 text-[var(--ink-muted)]">{hint}</p>
			) : null}

			{menuNode && typeof document !== "undefined"
				? createPortal(menuNode, document.body)
				: menuNode}
		</div>
	);
};

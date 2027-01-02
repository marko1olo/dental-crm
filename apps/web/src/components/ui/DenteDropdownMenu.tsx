import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { OVERLAY_PRIORITY, pushModalBackHandler } from "../../native/mobile/modalBackStack";
import "./uiPrimitives.css";

export interface DenteDropdownMenuItem {
	readonly id: string;
	readonly label: string;
	readonly description?: string | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly shortcutHint?: string | undefined;
	readonly destructive?: boolean | undefined;
	readonly disabled?: boolean | undefined;
	readonly dividerBefore?: boolean | undefined;
	readonly onSelect: () => void;
	readonly testId?: string | undefined;
}

export interface DenteDropdownMenuProps {
	readonly trigger: React.ReactNode;
	readonly items: readonly DenteDropdownMenuItem[];
	readonly title?: string | undefined;
	readonly align?: "start" | "end" | undefined;
	readonly open?: boolean | undefined;
	readonly onOpenChange?: ((open: boolean) => void) | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

export interface DropdownRect {
	readonly top: number;
	readonly left: number;
	readonly openUpward: boolean;
	readonly insideModal: boolean;
	readonly measuredWidth: number;
}

export interface ComputeDropdownGeometryParams {
	readonly rect: Pick<DOMRect, "top" | "bottom" | "left" | "right">;
	readonly viewportWidth: number;
	readonly viewportHeight: number;
	readonly menuWidth?: number | undefined;
	readonly align: "start" | "end";
	readonly insideModal: boolean;
}

export function computeDropdownGeometry({
	rect,
	viewportWidth,
	viewportHeight,
	menuWidth = 248,
	align,
	insideModal,
}: ComputeDropdownGeometryParams): DropdownRect {
	const safeWidth = Number.isFinite(menuWidth) && menuWidth > 0 ? menuWidth : 248;
	const effectiveWidth = Math.max(160, Math.min(safeWidth, Math.max(160, viewportWidth - 16)));
	const spaceBelow = viewportHeight - rect.bottom;
	const openUpward = spaceBelow < 220 && rect.top > spaceBelow;
	const rawLeft = align === "end" ? rect.right - effectiveWidth : rect.left;
	const clampedLeft = Math.max(8, Math.min(viewportWidth - effectiveWidth - 8, rawLeft));

	return {
		top: openUpward ? Math.max(8, rect.top - 6) : Math.min(viewportHeight - 16, rect.bottom + 6),
		left: clampedLeft,
		openUpward,
		insideModal,
		measuredWidth: safeWidth,
	};
}

export function isDropdownKeyEventInScope(
	target: unknown,
	menuEl: { contains: (node: unknown) => boolean } | null,
	triggerEl: { contains: (node: unknown) => boolean } | null,
): boolean {
	if (!target || typeof Node === "undefined" || !(target instanceof Node)) return false;
	return (menuEl?.contains(target) ?? false) || (triggerEl?.contains(target) ?? false);
}

/**
 * Portal-backed Dropdown Menu (`createPortal(..., document.body)`).
 * Desktop: floating menu with viewport-flip and ArrowUp/Down/Home/End/Enter/Esc.
 * Mobile (<=768px or html.mobile-touch-shell): renders as a native Bottom Sheet with >=44px rows.
 */
export const DenteDropdownMenu: React.FC<DenteDropdownMenuProps> = ({
	trigger,
	items,
	title,
	align = "end",
	open: controlledOpen,
	onOpenChange,
	testId = "dente-dropdown-menu",
	className = "",
}) => {
	const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
	const isOpen = controlledOpen ?? uncontrolledOpen;
	const menuId = useId();
	const triggerWrapRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const [activeIndex, setActiveIndex] = useState(0);
	const [rectPos, setRectPos] = useState<DropdownRect | null>(null);
	const [isMobileSheet, setIsMobileSheet] = useState(false);

	const setOpen = useCallback(
		(next: boolean) => {
			if (controlledOpen === undefined) {
				setUncontrolledOpen(next);
			}
			onOpenChange?.(next);
		},
		[controlledOpen, onOpenChange],
	);

	const updateGeometry = useCallback(() => {
		if (typeof window === "undefined") return;
		const mobile =
			window.matchMedia("(max-width: 767.98px)").matches ||
			document.documentElement.classList.contains("mobile-touch-shell");
		setIsMobileSheet(mobile);

		const wrap = triggerWrapRef.current;
		if (!wrap) return;
		const rect = wrap.getBoundingClientRect();
		const measuredWidth = menuRef.current?.offsetWidth;
		const insideModal = Boolean(wrap.closest("[role='dialog'], [data-dente-modal-surface]"));

		const nextPos = computeDropdownGeometry({
			rect,
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
			menuWidth: measuredWidth && measuredWidth > 0 ? measuredWidth : 248,
			align,
			insideModal,
		});
		setRectPos((prev) =>
			prev &&
			prev.top === nextPos.top &&
			prev.left === nextPos.left &&
			prev.openUpward === nextPos.openUpward &&
			prev.insideModal === nextPos.insideModal &&
			prev.measuredWidth === nextPos.measuredWidth
				? prev
				: nextPos,
		);
	}, [align]);

	useLayoutEffect(() => {
		if (!isOpen) return;
		updateGeometry();
		const firstEnabled = items.findIndex((i) => !i.disabled);
		setActiveIndex(firstEnabled >= 0 ? firstEnabled : 0);
	}, [isOpen, items, updateGeometry]);

	// Re-clamp horizontal position once the portal menu element mounts and exposes its real offsetWidth
	const hasMeasuredPortal = rectPos !== null;
	useLayoutEffect(() => {
		if (!isOpen || isMobileSheet || !hasMeasuredPortal) return;
		const actualWidth = menuRef.current?.offsetWidth;
		if (!actualWidth || actualWidth <= 0) return;
		if (rectPos && actualWidth !== rectPos.measuredWidth) {
			updateGeometry();
		}
	}, [hasMeasuredPortal, isMobileSheet, isOpen, rectPos, updateGeometry]);

	useEffect(() => {
		if (!isOpen) return;
		const handleReposition = () => updateGeometry();
		const handleOutside = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (triggerWrapRef.current?.contains(target) || menuRef.current?.contains(target)) {
				return;
			}
			setOpen(false);
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (items.length === 0) return;
			if (!isDropdownKeyEventInScope(event.target, menuRef.current, triggerWrapRef.current)) {
				return;
			}

			if (event.key === "ArrowDown") {
				event.preventDefault();
				let next = activeIndex;
				for (let i = 0; i < items.length; i++) {
					next = (next + 1) % items.length;
					if (!items[next]?.disabled) {
						setActiveIndex(next);
						itemRefs.current[next]?.focus();
						break;
					}
				}
			} else if (event.key === "ArrowUp") {
				event.preventDefault();
				let prev = activeIndex;
				for (let i = 0; i < items.length; i++) {
					prev = (prev - 1 + items.length) % items.length;
					if (!items[prev]?.disabled) {
						setActiveIndex(prev);
						itemRefs.current[prev]?.focus();
						break;
					}
				}
			} else if (event.key === "Home") {
				event.preventDefault();
				const first = items.findIndex((i) => !i.disabled);
				if (first >= 0) {
					setActiveIndex(first);
					itemRefs.current[first]?.focus();
				}
			} else if (event.key === "End") {
				event.preventDefault();
				for (let i = items.length - 1; i >= 0; i--) {
					if (!items[i]?.disabled) {
						setActiveIndex(i);
						itemRefs.current[i]?.focus();
						break;
					}
				}
			}
		};

		const unregisterBack = pushModalBackHandler(
			`dente-dropdown-${menuId}`,
			() => {
				setOpen(false);
				return true;
			},
			OVERLAY_PRIORITY.MENU,
		);

		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		document.addEventListener("mousedown", handleOutside);
		window.addEventListener("keydown", handleKeyDown, true);
		return () => {
			unregisterBack();
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			document.removeEventListener("mousedown", handleOutside);
			window.removeEventListener("keydown", handleKeyDown, true);
		};
	}, [activeIndex, isOpen, items, menuId, setOpen, updateGeometry]);

	const menuItemsList = (
		<>
			{items.map((item, idx) => (
				<React.Fragment key={item.id}>
					{item.dividerBefore ? (
						<div role="separator" className="my-1 border-t border-[var(--line)]" />
					) : null}
					<button
						ref={(el) => {
							itemRefs.current[idx] = el;
						}}
						type="button"
						role="menuitem"
						disabled={item.disabled}
						data-testid={item.testId ?? `dropdown-item-${item.id}`}
						onMouseEnter={() => setActiveIndex(idx)}
						onClick={(e) => {
							e.stopPropagation();
							if (item.disabled) return;
							setOpen(false);
							item.onSelect();
						}}
						className={[
							"appearance-none border-0 font-[inherit] w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer",
							"min-h-[36px] max-md:min-h-[44px] text-sm max-md:text-base font-medium",
							"disabled:opacity-45 disabled:cursor-not-allowed",
							item.destructive
								? "bg-transparent text-[var(--bad-fg)] hover:bg-[var(--bad-bg)]"
								: idx === activeIndex
									? "bg-[var(--paper-soft)] text-[var(--ink)]"
									: "bg-transparent text-[var(--ink)] hover:bg-[var(--paper-soft)]",
						].join(" ")}
					>
						<span className="flex items-center gap-2.5 min-w-0 flex-1">
							{item.icon ? (
								<span
									aria-hidden="true"
									className="w-4 h-4 shrink-0 inline-flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4 text-current"
								>
									{item.icon}
								</span>
							) : null}
							<span className="min-w-0 flex-1">
								<span className="block break-words leading-snug">{item.label}</span>
								{item.description ? (
									<span className="block text-xs text-[var(--ink-muted)] break-words leading-snug">
										{item.description}
									</span>
								) : null}
							</span>
						</span>
						{item.shortcutHint ? (
							<kbd className="max-md:hidden px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-mono text-[var(--ink-muted)] shrink-0">
								{item.shortcutHint}
							</kbd>
						) : null}
					</button>
				</React.Fragment>
			))}
		</>
	);

	const portalNode =
		isOpen && rectPos ? (
			isMobileSheet ? (
				<div
					role="presentation"
					onClick={() => setOpen(false)}
					className="dente-modal-backdrop fixed inset-0 z-[var(--z-modal-popover,150)] bg-black/50 flex items-end justify-center p-0"
				>
					<div
						ref={menuRef}
						id={menuId}
						role="menu"
						data-testid={testId}
						onClick={(e) => e.stopPropagation()}
						className={`dente-modal-surface box-border w-full rounded-t-[24px] border-t border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-2xl pb-[env(safe-area-inset-bottom,0px)] max-h-[80dvh] flex flex-col overflow-hidden ${className}`}
					>
						<div className="flex justify-center pt-3 pb-1 shrink-0" aria-hidden="true">
							<div className="w-9 h-1.5 rounded-full bg-[var(--line-strong)]" />
						</div>
						<div className="min-h-12 py-1.5 px-4 border-b border-[var(--line)] flex items-center justify-between gap-2 shrink-0">
							<span className="text-[15px] font-semibold text-[var(--ink)] break-words leading-snug">
								{title ?? "Действия"}
							</span>
							<button
								type="button"
								aria-label="Закрыть"
								onClick={() => setOpen(false)}
								className="dente-ui-control appearance-none border-0 bg-transparent inline-flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
							>
								<X className="w-4 h-4 shrink-0" strokeWidth={1.75} />
							</button>
						</div>
						<div className="p-2 overflow-y-auto space-y-1">{menuItemsList}</div>
					</div>
				</div>
			) : (
				<div
					ref={menuRef}
					id={menuId}
					role="menu"
					data-testid={testId}
					style={{
						position: "fixed",
						top: rectPos.top,
						left: rectPos.left,
						transform: rectPos.openUpward ? "translateY(-100%)" : undefined,
					}}
					className={[
						"dente-popover-panel min-w-[228px] max-w-[300px] max-h-72 overflow-y-auto p-1.5 rounded-xl",
						"border border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] shadow-lg space-y-0.5",
						rectPos.insideModal ? "dente-popover-panel--in-modal" : "",
						className,
					]
						.filter(Boolean)
						.join(" ")}
				>
					{title ? (
						<div className="px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-muted)] border-b border-[var(--line)] mb-1 break-words leading-snug">
							{title}
						</div>
					) : null}
					{menuItemsList}
				</div>
			)
		) : null;

	return (
		<>
			<div
				ref={triggerWrapRef}
				className="inline-flex items-center"
				onClick={() => setOpen(!isOpen)}
			>
				{trigger}
			</div>
			{portalNode && typeof document !== "undefined"
				? createPortal(portalNode, document.body)
				: portalNode}
		</>
	);
};

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pushModalBackHandler } from "../../native/mobile/modalBackStack";
import "./uiPrimitives.css";

export interface DentePopoverProps {
	readonly trigger: React.ReactNode;
	readonly open?: boolean | undefined;
	readonly onOpenChange?: ((open: boolean) => void) | undefined;
	readonly align?: "start" | "center" | "end" | undefined;
	readonly side?: "bottom" | "top" | undefined;
	readonly widthPx?: number | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
	readonly children: React.ReactNode | ((close: () => void) => React.ReactNode);
}

interface PopoverPosition {
	readonly top: number;
	readonly left: number;
	readonly openUpward: boolean;
	readonly insideModal: boolean;
}

/**
 * Portal-backed Popover (`createPortal(..., document.body)`).
 * Prevents clipping inside `overflow-hidden` toolbars, headers, and table cells.
 */
export const DentePopover: React.FC<DentePopoverProps> = ({
	trigger,
	open: controlledOpen,
	onOpenChange,
	align = "start",
	side = "bottom",
	widthPx = 280,
	ariaLabel = "Дополнительное меню",
	className = "",
	children,
}) => {
	const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
	const isOpen = controlledOpen ?? uncontrolledOpen;
	const popoverId = useId();
	const triggerWrapRef = useRef<HTMLDivElement | null>(null);
	const panelRef = useRef<HTMLDivElement | null>(null);
	const [position, setPosition] = useState<PopoverPosition | null>(null);

	const setOpen = useCallback(
		(next: boolean) => {
			if (controlledOpen === undefined) {
				setUncontrolledOpen(next);
			}
			onOpenChange?.(next);
		},
		[controlledOpen, onOpenChange],
	);

	const updatePosition = useCallback(() => {
		const wrap = triggerWrapRef.current;
		if (!wrap || typeof window === "undefined") return;
		const rect = wrap.getBoundingClientRect();
		const panelWidth = Math.min(widthPx, window.innerWidth - 16);
		const spaceBelow = window.innerHeight - rect.bottom;
		const openUpward = side === "top" || (spaceBelow < 200 && rect.top > spaceBelow);

		let left = rect.left;
		if (align === "center") {
			left = rect.left + rect.width / 2 - panelWidth / 2;
		} else if (align === "end") {
			left = rect.right - panelWidth;
		}

		const clampedLeft = Math.max(8, Math.min(window.innerWidth - panelWidth - 8, left));
		const top = openUpward
			? Math.max(8, rect.top - 6)
			: Math.min(window.innerHeight - 16, rect.bottom + 6);
		const insideModal = Boolean(wrap.closest("[role='dialog'], [data-dente-modal-surface]"));

		setPosition({ top, left: clampedLeft, openUpward, insideModal });
	}, [align, side, widthPx]);

	useLayoutEffect(() => {
		if (!isOpen) return;
		updatePosition();
	}, [isOpen, updatePosition]);

	useEffect(() => {
		if (!isOpen) return;
		const handleReposition = () => updatePosition();
		const handleOutsideClick = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (triggerWrapRef.current?.contains(target) || panelRef.current?.contains(target)) {
				return;
			}
			setOpen(false);
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				event.stopImmediatePropagation();
				setOpen(false);
			}
		};

		const unregisterBack = pushModalBackHandler(`dente-popover-${popoverId}`, () => {
			setOpen(false);
			return true;
		}, 30);
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		document.addEventListener("mousedown", handleOutsideClick);
		window.addEventListener("keydown", handleKeyDown, true);
		return () => {
			unregisterBack();
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			document.removeEventListener("mousedown", handleOutsideClick);
			window.removeEventListener("keydown", handleKeyDown, true);
		};
	}, [isOpen, popoverId, setOpen, updatePosition]);

	const panelNode =
		isOpen && position ? (
			<div
				ref={panelRef}
				id={popoverId}
				role="region"
				aria-label={ariaLabel}
				style={{
					position: "fixed",
					top: position.top,
					left: position.left,
					width: typeof window !== "undefined" ? Math.min(widthPx, window.innerWidth - 16) : widthPx,
					transform: position.openUpward ? "translateY(-100%)" : undefined,
				}}
				className={[
					"dente-popover-panel p-3 rounded-xl border border-[var(--line)]",
					"bg-[var(--paper-strong)] text-[var(--ink)] shadow-lg",
					position.insideModal ? "dente-popover-panel--in-modal" : "",
					className,
				]
					.filter(Boolean)
					.join(" ")}
			>
				{typeof children === "function" ? children(() => setOpen(false)) : children}
			</div>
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
			{panelNode && typeof document !== "undefined"
				? createPortal(panelNode, document.body)
				: panelNode}
		</>
	);
};

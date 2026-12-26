import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { OVERLAY_PRIORITY, pushModalBackHandler } from "../../native/mobile/modalBackStack";
import { computePopoverPosition } from "./popoverPositionMath";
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
	readonly maxHeight: number;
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
		const panelWidth = Math.min(widthPx, Math.max(0, window.innerWidth - 16));
		const panelHeight = panelRef.current?.offsetHeight || 200;
		const computed = computePopoverPosition({
			anchorRect: rect,
			panelWidth,
			panelHeight,
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
			align,
			preferredSide: side,
			gapPx: 6,
			marginPx: 8,
		});
		const insideModal = Boolean(wrap.closest("[role='dialog'], [data-dente-modal-surface]"));

		setPosition((prev) =>
			prev &&
			prev.top === computed.top &&
			prev.left === computed.left &&
			prev.maxHeight === computed.maxHeight &&
			prev.openUpward === computed.openUpward &&
			prev.insideModal === insideModal
				? prev
				: {
						top: computed.top,
						left: computed.left,
						maxHeight: computed.maxHeight,
						openUpward: computed.openUpward,
						insideModal,
					},
		);
	}, [align, side, widthPx]);

	useLayoutEffect(() => {
		if (!isOpen) {
			setPosition(null);
			return;
		}
		updatePosition();
	}, [isOpen, updatePosition]);

	const isPanelMounted = isOpen && position !== null;
	useLayoutEffect(() => {
		if (!isPanelMounted) return;
		updatePosition();
	}, [isPanelMounted, updatePosition]);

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
		const unregisterBack = pushModalBackHandler(
			`dente-popover-${popoverId}`,
			() => {
				setOpen(false);
				return true;
			},
			OVERLAY_PRIORITY.POPOVER,
		);
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		document.addEventListener("mousedown", handleOutsideClick);
		return () => {
			unregisterBack();
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			document.removeEventListener("mousedown", handleOutsideClick);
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
					maxHeight: position.maxHeight,
				}}
				className={[
					"dente-popover-panel overflow-y-auto p-3 rounded-xl border border-[var(--line)]",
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
				className="inline-flex items-center shrink-0"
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

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./uiPrimitives.css";

export interface DenteTooltipProps {
	readonly content: React.ReactNode;
	readonly side?: "top" | "bottom" | "left" | "right" | undefined;
	readonly delayMs?: number | undefined;
	readonly disabled?: boolean | undefined;
	readonly className?: string | undefined;
	readonly children: React.ReactNode;
}

interface TooltipCoords {
	readonly left: number;
	readonly top: number;
	readonly resolvedSide: "top" | "bottom" | "left" | "right";
}

/**
 * Portal-backed accessible Tooltip (`createPortal(..., document.body)`).
 * Never clipped by `overflow-hidden` containers; supports hover, focus, and Escape dismissal.
 */
export const DenteTooltip: React.FC<DenteTooltipProps> = ({
	content,
	side = "top",
	delayMs = 120,
	disabled = false,
	className = "",
	children,
}) => {
	const tooltipId = useId();
	const triggerRef = useRef<HTMLSpanElement | null>(null);
	const panelRef = useRef<HTMLDivElement | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [open, setOpen] = useState(false);
	const [coords, setCoords] = useState<TooltipCoords | null>(null);

	const clearTimer = useCallback(() => {
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	}, []);

	useEffect(() => clearTimer, [clearTimer]);

	const updatePosition = useCallback(() => {
		const el = triggerRef.current;
		if (!el || typeof window === "undefined") return;
		const rect = el.getBoundingClientRect();
		const panelRect = panelRef.current?.getBoundingClientRect();
		const estW = panelRect?.width && panelRect.width > 0 ? panelRect.width : 200;
		const estH = panelRect?.height && panelRect.height > 0 ? panelRect.height : 36;

		let resolvedSide = side;
		if (side === "top" && rect.top < estH + 16) resolvedSide = "bottom";
		if (side === "bottom" && window.innerHeight - rect.bottom < estH + 16) resolvedSide = "top";
		if (side === "left" && rect.left < estW + 16) resolvedSide = "right";
		if (side === "right" && window.innerWidth - rect.right < estW + 16) resolvedSide = "left";

		let left = rect.left + rect.width / 2;
		let top = rect.top - 8;

		if (resolvedSide === "bottom") {
			top = rect.bottom + 8;
		} else if (resolvedSide === "left") {
			left = rect.left - 8;
			top = rect.top + rect.height / 2;
		} else if (resolvedSide === "right") {
			left = rect.right + 8;
			top = rect.top + rect.height / 2;
		}

		if (resolvedSide === "top" || resolvedSide === "bottom") {
			const minCenter = estW / 2 + 8;
			const maxCenter = Math.max(minCenter, window.innerWidth - estW / 2 - 8);
			left = Math.max(minCenter, Math.min(maxCenter, left));
		} else {
			const minMiddle = estH / 2 + 8;
			const maxMiddle = Math.max(minMiddle, window.innerHeight - estH / 2 - 8);
			top = Math.max(minMiddle, Math.min(maxMiddle, top));
		}

		setCoords({ left, top, resolvedSide });
	}, [side]);

	useLayoutEffect(() => {
		if (!open) return;
		updatePosition();
	}, [open, updatePosition]);

	useEffect(() => {
		if (!open) return;
		const handleEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setOpen(false);
			}
		};
		const handleReposition = () => updatePosition();
		window.addEventListener("keydown", handleEscape);
		window.addEventListener("scroll", handleReposition, true);
		window.addEventListener("resize", handleReposition);
		return () => {
			window.removeEventListener("keydown", handleEscape);
			window.removeEventListener("scroll", handleReposition, true);
			window.removeEventListener("resize", handleReposition);
		};
	}, [open, updatePosition]);

	const showWithDelay = () => {
		if (disabled || content === null || content === undefined || content === "") return;
		clearTimer();
		if (delayMs <= 0) {
			setOpen(true);
			return;
		}
		timerRef.current = setTimeout(() => setOpen(true), delayMs);
	};

	const hideNow = () => {
		clearTimer();
		setOpen(false);
	};

	const getTransform = (resolved: TooltipCoords["resolvedSide"]): string => {
		if (resolved === "top") return "translate(-50%, -100%)";
		if (resolved === "bottom") return "translate(-50%, 0)";
		if (resolved === "left") return "translate(-100%, -50%)";
		return "translate(0, -50%)";
	};

	const tooltipNode =
		open && coords ? (
			<div
				ref={panelRef}
				id={tooltipId}
				role="tooltip"
				style={{
					position: "fixed",
					left: coords.left,
					top: coords.top,
					transform: getTransform(coords.resolvedSide),
				}}
				className={[
					"dente-tooltip-panel pointer-events-none max-w-[260px] px-2.5 py-1.5 rounded-lg",
					"border border-[var(--line-strong)] bg-[var(--paper-strong)] text-xs leading-4 text-[var(--ink)]",
					className,
				]
					.filter(Boolean)
					.join(" ")}
			>
				{content}
			</div>
		) : null;

	return (
		<>
			<span
				ref={triggerRef}
				aria-describedby={open ? tooltipId : undefined}
				className="inline-flex items-center focus-visible:outline-2 focus-visible:outline-[var(--primary)] focus-visible:outline-offset-2 rounded"
				onMouseEnter={showWithDelay}
				onMouseLeave={hideNow}
				onFocus={() => {
					if (!disabled && content !== null && content !== undefined && content !== "") {
						setOpen(true);
					}
				}}
				onBlur={hideNow}
			>
				{children}
			</span>
			{tooltipNode && typeof document !== "undefined"
				? createPortal(tooltipNode, document.body)
				: tooltipNode}
		</>
	);
};

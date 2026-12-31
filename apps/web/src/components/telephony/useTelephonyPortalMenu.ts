import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { computePopoverPosition, type PopoverAnchorRect } from "../ui/popoverPositionMath";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface TelephonyMenuPosition {
	readonly top: number;
	readonly left: number;
	readonly width: number;
	readonly maxHeight: number;
	readonly openUpward: boolean;
}

export interface ResolveTelephonyMenuRectInput {
	readonly anchorRect: PopoverAnchorRect | null;
	readonly panelWidthPx: number;
	readonly panelHeightPx: number;
	readonly viewportWidth: number;
	readonly viewportHeight: number;
	readonly preferredSide?: "bottom" | "top" | undefined;
	readonly align?: "start" | "center" | "end" | undefined;
	readonly marginPx?: number | undefined;
	readonly gapPx?: number | undefined;
}

export function resolveTelephonyMenuPosition(
	input: ResolveTelephonyMenuRectInput,
): TelephonyMenuPosition {
	const margin = input.marginPx ?? 8;
	const width = Math.max(0, Math.min(input.panelWidthPx, Math.max(0, input.viewportWidth - margin * 2)));
	const fallbackAnchor: PopoverAnchorRect = {
		top: margin,
		bottom: Math.min(input.viewportHeight - margin, margin + 40),
		left: Math.max(margin, input.viewportWidth - margin - 44),
		right: Math.max(margin, input.viewportWidth - margin),
		width: Math.min(44, Math.max(0, input.viewportWidth - margin * 2)),
	};
	const computed = computePopoverPosition({
		anchorRect: input.anchorRect ?? fallbackAnchor,
		panelWidth: width,
		panelHeight: input.panelHeightPx,
		viewportWidth: input.viewportWidth,
		viewportHeight: input.viewportHeight,
		align: input.align ?? "end",
		preferredSide: input.preferredSide ?? "bottom",
		gapPx: input.gapPx ?? 6,
		marginPx: margin,
	});
	return {
		top: computed.top,
		left: computed.left,
		width,
		maxHeight: computed.maxHeight,
		openUpward: computed.openUpward,
	};
}

export function handleTelephonyPortalKeyDown(
	event: Pick<KeyboardEvent, "key" | "preventDefault" | "stopPropagation">,
	onClose: () => void,
): boolean {
	if (event.key !== "Escape") return false;
	event.preventDefault();
	event.stopPropagation();
	onClose();
	return true;
}

export function isOutsidePointerTarget(
	target: EventTarget | null,
	anchorContains: ((target: EventTarget) => boolean) | null,
	menuContains: ((target: EventTarget) => boolean) | null,
): boolean {
	if (!target) return false;
	if (anchorContains?.(target) || menuContains?.(target)) return false;
	return true;
}

export interface UseTelephonyPortalMenuOptions {
	readonly anchorRef?: React.RefObject<HTMLElement | null> | undefined;
	readonly menuRef: React.RefObject<HTMLDivElement | null>;
	readonly onClose: () => void;
	readonly panelWidthPx: number;
	readonly estimatedHeightPx: number;
	readonly preferredSide?: "bottom" | "top" | undefined;
}

export function useTelephonyPortalMenu({
	anchorRef,
	menuRef,
	onClose,
	panelWidthPx,
	estimatedHeightPx,
	preferredSide = "bottom",
}: UseTelephonyPortalMenuOptions): TelephonyMenuPosition | null {
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const [position, setPosition] = useState<TelephonyMenuPosition | null>(null);

	const updatePosition = useCallback(() => {
		if (typeof window === "undefined") return;
		const anchorRect = anchorRef?.current?.getBoundingClientRect() ?? null;
		const measuredHeight = menuRef.current?.offsetHeight ?? 0;
		const next = resolveTelephonyMenuPosition({
			anchorRect,
			panelWidthPx,
			panelHeightPx: measuredHeight > 0 ? measuredHeight : estimatedHeightPx,
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
			preferredSide,
			align: "end",
			gapPx: 6,
			marginPx: 8,
		});
		setPosition((prev) =>
			prev &&
			prev.top === next.top &&
			prev.left === next.left &&
			prev.width === next.width &&
			prev.maxHeight === next.maxHeight &&
			prev.openUpward === next.openUpward
				? prev
				: next,
		);
	}, [anchorRef, menuRef, panelWidthPx, estimatedHeightPx, preferredSide]);

	useIsomorphicLayoutEffect(() => {
		updatePosition();
	}, [updatePosition]);

	const isMounted = position !== null;
	useIsomorphicLayoutEffect(() => {
		if (!isMounted) return;
		updatePosition();
	}, [isMounted, updatePosition]);

	useEffect(() => {
		if (typeof window === "undefined" || typeof document === "undefined") return;
		const handleReposition = () => updatePosition();
		const handleOutside = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Node)) return;
			const anchorEl = anchorRef?.current ?? null;
			const menuEl = menuRef.current;
			if (
				isOutsidePointerTarget(
					target,
					anchorEl ? (t) => t instanceof Node && anchorEl.contains(t) : null,
					menuEl ? (t) => t instanceof Node && menuEl.contains(t) : null,
				)
			) {
				onCloseRef.current();
			}
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			handleTelephonyPortalKeyDown(event, () => onCloseRef.current());
		};

		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		document.addEventListener("mousedown", handleOutside);
		window.addEventListener("keydown", handleKeyDown, true);
		return () => {
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			document.removeEventListener("mousedown", handleOutside);
			window.removeEventListener("keydown", handleKeyDown, true);
		};
	}, [anchorRef, menuRef, updatePosition]);

	return position;
}

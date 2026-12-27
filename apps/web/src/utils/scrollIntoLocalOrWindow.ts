import { motionSafeScrollBehavior, prefersReducedMotion } from "../motionPreference";
import {
	type LocalScrollLogicalPosition,
	type LocalScrollOptions,
	scrollElementIntoLocalContainer,
} from "./localScroll";

const SCROLLABLE_OVERFLOW_VALUES = new Set(["auto", "scroll", "overlay"]);

function isDocumentScrollRoot(el: Element): boolean {
	if (typeof document === "undefined") return false;
	return el === document.documentElement || el === document.body;
}

function readOverflowValue(el: HTMLElement, axis: "x" | "y"): string {
	if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
		const computed = window.getComputedStyle(el);
		const value = axis === "x" ? computed.overflowX : computed.overflowY;
		if (typeof value === "string" && value.trim().length > 0) {
			return value.trim().toLowerCase();
		}
	}
	const inlineStyle = axis === "x" ? el.style?.overflowX : el.style?.overflowY;
	if (typeof inlineStyle === "string" && inlineStyle.trim().length > 0) {
		return inlineStyle.trim().toLowerCase();
	}
	const shorthand = el.style?.overflow;
	if (typeof shorthand === "string" && shorthand.trim().length > 0) {
		return shorthand.trim().toLowerCase();
	}
	return "";
}

function readScrollMarginTop(target: Element): number {
	if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
		return 0;
	}
	const raw = window.getComputedStyle(target).scrollMarginTop;
	const parsed = Number.parseFloat(raw);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function isFiniteRect(rect: DOMRect | undefined): rect is DOMRect {
	if (!rect) return false;
	return (
		Number.isFinite(rect.top) &&
		Number.isFinite(rect.bottom) &&
		Number.isFinite(rect.left) &&
		Number.isFinite(rect.right) &&
		Number.isFinite(rect.width) &&
		Number.isFinite(rect.height)
	);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

export function findNearestScrollableAncestor(
	target: Element | null | undefined,
	axis: "x" | "y",
): HTMLElement | null {
	let current = target?.parentElement ?? null;
	while (current && !isDocumentScrollRoot(current)) {
		if (SCROLLABLE_OVERFLOW_VALUES.has(readOverflowValue(current, axis))) {
			return current;
		}
		current = current.parentElement;
	}
	return null;
}

function computeWindowScrollTop(
	targetRect: DOMRect,
	block: LocalScrollLogicalPosition,
	clearance: number,
): number {
	const currentY = Number.isFinite(window.scrollY) ? window.scrollY : 0;
	const viewportH = Number.isFinite(window.innerHeight) ? window.innerHeight : 0;
	const scrollHeight =
		typeof document !== "undefined" && document.documentElement
			? document.documentElement.scrollHeight
			: viewportH;
	const maxY = Math.max(0, scrollHeight - viewportH);
	const elementTop = targetRect.top + currentY;
	const elementBottom = targetRect.bottom + currentY;

	let nextTop = currentY;
	if (block === "start") {
		nextTop = elementTop - clearance;
	} else if (block === "end") {
		nextTop = elementBottom - viewportH;
	} else if (block === "center") {
		nextTop = elementTop - (viewportH - targetRect.height) / 2;
	} else {
		if (targetRect.top - clearance < 0) {
			nextTop = elementTop - clearance;
		} else if (targetRect.bottom > viewportH) {
			nextTop = elementBottom - viewportH;
		}
	}
	return clamp(nextTop, 0, maxY);
}

function computeWindowScrollLeft(
	targetRect: DOMRect,
	inline: LocalScrollLogicalPosition,
): number {
	const currentX = Number.isFinite(window.scrollX) ? window.scrollX : 0;
	const viewportW = Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
	const scrollWidth =
		typeof document !== "undefined" && document.documentElement
			? document.documentElement.scrollWidth
			: viewportW;
	const maxX = Math.max(0, scrollWidth - viewportW);
	const elementLeft = targetRect.left + currentX;
	const elementRight = targetRect.right + currentX;

	let nextLeft = currentX;
	if (inline === "start") {
		nextLeft = elementLeft;
	} else if (inline === "end") {
		nextLeft = elementRight - viewportW;
	} else if (inline === "center") {
		nextLeft = elementLeft - (viewportW - targetRect.width) / 2;
	} else {
		if (targetRect.left < 0) {
			nextLeft = elementLeft;
		} else if (targetRect.right > viewportW) {
			nextLeft = elementRight - viewportW;
		}
	}
	return clamp(nextLeft, 0, maxX);
}

/**
 * Dual-context scroll helper for widgets/views mounted BOTH inside local overflow
 * containers (sheets/modals/panels) AND on standalone document-scrolling pages (e.g. /book).
 *
 * When a non-document scrollable ancestor (or explicit container) exists, delegates
 * strictly to `scrollElementIntoLocalContainer` and NEVER scrolls window/document.
 * Only when NO local scrollable ancestor exists does it fall back to `window.scrollTo`
 * with `prefers-reduced-motion`, `scroll-margin-top`, and `offsetTop` clearance.
 */
export function scrollIntoLocalOrWindow(
	target: Element | null | undefined,
	options: LocalScrollOptions = {},
): boolean {
	if (!target || typeof target.getBoundingClientRect !== "function") {
		return false;
	}

	const block = options.block ?? (options.inline === undefined ? "nearest" : undefined);
	const inline = options.inline;
	const explicitContainer =
		options.container && !isDocumentScrollRoot(options.container)
			? options.container
			: null;
	const hasLocalY = block !== undefined && Boolean(explicitContainer ?? findNearestScrollableAncestor(target, "y"));
	const hasLocalX = inline !== undefined && Boolean(explicitContainer ?? findNearestScrollableAncestor(target, "x"));

	if (hasLocalY || hasLocalX) {
		return scrollElementIntoLocalContainer(target, {
			...options,
			...(hasLocalY ? { block } : {}),
			...(hasLocalX ? { inline } : {}),
		});
	}

	if (typeof window === "undefined" || typeof window.scrollTo !== "function") {
		return false;
	}
	const rect = target.getBoundingClientRect();
	if (!isFiniteRect(rect)) {
		return false;
	}

	const extraOffsetTop =
		typeof options.offsetTop === "number" && Number.isFinite(options.offsetTop)
			? Math.max(0, options.offsetTop)
			: 0;
	const clearance = extraOffsetTop + readScrollMarginTop(target);
	const requestedBehavior = options.behavior ?? motionSafeScrollBehavior();
	const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : requestedBehavior;

	const currentY = Number.isFinite(window.scrollY) ? window.scrollY : 0;
	const currentX = Number.isFinite(window.scrollX) ? window.scrollX : 0;
	const patch: { top?: number; left?: number } = {};

	if (block !== undefined) {
		const nextTop = computeWindowScrollTop(rect, block, clearance);
		if (nextTop !== currentY) {
			patch.top = nextTop;
		}
	}
	if (inline !== undefined) {
		const nextLeft = computeWindowScrollLeft(rect, inline);
		if (nextLeft !== currentX) {
			patch.left = nextLeft;
		}
	}
	if (patch.top === undefined && patch.left === undefined) {
		return false;
	}
	window.scrollTo({ ...patch, behavior });
	return true;
}

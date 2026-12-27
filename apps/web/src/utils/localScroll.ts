import { motionSafeScrollBehavior, prefersReducedMotion } from "../motionPreference";

export type LocalScrollLogicalPosition = "start" | "center" | "end" | "nearest";

export interface LocalScrollOptions {
	readonly block?: LocalScrollLogicalPosition | undefined;
	readonly inline?: LocalScrollLogicalPosition | undefined;
	readonly behavior?: ScrollBehavior | undefined;
	/** Explicit local scroll container; document.documentElement and document.body are never scrolled. */
	readonly container?: HTMLElement | null | undefined;
	/** Extra top clearance in px (e.g. sticky subheader height) for block="start" or top edge of "nearest". */
	readonly offsetTop?: number | undefined;
}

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

function canScrollAxis(el: HTMLElement, axis: "x" | "y"): boolean {
	if (isDocumentScrollRoot(el)) return false;
	const overflow = readOverflowValue(el, axis);
	return SCROLLABLE_OVERFLOW_VALUES.has(overflow);
}

function findLocalScrollContainer(target: Element, axis: "x" | "y"): HTMLElement | null {
	let current = target.parentElement;
	while (current && !isDocumentScrollRoot(current)) {
		if (canScrollAxis(current, axis)) {
			return current;
		}
		current = current.parentElement;
	}
	return null;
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

function computeNextTop(
	targetRect: DOMRect,
	containerRect: DOMRect,
	container: HTMLElement,
	block: LocalScrollLogicalPosition,
	clearance: number,
): number {
	const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
	const currentTop = container.scrollTop;
	const elementTop = targetRect.top - containerRect.top + currentTop;
	const elementBottom = targetRect.bottom - containerRect.top + currentTop;

	let nextTop = currentTop;
	if (block === "start") {
		nextTop = elementTop - clearance;
	} else if (block === "end") {
		nextTop = elementBottom - container.clientHeight;
	} else if (block === "center") {
		nextTop = elementTop - (container.clientHeight - targetRect.height) / 2;
	} else {
		if (elementTop - clearance < currentTop) {
			nextTop = elementTop - clearance;
		} else if (elementBottom > currentTop + container.clientHeight) {
			nextTop = elementBottom - container.clientHeight;
		}
	}
	return clamp(nextTop, 0, maxTop);
}

function computeNextLeft(
	targetRect: DOMRect,
	containerRect: DOMRect,
	container: HTMLElement,
	inline: LocalScrollLogicalPosition,
): number {
	const maxLeft = Math.max(0, container.scrollWidth - container.clientWidth);
	const currentLeft = container.scrollLeft;
	const elementLeft = targetRect.left - containerRect.left + currentLeft;
	const elementRight = targetRect.right - containerRect.left + currentLeft;

	let nextLeft = currentLeft;
	if (inline === "start") {
		nextLeft = elementLeft;
	} else if (inline === "end") {
		nextLeft = elementRight - container.clientWidth;
	} else if (inline === "center") {
		nextLeft = elementLeft - (container.clientWidth - targetRect.width) / 2;
	} else {
		if (elementLeft < currentLeft) {
			nextLeft = elementLeft;
		} else if (elementRight > currentLeft + container.clientWidth) {
			nextLeft = elementRight - container.clientWidth;
		}
	}
	return clamp(nextLeft, 0, maxLeft);
}

function applyScrollPatch(
	container: HTMLElement,
	patch: { readonly top?: number; readonly left?: number },
	behavior: ScrollBehavior,
): void {
	if (typeof container.scrollTo === "function") {
		container.scrollTo({ ...patch, behavior });
		return;
	}
	if (patch.top !== undefined) {
		container.scrollTop = patch.top;
	}
	if (patch.left !== undefined) {
		container.scrollLeft = patch.left;
	}
}

/**
 * Scrolls an element into view strictly inside its nearest scrollable local container
 * without ever moving window.scrollY / window.scrollX / documentElement / body.
 * Respects prefers-reduced-motion. Safe no-op in SSR/jsdom/missing container.
 */
export function scrollElementIntoLocalContainer(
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
			: options.container
				? null
				: undefined;

	if (explicitContainer === null) {
		return false;
	}

	const verticalContainer =
		block !== undefined ? (explicitContainer ?? findLocalScrollContainer(target, "y")) : null;
	const horizontalContainer =
		inline !== undefined ? (explicitContainer ?? findLocalScrollContainer(target, "x")) : null;

	if (!verticalContainer && !horizontalContainer) {
		return false;
	}

	const targetRect = target.getBoundingClientRect();
	if (!isFiniteRect(targetRect)) {
		return false;
	}

	const requestedBehavior = options.behavior ?? motionSafeScrollBehavior();
	const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : requestedBehavior;
	const extraOffsetTop = typeof options.offsetTop === "number" && Number.isFinite(options.offsetTop)
		? Math.max(0, options.offsetTop)
		: 0;
	const clearance = extraOffsetTop + readScrollMarginTop(target);

	let scrolled = false;

	if (verticalContainer && horizontalContainer && verticalContainer === horizontalContainer) {
		const containerRect = verticalContainer.getBoundingClientRect();
		if (!isFiniteRect(containerRect)) return false;
		const nextTop =
			block !== undefined
				? computeNextTop(targetRect, containerRect, verticalContainer, block, clearance)
				: undefined;
		const nextLeft =
			inline !== undefined
				? computeNextLeft(targetRect, containerRect, horizontalContainer, inline)
				: undefined;
		const patch: { top?: number; left?: number } = {};
		if (nextTop !== undefined && nextTop !== verticalContainer.scrollTop) {
			patch.top = nextTop;
		}
		if (nextLeft !== undefined && nextLeft !== horizontalContainer.scrollLeft) {
			patch.left = nextLeft;
		}
		if (patch.top !== undefined || patch.left !== undefined) {
			applyScrollPatch(verticalContainer, patch, behavior);
			scrolled = true;
		}
		return scrolled;
	}

	if (verticalContainer && block !== undefined) {
		const containerRect = verticalContainer.getBoundingClientRect();
		if (isFiniteRect(containerRect)) {
			const nextTop = computeNextTop(targetRect, containerRect, verticalContainer, block, clearance);
			if (nextTop !== verticalContainer.scrollTop) {
				applyScrollPatch(verticalContainer, { top: nextTop }, behavior);
				scrolled = true;
			}
		}
	}

	if (horizontalContainer && inline !== undefined) {
		const containerRect = horizontalContainer.getBoundingClientRect();
		if (isFiniteRect(containerRect)) {
			const nextLeft = computeNextLeft(targetRect, containerRect, horizontalContainer, inline);
			if (nextLeft !== horizontalContainer.scrollLeft) {
				applyScrollPatch(horizontalContainer, { left: nextLeft }, behavior);
				scrolled = true;
			}
		}
	}

	return scrolled;
}

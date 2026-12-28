/**
 * popoverPositionMath.ts — SSOT viewport-aware positioning math for portal-backed
 * Popover, DropdownMenu, Select, and Presence Tooltip primitives.
 *
 * Guarantees that panels flip upward when space below is insufficient and clamp
 * `top` against `viewportHeight - panelHeight - margin` so menus never clip off
 * the bottom or top viewport edges.
 */

export interface PopoverAnchorRect {
	readonly top: number;
	readonly bottom: number;
	readonly left: number;
	readonly right: number;
	readonly width: number;
}

export interface ComputePopoverPositionInput {
	readonly anchorRect: PopoverAnchorRect;
	readonly panelWidth: number;
	readonly panelHeight: number;
	readonly viewportWidth: number;
	readonly viewportHeight: number;
	readonly align?: "start" | "center" | "end" | undefined;
	readonly preferredSide?: "bottom" | "top" | undefined;
	readonly gapPx?: number | undefined;
	readonly marginPx?: number | undefined;
}

export interface ComputedPopoverPosition {
	readonly top: number;
	readonly left: number;
	readonly maxHeight: number;
	readonly openUpward: boolean;
}

export function computePopoverPosition(
	input: ComputePopoverPositionInput,
): ComputedPopoverPosition {
	const margin = input.marginPx ?? 8;
	const gap = input.gapPx ?? 6;
	const align = input.align ?? "start";
	const preferredSide = input.preferredSide ?? "bottom";
	const safePanelWidth = Math.max(
		0,
		Math.min(input.panelWidth, Math.max(0, input.viewportWidth - margin * 2)),
	);
	const maxHeight = Math.max(80, input.viewportHeight - margin * 2);
	const safePanelHeight = Math.min(Math.max(0, input.panelHeight), maxHeight);

	let rawLeft = input.anchorRect.left;
	if (align === "center") {
		rawLeft = input.anchorRect.left + input.anchorRect.width / 2 - safePanelWidth / 2;
	} else if (align === "end") {
		rawLeft = input.anchorRect.right - safePanelWidth;
	}
	const maxLeft = Math.max(margin, input.viewportWidth - safePanelWidth - margin);
	const left = Math.max(margin, Math.min(maxLeft, rawLeft));

	const fitsBelow =
		input.anchorRect.bottom + gap + safePanelHeight <= input.viewportHeight - margin;
	const spaceBelow = Math.max(0, input.viewportHeight - input.anchorRect.bottom - margin);
	const spaceAbove = Math.max(0, input.anchorRect.top - margin);

	let openUpward: boolean;
	if (preferredSide === "top") {
		const fitsAbove = input.anchorRect.top - gap - safePanelHeight >= margin;
		openUpward = fitsAbove || spaceAbove >= spaceBelow;
	} else {
		openUpward = !fitsBelow && spaceAbove > spaceBelow;
	}

	const maxTop = Math.max(margin, input.viewportHeight - safePanelHeight - margin);
	const rawTop = openUpward
		? input.anchorRect.top - safePanelHeight - gap
		: input.anchorRect.bottom + gap;
	const top = Math.max(margin, Math.min(maxTop, rawTop));

	return { top, left, maxHeight, openUpward };
}

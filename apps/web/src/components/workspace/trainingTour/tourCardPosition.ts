import type React from "react";

export const TOUR_SPOTLIGHT_Z_INDEX = 160;
export const TOUR_HALO_Z_INDEX = 170;
export const TOUR_BEACON_Z_INDEX = 180;
export const TOUR_CARD_Z_INDEX = 190;

export function computeCardPosition(targetRect: DOMRect | null): React.CSSProperties {
	if (!targetRect) {
		return {
			position: "fixed",
			bottom: 24,
			right: 24,
			zIndex: TOUR_CARD_Z_INDEX,
		};
	}

	const margin = 14;
	const cardH = 280;
	const vw = typeof window !== "undefined" ? window.innerWidth : 1366;
	const vh = typeof window !== "undefined" ? window.innerHeight : 768;
	const edgePadding = vw <= 480 ? 12 : 16;
	const cardW = Math.max(240, Math.min(390, vw - edgePadding * 2));

	const top =
		targetRect.bottom + cardH + margin <= vh
			? targetRect.bottom + margin
			: targetRect.top - cardH - margin >= 0
				? targetRect.top - cardH - margin
				: Math.max(edgePadding, vh - cardH - edgePadding);

	const left =
		targetRect.left + cardW <= vw - edgePadding
			? Math.max(edgePadding, targetRect.left)
			: Math.max(edgePadding, vw - cardW - edgePadding);

	return {
		position: "fixed",
		top: Math.round(top),
		left: Math.round(left),
		width: Math.round(cardW),
		maxWidth: `calc(100vw - ${edgePadding * 2}px)`,
		zIndex: TOUR_CARD_Z_INDEX,
	};
}

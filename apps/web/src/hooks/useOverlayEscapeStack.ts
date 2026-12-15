import { useEffect, useId, useRef } from "react";
import {
	OVERLAY_PRIORITY,
	clearModalBackStack,
	getModalBackStackDepth,
	getOverlayStackSnapshot,
	handleHardwareBackAction,
	initCapacitorHardwareBackStack,
	peekTopOverlayId,
	popTopOverlay,
	pushModalBackHandler,
} from "../native/mobile/modalBackStack";

export {
	OVERLAY_PRIORITY,
	clearModalBackStack,
	getModalBackStackDepth,
	getOverlayStackSnapshot,
	handleHardwareBackAction,
	initCapacitorHardwareBackStack,
	peekTopOverlayId,
	popTopOverlay,
};

export interface UseOverlayEscapeStackOptions {
	readonly id?: string | undefined;
	readonly isOpen: boolean;
	readonly onClose: () => boolean | void;
	readonly priority?: number | undefined;
}

/**
 * Registers an open overlay/popover/modal/drawer in the single global LIFO Escape stack.
 * Using a ref for `onClose` guarantees handler identity churn never reorders the stack.
 */
export function useOverlayEscapeStack({
	id,
	isOpen,
	onClose,
	priority = OVERLAY_PRIORITY.MODAL,
}: UseOverlayEscapeStackOptions): string {
	const generatedId = useId();
	const effectiveId = id || `overlay-${generatedId}`;
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	useEffect(() => {
		if (!isOpen) return undefined;
		return pushModalBackHandler(
			effectiveId,
			() => onCloseRef.current(),
			priority,
		);
	}, [effectiveId, isOpen, priority]);

	return effectiveId;
}

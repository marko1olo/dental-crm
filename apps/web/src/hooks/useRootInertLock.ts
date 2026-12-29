import { useEffect } from "react";

export interface RootInertTarget {
	hasAttribute(name: string): boolean;
	getAttribute(name: string): string | null;
	setAttribute(name: string, value: string): void;
	removeAttribute(name: string): void;
}

interface RootInertState {
	activeLocks: number;
	hadInert: boolean;
	prevAriaHidden: string | null;
}

const rootInertStates = new WeakMap<RootInertTarget, RootInertState>();

/**
 * Refcounted inert + aria-hidden lock strictly on the app root (#root).
 * Keeps document.body portals (selects, menus, toasts, nested modals) interactive
 * while preventing background DOM focus, clicks, and pCTA leaks behind open modals.
 */
export function acquireRootInertLock(rootEl?: RootInertTarget | null): () => void {
	const target =
		rootEl ??
		(typeof document !== "undefined" ? document.getElementById("root") : null);
	if (!target) {
		return () => {};
	}

	const existing = rootInertStates.get(target);
	if (!existing || existing.activeLocks === 0) {
		rootInertStates.set(target, {
			activeLocks: 1,
			hadInert: target.hasAttribute("inert"),
			prevAriaHidden: target.getAttribute("aria-hidden"),
		});
		target.setAttribute("inert", "");
		target.setAttribute("aria-hidden", "true");
	} else {
		existing.activeLocks += 1;
	}

	let released = false;
	return () => {
		if (released) return;
		released = true;
		const state = rootInertStates.get(target);
		if (!state) return;
		state.activeLocks = Math.max(0, state.activeLocks - 1);
		if (state.activeLocks === 0) {
			if (!state.hadInert) {
				target.removeAttribute("inert");
			}
			if (state.prevAriaHidden === null) {
				target.removeAttribute("aria-hidden");
			} else {
				target.setAttribute("aria-hidden", state.prevAriaHidden);
			}
			rootInertStates.delete(target);
		}
	};
}

export function useRootInertLock(active: boolean): void {
	useEffect(() => {
		if (!active) return;
		return acquireRootInertLock();
	}, [active]);
}

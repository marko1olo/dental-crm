import { useCallback, useEffect, useState } from "react";
import type { QuestStep } from "../trainingTourModules/trainingTourTypes";
import type { AppView } from "../../../utils/routeUtils";
import { clientLogger } from "../../../services/logging/clientLogger";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { scrollIntoLocalOrWindow } from "../../../utils/scrollIntoLocalOrWindow";
import { resolveClinicRoute, resolvedClinicRouteToAppView } from "../../../router/routeResolver";

function isElementVisibleForTour(el: HTMLElement): boolean {
	if (typeof el.getBoundingClientRect !== "function") return false;
	const rect = el.getBoundingClientRect();
	if (rect.width <= 0 || rect.height <= 0) return false;
	if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
		const style = window.getComputedStyle(el);
		if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
			return false;
		}
	}
	return true;
}

/**
 * Selects the first visible (non-zero rect, not display:none/visibility:hidden) matching element.
 * Prevents hidden topbar clones (e.g. #topbar-booking-action-btn on #schedule) from masking visible toolbar targets.
 */
export function findVisibleTourTarget(
	selector: string | undefined,
	fallbackSelector?: string | undefined,
): HTMLElement | null {
	if (typeof document === "undefined") return null;
	const selectorList = [selector, fallbackSelector].filter(
		(raw): raw is string => typeof raw === "string" && raw.trim().length > 0,
	);
	for (const rawSelector of selectorList) {
		try {
			const matches = document.querySelectorAll<HTMLElement>(rawSelector);
			for (const candidate of Array.from(matches)) {
				if (isElementVisibleForTour(candidate)) {
					return candidate;
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[trainingTour] Selector lookup failed", err);
		}
	}
	return null;
}

export function useTargetMeasurement(
	isOpen: boolean,
	currentStep: QuestStep | null,
	setCurrentView: (view: AppView) => void,
) {
	const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

	const updateTargetMeasurement = useCallback(() => {
		if (!isOpen || !currentStep) {
			setTargetRect(null);
			return;
		}
		if (currentStep.viewTarget && typeof window !== "undefined") {
			const currentAppView = resolvedClinicRouteToAppView(
				resolveClinicRoute(window.location.search, window.location.hash),
			);
			if (currentAppView && currentAppView !== currentStep.viewTarget) {
				setTargetRect(null);
				return;
			}
		}
		const targetEl = findVisibleTourTarget(
			currentStep.targetSelector,
			currentStep.fallbackTargetSelector,
		);
		if (targetEl) {
			const rect = targetEl.getBoundingClientRect();
			if (rect.width > 0 && rect.height > 0) {
				setTargetRect(rect);
				return;
			}
		}
		setTargetRect(null);
	}, [isOpen, currentStep]);

	useEffect(() => {
		if (!isOpen || !currentStep) return;
		try {
			const el = findVisibleTourTarget(
				currentStep.targetSelector,
				currentStep.fallbackTargetSelector,
			);
			if (el && typeof el.getBoundingClientRect === "function") {
				const rect = el.getBoundingClientRect();
				if ((rect.top < 16 || rect.left < 16 || rect.bottom > window.innerHeight - 16 || rect.right > window.innerWidth - 16)) {
					scrollIntoLocalOrWindow(el, { block: "nearest", inline: "nearest" });
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[trainingTour] Scroll target into view failed", err);
		}
	}, [isOpen, currentStep]);

	useEffect(() => {
		if (!isOpen || !currentStep) return;
		let rafId: number | null = null;
		const scheduleUpdate = () => {
			if (rafId !== null) cancelAnimationFrame(rafId);
			rafId = requestAnimationFrame(() => { updateTargetMeasurement(); });
		};
		scheduleUpdate();
		const retryTimers = [50, 120, 250, 500, 1000].map((d) => setTimeout(scheduleUpdate, d));
		let mutationObserver: MutationObserver | null = null;
		if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && document.body) {
			mutationObserver = new MutationObserver(() => scheduleUpdate());
			mutationObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-hidden"] });
		}
		let resizeObserver: ResizeObserver | null = null;
		let targetEl: HTMLElement | null = null;
		try {
			targetEl = findVisibleTourTarget(
				currentStep.targetSelector,
				currentStep.fallbackTargetSelector,
			);
			if (targetEl && typeof ResizeObserver !== "undefined") {
				resizeObserver = new ResizeObserver(() => scheduleUpdate());
				resizeObserver.observe(targetEl);
			}
		} catch (err: unknown) {
			clientLogger.warn("[trainingTour] ResizeObserver attach failed", err);
		}
		window.addEventListener("resize", scheduleUpdate, { passive: true });
		window.addEventListener("scroll", scheduleUpdate, true);
		return () => {
			if (rafId !== null) cancelAnimationFrame(rafId);
			retryTimers.forEach(clearTimeout);
			if (mutationObserver) mutationObserver.disconnect();
			if (resizeObserver && targetEl) resizeObserver.disconnect();
			window.removeEventListener("resize", scheduleUpdate);
			window.removeEventListener("scroll", scheduleUpdate, true);
		};
	}, [isOpen, currentStep, updateTargetMeasurement]);

	useEffect(() => {
		if (!isOpen || !currentStep?.viewTarget) return;
		const timer = setTimeout(() => {
			const currentAppView =
				typeof window !== "undefined"
					? resolvedClinicRouteToAppView(resolveClinicRoute(window.location.search, window.location.hash))
					: null;
			if (currentStep.viewTarget && currentAppView !== currentStep.viewTarget) {
				setCurrentView(currentStep.viewTarget);
				navigateClinicHash({
					view: currentStep.viewTarget,
					preserveParams: true,
				});
			}
		}, 100);
		return () => clearTimeout(timer);
	}, [isOpen, currentStep, setCurrentView]);

	return { targetRect };
}

/**
 * useDicomClickOutside.ts — Хук закрытия выпадающих панелей при клике вне их области
 * Mandate 8b: строго <= 120 строк.
 */

import { useEffect, type RefObject } from "react";

interface Refs {
	measureMenuRef: RefObject<HTMLDivElement | null>;
	windowPanelRef: RefObject<HTMLDivElement | null>;
	clippingPanelRef: RefObject<HTMLDivElement | null>;
	setIsMeasureMenuOpen: (v: boolean) => void;
	setIsWindowPanelOpen: (v: boolean) => void;
	setIsClippingPanelOpen: (v: boolean) => void;
}

export function useDicomClickOutside({
	measureMenuRef,
	windowPanelRef,
	clippingPanelRef,
	setIsMeasureMenuOpen,
	setIsWindowPanelOpen,
	setIsClippingPanelOpen,
}: Refs) {
	useEffect(() => {
		const handleClickOutside = (e: MouseEvent) => {
			const target = e.target;
			if (!(target instanceof Node)) return;
			const targetElement = target instanceof Element ? target : target.parentElement;
			if (measureMenuRef.current && !measureMenuRef.current.contains(target)) {
				setIsMeasureMenuOpen(false);
			}
			if (
				windowPanelRef.current &&
				!windowPanelRef.current.contains(target) &&
				!targetElement?.closest("#btn-ez3d-window-panel") &&
				!targetElement?.closest("#btn-dicom-window-panel")
			) {
				setIsWindowPanelOpen(false);
			}
			if (
				clippingPanelRef.current &&
				!clippingPanelRef.current.contains(target) &&
				!targetElement?.closest("#btn-ez3d-clipping-panel") &&
				!targetElement?.closest("#btn-dicom-clipping-panel")
			) {
				setIsClippingPanelOpen(false);
			}
		};
		document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [measureMenuRef, windowPanelRef, clippingPanelRef, setIsMeasureMenuOpen, setIsWindowPanelOpen, setIsClippingPanelOpen]);
}

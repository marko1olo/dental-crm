/**
 * apps/web/src/components/perio/usePerioKeyboardNavigation.ts
 *
 * Клинический хук клавиатурной навигации и быстрого зондирования пародонта (канонический анатомический обход):
 * - Клавиши 1..9, 10..15 мм (двузначный таймер ввода)
 * - Пробел: переключение кровоточивости (BOP)
 * - Tab / Shift+Tab: обход поверхностей зуба (DB, B, MB, DL, L, ML)
 * - Стрелки Влево/Вправо: переход между зубами зубного ряда
 * - Стрелки Вверх/Вниз: переключение вестибулярного/орального аспекта
 * Mandate 8b: File <= 150 lines.
 */

import { useCallback, useEffect, useRef } from "react";
import type { PerioToothRecord, ProbingStep } from "@dental/shared";
import { ALL_PERIO_TEETH, calculateClinicalAttachmentLevel } from "@dental/shared";
import { showToast } from "../GlobalToast";
import type { SiteKey } from "./perioCatalogData";

function toSiteKey(raw: string): SiteKey | null {
	if (
		raw === "distoBuccal" ||
		raw === "midBuccal" ||
		raw === "mesioBuccal" ||
		raw === "distoLingual" ||
		raw === "midLingual" ||
		raw === "mesioLingual"
	) {
		return raw;
	}
	return null;
}

export interface UsePerioKeyboardNavigationOptions {
	readonly isOpen: boolean;
	readonly selectedToothNum: number | null;
	readonly selectedSiteKey: SiteKey;
	readonly probingSequence: readonly ProbingStep[];
	readonly teeth?: readonly PerioToothRecord[] | undefined;
	readonly setTeeth: React.Dispatch<React.SetStateAction<PerioToothRecord[]>>;
	readonly setSelectedToothNum: (toothNumber: number | null) => void;
	readonly setSelectedSiteKey: (siteKey: SiteKey) => void;
}

export function usePerioKeyboardNavigation({
	isOpen,
	selectedToothNum,
	selectedSiteKey,
	probingSequence,
	teeth,
	setTeeth,
	setSelectedToothNum,
	setSelectedSiteKey,
}: UsePerioKeyboardNavigationOptions) {
	const twoDigitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pendingOneRef = useRef<boolean>(false);

	const isSelectedToothMissing = Boolean(
		selectedToothNum !== null && teeth?.find((t) => t.toothNumber === selectedToothNum)?.isMissing,
	);

	const clearTimers = useCallback(() => {
		if (twoDigitTimerRef.current) clearTimeout(twoDigitTimerRef.current);
		pendingOneRef.current = false;
	}, []);

	const handleUpdateDepth = useCallback((depth: number) => {
		if (selectedToothNum === null) {
			showToast("Выберите зуб на карте зондирования", "warning", 2500);
			return;
		}
		if (isSelectedToothMissing) return;
		setTeeth((prev) => prev.map((t) => {
			if (t.toothNumber !== selectedToothNum) return t;
			const site = t[selectedSiteKey] || { probingDepthMm: 2, gingivalMarginMm: 0, bleedingOnProbing: false, plaque: false, calculus: false, suppuration: false };
			return { ...t, [selectedSiteKey]: { ...site, probingDepthMm: depth, calMm: calculateClinicalAttachmentLevel(depth, site.gingivalMarginMm || 0) } };
		}));

		// Канонический непрерывный анатомический обход зубной дуги: непрерывный проход по всей челюсти
		if (probingSequence.length > 0) {
			const currIdx = probingSequence.findIndex((s) => s.toothNumber === selectedToothNum && s.siteKey === selectedSiteKey);
			if (currIdx >= 0 && currIdx < probingSequence.length - 1) {
				const nextStep = probingSequence[currIdx + 1];
				const nextSite = nextStep ? toSiteKey(nextStep.siteKey) : null;
				if (nextStep && nextSite) { setSelectedToothNum(nextStep.toothNumber); setSelectedSiteKey(nextSite); }
			} else if (currIdx === probingSequence.length - 1) {
				const firstStep = probingSequence[0];
				const firstSite = firstStep ? toSiteKey(firstStep.siteKey) : null;
				if (firstStep && firstSite) { setSelectedToothNum(firstStep.toothNumber); setSelectedSiteKey(firstSite); }
				showToast("✓ Полный анатомический цикл зондирования завершён", "success");
			}
		}
	}, [isSelectedToothMissing, selectedToothNum, selectedSiteKey, probingSequence, setTeeth, setSelectedToothNum, setSelectedSiteKey]);

	const handleToggleBop = useCallback(() => {
		if (selectedToothNum === null || isSelectedToothMissing) return;
		setTeeth((prev) => prev.map((t) => t.toothNumber !== selectedToothNum ? t : { ...t, [selectedSiteKey]: { ...(t[selectedSiteKey] || { probingDepthMm: 2, gingivalMarginMm: 0, bleedingOnProbing: false, plaque: false, calculus: false, suppuration: false }), bleedingOnProbing: !t[selectedSiteKey]?.bleedingOnProbing } }));
	}, [isSelectedToothMissing, selectedToothNum, selectedSiteKey, setTeeth]);

	const handleTogglePlaque = useCallback(() => {
		if (selectedToothNum === null || isSelectedToothMissing) return;
		setTeeth((prev) => prev.map((t) => t.toothNumber !== selectedToothNum ? t : { ...t, [selectedSiteKey]: { ...(t[selectedSiteKey] || { probingDepthMm: 2, gingivalMarginMm: 0, bleedingOnProbing: false, plaque: false, calculus: false, suppuration: false }), plaque: !t[selectedSiteKey]?.plaque } }));
	}, [isSelectedToothMissing, selectedToothNum, selectedSiteKey, setTeeth]);

	const handleToggleSuppuration = useCallback(() => {
		if (selectedToothNum === null || isSelectedToothMissing) return;
		setTeeth((prev) => prev.map((t) => {
			if (t.toothNumber !== selectedToothNum) return t;
			const site = t[selectedSiteKey] || { probingDepthMm: 2, gingivalMarginMm: 0, bleedingOnProbing: false, plaque: false, calculus: false, suppuration: false };
			return { ...t, [selectedSiteKey]: { ...site, suppuration: !site.suppuration } };
		}));
	}, [isSelectedToothMissing, selectedToothNum, selectedSiteKey, setTeeth]);

	const handleUpdateGingivalMargin = useCallback((gm: number) => {
		if (selectedToothNum === null || isSelectedToothMissing) return;
		setTeeth((prev) => prev.map((t) => {
			if (t.toothNumber !== selectedToothNum) return t;
			const site = t[selectedSiteKey] || { probingDepthMm: 2, gingivalMarginMm: 0, bleedingOnProbing: false, plaque: false, calculus: false, suppuration: false };
			return { ...t, [selectedSiteKey]: { ...site, gingivalMarginMm: gm, calMm: calculateClinicalAttachmentLevel(site.probingDepthMm ?? 2, gm) } };
		}));
	}, [isSelectedToothMissing, selectedToothNum, selectedSiteKey, setTeeth]);

	const handleUpdateMobility = useCallback((mobility: 0 | 1 | 2 | 3) => {
		if (selectedToothNum === null || isSelectedToothMissing) return;
		setTeeth((prev) => prev.map((t) => (t.toothNumber === selectedToothNum ? { ...t, mobility } : t)));
	}, [isSelectedToothMissing, selectedToothNum, setTeeth]);

	const handleUpdateFurcation = useCallback((furcation: 0 | 1 | 2 | 3) => {
		if (selectedToothNum === null || isSelectedToothMissing) return;
		setTeeth((prev) => prev.map((t) => (t.toothNumber === selectedToothNum ? { ...t, furcation } : t)));
	}, [isSelectedToothMissing, selectedToothNum, setTeeth]);

	const handleNavigateSite = useCallback((direction: "next" | "prev") => {
		if (probingSequence.length === 0) return;
		const currIdx =
			selectedToothNum !== null
				? probingSequence.findIndex((s) => s.toothNumber === selectedToothNum && s.siteKey === selectedSiteKey)
				: -1;
		const targetIdx = direction === "next" ? (currIdx >= 0 && currIdx < probingSequence.length - 1 ? currIdx + 1 : 0) : (currIdx > 0 ? currIdx - 1 : probingSequence.length - 1);
		const step = probingSequence[targetIdx];
		const targetSite = step ? toSiteKey(step.siteKey) : null;
		if (step && targetSite) { setSelectedToothNum(step.toothNumber); setSelectedSiteKey(targetSite); }
	}, [selectedToothNum, selectedSiteKey, probingSequence, setSelectedToothNum, setSelectedSiteKey]);

	const handleNavigateTooth = useCallback((direction: "next" | "prev") => {
		const perioTeeth: readonly number[] = ALL_PERIO_TEETH;
		const tIdx = selectedToothNum !== null ? perioTeeth.indexOf(selectedToothNum) : -1;
		const target = direction === "next" ? (tIdx >= 0 && tIdx < perioTeeth.length - 1 ? perioTeeth[tIdx + 1] : perioTeeth[0]) : (tIdx > 0 ? perioTeeth[tIdx - 1] : perioTeeth[perioTeeth.length - 1]);
		if (target !== undefined) setSelectedToothNum(target);
	}, [selectedToothNum, setSelectedToothNum]);

	const handleToggleJawAspect = useCallback(() => {
		const aspectMap: Record<SiteKey, SiteKey> = { distoBuccal: "distoLingual", midBuccal: "midLingual", mesioBuccal: "mesioLingual", distoLingual: "distoBuccal", midLingual: "midBuccal", mesioLingual: "mesioBuccal" };
		setSelectedSiteKey(aspectMap[selectedSiteKey] || selectedSiteKey);
	}, [selectedSiteKey, setSelectedSiteKey]);

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			const tag = e.target instanceof HTMLElement ? e.target.tagName : undefined;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

			if (isSelectedToothMissing && ((e.key >= "0" && e.key <= "9") || e.code === "Space" || e.key === " ")) {
				e.preventDefault();
				return;
			}

			if (pendingOneRef.current && e.key >= "0" && e.key <= "5") {
				e.preventDefault();
				if (twoDigitTimerRef.current) clearTimeout(twoDigitTimerRef.current);
				pendingOneRef.current = false;
				handleUpdateDepth(10 + Number(e.key));
				return;
			}
			if (twoDigitTimerRef.current) clearTimeout(twoDigitTimerRef.current);
			pendingOneRef.current = false;
			if (e.key === "1") {
				e.preventDefault();
				pendingOneRef.current = true;
				twoDigitTimerRef.current = setTimeout(() => { pendingOneRef.current = false; handleUpdateDepth(1); }, 650);
				return;
			}
			if (e.key === "0") { e.preventDefault(); handleUpdateDepth(0); }
			else if (e.key >= "2" && e.key <= "9") { e.preventDefault(); handleUpdateDepth(Number(e.key)); }
			else if (e.code === "Space" || e.key === " ") { e.preventDefault(); handleToggleBop(); }
			else if (e.key === "Tab") { e.preventDefault(); handleNavigateSite(e.shiftKey ? "prev" : "next"); }
			else if (e.key === "ArrowRight") { e.preventDefault(); handleNavigateTooth("next"); }
			else if (e.key === "ArrowLeft") { e.preventDefault(); handleNavigateTooth("prev"); }
			else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); handleToggleJawAspect(); }
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => {
			window.removeEventListener("keydown", handleKeyDown);
			if (twoDigitTimerRef.current) clearTimeout(twoDigitTimerRef.current);
		};
	}, [isOpen, isSelectedToothMissing, handleUpdateDepth, handleToggleBop, handleNavigateSite, handleNavigateTooth, handleToggleJawAspect]);

	return {
		handleUpdateDepth,
		handleToggleBop,
		handleTogglePlaque,
		handleToggleSuppuration,
		handleUpdateGingivalMargin,
		handleUpdateMobility,
		handleUpdateFurcation,
		handleNavigateSite,
		handleNavigateTooth,
		handleToggleJawAspect,
		clearTimers,
	};
}

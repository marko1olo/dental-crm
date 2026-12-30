/**
 * state/useCbctWindowAndDisplayState.ts — Layer 3 state hook for CBCT volume lifecycle,
 * doctor defaults, scoped window/level overrides (with Alt modifier), and display filters.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	type CbctViewportType,
	type CbctVoxelVolume,
	type SlabProjectionMode,
	sealReactTypedArrayProps,
} from "../../cbctMprMath";
import { loadDoctorCbctSettings } from "../../cbctLutMath";
import {
	type CbctViewportWindowOverrides,
	type CbctWindowScope,
	applyScopedWindowChange,
	resolveEffectiveWindowScope,
	resolveViewportWindow,
} from "../../mpr/cbctStudioTypes";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../../utils/demoModeEngine.js";

export interface UseCbctWindowAndDisplayStateParams {
	readonly initialVolume?: CbctVoxelVolume | null | undefined;
	readonly patientId?: string | undefined;
	readonly activeViewport: CbctViewportType;
}

export function useCbctWindowAndDisplayState({
	initialVolume,
	patientId,
	activeViewport,
}: UseCbctWindowAndDisplayStateParams) {
	const [volume, setVolumeRaw] = useState<CbctVoxelVolume | null>(() => {
		if (initialVolume) return sealReactTypedArrayProps(initialVolume, ["data"]);
		if ((isDemoShowcaseMode() || isDemoPatientId(patientId)) && typeof window !== "undefined") {
			const win = window as typeof window & { __cbctDemoVolume?: CbctVoxelVolume };
			if (win.__cbctDemoVolume && !win.__cbctDemoVolume.isDisposed && win.__cbctDemoVolume.data !== null) {
				return sealReactTypedArrayProps(win.__cbctDemoVolume, ["data"]);
			}
		}
		return null;
	});
	const setVolume: React.Dispatch<React.SetStateAction<CbctVoxelVolume | null>> = useCallback((next) => {
		setVolumeRaw((prev) => {
			const resolved = typeof next === "function" ? next(prev) : next;
			return resolved ? sealReactTypedArrayProps(resolved, ["data"]) : null;
		});
	}, []);
	const [doctorDefaults] = useState(() => loadDoctorCbctSettings());
	const [activePreset, setActivePreset] = useState<string>(() => doctorDefaults.defaultPreset ?? "teeth");
	const [windowWidth, setWindowWidth] = useState<number>(() => doctorDefaults.windowWidth);
	const [windowLevel, setWindowLevel] = useState<number>(() => doctorDefaults.windowLevel);
	const [windowScope, setWindowScope] = useState<CbctWindowScope>("all");
	const [viewportWindowOverrides, setViewportWindowOverrides] = useState<CbctViewportWindowOverrides | null>(null);
	const isAltHeldRef = useRef<boolean>(false);
	useEffect(() => {
		if (typeof window === "undefined") return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Alt" || e.altKey) isAltHeldRef.current = true;
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.key === "Alt" || !e.altKey) isAltHeldRef.current = false;
		};
		const onBlur = () => {
			isAltHeldRef.current = false;
		};
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
			isAltHeldRef.current = false;
		};
	}, []);
	const prevVolumeIdRef = useRef<string | null>(volume?.id ?? null);
	useEffect(() => {
		const nextId = volume?.id ?? null;
		if (prevVolumeIdRef.current !== nextId) {
			prevVolumeIdRef.current = nextId;
			setWindowScope("all");
			setViewportWindowOverrides(null);
		}
	}, [volume?.id]);
	const [colorMap, setColorMap] = useState<string>(() => doctorDefaults.colorMap ?? "grayscale");
	const [sharpenAmount, setSharpenAmount] = useState<number>(() => doctorDefaults.sharpenAmount ?? 0.25);
	const [gamma, setGamma] = useState<number>(() => {
		const raw = doctorDefaults.gamma;
		return Number.isFinite(raw) ? Math.max(0.4, Math.min(2.4, raw)) : 1.05;
	});
	const [denoiseAmount, setDenoiseAmount] = useState<number>(0);
	const [metalArtifactReduction, setMetalArtifactReduction] = useState<boolean>(false);
	const [invertColors, setInvertColors] = useState<boolean>(false);
	const [slabMode, setSlabMode] = useState<SlabProjectionMode>("single");
	const [slabThicknessMm, setSlabThicknessMm] = useState<number>(() => doctorDefaults.mprThicknessMm);

	const changeWindowScope = useCallback((nextScope: CbctWindowScope) => {
		setWindowScope(nextScope);
		if (nextScope === "all") {
			setViewportWindowOverrides(null);
		}
	}, []);

	const isActiveViewportOrthogonal =
		activeViewport === "axial" ||
		activeViewport === "coronal" ||
		activeViewport === "sagittal";

	const activeResolvedWindow = useMemo(
		() =>
			isActiveViewportOrthogonal
				? resolveViewportWindow(activeViewport, windowWidth, windowLevel, viewportWindowOverrides)
				: { ww: windowWidth, wl: windowLevel },
		[isActiveViewportOrthogonal, activeViewport, windowWidth, windowLevel, viewportWindowOverrides],
	);

	const setScopedWindowWidth: React.Dispatch<React.SetStateAction<number>> = useCallback((action) => {
		const effectiveScope = resolveEffectiveWindowScope(windowScope, isAltHeldRef.current);
		if (
			effectiveScope === "active" &&
			(activeViewport === "axial" || activeViewport === "coronal" || activeViewport === "sagittal")
		) {
			setViewportWindowOverrides((prev) => {
				const current = resolveViewportWindow(activeViewport, windowWidth, windowLevel, prev);
				const nextWw = typeof action === "function" ? action(current.ww) : action;
				return applyScopedWindowChange({
					scope: "active",
					activeViewport,
					baseWw: windowWidth,
					baseWl: windowLevel,
					overrides: prev,
					nextWw,
				}).overrides;
			});
			return;
		}
		setViewportWindowOverrides(null);
		setWindowWidth(action);
	}, [windowScope, activeViewport, windowWidth, windowLevel]);

	const setScopedWindowLevel: React.Dispatch<React.SetStateAction<number>> = useCallback((action) => {
		const effectiveScope = resolveEffectiveWindowScope(windowScope, isAltHeldRef.current);
		if (
			effectiveScope === "active" &&
			(activeViewport === "axial" || activeViewport === "coronal" || activeViewport === "sagittal")
		) {
			setViewportWindowOverrides((prev) => {
				const current = resolveViewportWindow(activeViewport, windowWidth, windowLevel, prev);
				const nextWl = typeof action === "function" ? action(current.wl) : action;
				return applyScopedWindowChange({
					scope: "active",
					activeViewport,
					baseWw: windowWidth,
					baseWl: windowLevel,
					overrides: prev,
					nextWl,
				}).overrides;
			});
			return;
		}
		setViewportWindowOverrides(null);
		setWindowLevel(action);
	}, [windowScope, activeViewport, windowWidth, windowLevel]);

	return {
		volume, setVolume,
		doctorDefaults,
		activePreset, setActivePreset,
		windowWidth, setWindowWidth,
		windowLevel, setWindowLevel,
		windowScope, setWindowScope, changeWindowScope,
		viewportWindowOverrides, setViewportWindowOverrides,
		activeWindowWidth: activeResolvedWindow.ww,
		activeWindowLevel: activeResolvedWindow.wl,
		setScopedWindowWidth, setScopedWindowLevel,
		colorMap, setColorMap,
		sharpenAmount, setSharpenAmount,
		gamma, setGamma,
		denoiseAmount, setDenoiseAmount,
		metalArtifactReduction, setMetalArtifactReduction,
		invertColors, setInvertColors,
		slabMode, setSlabMode,
		slabThicknessMm, setSlabThicknessMm,
	};
}

/**
 * useCbctStudioLifecycle.ts — жизненный цикл 3D объема КЛКТ, очистка WebGL-контекста и вывод в popout окно.
 */

import { useCallback, useEffect, useRef } from "react";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { disposeCbctViewportSession } from "../cbctMemoryPurge";
import { isDemoShowcaseMode, isDemoPatientId } from "../../../utils/demoModeEngine.js";
import { cacheActiveCbctVolume } from "../mpr/cbctStudioSyncChannel";
import { routeOpenCbctPopout } from "../../../utils/runtimeRouter";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { useCbctStudioModalState } from "./useCbctStudioModalState";
import type { RadiologyStudy } from "../types";
import { autoDetectDentalArch, findOcclusalZPlane } from "../dentalCurveEngine";
import { onClinicEvent } from "../../../lib/clinicEventBus";

interface CbctWindowVolumeExtensions {
	__cbctDemoVolume?: CbctVoxelVolume | undefined;
	__cbctActiveVolume?: CbctVoxelVolume | undefined;
	__cbctSharedVolume?: CbctVoxelVolume | undefined;
}

export interface UseCbctStudioLifecycleProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly study?: RadiologyStudy | null | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly initialVolume?: CbctVoxelVolume | null | undefined;
	readonly autoLoadDemo?: boolean | undefined;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
	readonly modalContainerRef: React.RefObject<HTMLDivElement | null>;
	readonly handleLoadDemoVolume: () => Promise<void>;
	readonly onAbortDicomLoad?: (() => void) | undefined;
}

export function useCbctStudioLifecycle({
	isOpen,
	onClose,
	study,
	patientName,
	patientId,
	initialVolume,
	autoLoadDemo,
	state,
	modalContainerRef,
	handleLoadDemoVolume,
	onAbortDicomLoad,
}: UseCbctStudioLifecycleProps) {
	const isExternalVolume = useCallback((vol: CbctVoxelVolume | null): boolean => {
		if (!vol) return false;
		if (initialVolume && vol === initialVolume) return true;
		return false;
	}, [initialVolume]);

	const latestVolumeRef = useRef<CbctVoxelVolume | null>(state.volume);
	latestVolumeRef.current = state.volume;
	const setVolumeRef = useRef(state.setVolume);
	setVolumeRef.current = state.setVolume;
	const setPanoramicDataRef = useRef(state.setPanoramicData);
	setPanoramicDataRef.current = state.setPanoramicData;
	const setCrossSectionsRef = useRef(state.setCrossSections);
	setCrossSectionsRef.current = state.setCrossSections;

	const setLoadedSliceCountRef = useRef(state.setLoadedSliceCount);
	setLoadedSliceCountRef.current = state.setLoadedSliceCount;

	const handleCloseStudio = useCallback(() => {
		onAbortDicomLoad?.();
		const activeVol = latestVolumeRef.current;
		disposeCbctViewportSession({
			container: modalContainerRef.current,
			volume: activeVol,
			preserveVolume: Boolean(initialVolume && activeVol === initialVolume),
		});
		latestVolumeRef.current = null;
		setVolumeRef.current(null);
		setPanoramicDataRef.current(null);
		setCrossSectionsRef.current([]);
		setLoadedSliceCountRef.current(0);
		state.setWindowScope("all");
		state.setViewportWindowOverrides(null);
		onClose();
	}, [onAbortDicomLoad, state.setWindowScope, state.setViewportWindowOverrides, onClose, initialVolume, modalContainerRef]);

	const onAbortDicomLoadRef = useRef(onAbortDicomLoad);
	onAbortDicomLoadRef.current = onAbortDicomLoad;

	useEffect(() => {
		if (!isOpen) {
			onAbortDicomLoadRef.current?.();
			const vol = latestVolumeRef.current;
			disposeCbctViewportSession({
				container: modalContainerRef.current,
				volume: vol,
				preserveVolume: Boolean(initialVolume && vol === initialVolume),
			});
			latestVolumeRef.current = null;
			if (vol) setVolumeRef.current(null);
			setPanoramicDataRef.current(null);
			setCrossSectionsRef.current([]);
			setLoadedSliceCountRef.current(0);
		}
		return () => {
			const vol = latestVolumeRef.current;
			disposeCbctViewportSession({
				container: modalContainerRef.current,
				volume: vol,
				preserveVolume: Boolean(initialVolume && vol === initialVolume),
			});
			latestVolumeRef.current = null;
		};
	}, [isOpen, patientId, study?.id, initialVolume, modalContainerRef]);

	useEffect(() => {
		const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId);
		const applyVol = (vol: CbctVoxelVolume) => {
			state.setVolume(vol);
			state.setLoadedSliceCount(vol.dimensions.depth);
			if (vol.defaultWindowWidth) state.setWindowWidth(vol.defaultWindowWidth);
			if (vol.defaultWindowLevel) state.setWindowLevel(vol.defaultWindowLevel);
			if (vol.patientName && vol.patientName.trim()) {
				state.setPatientDisplayName(vol.patientName.trim());
			} else if (patientName && patientName.trim()) {
				state.setPatientDisplayName(patientName.trim());
			} else if (isDemo) {
				state.setPatientDisplayName("Демо 3D КЛКТ");
			} else {
				state.setPatientDisplayName("3D КЛКТ исследование");
			}
			try {
				const detected = autoDetectDentalArch(vol, state.jawType, undefined, 2.0);
				state.setArchCurve(detected);
				if (state.studioMode === "panoramic") state.setShowDentalArch(true);
				const occlusalZMm = detected.planeZMm ?? findOcclusalZPlane(vol, state.jawType);
				let archCenterX = 0;
				let archCenterY = 0;
				if (detected.splinePointsMm.length > 0) {
					const midIdx = Math.floor(detected.splinePointsMm.length / 2);
					archCenterX = detected.splinePointsMm[midIdx]?.x ?? 0;
					archCenterY = detected.splinePointsMm[midIdx]?.y ?? 0;
				}
				state.setCrosshairMm({ x: archCenterX, y: archCenterY, z: occlusalZMm });
			} catch (err: unknown) {
				clientLogger.warn("[useCbctStudioLifecycle] Initial arch auto-detect failed, keeping default curve", err, {
					module: "useCbctStudioLifecycle",
				});
			}
		};

		if (initialVolume && !state.volume) {
			applyVol(initialVolume);
			return undefined;
		}
		if (typeof window !== "undefined") {
			const win = window as typeof window & CbctWindowVolumeExtensions;
			if (win.__cbctDemoVolume && !win.__cbctDemoVolume.isDisposed && win.__cbctDemoVolume.data !== null && !state.volume) {
				applyVol(win.__cbctDemoVolume);
			}
		}
		return onClinicEvent("radiology:load-cbct-volume", (detail) => {
			if (detail && typeof detail === "object" && "data" in detail) {
				applyVol(detail as CbctVoxelVolume);
			}
		});
	}, [initialVolume, state.volume, state.jawType, patientId, patientName]);

	const autoLoadDemoAttemptedRef = useRef(false);
	useEffect(() => {
		if (isOpen && !state.volume && !autoLoadDemoAttemptedRef.current) {
			const isDemoReq =
				Boolean(autoLoadDemo) ||
				patientId === "demo_cbct_patient" ||
				isDemoPatientId(patientId) ||
				(typeof window !== "undefined" &&
					Boolean(
						window.location?.search?.includes("cbct=") ||
						window.location?.search?.includes("cbct") ||
						window.location?.hash?.includes("cbct=") ||
						window.location?.hash?.includes("cbct")
					));
			if (isDemoReq) {
				autoLoadDemoAttemptedRef.current = true;
				void handleLoadDemoVolume();
			}
		}
	}, [isOpen, state.volume, autoLoadDemo, patientId, handleLoadDemoVolume]);

	const handleOpenPopoutWindow = useCallback(async () => {
		if (state.volume) {
			cacheActiveCbctVolume(state.volume);
			if (typeof window !== "undefined") {
				const win = window as typeof window & CbctWindowVolumeExtensions;
				win.__cbctSharedVolume = state.volume;
				win.__cbctActiveVolume = state.volume;
			}
		}
		const res = await routeOpenCbctPopout({
			studyId: study?.id,
			patientId,
			patientName: state.patientDisplayName || patientName,
			mode: state.studioMode,
		});
		if (!res.success && res.error === "popup_blocked") {
			showToast("Разрешите всплывающие окна для вывода КТ на второй монитор", "warning");
		} else if (res.success) {
			onClose();
		}
	}, [state.volume, state.patientDisplayName, state.studioMode, study?.id, patientId, patientName, onClose]);

	return {
		isExternalVolume,
		handleCloseStudio,
		handleOpenPopoutWindow,
	};
}

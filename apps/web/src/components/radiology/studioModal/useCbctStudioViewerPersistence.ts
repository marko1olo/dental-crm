/**
 * useCbctStudioViewerPersistence.ts — Автосохранение и восстановление настроек просмотра КЛКТ
 * (`panoProjectionMode`, `panoThicknessMm`, `slabThicknessMm`, `WW/WL`, `invertColors`, `gamma`,
 * `isUnsharpActive`, `activeTab`) в `localStorage` через `cbctViewerStateStorage.ts`
 * с проверкой геометрии (`seriesUid` + `shapeIjk` + `matrixIjkToWorld4x4`), дебаунсом 400 мс,
 * flush при закрытии/размонтировании и Zero-Leak Draft при смене пациента или серии.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import {
	buildVolumeGeometryFingerprint,
	CBCT_VIEWER_STATE_SAVE_DEBOUNCE_MS,
	loadCbctViewerStateSidecar,
	resolveCbctSeriesUid,
	saveCbctViewerStateSidecar,
	type CbctGeometryFingerprint,
	type PersistedCbctStudioTab,
	type PersistedCbctViewerState,
} from "../mpr/session/cbctSessionSidecar";
import type { CbctVoxelVolume } from "../cbctMprMath";
import type { DoctorCbctDefaultSettings } from "../cbctLutMath";
import type { StudioMode } from "../mpr/cbctStudioTypes";
import type { RadiologyStudy } from "../types";
import {
	resolveFixedPanoTroughPreset,
	type PanoTroughPreset,
	type useCbctStudioModalState,
} from "./useCbctStudioModalState";

export type CbctMobileTabId =
	| "axial"
	| "coronal"
	| "sagittal"
	| "panoramic"
	| "endo"
	| "planner"
	| "volume3d"
	| "trg";

export function mapStudioModeToMobileTab(mode: StudioMode): CbctMobileTabId {
	if (mode === "panoramic") return "panoramic";
	if (mode === "implant") return "planner";
	if (mode === "endo") return "endo";
	if (mode === "volume3d") return "volume3d";
	if (mode === "trg") return "trg";
	return "axial";
}

export function resolvePanoTroughPresetFromThickness(
	thicknessMm: number,
	enableVariableTrough?: boolean | undefined,
): PanoTroughPreset {
	if (enableVariableTrough === true) return "variable";
	if (enableVariableTrough === false) return resolveFixedPanoTroughPreset(thicknessMm);
	if (Math.abs(thicknessMm - 1.0) <= 0.15) return "1mm";
	if (Math.abs(thicknessMm - 6.5) <= 0.25) return "6.5mm";
	if (Math.abs(thicknessMm - 12.0) <= 0.25) return "12mm";
	if (Math.abs(thicknessMm - 25.0) <= 0.5) return "25mm";
	return "variable";
}

export function buildDefaultCbctViewerState(
	doctorDefaults: DoctorCbctDefaultSettings,
	initialStudioMode?: StudioMode | undefined,
	volume?: CbctVoxelVolume | null | undefined,
): PersistedCbctViewerState {
	const rawGamma = doctorDefaults.gamma;
	const safeGamma = Number.isFinite(rawGamma) ? Math.max(0.4, Math.min(2.4, rawGamma)) : 1.05;
	const defaultWw =
		volume?.defaultWindowWidth && Number.isFinite(volume.defaultWindowWidth) && volume.defaultWindowWidth > 0
			? volume.defaultWindowWidth
			: doctorDefaults.windowWidth;
	const defaultWl =
		volume?.defaultWindowLevel !== undefined && Number.isFinite(volume.defaultWindowLevel)
			? volume.defaultWindowLevel
			: doctorDefaults.windowLevel;
	const activeTab: PersistedCbctStudioTab = initialStudioMode ?? "diagnostic";
	return {
		panoProjectionMode: "film_opg",
		panoThicknessMm: doctorDefaults.panoThicknessMm,
		enableVariableTrough: false,
		panoTiltMode: "teeth",
		panoSharpnessAmount: OPG_R4_SHARPEN_AMOUNT,
		panoLayerOffsetMm: 0,
		slabThicknessMm: doctorDefaults.mprThicknessMm,
		windowWidth: defaultWw,
		windowLevel: defaultWl,
		invertColors: false,
		gamma: safeGamma,
		isUnsharpActive: false,
		activeTab,
	};
}

function serializeFingerprintKey(organizationId: string, fp: CbctGeometryFingerprint): string {
	return `${organizationId}|${fp.seriesUid}|${fp.shapeIjk.join("x")}|${fp.matrixIjkToWorld4x4.map((n) => n.toFixed(4)).join(",")}`;
}

interface PendingViewerStateSave {
	readonly organizationId: string;
	readonly geometry: CbctGeometryFingerprint;
	readonly state: PersistedCbctViewerState;
}

export interface UseCbctStudioViewerPersistenceProps {
	readonly isOpen: boolean;
	readonly study?: RadiologyStudy | null | undefined;
	readonly studyIdOverride?: string | null | undefined;
	readonly studySeriesUidOverride?: string | null | undefined;
	readonly patientId?: string | undefined;
	readonly initialStudioMode?: StudioMode | undefined;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
}

export function useCbctStudioViewerPersistence({
	isOpen,
	study,
	studyIdOverride,
	studySeriesUidOverride,
	patientId,
	initialStudioMode,
	state,
}: UseCbctStudioViewerPersistenceProps): {
	readonly flushViewerState: () => void;
	readonly lastSavedAtIso: string | null;
} {
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pendingSaveRef = useRef<PendingViewerStateSave | null>(null);
	const hydratedFingerprintKeyRef = useRef<string | null>(null);
	const lastSavedJsonRef = useRef<string | null>(null);
	const prevScopeKeyRef = useRef<string | null>(null);
	const prevIsOpenRef = useRef<boolean>(isOpen);
	const [lastSavedAtIso, setLastSavedAtIso] = useState<string | null>(null);

	const organizationId = resolveActiveOfflineOrgScope();
	const studySeriesUid = studySeriesUidOverride ?? study?.metadata?.dicomSeriesUid ?? null;
	const studyId = studyIdOverride ?? study?.id ?? null;
	const scopeKey = `${organizationId}|${patientId ?? ""}|${studyId ?? ""}|${studySeriesUid ?? ""}`;

	const applyStateValues = useCallback(
		(target: PersistedCbctViewerState, applyTab: boolean) => {
			state.setPanoProjectionMode(target.panoProjectionMode);
			state.setPanoThicknessMm(target.panoThicknessMm);
			state.setPanoTroughPreset(
				resolvePanoTroughPresetFromThickness(target.panoThicknessMm, target.enableVariableTrough),
			);
			state.setPanoTiltMode(target.panoTiltMode ?? "teeth");
			state.setPanoSharpnessAmount(target.panoSharpnessAmount ?? OPG_R4_SHARPEN_AMOUNT);
			state.setPanoHeightMm(target.panoHeightMm);
			state.setPanoLayerOffsetMm(target.panoLayerOffsetMm ?? 0);
			state.setSlabThicknessMm(target.slabThicknessMm);
			state.setWindowWidth(target.windowWidth);
			state.setWindowLevel(target.windowLevel);
			state.setViewportWindowOverrides(null);
			state.setWindowScope("all");
			state.setInvertColors(target.invertColors);
			state.setGamma(target.gamma);
			state.setIsUnsharpActive(target.isUnsharpActive);
			if (applyTab) {
				state.setStudioMode(target.activeTab);
				state.setMobileActiveTab(mapStudioModeToMobileTab(target.activeTab));
				state.setShowDentalArch(target.activeTab === "panoramic");
			}
		},
		[
			state.setPanoProjectionMode,
			state.setPanoThicknessMm,
			state.setPanoTroughPreset,
			state.setPanoTiltMode,
			state.setPanoSharpnessAmount,
			state.setPanoHeightMm,
			state.setPanoLayerOffsetMm,
			state.setSlabThicknessMm,
			state.setWindowWidth,
			state.setWindowLevel,
			state.setViewportWindowOverrides,
			state.setWindowScope,
			state.setInvertColors,
			state.setGamma,
			state.setIsUnsharpActive,
			state.setStudioMode,
			state.setMobileActiveTab,
			state.setShowDentalArch,
		],
	);

	const flushViewerState = useCallback(() => {
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		const pending = pendingSaveRef.current;
		if (!pending) return;
		pendingSaveRef.current = null;
		const res = saveCbctViewerStateSidecar({
			organizationId: pending.organizationId,
			geometry: pending.geometry,
			state: pending.state,
		});
		if (res.ok) {
			lastSavedJsonRef.current = JSON.stringify(pending.state);
			setLastSavedAtIso(new Date().toISOString());
		}
	}, []);

	// Zero-Leak Draft: flush pending save for previous study and reset to clean defaults on scope change or close.
	useEffect(() => {
		const scopeChanged = prevScopeKeyRef.current !== null && prevScopeKeyRef.current !== scopeKey;
		const closedNow = prevIsOpenRef.current && !isOpen;
		prevScopeKeyRef.current = scopeKey;
		prevIsOpenRef.current = isOpen;

		if (scopeChanged || closedNow) {
			flushViewerState();
			hydratedFingerprintKeyRef.current = null;
			lastSavedJsonRef.current = null;
			const cleanDefaults = buildDefaultCbctViewerState(state.doctorDefaults, initialStudioMode, null);
			applyStateValues(cleanDefaults, true);
			setLastSavedAtIso(null);
		}
	}, [scopeKey, isOpen, initialStudioMode, state.doctorDefaults, flushViewerState, applyStateValues]);

	// Hydrate saved state when a compatible volume finishes loading.
	useEffect(() => {
		if (!isOpen || !state.volume || state.volume.isDisposed || state.volume.isProgressivePreview) {
			return;
		}
		const resolvedSeriesUid = resolveCbctSeriesUid({
			studySeriesUid,
			studyId,
			volumeId: state.volume.id,
		});
		const currentGeometry = buildVolumeGeometryFingerprint(state.volume, resolvedSeriesUid);
		if (!currentGeometry) return;

		const fpKey = serializeFingerprintKey(organizationId, currentGeometry);
		if (hydratedFingerprintKeyRef.current === fpKey) return;

		flushViewerState();
		hydratedFingerprintKeyRef.current = fpKey;

		const loaded = loadCbctViewerStateSidecar({
			organizationId,
			currentGeometry,
		});

		if (loaded.status === "loaded") {
			const shouldRestoreTab = initialStudioMode === undefined;
			const nextBaseline: PersistedCbctViewerState = shouldRestoreTab
				? loaded.state
				: { ...loaded.state, activeTab: initialStudioMode };
			applyStateValues(nextBaseline, shouldRestoreTab);
			lastSavedJsonRef.current = JSON.stringify(nextBaseline);
			setLastSavedAtIso(loaded.savedAtIso);
			return;
		}

		// Missing, corrupt, or incompatible geometry: reset cleanly to defaults for this volume.
		const cleanDefaults = buildDefaultCbctViewerState(state.doctorDefaults, initialStudioMode, state.volume);
		applyStateValues(cleanDefaults, true);
		lastSavedJsonRef.current = JSON.stringify(cleanDefaults);
	}, [
		isOpen,
		state.volume,
		studySeriesUid,
		studyId,
		organizationId,
		initialStudioMode,
		state.doctorDefaults,
		flushViewerState,
		applyStateValues,
	]);

	// Debounced auto-save (400 ms) whenever viewer settings diverge from hydrated/last-saved baseline.
	useEffect(() => {
		if (!isOpen || !state.volume || state.volume.isDisposed || state.volume.isProgressivePreview) {
			return;
		}
		const resolvedSeriesUid = resolveCbctSeriesUid({
			studySeriesUid,
			studyId,
			volumeId: state.volume.id,
		});
		const currentGeometry = buildVolumeGeometryFingerprint(state.volume, resolvedSeriesUid);
		if (!currentGeometry) return;

		const fpKey = serializeFingerprintKey(organizationId, currentGeometry);
		if (hydratedFingerprintKeyRef.current !== fpKey) return;

		const snapshot: PersistedCbctViewerState = {
			panoProjectionMode: state.panoProjectionMode,
			panoThicknessMm: state.panoThicknessMm,
			enableVariableTrough: state.panoTroughPreset === "variable",
			panoTiltMode: state.panoTiltMode,
			panoSharpnessAmount: state.panoSharpnessAmount,
			...(state.panoHeightMm !== undefined ? { panoHeightMm: state.panoHeightMm } : {}),
			panoLayerOffsetMm: state.panoLayerOffsetMm,
			slabThicknessMm: state.slabThicknessMm,
			windowWidth: state.windowWidth,
			windowLevel: state.windowLevel,
			invertColors: state.invertColors,
			gamma: state.gamma,
			isUnsharpActive: state.isUnsharpActive,
			activeTab: state.studioMode,
		};

		const snapshotJson = JSON.stringify(snapshot);
		if (snapshotJson === lastSavedJsonRef.current) {
			if (pendingSaveRef.current && timerRef.current !== null) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
				pendingSaveRef.current = null;
			}
			return;
		}

		pendingSaveRef.current = { organizationId, geometry: currentGeometry, state: snapshot };
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
		}
		timerRef.current = setTimeout(() => {
			flushViewerState();
		}, CBCT_VIEWER_STATE_SAVE_DEBOUNCE_MS);
	}, [
		isOpen,
		state.volume,
		studySeriesUid,
		studyId,
		organizationId,
		state.panoProjectionMode,
		state.panoThicknessMm,
		state.panoTroughPreset,
		state.panoTiltMode,
		state.panoSharpnessAmount,
		state.panoHeightMm,
		state.panoLayerOffsetMm,
		state.slabThicknessMm,
		state.windowWidth,
		state.windowLevel,
		state.invertColors,
		state.gamma,
		state.isUnsharpActive,
		state.studioMode,
		flushViewerState,
	]);

	// Flush on pagehide and unmount to prevent losing last change.
	useEffect(() => {
		if (typeof window === "undefined") {
			return () => {
				flushViewerState();
			};
		}
		const handlePageHide = () => {
			flushViewerState();
		};
		window.addEventListener("pagehide", handlePageHide);
		return () => {
			window.removeEventListener("pagehide", handlePageHide);
			flushViewerState();
		};
	}, [flushViewerState]);

	return { flushViewerState, lastSavedAtIso };
}

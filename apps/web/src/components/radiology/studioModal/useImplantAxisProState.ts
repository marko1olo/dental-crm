/**
 * useImplantAxisProState.ts — 6-DOF multi-implant planning, 50-step Undo/Redo,
 * Implant-Centric 360° Lock, 3D Safety Halo, Parallelism, and Ghost-axis critic.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "../../GlobalToast";
import {
	alignImplantsParallelToReference,
	buildImplantCentricRadialBasis,
	computeAxisUnitFromAngles,
	createImplantHistoryState,
	evaluateImplantAxisPosition,
	evaluatePlannedImplantSafetyHalo,
	MAX_PLANNED_IMPLANTS_PER_CASE,
	pushImplantHistorySnapshot,
	redoImplantHistory,
	undoImplantHistory,
	type ImplantAxisHistoryState,
	type ImplantPositionCriticReport,
	type ImplantSafetyHaloResult,
	type ImplantViewFocusMode,
	type MuaAngulationDeg,
	type PlannedImplant3D,
} from "@dental/shared/radiology";
import type { ObliqueRotationAngles, Point3D } from "../cbctMprMath";
import type { CrossSectionSliceData } from "../dentalCurveEngine";
import { measureCrossSectionRidgeWidths2_4_6 } from "../cbctRidgeCaliperMath";
import type { VirtualImplantSpec } from "../implantSafetyEngine";

export interface UseImplantAxisProStateParams {
	readonly activeCrossSection: CrossSectionSliceData | null;
	readonly currentImplantSpec: VirtualImplantSpec;
	readonly jawType: "mandible" | "maxilla";
	readonly implantEntryXOffsetMm: number;
	readonly setImplantEntryXOffsetMm: React.Dispatch<React.SetStateAction<number>>;
	readonly implantEntryDepthMm: number;
	readonly setImplantEntryDepthMm: React.Dispatch<React.SetStateAction<number>>;
	readonly implantAngulationDeg: number;
	readonly setImplantAngulationDeg: React.Dispatch<React.SetStateAction<number>>;
	readonly interpolatedNerve3D: readonly Point3D[];
	readonly displayMeanHU: number | null;
	readonly setObliqueAngles: React.Dispatch<React.SetStateAction<ObliqueRotationAngles>>;
}

export interface CreatePlannedImplantAtSiteParams {
	readonly activeCrossSection: CrossSectionSliceData | null;
	readonly activePlannedImplant: PlannedImplant3D | null;
	readonly plannedImplants: readonly PlannedImplant3D[];
	readonly onMissingTooth?: (() => void) | undefined;
	readonly nowIso?: string | undefined;
}

export function parseNearestToothFdi(raw: string | null | undefined): number | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!/^\d{2}$/.test(trimmed)) return null;
	const parsed = Number.parseInt(trimmed, 10);
	if (!Number.isInteger(parsed) || parsed < 11 || parsed > 85) return null;
	return parsed;
}

export function createPlannedImplantAtSite(params: CreatePlannedImplantAtSiteParams): PlannedImplant3D | null {
	const { activeCrossSection, activePlannedImplant, plannedImplants, onMissingTooth, nowIso } = params;
	if (plannedImplants.length >= MAX_PLANNED_IMPLANTS_PER_CASE) return null;
	const toothFdi = parseNearestToothFdi(activeCrossSection?.nearestToothFdi);
	if (toothFdi === null || !activePlannedImplant) {
		onMissingTooth?.();
		return null;
	}
	const newId = `imp-${toothFdi}-${plannedImplants.length + 1}`;
	return {
		...activePlannedImplant,
		id: newId,
		toothFdi,
		label: `#${toothFdi} · Ø${activePlannedImplant.diameterMm.toFixed(1)}×${activePlannedImplant.lengthMm.toFixed(1)}`,
		updatedAtIso: nowIso ?? new Date().toISOString(),
	};
}

export function useImplantAxisProState(params: UseImplantAxisProStateParams) {
	const {
		activeCrossSection,
		currentImplantSpec,
		jawType,
		implantEntryXOffsetMm,
		setImplantEntryXOffsetMm,
		implantEntryDepthMm,
		setImplantEntryDepthMm,
		implantAngulationDeg,
		setImplantAngulationDeg,
		interpolatedNerve3D,
		displayMeanHU,
		setObliqueAngles,
	} = params;

	const [implantMesioDistalDeg, setImplantMesioDistalDeg] = useState<number>(0);
	const [abutmentAngleDeg, setAbutmentAngleDeg] = useState<MuaAngulationDeg>(0);
	const [abutmentAzimuthDeg, setAbutmentAzimuthDeg] = useState<number>(0);
	const [showVirtualCrown, setShowVirtualCrown] = useState<boolean>(true);
	const [implantViewFocusMode, setImplantViewFocusMode] = useState<ImplantViewFocusMode>("arch_normal");
	const [radialSpinDeg, setRadialSpinDeg] = useState<number>(0);
	const [plannedImplants, setPlannedImplants] = useState<PlannedImplant3D[]>([]);
	const [activeImplantId, setActiveImplantId] = useState<string | null>(null);
	const [positionCriticReport, setPositionCriticReport] = useState<ImplantPositionCriticReport | null>(null);

	const historyRef = useRef<ImplantAxisHistoryState>(createImplantHistoryState([]));
	const [historyVersion, setHistoryVersion] = useState<number>(0);

	const activePlannedImplant: PlannedImplant3D | null = useMemo(() => {
		const selectedExisting = activeImplantId
			? plannedImplants.find((imp) => imp.id === activeImplantId)
			: undefined;
		const parsedCrossSectionToothFdi = parseNearestToothFdi(activeCrossSection?.nearestToothFdi);
		const toothFdi = parsedCrossSectionToothFdi ?? selectedExisting?.toothFdi ?? null;
		if (toothFdi === null) return null;

		const center = activeCrossSection?.centerPointMm ?? {
			x: selectedExisting?.platformWorldMm[0] ?? 0,
			y: selectedExisting?.platformWorldMm[1] ?? 0,
			z: selectedExisting?.platformWorldMm[2] ?? 0,
		};
		const normal = activeCrossSection?.normalVector2D ?? { x: 0, y: -1 };
		const tangent = activeCrossSection?.tangentVector2D ?? { x: 1, y: 0 };
		const crestZ = jawType === "maxilla" ? center.z + 2.0 : center.z - 2.0;
		const platformWorldMm: [number, number, number] = activeCrossSection
			? [
					Number((center.x + normal.x * implantEntryXOffsetMm).toFixed(3)),
					Number((center.y + normal.y * implantEntryXOffsetMm).toFixed(3)),
					Number((crestZ - implantEntryDepthMm).toFixed(3)),
			  ]
			: selectedExisting
				? [
						selectedExisting.platformWorldMm[0],
						selectedExisting.platformWorldMm[1],
						selectedExisting.platformWorldMm[2],
				  ]
				: [0, 0, 0];
		const axisUnit3D = computeAxisUnitFromAngles({
			tangent2D: tangent,
			normal2D: normal,
			buccoLingualDeg: implantAngulationDeg,
			mesioDistalDeg: implantMesioDistalDeg,
			apicalSignZ: jawType === "maxilla" ? 1 : -1,
		});
		return {
			id: activeImplantId ?? `imp-${toothFdi}`,
			toothFdi,
			specId: currentImplantSpec.id,
			label: `#${toothFdi} · Ø${currentImplantSpec.diameterMm.toFixed(1)}×${currentImplantSpec.lengthMm.toFixed(1)}`,
			diameterMm: currentImplantSpec.diameterMm,
			lengthMm: currentImplantSpec.lengthMm,
			platformWorldMm,
			axisUnit3D,
			buccoLingualDeg: implantAngulationDeg,
			mesioDistalDeg: implantMesioDistalDeg,
			prosthetic: {
				showVirtualCrown,
				crownHeightMm: 8.5,
				screwChannelExtensionMm: 16,
				abutmentAngleDeg,
				abutmentAzimuthDeg,
				collarHeightMm: 2.0,
			},
		};
	}, [
		activeCrossSection,
		activeImplantId,
		plannedImplants,
		currentImplantSpec,
		implantEntryXOffsetMm,
		implantEntryDepthMm,
		implantAngulationDeg,
		implantMesioDistalDeg,
		jawType,
		showVirtualCrown,
		abutmentAngleDeg,
		abutmentAzimuthDeg,
	]);

	const safetyHaloResult: ImplantSafetyHaloResult | null = useMemo(() => {
		if (!activePlannedImplant) return null;
		const nerveSplineMm = interpolatedNerve3D.map((p): [number, number, number] => [p.x, p.y, p.z]);
		return evaluatePlannedImplantSafetyHalo({
			implant: activePlannedImplant,
			otherImplants: plannedImplants,
			nerveSplineMm,
			nerveRadiusMm: 1.4,
		});
	}, [activePlannedImplant, plannedImplants, interpolatedNerve3D]);

	const commitHistorySnapshot = useCallback(
		(nextImplants: PlannedImplant3D[] = plannedImplants, nextActiveId: string | null = activeImplantId) => {
			if (!activePlannedImplant) {
				if (nextImplants.length === 0) return;
				historyRef.current = pushImplantHistorySnapshot(historyRef.current, {
					implants: nextImplants,
					activeImplantId: nextActiveId ?? nextImplants[0]?.id ?? null,
				});
				setHistoryVersion((v) => v + 1);
				return;
			}
			const synced = nextImplants.some((imp) => imp.id === activePlannedImplant.id)
				? nextImplants.map((imp) => (imp.id === activePlannedImplant.id ? activePlannedImplant : imp))
				: [...nextImplants, activePlannedImplant];
			historyRef.current = pushImplantHistorySnapshot(historyRef.current, {
				implants: synced,
				activeImplantId: nextActiveId ?? activePlannedImplant.id,
			});
			setHistoryVersion((v) => v + 1);
		},
		[plannedImplants, activeImplantId, activePlannedImplant],
	);

	const applySnapshotToPose = useCallback(
		(snapshotImplants: PlannedImplant3D[], targetId: string | null) => {
			setPlannedImplants(snapshotImplants);
			setActiveImplantId(targetId);
			const chosen = snapshotImplants.find((i) => i.id === targetId) ?? snapshotImplants[0];
			if (chosen) {
				setImplantAngulationDeg(chosen.buccoLingualDeg);
				setImplantMesioDistalDeg(chosen.mesioDistalDeg);
				setAbutmentAngleDeg(chosen.prosthetic.abutmentAngleDeg);
				setAbutmentAzimuthDeg(chosen.prosthetic.abutmentAzimuthDeg);
				setShowVirtualCrown(chosen.prosthetic.showVirtualCrown);
			}
		},
		[setImplantAngulationDeg],
	);

	const undoImplantAction = useCallback(() => {
		if (historyRef.current.past.length === 0) return false;
		historyRef.current = undoImplantHistory(historyRef.current);
		applySnapshotToPose(historyRef.current.present.implants, historyRef.current.present.activeImplantId);
		setHistoryVersion((v) => v + 1);
		return true;
	}, [applySnapshotToPose]);

	const redoImplantAction = useCallback(() => {
		if (historyRef.current.future.length === 0) return false;
		historyRef.current = redoImplantHistory(historyRef.current);
		applySnapshotToPose(historyRef.current.present.implants, historyRef.current.present.activeImplantId);
		setHistoryVersion((v) => v + 1);
		return true;
	}, [applySnapshotToPose]);

	const addPlannedImplantAtSite = useCallback(() => {
		const created = createPlannedImplantAtSite({
			activeCrossSection,
			activePlannedImplant,
			plannedImplants,
			onMissingTooth: () => {
				showToast("Выберите зуб на дуге, чтобы добавить опору.", "info");
			},
		});
		if (!created) return null;
		const next = [...plannedImplants, created];
		setPlannedImplants(next);
		setActiveImplantId(created.id);
		commitHistorySnapshot(next, created.id);
		return created;
	}, [activeCrossSection, plannedImplants, activePlannedImplant, commitHistorySnapshot]);

	const selectPlannedImplant = useCallback(
		(id: string) => {
			const target = plannedImplants.find((i) => i.id === id);
			if (!target) return;
			setActiveImplantId(target.id);
			setImplantAngulationDeg(target.buccoLingualDeg);
			setImplantMesioDistalDeg(target.mesioDistalDeg);
			setAbutmentAngleDeg(target.prosthetic.abutmentAngleDeg);
			setShowVirtualCrown(target.prosthetic.showVirtualCrown);
		},
		[plannedImplants, setImplantAngulationDeg],
	);

	const removePlannedImplant = useCallback(
		(id: string) => {
			const next = plannedImplants.filter((imp) => imp.id !== id);
			setPlannedImplants(next);
			if (activeImplantId === id) {
				setActiveImplantId(next[0]?.id ?? null);
			}
			commitHistorySnapshot(next, activeImplantId === id ? (next[0]?.id ?? null) : activeImplantId);
		},
		[plannedImplants, activeImplantId, commitHistorySnapshot],
	);

	const replacePlannedImplants = useCallback(
		(next: PlannedImplant3D[]) => {
			setPlannedImplants(next);
			const nextActiveId = next[0]?.id ?? null;
			setActiveImplantId(nextActiveId);
			commitHistorySnapshot(next, nextActiveId);
		},
		[commitHistorySnapshot],
	);

	const alignPlannedImplantsParallel = useCallback(() => {
		const baseList = plannedImplants.length > 0 ? plannedImplants : (activePlannedImplant ? [activePlannedImplant] : []);
		const refId = activeImplantId ?? baseList[0]?.id;
		if (!refId || baseList.length === 0) return [];
		const aligned = alignImplantsParallelToReference(baseList, refId);
		setPlannedImplants(aligned);
		commitHistorySnapshot(aligned, refId);
		return aligned;
	}, [plannedImplants, activePlannedImplant, activeImplantId, commitHistorySnapshot]);

	const toggleImplantCentricLock = useCallback(() => {
		if (implantViewFocusMode === "arch_normal" && !activePlannedImplant) {
			showToast("Выберите зуб на дуге, чтобы зафиксировать вид на опоре.", "info");
			return;
		}
		setImplantViewFocusMode((prev) => {
			const next: ImplantViewFocusMode = prev === "arch_normal" ? "implant_centric_360" : "arch_normal";
			if (next === "implant_centric_360" && activePlannedImplant) {
				const basis = buildImplantCentricRadialBasis(
					activePlannedImplant.platformWorldMm,
					activePlannedImplant.axisUnit3D,
					radialSpinDeg,
				);
				setObliqueAngles({
					axialAngleDeg: radialSpinDeg,
					coronalTiltDeg: Number(activePlannedImplant.buccoLingualDeg.toFixed(1)),
					sagittalTiltDeg: Number(activePlannedImplant.mesioDistalDeg.toFixed(1)),
				});
				void basis;
			}
			return next;
		});
	}, [implantViewFocusMode, activePlannedImplant, radialSpinDeg, setObliqueAngles]);

	const updateRadialSpinDeg = useCallback(
		(nextDeg: number) => {
			const normDeg = ((nextDeg % 360) + 360) % 360;
			setRadialSpinDeg(normDeg);
			if (implantViewFocusMode === "implant_centric_360") {
				setObliqueAngles((prev) => ({
					...prev,
					axialAngleDeg: normDeg,
				}));
			}
		},
		[implantViewFocusMode, setObliqueAngles],
	);

	const activeMorphometry = useMemo(() => {
		if (!activeCrossSection?.pixelData?.length) return null;
		return measureCrossSectionRidgeWidths2_4_6(
			activeCrossSection.pixelData,
			activeCrossSection.widthPx,
			activeCrossSection.heightPx,
			activeCrossSection.pixelSpacingMm || 0.25,
			jawType,
			activeCrossSection.rawHuData,
		);
	}, [activeCrossSection, jawType]);

	const runImplantPositionCritic = useCallback(() => {
		if (!activePlannedImplant || !safetyHaloResult) {
			setPositionCriticReport(null);
			showToast("Выберите зуб на дуге, чтобы проверить позицию опоры.", "info");
			return null;
		}
		const outsideRidgePenaltyMm = activeMorphometry && !activeMorphometry.isDetected ? 4.5 : 0;
		const report = evaluateImplantAxisPosition({
			implant: activePlannedImplant,
			safety: safetyHaloResult,
			meanBoneDensityHu: displayMeanHU,
			ridgeCenterOffsetMm: {
				buccoLingualMm: Math.abs(implantEntryXOffsetMm) + outsideRidgePenaltyMm,
				mesioDistalMm: 0,
			},
			ridgeMorphometry: activeMorphometry
				? {
						isDetected: activeMorphometry.isDetected,
						isAdequate: activeMorphometry.isAdequate,
						widthW2Mm: activeMorphometry.w2Valid ? activeMorphometry.widthW2Mm : null,
						widthW4Mm: activeMorphometry.w4Valid ? activeMorphometry.widthW4Mm : null,
						widthW6Mm: activeMorphometry.w6Valid ? activeMorphometry.widthW6Mm : null,
						availableHeightMm: activeMorphometry.heightValid
							? activeMorphometry.availableHeightMm
							: null,
				  }
				: null,
		});
		setPositionCriticReport(report);
		return report;
	}, [activePlannedImplant, safetyHaloResult, displayMeanHU, implantEntryXOffsetMm, activeMorphometry]);

	useEffect(() => {
		if (positionCriticReport === null) return;
		if (!activePlannedImplant || !safetyHaloResult) {
			setPositionCriticReport(null);
			return;
		}
		const outsideRidgePenaltyMm = activeMorphometry && !activeMorphometry.isDetected ? 4.5 : 0;
		const refreshed = evaluateImplantAxisPosition({
			implant: activePlannedImplant,
			safety: safetyHaloResult,
			meanBoneDensityHu: displayMeanHU,
			ridgeCenterOffsetMm: {
				buccoLingualMm: Math.abs(implantEntryXOffsetMm) + outsideRidgePenaltyMm,
				mesioDistalMm: 0,
			},
			ridgeMorphometry: activeMorphometry
				? {
						isDetected: activeMorphometry.isDetected,
						isAdequate: activeMorphometry.isAdequate,
						widthW2Mm: activeMorphometry.w2Valid ? activeMorphometry.widthW2Mm : null,
						widthW4Mm: activeMorphometry.w4Valid ? activeMorphometry.widthW4Mm : null,
						widthW6Mm: activeMorphometry.w6Valid ? activeMorphometry.widthW6Mm : null,
						availableHeightMm: activeMorphometry.heightValid
							? activeMorphometry.availableHeightMm
							: null,
				  }
				: null,
		});
		setPositionCriticReport(refreshed);
	}, [
		activePlannedImplant,
		safetyHaloResult,
		displayMeanHU,
		implantEntryXOffsetMm,
		activeMorphometry,
		positionCriticReport === null,
	]);

	const applyGhostPositionCorrection = useCallback(() => {
		const ghost = positionCriticReport?.ghostCorrection;
		if (!ghost) return false;
		commitHistorySnapshot();
		setImplantAngulationDeg(ghost.suggestedBuccoLingualDeg);
		setImplantMesioDistalDeg(ghost.suggestedMesioDistalDeg);
		setAbutmentAngleDeg(ghost.suggestedAbutmentAngleDeg);
		if (safetyHaloResult?.breachFlags.nerveBreach) {
			setImplantEntryDepthMm((d) => Math.max(0, Number((d - 1.5).toFixed(1))));
		}
		if (Math.abs(implantEntryXOffsetMm) > 0.4) {
			setImplantEntryXOffsetMm((x) => Number((x * 0.5).toFixed(1)));
		}
		setPositionCriticReport(null);
		return true;
	}, [
		positionCriticReport,
		commitHistorySnapshot,
		setImplantAngulationDeg,
		safetyHaloResult?.breachFlags.nerveBreach,
		setImplantEntryDepthMm,
		implantEntryXOffsetMm,
		setImplantEntryXOffsetMm,
	]);

	return {
		implantMesioDistalDeg,
		setImplantMesioDistalDeg,
		abutmentAngleDeg,
		setAbutmentAngleDeg,
		abutmentAzimuthDeg,
		setAbutmentAzimuthDeg,
		showVirtualCrown,
		setShowVirtualCrown,
		implantViewFocusMode,
		setImplantViewFocusMode,
		radialSpinDeg,
		updateRadialSpinDeg,
		toggleImplantCentricLock,
		plannedImplants,
		activeImplantId,
		activePlannedImplant,
		safetyHaloResult,
		addPlannedImplantAtSite,
		removePlannedImplant,
		replacePlannedImplants,
		selectPlannedImplant,
		alignPlannedImplantsParallel,
		positionCriticReport,
		setPositionCriticReport,
		runImplantPositionCritic,
		applyGhostPositionCorrection,
		commitHistorySnapshot,
		undoImplantAction,
		redoImplantAction,
		canUndoImplant: historyVersion >= 0 && historyRef.current.past.length > 0,
		canRedoImplant: historyVersion >= 0 && historyRef.current.future.length > 0,
	};
}

/**
 * state/useCbctImplantTelemetry.ts — Layer 3 state hook for implant planning, dual mandibular
 * nerve canals, HU/Misch telemetry, and 6-DOF implant axis state.
 */

import { useCallback, useMemo, useState } from "react";
import {
	type CbctVoxelVolume,
	type ObliqueRotationAngles,
	type Point3D,
	sampleVoxelHU,
	worldMmToVoxel,
} from "../../cbctMprMath";
import type { CrossSectionSliceData } from "../../dentalCurveEngine";
import {
	type CrossSectionImplantPose,
	type Implant3DWorldProjection,
	type ImplantBrandKey,
	type LiveImplantTelemetry,
	type MandibularCanalCrossSection,
	type Vec3,
	type VirtualImplantSpec,
	STANDARD_IMPLANT_CATALOG,
	auditNerveSafetyMargin,
	calculateApexCoordinates,
	calculateImplant3DWorldPose,
	computeLiveImplantTelemetry,
	sampleCrossSectionHUProfile,
} from "../../implantSafetyEngine";
import {
	interpolateNerveSpline3D,
	project3DNerveToCrossSection,
} from "../../cbctCaliperNerveMath";
import { measureCrossSectionRidgeWidths2_4_6 } from "../../cbctRidgeCaliperMath";
import {
	type HUZoneSampling,
	type MischClassificationResult,
	classifyMischBoneQuality,
} from "../../boneDensityMischMath";
import type { NerveCanalSide } from "../../mpr/cbctStudioTypes";
import type { DoctorCbctDefaultSettings } from "../../cbctLutMath";
import { useImplantAxisProState } from "../useImplantAxisProState";
import {
	computeDualNerveTotalLengthMm,
	createInitialDualNerveCanalsState,
	getActiveSideNervePoints,
} from "./modalStatePureHelpers";

export interface UseCbctImplantTelemetryParams {
	readonly volume: CbctVoxelVolume | null;
	readonly loadedSliceCount: number;
	readonly crosshairMm: Point3D;
	readonly jawType: "mandible" | "maxilla";
	readonly crossSections: readonly CrossSectionSliceData[];
	readonly activeCrossSectionIdx: number;
	readonly doctorDefaults: DoctorCbctDefaultSettings;
	readonly initialNervePoints?: readonly Point3D[] | undefined;
	readonly setObliqueAngles: React.Dispatch<React.SetStateAction<ObliqueRotationAngles>>;
}

export function useCbctImplantTelemetry({
	volume,
	loadedSliceCount,
	crosshairMm,
	jawType,
	crossSections,
	activeCrossSectionIdx,
	doctorDefaults,
	initialNervePoints,
	setObliqueAngles,
}: UseCbctImplantTelemetryParams) {
	const [selectedBrand, setSelectedBrand] = useState<ImplantBrandKey>(() => {
		const b = doctorDefaults.preferredImplantBrand;
		const matched = b ? STANDARD_IMPLANT_CATALOG.find((item) => item.brand === b) : undefined;
		if (matched) return matched.brand;
		const fallback = STANDARD_IMPLANT_CATALOG[0]?.brand;
		if (!fallback) {
			throw new Error("STANDARD_IMPLANT_CATALOG must not be empty");
		}
		return fallback;
	});
	const [selectedDiameterMm, setSelectedDiameterMm] = useState<number>(4.0);
	const [selectedLengthMm, setSelectedLengthMm] = useState<number>(10.0);
	const [implantEntryXOffsetMm, setImplantEntryXOffsetMm] = useState<number>(0.0);
	const [implantEntryDepthMm, setImplantEntryDepthMm] = useState<number>(2.0);
	const [implantAngulationDeg, setImplantAngulationDeg] = useState<number>(0.0);
	const [activeNerveSide, setActiveNerveSide] = useState<NerveCanalSide>(
		() => createInitialDualNerveCanalsState(initialNervePoints).activeNerveSide,
	);
	const [rightNervePoints, setRightNervePoints] = useState<Point3D[]>(
		() => createInitialDualNerveCanalsState(initialNervePoints).rightNervePoints,
	);
	const [leftNervePoints, setLeftNervePoints] = useState<Point3D[]>(
		() => createInitialDualNerveCanalsState(initialNervePoints).leftNervePoints,
	);
	const [selectedNerveNodeIdx, setSelectedNerveNodeIdx] = useState<number | null>(null);

	const nervePoints = useMemo(
		() =>
			getActiveSideNervePoints({
				activeNerveSide,
				rightNervePoints,
				leftNervePoints,
			}),
		[activeNerveSide, rightNervePoints, leftNervePoints],
	);
	const setNervePoints = useCallback((action: React.SetStateAction<Point3D[]>) => {
		if (activeNerveSide === "right") setRightNervePoints(action);
		else setLeftNervePoints(action);
	}, [activeNerveSide]);

	const [dragImplantPart, setDragImplantPart] = useState<string | null>(null);
	const [hoveredImplantPart, setHoveredImplantPart] = useState<string | null>(null);
	const [crossSectionDragStart, setCrossSectionDragStart] = useState<{ clientX: number; clientY: number; startX: number; startY: number; startAng: number } | null>(null);
	const [canalXOffsetMm, setCanalXOffsetMm] = useState<number>(2.0);
	const [canalYDepthMm, setCanalYDepthMm] = useState<number>(16.5);

	const currentVoxel = useMemo(() => volume ? worldMmToVoxel(crosshairMm, volume) : { x: 0, y: 0, z: 0 }, [volume, crosshairMm]);
	const sampledVoxelHU = useMemo(() => volume ? sampleVoxelHU(currentVoxel.x, currentVoxel.y, currentVoxel.z, volume) : 0, [volume, currentVoxel]);
	const interpolatedNerve3D = useMemo(() => nervePoints.length < 2 ? nervePoints : interpolateNerveSpline3D(nervePoints, 12), [nervePoints]);
	const nerveTotalLengthMm = useMemo(() => computeDualNerveTotalLengthMm(nervePoints), [nervePoints]);

	const currentImplantSpec: VirtualImplantSpec = useMemo(() => {
		const match = STANDARD_IMPLANT_CATALOG.find(
			(i) => i.brand === selectedBrand && Math.abs(i.diameterMm - selectedDiameterMm) <= 0.25 && Math.abs(i.lengthMm - selectedLengthMm) <= 0.5,
		);
		const fallback = STANDARD_IMPLANT_CATALOG[0];
		if (!fallback) {
			throw new Error("STANDARD_IMPLANT_CATALOG cannot be empty");
		}
		return match ?? fallback;
	}, [selectedBrand, selectedDiameterMm, selectedLengthMm]);

	const activeCrossSection: CrossSectionSliceData | null = useMemo(() => {
		if (crossSections.length === 0) return null;
		const idx = Math.max(0, Math.min(crossSections.length - 1, activeCrossSectionIdx));
		return crossSections[idx] ?? null;
	}, [crossSections, activeCrossSectionIdx]);

	const activeRidgeMorphometry = useMemo(() => {
		if (!activeCrossSection || !activeCrossSection.pixelData || activeCrossSection.pixelData.length === 0) return null;
		return measureCrossSectionRidgeWidths2_4_6(
			activeCrossSection.pixelData,
			activeCrossSection.widthPx,
			activeCrossSection.heightPx,
			activeCrossSection.pixelSpacingMm || 0.25,
			jawType,
			activeCrossSection.rawHuData,
		);
	}, [activeCrossSection, jawType]);

	const currentImplantPose: CrossSectionImplantPose = useMemo(() => {
		const entry = { x: implantEntryXOffsetMm, y: implantEntryDepthMm };
		const apex = calculateApexCoordinates(entry, implantAngulationDeg, currentImplantSpec.lengthMm);
		const parsedToothFdi = activeCrossSection?.nearestToothFdi
			? Number.parseInt(activeCrossSection.nearestToothFdi, 10)
			: Number.NaN;
		return {
			implantSpec: currentImplantSpec,
			entryPoint: entry,
			apexPoint: apex,
			angulationDeg: implantAngulationDeg,
			...(Number.isFinite(parsedToothFdi) && parsedToothFdi > 0 ? { targetToothFdi: parsedToothFdi } : {}),
		};
	}, [currentImplantSpec, implantEntryXOffsetMm, implantEntryDepthMm, implantAngulationDeg, activeCrossSection]);

	const implant3DWorld: Implant3DWorldProjection | null = useMemo(() => {
		if (!activeCrossSection) return null;
		const isMaxilla = jawType === "maxilla";
		const fallbackCrest = isMaxilla
			? activeCrossSection.heightMm * 0.62
			: Math.max(4.0, activeCrossSection.heightMm * 0.35);
		const rawCrestY = activeRidgeMorphometry?.isDetected
			? activeRidgeMorphometry.crestApexMm.y
			: fallbackCrest;
		const minMaxillaCrestY = currentImplantPose.implantSpec.lengthMm + 4.2;
		const topCrestMarginMm = isMaxilla
			? Math.min(
					Math.max(minMaxillaCrestY, rawCrestY < activeCrossSection.heightMm * 0.42 ? fallbackCrest : rawCrestY),
					Math.max(minMaxillaCrestY, activeCrossSection.heightMm - 5.0),
				)
			: rawCrestY;
		return calculateImplant3DWorldPose(
			currentImplantPose,
			activeCrossSection.centerPointMm,
			activeCrossSection.normalVector2D,
			activeCrossSection.heightMm,
			topCrestMarginMm,
			jawType,
		);
	}, [currentImplantPose, activeCrossSection, activeRidgeMorphometry, jawType]);

	const currentCanal: MandibularCanalCrossSection | null = useMemo(() => {
		if (activeCrossSection && interpolatedNerve3D.length >= 2) {
			const proj = project3DNerveToCrossSection(
				interpolatedNerve3D, activeCrossSection.centerPointMm, activeCrossSection.normalVector2D,
				activeCrossSection.tangentVector2D, activeCrossSection.heightMm, 4.0,
			);
			if (proj) return { center: { x: proj.xOffsetMm, y: proj.yDepthMm }, radiusMm: 1.4, safetyMarginMm: 2.0 };
		}
		return null;
	}, [activeCrossSection, interpolatedNerve3D]);

	const nerveAuditResult = useMemo(() => auditNerveSafetyMargin(currentImplantPose, currentCanal), [currentImplantPose, currentCanal]);
	const huSamplingResult: HUZoneSampling = useMemo(() => sampleCrossSectionHUProfile(volume, currentImplantPose, implant3DWorld), [volume, currentImplantPose, implant3DWorld]);
	const mischClassification: MischClassificationResult = useMemo(() => classifyMischBoneQuality(huSamplingResult), [huSamplingResult]);

	const liveImplantTelemetry: LiveImplantTelemetry | null = useMemo(() => {
		if (!implant3DWorld && !currentImplantPose) return null;
		const implantTarget = implant3DWorld ?? currentImplantPose;
		const markers = interpolatedNerve3D.length >= 2
			? [{ id: "ian-nerve-spline", type: "nerve" as const, radius: 1.4, points: interpolatedNerve3D.map((p) => [p.x, p.y, p.z] as Vec3) }]
			: [];
		return computeLiveImplantTelemetry(implantTarget, volume, markers, []);
	}, [implant3DWorld, currentImplantPose, volume, interpolatedNerve3D]);

	const hasVolumeReady = Boolean(volume && !volume.isDisposed && volume.data && loadedSliceCount > 0);
	const isBoneMeasured =
		hasVolumeReady &&
		(Boolean(liveImplantTelemetry?.boneDensity.isMeasured && liveImplantTelemetry.boneClass) ||
			(huSamplingResult.status === "measured" && mischClassification.mischClass !== "unmeasured"));
	const displayBoneClass = !isBoneMeasured
		? "—"
		: (liveImplantTelemetry?.boneClass ?? mischClassification.mischClass);
	const displayMeanHU = !isBoneMeasured
		? null
		: (liveImplantTelemetry?.meanHU ?? (huSamplingResult.status === "measured" ? huSamplingResult.overallMeanHU : null));
	const displayTorque = !isBoneMeasured
		? "—"
		: liveImplantTelemetry?.recommendedTorqueNcm && liveImplantTelemetry.recommendedTorqueNcm !== "—"
			? liveImplantTelemetry.recommendedTorqueNcm
			: mischClassification.estimatedInsertionTorqueNcm.expectedNcm > 0
				? `${mischClassification.estimatedInsertionTorqueNcm.expectedNcm} Н·см`
				: "—";
	// Never display a fabricated nerve clearance when the mandibular canal has not been traced
	const displayNerveClearanceMm = interpolatedNerve3D.length >= 2
		? (liveImplantTelemetry?.nerveClearanceMm ?? (nerveAuditResult.safetyStatus !== "unmeasured" ? nerveAuditResult.netClearanceToCanalWallMm : null))
		: null;
	const displayDrillingProtocol = !isBoneMeasured
		? "Плотность не измерялась (загрузите КЛКТ)"
		: (liveImplantTelemetry?.drillingProtocol ?? mischClassification.recommendedDrillingRpm);

	const implantAxisPro = useImplantAxisProState({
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
	});

	const implants3DWorld: Implant3DWorldProjection[] = useMemo(() => {
		const list: Implant3DWorldProjection[] = implantAxisPro.plannedImplants.map((imp) => {
			const entry3D = { x: imp.platformWorldMm[0], y: imp.platformWorldMm[1], z: imp.platformWorldMm[2] };
			const apex3D = {
				x: imp.platformWorldMm[0] + imp.axisUnit3D[0] * imp.lengthMm,
				y: imp.platformWorldMm[1] + imp.axisUnit3D[1] * imp.lengthMm,
				z: imp.platformWorldMm[2] + imp.axisUnit3D[2] * imp.lengthMm,
			};
			const matchingSlice = crossSections.find((cs) => Number.parseInt(cs.nearestToothFdi, 10) === imp.toothFdi);
			const normal2D = matchingSlice?.normalVector2D ?? { x: 0, y: -1 };
			return {
				entry3D,
				apex3D,
				axisUnit3D: { x: imp.axisUnit3D[0], y: imp.axisUnit3D[1], z: imp.axisUnit3D[2] },
				lengthMm: imp.lengthMm,
				diameterMm: imp.diameterMm,
				platformDiameterMm: imp.diameterMm,
				apexDiameterMm: Number(Math.max(2.6, imp.diameterMm * 0.8).toFixed(2)),
				angulationDeg: imp.buccoLingualDeg,
				targetToothFdi: imp.toothFdi,
				normal2D,
			};
		});
		if (implant3DWorld && !list.some((item) => item.targetToothFdi === implant3DWorld.targetToothFdi)) {
			list.push(implant3DWorld);
		}
		return list;
	}, [implantAxisPro.plannedImplants, implant3DWorld, crossSections]);

	return {
		selectedBrand, setSelectedBrand,
		selectedDiameterMm, setSelectedDiameterMm,
		selectedLengthMm, setSelectedLengthMm,
		implantEntryXOffsetMm, setImplantEntryXOffsetMm,
		implantEntryDepthMm, setImplantEntryDepthMm,
		implantAngulationDeg, setImplantAngulationDeg,
		activeNerveSide, setActiveNerveSide,
		nervePoints, setNervePoints,
		selectedNerveNodeIdx, setSelectedNerveNodeIdx,
		dragImplantPart, setDragImplantPart,
		hoveredImplantPart, setHoveredImplantPart,
		crossSectionDragStart, setCrossSectionDragStart,
		canalXOffsetMm, setCanalXOffsetMm,
		canalYDepthMm, setCanalYDepthMm,
		currentVoxel, sampledVoxelHU,
		interpolatedNerve3D, nerveTotalLengthMm,
		currentImplantSpec, activeCrossSection,
		currentImplantPose, implant3DWorld, implants3DWorld,
		currentCanal, nerveAuditResult,
		huSamplingResult, mischClassification,
		liveImplantTelemetry, displayBoneClass,
		displayMeanHU, displayTorque,
		displayNerveClearanceMm, displayDrillingProtocol,
		...implantAxisPro,
	};
}

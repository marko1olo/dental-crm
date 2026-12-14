import type React from "react";
import type { ToothState } from "../toothChartTypes";
import type {
	BridgeToothRole,
	DentitionMode,
	EndoToothClinicalData,
	SupernumeraryAnchor,
	ToothConcurrentLayer,
} from "@dental/shared";
import {
	type CanalObturationMaterial,
	type FurcationGrade,
	type PeriodontalBoneLossPattern,
	type PostCoreType,
	type RestorativeMaterialKey,
	type RootResorptionStage,
	ROOT_RESORPTION_STAGES,
} from "../../anatomicalGeometriesTypes";
import {
	getFurcationMarkerSvg,
	getGingivalRecessionPath,
	getPeriodontalBoneLevelPath,
} from "../../anatomicalMaterialsAndSurfaces";
import type { OdontogramQuadrantId } from "./toothQuadrantTypes";

export * from "./toothQuadrantTypes";
export * from "./toothNumberConstants";
export * from "./areToothChartPropsEqual";

export {
	getFurcationMarkerSvg,
	getGingivalRecessionPath,
	getPeriodontalBoneLevelPath,
	ROOT_RESORPTION_STAGES,
};

export type {
	CanalObturationMaterial,
	FurcationGrade,
	PeriodontalBoneLossPattern,
	PostCoreType,
	RestorativeMaterialKey,
	DentitionMode,
	RootResorptionStage,
};

export interface ToothData {
	toothNumber: number;
	state: ToothState;
	surfaces?: string[] | undefined;
	material?: RestorativeMaterialKey | undefined;
	canalObturation?: CanalObturationMaterial;
	hasPost?: boolean;
	postType?: PostCoreType;
	boneLossLevel?: number;
	boneLossType?: PeriodontalBoneLossPattern;
	furcationGrade?: FurcationGrade;
	furcation?: FurcationGrade;
	rootResorptionStage?: RootResorptionStage;
	rootResorption?: RootResorptionStage;
	mobility?: 0 | 1 | 2 | 3;
	gingivalRecession?: number;
	bopSites?: string[];
	suppurationSites?: string[] | undefined;
	periapicalLesion?: boolean | undefined;
	pocketDepth?: number;
	pocketDepthMm?: number;
	maxPocketDepth?: number;
	canalCount?: number;
	notes?: string | undefined;
	clinicalData?: EndoToothClinicalData | Record<string, unknown> | undefined;
	concurrentLayers?: readonly ToothConcurrentLayer[] | undefined;
	supernumeraryAnchor?: SupernumeraryAnchor | undefined;
	bridgeRole?: BridgeToothRole | null | undefined;
	canalObturationLevel?: "full" | "two_thirds" | "half";
	periapicalLesionSize?: "small" | "medium" | "large" | 6 | 10 | 16;
	hasFracture?: boolean;
	hasApicoectomy?: boolean;
	hasSecondaryCaries?: boolean | undefined;
	secondaryCariesUnderFilling?: boolean | undefined;
	stageBadge?: string | undefined;
	calculus?: boolean | undefined;
	updatedAt?: string | undefined;
	diagnosis?: string | undefined;
	number?: number | undefined;
}

export interface ToothChartProps {
	teethData?: readonly ToothData[] | undefined;
	patientId?: string | undefined;
	pediatricMode?: boolean | undefined;
	mixedDentition?: boolean | undefined;
	dentitionMode?: DentitionMode | undefined;
	onDentitionModeChange?: ((mode: DentitionMode) => void) | undefined;
	topTeeth?: number[] | undefined;
	bottomTeeth?: number[] | undefined;
	selectedTeeth?: number[] | undefined;
	activeStamp?: ToothState | null | undefined;
	onToothClick?: ((num: number, rect?: DOMRect, surface?: string | undefined) => void) | ((e: React.MouseEvent, num: number) => void) | undefined;
	onToothContextMenu?: ((e: React.MouseEvent, num: number) => void) | undefined;
	onQuickStateChange?: ((targets: number[], state: ToothState, surfaces?: readonly string[] | undefined) => void) | undefined;
	onResorptionChange?: ((targets: number[], stage: RootResorptionStage) => void) | undefined;
	onSurfacesChange?: ((targets: number[], surfaces: readonly string[]) => void) | undefined;
	useSurfaces?: boolean | undefined;
	activeSurface?: string | undefined;
	hideHeader?: boolean | undefined;
	hideLegend?: boolean | undefined;
	hideQuadrantSwitcher?: boolean | undefined;
	hideDentitionSwitcher?: boolean | undefined;
	showPulpAndCanals?: boolean | undefined;
	showPeriapicalHalos?: boolean | undefined;
	showPeriodontalBoneLoss?: boolean | undefined;
	activeQuadrant?: OdontogramQuadrantId | undefined;
	onQuadrantChange?: ((quadrant: OdontogramQuadrantId) => void) | undefined;
	onMarkIntactDentition?: (() => void) | undefined;
	onMarkWisdomTeethMissing?: (() => void) | undefined;
	onMarkMolarsMissing?: (() => void) | undefined;
	onMarkFrontIntact?: (() => void) | undefined;
	onMarkProHygieneDone?: ((protocol?: unknown) => void) | undefined;
	onApplyFastCariesK021?: ((protocol?: unknown) => void) | undefined;
	hideExpressActions?: boolean | undefined;
	className?: string | undefined;
}

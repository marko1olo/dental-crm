import type { Point3D, ViewportTransform, CbctViewportType } from "../cbctMprMath";
import { DEFAULT_VIEWPORT_TRANSFORM } from "../cbctMprMath";
import type { RadiologyStudy } from "../types";

export type StudioMode = "diagnostic" | "panoramic" | "volume3d" | "implant" | "tmj" | "endo" | "trg" | "compare";
export type ViewLayoutMode = "mpr_3_view" | "quad_view" | "layout_1_plus_3" | "axial_primary" | "pano_cross";
export type CbctInspectorTab = "plan" | "measurements" | "links" | "data";

export type CbctWorkspaceTabId = "diagnostic" | "panoramic" | "endo" | "implant" | "volume3d" | "tmj" | "trg" | "compare";

export interface CbctWorkspaceTabDefinition {
	readonly id: CbctWorkspaceTabId;
	readonly studioMode: StudioMode;
	readonly label: string;
	readonly shortLabel: string;
	readonly description: string;
	readonly testId: string;
	readonly modeTestId: string;
	readonly activeColorClass: string;
	readonly activeBorderClass: string;
}

export const CBCT_WORKSPACE_TABS: readonly CbctWorkspaceTabDefinition[] = [
	{
		id: "diagnostic",
		studioMode: "diagnostic",
		label: "MPR 3D",
		shortLabel: "MPR 3D",
		description: "Мультипланарный просмотр: аксиальный, корональный, сагиттальный срезы и 3D-объём",
		testId: "cbct-nav-tab-mpr-3d",
		modeTestId: "cbct-mode-diagnostic-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
	{
		id: "panoramic",
		studioMode: "panoramic",
		label: "Панорама",
		shortLabel: "Панорама",
		description: "Панорамная реконструкция, кривая зубной дуги и серия поперечных срезов",
		testId: "cbct-nav-tab-panorama",
		modeTestId: "cbct-mode-panoramic-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
	{
		id: "endo",
		studioMode: "endo",
		label: "Эндодонтия",
		shortLabel: "Эндо",
		description: "Анализ корневых каналов: фокус на зуб, рабочая длина и 3D-фрагмент",
		testId: "cbct-nav-tab-endo",
		modeTestId: "cbct-mode-endo-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
	{
		id: "implant",
		studioMode: "implant",
		label: "Имплантация",
		shortLabel: "Имплант",
		description: "Планирование имплантации: морфометрия гребня, контроль нерва и позиция",
		testId: "cbct-nav-tab-implant",
		modeTestId: "cbct-mode-implant-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
	{
		id: "volume3d",
		studioMode: "volume3d",
		label: "3D Объём",
		shortLabel: "3D",
		description: "Полноэкранная 3D-реконструкция с обрезкой X/Y/Z и пресетами тканей",
		testId: "cbct-nav-tab-volume3d",
		modeTestId: "cbct-mode-volume3d-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
	{
		id: "tmj",
		studioMode: "tmj",
		label: "ВНЧС",
		shortLabel: "ВНЧС",
		description: "Оценка правого и левого височно-нижнечелюстных суставов и суставных щелей",
		testId: "cbct-nav-tab-tmj",
		modeTestId: "cbct-mode-tmj-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
	{
		id: "trg",
		studioMode: "trg",
		label: "ТРГ",
		shortLabel: "ТРГ",
		description: "ТРГ из КТ: боковые проекции справа и слева, прямая проекция с линейкой 10 мм",
		testId: "cbct-nav-tab-trg",
		modeTestId: "cbct-mode-trg-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
	{
		id: "compare",
		studioMode: "compare",
		label: "Сравнение",
		shortLabel: "Сравнение",
		description: "Сравнение двух КТ «до» и «после»: совмещение по костям, сдвиг костей и зубов",
		testId: "cbct-nav-tab-compare",
		modeTestId: "cbct-mode-compare-btn",
		activeColorClass: "text-[var(--palette-teal-200)]",
		activeBorderClass: "bg-[var(--paper)] text-[var(--palette-teal-200)] border-[var(--line)] shadow-xs",
	},
] as const;

export type NerveCanalSide = "right" | "left";
export type NerveTracingMode = "auto" | "manual";

export interface BilateralNerveCanals {
	readonly right: readonly Point3D[];
	readonly left: readonly Point3D[];
	readonly activeSide: NerveCanalSide;
}

/** Дефолтные анатомические точки левого канала IAN (квадрант 3, x < 0) */
export const DEFAULT_LEFT_IAN_NERVE_POINTS: readonly Point3D[] = [
	{ x: -32.0, y: -2.0, z: 2.0 },
	{ x: -28.0, y: -15.0, z: -4.0 },
	{ x: -25.0, y: -28.0, z: -10.0 },
	{ x: -22.0, y: -40.0, z: -14.0 },
	{ x: -18.0, y: -46.0, z: -16.0 },
];

/** Дефолтные анатомические точки правого канала IAN (квадрант 4, x > 0) */
export const DEFAULT_RIGHT_IAN_NERVE_POINTS: readonly Point3D[] = [
	{ x: 18.0, y: -46.0, z: -16.0 },
	{ x: 22.0, y: -40.0, z: -14.0 },
	{ x: 25.0, y: -28.0, z: -10.0 },
	{ x: 28.0, y: -15.0, z: -4.0 },
	{ x: 32.0, y: -2.0, z: 2.0 },
];

export const DEFAULT_IAN_NERVE_POINTS: readonly Point3D[] = [
	...DEFAULT_LEFT_IAN_NERVE_POINTS,
	...DEFAULT_RIGHT_IAN_NERVE_POINTS,
];

export function formatNerveNodesPlural(count: number): string {
	const abs = Math.abs(count);
	const mod10 = abs % 10;
	const mod100 = abs % 100;
	if (mod100 >= 11 && mod100 <= 14) {
		return `${count} узлов`;
	}
	if (mod10 === 1) {
		return `${count} узел`;
	}
	if (mod10 >= 2 && mod10 <= 4) {
		return `${count} узла`;
	}
	return `${count} узлов`;
}

export const ROTATE_CURSOR = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%2322d3ee' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8'/%3E%3Cpolyline points='21 3 21 8 16 8'/%3E%3C/svg%3E") 12 12, crosshair`;

import type { TreatmentPlanItem } from "../../treatment-plans/types";
import type { AlveolarRidgeCaliperMeasurement } from "../cbctCaliperNerveMath";
import type { ImagingStudy } from "../../imaging/types";
import type { ImagingStudy as SharedImagingStudy } from "@dental/shared";

export interface CbctMprImplantStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly study?: RadiologyStudy | ImagingStudy | SharedImagingStudy | null | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | null | undefined;
	readonly onApplyToDiary?: ((diaryText: string) => void) | undefined;
	readonly onApplyToDiary043?: ((diaryText: string) => void) | undefined;
	readonly onApplyToPlan?: ((item: TreatmentPlanItem) => void) | undefined;
	readonly initialStudioMode?: StudioMode | undefined;
	readonly initialSidebarOpen?: boolean | undefined;
	readonly initialCaliper?: AlveolarRidgeCaliperMeasurement | null | undefined;
	readonly initialImageIds?: readonly string[] | undefined;
	readonly autoLoadDemo?: boolean | undefined;
	readonly initialTool?: import("../CbctLeftToolDock.js").CbctToolMode | undefined;
	readonly initialNervePoints?: readonly Point3D[] | undefined;
}

export interface CbctStandaloneStudioViewProps {
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly initialMode?: StudioMode | undefined;
	readonly initialStudioMode?: StudioMode | undefined;
	readonly autoLoadDemo?: boolean | undefined;
	readonly onClose?: (() => void) | undefined;
}

export type CbctWindowScope = "all" | "active";
export type CbctOrthogonalPlane = "axial" | "coronal" | "sagittal";

export interface CbctViewportWindow {
	readonly ww: number;
	readonly wl: number;
}

export type CbctViewportWindowOverrides = Partial<Record<CbctOrthogonalPlane, CbctViewportWindow>>;

export function resolveEffectiveWindowScope(
	baseScope: CbctWindowScope,
	altKeyHeld: boolean,
): CbctWindowScope {
	return altKeyHeld ? (baseScope === "all" ? "active" : "all") : baseScope;
}

export function resolveViewportWindow(
	plane: CbctOrthogonalPlane,
	baseWw: number,
	baseWl: number,
	overrides?: CbctViewportWindowOverrides | null | undefined,
): CbctViewportWindow {
	const ov = overrides?.[plane];
	if (ov && Number.isFinite(ov.ww) && Number.isFinite(ov.wl)) {
		return { ww: ov.ww, wl: ov.wl };
	}
	return { ww: baseWw, wl: baseWl };
}

export function applyScopedWindowChange(params: {
	readonly scope: CbctWindowScope;
	readonly activeViewport: CbctViewportType;
	readonly baseWw: number;
	readonly baseWl: number;
	readonly overrides: CbctViewportWindowOverrides | null;
	readonly nextWw?: number | undefined;
	readonly nextWl?: number | undefined;
}): {
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly overrides: CbctViewportWindowOverrides | null;
} {
	const { scope, activeViewport, baseWw, baseWl, overrides, nextWw, nextWl } = params;
	const isOrthogonal =
		activeViewport === "axial" ||
		activeViewport === "coronal" ||
		activeViewport === "sagittal";
	if (scope === "active" && isOrthogonal) {
		const current = resolveViewportWindow(activeViewport, baseWw, baseWl, overrides);
		const updated: CbctViewportWindow = {
			ww: nextWw !== undefined && Number.isFinite(nextWw) ? nextWw : current.ww,
			wl: nextWl !== undefined && Number.isFinite(nextWl) ? nextWl : current.wl,
		};
		return {
			windowWidth: baseWw,
			windowLevel: baseWl,
			overrides: { ...(overrides ?? {}), [activeViewport]: updated },
		};
	}
	return {
		windowWidth: nextWw !== undefined && Number.isFinite(nextWw) ? nextWw : baseWw,
		windowLevel: nextWl !== undefined && Number.isFinite(nextWl) ? nextWl : baseWl,
		overrides: null,
	};
}

export function getDefaultViewportTransforms(): Record<CbctViewportType, ViewportTransform> {
	return {
		axial: { ...DEFAULT_VIEWPORT_TRANSFORM },
		coronal: { ...DEFAULT_VIEWPORT_TRANSFORM },
		sagittal: { ...DEFAULT_VIEWPORT_TRANSFORM },
		panoramic: { ...DEFAULT_VIEWPORT_TRANSFORM },
		cross_section: { ...DEFAULT_VIEWPORT_TRANSFORM },
	};
}

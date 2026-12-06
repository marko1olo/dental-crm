import { useMemo } from "react";
import { imagingStudySchema, type ImagingStudy } from "@dental/shared";
import type { ImagingViewerPlan } from "../../constants/imagingConstants";
import type { ImagingMprPanelProps } from "./ImagingMprPanel";
import { isPlainRecord, isStringUnionValue, readOptionalStringProp } from "../../utils/typeGuards";

function readStringRecord(value: unknown): Record<string, string> {
	if (!isPlainRecord(value)) return {};
	const result: Record<string, string> = {};
	for (const [key, entry] of Object.entries(value)) {
		if (typeof entry === "string") result[key] = entry;
	}
	return result;
}

function readBounds(value: unknown, fallback: { min: number; max: number }): { min: number; max: number } {
	if (!isPlainRecord(value)) return fallback;
	return {
		min: typeof value.min === "number" ? value.min : fallback.min,
		max: typeof value.max === "number" ? value.max : fallback.max,
	};
}

function readImagingStudy(value: unknown): ImagingStudy | null {
	if (!value) return null;
	const parsed = imagingStudySchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

function readStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string");
}

const IMAGING_VIEWER_PLAN_MODES = ["two_d", "ceph", "cbct_mpr", "photo"] as const;

function readImagingViewerPlan(value: unknown): ImagingViewerPlan | null {
	if (!isPlainRecord(value)) return null;
	const label = readOptionalStringProp(value, "label");
	const nextAction = readOptionalStringProp(value, "nextAction");
	const mode = isStringUnionValue(value.mode, IMAGING_VIEWER_PLAN_MODES) ? value.mode : null;
	if (!label || !mode || !nextAction) return null;
	return {
		label,
		mode,
		primaryTools: readStringArray(value.primaryTools),
		presets: readStringArray(value.presets),
		nextAction,
		warnings: readStringArray(value.warnings),
	};
}

export function useEffectiveMprProps(
	props: Record<string, unknown> | null | undefined,
	appLogic: Record<string, unknown> | null | undefined,
	overrides: {
		selectedImagingStudy: unknown;
		setLocalImageIds: (ids: string[]) => void;
		selectedImagingViewerPlan?: unknown;
		imagingViewerHref?: unknown;
	},
): ImagingMprPanelProps {
	return useMemo<ImagingMprPanelProps>(() => {
		const source: Record<string, unknown> = {
			...(appLogic ?? {}),
			...(props ?? {}),
		};
		const hrefCandidate = overrides.imagingViewerHref ?? source.imagingViewerHref;

		return {
			...source,
			selectedImagingStudy: readImagingStudy(overrides.selectedImagingStudy),
			setLocalImageIds: overrides.setLocalImageIds,
			selectedImagingViewerPlan: readImagingViewerPlan(
				overrides.selectedImagingViewerPlan ?? source.selectedImagingViewerPlan,
			),
			imagingViewerHref: (study?: ImagingStudy | null) => {
				if (typeof hrefCandidate !== "function") return "#";
				const result: unknown = Reflect.apply(hrefCandidate, undefined, [study]);
				return typeof result === "string" ? result : "#";
			},
			imagingViewerSaveTitle: readStringRecord(source.imagingViewerSaveTitle),
			imagingViewerSaveState: typeof source.imagingViewerSaveState === "string" ? source.imagingViewerSaveState : "idle",
			mprControlsReady: Boolean(source.mprControlsReady),
			imagingViewerActiveTool: typeof source.imagingViewerActiveTool === "string" ? source.imagingViewerActiveTool : "window_level",
			applyCtPlanningQuickAction: (id: string) => {
				if (typeof source.applyCtPlanningQuickAction === "function") {
					Reflect.apply(source.applyCtPlanningQuickAction, undefined, [id]);
				}
			},
			selectCtPlanningImplant: (id: string | null) => {
				if (typeof source.selectCtPlanningImplant === "function") {
					Reflect.apply(source.selectCtPlanningImplant, undefined, [id]);
				}
			},
			setMprProjection: (projection: string) => {
				if (typeof source.setMprProjection === "function") {
					Reflect.apply(source.setMprProjection, undefined, [projection]);
				}
			},
			mprProjectionLabels: readStringRecord(source.mprProjectionLabels),
			mprAxisDeg: typeof source.mprAxisDeg === "number" ? source.mprAxisDeg : 0,
			mprAxisBounds: readBounds(source.mprAxisBounds, { min: -180, max: 180 }),
			clampMprAxisDeg: (deg: number) => {
				if (typeof source.clampMprAxisDeg !== "function") return deg;
				const result: unknown = Reflect.apply(source.clampMprAxisDeg, undefined, [deg]);
				return typeof result === "number" ? result : deg;
			},
			setMprAxisDeg: (deg: number) => {
				if (typeof source.setMprAxisDeg === "function") {
					Reflect.apply(source.setMprAxisDeg, undefined, [deg]);
				}
			},
			formatSignedMprStep: (value: number, unit: string) => {
				if (typeof source.formatSignedMprStep !== "function") return `${value}${unit}`;
				const result: unknown = Reflect.apply(source.formatSignedMprStep, undefined, [value, unit]);
				return typeof result === "string" ? result : `${value}${unit}`;
			},
			mprSlabBounds: readBounds(source.mprSlabBounds, { min: 0, max: 50 }),
			clampMprSlabMm: (mm: number) => {
				if (typeof source.clampMprSlabMm !== "function") return mm;
				const result: unknown = Reflect.apply(source.clampMprSlabMm, undefined, [mm]);
				return typeof result === "number" ? result : mm;
			},
			setMprSlabMm: (mm: number) => {
				if (typeof source.setMprSlabMm === "function") {
					Reflect.apply(source.setMprSlabMm, undefined, [mm]);
				}
			},
			mprSliceMaxIndex: typeof source.mprSliceMaxIndex === "number" ? source.mprSliceMaxIndex : 0,
			mprSafeSliceIndex: typeof source.mprSafeSliceIndex === "number" ? source.mprSafeSliceIndex : 0,
			clampMprSliceIndex: (index: number, max: number) => {
				if (typeof source.clampMprSliceIndex !== "function") return index;
				const result: unknown = Reflect.apply(source.clampMprSliceIndex, undefined, [index, max]);
				return typeof result === "number" ? result : index;
			},
			setMprSliceIndex: (index: number) => {
				if (typeof source.setMprSliceIndex === "function") {
					Reflect.apply(source.setMprSliceIndex, undefined, [index]);
				}
			},
			mprSliceIndexFromFraction: (fraction: number, max: number) => {
				if (typeof source.mprSliceIndexFromFraction !== "function") return 0;
				const result: unknown = Reflect.apply(source.mprSliceIndexFromFraction, undefined, [fraction, max]);
				return typeof result === "number" ? result : 0;
			},
			resetMprControls: () => {
				if (typeof source.resetMprControls === "function") {
					Reflect.apply(source.resetMprControls, undefined, []);
				}
			},
			formatTime: (timestamp: unknown) => {
				if (typeof source.formatTime !== "function") return String(timestamp ?? "");
				const result: unknown = Reflect.apply(source.formatTime, undefined, [timestamp]);
				return typeof result === "string" ? result : String(timestamp ?? "");
			},
			restoreMprWorkbenchLocalDraft: () => {
				if (typeof source.restoreMprWorkbenchLocalDraft === "function") {
					Reflect.apply(source.restoreMprWorkbenchLocalDraft, undefined, []);
				}
			},
			describeMprClinicalPresetProjectionFallback: (
				preset: string,
				seriesList?: readonly string[],
				labels?: Record<string, string>,
			) => {
				if (typeof source.describeMprClinicalPresetProjectionFallback !== "function") return "";
				const result: unknown = Reflect.apply(
					source.describeMprClinicalPresetProjectionFallback,
					undefined,
					[preset, seriesList, labels],
				);
				return typeof result === "string" || result === null ? result : "";
			},
			mprWindowPresetLabels: readStringRecord(source.mprWindowPresetLabels),
			mprWindowPreset: typeof source.mprWindowPreset === "string" ? source.mprWindowPreset : "bone",
			setMprWindowPreset: (preset: string) => {
				if (typeof source.setMprWindowPreset === "function") {
					Reflect.apply(source.setMprWindowPreset, undefined, [preset]);
				}
			},
			setMprCrosshairEnabled: (enabled: boolean) => {
				if (typeof source.setMprCrosshairEnabled === "function") {
					Reflect.apply(source.setMprCrosshairEnabled, undefined, [enabled]);
				}
			},
			setMprLinkedPlanesEnabled: (enabled: boolean) => {
				if (typeof source.setMprLinkedPlanesEnabled === "function") {
					Reflect.apply(source.setMprLinkedPlanesEnabled, undefined, [enabled]);
				}
			},
		};
	}, [props, appLogic, overrides.selectedImagingStudy, overrides.setLocalImageIds, overrides.selectedImagingViewerPlan, overrides.imagingViewerHref]);
}

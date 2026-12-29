/**
 * cbctDensityPresets.ts — Адаптивные оконные пресеты плотности КЛКТ (уровень Oraxis CT 0.4.9+).
 *
 * Все 8 пресетов вычисляются относительно адаптивных порогов `computeAdaptiveTissueLevels()`
 * (`air`, `airSoft`, `soft`, `bone`, `teeth`, `metal`, `min`, `max`, `p1`, `p999`) —
 * без жёстко зашитых HU, корректно работают и на калиброванных `[-1000..+3000]`,
 * и на сдвинутых unsigned-шкалах `[0..4095]` (Carestream/Vatech без RescaleIntercept).
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis).
 * Source: Oraxis CT 0.4.9 core/levels.pyd (license SHA-256: af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5).
 * Full license text: research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt
 */

import type { AdaptiveTissueLevelsResult } from "../cbctHistogramLevels";
import type { SlabProjectionMode } from "../../cbctMprMath";

export type OraxisDensityPresetId =
	| "view"
	| "auto"
	| "full_range"
	| "bone"
	| "teeth"
	| "soft"
	| "airway"
	| "metal";

export interface OraxisDensityPreset {
	readonly id: OraxisDensityPresetId;
	readonly label: string;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly slabThicknessMm: number;
	readonly slabMode: SlabProjectionMode;
	readonly panoThicknessMm: number;
	readonly descriptionRu: string;
	readonly testId: string;
	readonly isAdaptive: boolean;
}

export interface AdaptiveWindowSliderBounds {
	readonly wwMin: number;
	readonly wwMax: number;
	readonly wwStep: number;
	readonly wlMin: number;
	readonly wlMax: number;
	readonly wlStep: number;
}

function safeWidth(raw: number): number {
	if (!Number.isFinite(raw)) return 1;
	return Math.max(1, Math.round(raw));
}

function safeLevel(raw: number): number {
	if (!Number.isFinite(raw)) return 0;
	return Math.round(raw);
}

function hasUsableLevels(
	levels: AdaptiveTissueLevelsResult | null | undefined,
): levels is AdaptiveTissueLevelsResult {
	return Boolean(
		levels &&
			levels.sampleCount > 0 &&
			Number.isFinite(levels.min) &&
			Number.isFinite(levels.max) &&
			Number.isFinite(levels.air) &&
			Number.isFinite(levels.airSoft) &&
			Number.isFinite(levels.soft) &&
			Number.isFinite(levels.bone) &&
			Number.isFinite(levels.teeth) &&
			Number.isFinite(levels.metal) &&
			Number.isFinite(levels.percentiles.p1) &&
			Number.isFinite(levels.percentiles.p999),
	);
}

/**
 * Fallback HU presets used ONLY before a CT volume is loaded (`levels === null`).
 * Preserves canonical clinical anchors (including `metal`: W 2500 / L 2750, `full_range`: W 4000 / L 1000).
 */
const FALLBACK_DENSITY_PRESETS: readonly OraxisDensityPreset[] = [
	{
		id: "view",
		label: "Обзор",
		windowWidth: 4025,
		windowLevel: 525,
		slabThicknessMm: 1.0,
		slabMode: "single",
		panoThicknessMm: 12.0,
		descriptionRu: "Сбалансированный обзор всех тканей от воздуха до эмали",
		testId: "cbct-preset-view",
		isAdaptive: false,
	},
	{
		id: "auto",
		label: "Как в аппарате",
		windowWidth: 3600,
		windowLevel: 650,
		slabThicknessMm: 1.0,
		slabMode: "single",
		panoThicknessMm: 12.0,
		descriptionRu: "Диапазон 1–99,9% по снимку, как при выгрузке из томографа",
		testId: "cbct-preset-auto",
		isAdaptive: false,
	},
	{
		id: "full_range",
		label: "Весь диапазон",
		windowWidth: 4000,
		windowLevel: 1000,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 12.0,
		descriptionRu: "Полная шкала плотностей снимка от минимума до максимума",
		testId: "cbct-preset-full-range",
		isAdaptive: false,
	},
	{
		id: "bone",
		label: "Кость",
		windowWidth: 2000,
		windowLevel: 550,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 12.0,
		descriptionRu: "Чёткая кортикальная пластинка и рисунок губчатой кости",
		testId: "cbct-preset-bone",
		isAdaptive: false,
	},
	{
		id: "teeth",
		label: "Зубы",
		windowWidth: 2600,
		windowLevel: 720,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 12.0,
		descriptionRu: "Контраст эмали, дентина, пульповой камеры и корней",
		testId: "cbct-preset-teeth",
		isAdaptive: false,
	},
	{
		id: "soft",
		label: "Мягкие ткани",
		windowWidth: 550,
		windowLevel: 60,
		slabThicknessMm: 2.0,
		slabMode: "average",
		panoThicknessMm: 12.0,
		descriptionRu: "Контур слизистой оболочки, десны и мягких тканей",
		testId: "cbct-preset-soft",
		isAdaptive: false,
	},
	{
		id: "airway",
		label: "Дых. пути",
		windowWidth: 1400,
		windowLevel: -200,
		slabThicknessMm: 1.0,
		slabMode: "average",
		panoThicknessMm: 12.0,
		descriptionRu: "Просвет дыхательных путей, пазух и прилегающей слизистой",
		testId: "cbct-preset-airway",
		isAdaptive: false,
	},
	{
		id: "metal",
		label: "Металл",
		windowWidth: 2500,
		windowLevel: 2750,
		slabThicknessMm: 0.5,
		slabMode: "single",
		panoThicknessMm: 12.0,
		descriptionRu: "Имплантаты, коронки и штифты без яркого засвета",
		testId: "cbct-preset-metal",
		isAdaptive: false,
	},
];

/**
 * Computes all 8 Oraxis-grade adaptive density presets strictly from `AdaptiveTissueLevelsResult`.
 * Falls back to calibrated HU defaults ONLY when no valid volume levels are supplied.
 */
export function computeOraxisDensityPresets(
	levels: AdaptiveTissueLevelsResult | null | undefined,
): readonly OraxisDensityPreset[] {
	if (!hasUsableLevels(levels)) {
		return FALLBACK_DENSITY_PRESETS;
	}

	const span = Math.max(levels.teeth - levels.air, 1.0);

	// 1. Обзор (Oraxis levels.pyd `view`)
	const viewLo = levels.airSoft - (levels.soft - levels.airSoft) * 0.5;
	const viewHi = levels.teeth + (levels.teeth - levels.bone) * 1.3;
	const viewLevel = safeLevel((viewLo + viewHi) * 0.5);
	const viewWidth = safeWidth(viewHi - viewLo);

	// 2. Как в аппарате (Oraxis levels.pyd `auto`: p1..p99.9)
	const autoLevel = safeLevel((levels.percentiles.p1 + levels.percentiles.p999) * 0.5);
	const autoWidth = safeWidth(levels.percentiles.p999 - levels.percentiles.p1);

	// 3. Весь диапазон (honest full min..max)
	const fullLevel = safeLevel((levels.min + levels.max) * 0.5);
	const fullWidth = safeWidth(levels.max - levels.min);

	// 4. Кость (Oraxis levels.pyd `bone`)
	const boneLevel = safeLevel((levels.soft + levels.teeth) * 0.5 + 0.1 * span);
	const boneWidth = safeWidth((levels.teeth - levels.soft) * 1.15 + 0.2 * span);

	// 5. Зубы (Oraxis levels.pyd `teeth`)
	const teethLevel = safeLevel(levels.bone + (levels.teeth - levels.bone) * 0.55 + 0.15 * span);
	const teethWidth = safeWidth((levels.teeth - levels.bone) * 1.5 + 0.2 * span);

	// 6. Мягкие ткани (Oraxis levels.pyd `soft`)
	const softLevel = safeLevel(levels.soft + 0.05 * span);
	const softWidth = safeWidth(0.55 * span);

	// 7. Дых. пути (adaptive air..soft + mucosal wall, zero hardcoded HU)
	const airwayLo = Math.min(levels.air, levels.airSoft);
	const airwayHi = Math.max(
		levels.soft + 0.08 * span,
		levels.airSoft + 0.3 * Math.max(0, levels.soft - levels.air),
	);
	const airwayLevel = safeLevel((airwayLo + airwayHi) * 0.5);
	const airwayWidth = safeWidth(airwayHi - airwayLo);

	// 8. Металл (Oraxis levels.pyd `implant` centered above teeth/bone)
	const metalLevel = safeLevel(levels.teeth + 0.2 * span);
	const metalWidth = safeWidth(2.2 * span);

	return [
		{
			id: "view",
			label: "Обзор",
			windowWidth: viewWidth,
			windowLevel: viewLevel,
			slabThicknessMm: 1.0,
			slabMode: "single",
			panoThicknessMm: 12.0,
			descriptionRu: "Сбалансированный обзор всех тканей от воздуха до эмали",
			testId: "cbct-preset-view",
			isAdaptive: true,
		},
		{
			id: "auto",
			label: "Как в аппарате",
			windowWidth: autoWidth,
			windowLevel: autoLevel,
			slabThicknessMm: 1.0,
			slabMode: "single",
			panoThicknessMm: 12.0,
			descriptionRu: "Диапазон 1–99,9% по снимку, как при выгрузке из томографа",
			testId: "cbct-preset-auto",
			isAdaptive: true,
		},
		{
			id: "full_range",
			label: "Весь диапазон",
			windowWidth: fullWidth,
			windowLevel: fullLevel,
			slabThicknessMm: 0.5,
			slabMode: "single",
			panoThicknessMm: 12.0,
			descriptionRu: "Полная шкала плотностей снимка от минимума до максимума",
			testId: "cbct-preset-full-range",
			isAdaptive: true,
		},
		{
			id: "bone",
			label: "Кость",
			windowWidth: boneWidth,
			windowLevel: boneLevel,
			slabThicknessMm: 0.5,
			slabMode: "single",
			panoThicknessMm: 12.0,
			descriptionRu: "Чёткая кортикальная пластинка и рисунок губчатой кости",
			testId: "cbct-preset-bone",
			isAdaptive: true,
		},
		{
			id: "teeth",
			label: "Зубы",
			windowWidth: teethWidth,
			windowLevel: teethLevel,
			slabThicknessMm: 0.5,
			slabMode: "single",
			panoThicknessMm: 12.0,
			descriptionRu: "Контраст эмали, дентина, пульповой камеры и корней",
			testId: "cbct-preset-teeth",
			isAdaptive: true,
		},
		{
			id: "soft",
			label: "Мягкие ткани",
			windowWidth: softWidth,
			windowLevel: softLevel,
			slabThicknessMm: 2.0,
			slabMode: "average",
			panoThicknessMm: 12.0,
			descriptionRu: "Контур слизистой оболочки, десны и мягких тканей",
			testId: "cbct-preset-soft",
			isAdaptive: true,
		},
		{
			id: "airway",
			label: "Дых. пути",
			windowWidth: airwayWidth,
			windowLevel: airwayLevel,
			slabThicknessMm: 1.0,
			slabMode: "average",
			panoThicknessMm: 12.0,
			descriptionRu: "Просвет дыхательных путей, пазух и прилегающей слизистой",
			testId: "cbct-preset-airway",
			isAdaptive: true,
		},
		{
			id: "metal",
			label: "Металл",
			windowWidth: metalWidth,
			windowLevel: metalLevel,
			slabThicknessMm: 0.5,
			slabMode: "single",
			panoThicknessMm: 12.0,
			descriptionRu: "Имплантаты, коронки и штифты без яркого засвета",
			testId: "cbct-preset-metal",
			isAdaptive: true,
		},
	];
}

/**
 * Resolves numeric slider bounds for Width/Level so both calibrated HU `[-1000..+3000]`
 * and shifted unsigned CT scales `[0..4095]` can drag every adaptive preset without clamping.
 */
export function resolveAdaptiveWindowBounds(
	levels: AdaptiveTissueLevelsResult | null | undefined,
	currentWidth?: number | undefined,
	currentLevel?: number | undefined,
): AdaptiveWindowSliderBounds {
	if (!hasUsableLevels(levels)) {
		return {
			wwMin: 400,
			wwMax: 6000,
			wwStep: 50,
			wlMin: -1000,
			wlMax: 3000,
			wlStep: 25,
		};
	}
	const span = Math.max(levels.teeth - levels.air, 1.0);
	const rawDataSpan = levels.max - levels.min;
	const safeDataSpan = Number.isFinite(rawDataSpan) && rawDataSpan > 0 ? rawDataSpan : 0;
	const safeCurrentWidth =
		currentWidth !== undefined && Number.isFinite(currentWidth) ? currentWidth : 0;
	const safeCurrentLevel =
		currentLevel !== undefined && Number.isFinite(currentLevel) ? currentLevel : 0;
	const rawWwMax = Math.max(6000, safeDataSpan, 2.2 * span, safeCurrentWidth);
	const rawWlMin = Math.min(-1000, levels.min, safeCurrentLevel);
	const rawWlMax = Math.max(3000, levels.max + 0.2 * span, levels.teeth + 0.2 * span, safeCurrentLevel);

	return {
		wwMin: 50,
		wwMax: Math.ceil(rawWwMax / 50) * 50,
		wwStep: 25,
		wlMin: Math.floor(rawWlMin / 25) * 25,
		wlMax: Math.ceil(rawWlMax / 25) * 25,
		wlStep: 25,
	};
}

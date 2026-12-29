/**
 * DENTE CRM — CBCT Quick Window/Level & Colormap Preset Registries
 * Decomposed from CbctViewportsRuler.tsx per Mandate 8b.
 * Note: Dead floating viewport bars (CbctQuickWlBar, CbctQuickColormapBar) and duplicate
 * getNextSharpenAmount were removed via 2FP; live UI uses CbctContrastPopover & CbctColormapFlyout.
 * Standards: DICOM Part 3 / PS 3.3, Planmeca Romexis 6.x, Vatech Ez3D-i
 */

import {
	CBCT_COLORMAP_MODES,
	CBCT_COLORMAP_PRESETS,
	type CbctColorMapMode,
} from "../CbctColormapFlyout";

export { CBCT_COLORMAP_MODES, type CbctColorMapMode };

/** Quick WebGL2 Colormap Presets */
export interface CbctQuickColormapPreset {
	readonly id: CbctColorMapMode;
	readonly code: number;
	readonly label: string;
	readonly shortLabel: string;
	readonly descriptionRu: string;
	readonly testId: string;
}

export const CBCT_QUICK_COLORMAP_PRESETS: readonly CbctQuickColormapPreset[] =
	CBCT_COLORMAP_PRESETS.map((preset) => ({
		id: preset.id,
		code: preset.code,
		label: preset.label,
		shortLabel: preset.shortLabel,
		descriptionRu: preset.descriptionRu,
		testId: preset.testId.replace("cbct-colormap-", "cbct-quick-colormap-"),
	}));

/** Quick W/L Contrast Presets according to Clinical Protocol */
export interface CbctQuickWlPreset {
	readonly id: string;
	readonly label: string;
	readonly shortLabel: string;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly descriptionRu: string;
	readonly testId: string;
}

export const CBCT_QUICK_WL_PRESETS: readonly CbctQuickWlPreset[] = [
	{
		id: "bone",
		label: "Кость (W2500/L500)",
		shortLabel: "Кость",
		windowWidth: 2500,
		windowLevel: 500,
		descriptionRu: "Костная ткань челюстей и альвеолярного гребня (W2500 / L500)",
		testId: "cbct-quick-wl-bone",
	},
	{
		id: "enamel_dentin",
		label: "Эмаль/Дентин (W4000/L1200)",
		shortLabel: "Эмаль/Дентин",
		windowWidth: 4000,
		windowLevel: 1200,
		descriptionRu: "Зубные ряды, эмаль, дентин и эндодонтические каналы (W4000 / L1200)",
		testId: "cbct-quick-wl-enamel",
	},
	{
		id: "soft_tissue",
		label: "Мягкие ткани (W400/L40)",
		shortLabel: "Мягкие ткани",
		windowWidth: 400,
		windowLevel: 40,
		descriptionRu: "Слизистая оболочка, десна и мягкотканные структуры (W400 / L40)",
		testId: "cbct-quick-wl-soft",
	},
	{
		id: "ez3d_bone",
		label: "Кость (W5031/L1039)",
		shortLabel: "Кость 5031",
		windowWidth: 5031,
		windowLevel: 1039,
		descriptionRu: "Клинический стандарт костной ткани: W5031 / L1039",
		testId: "cbct-quick-wl-ez3d-bone",
	},
] as const;

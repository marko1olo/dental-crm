import { CANONICAL_CBCT_SETTINGS } from "../../radiology/cbctLutMath";

export interface DoctorCbctCardProps {
	readonly onOpenTuner?: () => void;
}

export interface CbctPresetQuickItem {
	readonly title: string;
	readonly subtitle: string;
	readonly colorClass: string;
	readonly ww: number;
	readonly wl: number;
	readonly gamma: number;
	readonly air: number;
}

export const CBCT_QUICK_TISSUE_PRESETS: readonly CbctPresetQuickItem[] = [
	{
		title: "Канон DENTE",
		subtitle: `${CANONICAL_CBCT_SETTINGS.windowWidth} / ${CANONICAL_CBCT_SETTINGS.windowLevel} HU`,
		colorClass: "text-[var(--palette-teal-300)]",
		ww: CANONICAL_CBCT_SETTINGS.windowWidth,
		wl: CANONICAL_CBCT_SETTINGS.windowLevel,
		gamma: CANONICAL_CBCT_SETTINGS.gamma,
		air: CANONICAL_CBCT_SETTINGS.airCutoffHU,
	},
	{
		title: "Костная ткань",
		subtitle: "2500 / 600 HU",
		colorClass: "text-amber-300",
		ww: 2500,
		wl: 600,
		gamma: 1.2,
		air: -400,
	},
	{
		title: "Зубы и эмаль",
		subtitle: "4400 / 1200 HU",
		colorClass: "text-cyan-300",
		ww: 4400,
		wl: 1200,
		gamma: 1.4,
		air: -600,
	},
	{
		title: "Мягкий обзор",
		subtitle: "3200 / 500 HU",
		colorClass: "text-indigo-300",
		ww: 3200,
		wl: 500,
		gamma: 1.1,
		air: -100,
	},
];

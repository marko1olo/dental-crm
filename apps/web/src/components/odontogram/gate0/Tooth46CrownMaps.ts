import type { CrownMaterial } from "./tooth46Types";
import { scopeOdontogramId } from "./OdontogramSharedDefsContext";

export const CROWN_FILL_MAP: Record<CrownMaterial, string> = {
	zirconia: "url(#dente-zirconia-ceramic)",
	pfm: "url(#dente-crown-pfm)",
	emax: "url(#dente-crown-emax)",
	gold: "url(#dente-crown-gold)",
	metal: "url(#dente-crown-metal)",
	pmma: "url(#dente-crown-pmma)",
};

const CROWN_GRADIENT_ID_MAP: Record<CrownMaterial, string> = {
	zirconia: "dente-zirconia-ceramic",
	pfm: "dente-crown-pfm",
	emax: "dente-crown-emax",
	gold: "dente-crown-gold",
	metal: "dente-crown-metal",
	pmma: "dente-crown-pmma",
};

const CROWN_GRADIENT_ID_MAP_DARK: Record<CrownMaterial, string> = {
	zirconia: "dente-zirconia-crown-dark",
	pfm: "dente-crown-pfm-dark",
	emax: "dente-crown-emax-dark",
	gold: "dente-crown-gold",
	metal: "dente-crown-metal",
	pmma: "dente-crown-pmma-dark",
};

export const getCrownFill = (mat: CrownMaterial, prefix = "", isDark = false): string =>
	`url(#${scopeOdontogramId(prefix, isDark ? CROWN_GRADIENT_ID_MAP_DARK[mat] : CROWN_GRADIENT_ID_MAP[mat])})`;

export const getCrownStroke = (mat: CrownMaterial, isDark: boolean): string => {
	const darkMap: Record<CrownMaterial, string> = {
		zirconia: "rgba(205, 194, 176, 0.45)",
		pfm: "rgba(200, 190, 175, 0.48)",
		emax: "rgba(182, 204, 220, 0.42)",
		gold: "rgba(251, 191, 36, 0.85)",
		metal: "rgba(203, 213, 225, 0.78)",
		pmma: "rgba(232, 210, 152, 0.45)",
	};
	const lightMap: Record<CrownMaterial, string> = {
		zirconia: "rgba(100, 116, 139, 0.45)",
		pfm: "rgba(71, 85, 105, 0.60)",
		emax: "rgba(125, 211, 252, 0.50)",
		gold: "rgba(180, 83, 9, 0.75)",
		metal: "rgba(51, 65, 85, 0.70)",
		pmma: "rgba(180, 83, 9, 0.35)",
	};
	return isDark ? darkMap[mat] : lightMap[mat];
};

export const getCrownFissureStroke = (
	mat: CrownMaterial,
	isDark: boolean,
): string => {
	const darkMap: Record<CrownMaterial, string> = {
		zirconia: "rgba(148, 163, 184, 0.55)",
		pfm: "rgba(120, 53, 15, 0.65)",
		emax: "rgba(180, 212, 232, 0.36)",
		gold: "rgba(120, 53, 15, 0.85)",
		metal: "rgba(30, 41, 59, 0.85)",
		pmma: "rgba(180, 83, 9, 0.50)",
	};
	const lightMap: Record<CrownMaterial, string> = {
		zirconia: "rgba(100, 116, 139, 0.45)",
		pfm: "rgba(146, 64, 14, 0.55)",
		emax: "rgba(56, 189, 248, 0.40)",
		gold: "rgba(146, 64, 14, 0.80)",
		metal: "rgba(15, 23, 42, 0.75)",
		pmma: "rgba(146, 64, 14, 0.45)",
	};
	return isDark ? darkMap[mat] : lightMap[mat];
};

export const getGlazeStroke = (mat: CrownMaterial, isDark = false): string => {
	if (mat === "gold") return isDark ? "rgba(254, 240, 138, 0.55)" : "rgba(254, 240, 138, 0.85)";
	if (mat === "metal") return isDark ? "rgba(226, 232, 240, 0.48)" : "rgba(241, 245, 249, 0.75)";
	if (isDark) return "rgba(232, 222, 206, 0.32)";
	if (mat === "emax") return "rgba(255, 255, 255, 0.95)";
	return "rgba(255, 255, 255, 0.85)";
};

export const getCuspSlopeColors = (mat: CrownMaterial, prefix = "", isDark = false) => ({
	highlight:
		mat === "emax"
			? `url(#${scopeOdontogramId(prefix, isDark ? "dente-emax-opalescent-dark" : "dente-emax-opalescent")})`
			: isDark
				? "rgba(235, 226, 212, 0.08)"
				: "rgba(255, 255, 255, 0.16)",
	shadow: mat === "gold" ? "rgba(146, 64, 14, 0.08)" : isDark ? "rgba(20, 15, 10, 0.14)" : "rgba(15, 23, 42, 0.04)",
});

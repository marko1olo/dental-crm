/**
 * DENTE Dental CRM — Natural VITA A1/A2 Tooth Palette SSOT (Wave W57A)
 * Warm ivory enamel, organic dentin roots, palatal depth shading,
 * Rim Bounce Light reflections, CEJ feather transition, and subtle warm strokes.
 * Zero cold Tailwind slate (#334155/#475569/#64748b/#94a3b8/#cbd5e1) or plastic blue (#dbeafe).
 */

export interface GradientStopSpec {
	readonly offset: string;
	readonly color: string;
	readonly opacity: number;
}

export const TOOTH_STROKE_WIDTH = "0.45";
export const TOOTH_GROOVE_STROKE_WIDTH = "0.45";
export const TOOTH_CEJ_STROKE_WIDTH = "0.55";
export const TOOTH_FISSURE_STROKE_WIDTH = "0.5";

export const TOOTH_NATURAL_PALETTE = {
	// Subtle warm contour (no cartoon gray outline)
	strokeLight: "rgba(138, 114, 84, 0.14)",
	strokeDark: "rgba(218, 202, 178, 0.16)",

	// Subtle organic root grooves & developmental fissures
	grooveLight: "rgba(138, 107, 68, 0.14)",
	grooveDark: "rgba(203, 185, 155, 0.18)",
	cejLight: "rgba(155, 126, 88, 0.24)",
	cejDark: "rgba(214, 194, 165, 0.24)",
	fissureLight: "rgba(138, 107, 68, 0.26)",
	fissureDark: "rgba(196, 176, 146, 0.28)",
	fissurePitLight: "rgba(116, 86, 52, 0.34)",
	fissurePitDark: "rgba(212, 192, 162, 0.34)",

	// Enamel VITA A1/A2 (incisal -> cervical seamless blend into dentin)
	enamelLight: [
		{ offset: "0%", color: "#FCFBF7", opacity: 1.0 },
		{ offset: "32%", color: "#F9F5EB", opacity: 0.99 },
		{ offset: "72%", color: "#F2E8D5", opacity: 0.98 },
		{ offset: "100%", color: "#E6D5B8", opacity: 0.98 },
	] as readonly GradientStopSpec[],

	// Dark Mode calm warm porcelain (no neon glare, L <= 0.765)
	enamelDark: [
		{ offset: "0%", color: "#C9BFAE", opacity: 1.0 },
		{ offset: "34%", color: "#BCAE9A", opacity: 0.99 },
		{ offset: "72%", color: "#A99A83", opacity: 0.98 },
		{ offset: "100%", color: "#95846C", opacity: 0.98 },
	] as readonly GradientStopSpec[],

	// Pediatric milky-white BL4/B1 enamel (warm ivory, never bleached #FFFFFF)
	enamelPediatricLight: [
		{ offset: "0%", color: "#FAF6EE", opacity: 1.0 },
		{ offset: "38%", color: "#F3EBDC", opacity: 0.99 },
		{ offset: "76%", color: "#E8DAC3", opacity: 0.98 },
		{ offset: "100%", color: "#DBC7A7", opacity: 0.98 },
	] as readonly GradientStopSpec[],

	enamelPediatricDark: [
		{ offset: "0%", color: "#CCC3B3", opacity: 1.0 },
		{ offset: "38%", color: "#BFB4A1", opacity: 0.99 },
		{ offset: "76%", color: "#ADA08B", opacity: 0.98 },
		{ offset: "100%", color: "#998A73", opacity: 0.98 },
	] as readonly GradientStopSpec[],

	// Matte warm ivory root cementum/dentin
	rootDentinLight: [
		{ offset: "0%", color: "#EFE0C4", opacity: 1.0 },
		{ offset: "32%", color: "#E6D1AE", opacity: 1.0 },
		{ offset: "68%", color: "#D9BE94", opacity: 1.0 },
		{ offset: "100%", color: "#C7A678", opacity: 1.0 },
	] as readonly GradientStopSpec[],

	rootDentinDark: [
		{ offset: "0%", color: "#CBB99B", opacity: 1.0 },
		{ offset: "34%", color: "#B7A17E", opacity: 1.0 },
		{ offset: "68%", color: "#9D8461", opacity: 1.0 },
		{ offset: "100%", color: "#826A4A", opacity: 1.0 },
	] as readonly GradientStopSpec[],

	// Recessed palatal root depth shading (25-30% deeper behind buccal roots)
	rootPalatalLight: [
		{ offset: "0%", color: "#D9C39E", opacity: 1.0 },
		{ offset: "50%", color: "#C5A97E", opacity: 1.0 },
		{ offset: "100%", color: "#A8895E", opacity: 1.0 },
	] as readonly GradientStopSpec[],

	rootPalatalDark: [
		{ offset: "0%", color: "#A38E6E", opacity: 1.0 },
		{ offset: "50%", color: "#8B7455", opacity: 1.0 },
		{ offset: "100%", color: "#6D583E", opacity: 1.0 },
	] as readonly GradientStopSpec[],

	// Cylindrical proximal volume + Rim Bounce Light (neighboring tooth reflection)
	proximalContourLight: [
		{ offset: "0%", color: "#FFF9EE", opacity: 0.16 },
		{ offset: "9%", color: "#8A6B44", opacity: 0.18 },
		{ offset: "24%", color: "#9B7E58", opacity: 0.0 },
		{ offset: "76%", color: "#9B7E58", opacity: 0.0 },
		{ offset: "91%", color: "#8A6B44", opacity: 0.21 },
		{ offset: "100%", color: "#FFF9EE", opacity: 0.15 },
	] as readonly GradientStopSpec[],

	proximalContourDark: [
		{ offset: "0%", color: "#F5EAD8", opacity: 0.10 },
		{ offset: "9%", color: "#2B2014", opacity: 0.30 },
		{ offset: "24%", color: "#2B2014", opacity: 0.0 },
		{ offset: "76%", color: "#2B2014", opacity: 0.0 },
		{ offset: "91%", color: "#2B2014", opacity: 0.34 },
		{ offset: "100%", color: "#F5EAD8", opacity: 0.10 },
	] as readonly GradientStopSpec[],

	// Matte cylindrical root contour
	rootContourLight: [
		{ offset: "0%", color: "#7D5E38", opacity: 0.20 },
		{ offset: "20%", color: "#8A6B44", opacity: 0.0 },
		{ offset: "80%", color: "#8A6B44", opacity: 0.0 },
		{ offset: "100%", color: "#7D5E38", opacity: 0.22 },
	] as readonly GradientStopSpec[],

	rootContourDark: [
		{ offset: "0%", color: "#241A10", opacity: 0.32 },
		{ offset: "20%", color: "#241A10", opacity: 0.0 },
		{ offset: "80%", color: "#241A10", opacity: 0.0 },
		{ offset: "100%", color: "#241A10", opacity: 0.36 },
	] as readonly GradientStopSpec[],

	// Incisal opalescence halo (translucent pearly edge on final 14% of crown)
	incisalHaloLight: [
		{ offset: "0%", color: "#FFFDF9", opacity: 0.52 },
		{ offset: "16%", color: "#FAF7F0", opacity: 0.16 },
		{ offset: "34%", color: "#F5EFE3", opacity: 0.0 },
		{ offset: "100%", color: "#F5EFE3", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	incisalHaloDark: [
		{ offset: "0%", color: "#EAE0CF", opacity: 0.14 },
		{ offset: "16%", color: "#DDD2BE", opacity: 0.05 },
		{ offset: "34%", color: "#CFC1AA", opacity: 0.0 },
		{ offset: "100%", color: "#CFC1AA", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	// Wet studio softbox specular highlight on convex enamel (contrasts with matte root)
	enamelSpecularLight: [
		{ offset: "0%", color: "#FFFFFF", opacity: 0.0 },
		{ offset: "24%", color: "#FFFDF8", opacity: 0.34 },
		{ offset: "44%", color: "#FFFFFF", opacity: 0.44 },
		{ offset: "64%", color: "#FFFDF8", opacity: 0.10 },
		{ offset: "100%", color: "#FFFFFF", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	enamelSpecularDark: [
		{ offset: "0%", color: "#EFE7D8", opacity: 0.0 },
		{ offset: "24%", color: "#E6DCC9", opacity: 0.10 },
		{ offset: "44%", color: "#EFE7D8", opacity: 0.13 },
		{ offset: "64%", color: "#E6DCC9", opacity: 0.03 },
		{ offset: "100%", color: "#EFE7D8", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	// CEJ feather blend (dissolves sharp crown-root seam)
	cejFeatherLight: [
		{ offset: "0%", color: "#E6D5B8", opacity: 0.0 },
		{ offset: "45%", color: "#E8D7BA", opacity: 0.58 },
		{ offset: "55%", color: "#ECDCC0", opacity: 0.58 },
		{ offset: "100%", color: "#EFE0C4", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	cejFeatherDark: [
		{ offset: "0%", color: "#B6A68E", opacity: 0.0 },
		{ offset: "45%", color: "#BCA98D", opacity: 0.52 },
		{ offset: "55%", color: "#C4B194", opacity: 0.52 },
		{ offset: "100%", color: "#CBB99B", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	// Warm umber furcation, fossa & saddle shadows
	furcationShadow: [
		{ offset: "0%", color: "#8A6B44", opacity: 0.26 },
		{ offset: "58%", color: "#9B7E58", opacity: 0.12 },
		{ offset: "100%", color: "#9B7E58", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	fossaShadow: [
		{ offset: "0%", color: "#8A6B44", opacity: 0.22 },
		{ offset: "58%", color: "#9B7E58", opacity: 0.10 },
		{ offset: "100%", color: "#9B7E58", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	saddleShadowLight: [
		{ offset: "0%", color: "#7D5E38", opacity: 0.22 },
		{ offset: "50%", color: "#8A6B44", opacity: 0.09 },
		{ offset: "100%", color: "#9B7E58", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	saddleShadowDark: [
		{ offset: "0%", color: "#24190E", opacity: 0.34 },
		{ offset: "50%", color: "#352617", opacity: 0.14 },
		{ offset: "100%", color: "#352617", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	cervicalRidgeLight: [
		{ offset: "0%", color: "#FFFDF8", opacity: 0.36 },
		{ offset: "58%", color: "#F5E4C3", opacity: 0.22 },
		{ offset: "100%", color: "#EBD5B0", opacity: 0.04 },
	] as readonly GradientStopSpec[],

	cervicalRidgeDark: [
		{ offset: "0%", color: "#DFD4C0", opacity: 0.10 },
		{ offset: "58%", color: "#B5A082", opacity: 0.06 },
		{ offset: "100%", color: "#7F684A", opacity: 0.01 },
	] as readonly GradientStopSpec[],

	ridgeHighlight: [
		{ offset: "0%", color: "#FFFDF8", opacity: 0.78 },
		{ offset: "45%", color: "#FAF4E8", opacity: 0.38 },
		{ offset: "80%", color: "#F0E4CE", opacity: 0.10 },
		{ offset: "100%", color: "#F0E4CE", opacity: 0.0 },
	] as readonly GradientStopSpec[],

	ridgeHighlightDark: [
		{ offset: "0%", color: "#EFE7D8", opacity: 0.36 },
		{ offset: "45%", color: "#DFD3BF", opacity: 0.16 },
		{ offset: "80%", color: "#CBBCA4", opacity: 0.04 },
		{ offset: "100%", color: "#CBBCA4", opacity: 0.0 },
	] as readonly GradientStopSpec[],
} as const;

export function getToothStroke(isDark: boolean): string {
	return isDark ? TOOTH_NATURAL_PALETTE.strokeDark : TOOTH_NATURAL_PALETTE.strokeLight;
}

export function getToothGrooveStroke(isDark: boolean): string {
	return isDark ? TOOTH_NATURAL_PALETTE.grooveDark : TOOTH_NATURAL_PALETTE.grooveLight;
}

export function getToothCejStroke(isDark: boolean): string {
	return isDark ? TOOTH_NATURAL_PALETTE.cejDark : TOOTH_NATURAL_PALETTE.cejLight;
}

export function getToothFissureStroke(isDark: boolean): string {
	return isDark ? TOOTH_NATURAL_PALETTE.fissureDark : TOOTH_NATURAL_PALETTE.fissureLight;
}

export function getToothFissurePitFill(isDark: boolean): string {
	return isDark ? TOOTH_NATURAL_PALETTE.fissurePitDark : TOOTH_NATURAL_PALETTE.fissurePitLight;
}

export function getEnamelFillId(isUpper: boolean, isDark: boolean): string {
	if (isUpper) {
		return isDark ? "dente-enamel-porcelain-upper-dark" : "dente-enamel-porcelain-upper";
	}
	return isDark ? "dente-enamel-porcelain-dark" : "dente-enamel-porcelain";
}

export function getPediatricEnamelFillId(isDark: boolean): string {
	return isDark ? "dente-enamel-pediatric-dark" : "dente-enamel-pediatric";
}

export function getRootDentinFillId(isDark: boolean): string {
	return isDark ? "dente-root-dentin-dark" : "dente-root-dentin";
}

export function getPalatalRootFillId(isDark: boolean): string {
	return isDark ? "dente-root-palatal-dentin-dark" : "dente-root-palatal-dentin";
}

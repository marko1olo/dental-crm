import React from "react";
import { getToothStroke } from "../../toothNaturalPalette";
import { getCrownFill, getCrownStroke, getGlazeStroke } from "../../Tooth46CrownMaps";
import { TOOTH12_RESTORATION_GEOMETRY } from "./tooth12RestorationGeometry";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import type { CrownMaterial, RestorationCondition } from "../../tooth46Types";

export interface Tooth12RestorationOverlayProps {
	showPost?: boolean | undefined;
	showCore?: boolean | undefined;
	showCrown?: boolean | undefined;
	showComposite?: boolean | undefined;
	crownMaterial?: CrownMaterial | undefined;
	crownCondition?: RestorationCondition | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Natural Orthopedic Restoration Overlay for Upper Lateral Incisor 12.
 * Monolithic zirconia crown with Chamfer shoulder + Ferrule 2mm + Slender curved post.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth12RestorationOverlay: React.FC<Tooth12RestorationOverlayProps> = ({
	showPost = true,
	showCore = true,
	showCrown = true,
	showComposite = false,
	crownMaterial = "zirconia",
	crownCondition = "adequate",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 12;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const r = TOOTH12_RESTORATION_GEOMETRY;
	const strokeColor = getToothStroke(isDark);
	const crownFill = getCrownFill(crownMaterial, prefix, isDark);
	const crownStroke = getCrownStroke(crownMaterial, isDark);
	const glazeStroke = getGlazeStroke(crownMaterial, isDark);

	return (
		<g id={sid(`tooth${tNum}-restoration-overlay`)} {...(className ? { className } : {})}>
			{/* 0. Light-Cured Composite Filling (Class IV / Proximal) */}
			{showComposite && (
				<g id={sid(`tooth${tNum}-composite-filling`)}>
					<path
						d="M 58.0,144.0 C 64.0,143.5 70.5,147.0 71.5,159.0 L 61.5,159.0 C 58.0,154.0 58.0,148.0 58.0,144.0 Z"
						fill={`url(#${sid(isDark ? "dente-composite-filling-dark" : "dente-composite-filling")})`}
						stroke="rgba(138, 114, 84, 0.45)"
						strokeWidth="0.5"
					/>
				</g>
			)}
			{/* 1. Endodontic Fiber/Cast Post in Lateral Canal */}
			{showPost && (
				<g id={sid(`tooth${tNum}-endo-post`)}>
					<path
						d={r.lateralPostPath}
						fill={`url(#${sid("dente-fiber-post")})`}
						stroke="#64748b"
						strokeWidth="0.6"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
					{r.postSerrations.map((s) => (
						<line key={s.y} x1={s.x1} y1={s.y} x2={s.x2} y2={s.y} stroke="#94a3b8" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
					))}
				</g>
			)}

			{/* 2. Ferrule Collar & Core Build-up */}
			{showCore && (
				<g id={sid(`tooth${tNum}-ferrule-and-core`)}>
					<path d={r.ferruleCollarPath} fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`} stroke={strokeColor} strokeWidth="0.45" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
					<path d={r.coreBuildUpPath} fill={`url(#${sid("dente-composite-core")})`} stroke={isDark ? "rgba(180, 128, 64, 0.58)" : "rgba(160, 108, 48, 0.58)"} strokeWidth="0.65" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
				</g>
			)}

			{/* 3. Monolithic Translucent Zirconia Crown */}
			{showCrown && (
				<g id={sid(`tooth${tNum}-zirconia-crown`)} data-crown-material={crownMaterial} data-crown-condition={crownCondition}>
					<path d={r.zirconiaCrownPath} fill={crownFill} stroke={crownStroke} strokeWidth="0.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
					<g clipPath={`url(#${sid(`tooth${tNum}-crown-clip`)})`}>
						<path d={r.zirconiaCrownPath} fill={`url(#${sid(isDark ? "dente-proximal-contour-dark" : "dente-proximal-contour")})`} vectorEffect="non-scaling-stroke" />
						<path d={r.zirconiaCrownPath} fill={`url(#${sid(isDark ? "dente-zirconia-glaze-dark" : "dente-zirconia-glaze")})`} opacity={isDark ? 0.25 : 0.55} pointerEvents="none" />
					</g>
					{/* Circular Chamfer Preparation Finish Line */}
					<path d={r.ferruleCollarPath} fill={crownCondition === "defective" ? `url(#${sid("dente-caries-lesion")})` : `url(#${sid("dente-zirconia-chamfer")})`} opacity={crownCondition === "defective" ? 0.92 : isDark ? "0.35" : "0.62"} stroke={crownCondition === "defective" ? "#78350f" : "none"} strokeWidth={crownCondition === "defective" ? "0.55" : undefined} vectorEffect="non-scaling-stroke" />
					{/* Incisal Edge Delicate Highlight Refraction */}
					<path d="M 30.5,154.8 C 38.0,157.4 45.0,158.5 52.0,158.8 C 60.0,158.8 66.0,158.8 71.0,158.8" fill="none" stroke={glazeStroke} strokeWidth="0.65" opacity={isDark ? 0.35 : 0.72} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
				</g>
			)}
		</g>
	);
};

import React from "react";
import { getToothStroke } from "../../toothNaturalPalette";
import { getCrownFill, getCrownStroke } from "../../Tooth46CrownMaps";
import { TOOTH14_RESTORATION_GEOMETRY } from "./tooth14RestorationGeometry";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import type { CrownMaterial, RestorationCondition } from "../../tooth46Types";

export interface Tooth14RestorationOverlayProps {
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
 * Natural Orthopedic Restoration Overlay for Upper First Premolar 14.
 * Monolithic zirconia crown + Ferrule + Post in straighter Palatal canal.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth14RestorationOverlay: React.FC<Tooth14RestorationOverlayProps> = ({
	showPost = true,
	showCore = true,
	showCrown = true,
	showComposite = false,
	crownMaterial = "zirconia",
	crownCondition = "adequate",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 14;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const r = TOOTH14_RESTORATION_GEOMETRY;
	const strokeColor = getToothStroke(isDark);
	const crownFill = getCrownFill(crownMaterial, prefix, isDark);
	const crownStroke = getCrownStroke(crownMaterial, isDark);

	return (
		<g id={sid(`tooth${tNum}-restoration-overlay`)} {...(className ? { className } : {})}>
			{/* 0. Light-Cured Composite Filling */}
			{showComposite && (
				<g id={sid(`tooth${tNum}-composite-filling`)}>
					<path
						d="M 38,142 C 44,137 56,137 62,142 C 59,148 41,148 38,142 Z"
						fill={`url(#${sid(isDark ? "dente-composite-filling-dark" : "dente-composite-filling")})`}
						stroke="rgba(130, 95, 55, 0.65)"
						strokeWidth="0.6"
					/>
				</g>
			)}
			{/* 1. Endodontic Fiber/Cast Post in Palatal Canal */}
			{showPost && (
				<g id={sid(`tooth${tNum}-endo-post`)}>
					<path
						d={r.palatalFiberPostPath}
						fill={`url(#${sid("dente-fiber-post")})`}
						stroke="#64748b"
						strokeWidth="0.6"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
					{r.postSerrations.map((s) => (
						<line
							key={s.y}
							x1={s.x1}
							y1={s.y}
							x2={s.x2}
							y2={s.y}
							stroke="#94a3b8"
							strokeWidth="0.5"
							vectorEffect="non-scaling-stroke"
						/>
					))}
				</g>
			)}

			{/* 2. Ferrule Collar & Chamfer Finish Line */}
			{showCore && (
				<g id={sid(`tooth${tNum}-ferrule-and-core`)}>
					<path
						d={r.ferruleCollarPath}
						fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`}
						stroke={strokeColor}
						strokeWidth="0.45"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={r.coreBuildUpPath}
						fill={`url(#${sid("dente-composite-core")})`}
						stroke={isDark ? "rgba(180, 128, 64, 0.58)" : "rgba(160, 108, 48, 0.58)"}
						strokeWidth="0.7"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
				</g>
			)}

			{/* 3. Monolithic Translucent Zirconia Crown */}
			{showCrown && (
				<g id={sid(`tooth${tNum}-zirconia-crown`)} data-crown-material={crownMaterial} data-crown-condition={crownCondition}>
					<path
						d={r.zirconiaCrownPath}
						fill={crownFill}
						stroke={crownStroke}
						strokeWidth="0.7"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
					<g clipPath={`url(#${sid(`tooth${tNum}-crown-clip`)})`}>
						<path
							d={r.zirconiaCrownPath}
							fill={`url(#${sid(isDark ? "dente-proximal-contour-dark" : "dente-proximal-contour")})`}
							vectorEffect="non-scaling-stroke"
							pointerEvents="none"
						/>
						<path
							d={r.zirconiaCrownPath}
							fill={`url(#${sid(isDark ? "dente-zirconia-glaze-dark" : "dente-zirconia-glaze")})`}
							opacity={isDark ? 0.25 : 0.55}
							pointerEvents="none"
						/>
					</g>
					{crownCondition === "defective" && (
						<path d={r.ferruleCollarPath} fill={`url(#${sid("dente-caries-lesion")})`} stroke="#78350f" strokeWidth="0.55" />
					)}
				</g>
			)}
		</g>
	);
};

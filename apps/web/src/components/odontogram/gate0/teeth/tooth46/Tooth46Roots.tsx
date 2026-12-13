import React from "react";
import { getToothStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { TOOTH46_GEOMETRY } from "./tooth46GeometryConstants";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth46RootsProps {
	showGrooves?: boolean | undefined;
	showCej?: boolean | undefined;
	isDark?: boolean | undefined;
	isEndo?: boolean | undefined;
	className?: string | undefined;
	toothNumber?: number | undefined;
}

/**
 * Anatomical Divergent Multi-Root Body for Mandibular Molar 46
 * Features full 14mm roots, Wheeler Ch. 11 bifurcation ambient occlusion,
 * and 3D double-lobed mesial root with deep sulcus longitudinalis.
 */
export const Tooth46Roots: React.FC<Tooth46RootsProps> = ({
	showGrooves = true,
	showCej = true,
	isDark = false,
	isEndo = false,
	className,
	toothNumber,
}) => {
	const tNum = useToothNumber(toothNumber) ?? 46;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const strokeColor = getToothStroke(isDark);
	const rootOpacity = "1.0";

	return (
		<g id={sid(`tooth${tNum}-roots`)} {...(className ? { className } : {})}>
			{/* Monolithic Root Mass with Cylindrical Volume */}
			<path
				d={TOOTH46_GEOMETRY.rootMonolithPath}
				fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`}
				fillOpacity={rootOpacity}
				stroke={strokeColor}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>

			{/* Smooth Anatomical Bifurcation Ambient Shadow (Clipped to roots) */}
			<path
				d={TOOTH46_GEOMETRY.bifurcationShadowPath}
				fill={`url(#${sid("dente-furcation-shadow")})`}
				clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}
				pointerEvents="none"
			/>

			{/* Cylindrical Volume Shading & Highlights (Pure shader depth, zero artificial white strokes) */}
			<g clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}>
				<path
					d={TOOTH46_GEOMETRY.rootMonolithPath}
					fill={`url(#${sid(isDark ? "dente-root-contour-dark" : "dente-root-contour")})`}
					vectorEffect="non-scaling-stroke"
				/>
			</g>

			{/* Cementoenamel Junction (CEJ) Cervical Curvature */}
			{showCej && (
				<>
					<path d={TOOTH46_GEOMETRY.cejCurve} fill="none" stroke={`url(#${sid(isDark ? "dente-cej-feather-blend-dark" : "dente-cej-feather-blend")})`} strokeWidth="8" strokeLinecap="round" opacity="0.55" pointerEvents="none" />
					<path
					d={TOOTH46_GEOMETRY.cejCurve}
					fill="none"
					stroke={strokeColor}
					strokeWidth={TOOTH_STROKE_WIDTH}
					strokeLinecap="round"
					vectorEffect="non-scaling-stroke"
				/>
				</>
			)}
		</g>
	);
};

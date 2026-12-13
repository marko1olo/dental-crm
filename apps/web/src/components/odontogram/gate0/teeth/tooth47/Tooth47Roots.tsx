import React from "react";
import { getToothStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { TOOTH47_GEOMETRY } from "./tooth47Geometry";

export interface Tooth47RootsProps {
	showGrooves?: boolean | undefined;
	showCej?: boolean | undefined;
	isDark?: boolean | undefined;
	isEndo?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Anatomical Parallel Multi-Root Body for Mandibular Second Molar 47
 * Wheeler Ch. 11 — 2 closely spaced, nearly parallel roots with tighter furcation
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth47Roots: React.FC<Tooth47RootsProps> = ({
	showGrooves = true,
	showCej = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 47;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const strokeColor = getToothStroke(isDark);

	return (
		<g id={sid(`tooth${tNum}-roots`)} {...(className ? { className } : {})}>
			<clipPath id={sid(`tooth${tNum}-root-clip`)}>
				<path d={TOOTH47_GEOMETRY.rootMonolithPath} />
			</clipPath>

			{/* Monolithic Parallel Root Mass */}
			<path
				d={TOOTH47_GEOMETRY.rootMonolithPath}
				fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`}
				fillOpacity="1.0"
				stroke={strokeColor}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>

			{/* Smooth Anatomical Bifurcation Ambient Shadow at Y=104 */}
			<path
				d={TOOTH47_GEOMETRY.bifurcationShadowPath}
				fill={`url(#${sid("dente-furcation-shadow")})`}
				clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}
				pointerEvents="none"
			/>

			{/* Cylindrical Volume Shading & Highlights (Pure shader depth, zero artificial white strokes) */}
			<g clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}>
				<path
					d={TOOTH47_GEOMETRY.rootMonolithPath}
					fill={`url(#${sid(isDark ? "dente-root-contour-dark" : "dente-root-contour")})`}
					vectorEffect="non-scaling-stroke"
				/>
			</g>

			{/* Monolithic dentin volume without harsh longitudinal split lines */}
			{showCej && (
				<>
					<path d={TOOTH47_GEOMETRY.cejCurve} fill="none" stroke={`url(#${sid(isDark ? "dente-cej-feather-blend-dark" : "dente-cej-feather-blend")})`} strokeWidth="8" strokeLinecap="round" opacity="0.55" pointerEvents="none" />
					<path
					d={TOOTH47_GEOMETRY.cejCurve}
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

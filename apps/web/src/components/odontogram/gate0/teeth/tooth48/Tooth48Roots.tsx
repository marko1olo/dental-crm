import React from "react";
import { getToothStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { TOOTH48_GEOMETRY } from "./tooth48Geometry";

export interface Tooth48RootsProps {
	showGrooves?: boolean | undefined;
	showCej?: boolean | undefined;
	isDark?: boolean | undefined;
	isEndo?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Anatomical Fused Conical Roots with Distal Apex Curvature for Mandibular Third Molar 48
 * Wheeler Ch. 11 — Fused root mass with distal hook/bend at apical third
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth48Roots: React.FC<Tooth48RootsProps> = ({
	showGrooves = true,
	showCej = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 48;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const strokeColor = getToothStroke(isDark);

	return (
		<g id={sid(`tooth${tNum}-roots`)} {...(className ? { className } : {})}>
			<clipPath id={sid(`tooth${tNum}-root-clip`)}>
				<path d={TOOTH48_GEOMETRY.rootMonolithPath} />
			</clipPath>

			{/* Fused Conical Root Mass with Distal Curvature */}
			<path
				d={TOOTH48_GEOMETRY.rootMonolithPath}
				fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`}
				fillOpacity="1.0"
				stroke={strokeColor}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>

			{/* Cylindrical Volume Shading & Highlights on Fused Root (Pure shader depth, zero artificial white strokes) */}
			<g clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}>
				<path
					d={TOOTH48_GEOMETRY.rootMonolithPath}
					fill={`url(#${sid(isDark ? "dente-root-contour-dark" : "dente-root-contour")})`}
					vectorEffect="non-scaling-stroke"
				/>
			</g>
			{showCej && (
				<>
					<path d={TOOTH48_GEOMETRY.cejCurve} fill="none" stroke={`url(#${sid(isDark ? "dente-cej-feather-blend-dark" : "dente-cej-feather-blend")})`} strokeWidth="8" strokeLinecap="round" opacity="0.55" pointerEvents="none" />
					<path
					d={TOOTH48_GEOMETRY.cejCurve}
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

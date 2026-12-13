import React from "react";
import { getToothStroke, getToothGrooveStroke, TOOTH_STROKE_WIDTH, TOOTH_CEJ_STROKE_WIDTH } from "../../toothNaturalPalette";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { TOOTH41_GEOMETRY } from "./tooth41Geometry";

export interface Tooth41RootsProps {
	showGrooves?: boolean | undefined;
	showCej?: boolean | undefined;
	isEndo?: boolean | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Slender straight single root for Tooth 41 (Mandibular Central Incisor)
 * Mandate 8b <= 120 lines.
 */
export const Tooth41Roots: React.FC<Tooth41RootsProps> = ({
	isEndo = false,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 41;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const g = TOOTH41_GEOMETRY;
	const stroke = getToothStroke(isDark);
	const sulcusStroke = getToothGrooveStroke(isDark);

	return (
		<g id={sid(`tooth${tNum}-root-complex`)} className={className}>
			<defs>
				<clipPath id={sid(`tooth${tNum}-root-clip`)}>
					<path d={g.rootMonolithPath} />
				</clipPath>
			</defs>
			<path
				d={g.rootMonolithPath}
				fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`}
				stroke={stroke}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				opacity={isEndo ? "0.90" : "1.0"}
				vectorEffect="non-scaling-stroke"
			/>
			{/* Cylindrical Volume Shading & Highlights (Pure shader depth, zero artificial white strokes) */}
			<g clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}>
				<path
					d={g.rootMonolithPath}
					fill={`url(#${sid(isDark ? "dente-root-contour-dark" : "dente-root-contour")})`}
					vectorEffect="non-scaling-stroke"
				/>
			</g>
			{/* Cervical Margin (CEJ) */}
			<path d={g.cejPath} fill="none" stroke={`url(#${sid(isDark ? "dente-cej-feather-blend-dark" : "dente-cej-feather-blend")})`} strokeWidth="8" strokeLinecap="round" opacity="0.55" pointerEvents="none" />
				<path
				d={g.cejPath}
				fill="none"
				stroke={stroke}
				strokeWidth={TOOTH_CEJ_STROKE_WIDTH}
				strokeLinecap="round"
				opacity="0.85"
			/>
		</g>
	);
};

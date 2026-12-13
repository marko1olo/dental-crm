import React from "react";
import { getToothStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { Tooth14OcclusalCusps } from "./Tooth14OcclusalCusps";
import { TOOTH14_GEOMETRY } from "./tooth14GeometryConstants";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth14EnamelCrownProps {
	stroke: string;
	crownOpacity?: string;
	showCusps?: boolean | undefined;
	showFissures?: boolean | undefined;
	showAbfraction?: boolean | undefined;
	isDark?: boolean | undefined;
}

/**
 * Natural Enamel Monolith & Occlusal Cusps for Upper First Premolar Tooth 14.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth14EnamelCrown: React.FC<Tooth14EnamelCrownProps> = ({
	stroke,
	crownOpacity = "1.0",
	showCusps = true,
	showFissures = true,
	showAbfraction = false,
	isDark = false,
}) => {
	const tNum = useToothNumber() ?? 14;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const crownPath = showAbfraction
		? TOOTH14_GEOMETRY.crownMonolithPathWithAbfraction
		: TOOTH14_GEOMETRY.crownMonolithPath;

	return (
		<g id={sid(`tooth${tNum}-natural-crown-group`)}>
			<path
				id={sid(`tooth${tNum}-crown-monolith`)}
				d={crownPath}
				fill={`url(#${sid(isDark ? "dente-enamel-porcelain-upper-dark" : "dente-enamel-porcelain-upper")})`}
				fillOpacity={crownOpacity}
				stroke={stroke ?? getToothStroke(isDark)}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
			{/* Unified 3D Cylindrical Proximal Contour Volume */}
			<g clipPath={`url(#${sid(`tooth${tNum}-crown-clip`)})`}>
				<path
					d={crownPath}
					fill={`url(#${sid(isDark ? "dente-proximal-contour-dark" : "dente-proximal-contour")})`}
					vectorEffect="non-scaling-stroke"
				/>
				<path d={crownPath} fill={`url(#${sid(isDark ? "dente-enamel-incisal-halo-upper-dark" : "dente-enamel-incisal-halo-upper")})`} pointerEvents="none" />
				<path d={crownPath} fill={`url(#${sid(isDark ? "dente-enamel-specular-dark" : "dente-enamel-specular")})`} pointerEvents="none" />
			</g>
			<Tooth14OcclusalCusps
				showCusps={showCusps}
				showFissures={showFissures}
				renderBaseCrown={false}
				isDark={isDark}
			/>
		</g>
	);
};

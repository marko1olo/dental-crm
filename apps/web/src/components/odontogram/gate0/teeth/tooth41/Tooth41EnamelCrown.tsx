import React from "react";
import { getToothStroke, getToothGrooveStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import type { CariesDepth, CariesType } from "../../tooth46PresetTypes";
import { TOOTH41_GEOMETRY } from "./tooth41Geometry";
import { TOOTH41_CARIES_GEOMETRY } from "./tooth41CariesGeometry";

export interface Tooth41EnamelCrownProps {
	stroke?: string | undefined;
	crownOpacity?: string | undefined;
	showCusps?: boolean | undefined;
	showFissures?: boolean | undefined;
	showAbfraction?: boolean | undefined;
	isDark?: boolean | undefined;
	destructive?: boolean | undefined;
	cariesType?: CariesType | undefined;
	cariesDepth?: CariesDepth | undefined;
	cariesSurface?: "mesial" | "distal" | "M" | "D" | undefined;
	className?: string | undefined;
}

export const Tooth41EnamelCrown: React.FC<Tooth41EnamelCrownProps> = ({
	stroke,
	crownOpacity = "1.0",
	isDark = false,
	destructive = false,
	cariesType,
	cariesSurface,
	className,
}) => {
	const tNum = useToothNumber() ?? 41;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const g = TOOTH41_GEOMETRY;
	const grooveStroke = getToothGrooveStroke(isDark);
	const isC5 = cariesType === "class5";
	const isC3 = cariesType === "class3";
	const isDistal = cariesSurface === "distal" || cariesSurface === "D";
	const destructCutout = isC5
		? TOOTH41_CARIES_GEOMETRY.destructiveCutoutClass5
		: isC3
		? (isDistal ? TOOTH41_CARIES_GEOMETRY.destructiveCutoutClass3Distal : TOOTH41_CARIES_GEOMETRY.destructiveCutoutClass3Mesial)
		: (isDistal ? TOOTH41_CARIES_GEOMETRY.destructiveCutoutClass4Distal : TOOTH41_CARIES_GEOMETRY.destructiveCutoutClass4Mesial);

	return (
		<g
			id={sid(`tooth${tNum}-crown`)}
			className={className}
			opacity={crownOpacity}
			mask={destructive ? `url(#${sid(`tooth${tNum}-crown-destruct-mask`)})` : undefined}
		>
			<defs>
				<clipPath id={sid(`tooth${tNum}-crown-clip`)}>
					<path d={g.crownMonolithPath} />
				</clipPath>
				{destructive && (
					<mask id={sid(`tooth${tNum}-crown-destruct-mask`)}>
						<rect x="0" y="0" width="100" height="250" fill="#ffffff" />
						<path d={destructCutout} fill="#000000" />
					</mask>
				)}
			</defs>
			<path
				d={g.crownMonolithPath}
				fill={`url(#${sid(isDark ? "dente-enamel-porcelain-dark" : "dente-enamel-porcelain")})`}
				stroke={stroke ?? getToothStroke(isDark)}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
			<g clipPath={`url(#${sid(`tooth${tNum}-crown-clip`)})`}>
				<path
					d={g.crownMonolithPath}
					fill={`url(#${sid(isDark ? "dente-proximal-contour-dark" : "dente-proximal-contour")})`}
					vectorEffect="non-scaling-stroke"
				/>
				<path d={g.crownMonolithPath} fill={`url(#${sid(isDark ? "dente-enamel-incisal-halo-dark" : "dente-enamel-incisal-halo")})`} pointerEvents="none" />
				<path d={g.crownMonolithPath} fill={`url(#${sid(isDark ? "dente-enamel-specular-dark" : "dente-enamel-specular")})`} pointerEvents="none" />
				<path
					d={g.crownMonolithPath}
					fill={`url(#${sid(isDark ? "dente-cervical-ridge-dark" : "dente-cervical-ridge")})`}
					vectorEffect="non-scaling-stroke"
				/>
				<path d={g.labialGrooveMesial} fill="none" stroke={grooveStroke} strokeWidth="0.45" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
				<path d={g.labialGrooveDistal} fill="none" stroke={grooveStroke} strokeWidth="0.45" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
				<path d={g.incisalHighlight} fill="none" stroke={isDark ? "rgba(232, 222, 206, 0.20)" : "rgba(255, 255, 255, 0.70)"} strokeWidth="0.75" strokeLinecap="round" />
			</g>
		</g>
	);
};

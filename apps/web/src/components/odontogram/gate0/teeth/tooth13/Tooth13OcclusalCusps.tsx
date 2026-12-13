import React from "react";
import { getToothStroke, getToothFissureStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { Tooth13SingleCusp } from "./Tooth13SingleCusp";
import { TOOTH13_GEOMETRY } from "./tooth13GeometryConstants";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth13OcclusalCuspsProps {
	showCusps?: boolean | undefined;
	showFissures?: boolean | undefined;
	renderBaseCrown?: boolean | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Natural Cusp & Labial Ridge for Upper Canine Tooth 13.
 * Wheeler Ch. 8: Prominent labial ridge, shorter mesial slope, cervical convexity.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth13OcclusalCusps: React.FC<Tooth13OcclusalCuspsProps> = ({
	showCusps = true,
	showFissures = true,
	renderBaseCrown = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 13;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const stroke = getToothStroke(isDark);
	const fissureStroke = getToothFissureStroke(isDark);
	const crFill = `url(#${sid(isDark ? "dente-cervical-ridge-upper-dark" : "dente-cervical-ridge-upper")})`;
	const crHighlight = isDark
		? "rgba(232, 222, 206, 0.14)"
		: "rgba(255, 255, 255, 0.35)";
	const fissures = TOOTH13_GEOMETRY.fissuresMaxillary.map((f) => f.d).join(" ");

	return (
		<g id={sid(`tooth${tNum}-crown`)} className={className}>
			{renderBaseCrown && (
				<path
					d={TOOTH13_GEOMETRY.crownMonolithPath}
					fill={`url(#${sid(isDark ? "dente-enamel-porcelain-upper-dark" : "dente-enamel-porcelain-upper")})`}
					stroke={stroke}
					strokeWidth={TOOTH_STROKE_WIDTH}
					strokeLinejoin="round"
					vectorEffect="non-scaling-stroke"
				/>
			)}
			{showCusps && (
				<g id={sid(`tooth${tNum}-cusp-ridges`)} clipPath={`url(#${sid(`tooth${tNum}-crown-clip`)})`}>
					{/* Cervical Ridge Convexity below CEJ */}
					<path
						d={TOOTH13_GEOMETRY.buccalCervicalRidge}
						fill={crFill}
						stroke="none"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={TOOTH13_GEOMETRY.cervicalRidgeHighlight}
						fill="none"
						stroke={crHighlight}
						strokeWidth="0.5"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
					{/* Canine Cusp & Cingulum */}
					{TOOTH13_GEOMETRY.cusps.map((cusp) => (
						<Tooth13SingleCusp key={cusp.id} cusp={cusp} isDark={isDark} />
					))}
				</g>
			)}
			{showFissures && fissures.trim() !== "" && (
				<g id={sid(`tooth${tNum}-fissures`)} pointerEvents="none">
					{/* Soft Anatomical Labial Depression Grooves */}
					<path
						d={fissures}
						fill="none"
						stroke={fissureStroke}
						strokeWidth="0.6"
						strokeLinecap="round"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
				</g>
			)}
		</g>
	);
};

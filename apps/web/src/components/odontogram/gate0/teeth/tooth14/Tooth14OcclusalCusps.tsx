import React from "react";
import { getToothStroke, getToothFissureStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { Tooth14SingleCusp } from "./Tooth14SingleCusp";
import { TOOTH14_GEOMETRY } from "./tooth14GeometryConstants";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth14OcclusalCuspsProps {
	showCusps?: boolean | undefined;
	showFissures?: boolean | undefined;
	renderBaseCrown?: boolean | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Natural Occlusal Cusps & Ridge for Upper First Premolar Tooth 14.
 * Wheeler Ch. 9: Prominent buccal ridge, longer mesial slope, cervical convexity.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth14OcclusalCusps: React.FC<Tooth14OcclusalCuspsProps> = ({
	showCusps = true,
	showFissures = true,
	renderBaseCrown = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 14;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const stroke = getToothStroke(isDark);
	const fissureStroke = getToothFissureStroke(isDark);
	const crFill = `url(#${sid(isDark ? "dente-cervical-ridge-upper-dark" : "dente-cervical-ridge-upper")})`;
	const crHighlight = isDark
		? "rgba(232, 222, 206, 0.16)"
		: "rgba(255, 255, 255, 0.60)";
	const fissures = TOOTH14_GEOMETRY.fissuresY5.map((f) => f.d).join(" ");

	return (
		<g id={sid(`tooth${tNum}-crown`)} className={className}>
			{renderBaseCrown && (
				<path
					d={TOOTH14_GEOMETRY.crownMonolithPath}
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
						d={TOOTH14_GEOMETRY.buccalCervicalRidge}
						fill={crFill}
						stroke="none"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={TOOTH14_GEOMETRY.cervicalRidgeHighlight}
						fill="none"
						stroke={crHighlight}
						strokeWidth="0.75"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
					{/* Cusps: Buccal and Lingual */}
					{TOOTH14_GEOMETRY.cusps.map((cusp) => (
						<Tooth14SingleCusp key={cusp.id} cusp={cusp} isDark={isDark} />
					))}
				</g>
			)}
			{showFissures && fissures.trim() !== "" && (
				<g id={sid(`tooth${tNum}-fissures`)} pointerEvents="none">
					{/* Soft Anatomical Developmental Grooves & Sulci */}
					<path
						d={fissures}
						fill="none"
						stroke={fissureStroke}
						strokeWidth="0.45"
						strokeLinecap="round"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
				</g>
			)}
		</g>
	);
};

import React from "react";
import { getToothStroke, getToothFissureStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { Tooth11SingleCusp } from "./Tooth11SingleCusp";
import { TOOTH11_GEOMETRY } from "./tooth11GeometryConstants";

export interface Tooth11OcclusalCuspsProps {
	showCusps?: boolean | undefined;
	showFissures?: boolean | undefined;
	renderBaseCrown?: boolean | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Natural Incisal Edge & Labial Face for Upper Central Incisor 11.
 * Wheeler Ch. 6: Sharp 90° mesio-incisal angle, soft developmental mamelon lines.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth11OcclusalCusps: React.FC<Tooth11OcclusalCuspsProps> = ({
	showCusps = true,
	showFissures = true,
	renderBaseCrown = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 11;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const stroke = getToothStroke(isDark);
	const fissureStroke = getToothFissureStroke(isDark);
	const crFill = `url(#${sid(isDark ? "dente-cervical-ridge-upper-dark" : "dente-cervical-ridge-upper")})`;
	const crHighlight = isDark
		? "rgba(232, 222, 206, 0.14)"
		: "rgba(255, 255, 255, 0.35)";
	const fissures = TOOTH11_GEOMETRY.fissuresY5.map((f) => f.d).join(" ");

	return (
		<g id={sid(`tooth${tNum}-crown`)} className={className}>
			{renderBaseCrown && (
				<path
					d={TOOTH11_GEOMETRY.crownMonolithPath}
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
						d={TOOTH11_GEOMETRY.buccalCervicalRidge}
						fill={crFill}
						stroke="none"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={TOOTH11_GEOMETRY.cervicalRidgeHighlight}
						fill="none"
						stroke={crHighlight}
						strokeWidth="0.5"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
					{/* Incisal Edge & Cingulum */}
					{TOOTH11_GEOMETRY.cusps.map((cusp) => (
						<Tooth11SingleCusp key={cusp.id} cusp={cusp} isDark={isDark} />
					))}
				</g>
			)}
			{showFissures && fissures.trim() !== "" && (
				<g id={sid(`tooth${tNum}-fissures`)} pointerEvents="none">
					{/* Soft Anatomical Mamelon Developmental Grooves */}
					<path
						d={fissures}
						fill="none"
						stroke={fissureStroke}
						strokeWidth="0.42"
						strokeLinecap="round"
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
				</g>
			)}
		</g>
	);
};

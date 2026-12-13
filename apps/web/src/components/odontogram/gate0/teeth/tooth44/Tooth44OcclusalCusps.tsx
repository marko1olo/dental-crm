import React from "react";
import { getToothStroke, getToothFissureStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { Tooth46SingleCusp } from "../../Tooth46SingleCusp";
import { TOOTH44_CUSPS } from "./tooth44CuspGeometry";
import { TOOTH44_GEOMETRY } from "./tooth44Geometry";

export interface Tooth44OcclusalCuspsProps {
	showCusps?: boolean | undefined;
	showFissures?: boolean | undefined;
	renderBaseCrown?: boolean | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

export const Tooth44OcclusalCusps: React.FC<Tooth44OcclusalCuspsProps> = ({
	showCusps = true,
	showFissures = true,
	renderBaseCrown = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 44;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const stroke = getToothStroke(isDark);
	const fShadow = isDark ? "rgba(42, 31, 20, 0.30)" : "rgba(138, 107, 68, 0.16)";
	const fCore = getToothFissureStroke(isDark);
	const crFill = `url(#${sid(isDark ? "dente-cervical-ridge-dark" : "dente-cervical-ridge")})`;
	const crStroke = isDark ? "rgba(232, 222, 206, 0.10)" : "rgba(255, 255, 255, 0.40)";
	const crHighlight = isDark ? "rgba(232, 222, 206, 0.16)" : "rgba(255, 255, 255, 0.60)";
	const fossae = TOOTH44_GEOMETRY.fossaeAndGrooves.map((f) => f.d).join(" ");

	return (
		<g id={sid(`tooth${tNum}-crown`)} className={className}>
			{renderBaseCrown && (
				<path
					d={TOOTH44_GEOMETRY.crownMonolithPath}
					fill={`url(#${sid(isDark ? "dente-enamel-porcelain-dark" : "dente-enamel-porcelain")})`}
					stroke={stroke}
					strokeWidth={TOOTH_STROKE_WIDTH}
					strokeLinejoin="round"
					vectorEffect="non-scaling-stroke"
				/>
			)}
			{showCusps && (
				<g id={sid(`tooth${tNum}-cusp-ridges`)} clipPath={`url(#${sid(`tooth${tNum}-crown-clip`)})`}>
					{/* Buccal Cervical Ridge */}
					<path
						d={TOOTH44_GEOMETRY.buccalCervicalRidge}
						fill={crFill}
						stroke={crStroke}
						strokeWidth="0.6"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={TOOTH44_GEOMETRY.cervicalRidgeHighlight}
						fill="none"
						stroke={crHighlight}
						strokeWidth="0.75"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
					{/* 2 Asymmetric Cusps: Dominant B & Diminutive L */}
					{TOOTH44_CUSPS.map((c) => (
						<Tooth46SingleCusp key={c.id} cusp={c} isDark={isDark} />
					))}
					{/* Transverse Ridge (Crista Transversa) connecting B and L cusps */}
					<path
						d={TOOTH44_GEOMETRY.transverseRidge}
						fill="none"
						stroke={getToothFissureStroke(isDark)}
						strokeWidth={TOOTH_STROKE_WIDTH}
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={TOOTH44_GEOMETRY.transverseRidgeHighlight}
						fill="none"
						stroke={isDark ? "rgba(232, 222, 206, 0.14)" : "rgba(255, 255, 255, 0.50)"}
						strokeWidth="0.6"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
				</g>
			)}
			{showFissures && (
				<g id={sid(`tooth${tNum}-fissures`)} clipPath={`url(#${sid(`tooth${tNum}-crown-clip`)})`}>
					{/* Mesial & Distal Fossae Cups and Developmental Grooves */}
					<path
						d={fossae}
						fill="none"
						stroke={fShadow}
						strokeWidth="0.6"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={fossae}
						fill="none"
						stroke={fCore}
						strokeWidth="0.38"
						strokeLinecap="round"
						vectorEffect="non-scaling-stroke"
					/>
				</g>
			)}
		</g>
	);
};

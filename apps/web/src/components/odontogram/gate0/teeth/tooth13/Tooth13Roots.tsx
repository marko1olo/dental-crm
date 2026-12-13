import React from "react";
import { getToothStroke, getToothGrooveStroke, getToothCejStroke, TOOTH_STROKE_WIDTH, TOOTH_CEJ_STROKE_WIDTH } from "../../toothNaturalPalette";
import { TOOTH13_GEOMETRY, TOOTH13_ROOTS_GEOMETRY } from "./tooth13GeometryConstants";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth13RootsProps {
	showGrooves?: boolean | undefined;
	showCej?: boolean | undefined;
	isDark?: boolean | undefined;
	isEndo?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Anatomical Massive Single Root for Upper Canine 13 (Wheeler Ch. 8).
 * Longest root in dentition, tapering to apex at Y=4.5 with distal curvature to the left.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth13Roots: React.FC<Tooth13RootsProps> = ({
	showGrooves = true,
	showCej = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 13;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const strokeColor = getToothStroke(isDark);
	const grooveStroke = getToothGrooveStroke(isDark);
	const cejStroke = getToothCejStroke(isDark);
	const g = TOOTH13_ROOTS_GEOMETRY;

	return (
		<g id={sid(`tooth${tNum}-roots`)} {...(className ? { className } : {})}>
			{/* LAYER 1: Massive Single Conical Root Monolith (Apex Y=4.5) */}
			<path
				id={sid(`tooth${tNum}-root-monolith`)}
				d={g.rootMonolithPath}
				fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`}
				stroke={strokeColor}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
			{/* Cylindrical Volume Shading (Pure shader depth, zero artificial white strokes) */}
			<g clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}>
				<path
					d={g.rootMonolithPath}
					fill={`url(#${sid(isDark ? "dente-root-contour-dark" : "dente-root-contour")})`}
					vectorEffect="non-scaling-stroke"
				/>
			</g>

			{/* LAYER 2: Subtle Longitudinal Developmental Grooves & Labial Root Ridge */}
			{showGrooves && (
				<g id={sid(`tooth${tNum}-root-grooves`)} pointerEvents="none">
					<path
						d={g.distalRadicularGroove}
						fill="none"
						stroke={grooveStroke}
						strokeWidth="0.5"
						strokeDasharray="1.2 0.8"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={g.mesialRadicularGroove}
						fill="none"
						stroke={grooveStroke}
						strokeWidth="0.5"
						strokeDasharray="1.2 0.8"
						vectorEffect="non-scaling-stroke"
					/>
				</g>
			)}

			{/* LAYER 3: Cementoenamel Junction (CEJ) */}
			{showCej && (
				<>
					<path d={TOOTH13_GEOMETRY.cejCurve} fill="none" stroke={`url(#${sid(isDark ? "dente-cej-feather-blend-dark" : "dente-cej-feather-blend")})`} strokeWidth="8" strokeLinecap="round" opacity="0.55" pointerEvents="none" />
					<path
					id={sid(`tooth${tNum}-cej`)}
					d={TOOTH13_GEOMETRY.cejCurve}
					fill="none"
					stroke={cejStroke}
					strokeWidth={TOOTH_CEJ_STROKE_WIDTH}
					strokeLinecap="round"
					vectorEffect="non-scaling-stroke"
				/>
				</>
			)}
		</g>
	);
};

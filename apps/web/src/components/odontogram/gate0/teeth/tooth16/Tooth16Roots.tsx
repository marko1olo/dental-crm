import React from "react";
import { getToothStroke, getToothGrooveStroke, TOOTH_STROKE_WIDTH } from "../../toothNaturalPalette";
import { TOOTH16_GEOMETRY, TOOTH16_ROOTS_GEOMETRY } from "./tooth16GeometryConstants";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth16RootsProps {
	showGrooves?: boolean | undefined;
	showCej?: boolean | undefined;
	isDark?: boolean | undefined;
	isEndo?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Anatomical 2.5D Multi-Root Trifurcation for Maxillary Molar 16 (Wheeler Ch. 11).
 * Foreground: MB + DB + Root Trunk. Background: Palatal root with directional contact shadows.
 */
export const Tooth16Roots: React.FC<Tooth16RootsProps> = ({
	showGrooves = true,
	showCej = true,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 16;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const strokeColor = getToothStroke(isDark);
	const palatalStroke = getToothStroke(isDark);
	const grooveStroke = getToothGrooveStroke(isDark);
	const g = TOOTH16_ROOTS_GEOMETRY;

	return (
		<g id={sid(`tooth${tNum}-roots`)} {...(className ? { className } : {})}>
			{/* LAYER 1 (BACKGROUND): Palatal Root in Lingual Depth */}
			<path
				id={sid(`tooth${tNum}-root-palatal`)}
				d={g.palatalRootPath}
				fill={`url(#${sid(isDark ? "dente-root-palatal-dentin-dark" : "dente-root-palatal-dentin")})`}
				stroke={palatalStroke}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
			<path
				d={g.palatalRootPath}
				fill={`url(#${sid(isDark ? "dente-palatal-contour-dark" : "dente-palatal-contour")})`}
				pointerEvents="none"
			/>

			{/* LAYER 1.5: 2.5D Contact Shadows on Palatal Root (Clipped to Palatal Silhouette) */}
			<g clipPath={`url(#${sid(`tooth${tNum}-palatal-clip`)})`}>
				<path
					id={sid(`tooth${tNum}-saddle-shadow`)}
					d={g.saddleShadowPath}
					fill={`url(#${sid(isDark ? "dente-saddle-shadow-dark" : "dente-saddle-shadow")})`}
					pointerEvents="none"
				/>
				<path
					id={sid(`tooth${tNum}-mb-cast-shadow`)}
					d={g.mbCastShadowPath}
					fill={`url(#${sid(isDark ? "dente-mb-cast-shadow-dark" : "dente-mb-cast-shadow")})`}
					pointerEvents="none"
				/>
			</g>

			{/* LAYER 2 (FOREGROUND): Buccal Roots (MB + DB) & 4mm Root Trunk Monolith */}
			<path
				id={sid(`tooth${tNum}-roots-buccal`)}
				d={g.buccalRootsMonolithPath}
				fill={`url(#${sid(isDark ? "dente-root-dentin-dark" : "dente-root-dentin")})`}
				stroke={strokeColor}
				strokeWidth={TOOTH_STROKE_WIDTH}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
			<g clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}>
				<path
					d={g.buccalRootsMonolithPath}
					fill={`url(#${sid(isDark ? "dente-root-contour-dark" : "dente-root-contour")})`}
					vectorEffect="non-scaling-stroke"
					pointerEvents="none"
				/>
			</g>

			{/* LAYER 3: Anatomical Sulci & Buccal Trunk Developmental Groove */}
			{showGrooves && (
				<>
					<path id={sid(`tooth${tNum}-mb-sulcus`)} d={g.mbSulcusLongitudinalis} fill="none" stroke={grooveStroke} strokeWidth="0.45" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
					<path id={sid(`tooth${tNum}-db-groove`)} d={g.dbDevelopmentalGroove} fill="none" stroke={grooveStroke} strokeWidth="0.40" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
					<path id={sid(`tooth${tNum}-trunk-groove`)} d={g.buccalTrunkGroove} fill="none" stroke={grooveStroke} strokeWidth="0.45" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
				</>
			)}

			{/* LAYER 4: Cementoenamel Junction (CEJ) Cervical Curvature */}
			{showCej && (
				<>
					<path d={TOOTH16_GEOMETRY.cejCurve} fill="none" stroke={`url(#${sid(isDark ? "dente-cej-feather-blend-dark" : "dente-cej-feather-blend")})`} strokeWidth="8" strokeLinecap="round" opacity="0.55" pointerEvents="none" />
					<path
					id={sid(`tooth${tNum}-cej`)}
					d={TOOTH16_GEOMETRY.cejCurve}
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

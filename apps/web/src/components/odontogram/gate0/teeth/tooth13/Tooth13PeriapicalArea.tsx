import React from "react";
import { TOOTH13_PERIAPICAL_GEOMETRY } from "./tooth13PeriapicalGeometry";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth13PeriapicalAreaProps {
	condition?: string | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Periapical Pathology Area for Upper Canine Tooth 13.
 * Renders radicular cyst or apical granuloma at high canine apex (Y=4.5).
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth13PeriapicalArea: React.FC<Tooth13PeriapicalAreaProps> = ({
	condition,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 13;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);

	if (!condition || condition === "intact" || condition === "normal") return null;

	const p = TOOTH13_PERIAPICAL_GEOMETRY;
	const isCyst = condition === "cyst" || condition === "radicular_cyst";
	const isGranuloma = condition === "granuloma" || condition === "periodontitis_chronic";

	if (!isCyst && !isGranuloma) return null;

	const rimStroke = isDark ? "rgba(251, 191, 36, 0.48)" : "rgba(185, 28, 28, 0.48)";

	return (
		<g id={sid(`tooth${tNum}-periapical-area`)} {...(className ? { className } : {})}>
			{isCyst && (
				<g id={sid(`tooth${tNum}-radicular-cyst`)}>
					<path
						d={p.radicularCyst.canine.corticalRim}
						fill="none"
						stroke={rimStroke}
						strokeWidth="0.8"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={p.radicularCyst.canine.lumen}
						fill={`url(#${sid("dente-cyst-fluid")})`}
					/>
				</g>
			)}

			{isGranuloma && (
				<g id={sid(`tooth${tNum}-apical-granuloma`)}>
					<path
						d={p.granuloma.canine.capsuleRim}
						fill="none"
						stroke={rimStroke}
						strokeWidth="0.6"
						strokeDasharray="1.2 0.8"
						vectorEffect="non-scaling-stroke"
					/>
					<path
						d={p.granuloma.canine.core}
						fill={`url(#${sid("dente-granuloma-core")})`}
					/>
				</g>
			)}
		</g>
	);
};

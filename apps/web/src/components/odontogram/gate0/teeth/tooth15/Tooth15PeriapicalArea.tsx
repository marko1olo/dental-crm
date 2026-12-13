import React from "react";
import { TOOTH15_PERIAPICAL_GEOMETRY } from "./tooth15PeriapicalGeometry";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth15PeriapicalAreaProps {
	condition?: string | undefined;
	apexId?: string | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Periapical inflammatory defect overlay on single apex of Upper Second Premolar 15.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth15PeriapicalArea: React.FC<Tooth15PeriapicalAreaProps> = ({
	condition = "none",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 15;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);

	if (condition === "none") return null;

	const g = TOOTH15_PERIAPICAL_GEOMETRY;
	const isCyst = condition === "cyst";
	const rimStroke = isDark ? "rgba(251, 191, 36, 0.48)" : "rgba(185, 28, 28, 0.48)";
	const haloStroke = isDark ? "rgba(239, 68, 68, 0.38)" : "rgba(220, 38, 38, 0.32)";

	if (isCyst) {
		return (
			<g id={sid(`tooth${tNum}-periapical-cyst`)} className={className}>
				<path d={g.radicularCyst.palatal.lumen} fill={`url(#${sid("dente-cyst-fluid")})`} />
				<path d={g.radicularCyst.palatal.corticalRim} fill="none" stroke={rimStroke} strokeWidth="0.9" />
			</g>
		);
	}

	return (
		<g id={sid(`tooth${tNum}-periapical-granuloma`)} className={className}>
			<path d={g.granuloma.palatal.capsuleRim} fill={haloStroke} />
			<path d={g.granuloma.palatal.core} fill={`url(#${sid("dente-granuloma-core")})`} stroke="rgba(239,68,68,0.6)" strokeWidth="0.6" />
		</g>
	);
};

import React from "react";
import { TOOTH16_PERIAPICAL_GEOMETRY } from "./tooth16PeriapicalGeometry";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth16PeriapicalAreaProps {
	condition?: string | undefined;
	apexId?: "all" | "P" | "MB" | "DB" | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Periapical inflammatory defect overlay across 3 maxillary molar apices (P, MB, DB).
 * Granuloma, radicular cyst, periodontitis halo.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth16PeriapicalArea: React.FC<Tooth16PeriapicalAreaProps> = ({
	condition = "none",
	apexId = "all",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 16;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);

	if (condition === "none") return null;

	const g = TOOTH16_PERIAPICAL_GEOMETRY;
	const isCyst = condition === "cyst";
	const rimStroke = isDark ? "rgba(251, 191, 36, 0.48)" : "rgba(185, 28, 28, 0.48)";
	const haloStroke = isDark ? "rgba(239, 68, 68, 0.38)" : "rgba(220, 38, 38, 0.32)";

	const showP = apexId === "all" || apexId === "P";
	const showMB = apexId === "all" || apexId === "MB";
	const showDB = apexId === "all" || apexId === "DB";

	if (isCyst) {
		return (
			<g id={sid(`tooth${tNum}-periapical-cyst`)} className={className}>
				{showP && (
					<>
						<path d={g.radicularCyst.palatal.lumen} fill={`url(#${sid("dente-cyst-fluid")})`} />
						<path d={g.radicularCyst.palatal.corticalRim} fill="none" stroke={rimStroke} strokeWidth="0.9" />
					</>
				)}
				{showMB && (
					<>
						<path d={g.radicularCyst.mb.lumen} fill={`url(#${sid("dente-cyst-fluid")})`} />
						<path d={g.radicularCyst.mb.corticalRim} fill="none" stroke={rimStroke} strokeWidth="0.9" />
					</>
				)}
			</g>
		);
	}

	return (
		<g id={sid(`tooth${tNum}-periapical-granuloma`)} className={className}>
			{showP && (
				<>
					<path d={g.granuloma.palatal.capsuleRim} fill={haloStroke} />
					<path d={g.granuloma.palatal.core} fill={`url(#${sid("dente-granuloma-core")})`} stroke="rgba(239,68,68,0.6)" strokeWidth="0.6" />
				</>
			)}
			{showMB && (
				<>
					<path d={g.granuloma.mb.capsuleRim} fill={haloStroke} />
					<path d={g.granuloma.mb.core} fill={`url(#${sid("dente-granuloma-core")})`} stroke="rgba(239,68,68,0.6)" strokeWidth="0.6" />
				</>
			)}
			{showDB && (
				<>
					<path d={g.granuloma.db.capsuleRim} fill={haloStroke} />
					<path d={g.granuloma.db.core} fill={`url(#${sid("dente-granuloma-core")})`} stroke="rgba(239,68,68,0.6)" strokeWidth="0.6" />
				</>
			)}
		</g>
	);
};

import React from "react";
import type { Tooth16CanalAnatomy } from "./tooth16PulpGeometry";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth16SingleCanalProps {
	canal: Tooth16CanalAnatomy;
	showGuttaPercha?: boolean | undefined;
	isNecrotic?: boolean | undefined;
	isPulpitis?: boolean | undefined;
	isDark?: boolean | undefined;
	isUnifiedLumen?: boolean | undefined;
}

/**
 * Single Anatomical Root Canal for Tooth 16 (Upper Molar, apices pointing UP).
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth16SingleCanal: React.FC<Tooth16SingleCanalProps> = ({
	canal,
	showGuttaPercha = false,
	isNecrotic = false,
	isPulpitis = false,
	isUnifiedLumen = false,
}) => {
	const tNum = useToothNumber() ?? 16;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const ax = canal.apex.x;
	const ay = canal.apex.y;

	if (showGuttaPercha) {
		const apicalPlugD = `M ${ax - 0.8},${ay + 1.2} C ${ax - 0.8},${ay + 0.2} ${ax + 0.8},${ay + 0.2} ${ax + 0.8},${ay + 1.2} Z`;

		return (
			<g id={sid(`tooth${tNum}-canal-${canal.id}`)} data-testid={`tooth${tNum}-canal-${canal.id}`}>
				<path
					d={canal.taperedLumen}
					fill={`url(#${sid("dente-guttapercha-cone")})`}
					stroke={`url(#${sid("dente-guttapercha-sheath")})`}
					strokeWidth="0.75"
					strokeLinejoin="round"
					vectorEffect="non-scaling-stroke"
				/>
				<path
					d={canal.centerLine}
					fill="none"
					stroke="rgba(254, 205, 211, 0.35)"
					strokeWidth="0.40"
					strokeLinecap="butt"
					vectorEffect="non-scaling-stroke"
				/>
				<path
					d={apicalPlugD}
					fill="#be123c"
					stroke="#881337"
					strokeWidth="0.3"
					vectorEffect="non-scaling-stroke"
				/>
			</g>
		);
	}

	// In unified mode, the lumen is seamlessly drawn by Tooth16PulpChamber
	if (isUnifiedLumen) {
		return (
			<g id={sid(`tooth${tNum}-canal-${canal.id}`)} data-testid={`tooth${tNum}-canal-${canal.id}`}>
				<path
					d={canal.centerLine}
					fill="none"
					stroke={isNecrotic ? "rgba(253, 230, 138, 0.55)" : "#fecdd3"}
					strokeWidth="0.50"
					strokeOpacity="0.80"
					strokeLinecap="round"
					vectorEffect="non-scaling-stroke"
				/>
			</g>
		);
	}

	const canalFill = isNecrotic
		? `url(#${sid("dente-pulp-necrotic")})`
		: isPulpitis
			? `url(#${sid("dente-pulp-hyperemia")})`
			: `url(#${sid("dente-pulp-vital")})`;

	const canalStroke = isNecrotic
		? "rgba(146, 64, 14, 0.72)"
		: isPulpitis
			? "#ef4444"
			: "rgba(159, 18, 57, 0.70)";

	return (
		<g id={sid(`tooth${tNum}-canal-${canal.id}`)} data-testid={`tooth${tNum}-canal-${canal.id}`}>
			<path
				d={canal.taperedLumen}
				fill={canalFill}
				stroke={canalStroke}
				strokeWidth="0.6"
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
			<path
				d={canal.centerLine}
				fill="none"
				stroke={isNecrotic ? "rgba(253, 230, 138, 0.55)" : "#fecdd3"}
				strokeWidth="0.50"
				strokeOpacity="0.80"
				strokeLinecap="round"
				vectorEffect="non-scaling-stroke"
			/>
		</g>
	);
};

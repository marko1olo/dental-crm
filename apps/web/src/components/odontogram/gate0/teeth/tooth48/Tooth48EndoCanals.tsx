import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { Tooth46SingleCanal } from "../../Tooth46SingleCanal";
import { ToothBrokenFileMarker } from "../../ToothBrokenFileMarker";
import type { CanalCondition } from "../../tooth46Types";
import { Tooth48PulpChamber } from "./Tooth48PulpChamber";
import { TOOTH48_PULP_GEOMETRY } from "./tooth48PulpGeometry";

export interface Tooth48EndoCanalsProps {
	showPulp?: boolean | undefined;
	showCanals?: boolean | undefined;
	showGuttaPercha?: boolean | undefined;
	canalCondition?: CanalCondition | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

export const Tooth48EndoCanals: React.FC<Tooth48EndoCanalsProps> = ({
	showPulp = true,
	showCanals = true,
	showGuttaPercha = true,
	canalCondition = "vital",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 48;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const p = TOOTH48_PULP_GEOMETRY;
	const isNecrotic = canalCondition === "necrotic";
	const isUnderfill = canalCondition === "underfill";
	const isOverfill = canalCondition === "overfill";
	const isBrokenFile = canalCondition === "broken_file";

	return (
		<g id={sid(`tooth${tNum}-endodontics`)} className={className}>
			{/* Coronal Pulp Chamber with 4 rounded horns */}
			{showPulp && (
				<Tooth48PulpChamber condition={canalCondition} isDark={isDark} />
			)}

			{/* Converging Canals into Distal Curved Apex (clipped to root silhouette) */}
			{showCanals && (
				<g id={sid(`tooth${tNum}-canals-tract`)}>
					<g clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}>
						{p.canals.map((canal) => (
							<Tooth46SingleCanal
								key={canal.id}
								canal={canal}
								showGuttaPercha={showGuttaPercha}
								isNecrotic={isNecrotic}
								isUnderfill={isUnderfill}
							/>
						))}
					</g>

					{/* Overfilled Apical Sealer Puff at Distally-Curved Apex (39.0, 146.5) */}
					{showGuttaPercha && isOverfill && (
						<g id={sid(`tooth${tNum}-overfill-puffs`)}>
							<path
								d="M 37.5,146.0 C 36.0,147.5 37.5,150.0 40.5,149.5 C 43.0,149.0 42.5,146.5 40.5,146.0 Z"
								fill={`url(#${sid("dente-sealer-puff")})`}
								stroke="#881337"
								strokeWidth="0.6"
							/>
						</g>
					)}

					{/* Broken Instrument in Distal Curvature of Apical Third */}
					{isBrokenFile && (
						<ToothBrokenFileMarker
							toothId={String(tNum)}
							path="M 43.0,133.0 C 42.0,138.0 40.8,142.0 39.8,145.5"
							fracturePoint={{ x: 43.0, y: 133.0 }}
							flutes={[
								"M 41.2,136.5 L 43.2,138.5",
								"M 40.0,140.8 L 42.0,142.8",
							]}
							isDark={isDark}
						/>
					)}
				</g>
			)}
		</g>
	);
};

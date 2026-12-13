import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { Tooth46SingleCanal } from "../../Tooth46SingleCanal";
import { ToothBrokenFileMarker } from "../../ToothBrokenFileMarker";
import type { CanalCondition } from "../../tooth46Types";
import { Tooth45PulpChamber } from "./Tooth45PulpChamber";
import { TOOTH45_PULP_GEOMETRY } from "./tooth45PulpGeometry";

export interface Tooth45EndoCanalsProps {
	showPulp?: boolean | undefined;
	showCanals?: boolean | undefined;
	showGuttaPercha?: boolean | undefined;
	canalCondition?: CanalCondition | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

export const Tooth45EndoCanals: React.FC<Tooth45EndoCanalsProps> = ({
	showPulp = true,
	showCanals = true,
	showGuttaPercha = true,
	canalCondition = "vital",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 45;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const p = TOOTH45_PULP_GEOMETRY;
	const isNecrotic = canalCondition === "necrotic";
	const isUnderfill = canalCondition === "underfill";
	const isOverfill = canalCondition === "overfill";
	const isBrokenFile = canalCondition === "broken_file";

	return (
		<g id={sid(`tooth${tNum}-endodontics`)} className={className}>
			{/* Coronal Pulp Chamber with 3 horns */}
			{showPulp && (
				<Tooth45PulpChamber condition={canalCondition} isDark={isDark} />
			)}

			{/* Single Wide Central Canal Tract (clipped to root silhouette; overfill puff outside) */}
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

					{/* Overfilled Apical Sealer Puff at Conical Root Apex (46.0, 153.0) */}
					{showGuttaPercha && isOverfill && (
						<g id={sid(`tooth${tNum}-overfill-puffs`)}>
							<path
								d="M 44.5,152.0 C 43.0,153.5 44.0,156.0 46.5,155.5 C 49.0,155.0 48.5,152.5 46.5,152.0 Z"
								fill={`url(#${sid("dente-sealer-puff")})`}
								stroke="#881337"
								strokeWidth="0.6"
							/>
						</g>
					)}

					{/* Broken Instrument in Apical Third of Root Canal */}
					{isBrokenFile && (
						<ToothBrokenFileMarker
							toothId={String(tNum)}
							path="M 47.2,139.0 L 46.1,152.0"
							fracturePoint={{ x: 47.2, y: 139.0 }}
							flutes={[
								"M 45.8,142.5 L 47.8,144.5",
								"M 45.4,147.0 L 47.4,149.0",
							]}
							isDark={isDark}
						/>
					)}
				</g>
			)}
		</g>
	);
};

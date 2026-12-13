import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { Tooth46SingleCanal } from "../../Tooth46SingleCanal";
import { ToothBrokenFileMarker } from "../../ToothBrokenFileMarker";
import type { CanalCondition } from "../../tooth46Types";
import { Tooth41PulpChamber } from "./Tooth41PulpChamber";
import { TOOTH41_PULP_GEOMETRY } from "./tooth41PulpGeometry";

export interface Tooth41EndoCanalsProps {
	showPulp?: boolean | undefined;
	showCanals?: boolean | undefined;
	showGuttaPercha?: boolean | undefined;
	canalCondition?: CanalCondition | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

export const Tooth41EndoCanals: React.FC<Tooth41EndoCanalsProps> = ({
	showPulp = true,
	showCanals = true,
	showGuttaPercha = true,
	canalCondition = "vital",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 41;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const p = TOOTH41_PULP_GEOMETRY;
	const isNecrotic = canalCondition === "necrotic";
	const isUnderfill = canalCondition === "underfill";
	const isOverfill = canalCondition === "overfill";
	const isBrokenFile = canalCondition === "broken_file";

	return (
		<g id={sid(`tooth${tNum}-endodontics`)} className={className}>
			{/* Coronal Pulp Chamber with mamelon horns */}
			{showPulp && (
				<Tooth41PulpChamber condition={canalCondition} isDark={isDark} />
			)}

			{/* Slender Straight Single Canal Tract (clipped to root silhouette; overfill puff outside) */}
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

					{/* Overfilled Apical Sealer Puff at Central Incisor Apex (47.5, 150.0) */}
					{showGuttaPercha && isOverfill && (
						<g id={sid(`tooth${tNum}-overfill-puffs`)}>
							<path
								d="M 46.2,149.2 C 44.5,150.8 45.5,153.2 47.6,152.8 C 49.6,152.3 50.0,149.8 48.2,149.2 Z"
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
							path="M 48.2,137.0 L 47.5,149.2"
							fracturePoint={{ x: 48.2, y: 137.0 }}
							flutes={[
								"M 46.8,140.5 L 48.8,142.5",
								"M 46.4,144.8 L 48.4,146.8",
							]}
							isDark={isDark}
						/>
					)}
				</g>
			)}
		</g>
	);
};

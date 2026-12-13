import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { Tooth46SingleCanal } from "../../Tooth46SingleCanal";
import { ToothBrokenFileMarker } from "../../ToothBrokenFileMarker";
import type { CanalCondition } from "../../tooth46Types";
import { Tooth42PulpChamber } from "./Tooth42PulpChamber";
import { TOOTH42_PULP_GEOMETRY } from "./tooth42PulpGeometry";

export interface Tooth42EndoCanalsProps {
	showPulp?: boolean | undefined;
	showCanals?: boolean | undefined;
	showGuttaPercha?: boolean | undefined;
	canalCondition?: CanalCondition | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

export const Tooth42EndoCanals: React.FC<Tooth42EndoCanalsProps> = ({
	showPulp = true,
	showCanals = true,
	showGuttaPercha = true,
	canalCondition = "vital",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 42;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const p = TOOTH42_PULP_GEOMETRY;
	const isNecrotic = canalCondition === "necrotic";
	const isUnderfill = canalCondition === "underfill";
	const isOverfill = canalCondition === "overfill";
	const isBrokenFile = canalCondition === "broken_file";

	return (
		<g id={sid(`tooth${tNum}-endodontics`)} className={className}>
			{/* Coronal Pulp Chamber with mamelon horns */}
			{showPulp && (
				<Tooth42PulpChamber condition={canalCondition} isDark={isDark} />
			)}

			{/* Slender Single Canal Tract (clipped to root silhouette; overfill puff outside) */}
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

					{/* Overfilled Apical Sealer Puff at Lateral Incisor Apex (46.0, 152.0) */}
					{showGuttaPercha && isOverfill && (
						<g id={sid(`tooth${tNum}-overfill-puffs`)}>
							<path
								d="M 44.8,151.2 C 43.1,152.8 44.1,155.2 46.5,154.8 C 48.6,154.3 48.6,151.8 46.8,151.2 Z"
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
							path="M 47.0,139.0 L 46.1,151.2"
							fracturePoint={{ x: 47.0, y: 139.0 }}
							flutes={[
								"M 45.6,142.5 L 47.6,144.5",
								"M 45.2,146.8 L 47.2,148.8",
							]}
							isDark={isDark}
						/>
					)}
				</g>
			)}
		</g>
	);
};

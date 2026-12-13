import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";
import { Tooth46SingleCanal } from "../../Tooth46SingleCanal";
import { ToothBrokenFileMarker } from "../../ToothBrokenFileMarker";
import type { CanalCondition } from "../../tooth46Types";
import { Tooth47PulpChamber } from "./Tooth47PulpChamber";
import { TOOTH47_PULP_GEOMETRY } from "./tooth47PulpGeometry";

export interface Tooth47EndoCanalsProps {
	showPulp?: boolean | undefined;
	showCanals?: boolean | undefined;
	showGuttaPercha?: boolean | undefined;
	canalCondition?: CanalCondition | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

export const Tooth47EndoCanals: React.FC<Tooth47EndoCanalsProps> = ({
	showPulp = true,
	showCanals = true,
	showGuttaPercha = true,
	canalCondition = "vital",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 47;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const sealerFill = `url(#${sid("dente-sealer-puff")})`;
	const p = TOOTH47_PULP_GEOMETRY;
	const isNecrotic = canalCondition === "necrotic";
	const isUnderfill = canalCondition === "underfill";
	const isOverfill = canalCondition === "overfill";
	const isBrokenFile = canalCondition === "broken_file";

	return (
		<g id={sid(`tooth${tNum}-endodontics`)} className={className}>
			{/* Coronal Pulp Chamber with 4 horns */}
			{showPulp && (
				<Tooth47PulpChamber condition={canalCondition} isDark={isDark} />
			)}

			{/* 3 Parallel Radicular Canals (MB, ML, D) clipped strictly to root silhouette */}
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

					{/* Overfilled Apical Sealer Mushroom Puffs at parallel root apices (27,150 & 61,148) */}
					{showGuttaPercha && isOverfill && (
						<g id={sid(`tooth${tNum}-overfill-puffs`)}>
							<path
								d="M 25.5,149.0 C 24.0,150.5 24.5,153.0 27.0,152.5 C 29.2,152.0 28.8,149.5 27.0,149.0 Z"
								fill={sealerFill}
								stroke="#881337"
								strokeWidth="0.6"
							/>
							<path
								d="M 59.5,147.0 C 58.0,148.5 58.5,151.0 61.0,150.5 C 63.2,150.0 62.8,147.5 61.0,147.0 Z"
								fill={sealerFill}
								stroke="#881337"
								strokeWidth="0.6"
							/>
						</g>
					)}

					{/* Broken Instrument in Apical Third of Mesial Canal */}
					{isBrokenFile && (
						<ToothBrokenFileMarker
							toothId={String(tNum)}
							path="M 27.4,136.5 L 26.8,149.0"
							fracturePoint={{ x: 27.4, y: 136.5 }}
							flutes={[
								"M 26.2,140.0 L 28.2,142.0",
								"M 25.8,144.5 L 27.8,146.5",
							]}
							isDark={isDark}
						/>
					)}
				</g>
			)}
		</g>
	);
};

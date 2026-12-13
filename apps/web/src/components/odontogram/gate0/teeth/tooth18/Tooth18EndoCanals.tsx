import React from "react";
import { Tooth18PulpChamber } from "./Tooth18PulpChamber";
import { TOOTH18_PULP_GEOMETRY } from "./tooth18PulpGeometry";
import { Tooth18SingleCanal } from "./Tooth18SingleCanal";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "../../OdontogramSharedDefsContext";

export interface Tooth18EndoCanalsProps {
	showPulp?: boolean | undefined;
	showCanals?: boolean | undefined;
	showGuttaPercha?: boolean | undefined;
	canalCondition?: string | undefined;
	isDark?: boolean | undefined;
	className?: string | undefined;
}

/**
 * Endodontic System for Upper Third Molar Tooth 18.
 * Wheeler Ch. 12: Fused/convergent canals with distal hook.
 * Seamless unified biological continuity connecting coronal chamber to radicular apices.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const Tooth18EndoCanals: React.FC<Tooth18EndoCanalsProps> = ({
	showPulp = true,
	showCanals = true,
	showGuttaPercha = false,
	canalCondition = "vital",
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber() ?? 18;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const p = TOOTH18_PULP_GEOMETRY;
	const isNecrotic = canalCondition === "necrotic";
	const isPulpitis = canalCondition === "pulpitis";
	const isUnified = Boolean(showPulp && showCanals && !showGuttaPercha);

	return (
		<g id={sid(`tooth${tNum}-endodontics`)} {...(className ? { className } : {})}>
			{/* Coronal Pulp Chamber (Seamlessly includes all 4 canal lumens when unified) */}
			{showPulp && (
				<Tooth18PulpChamber
					condition={canalCondition}
					isDark={isDark}
					unified={isUnified}
				/>
			)}

			{/* 3 Root Canals (Palatal, MB1, DB) clipped strictly to root silhouette */}
			{showCanals && (
				<g
					id={sid(`tooth${tNum}-canals-tract`)}
					clipPath={`url(#${sid(`tooth${tNum}-root-clip`)})`}
				>
					{p.canals.map((canal) => (
						<Tooth18SingleCanal
							key={canal.id}
							canal={canal}
							showGuttaPercha={showGuttaPercha}
							isNecrotic={isNecrotic}
							isPulpitis={isPulpitis}
							isDark={isDark}
							isUnifiedLumen={isUnified}
						/>
					))}
				</g>
			)}
		</g>
	);
};

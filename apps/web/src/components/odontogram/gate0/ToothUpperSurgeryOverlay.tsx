import React from "react";
import { Tooth46SurgeryOverlay, type Tooth46SurgeryOverlayProps } from "./Tooth46SurgeryOverlay";
import { scopeOdontogramId, useOdontogramIdPrefix, useToothNumber } from "./OdontogramSharedDefsContext";

export type ToothUpperSurgeryOverlayProps = Tooth46SurgeryOverlayProps;

/**
 * DENTE Dental CRM — Surgical Overlays for Upper Jaw (Maxilla) Teeth (11..18).
 * Inverted Grade-5 Titanium Implant fixture (into maxillary bone Y=85->13),
 * emergence profile through crest, and extraction cross.
 * Mandate 8b <= 120 lines. ViewBox: "0 0 100 170".
 */
export const ToothUpperSurgeryOverlay: React.FC<ToothUpperSurgeryOverlayProps> = ({
	showImplant = false,
	implantStage = "pure",
	renderScrewAccessOnly = false,
	showMissing = false,
	isDark = false,
	className,
}) => {
	const tNum = useToothNumber();
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const isCrownedImplant =
		showImplant &&
		!renderScrewAccessOnly &&
		(implantStage === "crown" || implantStage === "crown_screw" || implantStage === "temporary");
	return (
		<g
			id={sid(tNum !== undefined ? `tooth${tNum}-upper-surgical-overlays` : "tooth-upper-surgical-overlays")}
			transform="translate(0, 184) scale(1, -1)"
			className={className}
		>
			{isCrownedImplant && (
				<path
					id={sid(tNum !== undefined ? `tooth${tNum}-upper-implant-emergence` : "tooth-upper-implant-emergence")}
					d="M 35.0,71.0 C 31.5,67.5 28.0,63.5 26.5,58.5 L 73.5,58.5 C 72.0,63.5 68.5,67.5 65.0,71.0 Z"
					fill={`url(#${sid("dente-titanium-collar")})`}
					stroke="#475569"
					strokeWidth="0.55"
				/>
			)}
			<Tooth46SurgeryOverlay
				showImplant={showImplant}
				implantStage={implantStage}
				renderScrewAccessOnly={renderScrewAccessOnly}
				showMissing={showMissing}
				isDark={isDark}
			/>
		</g>
	);
};

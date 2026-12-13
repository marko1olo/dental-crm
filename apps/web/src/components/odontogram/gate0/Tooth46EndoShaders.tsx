import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix } from "./OdontogramSharedDefsContext";

/**
 * DENTE Dental CRM — Endodontic, Caries & Periapical Shaders for Tooth 46
 * Cavitas pulparis ruby gel, necrotic gangrene, gutta-percha, NiTi metal, sealer puff.
 * Mandate 8b <= 120 lines.
 */
export const Tooth46EndoShaders: React.FC = () => {
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	return (
		<>
			{/* Vital Coronal Pulp & Neurovascular Bundle (Ruby Gel) */}
			<linearGradient id={sid("dente-pulp-vital")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#fda4af" stopOpacity="0.95" />
				<stop offset="30%" stopColor="#f43f5e" stopOpacity="0.92" />
				<stop offset="70%" stopColor="#be123c" stopOpacity="0.95" />
				<stop offset="100%" stopColor="#881337" stopOpacity="0.98" />
			</linearGradient>

			{/* Acute Pulpitis Arterial Hyperemia (Vivid Scarlet with Capillary Engorgement) */}
			<linearGradient id={sid("dente-pulp-hyperemia")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#fca5a5" stopOpacity="0.98" />
				<stop offset="25%" stopColor="#ef4444" stopOpacity="0.98" />
				<stop offset="65%" stopColor="#dc2626" stopOpacity="0.99" />
				<stop offset="100%" stopColor="#991b1b" stopOpacity="1" />
			</linearGradient>

			{/* Devitalized Pulp Chamber & Canals (warm dry umber-amber, zero coal-black blotch) */}
			<linearGradient id={sid("dente-pulp-necrotic")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#D97706" stopOpacity="0.68" />
				<stop offset="38%" stopColor="#B45309" stopOpacity="0.74" />
				<stop offset="72%" stopColor="#92400E" stopOpacity="0.78" />
				<stop offset="100%" stopColor="#78350F" stopOpacity="0.82" />
			</linearGradient>

			{/* Devitalized / Sealed Coronal Pulp Cavity Post-Endo (Clean Dentin Chamber) */}
			<linearGradient id={sid("dente-pulp-chamber-obturated")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#faf8f5" stopOpacity="0.88" />
				<stop offset="45%" stopColor="#f3ede2" stopOpacity="0.82" />
				<stop offset="80%" stopColor="#e8decb" stopOpacity="0.80" />
				<stop offset="100%" stopColor="#d5c8b2" stopOpacity="0.75" />
			</linearGradient>

			{/* Tapered Gutta-Percha Cone & Outer Sheath */}
			<linearGradient id={sid("dente-guttapercha-cone")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#fda4af" stopOpacity="1" />
				<stop offset="35%" stopColor="#fb7185" stopOpacity="1" />
				<stop offset="75%" stopColor="#f43f5e" stopOpacity="1" />
				<stop offset="100%" stopColor="#be123c" stopOpacity="1" />
			</linearGradient>
			<linearGradient id={sid("dente-guttapercha-sheath")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#fb7185" stopOpacity="1" />
				<stop offset="50%" stopColor="#f43f5e" stopOpacity="1" />
				<stop offset="100%" stopColor="#be123c" stopOpacity="1" />
			</linearGradient>

			{/* Overfilled Extruded Sealer Puff Gradient */}
			<radialGradient id={sid("dente-sealer-puff")} cx="45%" cy="40%" r="60%">
				<stop offset="0%" stopColor="#fb7185" stopOpacity="1" />
				<stop offset="50%" stopColor="#f43f5e" stopOpacity="1" />
				<stop offset="80%" stopColor="#be123c" stopOpacity="0.95" />
				<stop offset="100%" stopColor="#881337" stopOpacity="0.90" />
			</radialGradient>

			{/* Fractured NiTi Rotary Instrument (Polished Surgical Alloy) */}
			<linearGradient id={sid("dente-niti-metal")} x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stopColor="#475569" stopOpacity="1" />
				<stop offset="30%" stopColor="#94a3b8" stopOpacity="1" />
				<stop offset="55%" stopColor="#f8fafc" stopOpacity="1" />
				<stop offset="80%" stopColor="#64748b" stopOpacity="1" />
				<stop offset="100%" stopColor="#334155" stopOpacity="1" />
			</linearGradient>

			{/* Periapical Inflammatory Granuloma Halo */}
			<radialGradient id={sid("dente-periapical-halo")} cx="50%" cy="50%" r="50%">
				<stop offset="0%" stopColor="#ef4444" stopOpacity="0.75" />
				<stop offset="45%" stopColor="#dc2626" stopOpacity="0.40" />
				<stop offset="80%" stopColor="#b91c1c" stopOpacity="0.10" />
				<stop offset="100%" stopColor="#b91c1c" stopOpacity="0.0" />
			</radialGradient>
		</>
	);
};

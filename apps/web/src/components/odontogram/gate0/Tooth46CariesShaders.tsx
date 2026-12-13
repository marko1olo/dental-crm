import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix } from "./OdontogramSharedDefsContext";

/**
 * DENTE Dental CRM — Authentic Caries Spectrum Shaders for Tooth 46
 * White spot, Acute moist ochre, and Chronic sclerotic ebony shaders (Mandate 8b <= 120 lines).
 */
export const Tooth46CariesShaders: React.FC = () => {
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	return (
		<>
			{/* White Spot / Caries in situ Enamel Opalescence */}
			<radialGradient id={sid("dente-caries-white-spot")} cx="50%" cy="50%" r="50%">
				<stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
				<stop offset="55%" stopColor="#fef3c7" stopOpacity="0.75" />
				<stop offset="85%" stopColor="#fef9c3" stopOpacity="0.30" />
				<stop offset="100%" stopColor="#ffffff" stopOpacity="0.0" />
			</radialGradient>

			{/* Acute Caries (Active / Moist Light Ochre Softened Dentin) */}
			<linearGradient id={sid("dente-caries-acute")} x1="0" y1="0" x2="0.3" y2="1">
				<stop offset="0%" stopColor="#f59e0b" stopOpacity="0.95" />
				<stop offset="45%" stopColor="#d97706" stopOpacity="0.95" />
				<stop offset="80%" stopColor="#b45309" stopOpacity="0.90" />
				<stop offset="100%" stopColor="#78350f" stopOpacity="0.90" />
			</linearGradient>

			{/* Enamel Demineralization / Chalky Spot / Superficialis (Stage 1) — ZERO BLACK */}
			<radialGradient id={sid("dente-caries-demin")} cx="50%" cy="45%" r="55%">
				<stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
				<stop offset="35%" stopColor="#fef3c7" stopOpacity="0.88" />
				<stop offset="65%" stopColor="#fde047" stopOpacity="0.65" />
				<stop offset="85%" stopColor="#f59e0b" stopOpacity="0.35" />
				<stop offset="100%" stopColor="#d97706" stopOpacity="0.0" />
			</radialGradient>

			{/* Softened Dentin Cavity / Media (Stage 2) — Warm Caramel-Brown Mantle Dentin */}
			<radialGradient id={sid("dente-caries-lesion")} cx="45%" cy="45%" r="55%">
				<stop offset="0%" stopColor="#9a3412" stopOpacity="0.98" />
				<stop offset="45%" stopColor="#b45309" stopOpacity="0.95" />
				<stop offset="75%" stopColor="#c2410c" stopOpacity="0.85" />
				<stop offset="100%" stopColor="#d97706" stopOpacity="0.20" />
			</radialGradient>

			{/* Deep Near-Pulp Necrotic Cavity / Profunda (Stage 3) — Ebony Black Core */}
			<radialGradient id={sid("dente-caries-necrotic")} cx="45%" cy="40%" r="55%">
				<stop offset="0%" stopColor="#0c0a09" stopOpacity="1" />
				<stop offset="50%" stopColor="#1c1917" stopOpacity="0.98" />
				<stop offset="80%" stopColor="#291307" stopOpacity="0.92" />
				<stop offset="100%" stopColor="#451a03" stopOpacity="0.60" />
			</radialGradient>

			{/* Chronic Caries (Arrested / Sclerotic Hardened Dark Brown Dentin) */}
			<linearGradient id={sid("dente-caries-chronic")} x1="0" y1="0" x2="0.3" y2="1">
				<stop offset="0%" stopColor="#451a03" stopOpacity="1" />
				<stop offset="50%" stopColor="#291307" stopOpacity="1" />
				<stop offset="85%" stopColor="#1c1917" stopOpacity="1" />
				<stop offset="100%" stopColor="#0c0a09" stopOpacity="1" />
			</linearGradient>

			{/* Caries Crater & Halo Shaders (Shared SSOT) */}
			<radialGradient id={sid("dente-caries-crater")} cx="50%" cy="50%" r="50%">
				<stop offset="0%" stopColor="#291205" stopOpacity="1" />
				<stop offset="65%" stopColor="#54260a" stopOpacity="0.95" />
				<stop offset="100%" stopColor="#854d0e" stopOpacity="0.90" />
			</radialGradient>
			<radialGradient id={sid("dente-caries-halo")} cx="50%" cy="50%" r="50%">
				<stop offset="0%" stopColor="#ca8a04" stopOpacity="0.80" />
				<stop offset="70%" stopColor="#eab308" stopOpacity="0.45" />
				<stop offset="100%" stopColor="#fef08a" stopOpacity="0.0" />
			</radialGradient>

			{/* Ceramic Inlay / Onlay Aesthetic Shaders */}
			<linearGradient id={sid("dente-inlay-ceramic")} x1="0" y1="0" x2="0.8" y2="1">
				<stop offset="0%" stopColor="#FFFDF9" stopOpacity="0.98" />
				<stop offset="40%" stopColor="#FAF4E8" stopOpacity="0.95" />
				<stop offset="70%" stopColor="#EFE4D0" stopOpacity="0.92" />
				<stop offset="100%" stopColor="#E0CEB0" stopOpacity="0.90" />
			</linearGradient>

			<linearGradient id={sid("dente-onlay-ceramic")} x1="0" y1="0" x2="0.5" y2="1">
				<stop offset="0%" stopColor="#FFFDF9" stopOpacity="1" />
				<stop offset="35%" stopColor="#F8F1E3" stopOpacity="0.98" />
				<stop offset="75%" stopColor="#EBE0CA" stopOpacity="0.95" />
				<stop offset="100%" stopColor="#D6C3A3" stopOpacity="0.92" />
			</linearGradient>
		</>
	);
};

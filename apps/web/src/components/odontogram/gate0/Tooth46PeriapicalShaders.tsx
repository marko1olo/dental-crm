import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix } from "./OdontogramSharedDefsContext";

/**
 * DENTE Dental CRM — Periapical Pathology Shaders for Tooth 46
 * Shaders for Granuloma, Radicular Cyst, and Apical Resorption.
 * Mandate 8b <= 120 lines.
 */
export const Tooth46PeriapicalShaders: React.FC = () => {
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	return (
		<>
			{/* Circumscribed Granuloma Core & Fibrous Capsule (clean translucent crimson) */}
			<radialGradient id={sid("dente-granuloma-core")} cx="50%" cy="50%" r="50%">
				<stop offset="0%" stopColor="#f87171" stopOpacity="0.48" />
				<stop offset="55%" stopColor="#ef4444" stopOpacity="0.54" />
				<stop offset="100%" stopColor="#dc2626" stopOpacity="0.24" />
			</radialGradient>
			<radialGradient id={sid("dente-granuloma-capsule")} cx="50%" cy="50%" r="50%">
				<stop offset="80%" stopColor="#dc2626" stopOpacity="0.10" />
				<stop offset="92%" stopColor="#ef4444" stopOpacity="0.65" />
				<stop offset="100%" stopColor="#b91c1c" stopOpacity="0.0" />
			</radialGradient>

			{/* Radicular Cyst Translucent Crimson Osteolysis & Clinical Cortical Rim */}
			<radialGradient id={sid("dente-cyst-fluid")} cx="45%" cy="45%" r="55%">
				<stop offset="0%" stopColor="#fb7185" stopOpacity="0.34" />
				<stop offset="45%" stopColor="#f43f5e" stopOpacity="0.52" />
				<stop offset="82%" stopColor="#e11d48" stopOpacity="0.60" />
				<stop offset="100%" stopColor="#be123c" stopOpacity="0.48" />
			</radialGradient>
			<radialGradient id={sid("dente-cyst-cortical")} cx="50%" cy="50%" r="50%">
				<stop offset="84%" stopColor="#f59e0b" stopOpacity="0.0" />
				<stop offset="92%" stopColor="#f59e0b" stopOpacity="0.45" />
				<stop offset="100%" stopColor="#b91c1c" stopOpacity="0.0" />
			</radialGradient>

			{/* Apical Root Resorption Osteolytic Zone */}
			<radialGradient id={sid("dente-resorption-halo")} cx="50%" cy="50%" r="50%">
				<stop offset="0%" stopColor="#7f1d1d" stopOpacity="0.62" />
				<stop offset="70%" stopColor="#57534e" stopOpacity="0.38" />
				<stop offset="100%" stopColor="#44403c" stopOpacity="0.0" />
			</radialGradient>
		</>
	);
};

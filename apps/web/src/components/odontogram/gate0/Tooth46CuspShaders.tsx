import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix } from "./OdontogramSharedDefsContext";

/**
 * DENTE Dental CRM — Warm Enamel Cusp & Lobe Shaders (Wave W57A).
 * Silk-finish warm translucent highlights and umber shadows for occlusal cusps & buccal lobes.
 */
export const Tooth46CuspShaders: React.FC = () => {
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	return (
		<>
			{/* Enamel Cusp Slope Light (Warm Silky Highlight - Light Mode) */}
			<linearGradient id={sid("dente-cusp-slope-light")} x1="0" y1="0" x2="1" y2="1">
				<stop offset="0%" stopColor="#FFFDF9" stopOpacity="0.28" />
				<stop offset="50%" stopColor="#FFFDF9" stopOpacity="0.10" />
				<stop offset="100%" stopColor="#FFFDF9" stopOpacity="0.0" />
			</linearGradient>

			{/* Enamel Cusp Slope Light (Warm Silky Highlight - Dark Mode) */}
			<linearGradient id={sid("dente-cusp-slope-light-dark")} x1="0" y1="0" x2="1" y2="1">
				<stop offset="0%" stopColor="#EFE7D8" stopOpacity="0.10" />
				<stop offset="50%" stopColor="#EFE7D8" stopOpacity="0.03" />
				<stop offset="100%" stopColor="#EFE7D8" stopOpacity="0.0" />
			</linearGradient>

			{/* Enamel Cusp Slope Shadow (Warm Umber Depth - Light Mode) */}
			<linearGradient id={sid("dente-cusp-slope-shadow")} x1="0" y1="0" x2="1" y2="1">
				<stop offset="0%" stopColor="#8A6B44" stopOpacity="0.0" />
				<stop offset="50%" stopColor="#8A6B44" stopOpacity="0.07" />
				<stop offset="100%" stopColor="#8A6B44" stopOpacity="0.15" />
			</linearGradient>

			{/* Enamel Cusp Slope Shadow (Warm Umber Depth - Dark Mode) */}
			<linearGradient id={sid("dente-cusp-slope-shadow-dark")} x1="0" y1="0" x2="1" y2="1">
				<stop offset="0%" stopColor="#2A1F14" stopOpacity="0.0" />
				<stop offset="50%" stopColor="#2A1F14" stopOpacity="0.10" />
				<stop offset="100%" stopColor="#2A1F14" stopOpacity="0.20" />
			</linearGradient>

			{/* Buccal Developmental Lobe Silky Light - Light Mode */}
			<linearGradient id={sid("dente-buccal-lobe-light")} x1="0" y1="0" x2="0.6" y2="1">
				<stop offset="0%" stopColor="#FFFDF9" stopOpacity="0.24" />
				<stop offset="50%" stopColor="#FFFDF9" stopOpacity="0.09" />
				<stop offset="100%" stopColor="#FFFDF9" stopOpacity="0.0" />
			</linearGradient>

			{/* Buccal Developmental Lobe Silky Light - Dark Mode */}
			<linearGradient id={sid("dente-buccal-lobe-light-dark")} x1="0" y1="0" x2="0.6" y2="1">
				<stop offset="0%" stopColor="#EFE7D8" stopOpacity="0.08" />
				<stop offset="50%" stopColor="#EFE7D8" stopOpacity="0.03" />
				<stop offset="100%" stopColor="#EFE7D8" stopOpacity="0.0" />
			</linearGradient>

			{/* Buccal Developmental Depression Shadow - Light Mode (Warm Umber) */}
			<linearGradient id={sid("dente-buccal-lobe-shadow")} x1="0" y1="0" x2="0.9" y2="1">
				<stop offset="0%" stopColor="#9B7E58" stopOpacity="0.0" />
				<stop offset="60%" stopColor="#9B7E58" stopOpacity="0.05" />
				<stop offset="100%" stopColor="#8A6B44" stopOpacity="0.12" />
			</linearGradient>

			{/* Buccal Developmental Depression Shadow - Dark Mode */}
			<linearGradient id={sid("dente-buccal-lobe-shadow-dark")} x1="0" y1="0" x2="0.9" y2="1">
				<stop offset="0%" stopColor="#2A1F14" stopOpacity="0.0" />
				<stop offset="60%" stopColor="#2A1F14" stopOpacity="0.08" />
				<stop offset="100%" stopColor="#2A1F14" stopOpacity="0.16" />
			</linearGradient>
		</>
	);
};

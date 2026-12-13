import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix } from "./OdontogramSharedDefsContext";
import { TOOTH_NATURAL_PALETTE } from "./toothNaturalPalette";

/**
 * DENTE Dental CRM — 3D Porcelain Volume, Rim Bounce Light & Warm Umber Shaders (Wave W57A).
 * Zero cold Tailwind slate in base tooth volume shading.
 */
export const ToothAnteriorShaders: React.FC = () => {
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const p = TOOTH_NATURAL_PALETTE;
	return (
		<>
			{/* Proximal Curvature Contour 3D Volume + Rim Bounce Light — Light Mode */}
			<linearGradient id={sid("dente-proximal-contour")} x1="0" y1="0" x2="1" y2="0">
				{p.proximalContourLight.map((s) => (
					<stop key={`pl-${s.offset}`} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
				))}
			</linearGradient>

			{/* Proximal Curvature Contour 3D Volume + Rim Bounce Light — Dark Mode */}
			<linearGradient id={sid("dente-proximal-contour-dark")} x1="0" y1="0" x2="1" y2="0">
				{p.proximalContourDark.map((s) => (
					<stop key={`pd-${s.offset}`} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
				))}
			</linearGradient>

			{/* Cylindrical Root Proximal Volume Contour — Light Mode (Matte Organic Dentin) */}
			<linearGradient id={sid("dente-root-contour")} x1="0" y1="0" x2="1" y2="0">
				{p.rootContourLight.map((s) => (
					<stop key={`rl-${s.offset}`} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
				))}
			</linearGradient>

			{/* Cylindrical Root Proximal Volume Contour — Dark Mode (Warm Umber Depth) */}
			<linearGradient id={sid("dente-root-contour-dark")} x1="0" y1="0" x2="1" y2="0">
				{p.rootContourDark.map((s) => (
					<stop key={`rd-${s.offset}`} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
				))}
			</linearGradient>

			{/* Palatal Root In-Depth Contour — Light Mode */}
			<linearGradient id={sid("dente-palatal-contour")} x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stopColor="#5C4121" stopOpacity="0.22" />
				<stop offset="25%" stopColor="#5C4121" stopOpacity="0.0" />
				<stop offset="75%" stopColor="#5C4121" stopOpacity="0.0" />
				<stop offset="100%" stopColor="#5C4121" stopOpacity="0.24" />
			</linearGradient>

			{/* Palatal Root In-Depth Contour — Dark Mode */}
			<linearGradient id={sid("dente-palatal-contour-dark")} x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stopColor="#1E150C" stopOpacity="0.32" />
				<stop offset="25%" stopColor="#1E150C" stopOpacity="0.0" />
				<stop offset="75%" stopColor="#1E150C" stopOpacity="0.0" />
				<stop offset="100%" stopColor="#1E150C" stopOpacity="0.36" />
			</linearGradient>

			{/* Saddle Contact Ambient Occlusion Shadow — Light Mode (Warm Umber) */}
			<linearGradient id={sid("dente-saddle-shadow")} x1="0" y1="1" x2="0" y2="0">
				{p.saddleShadowLight.map((s) => (
					<stop key={`sl-${s.offset}`} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
				))}
			</linearGradient>

			{/* Saddle Contact Ambient Occlusion Shadow — Dark Mode */}
			<linearGradient id={sid("dente-saddle-shadow-dark")} x1="0" y1="1" x2="0" y2="0">
				{p.saddleShadowDark.map((s) => (
					<stop key={`sd-${s.offset}`} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
				))}
			</linearGradient>

			<linearGradient id={sid("dente-trifurcation-shadow")} href={`#${sid("dente-saddle-shadow")}`} />
			<linearGradient id={sid("dente-trifurcation-shadow-dark")} href={`#${sid("dente-saddle-shadow-dark")}`} />

			{/* Cast Shadow on Palatal Root from MB Inner Flank — Warm Umber */}
			<linearGradient id={sid("dente-mb-cast-shadow")} x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stopColor="#6D4E2B" stopOpacity="0.28" />
				<stop offset="100%" stopColor="#6D4E2B" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-mb-cast-shadow-dark")} x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stopColor="#1E150C" stopOpacity="0.45" />
				<stop offset="100%" stopColor="#1E150C" stopOpacity="0.0" />
			</linearGradient>

			{/* Upper Maxilla Cusp Slopes — Warm Soft Silk Enamel */}
			<linearGradient id={sid("dente-cusp-slope-light-upper")} x1="0" y1="1" x2="1" y2="0">
				<stop offset="0%" stopColor="#FFFDF9" stopOpacity="0.28" />
				<stop offset="50%" stopColor="#FFFDF9" stopOpacity="0.10" />
				<stop offset="100%" stopColor="#FFFDF9" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-cusp-slope-light-dark-upper")} x1="0" y1="1" x2="1" y2="0">
				<stop offset="0%" stopColor="#EFE7D8" stopOpacity="0.10" />
				<stop offset="50%" stopColor="#EFE7D8" stopOpacity="0.03" />
				<stop offset="100%" stopColor="#EFE7D8" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-cusp-slope-shadow-upper")} x1="0" y1="1" x2="1" y2="0">
				<stop offset="0%" stopColor="#8A6B44" stopOpacity="0.0" />
				<stop offset="45%" stopColor="#8A6B44" stopOpacity="0.09" />
				<stop offset="80%" stopColor="#8A6B44" stopOpacity="0.17" />
				<stop offset="100%" stopColor="#8A6B44" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-cusp-slope-shadow-dark-upper")} x1="0" y1="1" x2="1" y2="0">
				<stop offset="0%" stopColor="#2A1F14" stopOpacity="0.0" />
				<stop offset="45%" stopColor="#2A1F14" stopOpacity="0.14" />
				<stop offset="80%" stopColor="#2A1F14" stopOpacity="0.26" />
				<stop offset="100%" stopColor="#2A1F14" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-buccal-lobe-light-upper")} x1="0.5" y1="1" x2="0" y2="0">
				<stop offset="0%" stopColor="#FFFDF9" stopOpacity="0.24" />
				<stop offset="50%" stopColor="#FFFDF9" stopOpacity="0.09" />
				<stop offset="100%" stopColor="#FFFDF9" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-buccal-lobe-light-dark-upper")} x1="0.5" y1="1" x2="0" y2="0">
				<stop offset="0%" stopColor="#EFE7D8" stopOpacity="0.08" />
				<stop offset="50%" stopColor="#EFE7D8" stopOpacity="0.03" />
				<stop offset="100%" stopColor="#EFE7D8" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-buccal-lobe-shadow-upper")} x1="0.5" y1="1" x2="0.9" y2="0">
				<stop offset="0%" stopColor="#9B7E58" stopOpacity="0.0" />
				<stop offset="50%" stopColor="#9B7E58" stopOpacity="0.08" />
				<stop offset="85%" stopColor="#8A6B44" stopOpacity="0.16" />
				<stop offset="100%" stopColor="#8A6B44" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-buccal-lobe-shadow-dark-upper")} x1="0.5" y1="1" x2="0.9" y2="0">
				<stop offset="0%" stopColor="#2A1F14" stopOpacity="0.0" />
				<stop offset="50%" stopColor="#2A1F14" stopOpacity="0.13" />
				<stop offset="85%" stopColor="#2A1F14" stopOpacity="0.23" />
				<stop offset="100%" stopColor="#2A1F14" stopOpacity="0.0" />
			</linearGradient>

			{/* Seamless Warm Radial Ambient Shadow for Furcation Crotches */}
			<radialGradient id={sid("dente-crotch-shadow-soft")} cx="50%" cy="50%" r="50%">
				<stop offset="0%" stopColor="#6D4E2B" stopOpacity="0.22" />
				<stop offset="60%" stopColor="#8A6B44" stopOpacity="0.08" />
				<stop offset="100%" stopColor="#9B7E58" stopOpacity="0.0" />
			</radialGradient>

			{/* Organic Upper Cusp Radial Falloff Shaders */}
			<radialGradient id={sid("dente-cusp-slope-distal-radial")} cx="62%" cy="86%" r="28%" fx="60%" fy="88%">
				<stop offset="0%" stopColor="#8A6B44" stopOpacity="0.12" />
				<stop offset="50%" stopColor="#9B7E58" stopOpacity="0.05" />
				<stop offset="100%" stopColor="#9B7E58" stopOpacity="0.0" />
			</radialGradient>
			<radialGradient id={sid("dente-cusp-slope-distal-radial-dark")} cx="62%" cy="86%" r="28%" fx="60%" fy="88%">
				<stop offset="0%" stopColor="#2A1F14" stopOpacity="0.18" />
				<stop offset="50%" stopColor="#2A1F14" stopOpacity="0.08" />
				<stop offset="100%" stopColor="#2A1F14" stopOpacity="0.0" />
			</radialGradient>
			<radialGradient id={sid("dente-cusp-slope-mesial-radial")} cx="38%" cy="86%" r="28%" fx="40%" fy="88%">
				<stop offset="0%" stopColor="#FFFDF9" stopOpacity="0.22" />
				<stop offset="50%" stopColor="#FFFDF9" stopOpacity="0.07" />
				<stop offset="100%" stopColor="#FFFDF9" stopOpacity="0.0" />
			</radialGradient>
			<radialGradient id={sid("dente-cusp-slope-mesial-radial-dark")} cx="38%" cy="86%" r="28%" fx="40%" fy="88%">
				<stop offset="0%" stopColor="#EFE7D8" stopOpacity="0.09" />
				<stop offset="50%" stopColor="#EFE7D8" stopOpacity="0.03" />
				<stop offset="100%" stopColor="#EFE7D8" stopOpacity="0.0" />
			</radialGradient>
		</>
	);
};

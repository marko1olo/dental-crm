import React from "react";
import { scopeOdontogramId, useOdontogramIdPrefix } from "./OdontogramSharedDefsContext";

/**
 * DENTE Dental CRM — Authentic Crown Material Shaders for Tooth 46
 * 6 Orthopedic Prosthetic Materials (Mandate 8b <= 120 lines):
 * 1. Monolithic Multilayer Zirconia (ZrO2)
 * 2. Porcelain Fused to Metal (PFM with subgingival metal collar)
 * 3. IPS e.max Lithium Disilicate (Opalescent glass-ceramic)
 * 4. Full Cast Gold 18K/24K (High-luster burnished gold)
 * 5. Full Cast Base Metal (Co-Cr / Ni-Cr clinical alloy)
 * 6. Temporary Acrylic / PMMA (Matte bis-acrylic)
 */
export const Tooth46CrownShaders: React.FC = () => {
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	return (
		<>
			{/* Clinical Crown Shader Aliases */}
			<linearGradient id={sid("dente-zirconia-crown")} href={`#${sid("dente-zirconia-ceramic")}`} />
			<linearGradient id={sid("dente-zirconia-crown-dark")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#C9BFAE" stopOpacity="0.98" />
				<stop offset="32%" stopColor="#BCAE9A" stopOpacity="0.97" />
				<stop offset="72%" stopColor="#A99A83" stopOpacity="0.96" />
				<stop offset="100%" stopColor="#95846C" stopOpacity="0.96" />
			</linearGradient>
			<linearGradient id={sid("dente-crown-pfm-dark")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#C7BEB1" stopOpacity="0.98" />
				<stop offset="32%" stopColor="#B8ADA0" stopOpacity="0.96" />
				<stop offset="70%" stopColor="#A49887" stopOpacity="0.95" />
				<stop offset="100%" stopColor="#8F826E" stopOpacity="0.93" />
			</linearGradient>
			<linearGradient id={sid("dente-crown-emax-dark")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#BAC5CC" stopOpacity="0.95" />
				<stop offset="32%" stopColor="#AAB8C1" stopOpacity="0.92" />
				<stop offset="70%" stopColor="#97A8B4" stopOpacity="0.90" />
				<stop offset="100%" stopColor="#8497A5" stopOpacity="0.88" />
			</linearGradient>
			<linearGradient id={sid("dente-emax-opalescent-dark")} x1="0" y1="0" x2="1" y2="1">
				<stop offset="0%" stopColor="#93c5fd" stopOpacity="0.12" />
				<stop offset="50%" stopColor="#c7d2fe" stopOpacity="0.07" />
				<stop offset="100%" stopColor="#e2e8f0" stopOpacity="0.03" />
			</linearGradient>
			<linearGradient id={sid("dente-crown-pmma-dark")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#CCC09E" stopOpacity="0.96" />
				<stop offset="40%" stopColor="#BEAF86" stopOpacity="0.94" />
				<stop offset="75%" stopColor="#AD9B6E" stopOpacity="0.92" />
				<stop offset="100%" stopColor="#99865A" stopOpacity="0.90" />
			</linearGradient>
			<linearGradient id={sid("dente-pfm-crown")} href={`#${sid("dente-crown-pfm")}`} />
			<linearGradient id={sid("dente-gold-crown")} href={`#${sid("dente-crown-gold")}`} />
			{/* 1. Monolithic Multilayer Zirconia (Katana ML / ZirCAD) */}
			<linearGradient id={sid("dente-zirconia-ceramic")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#f8fafc" stopOpacity="0.99" />
				<stop offset="20%" stopColor="#f1f5f9" stopOpacity="0.97" />
				<stop offset="55%" stopColor="#fef9ee" stopOpacity="0.96" />
				<stop offset="80%" stopColor="#f6ecdc" stopOpacity="0.95" />
				<stop offset="100%" stopColor="#ebd8bf" stopOpacity="0.95" />
			</linearGradient>
			<linearGradient id={sid("dente-zirconia-glaze")} x1="0" y1="0" x2="1" y2="0.5">
				<stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
				<stop offset="40%" stopColor="#f0f9ff" stopOpacity="0.60" />
				<stop offset="100%" stopColor="#ffffff" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-zirconia-glaze-dark")} x1="0" y1="0" x2="1" y2="0.5">
				<stop offset="0%" stopColor="#EFE7D8" stopOpacity="0.22" />
				<stop offset="40%" stopColor="#D6CAB6" stopOpacity="0.10" />
				<stop offset="100%" stopColor="#EFE7D8" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-crown-metal-ceramic")} href={`#${sid("dente-crown-pfm")}`} />
			<linearGradient id={sid("dente-zirconia-chamfer")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#dfd3c1" stopOpacity="0.80" />
				<stop offset="50%" stopColor="#c5b29b" stopOpacity="0.90" />
				<stop offset="100%" stopColor="#9a8167" stopOpacity="0.95" />
			</linearGradient>

			{/* 2. Porcelain Fused to Metal (PFM) */}
			<linearGradient id={sid("dente-crown-pfm")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
				<stop offset="30%" stopColor="#fbfaf8" stopOpacity="0.96" />
				<stop offset="70%" stopColor="#ede6db" stopOpacity="0.95" />
				<stop offset="100%" stopColor="#ded4c3" stopOpacity="0.92" />
			</linearGradient>
			<linearGradient id={sid("dente-pfm-metal-collar")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#475569" stopOpacity="0.85" />
				<stop offset="100%" stopColor="#1e293b" stopOpacity="0.98" />
			</linearGradient>

			{/* 3. IPS e.max Glass Ceramic (Lithium Disilicate) */}
			<linearGradient id={sid("dente-crown-emax")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#FAF8F4" stopOpacity="0.96" />
				<stop offset="28%" stopColor="#EFF5F8" stopOpacity="0.93" />
				<stop offset="68%" stopColor="#E4EEF3" stopOpacity="0.90" />
				<stop offset="100%" stopColor="#D7E5EE" stopOpacity="0.88" />
			</linearGradient>
			<linearGradient id={sid("dente-emax-opalescent")} x1="0" y1="0" x2="1" y2="1">
				<stop offset="0%" stopColor="#bae6fd" stopOpacity="0.22" />
				<stop offset="50%" stopColor="#e0e7ff" stopOpacity="0.14" />
				<stop offset="100%" stopColor="#fbcfe8" stopOpacity="0.06" />
			</linearGradient>

			{/* 4. Full Cast Gold (18K/24K Aurum) */}
			<linearGradient id={sid("dente-crown-gold")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#fde047" stopOpacity="1" />
				<stop offset="25%" stopColor="#fbbf24" stopOpacity="0.98" />
				<stop offset="60%" stopColor="#f59e0b" stopOpacity="0.97" />
				<stop offset="100%" stopColor="#b45309" stopOpacity="0.95" />
			</linearGradient>
			<linearGradient id={sid("dente-gold-specular")} x1="0" y1="0" x2="1" y2="0.6">
				<stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" />
				<stop offset="45%" stopColor="#fde047" stopOpacity="0.65" />
				<stop offset="100%" stopColor="#eab308" stopOpacity="0.0" />
			</linearGradient>

			{/* 5. Full Cast Base Metal (Co-Cr Clinical Alloy) */}
			<linearGradient id={sid("dente-crown-metal")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#f1f5f9" stopOpacity="1" />
				<stop offset="30%" stopColor="#cbd5e1" stopOpacity="0.98" />
				<stop offset="70%" stopColor="#94a3b8" stopOpacity="0.97" />
				<stop offset="100%" stopColor="#475569" stopOpacity="0.95" />
			</linearGradient>
			<linearGradient id={sid("dente-metal-sheen")} x1="0" y1="0" x2="1" y2="0.5">
				<stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
				<stop offset="35%" stopColor="#e2e8f0" stopOpacity="0.50" />
				<stop offset="100%" stopColor="#94a3b8" stopOpacity="0.0" />
			</linearGradient>

			{/* 6. Temporary Acrylic / PMMA */}
			<linearGradient id={sid("dente-crown-pmma")} x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stopColor="#fef3c7" stopOpacity="0.98" />
				<stop offset="40%" stopColor="#fde68a" stopOpacity="0.95" />
				<stop offset="75%" stopColor="#f5e1ad" stopOpacity="0.94" />
				<stop offset="100%" stopColor="#ecd599" stopOpacity="0.90" />
			</linearGradient>
		</>
	);
};

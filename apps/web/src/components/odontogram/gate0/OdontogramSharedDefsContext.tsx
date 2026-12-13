/**
 * OdontogramSharedDefsContext.tsx — Контекст глобальных SVG-шейдеров Wheeler 2.0 (Wave W57A).
 * Единый SSOT всех тёплых градиентов VITA A1/A2, молочных BL4/B1, матового цемента корней,
 * Rim Bounce Light и мягкого перехода CEJ — 0 локальных дублей, 0 голубого пластика.
 */

import React, { createContext, useContext } from "react";
import { TOOTH_NATURAL_PALETTE, type GradientStopSpec } from "./toothNaturalPalette";
import { ToothAnteriorShaders } from "./ToothAnteriorShaders";
import { Tooth46CariesShaders } from "./Tooth46CariesShaders";
import { Tooth46CrownShaders } from "./Tooth46CrownShaders";
import { Tooth46CuspShaders } from "./Tooth46CuspShaders";
import { Tooth46EndoShaders } from "./Tooth46EndoShaders";
import { Tooth46PathologyShaders } from "./Tooth46PathologyShaders";
import { Tooth46PeriapicalShaders } from "./Tooth46PeriapicalShaders";
import { Tooth46RestorationShaders } from "./Tooth46RestorationShaders";

export const OdontogramSharedDefsContext = createContext<boolean>(false);

export function useOdontogramSharedDefs(): boolean {
	return useContext(OdontogramSharedDefsContext);
}

export const ToothNumberContext = createContext<number | undefined>(undefined);

export function useToothNumber(explicit?: number): number | undefined {
	const ctx = useContext(ToothNumberContext);
	return explicit ?? ctx;
}

export const OdontogramIdPrefixContext = createContext<string>("");

export function useOdontogramIdPrefix(explicit?: string): string {
	const ctx = useContext(OdontogramIdPrefixContext);
	return explicit ?? ctx;
}

export function scopeOdontogramId(prefix: string, id: string): string {
	return prefix ? `${prefix}-${id}` : id;
}

function renderStops(stops: readonly GradientStopSpec[]): React.ReactNode {
	return stops.map((s) => (
		<stop key={`${s.offset}-${s.color}`} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
	));
}

export const OdontogramBaseToothShaders: React.FC = () => {
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	const p = TOOTH_NATURAL_PALETTE;
	return (
		<>
			{/* Warm umber furcation & fossa shadows */}
			<radialGradient id={sid("dente-furcation-shadow")} cx="50%" cy="32%" r="55%">
				{renderStops(p.furcationShadow)}
			</radialGradient>

			<linearGradient id={sid("dente-fossa-shadow")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.fossaShadow)}
			</linearGradient>

			{/* Natural VITA A1/A2 Enamel — Lower Arch (incisal top -> cervical bottom) */}
			<linearGradient id={sid("dente-enamel-porcelain")} x1="0.15" y1="0" x2="0.85" y2="1">
				{renderStops(p.enamelLight)}
			</linearGradient>
			<linearGradient id={sid("dente-enamel-porcelain-dark")} x1="0.15" y1="0" x2="0.85" y2="1">
				{renderStops(p.enamelDark)}
			</linearGradient>

			{/* Natural VITA A1/A2 Enamel — Upper Arch (incisal bottom -> cervical top) */}
			<linearGradient id={sid("dente-enamel-porcelain-upper")} x1="0.15" y1="1" x2="0.85" y2="0">
				{renderStops(p.enamelLight)}
			</linearGradient>
			<linearGradient id={sid("dente-enamel-porcelain-upper-dark")} x1="0.15" y1="1" x2="0.85" y2="0">
				{renderStops(p.enamelDark)}
			</linearGradient>

			{/* Pediatric Milky-White BL4/B1 Enamel */}
			<linearGradient id={sid("dente-enamel-pediatric")} x1="0.2" y1="0" x2="0.8" y2="1">
				{renderStops(p.enamelPediatricLight)}
			</linearGradient>
			<linearGradient id={sid("dente-enamel-pediatric-dark")} x1="0.2" y1="0" x2="0.8" y2="1">
				{renderStops(p.enamelPediatricDark)}
			</linearGradient>

			{/* Matte Warm Ivory Root Cementum / Dentin */}
			<linearGradient id={sid("dente-root-dentin")} x1="0" y1="0" x2="1" y2="0.28">
				{renderStops(p.rootDentinLight)}
			</linearGradient>
			<linearGradient id={sid("dente-root-dentin-dark")} x1="0" y1="0" x2="1" y2="0.28">
				{renderStops(p.rootDentinDark)}
			</linearGradient>

			{/* Recessed Palatal Root Depth Shading */}
			<linearGradient id={sid("dente-root-palatal-dentin")} x1="0" y1="0" x2="1" y2="0.28">
				{renderStops(p.rootPalatalLight)}
			</linearGradient>
			<linearGradient id={sid("dente-root-palatal-dentin-dark")} x1="0" y1="0" x2="1" y2="0.28">
				{renderStops(p.rootPalatalDark)}
			</linearGradient>

			{/* CEJ Feather Blend (dissolves sharp crown-root seam) */}
			<linearGradient id={sid("dente-cej-feather-blend")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.cejFeatherLight)}
			</linearGradient>
			<linearGradient id={sid("dente-cej-feather-blend-dark")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.cejFeatherDark)}
			</linearGradient>

			{/* Incisal Opalescence Halo (translucent pearly edge on final 14%) */}
			<linearGradient id={sid("dente-enamel-incisal-halo")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.incisalHaloLight)}
			</linearGradient>
			<linearGradient id={sid("dente-enamel-incisal-halo-dark")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.incisalHaloDark)}
			</linearGradient>
			<linearGradient id={sid("dente-enamel-incisal-halo-upper")} x1="0" y1="1" x2="0" y2="0">
				{renderStops(p.incisalHaloLight)}
			</linearGradient>
			<linearGradient id={sid("dente-enamel-incisal-halo-upper-dark")} x1="0" y1="1" x2="0" y2="0">
				{renderStops(p.incisalHaloDark)}
			</linearGradient>

			{/* Wet Softbox Specular Highlight on Convex Enamel (contrasts matte root) */}
			<linearGradient id={sid("dente-enamel-specular")} x1="0.1" y1="0" x2="0.85" y2="0.35">
				{renderStops(p.enamelSpecularLight)}
			</linearGradient>
			<linearGradient id={sid("dente-enamel-specular-dark")} x1="0.1" y1="0" x2="0.85" y2="0.35">
				{renderStops(p.enamelSpecularDark)}
			</linearGradient>

			{/* Root Sulcus Longitudinal Shadow */}
			<linearGradient id={sid("dente-root-sulcus-shadow")} x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stopColor="#8A6B44" stopOpacity="0.0" />
				<stop offset="50%" stopColor="#735230" stopOpacity="0.20" />
				<stop offset="100%" stopColor="#8A6B44" stopOpacity="0.0" />
			</linearGradient>
			<linearGradient id={sid("dente-root-sulcus-shadow-dark")} x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stopColor="#2A1F14" stopOpacity="0.0" />
				<stop offset="50%" stopColor="#1B130B" stopOpacity="0.34" />
				<stop offset="100%" stopColor="#2A1F14" stopOpacity="0.0" />
			</linearGradient>

			{/* Cervical Ridge Warm Subsurface Glow (anchored strictly at cervical neck) */}
			<linearGradient id={sid("dente-cervical-ridge")} x1="0" y1="1" x2="0" y2="0">
				{renderStops(p.cervicalRidgeLight)}
			</linearGradient>
			<linearGradient id={sid("dente-cervical-ridge-dark")} x1="0" y1="1" x2="0" y2="0">
				{renderStops(p.cervicalRidgeDark)}
			</linearGradient>
			<linearGradient id={sid("dente-cervical-ridge-upper")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.cervicalRidgeLight)}
			</linearGradient>
			<linearGradient id={sid("dente-cervical-ridge-upper-dark")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.cervicalRidgeDark)}
			</linearGradient>

			<linearGradient id={sid("dente-ridge-highlight")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.ridgeHighlight)}
			</linearGradient>
			<linearGradient id={sid("dente-ridge-highlight-dark")} x1="0" y1="0" x2="0" y2="1">
				{renderStops(p.ridgeHighlightDark)}
			</linearGradient>
		</>
	);
};

export interface OdontogramGlobalSharedDefsProps {
	readonly idPrefix?: string | undefined;
}

export const OdontogramGlobalSharedDefs: React.FC<OdontogramGlobalSharedDefsProps> = React.memo(({ idPrefix }) => {
	const effectivePrefix = useOdontogramIdPrefix(idPrefix);
	const sid = (id: string) => scopeOdontogramId(effectivePrefix, id);
	return (
		<OdontogramIdPrefixContext.Provider value={effectivePrefix}>
			<svg
				aria-hidden="true"
				focusable="false"
				width="0"
				height="0"
				data-testid="wheeler-global-shader-defs"
				style={{ position: "absolute", width: 0, height: 0, overflow: "hidden", pointerEvents: "none" }}
			>
				<defs id={sid("dente-global-odontogram-defs")}>
					<OdontogramBaseToothShaders />
					<ToothAnteriorShaders />
					<Tooth46CuspShaders />
					<Tooth46CariesShaders />
					<Tooth46EndoShaders />
					<Tooth46CrownShaders />
					<Tooth46RestorationShaders />
					<Tooth46PathologyShaders />
					<Tooth46PeriapicalShaders />
				</defs>
			</svg>
		</OdontogramIdPrefixContext.Provider>
	);
});

OdontogramGlobalSharedDefs.displayName = "OdontogramGlobalSharedDefs";

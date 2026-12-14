/**
 * DENTE Dental CRM — Clinical SVG Pathology & Restoration Overlay for 32-Sprite Hybrid 3D Odontogram (W57C)
 *
 * Driven 100% by real CRM ToothData (ToothChart.tsx) + Tooth46LayerFlags — ZERO stub types.
 * Coordinate-locked to the 32 licensed WebP sprites (H=576 in viewBox y=[-60..616], total height 676):
 * - Layer 0 (Back): Periapical lesions (small/medium/large granuloma, cyst cortical rim, resorption) at measured root apices
 * - Layer 1 (Bridge): Arch-aligned horizontal connectors + level bracket bar (ZERO downward sag on molar 26/16/36/46)
 * - Layer 2 (Silhouette-masked): 6 Crown materials (Zirconia, E-Max, PFM+CEJ collar, Gold, Co-Cr, PMMA), Veneer, Inlay/Onlay,
 *   Composite/Amalgam/GIC/Defective Fillings across M/O/D/V/L/C, Caries & Secondary Caries (mix-blend-mode: multiply),
 *   Pulpitis, Root Canals (gutta-percha full/two_thirds/half/overfill, resorcinol, Ca(OH)2, broken file), Post & Core, Calculus, Fracture
 * - Layer 3 (Implant): Tapered titanium screw fixture with micro-threads, collar, abutment/healing cap, screw access plug, Planned Implant
 * - Layer 4 (Perio & Seamless Gingiva): ±400px overdrawn CEJ curve clipped strictly to cell lane (0px inter-tooth seams) +
 *   9% soft coral mist toward roots (roots & canals 100% visible), recession shift (mm), pockets (6/9 mm), BOP dots, furcation I-III, mobility (( ))
 */

import React from "react";
import { extractConcurrentLayersFromTooth } from "@dental/shared";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import type { ToothData } from "../../chart/types/toothRendererTypes";
import type { Tooth46LayerFlags } from "../tooth46Types";
import {
	buildCanalPath,
	buildCejCurvePath,
	buildCrownClipPath,
	buildEdentulousRidgePath,
	buildGingivaMistPath,
	getCrownDirection,
	getCrownHeightPx,
	getFurcationPoint,
	getPrimaryApex,
	getPulpChamberCenter,
	getPxPerMm,
	getSurfaceZones,
	RASTER_3D_LOWER_BRIDGE_BRACKET_Y,
	RASTER_3D_LOWER_BRIDGE_CONNECTOR_Y,
	RASTER_3D_UPPER_BRIDGE_BRACKET_Y,
	RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y,
	sampleCejY,
	type Tooth3dSpriteSpec,
	type Tooth3dSurfaceLetter,
	type Tooth3dSurfaceZone,
} from "./tooth3dAnchorManifest";

export interface MaterialVisual {
	readonly fill: string;
	readonly opacity: number;
	readonly gloss: boolean;
	readonly ring: string;
	readonly isMetal: boolean;
	readonly gradientKey?: "gold" | "metal" | "ponticZirc" | undefined;
}

type MaterialKey =
	| "composite"
	| "amalgam"
	| "gic"
	| "ceramic"
	| "emax"
	| "zirconia"
	| "gold"
	| "metal"
	| "temporary"
	| "planned";

const MATERIALS: Readonly<Record<MaterialKey, MaterialVisual>> = {
	composite: { fill: "#93c5fd", opacity: 0.54, gloss: true, ring: "#3b82f6", isMetal: false },
	amalgam: { fill: "#5b6270", opacity: 0.86, gloss: true, ring: "#334155", isMetal: true },
	gic: { fill: "#4fd1c5", opacity: 0.62, gloss: false, ring: "#0f766e", isMetal: false },
	ceramic: { fill: "#c7d7fe", opacity: 0.42, gloss: true, ring: "#4f46e5", isMetal: false, gradientKey: "ponticZirc" },
	emax: { fill: "#bae6fd", opacity: 0.38, gloss: true, ring: "#0284c7", isMetal: false, gradientKey: "ponticZirc" },
	zirconia: { fill: "#dbeafe", opacity: 0.36, gloss: true, ring: "#4f46e5", isMetal: false, gradientKey: "ponticZirc" },
	gold: { fill: "#d4a12a", opacity: 0.8, gloss: true, ring: "#92400e", isMetal: true, gradientKey: "gold" },
	metal: { fill: "#94a3b8", opacity: 0.84, gloss: true, ring: "#334155", isMetal: true, gradientKey: "metal" },
	temporary: { fill: "#f6cf76", opacity: 0.64, gloss: false, ring: "#d97706", isMetal: false },
	planned: { fill: "#93c5fd", opacity: 0.28, gloss: false, ring: "#2563eb", isMetal: false },
};

const SURFACE_ALIASES: Readonly<Record<string, Tooth3dSurfaceLetter>> = {
	M: "M", D: "D", O: "O", I: "O", V: "V", B: "V", F: "V", L: "L", P: "L", C: "C", G: "C",
	MESIAL: "M", DISTAL: "D", OCCLUSAL: "O", INCISAL: "O", VESTIBULAR: "V", BUCCAL: "V", LABIAL: "V", LINGUAL: "L", PALATAL: "L", CERVICAL: "C",
	М: "M", Д: "D", О: "O", Ж: "O", Р: "O", В: "V", Щ: "V", Г: "V", Я: "L", Н: "L", Л: "L", П: "C", Ш: "C",
};

function parseSurfaceLetters(raw?: readonly string[] | string | undefined): Tooth3dSurfaceLetter[] {
	if (!raw) return [];
	const items = typeof raw === "string" ? [raw] : raw;
	const seen = new Set<Tooth3dSurfaceLetter>();
	for (const entry of items) {
		const up = entry.trim().toUpperCase();
		const direct = SURFACE_ALIASES[up];
		if (direct) {
			seen.add(direct);
			continue;
		}
		for (const ch of up) {
			const mapped = SURFACE_ALIASES[ch];
			if (mapped) seen.add(mapped);
		}
	}
	return Array.from(seen);
}

function resolveMaterialVisual(rawMaterial: string | undefined, fallbackKey: MaterialKey): MaterialVisual {
	const m = typeof rawMaterial === "string" ? rawMaterial.toLowerCase() : "";
	if (m) {
		if (m.includes("amalgam")) return MATERIALS.amalgam;
		if (m.includes("gic") || m.includes("glass") || m.includes("ionomer") || m.includes("сиц")) return MATERIALS.gic;
		if (m.includes("zircon") || m.includes("цирк")) return MATERIALS.zirconia;
		if (m.includes("gold") || m.includes("зол")) return MATERIALS.gold;
		if (m.includes("metal_ceramic") || m.includes("pfm") || m.includes("мк")) return MATERIALS.ceramic;
		if (m.includes("metal") || m.includes("cocr") || m.includes("steel") || m.includes("мет")) return MATERIALS.metal;
		if (m.includes("emax") || m.includes("e-max")) return MATERIALS.emax;
		if (m.includes("ceram") || m.includes("porcelain") || m.includes("кер")) return MATERIALS.ceramic;
		if (m.includes("temp") || m.includes("pmma") || m.includes("врем")) return MATERIALS.temporary;
		if (m.includes("compos") || m.includes("комп")) return MATERIALS.composite;
	}
	return MATERIALS[fallbackKey];
}

function parseGradeFromState(stateLower: string, prefix: string): number {
	if (!stateLower.startsWith(prefix)) return 0;
	const suffix = stateLower.slice(prefix.length + 1);
	if (suffix === "1" || suffix === "i") return 1;
	if (suffix === "2" || suffix === "ii") return 2;
	if (suffix === "3" || suffix === "iii" || suffix === "iv") return 3;
	return 0;
}

function readOptionalNumber(rec: Record<string, unknown>, key: string): number | undefined {
	const v = rec[key];
	return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function readOptionalStrings(rec: Record<string, unknown>, key: string): readonly string[] | undefined {
	const v = rec[key];
	if (!Array.isArray(v)) return undefined;
	return v.filter((x): x is string => typeof x === "string");
}

export interface Raster3dClinicalModel {
	readonly ghost: "none" | "missing" | "planned";
	readonly hideRoots: boolean;
	readonly hideNaturalSprite: boolean;
	readonly brokenCrown: boolean;
	readonly impacted: boolean;
	readonly caries: readonly Tooth3dSurfaceLetter[];
	readonly secondaryCaries: boolean;
	readonly filling: {
		readonly surfaces: readonly Tooth3dSurfaceLetter[];
		readonly material: MaterialVisual;
		readonly defective: boolean;
	} | null;
	readonly crown: {
		readonly material: MaterialVisual;
		readonly planned: boolean;
		readonly showPfmMargin: boolean;
		readonly defective: boolean;
	} | null;
	readonly veneer: boolean;
	readonly implant: "none" | "placed" | "planned";
	readonly implantStage: "pure" | "healing_abutment" | "crown" | "crown_screw" | "temporary";
	readonly obturation: "none" | "full" | "two_thirds" | "half" | "overfill";
	readonly canalMaterial: "gutta_percha" | "resorcinol_formalin" | "calcium_hydroxide";
	readonly brokenFile: boolean;
	readonly post: boolean;
	readonly postType: "fiber" | "cast";
	readonly pulpitis: boolean;
	readonly periapicalR: number;
	readonly periapicalIsCyst: boolean;
	readonly periapicalResorption: boolean;
	readonly resection: boolean;
	readonly recessionMm: number;
	readonly gumTone: "normal" | "gingivitis" | "bleeding";
	readonly pocketMm: number;
	readonly calculus: boolean;
	readonly fracture: boolean;
	readonly mobility: number;
	readonly furcation: number;
	readonly bridge: "none" | "abutment" | "pontic";
}

const PERIAPICAL_RADIUS_MAP: Readonly<Record<string, number>> = {
	small: 30,
	medium: 42,
	large: 58,
	"6": 30,
	"10": 42,
	"16": 58,
};

/**
 * Pure clinical mapper from live CRM ToothData + Tooth46LayerFlags into Raster3dClinicalModel.
 */
export function resolveRaster3dClinicalModel(
	toothData: ToothData | undefined,
	layers: Tooth46LayerFlags,
): Raster3dClinicalModel {
	const t = toothData ?? { toothNumber: 11, state: "Healthy" as const };
	const clin = isPlainRecord(t.clinicalData) ? t.clinicalData : {};
	const st = String(t.state ?? "Healthy").toLowerCase();
	const surfaces = parseSurfaceLetters(t.surfaces);
	const concurrentLayers = extractConcurrentLayersFromTooth(t);
	const concurrentSet = new Set(concurrentLayers.map((l) => l.state.trim().toLowerCase()));
	const concurrentCariesSurfaces = parseSurfaceLetters(
		concurrentLayers
			.filter((l) => l.state.trim().toLowerCase() === "caries" || l.state.trim().toLowerCase() === "secondary_caries")
			.flatMap((l) => l.surfaces ?? []),
	);
	const concurrentFillingSurfaces = parseSurfaceLetters(
		concurrentLayers
			.filter((l) => {
				const ls = l.state.trim().toLowerCase();
				return ls === "filled" || ls === "done" || ls === "inlay" || ls === "defective_restoration";
			})
			.flatMap((l) => l.surfaces ?? []),
	);

	const isMissing = st === "missing" || st === "extracted" || st === "о" || Boolean(layers.missing);
	const isPlannedImplant = st === "planned_implant";
	const isImplant = !isPlannedImplant && (st === "implant" || st === "и" || st === "ик" || st === "ив" || Boolean(layers.implant));
	const implantStage = layers.implantStage ?? "crown";
	const hideNaturalSprite = isImplant && (implantStage === "pure" || implantStage === "healing_abutment");

	const bridgeRaw = typeof t.bridgeRole === "string" ? t.bridgeRole.toLowerCase() : "";
	const bridge: "none" | "abutment" | "pontic" =
		bridgeRaw.includes("pontic") || bridgeRaw.includes("промеж") || (st === "bridge" && !bridgeRaw)
			? "pontic"
			: bridgeRaw.includes("abut") || bridgeRaw.includes("pillar") || bridgeRaw.includes("опор") || st === "bridge_abutment" || (st === "bridge" && Boolean(bridgeRaw))
				? "abutment"
				: "none";

	const isPlannedCrown = st === "planned_crown" || concurrentSet.has("planned_crown");
	const isTempCrown = st === "temporary_crown" || Boolean(clin.temporary) || concurrentSet.has("temporary_crown");
	const hasCrown =
		!isMissing &&
		!hideNaturalSprite &&
		(st === "crown" || isPlannedCrown || isTempCrown || isImplant || bridge !== "none" || Boolean(layers.zirconiaCrown) || concurrentSet.has("crown"));

	const rawMatStr =
		(typeof t.material === "string" ? t.material : undefined) ??
		(typeof clin.crownMaterial === "string" ? clin.crownMaterial : undefined) ??
		(layers.crownMaterial ? String(layers.crownMaterial) : undefined);

	const crownMaterial = isPlannedCrown
		? MATERIALS.planned
		: isTempCrown
			? MATERIALS.temporary
			: resolveMaterialVisual(rawMatStr, "ceramic");

	const isPfm =
		Boolean(rawMatStr && (rawMatStr.toLowerCase().includes("pfm") || rawMatStr.toLowerCase().includes("metal_ceramic") || rawMatStr.toLowerCase().includes("мк"))) ||
		layers.crownMaterial === "pfm";

	const isFilling =
		!isMissing &&
		!hasCrown &&
		(st === "filled" ||
			st === "done" ||
			st === "inlay" ||
			st === "defective_restoration" ||
			Boolean(layers.composite) ||
			concurrentSet.has("filled") ||
			concurrentSet.has("done") ||
			concurrentSet.has("inlay") ||
			concurrentSet.has("defective_restoration"));

	const fillingMat = st === "inlay" || concurrentSet.has("inlay")
		? resolveMaterialVisual(rawMatStr, "ceramic")
		: resolveMaterialVisual(rawMatStr, "composite");

	const isResection = st === "resection" || Boolean(t.hasApicoectomy) || Boolean(clin.hasApicoectomy) || concurrentSet.has("resection");
	const isRct =
		st === "root_canal_treated" ||
		isResection ||
		Boolean(layers.guttaPercha) ||
		Boolean(t.canalObturation && t.canalObturation !== "unfilled") ||
		concurrentSet.has("root_canal_treated");

	const obturation: Raster3dClinicalModel["obturation"] =
		layers.canalCondition === "overfill"
			? "overfill"
			: layers.canalCondition === "underfill"
				? "two_thirds"
				: t.canalObturationLevel ?? (isRct ? "full" : "none");

	const canalMaterial: Raster3dClinicalModel["canalMaterial"] =
		layers.resorcinolFormalin || t.canalObturation === "resorcinol_formalin"
			? "resorcinol_formalin"
			: layers.calciumHydroxide || t.canalObturation === "calcium_hydroxide"
				? "calcium_hydroxide"
				: "gutta_percha";

	const isPerioApex =
		st === "periodontitis" ||
		Boolean(t.periapicalLesion) ||
		Boolean(layers.periapicalHalo) ||
		concurrentSet.has("periodontitis") ||
		concurrentSet.has("cyst");
	const lesionSizeKey = t.periapicalLesionSize !== undefined ? String(t.periapicalLesionSize) : "medium";
	const periapicalIsCyst = layers.periapicalCondition === "cyst" || st === "cyst" || st === "кс" || concurrentSet.has("cyst");
	const periapicalResorption = layers.periapicalCondition === "resorption" || Boolean(t.rootResorptionStage) || concurrentSet.has("resorption");
	const periapicalR = isPerioApex
		? (periapicalIsCyst ? 56 : (PERIAPICAL_RADIUS_MAP[lesionSizeKey] ?? 42))
		: 0;

	const perioSeverityRecession =
		st === "periodontitis_mild" ? 0.5 : st === "periodontitis_moderate" ? 0.9 : st === "periodontitis_severe" ? 1.3 : 0;
	const perioPocketFallback =
		st === "periodontitis_mild" ? 4.5 : st === "periodontitis_moderate" ? 6 : st === "periodontitis_severe" ? 9 : 0;
	const recessionMm =
		t.gingivalRecession ??
		readOptionalNumber(clin, "recessionMm") ??
		(st === "recession" ? 1.6 : perioSeverityRecession);

	const pocketMm =
		t.pocketDepthMm ??
		t.pocketDepth ??
		t.maxPocketDepth ??
		readOptionalNumber(clin, "pocketDepthMm") ??
		readOptionalNumber(clin, "pocketDepth") ??
		(st === "pocket" ? 6 : perioPocketFallback);

	const mobility = t.mobility ?? layers.mobility ?? parseGradeFromState(st, "mobility");
	const rawFurc: unknown = t.furcationGrade ?? t.furcation ?? layers.furcation;
	const furcation =
		typeof rawFurc === "number"
			? Math.min(3, Math.max(0, rawFurc))
			: parseGradeFromState(st, "furcation") ||
				(typeof rawFurc === "string"
					? parseGradeFromState(`furcation_${rawFurc.toLowerCase().replace(/^grade_?/, "")}`, "furcation")
					: 0);

	const explicitCariesSurfaces = parseSurfaceLetters(
		readOptionalStrings(clin, "cariesSurfaces") ?? readOptionalStrings(clin, "defectSurfaces"),
	);
	const caries: Tooth3dSurfaceLetter[] =
		explicitCariesSurfaces.length > 0
			? explicitCariesSurfaces
			: concurrentCariesSurfaces.length > 0
				? concurrentCariesSurfaces
				: st === "caries" || st === "pulpitis" || Boolean(layers.caries) || concurrentSet.has("caries") || concurrentSet.has("secondary_caries")
					? (surfaces.length > 0 ? surfaces : ["O"])
					: [];

	const bopCount = (t.bopSites?.length ?? 0) + (readOptionalStrings(clin, "bopSites")?.length ?? 0);
	const gumTone: Raster3dClinicalModel["gumTone"] =
		st === "bleeding" || concurrentSet.has("bleeding") || bopCount > 0
			? "bleeding"
			: st === "gingivitis" || concurrentSet.has("gingivitis")
				? "gingivitis"
				: "normal";

	const secondaryCaries = Boolean(
		t.hasSecondaryCaries || t.secondaryCariesUnderFilling || clin.hasSecondaryCaries || clin.secondaryCaries || concurrentSet.has("secondary_caries"),
	);

	const fillingSurfaces =
		concurrentFillingSurfaces.length > 0
			? concurrentFillingSurfaces
			: (surfaces.length > 0 ? surfaces : (["O"] as Tooth3dSurfaceLetter[]));

	return {
		ghost: isMissing && !isPlannedImplant ? "missing" : isPlannedImplant ? "planned" : "none",
		hideRoots: isImplant || bridge === "pontic",
		hideNaturalSprite,
		brokenCrown: st === "root" || st === "r" || concurrentSet.has("root"),
		impacted: st === "impacted" || st === "retained" || concurrentSet.has("impacted") || concurrentSet.has("retained"),
		caries,
		secondaryCaries,
		filling: isFilling
			? {
					surfaces: fillingSurfaces,
					material: fillingMat,
					defective: st === "defective_restoration" || concurrentSet.has("defective_restoration") || layers.compositeCondition === "defective",
				}
			: null,
		crown: hasCrown
			? {
					material: crownMaterial,
					planned: isPlannedCrown,
					showPfmMargin: isPfm,
					defective: layers.crownCondition === "defective",
				}
			: null,
		veneer: st === "veneer" || concurrentSet.has("veneer"),
		implant: isImplant ? "placed" : isPlannedImplant ? "planned" : "none",
		implantStage,
		obturation,
		canalMaterial,
		brokenFile: layers.canalCondition === "broken_file" || concurrentSet.has("broken_file"),
		post: Boolean(t.hasPost || layers.postCore || layers.fiberPost),
		postType: layers.postCoreType ?? "fiber",
		pulpitis: st === "pulpitis" || layers.canalCondition === "pulpitis" || concurrentSet.has("pulpitis"),
		periapicalR,
		periapicalIsCyst,
		periapicalResorption,
		resection: isResection,
		recessionMm,
		gumTone,
		pocketMm,
		calculus: st === "calculus" || Boolean(t.calculus || layers.calculus || concurrentSet.has("calculus")),
		fracture: Boolean(t.hasFracture || layers.crack || concurrentSet.has("crack")),
		mobility,
		furcation,
		bridge,
	};
}

export interface Raster3dLayerComponentProps {
	readonly toothNumber: number;
	readonly g: Tooth3dSpriteSpec;
	readonly m: Raster3dClinicalModel;
	readonly sid: (localId: string) => string;
	readonly isDark: boolean;
	readonly lowSpec: boolean;
	readonly showGingiva: boolean;
	readonly laneLeft: number;
	readonly laneRight: number;
	readonly hasLeftBridgeNeighbor?: boolean | undefined;
	readonly hasRightBridgeNeighbor?: boolean | undefined;
}

const ZoneEllipse: React.FC<{
	readonly zone: Tooth3dSurfaceZone;
	readonly k?: number | undefined;
	readonly fill?: string | undefined;
	readonly opacity?: number | undefined;
	readonly stroke?: string | undefined;
	readonly strokeOpacity?: number | undefined;
	readonly strokeWidth?: number | undefined;
	readonly strokeDasharray?: string | undefined;
	readonly filter?: string | undefined;
	readonly style?: React.CSSProperties | undefined;
}> = ({ zone, k = 1, ...rest }) => (
	<ellipse cx={zone.cx} cy={zone.cy} rx={zone.rx * k} ry={zone.ry * k} {...rest} />
);

/** Layer 0: Periapical osteolytic lesion behind root apices */
export const Raster3dPeriapicalBackLayer: React.FC<Raster3dLayerComponentProps> = ({
	toothNumber,
	g,
	m,
	sid,
}) => {
	if (m.periapicalR <= 0 || m.ghost !== "none" || m.hideRoots) return null;
	const dir = getCrownDirection(g);
	return (
		<g data-testid={`r3d-periapical-${toothNumber}`} data-radius={m.periapicalR}>
			{g.apices.map((ap, i) => (
				<g key={i}>
					<circle
						cx={ap.x}
						cy={ap.y + dir * m.periapicalR * 0.25}
						r={m.periapicalR}
						fill={`url(#${sid("apex")})`}
					/>
					{m.periapicalIsCyst && (
						<circle
							cx={ap.x}
							cy={ap.y + dir * m.periapicalR * 0.25}
							r={m.periapicalR * 0.86}
							fill="none"
							stroke="#fecaca"
							strokeWidth="4"
							strokeOpacity="0.82"
						/>
					)}
				</g>
			))}
		</g>
	);
};

/** Layer 1: Arch-level interproximal bridge connectors strictly between adjacent bridge teeth (0px hanging rail) */
export const Raster3dBridgeLayer: React.FC<Raster3dLayerComponentProps> = ({
	toothNumber,
	g,
	m,
	sid,
	laneLeft,
	laneRight,
	hasLeftBridgeNeighbor,
	hasRightBridgeNeighbor,
}) => {
	if (m.bridge === "none" || !m.crown) return null;
	const connY = g.lower ? RASTER_3D_LOWER_BRIDGE_CONNECTOR_Y : RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y;
	const connH = 10;
	const cxCenter = (g.crownL + g.crownR) * 0.5;
	const connectLeft = hasLeftBridgeNeighbor ?? (m.bridge === "pontic" || m.bridge === "abutment");
	const connectRight = hasRightBridgeNeighbor ?? (m.bridge === "pontic" || m.bridge === "abutment");
	const fill = m.crown.material.isMetal ? m.crown.material.fill : "#f1f5f9";
	const ring = m.crown.material.isMetal ? m.crown.material.ring : "#94a3b8";

	return (
		<g
			clipPath={`url(#${sid("lane")})`}
			data-testid={`r3d-bridge-${toothNumber}`}
			data-bridge-role={m.bridge}
			data-bridge-y={connY}
			data-connect-left={String(connectLeft)}
			data-connect-right={String(connectRight)}
		>
			{connectLeft && (
				<rect
					x={laneLeft - 10}
					y={connY - connH / 2}
					width={Math.max(16, g.crownL - laneLeft + 24)}
					height={connH}
					rx={connH / 2}
					fill={fill}
					fillOpacity="0.82"
					stroke={ring}
					strokeOpacity="0.55"
					strokeWidth="1.4"
				/>
			)}
			{connectRight && (
				<rect
					x={g.crownR - 14}
					y={connY - connH / 2}
					width={Math.max(16, laneRight - g.crownR + 24)}
					height={connH}
					rx={connH / 2}
					fill={fill}
					fillOpacity="0.82"
					stroke={ring}
					strokeOpacity="0.55"
					strokeWidth="1.4"
				/>
			)}
			{!connectLeft && !connectRight && <circle cx={cxCenter} cy={connY} r={0} />}
		</g>
	);
};

/** Layer 2 (Masked inside actual 3D sprite alpha silhouette): Crowns, Veneer, Fillings, Caries, Endo, Post, Calculus, Fracture */
export const Raster3dPathologyOverlay: React.FC<Raster3dLayerComponentProps> = ({
	toothNumber,
	g,
	m,
	sid,
	isDark,
	lowSpec,
}) => {
	const zones = getSurfaceZones(toothNumber, g);
	const dir = getCrownDirection(g);
	const crownH = getCrownHeightPx(g);
	const crownW = g.crownR - g.crownL;
	const crownPath = buildCrownClipPath(g);
	const yCrown = (frac: number) => g.cejMean + dir * frac * crownH;
	const softFilter = lowSpec ? undefined : `url(#${sid("soft")})`;
	const soft2Filter = lowSpec ? undefined : `url(#${sid("soft2")})`;
	const multiplyStyle = lowSpec ? undefined : ({ mixBlendMode: "multiply" } as const);
	const screenStyle = lowSpec ? undefined : ({ mixBlendMode: "screen" } as const);
	const pulpCenter = getPulpChamberCenter(g);
	const postCanalIdx = g.apices.length >= 3 ? 1 : 0;
	const obtPercent = m.obturation === "half" ? 50 : m.obturation === "two_thirds" ? 67 : 100;
	const canalStroke =
		m.canalMaterial === "resorcinol_formalin"
			? "#b91c1c"
			: m.canalMaterial === "calcium_hydroxide"
				? "#0d9488"
				: "#e8703a";
	const canalCore = m.canalMaterial === "calcium_hydroxide" ? "#f8fafc" : "#ffd5bd";

	return (
		<g data-testid={`r3d-pathology-overlay-${toothNumber}`}>
			{/* 1. Crowns (6 materials preserving 3D volume) */}
			{m.crown && m.bridge !== "pontic" && (
				<g
					clipPath={`url(#${sid("crown")})`}
					data-testid={`r3d-crown-${toothNumber}`}
					data-material={m.crown.material.fill}
				>
					<path
						d={crownPath}
						fill={
							m.crown.material.gradientKey
								? `url(#${sid(m.crown.material.gradientKey)})`
								: m.crown.material.fill
						}
						opacity={m.crown.material.opacity}
						style={m.crown.material.gradientKey === "ponticZirc" ? undefined : multiplyStyle}
					/>
					{m.crown.material.gradientKey === "ponticZirc" && (
						<path
							d={crownPath}
							fill={m.crown.material.fill}
							opacity={0.14}
							style={multiplyStyle}
						/>
					)}
					{m.crown.planned && (
						<>
							<path d={crownPath} fill={`url(#${sid("stripes")})`} opacity="0.65" />
							<path
								d={buildCejCurvePath(g, -4, 4)}
								fill="none"
								stroke="#2563eb"
								strokeOpacity="0.72"
								strokeWidth="5"
								strokeDasharray="10 6"
							/>
						</>
					)}
					{m.crown.material.gloss && (
						<path
							d={crownPath}
							fill={`url(#${sid("gloss")})`}
							opacity={m.crown.material.isMetal ? 0.85 : 0.72}
							style={screenStyle}
						/>
					)}
					{!m.crown.showPfmMargin && !m.crown.planned && m.crown.material.gradientKey === "ponticZirc" && (
						<path
							d={buildCejCurvePath(g, -4, 4)}
							fill="none"
							stroke={m.crown.defective ? "#dc2626" : m.crown.material.ring}
							strokeOpacity={m.crown.defective ? 0.9 : 0.72}
							strokeWidth="4.2"
							strokeDasharray={m.crown.defective ? "10 6" : undefined}
						/>
					)}
					{m.crown.showPfmMargin && (
						<path
							d={buildCejCurvePath(g, -4, 4)}
							fill="none"
							stroke={m.crown.defective ? "#dc2626" : isDark ? "#94a3b8" : "#334155"}
							strokeOpacity={m.crown.defective ? 0.9 : 0.82}
							strokeWidth="7"
							strokeDasharray={m.crown.defective ? "10 6" : undefined}
						/>
					)}
				</g>
			)}

			{/* 2. Porcelain Veneer (readable pearl-ice labial facet & crisp cervical contour in Light and Dark) */}
			{m.veneer && (
				<g clipPath={`url(#${sid("crown")})`} data-testid={`r3d-veneer-${toothNumber}`}>
					<path
						d={crownPath}
						fill={isDark ? "#bae6fd" : "#e0f2fe"}
						opacity={isDark ? "0.28" : "0.48"}
						style={isDark ? screenStyle : multiplyStyle}
					/>
					<path d={crownPath} fill={`url(#${sid("gloss")})`} opacity="0.82" style={screenStyle} />
					<path
						d={buildCejCurvePath(g, -4, 4)}
						fill="none"
						stroke={isDark ? "#38bdf8" : "#0284c7"}
						strokeOpacity="0.72"
						strokeWidth="3.2"
					/>
				</g>
			)}

			{/* 3. Fillings & Defective Restorations across M/O/D/V/L/C + Secondary Caries */}
			{m.filling && (
				<g clipPath={`url(#${sid("crown")})`} data-testid={`r3d-filling-${toothNumber}`}>
					{m.filling.surfaces.map((surf) => {
						const z = zones[surf];
						return (
							<g key={surf} data-surface={surf}>
								<ZoneEllipse
									zone={z}
									fill={m.filling?.material.fill}
									opacity={m.filling?.material.opacity}
									style={multiplyStyle}
									filter={soft2Filter}
								/>
								<ZoneEllipse
									zone={z}
									fill="none"
									stroke={m.filling?.defective ? "#dc2626" : m.filling?.material.ring}
									strokeOpacity={m.filling?.defective ? 0.78 : 0.4}
									strokeWidth={m.filling?.defective ? 4.5 : 2}
									strokeDasharray={m.filling?.defective ? "10 7" : surf === "L" ? "4 6" : undefined}
								/>
								{m.filling?.material.gloss && (
									<ZoneEllipse
										zone={{ ...z, cx: z.cx - z.rx * 0.28, cy: z.cy - z.ry * 0.28 }}
										k={0.28}
										fill="#ffffff"
										opacity={0.42}
										filter={soft2Filter}
									/>
								)}
								{m.secondaryCaries && (
									<ZoneEllipse
										zone={{ ...z, cy: z.cy + dir * z.ry * 0.45 }}
										k={0.58}
										fill={`url(#${sid("caries")})`}
										style={multiplyStyle}
										filter={softFilter}
									/>
								)}
							</g>
						);
					})}
				</g>
			)}

			{/* 4. Caries across M/O/D/V/L/C with mix-blend-mode: multiply */}
			{m.caries.length > 0 && (
				<g
					clipPath={`url(#${sid("crown")})`}
					data-testid={`r3d-caries-${toothNumber}`}
					style={multiplyStyle}
				>
					{m.caries.map((surf) => (
						<g key={surf} data-surface={surf} opacity={surf === "L" ? 0.75 : 1}>
							<ZoneEllipse zone={zones[surf]} k={0.92} fill={`url(#${sid("caries")})`} filter={softFilter} />
							<ZoneEllipse
								zone={zones[surf]}
								k={0.38}
								fill="#2a1609"
								opacity={surf === "C" ? 0.56 : 0.72}
								filter={soft2Filter}
							/>
						</g>
					))}
				</g>
			)}

			{/* 5. Calculus along CEJ */}
			{m.calculus && (
				<g clipPath={`url(#${sid("crown")})`} filter={soft2Filter} data-testid={`r3d-calculus-${toothNumber}`}>
					{[0.18, 0.42, 0.66, 0.86].map((frac, idx) => (
						<ellipse
							key={frac}
							cx={g.crownL + crownW * frac}
							cy={yCrown(0.07)}
							rx={crownW * (idx % 2 === 1 ? 0.1 : 0.13)}
							ry={crownH * 0.07}
							fill="#a8862f"
							opacity="0.82"
						/>
					))}
				</g>
			)}

			{/* 6. Endodontics: Pulpitis, Canals along measured 3D root spines, Post & Core, Broken File */}
			{(m.pulpitis || m.obturation !== "none" || m.post) && !m.hideRoots && (
				<g data-testid={`r3d-endo-${toothNumber}`}>
					{m.pulpitis && (
						<ellipse
							cx={pulpCenter.x}
							cy={pulpCenter.y}
							rx={crownW * 0.24}
							ry={crownH * 0.28}
							fill={`url(#${sid("pulp")})`}
						/>
					)}
					{g.apices.map((ap, idx) => {
						const dCanal = buildCanalPath(g, ap);
						return (
							<g key={idx}>
								{m.obturation === "none" ? (
									<path
										d={dCanal}
										fill="none"
										stroke="#ef4444"
										strokeOpacity="0.58"
										strokeWidth="5"
										strokeLinecap="round"
									/>
								) : (
									<>
										<path
											d={dCanal}
											pathLength={100}
											strokeDasharray={`${obtPercent} 100`}
											fill="none"
											stroke={canalStroke}
											strokeWidth="9"
											strokeLinecap="round"
										/>
										<path
											d={dCanal}
											pathLength={100}
											strokeDasharray={`${obtPercent} 100`}
											fill="none"
											stroke={canalCore}
											strokeOpacity="0.72"
											strokeWidth="3"
											strokeLinecap="round"
										/>
									</>
								)}
								{m.post && idx === postCanalIdx && (
									<g data-testid={`r3d-post-${toothNumber}`}>
										<path
											d={dCanal}
											pathLength={100}
											strokeDasharray="62 100"
											fill="none"
											stroke={m.postType === "cast" ? "#1e293b" : "#334155"}
											strokeOpacity="0.92"
											strokeWidth="15"
											strokeLinecap="round"
										/>
										<path
											d={dCanal}
											pathLength={100}
											strokeDasharray="62 100"
											fill="none"
											stroke={m.postType === "cast" ? "#94a3b8" : "#e2e8f0"}
											strokeWidth="7.5"
											strokeLinecap="round"
										/>
									</g>
								)}
								{m.brokenFile && idx === 0 && (
									<path
										d={dCanal}
										pathLength={100}
										strokeDasharray="0 65 25 10"
										fill="none"
										stroke="#1e293b"
										strokeWidth="7"
										strokeLinecap="round"
									/>
								)}
							</g>
						);
					})}
					{m.obturation !== "none" && (
						<ellipse
							cx={pulpCenter.x}
							cy={pulpCenter.y}
							rx={crownW * 0.15}
							ry={crownH * 0.1}
							fill={canalStroke}
							opacity="0.9"
						/>
					)}
					{m.post && (
						<path
							data-testid={`r3d-post-core-${toothNumber}`}
							d={
								`M ${(pulpCenter.x - crownW * 0.21).toFixed(1)} ${yCrown(0.06).toFixed(1)} ` +
								`L ${(pulpCenter.x + crownW * 0.21).toFixed(1)} ${yCrown(0.06).toFixed(1)} ` +
								`L ${(pulpCenter.x + crownW * 0.14).toFixed(1)} ${yCrown(0.56).toFixed(1)} ` +
								`L ${(pulpCenter.x - crownW * 0.14).toFixed(1)} ${yCrown(0.56).toFixed(1)} Z`
							}
							fill={m.postType === "cast" ? "#94a3b8" : isDark ? "#e2e8f0" : "#f8fafc"}
							stroke={isDark ? "#38bdf8" : "#334155"}
							strokeWidth="3.5"
							strokeLinejoin="round"
						/>
					)}
				</g>
			)}

			{/* 7. Crown Fracture */}
			{m.fracture && (
				<polyline
					data-testid={`r3d-fracture-${toothNumber}`}
					points={[0.1, 0.3, 0.5, 0.7, 0.9]
						.map((frac, idx) => `${(g.crownL + crownW * frac).toFixed(1)},${yCrown(idx % 2 === 1 ? 0.48 : 0.72).toFixed(1)}`)
						.join(" ")}
					fill="none"
					stroke="#111827"
					strokeWidth="4"
					strokeLinejoin="round"
				/>
			)}
		</g>
	);
};

/** Layer 3: Titanium Implant Fixture / Healing Abutment / Planned Implant */
export const Raster3dImplantOverlay: React.FC<Raster3dLayerComponentProps> = ({
	toothNumber,
	g,
	m,
	sid,
}) => {
	if (m.implant === "none") return null;
	const dir = getCrownDirection(g);
	const primaryApex = getPrimaryApex(g);
	const cx = (g.crownL + g.crownR) * 0.5;
	const crownW = g.crownR - g.crownL;
	const neckY = sampleCejY(g, cx) - dir * 4;
	const tipY = primaryApex ? g.cejMean + (primaryApex.y - g.cejMean) * 0.88 : g.cejMean - dir * 200;
	const hwTop = crownW * 0.23;
	const hwBot = crownW * 0.15;
	const fixturePath =
		`M ${cx - hwTop} ${neckY} L ${cx + hwTop} ${neckY} ` +
		`L ${cx + hwBot} ${tipY + dir * 14} Q ${cx} ${tipY - dir * 10} ${cx - hwBot} ${tipY + dir * 14} Z`;

	if (m.implant === "planned") {
		return (
			<path
				data-testid={`r3d-planned-implant-${toothNumber}`}
				d={fixturePath}
				fill="#93c5fd"
				fillOpacity="0.18"
				stroke="#2563eb"
				strokeWidth="4"
				strokeDasharray="12 8"
			/>
		);
	}

	const threadCount = Math.max(4, Math.floor(Math.abs(tipY - neckY) / 17));
	const threads: React.ReactElement[] = [];
	for (let i = 1; i < threadCount; i++) {
		const ty = neckY - dir * i * 17;
		const t = i / threadCount;
		const hw = hwTop + (hwBot - hwTop) * t;
		threads.push(
			<line
				key={i}
				x1={cx - hw}
				y1={ty + dir * 5}
				x2={cx + hw}
				y2={ty - dir * 5}
				stroke="#4b5563"
				strokeOpacity="0.58"
				strokeWidth="3"
			/>,
		);
	}

	const crownH = getCrownHeightPx(g);
	return (
		<g data-testid={`r3d-implant-${toothNumber}`} data-implant-stage={m.implantStage}>
			<path d={fixturePath} fill={`url(#${sid("ti")})`} stroke="#4b5563" strokeOpacity="0.65" strokeWidth="2" />
			{threads}
			<rect
				x={cx - hwTop * 0.78}
				y={Math.min(neckY, neckY + dir * 18)}
				width={hwTop * 1.56}
				height={18}
				rx={4}
				fill="#cbd2d9"
				stroke="#6b7280"
				strokeWidth="2"
			/>
			{m.hideNaturalSprite && (
				<rect
					x={cx - hwTop * 0.66}
					y={dir === 1 ? neckY + 14 : neckY - 48}
					width={hwTop * 1.32}
					height={34}
					rx={10}
					fill={`url(#${sid("ti")})`}
					stroke="#4b5563"
					strokeWidth="2"
				/>
			)}
			{m.implantStage === "crown_screw" && (
				<circle
					cx={cx}
					cy={g.cejMean + dir * crownH * 0.72}
					r={10}
					fill="#64748b"
					stroke="#f8fafc"
					strokeWidth="3"
				/>
			)}
		</g>
	);
};

/** Layer 4: Seamless ±400px overdrawn gingiva clipped to lane + Recession + Pockets + BOP + Furcation + Mobility */
export const Raster3dPerioAndGingivaOverlay: React.FC<Raster3dLayerComponentProps> = ({
	toothNumber,
	g,
	m,
	sid,
	isDark,
	showGingiva,
	laneLeft,
	laneRight,
}) => {
	const dir = getCrownDirection(g);
	const pxPerMm = getPxPerMm(toothNumber, g);
	const recPx = m.recessionMm * pxPerMm;
	const crownH = getCrownHeightPx(g);
	const crownW = g.crownR - g.crownL;
	const yCrown = (frac: number) => g.cejMean + dir * frac * crownH;
	const baseGumColor = isDark ? "#E87C82" : "#D8686C";
	const furcationPt = m.furcation > 0 ? getFurcationPoint(toothNumber, g) : null;
	const laneBounds = { left: laneLeft, right: laneRight };
	const isEdentulous = m.bridge === "pontic" || m.ghost === "missing";
	const cxTooth = (g.crownL + g.crownR) * 0.5;
	const pocketX = Math.max(laneLeft + 12, cxTooth - crownW * 0.24);
	const pocketColor = m.pocketMm >= 6 ? (isDark ? "#f87171" : "#dc2626") : (isDark ? "#fbbf24" : "#d97706");
	const pocketLabelText = String(Math.round(m.pocketMm));
	const pocketStartY = sampleCejY(g, pocketX) - dir * recPx;
	const pocketTipY = pocketStartY - dir * (m.pocketMm * pxPerMm * 1.12);
	const pocketBadgeW = pocketLabelText.length > 1 ? 42 : 30;
	const pocketBadgeX = Math.min(laneRight - pocketBadgeW - 4, Math.max(laneLeft + 4, pocketX + 8));

	// Localized gingival collar highlight strictly within cervical tooth silhouette (0 protruding whiskers)
	const collarL = Math.max(laneLeft + 14, cxTooth - crownW * 0.27);
	const collarR = Math.min(laneRight - 14, cxTooth + crownW * 0.27);
	const collarMid = (collarL + collarR) * 0.5;
	const collarEdgeY = sampleCejY(g, collarL) - dir * recPx * 0.4;
	const collarApexY = sampleCejY(g, collarMid) - dir * recPx;
	// Quadratic Bezier midpoint sits at 0.25*P0 + 0.5*P1 + 0.25*P2, so set control Y = 2*apex - edge to pass directly through collarApexY
	const collarCtrlY = 2 * collarApexY - collarEdgeY;

	// Curved periodontal mobility parentheses (( )) kept strictly inside tooth lane (0px neighbor overlap)
	const mobY0 = yCrown(0.36);
	const mobY1 = yCrown(0.92);
	const mobYMid = (mobY0 + mobY1) * 0.5;

	return (
		<g
			pointerEvents="none"
			data-testid={`r3d-perio-${toothNumber}`}
			data-recession-mm={m.recessionMm}
		>
			{/* Seamless dynamic gingival margin clipped strictly to cell lane (0px gaps between teeth) */}
			{showGingiva && (
				<g
					clipPath={`url(#${sid("lane")})`}
					data-testid={`r3d-gingiva-${toothNumber}`}
					data-recession-mm={m.recessionMm}
				>
					<path
						d={buildGingivaMistPath(g, recPx, 92, laneBounds, isEdentulous)}
						fill={`url(#${sid("gum")})`}
					/>
					<path
						d={
							isEdentulous
								? buildEdentulousRidgePath(g, 400, 10)
								: buildCejCurvePath(g, recPx, 400, true, laneBounds)
						}
						fill="none"
						stroke={baseGumColor}
						strokeOpacity={isDark ? 0.74 : 0.8}
						strokeWidth="4.5"
						strokeLinecap="round"
					/>
				</g>
			)}
			{!isEdentulous && m.gumTone !== "normal" && (
				<g mask={`url(#${sid("sil")})`} data-testid={`r3d-gum-collar-${toothNumber}`}>
					<path
						d={`M ${collarL.toFixed(1)} ${collarEdgeY.toFixed(1)} Q ${collarMid.toFixed(1)} ${collarCtrlY.toFixed(1)} ${collarR.toFixed(1)} ${collarEdgeY.toFixed(1)}`}
						fill="none"
						stroke="#dc2626"
						strokeOpacity="0.88"
						strokeWidth="6.5"
						strokeLinecap="round"
					/>
				</g>
			)}

			{/* Impacted / Retained mucosal hood */}
			{m.impacted && (
				<g mask={`url(#${sid("silT")})`} data-testid={`r3d-retained-${toothNumber}`}>
					<path d={buildCrownClipPath(g, -2)} fill="#eaa3b0" opacity="0.62" />
				</g>
			)}

			{/* Bleeding on Probing (BOP) crimson dots along central gingival collar inside silhouette */}
			{m.gumTone === "bleeding" && (
				<g mask={`url(#${sid("sil")})`} data-testid={`r3d-bop-${toothNumber}`}>
					{[0.32, 0.5, 0.68].map((frac) => {
						const bx = collarL + (collarR - collarL) * frac;
						return (
							<circle
								key={frac}
								cx={bx}
								cy={sampleCejY(g, bx) - dir * (recPx - 7)}
								r={4.8}
								fill="#dc2626"
								stroke={isDark ? "#0f172a" : "#ffffff"}
								strokeWidth="1.5"
							/>
						);
					})}
				</g>
			)}

			{/* Periodontal Pocket probe bar + high-contrast numeric depth pill (6/9 mm) */}
			{m.pocketMm > 3 && (
				<g data-testid={`r3d-pocket-${toothNumber}`} data-pocket-mm={m.pocketMm}>
					<line
						x1={pocketX}
						y1={sampleCejY(g, pocketX) - dir * recPx}
						x2={pocketX}
						y2={pocketTipY}
						stroke={pocketColor}
						strokeWidth="6"
						strokeLinecap="round"
					/>
					<rect
						x={pocketBadgeX}
						y={pocketTipY - 19}
						width={pocketBadgeW}
						height={36}
						rx={10}
						fill={isDark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.94)"}
						stroke={pocketColor}
						strokeWidth="2.5"
					/>
					<text
						x={pocketBadgeX + pocketBadgeW * 0.5}
						y={pocketTipY}
						fontSize="30"
						fontWeight="800"
						fill={pocketColor}
						textAnchor="middle"
						dominantBaseline="central"
					>
						{pocketLabelText}
					</text>
				</g>
			)}

			{/* Furcation Grade I–III marker centered directly in root crotch */}
			{furcationPt && (
				<g
					transform={`translate(${furcationPt.x.toFixed(1)} ${furcationPt.y.toFixed(1)})`}
					data-testid={`r3d-furcation-${toothNumber}`}
					data-grade={m.furcation}
				>
					<path
						d={`M 0 ${-dir * 22} L 20 ${dir * 14} L -20 ${dir * 14} Z`}
						fill={isDark ? "#0f172a" : "#ffffff"}
						fillOpacity="0.85"
						stroke={isDark ? "#0f172a" : "#ffffff"}
						strokeWidth="6"
						strokeLinejoin="round"
					/>
					<path
						d={`M 0 ${-dir * 22} L 20 ${dir * 14} L -20 ${dir * 14} Z`}
						fill={m.furcation >= 3 ? "#d97706" : "none"}
						stroke={isDark ? "#fbbf24" : "#b45309"}
						strokeWidth="4"
						strokeLinejoin="round"
					/>
					{m.furcation === 2 && (
						<path d={`M 0 ${-dir * 22} L 0 ${dir * 14} L -20 ${dir * 14} Z`} fill={isDark ? "#fbbf24" : "#b45309"} />
					)}
				</g>
			)}

			{/* Mobility Grade I–III lateral parentheses (( )) kept strictly inside tooth lane (0px neighbor overlap) */}
			{m.mobility > 0 && (
				<g data-testid={`r3d-mobility-${toothNumber}`} data-grade={m.mobility} clipPath={`url(#${sid("lane")})`}>
					{Array.from({ length: Math.min(3, m.mobility) }).map((_, idx) => {
						const xL = Math.max(laneLeft + 14, cxTooth - crownW * 0.34) + idx * 7.5;
						const xR = Math.min(laneRight - 14, cxTooth + crownW * 0.34) - idx * 7.5;
						const ctrlL = Math.max(laneLeft + 2, xL - 16);
						const ctrlR = Math.min(laneRight - 2, xR + 16);
						return (
							<g key={idx} fill="none" stroke={isDark ? "#a78bfa" : "#7c3aed"} strokeWidth="2.8" strokeOpacity="0.88" strokeLinecap="round">
								<path d={`M ${xL.toFixed(1)} ${mobY0.toFixed(1)} Q ${ctrlL.toFixed(1)} ${mobYMid.toFixed(1)} ${xL.toFixed(1)} ${mobY1.toFixed(1)}`} />
								<path d={`M ${xR.toFixed(1)} ${mobY0.toFixed(1)} Q ${ctrlR.toFixed(1)} ${mobYMid.toFixed(1)} ${xR.toFixed(1)} ${mobY1.toFixed(1)}`} />
							</g>
						);
					})}
				</g>
			)}
		</g>
	);
};

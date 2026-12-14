/**
 * DENTE Dental CRM — Gate 0 Anatomical Odontogram Multi-Defect Layering Converter
 * Converts live CRM ToothData into composable Tooth46LayerFlags.
 *
 * Architecture:
 * 1. Base Anatomy & Presence: Missing, Implant, Residual Root, Bridge Pontic / Abutment.
 * 2. Coronal Restorations: Artificial Crowns (Zirconia, PFM, E-Max, PMMA, Gold), Inlays/Onlays, Nanohybrid Composite.
 * 3. Endodontic Status: Pulpitis, Treated Canals (Gutta-Percha, Resorcinol, Ca(OH)2), Necrotic Pulp, Post & Core.
 * 4. Pathologies & Lesions: Enamel/Dentin Caries, Secondary Caries, Periapical Lesions (Granuloma/Cyst), Calculus, Fractures.
 *
 * Mandate 8b: 200–300 lines sweet spot.
 * Mandate 8e: Doctor autonomy, zero blocking.
 */

import { extractConcurrentLayersFromTooth } from "@dental/shared";
import type { ToothData } from "../chart/types/toothRendererTypes";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { isStringUnionValue, readOptionalStringProp } from "../../../utils/typeGuards";
import {
	DEFAULT_TOOTH46_LAYERS,
	type CanalCondition,
	type ImplantStage,
	type PeriapicalCondition,
	type PostCoreType,
	type Tooth46LayerFlags,
} from "./tooth46Types";

const IMPLANT_STAGES: readonly ImplantStage[] = [
	"pure", "healing_abutment", "crown", "crown_screw", "temporary",
];
const CANAL_CONDITIONS: readonly CanalCondition[] = [
	"vital", "pulpitis", "necrotic", "adequate", "underfill", "overfill", "broken_file",
];
const PERIAPICAL_CONDITIONS: readonly PeriapicalCondition[] = [
	"none", "granuloma", "cyst", "resorption",
];
const POST_CORE_TYPES: readonly PostCoreType[] = ["fiber", "cast"];

function toMobilityGrade(raw: unknown): 0 | 1 | 2 | 3 | 4 | undefined {
	if (raw === 0 || raw === 1 || raw === 2 || raw === 3 || raw === 4) return raw;
	return undefined;
}

function toFurcationGrade(raw: unknown): 0 | 1 | 2 | 3 | undefined {
	if (raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
	return undefined;
}
import {
	applyAuxiliaryOverlays,
	mapClinicalDataToCariesDepth,
	mapRestorativeToCrownMaterial,
	mapSurfacesToCariesType,
} from "./gate0CariesMapper";

/** Layer 1: Base presence and anatomical architecture. Returns false if tooth is completely absent. */
function applyBaseAnatomy(flags: Tooth46LayerFlags, tooth: ToothData, clin: Record<string, unknown>): boolean {
	const state = String(tooth.state ?? "Healthy");
	const bridgeRole = typeof tooth.bridgeRole === "string" ? tooth.bridgeRole.toLowerCase() : "";
	const clinBridgeRole = typeof clin.bridgeRole === "string" ? clin.bridgeRole.toLowerCase() : "";
	const isExplicitAbutment =
		bridgeRole === "pillar" ||
		bridgeRole === "cantilever" ||
		bridgeRole === "abutment" ||
		clinBridgeRole === "pillar" ||
		clinBridgeRole === "cantilever" ||
		clinBridgeRole === "abutment" ||
		clin.isAbutment === true ||
		clin.prostheticType === "bridge_abutment";
	const isPontic =
		bridgeRole === "pontic" ||
		clinBridgeRole === "pontic" ||
		clin.isPontic === true ||
		clin.prostheticType === "bridge_pontic" ||
		state === "Bridge_Pontic" ||
		state === "bridge_pontic" ||
		((state === "Bridge" || state === "bridge") && !isExplicitAbutment);
	const isMissingState = state === "Missing" || state === "missing" || state === "Extracted" || state === "extracted" || state === "О";
	const isPlannedImplant = state === "Planned_Implant" || state === "planned_implant" || state === "Ип";
	const isImplantState = state === "Implant" || state === "implant" || isPlannedImplant ||
		state === "И" || state === "Ик" || state === "Ив" || Boolean(clin.isImplant) || tooth.material === "titanium_implant";
	const isRootState = state === "Root" || state === "root" || state === "R" || state === "Корень";

	// Pontic artificial crown spanning missing gap
	if (isPontic) {
		flags.zirconiaCrown = true;
		flags.crown = false;
		flags.cusps = false;
		flags.fissures = false;
		flags.roots = false;
		flags.missing = false;
		flags.crownMaterial = mapRestorativeToCrownMaterial(
			tooth.material ?? readOptionalStringProp(clin, "crownMaterial"),
		);
		flags.crownCondition = clin.condition === "defective" || clin.defective ? "defective" : "adequate";
		return true;
	}

	// Unrestored missing gap / extracted tooth
	if (isMissingState) {
		flags.missing = true;
		return false;
	}

	// Dental implant fixture (Planned_Implant renders unloaded titanium fixture unless explicit stage provided)
	if (isImplantState) {
		flags.implant = true;
		flags.roots = false;
		flags.implantStage = isStringUnionValue(clin.stage, IMPLANT_STAGES)
			? clin.stage
			: isPlannedImplant
				? "pure"
				: "crown";
		return true;
	}

	// Residual root (radix) — extinguish anatomical enamel crown, accentuate root trunk
	if (isRootState) {
		flags.crown = false;
		flags.cusps = false;
		flags.fissures = false;
		flags.roots = true;
		return true;
	}

	return true;
}

/** Layer 2: Coronal Restorations (Crowns, Veneers, Inlays, Fillings, Defective Restorations) */
function applyCoronalRestoration(flags: Tooth46LayerFlags, tooth: ToothData, clin: Record<string, unknown>): void {
	if (flags.missing) return;
	const state = String(tooth.state ?? "Healthy");
	const isRootOnly = !flags.crown && flags.roots && !flags.zirconiaCrown &&
		(state === "Root" || state === "root" || state === "R" || state === "Корень");

	// 1. Orthopedic Crowns & Veneers
	const bridgeRole = typeof tooth.bridgeRole === "string" ? tooth.bridgeRole.toLowerCase() : "";
	const clinBridgeRole = typeof clin.bridgeRole === "string" ? clin.bridgeRole.toLowerCase() : "";
	const hasSecondaryCaries = Boolean(
		tooth.hasSecondaryCaries ||
			tooth.secondaryCariesUnderFilling ||
			clin.hasSecondaryCaries ||
			clin.secondaryCaries,
	);
	const isCrownState = state === "Crown" || state === "crown" || state === "Planned_Crown" || state === "planned_crown" ||
		state === "Temporary_Crown" || state === "К" || state === "Кд" || state === "Дк" || state === "Кп";
	const isVeneerState = state === "Veneer" || state === "veneer";
	const isBridgeAbutment =
		state === "Bridge_Abutment" ||
		state === "bridge_abutment" ||
		bridgeRole === "pillar" ||
		bridgeRole === "cantilever" ||
		bridgeRole === "abutment" ||
		clinBridgeRole === "pillar" ||
		clinBridgeRole === "cantilever" ||
		clinBridgeRole === "abutment" ||
		clin.isAbutment === true ||
		clin.prostheticType === "bridge_abutment";
	const hasCrownMaterial = tooth.material === "pfm_crown" || tooth.material === "zirconia" ||
		(tooth.material === "ceramic_emax" && clin.type !== "inlay" && clin.type !== "onlay" && state !== "Inlay" && state !== "inlay");
	const hasExplicitCrown = Boolean(clin.hasCrown || clin.crown || clin.restoration === "crown" || clin.crownMaterial);
	const isDefectiveCrownState = state === "Дк" || state === "Кд" ||
		(state === "Defective_Restoration" && (hasCrownMaterial || hasExplicitCrown || flags.zirconiaCrown));

	if (!isRootOnly && (isCrownState || isVeneerState || isBridgeAbutment || hasCrownMaterial || hasExplicitCrown || isDefectiveCrownState)) {
		flags.zirconiaCrown = true;
		flags.crown = false;
		flags.cusps = false;
		flags.fissures = false;
		if (state === "Temporary_Crown" || clin.temporary) {
			flags.crownMaterial = "pmma";
		} else if (isVeneerState || ((state === "Planned_Crown" || state === "planned_crown") && !tooth.material && !clin.crownMaterial && !clin.material)) {
			flags.crownMaterial = "emax";
		} else {
			flags.crownMaterial = mapRestorativeToCrownMaterial(
				tooth.material ??
					readOptionalStringProp(clin, "crownMaterial") ??
					readOptionalStringProp(clin, "material"),
			);
		}
		flags.crownCondition = (clin.condition === "defective" || clin.defective || hasSecondaryCaries || isDefectiveCrownState) ? "defective" : "adequate";
		return;
	}

	// 2. Ceramic Inlays / Onlays / Overlays
	const isInlayState = state === "Inlay" || state === "inlay" || state === "Onlay" || state === "onlay";
	const hasInlayMaterial = String(tooth.material) === "inlay" || String(tooth.material) === "onlay";
	const hasInlayClin = clin.type === "inlay" || clin.type === "onlay" || clin.type === "overlay" || Boolean(clin.inlayOnlay);

	if (!isRootOnly && (isInlayState || hasInlayMaterial || hasInlayClin)) {
		if (String(tooth.material) === "onlay" || clin.type === "onlay" || clin.inlayOnlay === "onlay" || state === "Onlay" || state === "onlay") {
			flags.inlayOnlay = "onlay";
		} else if (clin.type === "overlay" || clin.inlayOnlay === "overlay") {
			flags.inlayOnlay = "overlay";
		} else {
			flags.inlayOnlay = "inlay";
		}
		return;
	}

	// 3. Nanohybrid Composite Restorations & Defective Fillings
	const isFilledState = state === "Filled" || state === "filled" || state === "Filling" || state === "П" || state === "Пд" || state === "Дп";
	const hasFillingClin = Boolean(clin.hasFilling || clin.filling || clin.restoration === "composite");
	const hasCompositeMaterial = tooth.material === "composite";
	const isDefectiveCompositeState = state === "Дп" || state === "Пд" || state === "Defective_Restoration";

	if (!isRootOnly && (isFilledState || hasFillingClin || hasCompositeMaterial || isDefectiveCompositeState)) {
		flags.composite = true;
		flags.compositeCondition = (clin.condition === "defective" || clin.defective || hasSecondaryCaries || isDefectiveCompositeState)
			? "defective"
			: "adequate";
	}
}

/** Layer 3: Endodontic Status (Canals, Pulp, Gutta-percha, Post & Core). Preserved simultaneously under crowns & fillings. */
function applyEndodonticStatus(flags: Tooth46LayerFlags, tooth: ToothData, clin: Record<string, unknown>): void {
	if (flags.missing || flags.implant) return;
	const state = String(tooth.state ?? "Healthy");

	// 1. Root Canal Obturation (Gutta-percha, Resorcinol-formalin, Ca(OH)2)
	const hasCanalObturation = Boolean(tooth.canalObturation && tooth.canalObturation !== "unfilled");
	const hasTreatedCanalsClin = Boolean(clin.hasTreatedCanals || clin.treatedCanals || clin.canalsTreated || clin.canalObturation);
	const isRctState = state === "Root_Canal_Treated" || state === "root_canal_treated" || state === "Э" || state === "Эн" || state === "Эп";
	const hasTreatedCondition = clin.canalCondition === "adequate" || clin.canalCondition === "underfill" ||
		clin.canalCondition === "overfill" || clin.canalCondition === "broken_file";

	if (hasCanalObturation || hasTreatedCanalsClin || isRctState || hasTreatedCondition) {
		flags.canals = true;
		flags.pulp = true;
		if (tooth.canalObturation === "resorcinol_formalin" || clin.resorcinolFormalin || state === "РФ") {
			flags.resorcinolFormalin = true;
			flags.guttaPercha = false;
		} else if (tooth.canalObturation === "calcium_hydroxide" || clin.calciumHydroxide || state === "Са") {
			flags.calciumHydroxide = true;
			flags.guttaPercha = false;
		} else {
			flags.guttaPercha = true;
			flags.canalCondition = isStringUnionValue(clin.canalCondition, CANAL_CONDITIONS)
				? clin.canalCondition
				: (state === "Эн" ? "underfill" : state === "Эп" ? "overfill" : "adequate");
		}
	}

	// 2. Pulpitis
	if (state === "Pulpitis" || state === "pulpitis" || state === "P" || Boolean(clin.isPulpitis)) {
		flags.pulp = true;
		flags.canals = true;
		flags.canalCondition = "pulpitis";
	}

	// 3. Periodontitis & Apical Pathology
	if (state.includes("Periodontitis") || state === "periodontitis" || state === "Pt") {
		flags.pulp = true;
		flags.canals = true;
		flags.periapicalHalo = true;
		flags.periapicalCondition = isStringUnionValue(clin.periapicalCondition, PERIAPICAL_CONDITIONS)
			? clin.periapicalCondition
			: "granuloma";
		if (!flags.guttaPercha) flags.canalCondition = "necrotic";
	}

	// 4. Intraradicular Post & Core (Fiber / Cast Core / Titanium)
	if (tooth.hasPost || clin.hasPost || tooth.postType || clin.postType) {
		flags.postCore = true;
		const toothPost = isStringUnionValue(tooth.postType, POST_CORE_TYPES) ? tooth.postType : undefined;
		const clinPost = isStringUnionValue(clin.postType, POST_CORE_TYPES) ? clin.postType : undefined;
		flags.postCoreType = toothPost ?? clinPost ?? "fiber";
		flags.canals = true;
	}
}

/** Layer 4: Pathologies, Lesions & Secondary Complications (Caries, Periapical Lesions, Calculus, Fractures) */
function applyPathologiesAndLesions(flags: Tooth46LayerFlags, tooth: ToothData, clin: Record<string, unknown>): void {
	if (flags.missing) return;
	const state = String(tooth.state ?? "Healthy");

	// 1. Caries & Secondary Recurrent Caries
	const isCariesState = state === "Caries" || state === "caries" || state === "C1m" ||
		state === "Cm" || state === "Cp" || state === "Cds" || state === "Cs";
	const hasSecondaryCaries = Boolean(
		tooth.hasSecondaryCaries ||
			tooth.secondaryCariesUnderFilling ||
			clin.hasSecondaryCaries ||
			clin.secondaryCaries,
	);
	const hasExplicitCaries = Boolean(clin.cariesType);

	// MODBL Surface Isolation: определяем поверхности пломбы и кариеса для предотвращения взаимного затирания
	const fillingSurfaces = (Array.isArray(clin.fillingSurfaces)
		? clin.fillingSurfaces
		: (flags.composite && !isCariesState && Array.isArray(tooth.surfaces) ? tooth.surfaces : [])
	).filter((s): s is string => typeof s === "string");
	const fillingSet = new Set(fillingSurfaces.map((s) => s.toLowerCase()));

	const rawCariesSurfaces = (Array.isArray(clin.defectSurfaces)
		? clin.defectSurfaces
		: (Array.isArray(clin.cariesSurfaces)
			? clin.cariesSurfaces
			: (isCariesState && Array.isArray(tooth.surfaces) ? tooth.surfaces : []))
	).filter((s): s is string => typeof s === "string");
	const freeCariesSurfaces = rawCariesSurfaces.filter((s) => !fillingSet.has(s.toLowerCase()));
	const hasNonOverlappingCaries = rawCariesSurfaces.length > 0;
	const hasCariesSurfaces = Boolean(
		tooth.surfaces &&
		tooth.surfaces.length > 0 &&
		!flags.zirconiaCrown &&
		(isCariesState || rawCariesSurfaces.length > 0)
	);

	if (isCariesState || hasSecondaryCaries || hasExplicitCaries || hasCariesSurfaces || hasNonOverlappingCaries) {
		flags.caries = true;
		const targetSurfaces = (flags.composite && freeCariesSurfaces.length > 0)
			? freeCariesSurfaces
			: (rawCariesSurfaces.length > 0 ? rawCariesSurfaces : (tooth.surfaces ?? []));
		flags.cariesType = mapSurfacesToCariesType(tooth.toothNumber, targetSurfaces, readOptionalStringProp(clin, "cariesType") ?? null);
		flags.cariesDepth = mapClinicalDataToCariesDepth(clin);
		flags.cariesChronicity = clin.chronicity === "chronic" ? "chronic" : "acute";

		if (hasSecondaryCaries || (flags.composite && rawCariesSurfaces.some((s) => fillingSet.has(s.toLowerCase())))) {
			if (flags.composite) flags.compositeCondition = "defective";
			if (flags.zirconiaCrown) flags.crownCondition = "defective";
		}
	}

	// 2. Periapical Lesion (Granuloma / Radicular Cyst)
	if (tooth.periapicalLesion || clin.hasPeriapicalLesion || clin.periapicalLesion || state === "cyst" || state === "Кс") {
		flags.periapicalHalo = true;
		const explicitPeriapical = isStringUnionValue(clin.periapicalCondition, PERIAPICAL_CONDITIONS)
			? clin.periapicalCondition
			: undefined;
		flags.periapicalCondition = explicitPeriapical ??
			(state === "cyst" || state === "Кс" ? "cyst" : flags.periapicalCondition && flags.periapicalCondition !== "none" ? flags.periapicalCondition : "granuloma");
	}

	// 3. Apical Root Resorption
	if (tooth.rootResorption || tooth.rootResorptionStage || clin.rootResorption || clin.resorption || state === "resorption" || state === "Рз") {
		flags.periapicalHalo = true;
		flags.periapicalCondition = "resorption";
		const stage = tooth.rootResorptionStage ?? (typeof tooth.rootResorption === "number" ? tooth.rootResorption : undefined);
		flags.rootResorptionStage = stage === 0 || stage === 25 || stage === 50 || stage === 75 || stage === 100 ? stage : 50;
	}

	// 4. Dental Calculus (Supra- and Subgingival)
	if (state === "Calculus" || state === "calculus" || state === "Км" || Boolean(tooth.calculus) || Boolean(clin.calculus) || Boolean(clin.hasCalculus)) {
		flags.calculus = true;
	}

	// 5. Crown Cracks & Vertical Root Fractures
	if (tooth.hasFracture || clin.hasFracture || clin.crack || state === "crack" || state === "Тр") flags.crack = true;
	if (clin.rootFracture || clin.verticalRootFracture || state === "vertical_root_fracture" || state === "Тк") flags.rootFracture = true;

	// 6. Iatrogenic Complications
	if (clin.rootPerforation || state === "root_perforation" || state === "Пр") flags.rootPerforation = true;
	if (clin.canalLedge || state === "canal_ledge" || state === "Ст") flags.canalLedge = true;
	if (clin.brokenFile || clin.canalCondition === "broken_file" || state === "broken_file" || state === "Ин") {
		flags.canals = true;
		flags.canalCondition = "broken_file";
	}

	// 7. Clinical Badge
	if (tooth.stageBadge) {
		flags.statusBadge = tooth.stageBadge;
		flags.showBadge = true;
	}
}

/** Apply explicit concurrentLayers[] so stacked diagnoses render simultaneously across all 4 orthogonal axes. */
function applyConcurrentLayers(flags: Tooth46LayerFlags, tooth: ToothData): void {
	const concurrent = extractConcurrentLayersFromTooth(tooth);
	if (concurrent.length === 0 || flags.missing) return;

	for (const layer of concurrent) {
		const st = layer.state.trim().toLowerCase();
		if (st === "crown" || st === "planned_crown" || st === "temporary_crown" || st === "veneer") {
			flags.zirconiaCrown = true;
			flags.crown = false;
			flags.cusps = false;
			flags.fissures = false;
			if (st === "temporary_crown") flags.crownMaterial = "pmma";
			else if (st === "veneer") flags.crownMaterial = "emax";
			continue;
		}
		if (st === "filled" || st === "done" || st === "defective_restoration") {
			flags.composite = true;
			if (st === "defective_restoration") flags.compositeCondition = "defective";
			continue;
		}
		if (st === "inlay" || st === "onlay") {
			flags.inlayOnlay = st === "onlay" ? "onlay" : "inlay";
			continue;
		}
		if (st === "caries" || st === "secondary_caries") {
			flags.caries = true;
			const targetSurfaces = layer.surfaces && layer.surfaces.length > 0 ? layer.surfaces : (tooth.surfaces ?? []);
			flags.cariesType = mapSurfacesToCariesType(tooth.toothNumber, targetSurfaces, null);
			if (st === "secondary_caries") {
				if (flags.composite) flags.compositeCondition = "defective";
				if (flags.zirconiaCrown) flags.crownCondition = "defective";
			}
			continue;
		}
		if (st === "pulpitis") {
			flags.pulp = true;
			flags.canals = true;
			if (flags.canalCondition === "vital") flags.canalCondition = "pulpitis";
			continue;
		}
		if (st === "root_canal_treated" || st === "resection") {
			flags.canals = true;
			flags.pulp = true;
			if (!flags.resorcinolFormalin && !flags.calciumHydroxide) flags.guttaPercha = true;
			if (flags.canalCondition === "vital" || flags.canalCondition === "pulpitis") flags.canalCondition = "adequate";
			continue;
		}
		if (st === "broken_file") {
			flags.canals = true;
			flags.canalCondition = "broken_file";
			continue;
		}
		if (st === "root_perforation") {
			flags.rootPerforation = true;
			continue;
		}
		if (st === "canal_ledge") {
			flags.canalLedge = true;
			continue;
		}
		if (st === "periodontitis" || st === "cyst") {
			flags.periapicalHalo = true;
			flags.periapicalCondition = st === "cyst" ? "cyst" : "granuloma";
			continue;
		}
		if (st === "resorption") {
			flags.periapicalHalo = true;
			flags.periapicalCondition = "resorption";
			flags.rootResorptionStage = flags.rootResorptionStage ?? 50;
			continue;
		}
		if (st === "calculus") {
			flags.calculus = true;
			continue;
		}
		if (st === "crack") {
			flags.crack = true;
			continue;
		}
		if (st === "vertical_root_fracture") {
			flags.rootFracture = true;
			continue;
		}
		if (st.startsWith("mobility_")) {
			const g = Number(st.slice("mobility_".length));
			if (g === 1 || g === 2 || g === 3 || g === 4) flags.mobility = g;
			continue;
		}
		if (st.startsWith("furcation_")) {
			const g = Number(st.slice("furcation_".length));
			if (g === 1 || g === 2 || g === 3) flags.furcation = g;
		}
	}
}

/** Universal multi-layer converter from live CRM ToothData to Wheeler Gate 0 flags. */
export function toothDataToGate0Flags(tooth: ToothData): Tooth46LayerFlags {
	const flags: Tooth46LayerFlags = { ...DEFAULT_TOOTH46_LAYERS };
	const clin = isPlainRecord(tooth.clinicalData) ? tooth.clinicalData : {};

	const present = applyBaseAnatomy(flags, tooth, clin);
	if (present) {
		applyCoronalRestoration(flags, tooth, clin);
		applyEndodonticStatus(flags, tooth, clin);
		applyPathologiesAndLesions(flags, tooth, clin);
	}

	applyAuxiliaryOverlays(flags, tooth, clin);
	applyConcurrentLayers(flags, tooth);

	const rawMobility = toMobilityGrade(clin.mobility ?? tooth.mobility);
	if (rawMobility !== undefined) {
		flags.mobility = rawMobility;
	}

	const rawFurcation = toFurcationGrade(
		clin.furcation ?? clin.furcationGrade ?? tooth.furcation ?? tooth.furcationGrade,
	);
	if (rawFurcation !== undefined) {
		flags.furcation = rawFurcation;
	}

	return flags;
}

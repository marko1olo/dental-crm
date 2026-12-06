import type { ToothData } from "../chart/types/toothRendererTypes";
import { isStringUnionValue } from "../../../utils/typeGuards";
import type { Tooth46LayerFlags } from "./tooth46Types";
import type {
	CariesDepth,
	CariesType,
	CrownMaterial,
	PeriapicalCondition,
	PostCoreType,
} from "./tooth46PresetTypes";

const KNOWN_CARIES_TYPES: readonly CariesType[] = [
	"class1", "class2_m", "class2_d", "class2_mo", "class2_do",
	"class2_mod", "class3", "class4", "class5", "white_spot",
];
const PERIAPICAL_CONDITIONS: readonly PeriapicalCondition[] = [
	"none", "granuloma", "cyst", "resorption",
];
const POST_CORE_TYPES: readonly PostCoreType[] = ["fiber", "cast"];

/**
 * Gate 0 — Caries Surface & Clinical Depth Domain Helpers
 * Mandate 8b <= 120 lines.
 */
export function isAnteriorTooth(toothNumber: number): boolean {
	const digit = toothNumber % 10;
	return digit >= 1 && digit <= 3;
}

export function mapRestorativeToCrownMaterial(mat?: string): CrownMaterial {
	if (mat === "pfm" || mat === "metal_ceramic" || mat === "pfm_crown") return "pfm";
	if (mat === "emax" || mat === "ceramic" || mat === "ceramic_emax") return "emax";
	if (mat === "gold") return "gold";
	if (mat === "metal" || mat === "ssc" || mat === "steel" || mat === "stainless_steel") return "metal";
	if (mat === "pmma" || mat === "composite" || mat === "temporary") return "pmma";
	return "zirconia";
}

export function mapSurfacesToCariesType(
	toothNumber: number,
	surfaces?: readonly string[] | null,
	explicitType?: string | null,
): CariesType {
	if (isStringUnionValue(explicitType, KNOWN_CARIES_TYPES)) {
		return explicitType;
	}

	const norm = (surfaces ?? [])
		.flatMap((s) => s.toUpperCase().split(""))
		.filter((c) => ["O", "I", "V", "L", "M", "D", "C"].includes(c));
	const set = new Set(norm);
	const anterior = isAnteriorTooth(toothNumber);
	const hasIncisalOrOcclusal = set.has("I") || set.has("O");

	if (set.has("V") || set.has("C")) {
		if (!hasIncisalOrOcclusal && !set.has("M") && !set.has("D")) return "class5";
	}
	if (set.has("L") && !set.has("M") && !set.has("D") && !hasIncisalOrOcclusal) return "class1";
	if (set.has("M") && set.has("D") && hasIncisalOrOcclusal) return anterior ? "class4" : "class2_mod";
	if (set.has("M") && hasIncisalOrOcclusal) return anterior ? "class4" : "class2_mo";
	if (set.has("D") && hasIncisalOrOcclusal) return anterior ? "class4" : "class2_do";
	if (set.has("M") || set.has("D")) {
		return anterior ? "class3" : (set.has("M") ? "class2_m" : "class2_d");
	}
	if (hasIncisalOrOcclusal) return anterior ? "class4" : "class1";
	if (set.has("V") || set.has("C")) return "class5";

	return anterior ? "class3" : "class1";
}

export function mapClinicalDataToCariesDepth(
	clinicalData?: Record<string, unknown> | null,
): CariesDepth {
	if (!clinicalData) return "media";
	if (clinicalData.isDestruct || clinicalData.isDestructive || clinicalData.destructive) {
		return "destructive";
	}
	const raw = String(clinicalData.cariesDepth ?? clinicalData.depth ?? "").toLowerCase();
	if (raw === "superficial" || raw === "cs" || raw === "s") return "superficial";
	if (raw === "profunda" || raw === "cp" || raw === "p") return "profunda";
	if (raw === "destructive" || raw === "cds" || raw === "ds") return "destructive";
	return "media";
}

export function mapCariesTypeToSurfaces(cariesType?: CariesType, toothNumber?: number): string[] {
	const anterior = toothNumber ? isAnteriorTooth(toothNumber) : false;
	switch (cariesType) {
		case "class1": return [anterior ? "I" : "O"];
		case "class2_m": return ["M"];
		case "class2_d": return ["D"];
		case "class2_mo": return ["M", "O"];
		case "class2_do": return ["D", "O"];
		case "class2_mod": return ["M", "O", "D"];
		case "class3": return ["M"];
		case "class4": return ["M", anterior ? "I" : "O"];
		case "class5": return ["V"];
		case "white_spot": return ["V"];
		default: return [anterior ? "I" : "O"];
	}
}

export function applyAuxiliaryOverlays(
	flags: Tooth46LayerFlags,
	tooth: ToothData,
	clin: Record<string, unknown>,
): void {
	if (tooth.periapicalLesion || clin.hasPeriapicalLesion || clin.periapicalLesion) {
		flags.periapicalHalo = true;
		const explicitPeriapical = isStringUnionValue(clin.periapicalCondition, PERIAPICAL_CONDITIONS)
			? clin.periapicalCondition
			: undefined;
		flags.periapicalCondition =
			explicitPeriapical ??
			(flags.periapicalCondition && flags.periapicalCondition !== "none"
				? flags.periapicalCondition
				: "granuloma");
	}
	if (tooth.hasPost || clin.hasPost || tooth.postType || clin.postType) {
		flags.postCore = true;
		const toothPost = isStringUnionValue(tooth.postType, POST_CORE_TYPES) ? tooth.postType : undefined;
		const clinPost = isStringUnionValue(clin.postType, POST_CORE_TYPES) ? clin.postType : undefined;
		flags.postCoreType = toothPost ?? clinPost ?? "fiber";
	}
	if (tooth.canalObturation || clin.hasTreatedCanals || clin.treatedCanals) {
		flags.canals = true;
		flags.pulp = true;
		if (tooth.canalObturation === "resorcinol_formalin" || clin.resorcinolFormalin) {
			flags.resorcinolFormalin = true;
			flags.guttaPercha = false;
		} else if (tooth.canalObturation === "calcium_hydroxide" || clin.calciumHydroxide) {
			flags.calciumHydroxide = true;
			flags.guttaPercha = false;
		} else {
			flags.guttaPercha = true;
		}
	}
	if (tooth.hasFracture || clin.hasFracture || clin.crack) flags.crack = true;
	if (clin.rootFracture || clin.verticalRootFracture) flags.rootFracture = true;
	if (clin.rootPerforation) flags.rootPerforation = true;
	if (clin.canalLedge) flags.canalLedge = true;
	if (tooth.calculus || clin.calculus || clin.hasCalculus) flags.calculus = true;
	if (tooth.rootResorption || tooth.rootResorptionStage || clin.rootResorption) {
		flags.periapicalHalo = true;
		flags.periapicalCondition = "resorption";
	}
	if (tooth.stageBadge) flags.statusBadge = tooth.stageBadge, flags.showBadge = true;
}

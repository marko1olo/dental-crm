/**
 * packages/shared/src/clinical/toothConcurrentLayers.ts
 *
 * DENTE Dental CRM — Concurrent Multi-Layer Tooth State Model (H-42 / H-49).
 *
 * Supports 4 orthogonal clinical axes per tooth:
 * - coronal_defect (caries, filling, defective restoration, crack)
 * - anatomy_endo (pulpitis, periodontitis, root canal treated, resection, broken file)
 * - prosthetic_implant (crown, temporary/planned crown, veneer, inlay, bridge, implant)
 * - periodontal (mobility, furcation, pocket, recession, gingivitis, bleeding, calculus)
 */

export type ToothClinicalLayerAxis =
	| "coronal_defect"
	| "anatomy_endo"
	| "prosthetic_implant"
	| "periodontal";

export interface ToothConcurrentLayer {
	readonly id: string;
	readonly axis: ToothClinicalLayerAxis | "exclusive";
	readonly state: string;
	readonly labelRu?: string | undefined;
	readonly surfaces?: readonly string[] | undefined;
	readonly material?: string | undefined;
	readonly colorHex?: string | undefined;
	readonly addedAt?: string | undefined;
}

export type LayerApplyMode = "stack" | "replace";

const EXCLUSIVE_STATES = new Set<string>([
	"healthy",
	"missing",
	"extracted",
	"retained",
	"impacted",
	"root",
]);

const PROSTHETIC_STATES = new Set<string>([
	"crown",
	"planned_crown",
	"temporary_crown",
	"veneer",
	"inlay",
	"onlay",
	"bridge",
	"bridge_abutment",
	"implant",
	"planned_implant",
]);

const ENDO_STATES = new Set<string>([
	"pulpitis",
	"periodontitis",
	"root_canal_treated",
	"resection",
	"cyst",
	"broken_file",
	"root_perforation",
	"canal_ledge",
]);

const PERIODONTAL_STATES = new Set<string>([
	"calculus",
	"gingivitis",
	"bleeding",
	"recession",
	"pocket",
	"periodontitis_mild",
	"periodontitis_moderate",
	"periodontitis_severe",
	"mobility",
	"resorption",
]);

export function classifyToothStateAxis(
	rawState: string,
): ToothClinicalLayerAxis | "exclusive" {
	const s = rawState.trim().toLowerCase();
	if (EXCLUSIVE_STATES.has(s)) return "exclusive";
	if (PROSTHETIC_STATES.has(s)) return "prosthetic_implant";
	if (ENDO_STATES.has(s)) return "anatomy_endo";
	if (
		PERIODONTAL_STATES.has(s) ||
		s.startsWith("mobility_") ||
		s.startsWith("furcation_")
	) {
		return "periodontal";
	}
	return "coronal_defect";
}

function normalizeLayerKey(state: string): string {
	return state.trim().toLowerCase();
}

export function buildLayerId(state: string, surfaces?: readonly string[]): string {
	const base = normalizeLayerKey(state);
	if (surfaces && surfaces.length > 0) {
		const sorted = [...surfaces].map((s) => s.trim().toUpperCase()).sort().join("");
		return `${base}:${sorted}`;
	}
	return base;
}

export function applyConcurrentLayer(
	existing: readonly ToothConcurrentLayer[],
	incomingInput: Omit<ToothConcurrentLayer, "id" | "axis"> & {
		readonly id?: string | undefined;
		readonly axis?: ToothClinicalLayerAxis | "exclusive" | undefined;
	},
	mode: LayerApplyMode = "stack",
): ToothConcurrentLayer[] {
	const axis = incomingInput.axis ?? classifyToothStateAxis(incomingInput.state);
	const normKey = normalizeLayerKey(incomingInput.state);
	const incoming: ToothConcurrentLayer = {
		id: incomingInput.id ?? buildLayerId(incomingInput.state, incomingInput.surfaces),
		axis,
		state: incomingInput.state,
		...(incomingInput.labelRu ? { labelRu: incomingInput.labelRu } : {}),
		...(incomingInput.surfaces && incomingInput.surfaces.length > 0
			? { surfaces: [...incomingInput.surfaces] }
			: {}),
		...(incomingInput.material ? { material: incomingInput.material } : {}),
		...(incomingInput.colorHex ? { colorHex: incomingInput.colorHex } : {}),
		...(incomingInput.addedAt ? { addedAt: incomingInput.addedAt } : {}),
	};

	if (normKey === "healthy") {
		return [];
	}

	if (mode === "replace") {
		return [incoming];
	}

	if (axis === "exclusive") {
		if (normKey === "missing" || normKey === "extracted") {
			return [incoming];
		}
		// Root/Retained/Impacted preserves compatible endo & periodontal layers
		const kept = existing.filter(
			(l) => l.axis === "anatomy_endo" || l.axis === "periodontal",
		);
		return [incoming, ...kept];
	}

	const next = [...existing];
	// Remove conflicting exclusive resets (e.g. Healthy/Missing) when adding an active layer
	const filtered = next.filter((l) => {
		const lk = normalizeLayerKey(l.state);
		if (lk === "healthy" || lk === "missing" || lk === "extracted") return false;
		if (axis === "prosthetic_implant" && l.axis === "prosthetic_implant") {
			// Only 1 prosthetic crown/implant/veneer/inlay base at a time
			return false;
		}
		if (normalizeLayerKey(l.state) === normKey) {
			return false;
		}
		return true;
	});

	filtered.push(incoming);
	return filtered;
}

export function removeConcurrentLayer(
	existing: readonly ToothConcurrentLayer[],
	layerIdOrState: string,
): ToothConcurrentLayer[] {
	const needle = layerIdOrState.trim().toLowerCase();
	return existing.filter(
		(l) =>
			l.id.toLowerCase() !== needle &&
			l.state.trim().toLowerCase() !== needle,
	);
}

export interface DerivedConcurrentLayersSummary {
	readonly primaryState: string;
	readonly conditions: readonly string[];
	readonly hasCrown: boolean;
	readonly hasImplant: boolean;
	readonly hasFilling: boolean;
	readonly hasCaries: boolean;
	readonly hasTreatedCanals: boolean;
	readonly periapicalLesion: boolean;
	readonly brokenFile: boolean;
	readonly calculus: boolean;
	readonly mergedSurfaces: readonly string[];
}

export function deriveToothStateFromConcurrentLayers(
	layers: readonly ToothConcurrentLayer[],
): DerivedConcurrentLayersSummary {
	if (layers.length === 0) {
		return {
			primaryState: "Healthy",
			conditions: [],
			hasCrown: false,
			hasImplant: false,
			hasFilling: false,
			hasCaries: false,
			hasTreatedCanals: false,
			periapicalLesion: false,
			brokenFile: false,
			calculus: false,
			mergedSurfaces: [],
		};
	}

	const lowerStates = layers.map((l) => normalizeLayerKey(l.state));
	const prosthetic = layers.find((l) => l.axis === "prosthetic_implant");
	const exclusive = layers.find((l) => l.axis === "exclusive");
	const coronal = layers.find((l) => l.axis === "coronal_defect");
	const endo = layers.find((l) => l.axis === "anatomy_endo");

	const primaryState =
		exclusive?.state ??
		prosthetic?.state ??
		coronal?.state ??
		endo?.state ??
		layers[0]?.state ??
		"Healthy";

	const conditions = Array.from(
		new Set(
			layers
				.map((l) => l.state)
				.filter((s) => normalizeLayerKey(s) !== normalizeLayerKey(primaryState)),
		),
	);

	const mergedSurfaces = Array.from(
		new Set(layers.flatMap((l) => (l.surfaces ? [...l.surfaces] : []))),
	);

	return {
		primaryState,
		conditions,
		hasCrown: lowerStates.some((s) =>
			s === "crown" || s === "planned_crown" || s === "temporary_crown" || s === "bridge" || s === "bridge_abutment",
		),
		hasImplant: lowerStates.some((s) => s === "implant" || s === "planned_implant"),
		hasFilling: lowerStates.some((s) => s === "filled" || s === "filling" || s === "inlay" || s === "onlay"),
		hasCaries: lowerStates.some((s) => s === "caries" || s === "defective_restoration"),
		hasTreatedCanals: lowerStates.some((s) => s === "root_canal_treated" || s === "resection"),
		periapicalLesion: lowerStates.some((s) => s === "periodontitis" || s === "cyst"),
		brokenFile: lowerStates.some((s) => s === "broken_file"),
		calculus: lowerStates.some((s) => s === "calculus"),
		mergedSurfaces,
	};
}

function isLayerRecord(item: unknown): item is ToothConcurrentLayer {
	return (
		typeof item === "object" &&
		item !== null &&
		typeof Reflect.get(item, "state") === "string"
	);
}

export function extractConcurrentLayersFromTooth(tooth: {
	readonly state?: string | undefined;
	readonly surfaces?: readonly string[] | undefined;
	readonly material?: string | undefined;
	readonly concurrentLayers?: readonly ToothConcurrentLayer[] | undefined;
	readonly clinicalData?: unknown;
	readonly periapicalLesion?: boolean | undefined;
	readonly calculus?: boolean | undefined;
	readonly hasSecondaryCaries?: boolean | undefined;
}): ToothConcurrentLayer[] {
	if (Array.isArray(tooth.concurrentLayers) && tooth.concurrentLayers.length > 0) {
		return [...tooth.concurrentLayers];
	}
	const clin =
		typeof tooth.clinicalData === "object" &&
		tooth.clinicalData !== null &&
		!Array.isArray(tooth.clinicalData)
			? tooth.clinicalData
			: null;

	const rawStored = clin ? Reflect.get(clin, "concurrentLayers") : undefined;
	if (Array.isArray(rawStored) && rawStored.length > 0) {
		const valid: ToothConcurrentLayer[] = [];
		for (const item of rawStored) {
			if (!isLayerRecord(item)) continue;
			const rawAxis = Reflect.get(item, "axis");
			const axis =
				rawAxis === "coronal_defect" ||
				rawAxis === "anatomy_endo" ||
				rawAxis === "prosthetic_implant" ||
				rawAxis === "periodontal" ||
				rawAxis === "exclusive"
					? rawAxis
					: classifyToothStateAxis(item.state);
			valid.push({
				id: typeof item.id === "string" && item.id ? item.id : buildLayerId(item.state, item.surfaces),
				axis,
				state: item.state,
				...(typeof item.labelRu === "string" ? { labelRu: item.labelRu } : {}),
				...(Array.isArray(item.surfaces) ? { surfaces: item.surfaces.filter((s): s is string => typeof s === "string") } : {}),
				...(typeof item.material === "string" ? { material: item.material } : {}),
				...(typeof item.colorHex === "string" ? { colorHex: item.colorHex } : {}),
			});
		}
		if (valid.length > 0) return valid;
	}

	const layers: ToothConcurrentLayer[] = [];
	const st = typeof tooth.state === "string" ? tooth.state.trim() : "Healthy";
	if (st && st.toLowerCase() !== "healthy") {
		layers.push({
			id: buildLayerId(st, tooth.surfaces),
			axis: classifyToothStateAxis(st),
			state: st,
			...(tooth.surfaces && tooth.surfaces.length > 0 ? { surfaces: [...tooth.surfaces] } : {}),
			...(tooth.material ? { material: tooth.material } : {}),
		});
	}

	const rawConds = clin ? Reflect.get(clin, "conditions") : undefined;
	if (Array.isArray(rawConds)) {
		for (const cond of rawConds) {
			if (typeof cond !== "string" || !cond.trim()) continue;
			if (cond.toLowerCase() === st.toLowerCase()) continue;
			layers.push({
				id: buildLayerId(cond),
				axis: classifyToothStateAxis(cond),
				state: cond,
			});
		}
	}

	if (tooth.periapicalLesion && !layers.some((l) => l.state.toLowerCase() === "periodontitis" || l.state.toLowerCase() === "cyst")) {
		layers.push({
			id: buildLayerId("Periodontitis"),
			axis: "anatomy_endo",
			state: "Periodontitis",
		});
	}

	if (tooth.calculus && !layers.some((l) => l.state.toLowerCase() === "calculus")) {
		layers.push({
			id: buildLayerId("Calculus"),
			axis: "periodontal",
			state: "Calculus",
		});
	}

	if (
		(clin && Reflect.get(clin, "canalCondition") === "broken_file") &&
		!layers.some((l) => l.state.toLowerCase() === "broken_file")
	) {
		layers.push({
			id: buildLayerId("broken_file"),
			axis: "anatomy_endo",
			state: "broken_file",
		});
	}

	if (
		(tooth.hasSecondaryCaries || (clin && Reflect.get(clin, "hasSecondaryCaries") === true)) &&
		!layers.some((l) => l.state.toLowerCase() === "caries")
	) {
		const rawDefectSurfs: unknown = clin ? Reflect.get(clin, "defectSurfaces") : undefined;
		const defectSurfs = Array.isArray(rawDefectSurfs)
			? rawDefectSurfs.filter((s: unknown): s is string => typeof s === "string")
			: undefined;
		layers.push({
			id: buildLayerId("Caries", defectSurfs),
			axis: "coronal_defect",
			state: "Caries",
			...(defectSurfs && defectSurfs.length > 0 ? { surfaces: defectSurfs } : {}),
		});
	}

	return layers;
}

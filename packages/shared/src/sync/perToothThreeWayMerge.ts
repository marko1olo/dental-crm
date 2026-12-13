/**
 * Pure deterministic 3-Way Merge engine for chairside zero-loss offline synchronization (W21).
 *
 * Design invariants:
 * - Zero mutation of input snapshots (pure functions).
 * - Tooth chart granularity is strictly `(toothFdi, facet)` across 10 clinical facets.
 * - Visit diary merges independent sections and safely concatenates dual tail appends.
 * - Patient allergies and stop-factors are strictly Grow-Only Sets (UNION) — stale snapshots
 *   can never silently remove an allergy or clinical stop-factor.
 * - Treatment plan items use OR-Set semantics keyed by stable client item IDs with tombstones
 *   and delete-vs-modify review flagging.
 */

export const TOOTH_CHART_FACETS = [
	"surface_M",
	"surface_O",
	"surface_D",
	"surface_B",
	"surface_L",
	"root",
	"endo",
	"implant",
	"ortho",
	"crown",
] as const;

export type ToothChartFacet = (typeof TOOTH_CHART_FACETS)[number];

export type ToothFacetStateMap = Partial<Record<ToothChartFacet, string | null | undefined>>;

export type ToothChartSnapshot = Readonly<Record<string, ToothFacetStateMap | undefined>>;

export type MutableToothChartSnapshot = Record<string, Partial<Record<ToothChartFacet, string | null>>>;

export interface ToothChartThreeWayMergeInput {
	readonly base: ToothChartSnapshot;
	readonly local: ToothChartSnapshot;
	readonly server: ToothChartSnapshot;
}

export interface ToothFacetAutoMerge {
	readonly toothFdi: string;
	readonly facet: ToothChartFacet;
	readonly value: string | null;
	readonly source: "local" | "server";
}

export interface ToothFacetConflict {
	readonly toothFdi: string;
	readonly facet: ToothChartFacet;
	readonly baseValue: string | null;
	readonly localValue: string | null;
	readonly serverValue: string | null;
	readonly draftValue: string | null;
	readonly draftWinner: "local" | "server";
}

export interface ToothChartThreeWayMergeResult {
	readonly merged: MutableToothChartSnapshot;
	readonly autoMerged: readonly ToothFacetAutoMerge[];
	readonly conflicts: readonly ToothFacetConflict[];
	readonly hasConflicts: boolean;
}

function normalizeFacetValue(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * Assigns a deterministic clinical severity rank to a tooth facet condition.
 * Higher rank means clinically more severe / irreversible finding, preserved in the
 * conflict draft until the doctor confirms their choice.
 */
export function getClinicalToothFacetSeverity(value: string | null): number {
	if (value === null) {
		return 0;
	}
	const token = value.trim().toLowerCase();
	if (
		token === "" ||
		token === "healthy" ||
		token === "intact" ||
		token === "normal" ||
		token === "норма" ||
		token === "интактный"
	) {
		return 0;
	}
	if (
		token.includes("extract") ||
		token.includes("missing") ||
		token.includes("absent") ||
		token.includes("удален") ||
		token.includes("удалён") ||
		token.includes("отсутств")
	) {
		return 100;
	}
	if (token.includes("implant") || token.includes("имплант")) {
		return 90;
	}
	if (
		token.includes("root_remnant") ||
		token.includes("fracture") ||
		token.includes("perforation") ||
		token.includes("перелом") ||
		token.includes("остаток корня") ||
		token.includes("radix")
	) {
		return 85;
	}
	if (
		token.includes("periodontit") ||
		token.includes("cyst") ||
		token.includes("granuloma") ||
		token.includes("периодонтит") ||
		token.includes("киста")
	) {
		return 80;
	}
	if (
		token.includes("pulpit") ||
		token.includes("endo") ||
		token.includes("canal") ||
		token.includes("пульпит") ||
		token.includes("эндо")
	) {
		return 70;
	}
	if (
		token.includes("crown") ||
		token.includes("bridge") ||
		token.includes("veneer") ||
		token.includes("inlay") ||
		token.includes("коронк") ||
		token.includes("мост") ||
		token.includes("винир") ||
		token.includes("вкладк")
	) {
		return 60;
	}
	if (
		token.includes("deep_caries") ||
		token.includes("secondary_caries") ||
		token.includes("глубок") ||
		token.includes("вторичн")
	) {
		return 55;
	}
	if (token.includes("caries") || token.includes("кариес")) {
		return 50;
	}
	if (
		token.includes("filling") ||
		token.includes("restoration") ||
		token.includes("пломб") ||
		token.includes("реставрац")
	) {
		return 40;
	}
	if (
		token.includes("chip") ||
		token.includes("wedge") ||
		token.includes("sealant") ||
		token.includes("скол") ||
		token.includes("клиновид") ||
		token.includes("герметиз")
	) {
		return 30;
	}
	if (
		token.includes("ortho") ||
		token.includes("bracket") ||
		token.includes("retainer") ||
		token.includes("брекет") ||
		token.includes("ретейнер")
	) {
		return 25;
	}
	return 20;
}

export function mergeToothChartThreeWay(
	input: ToothChartThreeWayMergeInput,
): ToothChartThreeWayMergeResult {
	const toothIdsSet = new Set<string>();
	for (const key of Object.keys(input.base)) toothIdsSet.add(key);
	for (const key of Object.keys(input.local)) toothIdsSet.add(key);
	for (const key of Object.keys(input.server)) toothIdsSet.add(key);

	const sortedToothIds = Array.from(toothIdsSet).sort((a, b) => a.localeCompare(b));
	const merged: MutableToothChartSnapshot = {};
	const autoMerged: ToothFacetAutoMerge[] = [];
	const conflicts: ToothFacetConflict[] = [];

	for (const toothFdi of sortedToothIds) {
		const baseTooth = input.base[toothFdi];
		const localTooth = input.local[toothFdi];
		const serverTooth = input.server[toothFdi];
		const mergedTooth: Partial<Record<ToothChartFacet, string | null>> = {};

		for (const facet of TOOTH_CHART_FACETS) {
			const hasAnyKey =
				(baseTooth !== undefined && facet in baseTooth) ||
				(localTooth !== undefined && facet in localTooth) ||
				(serverTooth !== undefined && facet in serverTooth);
			if (!hasAnyKey) {
				continue;
			}

			const baseVal = normalizeFacetValue(baseTooth?.[facet]);
			const localVal = normalizeFacetValue(localTooth?.[facet]);
			const serverVal = normalizeFacetValue(serverTooth?.[facet]);

			if (localVal === serverVal) {
				if (localVal !== null) {
					mergedTooth[facet] = localVal;
				}
				continue;
			}

			if (localVal === baseVal) {
				if (serverVal !== null) {
					mergedTooth[facet] = serverVal;
				} else {
					mergedTooth[facet] = null;
				}
				autoMerged.push({
					toothFdi,
					facet,
					value: serverVal,
					source: "server",
				});
				continue;
			}

			if (serverVal === baseVal) {
				if (localVal !== null) {
					mergedTooth[facet] = localVal;
				} else {
					mergedTooth[facet] = null;
				}
				autoMerged.push({
					toothFdi,
					facet,
					value: localVal,
					source: "local",
				});
				continue;
			}

			const localRank = getClinicalToothFacetSeverity(localVal);
			const serverRank = getClinicalToothFacetSeverity(serverVal);
			const draftWinner: "local" | "server" = serverRank > localRank ? "server" : "local";
			const draftValue = draftWinner === "server" ? serverVal : localVal;

			mergedTooth[facet] = draftValue;
			conflicts.push({
				toothFdi,
				facet,
				baseValue: baseVal,
				localValue: localVal,
				serverValue: serverVal,
				draftValue,
				draftWinner,
			});
		}

		if (Object.keys(mergedTooth).length > 0) {
			merged[toothFdi] = mergedTooth;
		}
	}

	return {
		merged,
		autoMerged,
		conflicts,
		hasConflicts: conflicts.length > 0,
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Visit Diary Per-Section 3-Way Merge
// ─────────────────────────────────────────────────────────────────────────────

export const VISIT_DIARY_SECTIONS = [
	"complaints",
	"anamnesis",
	"statusLocalis",
	"treatmentNotes",
	"recommendations",
] as const;

export type VisitDiarySectionKey = (typeof VISIT_DIARY_SECTIONS)[number];

export type VisitDiarySnapshot = Partial<Record<VisitDiarySectionKey, string | null | undefined>>;

export type MergedVisitDiary = Record<VisitDiarySectionKey, string>;

export interface VisitDiaryThreeWayMergeInput {
	readonly base: VisitDiarySnapshot;
	readonly local: VisitDiarySnapshot;
	readonly server: VisitDiarySnapshot;
	readonly nowLabel?: string | undefined;
}

export interface VisitDiaryAutoMerge {
	readonly section: VisitDiarySectionKey;
	readonly kind: "local_only" | "server_only" | "append_concatenated";
	readonly value: string;
}

export interface VisitDiarySectionConflict {
	readonly section: VisitDiarySectionKey;
	readonly baseText: string;
	readonly localText: string;
	readonly serverText: string;
	readonly combinedPreview: string;
}

export interface VisitDiaryThreeWayMergeResult {
	readonly merged: MergedVisitDiary;
	readonly autoMerged: readonly VisitDiaryAutoMerge[];
	readonly conflicts: readonly VisitDiarySectionConflict[];
	readonly hasConflicts: boolean;
}

function normalizeDiaryText(raw: string | null | undefined): string {
	return typeof raw === "string" ? raw.replace(/\r\n/g, "\n") : "";
}

function formatAppendStamp(nowLabel?: string): string {
	const trimmed = nowLabel?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : "сейчас";
}

function extractTailAfterBase(fullText: string, baseTrimmed: string): string | null {
	if (baseTrimmed.length === 0) {
		return fullText.trim();
	}
	const fullTrimmedStart = fullText.trimStart();
	if (!fullTrimmedStart.startsWith(baseTrimmed)) {
		return null;
	}
	return fullTrimmedStart.slice(baseTrimmed.length).trim();
}

export function mergeVisitDiaryThreeWay(
	input: VisitDiaryThreeWayMergeInput,
): VisitDiaryThreeWayMergeResult {
	const stamp = formatAppendStamp(input.nowLabel);
	const merged: MergedVisitDiary = {
		complaints: "",
		anamnesis: "",
		statusLocalis: "",
		treatmentNotes: "",
		recommendations: "",
	};
	const autoMerged: VisitDiaryAutoMerge[] = [];
	const conflicts: VisitDiarySectionConflict[] = [];

	for (const section of VISIT_DIARY_SECTIONS) {
		const baseText = normalizeDiaryText(input.base[section]);
		const localText = normalizeDiaryText(input.local[section]);
		const serverText = normalizeDiaryText(input.server[section]);

		if (localText === serverText) {
			merged[section] = localText;
			continue;
		}
		if (localText === baseText) {
			merged[section] = serverText;
			autoMerged.push({ section, kind: "server_only", value: serverText });
			continue;
		}
		if (serverText === baseText) {
			merged[section] = localText;
			autoMerged.push({ section, kind: "local_only", value: localText });
			continue;
		}

		const baseTrimmed = baseText.trim();
		const localTail = extractTailAfterBase(localText, baseTrimmed);
		const serverTail = extractTailAfterBase(serverText, baseTrimmed);

		if (localTail !== null && serverTail !== null) {
			let concatenated: string;
			if (localTail.length === 0) {
				concatenated = serverText;
			} else if (serverTail.length === 0) {
				concatenated = localText;
			} else if (localTail === serverTail) {
				concatenated = baseTrimmed.length > 0 ? `${baseTrimmed}\n${localTail}` : localTail;
			} else {
				const prefixPart = baseTrimmed.length > 0 ? `${baseTrimmed}\n` : "";
				concatenated = `${prefixPart}${serverTail}\n[Дополнение · ${stamp}]\n${localTail}`;
			}
			merged[section] = concatenated;
			autoMerged.push({
				section,
				kind: "append_concatenated",
				value: concatenated,
			});
			continue;
		}

		const combinedPreview = `${serverText.trim()}\n[Дополнение · ${stamp}]\n${localText.trim()}`.trim();
		merged[section] = combinedPreview;
		conflicts.push({
			section,
			baseText,
			localText,
			serverText,
			combinedPreview,
		});
	}

	return {
		merged,
		autoMerged,
		conflicts,
		hasConflicts: conflicts.length > 0,
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Patient Clinical Safety & Contact Field-Level 3-Way Merge
//    (Allergies & Stop-Factors are strictly Grow-Only Sets)
// ─────────────────────────────────────────────────────────────────────────────

export const PATIENT_SCALAR_FIELDS = [
	"fullName",
	"phone",
	"email",
	"address",
	"birthDate",
	"preferredLocale",
	"notes",
] as const;

export type PatientScalarFieldKey = (typeof PATIENT_SCALAR_FIELDS)[number];

export interface PatientClinicalSafetySnapshot {
	readonly fullName?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly email?: string | null | undefined;
	readonly address?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly preferredLocale?: string | null | undefined;
	readonly notes?: string | null | undefined;
	readonly allergies?: readonly string[] | undefined;
	readonly stopFactors?: readonly string[] | undefined;
}

export interface MergedPatientClinicalSafety {
	readonly fullName: string | null;
	readonly phone: string | null;
	readonly email: string | null;
	readonly address: string | null;
	readonly birthDate: string | null;
	readonly preferredLocale: string | null;
	readonly notes: string | null;
	readonly allergies: readonly string[];
	readonly stopFactors: readonly string[];
}

export interface PatientFieldConflict {
	readonly field: PatientScalarFieldKey;
	readonly baseValue: string | null;
	readonly localValue: string | null;
	readonly serverValue: string | null;
	readonly draftValue: string | null;
}

export interface PatientClinicalSafetyMergeInput {
	readonly base: PatientClinicalSafetySnapshot;
	readonly local: PatientClinicalSafetySnapshot;
	readonly server: PatientClinicalSafetySnapshot;
}

export interface PatientClinicalSafetyMergeResult {
	readonly merged: MergedPatientClinicalSafety;
	readonly autoMergedFields: readonly PatientScalarFieldKey[];
	readonly conflicts: readonly PatientFieldConflict[];
	readonly preservedAllergiesFromUnion: readonly string[];
	readonly preservedStopFactorsFromUnion: readonly string[];
	readonly hasConflicts: boolean;
}

function normalizeOptionalScalar(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function unionClinicalSafetySet(
	baseItems: readonly string[] | undefined,
	localItems: readonly string[] | undefined,
	serverItems: readonly string[] | undefined,
): { readonly union: string[]; readonly preservedFromOutsideLocal: string[] } {
	const seenNormalized = new Set<string>();
	const localNormalized = new Set<string>();
	const union: string[] = [];
	const preservedFromOutsideLocal: string[] = [];

	for (const item of localItems ?? []) {
		const clean = item.trim();
		if (clean.length > 0) {
			localNormalized.add(clean.toLowerCase());
		}
	}

	const pushUnique = (items: readonly string[] | undefined, trackOutsideLocal: boolean) => {
		for (const raw of items ?? []) {
			const clean = raw.trim();
			if (clean.length === 0) continue;
			const key = clean.toLowerCase();
			if (!seenNormalized.has(key)) {
				seenNormalized.add(key);
				union.push(clean);
				if (trackOutsideLocal && !localNormalized.has(key)) {
					preservedFromOutsideLocal.push(clean);
				}
			}
		}
	};

	// Order: base -> server -> local preserves clinical history stably while guaranteeing UNION.
	pushUnique(baseItems, true);
	pushUnique(serverItems, true);
	pushUnique(localItems, false);

	return { union, preservedFromOutsideLocal };
}

export function mergePatientClinicalSafetyThreeWay(
	input: PatientClinicalSafetyMergeInput,
): PatientClinicalSafetyMergeResult {
	const scalarResult: Record<PatientScalarFieldKey, string | null> = {
		fullName: null,
		phone: null,
		email: null,
		address: null,
		birthDate: null,
		preferredLocale: null,
		notes: null,
	};
	const autoMergedFields: PatientScalarFieldKey[] = [];
	const conflicts: PatientFieldConflict[] = [];

	for (const field of PATIENT_SCALAR_FIELDS) {
		const baseVal = normalizeOptionalScalar(input.base[field]);
		const localVal = normalizeOptionalScalar(input.local[field]);
		const serverVal = normalizeOptionalScalar(input.server[field]);

		if (localVal === serverVal) {
			scalarResult[field] = localVal;
			continue;
		}
		if (localVal === baseVal) {
			scalarResult[field] = serverVal;
			autoMergedFields.push(field);
			continue;
		}
		if (serverVal === baseVal) {
			scalarResult[field] = localVal;
			autoMergedFields.push(field);
			continue;
		}

		// Both sides changed the same scalar field to different values.
		scalarResult[field] = localVal;
		conflicts.push({
			field,
			baseValue: baseVal,
			localValue: localVal,
			serverValue: serverVal,
			draftValue: localVal,
		});
	}

	const allergiesUnion = unionClinicalSafetySet(
		input.base.allergies,
		input.local.allergies,
		input.server.allergies,
	);
	const stopFactorsUnion = unionClinicalSafetySet(
		input.base.stopFactors,
		input.local.stopFactors,
		input.server.stopFactors,
	);

	return {
		merged: {
			...scalarResult,
			allergies: allergiesUnion.union,
			stopFactors: stopFactorsUnion.union,
		},
		autoMergedFields,
		conflicts,
		preservedAllergiesFromUnion: allergiesUnion.preservedFromOutsideLocal,
		preservedStopFactorsFromUnion: stopFactorsUnion.preservedFromOutsideLocal,
		hasConflicts: conflicts.length > 0,
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Treatment Plan Items OR-Set 3-Way Merge (with deletion markers)
// ─────────────────────────────────────────────────────────────────────────────

export interface TreatmentPlanMergeItem {
	readonly id: string;
	readonly title: string;
	readonly toothFdi?: string | null | undefined;
	readonly serviceCode?: string | null | undefined;
	readonly priceKopecks: number | bigint;
	readonly quantity: number;
	readonly status?: string | undefined;
	readonly notes?: string | null | undefined;
	readonly needsDoctorReview?: boolean | undefined;
}

export interface TreatmentPlanItemsThreeWayMergeInput {
	readonly base: readonly TreatmentPlanMergeItem[];
	readonly local: readonly TreatmentPlanMergeItem[];
	readonly server: readonly TreatmentPlanMergeItem[];
	readonly tombstones?: ReadonlySet<string> | readonly string[] | undefined;
}

export interface TreatmentPlanItemConflict {
	readonly itemId: string;
	readonly kind: "delete_vs_modify" | "concurrent_field_edit";
	readonly deletedBy?: "local" | "server" | undefined;
	readonly changedFields: readonly string[];
	readonly localItem: TreatmentPlanMergeItem | null;
	readonly serverItem: TreatmentPlanMergeItem | null;
}

export interface TreatmentPlanItemsThreeWayMergeResult {
	readonly merged: readonly TreatmentPlanMergeItem[];
	readonly addedIds: readonly string[];
	readonly removedIds: readonly string[];
	readonly reviewRequiredIds: readonly string[];
	readonly conflicts: readonly TreatmentPlanItemConflict[];
	readonly hasConflicts: boolean;
}

const PLAN_ITEM_COMPARE_FIELDS = [
	"title",
	"toothFdi",
	"serviceCode",
	"priceKopecks",
	"quantity",
	"status",
	"notes",
] as const;

type PlanItemCompareField = (typeof PLAN_ITEM_COMPARE_FIELDS)[number];

function serializePlanFieldValue(value: unknown): string {
	if (value === undefined || value === null) {
		return "";
	}
	if (typeof value === "bigint") {
		return value.toString();
	}
	if (typeof value === "string") {
		return value.trim();
	}
	return String(value);
}

function getPlanField(item: TreatmentPlanMergeItem, field: PlanItemCompareField): unknown {
	return item[field];
}

function diffPlanItemFields(
	a: TreatmentPlanMergeItem,
	b: TreatmentPlanMergeItem,
): PlanItemCompareField[] {
	const changed: PlanItemCompareField[] = [];
	for (const field of PLAN_ITEM_COMPARE_FIELDS) {
		if (serializePlanFieldValue(getPlanField(a, field)) !== serializePlanFieldValue(getPlanField(b, field))) {
			changed.push(field);
		}
	}
	return changed;
}

function clonePlanItem(
	item: TreatmentPlanMergeItem,
	needsDoctorReview?: boolean,
): TreatmentPlanMergeItem {
	return {
		id: item.id,
		title: item.title,
		...(item.toothFdi !== undefined ? { toothFdi: item.toothFdi } : {}),
		...(item.serviceCode !== undefined ? { serviceCode: item.serviceCode } : {}),
		priceKopecks: item.priceKopecks,
		quantity: item.quantity,
		...(item.status !== undefined ? { status: item.status } : {}),
		...(item.notes !== undefined ? { notes: item.notes } : {}),
		...(needsDoctorReview !== undefined
			? { needsDoctorReview }
			: item.needsDoctorReview !== undefined
				? { needsDoctorReview: item.needsDoctorReview }
				: {}),
	};
}

export function mergeTreatmentPlanItemsThreeWay(
	input: TreatmentPlanItemsThreeWayMergeInput,
): TreatmentPlanItemsThreeWayMergeResult {
	const tombstoneSet = new Set<string>(
		input.tombstones instanceof Set ? Array.from(input.tombstones) : (input.tombstones ?? []),
	);

	const baseMap = new Map<string, TreatmentPlanMergeItem>();
	const localMap = new Map<string, TreatmentPlanMergeItem>();
	const serverMap = new Map<string, TreatmentPlanMergeItem>();
	const orderedIds: string[] = [];
	const seenIds = new Set<string>();

	const registerOrder = (items: readonly TreatmentPlanMergeItem[], target: Map<string, TreatmentPlanMergeItem>) => {
		for (const item of items) {
			target.set(item.id, item);
			if (!seenIds.has(item.id)) {
				seenIds.add(item.id);
				orderedIds.push(item.id);
			}
		}
	};

	registerOrder(input.server, serverMap);
	registerOrder(input.local, localMap);
	registerOrder(input.base, baseMap);

	const merged: TreatmentPlanMergeItem[] = [];
	const addedIds: string[] = [];
	const removedIds: string[] = [];
	const reviewRequiredIds: string[] = [];
	const conflicts: TreatmentPlanItemConflict[] = [];

	for (const id of orderedIds) {
		const baseItem = baseMap.get(id);
		const localItem = localMap.get(id);
		const serverItem = serverMap.get(id);
		const hasExplicitTombstone = tombstoneSet.has(id);

		// Case A: Added on only one side (not in base)
		if (!baseItem) {
			if (hasExplicitTombstone) {
				removedIds.push(id);
				continue;
			}
			if (localItem && !serverItem) {
				merged.push(clonePlanItem(localItem));
				addedIds.push(id);
				continue;
			}
			if (serverItem && !localItem) {
				merged.push(clonePlanItem(serverItem));
				addedIds.push(id);
				continue;
			}
		}

		// Case B: Deleted on server (or explicit tombstone while missing on server)
		const deletedOnServer =
			(baseItem !== undefined && !serverItem) || (hasExplicitTombstone && !serverItem);
		const deletedOnLocal = baseItem !== undefined && !localItem;

		if (deletedOnServer && deletedOnLocal) {
			removedIds.push(id);
			continue;
		}

		if (deletedOnServer && localItem) {
			const changedByLocal = baseItem ? diffPlanItemFields(baseItem, localItem) : [];
			if (changedByLocal.length === 0) {
				removedIds.push(id);
			} else {
				merged.push(clonePlanItem(localItem, true));
				reviewRequiredIds.push(id);
				conflicts.push({
					itemId: id,
					kind: "delete_vs_modify",
					deletedBy: "server",
					changedFields: changedByLocal,
					localItem: clonePlanItem(localItem),
					serverItem: null,
				});
			}
			continue;
		}

		if (deletedOnLocal && serverItem) {
			const changedByServer = baseItem ? diffPlanItemFields(baseItem, serverItem) : [];
			if (changedByServer.length === 0 || hasExplicitTombstone) {
				if (changedByServer.length === 0) {
					removedIds.push(id);
				} else {
					merged.push(clonePlanItem(serverItem, true));
					reviewRequiredIds.push(id);
					conflicts.push({
						itemId: id,
						kind: "delete_vs_modify",
						deletedBy: "local",
						changedFields: changedByServer,
						localItem: null,
						serverItem: clonePlanItem(serverItem),
					});
				}
			} else {
				merged.push(clonePlanItem(serverItem, true));
				reviewRequiredIds.push(id);
				conflicts.push({
					itemId: id,
					kind: "delete_vs_modify",
					deletedBy: "local",
					changedFields: changedByServer,
					localItem: null,
					serverItem: clonePlanItem(serverItem),
				});
			}
			continue;
		}

		// Case C: Explicit tombstone even if both snapshots still hold copies
		if (hasExplicitTombstone) {
			const localChanged = baseItem && localItem ? diffPlanItemFields(baseItem, localItem) : [];
			const serverChanged = baseItem && serverItem ? diffPlanItemFields(baseItem, serverItem) : [];
			const combinedChanges = Array.from(new Set([...localChanged, ...serverChanged]));
			if (combinedChanges.length === 0) {
				removedIds.push(id);
			} else {
				const preserved = localChanged.length > 0 && localItem ? localItem : serverItem;
				if (preserved) {
					merged.push(clonePlanItem(preserved, true));
					reviewRequiredIds.push(id);
					conflicts.push({
						itemId: id,
						kind: "delete_vs_modify",
						deletedBy: localChanged.length > 0 ? "server" : "local",
						changedFields: combinedChanges,
						localItem: localItem ? clonePlanItem(localItem) : null,
						serverItem: serverItem ? clonePlanItem(serverItem) : null,
					});
				}
			}
			continue;
		}

		// Case D: Present on both sides — field-level 3-way merge
		if (localItem && serverItem) {
			const conflictingFields: string[] = [];
			const pickField = <K extends PlanItemCompareField>(
				field: K,
			): TreatmentPlanMergeItem[K] => {
				const baseStr = baseItem ? serializePlanFieldValue(baseItem[field]) : "";
				const localStr = serializePlanFieldValue(localItem[field]);
				const serverStr = serializePlanFieldValue(serverItem[field]);

				if (localStr === serverStr) {
					return localItem[field];
				}
				if (baseItem && localStr === baseStr) {
					return serverItem[field];
				}
				if (baseItem && serverStr === baseStr) {
					return localItem[field];
				}
				conflictingFields.push(field);
				return localItem[field];
			};

			const mergedTitle = pickField("title");
			const mergedToothFdi = pickField("toothFdi");
			const mergedServiceCode = pickField("serviceCode");
			const mergedPriceKopecks = pickField("priceKopecks");
			const mergedQuantity = pickField("quantity");
			const mergedStatus = pickField("status");
			const mergedNotes = pickField("notes");

			const needsReview = conflictingFields.length > 0;
			const mergedItem: TreatmentPlanMergeItem = {
				id,
				title: mergedTitle,
				...(mergedToothFdi !== undefined ? { toothFdi: mergedToothFdi } : {}),
				...(mergedServiceCode !== undefined ? { serviceCode: mergedServiceCode } : {}),
				priceKopecks: mergedPriceKopecks,
				quantity: mergedQuantity,
				...(mergedStatus !== undefined ? { status: mergedStatus } : {}),
				...(mergedNotes !== undefined ? { notes: mergedNotes } : {}),
				...(needsReview ? { needsDoctorReview: true } : {}),
			};
			merged.push(mergedItem);

			if (needsReview) {
				reviewRequiredIds.push(id);
				conflicts.push({
					itemId: id,
					kind: "concurrent_field_edit",
					changedFields: conflictingFields,
					localItem: clonePlanItem(localItem),
					serverItem: clonePlanItem(serverItem),
				});
			}
		}
	}

	return {
		merged,
		addedIds,
		removedIds,
		reviewRequiredIds,
		conflicts,
		hasConflicts: conflicts.length > 0,
	};
}

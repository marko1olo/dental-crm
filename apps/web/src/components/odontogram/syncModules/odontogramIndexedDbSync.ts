/**
 * apps/web/src/components/odontogram/syncModules/odontogramIndexedDbSync.ts
 *
 * DENTE Dental CRM — Instant IndexedDB L2 Odontogram Persistence Engine.
 * Provides zero-latency write to IndexedDB L2 alongside memory/localStorage tier
 * to eliminate data loss upon browser crashes or forced tab closes (Mandate 8e).
 */

import {
	applyConcurrentLayer,
	deriveToothStateFromConcurrentLayers,
	extractConcurrentLayersFromTooth,
	type SupernumeraryAnchor,
	type ToothConcurrentLayer,
} from "@dental/shared";
import type { ToothData, ToothState } from "../ToothChart";
import {
	loadStoredTeethData,
	saveStoredTeethData,
} from "../odontogramStorage";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { ODONTOGRAM_CACHE_STORE_NAME } from "../../../services/offline/storage/constants";
import {
	isIndexedDbAvailable,
	openOfflineOutboxDb,
} from "../../../services/offline/storage/idbDatabase";
import { logger } from "../../../utils/logger";
import { isRecordKey } from "../../../utils/typeGuards";

const VALID_TOOTH_STATE_MAP: Record<ToothState, ToothState> = {
	Healthy: "Healthy",
	Caries: "Caries",
	Pulpitis: "Pulpitis",
	Periodontitis: "Periodontitis",
	Filled: "Filled",
	Crown: "Crown",
	Planned_Crown: "Planned_Crown",
	Implant: "Implant",
	Planned_Implant: "Planned_Implant",
	Missing: "Missing",
	Retained: "Retained",
	Root: "Root",
	Temporary_Crown: "Temporary_Crown",
	Veneer: "Veneer",
	Inlay: "Inlay",
	Primary: "Primary",
	Resection: "Resection",
	Gingivitis: "Gingivitis",
	Periodontitis_Mild: "Periodontitis_Mild",
	Periodontitis_Moderate: "Periodontitis_Moderate",
	Periodontitis_Severe: "Periodontitis_Severe",
	Mobility_1: "Mobility_1",
	Mobility_2: "Mobility_2",
	Mobility_3: "Mobility_3",
	Mobility_I: "Mobility_I",
	Mobility_II: "Mobility_II",
	Mobility_III: "Mobility_III",
	Mobility_IV: "Mobility_IV",
	Furcation_1: "Furcation_1",
	Furcation_2: "Furcation_2",
	Furcation_3: "Furcation_3",
	Furcation_I: "Furcation_I",
	Furcation_II: "Furcation_II",
	Furcation_III: "Furcation_III",
	Root_Canal_Treated: "Root_Canal_Treated",
	Bridge: "Bridge",
	Bridge_Abutment: "Bridge_Abutment",
	Extracted: "Extracted",
	Impacted: "Impacted",
	Calculus: "Calculus",
	Bleeding: "Bleeding",
	Recession: "Recession",
	Pocket: "Pocket",
	Defective_Restoration: "Defective_Restoration",
};

const LOWERCASE_TOOTH_STATE_ALIASES: Record<string, ToothState> = {
	healthy: "Healthy",
	caries: "Caries",
	pulpitis: "Pulpitis",
	periodontitis: "Periodontitis",
	filled: "Filled",
	crown: "Crown",
	planned_crown: "Planned_Crown",
	implant: "Implant",
	planned_implant: "Planned_Implant",
	missing: "Missing",
	retained: "Retained",
	root: "Root",
	defective_restoration: "Defective_Restoration",
	root_canal_treated: "Root_Canal_Treated",
	bridge: "Bridge",
	veneer: "Veneer",
	inlay: "Inlay",
	calculus: "Calculus",
};

export function parseToothStateValue(value: unknown): ToothState | null {
	if (typeof value !== "string") return null;
	if (isRecordKey(value, VALID_TOOTH_STATE_MAP)) {
		return VALID_TOOTH_STATE_MAP[value];
	}
	const lower = value.toLowerCase();
	return LOWERCASE_TOOTH_STATE_ALIASES[lower] ?? null;
}

export function parseToothDataRecord(raw: unknown): ToothData | null {
	if (!isPlainRecord(raw)) return null;
	if (typeof raw.toothNumber !== "number" || !Number.isFinite(raw.toothNumber)) return null;
	const state = parseToothStateValue(raw.state);
	if (!state) return null;
	const surfaces = Array.isArray(raw.surfaces)
		? raw.surfaces.filter((s): s is string => typeof s === "string")
		: undefined;
	return {
		toothNumber: raw.toothNumber,
		state,
		...(surfaces ? { surfaces } : {}),
		...(typeof raw.notes === "string" ? { notes: raw.notes } : {}),
		...(isPlainRecord(raw.clinicalData) ? { clinicalData: raw.clinicalData } : {}),
		...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
		...(typeof raw.diagnosis === "string" ? { diagnosis: raw.diagnosis } : {}),
		...(typeof raw.hasSecondaryCaries === "boolean"
			? { hasSecondaryCaries: raw.hasSecondaryCaries }
			: {}),
		...(typeof raw.secondaryCariesUnderFilling === "boolean"
			? { secondaryCariesUnderFilling: raw.secondaryCariesUnderFilling }
			: {}),
		...(typeof raw.periapicalLesion === "boolean"
			? { periapicalLesion: raw.periapicalLesion }
			: {}),
		...(typeof raw.calculus === "boolean" ? { calculus: raw.calculus } : {}),
		...(typeof raw.material === "string" ? { material: raw.material as ToothData["material"] } : {}),
		...(Array.isArray(raw.concurrentLayers)
			? { concurrentLayers: raw.concurrentLayers as ToothConcurrentLayer[] }
			: {}),
	};
}

const STORE_NAME = ODONTOGRAM_CACHE_STORE_NAME;

async function getIndexedDb(): Promise<IDBDatabase | null> {
	if (!isIndexedDbAvailable()) {
		return null;
	}
	try {
		return await openOfflineOutboxDb();
	} catch (err) {
		logger.error("[IndexedDB Odontogram] Failed to open unified outbox database", err);
		return null;
	}
}

/**
 * Direct non-blocking asynchronous write to IndexedDB L2.
 */
export async function saveToothStatesToIndexedDb(
	patientId: string,
	states: ToothData[],
): Promise<void> {
	if (!patientId) return;
	try {
		const db = await getIndexedDb();
		if (!db) return;
		const nowMs = Date.now();
		const tx = db.transaction(STORE_NAME, "readwrite");
		const store = tx.objectStore(STORE_NAME);
		store.put({
			patientId,
			teeth: states,
			states,
			adultMode: true,
			cachedAt: new Date(nowMs).toISOString(),
			cachedAtMs: nowMs,
			savedAt: new Date(nowMs).toISOString(),
		});
	} catch (err) {
		logger.error("[IndexedDB Odontogram] write failure", err);
	}
}

/**
 * Reads tooth states from IndexedDB L2.
 */
export async function loadToothStatesFromIndexedDb(
	patientId: string,
): Promise<ToothData[] | null> {
	if (!patientId) return null;
	try {
		const db = await getIndexedDb();
		if (!db) return null;
		return new Promise((resolve) => {
			const tx = db.transaction(STORE_NAME, "readonly");
			const store = tx.objectStore(STORE_NAME);
			const req = store.get(patientId);
			req.onsuccess = () => {
				const res: unknown = req.result;
				const rawList = isPlainRecord(res)
					? Array.isArray(res.states) && res.states.length > 0
						? res.states
						: Array.isArray(res.teeth) && res.teeth.length > 0
							? res.teeth
							: null
					: null;
				if (!rawList) {
					resolve(null);
					return;
				}
				const resolved = rawList
					.map(parseToothDataRecord)
					.filter((item): item is ToothData => item !== null);
				resolve(resolved.length > 0 ? resolved : null);
			};
			req.onerror = () => resolve(null);
		});
	} catch (err: unknown) {
		logger.warn("[IDB Odontogram] Failed to read tooth states from local store:", err);
		return null;
	}
}

/**
 * Two-tier synchronous and asynchronous local persistence.
 * Immediately saves to in-memory/localStorage cache, and queues IndexedDB L2 commit.
 */
export function persistTeethLocally(
	patientId: string,
	states: ToothData[],
	immediate = false,
): void {
	if (!patientId) return;
	saveStoredTeethData(patientId, states, immediate);
	void saveToothStatesToIndexedDb(patientId, states);
}

/**
 * Loads teeth from available local storage tiers (Memory -> LocalStorage -> Synchronous return).
 */
export function loadTeethFromLocalCache(patientId: string): ToothData[] | null {
	return loadStoredTeethData(patientId);
}

/**
 * Conflict resolution: merges incoming server tooth states with local cache,
 * respecting the latest updatedAt timestamp and preserving local optimistic surfaces.
 */
export function mergeTeethWithLocalCache(
	baseTeeth: ToothData[],
	incoming: ToothData[],
): ToothData[] {
	if (incoming.length === 0) return baseTeeth;

	const merged = baseTeeth.map((cachedTooth) => {
		const found = incoming.find((inc) => inc.toothNumber === cachedTooth.toothNumber);
		if (!found) {
			return cachedTooth;
		}
		const resolvedSurfaces =
			found.surfaces && found.surfaces.length > 0
				? found.surfaces
				: cachedTooth.surfaces && cachedTooth.surfaces.length > 0
					? cachedTooth.surfaces
					: [];
		const surfacePatch = { surfaces: [...resolvedSurfaces] };

		const resolvedResorption =
			found.rootResorptionStage ??
			found.rootResorption ??
			cachedTooth.rootResorptionStage ??
			cachedTooth.rootResorption;
		const resolvedMobility = found.mobility ?? cachedTooth.mobility;
		const pediatricPatch = {
			...(resolvedResorption !== undefined ? { rootResorptionStage: resolvedResorption, rootResorption: resolvedResorption } : {}),
			...(resolvedMobility !== undefined ? { mobility: resolvedMobility } : {}),
		};

		const localTime = cachedTooth.updatedAt ? new Date(cachedTooth.updatedAt).getTime() : 0;
		const serverTime = found.updatedAt ? new Date(found.updatedAt).getTime() : 0;

		if (localTime > 0 && serverTime > 0) {
			if (localTime > serverTime) {
				return {
					...found,
					...cachedTooth,
					...surfacePatch,
					...pediatricPatch,
				};
			}
			return {
				...cachedTooth,
				...found,
				...surfacePatch,
				...pediatricPatch,
			};
		}

		if (localTime > 0 && serverTime === 0) {
			return {
				...found,
				...cachedTooth,
				...surfacePatch,
				...pediatricPatch,
			};
		}

		return {
			...cachedTooth,
			...found,
			...surfacePatch,
			...pediatricPatch,
		};
	});

	for (const item of incoming) {
		if (!merged.some((m) => m.toothNumber === item.toothNumber)) {
			merged.push(item);
		}
	}

	return merged;
}

export interface ApplyUpdatedStatesOptions {
	readonly layerMode?: "stack" | "replace" | undefined;
	readonly concurrentLayersOverride?: readonly ToothConcurrentLayer[] | undefined;
	readonly customColorHex?: string | undefined;
	readonly supernumeraryAnchor?: SupernumeraryAnchor | undefined;
	readonly dualPairActive?: boolean | undefined;
}

/**
 * Pure immutability reducer for applying tooth state and surface changes.
 * Supports Surface Union Merge (MODBL) and multi-layer concurrentLayers[] stacking.
 */
export function applyUpdatedStatesToTeeth(
	currentTeeth: ToothData[],
	toothNumbers: number[],
	state: ToothData["state"],
	surfacesOverride?: readonly string[] | undefined,
	currentActiveSurfaces: readonly string[] = [],
	options?: ApplyUpdatedStatesOptions,
): ToothData[] {
	const nowIso = new Date().toISOString();
	const layerMode = options?.layerMode;
	const explicitLayers = options?.concurrentLayersOverride;

	const applyLayersToTooth = (tooth: ToothData, incomingSurfaces: string[]): ToothData | null => {
		if (!explicitLayers && layerMode !== "stack") return null;
		const prevClin = isPlainRecord(tooth.clinicalData) ? tooth.clinicalData : {};
		const prevLayers = extractConcurrentLayersFromTooth(tooth);
		const nextLayers = explicitLayers
			? [...explicitLayers]
			: applyConcurrentLayer(
					prevLayers,
					{
						state,
						...(incomingSurfaces.length > 0 ? { surfaces: incomingSurfaces } : {}),
						...(options?.customColorHex ? { colorHex: options.customColorHex } : {}),
					},
					"stack",
				);
		const summary = deriveToothStateFromConcurrentLayers(nextLayers);
		const mergedSurfaces = Array.from(
			new Set([
				...nextLayers.flatMap((l) => (l.surfaces ? [...l.surfaces] : [])),
				...incomingSurfaces,
			]),
		);
		const nextClin: Record<string, unknown> = {
			...prevClin,
			layerMode: "stack",
			concurrentLayers: nextLayers,
			conditions: [...summary.conditions],
			baseState: summary.primaryState,
			hasCrown: summary.hasCrown,
			hasImplant: summary.hasImplant,
			hasFilling: summary.hasFilling,
			hasCaries: summary.hasCaries,
			hasTreatedCanals: summary.hasTreatedCanals,
			hasPeriapicalLesion: summary.periapicalLesion,
			periapicalLesion: summary.periapicalLesion,
			calculus: summary.calculus,
			hasCalculus: summary.calculus,
			...(summary.brokenFile ? { canalCondition: "broken_file" } : {}),
			...(options?.supernumeraryAnchor ? { supernumeraryAnchor: options.supernumeraryAnchor } : {}),
			...(options?.dualPairActive ? { dualPairActive: true } : {}),
		};
		if (!summary.brokenFile && prevClin.canalCondition === "broken_file") {
			delete nextClin.canalCondition;
		}
		return {
			...tooth,
			state: parseToothStateValue(summary.primaryState) ?? state,
			concurrentLayers: nextLayers,
			periapicalLesion: summary.periapicalLesion,
			calculus: summary.calculus,
			...(mergedSurfaces.length > 0 ? { surfaces: mergedSurfaces } : {}),
			...(options?.supernumeraryAnchor ? { supernumeraryAnchor: options.supernumeraryAnchor } : {}),
			clinicalData: nextClin,
			updatedAt: nowIso,
		};
	};

	const next: ToothData[] = currentTeeth.map((tooth) => {
		if (!toothNumbers.includes(tooth.toothNumber)) return tooth;

		const prevClin = isPlainRecord(tooth.clinicalData) ? tooth.clinicalData : {};
		let resolvedIncomingSurfaces: string[] = [];
		if (surfacesOverride !== undefined) {
			resolvedIncomingSurfaces = [...surfacesOverride];
		} else if (currentActiveSurfaces.length > 0) {
			resolvedIncomingSurfaces = [...currentActiveSurfaces];
		}

		const layeredResult = applyLayersToTooth(tooth, resolvedIncomingSurfaces);
		if (layeredResult) {
			return layeredResult;
		}

		const isPrevFilling =
			tooth.state === "Filled" ||
			String(tooth.state) === "Filling" ||
			Boolean(prevClin.hasFilling);
		const isIncomingCaries = state === "Caries";
		const isIncomingFilling = state === "Filled" || String(state) === "Filling";
		const isPrevCaries = tooth.state === "Caries" || Boolean(prevClin.hasCaries);

		// Composite state merge: Filling + Caries simultaneously
		if (isPrevFilling && isIncomingCaries && resolvedIncomingSurfaces.length > 0) {
			const prevFillSurfs = Array.isArray(prevClin.fillingSurfaces)
				? prevClin.fillingSurfaces.filter((s): s is string => typeof s === "string")
				: (tooth.surfaces ?? []);
			const mergedSurfaces = Array.from(
				new Set([...prevFillSurfs, ...resolvedIncomingSurfaces]),
			);
			const updated: ToothData = {
				...tooth,
				state: "Caries",
				surfaces: mergedSurfaces,
				clinicalData: {
					...prevClin,
					hasFilling: true,
					hasCaries: true,
					baseState: "Filled",
					fillingSurfaces: prevFillSurfs,
					defectSurfaces: resolvedIncomingSurfaces,
				},
				updatedAt: nowIso,
			};
			return updated;
		}

		if (isPrevCaries && isIncomingFilling && resolvedIncomingSurfaces.length > 0) {
			const prevCariesSurfs = Array.isArray(prevClin.defectSurfaces)
				? prevClin.defectSurfaces.filter((s): s is string => typeof s === "string")
				: (tooth.surfaces ?? []);
			const remainingCaries = prevCariesSurfs.filter(
				(s) => !resolvedIncomingSurfaces.includes(s),
			);
			const mergedSurfaces = Array.from(
				new Set([...resolvedIncomingSurfaces, ...remainingCaries]),
			);
			const updated: ToothData = {
				...tooth,
				state: remainingCaries.length > 0 ? "Caries" : "Filled",
				surfaces: mergedSurfaces,
				clinicalData: {
					...prevClin,
					hasFilling: true,
					hasCaries: remainingCaries.length > 0,
					fillingSurfaces: resolvedIncomingSurfaces,
					defectSurfaces: remainingCaries.length > 0 ? remainingCaries : undefined,
				},
				updatedAt: nowIso,
			};
			return updated;
		}

		const updated: ToothData = { ...tooth, state, updatedAt: nowIso };
		if (layerMode === "replace") {
			delete updated.concurrentLayers;
			if (isPlainRecord(updated.clinicalData)) {
				const { concurrentLayers: _cl, conditions: _cd, ...restClin } = updated.clinicalData;
				updated.clinicalData = restClin;
			}
		}
		if (options?.supernumeraryAnchor || options?.dualPairActive) {
			const baseClin = isPlainRecord(updated.clinicalData) ? updated.clinicalData : {};
			updated.clinicalData = {
				...baseClin,
				...(options.supernumeraryAnchor ? { supernumeraryAnchor: options.supernumeraryAnchor } : {}),
				...(options.dualPairActive ? { dualPairActive: true } : {}),
			};
			if (options.supernumeraryAnchor) {
				updated.supernumeraryAnchor = options.supernumeraryAnchor;
			}
		}
		if (surfacesOverride !== undefined) {
			if (surfacesOverride.length > 0) updated.surfaces = [...surfacesOverride];
			else delete updated.surfaces;
		} else if (currentActiveSurfaces.length > 0) {
			updated.surfaces = [...currentActiveSurfaces];
		} else if (state === "Healthy" || state === "Missing") {
			delete updated.surfaces;
			delete updated.concurrentLayers;
			if (isPlainRecord(updated.clinicalData)) {
				const { fillingSurfaces, defectSurfaces, hasFilling, hasCaries, concurrentLayers: _c2, conditions: _c3, ...restClin } = updated.clinicalData;
				updated.clinicalData = restClin;
			}
		} else if (tooth.surfaces && tooth.surfaces.length > 0) {
			updated.surfaces = [...tooth.surfaces];
		}
		return updated;
	});
	for (const t of toothNumbers) {
		if (next.some((tooth) => tooth.toothNumber === t)) continue;
		const newItem: ToothData = { toothNumber: t, state, updatedAt: nowIso };
		if (surfacesOverride && surfacesOverride.length > 0) newItem.surfaces = [...surfacesOverride];
		else if (currentActiveSurfaces.length > 0) newItem.surfaces = [...currentActiveSurfaces];
		if (options?.supernumeraryAnchor || options?.dualPairActive) {
			newItem.clinicalData = {
				...(options.supernumeraryAnchor ? { supernumeraryAnchor: options.supernumeraryAnchor } : {}),
				...(options.dualPairActive ? { dualPairActive: true } : {}),
			};
			if (options.supernumeraryAnchor) {
				newItem.supernumeraryAnchor = options.supernumeraryAnchor;
			}
		}
		if (layerMode === "stack" && state !== "Healthy") {
			newItem.concurrentLayers = applyConcurrentLayer([], {
				state,
				...(newItem.surfaces ? { surfaces: newItem.surfaces } : {}),
				...(options?.customColorHex ? { colorHex: options.customColorHex } : {}),
			}, "stack");
		}
		next.push(newItem);
	}
	return next;
}

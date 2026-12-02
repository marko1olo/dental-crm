/**
 * crdtDomain.ts — Consolidated Clinical & Split-Brain CRDT Resolvers (SYNC-5).
 *
 * Unifies all domain CRDT reconciliation onto the single SSOT in `crdt.ts` + `hlc.ts`:
 * - Odontogram surface-union & per-surface LWW (with HLC clock-drift clamping)
 * - Clinical Form / Medical Diary 3-way & chronological [ЭЦП] append merge
 * - Schedule appointment clinical status progression & cancellation LWW
 * - Somatic allergies / anesthesia risk safety union merge
 * - Split-brain vector reconciliation & VectorClockEngine
 */

import {
	ANESTHESIA_RISK_RANK,
	compareVectorClocks,
	incrementVectorClock,
	isSomaticSafetyFieldOrRisk,
	mergeSomaticSafetyField,
	mergeVectorClocks,
} from "./crdt.js";
import { computePayloadHash } from "./hashing.js";
import { HLC_MAX_DRIFT_MS, clampClientTimestampWithHlc, clampIsoWithHlc } from "./hlc.js";
import type { FieldConflictDetail, VectorClock } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(rec: Record<string, unknown>, key: string): string | undefined {
	const value = rec[key];
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readOptionalNumber(rec: Record<string, unknown>, key: string): number | undefined {
	const value = rec[key];
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function getAnesthesiaRiskRank(val: unknown): number {
	if (typeof val !== "string") return 0;
	const lower = val.toLowerCase().trim();
	if (lower in ANESTHESIA_RISK_RANK) {
		return ANESTHESIA_RISK_RANK[lower] ?? 0;
	}
	if (lower.includes("asa v") || lower.includes("5")) return 6;
	if (lower.includes("asa iv") || lower.includes("4")) return 5;
	if (lower.includes("asa iii") || lower.includes("3")) return 4;
	if (lower.includes("asa ii") || lower.includes("2")) return 3;
	if (lower.includes("asa i") || lower.includes("1")) return 2;
	return 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Odontogram & Clinical Diary / Schedule CRDT Resolvers
// ─────────────────────────────────────────────────────────────────────────────

export interface OdontogramToothState {
	toothNumber: number;
	statusCode: string;
	surfaces?: string[] | undefined;
	mobility?: number | undefined;
	notes?: string | undefined;
	updatedAt?: string | undefined;
}

export interface Form043DiaryConflictInput {
	existingDiary: Record<string, unknown> | null;
	incomingDiary: Record<string, unknown>;
	existingClock?: VectorClock | undefined;
	incomingClock?: VectorClock | undefined;
	existingUpdatedAt?: string | undefined;
	incomingUpdatedAt: string;
	nodeId: string;
}

export interface Form043DiaryConflictResult {
	resolvedDiary: Record<string, unknown>;
	updatedClock: VectorClock;
	hasConflict: boolean;
	strategy: "created" | "field_merge" | "lww";
	conflictDetails: FieldConflictDetail[];
}

export function mergeOdontogramTeethCrdt(
	existingTeeth: OdontogramToothState[] = [],
	incomingTeeth: OdontogramToothState[] = [],
): OdontogramToothState[] {
	const toothMap = new Map<number, OdontogramToothState>();
	const safeExisting = Array.isArray(existingTeeth) ? existingTeeth : [];
	const safeIncoming = Array.isArray(incomingTeeth) ? incomingTeeth : [];
	const serverNowMs = Date.now();

	for (const tooth of safeExisting) {
		if (!tooth || typeof tooth.toothNumber !== "number" || !Number.isFinite(tooth.toothNumber)) {
			continue;
		}
		toothMap.set(tooth.toothNumber, { ...tooth });
	}

	for (const incTooth of safeIncoming) {
		if (
			!incTooth ||
			typeof incTooth.toothNumber !== "number" ||
			!Number.isFinite(incTooth.toothNumber)
		) {
			continue;
		}
		const existTooth = toothMap.get(incTooth.toothNumber);
		if (!existTooth) {
			toothMap.set(incTooth.toothNumber, { ...incTooth });
			continue;
		}

		const surfacesExist = Array.isArray(existTooth.surfaces) ? existTooth.surfaces : [];
		const surfacesInc = Array.isArray(incTooth.surfaces) ? incTooth.surfaces : [];
		const surfaceSet = new Set<string>();
		for (const s of [...surfacesExist, ...surfacesInc]) {
			if (typeof s === "string" && s.trim()) surfaceSet.add(s.trim());
		}

		const incTime = clampIsoWithHlc(incTooth.updatedAt, serverNowMs, HLC_MAX_DRIFT_MS)
			.effectiveLwwMs;
		const existTime = clampIsoWithHlc(existTooth.updatedAt, serverNowMs, HLC_MAX_DRIFT_MS)
			.effectiveLwwMs;
		const primary = incTime >= existTime ? incTooth : existTooth;

		toothMap.set(incTooth.toothNumber, {
			toothNumber: incTooth.toothNumber,
			statusCode: primary.statusCode || existTooth.statusCode || "healthy",
			surfaces: Array.from(surfaceSet).sort(),
			mobility: primary.mobility !== undefined ? primary.mobility : existTooth.mobility,
			notes: primary.notes || existTooth.notes,
			updatedAt: incTime >= existTime ? incTooth.updatedAt : existTooth.updatedAt,
		});
	}

	return Array.from(toothMap.values()).sort((a, b) => a.toothNumber - b.toothNumber);
}

export function resolveForm043DiaryCrdt(
	input: Form043DiaryConflictInput,
): Form043DiaryConflictResult {
	const {
		existingDiary,
		incomingDiary,
		existingClock = {},
		incomingClock = {},
		existingUpdatedAt,
		incomingUpdatedAt,
		nodeId,
	} = input;

	if (!existingDiary) {
		return {
			resolvedDiary: { ...incomingDiary },
			updatedClock: incrementVectorClock(incomingClock, nodeId),
			hasConflict: false,
			strategy: "created",
			conflictDetails: [],
		};
	}

	const mergedClock = incrementVectorClock(
		mergeVectorClocks(existingClock, incomingClock),
		nodeId,
	);
	const merged: Record<string, unknown> = { ...existingDiary };
	const conflicts: FieldConflictDetail[] = [];

	const nowMs = Date.now();
	const incomingTime = clampIsoWithHlc(incomingUpdatedAt, nowMs, HLC_MAX_DRIFT_MS).effectiveLwwMs;
	const existingTime = clampIsoWithHlc(existingUpdatedAt, nowMs, HLC_MAX_DRIFT_MS).effectiveLwwMs;

	for (const [field, incVal] of Object.entries(incomingDiary)) {
		if (field === "id" || field === "organizationId") continue;
		const existVal = existingDiary[field];

		if (existVal === undefined) {
			merged[field] = incVal;
			continue;
		}
		if (JSON.stringify(existVal) === JSON.stringify(incVal)) {
			continue;
		}

		if (field === "odontogram" || field === "odontogramTeeth") {
			const existObj = isRecord(existVal) ? existVal : null;
			const incObj = isRecord(incVal) ? incVal : null;
			const toToothArray = (val: unknown, obj: Record<string, unknown> | null): OdontogramToothState[] => {
				const raw = Array.isArray(val)
					? val
					: obj && Array.isArray(obj.teeth)
						? obj.teeth
						: [];
				const out: OdontogramToothState[] = [];
				for (const item of raw) {
					if (isRecord(item) && typeof item.toothNumber === "number") {
						out.push({
							toothNumber: item.toothNumber,
							statusCode: typeof item.statusCode === "string" ? item.statusCode : "healthy",
							surfaces: Array.isArray(item.surfaces)
								? item.surfaces.filter((s): s is string => typeof s === "string")
								: undefined,
							mobility: readOptionalNumber(item, "mobility"),
							notes: readOptionalString(item, "notes"),
							updatedAt: readOptionalString(item, "updatedAt"),
						});
					}
				}
				return out;
			};

			const mergedTeeth = mergeOdontogramTeethCrdt(
				toToothArray(existVal, existObj),
				toToothArray(incVal, incObj),
			);
			merged[field] =
				Array.isArray(incVal) || !incObj
					? mergedTeeth
					: { ...incObj, teeth: mergedTeeth };
			conflicts.push({
				field,
				clientValue: incVal,
				serverValue: existVal,
				resolvedValue: merged[field],
				strategy: "crdt",
				winner: "merged",
				reason: "Odontogram per-tooth and per-surface CRDT map merged non-destructively",
			});
			continue;
		}

		if (Array.isArray(existVal) && Array.isArray(incVal)) {
			const seen = new Set<string>();
			const mergedArr: unknown[] = [];
			for (const item of [...existVal, ...incVal]) {
				const key = typeof item === "string" ? item : JSON.stringify(item);
				if (!seen.has(key)) {
					seen.add(key);
					mergedArr.push(item);
				}
			}
			merged[field] = mergedArr;
			conflicts.push({
				field,
				clientValue: incVal,
				serverValue: existVal,
				resolvedValue: merged[field],
				strategy: "field_merge",
				winner: "merged",
				reason: `Array field '${field}' union-merged without dropping doctor entries`,
			});
			continue;
		}

		if (
			typeof incVal === "string" &&
			!incVal.trim() &&
			typeof existVal === "string" &&
			existVal.trim().length > 0
		) {
			merged[field] = existVal;
			conflicts.push({
				field,
				clientValue: incVal,
				serverValue: existVal,
				resolvedValue: existVal,
				strategy: "crdt",
				winner: "server",
				reason: "Blank incoming clinical field rejected to protect existing non-empty diary notes (Zero Keystroke Loss)",
			});
			continue;
		}

		if (incomingTime >= existingTime) {
			merged[field] = incVal;
			conflicts.push({
				field,
				clientValue: incVal,
				serverValue: existVal,
				resolvedValue: incVal,
				strategy: "lww",
				winner: "client",
				reason: "Incoming clinical field edit timestamp is newer",
			});
		} else {
			merged[field] = existVal;
			conflicts.push({
				field,
				clientValue: incVal,
				serverValue: existVal,
				resolvedValue: existVal,
				strategy: "lww",
				winner: "server",
				reason: "Existing clinical field edit timestamp is newer",
			});
		}
	}

	return {
		resolvedDiary: merged,
		updatedClock: mergedClock,
		hasConflict: conflicts.length > 0,
		strategy: conflicts.length > 0 ? "field_merge" : "lww",
		conflictDetails: conflicts,
	};
}

const APPOINTMENT_STATUS_RANK: Record<string, number> = {
	planned: 1,
	confirmed: 2,
	arrived: 3,
	in_treatment: 4,
	completed: 5,
	no_show: 2,
	cancelled: 0,
};

export interface ScheduleAppointmentConflictInput {
	existingAppointment: Record<string, unknown> | null;
	incomingAppointment: Record<string, unknown>;
	existingClock?: VectorClock | undefined;
	incomingClock?: VectorClock | undefined;
	existingUpdatedAt?: string | undefined;
	incomingUpdatedAt: string;
	nodeId: string;
}

export interface ScheduleAppointmentConflictResult {
	resolvedAppointment: Record<string, unknown>;
	updatedClock: VectorClock;
	hasConflict: boolean;
	strategy: "created" | "lww" | "status_priority" | "merged" | "somatic_safety_union";
	conflictDetails: FieldConflictDetail[];
}

function protectSomaticSafety(
	target: Record<string, unknown>,
	existing: Record<string, unknown>,
	incoming: Record<string, unknown>,
	conflicts: FieldConflictDetail[],
): void {
	const allKeys = new Set([...Object.keys(existing), ...Object.keys(incoming)]);
	for (const key of allKeys) {
		if (!isSomaticSafetyFieldOrRisk(key)) continue;
		const existVal = existing[key];
		const incVal = incoming[key];
		if (existVal !== undefined && incVal !== undefined) {
			if (JSON.stringify(existVal) !== JSON.stringify(incVal)) {
				const somatic = mergeSomaticSafetyField(key, incVal, existVal);
				target[key] = somatic.resolvedValue;
				conflicts.push({
					field: key,
					clientValue: incVal,
					serverValue: existVal,
					resolvedValue: somatic.resolvedValue,
					strategy: "somatic_safety_union",
					winner: somatic.winner,
					reason: somatic.reason,
				});
			}
		} else if (existVal !== undefined) {
			target[key] = existVal;
		} else if (incVal !== undefined) {
			target[key] = incVal;
		}
	}
}

export function resolveScheduleAppointmentCrdt(
	input: ScheduleAppointmentConflictInput,
): ScheduleAppointmentConflictResult {
	const {
		existingAppointment,
		incomingAppointment,
		existingClock = {},
		incomingClock = {},
		existingUpdatedAt,
		incomingUpdatedAt,
		nodeId,
	} = input;

	if (!existingAppointment) {
		return {
			resolvedAppointment: { ...incomingAppointment },
			updatedClock: incrementVectorClock(incomingClock, nodeId),
			hasConflict: false,
			strategy: "created",
			conflictDetails: [],
		};
	}

	const causalRelation = compareVectorClocks(incomingClock, existingClock);
	const mergedClock = incrementVectorClock(
		mergeVectorClocks(existingClock, incomingClock),
		nodeId,
	);

	if (causalRelation === "after" || causalRelation === "before") {
		const resolved: Record<string, unknown> =
			causalRelation === "after"
				? { ...existingAppointment, ...incomingAppointment }
				: { ...incomingAppointment, ...existingAppointment };
		const somaticConflicts: FieldConflictDetail[] = [];
		protectSomaticSafety(resolved, existingAppointment, incomingAppointment, somaticConflicts);
		const hasSomatic = somaticConflicts.length > 0;
		return {
			resolvedAppointment: resolved,
			updatedClock: mergedClock,
			hasConflict: hasSomatic,
			strategy: hasSomatic ? "somatic_safety_union" : "lww",
			conflictDetails: somaticConflicts,
		};
	}

	const conflicts: FieldConflictDetail[] = [];
	const merged: Record<string, unknown> = { ...existingAppointment };
	const nowMs = Date.now();
	const incomingTime = clampIsoWithHlc(incomingUpdatedAt, nowMs, HLC_MAX_DRIFT_MS).effectiveLwwMs;
	const existingTime = clampIsoWithHlc(existingUpdatedAt, nowMs, HLC_MAX_DRIFT_MS).effectiveLwwMs;

	const incomingStatus = String(incomingAppointment.status || "planned");
	const existingStatus = String(existingAppointment.status || "planned");
	const incomingRank = APPOINTMENT_STATUS_RANK[incomingStatus] ?? 1;
	const existingRank = APPOINTMENT_STATUS_RANK[existingStatus] ?? 1;

	if (incomingStatus !== existingStatus) {
		let winnerStatus = existingStatus;
		let winnerSide: "client" | "server" = "server";

		if (incomingStatus === "cancelled" || existingStatus === "cancelled") {
			if (incomingTime >= existingTime) {
				winnerStatus = incomingStatus;
				winnerSide = "client";
			}
		} else if (incomingRank > existingRank) {
			winnerStatus = incomingStatus;
			winnerSide = "client";
		}

		merged.status = winnerStatus;
		conflicts.push({
			field: "status",
			clientValue: incomingStatus,
			serverValue: existingStatus,
			resolvedValue: winnerStatus,
			strategy: "status_priority",
			winner: winnerSide,
			reason: `Appointment status resolved via clinical priority rank (incoming: ${incomingStatus} [${incomingRank}], existing: ${existingStatus} [${existingRank}])`,
		});
	}

	for (const [key, incVal] of Object.entries(incomingAppointment)) {
		if (key === "status" || key === "id" || key === "organizationId") continue;
		const existVal = existingAppointment[key];

		if (isSomaticSafetyFieldOrRisk(key)) {
			const somatic = mergeSomaticSafetyField(key, incVal, existVal);
			merged[key] = somatic.resolvedValue;
			if (JSON.stringify(existVal) !== JSON.stringify(incVal) || somatic.winner !== "server") {
				conflicts.push({
					field: key,
					clientValue: incVal,
					serverValue: existVal,
					resolvedValue: somatic.resolvedValue,
					strategy: "somatic_safety_union",
					winner: somatic.winner,
					reason: somatic.reason,
				});
			}
			continue;
		}

		if (existVal === undefined) {
			merged[key] = incVal;
		} else if (JSON.stringify(existVal) !== JSON.stringify(incVal)) {
			if (incomingTime > existingTime) {
				merged[key] = incVal;
				conflicts.push({
					field: key,
					clientValue: incVal,
					serverValue: existVal,
					resolvedValue: incVal,
					strategy: "lww",
					winner: "client",
					reason: "Incoming edit HLC timestamp is newer",
				});
			} else if (existingTime > incomingTime) {
				merged[key] = existVal;
				conflicts.push({
					field: key,
					clientValue: incVal,
					serverValue: existVal,
					resolvedValue: existVal,
					strategy: "lww",
					winner: "server",
					reason: "Existing edit HLC timestamp is newer",
				});
			} else {
				const clientWins = JSON.stringify(incVal).localeCompare(JSON.stringify(existVal)) >= 0;
				merged[key] = clientWins ? incVal : existVal;
				conflicts.push({
					field: key,
					clientValue: incVal,
					serverValue: existVal,
					resolvedValue: merged[key],
					strategy: "crdt",
					winner: clientWins ? "client" : "server",
					reason: "Deterministic tie-break on identical timestamps",
				});
			}
		}
	}

	const hasStatusConflict = conflicts.some((c) => c.field === "status");
	const hasSomaticConflict = conflicts.some((c) => c.strategy === "somatic_safety_union");
	const resolvedStrategy: ScheduleAppointmentConflictResult["strategy"] = hasStatusConflict
		? "status_priority"
		: hasSomaticConflict
			? "somatic_safety_union"
			: conflicts.length > 0
				? "status_priority"
				: "merged";

	return {
		resolvedAppointment: merged,
		updatedClock: mergedClock,
		hasConflict: conflicts.length > 0,
		strategy: resolvedStrategy,
		conflictDetails: conflicts,
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Split-Brain Reconciliation & Per-Surface CRDT (consolidated from legacy vectorClock)
// ─────────────────────────────────────────────────────────────────────────────

export interface SyncEntityVector {
	entityKind: string;
	entityId: string;
	vectorClock: VectorClock;
	updatedAtMs: number;
	lastModifiedByNodeId: string;
	stateHash?: string | undefined;
}

export type VectorComparisonResult =
	| "identical"
	| "local_dominates"
	| "remote_dominates"
	| "divergent_split_brain";

export interface PerSurfaceState {
	surface: string;
	status: string;
	updatedAtMs: number;
	doctorId?: string | undefined;
	doctorName?: string | undefined;
	material?: string | undefined;
	shade?: string | undefined;
	[key: string]: unknown;
}

export interface OdontogramToothCrdtState {
	toothNumber: number;
	statusCode: string;
	surfaces?: string[] | Record<string, PerSurfaceState> | undefined;
	surfaceStates?: Record<string, PerSurfaceState> | undefined;
	mobility?: number | undefined;
	notes?: string | undefined;
	updatedAtMs?: number | undefined;
	updatedAt?: string | undefined;
	[key: string]: unknown;
}

export interface ClinicalDiaryEntry {
	id?: string | undefined;
	entryId?: string | undefined;
	timestampMs: number;
	timestampIso: string;
	doctorName: string;
	authorName?: string | undefined;
	doctorId?: string | undefined;
	note: string;
	text?: string | undefined;
	signature?: string | undefined;
	doctorSignature?: string | undefined;
	category?: string | undefined;
	[key: string]: unknown;
}

export interface SplitBrainReconciliationInput {
	entityKind: string;
	entityId: string;
	localState: Record<string, unknown> | null | undefined;
	remoteState: Record<string, unknown> | null | undefined;
	localVector?: VectorClock | undefined;
	remoteVector?: VectorClock | undefined;
	localUpdatedAtMs?: number | undefined;
	remoteUpdatedAtMs?: number | undefined;
	localNodeId?: string | undefined;
	remoteNodeId?: string | undefined;
	reconcilingNodeId?: string | undefined;
	localDoctorName?: string | undefined;
	remoteDoctorName?: string | undefined;
	localDoctorSignature?: string | undefined;
	remoteDoctorSignature?: string | undefined;
}

export interface SplitBrainReconciliationResult<T = Record<string, unknown>> {
	entityKind: string;
	entityId: string;
	mergedState: T;
	mergedVectorClock: VectorClock;
	changedFields: string[];
	conflictDetails: FieldConflictDetail[];
	hasDivergence: boolean;
	resolutionStrategy:
		| "identical_noop"
		| "local_win"
		| "remote_win"
		| "split_brain_crdt_merged";
	somaticAlertsPreserved: boolean;
	surfacesMergedCount: number;
	diaryNotesAppendedCount: number;
}

export function compareEntityVectors(
	local: VectorClock = {},
	remote: VectorClock = {},
): VectorComparisonResult {
	const rel = compareVectorClocks(local, remote);
	if (rel === "identical") return "identical";
	if (rel === "after") return "local_dominates";
	if (rel === "before") return "remote_dominates";
	return "divergent_split_brain";
}

export function unionMergeSomaticAllergies(
	localAllergies: unknown,
	remoteAllergies: unknown,
): { merged: string[] | string; isArray: boolean; addedCount: number } {
	const extractItems = (val: unknown): string[] => {
		if (Array.isArray(val)) {
			return val.map((x) => (typeof x === "string" ? x.trim() : String(x).trim())).filter(Boolean);
		}
		if (typeof val === "string") {
			return val.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
		}
		return [];
	};
	const localItems = extractItems(localAllergies);
	const remoteItems = extractItems(remoteAllergies);
	const union: string[] = [];
	const seen = new Set<string>();
	for (const item of [...localItems, ...remoteItems]) {
		const lower = item.toLowerCase();
		if (!seen.has(lower)) {
			seen.add(lower);
			union.push(item);
		}
	}
	const isArray = Array.isArray(localAllergies) || Array.isArray(remoteAllergies);
	return {
		merged: isArray ? union : union.join("; "),
		isArray,
		addedCount: Math.max(0, union.length - localItems.length),
	};
}

function normalizeToothSurfaces(
	tooth: OdontogramToothCrdtState,
	fallbackMs: number,
	defaultDoctorId?: string,
): Map<string, PerSurfaceState> {
	const map = new Map<string, PerSurfaceState>();
	if (tooth.surfaceStates && typeof tooth.surfaceStates === "object") {
		for (const [surf, state] of Object.entries(tooth.surfaceStates)) {
			if (!surf || !state) continue;
			const safeSurf = surf.toUpperCase().trim();
			map.set(safeSurf, {
				...state,
				surface: safeSurf,
				status: state.status || tooth.statusCode || "treated",
				updatedAtMs: state.updatedAtMs ?? tooth.updatedAtMs ?? fallbackMs,
				doctorId: state.doctorId ?? defaultDoctorId,
				doctorName: state.doctorName,
			});
		}
		return map;
	}
	if (tooth.surfaces && typeof tooth.surfaces === "object" && !Array.isArray(tooth.surfaces)) {
		for (const [surf, rawState] of Object.entries(tooth.surfaces)) {
			if (!surf || !rawState) continue;
			const safeSurf = surf.toUpperCase().trim();
			const rec: Record<string, unknown> = isRecord(rawState)
				? rawState
				: { status: String(rawState) };
			map.set(safeSurf, {
				...rec,
				surface: safeSurf,
				status: readOptionalString(rec, "status") || tooth.statusCode || "treated",
				updatedAtMs: readOptionalNumber(rec, "updatedAtMs") ?? tooth.updatedAtMs ?? fallbackMs,
				doctorId: readOptionalString(rec, "doctorId") ?? defaultDoctorId,
				doctorName: readOptionalString(rec, "doctorName"),
			});
		}
		return map;
	}
	if (Array.isArray(tooth.surfaces)) {
		for (const s of tooth.surfaces) {
			if (typeof s === "string" && s.trim()) {
				const safeSurf = s.toUpperCase().trim();
				map.set(safeSurf, {
					surface: safeSurf,
					status: tooth.statusCode || "treated",
					updatedAtMs: tooth.updatedAtMs ?? fallbackMs,
					doctorId: defaultDoctorId,
				});
			}
		}
	}
	return map;
}

export function mergeOdontogramToothPerSurface(
	localTooth: OdontogramToothCrdtState,
	remoteTooth: OdontogramToothCrdtState,
	localDefaultMs = 0,
	remoteDefaultMs = 0,
): {
	mergedTooth: OdontogramToothCrdtState;
	surfacesMergedCount: number;
	surfaces: Record<string, PerSurfaceState>;
} {
	const nowMs = Date.now();
	const safeLocalMs = clampClientTimestampWithHlc(localDefaultMs, nowMs, HLC_MAX_DRIFT_MS)
		.effectiveLwwMs;
	const safeRemoteMs = clampClientTimestampWithHlc(remoteDefaultMs, nowMs, HLC_MAX_DRIFT_MS)
		.effectiveLwwMs;
	const localSurfaceMap = normalizeToothSurfaces(localTooth, safeLocalMs);
	const remoteSurfaceMap = normalizeToothSurfaces(remoteTooth, safeRemoteMs);
	const allSurfaces = new Set([...localSurfaceMap.keys(), ...remoteSurfaceMap.keys()]);
	const mergedSurfaceMap = new Map<string, PerSurfaceState>();

	for (const surf of allSurfaces) {
		const localState = localSurfaceMap.get(surf);
		const remoteState = remoteSurfaceMap.get(surf);
		if (localState && !remoteState) {
			mergedSurfaceMap.set(surf, { ...localState });
		} else if (!localState && remoteState) {
			mergedSurfaceMap.set(surf, { ...remoteState });
		} else if (localState && remoteState) {
			const rTs = clampClientTimestampWithHlc(remoteState.updatedAtMs, nowMs, HLC_MAX_DRIFT_MS)
				.effectiveLwwMs;
			const lTs = clampClientTimestampWithHlc(localState.updatedAtMs, nowMs, HLC_MAX_DRIFT_MS)
				.effectiveLwwMs;
			if (rTs > lTs) {
				mergedSurfaceMap.set(surf, { ...remoteState });
			} else if (lTs > rTs) {
				mergedSurfaceMap.set(surf, { ...localState });
			} else {
				const remoteWins = (remoteState.status || "").localeCompare(localState.status || "") >= 0;
				mergedSurfaceMap.set(surf, remoteWins ? { ...remoteState } : { ...localState });
			}
		}
	}

	const localTime = clampClientTimestampWithHlc(
		localTooth.updatedAtMs ?? safeLocalMs,
		nowMs,
		HLC_MAX_DRIFT_MS,
	).effectiveLwwMs;
	const remoteTime = clampClientTimestampWithHlc(
		remoteTooth.updatedAtMs ?? safeRemoteMs,
		nowMs,
		HLC_MAX_DRIFT_MS,
	).effectiveLwwMs;
	const latestTooth = remoteTime >= localTime ? remoteTooth : localTooth;
	const olderTooth = remoteTime >= localTime ? localTooth : remoteTooth;

	const surfaceStatesRecord: Record<string, PerSurfaceState> = {};
	const surfaceNames: string[] = [];
	for (const [surf, state] of mergedSurfaceMap.entries()) {
		surfaceStatesRecord[surf] = state;
		surfaceNames.push(surf);
	}
	surfaceNames.sort();

	const isRecordSurfaces =
		Boolean(localTooth.surfaceStates) ||
		Boolean(remoteTooth.surfaceStates) ||
		(localTooth.surfaces !== undefined && !Array.isArray(localTooth.surfaces)) ||
		(remoteTooth.surfaces !== undefined && !Array.isArray(remoteTooth.surfaces));

	const maxUpdatedMs = Math.max(localTime, remoteTime);
	const mergedTooth: OdontogramToothCrdtState = {
		...olderTooth,
		...latestTooth,
		toothNumber: localTooth.toothNumber ?? remoteTooth.toothNumber,
		statusCode: latestTooth.statusCode || olderTooth.statusCode || "healthy",
		surfaces: isRecordSurfaces ? surfaceStatesRecord : surfaceNames,
		surfaceStates: surfaceStatesRecord,
		mobility: latestTooth.mobility ?? olderTooth.mobility,
		notes: latestTooth.notes || olderTooth.notes,
		updatedAtMs: maxUpdatedMs,
		updatedAt: new Date(maxUpdatedMs).toISOString(),
	};

	return {
		mergedTooth,
		surfacesMergedCount: surfaceNames.length,
		surfaces: surfaceStatesRecord,
	};
}

export function mergeOdontogramListPerSurface(
	localTeeth: OdontogramToothCrdtState[] = [],
	remoteTeeth: OdontogramToothCrdtState[] = [],
	localDefaultMs = Date.now(),
	remoteDefaultMs = Date.now(),
): { mergedTeeth: OdontogramToothCrdtState[]; totalSurfacesMerged: number } {
	const toothMap = new Map<number, OdontogramToothCrdtState>();
	let totalSurfacesMerged = 0;

	for (const tooth of localTeeth) {
		if (typeof tooth?.toothNumber === "number") {
			toothMap.set(tooth.toothNumber, { ...tooth });
		}
	}

	for (const remoteTooth of remoteTeeth) {
		if (typeof remoteTooth?.toothNumber !== "number") continue;
		const localTooth = toothMap.get(remoteTooth.toothNumber);
		if (!localTooth) {
			toothMap.set(remoteTooth.toothNumber, { ...remoteTooth });
			totalSurfacesMerged += Array.isArray(remoteTooth.surfaces) ? remoteTooth.surfaces.length : 0;
		} else {
			const { mergedTooth, surfacesMergedCount } = mergeOdontogramToothPerSurface(
				localTooth,
				remoteTooth,
				localDefaultMs,
				remoteDefaultMs,
			);
			toothMap.set(remoteTooth.toothNumber, mergedTooth);
			totalSurfacesMerged += surfacesMergedCount;
		}
	}

	return {
		mergedTeeth: Array.from(toothMap.values()).sort((a, b) => a.toothNumber - b.toothNumber),
		totalSurfacesMerged,
	};
}

function extractDiaryEntries(
	diaryVal: unknown,
	defaultDoctorName: string,
	defaultDoctorId?: string | undefined,
	defaultSignature?: string | undefined,
	defaultTimestampMs = Date.now(),
): ClinicalDiaryEntry[] {
	if (!diaryVal) return [];
	if (Array.isArray(diaryVal)) {
		const results: ClinicalDiaryEntry[] = [];
		for (const item of diaryVal) {
			if (isRecord(item)) {
				const rawTs = readOptionalNumber(item, "timestampMs") ?? readOptionalNumber(item, "timestamp");
				const rawTsIso = readOptionalString(item, "timestampIso");
				const tsMs =
					rawTs !== undefined
						? rawTs
						: rawTsIso !== undefined
							? new Date(rawTsIso).getTime() || defaultTimestampMs
							: defaultTimestampMs;
				const note =
					readOptionalString(item, "note") ??
					readOptionalString(item, "text") ??
					readOptionalString(item, "content") ??
					"";
				if (note.trim()) {
					const docName =
						readOptionalString(item, "doctorName") ??
						readOptionalString(item, "authorName") ??
						defaultDoctorName;
					const sig =
						readOptionalString(item, "doctorSignature") ??
						readOptionalString(item, "signature") ??
						defaultSignature;
					const entryId = readOptionalString(item, "id") ?? readOptionalString(item, "entryId");
					results.push({
						id: entryId,
						entryId,
						timestampMs: tsMs,
						timestampIso: rawTsIso ?? new Date(tsMs).toISOString(),
						doctorName: docName,
						authorName: docName,
						doctorId: readOptionalString(item, "doctorId") ?? defaultDoctorId,
						note: note.trim(),
						text: note.trim(),
						signature: sig,
						doctorSignature: sig,
						category: readOptionalString(item, "category"),
					});
				}
			} else if (typeof item === "string" && item.trim()) {
				results.push({
					timestampMs: defaultTimestampMs,
					timestampIso: new Date(defaultTimestampMs).toISOString(),
					doctorName: defaultDoctorName,
					authorName: defaultDoctorName,
					doctorId: defaultDoctorId,
					note: item.trim(),
					text: item.trim(),
					signature: defaultSignature,
					doctorSignature: defaultSignature,
				});
			}
		}
		return results;
	}
	if (typeof diaryVal === "string" && diaryVal.trim()) {
		return [
			{
				timestampMs: defaultTimestampMs,
				timestampIso: new Date(defaultTimestampMs).toISOString(),
				doctorName: defaultDoctorName,
				doctorId: defaultDoctorId,
				note: diaryVal.trim(),
				signature: defaultSignature,
			},
		];
	}
	return [];
}

export function mergeClinicalDiaryChronological(
	localVal: unknown,
	remoteVal: unknown,
	localContext: {
		doctorName?: string | undefined;
		doctorId?: string | undefined;
		signature?: string | undefined;
		timestampMs?: number | undefined;
	} = {},
	remoteContext: {
		doctorName?: string | undefined;
		doctorId?: string | undefined;
		signature?: string | undefined;
		timestampMs?: number | undefined;
	} = {},
): {
	mergedEntries: ClinicalDiaryEntry[];
	mergedString: string;
	appendedCount: number;
} {
	const localEntries = extractDiaryEntries(
		localVal,
		localContext.doctorName || "Врач-стоматолог (Локально)",
		localContext.doctorId,
		localContext.signature,
		localContext.timestampMs || Date.now(),
	);
	const remoteEntries = extractDiaryEntries(
		remoteVal,
		remoteContext.doctorName || "Врач-стоматолог (Удаленно)",
		remoteContext.doctorId,
		remoteContext.signature,
		remoteContext.timestampMs || Date.now(),
	);

	const combined: ClinicalDiaryEntry[] = [];
	const seen = new Set<string>();
	for (const entry of [...localEntries, ...remoteEntries]) {
		const key = `${entry.timestampIso}|${entry.doctorName}|${entry.signature || ""}|${entry.note.trim()}`;
		if (!seen.has(key)) {
			seen.add(key);
			combined.push(entry);
		}
	}
	combined.sort((a, b) => a.timestampMs - b.timestampMs);

	const formattedStrings = combined.map((entry) => {
		const sigBadge = entry.signature ? ` [ЭЦП: ${entry.signature}]` : "";
		return `[${entry.timestampIso}] ${entry.doctorName}${sigBadge}: ${entry.note}`;
	});

	return {
		mergedEntries: combined,
		mergedString: formattedStrings.join("\n"),
		appendedCount: Math.max(0, combined.length - localEntries.length),
	};
}

function toSurfaceInput(value: unknown): OdontogramToothCrdtState["surfaces"] {
	if (Array.isArray(value)) {
		return value.filter((item): item is string => typeof item === "string");
	}
	if (isRecord(value)) {
		const record: Record<string, PerSurfaceState> = {};
		for (const [key, entry] of Object.entries(value)) {
			if (isRecord(entry)) {
				record[key] = {
					...entry,
					surface: typeof entry.surface === "string" ? entry.surface : key,
					status: typeof entry.status === "string" ? entry.status : "treated",
					updatedAtMs: typeof entry.updatedAtMs === "number" ? entry.updatedAtMs : 0,
				};
			}
		}
		return record;
	}
	return undefined;
}

function toToothCrdtState(value: unknown): OdontogramToothCrdtState {
	if (!isRecord(value)) {
		return { toothNumber: 0, statusCode: "treated" };
	}
	return {
		...value,
		toothNumber: typeof value.toothNumber === "number" ? value.toothNumber : 0,
		statusCode: typeof value.statusCode === "string" ? value.statusCode : "treated",
		surfaces: toSurfaceInput(value.surfaces),
	};
}

export function reconcileSplitBrainEntity(
	input: SplitBrainReconciliationInput,
): SplitBrainReconciliationResult {
	const {
		entityKind,
		entityId,
		localState,
		remoteState,
		localVector = {},
		remoteVector = {},
		localUpdatedAtMs = 0,
		remoteUpdatedAtMs = 0,
		localNodeId = "local-node",
		reconcilingNodeId = localNodeId,
		localDoctorName,
		remoteDoctorName,
		localDoctorSignature,
		remoteDoctorSignature,
	} = input;

	if (!localState && !remoteState) {
		return {
			entityKind,
			entityId,
			mergedState: {},
			mergedVectorClock: incrementVectorClock(remoteVector, reconcilingNodeId),
			changedFields: [],
			conflictDetails: [],
			hasDivergence: false,
			resolutionStrategy: "identical_noop",
			somaticAlertsPreserved: true,
			surfacesMergedCount: 0,
			diaryNotesAppendedCount: 0,
		};
	}

	if (!localState && remoteState) {
		return {
			entityKind,
			entityId,
			mergedState: { ...remoteState },
			mergedVectorClock: incrementVectorClock(remoteVector, reconcilingNodeId),
			changedFields: Object.keys(remoteState),
			conflictDetails: [],
			hasDivergence: false,
			resolutionStrategy: "remote_win",
			somaticAlertsPreserved: true,
			surfacesMergedCount: 0,
			diaryNotesAppendedCount: 0,
		};
	}

	if (localState && !remoteState) {
		return {
			entityKind,
			entityId,
			mergedState: { ...localState },
			mergedVectorClock: incrementVectorClock(localVector, reconcilingNodeId),
			changedFields: [],
			conflictDetails: [],
			hasDivergence: false,
			resolutionStrategy: "local_win",
			somaticAlertsPreserved: true,
			surfacesMergedCount: 0,
			diaryNotesAppendedCount: 0,
		};
	}

	const causality = compareEntityVectors(localVector, remoteVector);
	const mergedClock = incrementVectorClock(
		mergeVectorClocks(localVector, remoteVector),
		reconcilingNodeId,
	);
	const safeLocal = localState ?? {};
	const safeRemote = remoteState ?? {};

	if (JSON.stringify(safeLocal) === JSON.stringify(safeRemote)) {
		return {
			entityKind,
			entityId,
			mergedState: { ...safeLocal },
			mergedVectorClock: mergedClock,
			changedFields: [],
			conflictDetails: [],
			hasDivergence: false,
			resolutionStrategy: "identical_noop",
			somaticAlertsPreserved: true,
			surfacesMergedCount: 0,
			diaryNotesAppendedCount: 0,
		};
	}

	const nowMs = Date.now();
	const safeLocalMs = clampClientTimestampWithHlc(localUpdatedAtMs, nowMs, HLC_MAX_DRIFT_MS)
		.effectiveLwwMs;
	const safeRemoteMs = clampClientTimestampWithHlc(remoteUpdatedAtMs, nowMs, HLC_MAX_DRIFT_MS)
		.effectiveLwwMs;

	const merged: Record<string, unknown> = { ...safeLocal };
	const changedFields: string[] = [];
	const conflicts: FieldConflictDetail[] = [];
	let surfacesMergedTotal = 0;
	let diaryAppendedTotal = 0;

	const allKeys = new Set([...Object.keys(safeLocal), ...Object.keys(safeRemote)]);
	for (const field of allKeys) {
		if (field === "id" || field === "organizationId" || field === "organization_id") continue;
		const localVal = safeLocal[field];
		const remoteVal = safeRemote[field];

		if (localVal === undefined && remoteVal !== undefined) {
			merged[field] = remoteVal;
			changedFields.push(field);
			continue;
		}
		if (remoteVal === undefined && localVal !== undefined) {
			merged[field] = localVal;
			continue;
		}
		if (JSON.stringify(localVal) === JSON.stringify(remoteVal)) continue;

		if (isSomaticSafetyFieldOrRisk(field)) {
			if (field === "anesthesiaRisk" || field === "anesthesia_risk") {
				const localRank = getAnesthesiaRiskRank(localVal);
				const remoteRank = getAnesthesiaRiskRank(remoteVal);
				const higherVal = remoteRank > localRank ? remoteVal : localVal;
				merged[field] = higherVal;
				changedFields.push(field);
				conflicts.push({
					field,
					clientValue: remoteVal,
					serverValue: localVal,
					resolvedValue: higherVal,
					strategy: "somatic_safety_union",
					winner: remoteRank > localRank ? "client" : "server",
					reason: `Anesthesia risk level elevated to highest clinical priority (${String(higherVal)})`,
				});
			} else {
				const { merged: mergedAllergies } = unionMergeSomaticAllergies(localVal, remoteVal);
				merged[field] = mergedAllergies;
				changedFields.push(field);
				conflicts.push({
					field,
					clientValue: remoteVal,
					serverValue: localVal,
					resolvedValue: mergedAllergies,
					strategy: "somatic_safety_union",
					winner: "merged",
					reason: "Union-merged somatic allergies and alerts: zero life-critical data loss guaranteed",
				});
			}
			continue;
		}

		if (
			field === "odontogram" ||
			field === "odontogramTeeth" ||
			field === "teeth" ||
			field === "surfaces" ||
			field === "surfaceStates" ||
			(isRecord(localVal) &&
				isRecord(remoteVal) &&
				("surfaces" in localVal ||
					"surfaces" in remoteVal ||
					"surfaceStates" in localVal ||
					"surfaceStates" in remoteVal))
		) {
			if (field === "surfaces" || field === "surfaceStates") {
				const toothMerged = mergeOdontogramToothPerSurface(
					{
						surfaces: toSurfaceInput(localVal),
						toothNumber: typeof safeLocal.toothNumber === "number" ? safeLocal.toothNumber : 0,
						statusCode: typeof safeLocal.condition === "string" ? safeLocal.condition : "treated",
					},
					{
						surfaces: toSurfaceInput(remoteVal),
						toothNumber: typeof safeRemote.toothNumber === "number" ? safeRemote.toothNumber : 0,
						statusCode: typeof safeRemote.condition === "string" ? safeRemote.condition : "treated",
					},
					safeLocalMs,
					safeRemoteMs,
				);
				merged[field] = toothMerged.surfaces;
				changedFields.push(field);
				surfacesMergedTotal += toothMerged.surfacesMergedCount;
				conflicts.push({
					field,
					clientValue: remoteVal,
					serverValue: localVal,
					resolvedValue: toothMerged.surfaces,
					strategy: "crdt",
					winner: "merged",
					reason: `Per-surface LWW CRDT merged ${toothMerged.surfacesMergedCount} surfaces`,
				});
				continue;
			}

			if (Array.isArray(localVal) || Array.isArray(remoteVal)) {
				const { mergedTeeth, totalSurfacesMerged } = mergeOdontogramListPerSurface(
					Array.isArray(localVal) ? localVal.map(toToothCrdtState) : [],
					Array.isArray(remoteVal) ? remoteVal.map(toToothCrdtState) : [],
					safeLocalMs,
					safeRemoteMs,
				);
				merged[field] = mergedTeeth;
				changedFields.push(field);
				surfacesMergedTotal += totalSurfacesMerged;
				conflicts.push({
					field,
					clientValue: remoteVal,
					serverValue: localVal,
					resolvedValue: mergedTeeth,
					strategy: "crdt",
					winner: "merged",
					reason: `Per-surface LWW CRDT merged ${totalSurfacesMerged} surfaces`,
				});
				continue;
			}

			const toothMerged = mergeOdontogramToothPerSurface(
				toToothCrdtState(localVal),
				toToothCrdtState(remoteVal),
				safeLocalMs,
				safeRemoteMs,
			);
			merged[field] = toothMerged.mergedTooth;
			changedFields.push(field);
			surfacesMergedTotal += toothMerged.surfacesMergedCount;
			conflicts.push({
				field,
				clientValue: remoteVal,
				serverValue: localVal,
				resolvedValue: toothMerged.mergedTooth,
				strategy: "crdt",
				winner: "merged",
				reason: `Per-surface LWW CRDT for tooth ${field} merged ${toothMerged.surfacesMergedCount} surfaces`,
			});
			continue;
		}

		if (
			field === "diaryNotes" ||
			field === "diary_notes" ||
			field === "diaryEntries" ||
			field === "clinicalNotes" ||
			field === "doctorNotes" ||
			(entityKind === "visit_diary" && (field === "notes" || field === "diary" || field === "objective"))
		) {
			const { mergedEntries, mergedString, appendedCount } = mergeClinicalDiaryChronological(
				localVal,
				remoteVal,
				{
					doctorName: localDoctorName,
					signature: localDoctorSignature,
					timestampMs: safeLocalMs,
				},
				{
					doctorName: remoteDoctorName,
					signature: remoteDoctorSignature,
					timestampMs: safeRemoteMs,
				},
			);
			merged[field] =
				typeof localVal === "string" || typeof remoteVal === "string" ? mergedString : mergedEntries;
			changedFields.push(field);
			diaryAppendedTotal += appendedCount;
			conflicts.push({
				field,
				clientValue: remoteVal,
				serverValue: localVal,
				resolvedValue: merged[field],
				strategy: "field_merge",
				winner: "merged",
				reason: `Chronological append preserved ${mergedEntries.length} clinical diary notes`,
			});
			continue;
		}

		if (safeRemoteMs > safeLocalMs) {
			merged[field] = remoteVal;
			changedFields.push(field);
			conflicts.push({
				field,
				clientValue: remoteVal,
				serverValue: localVal,
				resolvedValue: remoteVal,
				strategy: "lww",
				winner: "client",
				reason: `Remote HLC timestamp (${safeRemoteMs}ms) > local (${safeLocalMs}ms)`,
			});
		} else if (safeLocalMs > safeRemoteMs) {
			merged[field] = localVal;
			conflicts.push({
				field,
				clientValue: remoteVal,
				serverValue: localVal,
				resolvedValue: localVal,
				strategy: "lww",
				winner: "server",
				reason: `Local HLC timestamp (${safeLocalMs}ms) > remote (${safeRemoteMs}ms)`,
			});
		} else {
			const remoteWins =
				JSON.stringify(remoteVal).localeCompare(JSON.stringify(localVal)) >= 0;
			merged[field] = remoteWins ? remoteVal : localVal;
			if (remoteWins) changedFields.push(field);
			conflicts.push({
				field,
				clientValue: remoteVal,
				serverValue: localVal,
				resolvedValue: merged[field],
				strategy: "crdt",
				winner: remoteWins ? "client" : "server",
				reason: "Deterministic tie-break on identical timestamps",
			});
		}
	}

	return {
		entityKind,
		entityId,
		mergedState: merged,
		mergedVectorClock: mergedClock,
		changedFields,
		conflictDetails: conflicts,
		hasDivergence: causality === "divergent_split_brain" || conflicts.length > 0,
		resolutionStrategy: "split_brain_crdt_merged",
		somaticAlertsPreserved: true,
		surfacesMergedCount: surfacesMergedTotal,
		diaryNotesAppendedCount: diaryAppendedTotal,
	};
}

export class VectorClockEngine {
	private readonly nodeId: string;
	private readonly vectors = new Map<string, SyncEntityVector>();

	constructor(nodeId?: string) {
		this.nodeId = (nodeId && typeof nodeId === "string" ? nodeId.trim() : "") || "default-node";
	}

	getNodeId(): string {
		return this.nodeId;
	}

	private makeKey(entityKind: string, entityId: string): string {
		return `${entityKind}:${entityId}`;
	}

	recordMutation(
		entityKind: string,
		entityId: string,
		actingNodeId = this.nodeId,
		timestampMs = Date.now(),
		stateHash?: string,
	): SyncEntityVector {
		const key = this.makeKey(entityKind, entityId);
		const existing = this.vectors.get(key);
		const updatedClock = incrementVectorClock(existing?.vectorClock ?? {}, actingNodeId);
		const updatedVector: SyncEntityVector = {
			entityKind,
			entityId,
			vectorClock: updatedClock,
			updatedAtMs: Math.max(timestampMs, (existing?.updatedAtMs ?? 0) + 1),
			lastModifiedByNodeId: actingNodeId,
			stateHash: stateHash ?? existing?.stateHash,
		};
		this.vectors.set(key, updatedVector);
		return updatedVector;
	}

	incrementVector(
		entityKind: string,
		entityId: string,
		actingNodeId = this.nodeId,
	): SyncEntityVector {
		return this.recordMutation(entityKind, entityId, actingNodeId);
	}

	getEntityVector(entityKind: string, entityId: string): SyncEntityVector | undefined {
		return this.vectors.get(this.makeKey(entityKind, entityId));
	}

	setEntityVector(vector: SyncEntityVector): void {
		this.vectors.set(this.makeKey(vector.entityKind, vector.entityId), { ...vector });
	}

	getAllVectors(): SyncEntityVector[] {
		return Array.from(this.vectors.values());
	}

	exportSyncEntityVectors(): SyncEntityVector[] {
		return this.getAllVectors();
	}

	detectDivergentEntities(remoteVectors: SyncEntityVector[]): {
		divergent: Array<{ local: SyncEntityVector; remote: SyncEntityVector }>;
		remoteNewer: SyncEntityVector[];
		localNewer: SyncEntityVector[];
		identical: SyncEntityVector[];
	} {
		const divergent: Array<{ local: SyncEntityVector; remote: SyncEntityVector }> = [];
		const remoteNewer: SyncEntityVector[] = [];
		const localNewer: SyncEntityVector[] = [];
		const identical: SyncEntityVector[] = [];

		for (const remote of remoteVectors) {
			const local = this.getEntityVector(remote.entityKind, remote.entityId);
			if (!local) {
				remoteNewer.push(remote);
				continue;
			}
			const relation = compareEntityVectors(local.vectorClock, remote.vectorClock);
			if (relation === "identical") identical.push(local);
			else if (relation === "remote_dominates") remoteNewer.push(remote);
			else if (relation === "local_dominates") localNewer.push(local);
			else divergent.push({ local, remote });
		}
		return { divergent, remoteNewer, localNewer, identical };
	}

	reconcile(
		input: Omit<SplitBrainReconciliationInput, "reconcilingNodeId">,
	): SplitBrainReconciliationResult {
		const result = reconcileSplitBrainEntity({
			...input,
			reconcilingNodeId: this.nodeId,
		});
		this.setEntityVector({
			entityKind: input.entityKind,
			entityId: input.entityId,
			vectorClock: result.mergedVectorClock,
			updatedAtMs: Math.max(input.localUpdatedAtMs ?? 0, input.remoteUpdatedAtMs ?? 0, Date.now()),
			lastModifiedByNodeId: this.nodeId,
			stateHash: computePayloadHash(result.mergedState),
		});
		return result;
	}

	size(): number {
		return this.vectors.size;
	}

	clear(): void {
		this.vectors.clear();
	}
}

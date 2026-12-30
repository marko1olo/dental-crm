/**
 * cbctViewerStateStorage.ts — Локальное автосохранение настроек просмотра КЛКТ
 * с жёсткой изоляцией по `organizationId + seriesUid`, проверкой 4×4 геометрии
 * (`isSidecarGeometryCompatible`), лимитом LRU <= 30 исследований и защитой от битого JSON.
 *
 * Честный контур хранения: localStorage (офлайн-доступ и мгновенное восстановление).
 * Серверная синхронизация PG18 для параметров ОПТГ/WW/WL/gamma/activeTab пока не подключена:
 * `POST /api/imaging/dicom/viewer-tool-state` — stateless-генератор бандла,
 * `workbench-bundles` хранит тяжёлые манифесты папок, а `viewer-session` — замеры при сохранении в ЭМК.
 */

import { z } from "zod";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import { resolveActiveOfflineOrgScope } from "../../../../lib/orgScope";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	isSidecarGeometryCompatible,
	type CbctGeometryFingerprint,
} from "./cbctSessionSidecar";

export const CBCT_VIEWER_STATE_STORAGE_PREFIX = "dente_cbct_viewer_state_v1:";
export const CBCT_VIEWER_STATE_LRU_PREFIX = "dente_cbct_viewer_state_lru_v1:";
export const CBCT_VIEWER_STATE_MAX_ENTRIES = 30;
export const CBCT_VIEWER_STATE_SAVE_DEBOUNCE_MS = 400;

export type PersistedCbctStudioTab =
	| "diagnostic"
	| "panoramic"
	| "volume3d"
	| "implant"
	| "tmj"
	| "endo"
	| "trg"
	| "compare";

export interface PersistedCbctViewerState {
	readonly panoProjectionMode: string;
	readonly panoThicknessMm: number;
	readonly enableVariableTrough?: boolean | undefined;
	readonly panoTiltMode?: "teeth" | "vertical" | undefined;
	readonly panoSharpnessAmount?: number | undefined;
	readonly panoHeightMm?: number | undefined;
	readonly panoLayerOffsetMm?: number | undefined;
	readonly slabThicknessMm: number;
	readonly windowWidth: number;
	readonly windowLevel: number;
	readonly invertColors: boolean;
	readonly gamma: number;
	readonly isUnsharpActive: boolean;
	readonly activeTab: PersistedCbctStudioTab;
}

export interface PersistedCbctViewerStateSidecar {
	readonly format: "dente-cbct-viewer-state";
	readonly schemaVersion: 1;
	readonly organizationId: string;
	readonly savedAtIso: string;
	readonly lastUsedMs: number;
	readonly geometry: CbctGeometryFingerprint;
	readonly state: PersistedCbctViewerState;
}

export interface CbctViewerStateStorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export interface CbctViewerStateLruEntry {
	readonly key: string;
	readonly seriesUid: string;
	readonly lastUsedMs: number;
}

export type CbctViewerStateLoadResult =
	| {
			readonly status: "loaded";
			readonly state: PersistedCbctViewerState;
			readonly savedAtIso: string;
			readonly reasonRu: null;
	  }
	| {
			readonly status: "missing" | "corrupt" | "incompatible";
			readonly state: null;
			readonly savedAtIso: null;
			readonly reasonRu: string | null;
	  };

const ALLOWED_PANO_PROJECTION_MODES = new Set<string>([
	"ray_sum",
	"raysum",
	"slice",
	"single",
	"mip",
	"average",
	"film_opg",
	"film",
	"minip",
	"blend",
]);

const studioTabSchema = z.enum([
	"diagnostic",
	"panoramic",
	"volume3d",
	"implant",
	"tmj",
	"endo",
	"trg",
	"compare",
]);

const matrix4x4Schema = z.tuple([
	z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite(),
	z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite(),
	z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite(),
	z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite(),
]);

const geometryFingerprintSchema = z
	.object({
		seriesUid: z.string().min(1).max(512),
		shapeIjk: z.tuple([
			z.number().int().positive(),
			z.number().int().positive(),
			z.number().int().positive(),
		]),
		matrixIjkToWorld4x4: matrix4x4Schema,
	})
	.strict();

const persistedViewerStateSchema = z
	.object({
		panoProjectionMode: z.string().min(1).max(32),
		panoThicknessMm: z.number().finite(),
		enableVariableTrough: z.boolean().optional(),
		panoTiltMode: z.enum(["teeth", "vertical"]).optional(),
		panoSharpnessAmount: z.number().finite().optional(),
		panoHeightMm: z.number().finite().optional(),
		panoLayerOffsetMm: z.number().finite().optional(),
		slabThicknessMm: z.number().finite(),
		windowWidth: z.number().finite(),
		windowLevel: z.number().finite(),
		invertColors: z.boolean(),
		gamma: z.number().finite(),
		isUnsharpActive: z.boolean(),
		activeTab: studioTabSchema,
	})
	.strict();

const sidecarEnvelopeSchema = z
	.object({
		format: z.literal("dente-cbct-viewer-state"),
		schemaVersion: z.literal(1),
		organizationId: z.string().min(1).max(256),
		savedAtIso: z.string().min(1).max(64),
		lastUsedMs: z.number().finite(),
		geometry: geometryFingerprintSchema,
		state: persistedViewerStateSchema,
	})
	.strict();

const lruEntrySchema = z
	.object({
		key: z.string().min(1).max(1024),
		seriesUid: z.string().min(1).max(512),
		lastUsedMs: z.number().finite(),
	})
	.strict();

const lruIndexSchema = z.array(lruEntrySchema);

function clampRange(value: number, min: number, max: number, fallback: number): number {
	if (!Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, value));
}

function isQuotaError(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	return err.name === "QuotaExceededError" || /quota/i.test(err.message);
}

function resolveDefaultStorage(
	explicit?: CbctViewerStateStorageLike | null | undefined,
): CbctViewerStateStorageLike | null {
	if (explicit) return explicit;
	try {
		if (typeof window !== "undefined" && window.localStorage) {
			return window.localStorage;
		}
		if (typeof localStorage !== "undefined") {
			return localStorage;
		}
	} catch (err: unknown) {
		clientLogger.warn("[cbctViewerStateStorage] Доступ к localStorage недоступен", err, {
			module: "cbctViewerStateStorage",
		});
	}
	return null;
}

function normalizeOrganizationId(explicitOrgId?: string | null | undefined): string {
	const raw = typeof explicitOrgId === "string" ? explicitOrgId.trim() : "";
	if (raw.length > 0) return raw;
	return resolveActiveOfflineOrgScope();
}

export function resolveCbctSeriesUid(params: {
	readonly studySeriesUid?: string | null | undefined;
	readonly studyId?: string | null | undefined;
	readonly volumeId?: string | null | undefined;
}): string | null {
	const candidates = [params.studySeriesUid, params.studyId, params.volumeId];
	for (const candidate of candidates) {
		if (typeof candidate === "string") {
			const trimmed = candidate.trim();
			if (trimmed.length > 0) return trimmed;
		}
	}
	return null;
}

export function buildCbctViewerStateStorageKey(organizationId: string, seriesUid: string): string {
	return `${CBCT_VIEWER_STATE_STORAGE_PREFIX}${encodeURIComponent(organizationId)}:${encodeURIComponent(seriesUid)}`;
}

export function buildCbctViewerStateLruKey(organizationId: string): string {
	return `${CBCT_VIEWER_STATE_LRU_PREFIX}${encodeURIComponent(organizationId)}`;
}

export function sanitizePersistedCbctViewerState(raw: PersistedCbctViewerState): PersistedCbctViewerState {
	const normalizedMode = raw.panoProjectionMode.trim().toLowerCase();
	const safeProjectionMode = ALLOWED_PANO_PROJECTION_MODES.has(normalizedMode)
		? normalizedMode
		: "film_opg";
	const normalizedTilt =
		raw.panoTiltMode === "vertical"
			? "vertical"
			: raw.panoTiltMode === "teeth"
				? "teeth"
				: raw.panoTiltMode !== undefined
					? "teeth"
					: undefined;
	const safeSharpness =
		raw.panoSharpnessAmount !== undefined
			? Number(clampRange(raw.panoSharpnessAmount, 0, 3, OPG_R4_SHARPEN_AMOUNT).toFixed(2))
			: undefined;
	const safeHeightMm =
		raw.panoHeightMm !== undefined && Number.isFinite(raw.panoHeightMm)
			? Math.round(clampRange(raw.panoHeightMm, 40, 160, 108))
			: undefined;
	const safeLayerOffsetMm =
		raw.panoLayerOffsetMm !== undefined
			? Number(clampRange(raw.panoLayerOffsetMm, -10, 10, 0).toFixed(1))
			: undefined;
	return {
		panoProjectionMode: safeProjectionMode,
		panoThicknessMm: Number(clampRange(raw.panoThicknessMm, 0.5, 30, 6.5).toFixed(1)),
		...(typeof raw.enableVariableTrough === "boolean"
			? { enableVariableTrough: raw.enableVariableTrough }
			: {}),
		...(normalizedTilt !== undefined ? { panoTiltMode: normalizedTilt } : {}),
		...(safeSharpness !== undefined ? { panoSharpnessAmount: safeSharpness } : {}),
		...(safeHeightMm !== undefined ? { panoHeightMm: safeHeightMm } : {}),
		...(safeLayerOffsetMm !== undefined ? { panoLayerOffsetMm: safeLayerOffsetMm } : {}),
		slabThicknessMm: Number(clampRange(raw.slabThicknessMm, 0, 100, 1).toFixed(1)),
		windowWidth: Math.round(clampRange(raw.windowWidth, 100, 10000, 2600)),
		windowLevel: Math.round(clampRange(raw.windowLevel, -2000, 6000, 720)),
		invertColors: Boolean(raw.invertColors),
		gamma: Number(clampRange(raw.gamma, 0.4, 2.4, 1.05).toFixed(2)),
		isUnsharpActive: Boolean(raw.isUnsharpActive),
		activeTab: raw.activeTab,
	};
}

function readLruIndex(
	storage: CbctViewerStateStorageLike,
	lruKey: string,
): CbctViewerStateLruEntry[] {
	try {
		const raw = storage.getItem(lruKey);
		if (!raw) return [];
		const parsedJson: unknown = JSON.parse(raw);
		const parsed = lruIndexSchema.safeParse(parsedJson);
		if (!parsed.success) {
			clientLogger.warn("[cbctViewerStateStorage] Повреждён LRU-индекс настроек КЛКТ — индекс сброшен", {
				module: "cbctViewerStateStorage",
				issues: parsed.error.issues.slice(0, 3),
			});
			storage.removeItem(lruKey);
			return [];
		}
		return parsed.data;
	} catch (err: unknown) {
		clientLogger.warn("[cbctViewerStateStorage] Ошибка чтения LRU-индекса настроек КЛКТ", err, {
			module: "cbctViewerStateStorage",
		});
		try {
			storage.removeItem(lruKey);
		} catch (removeErr: unknown) {
			clientLogger.warn("[cbctViewerStateStorage] Не удалось очистить повреждённый LRU-индекс", removeErr, {
				module: "cbctViewerStateStorage",
			});
		}
		return [];
	}
}

function writeLruIndex(
	storage: CbctViewerStateStorageLike,
	lruKey: string,
	entries: readonly CbctViewerStateLruEntry[],
): void {
	storage.setItem(lruKey, JSON.stringify(entries));
}

function pruneAndSortLru(
	storage: CbctViewerStateStorageLike,
	entries: readonly CbctViewerStateLruEntry[],
	maxEntries: number,
): CbctViewerStateLruEntry[] {
	const deduped = new Map<string, CbctViewerStateLruEntry>();
	for (const entry of entries) {
		const existing = deduped.get(entry.key);
		if (!existing || entry.lastUsedMs >= existing.lastUsedMs) {
			deduped.set(entry.key, entry);
		}
	}
	const sorted = Array.from(deduped.values()).sort((a, b) => b.lastUsedMs - a.lastUsedMs);
	const keep = sorted.slice(0, maxEntries);
	const evicted = sorted.slice(maxEntries);
	for (const old of evicted) {
		try {
			storage.removeItem(old.key);
		} catch (err: unknown) {
			clientLogger.warn("[cbctViewerStateStorage] Не удалось удалить вытесненную запись настроек КЛКТ", err, {
				module: "cbctViewerStateStorage",
				seriesUid: old.seriesUid,
			});
		}
	}
	return keep;
}

export function saveCbctViewerStateSidecar(params: {
	readonly organizationId?: string | null | undefined;
	readonly geometry: CbctGeometryFingerprint;
	readonly state: PersistedCbctViewerState;
	readonly nowMs?: number | undefined;
	readonly maxEntries?: number | undefined;
	readonly storage?: CbctViewerStateStorageLike | null | undefined;
}): { readonly ok: boolean; readonly key: string | null } {
	const storage = resolveDefaultStorage(params.storage);
	if (!storage) return { ok: false, key: null };

	const seriesUid = params.geometry.seriesUid.trim();
	if (seriesUid.length === 0) return { ok: false, key: null };

	const organizationId = normalizeOrganizationId(params.organizationId);
	const key = buildCbctViewerStateStorageKey(organizationId, seriesUid);
	const lruKey = buildCbctViewerStateLruKey(organizationId);
	const nowMs = typeof params.nowMs === "number" && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
	const maxEntries =
		typeof params.maxEntries === "number" && Number.isFinite(params.maxEntries) && params.maxEntries >= 1
			? Math.min(CBCT_VIEWER_STATE_MAX_ENTRIES, Math.floor(params.maxEntries))
			: CBCT_VIEWER_STATE_MAX_ENTRIES;

	const envelope: PersistedCbctViewerStateSidecar = {
		format: "dente-cbct-viewer-state",
		schemaVersion: 1,
		organizationId,
		savedAtIso: new Date(nowMs).toISOString(),
		lastUsedMs: nowMs,
		geometry: {
			seriesUid,
			shapeIjk: params.geometry.shapeIjk,
			matrixIjkToWorld4x4: params.geometry.matrixIjkToWorld4x4,
		},
		state: sanitizePersistedCbctViewerState(params.state),
	};

	const serialized = JSON.stringify(envelope);

	const persistEntryAndIndex = (cap: number): void => {
		storage.setItem(key, serialized);
		const existing = readLruIndex(storage, lruKey).filter((entry) => entry.key !== key);
		const nextEntries = pruneAndSortLru(
			storage,
			[{ key, seriesUid, lastUsedMs: nowMs }, ...existing],
			cap,
		);
		writeLruIndex(storage, lruKey, nextEntries);
	};

	try {
		persistEntryAndIndex(maxEntries);
		return { ok: true, key };
	} catch (err: unknown) {
		if (isQuotaError(err)) {
			const fallbackCap = Math.max(1, Math.floor(maxEntries * 0.5));
			clientLogger.warn("[cbctViewerStateStorage] Недостаточно места в localStorage — вытесняем старые записи КЛКТ", err, {
				module: "cbctViewerStateStorage",
				fallbackCap,
			});
			try {
				const existing = readLruIndex(storage, lruKey).filter((entry) => entry.key !== key);
				pruneAndSortLru(storage, existing, fallbackCap - 1);
				persistEntryAndIndex(fallbackCap);
				return { ok: true, key };
			} catch (retryErr: unknown) {
				clientLogger.warn("[cbctViewerStateStorage] Повторная запись настроек КЛКТ не удалась", retryErr, {
					module: "cbctViewerStateStorage",
				});
				return { ok: false, key: null };
			}
		}
		clientLogger.warn("[cbctViewerStateStorage] Ошибка сохранения настроек просмотра КЛКТ", err, {
			module: "cbctViewerStateStorage",
			seriesUid,
		});
		return { ok: false, key: null };
	}
}

export function loadCbctViewerStateSidecar(params: {
	readonly organizationId?: string | null | undefined;
	readonly currentGeometry: CbctGeometryFingerprint;
	readonly nowMs?: number | undefined;
	readonly matrixToleranceMm?: number | undefined;
	readonly maxEntries?: number | undefined;
	readonly storage?: CbctViewerStateStorageLike | null | undefined;
}): CbctViewerStateLoadResult {
	const storage = resolveDefaultStorage(params.storage);
	if (!storage) {
		return { status: "missing", state: null, savedAtIso: null, reasonRu: null };
	}

	const seriesUid = params.currentGeometry.seriesUid.trim();
	if (seriesUid.length === 0) {
		return { status: "missing", state: null, savedAtIso: null, reasonRu: null };
	}

	const organizationId = normalizeOrganizationId(params.organizationId);
	const key = buildCbctViewerStateStorageKey(organizationId, seriesUid);
	const lruKey = buildCbctViewerStateLruKey(organizationId);

	let raw: string | null = null;
	try {
		raw = storage.getItem(key);
	} catch (err: unknown) {
		clientLogger.warn("[cbctViewerStateStorage] Ошибка чтения настроек просмотра КЛКТ из localStorage", err, {
			module: "cbctViewerStateStorage",
			seriesUid,
		});
		return { status: "corrupt", state: null, savedAtIso: null, reasonRu: "Не удалось прочитать сохранённые настройки снимка." };
	}

	if (!raw) {
		return { status: "missing", state: null, savedAtIso: null, reasonRu: null };
	}

	const dropCorruptKey = (reasonRu: string, err?: unknown): CbctViewerStateLoadResult => {
		clientLogger.warn("[cbctViewerStateStorage] Повреждённая запись настроек КЛКТ удалена", err ?? reasonRu, {
			module: "cbctViewerStateStorage",
			seriesUid,
		});
		try {
			storage.removeItem(key);
			const remaining = readLruIndex(storage, lruKey).filter((entry) => entry.key !== key);
			writeLruIndex(storage, lruKey, remaining);
		} catch (removeErr: unknown) {
			clientLogger.warn("[cbctViewerStateStorage] Не удалось удалить повреждённую запись настроек КЛКТ", removeErr, {
				module: "cbctViewerStateStorage",
				seriesUid,
			});
		}
		return { status: "corrupt", state: null, savedAtIso: null, reasonRu };
	};

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(raw);
	} catch (err: unknown) {
		return dropCorruptKey("Сохранённые настройки снимка повреждены и сброшены к стандартным.", err);
	}

	const parsed = sidecarEnvelopeSchema.safeParse(parsedJson);
	if (!parsed.success) {
		return dropCorruptKey(
			"Формат сохранённых настроек снимка устарел или повреждён.",
			parsed.error.issues.slice(0, 3),
		);
	}

	if (parsed.data.organizationId !== organizationId) {
		clientLogger.warn("[cbctViewerStateStorage] Несовпадение организации в сохранённых настройках КЛКТ", {
			module: "cbctViewerStateStorage",
			seriesUid,
		});
		return {
			status: "incompatible",
			state: null,
			savedAtIso: null,
			reasonRu: "Сохранённые настройки относятся к другой клинике.",
		};
	}

	const compat = isSidecarGeometryCompatible(
		parsed.data.geometry,
		params.currentGeometry,
		params.matrixToleranceMm ?? 1e-3,
	);
	if (!compat.compatible) {
		clientLogger.warn("[cbctViewerStateStorage] Сохранённые настройки КЛКТ не подходят к текущей геометрии серии", {
			module: "cbctViewerStateStorage",
			seriesUid,
			reasonRu: compat.reasonRu,
		});
		return {
			status: "incompatible",
			state: null,
			savedAtIso: null,
			reasonRu: compat.reasonRu,
		};
	}

	// Update LRU recency on successful load
	const nowMs = typeof params.nowMs === "number" && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
	const maxEntries =
		typeof params.maxEntries === "number" && Number.isFinite(params.maxEntries) && params.maxEntries >= 1
			? Math.min(CBCT_VIEWER_STATE_MAX_ENTRIES, Math.floor(params.maxEntries))
			: CBCT_VIEWER_STATE_MAX_ENTRIES;
	try {
		const existing = readLruIndex(storage, lruKey).filter((entry) => entry.key !== key);
		const nextEntries = pruneAndSortLru(
			storage,
			[{ key, seriesUid, lastUsedMs: nowMs }, ...existing],
			maxEntries,
		);
		writeLruIndex(storage, lruKey, nextEntries);
	} catch (err: unknown) {
		clientLogger.warn("[cbctViewerStateStorage] Не удалось обновить порядок LRU при загрузке настроек КЛКТ", err, {
			module: "cbctViewerStateStorage",
			seriesUid,
		});
	}

	return {
		status: "loaded",
		state: sanitizePersistedCbctViewerState(parsed.data.state),
		savedAtIso: parsed.data.savedAtIso,
		reasonRu: null,
	};
}

export function listCbctViewerStateLru(params?: {
	readonly organizationId?: string | null | undefined;
	readonly storage?: CbctViewerStateStorageLike | null | undefined;
}): CbctViewerStateLruEntry[] {
	const storage = resolveDefaultStorage(params?.storage);
	if (!storage) return [];
	const organizationId = normalizeOrganizationId(params?.organizationId);
	return readLruIndex(storage, buildCbctViewerStateLruKey(organizationId));
}

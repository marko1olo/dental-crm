/**
 * cbctSessionSidecar.ts — Боевой SSOT геометрии слепка сессии КЛКТ (seriesUid + 4×4 IJK→World),
 * перцентильного подбора окна плотности и кольцевого журнала диагностики без ПДн.
 *
 * Strict TypeScript: без `any`, без `!`, без тихих `catch`.
 */

import type { CbctVoxelVolume } from "../../cbctMprMath";
import type { PanoCrossSectionSeriesConfig, Vec2 } from "../panoramic/cbctCrossSectionSeriesMath";

export type Vec3 = readonly [number, number, number];
export type Matrix4x4Tuple = readonly [
	number, number, number, number,
	number, number, number, number,
	number, number, number, number,
	number, number, number, number,
];

export type MprPlaneId = "axial" | "coronal" | "sagittal";
export type WindowScopeMode = "all" | "active_only";
export type SlabBlendMode = "single" | "mip" | "minip" | "average" | "sum";

export interface PerViewportSlabState {
	readonly thicknessMm: number;
	readonly mode: SlabBlendMode;
}

export interface PerViewportViewState {
	readonly zoom: number;
	readonly panPx: Vec2;
}

export interface Volume3DRenderState {
	readonly presetId: string;
	readonly modeCode: number;
	readonly shiftHu: number;
	readonly opacity: number;
	readonly brightness: number;
	readonly quality: number;
	readonly cropBoxMm: readonly [number, number, number, number, number, number] | null;
	readonly cutPlane: { readonly normal: Vec3; readonly offsetMm: number } | null;
}

export interface Camera3DState {
	readonly directionUnit: Vec3;
	readonly upUnit: Vec3;
	readonly distanceMm: number;
	readonly targetMm: Vec3;
	readonly fovDeg: number;
}

export interface StudySnapshotShot {
	readonly id: string;
	readonly labelRu: string;
	readonly viewport: MprPlaneId | "panoramic" | "cross_section" | "volume3d";
	readonly capturedAtIso: string;
	/** Временный ключ хранилища / blobId (не base64 прямо в JSON метаданных). */
	readonly assetRef: string;
}

/** Технические метаданные серии без персональных данных (для 152-ФЗ и UI-телеметрии). */
export interface CbctSeriesTechnicalInfo {
	readonly seriesUid: string;
	readonly studyUid: string;
	readonly modality: string;
	readonly deviceModel: string;
	readonly transferSyntaxLabel: string;
	readonly fileCount: number;
	readonly skippedCount: number;
	readonly shapeIjk: readonly [number, number, number];
	readonly voxelSpacingMm: readonly [number, number, number];
	readonly hasMissingSpacing: boolean;
	readonly kvp: number | null;
	readonly tubeCurrentMa: number | null;
	readonly exposureMs: number | null;
	readonly dicomWindowCenter: number | null;
	readonly dicomWindowWidth: number | null;
	/** Авто-границы гистограммы: [airHu, p01Hu, p99Hu, maxBoneHu]. */
	readonly histogramFitHu: readonly [number, number, number, number] | null;
	readonly warnings: readonly string[];
}

export interface CbctGeometryFingerprint {
	readonly seriesUid: string;
	readonly shapeIjk: readonly [number, number, number];
	readonly matrixIjkToWorld4x4: Matrix4x4Tuple;
}

/**
 * Единый JSON-слепок состояния КЛКТ-студии.
 * Хранится отдельно от исходных DICOM (в PG18 или локальном sidecar JSON).
 */
export interface CbctSessionSidecarV1 {
	readonly format: "dente-cbct-session";
	readonly schemaVersion: 1;
	readonly savedAtIso: string;
	readonly geometry: CbctGeometryFingerprint;
	readonly info: CbctSeriesTechnicalInfo;
	readonly crosshairMm: Vec3;
	readonly obliqueRotationDeg: Readonly<Record<MprPlaneId, number>>;
	readonly window: {
		readonly width: number;
		readonly level: number;
		readonly presetId: string;
		readonly scope: WindowScopeMode;
	};
	readonly filters: {
		readonly invert: boolean;
		readonly gamma: number;
		readonly sharpen: number;
		readonly denoise: number;
		readonly cubicInterpolation: boolean;
		readonly colorMapEnabled: boolean;
	};
	readonly slabs: Readonly<Record<MprPlaneId, PerViewportSlabState>>;
	readonly viewports: Readonly<Record<MprPlaneId, PerViewportViewState>>;
	readonly hideCrosshair: boolean;
	readonly layoutMode: string;
	readonly volume3d: Volume3DRenderState;
	readonly camera3d: Camera3DState;
	readonly pano: {
		readonly archAnchorsMm: readonly Vec2[];
		readonly thicknessMm: number;
		readonly heightMm: number;
		readonly crossSection: PanoCrossSectionSeriesConfig;
	};
	readonly snapshots: readonly StudySnapshotShot[];
}

/**
 * Строит 4×4 аффинную матрицу IJK → World (DICOM LPS, мм) по стандарту DICOM PS3.3 C.7.6.2
 * из `ImagePositionPatient`, ортонормальных осей `rowCosines`/`colCosines` и шага вокселей.
 */
export function buildDicomIjkToWorldMatrix4x4(params: {
	readonly originLpsMm: Vec3;
	readonly rowCosines: Vec3;
	readonly colCosines: Vec3;
	readonly sliceNormal?: Vec3 | undefined;
	readonly spacingMm: readonly [number, number, number];
}): Matrix4x4Tuple | null {
	const { originLpsMm, rowCosines, colCosines, sliceNormal, spacingMm } = params;
	const [sx, sy, sz] = spacingMm;
	if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz) || sx <= 0 || sy <= 0 || sz <= 0) {
		return null;
	}
	const rLen = Math.hypot(rowCosines[0], rowCosines[1], rowCosines[2]);
	const cLen = Math.hypot(colCosines[0], colCosines[1], colCosines[2]);
	if (!Number.isFinite(rLen) || !Number.isFinite(cLen) || rLen < 1e-6 || cLen < 1e-6) {
		return null;
	}
	const rx = rowCosines[0] / rLen;
	const ry = rowCosines[1] / rLen;
	const rz = rowCosines[2] / rLen;
	const cx = colCosines[0] / cLen;
	const cy = colCosines[1] / cLen;
	const cz = colCosines[2] / cLen;

	let nx = ry * cz - rz * cy;
	let ny = rz * cx - rx * cz;
	let nz = rx * cy - ry * cx;
	if (sliceNormal !== undefined) {
		const nLen = Math.hypot(sliceNormal[0], sliceNormal[1], sliceNormal[2]);
		if (!Number.isFinite(nLen) || nLen < 1e-6) return null;
		nx = sliceNormal[0] / nLen;
		ny = sliceNormal[1] / nLen;
		nz = sliceNormal[2] / nLen;
	} else {
		const nLen = Math.hypot(nx, ny, nz);
		if (!Number.isFinite(nLen) || nLen < 1e-6) return null;
		nx /= nLen;
		ny /= nLen;
		nz /= nLen;
	}

	return [
		rx * sx, cx * sy, nx * sz, originLpsMm[0],
		ry * sx, cy * sy, ny * sz, originLpsMm[1],
		rz * sx, cz * sy, nz * sz, originLpsMm[2],
		0, 0, 0, 1,
	];
}

/**
 * Преобразует индекс вокселя `(i, j, k)` в мировые координаты (мм) по 4×4 матрице.
 */
export function transformIjkToWorldMm(matrix: Matrix4x4Tuple, ijk: Vec3): Vec3 {
	const [i, j, k] = ijk;
	return [
		(matrix[0] ?? 1) * i + (matrix[1] ?? 0) * j + (matrix[2] ?? 0) * k + (matrix[3] ?? 0),
		(matrix[4] ?? 0) * i + (matrix[5] ?? 1) * j + (matrix[6] ?? 0) * k + (matrix[7] ?? 0),
		(matrix[8] ?? 0) * i + (matrix[9] ?? 0) * j + (matrix[10] ?? 1) * k + (matrix[11] ?? 0),
	];
}

/**
 * Проверяет, что сохранённый слепок состояния относится ровно к той же геометрии КТ
 * (защита от приклейки старых нервов и имплантов к переснятой или другой серии).
 */
export function isSidecarGeometryCompatible(
	saved: CbctGeometryFingerprint,
	current: CbctGeometryFingerprint,
	matrixToleranceMm = 1e-3,
): { readonly compatible: boolean; readonly reasonRu: string | null } {
	if (saved.seriesUid !== current.seriesUid) {
		return {
			compatible: false,
			reasonRu: "Сохранённая разметка относится к другой серии исследования.",
		};
	}
	if (
		saved.shapeIjk[0] !== current.shapeIjk[0] ||
		saved.shapeIjk[1] !== current.shapeIjk[1] ||
		saved.shapeIjk[2] !== current.shapeIjk[2]
	) {
		return {
			compatible: false,
			reasonRu: "Размер матрицы срезов изменился; пересоздайте привязку разметки.",
		};
	}
	for (let i = 0; i < 16; i++) {
		const a = saved.matrixIjkToWorld4x4[i] ?? 0;
		const b = current.matrixIjkToWorld4x4[i] ?? 0;
		if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) > matrixToleranceMm) {
			return {
				compatible: false,
				reasonRu: "Координатная сетка снимка не совпадает с сохранённой сессией.",
			};
		}
	}
	return { compatible: true, reasonRu: null };
}

/**
 * Перцентильный подбор окна (ширина и уровень) по отсортированной выборке
 * значений плотности, исключая воздух и фон.
 */
export function computePercentileWindowLevel(
	sortedNonAirHu: ArrayLike<number>,
	lowPercentile = 0.02,
	highPercentile = 0.995,
): { readonly windowWidth: number; readonly windowLevel: number } | null {
	const n = sortedNonAirHu.length;
	if (n < 16) return null;
	const loIdx = Math.max(0, Math.min(n - 1, Math.floor(n * lowPercentile)));
	const hiIdx = Math.max(loIdx, Math.min(n - 1, Math.floor(n * highPercentile)));
	const lo = sortedNonAirHu[loIdx] ?? -1000;
	const hi = sortedNonAirHu[hiIdx] ?? 2000;
	if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
	return {
		windowWidth: Math.round(hi - lo),
		windowLevel: Math.round((hi + lo) * 0.5),
	};
}

/** Запись кольцевого диагностического журнала действий (без ПДн пациентов). */
export interface DiagnosticJournalEntry {
	readonly timestampIso: string;
	readonly kind: "lifecycle" | "action" | "error" | "gpu";
	readonly message: string;
}

export function createDiagnosticJournalRing(maxEntries = 200): {
	push: (kind: DiagnosticJournalEntry["kind"], message: string) => void;
	snapshot: () => DiagnosticJournalEntry[];
	clear: () => void;
} {
	const entries: DiagnosticJournalEntry[] = [];
	const cap = Math.max(10, Math.min(2000, Math.floor(maxEntries)));
	return {
		push(kind, message) {
			if (entries.length >= cap) {
				entries.shift();
			}
			entries.push({
				timestampIso: new Date().toISOString(),
				kind,
				message: message.slice(0, 400),
			});
		},
		snapshot() {
			return [...entries];
		},
		clear() {
			entries.length = 0;
		},
	};
}

/**
 * Формирует слепок геометрии непосредственно из загруженного объёма КЛКТ.
 * Учитывает `imageOrientationPatient` при наличии 6 конечных направляющих косинусов.
 */
export function buildVolumeGeometryFingerprint(
	volume: CbctVoxelVolume | null | undefined,
	seriesUid?: string | null | undefined,
): CbctGeometryFingerprint | null {
	if (
		!volume ||
		volume.dimensions.width <= 0 ||
		volume.dimensions.height <= 0 ||
		volume.dimensions.depth <= 0
	) {
		return null;
	}
	const iop = volume.imageOrientationPatient;
	const hasValidIop =
		iop !== undefined &&
		iop.length >= 6 &&
		iop.slice(0, 6).every((v) => Number.isFinite(v));

	const rowCosines: Vec3 = hasValidIop
		? [iop[0] ?? 1, iop[1] ?? 0, iop[2] ?? 0]
		: [1, 0, 0];
	const colCosines: Vec3 = hasValidIop
		? [iop[3] ?? 0, iop[4] ?? 1, iop[5] ?? 0]
		: [0, 1, 0];

	const matrixIjkToWorld4x4 = buildDicomIjkToWorldMatrix4x4({
		originLpsMm: [volume.originMm.x, volume.originMm.y, volume.originMm.z],
		rowCosines,
		colCosines,
		spacingMm: [volume.spacingMm.x, volume.spacingMm.y, volume.spacingMm.z],
	});
	if (!matrixIjkToWorld4x4) return null;

	const resolvedSeriesUid = (seriesUid ?? volume.id).trim();
	if (resolvedSeriesUid.length === 0) return null;

	return {
		seriesUid: resolvedSeriesUid,
		shapeIjk: [volume.dimensions.width, volume.dimensions.height, volume.dimensions.depth],
		matrixIjkToWorld4x4,
	};
}

export {
	CBCT_VIEWER_STATE_LRU_PREFIX,
	CBCT_VIEWER_STATE_MAX_ENTRIES,
	CBCT_VIEWER_STATE_SAVE_DEBOUNCE_MS,
	CBCT_VIEWER_STATE_STORAGE_PREFIX,
	buildCbctViewerStateLruKey,
	buildCbctViewerStateStorageKey,
	listCbctViewerStateLru,
	loadCbctViewerStateSidecar,
	resolveCbctSeriesUid,
	sanitizePersistedCbctViewerState,
	saveCbctViewerStateSidecar,
	type CbctViewerStateLoadResult,
	type CbctViewerStateLruEntry,
	type CbctViewerStateStorageLike,
	type PersistedCbctStudioTab,
	type PersistedCbctViewerState,
	type PersistedCbctViewerStateSidecar,
} from "./cbctViewerStateStorage";

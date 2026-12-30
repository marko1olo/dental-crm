/**
 * tools3dActions/tools3dGeometryAndFormat.ts — Layer 1 geometry snapshots, crosshair bridge,
 * Russian numeric formatters, binary download adapter, and shared feedback types.
 * Zero runtime dependencies on sibling `tools3dActions/*` modules.
 */

import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { triggerBinaryDownload } from "../../radiologyDicomExporter";
import {
	buildVolumeGeometryFingerprint,
	isSidecarGeometryCompatible,
	transformIjkToWorldMm,
	type CbctGeometryFingerprint,
	type Matrix4x4Tuple,
	type Vec3,
} from "../session/cbctSessionSidecar";

export const MAX_CROSSHAIR_SNAPSHOT_ENTRIES = 16;

const latestCrosshairByKey = new Map<string, Point3D>();

export interface CbctGeometrySnapshot {
	readonly fingerprint: CbctGeometryFingerprint;
	readonly centerWorldMm: Vec3;
	readonly matrixIjkToWorld4x4: Matrix4x4Tuple;
}

export interface EffectiveCrosshairResolution {
	readonly point: Point3D;
	readonly source: "prop" | "cursor" | "center";
}

export type CbctToolResultTone = "success" | "info" | "warning" | "error";

export interface CbctToolFeedback {
	readonly ok: boolean;
	readonly tone: CbctToolResultTone;
	readonly titleRu: string;
	readonly detailRu: string;
	readonly retryable?: boolean | undefined;
}

/** Internal sibling volume readiness guard. */
export function isValidVolumeData(volume: CbctVoxelVolume | null | undefined): volume is CbctVoxelVolume {
	return Boolean(
		volume &&
			volume.data &&
			!volume.isDisposed &&
			volume.dimensions.width > 0 &&
			volume.dimensions.height > 0 &&
			volume.dimensions.depth > 0,
	);
}

/**
 * Формирует технический слепок координатной геометрии серии (seriesUid + 4×4 матрица)
 * для защиты от приклейки разметки к другой или переснятой серии КТ.
 */
export function buildCbctGeometrySnapshot(
	volume: CbctVoxelVolume | null | undefined,
	seriesUid?: string | null | undefined,
): CbctGeometrySnapshot | null {
	if (!isValidVolumeData(volume)) return null;
	const fingerprint = buildVolumeGeometryFingerprint(volume, seriesUid);
	if (!fingerprint) return null;
	const centerWorldMm = transformIjkToWorldMm(fingerprint.matrixIjkToWorld4x4, [
		volume.dimensions.width * 0.5,
		volume.dimensions.height * 0.5,
		volume.dimensions.depth * 0.5,
	]);
	return {
		fingerprint,
		centerWorldMm,
		matrixIjkToWorld4x4: fingerprint.matrixIjkToWorld4x4,
	};
}

/** Проверяет, что сохранённый слепок геометрии совпадает с текущим открытым снимком КТ. */
export function verifyCbctVolumeGeometryMatch(
	saved: CbctGeometryFingerprint,
	volume: CbctVoxelVolume | null | undefined,
	seriesUid?: string | null | undefined,
	matrixToleranceMm = 1e-3,
): { readonly compatible: boolean; readonly reasonRu: string | null } {
	const current = buildCbctGeometrySnapshot(volume, seriesUid);
	if (!current) {
		return {
			compatible: false,
			reasonRu: "Сначала загрузите снимок КТ, чтобы проверить совпадение серии.",
		};
	}
	return isSidecarGeometryCompatible(saved, current.fingerprint, matrixToleranceMm);
}

/**
 * Publishes the active MPR crosshair point so sibling controls inside the same CBCT studio
 * (e.g. header 3D menu) read live cursor coordinates without prop-drilling through frozen hosts.
 */
export function publishCbctCrosshairSnapshot(
	key: string | null | undefined,
	point: Point3D | null | undefined,
): void {
	if (!key) return;
	if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
		latestCrosshairByKey.delete(key);
		return;
	}
	if (!latestCrosshairByKey.has(key) && latestCrosshairByKey.size >= MAX_CROSSHAIR_SNAPSHOT_ENTRIES) {
		const oldestKey = latestCrosshairByKey.keys().next().value;
		if (oldestKey !== undefined) {
			latestCrosshairByKey.delete(oldestKey);
		}
	}
	latestCrosshairByKey.set(key, { x: point.x, y: point.y, z: point.z });
}

export function getCbctCrosshairSnapshot(key: string | null | undefined): Point3D | null {
	if (!key) return null;
	return latestCrosshairByKey.get(key) ?? null;
}

export function getVolumeCenterMm(volume: CbctVoxelVolume): Point3D {
	return {
		x: volume.originMm.x + (volume.dimensions.width * volume.spacingMm.x) * 0.5,
		y: volume.originMm.y + (volume.dimensions.height * volume.spacingMm.y) * 0.5,
		z: volume.originMm.z + (volume.dimensions.depth * volume.spacingMm.z) * 0.5,
	};
}

export function getEffectiveCrosshairMm(
	volume: CbctVoxelVolume,
	propCrosshair?: Point3D | null | undefined,
	volumeKey?: string | null | undefined,
): EffectiveCrosshairResolution {
	if (
		propCrosshair &&
		Number.isFinite(propCrosshair.x) &&
		Number.isFinite(propCrosshair.y) &&
		Number.isFinite(propCrosshair.z)
	) {
		return { point: propCrosshair, source: "prop" };
	}
	const cached = getCbctCrosshairSnapshot(volumeKey ?? volume.id);
	if (cached) {
		return { point: cached, source: "cursor" };
	}
	return { point: getVolumeCenterMm(volume), source: "center" };
}

export function formatBytesRu(byteLength: number): string {
	if (!Number.isFinite(byteLength) || byteLength <= 0) return "0 КБ";
	const megabytes = byteLength / (1024 * 1024);
	if (megabytes >= 1) {
		return `${megabytes.toFixed(2).replace(".", ",")} МБ`;
	}
	const kilobytes = Math.max(1, Math.round(byteLength / 1024));
	return `${kilobytes} КБ`;
}

/** Internal sibling formatter for degree labels. */
export function formatDegRu(deg: number): string {
	const safe = Number.isFinite(deg) ? Math.abs(deg) < 0.05 ? 0 : deg : 0;
	return `${safe.toFixed(1).replace(".", ",")}°`;
}

/** Internal sibling formatter for millimeter labels. */
export function formatMmRu(mm: number): string {
	const safe = Number.isFinite(mm) ? (Math.abs(mm) < 0.05 ? 0 : mm) : 0;
	return `${safe.toFixed(1).replace(".", ",")} мм`;
}

/** Internal sibling formatter for cubic centimeter labels. */
export function formatCm3Ru(cm3: number): string {
	const safe = Number.isFinite(cm3) && cm3 > 0 ? cm3 : 0;
	return `${safe.toFixed(1).replace(".", ",")} см³`;
}

/** Internal sibling sanitizer for ASCII export filename stems (PII-free). */
export function sanitizeExportStem(raw: string | null | undefined, fallback: string): string {
	const safe = (raw ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.slice(0, 32);
	return safe.length > 0 ? safe : fallback;
}

export function downloadCbctBinaryArtifact(
	buffer: ArrayBuffer,
	filename: string,
	mimeType: string,
): void {
	triggerBinaryDownload(new Blob([buffer], { type: mimeType }), filename, mimeType);
}

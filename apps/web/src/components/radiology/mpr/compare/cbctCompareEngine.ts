/**
 * cbctCompareEngine.ts — Чистый движок визуализации и асинхронного совмещения двух КТ «До / После».
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 / 0.4.12 (`cmp3d.pyd`, `compare.pyd`, `register.pyd`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 *
 * - Переиспользует `cbctVolumeCompare.ts` без переписывания математики.
 * - Реальный прогресс с ETA по `performance.now()` и честной отменой через `AbortSignal`.
 * - 0 фейковых `setTimeout`, 0 полных копий объёмов (4 ГБ ОЗУ / HDD safe).
 */

import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	DEFAULT_COMPARE_BONE_THRESHOLD_HU,
	applyTransformToPoint,
	computeSignedDistanceMapSlice,
	createIdentityMatrix4x4,
	evaluateCompareOverlap,
	invertRigidMatrix4x4,
	type CompareOverlapResult,
	type CompareSlice2D,
	type IcpRegistrationResult,
	type MandibleKinematicsResult,
	type RigidMatrix4x4,
	type SignedDistanceMapSliceResult,
	type VolumeCompareCheckWarning,
	type VolumeCompareMeta,
	type VolumetricRefineResult,
} from "../cbctVolumeCompare";
import {
	computeJawShiftLooKabsch,
	evaluateCompareStudyChecks,
	filterStableSkullBonePoints,
	selectJawBonePoints,
	type CompareRegistrationRegion,
	type JawRegionLandmarks,
} from "./math/cbctCompareChecksAndJawShift";
import {
	refineWithPointToPlaneAndHuberNcc,
	type CompareRegistrationMethod,
	type SurfaceCloudWithNormals,
} from "./math/cbctPointToPlaneAndHuberNcc";

export type CompareViewMode = "overlay" | "wipe" | "side_by_side" | "flicker";
export type CompareRegistrationState = "idle" | "running" | "done" | "aborted" | "error";

export interface CompareViewModeOption {
	readonly value: CompareViewMode;
	readonly label: string;
	readonly testId: string;
}

export const COMPARE_VIEW_MODE_OPTIONS: readonly CompareViewModeOption[] = [
	{ value: "overlay", label: "Наложение", testId: "cbct-compare-mode-overlay" },
	{ value: "wipe", label: "Шторка", testId: "cbct-compare-mode-wipe" },
	{ value: "side_by_side", label: "Рядом", testId: "cbct-compare-mode-side-by-side" },
	{ value: "flicker", label: "По очереди", testId: "cbct-compare-mode-flicker" },
];

export const COMPARE_MAX_SLICE_RENDER_DIM = 384;

export interface CompareProgressSnapshot {
	readonly state: CompareRegistrationState;
	readonly stepIndex: number;
	readonly totalSteps: number;
	readonly progressPct: number;
	readonly stepLabelRu: string;
	readonly etaSeconds: number | null;
	readonly elapsedMs: number;
}

export interface CompareRegistrationOutput {
	readonly ok: boolean;
	readonly aborted: boolean;
	readonly transform4x4: RigidMatrix4x4;
	readonly rmseMm: number | null;
	readonly meanErrorMm: number | null;
	readonly inlierCount: number;
	readonly rotationDeg: number;
	readonly translationMm: Point3D;
	readonly nccAfter: number | null;
	readonly improvedByVolumetric: boolean;
	readonly overlap: CompareOverlapResult | null;
	readonly checks: readonly VolumeCompareCheckWarning[];
	readonly icp: IcpRegistrationResult | null;
	readonly volumetric: VolumetricRefineResult | null;
	readonly registrationMethod?: CompareRegistrationMethod | undefined;
	readonly registrationRegion?: CompareRegistrationRegion | undefined;
	readonly jawShift?: MandibleKinematicsResult | null | undefined;
	readonly warningRu: string | null;
}

export interface CompareStudyMetaOverride {
	readonly patientName?: string | null | undefined;
	readonly patientSex?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly studyDate?: string | null | undefined;
	readonly seriesUid?: string | null | undefined;
}

export function extractVolumeCompareMeta(
	volume: CbctVoxelVolume | null | undefined,
	override?: CompareStudyMetaOverride | null | undefined,
): VolumeCompareMeta | null {
	if (!volume && !override) return null;
	return {
		patientName: override?.patientName ?? volume?.patientName ?? null,
		patientSex: override?.patientSex ?? null,
		birthDate: override?.birthDate ?? null,
		studyDate: override?.studyDate ?? null,
		seriesUid: override?.seriesUid ?? volume?.id ?? null,
		spacingMm: volume ? volume.spacingMm : null,
	};
}

/**
 * Честный бейдж точности совмещения в углу каждого вьюпорта:
 * пока совмещение не выполнено успешно — строго `"Не совмещено"` (0 фейковых `"0,00 мм"`).
 */
export function formatRmseBadgeRu(
	state: CompareRegistrationState,
	rmseMm: number | null | undefined,
): string {
	if (state !== "done" || typeof rmseMm !== "number" || !Number.isFinite(rmseMm)) {
		return "Не совмещено";
	}
	return `Точность ${rmseMm.toFixed(2).replace(".", ",")} мм`;
}

export function formatEtaRu(etaSeconds: number | null | undefined): string | null {
	if (typeof etaSeconds !== "number" || !Number.isFinite(etaSeconds) || etaSeconds < 0) {
		return null;
	}
	if (etaSeconds < 1) return "почти готово";
	if (etaSeconds < 60) return `осталось ~${Math.ceil(etaSeconds)} с`;
	const mins = Math.floor(etaSeconds / 60);
	const secs = Math.round(etaSeconds % 60);
	return secs > 0 ? `осталось ~${mins} мин ${secs} с` : `осталось ~${mins} мин`;
}

function nowMs(): number {
	return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function estimateRemainingSeconds(elapsedMs: number, progressPct: number): number | null {
	if (!Number.isFinite(elapsedMs) || !Number.isFinite(progressPct)) return null;
	if (progressPct <= 5 || progressPct >= 100 || elapsedMs < 15) return null;
	const remainingMs = (elapsedMs * (100 - progressPct)) / progressPct;
	return Math.max(0, remainingMs / 1000);
}

/**
 * Yields to the browser paint loop between heavy synchronous steps without fake delays.
 */
function yieldControl(): Promise<void> {
	if (typeof requestAnimationFrame === "function") {
		return new Promise((resolve) => {
			requestAnimationFrame(() => resolve());
		});
	}
	return Promise.resolve();
}

function buildAbortedOutput(
	checks: readonly VolumeCompareCheckWarning[],
	icp: IcpRegistrationResult | null = null,
): CompareRegistrationOutput {
	return {
		ok: false,
		aborted: true,
		transform4x4: createIdentityMatrix4x4(),
		rmseMm: null,
		meanErrorMm: null,
		inlierCount: 0,
		rotationDeg: 0,
		translationMm: { x: 0, y: 0, z: 0 },
		nccAfter: null,
		improvedByVolumetric: false,
		overlap: null,
		checks,
		icp,
		volumetric: null,
		warningRu: "Совмещение остановлено.",
	};
}

export interface RunCompareRegistrationParams {
	readonly beforeVolume: CbctVoxelVolume;
	readonly afterVolume: CbctVoxelVolume;
	readonly beforeMeta?: CompareStudyMetaOverride | null | undefined;
	readonly afterMeta?: CompareStudyMetaOverride | null | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly skipVolumetricRefine?: boolean | undefined;
	readonly registrationRegion?: CompareRegistrationRegion | undefined;
	readonly beforeLandmarks?: JawRegionLandmarks | null | undefined;
	readonly afterLandmarks?: JawRegionLandmarks | null | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onProgress?: ((snapshot: CompareProgressSnapshot) => void) | undefined;
	readonly yieldBetweenSteps?: boolean | undefined;
}

/**
 * Запускает реальное жёсткое совмещение двух 3D-объёмов КЛКТ
 * (Point-to-Plane ICP с убывающим порогом `6.0 -> 1.5 мм` + аффинно-инвариантная доводка NCC/Huber
 * + проверка перекрытия и опциональный расчёт сдвига нижней челюсти LOO-Kabsch).
 * На каждом шаге проверяет `AbortSignal` и считает реальное оставшееся время по `performance.now()`.
 */
export async function runCompareRegistrationPipeline(
	params: RunCompareRegistrationParams,
): Promise<CompareRegistrationOutput> {
	const {
		beforeVolume,
		afterVolume,
		beforeMeta,
		afterMeta,
		boneThresholdHu = DEFAULT_COMPARE_BONE_THRESHOLD_HU,
		skipVolumetricRefine = false,
		registrationRegion = "skull",
		beforeLandmarks,
		afterLandmarks,
		signal,
		onProgress,
		yieldBetweenSteps = true,
	} = params;

	const totalSteps = skipVolumetricRefine ? 5 : 6;
	const tStart = nowMs();

	const report = (stepIndex: number, progressPct: number, stepLabelRu: string) => {
		const elapsedMs = Math.max(0, nowMs() - tStart);
		onProgress?.({
			state: "running",
			stepIndex,
			totalSteps,
			progressPct,
			stepLabelRu,
			etaSeconds: estimateRemainingSeconds(elapsedMs, progressPct),
			elapsedMs,
		});
	};

	const maybeYield = async () => {
		if (yieldBetweenSteps) {
			await yieldControl();
		}
	};

	const checks = evaluateCompareStudyChecks(
		extractVolumeCompareMeta(beforeVolume, beforeMeta),
		extractVolumeCompareMeta(afterVolume, afterMeta),
	);

	if (signal?.aborted) {
		return buildAbortedOutput(checks);
	}

	report(1, 10, "Проверяем совместимость снимков");
	await maybeYield();
	if (signal?.aborted) return buildAbortedOutput(checks);

	const regionWarnings: string[] = [];
	const filterSurface = (cloud: SurfaceCloudWithNormals, role: "fixed" | "moving"): SurfaceCloudWithNormals | null => {
		const lm = role === "fixed" ? beforeLandmarks : afterLandmarks;
		if (!lm) return cloud;
		if (registrationRegion === "skull") {
			return filterStableSkullBonePoints(cloud, lm);
		}
		const sel = selectJawBonePoints(cloud, registrationRegion, lm, { minNonToothPoints: 80 });
		if (!sel.ok) {
			if (sel.warningRu) regionWarnings.push(sel.warningRu);
			return null;
		}
		return sel.cloud;
	};

	const hasLandmarks = Boolean(beforeLandmarks || afterLandmarks);
	const refined = refineWithPointToPlaneAndHuberNcc(beforeVolume, afterVolume, {
		boneThresholdHu,
		maxVolumetricSamples: 2500,
		skipVolumetricRefine,
		signal,
		...(hasLandmarks ? { filterSurface } : {}),
		onStep: (stage) => {
			if (stage === "surface_fixed") {
				report(2, 25, "Выделяем костную поверхность первой КТ");
			} else if (stage === "surface_moving") {
				report(3, 42, "Выделяем костную поверхность второй КТ");
			} else if (stage === "icp") {
				report(4, 65, "Совмещаем снимки по костям черепа");
			} else if (stage === "volumetric") {
				report(5, 84, "Уточняем совмещение по плотности кости");
			}
		},
	});
	await maybeYield();
	if (signal?.aborted || refined.aborted) {
		return buildAbortedOutput(checks, refined.icp);
	}

	if (!refined.ok) {
		const failWarnings = [...regionWarnings];
		if (refined.warningRu && !failWarnings.includes(refined.warningRu)) {
			failWarnings.push(refined.warningRu);
		}
		return {
			ok: false,
			aborted: false,
			transform4x4: refined.transform4x4,
			rmseMm: null,
			meanErrorMm: null,
			inlierCount: refined.inlierCount,
			rotationDeg: refined.rotationDeg,
			translationMm: refined.translationMm,
			nccAfter: null,
			improvedByVolumetric: false,
			overlap: null,
			checks,
			icp: refined.icp,
			volumetric: refined.volumetric,
			registrationMethod: refined.registrationMethod,
			registrationRegion,
			jawShift: null,
			warningRu: failWarnings.length > 0
				? failWarnings.join(" ")
				: "Не удалось совместить две КТ. Проверьте перекрытие областей.",
		};
	}

	report(totalSteps, 96, "Оцениваем перекрытие двух КТ");
	const overlap = evaluateCompareOverlap(beforeVolume, afterVolume, refined.transform4x4, {
		boneThresholdHu,
	});
	const jawShift: MandibleKinematicsResult | null =
		beforeLandmarks && afterLandmarks
			? computeJawShiftLooKabsch(beforeLandmarks, afterLandmarks, {
					alignmentTransform: refined.transform4x4,
					region: registrationRegion,
				})
			: null;
	const elapsedMs = Math.max(0, nowMs() - tStart);
	onProgress?.({
		state: "done",
		stepIndex: totalSteps,
		totalSteps,
		progressPct: 100,
		stepLabelRu: "Совмещение готово",
		etaSeconds: 0,
		elapsedMs,
	});

	const warnings: string[] = [...regionWarnings];
	if (refined.warningRu) warnings.push(refined.warningRu);
	if (overlap.warningRu) warnings.push(overlap.warningRu);
	if (jawShift?.warningRu) warnings.push(jawShift.warningRu);

	return {
		ok: true,
		aborted: false,
		transform4x4: refined.transform4x4,
		rmseMm: refined.residualRmseMm,
		meanErrorMm: Number.isFinite(refined.icp.meanErrorMm) ? refined.icp.meanErrorMm : null,
		inlierCount: refined.inlierCount,
		rotationDeg: refined.rotationDeg,
		translationMm: refined.translationMm,
		nccAfter: refined.volumetric && Number.isFinite(refined.volumetric.nccAfter)
			? refined.volumetric.nccAfter
			: null,
		improvedByVolumetric: refined.improvedByVolumetric,
		overlap,
		checks,
		icp: refined.icp,
		volumetric: refined.volumetric,
		registrationMethod: refined.registrationMethod,
		registrationRegion,
		jawShift,
		warningRu: warnings.length > 0 ? warnings.join(" ") : null,
	};
}

// ─── Экстракция и композит срезов для 4 режимов просмотра ─────────────────────

export interface ExtractedCompareSlice extends CompareSlice2D {
	readonly data: Int16Array;
	readonly zIndex: number;
	readonly zMm: number;
	readonly spacingX: number;
	readonly spacingY: number;
}

/**
 * Извлекает 2D-аксиальный срез в ограниченном разрешении (<= `maxDim` по стороне,
 * защита 4 ГБ ОЗУ при 512³–800³ КЛКТ) без копирования всего объёма.
 */
export function extractAxialCompareSlice(
	volume: CbctVoxelVolume | null | undefined,
	zIndex: number,
	maxDim = COMPARE_MAX_SLICE_RENDER_DIM,
): ExtractedCompareSlice | null {
	if (!volume || volume.isDisposed || !volume.data) return null;
	const { width, height, depth } = volume.dimensions;
	if (width <= 0 || height <= 0 || depth <= 0) return null;
	const safeZ = Math.max(0, Math.min(depth - 1, Math.round(zIndex)));
	const step = Math.max(1, Math.ceil(Math.max(width, height) / Math.max(32, maxDim)));
	const outW = Math.max(1, Math.ceil(width / step));
	const outH = Math.max(1, Math.ceil(height / step));
	const sliceData = new Int16Array(outW * outH);
	const sliceStride = width * height;
	const zOff = safeZ * sliceStride;
	const src = volume.data;

	for (let oy = 0; oy < outH; oy++) {
		const sy = Math.min(height - 1, oy * step);
		const rowOff = zOff + sy * width;
		const outOff = oy * outW;
		for (let ox = 0; ox < outW; ox++) {
			const sx = Math.min(width - 1, ox * step);
			sliceData[outOff + ox] = src[rowOff + sx] ?? -1024;
		}
	}

	const oz = Number.isFinite(volume.originMm.z) ? volume.originMm.z : 0;
	return {
		width: outW,
		height: outH,
		data: sliceData,
		zIndex: safeZ,
		zMm: oz + safeZ * volume.spacingMm.z,
		spacingX: volume.spacingMm.x * step,
		spacingY: volume.spacingMm.y * step,
	};
}

/**
 * Проецирует воксели второй КТ (`movingVolume`) в плоскость аксиального среза первой КТ
 * через `invertRigidMatrix4x4(transform4x4)` и билинейно-трилинейное семплирование.
 * Вне поля зрения второй КТ записывает `NaN`.
 */
export function sampleMovingSliceInFixedPlane(
	fixedSlice: ExtractedCompareSlice,
	fixedOriginMm: Point3D,
	movingVolume: CbctVoxelVolume | null | undefined,
	transform4x4: RigidMatrix4x4,
): Float32Array {
	const total = fixedSlice.width * fixedSlice.height;
	const out = new Float32Array(total);
	out.fill(Number.NaN);
	if (!movingVolume || movingVolume.isDisposed || !movingVolume.data) {
		return out;
	}

	const inv = invertRigidMatrix4x4(transform4x4);
	const mData = movingVolume.data;
	const { width: mw, height: mh, depth: md } = movingVolume.dimensions;
	if (mw <= 0 || mh <= 0 || md <= 0) return out;
	const mSliceStride = mw * mh;
	const mox = Number.isFinite(movingVolume.originMm.x) ? movingVolume.originMm.x : 0;
	const moy = Number.isFinite(movingVolume.originMm.y) ? movingVolume.originMm.y : 0;
	const moz = Number.isFinite(movingVolume.originMm.z) ? movingVolume.originMm.z : 0;
	const invMsx = 1 / movingVolume.spacingMm.x;
	const invMsy = 1 / movingVolume.spacingMm.y;
	const invMsz = 1 / movingVolume.spacingMm.z;
	const fox = Number.isFinite(fixedOriginMm.x) ? fixedOriginMm.x : 0;
	const foy = Number.isFinite(fixedOriginMm.y) ? fixedOriginMm.y : 0;
	const zMm = fixedSlice.zMm;

	for (let y = 0; y < fixedSlice.height; y++) {
		const fyMm = foy + y * fixedSlice.spacingY;
		const rowOff = y * fixedSlice.width;
		for (let x = 0; x < fixedSlice.width; x++) {
			const fxMm = fox + x * fixedSlice.spacingX;
			const mPt = applyTransformToPoint(inv, { x: fxMm, y: fyMm, z: zMm });
			const gx = (mPt.x - mox) * invMsx;
			const gy = (mPt.y - moy) * invMsy;
			const gz = (mPt.z - moz) * invMsz;
			if (gx < 0 || gy < 0 || gz < 0 || gx > mw - 1 || gy > mh - 1 || gz > md - 1) {
				continue;
			}
			const x0 = Math.floor(gx);
			const y0 = Math.floor(gy);
			const z0 = Math.floor(gz);
			const x1 = x0 + 1 < mw ? x0 + 1 : x0;
			const y1 = y0 + 1 < mh ? y0 + 1 : y0;
			const z1 = z0 + 1 < md ? z0 + 1 : z0;
			const fx = gx - x0;
			const fy = gy - y0;
			const fz = gz - z0;
			const z0Off = z0 * mSliceStride;
			const z1Off = z1 * mSliceStride;
			const y0Off = y0 * mw;
			const y1Off = y1 * mw;

			const c000 = mData[z0Off + y0Off + x0] ?? -1024;
			const c100 = mData[z0Off + y0Off + x1] ?? -1024;
			const c010 = mData[z0Off + y1Off + x0] ?? -1024;
			const c110 = mData[z0Off + y1Off + x1] ?? -1024;
			const c001 = mData[z1Off + y0Off + x0] ?? -1024;
			const c101 = mData[z1Off + y0Off + x1] ?? -1024;
			const c011 = mData[z1Off + y1Off + x0] ?? -1024;
			const c111 = mData[z1Off + y1Off + x1] ?? -1024;

			const i00 = c000 * (1 - fx) + c100 * fx;
			const i10 = c010 * (1 - fx) + c110 * fx;
			const i01 = c001 * (1 - fx) + c101 * fx;
			const i11 = c011 * (1 - fx) + c111 * fx;
			const i0 = i00 * (1 - fy) + i10 * fy;
			const i1 = i01 * (1 - fy) + i11 * fy;
			out[rowOff + x] = i0 * (1 - fz) + i1 * fz;
		}
	}
	return out;
}

function normalizeWindowByte(hu: number, windowWidth: number, windowLevel: number): number {
	if (!Number.isFinite(hu)) return 0;
	const safeW = Math.max(1, windowWidth);
	const lo = windowLevel - safeW * 0.5;
	const t = (hu - lo) / safeW;
	return Math.max(0, Math.min(255, Math.round(t * 255)));
}

export interface RenderCompareRgbaParams {
	readonly fixedSlice: ExtractedCompareSlice;
	readonly alignedMovingData: Float32Array;
	readonly mode: "overlay" | "wipe" | "before" | "after";
	readonly wipePct?: number | undefined;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly boneThresholdHu?: number | undefined;
	readonly target?: Uint8ClampedArray | undefined;
}

/**
 * Рендерит RGBA-буфер для режимов:
 * - `overlay`: «до» = холодный бирюзовый/синий, «после» = тёплый янтарный, **совпавшая кость = нейтральный цвет кости**.
 * - `wipe`: «до» слева от `wipePct%`, «после» справа с тонкой разделительной линией.
 * - `before` / `after`: чистый монохромный срез (используется для «Рядом» и «По очереди»).
 */
export function renderCompareSliceRgba(params: RenderCompareRgbaParams): Uint8ClampedArray {
	const {
		fixedSlice,
		alignedMovingData,
		mode,
		wipePct = 50,
		windowWidth = 2600,
		windowLevel = 720,
		boneThresholdHu = DEFAULT_COMPARE_BONE_THRESHOLD_HU,
		target,
	} = params;
	const { width, height, data: fixedData } = fixedSlice;
	const total = width * height;
	const rgba = target && target.length === total * 4 ? target : new Uint8ClampedArray(total * 4);
	const splitX = Math.max(0, Math.min(width - 1, Math.round((width * Math.max(0, Math.min(100, wipePct))) / 100)));

	for (let y = 0; y < height; y++) {
		const rowOff = y * width;
		for (let x = 0; x < width; x++) {
			const i = rowOff + x;
			const p = i * 4;
			const fHu = fixedData[i] ?? -1024;
			const mHu = alignedMovingData[i] ?? Number.NaN;
			const fGray = normalizeWindowByte(fHu, windowWidth, windowLevel);
			const mValid = Number.isFinite(mHu);
			const mGray = mValid ? normalizeWindowByte(mHu, windowWidth, windowLevel) : 0;

			if (mode === "before") {
				rgba[p] = fGray;
				rgba[p + 1] = fGray;
				rgba[p + 2] = fGray;
				rgba[p + 3] = 255;
				continue;
			}
			if (mode === "after") {
				rgba[p] = mGray;
				rgba[p + 1] = mGray;
				rgba[p + 2] = mGray;
				rgba[p + 3] = 255;
				continue;
			}
			if (mode === "wipe") {
				if (x === splitX) {
					rgba[p] = 13;
					rgba[p + 1] = 148;
					rgba[p + 2] = 136;
					rgba[p + 3] = 255;
					continue;
				}
				const v = x < splitX ? fGray : mGray;
				rgba[p] = v;
				rgba[p + 1] = v;
				rgba[p + 2] = v;
				rgba[p + 3] = 255;
				continue;
			}

			// Overlay: 2 distinct colors ("before" cyan-blue, "after" warm amber); matched bone = neutral bone tint
			const fBone = fHu >= boneThresholdHu;
			const mBone = mValid && mHu >= boneThresholdHu;
			if (fBone && mBone) {
				const boneBase = Math.max(fGray, mGray);
				rgba[p] = Math.min(255, Math.round(boneBase * 0.96 + 10));
				rgba[p + 1] = Math.min(255, Math.round(boneBase * 0.93 + 8));
				rgba[p + 2] = Math.min(255, Math.round(boneBase * 0.87 + 4));
			} else if (fBone && !mBone) {
				const strength = Math.max(0.45, fGray / 255);
				rgba[p] = Math.round(56 * strength);
				rgba[p + 1] = Math.round(189 * strength);
				rgba[p + 2] = Math.round(248 * strength);
			} else if (!fBone && mBone) {
				const strength = Math.max(0.45, mGray / 255);
				rgba[p] = Math.round(245 * strength);
				rgba[p + 1] = Math.round(158 * strength);
				rgba[p + 2] = Math.round(11 * strength);
			} else {
				const bg = mValid ? Math.round((fGray + mGray) * 0.32) : Math.round(fGray * 0.45);
				rgba[p] = bg;
				rgba[p + 1] = bg;
				rgba[p + 2] = bg;
			}
			rgba[p + 3] = 255;
		}
	}
	return rgba;
}

/**
 * Считает 2D карту разницы костной ткани по активному срезу через `computeSignedDistanceMapSlice`.
 */
export function computeActiveSliceDistanceMap(
	fixedSlice: ExtractedCompareSlice,
	alignedMovingData: Float32Array,
	boneThresholdHu = DEFAULT_COMPARE_BONE_THRESHOLD_HU,
	suppressThinWalls = true,
): SignedDistanceMapSliceResult {
	return computeSignedDistanceMapSlice(
		fixedSlice,
		{
			width: fixedSlice.width,
			height: fixedSlice.height,
			data: alignedMovingData,
			zMm: fixedSlice.zMm,
		},
		createIdentityMatrix4x4(),
		{ x: fixedSlice.spacingX, y: fixedSlice.spacingY },
		{ boneThresholdHu, suppressThinWalls },
	);
}

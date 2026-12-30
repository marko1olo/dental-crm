/**
 * voxelSliceDecoder.ts — Layer 2 Zero-Copy Slice Voxel HU Calibration & Clip Telemetry
 *
 * Splits unflipped fast-paths (unmasked/masked x integer/float) and flipped decoding
 * into flat loops to minimize cognitive complexity without per-voxel allocations.
 */

import {
  decodeStoredSampleValue,
  resolveEffectiveBitsMask,
  type EffectiveDicomBitsMask,
} from "../dicomMultiFrameParser";
import type { DecodeSliceVoxelsParams, DecodeSliceVoxelsResult } from "./types";

interface SliceClipStats {
  localMin: number;
  localMax: number;
  clippedLowCount: number;
  clippedHighCount: number;
  preClipMin: number;
  preClipMax: number;
}

function createSliceClipStats(): SliceClipStats {
  return {
    localMin: 32767,
    localMax: -32768,
    clippedLowCount: 0,
    clippedHighCount: 0,
    preClipMin: Infinity,
    preClipMax: -Infinity,
  };
}

function recordFloatHu(rawHu: number, stats: SliceClipStats): number {
  if (!Number.isFinite(rawHu)) {
    if (rawHu === Infinity) {
      stats.clippedHighCount++;
      return 32767;
    }
    stats.clippedLowCount++;
    return -32768;
  }
  const hu = Math.round(rawHu);
  if (hu < stats.preClipMin) stats.preClipMin = hu;
  if (hu > stats.preClipMax) stats.preClipMax = hu;
  if (hu < -32768) {
    stats.clippedLowCount++;
    return -32768;
  }
  if (hu > 32767) {
    stats.clippedHighCount++;
    return 32767;
  }
  return hu;
}

function decodeUnflippedUnmaskedLinear(
  rawSlice: Int16Array | Uint16Array,
  voxelData: Int16Array,
  baseIdx: number,
  sliceVoxelCount: number,
  intIntercept: number,
  stats: SliceClipStats,
): void {
  let { localMin, localMax, clippedLowCount, clippedHighCount, preClipMin, preClipMax } = stats;
  for (let i = 0; i < sliceVoxelCount; i++) {
    const val = ((rawSlice[i] ?? 0) + intIntercept) | 0;
    if (val < preClipMin) preClipMin = val;
    if (val > preClipMax) preClipMax = val;
    let hu = val;
    if (val < -32768) {
      clippedLowCount++;
      hu = -32768;
    } else if (val > 32767) {
      clippedHighCount++;
      hu = 32767;
    }
    voxelData[baseIdx + i] = hu;
    if (hu < localMin) localMin = hu;
    if (hu > localMax) localMax = hu;
  }
  stats.localMin = localMin;
  stats.localMax = localMax;
  stats.clippedLowCount = clippedLowCount;
  stats.clippedHighCount = clippedHighCount;
  stats.preClipMin = preClipMin;
  stats.preClipMax = preClipMax;
}

function decodeUnflippedUnmaskedFloat(
  rawSlice: Int16Array | Uint16Array,
  voxelData: Int16Array,
  baseIdx: number,
  sliceVoxelCount: number,
  isSigned: boolean,
  safeSlope: number,
  safeIntercept: number,
  stats: SliceClipStats,
): void {
  for (let i = 0; i < sliceVoxelCount; i++) {
    let val = rawSlice[i] ?? 0;
    if (isSigned) val = (val << 16) >> 16;
    const clamped = recordFloatHu(val * safeSlope + safeIntercept, stats);
    voxelData[baseIdx + i] = clamped;
    if (clamped < stats.localMin) stats.localMin = clamped;
    if (clamped > stats.localMax) stats.localMax = clamped;
  }
}

function decodeUnflippedMaskedLinear(
  rawSlice: Int16Array | Uint16Array,
  voxelData: Int16Array,
  baseIdx: number,
  sliceVoxelCount: number,
  isSigned: boolean,
  intIntercept: number,
  maskParams: EffectiveDicomBitsMask,
  stats: SliceClipStats,
): void {
  const { mask, signBit, signExt } = maskParams;
  let { localMin, localMax, clippedLowCount, clippedHighCount, preClipMin, preClipMax } = stats;
  for (let i = 0; i < sliceVoxelCount; i++) {
    let val = (rawSlice[i] ?? 0) & mask;
    if (isSigned && (val & signBit) !== 0) val -= signExt;
    const hu = (val + intIntercept) | 0;
    if (hu < preClipMin) preClipMin = hu;
    if (hu > preClipMax) preClipMax = hu;
    let clamped = hu;
    if (hu < -32768) {
      clippedLowCount++;
      clamped = -32768;
    } else if (hu > 32767) {
      clippedHighCount++;
      clamped = 32767;
    }
    voxelData[baseIdx + i] = clamped;
    if (clamped < localMin) localMin = clamped;
    if (clamped > localMax) localMax = clamped;
  }
  stats.localMin = localMin;
  stats.localMax = localMax;
  stats.clippedLowCount = clippedLowCount;
  stats.clippedHighCount = clippedHighCount;
  stats.preClipMin = preClipMin;
  stats.preClipMax = preClipMax;
}

function decodeUnflippedMaskedFloat(
  rawSlice: Int16Array | Uint16Array,
  voxelData: Int16Array,
  baseIdx: number,
  sliceVoxelCount: number,
  isSigned: boolean,
  safeSlope: number,
  safeIntercept: number,
  maskParams: EffectiveDicomBitsMask,
  stats: SliceClipStats,
): void {
  const { mask, signBit, signExt } = maskParams;
  for (let i = 0; i < sliceVoxelCount; i++) {
    let val = (rawSlice[i] ?? 0) & mask;
    if (isSigned && (val & signBit) !== 0) val -= signExt;
    const clamped = recordFloatHu(val * safeSlope + safeIntercept, stats);
    voxelData[baseIdx + i] = clamped;
    if (clamped < stats.localMin) stats.localMin = clamped;
    if (clamped > stats.localMax) stats.localMax = clamped;
  }
}

function decodeFlippedSlice(
  params: DecodeSliceVoxelsParams,
  safeSlope: number,
  safeIntercept: number,
  maskParams: EffectiveDicomBitsMask,
  stats: SliceClipStats,
): void {
  const { rawSlice, voxelData, baseIdx, width, height, isSigned, isLinearInteger, intIntercept, flipX, flipY } =
    params;
  for (let y = 0; y < height; y++) {
    const srcY = flipY ? height - 1 - y : y;
    const rowOffset = baseIdx + y * width;
    const srcRowOffset = srcY * width;
    for (let x = 0; x < width; x++) {
      const srcX = flipX ? width - 1 - x : x;
      const raw = rawSlice[srcRowOffset + srcX] ?? 0;
      const val = decodeStoredSampleValue(raw, maskParams, isSigned);
      const clamped = isLinearInteger
        ? recordFloatHu((val + intIntercept) | 0, stats)
        : recordFloatHu(val * safeSlope + safeIntercept, stats);
      voxelData[rowOffset + x] = clamped;
      if (clamped < stats.localMin) stats.localMin = clamped;
      if (clamped > stats.localMax) stats.localMax = clamped;
    }
  }
}

/**
 * High-performance slice voxel decoding with Hounsfield Unit calibration,
 * optional coordinate flip, min/max calculation, and Int16 saturation telemetry.
 */
export function decodeSliceVoxels(params: DecodeSliceVoxelsParams): DecodeSliceVoxelsResult {
  const {
    rawSlice,
    voxelData,
    baseIdx,
    sliceVoxelCount,
    bitsStored,
    isSigned,
    isLinearInteger,
    intIntercept,
    slope,
    intercept,
    hasEmbeddedOverlay,
    flipX,
    flipY,
  } = params;

  const safeSlope = Number.isFinite(slope) ? slope : 1.0;
  const safeIntercept = Number.isFinite(intercept) ? intercept : 0.0;
  const maskParams = resolveEffectiveBitsMask(bitsStored, isSigned, hasEmbeddedOverlay === true);
  const stats = createSliceClipStats();

  if (flipX || flipY) {
    decodeFlippedSlice(params, safeSlope, safeIntercept, maskParams, stats);
  } else if (!maskParams.shouldMask) {
    if (isLinearInteger) {
      decodeUnflippedUnmaskedLinear(rawSlice, voxelData, baseIdx, sliceVoxelCount, intIntercept, stats);
    } else {
      decodeUnflippedUnmaskedFloat(
        rawSlice,
        voxelData,
        baseIdx,
        sliceVoxelCount,
        isSigned,
        safeSlope,
        safeIntercept,
        stats,
      );
    }
  } else if (isLinearInteger) {
    decodeUnflippedMaskedLinear(
      rawSlice,
      voxelData,
      baseIdx,
      sliceVoxelCount,
      isSigned,
      intIntercept,
      maskParams,
      stats,
    );
  } else {
    decodeUnflippedMaskedFloat(
      rawSlice,
      voxelData,
      baseIdx,
      sliceVoxelCount,
      isSigned,
      safeSlope,
      safeIntercept,
      maskParams,
      stats,
    );
  }

  return {
    minHU: stats.localMin,
    maxHU: stats.localMax,
    clippedVoxelCount: stats.clippedLowCount + stats.clippedHighCount,
    clippedLowCount: stats.clippedLowCount,
    clippedHighCount: stats.clippedHighCount,
    preClipMinHU: Number.isFinite(stats.preClipMin) ? stats.preClipMin : stats.localMin,
    preClipMaxHU: Number.isFinite(stats.preClipMax) ? stats.preClipMax : stats.localMax,
  };
}

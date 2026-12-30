/**
 * voxelCalibration.ts — Layer 1 Pure BitsStored Masking, HU Calibration & Int16 Clip Telemetry
 *
 * Preserves Batch152 single-Int16Array clip telemetry and CT5 unsigned 14-bit semantics.
 */

import type { EffectiveDicomBitsMask, Int16ClipCounters } from "./types";

/**
 * Resolves whether BitsStored (< 16) masking should be applied to raw pixel words.
 * - Signed pixels (PixelRepresentation = 1): always mask & sign-extend.
 * - Unsigned pixels (PixelRepresentation = 0) with retired embedded overlay planes
 *   in repeating group 60xx (PS3.3 C.9.2): mask to strip overlay bits above BitsStored.
 * - Unsigned pixels without embedded overlays: read the full uint16 sample so CBCT
 *   high-density values > (2^BitsStored - 1) (e.g. metal/fillings) never wrap around.
 */
export function resolveEffectiveBitsMask(
  bitsStored: number,
  isSigned: boolean,
  hasEmbeddedOverlay = false,
): EffectiveDicomBitsMask {
  const safeBits =
    Number.isFinite(bitsStored) && bitsStored > 0 && bitsStored <= 16
      ? Math.trunc(bitsStored)
      : 16;
  const shouldMask = safeBits < 16 && (isSigned || hasEmbeddedOverlay);
  return {
    bitsStored: safeBits,
    shouldMask,
    mask: shouldMask ? (1 << safeBits) - 1 : 0xffff,
    signBit: shouldMask ? 1 << (safeBits - 1) : 0x8000,
    signExt: shouldMask ? 1 << safeBits : 0x10000,
  };
}

export function createInt16ClipCounters(): Int16ClipCounters {
  return {
    clippedLowCount: 0,
    clippedHighCount: 0,
    preClipMin: Infinity,
    preClipMax: -Infinity,
  };
}

export function calibrateFloatToInt16WithClip(
  rawHu: number,
  counters: Int16ClipCounters,
): number {
  if (!Number.isFinite(rawHu)) {
    if (rawHu === Infinity) {
      counters.clippedHighCount++;
      return 32767;
    }
    counters.clippedLowCount++;
    return -32768;
  }
  const hu = Math.round(rawHu);
  if (hu < counters.preClipMin) counters.preClipMin = hu;
  if (hu > counters.preClipMax) counters.preClipMax = hu;
  if (hu < -32768) {
    counters.clippedLowCount++;
    return -32768;
  }
  if (hu > 32767) {
    counters.clippedHighCount++;
    return 32767;
  }
  return hu;
}

export function buildClipTelemetryFields(
  counters: Int16ClipCounters,
  fallbackMinHU: number,
  fallbackMaxHU: number,
): {
  clippedVoxelCount: number;
  clippedLowCount?: number | undefined;
  clippedHighCount?: number | undefined;
  preClipMinHU?: number | undefined;
  preClipMaxHU?: number | undefined;
} {
  const clippedVoxelCount = counters.clippedLowCount + counters.clippedHighCount;
  if (clippedVoxelCount <= 0) {
    return { clippedVoxelCount: 0 };
  }
  return {
    clippedVoxelCount,
    clippedLowCount: counters.clippedLowCount,
    clippedHighCount: counters.clippedHighCount,
    preClipMinHU: Number.isFinite(counters.preClipMin) ? counters.preClipMin : fallbackMinHU,
    preClipMaxHU: Number.isFinite(counters.preClipMax) ? counters.preClipMax : fallbackMaxHU,
  };
}

export function decodeStoredSampleValue(
  rawWord: number,
  maskParams: EffectiveDicomBitsMask,
  isSigned: boolean,
): number {
  let val = maskParams.shouldMask ? rawWord & maskParams.mask : rawWord;
  if (isSigned) {
    if (maskParams.shouldMask) {
      if ((val & maskParams.signBit) !== 0) {
        val -= maskParams.signExt;
      }
    } else {
      val = (val << 16) >> 16;
    }
  }
  return val;
}

/**
 * Calibrates raw pixel word into Hounsfield Units (HU) according to DICOM PS 3.5 & PS 3.3:
 * 1. Conditional BitsStored masking (always for signed, for unsigned only with embedded 60xx overlay).
 * 2. Proper two's complement sign extension when PixelRepresentation === 1.
 * 3. RescaleSlope and RescaleIntercept calibration: HU = raw * slope + intercept.
 * 4. Clamping to [-32768, 32767] for 16-bit signed storage.
 */
export function calibrateMultiFrameVoxel(
  rawWord: number,
  bitsStored: number,
  isSigned: boolean,
  slope: number,
  intercept: number,
  hasEmbeddedOverlay = false,
): number {
  const maskParams = resolveEffectiveBitsMask(bitsStored, isSigned, hasEmbeddedOverlay);
  const val = decodeStoredSampleValue(rawWord, maskParams, isSigned);

  const s = Number.isFinite(slope) && slope > 0 ? slope : 1.0;
  const inter = Number.isFinite(intercept) ? intercept : 0.0;
  const hu = Math.round(val * s + inter);
  return Math.max(-32768, Math.min(32767, hu));
}

/**
 * dicomProgressiveLod.ts — Rapid Progressive LOD Generator for CBCT Ingestion
 *
 * Rapidly constructs an initial 2x downsampled LOD 1 volume in < 50ms
 * directly from raw slice buffers so 3D MPR planes are rendered immediately
 * while full-resolution streaming ingestion proceeds in background.
 */

import type { CbctVoxelVolume } from "./cbctMprMath";
import {
  buildClipTelemetryFields,
  calibrateFloatToInt16WithClip,
  createInt16ClipCounters,
  decodeStoredSampleValue,
  resolveEffectiveBitsMask,
  type DicomSliceEntry,
  type ParsedDicomSliceHeader,
} from "./dicomSliceHeaderParser";

interface UnalignedLodScratch {
  bytes: Uint8Array;
  i16: Int16Array;
  u16: Uint16Array;
}

function readRawSliceView(
  buffer: ArrayBuffer,
  offset: number,
  sliceVoxelCount: number,
  isSigned: boolean,
  scratchHolder: { value: UnalignedLodScratch | null },
): Int16Array | Uint16Array {
  const safeOffset = Number.isFinite(offset) && offset >= 0 ? Math.floor(offset) : 0;
  if (safeOffset % 2 === 0 && buffer.byteLength >= safeOffset + sliceVoxelCount * 2) {
    return isSigned
      ? new Int16Array(buffer, safeOffset, sliceVoxelCount)
      : new Uint16Array(buffer, safeOffset, sliceVoxelCount);
  }
  const availableBytes = Math.min(sliceVoxelCount * 2, Math.max(0, buffer.byteLength - safeOffset));
  const evenByteLength = availableBytes - (availableBytes % 2);
  if (evenByteLength <= 0) {
    return isSigned ? new Int16Array(0) : new Uint16Array(0);
  }
  if (!scratchHolder.value || scratchHolder.value.bytes.byteLength < evenByteLength) {
    const scratchBuf = new ArrayBuffer(evenByteLength);
    scratchHolder.value = {
      bytes: new Uint8Array(scratchBuf),
      i16: new Int16Array(scratchBuf),
      u16: new Uint16Array(scratchBuf),
    };
  }
  const scratch = scratchHolder.value;
  scratch.bytes.set(new Uint8Array(buffer, safeOffset, evenByteLength), 0);
  const typed = isSigned ? scratch.i16 : scratch.u16;
  const count = Math.min(sliceVoxelCount, Math.floor(evenByteLength / 2));
  return typed.length === count ? typed : typed.subarray(0, count);
}

export function generateProgressiveLodVolume(
  sliceEntries: readonly DicomSliceEntry[],
  refHeader: ParsedDicomSliceHeader,
  computedSpacingZ: number,
  flipX: boolean,
  flipY: boolean,
): CbctVoxelVolume {
  const width = refHeader.cols;
  const height = refHeader.rows;
  const depth = sliceEntries.length;

  const lodWidth = Math.max(1, Math.floor(width / 2));
  const lodHeight = Math.max(1, Math.floor(height / 2));
  const stepZ = depth >= 4 ? 2 : 1;
  const sampledIndices: number[] = [];
  for (let z = 0; z < depth; z += stepZ) {
    sampledIndices.push(z);
  }
  const lodDepth = sampledIndices.length;

  const physicalWidthMm = width * refHeader.pixelSpacing.x;
  const physicalHeightMm = height * refHeader.pixelSpacing.y;
  const physicalDepthMm = depth * computedSpacingZ;

  const lodSpacingX = refHeader.pixelSpacing.x * 2;
  const lodSpacingY = refHeader.pixelSpacing.y * 2;
  const lodSpacingZ = lodDepth > 1 ? physicalDepthMm / lodDepth : computedSpacingZ;

  const totalLodVoxels = lodWidth * lodHeight * lodDepth;
  const lodData = new Int16Array(totalLodVoxels);

  const isSigned = refHeader.pixelRepresentation === 1;
  const bitsStored = refHeader.bitsStored > 0 && refHeader.bitsStored <= 16 ? refHeader.bitsStored : 16;
  const slope = Number.isFinite(refHeader.rescaleSlope) && refHeader.rescaleSlope > 0 ? refHeader.rescaleSlope : 1.0;
  const intercept = Number.isFinite(refHeader.rescaleIntercept) ? refHeader.rescaleIntercept : 0.0;
  const isLinearInteger = slope === 1.0 && Number.isInteger(intercept);
  const intIntercept = intercept | 0;

  let minHU = 32767;
  let maxHU = -32768;
  let hasSample = false;
  const clipCounters = createInt16ClipCounters();
  const scratchHolder: { value: UnalignedLodScratch | null } = { value: null };

  const srcSliceVoxelCount = width * height;

  for (let lz = 0; lz < lodDepth; lz++) {
    const origZ = sampledIndices[lz];
    const entry = origZ !== undefined ? sliceEntries[origZ] : undefined;
    if (!entry || !entry.buffer) continue;

    const sliceHasOverlay = entry.header.hasEmbeddedOverlay ?? refHeader.hasEmbeddedOverlay ?? false;
    const maskParams = resolveEffectiveBitsMask(bitsStored, isSigned, sliceHasOverlay);
    const rawSlice = readRawSliceView(
      entry.buffer,
      entry.header.pixelDataByteOffset,
      srcSliceVoxelCount,
      isSigned,
      scratchHolder,
    );

    const dstSliceOffset = lz * (lodWidth * lodHeight);

    for (let ly = 0; ly < lodHeight; ly++) {
      const sy = ly * 2;
      const srcY = flipY ? height - 1 - sy : sy;
      const srcRow = srcY * width;
      const dstRow = dstSliceOffset + ly * lodWidth;

      for (let lx = 0; lx < lodWidth; lx++) {
        const sx = lx * 2;
        const srcX = flipX ? width - 1 - sx : sx;
        const raw = rawSlice[srcRow + srcX] ?? 0;
        const val = decodeStoredSampleValue(raw, maskParams, isSigned);
        const clamped = calibrateFloatToInt16WithClip(
          isLinearInteger ? ((val + intIntercept) | 0) : val * slope + intercept,
          clipCounters,
        );
        lodData[dstRow + lx] = clamped;
        hasSample = true;
        if (clamped < minHU) minHU = clamped;
        if (clamped > maxHU) maxHU = clamped;
      }
    }
  }
  scratchHolder.value = null;

  const safeMinHU = hasSample ? minHU : 0;
  const safeMaxHU = hasSample ? maxHU : 0;

  return {
    id: `progressive-lod-${Date.now()}`,
    dimensions: { width: lodWidth, height: lodHeight, depth: lodDepth },
    spacingMm: { x: lodSpacingX, y: lodSpacingY, z: lodSpacingZ },
    originMm: { x: -physicalWidthMm * 0.5, y: -physicalHeightMm * 0.5, z: -physicalDepthMm * 0.5 },
    physicalSizeMm: { x: physicalWidthMm, y: physicalHeightMm, z: physicalDepthMm },
    data: lodData,
    minHU: safeMinHU,
    maxHU: safeMaxHU,
    ...buildClipTelemetryFields(clipCounters, safeMinHU, safeMaxHU),
    rescaleSlope: slope,
    rescaleIntercept: intercept,
    bitsStored: refHeader.bitsStored > 0 && refHeader.bitsStored <= 32 ? refHeader.bitsStored : undefined,
    bitsAllocated: refHeader.bitsAllocated > 0 && refHeader.bitsAllocated <= 32 ? refHeader.bitsAllocated : undefined,
    defaultWindowWidth: refHeader.windowWidth > 0 ? refHeader.windowWidth : 4400,
    defaultWindowLevel: refHeader.windowCenter !== 0 ? refHeader.windowCenter : 1300,
    imageOrientationPatient: refHeader.imageOrientationPatient,
    isFlippedX: flipX,
    isFlippedY: flipY,
    isProgressivePreview: true,
    lodLevel: 1,
    isDisposed: false,
  };
}

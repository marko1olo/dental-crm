/**
 * dicomSliceHeaderParser.ts — Thin Facade for DICOM Part 10 Header & Geometry Parser
 *
 * Delegates to cohesive acyclic modules under `./dicomHeaderParser/`:
 * - `types.ts` (Layer 0: pure contracts)
 * - `transferSyntaxMeta.ts` (Layer 1: UIDs, meta-header end, geometry, HU calibration)
 * - `tagValueReaders.ts` (Layer 2: per-group zero-copy tag readers & header finalizer)
 * - `voxelSliceDecoder.ts` (Layer 2: zero-copy slice HU calibration & clip telemetry)
 *
 * Preserves 100% export and behavioral parity with all existing callers.
 */

import { createDicomOverlayPlaneTracker } from "./dicomMultiFrame/overlayAndHeaderReaders";
import {
  applyDicomTagToState,
  createInitialHeaderParseState,
  finalizeParsedDicomHeader,
  isOverlayDicomGroup,
  isRelevantDicomGroup,
  readDicomTagFrame,
} from "./dicomHeaderParser/tagValueReaders";
import type { ParsedDicomSliceHeader } from "./dicomHeaderParser/types";

export {
  buildClipTelemetryFields,
  calibrateFloatToInt16WithClip,
  createInt16ClipCounters,
  decodeStoredSampleValue,
  resolveEffectiveBitsMask,
} from "./dicomMultiFrame/voxelCalibration";
export type {
  EffectiveDicomBitsMask,
  Int16ClipCounters,
} from "./dicomMultiFrame/types";
export {
  filterConsistentDicomSeries,
  isCompressedDicomTransferSyntax,
  type UniversalSeriesFilterResult,
  type UniversalSeriesSliceMeta,
} from "@dental/shared/radiology";
export {
  DICOM_TRANSFER_SYNTAX,
  computeSliceNormalDistance,
  extractCalibratedVoxelHU,
  findDicomMetaEndOffset,
  isEncapsulatedTransferSyntax,
  isLocalizerOrScoutSlice,
  isValidTransferSyntax,
} from "./dicomHeaderParser/transferSyntaxMeta";
export { decodeSliceVoxels } from "./dicomHeaderParser/voxelSliceDecoder";
export type {
  DecodeSliceVoxelsParams,
  DecodeSliceVoxelsResult,
  DicomSliceEntry,
  ParsedDicomSliceHeader,
} from "./dicomHeaderParser/types";

/**
 * Parses raw DICOM Part 10 buffer and extracts slice header tags and geometry.
 */
export function parseDicomSliceHeader(buffer: ArrayBuffer): ParsedDicomSliceHeader {
  const view = new DataView(buffer);
  const byteLength = buffer.byteLength;
  const state = createInitialHeaderParseState();
  const overlayTracker = createDicomOverlayPlaneTracker();

  // Scan up to 256KB or byteLength for standard DICOM tags
  const maxHeaderSearch = Math.min(byteLength - 8, 262144);

  for (let i = 128; i < maxHeaderSearch; i += 2) {
    if (state.pixelDataOffset > 0 && i >= state.pixelDataOffset - 4) {
      break;
    }

    const group = view.getUint16(i, true);
    const element = view.getUint16(i + 2, true);
    if (!isRelevantDicomGroup(group)) continue;

    const frame = readDicomTagFrame(view, i, byteLength, group, element);
    if (!frame) break;

    if (group === 0x7fe0 && element === 0x0010) {
      state.pixelDataLength = frame.tagLen;
      state.pixelDataOffset = frame.tagValOff;
      break;
    }

    if (isOverlayDicomGroup(group)) {
      overlayTracker.recordTag(
        group,
        element,
        frame.isExplicit,
        frame.vr,
        frame.tagLen,
        frame.tagValOff,
        view,
        byteLength,
        state.bitsAllocated,
      );
      continue;
    }

    applyDicomTagToState(buffer, view, byteLength, frame, state);
  }

  return finalizeParsedDicomHeader(
    state,
    byteLength,
    overlayTracker.hasEmbeddedOverlay(state.bitsStored, state.bitsAllocated),
  );
}

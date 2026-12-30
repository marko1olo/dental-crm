/**
 * dicomMultiFrameParser.ts — Thin Facade for Multi-Frame DICOM Header & Functional Groups Parser
 *
 * Delegates to cohesive acyclic DAG modules under `./dicomMultiFrame/`:
 * - `types.ts` (Layer 0: pure contracts)
 * - `voxelCalibration.ts` (Layer 1: BitsStored masking, HU calibration, Int16 clip telemetry)
 * - `tagFrameReader.ts` (Layer 1: zero-copy tag framing, cached decoders, SQ depth helpers)
 * - `overlayAndHeaderReaders.ts` (Layer 2: 60xx overlay tracker, per-group readers, finalizer)
 *
 * Preserves 100% export parity with all callers and adds long-VR bounds guards + SQ nesting safety
 * without breaking Shared/PerFrameFunctionalGroupsSequence geometry tags.
 */

import {
  applyMultiFrameTagToState,
  createDicomOverlayPlaneTracker,
  createInitialMultiFrameState,
  finalizeMultiFrameHeader,
} from "./dicomMultiFrame/overlayAndHeaderReaders";
import {
  advancePastEvenTagPayload,
  decodeAsciiTagView,
  enterSequenceScope,
  findDicomDataStartOffset,
  handleSequenceDelimiter,
  isInsideFunctionalGroup,
  isOverlayDicomGroup,
  isRelevantMultiFrameGroup,
  isSequenceStartFrame,
  pruneClosedSequences,
  readMultiFrameTagFrame,
} from "./dicomMultiFrame/tagFrameReader";
import type {
  MultiFrameDicomHeader,
  MultiFrameTagFrame,
  SequenceStackEntry,
} from "./dicomMultiFrame/types";

export { createDicomOverlayPlaneTracker } from "./dicomMultiFrame/overlayAndHeaderReaders";
export { decodeDicomString } from "./dicomMultiFrame/tagFrameReader";
export {
  buildClipTelemetryFields,
  calibrateFloatToInt16WithClip,
  calibrateMultiFrameVoxel,
  createInt16ClipCounters,
  decodeStoredSampleValue,
  resolveEffectiveBitsMask,
} from "./dicomMultiFrame/voxelCalibration";
export type {
  EffectiveDicomBitsMask,
  Int16ClipCounters,
  MultiFrameDicomHeader,
} from "./dicomMultiFrame/types";

function parseNumberOfFramesTagValue(
  buffer: ArrayBuffer,
  view: DataView,
  byteLength: number,
  frame: MultiFrameTagFrame,
): number | null {
  if (frame.tagLen > 0 && frame.tagLen <= 16 && frame.tagValOff + frame.tagLen <= byteLength) {
    const str = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
    const frames = Number.parseInt(str, 10);
    if (!Number.isNaN(frames)) {
      return frames;
    }
  }
  if (frame.tagLen === 2 && frame.tagValOff + 2 <= byteLength) {
    return view.getUint16(frame.tagValOff, true);
  }
  if (frame.tagLen === 4 && frame.tagValOff + 4 <= byteLength) {
    return view.getUint32(frame.tagValOff, true);
  }
  return null;
}

/**
 * Fast discriminator checking whether the provided ArrayBuffer is a Multi-Frame DICOM
 * by searching for top-level DICOM Tag (0028, 0008) Number of Frames > 1.
 */
export function isMultiFrameDicom(buffer: ArrayBuffer): boolean {
  if (!buffer || buffer.byteLength < 132) return false;

  const view = new DataView(buffer);
  const byteLength = buffer.byteLength;
  const startOffset = findDicomDataStartOffset(view, byteLength);
  const sqStack: SequenceStackEntry[] = [];

  // Scan header up to 512KB for top-level tag (0028, 0008)
  const maxSearch = Math.min(byteLength - 8, 524288);
  for (let i = startOffset; i < maxSearch; i += 2) {
    pruneClosedSequences(sqStack, i);
    const group = view.getUint16(i, true);
    const element = view.getUint16(i + 2, true);
    if (group === 0) continue;

    const delimNext = handleSequenceDelimiter(group, element, i, sqStack);
    if (delimNext !== null) {
      i = delimNext;
      continue;
    }
    if (sqStack.length === 0 && group === 0x7fe0 && element === 0x0010) {
      break;
    }

    const frame = readMultiFrameTagFrame(view, i, byteLength, group, element);
    if (!frame) break;
    if (isSequenceStartFrame(frame, byteLength)) {
      i = enterSequenceScope(frame, sqStack);
      continue;
    }
    if (group === 0x0028 && element === 0x0008 && sqStack.length === 0) {
      const frames = parseNumberOfFramesTagValue(buffer, view, byteLength, frame);
      if (frames !== null) return frames > 1;
    }
    if (sqStack.length > 0 && isRelevantMultiFrameGroup(group)) {
      const jumped = advancePastEvenTagPayload(frame, byteLength);
      if (jumped !== null) i = jumped;
    }
  }

  return false;
}

/**
 * Parses all relevant Multi-Frame DICOM header tags and extracts spatial geometry.
 */
export function parseMultiFrameDicomHeader(buffer: ArrayBuffer): MultiFrameDicomHeader {
  const view = new DataView(buffer);
  const byteLength = buffer.byteLength;
  const state = createInitialMultiFrameState();
  const overlayTracker = createDicomOverlayPlaneTracker();
  const sqStack: SequenceStackEntry[] = [];
  const startOffset = findDicomDataStartOffset(view, byteLength);

  // Scan up to 2MB or byteLength - 8 for metadata tags
  const maxSearch = Math.min(byteLength - 8, 2097152);

  for (let i = startOffset; i < maxSearch; i += 2) {
    pruneClosedSequences(sqStack, i);
    if (state.pixelDataByteOffset > 0 && i >= state.pixelDataByteOffset - 4) {
      break;
    }

    const group = view.getUint16(i, true);
    const element = view.getUint16(i + 2, true);
    if (group === 0) continue;

    const delimNext = handleSequenceDelimiter(group, element, i, sqStack);
    if (delimNext !== null) {
      i = delimNext;
      continue;
    }

    const isRelevant = isRelevantMultiFrameGroup(group);
    const frame = readMultiFrameTagFrame(view, i, byteLength, group, element);
    if (!frame) break;

    if (isSequenceStartFrame(frame, byteLength)) {
      i = enterSequenceScope(frame, sqStack);
      continue;
    }

    if (!isRelevant) continue;

    const isTopLevel = sqStack.length === 0;
    const inFunctionalGroup = isInsideFunctionalGroup(sqStack);

    if (group === 0x7fe0 && element === 0x0010) {
      if (isTopLevel) {
        state.pixelDataByteLength = frame.tagLen;
        state.pixelDataByteOffset = frame.tagValOff;
        if (state.pixelDataByteLength === 0xffffffff) {
          state.isEncapsulated = true;
        }
        break;
      }
      const jumped = advancePastEvenTagPayload(frame, byteLength);
      if (jumped !== null) i = jumped;
      continue;
    }

    if (isOverlayDicomGroup(group)) {
      if (isTopLevel) {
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
      }
      continue;
    }

    applyMultiFrameTagToState(buffer, view, byteLength, frame, state, isTopLevel, inFunctionalGroup);

    const jumped = advancePastEvenTagPayload(frame, byteLength);
    if (jumped !== null) i = jumped;
  }

  return finalizeMultiFrameHeader(
    state,
    byteLength,
    overlayTracker.hasEmbeddedOverlay(state.bitsStored, state.bitsAllocated),
  );
}

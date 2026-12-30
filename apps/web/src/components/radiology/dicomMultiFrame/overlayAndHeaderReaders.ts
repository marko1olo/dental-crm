/**
 * overlayAndHeaderReaders.ts — Layer 2 Overlay Tracker, Per-Group Tag Readers & Header Finalizer
 *
 * Uses zero-copy Uint8Array views over the caller's ArrayBuffer and strict bounds guards.
 * FunctionalGroups nested geometry tags (IPP, PixelSpacing, SliceThickness, VOI/Rescale)
 * are allowed inside Shared/PerFrameFunctionalGroupsSequence; image matrix/pixel tags
 * are strictly restricted to top-level (sqDepth === 0).
 */

import {
  decodeAsciiTagView,
  decodeDicomString,
  hasReadableTagPayload,
} from "./tagFrameReader";
import type {
  MultiFrameDicomHeader,
  MultiFrameHeaderParseState,
  MultiFrameTagFrame,
} from "./types";

interface OverlayPlaneState {
  bitsAllocated?: number;
  bitPosition?: number;
  hasOverlayData?: boolean;
}

function recordOverlayPlaneTag(
  state: OverlayPlaneState,
  element: number,
  isExplicit: boolean,
  vr: string,
  tagLen: number,
  tagValOff: number,
  view: DataView,
  byteLength: number,
  imageBitsAllocated: number,
): void {
  if (element === 0x0100) {
    if (tagLen === 2 && tagValOff + 2 <= byteLength && (!isExplicit || vr === "US")) {
      const val = view.getUint16(tagValOff, true);
      if (val === 1 || val === 8 || val === 16 || val === imageBitsAllocated) {
        state.bitsAllocated = val;
      }
    }
    return;
  }
  if (element === 0x0102) {
    if (tagLen === 2 && tagValOff + 2 <= byteLength && (!isExplicit || vr === "US")) {
      const val = view.getUint16(tagValOff, true);
      const maxBit = Math.max(16, imageBitsAllocated);
      if (val >= 0 && val < maxBit) {
        state.bitPosition = val;
      }
    }
    return;
  }
  if (element === 0x3000 && tagLen > 0 && (!isExplicit || vr === "OB" || vr === "OW" || vr === "UN")) {
    state.hasOverlayData = true;
  }
}

/**
 * Tracks DICOM repeating Overlay Plane groups (6000..601E, even) per PS3.3 C.9.2.
 * Separate modern overlays carry OverlayBitsAllocated=1, OverlayBitPosition=0, and (60xx,3000).
 * Retired embedded overlays omit (60xx,3000) and store bits inside (7FE0,0010) with
 * OverlayBitsAllocated > 1 or OverlayBitPosition >= BitsStored.
 */
export function createDicomOverlayPlaneTracker() {
  const groups = new Map<number, OverlayPlaneState>();

  const getOrCreate = (group: number): OverlayPlaneState => {
    let state = groups.get(group);
    if (!state) {
      state = {};
      groups.set(group, state);
    }
    return state;
  };

  return {
    recordTag(
      group: number,
      element: number,
      isExplicit: boolean,
      vr: string,
      tagLen: number,
      tagValOff: number,
      view: DataView,
      byteLength: number,
      imageBitsAllocated: number,
    ): void {
      if (element !== 0x0100 && element !== 0x0102 && element !== 0x3000) return;
      recordOverlayPlaneTag(
        getOrCreate(group),
        element,
        isExplicit,
        vr,
        tagLen,
        tagValOff,
        view,
        byteLength,
        imageBitsAllocated,
      );
    },
    hasEmbeddedOverlay(bitsStored: number, imageBitsAllocated: number): boolean {
      const safeStored =
        Number.isFinite(bitsStored) && bitsStored > 0 && bitsStored <= 16
          ? Math.trunc(bitsStored)
          : 16;
      const safeAlloc = imageBitsAllocated === 8 ? 8 : 16;
      if (safeStored >= safeAlloc || safeStored >= 16) return false;
      for (const state of groups.values()) {
        if (state.hasOverlayData) continue;
        if (state.bitsAllocated !== undefined && state.bitsAllocated > 1) return true;
        if (state.bitPosition !== undefined && state.bitPosition >= safeStored) return true;
      }
      return false;
    },
  };
}

export function createInitialMultiFrameState(): MultiFrameHeaderParseState {
  return {
    rows: 512,
    cols: 512,
    numberOfFrames: 1,
    bitsAllocated: 16,
    bitsStored: 16,
    highBit: 15,
    pixelRepresentation: 0,
    pixelSpacingX: 0.20,
    pixelSpacingY: 0.20,
    sliceThickness: 0.0,
    spacingBetweenSlices: 0.0,
    rescaleSlope: 1.0,
    rescaleIntercept: 0.0,
    windowCenter: 1300.0,
    windowWidth: 4400.0,
    pixelDataByteOffset: -1,
    pixelDataByteLength: 0,
    patientName: "",
    patientId: "",
    studyDate: "",
    seriesDescription: "",
    sopClassUid: "",
    imageType: "ORIGINAL\\PRIMARY\\AXIAL",
    transferSyntaxUid: "",
    isEncapsulated: false,
    zPositions: [],
  };
}

function readAsciiFloat(buffer: ArrayBuffer, frame: MultiFrameTagFrame): number | null {
  const str = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
  const val = Number.parseFloat(str);
  return Number.isNaN(val) ? null : val;
}

function applyGroup0002Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (frame.element !== 0x0010 || !hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) {
    return;
  }
  state.transferSyntaxUid = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
  if (
    state.transferSyntaxUid.startsWith("1.2.840.10008.1.2.4") ||
    state.transferSyntaxUid === "1.2.840.10008.1.2.5"
  ) {
    state.isEncapsulated = true;
  }
}

function applyGroup0008Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  if (frame.element === 0x0008) {
    state.imageType = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
  } else if (frame.element === 0x0016) {
    state.sopClassUid = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
  } else if (frame.element === 0x0020) {
    state.studyDate = decodeAsciiTagView(buffer, frame.tagValOff, Math.min(frame.tagLen, 12));
  } else if (frame.element === 0x103e) {
    state.seriesDescription = decodeDicomString(
      new Uint8Array(buffer, frame.tagValOff, Math.min(frame.tagLen, 128)),
    );
  }
}

function applyGroup0010Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  if (frame.element === 0x0010) {
    const decoded = decodeDicomString(
      new Uint8Array(buffer, frame.tagValOff, Math.min(frame.tagLen, 128)),
    );
    if (decoded) state.patientName = decoded;
  } else if (frame.element === 0x0020) {
    state.patientId = decodeDicomString(
      new Uint8Array(buffer, frame.tagValOff, Math.min(frame.tagLen, 64)),
    );
  }
}

function applyGroup0018Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  const val = readAsciiFloat(buffer, frame);
  if (val === null || val <= 0) return;
  if (frame.element === 0x0050) state.sliceThickness = val;
  else if (frame.element === 0x0088) state.spacingBetweenSlices = val;
}

function applyGroup0020Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (frame.element !== 0x0032 || !hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) {
    return;
  }
  const str = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
  const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
  const zPos = parts[2];
  if (parts.length >= 3 && zPos !== undefined && !Number.isNaN(zPos)) {
    state.zPositions.push(zPos);
  }
}

function applyNumberOfFramesTag(
  buffer: ArrayBuffer,
  view: DataView,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  const str = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
  const num = Number.parseInt(str, 10);
  if (!Number.isNaN(num) && num > 0) {
    state.numberOfFrames = num;
    return;
  }
  if (frame.tagLen === 2) {
    const bVal = view.getUint16(frame.tagValOff, true);
    if (bVal > 0) state.numberOfFrames = bVal;
  } else if (frame.tagLen === 4) {
    const bVal = view.getUint32(frame.tagValOff, true);
    if (bVal > 0) state.numberOfFrames = bVal;
  }
}

function applyPixelSpacingTag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  const str = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
  const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
  if (parts.length < 2) return;
  const rowSpacing = parts[0];
  const colSpacing = parts[1];
  if (rowSpacing !== undefined && !Number.isNaN(rowSpacing) && rowSpacing > 0) {
    state.pixelSpacingY = rowSpacing;
  }
  if (colSpacing !== undefined && !Number.isNaN(colSpacing) && colSpacing > 0) {
    state.pixelSpacingX = colSpacing;
  }
}

function applyGroup0028GeometryTag(
  buffer: ArrayBuffer,
  view: DataView,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
  isTopLevel: boolean,
): void {
  if (frame.element === 0x0030) {
    applyPixelSpacingTag(buffer, byteLength, frame, state);
    return;
  }
  if (!isTopLevel) return;
  if (frame.element === 0x0008) {
    applyNumberOfFramesTag(buffer, view, byteLength, frame, state);
    return;
  }
  if (frame.tagValOff + 2 > byteLength) return;
  if (frame.element === 0x0010) state.rows = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0011) state.cols = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0100) state.bitsAllocated = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0101) state.bitsStored = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0102) state.highBit = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0103) state.pixelRepresentation = view.getUint16(frame.tagValOff, true);
}

function applyGroup0028WindowRescaleTag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  if (frame.element === 0x1050) {
    const str = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
    const val = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
    if (!Number.isNaN(val)) state.windowCenter = val;
  } else if (frame.element === 0x1051) {
    const str = decodeAsciiTagView(buffer, frame.tagValOff, frame.tagLen);
    const val = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
    if (!Number.isNaN(val) && val > 0) state.windowWidth = val;
  } else if (frame.element === 0x1052) {
    const val = readAsciiFloat(buffer, frame);
    if (val !== null) state.rescaleIntercept = val;
  } else if (frame.element === 0x1053) {
    const val = readAsciiFloat(buffer, frame);
    if (val !== null && val > 0) state.rescaleSlope = val;
  }
}

export function applyMultiFrameTagToState(
  buffer: ArrayBuffer,
  view: DataView,
  byteLength: number,
  frame: MultiFrameTagFrame,
  state: MultiFrameHeaderParseState,
  isTopLevel: boolean,
  inFunctionalGroup: boolean,
): void {
  const allowGeometry = isTopLevel || inFunctionalGroup;
  switch (frame.group) {
    case 0x0002:
      if (isTopLevel) applyGroup0002Tag(buffer, byteLength, frame, state);
      break;
    case 0x0008:
      if (isTopLevel) applyGroup0008Tag(buffer, byteLength, frame, state);
      break;
    case 0x0010:
      if (isTopLevel) applyGroup0010Tag(buffer, byteLength, frame, state);
      break;
    case 0x0018:
      if (allowGeometry) applyGroup0018Tag(buffer, byteLength, frame, state);
      break;
    case 0x0020:
      if (allowGeometry) applyGroup0020Tag(buffer, byteLength, frame, state);
      break;
    case 0x0028:
      if (frame.element >= 0x1050 && frame.element <= 0x1053) {
        if (allowGeometry) applyGroup0028WindowRescaleTag(buffer, byteLength, frame, state);
      } else if (allowGeometry) {
        applyGroup0028GeometryTag(buffer, view, byteLength, frame, state, isTopLevel);
      }
      break;
    default:
      break;
  }
}

function computePerFrameDeltaZ(zPositions: readonly number[], numberOfFrames: number): {
  perFrameDeltaZ: number;
  isZDescending: boolean;
} {
  if (zPositions.length < 2 || numberOfFrames <= 1) {
    return { perFrameDeltaZ: 0, isZDescending: false };
  }
  const firstZ = zPositions[0] ?? 0;
  const lastZ = zPositions[zPositions.length - 1] ?? 0;
  const isZDescending = firstZ > lastZ;
  const stepDeltas: number[] = [];
  for (let k = 1; k < zPositions.length; k++) {
    const curZ = zPositions[k];
    const prevZ = zPositions[k - 1];
    if (curZ === undefined || prevZ === undefined) continue;
    const delta = Math.abs(curZ - prevZ);
    if (delta > 0.001 && delta < 50.0) {
      stepDeltas.push(delta);
    }
  }
  if (stepDeltas.length > 0) {
    stepDeltas.sort((a, b) => a - b);
    return { perFrameDeltaZ: stepDeltas[Math.floor(stepDeltas.length / 2)] ?? 0, isZDescending };
  }
  const computed = Math.abs(lastZ - firstZ) / (zPositions.length - 1);
  return { perFrameDeltaZ: computed > 0.001 && computed < 50.0 ? computed : 0, isZDescending };
}

function resolveMultiFrameZGeometry(state: MultiFrameHeaderParseState): {
  zSpacing: number;
  isZDescending: boolean;
} {
  const { zPositions, numberOfFrames, spacingBetweenSlices, sliceThickness, pixelSpacingX } = state;
  const { perFrameDeltaZ, isZDescending } = computePerFrameDeltaZ(zPositions, numberOfFrames);

  let zSpacing = 0.20;
  if (spacingBetweenSlices > 0 && spacingBetweenSlices < 50.0) {
    zSpacing = spacingBetweenSlices;
  } else if (perFrameDeltaZ > 0.001 && perFrameDeltaZ < 50.0) {
    zSpacing = perFrameDeltaZ;
  } else if (sliceThickness > 0 && sliceThickness < 50.0) {
    zSpacing = sliceThickness;
  } else if (pixelSpacingX > 0) {
    zSpacing = pixelSpacingX;
  }

  return { zSpacing, isZDescending };
}

export function finalizeMultiFrameHeader(
  state: MultiFrameHeaderParseState,
  byteLength: number,
  hasEmbeddedOverlay: boolean,
): MultiFrameDicomHeader {
  const { zSpacing, isZDescending } = resolveMultiFrameZGeometry(state);
  const bytesPerPixel = state.bitsAllocated === 8 ? 1 : 2;
  const expectedTotalBytes = state.rows * state.cols * bytesPerPixel * state.numberOfFrames;
  let pixelDataByteOffset = state.pixelDataByteOffset;
  let pixelDataByteLength = state.pixelDataByteLength;

  if (pixelDataByteOffset === -1 || pixelDataByteOffset + expectedTotalBytes > byteLength) {
    if (byteLength >= expectedTotalBytes) {
      pixelDataByteOffset = byteLength - expectedTotalBytes;
      pixelDataByteLength = expectedTotalBytes;
    } else {
      pixelDataByteOffset = Math.max(0, byteLength - state.rows * state.cols * bytesPerPixel);
      pixelDataByteLength = byteLength - pixelDataByteOffset;
    }
  }

  const safeBitsAllocated = state.bitsAllocated === 8 ? 8 : 16;
  const safeBitsStored =
    state.bitsStored > 0 && state.bitsStored <= safeBitsAllocated
      ? state.bitsStored
      : safeBitsAllocated;
  const safeHighBit =
    state.highBit >= 0 && state.highBit < safeBitsAllocated
      ? state.highBit
      : safeBitsStored - 1;

  return {
    rows: state.rows,
    cols: state.cols,
    numberOfFrames: state.numberOfFrames,
    bitsAllocated: safeBitsAllocated,
    bitsStored: safeBitsStored,
    highBit: safeHighBit,
    pixelRepresentation: state.pixelRepresentation,
    pixelSpacing: { x: state.pixelSpacingX, y: state.pixelSpacingY },
    sliceThickness: state.sliceThickness > 0 ? state.sliceThickness : zSpacing,
    spacingBetweenSlices: state.spacingBetweenSlices,
    zSpacing,
    rescaleSlope: state.rescaleSlope,
    rescaleIntercept: state.rescaleIntercept,
    windowCenter: state.windowCenter,
    windowWidth: state.windowWidth,
    pixelDataByteOffset,
    pixelDataByteLength,
    patientName: state.patientName,
    patientId: state.patientId,
    studyDate: state.studyDate,
    seriesDescription: state.seriesDescription,
    sopClassUid: state.sopClassUid,
    imageType: state.imageType,
    transferSyntaxUid: state.transferSyntaxUid,
    isEncapsulated: state.isEncapsulated,
    isZDescending,
    hasEmbeddedOverlay,
  };
}

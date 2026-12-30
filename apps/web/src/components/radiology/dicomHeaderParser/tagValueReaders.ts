/**
 * tagValueReaders.ts — Layer 2 Per-Group DICOM Tag Value Readers & Header Finalizer
 *
 * Uses zero-copy Uint8Array views over the caller's ArrayBuffer and explicit
 * DataView bounds guards to prevent RangeError on truncated slices.
 */

import { decodeDicomString } from "../dicomMultiFrameParser";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
  isEncapsulatedTransferSyntax,
  isLongExplicitVr,
} from "./transferSyntaxMeta";
import type {
  DicomHeaderParseState,
  DicomHeaderTagFrame,
  ParsedDicomSliceHeader,
} from "./types";

const ASCII_DECODER = new TextDecoder("ascii");

function logNonFatalDicomTagError(err: unknown): void {
  clientLogger.warn("[dicomSliceHeaderParser] Non-fatal DICOM tag parse skipped", err, {
    module: "dicomSliceHeaderParser",
  });
}

function decodeAsciiTag(buffer: ArrayBuffer, offset: number, length: number): string {
  return ASCII_DECODER.decode(new Uint8Array(buffer, offset, length));
}

function hasReadableTagPayload(tagLen: number, tagValOff: number, byteLength: number): boolean {
  return tagLen > 0 && tagValOff + tagLen <= byteLength;
}

export function isRelevantDicomGroup(group: number): boolean {
  if (group === 0) return false;
  if (group >= 0x6000 && group <= 0x601e && (group & 1) === 0) return true;
  return (
    group === 0x0002 ||
    group === 0x0008 ||
    group === 0x0010 ||
    group === 0x0018 ||
    group === 0x0020 ||
    group === 0x0028 ||
    group === 0x7fe0
  );
}

export function isOverlayDicomGroup(group: number): boolean {
  return group >= 0x6000 && group <= 0x601e && (group & 1) === 0;
}

/**
 * Reads DICOM tag VR/length header at `offset`.
 * Returns `null` when an explicit long-VR header would exceed `byteLength`.
 */
export function readDicomTagFrame(
  view: DataView,
  offset: number,
  byteLength: number,
  group: number,
  element: number,
): DicomHeaderTagFrame | null {
  if (offset + 8 > byteLength) return null;
  const c0 = view.getUint8(offset + 4);
  const c1 = view.getUint8(offset + 5);
  const isExplicit = c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90;
  const vr = isExplicit ? String.fromCharCode(c0, c1) : "";

  if (!isExplicit) {
    return {
      group,
      element,
      isExplicit,
      vr,
      tagLen: view.getUint32(offset + 4, true),
      tagValOff: offset + 8,
    };
  }
  if (isLongExplicitVr(vr)) {
    if (offset + 12 > byteLength) return null;
    return {
      group,
      element,
      isExplicit,
      vr,
      tagLen: view.getUint32(offset + 8, true),
      tagValOff: offset + 12,
    };
  }
  return {
    group,
    element,
    isExplicit,
    vr,
    tagLen: view.getUint16(offset + 6, true),
    tagValOff: offset + 8,
  };
}

export function createInitialHeaderParseState(): DicomHeaderParseState {
  return {
    rows: 800,
    cols: 800,
    bitsAllocated: 16,
    bitsStored: 16,
    pixelRepresentation: 0,
    pixelSpacingX: 0.20,
    pixelSpacingY: 0.20,
    sliceThickness: 0.20,
    gantryTiltDeg: 0.0,
    sliceLocationZ: 0.0,
    instanceNumber: 1,
    rescaleSlope: 1.0,
    rescaleIntercept: 0.0,
    windowCenter: 1300.0,
    windowWidth: 4400.0,
    pixelDataOffset: -1,
    pixelDataLength: 0,
    numberOfFrames: 1,
    patientName: "",
    studyDate: "",
    imageType: undefined,
    patientPosition: undefined,
    patientOrientation: undefined,
    transferSyntaxUid: undefined,
    imagePositionPatient: undefined,
    imageOrientationPatient: undefined,
    hasImagePositionPatient: false,
  };
}

function readAsciiFloat(buffer: ArrayBuffer, frame: DicomHeaderTagFrame): number | null {
  const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).trim();
  const num = Number.parseFloat(str);
  return Number.isNaN(num) ? null : num;
}

function parseGroup0002Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  if (frame.element !== 0x0010 || !hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) {
    return;
  }
  try {
    state.transferSyntaxUid = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen)
      .replace(/\0+$/, "")
      .trim();
  } catch (err) {
    logNonFatalDicomTagError(err);
  }
}

function parseGroup0008Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  if (frame.element === 0x0008) {
    if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
    try {
      state.imageType = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen)
        .replace(/\0+$/, "")
        .trim();
    } catch (err) {
      logNonFatalDicomTagError(err);
    }
    return;
  }
  if (frame.element === 0x0020 && frame.tagLen >= 8 && frame.tagValOff + frame.tagLen <= byteLength) {
    try {
      state.studyDate = decodeAsciiTag(buffer, frame.tagValOff, Math.min(frame.tagLen, 12)).trim();
    } catch (err) {
      logNonFatalDicomTagError(err);
    }
  }
}

function parseGroup0010Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  if (frame.element !== 0x0010 || !hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) {
    return;
  }
  try {
    const raw = new Uint8Array(buffer, frame.tagValOff, Math.min(frame.tagLen, 64));
    const decoded = decodeDicomString(raw);
    if (decoded) state.patientName = decoded;
  } catch (err) {
    logNonFatalDicomTagError(err);
  }
}

function parseGroup0018Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  try {
    if (frame.element === 0x0050) {
      const num = readAsciiFloat(buffer, frame);
      if (num !== null && num > 0) state.sliceThickness = num;
    } else if (frame.element === 0x1120) {
      const num = readAsciiFloat(buffer, frame);
      if (num !== null && Math.abs(num) <= 60) state.gantryTiltDeg = num;
    } else if (frame.element === 0x5100) {
      // PatientPosition (CS, informational per DICOM PS 3.3 — do NOT blindly flip LPS IOP/IPP!)
      const val = decodeAsciiTag(buffer, frame.tagValOff, Math.min(frame.tagLen, 16))
        .replace(/\0+$/, "")
        .trim();
      if (val) state.patientPosition = val;
    }
  } catch (err) {
    logNonFatalDicomTagError(err);
  }
}

function parseGroup0020Tag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  try {
    if (frame.element === 0x0020) {
      const val = decodeAsciiTag(buffer, frame.tagValOff, Math.min(frame.tagLen, 32))
        .replace(/\0+$/, "")
        .trim();
      if (val) state.patientOrientation = val;
    } else if (frame.element === 0x0032) {
      const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).trim();
      const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
      if (parts.length >= 3) {
        state.imagePositionPatient = [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
        if (!Number.isNaN(parts[2])) {
          state.sliceLocationZ = parts[2] ?? 0.0;
          state.hasImagePositionPatient = true;
        }
      }
    } else if (frame.element === 0x0037) {
      const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).trim();
      const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
      if (parts.length >= 6 && parts.every((p) => !Number.isNaN(p))) {
        state.imageOrientationPatient = [
          parts[0] ?? 1,
          parts[1] ?? 0,
          parts[2] ?? 0,
          parts[3] ?? 0,
          parts[4] ?? 1,
          parts[5] ?? 0,
        ];
      }
    } else if (frame.element === 0x1041) {
      const num = readAsciiFloat(buffer, frame);
      if (num !== null && !state.hasImagePositionPatient) {
        state.sliceLocationZ = num;
      }
    } else if (frame.element === 0x0013) {
      const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).trim();
      const num = Number.parseInt(str, 10);
      if (!Number.isNaN(num)) state.instanceNumber = num;
    }
  } catch (err) {
    logNonFatalDicomTagError(err);
  }
}

function parseGroup0028GeometryTag(
  buffer: ArrayBuffer,
  view: DataView,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  if (frame.element === 0x0008) {
    if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
    try {
      const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).replace(/\0+$/, "").trim();
      const num = Number.parseInt(str, 10);
      if (!Number.isNaN(num) && num > 0) {
        state.numberOfFrames = num;
      } else if (frame.tagLen === 2) {
        const binVal = view.getUint16(frame.tagValOff, true);
        if (binVal > 0) state.numberOfFrames = binVal;
      } else if (frame.tagLen === 4) {
        const binVal = view.getUint32(frame.tagValOff, true);
        if (binVal > 0) state.numberOfFrames = binVal;
      }
    } catch (err) {
      logNonFatalDicomTagError(err);
    }
    return;
  }
  if (frame.element === 0x0030) {
    if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
    try {
      const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).trim();
      const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
      if (parts.length >= 2) {
        if (!Number.isNaN(parts[0]) && (parts[0] ?? 0) > 0) state.pixelSpacingY = parts[0] ?? 0.20;
        if (!Number.isNaN(parts[1]) && (parts[1] ?? 0) > 0) state.pixelSpacingX = parts[1] ?? 0.20;
      }
    } catch (err) {
      logNonFatalDicomTagError(err);
    }
    return;
  }
  if (frame.tagValOff + 2 > byteLength) return;
  if (frame.element === 0x0010) state.rows = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0011) state.cols = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0100) state.bitsAllocated = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0101) state.bitsStored = view.getUint16(frame.tagValOff, true);
  else if (frame.element === 0x0103) state.pixelRepresentation = view.getUint16(frame.tagValOff, true);
}

function parseGroup0028WindowRescaleTag(
  buffer: ArrayBuffer,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  if (!hasReadableTagPayload(frame.tagLen, frame.tagValOff, byteLength)) return;
  try {
    if (frame.element === 0x1050) {
      const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).trim();
      const num = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
      if (!Number.isNaN(num)) state.windowCenter = num;
    } else if (frame.element === 0x1051) {
      const str = decodeAsciiTag(buffer, frame.tagValOff, frame.tagLen).trim();
      const num = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
      if (!Number.isNaN(num) && num > 0) state.windowWidth = num;
    } else if (frame.element === 0x1052) {
      const num = readAsciiFloat(buffer, frame);
      if (num !== null) state.rescaleIntercept = num;
    } else if (frame.element === 0x1053) {
      const num = readAsciiFloat(buffer, frame);
      if (num !== null && num > 0) state.rescaleSlope = num;
    }
  } catch (err) {
    logNonFatalDicomTagError(err);
  }
}

export function applyDicomTagToState(
  buffer: ArrayBuffer,
  view: DataView,
  byteLength: number,
  frame: DicomHeaderTagFrame,
  state: DicomHeaderParseState,
): void {
  switch (frame.group) {
    case 0x0002:
      parseGroup0002Tag(buffer, byteLength, frame, state);
      break;
    case 0x0008:
      parseGroup0008Tag(buffer, byteLength, frame, state);
      break;
    case 0x0010:
      parseGroup0010Tag(buffer, byteLength, frame, state);
      break;
    case 0x0018:
      parseGroup0018Tag(buffer, byteLength, frame, state);
      break;
    case 0x0020:
      parseGroup0020Tag(buffer, byteLength, frame, state);
      break;
    case 0x0028:
      if (frame.element >= 0x1050 && frame.element <= 0x1053) {
        parseGroup0028WindowRescaleTag(buffer, byteLength, frame, state);
      } else {
        parseGroup0028GeometryTag(buffer, view, byteLength, frame, state);
      }
      break;
    default:
      break;
  }
}

export function finalizeParsedDicomHeader(
  state: DicomHeaderParseState,
  byteLength: number,
  hasEmbeddedOverlay: boolean,
): ParsedDicomSliceHeader {
  let pixelDataOffset = state.pixelDataOffset;
  let pixelDataLength = state.pixelDataLength;
  const bytesPerPixel = state.bitsAllocated === 8 ? 1 : 2;
  const expectedRawBytes = state.rows * state.cols * bytesPerPixel * state.numberOfFrames;
  const isEncapsulated =
    typeof state.transferSyntaxUid === "string" &&
    isEncapsulatedTransferSyntax(state.transferSyntaxUid);

  if (isEncapsulated && pixelDataOffset !== -1) {
    pixelDataLength =
      pixelDataLength === 0xffffffff || pixelDataOffset + pixelDataLength > byteLength
        ? Math.max(0, byteLength - pixelDataOffset)
        : pixelDataLength;
  } else if (pixelDataOffset === -1 || pixelDataOffset + expectedRawBytes > byteLength) {
    if (byteLength >= expectedRawBytes) {
      pixelDataOffset = byteLength - expectedRawBytes;
      pixelDataLength = expectedRawBytes;
    } else {
      pixelDataOffset = Math.max(0, byteLength - state.rows * state.cols * bytesPerPixel);
      pixelDataLength = byteLength - pixelDataOffset;
    }
  }

  return {
    rows: state.rows,
    cols: state.cols,
    bitsAllocated: state.bitsAllocated,
    bitsStored: state.bitsStored,
    pixelRepresentation: state.pixelRepresentation,
    pixelSpacing: { x: state.pixelSpacingX, y: state.pixelSpacingY },
    sliceThickness: state.sliceThickness,
    ...(state.gantryTiltDeg !== 0 ? { gantryTiltDeg: state.gantryTiltDeg } : {}),
    sliceLocationZ: state.sliceLocationZ,
    instanceNumber: state.instanceNumber,
    rescaleSlope: state.rescaleSlope,
    rescaleIntercept: state.rescaleIntercept,
    windowCenter: state.windowCenter,
    windowWidth: state.windowWidth,
    pixelDataByteOffset: pixelDataOffset,
    pixelDataByteLength: pixelDataLength,
    numberOfFrames: state.numberOfFrames,
    patientName: state.patientName,
    studyDate: state.studyDate,
    imageType: state.imageType,
    ...(state.patientPosition !== undefined ? { patientPosition: state.patientPosition } : {}),
    ...(state.patientOrientation !== undefined ? { patientOrientation: state.patientOrientation } : {}),
    imagePositionPatient: state.imagePositionPatient,
    imageOrientationPatient: state.imageOrientationPatient,
    transferSyntaxUid: state.transferSyntaxUid,
    hasEmbeddedOverlay,
  };
}

/**
 * tagFrameReader.ts — Layer 1 Zero-Copy Binary Tag Frame, String & SQ Depth Primitives
 *
 * Shared leaf-level module imported by both `dicomMultiFrame/*` and `dicomHeaderParser/*`
 * (zero reverse imports from facades, strictly acyclic DAG).
 * Uses a single module-level ASCII decoder, zero `.slice()` buffer copies, and explicit
 * DataView bounds guards (`offset + 12 <= byteLength` for explicit long VRs).
 */

import { clientLogger } from "../../../services/logging/clientLogger";
import type { DicomTagFrameHeader, MultiFrameTagFrame, SequenceStackEntry } from "./types";

const ASCII_DECODER = new TextDecoder("ascii");
const UTF8_FATAL_DECODER = new TextDecoder("utf-8", { fatal: true });
const LATIN1_DECODER = new TextDecoder("latin1");
let cachedWin1251Decoder: TextDecoder | null | undefined;

const LONG_EXPLICIT_VRS: ReadonlySet<string> = new Set([
  "OB", "OW", "OF", "OD", "OL", "OV", "SV", "UV", "SQ", "UC", "UR", "UT", "UN",
]);

function getWin1251Decoder(): TextDecoder | null {
  if (cachedWin1251Decoder !== undefined) {
    return cachedWin1251Decoder;
  }
  try {
    cachedWin1251Decoder = new TextDecoder("windows-1251");
  } catch (err) {
    clientLogger.warn("[dicomMultiFrame] windows-1251 TextDecoder unavailable, falling back to latin1", err, {
      module: "dicomMultiFrame",
    });
    cachedWin1251Decoder = null;
  }
  return cachedWin1251Decoder;
}

export function isLongExplicitVr(vr: string): boolean {
  return LONG_EXPLICIT_VRS.has(vr);
}

/**
 * Decodes a raw DICOM byte sequence into a clean string, attempting UTF-8 first,
 * then Windows-1251 (Cyrillic), with fallback to Latin-1.
 */
export function decodeDicomString(raw: Uint8Array): string {
  let text = "";
  try {
    text = UTF8_FATAL_DECODER.decode(raw);
  } catch {
    const win1251 = getWin1251Decoder();
    if (win1251) {
      try {
        text = win1251.decode(raw);
      } catch {
        text = LATIN1_DECODER.decode(raw);
      }
    } else {
      text = LATIN1_DECODER.decode(raw);
    }
  }
  return text.replace(/\0+$/, "").replace(/\^/g, " ").trim();
}

export function decodeAsciiTagView(buffer: ArrayBuffer, offset: number, length: number): string {
  return ASCII_DECODER.decode(new Uint8Array(buffer, offset, length))
    .replace(/\0+$/, "")
    .trim();
}

export function hasReadableTagPayload(tagLen: number, tagValOff: number, byteLength: number): boolean {
  return tagLen > 0 && tagValOff + tagLen <= byteLength;
}

export function findDicomDataStartOffset(view: DataView, byteLength: number): number {
  if (byteLength < 132) return 0;
  const isDicm =
    view.getUint8(128) === 0x44 &&
    view.getUint8(129) === 0x49 &&
    view.getUint8(130) === 0x43 &&
    view.getUint8(131) === 0x4d;
  return isDicm ? 132 : 0;
}

export function isOverlayDicomGroup(group: number): boolean {
  return group >= 0x6000 && group <= 0x601e && (group & 1) === 0;
}

export function isRelevantMultiFrameGroup(group: number): boolean {
  if (group === 0) return false;
  if (isOverlayDicomGroup(group)) return true;
  return (
    group === 0x0002 ||
    group === 0x0008 ||
    group === 0x0010 ||
    group === 0x0018 ||
    group === 0x0020 ||
    group === 0x0028 ||
    group === 0x0088 ||
    group === 0x5200 ||
    group === 0x7fe0 ||
    group === 0xfffe
  );
}

/**
 * Reads a DICOM tag VR/length header at `offset`.
 * Returns `null` when the header (including 12-byte explicit long VR) would exceed `byteLength`.
 */
export function readDicomTagFrame(
  view: DataView,
  offset: number,
  byteLength: number,
  group: number,
  element: number,
): DicomTagFrameHeader | null {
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

/**
 * Reads a multi-frame DICOM tag frame including the 2-byte reserved field for explicit long VRs
 * (required to validate SQ headers without misinterpreting arbitrary bytes).
 */
export function readMultiFrameTagFrame(
  view: DataView,
  offset: number,
  byteLength: number,
  group: number,
  element: number,
): MultiFrameTagFrame | null {
  const frame = readDicomTagFrame(view, offset, byteLength, group, element);
  if (!frame) return null;
  const reserved =
    frame.isExplicit && isLongExplicitVr(frame.vr) ? view.getUint16(offset + 6, true) : 0;
  return { ...frame, reserved };
}

export function isSequenceStartFrame(frame: MultiFrameTagFrame, byteLength: number): boolean {
  if (frame.isExplicit) {
    return (
      frame.vr === "SQ" &&
      frame.reserved === 0 &&
      (frame.tagLen === 0xffffffff || frame.tagValOff + frame.tagLen <= byteLength)
    );
  }
  return frame.tagLen === 0xffffffff && frame.group !== 0x7fe0 && frame.group !== 0xfffe;
}

export function isFunctionalGroupSequenceTag(group: number, element: number): boolean {
  return group === 0x5200 && (element === 0x9229 || element === 0x9230);
}

export function isInsideFunctionalGroup(sqStack: readonly SequenceStackEntry[]): boolean {
  const top = sqStack[sqStack.length - 1];
  return top !== undefined && top.isFunctionalGroup;
}

export function pruneClosedSequences(sqStack: SequenceStackEntry[], offset: number): void {
  while (sqStack.length > 0) {
    const top = sqStack[sqStack.length - 1];
    if (top && top.endOffset !== null && offset >= top.endOffset) {
      sqStack.pop();
    } else {
      break;
    }
  }
}

/**
 * Handles (FFFE,E000) Item, (FFFE,E00D) ItemDelimitationItem, and (FFFE,E0DD) SequenceDelimitationItem.
 * Returns the loop index to assign (so the caller's `i += 2` lands immediately after the 8-byte marker),
 * or `null` if the tag is not a sequence delimiter inside an active sequence.
 */
export function handleSequenceDelimiter(
  group: number,
  element: number,
  offset: number,
  sqStack: SequenceStackEntry[],
): number | null {
  if (group !== 0xfffe || sqStack.length === 0) return null;
  if (element === 0xe0dd) {
    const top = sqStack[sqStack.length - 1];
    if (top && top.endOffset === null) {
      sqStack.pop();
    }
    return offset + 6;
  }
  if (element === 0xe000 || element === 0xe00d) {
    return offset + 6;
  }
  return null;
}

/**
 * Pushes a sequence scope onto `sqStack` and returns the next loop index (prior to `i += 2`).
 * Non-functional-group sequences still push so nested (0028,0010)/(7FE0,0010) cannot overwrite top-level tags.
 */
export function enterSequenceScope(
  frame: MultiFrameTagFrame,
  sqStack: SequenceStackEntry[],
): number {
  const parentFunctional = isInsideFunctionalGroup(sqStack);
  const isIconSequence = frame.group === 0x0088 && frame.element === 0x0200;
  const isFunctionalGroup =
    !isIconSequence &&
    (parentFunctional || isFunctionalGroupSequenceTag(frame.group, frame.element));
  const endOffset = frame.tagLen === 0xffffffff ? null : frame.tagValOff + frame.tagLen;
  sqStack.push({ endOffset, isFunctionalGroup });
  return frame.tagValOff - 2;
}

/**
 * Computes the next loop cursor after a finite, even-length tag payload (prior to `i += 2`).
 * Returns `null` when payload bounds are invalid, undefined, or odd-length.
 */
export function advancePastEvenTagPayload(
  frame: MultiFrameTagFrame,
  byteLength: number,
): number | null {
  if (
    frame.tagLen > 0 &&
    frame.tagLen !== 0xffffffff &&
    frame.tagLen % 2 === 0 &&
    frame.tagValOff + frame.tagLen <= byteLength
  ) {
    return frame.tagValOff + frame.tagLen - 2;
  }
  return null;
}

/**
 * dicomMultiFrameParser.ts — Multi-Frame DICOM Header & Functional Groups Parser
 *
 * Dedicated parser for multi-frame enhanced CT and CBCT DICOM acquisitions.
 * Extracts per-frame spatial geometry, z-spacing, pixel representation, and transfer syntax.
 *
 * Governed by Mandate 8b (file length <= 800 lines) and Mandate 8e (Doctor Autonomy).
 */

import { clientLogger } from "../../services/logging/clientLogger";

export interface MultiFrameDicomHeader {
  rows: number;
  cols: number;
  numberOfFrames: number;
  bitsAllocated: number;
  bitsStored: number;
  highBit: number;
  pixelRepresentation: number; // 0 = unsigned, 1 = 2's complement signed
  pixelSpacing: { x: number; y: number };
  sliceThickness: number;
  spacingBetweenSlices: number;
  zSpacing: number; // Resolved physical Z spacing in mm
  rescaleSlope: number;
  rescaleIntercept: number;
  windowCenter: number;
  windowWidth: number;
  pixelDataByteOffset: number;
  pixelDataByteLength: number;
  patientName: string;
  patientId: string;
  studyDate: string;
  seriesDescription: string;
  sopClassUid: string;
  imageType: string;
  transferSyntaxUid: string;
  isEncapsulated: boolean;
  isZDescending: boolean;
  hasEmbeddedOverlay?: boolean | undefined;
}

export interface EffectiveDicomBitsMask {
  readonly bitsStored: number;
  readonly shouldMask: boolean;
  readonly mask: number;
  readonly signBit: number;
  readonly signExt: number;
}

/**
 * Resolves whether BitsStored (< 16) masking should be applied to raw pixel words.
 * - Signed pixels (PixelRepresentation = 1): always mask & sign-extend.
 * - Unsigned pixels (PixelRepresentation = 0) with retired embedded overlay planes
 *   in repeating group 60xx (PS3.3 C.9.2): mask to strip overlay bits above BitsStored.
 * - Unsigned pixels without embedded overlays: read the full uint16 sample so CBCT
 *   high-density values > (2^BitsStored - 1) (e.g. metal/fillings on FONA XPan 3D)
 *   never wrap around into dark holes.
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

export interface Int16ClipCounters {
  clippedLowCount: number;
  clippedHighCount: number;
  preClipMin: number;
  preClipMax: number;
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

interface OverlayPlaneState {
  bitsAllocated?: number;
  bitPosition?: number;
  hasOverlayData?: boolean;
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
      if (element === 0x0100) {
        // (60xx,0100) OverlayBitsAllocated (US)
        if (tagLen === 2 && tagValOff + 2 <= byteLength && (!isExplicit || vr === "US")) {
          const val = view.getUint16(tagValOff, true);
          if (val === 1 || val === 8 || val === 16 || val === imageBitsAllocated) {
            getOrCreate(group).bitsAllocated = val;
          }
        }
      } else if (element === 0x0102) {
        // (60xx,0102) OverlayBitPosition (US)
        if (tagLen === 2 && tagValOff + 2 <= byteLength && (!isExplicit || vr === "US")) {
          const val = view.getUint16(tagValOff, true);
          const maxBit = Math.max(16, imageBitsAllocated);
          if (val >= 0 && val < maxBit) {
            getOrCreate(group).bitPosition = val;
          }
        }
      } else if (element === 0x3000) {
        // (60xx,3000) OverlayData (OB/OW/UN)
        if (tagLen > 0 && (!isExplicit || vr === "OB" || vr === "OW" || vr === "UN")) {
          getOrCreate(group).hasOverlayData = true;
        }
      }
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

/**
 * Decodes a raw DICOM byte sequence into a clean string, attempting UTF-8 first,
 * then Windows-1251 (Cyrillic), with fallback to Latin-1.
 */
export function decodeDicomString(raw: Uint8Array): string {
  let text = "";
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    try {
      text = new TextDecoder("windows-1251").decode(raw);
    } catch {
      text = new TextDecoder("latin1").decode(raw);
    }
  }
  return text.replace(/\0+$/, "").replace(/\^/g, " ").trim();
}

/**
 * Fast discriminator checking whether the provided ArrayBuffer is a Multi-Frame DICOM
 * by searching for DICOM Tag (0028, 0008) Number of Frames > 1.
 */
export function isMultiFrameDicom(buffer: ArrayBuffer): boolean {
  if (!buffer || buffer.byteLength < 132) return false;

  const view = new DataView(buffer);
  const byteLength = buffer.byteLength;

  let startOffset = 128;
  if (byteLength >= 132) {
    const d = view.getUint8(128);
    const i = view.getUint8(129);
    const c = view.getUint8(130);
    const m = view.getUint8(131);
    if (d === 0x44 && i === 0x49 && c === 0x43 && m === 0x4d) {
      startOffset = 132;
    } else {
      startOffset = 0;
    }
  }

  // Scan header up to 512KB for tag (0028, 0008)
  const maxSearch = Math.min(byteLength - 8, 524288);
  for (let i = startOffset; i < maxSearch; i += 2) {
    const group = view.getUint16(i, true);
    const element = view.getUint16(i + 2, true);

    // Stop searching once we encounter the PixelData element
    if (group === 0x7fe0 && element === 0x0010) {
      break;
    }

    if (group === 0x0028 && element === 0x0008) {
      const c0 = view.getUint8(i + 4);
      const c1 = view.getUint8(i + 5);
      const isExplicit = c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90;
      const len = isExplicit ? view.getUint16(i + 6, true) : view.getUint32(i + 4, true);
      const off = i + 8;

      if (len > 0 && len <= 16 && off + len <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, off, len)).replace(/\0+$/, "").trim();
          const frames = Number.parseInt(str, 10);
          if (!Number.isNaN(frames)) {
            return frames > 1;
          }
        } catch (err) {
          clientLogger.warn("[dicomMultiFrameParser] NumberOfFrames ASCII parse skipped", err, {
            module: "dicomMultiFrameParser",
          });
        }
      }

      // Non-standard binary fallback (uint16 / uint32)
      if (len === 2 && off + 2 <= byteLength) {
        const frames = view.getUint16(off, true);
        if (frames > 1) return true;
      } else if (len === 4 && off + 4 <= byteLength) {
        const frames = view.getUint32(off, true);
        if (frames > 1) return true;
      }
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

  let rows = 512;
  let cols = 512;
  let numberOfFrames = 1;
  let bitsAllocated = 16;
  let bitsStored = 16;
  let highBit = 15;
  let pixelRepresentation = 0;
  let pixelSpacingX = 0.20;
  let pixelSpacingY = 0.20;
  let sliceThickness = 0.0;
  let spacingBetweenSlices = 0.0;
  let rescaleSlope = 1.0;
  let rescaleIntercept = 0.0;
  let windowCenter = 1300.0;
  let windowWidth = 4400.0;
  let pixelDataByteOffset = -1;
  let pixelDataByteLength = 0;
  let patientName = "";
  let patientId = "";
  let studyDate = "";
  let seriesDescription = "";
  let sopClassUid = "";
  let imageType = "ORIGINAL\\PRIMARY\\AXIAL";
  let transferSyntaxUid = "";
  let isEncapsulated = false;

  const zPositions: number[] = [];
  const overlayTracker = createDicomOverlayPlaneTracker();

  let startOffset = 128;
  if (byteLength >= 132) {
    const d = view.getUint8(128);
    const i = view.getUint8(129);
    const c = view.getUint8(130);
    const m = view.getUint8(131);
    if (d === 0x44 && i === 0x49 && c === 0x43 && m === 0x4d) {
      startOffset = 132;
    } else {
      startOffset = 0;
    }
  }

  // Scan up to 2MB or byteLength - 8 for metadata tags
  const maxSearch = Math.min(byteLength - 8, 2097152);

  for (let i = startOffset; i < maxSearch; i += 2) {
    if (pixelDataByteOffset > 0 && i >= pixelDataByteOffset - 4) {
      break;
    }

    const group = view.getUint16(i, true);
    const element = view.getUint16(i + 2, true);

    if (group === 0) continue;

    // Fast-path group filter: skip groups that never contain metadata, overlays, tags, or pixel data
    const isOverlayGroup = group >= 0x6000 && group <= 0x601e && (group & 1) === 0;
    if (
      group !== 0x0002 &&
      group !== 0x0008 &&
      group !== 0x0010 &&
      group !== 0x0018 &&
      group !== 0x0020 &&
      group !== 0x0028 &&
      !isOverlayGroup &&
      group !== 0x7fe0
    ) {
      continue;
    }

    const c0 = view.getUint8(i + 4);
    const c1 = view.getUint8(i + 5);
    const isExplicit = c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90;
    const vr = isExplicit ? String.fromCharCode(c0, c1) : "";

    let tagLen = 0;
    let tagValOff = 0;

    if (isExplicit) {
      if (
        vr === "OB" ||
        vr === "OW" ||
        vr === "OF" ||
        vr === "OD" ||
        vr === "OL" ||
        vr === "OV" ||
        vr === "SV" ||
        vr === "UV" ||
        vr === "SQ" ||
        vr === "UC" ||
        vr === "UR" ||
        vr === "UT" ||
        vr === "UN"
      ) {
        tagLen = view.getUint32(i + 8, true);
        tagValOff = i + 12;
      } else {
        tagLen = view.getUint16(i + 6, true);
        tagValOff = i + 8;
      }
    } else {
      tagLen = view.getUint32(i + 4, true);
      tagValOff = i + 8;
    }

    if (group === 0x0002 && element === 0x0010) {
      // TransferSyntaxUID
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        transferSyntaxUid = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        if (transferSyntaxUid.startsWith("1.2.840.10008.1.2.4") || transferSyntaxUid === "1.2.840.10008.1.2.5") {
          isEncapsulated = true;
        }
      }
    } else if (group === 0x0008 && element === 0x0008) {
      // ImageType
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        imageType = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
      }
    } else if (group === 0x0008 && element === 0x0016) {
      // SOPClassUID
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        sopClassUid = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
      }
    } else if (group === 0x0008 && element === 0x0020) {
      // StudyDate
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        studyDate = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, Math.min(tagLen, 12)))
          .replace(/\0+$/, "")
          .trim();
      }
    } else if (group === 0x0008 && element === 0x103e) {
      // SeriesDescription
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        seriesDescription = decodeDicomString(new Uint8Array(buffer, tagValOff, Math.min(tagLen, 128)));
      }
    } else if (group === 0x0010 && element === 0x0010) {
      // PatientName
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const decoded = decodeDicomString(new Uint8Array(buffer, tagValOff, Math.min(tagLen, 128)));
        if (decoded) patientName = decoded;
      }
    } else if (group === 0x0010 && element === 0x0020) {
      // PatientID
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        patientId = decodeDicomString(new Uint8Array(buffer, tagValOff, Math.min(tagLen, 64)));
      }
    } else if (group === 0x0018 && element === 0x0050) {
      // SliceThickness
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const val = Number.parseFloat(str);
        if (!Number.isNaN(val) && val > 0) sliceThickness = val;
      }
    } else if (group === 0x0018 && element === 0x0088) {
      // SpacingBetweenSlices
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const val = Number.parseFloat(str);
        if (!Number.isNaN(val) && val > 0) spacingBetweenSlices = val;
      }
    } else if (group === 0x0020 && element === 0x0032) {
      // ImagePositionPatient [X, Y, Z]
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
        const zPos = parts[2];
        if (parts.length >= 3 && zPos !== undefined && !Number.isNaN(zPos)) {
          zPositions.push(zPos);
        }
      }
    } else if (group === 0x0028 && element === 0x0008) {
      // NumberOfFrames
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const num = Number.parseInt(str, 10);
        if (!Number.isNaN(num) && num > 0) {
          numberOfFrames = num;
        } else if (tagLen === 2) {
          const bVal = view.getUint16(tagValOff, true);
          if (bVal > 0) numberOfFrames = bVal;
        } else if (tagLen === 4) {
          const bVal = view.getUint32(tagValOff, true);
          if (bVal > 0) numberOfFrames = bVal;
        }
      }
    } else if (group === 0x0028 && element === 0x0010) {
      // Rows
      if (tagValOff + 2 <= byteLength) {
        rows = view.getUint16(tagValOff, true);
      }
    } else if (group === 0x0028 && element === 0x0011) {
      // Columns
      if (tagValOff + 2 <= byteLength) {
        cols = view.getUint16(tagValOff, true);
      }
    } else if (group === 0x0028 && element === 0x0030) {
      // PixelSpacing [RowSpacing, ColSpacing]
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
        if (parts.length >= 2) {
          if (!Number.isNaN(parts[0]) && (parts[0] ?? 0) > 0) pixelSpacingY = parts[0] ?? 0.20;
          if (!Number.isNaN(parts[1]) && (parts[1] ?? 0) > 0) pixelSpacingX = parts[1] ?? 0.20;
        }
      }
    } else if (group === 0x0028 && element === 0x0100) {
      // BitsAllocated
      if (tagValOff + 2 <= byteLength) {
        bitsAllocated = view.getUint16(tagValOff, true);
      }
    } else if (group === 0x0028 && element === 0x0101) {
      // BitsStored
      if (tagValOff + 2 <= byteLength) {
        bitsStored = view.getUint16(tagValOff, true);
      }
    } else if (group === 0x0028 && element === 0x0102) {
      // HighBit
      if (tagValOff + 2 <= byteLength) {
        highBit = view.getUint16(tagValOff, true);
      }
    } else if (group === 0x0028 && element === 0x0103) {
      // PixelRepresentation
      if (tagValOff + 2 <= byteLength) {
        pixelRepresentation = view.getUint16(tagValOff, true);
      }
    } else if (group === 0x0028 && element === 0x1050) {
      // WindowCenter
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const val = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
        if (!Number.isNaN(val)) windowCenter = val;
      }
    } else if (group === 0x0028 && element === 0x1051) {
      // WindowWidth
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const val = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
        if (!Number.isNaN(val) && val > 0) windowWidth = val;
      }
    } else if (group === 0x0028 && element === 0x1052) {
      // RescaleIntercept
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const val = Number.parseFloat(str);
        if (!Number.isNaN(val)) rescaleIntercept = val;
      }
    } else if (group === 0x0028 && element === 0x1053) {
      // RescaleSlope
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        const str = new TextDecoder("ascii")
          .decode(new Uint8Array(buffer, tagValOff, tagLen))
          .replace(/\0+$/, "")
          .trim();
        const val = Number.parseFloat(str);
        if (!Number.isNaN(val) && val > 0) rescaleSlope = val;
      }
    } else if (isOverlayGroup) {
      overlayTracker.recordTag(group, element, isExplicit, vr, tagLen, tagValOff, view, byteLength, bitsAllocated);
    } else if (group === 0x7fe0 && element === 0x0010) {
      // PixelData
      if (isExplicit) {
        if (vr === "OW" || vr === "OB" || vr === "UN") {
          pixelDataByteLength = view.getUint32(i + 8, true);
          pixelDataByteOffset = i + 12;
        } else {
          pixelDataByteLength = view.getUint16(i + 6, true);
          pixelDataByteOffset = i + 8;
        }
      } else {
        pixelDataByteLength = view.getUint32(i + 4, true);
        pixelDataByteOffset = i + 8;
      }

      if (pixelDataByteLength === 0xffffffff) {
        isEncapsulated = true;
      }
      break;
    }
  }

  // Determine physical Z spacing and orientation via robust median adjacent step
  let perFrameDeltaZ = 0;
  let isZDescending = false;

  if (zPositions.length >= 2 && numberOfFrames > 1) {
    const firstZ = zPositions[0] ?? 0;
    const lastZ = zPositions[zPositions.length - 1] ?? 0;
    if (firstZ > lastZ) {
      isZDescending = true;
    }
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
      perFrameDeltaZ = stepDeltas[Math.floor(stepDeltas.length / 2)] ?? 0;
    } else {
      const computed = Math.abs(lastZ - firstZ) / (zPositions.length - 1);
      if (computed > 0.001 && computed < 50.0) {
        perFrameDeltaZ = computed;
      }
    }
  }

  // Hierarchy for Z-spacing: SpacingBetweenSlices -> perFrameDeltaZ -> SliceThickness -> isotropic voxel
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

  // PixelData offset fallback if not found explicitly or length mismatch
  const bytesPerPixel = bitsAllocated === 8 ? 1 : 2;
  const expectedTotalBytes = rows * cols * bytesPerPixel * numberOfFrames;

  if (pixelDataByteOffset === -1 || pixelDataByteOffset + expectedTotalBytes > byteLength) {
    if (byteLength >= expectedTotalBytes) {
      pixelDataByteOffset = byteLength - expectedTotalBytes;
      pixelDataByteLength = expectedTotalBytes;
    } else {
      pixelDataByteOffset = Math.max(0, byteLength - rows * cols * bytesPerPixel);
      pixelDataByteLength = byteLength - pixelDataByteOffset;
    }
  }

  const safeBitsAllocated = bitsAllocated === 8 ? 8 : 16;
  const safeBitsStored = bitsStored > 0 && bitsStored <= safeBitsAllocated ? bitsStored : safeBitsAllocated;
  const safeHighBit = highBit >= 0 && highBit < safeBitsAllocated ? highBit : safeBitsStored - 1;
  const hasEmbeddedOverlay = overlayTracker.hasEmbeddedOverlay(safeBitsStored, safeBitsAllocated);

  return {
    rows,
    cols,
    numberOfFrames,
    bitsAllocated: safeBitsAllocated,
    bitsStored: safeBitsStored,
    highBit: safeHighBit,
    pixelRepresentation,
    pixelSpacing: { x: pixelSpacingX, y: pixelSpacingY },
    sliceThickness: sliceThickness > 0 ? sliceThickness : zSpacing,
    spacingBetweenSlices,
    zSpacing,
    rescaleSlope,
    rescaleIntercept,
    windowCenter,
    windowWidth,
    pixelDataByteOffset,
    pixelDataByteLength,
    patientName,
    patientId,
    studyDate,
    seriesDescription,
    sopClassUid,
    imageType,
    transferSyntaxUid,
    isEncapsulated,
    isZDescending,
    hasEmbeddedOverlay,
  };
}

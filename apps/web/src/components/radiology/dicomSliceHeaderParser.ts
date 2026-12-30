/**
 * dicomSliceHeaderParser.ts — Industrial Low-Level DICOM Part 10 Header & Geometry Parser
 *
 * Extracts 16-bit CT pixel headers, spatial orientation (ImagePositionPatient,
 * ImageOrientationPatient, PixelSpacing, RescaleSlope/Intercept), and transfer syntaxes.
 * Governed by Mandate 8b (file length <= 800 lines) and Mandate 8e (Doctor Autonomy).
 */

import {
  buildClipTelemetryFields,
  calibrateFloatToInt16WithClip,
  createDicomOverlayPlaneTracker,
  createInt16ClipCounters,
  decodeDicomString,
  decodeStoredSampleValue,
  resolveEffectiveBitsMask,
  type EffectiveDicomBitsMask,
  type Int16ClipCounters,
} from "./dicomMultiFrameParser";
import { clientLogger } from "../../services/logging/clientLogger";

export {
  buildClipTelemetryFields,
  calibrateFloatToInt16WithClip,
  createInt16ClipCounters,
  decodeStoredSampleValue,
  resolveEffectiveBitsMask,
  type EffectiveDicomBitsMask,
  type Int16ClipCounters,
};
export {
  filterConsistentDicomSeries,
  isCompressedDicomTransferSyntax,
  type UniversalSeriesFilterResult,
  type UniversalSeriesSliceMeta,
} from "@dental/shared/radiology";

function logNonFatalDicomTagError(err: unknown): void {
  clientLogger.warn("[dicomSliceHeaderParser] Non-fatal DICOM tag parse skipped", err, {
    module: "dicomSliceHeaderParser",
  });
}

/**
 * DICOM Part 10 Well-known Transfer Syntax UIDs
 */
export const DICOM_TRANSFER_SYNTAX = {
  IMPLICIT_VR_LITTLE_ENDIAN: "1.2.840.10008.1.2",
  EXPLICIT_VR_LITTLE_ENDIAN: "1.2.840.10008.1.2.1",
  DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN: "1.2.840.10008.1.2.1.99",
  EXPLICIT_VR_BIG_ENDIAN: "1.2.840.10008.1.2.2",
  JPEG_BASELINE_1: "1.2.840.10008.1.2.4.50",
  JPEG_EXTENDED_2_4: "1.2.840.10008.1.2.4.51",
  JPEG_LOSSLESS_14: "1.2.840.10008.1.2.4.57",
  JPEG_LOSSLESS_14_FIRST_ORDER: "1.2.840.10008.1.2.4.70",
  JPEG_LS_LOSSLESS: "1.2.840.10008.1.2.4.80",
  JPEG_LS_NEAR_LOSSLESS: "1.2.840.10008.1.2.4.81",
  JPEG_2000_LOSSLESS_ONLY: "1.2.840.10008.1.2.4.90",
  JPEG_2000: "1.2.840.10008.1.2.4.91",
  HTJ2K_LOSSLESS: "1.2.840.10008.1.2.4.201",
  HTJ2K_LOSSLESS_RPCL: "1.2.840.10008.1.2.4.202",
  HTJ2K: "1.2.840.10008.1.2.4.203",
  RLE_LOSSLESS: "1.2.840.10008.1.2.5",
} as const;

export function findDicomMetaEndOffset(buffer: ArrayBuffer): number | null {
  if (buffer.byteLength < 140) return null;
  const u8 = new Uint8Array(buffer);
  if (u8[128] !== 0x44 || u8[129] !== 0x49 || u8[130] !== 0x43 || u8[131] !== 0x4d) {
    return null;
  }
  const view = new DataView(buffer);
  let cursor = 132;
  let sawGroup0002 = false;
  while (cursor + 8 <= buffer.byteLength) {
    const group = view.getUint16(cursor, true);
    if (group !== 0x0002) {
      return sawGroup0002 ? cursor : null;
    }
    sawGroup0002 = true;
    const c0 = view.getUint8(cursor + 4);
    const c1 = view.getUint8(cursor + 5);
    const vr = String.fromCharCode(c0, c1);
    const isLong =
      vr === "OB" || vr === "OW" || vr === "OF" || vr === "OD" || vr === "OL" ||
      vr === "OV" || vr === "SV" || vr === "UV" || vr === "SQ" || vr === "UC" ||
      vr === "UR" || vr === "UT" || vr === "UN";
    if (isLong) {
      if (cursor + 12 > buffer.byteLength) return null;
      const len = view.getUint32(cursor + 8, true);
      cursor += 12 + len;
    } else {
      const len = view.getUint16(cursor + 6, true);
      cursor += 8 + len;
    }
  }
  return sawGroup0002 ? cursor : null;
}

export function isValidTransferSyntax(syntaxUid: string): boolean {
  const validValues: readonly string[] = Object.values(DICOM_TRANSFER_SYNTAX);
  return validValues.includes(syntaxUid);
}

export function isEncapsulatedTransferSyntax(syntaxUid: string): boolean {
  return syntaxUid !== DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN &&
    syntaxUid !== DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN &&
    syntaxUid !== DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN;
}

export interface ParsedDicomSliceHeader {
  rows: number;
  cols: number;
  bitsAllocated: number;
  bitsStored: number;
  pixelRepresentation: number; // 0 = unsigned, 1 = 2's complement signed
  pixelSpacing: { x: number; y: number };
  sliceThickness: number;
  gantryTiltDeg?: number | undefined;
  sliceLocationZ: number;
  instanceNumber: number;
  rescaleSlope: number;
  rescaleIntercept: number;
  windowCenter: number;
  windowWidth: number;
  pixelDataByteOffset: number;
  pixelDataByteLength: number;
  numberOfFrames?: number | undefined;
  patientName?: string | undefined;
  studyDate?: string | undefined;
  imageType?: string | undefined;
  /** Informational DICOM (0018,5100) PatientPosition (e.g. HFS/HFP/FFS/FFP). Per PS 3.3, never blindly flips IOP/IPP. */
  patientPosition?: string | undefined;
  /** Informational DICOM (0020,0020) PatientOrientation (e.g. L\P). */
  patientOrientation?: string | undefined;
  imagePositionPatient?: [number, number, number] | undefined;
  imageOrientationPatient?: [number, number, number, number, number, number] | undefined;
  transferSyntaxUid?: string | undefined;
  hasEmbeddedOverlay?: boolean | undefined;
}

/**
 * Evaluates whether a slice is a 2D Scout / Localizer / Topogram / Surview image
 * rather than an axial cross-sectional tomography slice.
 * Standards: DICOM Part 3 C.7.6.1.1.2 (ImageType) and C.7.6.2 (Image Plane).
 */
export function isLocalizerOrScoutSlice(header: ParsedDicomSliceHeader): boolean {
  const typeStr = (header.imageType || "").toUpperCase();
  return (
    typeStr.includes("LOCALIZER") ||
    typeStr.includes("SCOUT") ||
    typeStr.includes("SURVIEW") ||
    typeStr.includes("TOPOGRAM") ||
    typeStr.includes("SCANOGRAM")
  );
}

export interface DicomSliceEntry {
  header: ParsedDicomSliceHeader;
  buffer: ArrayBuffer | null;
  fileName: string;
}

/**
 * Accurately extracts calibrated Hounsfield Units (HU) from raw DICOM voxel words
 * according to DICOM PS 3.5 Section 8.2 and PS 3.3 C.11.1.
 *
 * Handles:
 * 1. Conditional BitsStored masking (always for signed, for unsigned only with embedded 60xx overlay).
 * 2. Proper two's complement sign-extension for signed representations (PixelRepresentation=1).
 * 3. Linear RescaleSlope and RescaleIntercept calibration (HU = raw * slope + intercept).
 * 4. Int16 clamping [-32768, 32767] to prevent numeric overflow.
 */
export function extractCalibratedVoxelHU(
  rawWord: number,
  bitsStored: number,
  isSigned: boolean,
  rescaleSlope: number,
  rescaleIntercept: number,
  hasEmbeddedOverlay = false,
): number {
  const maskParams = resolveEffectiveBitsMask(bitsStored, isSigned, hasEmbeddedOverlay);
  const val = decodeStoredSampleValue(rawWord, maskParams, isSigned);

  const slope = Number.isFinite(rescaleSlope) && rescaleSlope > 0 ? rescaleSlope : 1.0;
  const intercept = Number.isFinite(rescaleIntercept) ? rescaleIntercept : 0.0;

  const hu = Math.round(val * slope + intercept);
  return Math.max(-32768, Math.min(32767, hu));
}

/**
 * Calculates physical projection distance along the acquisition slice normal vector.
 * DICOM Part 3 PS 3.3 C.7.6.2: dist = P . (u_row x v_col).
 * Falls back to sliceLocationZ when orientation cosines are absent.
 */
export function computeSliceNormalDistance(
  pos: [number, number, number] | undefined,
  orient: [number, number, number, number, number, number] | undefined,
  fallbackZ: number,
): number {
  if (!pos || !orient) return fallbackZ;
  const [Xx, Xy, Xz, Yx, Yy, Yz] = orient;
  const nx = Xy * Yz - Xz * Yy;
  const ny = Xz * Yx - Xx * Yz;
  const nz = Xx * Yy - Xy * Yx;
  return pos[0] * nx + pos[1] * ny + pos[2] * nz;
}

/**
 * Parses raw DICOM Part 10 buffer and extracts slice header tags and geometry.
 */
export function parseDicomSliceHeader(buffer: ArrayBuffer): ParsedDicomSliceHeader {
  const view = new DataView(buffer);
  const byteLength = buffer.byteLength;

  let rows = 800;
  let cols = 800;
  let bitsAllocated = 16;
  let bitsStored = 16;
  let pixelRepresentation = 0;
  let pixelSpacingX = 0.20;
  let pixelSpacingY = 0.20;
  let sliceThickness = 0.20;
  let gantryTiltDeg = 0.0;
  let sliceLocationZ = 0.0;
  let instanceNumber = 1;
  let rescaleSlope = 1.0;
  let rescaleIntercept = 0.0;
  let windowCenter = 1300.0;
  let windowWidth = 4400.0;
  let pixelDataOffset = -1;
  let pixelDataLength = 0;
  let numberOfFrames = 1;
  let patientName = "";
  let studyDate = "";
  let imageType: string | undefined;
  let patientPosition: string | undefined;
  let patientOrientation: string | undefined;
  let transferSyntaxUid: string | undefined;
  let imagePositionPatient: [number, number, number] | undefined;
  let imageOrientationPatient: [number, number, number, number, number, number] | undefined;

  // Scan up to 256KB or byteLength for standard DICOM tags
  const maxHeaderSearch = Math.min(byteLength - 8, 262144);
  let hasImagePositionPatient = false;
  const overlayTracker = createDicomOverlayPlaneTracker();

  for (let i = 128; i < maxHeaderSearch; i += 2) {
    if (pixelDataOffset > 0 && i >= pixelDataOffset - 4) {
      break;
    }

    const group = view.getUint16(i, true);
    const element = view.getUint16(i + 2, true);
    if (group === 0) continue;

    // Fast-path group filter: skip groups that never contain geometry, overlays, tags, or pixel data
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
        try {
          transferSyntaxUid = new TextDecoder("ascii")
            .decode(new Uint8Array(buffer, tagValOff, tagLen))
            .replace(/\0+$/, "")
            .trim();
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0010 && element === 0x0010) {
      // PatientName
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const raw = new Uint8Array(buffer, tagValOff, Math.min(tagLen, 64));
          const decoded = decodeDicomString(raw);
          if (decoded) patientName = decoded;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0008 && element === 0x0008) {
      // ImageType
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          imageType = new TextDecoder("ascii")
            .decode(new Uint8Array(buffer, tagValOff, tagLen))
            .replace(/\0+$/, "")
            .trim();
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0008 && element === 0x0020) {
      // StudyDate
      if (tagLen >= 8 && tagValOff + tagLen <= byteLength) {
        try {
          studyDate = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, Math.min(tagLen, 12))).trim();
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0018 && element === 0x0050) {
      // SliceThickness
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseFloat(str);
          if (!Number.isNaN(num) && num > 0) sliceThickness = num;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0018 && element === 0x1120) {
      // GantryDetectorTilt
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseFloat(str);
          if (!Number.isNaN(num) && Math.abs(num) <= 60) gantryTiltDeg = num;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0018 && element === 0x5100) {
      // PatientPosition (CS, informational per DICOM PS 3.3 — do NOT blindly flip LPS IOP/IPP!)
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const val = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, Math.min(tagLen, 16))).replace(/\0+$/, "").trim();
          if (val) patientPosition = val;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0020 && element === 0x0020) {
      // PatientOrientation (CS, e.g. "L\\P" — informational metadata)
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const val = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, Math.min(tagLen, 32))).replace(/\0+$/, "").trim();
          if (val) patientOrientation = val;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0020 && element === 0x0032) {
      // ImagePositionPatient [X, Y, Z] (Cartesian coordinate in mm)
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
          if (parts.length >= 3) {
            imagePositionPatient = [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
            if (!Number.isNaN(parts[2])) {
              sliceLocationZ = parts[2] ?? 0.0;
              hasImagePositionPatient = true;
            }
          }
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0020 && element === 0x0037) {
      // ImageOrientationPatient [Xx, Xy, Xz, Yx, Yy, Yz]
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
          if (parts.length >= 6 && parts.every((p) => !Number.isNaN(p))) {
            imageOrientationPatient = [
              parts[0] ?? 1,
              parts[1] ?? 0,
              parts[2] ?? 0,
              parts[3] ?? 0,
              parts[4] ?? 1,
              parts[5] ?? 0,
            ];
          }
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0020 && element === 0x1041) {
      // SliceLocation (only use if ImagePositionPatient is not available)
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseFloat(str);
          if (!Number.isNaN(num) && !hasImagePositionPatient) {
            sliceLocationZ = num;
          }
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0020 && element === 0x0013) {
      // InstanceNumber
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseInt(str, 10);
          if (!Number.isNaN(num)) instanceNumber = num;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0028 && element === 0x0008) {
      // NumberOfFrames
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).replace(/\0+$/, "").trim();
          const num = Number.parseInt(str, 10);
          if (!Number.isNaN(num) && num > 0) {
            numberOfFrames = num;
          } else if (tagLen === 2) {
            const binVal = view.getUint16(tagValOff, true);
            if (binVal > 0) numberOfFrames = binVal;
          } else if (tagLen === 4) {
            const binVal = view.getUint32(tagValOff, true);
            if (binVal > 0) numberOfFrames = binVal;
          }
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0028 && element === 0x0010) {
      // Rows
      if (tagValOff + 2 <= byteLength) rows = view.getUint16(tagValOff, true);
    } else if (group === 0x0028 && element === 0x0011) {
      // Cols
      if (tagValOff + 2 <= byteLength) cols = view.getUint16(tagValOff, true);
    } else if (group === 0x0028 && element === 0x0100) {
      // BitsAllocated
      if (tagValOff + 2 <= byteLength) bitsAllocated = view.getUint16(tagValOff, true);
    } else if (group === 0x0028 && element === 0x0101) {
      // BitsStored
      if (tagValOff + 2 <= byteLength) bitsStored = view.getUint16(tagValOff, true);
    } else if (group === 0x0028 && element === 0x0103) {
      // PixelRepresentation
      if (tagValOff + 2 <= byteLength) pixelRepresentation = view.getUint16(tagValOff, true);
    } else if (group === 0x0028 && element === 0x0030) {
      // PixelSpacing
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const parts = str.split("\\").map((s) => Number.parseFloat(s.trim()));
          if (parts.length >= 2) {
            if (!Number.isNaN(parts[0]) && (parts[0] ?? 0) > 0) pixelSpacingY = parts[0] ?? 0.20;
            if (!Number.isNaN(parts[1]) && (parts[1] ?? 0) > 0) pixelSpacingX = parts[1] ?? 0.20;
          }
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0028 && element === 0x1050) {
      // WindowCenter
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
          if (!Number.isNaN(num)) windowCenter = num;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0028 && element === 0x1051) {
      // WindowWidth
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseFloat(str.split("\\")[0]?.trim() ?? "");
          if (!Number.isNaN(num) && num > 0) windowWidth = num;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0028 && element === 0x1052) {
      // RescaleIntercept
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseFloat(str);
          if (!Number.isNaN(num)) rescaleIntercept = num;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (group === 0x0028 && element === 0x1053) {
      // RescaleSlope
      if (tagLen > 0 && tagValOff + tagLen <= byteLength) {
        try {
          const str = new TextDecoder("ascii").decode(new Uint8Array(buffer, tagValOff, tagLen)).trim();
          const num = Number.parseFloat(str);
          if (!Number.isNaN(num) && num > 0) rescaleSlope = num;
        } catch (err) {
          logNonFatalDicomTagError(err);
        }
      }
    } else if (isOverlayGroup) {
      overlayTracker.recordTag(group, element, isExplicit, vr, tagLen, tagValOff, view, byteLength, bitsAllocated);
    } else if (group === 0x7fe0 && element === 0x0010) {
      // PixelData
      pixelDataLength = tagLen;
      pixelDataOffset = tagValOff;
      break;
    }
  }

  const bytesPerPixel = bitsAllocated === 8 ? 1 : 2;
  const expectedRawBytes = rows * cols * bytesPerPixel * numberOfFrames;
  const isEncapsulated =
    typeof transferSyntaxUid === "string" && isEncapsulatedTransferSyntax(transferSyntaxUid);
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
      pixelDataOffset = Math.max(0, byteLength - rows * cols * bytesPerPixel);
      pixelDataLength = byteLength - pixelDataOffset;
    }
  }

  return {
    rows,
    cols,
    bitsAllocated,
    bitsStored,
    pixelRepresentation,
    pixelSpacing: { x: pixelSpacingX, y: pixelSpacingY },
    sliceThickness,
    ...(gantryTiltDeg !== 0 ? { gantryTiltDeg } : {}),
    sliceLocationZ,
    instanceNumber,
    rescaleSlope,
    rescaleIntercept,
    windowCenter,
    windowWidth,
    pixelDataByteOffset: pixelDataOffset,
    pixelDataByteLength: pixelDataLength,
    numberOfFrames,
    patientName,
    studyDate,
    imageType,
    ...(patientPosition !== undefined ? { patientPosition } : {}),
    ...(patientOrientation !== undefined ? { patientOrientation } : {}),
    imagePositionPatient,
    imageOrientationPatient,
    transferSyntaxUid,
    hasEmbeddedOverlay: overlayTracker.hasEmbeddedOverlay(bitsStored, bitsAllocated),
  };
}

export interface DecodeSliceVoxelsParams {
  rawSlice: Int16Array | Uint16Array;
  voxelData: Int16Array;
  baseIdx: number;
  sliceVoxelCount: number;
  width: number;
  height: number;
  bitsStored: number;
  isSigned: boolean;
  isLinearInteger: boolean;
  intIntercept: number;
  slope: number;
  intercept: number;
  hasEmbeddedOverlay?: boolean | undefined;
  flipX: boolean;
  flipY: boolean;
}

export interface DecodeSliceVoxelsResult {
  minHU: number;
  maxHU: number;
  clippedVoxelCount: number;
  clippedLowCount: number;
  clippedHighCount: number;
  preClipMinHU: number;
  preClipMaxHU: number;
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
    width,
    height,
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
  const { shouldMask, mask, signBit, signExt } = maskParams;

  let localMin = 32767;
  let localMax = -32768;
  let clippedLowCount = 0;
  let clippedHighCount = 0;
  let preClipMin = Infinity;
  let preClipMax = -Infinity;

  const recordFloatHu = (rawHu: number): number => {
    if (!Number.isFinite(rawHu)) {
      if (rawHu === Infinity) {
        clippedHighCount++;
        return 32767;
      }
      clippedLowCount++;
      return -32768;
    }
    const hu = Math.round(rawHu);
    if (hu < preClipMin) preClipMin = hu;
    if (hu > preClipMax) preClipMax = hu;
    if (hu < -32768) {
      clippedLowCount++;
      return -32768;
    }
    if (hu > 32767) {
      clippedHighCount++;
      return 32767;
    }
    return hu;
  };

  if (!flipX && !flipY) {
    if (!shouldMask) {
      if (isLinearInteger) {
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
      } else {
        for (let i = 0; i < sliceVoxelCount; i++) {
          let val = rawSlice[i] ?? 0;
          if (isSigned) val = (val << 16) >> 16;
          const clamped = recordFloatHu(val * safeSlope + safeIntercept);
          voxelData[baseIdx + i] = clamped;
          if (clamped < localMin) localMin = clamped;
          if (clamped > localMax) localMax = clamped;
        }
      }
    } else {
      if (isLinearInteger) {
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
      } else {
        for (let i = 0; i < sliceVoxelCount; i++) {
          let val = (rawSlice[i] ?? 0) & mask;
          if (isSigned && (val & signBit) !== 0) val -= signExt;
          const clamped = recordFloatHu(val * safeSlope + safeIntercept);
          voxelData[baseIdx + i] = clamped;
          if (clamped < localMin) localMin = clamped;
          if (clamped > localMax) localMax = clamped;
        }
      }
    }
  } else {
    for (let y = 0; y < height; y++) {
      const srcY = flipY ? height - 1 - y : y;
      const rowOffset = baseIdx + y * width;
      const srcRowOffset = srcY * width;
      for (let x = 0; x < width; x++) {
        const srcX = flipX ? width - 1 - x : x;
        const raw = rawSlice[srcRowOffset + srcX] ?? 0;
        const val = decodeStoredSampleValue(raw, maskParams, isSigned);
        const clamped = isLinearInteger
          ? recordFloatHu((val + intIntercept) | 0)
          : recordFloatHu(val * safeSlope + safeIntercept);
        voxelData[rowOffset + x] = clamped;
        if (clamped < localMin) localMin = clamped;
        if (clamped > localMax) localMax = clamped;
      }
    }
  }

  return {
    minHU: localMin,
    maxHU: localMax,
    clippedVoxelCount: clippedLowCount + clippedHighCount,
    clippedLowCount,
    clippedHighCount,
    preClipMinHU: Number.isFinite(preClipMin) ? preClipMin : localMin,
    preClipMaxHU: Number.isFinite(preClipMax) ? preClipMax : localMax,
  };
}

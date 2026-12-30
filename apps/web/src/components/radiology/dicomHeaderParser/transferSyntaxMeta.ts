/**
 * transferSyntaxMeta.ts — Layer 1 Transfer Syntax Registry, Meta-Header & Geometry Helpers
 *
 * Zero-copy DataView / TypedArray helpers with no local header-parser cycles.
 */

import {
  decodeStoredSampleValue,
  resolveEffectiveBitsMask,
} from "../dicomMultiFrameParser";
import type { ParsedDicomSliceHeader } from "./types";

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

const LONG_EXPLICIT_VRS: ReadonlySet<string> = new Set([
  "OB", "OW", "OF", "OD", "OL", "OV", "SV", "UV", "SQ", "UC", "UR", "UT", "UN",
]);

const VALID_TRANSFER_SYNTAXES: ReadonlySet<string> = new Set<string>(
  Object.values(DICOM_TRANSFER_SYNTAX),
);

export function isLongExplicitVr(vr: string): boolean {
  return LONG_EXPLICIT_VRS.has(vr);
}

export function findDicomMetaEndOffset(buffer: ArrayBuffer): number | null {
  if (buffer.byteLength < 140) return null;
  const view = new DataView(buffer);
  if (view.getUint32(128, false) !== 0x4449434d) {
    return null;
  }
  let cursor = 132;
  let sawGroup0002 = false;
  while (cursor + 8 <= buffer.byteLength) {
    const group = view.getUint16(cursor, true);
    if (group !== 0x0002) {
      return sawGroup0002 ? cursor : null;
    }
    sawGroup0002 = true;
    const vr = String.fromCharCode(view.getUint8(cursor + 4), view.getUint8(cursor + 5));
    if (isLongExplicitVr(vr)) {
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
  return VALID_TRANSFER_SYNTAXES.has(syntaxUid);
}

export function isEncapsulatedTransferSyntax(syntaxUid: string): boolean {
  return (
    syntaxUid !== DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN &&
    syntaxUid !== DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN &&
    syntaxUid !== DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN
  );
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

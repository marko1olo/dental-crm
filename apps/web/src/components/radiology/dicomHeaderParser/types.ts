/**
 * types.ts — Layer 0 Pure Contracts for DICOM Part 10 Slice Header Parsing
 *
 * Zero runtime dependencies. Preserves exactOptionalPropertyTypes compatibility.
 */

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

export interface DicomSliceEntry {
  header: ParsedDicomSliceHeader;
  buffer: ArrayBuffer | null;
  fileName: string;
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

export interface DicomHeaderTagFrame {
  group: number;
  element: number;
  isExplicit: boolean;
  vr: string;
  tagLen: number;
  tagValOff: number;
}

export interface DicomHeaderParseState {
  rows: number;
  cols: number;
  bitsAllocated: number;
  bitsStored: number;
  pixelRepresentation: number;
  pixelSpacingX: number;
  pixelSpacingY: number;
  sliceThickness: number;
  gantryTiltDeg: number;
  sliceLocationZ: number;
  instanceNumber: number;
  rescaleSlope: number;
  rescaleIntercept: number;
  windowCenter: number;
  windowWidth: number;
  pixelDataOffset: number;
  pixelDataLength: number;
  numberOfFrames: number;
  patientName: string;
  studyDate: string;
  imageType: string | undefined;
  patientPosition: string | undefined;
  patientOrientation: string | undefined;
  transferSyntaxUid: string | undefined;
  imagePositionPatient: [number, number, number] | undefined;
  imageOrientationPatient: [number, number, number, number, number, number] | undefined;
  hasImagePositionPatient: boolean;
}

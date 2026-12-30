/**
 * types.ts — Layer 0 Pure Contracts for Multi-Frame DICOM Header Parsing
 *
 * Zero runtime dependencies. Preserves exactOptionalPropertyTypes compatibility.
 */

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

export interface Int16ClipCounters {
  clippedLowCount: number;
  clippedHighCount: number;
  preClipMin: number;
  preClipMax: number;
}

export interface DicomTagFrameHeader {
  group: number;
  element: number;
  isExplicit: boolean;
  vr: string;
  tagLen: number;
  tagValOff: number;
}

export interface MultiFrameTagFrame extends DicomTagFrameHeader {
  reserved: number;
}

export interface SequenceStackEntry {
  endOffset: number | null;
  isFunctionalGroup: boolean;
}

export interface MultiFrameHeaderParseState {
  rows: number;
  cols: number;
  numberOfFrames: number;
  bitsAllocated: number;
  bitsStored: number;
  highBit: number;
  pixelRepresentation: number;
  pixelSpacingX: number;
  pixelSpacingY: number;
  sliceThickness: number;
  spacingBetweenSlices: number;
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
  zPositions: number[];
}

/**
 * batch191DicomMultiFrameDecomposer6G.test.ts
 *
 * Synthetic binary DICOM verification for Batch191 decomposition of
 * `apps/web/src/components/radiology/dicomMultiFrameParser.ts` into acyclic DAG modules
 * under `apps/web/src/components/radiology/dicomMultiFrame/`.
 *
 * Strictly synthetic buffers only (152-FZ: zero real .dcm files, FIO, or host paths).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as facade from "../components/radiology/dicomMultiFrameParser";
import {
  buildClipTelemetryFields,
  calibrateFloatToInt16WithClip,
  calibrateMultiFrameVoxel,
  createDicomOverlayPlaneTracker,
  createInt16ClipCounters,
  decodeDicomString,
  decodeStoredSampleValue,
  isMultiFrameDicom,
  parseMultiFrameDicomHeader,
  resolveEffectiveBitsMask,
} from "../components/radiology/dicomMultiFrameParser";
import {
  isLongExplicitVr,
  readMultiFrameTagFrame,
} from "../components/radiology/dicomMultiFrame/tagFrameReader";

const EXPECTED_RUNTIME_EXPORTS = [
  "buildClipTelemetryFields",
  "calibrateFloatToInt16WithClip",
  "calibrateMultiFrameVoxel",
  "createDicomOverlayPlaneTracker",
  "createInt16ClipCounters",
  "decodeDicomString",
  "decodeStoredSampleValue",
  "isMultiFrameDicom",
  "parseMultiFrameDicomHeader",
  "resolveEffectiveBitsMask",
].sort();

function concatBytes(chunks: readonly Uint8Array[]): ArrayBuffer {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

function makePart10Preamble(): Uint8Array {
  const preamble = new Uint8Array(132);
  preamble[128] = 0x44; // D
  preamble[129] = 0x49; // I
  preamble[130] = 0x43; // C
  preamble[131] = 0x4d; // M
  return preamble;
}

function writeExplicitRaw(group: number, element: number, vr: string, payload: Uint8Array): Uint8Array {
  const isLong = isLongExplicitVr(vr);
  const paddedLen = payload.byteLength % 2 === 1 ? payload.byteLength + 1 : payload.byteLength;
  const hdrLen = isLong ? 12 : 8;
  const out = new Uint8Array(hdrLen + paddedLen);
  const view = new DataView(out.buffer);
  view.setUint16(0, group, true);
  view.setUint16(2, element, true);
  out[4] = vr.charCodeAt(0);
  out[5] = vr.charCodeAt(1);
  if (isLong) {
    view.setUint16(6, 0, true);
    view.setUint32(8, paddedLen, true);
  } else {
    view.setUint16(6, paddedLen, true);
  }
  out.set(payload, hdrLen);
  return out;
}

function writeExplicitString(group: number, element: number, vr: string, text: string): Uint8Array {
  const encoded = new TextEncoder().encode(text);
  const paddedLen = encoded.byteLength % 2 === 1 ? encoded.byteLength + 1 : encoded.byteLength;
  const payload = new Uint8Array(paddedLen);
  payload.set(encoded, 0);
  if (paddedLen > encoded.byteLength) {
    payload[encoded.byteLength] = vr === "UI" ? 0x00 : 0x20;
  }
  return writeExplicitRaw(group, element, vr, payload);
}

function writeExplicitU16(group: number, element: number, val: number): Uint8Array {
  const payload = new Uint8Array(2);
  new DataView(payload.buffer).setUint16(0, val, true);
  return writeExplicitRaw(group, element, "US", payload);
}

function writeExplicitSqUndefined(group: number, element: number, innerChunks: readonly Uint8Array[]): Uint8Array {
  const header = new Uint8Array(12);
  const hv = new DataView(header.buffer);
  hv.setUint16(0, group, true);
  hv.setUint16(2, element, true);
  header[4] = 0x53; // S
  header[5] = 0x51; // Q
  hv.setUint16(6, 0, true);
  hv.setUint32(8, 0xffffffff, true);

  const itemHdr = new Uint8Array(8);
  const iv = new DataView(itemHdr.buffer);
  iv.setUint16(0, 0xfffe, true);
  iv.setUint16(2, 0xe000, true);
  iv.setUint32(4, 0xffffffff, true);

  const itemDelim = new Uint8Array(8);
  const idv = new DataView(itemDelim.buffer);
  idv.setUint16(0, 0xfffe, true);
  idv.setUint16(2, 0xe00d, true);
  idv.setUint32(4, 0, true);

  const seqDelim = new Uint8Array(8);
  const sdv = new DataView(seqDelim.buffer);
  sdv.setUint16(0, 0xfffe, true);
  sdv.setUint16(2, 0xe0dd, true);
  sdv.setUint32(4, 0, true);

  return new Uint8Array(concatBytes([header, itemHdr, ...innerChunks, itemDelim, seqDelim]));
}

function writeExplicitSqDefined(group: number, element: number, innerChunks: readonly Uint8Array[]): Uint8Array {
  const inner = new Uint8Array(concatBytes(innerChunks));
  const itemHdr = new Uint8Array(8);
  const iv = new DataView(itemHdr.buffer);
  iv.setUint16(0, 0xfffe, true);
  iv.setUint16(2, 0xe000, true);
  iv.setUint32(4, inner.byteLength, true);

  const seqBody = new Uint8Array(concatBytes([itemHdr, inner]));
  const header = new Uint8Array(12);
  const hv = new DataView(header.buffer);
  hv.setUint16(0, group, true);
  hv.setUint16(2, element, true);
  header[4] = 0x53; // S
  header[5] = 0x51; // Q
  hv.setUint16(6, 0, true);
  hv.setUint32(8, seqBody.byteLength, true);
  return new Uint8Array(concatBytes([header, seqBody]));
}

function writeImplicitRaw(group: number, element: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint16(0, group, true);
  view.setUint16(2, element, true);
  view.setUint32(4, payload.byteLength, true);
  out.set(payload, 8);
  return out;
}

function writeImplicitSqUndefined(group: number, element: number, innerChunks: readonly Uint8Array[]): Uint8Array {
  const header = new Uint8Array(8);
  const hv = new DataView(header.buffer);
  hv.setUint16(0, group, true);
  hv.setUint16(2, element, true);
  hv.setUint32(4, 0xffffffff, true);

  const itemHdr = new Uint8Array(8);
  const iv = new DataView(itemHdr.buffer);
  iv.setUint16(0, 0xfffe, true);
  iv.setUint16(2, 0xe000, true);
  iv.setUint32(4, 0xffffffff, true);

  const seqDelim = new Uint8Array(8);
  const sdv = new DataView(seqDelim.buffer);
  sdv.setUint16(0, 0xfffe, true);
  sdv.setUint16(2, 0xe0dd, true);
  sdv.setUint32(4, 0, true);

  return new Uint8Array(concatBytes([header, itemHdr, ...innerChunks, seqDelim]));
}

function writeImplicitU16(group: number, element: number, val: number): Uint8Array {
  const payload = new Uint8Array(2);
  new DataView(payload.buffer).setUint16(0, val, true);
  return writeImplicitRaw(group, element, payload);
}

describe("Batch191 dicomMultiFrameParser decomposition (synthetic DICOM 6G)", () => {
  it("1. Preserves 100% of runtime exports and exact calibration/clip telemetry semantics", () => {
    assert.deepEqual(Object.keys(facade).sort(), EXPECTED_RUNTIME_EXPORTS);

    const maskUnsigned = resolveEffectiveBitsMask(14, false, false);
    assert.equal(maskUnsigned.shouldMask, false);
    assert.equal(decodeStoredSampleValue(20000, maskUnsigned, false), 20000);

    const maskSigned = resolveEffectiveBitsMask(12, true, false);
    assert.equal(maskSigned.shouldMask, true);
    assert.equal(decodeStoredSampleValue(0xfffb, maskSigned, true), -5);
    assert.equal(calibrateMultiFrameVoxel(0xfffb, 12, true, 1, -1000, false), -1005);

    const counters = createInt16ClipCounters();
    assert.equal(calibrateFloatToInt16WithClip(-32768, counters), -32768);
    assert.equal(calibrateFloatToInt16WithClip(32767, counters), 32767);
    assert.deepEqual(buildClipTelemetryFields(counters, -32768, 32767), { clippedVoxelCount: 0 });

    assert.equal(calibrateFloatToInt16WithClip(-32769, counters), -32768);
    assert.equal(calibrateFloatToInt16WithClip(32768, counters), 32767);
    assert.equal(calibrateFloatToInt16WithClip(Number.POSITIVE_INFINITY, counters), 32767);
    assert.equal(calibrateFloatToInt16WithClip(Number.NEGATIVE_INFINITY, counters), -32768);
    assert.equal(calibrateFloatToInt16WithClip(Number.NaN, counters), -32768);
    assert.deepEqual(buildClipTelemetryFields(counters, 0, 0), {
      clippedVoxelCount: 5,
      clippedLowCount: 3,
      clippedHighCount: 2,
      preClipMinHU: -32769,
      preClipMaxHU: 32768,
    });

    // Windows-1251 raw Cyrillic bytes for "Тест^Кадр" (no real names/PII)
    const cp1251 = new Uint8Array([0xd2, 0xe5, 0xf1, 0xf2, 0x5e, 0xca, 0xe0, 0xe4, 0xf0, 0x00]);
    assert.equal(decodeDicomString(cp1251), "Тест Кадр");
    assert.equal(decodeDicomString(new TextEncoder().encode("Синтетический^Тест\0\0")), "Синтетический Тест");
  });

  it("2. Parses Explicit VR, Implicit VR binary NumberOfFrames, encapsulated TS, and 60xx overlay rules", () => {
    const rows = 6;
    const cols = 8;
    const frames = 4;
    const pixels = new Uint8Array(rows * cols * frames * 2);
    const buf = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
      writeExplicitString(0x0008, 0x0008, "CS", "ORIGINAL\\PRIMARY\\AXIAL"),
      writeExplicitString(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2.1"),
      writeExplicitString(0x0008, 0x0020, "DA", "20261230"),
      writeExplicitString(0x0008, 0x103e, "LO", "SQ synthetic CBCT volume"),
      writeExplicitString(0x0010, 0x0010, "PN", "Demo^Unit"),
      writeExplicitString(0x0010, 0x0020, "LO", "SYN-001"),
      writeExplicitString(0x0028, 0x0008, "IS", String(frames)),
      writeExplicitU16(0x0028, 0x0010, rows),
      writeExplicitU16(0x0028, 0x0011, cols),
      writeExplicitString(0x0028, 0x0030, "DS", "0.15\\0.25"),
      writeExplicitU16(0x0028, 0x0100, 16),
      writeExplicitU16(0x0028, 0x0101, 14),
      writeExplicitU16(0x0028, 0x0102, 13),
      writeExplicitU16(0x0028, 0x0103, 0),
      writeExplicitString(0x0028, 0x1050, "DS", "950\\1500"),
      writeExplicitString(0x0028, 0x1051, "DS", "3200\\4000"),
      writeExplicitString(0x0028, 0x1052, "DS", "-1024"),
      writeExplicitString(0x0028, 0x1053, "DS", "1.5"),
      writeExplicitU16(0x6000, 0x0100, 1),
      writeExplicitU16(0x6000, 0x0102, 0),
      writeExplicitRaw(0x6000, 0x3000, "OB", new Uint8Array([0x01, 0x02])),
      writeExplicitRaw(0x7fe0, 0x0010, "OW", pixels),
    ]);

    assert.equal(isMultiFrameDicom(buf), true);
    const hdr = parseMultiFrameDicomHeader(buf);
    assert.equal(hdr.transferSyntaxUid, "1.2.840.10008.1.2.1");
    assert.equal(hdr.sopClassUid, "1.2.840.10008.5.1.4.1.1.2.1");
    assert.equal(hdr.imageType, "ORIGINAL\\PRIMARY\\AXIAL");
    assert.equal(hdr.studyDate, "20261230");
    assert.equal(hdr.seriesDescription, "SQ synthetic CBCT volume");
    assert.equal(hdr.patientName, "Demo Unit");
    assert.equal(hdr.patientId, "SYN-001");
    assert.equal(hdr.rows, rows);
    assert.equal(hdr.cols, cols);
    assert.equal(hdr.numberOfFrames, frames);
    assert.deepEqual(hdr.pixelSpacing, { y: 0.15, x: 0.25 });
    assert.equal(hdr.bitsStored, 14);
    assert.equal(hdr.highBit, 13);
    assert.equal(hdr.windowCenter, 950);
    assert.equal(hdr.windowWidth, 3200);
    assert.equal(hdr.rescaleIntercept, -1024);
    assert.equal(hdr.rescaleSlope, 1.5);
    assert.equal(hdr.isEncapsulated, false);
    assert.equal(hdr.hasEmbeddedOverlay, false);
    assert.equal(hdr.pixelDataByteLength, pixels.byteLength);
    assert.equal(hdr.pixelDataByteOffset, buf.byteLength - pixels.byteLength);

    // Implicit VR binary uint16 NumberOfFrames + encapsulated PixelData (0xFFFFFFFF)
    const binFrames16 = new Uint8Array(2);
    new DataView(binFrames16.buffer).setUint16(0, 5, true);
    const encapPx = new Uint8Array(8);
    const epv = new DataView(encapPx.buffer);
    epv.setUint16(0, 0x7fe0, true);
    epv.setUint16(2, 0x0010, true);
    epv.setUint32(4, 0xffffffff, true);
    const implicitBuf = concatBytes([
      makePart10Preamble(),
      writeImplicitRaw(0x0028, 0x0008, binFrames16),
      writeImplicitU16(0x0028, 0x0010, 4),
      writeImplicitU16(0x0028, 0x0011, 4),
      encapPx,
      new Uint8Array(16),
    ]);
    assert.equal(isMultiFrameDicom(implicitBuf), true);
    const impHdr = parseMultiFrameDicomHeader(implicitBuf);
    assert.equal(impHdr.numberOfFrames, 5);
    assert.equal(impHdr.isEncapsulated, true);

    // Encapsulated TransferSyntaxUID (RLE Lossless)
    const rleBuf = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.5"),
      writeExplicitString(0x0028, 0x0008, "IS", "2"),
    ]);
    assert.equal(parseMultiFrameDicomHeader(rleBuf).isEncapsulated, true);

    // Embedded overlay tracker unit check
    const tracker = createDicomOverlayPlaneTracker();
    const ovBuf = new ArrayBuffer(12);
    const ovView = new DataView(ovBuf);
    ovView.setUint16(8, 16, true);
    tracker.recordTag(0x6000, 0x0100, true, "US", 2, 8, ovView, 12, 16);
    assert.equal(tracker.hasEmbeddedOverlay(12, 16), true);
    assert.equal(tracker.hasEmbeddedOverlay(16, 16), false);
  });

  it("3. Reads geometry, VOI/Rescale, and descending Z steps from Shared/PerFrameFunctionalGroupsSequence", () => {
    const sharedFg = writeExplicitSqUndefined(0x5200, 0x9229, [
      writeExplicitSqUndefined(0x0028, 0x9110, [
        writeExplicitString(0x0018, 0x0050, "DS", "0.4"),
        writeExplicitString(0x0028, 0x0030, "DS", "0.2\\0.3"),
        // Matrix tags inside FunctionalGroups MUST NOT overwrite top-level Rows/Cols
        writeExplicitU16(0x0028, 0x0010, 77),
        writeExplicitU16(0x0028, 0x0011, 88),
      ]),
      // Nested IconImageSequence inside FunctionalGroups must NOT overwrite PixelSpacing
      writeExplicitSqUndefined(0x0088, 0x0200, [
        writeExplicitString(0x0028, 0x0030, "DS", "9.9\\9.9"),
      ]),
      writeExplicitSqDefined(0x0028, 0x9132, [
        writeExplicitString(0x0028, 0x1050, "DS", "1100"),
        writeExplicitString(0x0028, 0x1051, "DS", "3800"),
      ]),
      writeExplicitSqDefined(0x0028, 0x9145, [
        writeExplicitString(0x0028, 0x1052, "DS", "-1000"),
        writeExplicitString(0x0028, 0x1053, "DS", "2.0"),
      ]),
    ]);

    const perFrameFg = writeExplicitSqUndefined(0x5200, 0x9230, [
      writeExplicitSqUndefined(0x0020, 0x9113, [
        writeExplicitString(0x0020, 0x0032, "DS", "0\\0\\10.0"),
      ]),
      writeExplicitSqDefined(0x0020, 0x9113, [
        writeExplicitString(0x0020, 0x0032, "DS", "0\\0\\9.5"),
      ]),
      writeExplicitSqUndefined(0x0020, 0x9113, [
        writeExplicitString(0x0020, 0x0032, "DS", "0\\0\\9.0"),
      ]),
    ]);

    const rows = 4;
    const cols = 4;
    const frames = 3;
    const pixels = new Uint8Array(rows * cols * frames * 2);

    const buf = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
      writeExplicitString(0x0028, 0x0008, "IS", String(frames)),
      writeExplicitU16(0x0028, 0x0010, rows),
      writeExplicitU16(0x0028, 0x0011, cols),
      sharedFg,
      perFrameFg,
      writeExplicitRaw(0x7fe0, 0x0010, "OW", pixels),
    ]);

    const hdr = parseMultiFrameDicomHeader(buf);
    assert.equal(hdr.rows, 4);
    assert.equal(hdr.cols, 4);
    assert.equal(hdr.numberOfFrames, 3);
    assert.deepEqual(hdr.pixelSpacing, { y: 0.2, x: 0.3 });
    assert.equal(hdr.sliceThickness, 0.4);
    assert.equal(hdr.zSpacing, 0.5);
    assert.equal(hdr.isZDescending, true);
    assert.equal(hdr.windowCenter, 1100);
    assert.equal(hdr.windowWidth, 3800);
    assert.equal(hdr.rescaleIntercept, -1000);
    assert.equal(hdr.rescaleSlope, 2.0);
    assert.equal(hdr.pixelDataByteOffset, buf.byteLength - pixels.byteLength);
  });

  it("4. Prevents nested SQ (0xFFFFFFFF) Icon/Referenced tags from overwriting top-level Rows, Frames, or PixelData", () => {
    // Embed fake sequence-delimitation bytes (FFFE,E0DD) inside nested icon thumbnail pixels
    const iconPixels = new Uint8Array([0xfe, 0xff, 0xdd, 0xe0, 0x00, 0x00, 0x00, 0x00]);
    const iconSq = writeExplicitSqUndefined(0x0088, 0x0200, [
      writeExplicitString(0x0028, 0x0008, "IS", "1"),
      writeExplicitU16(0x0028, 0x0010, 64),
      writeExplicitU16(0x0028, 0x0011, 64),
      writeExplicitU16(0x0028, 0x0100, 8),
      writeExplicitU16(0x6000, 0x0100, 16),
      writeExplicitRaw(0x7fe0, 0x0010, "OW", iconPixels),
    ]);
    // Fake sequence-delimitation bytes inside a nested PixelData payload (group 7FE0,0010):
    // must be skipped via payload jump so the following (0028,0010)=99 is never treated as top-level.
    const fgWithFakePixelDelim = writeExplicitSqUndefined(0x5200, 0x9229, [
      writeExplicitRaw(0x7fe0, 0x0010, "OW", iconPixels),
    ]);
    const bufWithFakeAfter = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
      fgWithFakePixelDelim,
      writeExplicitString(0x0028, 0x0008, "IS", "4"),
      writeExplicitU16(0x0028, 0x0010, 12),
      writeExplicitU16(0x0028, 0x0011, 16),
    ]);
    assert.equal(parseMultiFrameDicomHeader(bufWithFakeAfter).rows, 12);

    // Build payload where fake FFFE,E0DD precedes a nested (0028,0010)=99 inside the same SQ
    const sqWithDelimInsidePx = writeExplicitSqUndefined(0x5200, 0x9229, [
      writeExplicitRaw(0x7fe0, 0x0010, "OW", iconPixels),
      writeExplicitU16(0x0028, 0x0010, 99),
    ]);
    const bufDelimTrap = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
      writeExplicitU16(0x0028, 0x0010, 12),
      sqWithDelimInsidePx,
    ]);
    assert.equal(parseMultiFrameDicomHeader(bufDelimTrap).rows, 12);

    const nestedRefSq = writeExplicitSqUndefined(0x0008, 0x1115, [
      writeExplicitSqUndefined(0x0008, 0x1140, [
        writeExplicitU16(0x0028, 0x0010, 32),
        writeExplicitU16(0x0028, 0x0011, 32),
      ]),
    ]);

    const rows = 12;
    const cols = 16;
    const frames = 4;
    const realPixels = new Uint8Array(rows * cols * frames * 2);

    const buf = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
      iconSq,
      fgWithFakePixelDelim,
      nestedRefSq,
      writeExplicitString(0x0028, 0x0008, "IS", String(frames)),
      writeExplicitU16(0x0028, 0x0010, rows),
      writeExplicitU16(0x0028, 0x0011, cols),
      writeExplicitU16(0x0028, 0x0100, 16),
      writeExplicitU16(0x0028, 0x0101, 12),
      writeExplicitRaw(0x7fe0, 0x0010, "OW", realPixels),
    ]);

    assert.equal(isMultiFrameDicom(buf), true);
    const hdr = parseMultiFrameDicomHeader(buf);
    assert.equal(hdr.rows, rows);
    assert.equal(hdr.cols, cols);
    assert.equal(hdr.numberOfFrames, frames);
    assert.equal(hdr.bitsAllocated, 16);
    assert.equal(hdr.hasEmbeddedOverlay, false);
    assert.equal(hdr.pixelDataByteLength, realPixels.byteLength);
    assert.equal(hdr.pixelDataByteOffset, buf.byteLength - realPixels.byteLength);

    // Single-frame DICOM with nested ReferencedSeriesSequence reporting 9 frames MUST return false
    const singleWithNestedFrames = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
      writeExplicitSqUndefined(0x0008, 0x1115, [
        writeExplicitString(0x0028, 0x0008, "IS", "9"),
      ]),
      writeExplicitString(0x0028, 0x0008, "IS", "1"),
      writeExplicitU16(0x0028, 0x0010, 8),
      writeExplicitU16(0x0028, 0x0011, 8),
    ]);
    assert.equal(isMultiFrameDicom(singleWithNestedFrames), false);

    // Implicit VR undefined-length SQ must not overwrite top-level Rows
    const implicitSqBuf = concatBytes([
      makePart10Preamble(),
      writeImplicitSqUndefined(0x0008, 0x1115, [
        writeImplicitU16(0x0028, 0x0010, 32),
      ]),
      writeImplicitU16(0x0028, 0x0010, 10),
      writeImplicitU16(0x0028, 0x0011, 14),
    ]);
    const implicitSqHdr = parseMultiFrameDicomHeader(implicitSqBuf);
    assert.equal(implicitSqHdr.rows, 10);
    assert.equal(implicitSqHdr.cols, 14);
  });

  it("5. Never throws RangeError on truncated buffers (0, 12, 132, 139, 142B explicit long VR)", () => {
    for (const size of [0, 12, 132, 139]) {
      const tiny = new ArrayBuffer(size);
      assert.equal(isMultiFrameDicom(tiny), false);
      const hdr = parseMultiFrameDicomHeader(tiny);
      assert.ok(hdr.pixelDataByteOffset >= 0);
      assert.ok(hdr.pixelDataByteLength >= 0);
      assert.ok(hdr.pixelDataByteOffset + hdr.pixelDataByteLength <= size);
    }

    // 142B buffer with DICM preamble + explicit long-VR (7FE0,0010) OW starting at offset 132 (needs 144B)
    const midLongVr = new ArrayBuffer(142);
    const u8 = new Uint8Array(midLongVr);
    u8.set(makePart10Preamble(), 0);
    const view = new DataView(midLongVr);
    view.setUint16(132, 0x7fe0, true);
    view.setUint16(134, 0x0010, true);
    u8[136] = 0x4f; // O
    u8[137] = 0x57; // W
    assert.equal(readMultiFrameTagFrame(view, 132, 142, 0x7fe0, 0x0010), null);
    assert.equal(isMultiFrameDicom(midLongVr), false);
    const parsedMid = parseMultiFrameDicomHeader(midLongVr);
    assert.equal(parsedMid.pixelDataByteOffset, 0);
    assert.equal(parsedMid.pixelDataByteLength, 142);

    // Exact 144B boundary (132 + 12) succeeds in readMultiFrameTagFrame
    const exactLongVr = new ArrayBuffer(144);
    const eu8 = new Uint8Array(exactLongVr);
    eu8.set(makePart10Preamble(), 0);
    const eview = new DataView(exactLongVr);
    eview.setUint16(132, 0x7fe0, true);
    eview.setUint16(134, 0x0010, true);
    eu8[136] = 0x4f; // O
    eu8[137] = 0x57; // W
    eview.setUint32(140, 0, true);
    const exactFrame = readMultiFrameTagFrame(eview, 132, 144, 0x7fe0, 0x0010);
    assert.ok(exactFrame !== null);
    assert.equal(exactFrame.tagValOff, 144);

    // 142B buffer with truncated explicit SQ at offset 132
    const midSq = new ArrayBuffer(142);
    const su8 = new Uint8Array(midSq);
    su8.set(makePart10Preamble(), 0);
    const sview = new DataView(midSq);
    sview.setUint16(132, 0x5200, true);
    sview.setUint16(134, 0x9229, true);
    su8[136] = 0x53; // S
    su8[137] = 0x51; // Q
    assert.equal(readMultiFrameTagFrame(sview, 132, 142, 0x5200, 0x9229), null);
    assert.equal(parseMultiFrameDicomHeader(midSq).numberOfFrames, 1);

    // 142B buffer with truncated explicit long-VR (0028,0008) OB at offset 132
    const midFrames = new ArrayBuffer(142);
    const fu8 = new Uint8Array(midFrames);
    fu8.set(makePart10Preamble(), 0);
    const fview = new DataView(midFrames);
    fview.setUint16(132, 0x0028, true);
    fview.setUint16(134, 0x0008, true);
    fu8[136] = 0x4f; // O
    fu8[137] = 0x42; // B
    assert.equal(isMultiFrameDicom(midFrames), false);
  });

  it("6. Performs zero ArrayBuffer.slice() copies and zero per-tag TextDecoder allocations during parsing", () => {
    const buf = concatBytes([
      makePart10Preamble(),
      writeExplicitString(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
      writeExplicitString(0x0008, 0x0008, "CS", "ORIGINAL\\PRIMARY\\AXIAL"),
      writeExplicitString(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2.1"),
      writeExplicitString(0x0008, 0x0020, "DA", "20261230"),
      writeExplicitString(0x0008, 0x103e, "LO", "Zero Copy Test"),
      writeExplicitString(0x0010, 0x0010, "PN", "Test^Zero"),
      writeExplicitString(0x0010, 0x0020, "LO", "ZC-01"),
      writeExplicitString(0x0018, 0x0050, "DS", "0.25"),
      writeExplicitString(0x0018, 0x0088, "DS", "0.3"),
      writeExplicitString(0x0020, 0x0032, "DS", "0\\0\\1.0"),
      writeExplicitString(0x0028, 0x0008, "IS", "2"),
      writeExplicitU16(0x0028, 0x0010, 2),
      writeExplicitU16(0x0028, 0x0011, 2),
      writeExplicitString(0x0028, 0x0030, "DS", "0.2\\0.2"),
      writeExplicitString(0x0028, 0x1050, "DS", "1200"),
      writeExplicitString(0x0028, 0x1051, "DS", "4000"),
      writeExplicitString(0x0028, 0x1052, "DS", "-1000"),
      writeExplicitString(0x0028, 0x1053, "DS", "1.0"),
      writeExplicitRaw(0x7fe0, 0x0010, "OW", new Uint8Array(16)),
    ]);

    let sliceCalls = 0;
    const origSlice = buf.slice;
    Object.defineProperty(buf, "slice", {
      configurable: true,
      value(...args: Parameters<ArrayBuffer["slice"]>) {
        sliceCalls++;
        return origSlice.apply(buf, args);
      },
    });

    const OrigTextDecoder = globalThis.TextDecoder;
    let decoderConstructions = 0;
    class CountingTextDecoder extends OrigTextDecoder {
      constructor(...args: ConstructorParameters<typeof TextDecoder>) {
        decoderConstructions++;
        super(...args);
      }
    }
    globalThis.TextDecoder = CountingTextDecoder;

    try {
      assert.equal(isMultiFrameDicom(buf), true);
      const hdr = parseMultiFrameDicomHeader(buf);
      assert.equal(hdr.numberOfFrames, 2);
      assert.equal(hdr.zSpacing, 0.3);
      assert.equal(sliceCalls, 0, "Parser must not call ArrayBuffer.slice()");
      assert.equal(decoderConstructions, 0, "Parser must reuse cached module-level TextDecoder instances");
    } finally {
      globalThis.TextDecoder = OrigTextDecoder;
      Reflect.deleteProperty(buf, "slice");
    }
  });
});

/**
 * dicomPart10Wrapper.ts — Оборачивание сырых байтов C-STORE Data Set в канонический
 * DICOM Part 10 файл (128-byte preamble + "DICM" + Group 0002 File Meta Information Header).
 */

import { TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN } from "../dicomProtocolConstants.js";

/**
 * Строит заголовок DICOM Part 10 (128-byte preamble + "DICM" + Group 0002 File Meta Header)
 * без копирования всего DataSet в памяти — используется потоковым C-STORE SCP.
 */
export function buildDicomPart10Header(
	sopClassUid: string,
	sopInstanceUid: string,
	transferSyntaxUid = TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
): Buffer {
	const metaElements: Buffer[] = [];

	const versionBuf = Buffer.alloc(12);
	versionBuf.writeUInt16LE(0x0002, 0);
	versionBuf.writeUInt16LE(0x0001, 2);
	versionBuf.write("OB", 4, 2, "ascii");
	versionBuf.writeUInt16LE(0x0000, 6);
	versionBuf.writeUInt32LE(2, 8);
	metaElements.push(Buffer.concat([versionBuf, Buffer.from([0x00, 0x01])]));

	const addExplicitStringElement = (
		element: number,
		vr: string,
		strValue: string,
		padChar = "\0",
	) => {
		let val = strValue;
		if (val.length % 2 !== 0) {
			val += padChar;
		}
		const valBuf = Buffer.from(val, "ascii");
		const header = Buffer.alloc(8);
		header.writeUInt16LE(0x0002, 0);
		header.writeUInt16LE(element, 2);
		header.write(vr, 4, 2, "ascii");
		header.writeUInt16LE(valBuf.length, 6);
		metaElements.push(Buffer.concat([header, valBuf]));
	};

	addExplicitStringElement(0x0002, "UI", sopClassUid);
	addExplicitStringElement(0x0003, "UI", sopInstanceUid);
	addExplicitStringElement(0x0010, "UI", transferSyntaxUid);
	addExplicitStringElement(0x0012, "UI", "1.2.826.0.1.3680043.9.7123.1");
	addExplicitStringElement(0x0013, "SH", "DENTE_PACS_1_0", " ");

	let metaLength = 0;
	for (const el of metaElements) {
		metaLength += el.length;
	}

	const groupLengthBuf = Buffer.alloc(12);
	groupLengthBuf.writeUInt16LE(0x0002, 0);
	groupLengthBuf.writeUInt16LE(0x0000, 2);
	groupLengthBuf.write("UL", 4, 2, "ascii");
	groupLengthBuf.writeUInt16LE(4, 6);
	groupLengthBuf.writeUInt32LE(metaLength, 8);

	const preamble = Buffer.alloc(132, 0);
	preamble.write("DICM", 128, 4, "ascii");

	return Buffer.concat([preamble, groupLengthBuf, ...metaElements]);
}

/**
 * Создание валидного Part 10 DICOM файла (128-byte preamble + DICM + Group 0002 File Meta Header)
 * из сырого потока C-STORE Data Set.
 */
export function wrapInDicomPart10(
	dataSetBytes: Buffer,
	sopClassUid: string,
	sopInstanceUid: string,
	transferSyntaxUid = TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
): Buffer {
	if (
		dataSetBytes.length >= 132 &&
		dataSetBytes[128] === 0x44 &&
		dataSetBytes[129] === 0x49 &&
		dataSetBytes[130] === 0x43 &&
		dataSetBytes[131] === 0x4d
	) {
		return dataSetBytes;
	}

	return Buffer.concat([
		buildDicomPart10Header(sopClassUid, sopInstanceUid, transferSyntaxUid),
		dataSetBytes,
	]);
}

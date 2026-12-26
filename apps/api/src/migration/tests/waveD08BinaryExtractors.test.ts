import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import sevenBin from "7zip-bin";
import yazl from "yazl";
import { discoverLocalSources } from "../discovery.js";
import {
	MAX_ACCESS_FILE_BYTES,
	inspectAccessDatabase,
	parseAccessDatabase,
	streamAccessTableBatches,
} from "../formats/accessReader.js";
import {
	extractArchiveEntryToFile,
	inspectArchive,
	inspectRarArchive,
	inspectSevenZipArchive,
} from "../formats/archiveContainers.js";
import {
	ArchiveSecurityError,
	validateArchiveEntryPath,
} from "../formats/archiveUnpacker.js";
import { parseDocxSource, parsePdfSource } from "../formats/officeExtractors.js";
import { identifyFormat } from "../formats/signatures.js";
import { parseSource } from "../parsers/index.js";
import { detectSourceShape, streamSourceRows } from "../streamStageModules/stagePipeline.js";

const execFileAsync = promisify(execFile);

function rc4(key: Uint8Array, data: Buffer): Buffer {
	const s = new Uint8Array(256);
	for (let i = 0; i < 256; i += 1) s[i] = i;
	let j = 0;
	for (let i = 0; i < 256; i += 1) {
		j = (j + (s[i] ?? 0) + (key[i % key.length] ?? 0)) & 0xff;
		const tmp = s[i] ?? 0;
		s[i] = s[j] ?? 0;
		s[j] = tmp;
	}
	const out = Buffer.alloc(data.length);
	let i = 0;
	j = 0;
	for (let k = 0; k < data.length; k += 1) {
		i = (i + 1) & 0xff;
		j = (j + (s[i] ?? 0)) & 0xff;
		const tmp = s[i] ?? 0;
		s[i] = s[j] ?? 0;
		s[j] = tmp;
		const keyByte = s[((s[i] ?? 0) + (s[j] ?? 0)) & 0xff] ?? 0;
		out[k] = (data[k] ?? 0) ^ keyByte;
	}
	return out;
}

interface Jet4ColSpec {
	name: string;
	type: number;
	index: number;
	fixed: boolean;
	fixedIndex?: number;
	varIndex?: number;
	size: number;
}

function buildJet4Record(columns: Jet4ColSpec[], values: Record<string, string | number | null>): Buffer {
	const fixedCols = columns.filter((c) => c.fixed);
	const varCols = columns.filter((c) => !c.fixed);
	const chunks: Buffer[] = [];
	const colCountBuf = Buffer.alloc(2);
	colCountBuf.writeUInt16LE(columns.length, 0);
	chunks.push(colCountBuf);

	for (const col of fixedCols) {
		const val = values[col.name];
		const buf = Buffer.alloc(col.size);
		if (col.type === 0x04 && typeof val === "number") buf.writeInt32LE(val, 0);
		if (col.type === 0x03 && typeof val === "number") buf.writeInt16LE(val, 0);
		chunks.push(buf);
	}

	let varOffset = chunks.reduce((sum, b) => sum + b.length, 0);
	const varOffsets: number[] = [varOffset];
	for (const col of varCols) {
		const val = values[col.name];
		const strBuf =
			val !== null && val !== undefined ? Buffer.from(String(val), "utf16le") : Buffer.alloc(0);
		chunks.push(strBuf);
		varOffset += strBuf.length;
		varOffsets.push(varOffset);
	}

	if (varCols.length > 0) {
		const varTail = Buffer.alloc((varCols.length + 1) * 2 + 2);
		for (let i = 0; i <= varCols.length; i += 1) {
			varTail.writeUInt16LE(varOffsets[i] ?? 0, (varCols.length - i) * 2);
		}
		varTail.writeUInt16LE(varCols.length, (varCols.length + 1) * 2);
		chunks.push(varTail);
	}

	const nullMask = Buffer.alloc(Math.ceil(columns.length / 8), 0);
	for (const col of columns) {
		const val = values[col.name];
		if (val !== null && val !== undefined) {
			const byteIdx = Math.floor(col.index / 8);
			nullMask[byteIdx] = (nullMask[byteIdx] ?? 0) | (1 << (col.index % 8));
		}
	}
	chunks.push(nullMask);
	return Buffer.concat(chunks);
}

function buildJet4DataPage(ownerTdefPage: number, records: Buffer[]): Buffer {
	const page = Buffer.alloc(4096);
	page[0] = 0x01;
	page[1] = 0x01;
	page.writeUInt32LE(ownerTdefPage, 4);
	page.writeUInt16LE(records.length, 12);
	let cursor = 4096;
	for (let i = 0; i < records.length; i += 1) {
		const rec = records[i];
		if (!rec) continue;
		cursor -= rec.length;
		rec.copy(page, cursor);
		page.writeUInt16LE(cursor, 14 + i * 2);
	}
	return page;
}

function buildJet4TdefPage(columns: Jet4ColSpec[], rowCount: number, usageMapPageRow: number): Buffer {
	const page = Buffer.alloc(4096);
	page[0] = 0x02;
	page[1] = 0x01;
	page.writeUInt32LE(0, 4);
	page.writeUInt32LE(rowCount, 16);
	page.writeUInt16LE(columns.filter((c) => !c.fixed).length, 43);
	page.writeUInt16LE(columns.length, 45);
	page.writeUInt32LE(0, 47);
	page.writeInt32LE(0, 51);
	page.writeUInt32LE(usageMapPageRow, 55);

	let pos = 63;
	for (const col of columns) {
		const entry = Buffer.alloc(25);
		entry[0] = col.type;
		entry[5] = col.index;
		entry[7] = col.varIndex ?? 0;
		entry[15] = (col.fixed ? 0x01 : 0x00) | 0x02;
		entry.writeUInt16LE(col.fixedIndex ?? 0, 21);
		entry.writeUInt16LE(col.size, 23);
		entry.copy(page, pos);
		pos += 25;
	}
	for (const col of columns) {
		const nameBuf = Buffer.from(col.name, "utf16le");
		page.writeUInt16LE(nameBuf.length, pos);
		pos += 2;
		nameBuf.copy(page, pos);
		pos += nameBuf.length;
	}
	return page;
}

function buildMinimalJet4Mdb(): Buffer {
	const page0 = Buffer.alloc(4096);
	page0[0] = 0x00;
	page0[1] = 0x01;
	Buffer.from("Standard Jet DB\0", "ascii").copy(page0, 4);
	page0[0x14] = 0x01;
	rc4(Uint8Array.from([0xc7, 0xda, 0x39, 0x6b]), Buffer.alloc(128)).copy(page0, 0x18);

	const mapRec0 = Buffer.from([0x00, 3, 0, 0, 0, 0x01]);
	const mapRec1 = Buffer.from([0x00, 5, 0, 0, 0, 0x01]);
	const page1 = buildJet4DataPage(2, [mapRec0, mapRec1]);

	const msysCols: Jet4ColSpec[] = [
		{ name: "Id", type: 0x04, index: 0, fixed: true, fixedIndex: 0, size: 4 },
		{ name: "Name", type: 0x0a, index: 1, fixed: false, varIndex: 0, size: 255 },
		{ name: "Type", type: 0x03, index: 2, fixed: true, fixedIndex: 4, size: 2 },
		{ name: "Flags", type: 0x04, index: 3, fixed: true, fixedIndex: 6, size: 4 },
	];
	const page2 = buildJet4TdefPage(msysCols, 1, (1 << 8) | 0);
	const page3 = buildJet4DataPage(2, [
		buildJet4Record(msysCols, { Id: 4, Name: "Patients", Type: 1, Flags: 0 }),
	]);

	const patientCols: Jet4ColSpec[] = [
		{ name: "id", type: 0x04, index: 0, fixed: true, fixedIndex: 0, size: 4 },
		{ name: "full_name", type: 0x0a, index: 1, fixed: false, varIndex: 0, size: 255 },
		{ name: "phone", type: 0x0a, index: 2, fixed: false, varIndex: 1, size: 64 },
	];
	const page4 = buildJet4TdefPage(patientCols, 2, (1 << 8) | 1);
	const page5 = buildJet4DataPage(4, [
		buildJet4Record(patientCols, { id: 101, full_name: "Иванов Иван", phone: "+79991112233" }),
		buildJet4Record(patientCols, { id: 102, full_name: "Петрова Анна", phone: "+79994445566" }),
	]);

	return Buffer.concat([page0, page1, page2, page3, page4, page5]);
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i += 1) {
		let c = i;
		for (let k = 0; k < 8; k += 1) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

function crc32(buf: Buffer): number {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i += 1) {
		const idx = (crc ^ (buf[i] ?? 0)) & 0xff;
		crc = (CRC_TABLE[idx] ?? 0) ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildMinimalRar4Archive(
	entries: Array<{ name: string; content: Buffer; encrypted?: boolean }>,
): Buffer {
	const marker = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
	const mainHdr = Buffer.alloc(13);
	mainHdr[2] = 0x73;
	mainHdr.writeUInt16LE(0x0000, 3);
	mainHdr.writeUInt16LE(13, 5);
	mainHdr.writeUInt16LE(crc32(mainHdr.subarray(2)) & 0xffff, 0);

	const parts: Buffer[] = [marker, mainHdr];
	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const hdrSize = 32 + nameBuf.length;
		const fileHdr = Buffer.alloc(hdrSize);
		fileHdr[2] = 0x74;
		const flags = 0x8000 | (entry.encrypted ? 0x04 : 0x00);
		fileHdr.writeUInt16LE(flags, 3);
		fileHdr.writeUInt16LE(hdrSize, 5);
		fileHdr.writeUInt32LE(entry.content.length, 7);
		fileHdr.writeUInt32LE(entry.content.length, 11);
		fileHdr[15] = 2;
		fileHdr.writeUInt32LE(crc32(entry.content), 16);
		fileHdr.writeUInt32LE(0x54000000, 20);
		fileHdr[24] = 29;
		fileHdr[25] = 0x30;
		fileHdr.writeUInt16LE(nameBuf.length, 26);
		fileHdr.writeUInt32LE(0x20, 28);
		nameBuf.copy(fileHdr, 32);
		fileHdr.writeUInt16LE(crc32(fileHdr.subarray(2)) & 0xffff, 0);
		parts.push(fileHdr, entry.content);
	}

	const endHdr = Buffer.alloc(7);
	endHdr[2] = 0x7b;
	endHdr.writeUInt16LE(0x4000, 3);
	endHdr.writeUInt16LE(7, 5);
	endHdr.writeUInt16LE(crc32(endHdr.subarray(2)) & 0xffff, 0);
	parts.push(endHdr);
	return Buffer.concat(parts);
}

async function buildDocxBuffer(documentXml: string): Promise<Buffer> {
	const zip = new yazl.ZipFile();
	const contentTypes =
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
		'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
		'<Default Extension="xml" ContentType="application/xml"/>' +
		'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
		"</Types>";
	const rels =
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
		"</Relationships>";

	zip.addBuffer(Buffer.from(contentTypes, "utf8"), "[Content_Types].xml");
	zip.addBuffer(Buffer.from(rels, "utf8"), "_rels/.rels");
	zip.addBuffer(Buffer.from(documentXml, "utf8"), "word/document.xml");

	const chunks: Buffer[] = [];
	const done = new Promise<Buffer>((resolve, reject) => {
		zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
		zip.outputStream.on("error", reject);
		zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
	});
	zip.end();
	return await done;
}

function buildMinimalPdfBuffer(contentStream: string): Buffer {
	const objects = [
		"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
		"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
		"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
		`4 0 obj << /Length ${Buffer.byteLength(contentStream, "latin1")} >> stream\n${contentStream}\nendstream endobj\n`,
		"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
	];
	let body = "%PDF-1.4\n";
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(Buffer.byteLength(body, "latin1"));
		body += obj;
	}
	const xrefStart = Buffer.byteLength(body, "latin1");
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i <= objects.length; i += 1) {
		const off = String(offsets[i] ?? 0).padStart(10, "0");
		body += `${off} 00000 n \n`;
	}
	body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

test("D-08 Access (.mdb): inspects Jet 4 schema, streams batches <= 250, enforces 150MB ceiling", async () => {
	const mdbBuf = buildMinimalJet4Mdb();
	const sig = identifyFormat(mdbBuf.subarray(0, 512), "legacy.mdb");
	assert.equal(sig.id, "access_jet4");
	assert.equal(sig.readable, true);

	const inspected = await inspectAccessDatabase(mdbBuf);
	assert.equal(inspected.tables.length, 1);
	assert.equal(inspected.tables[0]?.name, "Patients");
	assert.deepEqual(inspected.tables[0]?.columns, ["id", "full_name", "phone"]);
	assert.equal(inspected.tables[0]?.rowCount, 2);

	const parsed = await parseSource({ sourceName: "clinic.mdb", content: mdbBuf });
	assert.equal(parsed.sourceKind, "api");
	assert.equal(parsed.totalRows, 2);
	assert.deepEqual(parsed.tables[0]?.rows[0], ["101", "Иванов Иван", "+79991112233"]);
	assert.deepEqual(parsed.tables[0]?.rows[1], ["102", "Петрова Анна", "+79994445566"]);

	const tmpDir = await mkdtemp(path.join(tmpdir(), "dente-d08-mdb-"));
	try {
		const mdbPath = path.join(tmpDir, "clinic.mdb");
		await writeFile(mdbPath, mdbBuf);

		const shape = await detectSourceShape({
			filePath: mdbPath,
			fileName: "clinic.mdb",
			byteSize: mdbBuf.byteLength,
		});
		assert.equal(shape.containerFormat, "access");
		assert.equal(shape.tableName, "Patients");
		assert.equal(shape.sampleRows.length, 2);

		const streamedRows: string[][] = [];
		for await (const batch of streamSourceRows({
			filePath: mdbPath,
			fileName: "clinic.mdb",
			shape,
			batchRows: 1,
		})) {
			streamedRows.push(...batch.rows);
		}
		assert.equal(streamedRows.length, 2);

		const oversizedBatches: string[][] = [];
		for await (const b of streamAccessTableBatches(mdbPath, "Patients", 1)) {
			oversizedBatches.push(...b.rows);
		}
		assert.equal(oversizedBatches.length, 2);

		// Oversized sparse file > MAX_ACCESS_FILE_BYTES must fail cleanly without reading into RAM
		const hugePath = path.join(tmpDir, "huge.mdb");
		await writeFile(hugePath, mdbBuf.subarray(0, 64));
		await truncate(hugePath, MAX_ACCESS_FILE_BYTES + 1024);
		await assert.rejects(() => inspectAccessDatabase(hugePath), /превышает предел/);

		// Discovery integration lists MS Access tables cleanly
		const discovered = await discoverLocalSources({ roots: [tmpDir] });
		const foundMdb = discovered.sources.find((s) => s.fileName === "clinic.mdb");
		assert.ok(foundMdb);
		assert.ok(foundMdb.details.some((d) => d.includes("Patients: 2")));
	} finally {
		await rm(tmpDir, { recursive: true, force: true });
	}
});

test("D-08 7-Zip (.7z): inspects entries via 7za, streams inner CSV, blocks ZipSlip/nesting/size bombs", async () => {
	const tmpDir = await mkdtemp(path.join(tmpdir(), "dente-d08-7z-"));
	try {
		const csvPath = path.join(tmpDir, "patients.csv");
		const archivePath = path.join(tmpDir, "backup.7z");
		await writeFile(csvPath, "id;full_name;phone\n1;Смирнов Олег;+79990001122\n", "utf8");
		await execFileAsync(sevenBin.path7za, ["a", "-y", archivePath, csvPath], {
			windowsHide: true,
		});

		const inspection = await inspectSevenZipArchive(archivePath);
		assert.equal(inspection.entries.length, 1);
		assert.equal(inspection.entries[0]?.baseName, "patients.csv");
		assert.equal(inspection.entries[0]?.format.id, "delimited");

		const shape = await detectSourceShape({
			filePath: archivePath,
			fileName: "backup.7z",
			byteSize: 1024,
		});
		assert.equal(shape.containerFormat, "seven_zip");
		assert.deepEqual(shape.columns, ["id", "full_name", "phone"]);

		const collectedRows: string[][] = [];
		for await (const batch of streamSourceRows({
			filePath: archivePath,
			fileName: "backup.7z",
			shape,
		})) {
			collectedRows.push(...batch.rows);
		}
		assert.deepEqual(collectedRows, [["1", "Смирнов Олег", "+79990001122"]]);

		// Buffer path through parseSource
		const archiveBuf = await import("node:fs/promises").then((m) => m.readFile(archivePath));
		assert.equal(identifyFormat(archiveBuf.subarray(0, 64), "x.7z").id, "seven_zip");
		const parsed = await parseSource({ sourceName: "backup.7z", content: archiveBuf });
		assert.equal(parsed.totalRows, 1);
		assert.deepEqual(parsed.tables[0]?.rows[0], ["1", "Смирнов Олег", "+79990001122"]);

		// Security boundaries: size ceiling & max nesting depth
		await assert.rejects(
			() => inspectSevenZipArchive(archivePath, { maxEntryBytes: 5 }),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_bomb_size_limit_exceeded",
		);
		await assert.rejects(
			() => inspectSevenZipArchive(archivePath, { currentDepth: 3 }),
			(err: unknown) => err instanceof ArchiveSecurityError,
		);
		const extractDir = path.join(tmpDir, "out");
		await assert.rejects(
			() => extractArchiveEntryToFile(archivePath, "seven_zip", "../escape.csv", extractDir),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
		);

		// Security boundary: 7-Zip @listfile / -flag entry names must be rejected (blocks CLI arg injection)
		const listfileCsv = path.join(tmpDir, "@listfile.csv");
		const flagCsv = path.join(tmpDir, "-so.csv");
		const listfileArc = path.join(tmpDir, "listfile.7z");
		const flagArc = path.join(tmpDir, "flag.7z");
		await writeFile(listfileCsv, "id;name\n1;Test\n", "utf8");
		await writeFile(flagCsv, "id;name\n1;Test\n", "utf8");
		await execFileAsync(sevenBin.path7za, ["a", "-y", listfileArc, "--", listfileCsv], {
			windowsHide: true,
		});
		await execFileAsync(sevenBin.path7za, ["a", "-y", flagArc, "--", flagCsv], {
			windowsHide: true,
		});
		await assert.rejects(
			() => inspectSevenZipArchive(listfileArc),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
		);
		await assert.rejects(
			() => inspectSevenZipArchive(flagArc),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
		);
	} finally {
		await rm(tmpDir, { recursive: true, force: true });
	}
});

test("D-08 RAR (.rar): extracts real RAR4 archive via WASM and rejects ZipSlip & encrypted entries", async () => {
	const csvBytes = Buffer.from("id;full_name;phone\n10;Козлов Алексей;+79997778899\n", "utf8");
	const rarBuf = buildMinimalRar4Archive([{ name: "export/patients.csv", content: csvBytes }]);
	const sig = identifyFormat(rarBuf.subarray(0, 64), "export.rar");
	assert.equal(sig.id, "rar");
	assert.equal(sig.readable, true);

	const inspected = await inspectRarArchive(rarBuf);
	assert.equal(inspected.entries.length, 1);
	assert.equal(inspected.entries[0]?.entryName, "export/patients.csv");
	assert.equal(inspected.entries[0]?.format.id, "delimited");

	const parsed = await parseSource({ sourceName: "export.rar", content: rarBuf });
	assert.equal(parsed.totalRows, 1);
	assert.deepEqual(parsed.tables[0]?.rows[0], ["10", "Козлов Алексей", "+79997778899"]);

	const tmpDir = await mkdtemp(path.join(tmpdir(), "dente-d08-rar-"));
	try {
		const rarPath = path.join(tmpDir, "export.rar");
		await writeFile(rarPath, rarBuf);
		const shape = await detectSourceShape({
			filePath: rarPath,
			fileName: "export.rar",
			byteSize: rarBuf.byteLength,
		});
		assert.equal(shape.containerFormat, "rar");

		const rows: string[][] = [];
		for await (const batch of streamSourceRows({
			filePath: rarPath,
			fileName: "export.rar",
			shape,
		})) {
			rows.push(...batch.rows);
		}
		assert.deepEqual(rows, [["10", "Козлов Алексей", "+79997778899"]]);

		// Encrypted RAR entry must be rejected explicitly
		const encryptedRar = buildMinimalRar4Archive([
			{ name: "secret.csv", content: csvBytes, encrypted: true },
		]);
		await assert.rejects(
			() => inspectArchive(encryptedRar, "rar"),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_encrypted_entry",
		);

		// ZipSlip traversal entry inside RAR header must be rejected before extraction
		const zipSlipRar = buildMinimalRar4Archive([
			{ name: "../../etc/passwd", content: csvBytes },
		]);
		await assert.rejects(
			() => inspectRarArchive(zipSlipRar),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
		);
		assert.throws(() => validateArchiveEntryPath("..\\..\\evil.csv"), ArchiveSecurityError);
	} finally {
		await rm(tmpDir, { recursive: true, force: true });
	}
});

test("D-08 Word (.docx): extracts structured tables via mammoth and falls back to lines on text-only doc", async () => {
	const tableDocXml =
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
		"<w:tbl>" +
		"<w:tr><w:tc><w:p><w:r><w:t>ФИО</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Телефон</w:t></w:r></w:p></w:tc></w:tr>" +
		"<w:tr><w:tc><w:p><w:r><w:t>Волкова Мария</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>+79995554433</w:t></w:r></w:p></w:tc></w:tr>" +
		"</w:tbl></w:body></w:document>";
	const docxTableBuf = await buildDocxBuffer(tableDocXml);
	assert.equal(identifyFormat(docxTableBuf.subarray(0, 512), "patients.docx").id, "docx");

	const extracted = await parseDocxSource(docxTableBuf, "patients.docx");
	assert.equal(extracted.isTabular, true);
	assert.deepEqual(extracted.tables[0]?.columns, ["ФИО", "Телефон"]);
	assert.deepEqual(extracted.tables[0]?.rows, [["Волкова Мария", "+79995554433"]]);

	const parsed = await parseSource({ sourceName: "patients.docx", content: docxTableBuf });
	assert.equal(parsed.sourceKind, "spreadsheet");
	assert.equal(parsed.totalRows, 1);

	const tmpDir = await mkdtemp(path.join(tmpdir(), "dente-d08-docx-"));
	try {
		const docxPath = path.join(tmpDir, "patients.docx");
		await writeFile(docxPath, docxTableBuf);
		const shape = await detectSourceShape({
			filePath: docxPath,
			fileName: "patients.docx",
			byteSize: docxTableBuf.byteLength,
		});
		assert.equal(shape.containerFormat, "docx");
		const rows: string[][] = [];
		for await (const batch of streamSourceRows({
			filePath: docxPath,
			fileName: "patients.docx",
			shape,
		})) {
			rows.push(...batch.rows);
		}
		assert.deepEqual(rows, [["Волкова Мария", "+79995554433"]]);
	} finally {
		await rm(tmpDir, { recursive: true, force: true });
	}

	// Non-tabular .docx fallback
	const textDocXml =
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
		"<w:p><w:r><w:t>Ivanov +79991110000</w:t></w:r></w:p>" +
		"</w:body></w:document>";
	const textDocxBuf = await buildDocxBuffer(textDocXml);
	const textRes = await parseDocxSource(textDocxBuf, "notes.docx");
	assert.equal(textRes.isTabular, false);
	assert.deepEqual(textRes.tables[0]?.columns, ["Строка"]);
	assert.deepEqual(textRes.tables[0]?.rows, [["Ivanov +79991110000"]]);
});

test("D-08 PDF (.pdf): reconstructs multi-column tables from text coordinates and warns on image-only PDF", async () => {
	const tabularContent = [
		"BT /F1 12 Tf 72 720 Td (Patient) Tj ET",
		"BT /F1 12 Tf 260 720 Td (Phone) Tj ET",
		"BT /F1 12 Tf 72 700 Td (Ivanov) Tj ET",
		"BT /F1 12 Tf 260 700 Td (+79991112233) Tj ET",
		"BT /F1 12 Tf 72 680 Td (Petrova) Tj ET",
		"BT /F1 12 Tf 260 680 Td (+79994445566) Tj ET",
	].join("\n");
	const pdfBuf = buildMinimalPdfBuffer(tabularContent);
	const sig = identifyFormat(pdfBuf.subarray(0, 64), "patients.pdf");
	assert.equal(sig.id, "pdf");
	assert.equal(sig.readable, true);

	const parsedPdf = await parsePdfSource(pdfBuf, "patients.pdf");
	assert.equal(parsedPdf.isTabular, true);
	assert.deepEqual(parsedPdf.tables[0]?.columns, ["Patient", "Phone"]);
	assert.deepEqual(parsedPdf.tables[0]?.rows, [
		["Ivanov", "+79991112233"],
		["Petrova", "+79994445566"],
	]);

	const parsed = await parseSource({ sourceName: "patients.pdf", content: pdfBuf });
	assert.equal(parsed.totalRows, 2);

	// Image/scan PDF without text layer must return explicit honest warning
	const scanPdf = buildMinimalPdfBuffer("q 100 0 0 100 0 0 cm Q");
	const scanParsed = await parsePdfSource(scanPdf, "scan.pdf");
	assert.equal(scanParsed.isTabular, false);
	assert.equal(scanParsed.tables[0]?.rows.length, 0);
	assert.ok(scanParsed.warnings.some((w) => w.includes("не содержит извлекаемого текстового слоя")));
});

test("D-08 ZIP Unix symlink entry is rejected with zip_slip_traversal", async () => {
	const zip = new yazl.ZipFile();
	// Unix S_IFLNK | 0o777 -> 0o120777 in upper 16 bits of externalFileAttributes
	zip.addBuffer(Buffer.from("/etc/passwd", "utf8"), "link_to_passwd.csv", {
		mode: 0o120777,
	});
	const chunks: Buffer[] = [];
	const done = new Promise<Buffer>((resolve, reject) => {
		zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
		zip.outputStream.on("error", reject);
		zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
	});
	zip.end();
	const symlinkZip = await done;

	await assert.rejects(
		() => inspectArchive(symlinkZip, "zip_archive"),
		(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
	);
	const quarantined = await inspectArchive(symlinkZip, "zip_archive", {
		quarantineUnsafeEntries: true,
	});
	assert.equal(quarantined.entries.length, 0);
	assert.equal(quarantined.rejectedEntries.length, 1);
	assert.equal(quarantined.rejectedEntries[0]?.code, "zip_slip_traversal");
});

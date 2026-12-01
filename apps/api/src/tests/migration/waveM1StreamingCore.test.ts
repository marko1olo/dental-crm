import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import yazl from "yazl";
import {
	ArchiveSecurityError,
	extractZipEntryToFile,
	inspectZipArchive,
	streamZipArchiveEntries,
	validateArchiveEntryPath,
} from "../../migration/formats/archiveUnpacker.js";
import { identifyFormat } from "../../migration/formats/signatures.js";
import {
	inspectSqlDump,
	streamSqlDumpBatches,
} from "../../migration/formats/sqlDumpLexer.js";
import { streamSqliteTable } from "../../migration/formats/sqlite.js";
import { profileTable } from "../../migration/columnProfile.js";
import { resolveDeterministicMapping } from "../../migration/mapping.js";
import { parseSource } from "../../migration/parsers/index.js";
import {
	extractPersistedSourceMoneyKopecks,
	parseSignedMoneyKopecksBigInt,
	StreamingSourceMoneyAccumulator,
} from "../../migration/sourceMoney.js";
import {
	detectSourceShape,
	streamSourceRows,
} from "../../migration/streamStageModules/stagePipeline.js";
import { encodeSingleByte } from "../../migration/tests/fixtures.js";
import { VENDOR_PROFILES } from "../../migration/vendorProfiles/profiles/allProfiles.js";

async function collectYazlZip(
	entries: ReadonlyArray<{
		readonly name: string;
		readonly content: Buffer | string;
		readonly compress?: boolean;
	}>,
): Promise<Buffer> {
	return new Promise<Buffer>((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const chunks: Buffer[] = [];
		zip.outputStream.on("data", (chunk: Buffer) => {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		});
		zip.outputStream.on("error", reject);
		zip.outputStream.on("end", () => {
			resolve(Buffer.concat(chunks));
		});
		for (const entry of entries) {
			const buf = Buffer.isBuffer(entry.content)
				? entry.content
				: Buffer.from(entry.content, "utf8");
			zip.addBuffer(buf, entry.name, { compress: entry.compress ?? true });
		}
		zip.end();
	});
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
	const dir = await mkdtemp(path.join(tmpdir(), "dente-m1-stream-"));
	try {
		return await fn(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

describe("Wave M1-A — D-06: реальные СУБД-сигнатуры и профили конкурентов", () => {
	test("Firebird .fdb распознаётся для Инфодент и Dental4Windows с WIN1251, без IDENT", () => {
		const page = Buffer.alloc(64, 0);
		page[0] = 0x01;
		page[1] = 0x00;
		page.writeUInt16LE(13, 18); // ODS 13 (Firebird 3.x)

		const sig = identifyFormat(page, "INFODENT.FDB");
		assert.equal(sig.id, "firebird");
		assert.equal(sig.readable, false);
		assert.equal(sig.version, "ODS 13");
		assert.ok(sig.guidance?.includes("Инфодент"));
		assert.ok(sig.guidance?.includes("Dental4Windows"));
		assert.ok(sig.guidance?.includes("WIN1251"));
		assert.ok(sig.guidance?.includes("CLIENTS"));
		assert.equal(sig.guidance?.includes("IDENT"), false);
	});

	test("MS SQL Server .bak распознаётся для IDENT и МЕДИАЛОГ, без DentalPRO", () => {
		const bakHead = Buffer.concat([
			Buffer.from("TAPE"),
			Buffer.alloc(60, 0),
		]);
		const sig = identifyFormat(bakHead, "clinic_backup.bak");
		assert.equal(sig.id, "mssql_backup");
		assert.equal(sig.readable, false);
		assert.ok(sig.guidance?.includes("IDENT"));
		assert.ok(sig.guidance?.includes("МЕДИАЛОГ"));
		assert.ok(sig.guidance?.includes("Persons"));
		assert.ok(sig.guidance?.includes("Bills"));
		assert.equal(sig.guidance?.includes("DentalPRO"), false);
	});

	test("ZIP-архив и SQL-дамп помечаются readable: true для потокового извлечения", async () => {
		const zipBuf = await collectYazlZip([
			{ name: "patients.csv", content: "ФИО;Телефон\nИванов;+79001112233\n" },
		]);
		const zipSig = identifyFormat(zipBuf.subarray(0, 4096), "export.zip");
		assert.equal(zipSig.id, "zip_archive");
		assert.equal(zipSig.readable, true);

		const pgDump = Buffer.from(
			"-- PostgreSQL database dump\nCOPY public.patients (id, full_name) FROM stdin;\n1\tИванов\n\\.\n",
			"utf8",
		);
		const dumpSig = identifyFormat(pgDump, "dentalpro_pg.sql");
		assert.equal(dumpSig.id, "sql_dump");
		assert.equal(dumpSig.readable, true);
		assert.equal(dumpSig.version, "PostgreSQL");
	});

	test("профили ident, infodent, dentalpro, stomx отражают истинные СУБД и сущности", () => {
		const byCode = new Map(VENDOR_PROFILES.map((p) => [p.code, p]));
		const ident = byCode.get("ident");
		const infodent = byCode.get("infodent");
		const dentalpro = byCode.get("dentalpro");
		const stomx = byCode.get("stomx");

		assert.ok(ident && infodent && dentalpro && stomx);
		assert.ok(ident.note.includes("Microsoft SQL Server"));
		assert.equal(ident.note.includes("Firebird"), false);
		assert.ok(infodent.note.includes("Firebird"));
		assert.ok(infodent.note.includes("WIN1251"));
		assert.equal(infodent.note.includes("FoxPro DBF"), false);
		assert.ok(dentalpro.note.includes("MySQL"));
		assert.ok(stomx.note.includes("Electron"));

		const identCols = ["BillID", "ID_Persons", "PaidDate", "PaySum", "PayType"];
		const identSample = [["101", "55", "2026-03-01", "1500.50", "Карта"]];
		const identBillsMapping = resolveDeterministicMapping({
			columns: identCols,
			rows: identSample,
			profiles: profileTable(identCols, identSample),
			tableName: "Bills",
			requestedEntityKind: "payment",
			requestedVendorProfile: "ident",
		});
		const amountMap = identBillsMapping.columns.find(
			(col) => col.sourceColumn === "PaySum",
		);
		assert.equal(amountMap?.targetField, "payment.amountRub");

		const infodentCols = ["PCODE", "FULLNAME", "PHONE1", "BDATE", "ALLERGY"];
		const infodentSample = [
			["42", "Иванов Иван Иванович", "+79001112233", "1985-05-12", "нет"],
		];
		const infodentClientsMapping = resolveDeterministicMapping({
			columns: infodentCols,
			rows: infodentSample,
			profiles: profileTable(infodentCols, infodentSample),
			tableName: "CLIENTS",
			requestedEntityKind: "patient",
			requestedVendorProfile: "infodent",
		});
		const nameMap = infodentClientsMapping.columns.find(
			(col) => col.sourceColumn === "FULLNAME",
		);
		assert.equal(nameMap?.targetField, "patient.fullName");
	});
});

describe("Wave M1-A — D-08: безопасная потоковая распаковка ZIP и лексер SQL-дампов", () => {
	test("validateArchiveEntryPath и потоковый ZIP блокируют Zip-Slip traversal и управляющие символы", async () => {
		for (const evilPath of [
			"../../etc/passwd",
			"dir/../../../secret.csv",
			"/abs/path.csv",
			"C:\\Windows\\win.ini",
			"patients\u0000.csv",
		]) {
			assert.throws(
				() => validateArchiveEntryPath(evilPath),
				(err: unknown) =>
					err instanceof ArchiveSecurityError &&
					err.code === "zip_slip_traversal",
			);
		}

		// Настоящий бинарный ZIP с подменённым traversal-путём ../x/evil.csv
		const exactZip = await collectYazlZip([
			{ name: "safe/evil.csv", content: "ФИО\nТест\n", compress: false },
		]);
		const exactPatched = Buffer.from(exactZip);
		const fromBytes = Buffer.from("safe/", "utf8");
		const toBytes = Buffer.from("../x/", "utf8");
		let offset = 0;
		while (offset < exactPatched.length) {
			const idx = exactPatched.indexOf(fromBytes, offset);
			if (idx === -1) break;
			toBytes.copy(exactPatched, idx);
			offset = idx + fromBytes.length;
		}

		await assert.rejects(
			() =>
				streamZipArchiveEntries(exactPatched, async (entry) => {
					await entry.readHead();
				}),
			(err: unknown) =>
				err instanceof ArchiveSecurityError &&
				err.code === "zip_slip_traversal",
		);
	});

	test("потоковый распаковщик прерывает Zip-Bomb по лимиту размера и степени сжатия", async () => {
		const hugeZeros = Buffer.alloc(512 * 1024, 0);
		const bombZip = await collectYazlZip([
			{ name: "bomb.csv", content: hugeZeros, compress: true },
		]);
		assert.ok(bombZip.byteLength < 8 * 1024, "ZIP должен сильно сжать нули");

		await assert.rejects(
			() =>
				streamZipArchiveEntries(
					bombZip,
					async (entry) => {
						const stream = await entry.openStream();
						for await (const chunk of stream) {
							void chunk;
						}
					},
					{
						maxEntryBytes: 64 * 1024,
						maxCompressionRatio: 20,
					},
				),
			(err: unknown) =>
				err instanceof ArchiveSecurityError &&
				(err.code === "zip_bomb_size_limit_exceeded" ||
					err.code === "zip_bomb_ratio_exceeded"),
		);
	});

	test("ZIP-архив с CSV и JSON потоково инспектируется и читается через detectSourceShape + streamSourceRows", async () => {
		await withTempDir(async (dir) => {
			const csvRows = ["ФИО;Телефон;Дата рождения"];
			for (let i = 1; i <= 320; i += 1) {
				csvRows.push(`Пациент ${i};+7900${String(i).padStart(7, "0")};01.02.1990`);
			}
			const jsonContent = JSON.stringify([
				{ id: 1, full_name: "Иванов Иван", paid: "1500.50" },
				{ id: 2, full_name: "Петрова Мария", paid: "2400.00" },
			]);

			const zipBuf = await collectYazlZip([
				{ name: "export/patients.csv", content: csvRows.join("\n") },
				{ name: "export/payments.json", content: jsonContent },
			]);
			const zipPath = path.join(dir, "clinic_export.zip");
			await writeFile(zipPath, zipBuf);

			const inspection = await inspectZipArchive(zipPath);
			assert.equal(inspection.entries.length, 2);
			assert.equal(inspection.rejectedEntries.length, 0);

			const extractedPath = await extractZipEntryToFile(
				zipPath,
				"export/payments.json",
				path.join(dir, "out"),
			);
			assert.ok(extractedPath);

			const shape = await detectSourceShape({
				filePath: zipPath,
				fileName: "clinic_export.zip",
				byteSize: zipBuf.byteLength,
				preferredTable: "export/patients.csv",
			});
			assert.equal(shape.containerFormat, "zip_archive");
			assert.equal(shape.streamable, true);
			assert.equal(shape.availableTables?.length, 2);

			const streamedRows: string[][] = [];
			for await (const batch of streamSourceRows({
				filePath: zipPath,
				fileName: "clinic_export.zip",
				shape,
				batchRows: 100,
			})) {
				assert.ok(batch.rows.length <= 100);
				streamedRows.push(...batch.rows);
			}
			assert.equal(streamedRows.length, 320);
			assert.equal(streamedRows[319]?.[0], "Пациент 320");
		});
	});

	test("sqlDumpLexer потоково разбирает INSERT, PG COPY, многострочные значения, WIN1251 и батчи <= 250 без исполнения DDL", async () => {
		await withTempDir(async (dir) => {
			const lines: string[] = [
				"-- MySQL / PostgreSQL mixed dump test",
				"DROP TABLE IF EXISTS users;",
				"CREATE TABLE `patients` (`id` INT, `fio` VARCHAR(200), `note` TEXT);",
			];
			const valuesChunk: string[] = [];
			for (let i = 1; i <= 310; i += 1) {
				if (i === 1) {
					valuesChunk.push(
						"(1, 'Иванов И.И.', 'Боль в зубе 36,\nжалоба на (холодное) ''острая''')",
					);
				} else {
					valuesChunk.push(`(${i}, 'Пациент ${i}', 'Норма')`);
				}
			}
			lines.push(`INSERT INTO \`patients\` VALUES ${valuesChunk.join(",")};`);
			lines.push(
				"CREATE TABLE public.payments (id integer, amount_rub text, patient_id integer);",
			);
			lines.push("COPY public.payments (id, amount_rub, patient_id) FROM stdin;");
			lines.push("10\t1500,50\t1");
			lines.push("11\t-500.25\t2");
			lines.push("\\.");

			const dumpPath = path.join(dir, "clinic_dump.sql");
			const content = lines.join("\n");
			await writeFile(dumpPath, content, "utf8");

			const inspection = await inspectSqlDump(dumpPath);
			assert.equal(inspection.tables.length, 2);
			const patientsMeta = inspection.tables.find(
				(t) => t.tableName === "patients",
			);
			const paymentsMeta = inspection.tables.find(
				(t) => t.tableName === "payments",
			);
			assert.deepEqual(patientsMeta?.columns, ["id", "fio", "note"]);
			assert.deepEqual(paymentsMeta?.columns, ["id", "amount_rub", "patient_id"]);

			const patientBatches: number[] = [];
			let firstNote = "";
			const paymentRows: string[][] = [];
			for await (const batch of streamSqlDumpBatches(dumpPath, {
				batchRows: 999,
			})) {
				assert.ok(
					batch.rows.length <= 250,
					`Размер SQL-батча ${batch.rows.length} превышает лимит 250`,
				);
				if (batch.tableName === "patients") {
					patientBatches.push(batch.rows.length);
					if (batch.firstRowNumber === 1) {
						firstNote = batch.rows[0]?.[2] ?? "";
					}
				} else if (batch.tableName === "payments") {
					paymentRows.push(...batch.rows);
				}
			}

			assert.deepEqual(patientBatches, [250, 60]);
			assert.equal(firstNote, "Боль в зубе 36,\nжалоба на (холодное) 'острая'");
			assert.deepEqual(paymentRows, [
				["10", "1500,50", "1"],
				["11", "-500.25", "2"],
			]);

			// Проверка WIN1251 SQL-дампа
			const winPath = path.join(dir, "win1251_dump.sql");
			const winSql =
				"CREATE TABLE CLIENTS (PCODE INT, FULLNAME VARCHAR(120));\nINSERT INTO CLIENTS VALUES (7, 'Сидоров Пётр Николаевич');\n";
			await writeFile(winPath, encodeSingleByte(winSql, "windows-1251"));
			const winShape = await detectSourceShape({
				filePath: winPath,
				fileName: "win1251_dump.sql",
				byteSize: Buffer.byteLength(winSql),
			});
			assert.equal(winShape.containerFormat, "sql_dump");
			assert.equal(winShape.detectedEncoding, "windows-1251");
			assert.equal(winShape.sampleRows[0]?.[1], "Сидоров Пётр Николаевич");

			// Проверка parseSource на SQL-дампе (замена устаревшего rejection-кейса)
			const parsedDirect = await parseSource({
				sourceName: "copy.sql",
				rawText: winSql,
			});
			assert.equal(parsedDirect.sourceKind, "sql_dump");
			assert.equal(parsedDirect.tables[0]?.name, "CLIENTS");
			assert.deepEqual(parsedDirect.tables[0]?.rows, [
				["7", "Сидоров Пётр Николаевич"],
			]);
		});
	});
});

describe("Wave M1-A — D-09: SQLite keyset-курсор WHERE rowid > ? и WITHOUT ROWID", () => {
	test("streamSqliteTable читает >250 строк батчами <=250 через keyset с дырами rowid и WITHOUT ROWID fallback", async () => {
		await withTempDir(async (dir) => {
			const dbPath = path.join(dir, "clinic.sqlite");
			const db = new DatabaseSync(dbPath);
			try {
				db.exec(`
					CREATE TABLE patients (id INTEGER PRIMARY KEY, full_name TEXT, phone TEXT);
					CREATE TABLE services_wr (code TEXT PRIMARY KEY, title TEXT) WITHOUT ROWID;
				`);
				const insPat = db.prepare(
					"INSERT INTO patients (id, full_name, phone) VALUES (?, ?, ?)",
				);
				for (let i = 1; i <= 620; i += 1) {
					insPat.run(i, `Пациент ${i}`, `+7911${String(i).padStart(7, "0")}`);
				}
				// Создаём дыру в rowid 250..260 — классический провал OFFSET/rowid смещения
				db.exec("DELETE FROM patients WHERE id BETWEEN 250 AND 260");

				const insSrv = db.prepare(
					"INSERT INTO services_wr (code, title) VALUES (?, ?)",
				);
				for (let i = 1; i <= 120; i += 1) {
					insSrv.run(`SRV-${i}`, `Услуга ${i}`);
				}
			} finally {
				db.close();
			}

			const seenIds: string[] = [];
			const batchSizes: number[] = [];
			for await (const batch of streamSqliteTable(dbPath, "patients", 999)) {
				batchSizes.push(batch.rows.length);
				assert.ok(batch.rows.length <= 250);
				for (const row of batch.rows) {
					seenIds.push(row[0] ?? "");
				}
			}

			assert.deepEqual(batchSizes, [250, 250, 109]);
			assert.equal(seenIds.length, 609);
			assert.equal(new Set(seenIds).size, 609);
			assert.equal(seenIds[0], "1");
			assert.equal(seenIds[249], "261");
			assert.equal(seenIds[608], "620");

			const wrRows: string[][] = [];
			for await (const batch of streamSqliteTable(dbPath, "services_wr", 50)) {
				assert.ok(batch.rows.length <= 50);
				wrRows.push(...batch.rows);
			}
			assert.equal(wrRows.length, 120);
		});
	});
});

describe("Wave M1-A — D-15: потоковые XLSX multi-sheet, ODS, JSON/NDJSON/wrapped, XML", () => {
	test("многолистовой XLSX выбирает preferredTable и отдаёт потоковые батчи", async () => {
		await withTempDir(async (dir) => {
			const xlsxBuf = await collectYazlZip([
				{
					name: "[Content_Types].xml",
					content:
						'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
				},
				{
					name: "xl/workbook.xml",
					content:
						'<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Пациенты" sheetId="1" r:id="rId1"/><sheet name="Оплаты" sheetId="2" r:id="rId2"/></sheets></workbook>',
				},
				{
					name: "xl/_rels/workbook.xml.rels",
					content:
						'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
				},
				{
					name: "xl/styles.xml",
					content:
						'<?xml version="1.0"?><styleSheet><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>',
				},
				{
					name: "xl/worksheets/sheet1.xml",
					content:
						'<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ФИО</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Иванов</t></is></c></row></sheetData></worksheet>',
				},
				{
					name: "xl/worksheets/sheet2.xml",
					content:
						'<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Пациент</t></is></c><c r="B1" t="inlineStr"><is><t>Сумма</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Петрова</t></is></c><c r="B2" t="inlineStr"><is><t>1500.50</t></is></c></row></sheetData></worksheet>',
				},
			]);

			const filePath = path.join(dir, "multi.xlsx");
			await writeFile(filePath, xlsxBuf);

			const shape = await detectSourceShape({
				filePath,
				fileName: "multi.xlsx",
				byteSize: xlsxBuf.byteLength,
				preferredTable: "Оплаты",
			});

			assert.equal(shape.containerFormat, "xlsx");
			assert.equal(shape.streamable, true);
			assert.equal(shape.selectedTable, "Оплаты");
			assert.deepEqual(
				shape.availableTables?.map((t) => t.name),
				["Пациенты", "Оплаты"],
			);
			assert.deepEqual(shape.columns, ["Пациент", "Сумма"]);

			const collected: string[][] = [];
			for await (const batch of streamSourceRows({
				filePath,
				fileName: "multi.xlsx",
				shape,
				batchRows: 50,
			})) {
				assert.equal(batch.tableName, "Оплаты");
				collected.push(...batch.rows);
			}
			assert.deepEqual(collected, [["Петрова", "1500.50"]]);
		});
	});

	test("ODS потоково разбирается без readUploadFully и лимита WHOLE_FILE_FORMAT_LIMIT_BYTES", async () => {
		await withTempDir(async (dir) => {
			const contentXml = [
				'<?xml version="1.0" encoding="UTF-8"?>',
				'<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">',
				"<office:body><office:spreadsheet>",
				'<table:table table:name="Журнал">',
				"<table:table-row>",
				"<table:table-cell><text:p>ФИО</text:p></table:table-cell>",
				"<table:table-cell><text:p>Дата</text:p></table:table-cell>",
				"<table:table-cell><text:p>Сумма</text:p></table:table-cell>",
				"</table:table-row>",
				"<table:table-row>",
				"<table:table-cell><text:p>Соколова Анна</text:p></table:table-cell>",
				'<table:table-cell office:date-value="2026-03-14"><text:p>14.03.2026</text:p></table:table-cell>',
				'<table:table-cell office:value="3200.50"><text:p>3200,50</text:p></table:table-cell>',
				"</table:table-row>",
				"</table:table>",
				"</office:spreadsheet></office:body></office:document-content>",
			].join("");

			const odsBuf = await collectYazlZip([
				{
					name: "mimetype",
					content: "application/vnd.oasis.opendocument.spreadsheet",
					compress: false,
				},
				{ name: "content.xml", content: contentXml },
			]);
			const odsPath = path.join(dir, "clinic.ods");
			await writeFile(odsPath, odsBuf);

			const shape = await detectSourceShape({
				filePath: odsPath,
				fileName: "clinic.ods",
				byteSize: odsBuf.byteLength,
			});
			assert.equal(shape.containerFormat, "ods");
			assert.equal(shape.streamable, true);
			assert.deepEqual(shape.columns, ["ФИО", "Дата", "Сумма"]);

			const rows: string[][] = [];
			for await (const batch of streamSourceRows({
				filePath: odsPath,
				fileName: "clinic.ods",
				shape,
				batchRows: 50,
			})) {
				rows.push(...batch.rows);
			}
			assert.deepEqual(rows, [["Соколова Анна", "2026-03-14", "3200,50"]]);
		});
	});

	test("JSON (обёртка API и NDJSON) и XML (DOCTYPE + CDATA) читаются потоком без readFileSync", async () => {
		await withTempDir(async (dir) => {
			// Wrapped JSON API export with 450 records & nested braces inside strings
			const records = Array.from({ length: 450 }, (_, idx) => ({
				id: idx + 1,
				patient: { fullName: `Пациент {№${idx + 1}}`, phone: "+79001112233" },
				amount: idx % 2 === 0 ? "1500.50" : "200.00",
			}));
			const wrappedJsonPath = path.join(dir, "wrapped_api.json");
			const wrappedPayload = JSON.stringify({
				status: "ok",
				data: { items: records },
			});
			await writeFile(wrappedJsonPath, wrappedPayload, "utf8");

			const jsonShape = await detectSourceShape({
				filePath: wrappedJsonPath,
				fileName: "wrapped_api.json",
				byteSize: Buffer.byteLength(wrappedPayload),
			});
			assert.equal(jsonShape.containerFormat, "json");
			assert.equal(jsonShape.streamable, true);

			const jsonBatches: number[] = [];
			let totalJsonRows = 0;
			for await (const batch of streamSourceRows({
				filePath: wrappedJsonPath,
				fileName: "wrapped_api.json",
				shape: jsonShape,
				batchRows: 120,
			})) {
				jsonBatches.push(batch.rows.length);
				totalJsonRows += batch.rows.length;
			}
			assert.deepEqual(jsonBatches, [120, 120, 120, 90]);
			assert.equal(totalJsonRows, 450);

			// NDJSON with 1 broken line recovery
			const ndjsonLines = [
				'{"fio":"Иванов","sum":"100"}',
				"{BROKEN_JSON_LINE",
				'{"fio":"Петрова","sum":"200"}',
			];
			const ndjsonPath = path.join(dir, "stream.ndjson");
			await writeFile(ndjsonPath, ndjsonLines.join("\n"), "utf8");
			const ndjsonShape = await detectSourceShape({
				filePath: ndjsonPath,
				fileName: "stream.ndjson",
				byteSize: Buffer.byteLength(ndjsonLines.join("\n")),
			});
			assert.equal(ndjsonShape.streamable, true);
			assert.equal(ndjsonShape.sampleRows.length, 2);

			// XML with DOCTYPE + CDATA + comment + 350 records
			const xmlBody = Array.from(
				{ length: 350 },
				(_, idx) =>
					`<patient><name>Клиент ${idx + 1}</name><note><![CDATA[Жалоба <36> и кариес]]></note></patient>`,
			).join("\n");
			const xmlText = `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE clinic []>\n<!-- export -->\n<clinic>${xmlBody}</clinic>`;
			const xmlPath = path.join(dir, "patients.xml");
			await writeFile(xmlPath, xmlText, "utf8");

			const xmlShape = await detectSourceShape({
				filePath: xmlPath,
				fileName: "patients.xml",
				byteSize: Buffer.byteLength(xmlText),
			});
			assert.equal(xmlShape.containerFormat, "xml");
			assert.equal(xmlShape.streamable, true);
			assert.ok(xmlShape.warnings.some((w) => w.includes("DOCTYPE")));

			const xmlBatches: number[] = [];
			let firstCdata = "";
			for await (const batch of streamSourceRows({
				filePath: xmlPath,
				fileName: "patients.xml",
				shape: xmlShape,
				batchRows: 150,
			})) {
				xmlBatches.push(batch.rows.length);
				if (firstCdata === "") {
					const noteCol = batch.columns.indexOf("note");
					firstCdata = batch.rows[0]?.[noteCol] ?? "";
				}
			}
			assert.deepEqual(xmlBatches, [150, 150, 50]);
			assert.equal(firstCdata, "Жалоба <36> и кариес");
		});
	});
});

describe("Wave M1-A — D-04: потоковый подсчёт sourceMoneyTotalKopecks (BigInt)", () => {
	test("StreamingSourceMoneyAccumulator точно суммирует копейки и возвраты без float-дрейфа", () => {
		const acc = new StreamingSourceMoneyAccumulator("Сумма");
		acc.addBatch(
			["Пациент", "Сумма"],
			[
				["Иванов", "1 500,50 ₽"],
				["Петрова", "23400.50"],
				["Возврат 1", "-500,25"],
				["Возврат 2", "(1 000.00)"],
				["Пусто", ""],
				["Нуль-токен", "нет"],
				["Копейка", "0.01"],
				["Девятнадцать", "19.99"],
			],
		);

		const result = acc.finalize();
		assert.equal(result.totalKopecks, 2342075n);
		assert.equal(result.meta.sourceMoneyTotalKopecks, "2342075");
		assert.equal(result.meta.unreadableCells, 0);
		assert.equal(result.meta.parsedCells, 6);

		const parsedBig = parseSignedMoneyKopecksBigInt("-1 234,56 ₽");
		assert.equal(parsedBig.value, -123456n);
		assert.equal(parsedBig.issue, null);
	});

	test("хотя бы одна битая ячейка суммы отравляет итог в null (запрет ложного 0)", () => {
		const acc = new StreamingSourceMoneyAccumulator("Сумма");
		acc.addBatch(
			["Пациент", "Сумма"],
			[
				["Иванов", "1000.00"],
				["Битый", "б/н по договору"],
			],
		);
		const result = acc.finalize();
		assert.equal(result.totalKopecks, null);
		assert.equal(result.meta.sourceMoneyTotalKopecks, null);
		assert.equal(result.meta.unreadableCells, 1);

		const emptyAcc = new StreamingSourceMoneyAccumulator("Сумма");
		emptyAcc.addBatch(["Пациент", "Сумма"], [["Иванов", "н/д"]]);
		assert.equal(emptyAcc.finalize().totalKopecks, null);
	});

	test("extractPersistedSourceMoneyKopecks читает метаданные mappingJson и отдаёт приоритет будущей колонке M1-DDL", () => {
		const fromMeta = extractPersistedSourceMoneyKopecks({
			mappingJson: {
				streamingSourceMoney: {
					sourceMoneyTotalKopecks: "2490050",
					unreadableCells: 0,
					parsedCells: 3,
					amountColumn: "Сумма",
				},
			},
		});
		assert.equal(fromMeta, 2490050);

		const fromDirectColumn = extractPersistedSourceMoneyKopecks({
			sourceMoneyTotalKopecks: 999900n,
			mappingJson: {
				streamingSourceMoney: {
					sourceMoneyTotalKopecks: "100",
					unreadableCells: 0,
					parsedCells: 1,
					amountColumn: "Сумма",
				},
			},
		});
		assert.equal(fromDirectColumn, 999900);
	});
});

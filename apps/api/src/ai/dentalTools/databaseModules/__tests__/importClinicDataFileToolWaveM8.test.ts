/**
 * importClinicDataFileToolWaveM8.test.ts — Wave M8-2 (MIG-GAP-2) verification:
 * - Windows-1251 & cp866 auto-detection via migration/encoding.ts (decodeSourceBuffer)
 * - JSON / JSONL parsing via migration/parsers/structured.ts (parseJsonSource)
 * - Hard 50 MiB limit (rejects oversized file before full read)
 * - Path traversal / forbidden file guard via isPathSafeAsync
 * - dryRun: true executes 0 DB inserts
 * - supportedModes === ["desktop_native"] + runtime guard rejects web_browser / android_capacitor
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { afterEach, beforeEach, describe } from "node:test";
import { db as apiDb } from "../../../../db/client.js";
import { isPlainRecord } from "../../../../lib/safeHttpJson.js";
import type { ToolDbClient } from "../dbTypes.js";
import {
	handleImportClinicDataFile,
	importClinicDataFileTool,
	MAX_IMPORT_FILE_BYTES,
} from "../importClinicDataFileTool.js";
import type { DentalToolContext } from "../../types.js";

const TEST_ORG_ID = "11111111-2222-3333-4444-555555555555";
const TMP_DIR = path.join(process.cwd(), "scratch", "test_import_m8");

const DESKTOP_CTX: DentalToolContext = {
	organizationId: TEST_ORG_ID,
	userRole: "owner",
	runtimeMode: "desktop_native",
	allowLocalExecution: true,
};

function encodeWindows1251(text: string): Buffer {
	const bytes: number[] = [];
	for (const ch of text) {
		const code = ch.codePointAt(0) ?? 0;
		if (code <= 0x7f) bytes.push(code);
		else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0350);
		else if (code === 0x0401) bytes.push(0xa8);
		else if (code === 0x0451) bytes.push(0xb8);
		else if (code === 0x2116) bytes.push(0xb9);
		else throw new Error(`Unsupported char in cp1251 test helper: ${ch}`);
	}
	return Buffer.from(bytes);
}

function encodeCp866(text: string): Buffer {
	const bytes: number[] = [];
	for (const ch of text) {
		const code = ch.codePointAt(0) ?? 0;
		if (code <= 0x7f) bytes.push(code);
		else if (code >= 0x0410 && code <= 0x043f) bytes.push(code - 0x0390);
		else if (code >= 0x0440 && code <= 0x044f) bytes.push(code - 0x0360);
		else if (code === 0x0401) bytes.push(0xf0);
		else if (code === 0x0451) bytes.push(0xf1);
		else throw new Error(`Unsupported char in cp866 test helper: ${ch}`);
	}
	return Buffer.from(bytes);
}

function createFakeDb(): {
	db: ToolDbClient;
	inserted: Array<Record<string, unknown>>;
	getInsertCalls: () => number;
} {
	const inserted: Array<Record<string, unknown>> = [];
	let insertCalls = 0;
	const db = new Proxy(apiDb, {
		get(target, prop, receiver) {
			if (prop === "transaction") {
				return async <T>(fn: (tx: ToolDbClient) => Promise<T>): Promise<T> => fn(db);
			}
			if (prop === "select") {
				return (projection?: Record<string, unknown>) => ({
					from: () => ({
						where: () => {
							if (projection && "countryCode" in projection) {
								return { limit: async () => [] };
							}
							return {
								orderBy: () => ({
									limit: async () => [],
								}),
							};
						},
					}),
				});
			}
			if (prop === "insert") {
				return () => ({
					values: async (rows: unknown) => {
						insertCalls += 1;
						if (Array.isArray(rows)) {
							for (const r of rows) {
								if (isPlainRecord(r)) inserted.push(r);
							}
						}
					},
				});
			}
			return Reflect.get(target, prop, receiver);
		},
	});
	return { db, inserted, getInsertCalls: () => insertCalls };
}

describe("Wave M8-2: importClinicDataFileTool (MIG-GAP-2)", () => {
	beforeEach(async () => {
		await fs.promises.rm(TMP_DIR, { recursive: true, force: true });
		await fs.promises.mkdir(TMP_DIR, { recursive: true });
	});

	afterEach(async () => {
		await fs.promises.rm(TMP_DIR, { recursive: true, force: true });
	});

	test("supportedModes is strictly ['desktop_native'] and web/android contexts are rejected", async () => {
		assert.deepStrictEqual(importClinicDataFileTool.supportedModes, ["desktop_native"]);

		const sampleCsv = path.join(TMP_DIR, "sample.csv");
		await fs.promises.writeFile(sampleCsv, "code,title,price\nA1,Осмотр,1000\n", "utf8");

		const webRes = await handleImportClinicDataFile(
			{ filePath: sampleCsv, entityType: "pricelist", dryRun: true },
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		);
		assert.equal(webRes.success, false);
		assert.equal("code" in webRes ? webRes.code : undefined, "DESKTOP_DENIED");

		const androidRes = await handleImportClinicDataFile(
			{ filePath: sampleCsv, entityType: "pricelist", dryRun: true },
			{ organizationId: TEST_ORG_ID, runtimeMode: "android_capacitor" },
		);
		assert.equal(androidRes.success, false);
		assert.equal("code" in androidRes ? androidRes.code : undefined, "DESKTOP_DENIED");
	});

	test("decodes Windows-1251 CSV accurately without mojibake and parses exact kopecks", async () => {
		const content = [
			"код;наименование;цена;категория",
			"A16.07.002;Лечение кариеса постоянных зубов с пломбированием;4500,50;терапия",
			"A16.07.001;Удаление зуба простое с анестезией;3200;хирургия",
			"A16.07.020;Профессиональная гигиена полости рта;5000;гигиена",
		].join("\r\n");
		const win1251Buf = encodeWindows1251(content);
		assert.equal(new TextDecoder("windows-1251").decode(win1251Buf), content);

		const filePath = path.join(TMP_DIR, "pricelist_win1251.csv");
		await fs.promises.writeFile(filePath, win1251Buf);

		const fake = createFakeDb();
		const res = await handleImportClinicDataFile(
			{ filePath, entityType: "pricelist", dryRun: false },
			{ ...DESKTOP_CTX, db: fake.db },
		);
		assert.equal(res.success, true);
		assert.equal("detectedEncoding" in res ? res.detectedEncoding : undefined, "windows-1251");
		assert.equal("importedCount" in res ? res.importedCount : undefined, 3);
		assert.equal(fake.getInsertCalls(), 1);
		assert.equal(fake.inserted[0]?.title, "Лечение кариеса постоянных зубов с пломбированием");
		assert.equal(fake.inserted[0]?.priceKopecks, 450_050n);
		assert.equal(fake.inserted[1]?.category, "surgery");
	});

	test("decodes cp866 (DOS/DBF export) CSV patients accurately", async () => {
		const content = [
			"фио;телефон;дата_рождения;комментарий",
			"Александров Сергей Николаевич;+79991112233;1982-03-14;Плановый осмотр и гигиена",
			"Васильева Мария Дмитриевна;+79035556677;1991-07-22;Повторная консультация ортопеда",
			"Григорьев Андрей Павлович;+79164448899;1976-11-09;Направлен на снимок",
		].join("\r\n");
		const cp866Buf = encodeCp866(content);
		assert.equal(new TextDecoder("ibm866").decode(cp866Buf), content);

		const filePath = path.join(TMP_DIR, "patients_cp866.csv");
		await fs.promises.writeFile(filePath, cp866Buf);

		const fake = createFakeDb();
		const res = await handleImportClinicDataFile(
			{ filePath, entityType: "patients", dryRun: false },
			{ ...DESKTOP_CTX, db: fake.db },
		);
		assert.equal(res.success, true);
		assert.equal("detectedEncoding" in res ? res.detectedEncoding : undefined, "ibm866");
		assert.equal("importedCount" in res ? res.importedCount : undefined, 3);
		assert.equal(fake.inserted[0]?.fullName, "Александров Сергей Николаевич");
	});

	test("passes organization countryCode and clinic timezone into importPatientsRows for local RU phone normalization", async () => {
		const content = [
			"фио;телефон;дата_рождения",
			"Петров Алексей Иванович;8 (999) 111-22-33;1990-05-12",
		].join("\r\n");
		const filePath = path.join(TMP_DIR, "patients_local_ru.csv");
		await fs.promises.writeFile(filePath, content, "utf8");

		const inserted: Array<Record<string, unknown>> = [];
		const dbWithOrg = new Proxy(apiDb, {
			get(target, prop, receiver) {
				if (prop === "transaction") {
					return async <T>(fn: (tx: ToolDbClient) => Promise<T>): Promise<T> => fn(dbWithOrg);
				}
				if (prop === "select") {
					return (projection?: Record<string, unknown>) => ({
						from: () => ({
							where: () => {
								const isOrg = projection && "countryCode" in projection;
								if (isOrg) {
									return { limit: async () => [{ countryCode: "RU" }] };
								}
								return {
									orderBy: () => ({
										limit: async () => [{ timezone: "Asia/Vladivostok" }],
									}),
								};
							},
						}),
					});
				}
				if (prop === "insert") {
					return () => ({
						values: async (rows: unknown) => {
							if (Array.isArray(rows)) {
								for (const r of rows) {
									if (isPlainRecord(r)) inserted.push(r);
								}
							}
						},
					});
				}
				return Reflect.get(target, prop, receiver);
			},
		});

		const res = await handleImportClinicDataFile(
			{ filePath, entityType: "patients", dryRun: false },
			{ ...DESKTOP_CTX, db: dbWithOrg },
		);
		assert.equal(res.success, true);
		assert.equal("importedCount" in res ? res.importedCount : undefined, 1);
		assert.equal(inserted[0]?.phone, "+79991112233");
	});

	test("parses JSONL/NDJSON and dryRun performs zero DB writes", async () => {
		const jsonlPath = path.join(TMP_DIR, "services.jsonl");
		await fs.promises.writeFile(
			jsonlPath,
			[
				JSON.stringify({ code: "A1", title: "Осмотр терапевта", price: 1200, category: "consultation" }),
				JSON.stringify({ code: "A2", title: "Снимок прицельный", price: 850, category: "therapy" }),
			].join("\n"),
			"utf8",
		);
		const fake = createFakeDb();
		const res = await handleImportClinicDataFile(
			{ filePath: jsonlPath, entityType: "pricelist", dryRun: true },
			{ ...DESKTOP_CTX, db: fake.db },
		);
		assert.equal(res.success, true);
		assert.equal("importedCount" in res ? res.importedCount : undefined, 2);
		assert.equal(fake.getInsertCalls(), 0, "dryRun: true must not write to DB");
	});

	test("rejects files larger than 50 MiB and rejects directories", async () => {
		const bigPath = path.join(TMP_DIR, "oversized.csv");
		const fh = await fs.promises.open(bigPath, "w");
		try {
			await fh.truncate(MAX_IMPORT_FILE_BYTES + 1024);
		} finally {
			await fh.close();
		}
		const fake = createFakeDb();
		const res = await handleImportClinicDataFile(
			{ filePath: bigPath, entityType: "pricelist", dryRun: true },
			{ ...DESKTOP_CTX, db: fake.db },
		);
		assert.equal(res.success, false);
		assert.match(res.error ?? "", /50 МБ/);
		assert.equal(fake.getInsertCalls(), 0);

		const dirRes = await handleImportClinicDataFile(
			{ filePath: TMP_DIR, entityType: "pricelist", dryRun: true },
			{ ...DESKTOP_CTX, db: fake.db },
		);
		assert.equal(dirRes.success, false);
		assert.match(dirRes.error ?? "", /не является обычным файлом/);
	});

	test("blocks traversal, forbidden system paths and null bytes via isPathSafeAsync", async () => {
		for (const badPath of [
			"C:\\Clinic\\..\\Windows\\System32\\config\\SAM",
			"..\\..\\..\\etc\\passwd",
			path.join(TMP_DIR, ".env"),
			path.join(TMP_DIR, "bad\0.csv"),
		]) {
			const res = await handleImportClinicDataFile(
				{ filePath: badPath, entityType: "pricelist", dryRun: true },
				DESKTOP_CTX,
			);
			assert.equal(res.success, false, `Expected refusal for ${badPath}`);
			assert.match(res.error ?? "", /Отказ безопасности/);
		}
	});
});

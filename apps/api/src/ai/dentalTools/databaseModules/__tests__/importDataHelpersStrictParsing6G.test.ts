/**
 * importDataHelpersStrictParsing6G.test.ts
 *
 * 6G mutation-proof test for `importPricelistRows`:
 * Verifies that Russian formatted prices ("15 000", "15\u00A0000,50", "4 500,50 ₽")
 * parse accurately to exact kopecks instead of truncating via `parseFloat("15 000") === 15`,
 * and that invalid/empty/negative prices ("abc", "", "-100", "15abc", "12.345") are
 * REJECTED into `errors` with `skippedCount` incremented — NEVER silently imported as 0 ₽!
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	importPatientsRows,
	importPricelistRows,
	type ImportInsertDbLike,
} from "../importDataHelpers.js";

function isRecordObj(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function createFakeInsertDb(): {
	db: ImportInsertDbLike;
	insertedBatches: Array<Array<Record<string, unknown>>>;
} {
	const insertedBatches: Array<Array<Record<string, unknown>>> = [];
	const db: ImportInsertDbLike = {
		insert: () => ({
			values: async (rows: unknown) => {
				if (Array.isArray(rows)) {
					insertedBatches.push(rows.filter(isRecordObj));
				} else if (isRecordObj(rows)) {
					insertedBatches.push([rows]);
				}
			},
		}),
	};
	return { db, insertedBatches };
}

describe("6G Suite: importPricelistRows Strict Russian Price Parsing (Zero Silent 0 ₽ / Zero Truncation)", () => {
	it("parses spaced, NBSP, comma-decimal, currency-suffixed, and explicit zero prices to exact BigInt kopecks", async () => {
		const { db, insertedBatches } = createFakeInsertDb();
		const res = await importPricelistRows(
			db,
			"org-6g-test",
			[
				{ code: "A16.07.002", title: "Лечение кариеса", price: "15 000", category: "Терапия" },
				{ code: "A16.07.004", title: "Коронка циркониевая", цена: "15\u00A0000,50", категория: "Ортопедия" },
				{ code: "A16.07.051", title: "Профессиональная гигиена", стоимость: "4 500,50 ₽", раздел: "Гигиена" },
				{ code: "B01.065.001", title: "Первичный осмотр", price: 0, category: "Консультация" },
				{ code: "B01.065.002", title: "Контрольный осмотр", price: "0 руб.", category: "Консультация" },
			],
			false,
		);

		assert.equal(res.importedCount, 5);
		assert.equal(res.skippedCount, 0);
		assert.equal(res.errors.length, 0);
		assert.equal(insertedBatches.length, 1);

		const rows = insertedBatches[0] ?? [];
		assert.equal(rows[0]?.priceKopecks, 1_500_000n);
		assert.equal(rows[1]?.priceKopecks, 1_500_050n);
		assert.equal(rows[2]?.priceKopecks, 450_050n);
		assert.equal(rows[3]?.priceKopecks, 0n);
		assert.equal(rows[4]?.priceKopecks, 0n);

		assert.equal(res.sampleImported[0]?.priceRub, 15000);
		assert.equal(res.sampleImported[1]?.priceRub, 15000.5);
		assert.equal(res.sampleImported[2]?.priceRub, 4500.5);
	});

	it("rejects garbage, empty, negative, partial-token, and >2-decimal prices instead of importing 0 ₽", async () => {
		const { db, insertedBatches } = createFakeInsertDb();
		const res = await importPricelistRows(
			db,
			"org-6g-test",
			[
				{ title: "Битая строка текст", price: "abc" },
				{ title: "Пустая цена", price: "" },
				{ title: "Отсутствует цена" },
				{ title: "Отрицательная цена", price: "-100" },
				{ title: "Смешанный мусор", price: "15abc" },
				{ title: "Лишние знаки копеек", price: "12.345" },
				{ title: "Валидная услуга рядом", price: "3 200" },
			],
			false,
		);

		assert.equal(res.importedCount, 1);
		assert.equal(res.skippedCount, 6);
		assert.equal(res.errors.length, 6);
		assert.equal(insertedBatches.length, 1);
		assert.equal(insertedBatches[0]?.length, 1);
		assert.equal(insertedBatches[0]?.[0]?.title, "Валидная услуга рядом");
		assert.equal(insertedBatches[0]?.[0]?.priceKopecks, 320_000n);
	});

	it("generates collision-safe auto codes across repeated imports, blank codes, and explicit codePrefix/existingCodes", async () => {
		const { db, insertedBatches } = createFakeInsertDb();
		const batch1 = await importPricelistRows(
			db,
			"org-6g-test",
			[
				{ title: "Первая без кода", price: "1000" },
				{ code: "   ", title: "Пустой код", price: "2000" },
			],
			false,
		);
		const batch2 = await importPricelistRows(
			db,
			"org-6g-test",
			[
				{ title: "Повторный импорт без кода", price: "1500" },
			],
			false,
		);
		const batchPrefixed = await importPricelistRows(
			db,
			"org-6g-test",
			[
				{ title: "Автокод 1", price: "1000" },
				{ code: "IMP-3", title: "Явный код 3", price: "2000" },
				{ title: "Автокод 2", price: "3000" },
			],
			false,
			{ codePrefix: "imp", existingCodes: new Set(["IMP-1"]) },
		);

		assert.equal(batch1.importedCount, 2);
		assert.equal(batch2.importedCount, 1);
		assert.equal(batchPrefixed.importedCount, 3);

		const auto1 = String(insertedBatches[0]?.[0]?.code ?? "");
		const auto2 = String(insertedBatches[0]?.[1]?.code ?? "");
		const auto3 = String(insertedBatches[1]?.[0]?.code ?? "");
		assert.match(auto1, /^SERV-[0-9A-F]{8}-1$/);
		assert.match(auto2, /^SERV-[0-9A-F]{8}-2$/);
		assert.match(auto3, /^SERV-[0-9A-F]{8}-1$/);
		assert.notEqual(auto1, auto3, "Repeated imports must never emit colliding SERV-1 codes");

		const prefRows = insertedBatches[2] ?? [];
		assert.equal(prefRows[0]?.code, "IMP-2");
		assert.equal(prefRows[1]?.code, "IMP-3");
		assert.equal(prefRows[2]?.code, "IMP-4");
	});

	it("validates order804nCode strictly (rejects BASIC-1, ALIGNER, A1; normalizes Cyrillic and lowercase valid codes)", async () => {
		const { db, insertedBatches } = createFakeInsertDb();
		const res = await importPricelistRows(
			db,
			"org-6g-test",
			[
				{ code: "BASIC-1", title: "Базовый пакет", price: "1000" },
				{ code: "ALIGNER", title: "Элайнеры курс", price: "50000" },
				{ code: "A1", title: "Короткий артикул", price: "500" },
				{ code: "A16.07", title: "Неполный код", price: "600" },
				{ code: "A16.07.002-X", title: "Код с суффиксом", price: "700" },
				{ code: "A16.07.002", title: "Кариес", price: "3500" },
				{ code: "А16.07.002.001", title: "Кириллица А", price: "4500" },
				{ code: "b01.003.004.005", title: "Анестезия строчная b", price: "650" },
			],
			false,
		);

		assert.equal(res.importedCount, 8);
		const rows = insertedBatches[0] ?? [];
		assert.equal(rows[0]?.order804nCode, null);
		assert.equal(rows[1]?.order804nCode, null);
		assert.equal(rows[2]?.order804nCode, null);
		assert.equal(rows[3]?.order804nCode, null);
		assert.equal(rows[4]?.order804nCode, null);
		assert.equal(rows[5]?.order804nCode, "A16.07.002");
		assert.equal(rows[6]?.order804nCode, "A16.07.002.001");
		assert.equal(rows[7]?.order804nCode, "B01.003.004.005");
	});

	it("importPatientsRows validates country-aware E.164 phones (no blind +7) and strict calendar birthDate (no rollover)", async () => {
		const { db, insertedBatches } = createFakeInsertDb();
		const resNoCountry = await importPatientsRows(
			db,
			"org-6g-test",
			[
				{ fullName: "Немецкий Пациент", phone: "+49 30 1234567", birthDate: "1982-03-14" },
				{ fullName: "Узбекский Пациент", phone: "+998 90 123-45-67", birthDate: "14.03.1982" },
				{ fullName: "США Пациент", phone: "+1 (415) 555-0199", birthDate: "2024-02-29" },
				{ fullName: "Международный 00", phone: "0049301234567", birthDate: "" },
				{ fullName: "Без Контактов", phone: "", birthDate: "" },
				{ fullName: "Голые 10 цифр", phone: "9991112233" },
				{ fullName: "Восьмерка без страны", phone: "89991112233" },
				{ fullName: "Буквы в номере", phone: "+7999abc1122" },
				{ fullName: "Короткий RU", phone: "+799911122" },
				{ fullName: "Короткий 00 DE", phone: "0049301234" },
				{ fullName: "Перекат февраля", phone: "+79991112233", birthDate: "2026-02-30" },
				{ fullName: "Невисокосный февраль", phone: "+79991112233", birthDate: "2026-02-29" },
				{ fullName: "Битая RU дата", phone: "+79991112233", birthDate: "30.02.2026" },
				{ fullName: "Тринадцатый месяц", phone: "+79991112233", birthDate: "2026-13-01" },
				{ fullName: "Будущая дата", phone: "+79991112233", birthDate: "2099-01-01" },
			],
			false,
		);

		assert.equal(resNoCountry.importedCount, 5, JSON.stringify(resNoCountry.errors));
		assert.equal(resNoCountry.skippedCount, 10, JSON.stringify(resNoCountry.errors));
		assert.equal(resNoCountry.errors.length, 10);

		const okRows = insertedBatches[0] ?? [];
		assert.equal(okRows[0]?.phone, "+49301234567");
		assert.equal(okRows[0]?.birthDate, "1982-03-14");
		assert.equal(okRows[1]?.phone, "+998901234567");
		assert.equal(okRows[1]?.birthDate, "1982-03-14");
		assert.equal(okRows[2]?.phone, "+14155550199");
		assert.equal(okRows[2]?.birthDate, "2024-02-29");
		assert.equal(okRows[3]?.phone, "+49301234567");
		assert.equal(okRows[3]?.birthDate, null);
		assert.equal(okRows[4]?.phone, null);
		assert.equal(okRows[4]?.birthDate, null);

		const resRu = await importPatientsRows(
			db,
			"org-6g-test",
			[{ fullName: "Локальный РФ", phone: "8 (999) 111-22-33" }],
			false,
			{ defaultCountryCode: "RU" },
		);
		const resDe = await importPatientsRows(
			db,
			"org-6g-test",
			[{ fullName: "Локальный DE", phone: "030 1234567" }],
			false,
			{ defaultCountryCode: "DE" },
		);
		const resUnknownCountry = await importPatientsRows(
			db,
			"org-6g-test",
			[
				{ fullName: "Неизвестная страна локальный", phone: "501234567" },
				{ fullName: "Неизвестная страна локальный 10 цифр", phone: "9991112233" },
				{ fullName: "Неизвестная страна E164", phone: "+48501234567" },
			],
			false,
			{ defaultCountryCode: "PL" },
		);

		assert.equal(resRu.importedCount, 1, JSON.stringify(resRu.errors));
		assert.equal(insertedBatches[1]?.[0]?.phone, "+79991112233");
		assert.equal(resDe.importedCount, 1, JSON.stringify(resDe.errors));
		assert.equal(insertedBatches[2]?.[0]?.phone, "+49301234567");
		assert.equal(resUnknownCountry.importedCount, 1, JSON.stringify(resUnknownCountry.errors));
		assert.equal(resUnknownCountry.skippedCount, 2);
		assert.equal(insertedBatches[3]?.[0]?.phone, "+48501234567");
	});
});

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
import { importPricelistRows, type ImportInsertDbLike } from "../importDataHelpers.js";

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
});

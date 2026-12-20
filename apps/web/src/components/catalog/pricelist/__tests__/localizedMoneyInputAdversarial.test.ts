/**
 * localizedMoneyInputAdversarial.test.ts
 *
 * Злой adversarial-тест клиентских парсеров денежных полей (BulkPriceAdjusterSheet и копеечная математика).
 * Поймана реальная мина в проде: `Number(str.replace(",", ".")) || 0` молча превращал
 * `"15 000"` или `"15\u00a0000"` (неразрывный пробел при вставке из буфера) в `0 ₽`,
 * а `"12.345"` / `"abc"` / `"Infinity"` вели к тихой порче прайс-листа и кассы.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	computeBulkAdjustedClientKopecks,
	parseBulkAdjustInput,
} from "../BulkPriceAdjusterSheet";

describe("Adversarial: Localized money input & bulk price adjustment math", () => {
	it("parses space-separated, NBSP-separated and comma-decimal Russian inputs without collapsing to 0", () => {
		const validCases: ReadonlyArray<readonly [string, number]> = [
			["15 000", 15000],
			["15\u00a0000", 15000],
			["1 250,50", 1250.5],
			["  -500,25  ", -500.25],
			["0", 0],
			["10.5", 10.5],
		];

		for (const [raw, expected] of validCases) {
			const actual = parseBulkAdjustInput(raw);
			assert.equal(
				actual,
				expected,
				[
					`СЛОМАНО (МИНА ПРОБЕЛОВ В ДЕНЬГАХ): parseBulkAdjustInput(${JSON.stringify(raw)}) вернул ${actual} вместо ${expected}.`,
					"КЛИНИКА: врач или управляющий вставил из Excel/Telegram сумму '15 000' с пробелом или неразрывным пробелом, и весь прайс/корректировка молча посчитались как 0 ₽.",
					"ЗАПРЕЩЕНО: возвращать наивный Number(str.replace(',', '.')) || 0, глушить ошибку или добавлять .skip.",
					"КУДА СМОТРЕТЬ: apps/web/src/components/catalog/pricelist/BulkPriceAdjusterSheet.tsx (parseLocalizedNumber).",
				].join(" "),
			);
		}
	});

	it("rejects garbage, NaN-like strings, Infinity and trailing junk by returning 0 (never NaN/Infinity)", () => {
		const badCases = [
			"",
			"   ",
			"абв",
			"1500abc",
			"12..34",
			"NaN",
			"Infinity",
			"-Infinity",
			"1e309",
		];

		for (const raw of badCases) {
			const actual = parseBulkAdjustInput(raw);
			assert.equal(
				actual,
				0,
				`СЛОМАНО: мусорный ввод ${JSON.stringify(raw)} вернул ${actual} вместо безопасного 0. Пропуск NaN/Infinity ломает превью прайса и отправляет невалидную цену на сервер.`,
			);
			assert.equal(
				Number.isFinite(actual),
				true,
				`СЛОМАНО: parseBulkAdjustInput(${JSON.stringify(raw)}) вернул не-конечное число (${actual}).`,
			);
		}
	});

	it("computeBulkAdjustedClientKopecks never produces negative prices, NaN or float drift", () => {
		// 1000.00 ₽ + 10% = 1100.00 ₽
		assert.equal(
			computeBulkAdjustedClientKopecks(100_000, 10, 0, "none"),
			110_000,
			"СЛОМАНО: массовая индексация 100 000 коп. (1 000 ₽) на +10% не дала ровно 110 000 коп.",
		);

		// 333.33 ₽ + 15% = 383.33 ₽ (33333 * 1.15 = 38332.95 -> 38333 коп.)
		assert.equal(
			computeBulkAdjustedClientKopecks(33_333, 15, 0, "none"),
			38_333,
			"СЛОМАНО: потеряна копеечная точность BigInt-округления для 33 333 коп. * 1.15.",
		);

		// Огромная скидка -200% не должна уводить прайс в минус
		assert.equal(
			computeBulkAdjustedClientKopecks(50_000, -200, -1000, "round_50"),
			0,
			"СЛОМАНО: отрицательная цена в прайс-листе! При скидке -200% и -1000 ₽ итог обязан быть зажат в 0 коп., иначе клиника доплатит пациенту за приём.",
		);

		// Битые входы NaN/Infinity не должны отравлять цену
		assert.equal(
			computeBulkAdjustedClientKopecks(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN, "none"),
			0,
			"СЛОМАНО: computeBulkAdjustedClientKopecks пропустил NaN/Infinity в итоговую цену.",
		);

		// Округление до 50 ₽ (5 000 коп.): 1230 ₽ -> 1250 ₽
		assert.equal(
			computeBulkAdjustedClientKopecks(123_000, 0, 0, "round_50"),
			125_000,
			"СЛОМАНО: режим округления round_50 не округлил 123 000 коп. (1 230 ₽) до 125 000 коп. (1 250 ₽).",
		);
	});
});

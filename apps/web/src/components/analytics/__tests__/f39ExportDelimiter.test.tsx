/**
 * apps/web/src/components/analytics/__tests__/f39ExportDelimiter.test.tsx
 *
 * F39 / R30 EXPORTS P1: главная кнопка «Экспорт» шапки аналитики.
 * Тесты ДО/ПОСЛЕ:
 *  - T1: разделитель CSV главной кнопки (ДО: "," — дефект; ПОСЛЕ: ";" как у остальных трёх экспортов);
 *  - T2: дата в имени файла vs дата «Дата выгрузки» внутри файла при 01:00 МСК (ДО: разные; ПОСЛЕ: одинаковые);
 *  - T3: BOM и секции сохранены (регресс существующего теста 1.6).
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
	createEmptyAnalyticsState,
	exportAnalyticsToCsv,
} from "../analyticsCatalogData.js";

interface Captured {
	blobContent: string;
	downloadAttr: string;
}

/**
 * Мокает Blob/URL/window/document на время вызова exportAnalyticsToCsv.
 * Возвращает перехваченное содержимое блоба и имя файла.
 */
function captureExport(exportFn: () => void): Captured {
	const captured: Captured = { blobContent: "", downloadAttr: "" };

	const prevBlob = globalThis.Blob;
	const prevUrl = globalThis.URL;
	const prevWindow = (globalThis as { window?: unknown }).window;
	const prevDocument = (globalThis as { document?: unknown }).document;

	class MockBlob {
		constructor(parts: BlobPart[]) {
			captured.blobContent = parts.map((p) => String(p)).join("");
		}
	}

	(globalThis as { Blob: unknown }).Blob = MockBlob;
	(globalThis as { URL: unknown }).URL = {
		createObjectURL: () => "blob:test",
		revokeObjectURL: () => {},
	} as unknown as typeof URL;
	(globalThis as { window?: unknown }).window = globalThis;
	(globalThis as { document?: unknown }).document = {
		createElement: () => ({
			setAttribute: (k: string, v: string) => {
				if (k === "download") captured.downloadAttr = v;
			},
			click: () => {},
		}),
		body: {
			appendChild: () => {},
			removeChild: () => {},
		},
	};

	try {
		exportFn();
	} finally {
		globalThis.Blob = prevBlob;
		globalThis.URL = prevUrl;
		(globalThis as { window?: unknown }).window = prevWindow;
		(globalThis as { document?: unknown }).document = prevDocument;
	}
	return captured;
}

test("F39/T1. Экспорт главной кнопки: разделитель «;» как у остальных трёх экспортов", () => {
	const emptyState = createEmptyAnalyticsState("month");
	const { blobContent } = captureExport(() => exportAnalyticsToCsv(emptyState));

	// RU-Excel-эмуляция: RU-Excel со стандартным списком-разделителем «;» парсит
	// строку по «;». До фикса (запятая) многоячеечные строки давали 1 столбец,
	// после фикса — N столбцов.
	const csvLines = blobContent.split("\r\n").filter((l) => l.length > 0);
	const multiCellRows = csvLines.filter((l) => l.includes("Способ оплаты") || (l.includes("Врач") && l.includes("Специальность")));
	assert.ok(multiCellRows.length >= 2, "CSV must contain multi-cell header rows");
	for (const line of multiCellRows) {
		const columns = line.split(";");
		assert.ok(
			columns.length >= 3,
			`RU-Excel emulation: multi-cell row must parse into >= 3 columns by ";", got ${columns.length}: ${line}`,
		);
	}

	// Многострочные секции («Структура оплат», «Рейтинг врачей») содержат
	// несколько ячеек в строке — разделитель между ячейками обязан быть «;».
	const headerRow = blobContent
		.split("\r\n")
		.find((l) => l.includes("Способ оплаты"));
	assert.ok(headerRow, "CSV must contain payment methods header row");
	assert.ok(
		headerRow.includes(";"),
		`Payment header row must use ";" delimiter (like the other three exports), got: ${headerRow}`,
	);
	assert.ok(
		!headerRow.includes(","),
		`Payment header row must not contain raw "," delimiter, got: ${headerRow}`,
	);

	const doctorsHeader = blobContent
		.split("\r\n")
		.find((l) => l.includes("Врач") && l.includes("Специальность"));
	assert.ok(doctorsHeader, "CSV must contain doctors rating header row");
	assert.ok(
		doctorsHeader.includes(";"),
		`Doctors header row must use ";" delimiter, got: ${doctorsHeader}`,
	);
	assert.ok(
		!doctorsHeader.includes(","),
		`Doctors header row must not contain raw "," delimiter, got: ${doctorsHeader}`,
	);

	// Значения с запятой внутри должны экранироваться кавычками (SSOT escapeCsvCell).
	const periodRow = blobContent.split("\r\n").find((l) => l.startsWith('"Период') || l.startsWith("Период"));
	assert.ok(periodRow, "CSV must contain period row");
});

test("F39/T2. Имя файла (локальная дата) = дата «Дата выгрузки» внутри файла в полночь/ночь МСК", () => {
	// Самые скользкие случаи: 00:30 МСК (полночь, UTC = предыдущий день 21:30)
	// и 01:30 МСК — оба до фикса давали UTC-дату предыдущего дня в имени файла.
	for (const mskTime of ["00:30", "01:30"]) {
		const prevTz = process.env.TZ;
		process.env.TZ = "Europe/Moscow";

		const fixed = new Date(`2026-12-16T${mskTime}:00+03:00`);
		const dateCtor = globalThis.Date;
		class MockDate extends Date {
			constructor(...args: ConstructorParameters<DateConstructor>) {
				if (args.length === 0) {
					super(fixed.getTime());
				} else {
					super(...args);
				}
			}
			static now(): number {
				return fixed.getTime();
			}
		}
		globalThis.Date = MockDate as unknown as DateConstructor;

		try {
			const emptyState = createEmptyAnalyticsState("month");
			const { blobContent, downloadAttr } = captureExport(() =>
				exportAnalyticsToCsv(emptyState),
			);

			// Дата из содержимого: строка «Дата выгрузки» — локальная ru-RU.
			const exportDateRow = blobContent.split("\r\n").find((l) => l.includes("Дата выгрузки"));
			assert.ok(exportDateRow, "CSV must contain export date row");
			const contentDate = exportDateRow.match(/(\d{2})\.(\d{2})\.(\d{4})/);
			assert.ok(contentDate, `Export date row must contain ru-RU date, got: ${exportDateRow}`);
			const contentIso = `${contentDate[3]}-${contentDate[2]}-${contentDate[1]}`;

			// Дата из имени файла: YYYY-MM-DD.
			const fileDate = downloadAttr.match(/(\d{4}-\d{2}-\d{2})/);
			assert.ok(fileDate, `File name must contain YYYY-MM-DD date, got: ${downloadAttr}`);

			assert.equal(
				fileDate[1],
				contentIso,
				`[${mskTime} MSK] File name date (${fileDate[1]}) must equal "Дата выгрузки" date (${contentIso})`,
			);
			assert.equal(
				fileDate[1],
				"2026-12-16",
				`[${mskTime} MSK] File name must use LOCAL date (2026-12-16 in MSK), not UTC (2026-12-15), got: ${fileDate[1]}`,
			);
		} finally {
			globalThis.Date = dateCtor;
			if (prevTz === undefined) delete process.env.TZ;
			else process.env.TZ = prevTz;
		}
	}
});

test("F39/T3. BOM и секции сохранены (регресс теста 1.6)", () => {
	const emptyState = createEmptyAnalyticsState("month");
	const { blobContent, downloadAttr } = captureExport(() =>
		exportAnalyticsToCsv(emptyState),
	);

	assert.ok(blobContent.startsWith("\uFEFF"), "CSV must start with UTF-8 BOM");
	assert.ok(blobContent.includes("Управленческая аналитика"), "Must contain header");
	assert.ok(blobContent.includes("Структура оплат (касса)"), "Must contain payment section");
	assert.ok(blobContent.includes("Рейтинг врачей клиники"), "Must contain doctors rating");
	assert.ok(downloadAttr.includes("Dente_Analytics_month_"), "File name must include period");
});

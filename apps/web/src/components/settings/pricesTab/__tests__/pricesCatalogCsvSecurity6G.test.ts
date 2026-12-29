import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { ServiceCatalogItem } from "@dental/shared";
import { escapeCsvCell } from "@dental/shared";
import {
	buildCatalogCsvFromServiceItems,
	buildModalInitialItems,
	exportCatalogToCsvDownload,
	mapScanItemsToDiffItems,
	parseAndImportCsvText,
} from "../pricesExportPrintHelpers";
import { generatePrintablePricelistHtml, importPricelistFromCsv } from "../../../catalog/pricelist/servicePricelistEngine";

const ORIG_DOCUMENT = globalThis.document;
const ORIG_URL_CREATE = globalThis.URL.createObjectURL;
const ORIG_URL_REVOKE = globalThis.URL.revokeObjectURL;

afterEach(() => {
	globalThis.document = ORIG_DOCUMENT;
	globalThis.URL.createObjectURL = ORIG_URL_CREATE;
	globalThis.URL.revokeObjectURL = ORIG_URL_REVOKE;
});

function makeCatalogItem(
	overrides: Partial<ServiceCatalogItem>,
): ServiceCatalogItem {
	return {
		id: overrides.id ?? "srv-csv-1",
		organizationId: "org-1",
		code: overrides.code ?? "A16.07.002",
		title: overrides.title ?? "Лечение кариеса",
		category: overrides.category ?? "therapy",
		specialty: overrides.specialty ?? "therapist",
		basePriceRub: overrides.basePriceRub ?? 4500,
		priceKopecks: overrides.priceKopecks ?? 450_000,
		durationMinutes: overrides.durationMinutes ?? 45,
		active: overrides.active ?? true,
		aliases: overrides.aliases ?? [],
		...overrides,
	};
}

describe("Prices Tab CSV Export — Formula Injection & RFC 4180 (H-33 Phase 2)", () => {
	it("neutralizes Excel formula payloads (=, +, -, @, tab, cr, leading spaces) via shared escapeCsvCell", () => {
		const dangerousCatalog: ServiceCatalogItem[] = [
			makeCatalogItem({
				id: "s-eq",
				code: "=CMD('calc')",
				title: '=HYPERLINK("http://evil.example","Скидка")',
			}),
			makeCatalogItem({
				id: "s-plus",
				code: "+1+1",
				title: "+cmd|' /C calc'!A0",
			}),
			makeCatalogItem({
				id: "s-at",
				code: "@SUM(1+1)*cmd",
				title: "@IMPORTXML()",
			}),
			makeCatalogItem({
				id: "s-minus-cmd",
				code: "-2+3",
				title: " -CMD('notepad')",
			}),
			makeCatalogItem({
				id: "s-ws",
				code: "\t=1+1",
				title: "\r+2*3",
			}),
		];

		const csv = buildCatalogCsvFromServiceItems(dangerousCatalog);
		assert.ok(
			csv.startsWith("\uFEFF"),
			"CSV обязан начинаться с UTF-8 BOM для кириллицы в Excel",
		);

		const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
		assert.equal(lines.length, 6, "Должны быть 1 заголовок и 5 строк данных");

		const rowEq = lines[1] ?? "";
		const rowPlus = lines[2] ?? "";
		const rowAt = lines[3] ?? "";
		const rowMinusCmd = lines[4] ?? "";
		const rowWs = lines[5] ?? "";

		assert.ok(rowEq.startsWith("'=CMD('calc');"), `Ожидалась нейтрализация =CMD, получено: ${rowEq}`);
		assert.ok(
			rowEq.includes(`"'=HYPERLINK(""http://evil.example"",""Скидка"")"`),
			`Ожидалось экранирование кавычек и формулы HYPERLINK, получено: ${rowEq}`,
		);
		assert.ok(rowPlus.startsWith("'+1+1;"), `Ожидалась нейтрализация +1+1, получено: ${rowPlus}`);
		assert.ok(rowPlus.includes("'+cmd|"), `Ожидалась нейтрализация +cmd, получено: ${rowPlus}`);
		assert.ok(rowAt.startsWith("'@SUM(1+1)*cmd;"), `Ожидалась нейтрализация @SUM, получено: ${rowAt}`);
		assert.ok(rowMinusCmd.startsWith("'-2+3;"), `Ожидалась нейтрализация -2+3, получено: ${rowMinusCmd}`);
		assert.ok(rowMinusCmd.includes("' -CMD('notepad')"), `Ожидалась нейтрализация пробела перед -, получено: ${rowMinusCmd}`);
		assert.ok(rowWs.includes("'\t=1+1"), `Ожидалась нейтрализация ведущего \\t, получено: ${rowWs}`);
		assert.ok(rowWs.includes(`"'\r+2*3"`), `Ожидалась нейтрализация ведущего \\r, получено: ${rowWs}`);
	});

	it("preserves explicit negative numbers and quotes RFC 4180 delimiters cleanly", () => {
		const catalog: ServiceCatalogItem[] = [
			makeCatalogItem({
				id: "s-num",
				code: "A16.07.010",
				title: 'Коррекция; пломба "Премиум"\nэтап 2',
				basePriceRub: -1500.5,
				priceKopecks: -150_050,
			}),
		];

		const csv = buildCatalogCsvFromServiceItems(catalog);
		const dataLine = csv.replace(/^\uFEFF/, "").split("\r\n")[1] ?? "";

		assert.ok(
			dataLine.includes(`"Коррекция; пломба ""Премиум""\nэтап 2"`),
			"Точка с запятой, кавычки и перенос строки должны быть корректно экранированы",
		);
		assert.ok(
			dataLine.includes(";-1500.5;"),
			"Числовая отрицательная цена -1500.5 должна сохраняться без префикса '",
		);
		assert.equal(escapeCsvCell("-1500.50"), "-1500.50");
		assert.equal(escapeCsvCell(" -1500.50"), " -1500.50");
		assert.equal(escapeCsvCell("=1+1"), "'=1+1");
	});

	it("exportCatalogToCsvDownload always revokes ObjectURL and detaches link even if click throws", async () => {
		const createdBlobs: Blob[] = [];
		const revokedUrls: string[] = [];
		let appended = false;
		let removed = false;

		const fakeLink: {
			href: string;
			download: string;
			parentNode: { removeChild: (node: unknown) => void } | null;
			click: () => void;
		} = {
			href: "",
			download: "",
			parentNode: null,
			click: () => {
				throw new Error("Blocked download in headless test");
			},
		};

		const fakeBody = {
			appendChild: (node: unknown) => {
				appended = node === fakeLink;
				fakeLink.parentNode = fakeBody;
			},
			removeChild: (node: unknown) => {
				if (node === fakeLink) {
					removed = true;
					fakeLink.parentNode = null;
				}
			},
		};

		Reflect.set(globalThis, "document", {
			body: fakeBody,
			createElement: (tag: string) => {
				assert.equal(tag, "a");
				return fakeLink;
			},
		});
		globalThis.URL.createObjectURL = (obj: Blob | MediaSource) => {
			if (obj instanceof Blob) createdBlobs.push(obj);
			return "blob:dente-csv-test-1";
		};
		globalThis.URL.revokeObjectURL = (url: string) => {
			revokedUrls.push(url);
		};

		const catalog = [makeCatalogItem({ title: "=CMD('evil')" })];

		assert.throws(
			() => exportCatalogToCsvDownload(catalog, "Asia/Kamchatka", new Date("2026-12-07T22:30:00.000Z")),
			/Blocked download in headless test/,
		);
		assert.equal(fakeLink.download, "dente_pricelist_2026-12-08.csv");
		assert.equal(appended, true);
		assert.equal(removed, true);
		assert.deepEqual(revokedUrls, ["blob:dente-csv-test-1"]);
		assert.equal(createdBlobs.length, 1);
		const text = await createdBlobs[0]!.text();
		assert.ok(text.includes("'=CMD('evil')"), "Blob должен содержать санитайзнутую строку");
	});

	it("handles empty catalog CSV, category detection fallback, and CSV import edge cases", async () => {
		const emptyCsv = buildCatalogCsvFromServiceItems([]);
		assert.ok(emptyCsv.startsWith("\uFEFF"));
		assert.equal(emptyCsv.replace(/^\uFEFF/, "").split("\r\n").length, 1);

		const mapped = buildModalInitialItems([
			makeCatalogItem({ id: "s-surg", code: "A16.07.001", category: "" as ServiceCatalogItem["category"], title: "Удаление зуба" }),
			makeCatalogItem({ id: "s-ortho", code: "A16.07.006", category: "" as ServiceCatalogItem["category"], title: "Коронка" }),
		]);
		assert.equal(mapped[0]?.category, "surgery");
		assert.equal(mapped[1]?.category, "orthopedics");

		const saved: unknown[][] = [];
		const roundtripCsv = buildCatalogCsvFromServiceItems([
			makeCatalogItem({ id: "rt-1", code: "A16.07.002", title: 'Пломба "Композит"', basePriceRub: 5200, priceKopecks: 520_000 }),
		]);
		const importedCount = await parseAndImportCsvText(roundtripCsv, async (items) => {
			saved.push([...items]);
		});
		assert.equal(importedCount, 1);
		assert.equal(saved.length, 1);

		await assert.rejects(
			() => parseAndImportCsvText("", async () => {}),
			/Файл пуст/,
		);
		await assert.rejects(
			() =>
				parseAndImportCsvText(
					"Код услуги;Наименование;Цена\r\nA16.07.002;Тест;не_число",
					async () => {},
				),
			/Некорректная цена/,
		);
	});

	it("escapes XSS payloads and omits raw 804n codes in printable pricelist HTML", () => {
		const xssClinic = {
			clinicName: '<script>alert("name")</script> & "Клиника"',
			clinicAddress: "<img src=x onerror=alert(1)> 'адрес'",
			clinicPhone: "+7 <script>1</script>",
			clinicLicense: 'ЛО-77 & "123"',
			inn: "<svg onload=alert(2)>",
			ogrn: '"1234567890123"',
			chiefDoctorName: "<b>Иванов</b> & Co",
			effectiveDateRu: "<01.01.2027>",
			isConsumerCornerStand: true,
		};
		const items = buildModalInitialItems([
			makeCatalogItem({
				id: "xss-srv",
				code: "<script>code()</script>",
				title: '<img src=x onerror="alert(3)"> & \'Тест\'',
			}),
		]);
		const html = generatePrintablePricelistHtml(xssClinic, items, "standard");

		assert.equal(html.includes("<script>alert"), false);
		assert.equal(html.includes("<script>code()"), false);
		assert.equal(html.includes("<img src=x onerror"), false);
		assert.equal(html.includes("<svg onload="), false);
		assert.equal(html.includes("<b>Иванов</b>"), false);
		assert.equal(html.toLowerCase().includes("804н"), false);

		assert.ok(html.includes("&lt;script&gt;alert(&quot;name&quot;)&lt;/script&gt; &amp; &quot;Клиника&quot;"));
		assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt; &#39;адрес&#39;"));
		assert.ok(html.includes("&lt;svg onload=alert(2)&gt;"));
		assert.ok(html.includes("&lt;b&gt;Иванов&lt;/b&gt; &amp; Co"));
		assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(3)&quot;&gt; &amp; &#39;Тест&#39;"));
		assert.ok(html.includes("&lt;01.01.2027&gt;"));
	});

	it("leaves missing service codes empty instead of fabricating A16.07.001 / A16.07.002", () => {
		const codelessItems = buildModalInitialItems([
			makeCatalogItem({ id: "no-code-1", code: "", title: "Авторская услуга" }),
			makeCatalogItem({ id: "ws-code-1", code: "   ", title: "Пакетное предложение" }),
		]);
		assert.equal(codelessItems[0]?.code804n, "");
		assert.equal(codelessItems[1]?.code804n, "");

		const diffItems = mapScanItemsToDiffItems([
			{ cleanedTitle: "Консультация", priceRub: 1200 },
			{ cleanedTitle: "Удаление", code804n: "A16.07.001", priceRub: 3500 },
		]);
		assert.equal(diffItems[0]?.code804n, "");
		assert.equal(diffItems[1]?.code804n, "A16.07.001");

		const csv = [
			"Код услуги;Наименование;Цена;Категория",
			";Синус-лифтинг открытый;25000;Хирургия",
			";Сертификат;10000;Прочее",
			"PKG-CUSTOM;Комплексный чекап;5000;Пакет",
		].join("\r\n");
		const parsed = importPricelistFromCsv(csv);
		assert.equal(parsed.validItems.length, 3);
		assert.equal(parsed.validItems[0]?.code804n, "");
		assert.equal(parsed.validItems[1]?.code804n, "");
		assert.equal(parsed.validItems[2]?.code804n, "PKG-CUSTOM");
	});
});

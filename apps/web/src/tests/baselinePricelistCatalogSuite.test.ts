/**
 * apps/web/src/tests/baselinePricelistCatalogSuite.test.ts
 *
 * Семантический тест рекомендованного прейскуранта услуг клиники (34 услуги) и каталога процедур.
 * Соответствует Мандатам 8b (копейка в копейку), 8e (автономия врача), 8x (живой язык без канцелярита) и 8ap (чистый доменный язык).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	SHARED_BASELINE_API_SERVICES,
	SHARED_BASELINE_WEB_SERVICES,
} from "@dental/shared";
import { countLabel } from "../lib/russianPlural";
import {
	BASELINE_PRICELIST_SERVICES,
	CANONICAL_SERVICE_PRESETS,
	type ServicePricelistItem,
} from "../components/catalog/pricelist/servicePricelistPresets";
import { PricesCatalogTable } from "../components/settings/pricesTab/PricesCatalogTable";
import {
	PricesFilterToolbar,
	PricesMoreActionsMenu,
} from "../components/settings/pricesTab/PricesFilterToolbar";

describe("Прейскурант услуг клиники и быстрое наполнение каталога процедур (Мандаты 8b, 8e, 8x, 8ap)", () => {
	it("клиентский пресет содержит ровно 34 уникальные канонические услуги из единого SSOT без дублей", () => {
		assert.equal(BASELINE_PRICELIST_SERVICES.length, 34);
		assert.equal(BASELINE_PRICELIST_SERVICES.length, SHARED_BASELINE_WEB_SERVICES.length);
		assert.equal(BASELINE_PRICELIST_SERVICES.length, SHARED_BASELINE_API_SERVICES.length);
		assert.deepEqual(
			BASELINE_PRICELIST_SERVICES.map((item) => item.code804n),
			SHARED_BASELINE_API_SERVICES.map((item) => item.code),
		);
		assert.deepEqual(
			BASELINE_PRICELIST_SERVICES.map((item) => item.basePriceKopecks),
			SHARED_BASELINE_API_SERVICES.map((item) => item.basePriceKopecks),
		);
		const ids = BASELINE_PRICELIST_SERVICES.map((item) => item.id);
		assert.equal(new Set(ids).size, ids.length, "Обнаружены дублирующиеся id в BASELINE_PRICELIST_SERVICES");
		const codes = BASELINE_PRICELIST_SERVICES.map((item) => item.statutoryCode ?? item.code804n ?? "");
		assert.equal(new Set(codes).size, codes.length, "Обнаружены дублирующиеся коды услуг в BASELINE_PRICELIST_SERVICES");
	});

	it("CANONICAL_SERVICE_PRESETS (50) не содержит дублирующихся id и кодов 804н", () => {
		const ids = CANONICAL_SERVICE_PRESETS.map((item) => item.id);
		const dupIds = ids.filter((id, idx) => ids.indexOf(id) !== idx);
		assert.deepEqual(dupIds, [], `Дублирующиеся id в CANONICAL_SERVICE_PRESETS: ${dupIds.join(", ")}`);

		const codes = CANONICAL_SERVICE_PRESETS.map((item) => item.statutoryCode ?? item.code804n ?? "");
		const dupCodes = codes.filter((code, idx) => codes.indexOf(code) !== idx);
		assert.deepEqual(dupCodes, [], `Дублирующиеся коды в CANONICAL_SERVICE_PRESETS: ${dupCodes.join(", ")}`);
	});

	it("коды и смысл базового прайса Web согласованы с Номенклатурой 804н (нет инверсии и сдвигов)", () => {
		const byCode = new Map(
			BASELINE_PRICELIST_SERVICES.map((item) => [item.statutoryCode ?? item.code804n ?? "", item]),
		);
		const refix = byCode.get("A16.07.049");
		assert.ok(refix, "A16.07.049 должен присутствовать");
		assert.match(refix.statutoryTitle804n ?? "", /повторная фиксация/i);

		const removeFixed = byCode.get("A16.07.053");
		assert.ok(removeFixed, "A16.07.053 должен присутствовать в едином SSOT");
		assert.match(removeFixed.statutoryTitle804n ?? "", /снятие несъёмн/i);
		assert.doesNotMatch(removeFixed.statutoryTitle804n ?? "", /фиксация/i);

		assert.match(byCode.get("A16.07.001.001")?.statutoryTitle804n ?? "", /временного зуба/i);
		assert.match(byCode.get("A16.07.001.002")?.statutoryTitle804n ?? "", /постоянного зуба/i);
		assert.match(byCode.get("A16.07.001.003")?.statutoryTitle804n ?? "", /сложное с разъединением корней/i);
		assert.match(byCode.get("A16.07.024")?.statutoryTitle804n ?? "", /ретинированного/i);
		assert.match(byCode.get("A16.07.006.004")?.statutoryTitle804n ?? "", /на имплантате/i);
		assert.equal(byCode.get("A16.07.006.004")?.basePriceRub, 26000);
		assert.match(byCode.get("A16.07.004.001")?.statutoryTitle804n ?? "", /металлокерамической/i);
		assert.match(byCode.get("A16.07.003")?.statutoryTitle804n ?? "", /вкладками, виниром/i);
		assert.equal(byCode.has("A16.07.003.001"), false, "Канонический код микропротезирования — базовый A16.07.003");
		assert.match(byCode.get("A16.07.002.009")?.statutoryTitle804n ?? "", /временной пломбы/i);
		assert.match(byCode.get("A16.07.091")?.statutoryTitle804n ?? "", /снятие временной пломбы/i);
		assert.match(byCode.get("A16.07.008.001")?.statutoryTitle804n ?? "", /корневого канала зуба пастой/i);
		assert.match(byCode.get("A16.07.002.010")?.statutoryTitle804n ?? "", /I, V, VI класс по Блэку/i);
		assert.match(byCode.get("A16.07.002.011")?.statutoryTitle804n ?? "", /II, III класс по Блэку/i);
		assert.match(byCode.get("A16.07.002.012")?.statutoryTitle804n ?? "", /IV класс по Блэку/i);
		assert.equal(byCode.get("A16.07.030.003")?.basePriceRub, 2000);
		assert.match(byCode.get("A16.30.069")?.statutoryTitle804n ?? "", /снятие послеоперационных швов/i);
		assert.equal(byCode.has("A16.01.008"), false, "A16.01.008 — сшивание кожи, не снятие швов");
		assert.match(byCode.get("A22.07.002")?.statutoryTitle804n ?? "", /ультразвуковое удаление/i);
		assert.match(byCode.get("A16.07.051")?.statutoryTitle804n ?? "", /профессиональная гигиена/i);
		assert.equal(byCode.get("A16.07.051")?.basePriceRub, 4500);
		assert.match(byCode.get("A11.07.012")?.statutoryTitle804n ?? "", /глубокое фторирование/i);
		assert.match(byCode.get("A16.07.055")?.statutoryTitle804n ?? "", /синус-лифтинг/i);
		assert.equal(byCode.get("A16.07.055")?.basePriceRub, 32000);
		assert.match(byCode.get("A06.07.003")?.statutoryTitle804n ?? "", /прицельная внутриротовая контактная рентгенография/i);
		assert.equal(byCode.has("A06.07.012"), false, "Канонический базовый код прицельного снимка в SSOT — A06.07.003");
	});

	it("каждая услуга имеет валидный код медицинской номенклатуры (класс A или B)", () => {
		const statutoryCodeRegex = /^[ABАВ]\d{2}\.\d{2,3}\.\d{3}(\.\d{3})?$/i;
		for (const item of BASELINE_PRICELIST_SERVICES) {
			const code = item.statutoryCode ?? item.code804n ?? "";
			assert.ok(
				statutoryCodeRegex.test(code),
				`Услуга ${item.id} («${item.commercialTitle}») имеет некорректный номенклатурный код: «${code}»`,
			);
		}
	});

	it("цены в рублях и копейках строго согласованы (Мандат 8b: копейка в копейку)", () => {
		for (const item of BASELINE_PRICELIST_SERVICES) {
			const code = item.statutoryCode ?? item.code804n ?? "";
			assert.ok(item.basePriceRub > 0, `Услуга ${code} имеет нулевую или отрицательную цену`);
			assert.equal(
				item.basePriceKopecks,
				Math.round(item.basePriceRub * 100),
				`Услуга ${code} имеет расхождение между ценой в рублях (${item.basePriceRub}) и копейках (${item.basePriceKopecks})`,
			);
		}
	});

	it("все услуги содержат официальное наименование номенклатуры и понятное коммерческое наименование", () => {
		for (const item of BASELINE_PRICELIST_SERVICES) {
			const code = item.statutoryCode ?? item.code804n ?? "";
			const statTitle = item.statutoryTitle ?? item.statutoryTitle804n ?? "";
			assert.ok(statTitle.trim().length > 5, `Пустое номенклатурное название у услуги ${code}`);
			assert.ok(item.commercialTitle.trim().length > 5, `Пустое коммерческое название у услуги ${code}`);
		}
	});

	it("НДС равен 0% с указанием ссылки на пп. 2 п. 2 ст. 149 НК РФ", () => {
		for (const item of BASELINE_PRICELIST_SERVICES) {
			const code = item.statutoryCode ?? item.code804n ?? "";
			assert.equal(item.vatRate, 0);
			assert.ok(
				item.vatExemptionArticle.includes("149"),
				`Услуга ${code} не содержит ссылки на статью 149 НК РФ`,
			);
		}
	});

	it("пресет покрывает ключевые клинические направления: терапия, хирургия, ортопедия, гигиена, консультация, радиовизиография", () => {
		const categories = new Set(BASELINE_PRICELIST_SERVICES.map((s) => s.category));
		assert.ok(categories.has("therapy"), "Отсутствует категория терапия");
		assert.ok(categories.has("surgery"), "Отсутствует категория хирургия");
		assert.ok(categories.has("orthopedics"), "Отсутствует категория ортопедия");
		assert.ok(categories.has("hygiene"), "Отсутствует категория гигиена");
		assert.ok(categories.has("consultation"), "Отсутствует категория консультация");
		assert.ok(categories.has("radiology"), "Отсутствует категория радиовизиография");
	});

	it("PricesCatalogTable и PricesFilterToolbar рендерят кнопку быстрого заполнения стандартного каталога процедур", () => {
		const emptyCatalogHtml = renderToStaticMarkup(
			React.createElement(PricesCatalogTable, {
				groupedCatalog: {},
				categoryLimits: {},
				setCategoryLimits: () => {},
				serviceCategoryLabels: {},
				specialtyLabels: {},
				deletingServiceId: null,
				onEditService: () => {},
				onDeleteService: () => {},
				searchQuery: "",
				selectedCategoryFilter: "all",
				onResetFilters: () => {},
				isSeedingBaseline: false,
				onSeedBaseline: () => {},
				onAddNewService: () => {},
				onOpenScannerDropzone: () => {},
			}),
		);
		assert.equal(
			emptyCatalogHtml.includes('data-testid="pricelist-seed-standard-catalog-btn"'),
			true,
			"В пустом каталоге PricesCatalogTable отсутствует кнопка pricelist-seed-standard-catalog-btn",
		);
		const expectedLabel = countLabel(BASELINE_PRICELIST_SERVICES.length, "услуга", "услуги", "услуг");
		assert.equal(
			emptyCatalogHtml.includes(`Загрузить базовый прайс (${BASELINE_PRICELIST_SERVICES.length})`),
			true,
			`В пустом состоянии каталога должна быть карточка с динамическим количеством (${BASELINE_PRICELIST_SERVICES.length})`,
		);

		const filteredEmptyHtml = renderToStaticMarkup(
			React.createElement(PricesCatalogTable, {
				groupedCatalog: {},
				categoryLimits: {},
				setCategoryLimits: () => {},
				serviceCategoryLabels: {},
				specialtyLabels: {},
				deletingServiceId: null,
				onEditService: () => {},
				onDeleteService: () => {},
				searchQuery: "несуществующая_услуга",
				selectedCategoryFilter: "all",
				onResetFilters: () => {},
				isSeedingBaseline: false,
				onSeedBaseline: () => {},
				onAddNewService: () => {},
				onOpenScannerDropzone: () => {},
			}),
		);
		assert.equal(
			filteredEmptyHtml.includes("По фильтрам ничего не найдено"),
			true,
			"При активном поисковом фильтре должна показываться заглушка сброса фильтров вместо seed-карточки",
		);
		assert.equal(
			filteredEmptyHtml.includes('data-testid="pricelist-seed-standard-catalog-btn"'),
			false,
		);

		const toolbarHtml = renderToStaticMarkup(
			React.createElement(PricesFilterToolbar, {
				selectedCategoryFilter: "all",
				onSelectCategoryFilter: () => {},
				searchQuery: "",
				onSearchChange: () => {},
				isCodesMenuOpen: true,
				setIsCodesMenuOpen: () => {},
				codesMenuRef: { current: null },
				is804nCodesMenuOpen: true,
				setIs804nCodesMenuOpen: () => {},
				codes804nMenuRef: { current: null },
				isSeedingBaseline: false,
				onSeedStandardCatalog: () => {},
				onSeedBaseline804n: () => {},
				onExportCsv: () => {},
				isNativeScannerDropzoneOpen: false,
				onToggleNativeScannerDropzone: () => {},
				onOpenServicePricelistModal: () => {},
				onPrintPricelist: () => {},
				onOpenNewServiceModal: () => {},
			}),
		);
		assert.equal(
			toolbarHtml.includes('data-testid="pricelist-more-actions-btn"'),
			true,
			"PricesFilterToolbar должен рендерить триггер меню «Ещё»",
		);

		const moreMenuHtml = renderToStaticMarkup(
			React.createElement(PricesMoreActionsMenu, {
				isSeedingBaseline: false,
				onClose: () => {},
				onToggleCodesMenu: () => {},
				onToggleNativeScannerDropzone: () => {},
				onExportCsv: () => {},
				onPrint: () => {},
				onOpenBulkAdjust: () => {},
				selectedCount: 0,
				onSeedCatalog: () => {},
			}),
		);
		assert.equal(
			moreMenuHtml.includes('data-testid="pricelist-seed-standard-catalog-btn"'),
			true,
			"Портальное меню PricesMoreActionsMenu должно содержать вторую точку вызова заполнения каталога",
		);
		assert.equal(
			moreMenuHtml.includes(`Базовый прейскурант (${expectedLabel})`),
			true,
			`Меню «Ещё» должно отображать динамическое количество: Базовый прейскурант (${expectedLabel})`,
		);
		assert.equal(moreMenuHtml.includes("30 услуг"), false, "Захардкоженный текст «30 услуг» не должен оставаться в меню");

		const moreMenuBusyHtml = renderToStaticMarkup(
			React.createElement(PricesMoreActionsMenu, {
				isSeedingBaseline: true,
				onClose: () => {},
				onToggleCodesMenu: () => {},
				onToggleNativeScannerDropzone: () => {},
				onExportCsv: () => {},
				onPrint: () => {},
				selectedCount: 0,
				onSeedCatalog: () => {},
			}),
		);
		assert.equal(moreMenuBusyHtml.includes("Наполняем"), true);
		assert.equal(moreMenuBusyHtml.includes("..."), false);
	});
});

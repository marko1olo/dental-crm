import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	CATEGORY_TABS,
	detectCategoryByTitleKeywords,
	QUICK_CLINICAL_CHIPS,
} from "../components/settings/pricelistEditorHelpers";
import { PriceImportModal } from "../components/settings/pricesTab/PriceImportModal";
import { PricesFilterToolbar } from "../components/settings/pricesTab/PricesFilterToolbar";

function renderToolbar(isCodesMenuOpen = false): string {
	return renderToStaticMarkup(
		createElement(PricesFilterToolbar, {
			selectedCategoryFilter: "all",
			onSelectCategoryFilter: () => {},
			searchQuery: "",
			onSearchChange: () => {},
			isCodesMenuOpen,
			setIsCodesMenuOpen: () => {},
			codesMenuRef: { current: null },
			is804nCodesMenuOpen: false,
			setIs804nCodesMenuOpen: () => {},
			codes804nMenuRef: { current: null },
			isSeedingBaseline: false,
			onSeedStandardCatalog: () => {},
			onExportCsv: () => {},
			isNativeScannerDropzoneOpen: false,
			onToggleNativeScannerDropzone: () => {},
			onOpenServicePricelistModal: () => {},
			onPrintPricelist: () => {},
			onOpenNewServiceModal: () => {},
		}),
	);
}

function renderImportModal(scannerMode: "file" | "text"): string {
	return renderToStaticMarkup(
		createElement(PriceImportModal, {
			isDropzoneOpen: true,
			onCloseDropzone: () => {},
			scannerMode,
			setScannerMode: () => {},
			scannerDragOver: false,
			setScannerDragOver: () => {},
			scannerFile: {
				name: "clinic_pricelist.xlsx",
				size: 4096,
				base64: "dGVzdA==",
			},
			scannerText: "Пломба световая 4500",
			setScannerText: () => {},
			scannerCollisionStrategy: "update_existing",
			setScannerCollisionStrategy: () => {},
			isScanningPricelist: false,
			scannerError: null,
			nativeFileInputRef: { current: null },
			onProcessScannerFile: () => {},
			onRunScannerRequest: () => {},
			isMappingDiffOpen: false,
			onCloseMappingDiff: () => {},
			mappingDiffItems: [],
			setMappingDiffItems: () => {},
			handleCommitPricelistDiff: async () => {},
			isCommittingImport: false,
			existingCatalogReferences: [],
			onDirectFlatImport: () => {},
		}),
	);
}

describe("Red Team: Pricelist Humanization, Zero-Barrier Flat Import & UI Invariants", () => {
	it("1. PricesFilterToolbar renders quick clinical chips dropdown cleanly when open", () => {
		const html = renderToolbar(true);
		assert.equal(html.includes('role="menu"'), true);
		assert.equal(html.includes("Быстрый выбор процедур"), true);
		assert.equal(html.includes("Лечение кариеса"), true);
		assert.equal(html.includes('data-testid="pricelist-more-actions-btn"'), true);
	});

	it("2. Mandate 8x: Extermination of Soviet '804н' from visible UI buttons and headings", () => {
		const toolbarHtml = renderToolbar(false);
		assert.equal(toolbarHtml.includes(">Справочник 804н<"), false);
		assert.equal(toolbarHtml.includes("804н"), false);
		assert.equal(toolbarHtml.includes("Импорт, экспорт, печать, индексация и справочник процедур"), true);

		const importHtml = renderImportModal("file");
		assert.equal(importHtml.includes("Импорт прейскуранта 804н"), false);
		assert.equal(importHtml.includes("Импорт прейскуранта клиники"), true);
	});

	it("3. Mandate 8n: Zero-Barrier Flat Import offers direct commit buttons in file and text modes", () => {
		const fileHtml = renderImportModal("file");
		assert.equal(fileHtml.includes('data-testid="btn-flat-import-commit"'), true);
		assert.equal(fileHtml.includes("Импортировать в каталог"), true);

		const textHtml = renderImportModal("text");
		assert.equal(textHtml.includes('data-testid="btn-flat-text-commit"'), true);
		assert.equal(textHtml.includes("Импортировать в каталог"), true);
	});

	it("4. Smart Keyword Auto-Categorization correctly maps flat service titles without manual classification", () => {
		assert.equal(detectCategoryByTitleKeywords("Восстановление зуба пломбой световой Filtek"), "therapy");
		assert.equal(detectCategoryByTitleKeywords("Лечение глубокого кариеса"), "therapy");
		assert.equal(detectCategoryByTitleKeywords("Эндодонтическая обработка 3 каналов"), "therapy");

		assert.equal(detectCategoryByTitleKeywords("Сложное удаление ретенированного зуба"), "surgery");
		assert.equal(detectCategoryByTitleKeywords("Установка дентального имплантата Straumann"), "surgery");
		assert.equal(detectCategoryByTitleKeywords("Открытый синус-лифтинг с костной пластикой"), "surgery");

		assert.equal(detectCategoryByTitleKeywords("Коронка из диоксида циркония на каркасе"), "prosthetics");
		assert.equal(detectCategoryByTitleKeywords("Керамический винир E-max"), "prosthetics");
		assert.equal(detectCategoryByTitleKeywords("Снятие двухслойного силиконового слепка"), "prosthetics");

		assert.equal(detectCategoryByTitleKeywords("Комплексная гигиеническая чистка Air-Flow"), "hygiene");
		assert.equal(detectCategoryByTitleKeywords("Ультразвуковое снятие наддесневых отложений"), "hygiene");
		assert.equal(detectCategoryByTitleKeywords("Клиническое отбеливание зубов Zoom 4"), "hygiene");

		assert.equal(detectCategoryByTitleKeywords("Фиксация металлической брекет-системы Damon"), "orthodontics");
		assert.equal(detectCategoryByTitleKeywords("Изготовление элайнеров FlexiLigner"), "orthodontics");

		assert.equal(detectCategoryByTitleKeywords("Компьютерная томография двух челюстей (КЛКТ)"), "imaging");
		assert.equal(detectCategoryByTitleKeywords("Прицельный визиографический снимок"), "imaging");
		assert.equal(detectCategoryByTitleKeywords("Первичная консультация врача-стоматолога"), "consultation");
	});

	it("5. Quick Clinical Chips use natural doctor terminology instead of Soviet bureaucratic codes", () => {
		assert.equal(QUICK_CLINICAL_CHIPS.length >= 8, true);
		const cariesChip = QUICK_CLINICAL_CHIPS.find((c) => c.code === "A16.07.002");
		assert.ok(cariesChip);
		assert.equal(cariesChip?.label, "Лечение кариеса");

		const crownChip = QUICK_CLINICAL_CHIPS.find((c) => c.code === "A16.07.004");
		assert.ok(crownChip);
		assert.equal(crownChip?.label, "Коронка");

		const surgeryChip = QUICK_CLINICAL_CHIPS.find((c) => c.code === "A16.07.001");
		assert.ok(surgeryChip);
		assert.equal(surgeryChip?.label, "Удаление зуба");
	});

	it("6. UI Standards: Toolbar strictly maintains 1 compact desktop row (sm:h-11) and exactly 1 Primary CTA in header", () => {
		const toolbarHtml = renderToolbar(false);
		assert.equal(toolbarHtml.includes("sm:h-11"), true);
		assert.equal(toolbarHtml.includes("sm:flex-nowrap"), true);
		assert.equal(toolbarHtml.includes('data-testid="btn-add-service-catalog"'), true);
		assert.equal(CATEGORY_TABS.length >= 7, true);
	});
});

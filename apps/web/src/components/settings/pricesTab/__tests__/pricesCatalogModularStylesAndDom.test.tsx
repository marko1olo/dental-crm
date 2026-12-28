import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { countLabel } from "../../../../lib/russianPlural";
import { BASELINE_PRICELIST_SERVICES } from "../../../catalog/pricelist/servicePricelistPresets";
import { PriceItemEditModal } from "../PriceItemEditModal";
import { PricesCatalogTable } from "../PricesCatalogTable";
import { PricesFilterToolbar, PricesMoreActionsMenu } from "../PricesFilterToolbar";
import type { ServiceEditFormData } from "../types";

const expect = (actual: string) => ({
	toContain: (expected: string) => {
		assert.ok(
			actual.includes(expected),
			`Expected markup to contain ${JSON.stringify(expected)}`,
		);
	},
	toMatch: (regex: RegExp) => {
		assert.match(actual, regex);
	},
});

describe("PricesCatalog Filtered Empty State & Search Recovery", () => {
	it("renders filtered empty state when search query matches zero services", () => {
		const html = renderToString(
			<PricesCatalogTable
				groupedCatalog={{}}
				categoryLimits={{}}
				setCategoryLimits={() => {}}
				serviceCategoryLabels={{}}
				specialtyLabels={{}}
				deletingServiceId={null}
				onEditService={() => {}}
				onDeleteService={() => {}}
				searchQuery="несуществующая-процедура"
				selectedCategoryFilter="all"
				onResetFilters={() => {}}
				isSeedingBaseline={false}
				onSeedBaseline={() => {}}
				onAddNewService={() => {}}
				onOpenScannerDropzone={() => {}}
			/>,
		);

		expect(html).toContain("По фильтрам ничего не найдено");
	});

	it("marks selected category filter chip cleanly in PricesFilterToolbar", () => {
		const html = renderToString(
			<PricesFilterToolbar
				selectedCategoryFilter="therapy"
				onSelectCategoryFilter={() => {}}
				searchQuery=""
				onSearchChange={() => {}}
				isCodesMenuOpen={true}
				isSeedingBaseline={false}
				onExportCsv={() => {}}
				isNativeScannerDropzoneOpen={false}
				onToggleNativeScannerDropzone={() => {}}
				onOpenServicePricelistModal={() => {}}
				onOpenNewServiceModal={() => {}}
			/>,
		);

		expect(html).toContain("Терапия");
		expect(html).toContain("Быстрый выбор процедур");
		expect(html).toContain("pricelist-more-actions-btn");
	});
});

describe("PricesFilterToolbar — Clinical Language & Apple HIG (Mandates 8x, 8ap, HIG)", () => {
	it("renders quick filter chips and search toolbar without bureaucratic 804n jargon in UI", () => {
		const html = renderToString(
			<PricesFilterToolbar
				selectedCategoryFilter="all"
				onSelectCategoryFilter={() => {}}
				searchQuery=""
				onSearchChange={() => {}}
				isCodesMenuOpen={false}
				isSeedingBaseline={false}
				onExportCsv={() => {}}
				isNativeScannerDropzoneOpen={false}
				onToggleNativeScannerDropzone={() => {}}
				onOpenServicePricelistModal={() => {}}
				onOpenNewServiceModal={() => {}}
			/>,
		);

		// Category quick chips (Apple HIG)
		expect(html).toContain("Все");
		expect(html).toContain("Терапия");
		expect(html).toContain("Хирургия");
		expect(html).toContain("Ортопедия");

		// Action buttons with clean clinical Russian (no raw 804n in button text)
		expect(html).toContain("Добавить услугу");
		expect(html).toContain("Ещё");
		assert.equal(html.includes("804н"), false);

		// Search input placeholder
		expect(html).toContain("Услуга или код, например A11.07");

		// Portalized secondary actions menu content
		const menuHtml = renderToString(
			<PricesMoreActionsMenu
				isSeedingBaseline={false}
				onClose={() => {}}
				onToggleCodesMenu={() => {}}
				onToggleNativeScannerDropzone={() => {}}
				onExportCsv={() => {}}
				onPrint={() => {}}
				onOpenBulkAdjust={() => {}}
				selectedCount={0}
				onSeedCatalog={() => {}}
			/>,
		);
		const expectedLabel = countLabel(BASELINE_PRICELIST_SERVICES.length, "услуга", "услуги", "услуг");
		expect(menuHtml).toContain("Печать прейскуранта (А4)");
		expect(menuHtml).toContain("Экспорт в CSV");
		expect(menuHtml).toContain("Справочник типовых услуг");
		expect(menuHtml).toContain(`Базовый прайс (${expectedLabel})`);
	});
});

describe("PricesCatalogTable — Render and Empty States", () => {
	it("renders empty state with seed standard catalog CTA when catalog is empty", () => {
		const html = renderToString(
			<PricesCatalogTable
				groupedCatalog={{}}
				categoryLimits={{}}
				setCategoryLimits={() => {}}
				serviceCategoryLabels={{}}
				specialtyLabels={{}}
				deletingServiceId={null}
				onEditService={() => {}}
				onDeleteService={() => {}}
				searchQuery=""
				selectedCategoryFilter="all"
				onResetFilters={() => {}}
				isSeedingBaseline={false}
				onSeedBaseline={() => {}}
				onAddNewService={() => {}}
				onOpenScannerDropzone={() => {}}
			/>,
		);

		const expectedLabel = countLabel(BASELINE_PRICELIST_SERVICES.length, "услуга", "услуги", "услуг");
		expect(html).toContain("Каталог услуг пуст");
		expect(html).toContain("pricelist-seed-standard-catalog-btn");
		expect(html).toContain(`Заполнить базовый прейскурант (${expectedLabel})`);
	});

	it("renders grouped services with tabular prices and action buttons", () => {
		const mockCatalog: Parameters<typeof PricesCatalogTable>[0]["groupedCatalog"] = {
			therapy: [
				{
					id: "srv-1",
					organizationId: "org-1",
					title: "Лечение кариеса",
					code: "A16.07.002",
					category: "therapy",
					basePriceRub: 3500,
					specialty: "therapist",
					durationMinutes: 45,
					isActive: true,
					active: true,
					aliases: [],
				} as Parameters<typeof PricesCatalogTable>[0]["groupedCatalog"][string][number],
			],
		};

		const html = renderToString(
			<PricesCatalogTable
				groupedCatalog={mockCatalog}
				categoryLimits={{}}
				setCategoryLimits={() => {}}
				serviceCategoryLabels={{ therapy: "Терапевтическая стоматология" }}
				specialtyLabels={{ therapist: "Терапевт" }}
				deletingServiceId={null}
				onEditService={() => {}}
				onDeleteService={() => {}}
				searchQuery=""
				selectedCategoryFilter="all"
				onResetFilters={() => {}}
				isSeedingBaseline={false}
				onSeedBaseline={() => {}}
				onAddNewService={() => {}}
				onOpenScannerDropzone={() => {}}
			/>,
		);

		expect(html).toContain("Лечение кариеса");
		expect(html).toContain("A16.07.002");
		expect(html).toMatch(/3[\s\u00A0]500/);
	});
});

describe("PriceItemEditModal — Single Source of Truth Form", () => {
	it("renders modal form with inputs for service title, code and price in rubles", () => {
		const formState: ServiceEditFormData = {
			title: "Профессиональная гигиена полости рта",
			code: "ГИГ-01",
			catalogCode: "A16.07.051",
			category: "hygiene",
			specialty: "hygienist",
			basePriceRub: 4500,
			materialsCostRub: 350,
			durationMinutes: 60,
			taxDeductible: true,
			vatRate: "vat_exempt",
			active: true,
		};

		const html = renderToString(
			<PriceItemEditModal
				isOpen={true}
				isNew={false}
				editServiceForm={formState}
				setEditServiceForm={() => {}}
				priceRubInput="4500"
				setPriceRubInput={() => {}}
				priceProblem={null}
				setPriceProblem={() => {}}
				isSaving={false}
				serviceCategoryLabels={{ hygiene: "Гигиена" }}
				specialtyLabels={{ hygienist: "Гигиенист" }}
				onClose={() => {}}
				onSave={() => {}}
			/>,
		);

		expect(html).toContain("Редактировать услугу");
		expect(html).toContain("Профессиональная гигиена полости рта");
		expect(html).toContain("ГИГ-01");
		expect(html).toContain("4500");
		expect(html).toContain("Сохранить");
	});
});

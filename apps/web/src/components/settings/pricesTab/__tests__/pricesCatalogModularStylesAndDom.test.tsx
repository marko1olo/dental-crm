import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { countLabel } from "../../../../lib/russianPlural";
import { createComponentRunner, extractReactTreeText } from "../../../../tests/helpers/reactHookTestRunner";
import { BASELINE_PRICELIST_SERVICES } from "../../../catalog/pricelist/servicePricelistPresets";
import { PriceItemEditModal } from "../PriceItemEditModal";
import { PricesCatalogTable } from "../PricesCatalogTable";
import { PricesFilterToolbar, PricesMoreActionsMenu } from "../PricesFilterToolbar";
import type { ServiceEditFormData } from "../types";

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

		assert.ok(html.includes("По фильтрам ничего не найдено"));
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

		assert.ok(html.includes("Терапия"));
		assert.ok(html.includes("pricelist-more-actions-btn"));

		// DenteDropdownMenu renders via createPortal(..., document.body); verify it mounted through createComponentRunner
		const prevWindow = globalThis.window;
		const prevDocument = globalThis.document;
		const prevNode = globalThis.Node;
		let selectedQuery = "";
		try {
			Object.defineProperty(globalThis, "Node", { value: class FakeNode {}, configurable: true, writable: true });
			Object.defineProperty(globalThis, "window", {
				value: {
					innerWidth: 1440,
					innerHeight: 900,
					matchMedia: () => ({ matches: false }),
					addEventListener: () => {},
					removeEventListener: () => {},
				},
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "document", {
				value: {
					nodeType: 9,
					documentElement: { classList: { contains: () => false } },
					body: { nodeType: 1 },
					addEventListener: () => {},
					removeEventListener: () => {},
				},
				configurable: true,
				writable: true,
			});

			const runner = createComponentRunner((props: { open: boolean }) => (
				<PricesFilterToolbar
					selectedCategoryFilter="therapy"
					onSelectCategoryFilter={() => {}}
					searchQuery=""
					onSearchChange={(q) => {
						selectedQuery = q;
					}}
					isCodesMenuOpen={props.open}
					isSeedingBaseline={false}
					onExportCsv={() => {}}
					isNativeScannerDropzoneOpen={false}
					onToggleNativeScannerDropzone={() => {}}
					onOpenServicePricelistModal={() => {}}
					onOpenNewServiceModal={() => {}}
				/>
			));
			runner.render({ open: false });
			const wrap = runner.findAll(
				(el) => el.type === "div" && el.props.className === "inline-flex items-center",
			)[0];
			assert.ok(wrap, "DenteDropdownMenu trigger wrapper must mount");
			const wrapRef = wrap.props.ref as { current: unknown };
			wrapRef.current = {
				getBoundingClientRect: () => ({ top: 100, bottom: 136, left: 900, right: 980 }),
				closest: () => null,
			};
			runner.rerender({ open: true });
			const menu = runner.findByTestId("pricelist-quick-codes-menu");
			assert.ok(menu, "Portalized quick codes menu must mount when isCodesMenuOpen=true");
			assert.ok(extractReactTreeText(menu).includes("Быстрый выбор процедур"));
			const firstMenuItem = runner.findAll((el) => el.props.role === "menuitem")[0];
			assert.ok(firstMenuItem, "Quick codes menu must expose at least one selectable procedure");
			const onClick = firstMenuItem.props.onClick;
			assert.equal(typeof onClick, "function");
			Reflect.apply(onClick, undefined, [{ stopPropagation: () => {}, preventDefault: () => {} }]);
			assert.ok(selectedQuery.length > 0, "Selecting a quick procedure chip must invoke onSearchChange");
			runner.unmount();
		} finally {
			Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true });
			Object.defineProperty(globalThis, "document", { value: prevDocument, configurable: true, writable: true });
			Object.defineProperty(globalThis, "Node", { value: prevNode, configurable: true, writable: true });
		}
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
		assert.ok(html.includes("Все"));
		assert.ok(html.includes("Терапия"));
		assert.ok(html.includes("Хирургия"));
		assert.ok(html.includes("Ортопедия"));

		// Action buttons with clean clinical Russian (no raw 804n in button text)
		assert.ok(html.includes("Добавить услугу"));
		assert.ok(html.includes("Ещё"));
		assert.equal(html.includes("804н"), false);

		// Search input placeholder without raw A11.07 code
		assert.ok(html.includes("Название услуги или код, например «Чистка»"));
		assert.equal(html.includes("A11.07"), false);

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
		assert.ok(menuHtml.includes("Печать прейскуранта (А4)"));
		assert.ok(menuHtml.includes("Экспорт в CSV"));
		assert.ok(menuHtml.includes("Справочник типовых услуг"));
		assert.ok(menuHtml.includes(`Базовый прейскурант (${expectedLabel})`));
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
		assert.ok(html.includes("Прейскурант пока пуст"));
		assert.ok(html.includes("pricelist-seed-standard-catalog-btn"));
		assert.ok(html.includes(`Загрузить ${BASELINE_PRICELIST_SERVICES.length} базовые услуги`));
		assert.ok(html.includes("Соберите прейскурант из 34 услуг с ценами"));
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

		assert.ok(html.includes("Лечение кариеса"));
		assert.ok(html.includes("A16.07.002"));
		assert.match(html, /3[\s\u00A0]500/);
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

		assert.ok(html.includes("Редактировать услугу"));
		assert.ok(html.includes("Профессиональная гигиена полости рта"));
		assert.ok(html.includes("ГИГ-01"));
		assert.ok(html.includes("4500"));
		assert.ok(html.includes("Сохранить"));
	});
});

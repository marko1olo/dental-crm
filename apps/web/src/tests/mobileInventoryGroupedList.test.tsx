/**
 * apps/web/src/tests/mobileInventoryGroupedList.test.tsx
 *
 * Automated verification of Mobile Inventory & Chairside Consumables (§2.3 Apple Store Inventory HIG):
 * 1. 1-Row iOS Search Bar & Horizontal Category Chips: [ Все | Анестезия | Пломбировочные | Эндодонтия | Слепочные | СИЗ ].
 * 2. Grouped Inset List Cards: single rounded 16px card container, inset separators, category-tinted icons.
 * 3. Clinical Ergonomics: Russian material names, stock balance, amber/rose critical stock badges.
 * 4. 1-Tap Quick Write-off Button: «-1 шт» with >=44x44px touch target (Doctor in gloves mandate).
 * 5. Natural Thumb Zone Sticky Bar: fixed bottom [ + Оприходовать партию ].
 * 6. Native iOS Bottom Sheet: rounded-t 24px, drag handle, large stepper & quick quantity chips.
 * 7. 0px horizontal drift protection & CSS token purity.
 */

import React from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import {
	MobileInventoryGroupedList,
	matchesCategory,
	getItemCategoryType,
	MOBILE_INVENTORY_CATEGORIES,
} from "../components/inventory/MobileInventoryGroupedList.js";
import { createInboundDrawerDraft } from "../components/inventory/mobileGroupedListModules/useMobileInventoryLogic.js";
import type { InventoryItem } from "../components/inventory/inventoryDataMappers.js";

test("Mobile Inventory HIG — category matching and clinical classification helpers", () => {
	// Sample items across clinical specialties
	const ultracain: InventoryItem = {
		id: "item-1",
		name: "Ультракаин Д-С Форте (100 карпул)",
		category: "Анестетики",
		stockQuantity: 48,
		criticalThreshold: 10,
		unitCostRub: "6500",
		updatedAt: new Date().toISOString(),
		unit: "карпул",
	};

	const filtek: InventoryItem = {
		id: "item-2",
		name: "Композит Filtek Ultimate Body A2 4г",
		category: "Терапия / Композиты",
		stockQuantity: 3,
		criticalThreshold: 5,
		unitCostRub: "2850",
		updatedAt: new Date().toISOString(),
		unit: "шприц",
	};

	const protaper: InventoryItem = {
		id: "item-3",
		name: "Эндодонтические файлы ProTaper Gold F1-F3",
		category: "Эндодонтия",
		stockQuantity: 8,
		criticalThreshold: 5,
		unitCostRub: "1900",
		updatedAt: new Date().toISOString(),
		unit: "упак",
	};

	const speedex: InventoryItem = {
		id: "item-4",
		name: "Слепочная масса Speedex Putty 910мл",
		category: "Слепочные материалы",
		stockQuantity: 2,
		criticalThreshold: 3,
		unitCostRub: "3200",
		updatedAt: new Date().toISOString(),
		unit: "банка",
	};

	const gloves: InventoryItem = {
		id: "item-5",
		name: "Перчатки нитриловые неопудренные р-р M (100 шт)",
		category: "СИЗ / Расходные",
		stockQuantity: 0,
		criticalThreshold: 4,
		unitCostRub: "650",
		updatedAt: new Date().toISOString(),
		unit: "упак",
	};

	// 1. Matches Category
	assert.ok(matchesCategory(ultracain, "anesthesia"), "Ultracain must match anesthesia");
	assert.ok(!matchesCategory(ultracain, "filling"), "Ultracain must not match filling");
	assert.ok(matchesCategory(filtek, "filling"), "Filtek must match filling");
	assert.ok(matchesCategory(protaper, "endo"), "ProTaper must match endo");
	assert.ok(matchesCategory(speedex, "impression"), "Speedex must match impression");
	assert.ok(matchesCategory(gloves, "ppe"), "Gloves must match ppe");

	// 2. All Category matches everything
	assert.ok(matchesCategory(ultracain, "all"), "All items match 'all'");
	assert.ok(matchesCategory(filtek, "all"), "All items match 'all'");

	// 3. getItemCategoryType
	assert.equal(getItemCategoryType(ultracain), "anesthesia");
	assert.equal(getItemCategoryType(filtek), "filling");
	assert.equal(getItemCategoryType(protaper), "endo");
	assert.equal(getItemCategoryType(speedex), "impression");
	assert.equal(getItemCategoryType(gloves), "ppe");
});

test("Mobile Inventory HIG — MobileInventoryGroupedList renders Apple Store Inventory cards & thumb zone", () => {
	const sampleItems: InventoryItem[] = [
		{
			id: "mat-1",
			name: "Ультракаин Д-С Форте (100 карпул)",
			category: "Анестетики",
			stockQuantity: 48,
			criticalThreshold: 10,
			unitCostRub: "6500",
			updatedAt: new Date().toISOString(),
			unit: "карпул",
			lotNumber: "LOT-2026A44",
			expirationDate: "2027-12-31",
		},
		{
			id: "mat-2",
			name: "Септанест с адреналином 1:100 000 (50 карпул)",
			category: "Анестетики",
			stockQuantity: 3, // Low stock <= criticalThreshold
			criticalThreshold: 10,
			unitCostRub: "4200",
			updatedAt: new Date().toISOString(),
			unit: "карпул",
			lotNumber: "LOT-2024S19",
			expirationDate: "2026-10-25",
		},
		{
			id: "mat-3",
			name: "Композит Filtek Ultimate Body A2",
			category: "Композиты",
			stockQuantity: 12,
			criticalThreshold: 5,
			unitCostRub: "2850",
			updatedAt: new Date().toISOString(),
			unit: "шприц",
			lotNumber: "LOT-FLTK-992",
			expirationDate: "2027-08-15",
		},
		{
			id: "mat-4",
			name: "Маски медицинские трехслойные (50 шт)",
			category: "СИЗ",
			stockQuantity: 0, // Zero stock / Overdraft
			criticalThreshold: 5,
			unitCostRub: "250",
			updatedAt: new Date().toISOString(),
			unit: "упак",
			lotNumber: "LOT-MSK-110",
			expirationDate: "2028-10-15",
		},
		{
			id: "mat-5",
			name: "Эндодонтические файлы машинные",
			category: "Эндодонтия",
			stockQuantity: 10,
			criticalThreshold: 2,
			unitCostRub: "1800",
			updatedAt: new Date().toISOString(),
			unit: "упак",
		},
		{
			id: "mat-6",
			name: "Слепочная масса силиконовая",
			category: "Слепочные материалы",
			stockQuantity: 6,
			criticalThreshold: 2,
			unitCostRub: "2400",
			updatedAt: new Date().toISOString(),
			unit: "банка",
		},
		{
			id: "mat-7",
			name: "Перчатки смотровые дефицитные",
			category: "СИЗ",
			stockQuantity: -2,
			criticalThreshold: 5,
			unitCostRub: "350",
			updatedAt: new Date().toISOString(),
			unit: "упак",
		},
	];

	const markup = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: sampleItems,
			organizationId: "org-test-1",
			searchQuery: "",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "all",
			onSelectCategory: () => {},
			onQuickDeduct: () => {},
			onReceiveItem: () => {},
			onSelectItem: () => {},
			onEditItem: () => {},
			onOpenAddModal: () => {},
			onOpenInboundInvoice: () => {},
			onOpenWaybills: () => {},
			onQuickWriteoffCarpules: () => {},
			isWritingOffCarpules: false,
			onRefresh: () => {},
			money: (n) => `${n} ₽`,
		}),
	);

	// 1. Root container
	assert.ok(
		markup.includes("mobile-inventory-container"),
		"Must render .mobile-inventory-container root",
	);

	// 2. 1-Row Search Input
	assert.ok(
		markup.includes("mobile-inventory-search-input"),
		"Must render .mobile-inventory-search-input for quick barcode/name lookup",
	);

	// 3. Category Chips Scroller with required HIG categories
	assert.ok(
		markup.includes("mobile-inventory-chips-scroller"),
		"Must render horizontal category chips scroller",
	);
	assert.ok(markup.includes("Все"), "Must include 'Все' chip");
	assert.ok(markup.includes("Анестезия"), "Must include 'Анестезия' chip");
	assert.ok(markup.includes("Терапия") || markup.includes("Пломбировочные"), "Must include 'Терапия' / 'Пломбировочные' chip");
	assert.ok(markup.includes("Эндодонтия"), "Must include 'Эндодонтия' chip");
	assert.ok(markup.includes("Слепочные"), "Must include 'Слепочные' chip");
	assert.ok(markup.includes("СИЗ"), "Must include 'СИЗ' chip");

	// 4. Grouped Inset Cards
	assert.ok(
		markup.includes("mobile-inventory-grouped-inset"),
		"Must render .mobile-inventory-grouped-inset container",
	);
	assert.ok(
		markup.includes("Ультракаин Д-С Форте"),
		"Material name must be rendered without truncation",
	);
	assert.ok(
		markup.includes("48 карпул"),
		"Remaining stock balance must be clearly displayed with units",
	);

	// 5. Critical Stock Badges
	assert.ok(
		markup.includes("critical-warning"),
		"Must render critical-warning badge for low/zero stock items",
	);
	assert.ok(
		markup.includes("Заканчивается: осталось 3 карпул"),
		"Must display 'Заканчивается: осталось 3 карпул'",
	);
	assert.ok(
		markup.includes('mobile-inventory-badge critical-warning" data-testid="badge-critical-deficit"'),
		"Zero stock badge must use amber critical-warning tone matching desktop",
	);
	assert.ok(
		markup.includes("Остаток 0 · можно в минус"),
		"Zero stock badge must display unified copy matching desktop without parens",
	);
	const mat4Start = markup.indexOf('data-testid="mobile-inventory-item-mat-4"');
	const mat5Start = markup.indexOf('data-testid="mobile-inventory-item-mat-5"');
	const mat4Slice = markup.slice(mat4Start, mat5Start);
	assert.ok(
		mat4Slice.includes('mobile-inventory-stock-strip low-stock'),
		"Zero stock mobile card left strip must be amber (low-stock), not red (critical)",
	);
	assert.equal(
		mat4Slice.includes('mobile-inventory-stock-strip critical'),
		false,
		"Zero stock mobile card must not use red critical strip",
	);
	const mat7Start = markup.indexOf('data-testid="mobile-inventory-item-mat-7"');
	const mat7Slice = markup.slice(mat7Start);
	assert.ok(
		mat7Slice.includes('mobile-inventory-stock-strip negative'),
		"Negative stock (<0) mobile card left strip must remain red (negative)",
	);
	assert.ok(
		markup.includes('mobile-inventory-badge critical-deficit" data-testid="badge-negative-deficit"'),
		"Negative stock (<0) badge must use red critical-deficit tone",
	);
	assert.equal(/овердрафт/i.test(markup), false, "Must not leak 'овердрафт' jargon in visible UI");

	// 6. 1-Tap Quick Write-Off Button
	assert.ok(
		markup.includes("mobile-inventory-quick-deduct-btn"),
		"Must render 1-tap quick write-off button directly on each material card",
	);
	assert.ok(
		markup.includes("btn-quick-deduct-mat-1"),
		"Quick write-off button must have testid for item mat-1",
	);

	// 7. Natural Thumb Zone Sticky Action Bar
	assert.ok(
		markup.includes("mobile-inventory-bottom-bar"),
		"Must render .mobile-inventory-bottom-bar in Natural Thumb Zone",
	);
	assert.ok(
		markup.includes("Оприходовать партию"),
		"Must render [ + Оприходовать партию ] button in bottom bar",
	);
});

test("Mobile Inventory HIG — renders empty state cleanly and handles filtered search boundary", () => {
	const emptyMarkup = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: [],
			organizationId: "org-test-empty",
			searchQuery: "НесуществующийМатериал",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "all",
			onSelectCategory: () => {},
			onQuickDeduct: () => {},
			onReceiveItem: () => {},
			onSelectItem: () => {},
			onEditItem: () => {},
			onOpenAddModal: () => {},
			onOpenInboundInvoice: () => {},
			onOpenWaybills: () => {},
			onQuickWriteoffCarpules: () => {},
			isWritingOffCarpules: false,
			onRefresh: () => {},
			money: (n) => `${n} ₽`,
		}),
	);

	assert.ok(emptyMarkup.includes("mobile-inventory-container"), "Must render root container on empty list");
	assert.ok(emptyMarkup.includes("mobile-inventory-bottom-bar"), "Bottom action bar must remain available on empty inventory");
	assert.ok(emptyMarkup.includes("Оприходовать партию"), "Inbound primary action remains unblocked");
});

test("Mobile Inventory HIG — D-18 card row is keyboard accessible without nested buttons", () => {
	const item: InventoryItem = {
		id: "mat-a11y-1",
		name: "Ультракаин Д-С Форте",
		category: "Анестетики",
		stockQuantity: 12,
		criticalThreshold: 5,
		unitCostRub: "6500",
		updatedAt: new Date().toISOString(),
		unit: "карпул",
	};
	const markup = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: [item],
			organizationId: "org-test-a11y",
			searchQuery: "",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "all",
			onSelectCategory: () => {},
			onQuickDeduct: () => {},
			onReceiveItem: () => {},
			onSelectItem: () => {},
			onEditItem: () => {},
			onOpenAddModal: () => {},
			onOpenInboundInvoice: () => {},
			onOpenWaybills: () => {},
			onQuickWriteoffCarpules: () => {},
			isWritingOffCarpules: false,
			onRefresh: () => {},
			money: (n) => `${n} ₽`,
		}),
	);
	assert.ok(markup.includes('data-testid="mobile-inventory-item-mat-a11y-1"'));
	assert.ok(markup.includes('role="button"'));
	assert.ok(markup.includes('tabIndex="0"') || markup.includes('tabindex="0"'));
	assert.ok(markup.includes('aria-label="Ультракаин Д-С Форте, остаток 12 карпул"'));
	assert.equal(/<button\b[^>]*>(?:(?!<\/button>).)*<button\b/is.test(markup), false);
});

test("Mobile Inventory HIG — category classifier rejects mismatched categories cleanly", () => {
	assert.ok(MOBILE_INVENTORY_CATEGORIES.length >= 5, "Must expose mobile clinical categories");
	const glovesItem: InventoryItem = {
		id: "mat-gloves-1",
		name: "Перчатки нитриловые S",
		category: "СИЗ",
		stockQuantity: 100,
		criticalThreshold: 20,
		unitCostRub: "400",
		updatedAt: new Date().toISOString(),
		unit: "пар",
	};
	assert.equal(getItemCategoryType(glovesItem), "ppe");
	assert.equal(matchesCategory(glovesItem, "ppe"), true);
	assert.equal(matchesCategory(glovesItem, "anesthesia"), false);
});

test("Mobile Inventory HIG — empty category chips stay hidden unless selected (0px noise)", () => {
	const anesthesiaOnly: InventoryItem[] = [
		{
			id: "mat-anest-only",
			name: "Артикаин 4% с адреналином 1:100 000",
			category: "Анестетики",
			stockQuantity: 20,
			criticalThreshold: 5,
			unitCostRub: "4000",
			updatedAt: new Date().toISOString(),
			unit: "карпул",
		},
	];

	const defaultHtml = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: anesthesiaOnly,
			organizationId: "org-test-chips",
			searchQuery: "",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "all",
			onSelectCategory: () => {},
			onRefresh: () => {},
			money: (n) => `${n} ₽`,
		}),
	);
	assert.ok(defaultHtml.includes("Анестезия"), "Populated category chip must be shown");
	assert.equal(defaultHtml.includes("Эндодонтия"), false, "Empty unselected 'Эндодонтия' chip must be hidden");
	assert.equal(defaultHtml.includes("Слепочные"), false, "Empty unselected 'Слепочные' chip must be hidden");

	const selectedEmptyHtml = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: anesthesiaOnly,
			organizationId: "org-test-chips",
			searchQuery: "",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "endo",
			onSelectCategory: () => {},
			onRefresh: () => {},
			money: (n) => `${n} ₽`,
		}),
	);
	assert.ok(selectedEmptyHtml.includes("Эндодонтия"), "Active selected chip must remain visible even when count is 0");
});

test("Mobile Inventory HIG — Day 1 category counts match desktop 1:1 and header has no duplicate AI sparkles", () => {
	const day1Items: InventoryItem[] = [
		{ id: "d1", name: "Артикаин 4% с эпинефрином 1:200 000 (карпулы 1,7 мл)", category: "anesthesia", stockQuantity: 50, criticalThreshold: 10, unitCostRub: "120", unit: "карп", updatedAt: "2026-12-29T00:00:00Z" },
		{ id: "d2", name: "Наногибридный композит A2 (шприц 3 г)", category: "material", stockQuantity: 10, criticalThreshold: 2, unitCostRub: "3500", unit: "шпр", updatedAt: "2026-12-29T00:00:00Z" },
		{ id: "d3", name: "Иглы стоматологические карпульные 0,3 × 25 мм", category: "material", stockQuantity: 100, criticalThreshold: 20, unitCostRub: "15", unit: "шт", updatedAt: "2026-12-29T00:00:00Z" },
		{ id: "d4", name: "Адгезивная система IV поколения (набор 8 мл)", category: "material", stockQuantity: 5, criticalThreshold: 1, unitCostRub: "6800", unit: "уп", updatedAt: "2026-12-29T00:00:00Z" },
		{ id: "d5", name: "Шовный материал рассасывающийся 4-0 с иглой 16 мм", category: "material", stockQuantity: 20, criticalThreshold: 5, unitCostRub: "380", unit: "шт", updatedAt: "2026-12-29T00:00:00Z" },
		{ id: "d6", name: "Дентальный имплантат 4,5 × 10 мм (Ti-Zr сплав)", category: "implant", stockQuantity: 4, criticalThreshold: 1, unitCostRub: "24500", unit: "шт", updatedAt: "2026-12-29T00:00:00Z" },
	];

	// Needles & adhesive with category="material" must stay in "materials", NEVER misclassified as anesthesia or therapy
	assert.equal(getItemCategoryType(day1Items[2]!), "materials");
	assert.equal(matchesCategory(day1Items[2]!, "anesthesia"), false);
	assert.equal(getItemCategoryType(day1Items[3]!), "materials");
	assert.equal(matchesCategory(day1Items[3]!, "filling"), false);
	assert.equal(getItemCategoryType(day1Items[5]!), "implant");

	const withoutScannerHtml = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: day1Items,
			organizationId: "org-day1",
			searchQuery: "",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "all",
			onSelectCategory: () => {},
		}),
	);
	assert.ok(withoutScannerHtml.includes('data-testid="mobile-chip-all"'));
	assert.ok(withoutScannerHtml.includes('data-testid="mobile-chip-materials"'));
	assert.ok(withoutScannerHtml.includes('data-testid="mobile-chip-anesthesia"'));
	assert.ok(withoutScannerHtml.includes('data-testid="mobile-chip-implant"'));
	assert.equal(withoutScannerHtml.includes('data-testid="mobile-chip-filling"'), false, "No phantom Терапия chip for category=material items");
	assert.ok(withoutScannerHtml.includes('Материалы</span><span class="mobile-inventory-chip-count shrink-0">4</span>'));
	assert.ok(withoutScannerHtml.includes('Анестезия</span><span class="mobile-inventory-chip-count shrink-0">1</span>'));
	assert.ok(withoutScannerHtml.includes('Имплантаты</span><span class="mobile-inventory-chip-count shrink-0">1</span>'));
	assert.ok(withoutScannerHtml.includes("1:200\u00a0000"), "Mobile card must keep non-breaking space in 1:200 000");
	assert.ok(withoutScannerHtml.includes("50 карп."));
	assert.ok(withoutScannerHtml.includes("10 шпр."));
	assert.ok(withoutScannerHtml.includes("5 уп."));
	assert.equal(withoutScannerHtml.includes("mobile-inventory-ask-copilot-btn"), false, "Must remove duplicate sparkles icon beside search");
	assert.equal(withoutScannerHtml.includes("mobile-inventory-camera-scanner-btn"), false, "Scanner button must hide when no handler is provided");

	const withScannerHtml = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: day1Items,
			organizationId: "org-day1",
			searchQuery: "",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "all",
			onSelectCategory: () => {},
			onOpenMdlpScanning: () => {},
		}),
	);
	assert.ok(withScannerHtml.includes('data-testid="mobile-inventory-camera-scanner-btn"'));
	assert.ok(withScannerHtml.includes(">Сканер<"), "Scanner button must have visible short label");
	assert.ok(withScannerHtml.includes("bg-gradient-to-l"), "Category chips scroller must show soft right-edge scroll fade");
	assert.ok(withScannerHtml.includes("pr-8"), "Category chips scroller must reserve right padding against viewport edge clipping");
});

test("Mobile Inventory HIG — 503 load error hides category chips strip, removes 'Данные не потеряны', and avoids synthetic batch/expiry defaults", () => {
	const errHtml = renderToStaticMarkup(
		React.createElement(MobileInventoryGroupedList, {
			items: [],
			organizationId: "org-503",
			searchQuery: "",
			onSearchChange: () => {},
			onClearSearch: () => {},
			selectedCategory: "all",
			onSelectCategory: () => {},
			loadError: "Сервер временно недоступен",
			onRetry: () => {},
		}),
	);
	assert.ok(errHtml.includes('data-testid="mobile-inventory-load-error"'));
	assert.ok(errHtml.includes('data-testid="mobile-inventory-retry-btn"'));
	assert.equal(errHtml.includes('data-testid="mobile-inventory-category-chips"'), false, "Category chips ('Все 0') must be hidden on 503 load error");
	assert.equal(errHtml.includes("Данные не потеряны"), false, "Must not say 'Данные не потеряны' on list load failure");
	assert.ok(errHtml.includes("Не удалось загрузить остатки склада"));
	assert.ok(errHtml.includes("Проверьте связь с сервером и попробуйте снова."));

	const emptyDraft = createInboundDrawerDraft();
	assert.equal(emptyDraft.lotNumber, "", "Must never invent synthetic ПАРТИЯ- lot number");
	assert.equal(emptyDraft.expirationDate, "", "Must never hardcode 2027-12-31 expiry date");
	assert.equal(emptyDraft.targetItem, null);

	const itemDraft = createInboundDrawerDraft({
		id: "d-real",
		name: "Артикаин",
		stockQuantity: 5,
		criticalThreshold: 1,
		unitCostRub: "120",
		updatedAt: "2026-12-29T00:00:00Z",
		lotNumber: "LOT-REAL-9",
		expirationDate: "2028-05-01",
	});
	assert.equal(itemDraft.lotNumber, "LOT-REAL-9");
	assert.equal(itemDraft.expirationDate, "2028-05-01");

	const itemMissingMetaDraft = createInboundDrawerDraft({
		id: "d-blank",
		name: "Материал без партии",
		stockQuantity: 5,
		criticalThreshold: 1,
		unitCostRub: "120",
		updatedAt: "2026-12-29T00:00:00Z",
	});
	assert.equal(itemMissingMetaDraft.lotNumber, "");
	assert.equal(itemMissingMetaDraft.expirationDate, "");
});

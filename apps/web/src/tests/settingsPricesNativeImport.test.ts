import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PriceImportModal } from "../components/settings/pricesTab/PriceImportModal.js";
import { PricesFilterToolbar } from "../components/settings/pricesTab/PricesFilterToolbar.js";
import { SettingsPricesTab } from "../components/settings/SettingsPricesTab.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { DenteSelect, type DenteSelectProps } from "../components/ui/DenteSelect.js";
import { createComponentRunner } from "./helpers/reactHookTestRunner.js";

function withPortalDomStub<T>(fn: () => Promise<T>): Promise<T> {
	const prevWindow = Reflect.get(globalThis, "window") as unknown;
	const prevDocument = Reflect.get(globalThis, "document") as unknown;
	const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
	const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, "document");
	const noop = () => {};
	const fakeBody = { nodeType: 1, tagName: "BODY" };
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: {
			innerWidth: 1440,
			addEventListener: noop,
			removeEventListener: noop,
		},
	});
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			body: fakeBody,
			addEventListener: noop,
			removeEventListener: noop,
		},
	});
	return fn().finally(() => {
		if (hadWindow) {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: prevWindow,
			});
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
		if (hadDocument) {
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				writable: true,
				value: prevDocument,
			});
		} else {
			Reflect.deleteProperty(globalThis, "document");
		}
	});
}

function attachRectStubToRef(ref: unknown): void {
	if (typeof ref === "object" && ref !== null && "current" in ref) {
		Reflect.set(ref, "current", {
			getBoundingClientRect: () => ({ bottom: 48, right: 360, left: 280 }),
			contains: () => false,
		});
	}
}

function findDenteSelectByTestId(
	node: React.ReactNode,
	testId: string,
): React.ReactElement<DenteSelectProps> | null {
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findDenteSelectByTestId(item, testId);
			if (found) return found;
		}
		return null;
	}
	if (!React.isValidElement(node)) {
		return null;
	}
	if (
		node.type === DenteSelect &&
		React.isValidElement<DenteSelectProps>(node) &&
		node.props.testId === testId
	) {
		return node;
	}
	if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props.children !== undefined) {
		return findDenteSelectByTestId(node.props.children, testId);
	}
	return null;
}

describe("Интеграция нативного сканнера прейскуранта в SettingsPricesTab", () => {
	it("SettingsPricesTab монтирует каталог без ошибок и открывает импорт через меню «Ещё»", async () => {
		const appLogicValue = {
			dashboard: null,
			serviceCategoryLabels: {
				therapy: "Терапия",
				surgery: "Хирургия",
				prosthetics: "Ортопедия",
				orthodontics: "Ортодонтия",
				periodontology: "Пародонтология",
				hygiene: "Гигиена",
				imaging: "Диагностика",
				consultation: "Консультация",
				documents: "Документы",
				other: "Прочее",
			},
			specialtyLabels: {
				therapist: "Терапевт",
				surgeon: "Хирург",
				orthopedist: "Ортопед",
				orthodontist: "Ортодонт",
				periodontist: "Пародонтолог",
				hygienist: "Гигиенист",
				implantologist: "Имплантолог",
				radiologist: "Рентгенолог",
				pediatric: "Детский",
				universal: "Общего профиля",
			},
		};
		const emptySsrHtml = renderToStaticMarkup(
			React.createElement(AppLogicProvider, { value: appLogicValue }, React.createElement(SettingsPricesTab)),
		);
		assert.ok(emptySsrHtml.includes("Прейскурант пока пуст"));
		assert.ok(emptySsrHtml.includes('data-testid="btn-empty-pricelist-import"'));
		assert.equal(emptySsrHtml.includes("pricelist-tabs-header"), false);
		assert.equal(emptySsrHtml.includes("804н"), false);

		const populatedLogicValue = {
			...appLogicValue,
			dashboard: {
				serviceCatalog: [
					{
						id: "srv-import-test-1",
						title: "Осмотр",
						code: "SRV-01",
						category: "consultation",
						specialty: "therapist",
						basePriceRub: 1500,
						durationMinutes: 30,
						taxDeductible: true,
						active: true,
						isActive: true,
					},
				],
			},
		};
		const ssrHtml = renderToStaticMarkup(
			React.createElement(AppLogicProvider, { value: populatedLogicValue }, React.createElement(SettingsPricesTab)),
		);
		assert.ok(ssrHtml.includes('data-testid="pricelist-more-actions-btn"'));
		assert.equal(ssrHtml.includes("Каталог клиники"), false);
		assert.equal(ssrHtml.includes("804н"), false);

		await withPortalDomStub(async () => {
			const runner = createComponentRunner(() =>
				React.createElement(AppLogicProvider, { value: populatedLogicValue }, React.createElement(SettingsPricesTab)),
			);
			try {
				runner.render(undefined);
				const moreBtn = runner.findByTestId("pricelist-more-actions-btn");
				assert.ok(moreBtn, "Кнопка меню «Ещё» должна рендериться в SettingsPricesTab");
				attachRectStubToRef(moreBtn.props.ref);
				await runner.click(moreBtn);
				const importBtn = runner.findByTestId("btn-native-pricelist-import");
				assert.ok(importBtn, "Пункт импорта должен появляться в портальном меню «Ещё»");
				await runner.click(importBtn);
				assert.ok(
					runner.findByTestId("native-pricelist-dropzone-banner"),
					"Клик по пункту импорта в меню «Ещё» должен открывать зону импорта прейскуранта",
				);
			} finally {
				runner.unmount();
			}
		});
	});

	it("PricesFilterToolbar открывает меню «Ещё» и вызывает импорт прейскуранта без 804н", async () => {
		let toggleCalls = 0;
		await withPortalDomStub(async () => {
			const runner = createComponentRunner(() =>
				React.createElement(PricesFilterToolbar, {
					selectedCategoryFilter: "all",
					onSelectCategoryFilter: () => {},
					searchQuery: "",
					onSearchChange: () => {},
					isCodesMenuOpen: false,
					setIsCodesMenuOpen: () => {},
					codesMenuRef: { current: null },
					is804nCodesMenuOpen: false,
					setIs804nCodesMenuOpen: () => {},
					codes804nMenuRef: { current: null },
					isSeedingBaseline: false,
					onSeedStandardCatalog: () => {},
					onSeedBaseline804n: () => {},
					onExportCsv: () => {},
					isNativeScannerDropzoneOpen: false,
					onToggleNativeScannerDropzone: () => {
						toggleCalls += 1;
					},
					onOpenServicePricelistModal: () => {},
					onPrintPricelist: () => {},
					onOpenNewServiceModal: () => {},
				}),
			);
			try {
				runner.render(undefined);
				const moreBtn = runner.findByTestId("pricelist-more-actions-btn");
				assert.ok(moreBtn, "PricesFilterToolbar должен рендерить кнопку меню «Ещё»");
				assert.equal(moreBtn.props["aria-haspopup"], "menu");
				assert.equal(moreBtn.props["aria-expanded"], false);
				assert.equal(runner.findByTestId("btn-native-pricelist-import"), null, "Меню «Ещё» закрыто по умолчанию");
				attachRectStubToRef(moreBtn.props.ref);
				await runner.click(moreBtn);
				const menu = runner.findByTestId("pricelist-more-actions-menu");
				assert.ok(menu, "Портальное меню «Ещё» должно открываться по клику");
				const importBtn = runner.findByTestId("btn-native-pricelist-import");
				assert.ok(importBtn, "Кнопка импорта должна находиться внутри открытого меню «Ещё»");
				const menuText = runner.getText();
				assert.ok(menuText.includes("Импорт из Excel / CSV"));
				assert.equal(menuText.includes("804н"), false);
				await runner.click(importBtn);
				assert.equal(toggleCalls, 1, "Клик по пункту импорта должен вызвать onToggleNativeScannerDropzone ровно 1 раз");
				assert.equal(runner.findByTestId("pricelist-more-actions-menu"), null, "После клика меню «Ещё» должно закрываться");
			} finally {
				runner.unmount();
			}
		});
	});

	it("PriceImportModal рендерит dropzone, .xlsx/.csv input, стратегии коллизий и текстовый ввод", () => {
		const fileModeHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: () => {},
				scannerMode: "file",
				setScannerMode: () => {},
				scannerDragOver: false,
				setScannerDragOver: () => {},
				scannerFile: null,
				scannerText: "",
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
				onDirectFlatImport: async () => {},
			}),
		);
		assert.ok(fileModeHtml.includes('data-testid="native-pricelist-dropzone-banner"'));
		assert.ok(fileModeHtml.includes(".xlsx") && fileModeHtml.includes(".csv"));
		assert.ok(
			fileModeHtml.includes('data-testid="pricelist-collision-strategy-select"'),
			"PriceImportModal must render DenteSelect collision strategy trigger",
		);
		assert.ok(
			fileModeHtml.includes('aria-haspopup="listbox"'),
			"Collision strategy selector must expose accessible listbox semantics",
		);
		assert.ok(
			fileModeHtml.includes('aria-label="Стратегия сопоставления с существующим прейскурантом"'),
			"Collision strategy selector must expose accessible label",
		);
		assert.ok(
			fileModeHtml.includes("Обновить существующие и добавить новые"),
			"Selected update_existing strategy label must be rendered in DenteSelect trigger",
		);

		const selectedStrategies: string[] = [];
		const modalTree = PriceImportModal({
			isDropzoneOpen: true,
			onCloseDropzone: () => {},
			scannerMode: "file",
			setScannerMode: () => {},
			scannerDragOver: false,
			setScannerDragOver: () => {},
			scannerFile: null,
			scannerText: "",
			setScannerText: () => {},
			scannerCollisionStrategy: "update_existing",
			setScannerCollisionStrategy: (strategy) => selectedStrategies.push(strategy),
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
			onDirectFlatImport: async () => {},
		});
		const selectEl = findDenteSelectByTestId(modalTree, "pricelist-collision-strategy-select");
		assert.ok(selectEl, "DenteSelect for collision strategy must exist in PriceImportModal tree");
		assert.deepEqual(
			selectEl.props.options.map((o) => o.value),
			["update_existing", "skip_duplicates", "create_new"],
			"DenteSelect must expose all 3 collision strategies",
		);
		selectEl.props.onChange("skip_duplicates");
		selectEl.props.onChange("create_new");
		selectEl.props.onChange("update_existing");
		selectEl.props.onChange("unknown_invalid_strategy");
		assert.deepEqual(
			selectedStrategies,
			["skip_duplicates", "create_new", "update_existing"],
			"DenteSelect onChange must accept only valid strategies and ignore unknown values",
		);

		const skipModeHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: () => {},
				scannerMode: "file",
				setScannerMode: () => {},
				scannerDragOver: false,
				setScannerDragOver: () => {},
				scannerFile: null,
				scannerText: "",
				setScannerText: () => {},
				scannerCollisionStrategy: "skip_duplicates",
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
				onDirectFlatImport: async () => {},
			}),
		);
		assert.ok(
			skipModeHtml.includes("Пропускать дубликаты"),
			"skip_duplicates strategy label must be rendered when selected",
		);

		const createNewModeHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: () => {},
				scannerMode: "file",
				setScannerMode: () => {},
				scannerDragOver: false,
				setScannerDragOver: () => {},
				scannerFile: null,
				scannerText: "",
				setScannerText: () => {},
				scannerCollisionStrategy: "create_new",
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
				onDirectFlatImport: async () => {},
			}),
		);
		assert.ok(
			createNewModeHtml.includes("Создавать как новые позиции"),
			"create_new strategy label must be rendered when selected",
		);

		const textModeHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: () => {},
				scannerMode: "text",
				setScannerMode: () => {},
				scannerDragOver: false,
				setScannerDragOver: () => {},
				scannerFile: null,
				scannerText: "Консультация - 1500",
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
				onDirectFlatImport: async () => {},
			}),
		);
		assert.ok(textModeHtml.includes('data-testid="native-pricelist-text-input"'));
	});
});

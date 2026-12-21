import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PriceImportModal } from "../components/settings/pricesTab/PriceImportModal.js";
import { PricesFilterToolbar } from "../components/settings/pricesTab/PricesFilterToolbar.js";
import { SettingsPricesTab } from "../components/settings/SettingsPricesTab.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { DenteSelect, type DenteSelectProps } from "../components/ui/DenteSelect.js";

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
	it("SettingsPricesTab монтирует каталог без ошибок при пустом провайдере", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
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
					},
				},
				React.createElement(SettingsPricesTab),
			),
		);
		assert.ok(html.includes("Каталог клиники"));
		assert.ok(html.includes('data-testid="btn-native-pricelist-import"'));
	});

	it("PricesFilterToolbar рендерит кнопку импорта прейскуранта без 804н в видимой подписи", () => {
		const html = renderToStaticMarkup(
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
				onToggleNativeScannerDropzone: () => {},
				onOpenServicePricelistModal: () => {},
				onPrintPricelist: () => {},
				onOpenNewServiceModal: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="btn-native-pricelist-import"'));
		assert.ok(html.includes("Импорт прейскуранта (Excel/CSV/Текст)"));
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

import { FileSpreadsheet, FolderTree } from "lucide-react";
import "./SettingsPricesTab.css";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { useSettingsDerivations } from "../../useSettingsDerivations";
import { DenteButton } from "../ui";
import { SettingsPricesAiImportSection } from "./SettingsPricesAiImportSection";
import {
	PriceItemEditModal,
	PricesCatalogSection,
	useSettingsPricesLogic,
} from "./pricesTab";

import type { CreateServicePayload } from "./pricesTab/types";

type SettingsPricesTabContract = {
	readonly dashboard?: import("./pricesTab/types").ClinicDashboardResponse | undefined;
	readonly pricelistSourceKindLabels?: Record<string, string> | undefined;
	readonly pricelistSourceKind?: string | undefined;
	readonly setPricelistSourceKind?: ((val: string) => void) | undefined;
	readonly clearPricelistImage?: (() => void) | undefined;
	readonly setPricelistAnalysis?: ((analysis: unknown) => void) | undefined;
	readonly pricelistRecognitionServiceGroups?: Array<{ title: string; items: string[] }> | undefined;
	readonly pricelistRecognitionBrandGroups?: Array<{ title: string; items: string[] }> | undefined;
	readonly pricelistText?: string | undefined;
	readonly setPricelistText?: ((val: string) => void) | undefined;
	readonly pricelistImageName?: string | null | undefined;
	readonly attachPricelistImage?: ((file: File) => void) | undefined;
	readonly usePricelistAi?: boolean | undefined;
	readonly setUsePricelistAi?: ((val: boolean) => void) | undefined;
	readonly analyzePricelist?: (() => void) | undefined;
	readonly isPricelistAnalyzing?: boolean | undefined;
	readonly pricelistImageBase64?: string | null | undefined;
	readonly pricelistAnalysis?: unknown;
	readonly pricelistParserModeLabels?: Record<string, string> | undefined;
	readonly serviceCategoryLabels?: Record<string, string> | undefined;
	readonly specialtyLabels?: Record<string, string> | undefined;
	readonly createServiceCatalogItem?: ((payload: CreateServicePayload) => Promise<unknown>) | undefined;
	readonly updateServiceCatalogItem?: ((id: string, payload: Partial<CreateServicePayload>) => Promise<unknown>) | undefined;
	readonly deleteServiceCatalogItem?: ((id: string) => Promise<unknown>) | undefined;
};

export function SettingsPricesTab() {
	const appLogic = useAppLogicContext();
	const derivations = useSettingsDerivations();
	const mergedProps: SettingsPricesTabContract = Object.assign({}, appLogic, derivations);
	const {
		dashboard,
		pricelistSourceKindLabels,
		pricelistSourceKind,
		setPricelistSourceKind,
		clearPricelistImage,
		setPricelistAnalysis,
		pricelistRecognitionServiceGroups,
		pricelistRecognitionBrandGroups,
		pricelistText,
		setPricelistText,
		pricelistImageName,
		attachPricelistImage,
		usePricelistAi,
		setUsePricelistAi,
		analyzePricelist,
		isPricelistAnalyzing,
		pricelistImageBase64,
		pricelistAnalysis,
		pricelistParserModeLabels,
		serviceCategoryLabels,
		specialtyLabels,
		createServiceCatalogItem,
		updateServiceCatalogItem,
		deleteServiceCatalogItem,
	} = mergedProps;

	const prices = useSettingsPricesLogic({
		dashboard, serviceCategoryLabels, specialtyLabels,
		createServiceCatalogItem, updateServiceCatalogItem, deleteServiceCatalogItem,
	});

	return (
		<div className="pricelist-studio-container animate-fade-in">
			<div className="pricelist-tabs-header max-w-full overflow-x-auto scrollbar-none">
				<DenteButton
					type="button"
					variant={prices.activeTab === "catalog" ? "secondary" : "ghost"}
					className={`pricelist-tab-btn shrink-0 ${prices.activeTab === "catalog" ? "active" : ""}`}
					onClick={() => prices.setActiveTab("catalog")}
					leftIcon={<FolderTree size={16} />}
				>
					<span className="hidden sm:inline">Каталог клиники</span>
					<span className="sm:hidden">Каталог</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant={prices.activeTab === "ai_import" ? "secondary" : "ghost"}
					className={`pricelist-tab-btn shrink-0 ${prices.activeTab === "ai_import" ? "active" : ""}`}
					onClick={() => prices.setActiveTab("ai_import")}
					leftIcon={<FileSpreadsheet size={16} />}
				>
					<span className="hidden sm:inline">Импорт прайса (Excel / CSV / ИИ)</span>
					<span className="sm:hidden">Импорт</span>
				</DenteButton>
			</div>

			{prices.activeTab === "catalog" && (
				<PricesCatalogSection
					prices={prices}
					serviceCategoryLabels={serviceCategoryLabels || {}}
					specialtyLabels={specialtyLabels || {}}
				/>
			)}

			{prices.activeTab === "ai_import" && (
				<SettingsPricesAiImportSection
					pricelistSourceKindLabels={pricelistSourceKindLabels} pricelistSourceKind={pricelistSourceKind} setPricelistSourceKind={setPricelistSourceKind}
					clearPricelistImage={clearPricelistImage} setPricelistAnalysis={setPricelistAnalysis}
					pricelistRecognitionServiceGroups={pricelistRecognitionServiceGroups} pricelistRecognitionBrandGroups={pricelistRecognitionBrandGroups}
					pricelistText={pricelistText} setPricelistText={setPricelistText} pricelistImageName={pricelistImageName} attachPricelistImage={attachPricelistImage}
					usePricelistAi={usePricelistAi} setUsePricelistAi={setUsePricelistAi} analyzePricelist={analyzePricelist} isPricelistAnalyzing={isPricelistAnalyzing}
					pricelistImageBase64={pricelistImageBase64} pricelistAnalysis={pricelistAnalysis} pricelistParserModeLabels={pricelistParserModeLabels}
					serviceCategoryLabels={serviceCategoryLabels} specialtyLabels={specialtyLabels}
					accessHeaders={prices.accessHeaders} onImportSuccess={prices.handleImportSuccess}
				/>
			)}

			<PriceItemEditModal
				isOpen={Boolean(prices.editServiceId)} isNew={prices.editServiceId === "new"}
				serviceId={prices.editServiceId && prices.editServiceId !== "new" ? prices.editServiceId : undefined}
				editServiceForm={prices.editServiceForm} setEditServiceForm={prices.setEditServiceForm}
				priceRubInput={prices.priceRubInput} setPriceRubInput={prices.setPriceRubInput}
				priceProblem={prices.priceProblem} setPriceProblem={prices.setPriceProblem} isSaving={prices.isSaving}
				serviceCategoryLabels={serviceCategoryLabels} specialtyLabels={specialtyLabels}
				onClose={() => prices.setEditServiceId(null)} onSave={prices.handleSaveService}
			/>
		</div>
	);
}

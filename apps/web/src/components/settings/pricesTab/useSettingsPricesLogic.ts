import {
	generateUuidV7,
	kopecksToRubles,
	type DentalSpecialty,
	type PricelistCollisionStrategy,
	type ServiceCatalogItem,
} from "@dental/shared";
import type { ChangeEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAppLogicContext } from "../../../contexts/AppLogicContext";
import { activeStaffUiLocaleState } from "../../../i18n/activeLocaleState";
import {
	formatMajorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney";
import { useSettingsDerivations } from "../../../useSettingsDerivations";
import type { ServicePricelistItem } from "../../catalog/pricelist/servicePricelistPresets";
import {
	normalizeCategoryToBackend,
	getSpecialtyForCategory,
} from "../../catalog/pricelistCatalogData";
import {
	buildExistingCatalogReferences,
	buildModalInitialItems,
	exportCatalogToCsvDownload,
	mapScanItemsToDiffItems,
	parseAndImportCsvText,
	printPricelistA4,
} from "./pricesExportPrintHelpers";
import { showToast } from "../../GlobalToast";
import {
	formatScopedOperationError,
	isPlainRecord,
} from "../../../lib/apiResponseHandler";
import { countLabel } from "../../../lib/russianPlural";
import { exportPricelistApi, scanAndImportPricelistApi } from "../../../services/pricelistApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	readSettingsErrorMessage,
	settingsMutateUnknown,
	settingsRequestRawResult,
} from "../../../services/settingsApi";
import type {
	ExistingCatalogReference,
	IngestedMappingItem,
} from "../../catalog/mappingDiff/types";
import {
	syncPricelistItemsToCatalog,
	type SyncableCatalogItemInput,
} from "../catalogSyncHelper";
import {
	NEW_SERVICE_TEMPLATE,
	rubToPriceInput,
} from "../pricelistEditorHelpers";
import {
	type SettingsAccessHeaders,
	staffMutationHeaders,
} from "../staffMutationRequest";
import type {
	PricelistStudioTab,
	ScannerFileState,
	ServiceEditFormData,
	UseSettingsPricesLogicProps,
} from "./types";

export interface SettingsPricesBag extends UseSettingsPricesLogicProps {
	pricelistSourceKindLabels?: Record<string, string>;
	pricelistSourceKind?: string;
	setPricelistSourceKind?: (val: string) => void;
	clearPricelistImage?: () => void;
	setPricelistAnalysis?: (analysis: unknown) => void;
	pricelistText?: string;
	setPricelistText?: (val: string) => void;
	pricelistImageName?: string | null;
	attachPricelistImage?: (file: File) => void;
	usePricelistAi?: boolean;
	setUsePricelistAi?: (val: boolean) => void;
	analyzePricelist?: () => void;
	isPricelistAnalyzing?: boolean;
	pricelistImageBase64?: string | null;
	pricelistAnalysis?: unknown;
	pricelistParserModeLabels?: Record<string, string>;
	setError?: ((msg: string) => void) | undefined;
	[key: string]: unknown;
}

export function deduplicateActiveServiceCatalog(
	catalog: readonly ServiceCatalogItem[],
): ServiceCatalogItem[] {
	const seen = new Set<string>();
	const result: ServiceCatalogItem[] = [];
	for (const item of catalog) {
		if (item.active === false || item.isActive === false) continue;
		const codeKey = (item.code ?? "").trim().toLowerCase();
		const titleKey = (item.title || item.name || "").trim().toLowerCase();
		const dedupKey = codeKey || titleKey;
		if (dedupKey && seen.has(dedupKey)) continue;
		if (dedupKey) seen.add(dedupKey);
		result.push(item);
	}
	return result;
}

export function useSettingsPricesLogic(propsOverrides?: UseSettingsPricesLogicProps) {
	const appLogic = useAppLogicContext();
	const derivations = useSettingsDerivations();
	const mergedProps: SettingsPricesBag = Object.assign({}, appLogic, derivations, propsOverrides);
	const {
		dashboard, pricelistSourceKindLabels, pricelistSourceKind, setPricelistSourceKind,
		clearPricelistImage, setPricelistAnalysis, pricelistText, setPricelistText,
		pricelistImageName, attachPricelistImage, usePricelistAi, setUsePricelistAi,
		analyzePricelist, isPricelistAnalyzing, pricelistImageBase64, pricelistAnalysis,
		pricelistParserModeLabels, serviceCategoryLabels, specialtyLabels,
		createServiceCatalogItem, updateServiceCatalogItem, deleteServiceCatalogItem,
	} = mergedProps;

	const [activeTab, setActiveTab] = useState<PricelistStudioTab>("catalog");
	const [searchQuery, setSearchQuery] = useState("");
	const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>("all");
	const [isServicePricelistModalOpen, setIsServicePricelistModalOpen] = useState(false);
	const [categoryLimits, setCategoryLimits] = useState<Record<string, number>>({});
	const [isCodesMenuOpen, setIsCodesMenuOpen] = useState(false);
	const codesMenuRef = useRef<HTMLDivElement | null>(null);

	const filterKey = `${searchQuery}::${selectedCategoryFilter}`;
	const prevFilterKeyRef = useRef(filterKey);
	useEffect(() => {
		if (prevFilterKeyRef.current !== filterKey) {
			prevFilterKeyRef.current = filterKey;
			setCategoryLimits({});
		}
	}, [filterKey]);

	useEffect(() => {
		if (!isCodesMenuOpen) return;
		const handleClickOutside = (e: MouseEvent) => {
			if (codesMenuRef.current && !codesMenuRef.current.contains(e.target as Node)) {
				setIsCodesMenuOpen(false);
			}
		};
		document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [isCodesMenuOpen]);

	const [editServiceId, setEditServiceId] = useState<string | null>(null);
	const [editServiceForm, setEditServiceForm] = useState<ServiceEditFormData>({
		...NEW_SERVICE_TEMPLATE, catalogCode: "", standardCode: "",
	});
	const [priceRubInput, setPriceRubInput] = useState("");
	const [priceProblem, setPriceProblem] = useState<string | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [deletingServiceId, setDeletingServiceId] = useState<string | null>(null);
	const [isSeedingBaseline, setIsSeedingBaseline] = useState(false);

	// Native Pricelist Scanner Dropzone & Diff Modal State
	const [isNativeScannerDropzoneOpen, setIsNativeScannerDropzoneOpen] = useState(false);
	const [scannerMode, setScannerMode] = useState<"file" | "text">("file");
	const [scannerDragOver, setScannerDragOver] = useState(false);
	const [scannerFile, setScannerFile] = useState<ScannerFileState | null>(null);
	const [scannerText, setScannerText] = useState("");
	const [scannerCollisionStrategy, setScannerCollisionStrategy] = useState<PricelistCollisionStrategy>("update_existing");
	const [isScanningPricelist, setIsScanningPricelist] = useState(false);
	const [scannerError, setScannerError] = useState<string | null>(null);
	const [isMappingDiffOpen, setIsMappingDiffOpen] = useState(false);
	const [mappingDiffItems, setMappingDiffItems] = useState<IngestedMappingItem[]>([]);
	const [isCommittingImport, setIsCommittingImport] = useState(false);
	const nativeFileInputRef = useRef<HTMLInputElement | null>(null);

	const typedServiceCatalog = dashboard?.serviceCatalog || [];
	const accessHeaders = (mergedProps as { auth?: { settingsAccessHeaders?: SettingsAccessHeaders } }).auth?.settingsAccessHeaders;

	const filteredCatalog = useMemo(() => {
		let items = deduplicateActiveServiceCatalog(typedServiceCatalog);
		if (selectedCategoryFilter !== "all") {
			items = items.filter((s) => {
				const cat = String(s.category || "other");
				const filter = String(selectedCategoryFilter);
				if (cat === filter) return true;
				if (filter === "orthopedics" && (cat === "prosthetics" || cat === "orthopedics")) return true;
				if (filter === "radiology" && (cat === "imaging" || cat === "diagnostics" || cat === "radiology")) return true;
				if (filter === "surgery" && (cat === "implantology" || cat === "surgery")) return true;
				if (filter === "therapy" && (cat === "pediatric" || cat === "therapy")) return true;
				if (filter === "hygiene" && (cat === "periodontology" || cat === "hygiene")) return true;
				return false;
			});
		}
		if (searchQuery.trim()) {
			const q = searchQuery.toLowerCase().trim();
			const cleanQ = q.replace(/[^a-zA-Z0-9а-яА-ЯёЁ]/g, "");
			items = items.filter((s) => {
				const titleMatch = (s.title || s.name || "").toLowerCase().includes(q);
				const codeMatch = s.code?.toLowerCase().includes(q);
				const cleanCodeMatch = cleanQ.length >= 2 && (s.code || "").replace(/[^a-zA-Z0-9а-яА-ЯёЁ]/g, "").toLowerCase().includes(cleanQ);
				return titleMatch || codeMatch || cleanCodeMatch;
			});
		}
		return items.sort((a, b) => (a.title || a.name || "").localeCompare(b.title || b.name || ""));
	}, [typedServiceCatalog, searchQuery, selectedCategoryFilter]);

	const groupedCatalog = useMemo(() => {
		const groups: Record<string, ServiceCatalogItem[]> = {};
		filteredCatalog.forEach((item) => {
			const cat = item.category || "other";
			(groups[cat] ??= []).push(item);
		});
		return groups;
	}, [filteredCatalog]);

	const handleSaveService = async (e: React.FormEvent) => {
		e.preventDefault();
		const effectiveCurrency =
			propsOverrides?.currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
		const inputMeta = getCurrencyInputMeta(effectiveCurrency);
		const parsedPrice = parseNonNegativeMajorDraft(priceRubInput, effectiveCurrency);
		if (parsedPrice.kind !== "valid") {
			const emptyHint =
				inputMeta.displayFractionDigits === 0
					? "Укажите цену услуги: например 1500."
					: inputMeta.displayFractionDigits === 3
						? "Укажите цену услуги: например 12.345."
						: "Укажите цену услуги: например 1500 или 1500,50.";
			const invalidHint =
				inputMeta.displayFractionDigits === 0
					? "Цена непонятна. Впишите сумму целым числом: например 1500."
					: inputMeta.displayFractionDigits === 3
						? "Цена непонятна. Впишите сумму цифрами, до 3 знаков после запятой: например 12.345."
						: "Цена непонятна. Впишите сумму цифрами, копейки после запятой: 1500 или 1500,50.";
			setPriceProblem(parsedPrice.kind === "empty" ? emptyHint : invalidHint);
			return;
		}
		const basePriceRub = parsedPrice.majorAmount;
		const zeroLabel = formatMajorDisplayMoney(0, {
			currencyCode: effectiveCurrency,
			trimWholeFraction: true,
		});
		const parsedMaterialsDraft =
			editServiceForm.materialsCostRub === undefined || editServiceForm.materialsCostRub === null
				? null
				: parseNonNegativeMajorDraft(String(editServiceForm.materialsCostRub), effectiveCurrency);
		if (parsedMaterialsDraft !== null && parsedMaterialsDraft.kind === "invalid") {
			setPriceProblem(
				`Проверьте себестоимость расходников: введите сумму цифрами от ${zeroLabel}.`,
			);
			return;
		}
		const parsedMaterialsCost =
			parsedMaterialsDraft !== null && parsedMaterialsDraft.kind === "valid"
				? parsedMaterialsDraft.majorAmount
				: 0;
		setPriceProblem(null);
		if (!editServiceId) return;
		setIsSaving(true);
		try {
			const resolvedAccess =
				(accessHeaders as SettingsAccessHeaders | undefined) ??
				(mergedProps.accessHeaders as SettingsAccessHeaders | undefined) ??
				(appLogic?.accessHeaders as SettingsAccessHeaders | undefined);
			const effectiveHeaders = staffMutationHeaders(resolvedAccess);
			const statutoryCode = editServiceForm.standardCode || editServiceForm.catalogCode || editServiceForm.order804nCode || editServiceForm.code || null;
			const normalizedCategory = normalizeCategoryToBackend(editServiceForm.category || "therapy");
			const normalizedSpecialty = editServiceForm.specialty || getSpecialtyForCategory(editServiceForm.category || "therapy");
			const servicePayload = {
				title: editServiceForm.title,
				code: editServiceForm.code || "",
				category: normalizedCategory,
				specialty: normalizedSpecialty,
				basePriceRub,
				durationMinutes: editServiceForm.durationMinutes || 30,
				taxDeductible: editServiceForm.taxDeductible !== false,
				active: editServiceForm.active !== false,
				materialsCostRub: parsedMaterialsCost,
				order804nCode: statutoryCode,
			};

			if (!editServiceId) {
				setIsSaving(false);
				return;
			}

			if (editServiceId === "new") {
				if (typeof createServiceCatalogItem === "function") {
					await createServiceCatalogItem(servicePayload);
				} else {
					await settingsMutateUnknown(
						"POST",
						"/api/settings/catalog",
						servicePayload,
						{ headers: effectiveHeaders },
						"Не удалось добавить услугу",
					);
				}
			} else {
				if (typeof updateServiceCatalogItem === "function") {
					await updateServiceCatalogItem(editServiceId, servicePayload);
				} else {
					await settingsMutateUnknown(
						"PUT",
						`/api/settings/catalog/${encodeURIComponent(editServiceId)}`,
						servicePayload,
						{ headers: effectiveHeaders },
						"Не удалось обновить услугу",
					);
				}
			}

			if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
			else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
			else if (isPlainRecord(appLogic) && typeof appLogic.loadDashboard === "function") {
				await Promise.resolve(appLogic.loadDashboard());
			}

			showToast(editServiceId === "new" ? "Услуга добавлена в прейскурант" : "Услуга обновлена", "success");
			setEditServiceId(null);
		} catch (error: unknown) {
			const msg = readSettingsErrorMessage(error, "Ошибка сохранения");
			mergedProps.setError?.(msg);
			showToast(msg, "error");
		} finally {
			setIsSaving(false);
		}
	};

	const handleDeleteService = async (id: string) => {
		if (deletingServiceId === id) return;
		setDeletingServiceId(id);
		try {
			if (typeof deleteServiceCatalogItem === "function") {
				await deleteServiceCatalogItem(id);
			} else {
				const resolvedAccess =
					(accessHeaders as SettingsAccessHeaders | undefined) ??
					(mergedProps.accessHeaders as SettingsAccessHeaders | undefined) ??
					(appLogic?.accessHeaders as SettingsAccessHeaders | undefined);
				const effectiveHeaders = staffMutationHeaders(resolvedAccess);
				await settingsMutateUnknown(
					"DELETE",
					`/api/settings/catalog/${encodeURIComponent(id)}`,
					undefined,
					{ headers: effectiveHeaders },
					"Не удалось удалить услугу",
				);
			}

			if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
			else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
			else if (isPlainRecord(appLogic) && typeof appLogic.loadDashboard === "function") {
				await Promise.resolve(appLogic.loadDashboard());
			}

			showToast("Услуга отключена в прейскуранте", "success");
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : "Ошибка удаления";
			mergedProps.setError?.(msg);
			showToast(msg, "error");
		} finally {
			setDeletingServiceId(null);
		}
	};

	const modalInitialItems: readonly ServicePricelistItem[] = useMemo(() => buildModalInitialItems(typedServiceCatalog), [typedServiceCatalog]);

	const handleSaveCatalog = async (items: readonly (SyncableCatalogItemInput | ServicePricelistItem)[]) => {
		const syncResult = await syncPricelistItemsToCatalog({
			items,
			existingServices: (dashboard?.serviceCatalog ?? []) as ServiceCatalogItem[],
			createServiceCatalogItem,
			updateServiceCatalogItem,
		});
		if (syncResult.saved > 0) {
			if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
			else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
		}
		if (syncResult.failed > 0) {
			const msg =
				syncResult.saved > 0
					? `Сохранено услуг: ${syncResult.saved}, не удалось: ${syncResult.failed}. Повторите импорт для пропущенных позиций.`
					: `Не удалось сохранить услуги (${syncResult.failed}). Прейскурант не изменён — повторите попытку.`;
			throw new Error(msg);
		}
	};

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const rawClinicTimezone =
		dashboard?.clinicSettings?.profile?.timezone ??
		dashboard?.clinicSettings?.timezone;
	const resolvedCsvTimezone =
		typeof rawClinicTimezone === "string" ? rawClinicTimezone : undefined;
	const handleExportCsv = async () => {
		let objectUrl: string | null = null;
		try {
			const exported = await exportPricelistApi({
				format: "csv",
				...(selectedCategoryFilter !== "all" ? { category: selectedCategoryFilter } : {}),
			});
			if (exported.format === "csv") {
				const blob = new Blob([exported.csvText], { type: "text/csv;charset=utf-8;" });
				objectUrl = URL.createObjectURL(blob);
				const link = document.createElement("a");
				link.href = objectUrl;
				link.download = exported.filename || "dente_pricelist.csv";
				document.body.appendChild(link);
				link.click();
				link.remove();
				showToast(`Прейскурант выгружен (${exported.filename})`, "success");
				return;
			}
			exportCatalogToCsvDownload(typedServiceCatalog, resolvedCsvTimezone);
		} catch (err: unknown) {
			clientLogger.warn("[useSettingsPricesLogic] Server pricelist export failed, falling back to local CSV", err, {
				module: "useSettingsPricesLogic",
			});
			exportCatalogToCsvDownload(typedServiceCatalog, resolvedCsvTimezone);
		} finally {
			if (objectUrl) {
				URL.revokeObjectURL(objectUrl);
			}
		}
	};
	const handlePrintPricelist = () =>
		printPricelistA4(dashboard?.clinicSettings, modalInitialItems, resolvedCsvTimezone);

	const handleImportCsvFile = async (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		try {
			const text = await file.text();
			const count = await parseAndImportCsvText(text, handleSaveCatalog);
			showToast(`Импортировано ${count} услуг из CSV`, "success");
			if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
			else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
		} catch (err) {
			showToast(`Ошибка импорта CSV: ${err instanceof Error ? err.message : String(err)}`, "error");
		} finally {
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
	};

	const handleSeedStandardCatalog = async (replace = false) => {
		if (isSeedingBaseline) return;
		setIsSeedingBaseline(true);
		try {
			const headers = staffMutationHeaders(
				(mergedProps.accessHeaders as SettingsAccessHeaders | undefined) ??
					(appLogic?.accessHeaders as SettingsAccessHeaders | undefined) ??
					accessHeaders,
			);
			let response: Awaited<ReturnType<typeof settingsRequestRawResult>>;
			try {
				response = await settingsRequestRawResult(
					"POST",
					"/api/pricelist/seed-standard-catalog",
					{ replace },
					{ headers },
				);
				if (!response.ok && response.status === 404) {
					response = await settingsRequestRawResult(
						"POST",
						"/api/pricelist/seed-baseline-804n",
						{ replace },
						{ headers },
					);
				}
			} catch (fetchErr) {
				clientLogger.warn("[pricelist] Seed request failed", fetchErr, {
					module: "useSettingsPricesLogic",
				});
				throw new Error(
					fetchErr instanceof SyntaxError
						? "Сервер вернул некорректный ответ — прейскурант не изменён. Повторите попытку."
						: "Не удалось связаться с сервером — прейскурант не изменён. Проверьте подключение и повторите попытку.",
				);
			}

			if (!response.ok) {
				const errMsg = formatScopedOperationError(
					response.status,
					response.data,
					"Не удалось заполнить базовый прейскурант",
					{
						overrides: {
							401: "Требуется вход сотрудника клиники — прейскурант не изменён.",
							403: "Недостаточно прав для заполнения прейскуранта — прейскурант не изменён.",
							404: "Заполнение базового прейскуранта недоступно на сервере — прейскурант не изменён.",
							429: "Слишком много запросов. Подождите несколько секунд и повторите попытку — прейскурант не изменён.",
							503: "Сервер временно недоступен — прейскурант не изменён. Повторите позже.",
						},
					},
				);
				throw new Error(errMsg);
			}

			const data = isPlainRecord(response.data) ? response.data : {};
			const seededCount: number | null =
				typeof data.createdCount === "number" && Number.isFinite(data.createdCount)
					? data.createdCount
					: null;

			if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
			else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
			else if (typeof appLogic?.loadClinicSettings === "function") await appLogic.loadClinicSettings();

			const successMessage =
				seededCount === null
					? "Базовый прейскурант обновлён — проверьте список услуг"
					: seededCount > 0
						? `Базовый прейскурант заполнен: ${countLabel(seededCount, "услуга", "услуги", "услуг")}`
						: "Все базовые услуги уже есть в прейскуранте";
			showToast(successMessage, "success");
			setIsCodesMenuOpen(false);
		} catch (error: unknown) {
			clientLogger.error("[pricelist] Ошибка наполнения базового прейскуранта услуг", error, {
				module: "useSettingsPricesLogic",
			});
			const msg =
				error instanceof Error
					? error.message
					: "Не удалось наполнить базовый прейскурант услуг";
			showToast(msg, "error");
		} finally {
			setIsSeedingBaseline(false);
		}
	};

	const existingCatalogReferences: readonly ExistingCatalogReference[] = useMemo(() => buildExistingCatalogReferences(typedServiceCatalog), [typedServiceCatalog]);

	const runScannerRequest = async (opts: { fileBase64?: string; filename?: string; rawContent?: string }) => {
		setIsScanningPricelist(true);
		setScannerError(null);
		try {
			const headers = staffMutationHeaders(
				(mergedProps.accessHeaders as SettingsAccessHeaders | undefined) ??
					(appLogic?.accessHeaders as SettingsAccessHeaders | undefined) ??
					accessHeaders,
			);
			const payload = {
				commit: false, collisionStrategy: scannerCollisionStrategy, filename: opts.filename || "pricelist.csv",
				...(opts.fileBase64 ? { fileBase64: opts.fileBase64 } : {}),
				...(opts.rawContent ? { rawContent: opts.rawContent } : {}),
			};
			const data = await scanAndImportPricelistApi(payload, {
				headers,
				fallbackErrorMessage: "Ошибка сканирования прейскуранта",
			});
			const scanResultNode = isPlainRecord(data.scanResult) ? data.scanResult : null;
			const itemsList = (scanResultNode?.items ?? data.items) as Parameters<typeof mapScanItemsToDiffItems>[0];
			if (itemsList && itemsList.length > 0) {
				const diffItems = mapScanItemsToDiffItems(itemsList);
				if (diffItems.length === 0) {
					showToast("В файле не найдено строк с услугами или ценами", "warning");
					return;
				}
				setMappingDiffItems(diffItems);
				setIsMappingDiffOpen(true);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Сбой сканирования прейскуранта";
			setScannerError(msg);
			showToast(msg, "error");
		} finally {
			setIsScanningPricelist(false);
		}
	};

	const handleProcessScannerFile = (file: File) => {
		const reader = new FileReader();
		reader.onload = async () => {
			const resultStr = reader.result as string;
			const base64 = resultStr.split(",")[1] || "";
			setScannerFile({ name: file.name, base64, size: file.size });
			await runScannerRequest({ fileBase64: base64, filename: file.name });
		};
		reader.readAsDataURL(file);
	};

	const handleCommitPricelistDiff = async (approvedItems: readonly IngestedMappingItem[]) => {
		setIsCommittingImport(true);
		setScannerError(null);
		try {
			const headers = staffMutationHeaders(
				(mergedProps.accessHeaders as SettingsAccessHeaders | undefined) ??
					(appLogic?.accessHeaders as SettingsAccessHeaders | undefined) ??
					accessHeaders,
			);
			const payload = {
				commit: true, collisionStrategy: scannerCollisionStrategy,
				approvedItems: approvedItems.map((it) => ({
					cleanedTitle: it.cleanedTitle, code: it.code804n ? undefined : it.cleanedTitle,
					code804n: it.code804n,
					category: it.category, specialty: it.specialty, priceRub: it.priceRub,
					durationMinutes: 30, suggestedAction: it.suggestedAction,
					matchedExistingServiceId: it.matchedExistingServiceId, isApproved: true,
				})),
				filename: scannerFile?.name || "pricelist.csv",
			};
			const data = await scanAndImportPricelistApi(payload, {
				headers,
				fallbackErrorMessage: "Ошибка сохранения прейскуранта",
			});
			const count = typeof data.committedCount === "number" ? data.committedCount : approvedItems.length;
			showToast(`Прейскурант сохранён: ${count} услуг в каталоге клиники`, "success");
			setIsMappingDiffOpen(false);
			setIsNativeScannerDropzoneOpen(false);
			setScannerFile(null);
			setScannerText("");

			if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
			else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
			else if (typeof appLogic?.loadClinicSettings === "function") await appLogic.loadClinicSettings();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось сохранить прейскурант";
			setScannerError(msg);
			showToast(msg, "error");
		} finally {
			setIsCommittingImport(false);
		}
	};

	const handleDirectFlatImport = async (opts: { fileBase64?: string; filename?: string; rawContent?: string }) => {
		setIsCommittingImport(true);
		setScannerError(null);
		try {
			const headers = staffMutationHeaders(
				(mergedProps.accessHeaders as SettingsAccessHeaders | undefined) ??
					(appLogic?.accessHeaders as SettingsAccessHeaders | undefined) ??
					accessHeaders,
			);
			const payload = {
				commit: true, collisionStrategy: scannerCollisionStrategy, filename: opts.filename || "pricelist.csv",
				...(opts.fileBase64 ? { fileBase64: opts.fileBase64 } : {}),
				...(opts.rawContent ? { rawContent: opts.rawContent } : {}),
			};
			const data = await scanAndImportPricelistApi(payload, {
				headers,
				fallbackErrorMessage: "Ошибка импорта прейскуранта",
			});
			const scanResultNode = isPlainRecord(data.scanResult) ? data.scanResult : null;
			const scanItemsCount = Array.isArray(scanResultNode?.items) ? scanResultNode.items.length : 0;
			const count = typeof data.committedCount === "number" ? data.committedCount : scanItemsCount;
			showToast(`Прейскурант импортирован: ${count} услуг в каталоге клиники`, "success");
			setIsNativeScannerDropzoneOpen(false);
			setScannerFile(null);
			setScannerText("");

			if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
			else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
			else if (typeof appLogic?.loadClinicSettings === "function") await appLogic.loadClinicSettings();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось импортировать прейскурант";
			setScannerError(msg);
			showToast(msg, "error");
		} finally {
			setIsCommittingImport(false);
		}
	};

	const openNewServiceModal = () => {
		setEditServiceForm({
			...NEW_SERVICE_TEMPLATE, catalogCode: "", standardCode: "", order804nCode: "", materialsCostRub: 0,
		});
		setPriceRubInput("");
		setPriceProblem(null);
		setEditServiceId("new");
	};

	const openEditServiceModal = (item: ServiceCatalogItem) => {
		const statutoryCode = item.standardCode || item.catalogCode || item.order804nCode || item.code || "";
		setEditServiceForm({
			title: item.title, code: item.code || "", catalogCode: statutoryCode,
			standardCode: statutoryCode, order804nCode: statutoryCode, category: item.category,
			specialty: item.specialty, basePriceRub: item.basePriceRub ?? item.priceRub ?? (item.priceKopecks ? kopecksToRubles(item.priceKopecks) : 0),
			materialsCostRub: item.materialsCostRub ?? 0, durationMinutes: item.durationMinutes || 30,
			taxDeductible: item.taxDeductible,
			vatRate: item.vatRate === "vat_20" || item.vatRate === "vat_0" || item.vatRate === "vat_exempt" ? item.vatRate : "vat_exempt",
			active: item.isActive !== false && item.active !== false,
		});
		setPriceRubInput(rubToPriceInput(item.basePriceRub ?? item.priceRub ?? (item.priceKopecks ? kopecksToRubles(item.priceKopecks) : 0)));
		setPriceProblem(null);
		setEditServiceId(item.id);
	};

	const resetFilters = () => {
		setSearchQuery("");
		setSelectedCategoryFilter("all");
	};

	const handleImportSuccess = async () => {
		if (typeof mergedProps.refreshDashboard === "function") await mergedProps.refreshDashboard();
		else if (typeof appLogic?.refreshDashboard === "function") await appLogic.refreshDashboard();
		else if (typeof appLogic?.loadClinicSettings === "function") await appLogic.loadClinicSettings();
	};

	return {
		mergedProps, appLogic, dashboard, accessHeaders,
		serviceCategoryLabels, specialtyLabels, pricelistSourceKindLabels, pricelistSourceKind,
		setPricelistSourceKind, clearPricelistImage, setPricelistAnalysis,
		pricelistText, setPricelistText, pricelistImageName, attachPricelistImage,
		usePricelistAi, setUsePricelistAi, analyzePricelist, isPricelistAnalyzing,
		pricelistImageBase64, pricelistAnalysis, pricelistParserModeLabels,
		// State
		activeTab, setActiveTab, searchQuery, setSearchQuery,
		selectedCategoryFilter, setSelectedCategoryFilter,
		isServicePricelistModalOpen, setIsServicePricelistModalOpen,
		categoryLimits, setCategoryLimits,
		isCodesMenuOpen, setIsCodesMenuOpen, codesMenuRef,
		is804nCodesMenuOpen: isCodesMenuOpen, setIs804nCodesMenuOpen: setIsCodesMenuOpen, codes804nMenuRef: codesMenuRef,
		editServiceId, setEditServiceId, editServiceForm, setEditServiceForm,
		priceRubInput, setPriceRubInput, priceProblem, setPriceProblem,
		isSaving, deletingServiceId, isSeedingBaseline,
		isNativeScannerDropzoneOpen, setIsNativeScannerDropzoneOpen,
		scannerMode, setScannerMode, scannerDragOver, setScannerDragOver,
		scannerFile, setScannerFile, scannerText, setScannerText,
		scannerCollisionStrategy, setScannerCollisionStrategy,
		isScanningPricelist, scannerError,
		isMappingDiffOpen, setIsMappingDiffOpen,
		mappingDiffItems, setMappingDiffItems,
		isCommittingImport, nativeFileInputRef, fileInputRef,
		// Computed
		typedServiceCatalog, filteredCatalog, groupedCatalog,
		modalInitialItems, existingCatalogReferences,
		// Handlers
		handleSaveService, handleDeleteService, handleSaveCatalog,
		handleExportCsv, handlePrintPricelist, handleImportCsvFile,
		handleSeedStandardCatalog, handleSeedBaseline804n: handleSeedStandardCatalog,
		runScannerRequest, handleProcessScannerFile, handleCommitPricelistDiff,
		handleDirectFlatImport, openNewServiceModal, openEditServiceModal,
		resetFilters, handleImportSuccess,
	};
}

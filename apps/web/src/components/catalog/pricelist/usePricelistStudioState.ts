/**
 * apps/web/src/components/catalog/pricelist/usePricelistStudioState.ts
 *
 * Канонический стейт и обработчики Студии Прейскуранта DENTE CRM.
 * Мандаты: 8b/8zi (<350 строк), 8e (автономия врача), 8be (Zero Any).
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	CANONICAL_PRICELIST_PRESETS,
	type PricelistCategoryKey,
	type PricelistClinicalBundle,
	type PricelistStudioItem,
	calculatePricelistStats,
	filterPricelist,
	getSpecialtyForCategory,
	kopecksToRublesExact,
	loadCanonicalPricelist,
	normalizeCategoryFromBackend,
	parseRublesToKopecks,
	saveCanonicalPricelist,
	fetchPricelistFromBackend,
	syncServiceItemToBackend,
	batchSyncPricelistToBackend,
} from "../pricelistCatalogData";
import { printPricelistA4 } from "../../settings/pricesTab/pricesExportPrintHelpers";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	fetchPricelistCategoriesApi,
	fetchServiceBomApi,
	type PricelistCategory,
	type ServiceBomDetails,
} from "../../../services/pricelistApi";
import { showToast as showGlobalToast } from "../../GlobalToast";
import { countLabel } from "../../../lib/russianPlural";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine";
import { escapeCsvCell, kopecksToRubles, resolveClinicDisplayName, rublesToKopecks, type DentalSpecialty } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing";
import {
	STATUTORY_VAT_EXEMPTION_NOTE,
	type DoctorSpecialty,
	type ServiceCategory,
	type ServicePricelistItem,
} from "./servicePricelistPresets";

function mapStudioCategoryToServiceCategory(cat: PricelistCategoryKey): ServiceCategory {
	switch (cat) {
		case "implantology":
			return "surgery";
		case "diagnostics":
			return "radiology";
		default:
			return cat;
	}
}

function mapSpecialtyToDoctorSpecialty(spec: DentalSpecialty): DoctorSpecialty {
	switch (spec) {
		case "therapist":
		case "surgeon":
		case "orthopedist":
		case "orthodontist":
		case "pediatric":
		case "hygienist":
		case "radiologist":
			return spec;
		case "implantologist":
			return "surgeon";
		case "periodontist":
			return "therapist";
		case "universal":
		default:
			return "general";
	}
}

export type PricelistInputItem =
	| PricelistStudioItem
	| ServicePricelistItem
	| (Partial<PricelistStudioItem> & Partial<ServicePricelistItem> & {
			readonly id?: string | undefined;
			readonly title?: string | undefined;
			readonly code?: string | undefined;
			readonly category?: string | undefined;
			readonly priceRub?: number | undefined;
			readonly basePriceRub?: number | undefined;
			readonly durationMin?: number | undefined;
			readonly materialsCostRub?: number | undefined;
			readonly costRub?: number | undefined;
			readonly active?: boolean | undefined;
	  });

export interface UsePricelistStudioStateOptions {
	readonly isOpen: boolean;
	readonly organizationId?: string | null | undefined;
	readonly initialItems?: readonly PricelistInputItem[] | undefined;
	readonly onSaveCatalog?: ((items: readonly PricelistStudioItem[]) => void) | undefined;
	readonly onApplyBundleToVisit?: ((bundle: PricelistClinicalBundle) => void) | undefined;
	readonly onAddServiceToInvoice?: ((item: PricelistStudioItem) => void) | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly clinicLicense?: string | undefined;
	readonly chiefDoctorName?: string | undefined;
}

function readStr(obj: object, key: string): string | undefined {
	const val: unknown = Reflect.get(obj, key);
	return typeof val === "string" && val.length > 0 ? val : undefined;
}

function readNum(obj: object, key: string): number | undefined {
	const val: unknown = Reflect.get(obj, key);
	return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function readBool(obj: object, key: string): boolean | undefined {
	const val: unknown = Reflect.get(obj, key);
	return typeof val === "boolean" ? val : undefined;
}

export type PricelistMoneyParseResult =
	| { readonly ok: true; readonly kopecks: number }
	| { readonly ok: false; readonly error: string };

export function parsePricelistPriceInput(raw: string): PricelistMoneyParseResult {
	const parsed = parseStrictRublesToKopecks(raw);
	if (parsed === null || parsed < 0) {
		return {
			ok: false,
			error: "Укажите корректную цену (например: 1500 или 1500,50)",
		};
	}
	return { ok: true, kopecks: parsed };
}

export function parsePricelistCostInput(raw: string): PricelistMoneyParseResult {
	if (raw.trim() === "") {
		return { ok: true, kopecks: 0 };
	}
	const parsed = parseStrictRublesToKopecks(raw);
	if (parsed === null || parsed < 0) {
		return {
			ok: false,
			error: "Укажите корректную себестоимость или оставьте поле пустым",
		};
	}
	return { ok: true, kopecks: parsed };
}

export function normalizeInitialPricelistItems(
	initialItems: readonly PricelistInputItem[],
): { readonly items: readonly PricelistStudioItem[]; readonly skippedCount: number } {
	const normalized: PricelistStudioItem[] = [];
	let skippedCount = 0;

	initialItems.forEach((rawItem, idx) => {
		const rawCode = readStr(rawItem, "code");
		const rawServiceCode = readStr(rawItem, "serviceCode");
		const rawRegulatoryCode = readStr(rawItem, "regulatoryCode");
		const rawPriceKopecks = readNum(rawItem, "priceKopecks");
		const rawPriceRub = readNum(rawItem, "priceRub");
		const rawBasePriceRub = readNum(rawItem, "basePriceRub");
		const resolvedPriceKopecks =
			rawPriceKopecks !== undefined
				? Math.round(rawPriceKopecks)
				: rawPriceRub !== undefined
					? rublesToKopecks(rawPriceRub)
					: rawBasePriceRub !== undefined
						? rublesToKopecks(rawBasePriceRub)
						: null;

		if (resolvedPriceKopecks === null || resolvedPriceKopecks < 0) {
			skippedCount += 1;
			return;
		}

		const rawCostKopecks = readNum(rawItem, "costKopecks");
		const rawMaterialCostRub = readNum(rawItem, "materialCostRub");
		const rawMaterialsCostRub = readNum(rawItem, "materialsCostRub");
		const rawCostRub = readNum(rawItem, "costRub");
		const resolvedCostKopecks =
			rawCostKopecks !== undefined
				? Math.max(0, Math.round(rawCostKopecks))
				: rawMaterialCostRub !== undefined
					? Math.max(0, rublesToKopecks(rawMaterialCostRub))
					: rawMaterialsCostRub !== undefined
						? Math.max(0, rublesToKopecks(rawMaterialsCostRub))
						: rawCostRub !== undefined
							? Math.max(0, rublesToKopecks(rawCostRub))
							: 0;

		const title = readStr(rawItem, "title")?.trim() || readStr(rawItem, "commercialTitle")?.trim() || "";
		if (!title) {
			skippedCount += 1;
			return;
		}
		const rawTags: unknown = Reflect.get(rawItem, "tags");
		const resolvedCode = rawCode || rawServiceCode || rawRegulatoryCode || "";
		normalized.push({
			id: readStr(rawItem, "id") ?? `srv-${idx}`,
			code: resolvedCode,
			serviceCode: rawServiceCode || rawCode || "",
			regulatoryCode: rawRegulatoryCode || rawCode,
			title,
			category: normalizeCategoryFromBackend(readStr(rawItem, "category")),
			priceKopecks: resolvedPriceKopecks,
			costKopecks: resolvedCostKopecks,
			durationMin: readNum(rawItem, "durationMin") ?? readNum(rawItem, "estimatedDurationMin") ?? 0,
			isActive: readBool(rawItem, "active") !== false && readBool(rawItem, "isActive") !== false,
			tags: Array.isArray(rawTags) ? rawTags.filter((t): t is string => typeof t === "string") : [],
			isBundle: Boolean(readBool(rawItem, "isBundle")),
		});
	});

	return { items: normalized, skippedCount };
}

export function parsePricelistCsvImportText(
	text: string,
): { readonly items: readonly PricelistStudioItem[]; readonly skippedCount: number } {
	if (!text.trim()) return { items: [], skippedCount: 0 };
	const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
	if (lines.length <= 1) return { items: [], skippedCount: 0 };

	const importedItems: PricelistStudioItem[] = [];
	let skippedCount = 0;

	for (let i = 1; i < lines.length; i++) {
		const line = lines[i];
		if (!line) continue;
		const delimiter = line.includes(";") ? ";" : ",";
		const parts = line.split(delimiter).map((p) => p.trim().replace(/^"|"$/g, ""));
		if (parts.length < 3) {
			skippedCount += 1;
			continue;
		}
		const code = parts[0] || "";
		const title =
			parts.length >= 4
				? (parts[2] ?? "").trim()
				: (parts[2] && Number.isNaN(Number(parts[2])) ? parts[2] : parts[1])?.trim() || "";
		if (!title) {
			skippedCount += 1;
			continue;
		}
		const priceCandidates = parts.length >= 4 ? parts.slice(3) : parts.slice(2);
		const rawPrice = priceCandidates.find((p) => /^\d+([.,]\d+)?$/.test(p));
		if (rawPrice === undefined) {
			skippedCount += 1;
			continue;
		}
		const parsedPrice = parsePricelistPriceInput(rawPrice);
		if (!parsedPrice.ok) {
			skippedCount += 1;
			continue;
		}
		importedItems.push({
			id: `imp-${Date.now()}-${i}`,
			code,
			serviceCode: code,
			title,
			category: "therapy",
			priceKopecks: parsedPrice.kopecks,
			costKopecks: 0,
			durationMin: 0,
			isActive: true,
		});
	}

	return { items: importedItems, skippedCount };
}

export function usePricelistStudioState({
	isOpen,
	organizationId,
	initialItems,
	onSaveCatalog,
	onApplyBundleToVisit,
	onAddServiceToInvoice,
	clinicName = resolveClinicDisplayName("", {
		isDemo: isDemoShowcaseMode(),
		demoFallback: "Стоматологическая клиника (демо)",
		fallback: "",
	}),
	clinicAddress,
	clinicPhone,
	clinicLicense,
	chiefDoctorName,
}: UsePricelistStudioStateOptions) {
	const storeOrgId = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? null);
	const effectiveOrgId = organizationId ?? storeOrgId ?? undefined;
	const prevOrgIdRef = useRef<string | undefined>(effectiveOrgId);

	const [items, setItems] = useState<readonly PricelistStudioItem[]>(() => {
		if (initialItems && initialItems.length > 0) {
			return normalizeInitialPricelistItems(initialItems).items;
		}
		return loadCanonicalPricelist(effectiveOrgId);
	});

	useEffect(() => {
		const hasInitial = Boolean(initialItems && initialItems.length > 0);
		if (prevOrgIdRef.current !== effectiveOrgId) {
			prevOrgIdRef.current = effectiveOrgId;
			if (!hasInitial) {
				setItems(loadCanonicalPricelist(effectiveOrgId));
			}
		}
		if (!isOpen || hasInitial) return;
		let cancelled = false;
		fetchPricelistFromBackend(undefined, effectiveOrgId)
			.then((backendItems) => {
				if (cancelled || !backendItems) return;
				setItems(backendItems);
			})
			.catch((err) => {
				if (cancelled) return;
				clientLogger.warn("[PricelistStudioModal] Failed to fetch pricelist from backend", err, {
					module: "usePricelistStudioState",
				});
				showGlobalToast("Не удалось загрузить прейскурант с сервера", "warning");
			});
		return () => {
			cancelled = true;
		};
	}, [isOpen, initialItems, effectiveOrgId]);

	const [selectedCategory, setSelectedCategory] = useState<PricelistCategoryKey | "all">("all");
	const [searchQuery, setSearchQuery] = useState("");
	const [toastText, setToastText] = useState<string | null>(null);
	const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
	const [inlinePriceInput, setInlinePriceInput] = useState("");
	const [isDrawerOpen, setIsDrawerOpen] = useState(false);
	const [editingItem, setEditingItem] = useState<PricelistStudioItem | null>(null);
	const [backendCategories, setBackendCategories] = useState<readonly PricelistCategory[]>([]);
	const [activeServiceBom, setActiveServiceBom] = useState<ServiceBomDetails | null>(null);
	const [isBomLoading, setIsBomLoading] = useState(false);
	const [bomError, setBomError] = useState<string | null>(null);

	useEffect(() => {
		if (!isOpen || typeof fetch !== "function") return;
		const controller = new AbortController();
		void fetchPricelistCategoriesApi({ signal: controller.signal })
			.then((categories) => {
				if (controller.signal.aborted) return;
				setBackendCategories(categories);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[PricelistStudioModal] Не удалось загрузить категории услуг", err, {
					module: "usePricelistStudioState",
				});
			});
		return () => {
			controller.abort();
		};
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen || !isDrawerOpen || !editingItem || typeof fetch !== "function") {
			setActiveServiceBom(null);
			setBomError(null);
			setIsBomLoading(false);
			return;
		}
		if (
			editingItem.id.startsWith("srv-") ||
			editingItem.id.startsWith("imp-") ||
			editingItem.id.startsWith("bundle-")
		) {
			setActiveServiceBom(null);
			setBomError(null);
			setIsBomLoading(false);
			return;
		}
		const controller = new AbortController();
		setIsBomLoading(true);
		setBomError(null);
		void fetchServiceBomApi(editingItem.id, { signal: controller.signal })
			.then((bom) => {
				if (controller.signal.aborted) return;
				setActiveServiceBom(bom);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				const msg = err instanceof Error ? err.message : "Не удалось загрузить техкарту материалов.";
				setActiveServiceBom(null);
				setBomError(msg);
				clientLogger.warn("[PricelistStudioModal] Не удалось загрузить техкарту услуги", err, {
					module: "usePricelistStudioState",
				});
			})
			.finally(() => {
				if (!controller.signal.aborted) setIsBomLoading(false);
			});
		return () => {
			controller.abort();
		};
	}, [isOpen, isDrawerOpen, editingItem]);
	const [formCode, setFormCode] = useState("");
	const [formTitle, setFormTitle] = useState("");
	const [formCategory, setFormCategory] = useState<PricelistCategoryKey>("therapy");
	const [formPriceRub, setFormPriceRub] = useState("");
	const [formCostRub, setFormCostRub] = useState("");
	const [formDuration, setFormDuration] = useState("30");

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (toastTimeoutRef.current) {
				clearTimeout(toastTimeoutRef.current);
				toastTimeoutRef.current = null;
			}
		};
	}, []);

	const showToast = (text: string) => {
		if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
		setToastText(text);
		toastTimeoutRef.current = setTimeout(() => {
			setToastText(null);
			toastTimeoutRef.current = null;
		}, 2500);
	};

	const filteredItems = useMemo(
		() => filterPricelist(items, selectedCategory, searchQuery),
		[items, selectedCategory, searchQuery],
	);
	const stats = useMemo(() => calculatePricelistStats(items), [items]);

	const commitItemsUpdate = (newItems: readonly PricelistStudioItem[], itemToSync?: PricelistStudioItem) => {
		setItems(newItems);
		saveCanonicalPricelist(newItems, effectiveOrgId);
		if (itemToSync) {
			syncServiceItemToBackend(itemToSync)
				.then((result) => {
					if (!result.success) {
						clientLogger.warn("[PricelistStudioModal] Sync item returned unsuccessful result", { id: itemToSync.id }, {
							module: "usePricelistStudioState",
						});
						showGlobalToast("Изменения сохранены локально, не удалось синхронизировать с сервером", "warning");
					}
				})
				.catch((err) => {
					clientLogger.warn("[PricelistStudioModal] Failed to sync item to backend", err, {
						module: "usePricelistStudioState",
					});
					showGlobalToast("Не удалось синхронизировать позицию с сервером", "warning");
				});
		}
		if (onSaveCatalog) onSaveCatalog(newItems);
	};

	const handleOpenCreate = () => {
		setEditingItem(null);
		setFormCode("");
		setFormTitle("");
		setFormCategory(selectedCategory === "all" ? "therapy" : selectedCategory);
		setFormPriceRub("");
		setFormCostRub("");
		setFormDuration("30");
		setIsDrawerOpen(true);
	};

	const handleOpenEdit = (item: PricelistStudioItem) => {
		setEditingItem(item);
		setFormCode(item.code);
		setFormTitle(item.title);
		setFormCategory(item.category);
		setFormPriceRub(kopecksToRublesExact(item.priceKopecks));
		setFormCostRub(item.costKopecks > 0 ? kopecksToRublesExact(item.costKopecks) : "");
		setFormDuration(String(item.durationMin));
		setIsDrawerOpen(true);
	};

	const handleSaveForm = (e: React.FormEvent) => {
		e.preventDefault();
		const finalTitle = formTitle.trim();
		if (!finalTitle) {
			showToast("Укажите название услуги");
			return;
		}
		const parsedPrice = parsePricelistPriceInput(formPriceRub);
		if (!parsedPrice.ok) {
			showToast(parsedPrice.error);
			return;
		}
		const parsedCost = parsePricelistCostInput(formCostRub);
		if (!parsedCost.ok) {
			showToast(parsedCost.error);
			return;
		}
		const parsedDur = formDuration.trim() === "" ? 0 : parseStrictFiniteNumber(formDuration);
		if (parsedDur === null || !Number.isInteger(parsedDur) || parsedDur < 0) {
			showToast("Укажите длительность в минутах");
			return;
		}
		const priceKop = parsedPrice.kopecks;
		const costKop = parsedCost.kopecks;
		const durMin = parsedDur;

		if (editingItem) {
			const updatedItem: PricelistStudioItem = {
				...editingItem,
				code: formCode.trim() || editingItem.code,
				serviceCode: formCode.trim() || editingItem.serviceCode,
				title: finalTitle,
				category: formCategory,
				priceKopecks: priceKop,
				costKopecks: costKop,
				durationMin: durMin,
			};
			const updated = items.map((i) => (i.id === editingItem.id ? updatedItem : i));
			commitItemsUpdate(updated, updatedItem);
			showToast(`Услуга «${finalTitle}» сохранена`);
		} else {
			const trimmedCode = formCode.trim();
			const newItem: PricelistStudioItem = {
				id: `srv-${Date.now()}`,
				code: trimmedCode,
				serviceCode: trimmedCode,
				title: finalTitle,
				category: formCategory,
				priceKopecks: priceKop,
				costKopecks: costKop,
				durationMin: durMin,
				isActive: true,
			};
			commitItemsUpdate([newItem, ...items], newItem);
			showToast(`Услуга «${finalTitle}» добавлена`);
		}
		setIsDrawerOpen(false);
	};

	const handleInlinePriceSave = (itemId: string) => {
		const parsedPrice = parsePricelistPriceInput(inlinePriceInput);
		if (!parsedPrice.ok) {
			showToast(parsedPrice.error);
			setEditingPriceId(null);
			return;
		}
		let updatedItem: PricelistStudioItem | undefined;
		const updated = items.map((i) => {
			if (i.id === itemId) {
				updatedItem = { ...i, priceKopecks: parsedPrice.kopecks };
				return updatedItem;
			}
			return i;
		});
		commitItemsUpdate(updated, updatedItem);
		setEditingPriceId(null);
		showToast("Цена обновлена");
	};

	const handleToggleActive = (itemId: string) => {
		let updatedItem: PricelistStudioItem | undefined;
		const updated = items.map((i) => {
			if (i.id === itemId) {
				updatedItem = { ...i, isActive: !i.isActive };
				return updatedItem;
			}
			return i;
		});
		commitItemsUpdate(updated, updatedItem);
		showToast("Статус услуги изменен");
	};

	const handleApplyQuickBundle = (bundle: PricelistClinicalBundle) => {
		const existing = items.find((i) => i.title === bundle.title);
		if (existing) {
			showToast(`Пакет «${bundle.shortTitle}» уже в прейскуранте`);
			if (onApplyBundleToVisit) onApplyBundleToVisit(bundle);
			if (onAddServiceToInvoice) onAddServiceToInvoice(existing);
			return;
		}

		const isDemo = isDemoShowcaseMode();
		const newBundleItem: PricelistStudioItem = {
			id: `bundle-${Date.now()}`,
			code: bundle.id,
			serviceCode: bundle.id,
			title: bundle.title,
			category: bundle.category,
			priceKopecks: isDemo ? bundle.priceKopecks : 0,
			costKopecks: 0,
			durationMin: 0,
			isActive: true,
			isBundle: true,
			tags: ["пакет", "комплекс", "под ключ", ...bundle.items],
		};

		commitItemsUpdate([newBundleItem, ...items], newBundleItem);
		showToast(
			isDemo
				? `Клинический комплекс «${bundle.shortTitle}» добавлен в прейскурант`
				: `Комплекс «${bundle.shortTitle}» добавлен без цены — укажите стоимость в списке`,
		);
		if (onApplyBundleToVisit) onApplyBundleToVisit(bundle);
		if (onAddServiceToInvoice) onAddServiceToInvoice(newBundleItem);
	};

	const handleLoadPresetCatalog = () => {
		const presets = [...CANONICAL_PRICELIST_PRESETS];
		commitItemsUpdate(presets);
		if (typeof window !== "undefined") {
			batchSyncPricelistToBackend(presets)
				.then((ok) => {
					if (!ok) {
						clientLogger.warn("[PricelistStudioModal] Preset batch sync returned unsuccessful status", undefined, {
							module: "usePricelistStudioState",
						});
						showGlobalToast("Типовой прайс сохранён локально, сервер недоступен", "warning");
					}
				})
				.catch((err) => {
					clientLogger.warn("[PricelistStudioModal] Failed to batch sync preset catalog", err, {
						module: "usePricelistStudioState",
					});
					showGlobalToast("Не удалось отправить типовой прайс на сервер", "warning");
				});
		}
		showToast(`Загружен типовой прайс (${countLabel(presets.length, "позиция", "позиции", "позиций")})`);
	};

	const handleExportCsv = () => {
		const rowLine = (cells: readonly (string | number | undefined | null)[]): string =>
			cells.map((c) => escapeCsvCell(c)).join(";");
		const csvRows = [
			rowLine(["Код", "Категория", "Наименование процедуры", "Цена (руб)", "Себестоимость (руб)", "Длительность (мин)", "Активна"]),
			...items.map((i) =>
				rowLine([
					i.code,
					i.category,
					i.title,
					kopecksToRublesExact(i.priceKopecks),
					kopecksToRublesExact(i.costKopecks),
					i.durationMin,
					i.isActive ? "Да" : "Нет",
				]),
			),
		];
		const blob = new Blob(["\uFEFF" + csvRows.join("\r\n")], {
			type: "text/csv;charset=utf-8;",
		});
		const link = document.createElement("a");
		const objectUrl = URL.createObjectURL(blob);
		try {
			const storeState = useAppStore.getState();
			const rawTz =
				storeState.clinicProfileDraft?.timezone ?? storeState.dashboard?.clinicSettings?.profile?.timezone;
			const clinicTz =
				typeof rawTz === "string" && isValidIanaTimeZone(rawTz.trim())
					? rawTz.trim()
					: DEFAULT_CLINIC_TIMEZONE;
			link.href = objectUrl;
			link.download = `Прейскурант_${getClinicTodayYmd(clinicTz)}.csv`;
			link.click();
		} finally {
			URL.revokeObjectURL(objectUrl);
		}
		showToast("Экспортировано в CSV");
	};

	const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;

		const reader = new FileReader();
		reader.onload = (event) => {
			const text = String(event.target?.result ?? "");
			const { items: importedItems, skippedCount } = parsePricelistCsvImportText(text);

			if (importedItems.length > 0) {
				const merged = [...importedItems, ...items];
				commitItemsUpdate(merged);
				batchSyncPricelistToBackend(importedItems)
					.then((ok) => {
						if (!ok) {
							clientLogger.warn("[PricelistStudioModal] Batch sync returned unsuccessful status", undefined, {
								module: "usePricelistStudioState",
							});
							showGlobalToast("Импорт сохранён локально, сервер недоступен", "warning");
						}
					})
					.catch((err) => {
						clientLogger.warn("[PricelistStudioModal] Failed to batch sync imported items", err, {
							module: "usePricelistStudioState",
						});
						showGlobalToast("Не удалось синхронизировать импорт с сервером", "warning");
					});
				showToast(
					skippedCount > 0
						? `Импортировано ${importedItems.length} позиций, пропущено ${skippedCount} без корректной цены`
						: `Импортировано ${importedItems.length} позиций из CSV`,
				);
			} else if (skippedCount > 0) {
				showToast(`Ни одна позиция не импортирована: пропущено ${skippedCount} строк без корректной цены`);
			}
		};
		reader.readAsText(file);
		e.target.value = "";
	};

	const handlePrintA4 = () => {
		const printableItems: ServicePricelistItem[] = items.map((it) => {
			const priceRub = kopecksToRubles(it.priceKopecks);
			return {
				id: it.id,
				code804n: it.regulatoryCode || it.serviceCode || it.code || "",
				commercialTitle: it.title,
				statutoryTitle804n: it.title,
				category: mapStudioCategoryToServiceCategory(it.category),
				specialty: mapSpecialtyToDoctorSpecialty(getSpecialtyForCategory(it.category)),
				basePriceRub: priceRub,
				basePriceKopecks: it.priceKopecks,
				materialCostRub: kopecksToRubles(it.costKopecks),
				labCostRub: 0,
				estimatedDurationMin: it.durationMin,
				vatRate: 0 as const,
				vatExemptionArticle: STATUTORY_VAT_EXEMPTION_NOTE,
				icd10Indications: [],
				isActive: it.isActive,
				isArchived: !it.isActive,
				tags: it.tags ? [...it.tags] : [],
			};
		});

		printPricelistA4(
			{
				name: clinicName || "Стоматологическая клиника",
				address: clinicAddress || "",
				phone: clinicPhone || "",
				license: clinicLicense || "",
				chiefDoctor: chiefDoctorName || "",
			},
			printableItems,
		);
	};

	const applyBulkAdjustedMap = (updatedMap: ReadonlyMap<string, number>) => {
		const updated = items.map((item) => {
			const nextKop = updatedMap.get(item.id);
			return nextKop !== undefined ? { ...item, priceKopecks: nextKop } : item;
		});
		setItems(updated);
		saveCanonicalPricelist(updated, effectiveOrgId);
		if (onSaveCatalog) {
			onSaveCatalog(updated);
		}
		showToast(`Индексация применена (${updatedMap.size} поз.)`);
	};

	return {
		items,
		selectedCategory,
		setSelectedCategory,
		searchQuery,
		setSearchQuery,
		toastText,
		editingPriceId,
		setEditingPriceId,
		inlinePriceInput,
		setInlinePriceInput,
		isDrawerOpen,
		setIsDrawerOpen,
		editingItem,
		backendCategories,
		activeServiceBom,
		isBomLoading,
		bomError,
		formCode,
		setFormCode,
		formTitle,
		setFormTitle,
		formCategory,
		setFormCategory,
		formPriceRub,
		setFormPriceRub,
		formCostRub,
		setFormCostRub,
		formDuration,
		setFormDuration,
		fileInputRef,
		filteredItems,
		stats,
		handleOpenCreate,
		handleOpenEdit,
		handleSaveForm,
		handleInlinePriceSave,
		handleToggleActive,
		handleApplyQuickBundle,
		handleLoadPresetCatalog,
		handleExportCsv,
		handleImportFileChange,
		handlePrintA4,
		applyBulkAdjustedMap,
	};
}

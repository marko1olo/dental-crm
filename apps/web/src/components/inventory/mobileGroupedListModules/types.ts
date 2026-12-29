import { Layers, Package, ShieldCheck, Sparkles, Syringe, Target } from "lucide-react";
import type React from "react";
import type { InventoryItem } from "../inventoryDataMappers.js";

export type MobileInventoryCategoryType =
	| "all"
	| "materials"
	| "anesthesia"
	| "filling"
	| "endo"
	| "implant"
	| "surgery"
	| "impression"
	| "ppe";

export interface MobileInventoryCategory {
	readonly id: MobileInventoryCategoryType;
	readonly label: string;
	readonly icon: React.ComponentType<{ size?: number; className?: string }>;
}

export const MOBILE_INVENTORY_CATEGORIES: readonly MobileInventoryCategory[] = [
	{ id: "all", label: "Все", icon: Package },
	{ id: "materials", label: "Материалы", icon: Layers },
	{ id: "anesthesia", label: "Анестезия", icon: Syringe },
	{ id: "filling", label: "Терапия", icon: Sparkles },
	{ id: "endo", label: "Эндодонтия", icon: Target },
	{ id: "implant", label: "Имплантаты", icon: Package },
	{ id: "surgery", label: "Хирургия", icon: ShieldCheck },
	{ id: "impression", label: "Слепочные", icon: Layers },
	{ id: "ppe", label: "СИЗ", icon: ShieldCheck },
];

function classifyExplicitCategory(rawCategory: string): MobileInventoryCategoryType | null {
	const cat = rawCategory.trim().toLowerCase();
	if (!cat) return null;
	if (cat === "anesthesia" || cat.includes("анестез") || cat.includes("анестет")) return "anesthesia";
	if (cat === "endo" || cat === "endo_file" || cat.includes("эндо")) return "endo";
	if (cat === "implant" || cat === "implant_system" || cat.includes("имплант")) return "implant";
	if (cat === "prostho_a_silicone" || cat.includes("слепоч") || cat.includes("оттиск") || cat.includes("ортоп")) return "impression";
	if (cat === "ppe" || cat === "disposables" || cat === "consumables" || cat.includes("сиз") || cat.includes("расход")) return "ppe";
	if (cat === "surgery" || cat === "suture" || cat.includes("хирург") || cat.includes("шовн")) return "surgery";
	if (cat === "therapy" || cat === "composite" || cat.includes("терапи") || cat.includes("композит") || cat.includes("пломб") || cat.includes("адгезив")) return "filling";
	if (cat === "material" || cat === "materials" || cat.includes("материал")) return "materials";
	return null;
}

export function getItemCategoryType(item: InventoryItem): MobileInventoryCategoryType {
	const explicit = classifyExplicitCategory(item.category || "");
	if (explicit) return explicit;

	const name = (item.name || "").toLowerCase();
	if (
		!name.includes("игл") &&
		(name.includes("анестез") || name.includes("карпул") || name.includes("артикаин") ||
			name.includes("лидокаин") || name.includes("мепивакаин"))
	) {
		return "anesthesia";
	}
	if (name.includes("имплант")) return "implant";
	if (name.includes("эндо") || name.includes("гуттаперч") || name.includes("файл") || name.includes("силлер") || name.includes("девавит") || name.includes("бумажн")) return "endo";
	if (name.includes("слепоч") || name.includes("оттиск") || name.includes("альгинат") || name.includes("силикон") || name.includes("а-силикон") || name.includes("с-силикон")) return "impression";
	if (name.includes("сиз") || name.includes("перчатк") || name.includes("маск") || name.includes("нагрудник") || name.includes("шапочк") || name.includes("бахил") || name.includes("дезинфек") || name.includes("слюноотсос") || name.includes("валик") || name.includes("простын")) return "ppe";
	if (name.includes("шовн") || name.includes("мембран") || name.includes("хирург")) return "surgery";
	if (name.includes("композит") || name.includes("пломб") || name.includes("бонд") || name.includes("адгезив") || name.includes("трави") || name.includes("паста")) return "filling";
	return "all";
}

export function matchesCategory(item: InventoryItem, category: MobileInventoryCategoryType): boolean {
	if (category === "all") return true;
	return getItemCategoryType(item) === category;
}

export interface MobileInventoryGroupedListProps {
	readonly items: readonly InventoryItem[];
	readonly organizationId: string;
	readonly searchQuery: string;
	readonly onSearchChange: (query: string) => void;
	readonly onClearSearch: () => void;
	readonly selectedCategory: MobileInventoryCategoryType;
	readonly onSelectCategory: (category: MobileInventoryCategoryType) => void;
	readonly onQuickDeduct?: ((item: InventoryItem, quantity?: number) => void | Promise<void>) | undefined;
	readonly onReceiveItem?: ((item: InventoryItem, quantity?: number, lotNumber?: string, expDate?: string) => void | Promise<void>) | undefined;
	readonly onSelectItem?: ((item: InventoryItem) => void) | undefined;
	readonly onEditItem?: ((item: InventoryItem) => void) | undefined;
	readonly onOpenAddModal?: (() => void) | undefined;
	readonly onOpenInboundInvoice?: (() => void) | undefined;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenShiftDeduction?: (() => void) | undefined;
	readonly onOpenSupply?: (() => void) | undefined;
	readonly onOpenStorno?: (() => void) | undefined;
	readonly onQuickWriteoffCarpules?: (() => void | Promise<void>) | undefined;
	readonly isWritingOffCarpules?: boolean | undefined;
	readonly onRefresh?: (() => void) | undefined;
	readonly onOpenMdlpScanning?: (() => void) | undefined;
	readonly money?: ((amountRub: number) => string) | undefined;
	readonly getHeaders?: ((extra?: Record<string, string>) => Record<string, string>) | undefined;
	readonly hideTitleText?: boolean | undefined;
	readonly loadError?: string | null | undefined;
	readonly onRetry?: (() => void) | undefined;
}

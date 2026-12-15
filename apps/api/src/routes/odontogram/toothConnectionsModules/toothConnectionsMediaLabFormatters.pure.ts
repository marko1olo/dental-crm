import {
	LAB_ORDER_STATUS_LABELS_RU,
	LAB_WORK_TYPE_LABELS_RU,
} from "@dental/shared";
import { isToothReferenced } from "./toothConnectionsFormatters.pure.js";

const LAB_MATERIAL_LABELS_RU: Record<string, string> = {
	zirconia: "Диоксид циркония",
	zirconia_multilayer_gradient: "Многослойный диоксид циркония",
	emax: "Пресс-керамика E-Max",
	e_max: "Пресс-керамика E-Max",
	pfm: "Металлокерамика",
	metal_ceramic: "Металлокерамика",
	pmma: "Временная пластмасса PMMA",
	acrylic: "Акрил",
	co_cr: "Кобальт-хром (Co-Cr)",
	titanium: "Титан",
	gold: "Золотой сплав",
	composite: "Композитный материал",
};

export function formatLabMaterialRu(material: string | null | undefined): string {
	const trimmed = material?.trim();
	if (!trimmed) return "Материал не указан";
	const mapped = LAB_MATERIAL_LABELS_RU[trimmed.toLowerCase()];
	if (mapped) return mapped;
	if (/[а-яё]/i.test(trimmed)) return trimmed;
	return trimmed;
}

const LAB_WORK_TYPE_MAP = new Map<string, string>(Object.entries(LAB_WORK_TYPE_LABELS_RU));
const LAB_STATUS_MAP = new Map<string, string>(Object.entries(LAB_ORDER_STATUS_LABELS_RU));

export function formatLabWorkTypeRu(workType: string | null | undefined): string {
	const trimmed = workType?.trim();
	if (!trimmed) return "Ортопедическая конструкция";
	const direct = LAB_WORK_TYPE_MAP.get(trimmed);
	if (direct) return direct;
	const lower = trimmed.toLowerCase();
	if (lower.includes("crown")) return "Коронка";
	if (lower.includes("bridge")) return "Мостовидный протез";
	if (lower.includes("veneer")) return "Винир";
	if (lower.includes("inlay") || lower.includes("onlay")) return "Вкладка / Накладка";
	if (lower.includes("implant")) return "Протезирование на имплантате";
	if (/[а-яё]/i.test(trimmed)) return trimmed;
	return "Ортопедическая конструкция";
}

export function formatLabStatusRu(status: string | null | undefined): string {
	const trimmed = status?.trim().toLowerCase() ?? "draft";
	return LAB_STATUS_MAP.get(trimmed) ?? "В работе";
}

export function formatModalityRu(
	modality: string | null | undefined,
	kind: string | null | undefined,
): string {
	const raw = (modality || kind || "").trim().toLowerCase();
	if (raw.includes("cbct") || raw.includes("ct") || raw.includes("3d") || raw.includes("клкт")) {
		return "3D КТ (КЛКТ)";
	}
	if (raw.includes("optg") || raw.includes("opg") || raw.includes("panoram")) {
		return "Панорамный снимок ОПТГ";
	}
	if (raw.includes("photo") || raw.includes("intraoral")) {
		return "Фотопротокол";
	}
	return "Прицельный снимок RVG";
}

export function resolveWarrantyItemToothMatch(itemsJson: unknown, toothNum: number): boolean {
	if (!Array.isArray(itemsJson)) return false;
	for (const entry of itemsJson) {
		if (!entry || typeof entry !== "object") continue;
		const toothVal =
			Reflect.get(entry, "toothNumber") ??
			Reflect.get(entry, "tooth") ??
			Reflect.get(entry, "toothFdi");
		if (typeof toothVal === "number" && toothVal === toothNum) return true;
		if (typeof toothVal === "string" && isToothReferenced(toothVal, toothNum)) return true;
	}
	return false;
}

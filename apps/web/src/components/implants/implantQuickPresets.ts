/**
 * implantQuickPresets.ts — Пресеты, анатомические нормы и паспорта имплантации (DENTE CRM).
 * Реализует физиологическую норму по умолчанию и автономию хирурга (Мандаты 8e, 8n, 8x, 8ap).
 */

import {
	type CanonicalImplantSystemId,
	type FastImplantPassportData,
	type ImplantCapKind,
	formatShortEntityCode,
	generateUuidV7,
	isPermanentFdiTooth,
	kopecksToRubles,
	rublesToKopecks,
	type MischBoneDensity,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	isValidIanaTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type { ImplantStageType } from "./implantBrandTypes";
import { CANONICAL_IMPLANT_SYSTEMS, getImplantDemoReferencePrice } from "./implantCatalogData";
import { buildWarrantyPortalUrl } from "../../lib/publicPortalRoute";
import { isDemoShowcaseMode } from "../../lib/demoMode";

export type MischDensity = MischBoneDensity;
export type ImplantCapType = ImplantCapKind;
export type { FastImplantPassportData, CanonicalImplantSystemId, ImplantStageType };

export interface FastImplantSystemPreset {
	readonly brand: string;
	readonly model: string;
	readonly defaultDiameterMm: number;
	readonly defaultLengthMm: number;
	readonly defaultTorqueNcm: number;
	readonly recommendedDrillRpm: number;
}

export interface ParsedImplantBarcode {
	readonly rawBarcode: string;
	readonly article?: string | undefined;
	readonly lot?: string | undefined;
	readonly serial?: string | undefined;
	readonly expirationDate?: string | undefined;
}

export interface ImplantWarehouseStockItem {
	readonly id: string;
	readonly name: string;
	readonly category: string;
	readonly unit: string;
	readonly stockQuantity: string;
	readonly currentQty: string;
	readonly unitCostRub: string;
	readonly pricePerUnit: string;
	readonly sku?: string | null;
	readonly barcode?: string | null;
	readonly lotNumber?: string | null;
	readonly expirationDate?: string | null;
	readonly notes?: string | null;
}

export interface ImplantConsumableItem {
	readonly id: string;
	readonly name: string;
	readonly unitCostRub: string | number;
	readonly lotNumber?: string | null;
	readonly expirationDate?: string | null;
	readonly stockQuantity?: string | null;
}

export interface ImplantConsumablesStock {
	readonly grafts: readonly ImplantConsumableItem[];
	readonly membranes: readonly ImplantConsumableItem[];
	readonly sutures: readonly ImplantConsumableItem[];
}


export interface AnatomicalImplantDefaults {
	readonly toothFdi: number | null;
	readonly diameterMm: number;
	readonly lengthMm: number;
	readonly torqueNcm: number;
	readonly boneDensity: MischDensity;
	readonly capType: ImplantCapType;
	readonly isqDay0: number;
	readonly sutureMaterial: string;
}

function normalizePermanentToothFdi(toothFdi: number | null | undefined): number | null {
	return typeof toothFdi === "number" && Number.isInteger(toothFdi) && isPermanentFdiTooth(toothFdi)
		? toothFdi
		: null;
}

export const FAST_IMPLANT_SYSTEM_PRESETS: readonly FastImplantSystemPreset[] = [
	{ brand: "Osstem", model: "TS III SA", defaultDiameterMm: 4.0, defaultLengthMm: 10.0, defaultTorqueNcm: 35, recommendedDrillRpm: 800 },
	{ brand: "Dentium", model: "SuperLine SLA", defaultDiameterMm: 4.5, defaultLengthMm: 10.0, defaultTorqueNcm: 35, recommendedDrillRpm: 800 },
	{ brand: "Straumann", model: "BLX Roxolid SLActive", defaultDiameterMm: 3.75, defaultLengthMm: 10.0, defaultTorqueNcm: 35, recommendedDrillRpm: 800 },
	{ brand: "Nobel Biocare", model: "Parallel CC TiUltra", defaultDiameterMm: 4.3, defaultLengthMm: 11.5, defaultTorqueNcm: 35, recommendedDrillRpm: 800 },
	{ brand: "Ankylos", model: "C/X TissueCare", defaultDiameterMm: 4.5, defaultLengthMm: 11.0, defaultTorqueNcm: 35, recommendedDrillRpm: 800 },
	{ brand: "Astra Tech", model: "OsseoSpeed EV", defaultDiameterMm: 4.2, defaultLengthMm: 11.0, defaultTorqueNcm: 35, recommendedDrillRpm: 800 },
	{ brand: "MIS", model: "SEVEN / V3", defaultDiameterMm: 4.2, defaultLengthMm: 10.0, defaultTorqueNcm: 35, recommendedDrillRpm: 800 },
];

export const STANDARD_DIAMETERS = [3.0, 3.3, 3.5, 3.75, 4.0, 4.2, 4.3, 4.5, 5.0, 5.5, 6.0] as const;
export const STANDARD_LENGTHS = [7.0, 8.0, 8.5, 10.0, 11.0, 11.5, 12.0, 13.0, 14.0, 15.0] as const;

export const MISCH_DENSITY_NOTES: Record<MischDensity, { labelRu: string; hint: string }> = {
	D1: { labelRu: "D1 Плотная кортикальная", hint: "Передний отдел нижней челюсти. Рекомендуется нарезка резьбы (метчик)." },
	D2: { labelRu: "D2 Плотная губчатая с толстым кортикалом", hint: "Боковой отдел нижней челюсти. Идеальная плотность для немедленной нагрузки." },
	D3: { labelRu: "D3 Тонкий кортикал с пористой губчатой костью", hint: "Передний и боковой отдел верхней челюсти. Стандартное сверление." },
	D4: { labelRu: "D4 Мягкая пористая кость", hint: "Бугор верхней челюсти. Рекомендуется недопрепарирование (under-drilling)." },
	D5: { labelRu: "D5 Незрелая кость / выраженная резорбция", hint: "Зона после костной пластики или выраженная атрофия. Щадящий протокол." },
};

export function getBoneDensityByToothFdi(toothFdi: number | null | undefined): MischDensity {
	const tooth = normalizePermanentToothFdi(toothFdi);
	if (tooth === null) return "D2";
	if (tooth >= 11 && tooth <= 28) {
		if ([17, 18, 27, 28].includes(tooth)) return "D4";
		return "D3";
	}
	if (tooth >= 31 && tooth <= 48) {
		if ([31, 32, 33, 41, 42, 43].includes(tooth)) return "D1";
		if ([37, 38, 47, 48].includes(tooth)) return "D3";
		return "D2";
	}
	return "D2";
}

export function getAnatomicalImplantDefaults(toothFdi: number | null | undefined): AnatomicalImplantDefaults {
	const tooth = normalizePermanentToothFdi(toothFdi);
	const boneDensity = getBoneDensityByToothFdi(tooth);
	if (tooth === null) {
		return {
			toothFdi: null,
			diameterMm: 4.0,
			lengthMm: 10.0,
			torqueNcm: 35,
			boneDensity,
			capType: "fdm",
			isqDay0: 72,
			sutureMaterial: "Полиглактин 4-0",
		};
	}
	const toothNum = tooth % 10;
	const isUpper = tooth >= 11 && tooth <= 28;

	// Моляры (16..18, 26..28, 36..38, 46..48): стандартно 4.5 x 10 мм
	if (toothNum === 6 || toothNum === 7 || toothNum === 8) {
		return {
			toothFdi: tooth,
			diameterMm: 4.5,
			lengthMm: 10.0,
			torqueNcm: 35,
			boneDensity,
			capType: "fdm",
			isqDay0: 72,
			sutureMaterial: "Полиглактин 4-0",
		};
	}

	// Премоляры (14, 15, 24, 25, 34, 35, 44, 45): стандартно 4.0 x 10 мм
	if (toothNum === 4 || toothNum === 5) {
		return {
			toothFdi: tooth,
			diameterMm: 4.0,
			lengthMm: 10.0,
			torqueNcm: 35,
			boneDensity,
			capType: "fdm",
			isqDay0: 72,
			sutureMaterial: "Полиглактин 4-0",
		};
	}

	// Верхние резцы (11, 21, 12, 22): 3.5 x 12.0 мм
	if (isUpper && (toothNum === 1 || toothNum === 2)) {
		return {
			toothFdi: tooth,
			diameterMm: 3.5,
			lengthMm: 12.0,
			torqueNcm: 35,
			boneDensity,
			capType: "fdm",
			isqDay0: 72,
			sutureMaterial: "Полиглактин 4-0",
		};
	}

	// Клыки (13, 23, 33, 43): 4.0 x 11.5 мм
	if (toothNum === 3) {
		return {
			toothFdi: tooth,
			diameterMm: 4.0,
			lengthMm: 11.5,
			torqueNcm: 35,
			boneDensity,
			capType: "fdm",
			isqDay0: 72,
			sutureMaterial: "Полиглактин 4-0",
		};
	}

	// Нижние резцы (31, 32, 41, 42): 3.5 x 10.0 мм
	return {
		toothFdi: tooth,
		diameterMm: 3.5,
		lengthMm: 10.0,
		torqueNcm: 35,
		boneDensity,
		capType: "fdm",
		isqDay0: 72,
		sutureMaterial: "Полиглактин 4-0",
	};
}

const PURE_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function addCalendarMonthsYmd(ymd: string, monthsToAdd: number): string {
	const match = PURE_YMD_RE.exec(ymd.trim());
	if (!match) return "";
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	const day = Number.parseInt(match[3] ?? "", 10);
	if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12) {
		return "";
	}
	const totalMonths = year * 12 + (month - 1) + monthsToAdd;
	const targetYear = Math.floor(totalMonths / 12);
	const targetMonth = (totalMonths % 12) + 1;
	const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
	const targetDay = Math.min(day, daysInTargetMonth);
	return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
}

function resolveCalendarYmdInClinicTz(dateInput: string, resolvedTz: string): string {
	const trimmed = dateInput.trim();
	if (!trimmed) return "";
	if (PURE_YMD_RE.test(trimmed)) return trimmed;
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return "";
	return formatDateIsoInTimeZone(parsed, resolvedTz);
}

export function computeOsteointegrationDate(
	dateIso: string,
	toothFdi: number | null | undefined,
	clinicTimezone?: string | null | undefined,
): string {
	const validTooth = normalizePermanentToothFdi(toothFdi);
	if (validTooth === null) return "";
	const resolvedTz = resolveClinicTimeZone(clinicTimezone);
	const baseYmd = dateIso.trim()
		? resolveCalendarYmdInClinicTz(dateIso, resolvedTz)
		: getClinicTodayYmd(resolvedTz);
	if (!baseYmd) return "";
	const isUpperJaw = validTooth >= 11 && validTooth <= 28;
	const monthsToAdd = isUpperJaw ? 4 : 3;
	const targetYmd = addCalendarMonthsYmd(baseYmd, monthsToAdd);
	const match = PURE_YMD_RE.exec(targetYmd);
	if (!match) return "";
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	const day = Number.parseInt(match[3] ?? "", 10);
	return new Intl.DateTimeFormat("ru-RU", {
		timeZone: "UTC",
		day: "numeric",
		month: "long",
		year: "numeric",
	}).format(new Date(Date.UTC(year, month - 1, day)));
}

export function createDefaultPassportRecord(params: {
	toothFdi?: number | null | undefined;
	brand?: string | undefined;
	diameterMm?: number | undefined;
	lengthMm?: number | undefined;
	torqueNcm?: number | undefined;
	boneDensity?: MischDensity | undefined;
	isqDay0?: number | undefined;
	capType?: ImplantCapType | undefined;
	patientName?: string | undefined;
	patientId?: string | undefined;
	doctorName?: string | undefined;
	doctorId?: string | undefined;
	lotNumber?: string | undefined;
	serialNumber?: string | undefined;
	catalogArticle?: string | undefined;
	expirationDate?: string | undefined;
	inventoryItemId?: string | undefined;
	operationPriceRub?: number | undefined;
	implantCostRub?: number | undefined;
	consumablesCostRub?: number | undefined;
	operationPriceKopecks?: number | bigint | undefined;
	implantCostKopecks?: number | bigint | undefined;
	consumablesCostKopecks?: number | bigint | undefined;
	clinicTimezone?: string | null | undefined;
}): FastImplantPassportData {
	const tooth = normalizePermanentToothFdi(params.toothFdi);
	const isDemo = isDemoShowcaseMode();
	const requestedBrand = params.brand?.trim() || "";
	const matchedPreset = requestedBrand
		? FAST_IMPLANT_SYSTEM_PRESETS.find((p) => p.brand === requestedBrand)
		: undefined;
	const fallbackDemoPreset = isDemo && !requestedBrand ? FAST_IMPLANT_SYSTEM_PRESETS[0] : undefined;
	const resolvedBrand = matchedPreset?.brand ?? (requestedBrand || fallbackDemoPreset?.brand || "");
	const resolvedModel = matchedPreset?.model ?? fallbackDemoPreset?.model ?? "";
	const hasPresetOrDemo = Boolean(matchedPreset || fallbackDemoPreset);
	const resolvedDiameterMm =
		params.diameterMm ?? matchedPreset?.defaultDiameterMm ?? fallbackDemoPreset?.defaultDiameterMm ?? 0;
	const resolvedLengthMm =
		params.lengthMm ?? matchedPreset?.defaultLengthMm ?? fallbackDemoPreset?.defaultLengthMm ?? 0;
	const uniquePassportSuffix = formatShortEntityCode(generateUuidV7(), 8);
	const torque = params.torqueNcm ?? (hasPresetOrDemo ? 35 : 0);
	const isq = params.isqDay0 ?? (hasPresetOrDemo ? 72 : 0);
	const isImmediateLoadingFeasible = torque >= 35 && torque <= 55 && isq >= 70;
	const demoDefaultArticle = "";

	const dateIso = new Date().toISOString();
	const osteointegrationExpectedDate =
		tooth !== null ? computeOsteointegrationDate(dateIso, tooth, params.clinicTimezone) : "";

	// Поиск складской партии (мандат 8bi: демо-витрина только за isDemoShowcaseMode(), в бою — данные из API)
	const stockCatalog = getDefaultCanonicalImplantStock();
	const firstStockMatch = resolvedBrand
		? stockCatalog.find((item) => {
				if (params.inventoryItemId && item.id === params.inventoryItemId) return true;
				const dims = parseStockDimensions(item.name);
				const brandMatch =
					dims.brand?.toLowerCase() === resolvedBrand.toLowerCase() ||
					item.name.toLowerCase().includes(resolvedBrand.toLowerCase());
				if (!brandMatch) return false;
				if (params.diameterMm && dims.diameterMm && Math.abs(dims.diameterMm - params.diameterMm) > 0.05) return false;
				if (params.lengthMm && dims.lengthMm && Math.abs(dims.lengthMm - params.lengthMm) > 0.05) return false;
				return true;
		  })
		: undefined;
	const matchedStockFallback = resolvedBrand
		? stockCatalog.find((item) => item.name.toLowerCase().includes(resolvedBrand.toLowerCase()))
		: undefined;
	const matchedStockItem = firstStockMatch ?? matchedStockFallback;

	// Извлечение реального артикула, лота и серийного номера из складской номенклатуры
	const stockLot = matchedStockItem?.lotNumber
		? (matchedStockItem.lotNumber.startsWith("LOT-") ? matchedStockItem.lotNumber : `LOT-${matchedStockItem.lotNumber}`)
		: null;

	let stockSerial: string | null = null;
	if (matchedStockItem?.barcode && matchedStockItem.barcode.includes("SN-")) {
		const snMatch = matchedStockItem.barcode.match(/SN-[A-Z0-9]+/i);
		if (snMatch) stockSerial = snMatch[0];
	}

	const resolvedLotNumber = params.lotNumber?.trim() || stockLot || "";
	const resolvedSerialNumber = params.serialNumber?.trim() || stockSerial || "";
	const resolvedArticle = params.catalogArticle?.trim() || matchedStockItem?.sku || demoDefaultArticle;
	const resolvedExpiration = params.expirationDate?.trim() || matchedStockItem?.expirationDate || (isDemo ? "2028-11-30" : "");
	const resolvedInventoryId = params.inventoryItemId || matchedStockItem?.id;

	const resolveOptionalPassportKopecks = (
		kopecksParam: number | bigint | undefined,
		rubParam: number | undefined,
		demoFallbackRub: number | undefined,
		fieldBaseName: string,
	): bigint | undefined => {
		if (kopecksParam !== undefined) {
			return resolveOptionalKopecks(kopecksParam, 0n, `${fieldBaseName}Kopecks`);
		}
		if (rubParam !== undefined) {
			if (!Number.isFinite(rubParam) || rubParam < 0) {
				throw new RangeError(`Поле ${fieldBaseName}Rub должно быть неотрицательным числом: ${String(rubParam)}`);
			}
			return BigInt(rublesToKopecks(rubParam));
		}
		if (demoFallbackRub !== undefined) {
			return BigInt(rublesToKopecks(demoFallbackRub));
		}
		return undefined;
	};

	const demoOperationRub = isDemo && hasPresetOrDemo ? 45000 : undefined;
	const demoImplantRub = isDemo && hasPresetOrDemo ? 12500 : undefined;
	const demoConsumablesRub = isDemo && hasPresetOrDemo ? 0 : undefined;
	const operationPriceKopecks = resolveOptionalPassportKopecks(
		params.operationPriceKopecks,
		params.operationPriceRub,
		demoOperationRub,
		"operationPrice",
	);
	const implantCostKopecks = resolveOptionalPassportKopecks(
		params.implantCostKopecks,
		params.implantCostRub,
		demoImplantRub,
		"implantCost",
	);
	const consumablesCostKopecks = resolveOptionalPassportKopecks(
		params.consumablesCostKopecks,
		params.consumablesCostRub,
		demoConsumablesRub,
		"consumablesCost",
	);

	const canComputeMargin = operationPriceKopecks !== undefined && implantCostKopecks !== undefined;
	const doctorGrossMarginKopecks = canComputeMargin
		? operationPriceKopecks - (implantCostKopecks + (consumablesCostKopecks ?? 0n))
		: undefined;
	const netDoctorIncomeKopecks =
		doctorGrossMarginKopecks !== undefined
			? (doctorGrossMarginKopecks > 0n ? doctorGrossMarginKopecks : 0n)
			: undefined;

	const operationPriceRub = operationPriceKopecks !== undefined ? kopecksToRubles(operationPriceKopecks) : undefined;
	const implantCostRub = implantCostKopecks !== undefined ? kopecksToRubles(implantCostKopecks) : undefined;
	const consumablesCostRub = consumablesCostKopecks !== undefined ? kopecksToRubles(consumablesCostKopecks) : undefined;
	const doctorGrossMarginRub = doctorGrossMarginKopecks !== undefined ? kopecksToRubles(doctorGrossMarginKopecks) : undefined;
	const netDoctorIncomeRub = netDoctorIncomeKopecks !== undefined ? kopecksToRubles(netDoctorIncomeKopecks) : undefined;

	return {
		passportId: tooth !== null ? `IMP-PASSPORT-${tooth}-${uniquePassportSuffix}` : `IMP-PASSPORT-${uniquePassportSuffix}`,
		toothFdi: tooth,
		brand: resolvedBrand,
		model: resolvedModel,
		catalogArticle: resolvedArticle,
		diameterMm: resolvedDiameterMm,
		lengthMm: resolvedLengthMm,
		torqueNcm: torque,
		lotNumber: resolvedLotNumber,
		serialNumber: resolvedSerialNumber,
		expirationDate: resolvedExpiration,
		inventoryItemId: resolvedInventoryId,
		boneDensity: params.boneDensity ?? getBoneDensityByToothFdi(tooth),
		isqDay0: isq,
		capType: params.capType ?? "fdm",
		patientName: params.patientName?.trim() || "",
		patientId: params.patientId?.trim() || "",
		doctorName: params.doctorName?.trim() || "",
		doctorId: params.doctorId?.trim() || "",
		dateIso,
		osteointegrationExpectedDate,
		isWarehouseOverdraft: false,
		...(operationPriceRub !== undefined ? { operationPriceRub } : {}),
		...(implantCostRub !== undefined ? { implantCostRub } : {}),
		...(consumablesCostRub !== undefined ? { consumablesCostRub } : {}),
		...(doctorGrossMarginRub !== undefined ? { doctorGrossMarginRub } : {}),
		...(netDoctorIncomeRub !== undefined ? { netDoctorIncomeRub } : {}),
		...(operationPriceKopecks !== undefined ? { operationPriceKopecks } : {}),
		...(implantCostKopecks !== undefined ? { implantCostKopecks } : {}),
		...(consumablesCostKopecks !== undefined ? { consumablesCostKopecks } : {}),
		...(doctorGrossMarginKopecks !== undefined ? { doctorGrossMarginKopecks } : {}),
		...(netDoctorIncomeKopecks !== undefined ? { netDoctorIncomeKopecks } : {}),
		isImmediateLoadingFeasible,
	};
}

export function createFastImplantPreset(
	brandName: string,
	toothFdi?: number | null | undefined,
): FastImplantPassportData {
	return createDefaultPassportRecord({ brand: brandName, toothFdi });
}

export function parseStockDimensions(name: string): {
	brand?: string;
	diameterMm?: number;
	lengthMm?: number;
} {
	const result: { brand?: string; diameterMm?: number; lengthMm?: number } = {};

	if (/osstem/i.test(name)) result.brand = "Osstem";
	else if (/dentium/i.test(name)) result.brand = "Dentium";
	else if (/straumann/i.test(name)) result.brand = "Straumann";
	else if (/nobel/i.test(name)) result.brand = "Nobel Biocare";
	else if (/ankylos/i.test(name)) result.brand = "Ankylos";
	else if (/astra/i.test(name)) result.brand = "Astra Tech";
	else if (/megagen|anyridge/i.test(name)) result.brand = "MegaGen";
	else if (/neodent/i.test(name)) result.brand = "Neodent";

	const sizeMatch = name.match(/Ø\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/i);
	if (sizeMatch && sizeMatch[1] && sizeMatch[2]) {
		result.diameterMm = parseFloat(sizeMatch[1]);
		result.lengthMm = parseFloat(sizeMatch[2]);
	}
	return result;
}

/**
 * Демо-витрина расходных материалов (мандат 8bi): вшитые лотки/цены/сроки годности —
 * ТОЛЬКО за демо-гейтом isDemoShowcaseMode(). В боевом режиме — пустой честный список.
 * Доступ только через getDefaultCanonicalConsumables().
 */
export const DEMO_CANONICAL_CONSUMABLES: ImplantConsumablesStock = {
	grafts: [
		{ id: "inv-bio-oss-05", name: "Костнопластический материал (ксенографт 0.5 г)", unitCostRub: "8200.00", lotNumber: "BO-8921", expirationDate: "2028-06-30", stockQuantity: "8.000" },
		{ id: "inv-bio-oss-10", name: "Костнопластический материал (ксенографт 1.0 г)", unitCostRub: "14500.00", lotNumber: "BO-9012", expirationDate: "2028-10-31", stockQuantity: "4.000" },
	],
	membranes: [
		{ id: "inv-bio-gide-1622", name: "Резорбируемая коллагеновая мембрана (16×22 мм)", unitCostRub: "9800.00", lotNumber: "BG-3310", expirationDate: "2028-08-31", stockQuantity: "5.000" },
		{ id: "inv-bio-gide-2530", name: "Резорбируемая коллагеновая мембрана (25×30 мм)", unitCostRub: "16200.00", lotNumber: "BG-4420", expirationDate: "2028-12-31", stockQuantity: "3.000" },
	],
	sutures: [
		{ id: "inv-vicryl-40", name: "Шовный материал рассасывающийся полиглактин 4-0 (игла 19 мм)", unitCostRub: "650.00", lotNumber: "VK-2026", expirationDate: "2027-12-31", stockQuantity: "20.000" },
		{ id: "inv-vicryl-50", name: "Шовный материал рассасывающийся полиглактин 5-0 (игла 16 мм)", unitCostRub: "720.00", lotNumber: "VK-2027", expirationDate: "2027-11-30", stockQuantity: "15.000" },
	],
};

/**
 * Демо-витрина складского запаса имплантов (мандат 8bi): fabricated лоты, GS1-штрихкоды,
 * сроки годности и unitCostRub — ТОЛЬКО за демо-гейтом isDemoShowcaseMode().
 * Доступ только через getDefaultCanonicalImplantStock().
 */
export const DEMO_CANONICAL_IMPLANT_STOCK: readonly ImplantWarehouseStockItem[] = [
	{
		id: "inv-oss-3510",
		name: "Имплантат Osstem TS III SA Ø3.5x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "4.000",
		currentQty: "4.000",
		unitCostRub: "12500.00",
		pricePerUnit: "12500.00",
		sku: "TS3S3510S",
		barcode: "01088061400012341024C110221SN-883102",
		lotNumber: "24C1102",
		expirationDate: "2028-10-31",
	},
	{
		id: "inv-oss-4010",
		name: "Имплантат Osstem TS III SA Ø4.0x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "5.000",
		currentQty: "5.000",
		unitCostRub: "12500.00",
		pricePerUnit: "12500.00",
		sku: "TS3S4010S",
		barcode: "01088061400012341024C120821SN-884210",
		lotNumber: "24C1208",
		expirationDate: "2028-11-30",
	},
	{
		id: "inv-dt-4010",
		name: "Имплантат Dentium SuperLine SLA Ø4.0x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "4.000",
		currentQty: "4.000",
		unitCostRub: "10500.00",
		pricePerUnit: "10500.00",
		sku: "FX4010",
		barcode: "010880918000567810DT-7810121SN-441201",
		lotNumber: "DT-78101",
		expirationDate: "2029-01-31",
	},
	{
		id: "inv-dent-4510",
		name: "Имплантат Dentium SuperLine SLA Ø4.5x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "6.000",
		currentQty: "6.000",
		unitCostRub: "10500.00",
		pricePerUnit: "10500.00",
		sku: "FX4510",
		barcode: "010880918000567810DT-7810221SN-441290",
		lotNumber: "DT-78102",
		expirationDate: "2029-01-31",
	},
	{
		id: "inv-strau-3510",
		name: "Имплантат Straumann BLX Roxolid SLActive Ø3.5x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "4.000",
		currentQty: "4.000",
		unitCostRub: "28000.00",
		pricePerUnit: "28000.00",
		sku: "021.2310",
		barcode: "010761314000991210ST-9021421SN-110934",
		lotNumber: "ST-90214",
		expirationDate: "2029-05-31",
	},
	{
		id: "inv-nobel-4311",
		name: "Имплантат Nobel Biocare Parallel CC Ø4.3x11.5мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "3.000",
		currentQty: "3.000",
		unitCostRub: "24500.00",
		pricePerUnit: "24500.00",
		sku: "NP-35115",
		barcode: "010733190000334410NB-4482121SN-772819",
		lotNumber: "NB-44821",
		expirationDate: "2028-09-30",
	},
	{
		id: "inv-ak-4511",
		name: "Имплантат Ankylos C/X TissueCare Ø4.5x11мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "3.000",
		currentQty: "3.000",
		unitCostRub: "18500.00",
		pricePerUnit: "18500.00",
		sku: "A-B110-CX",
		barcode: "010401234500077710AK-5510221SN-770415",
		lotNumber: "AK-55102",
		expirationDate: "2029-04-30",
	},
	{
		id: "inv-at-4211",
		name: "Имплантат Astra Tech OsseoSpeed EV Ø4.2x11мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "2.000",
		currentQty: "2.000",
		unitCostRub: "22000.00",
		pricePerUnit: "22000.00",
		sku: "EV-42110",
		barcode: "010739123400066610AT-3310821SN-660199",
		lotNumber: "AT-33108",
		expirationDate: "2029-07-31",
	},
	{
		id: "inv-mg-4510",
		name: "Имплантат MegaGen AnyRidge Xpeed Ø4.5x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "3.000",
		currentQty: "3.000",
		unitCostRub: "14500.00",
		pricePerUnit: "14500.00",
		sku: "AR4510",
		barcode: "010880912300011110MG-2201921SN-550912",
		lotNumber: "MG-22019",
		expirationDate: "2029-03-31",
	},
];

/**
 * Демо-гейт (мандат 8bi): складской запас имплантов.
 * Боевой режим — пустой список, честное пустое состояние UI; данные склада приходят из API.
 */
export function getDefaultCanonicalImplantStock(): readonly ImplantWarehouseStockItem[] {
	return isDemoShowcaseMode() ? DEMO_CANONICAL_IMPLANT_STOCK : [];
}

/**
 * Демо-гейт (мандат 8bi): расходные материалы (графты/мембраны/шовный материал).
 * Боевой режим — пустые списки, честное пустое состояние UI.
 */
export function getDefaultCanonicalConsumables(): ImplantConsumablesStock {
	if (isDemoShowcaseMode()) return DEMO_CANONICAL_CONSUMABLES;
	return { grafts: [], membranes: [], sutures: [] };
}

export interface ImplantSurgeryQuickTemplate {
	readonly id: string;
	readonly labelRu: string;
	readonly descriptionRu: string;
	readonly stage: ImplantStageType;
	readonly defaultTorqueNcm: number;
	readonly defaultIsq: number;
	readonly isImmediateLoading: boolean;
	readonly boneGraftRequired: boolean;
	readonly membraneRequired: boolean;
}

export const SURGICAL_QUICK_TEMPLATES: readonly ImplantSurgeryQuickTemplate[] = [
	{
		id: "immediate_extraction",
		labelRu: "1. Немедленная имплантация (в лунку удаленного)",
		descriptionRu: "Одномоментная установка в лунку удаленного зуба с формирователем десны или временной коронкой.",
		stage: "one_stage_healing_abutment",
		defaultTorqueNcm: 40,
		defaultIsq: 75,
		isImmediateLoading: true,
		boneGraftRequired: true,
		membraneRequired: true,
	},
	{
		id: "classic_two_stage",
		labelRu: "2. Классическая двухэтапная",
		descriptionRu: "Погружная установка имплантата с винтом-заглушкой и ушиванием слизистой наглухо.",
		stage: "two_stage_plug",
		defaultTorqueNcm: 35,
		defaultIsq: 70,
		isImmediateLoading: false,
		boneGraftRequired: false,
		membraneRequired: false,
	},
	{
		id: "closed_sinus_lift",
		labelRu: "3. Имплантация с закрытым синус-лифтингом",
		descriptionRu: "Мягкое транскрестальное поднятие дна гайморовой пазухи остеотомами с подсадкой костного графта.",
		stage: "two_stage_plug",
		defaultTorqueNcm: 35,
		defaultIsq: 68,
		isImmediateLoading: false,
		boneGraftRequired: true,
		membraneRequired: true,
	},
	{
		id: "healing_abutment_placement",
		labelRu: "4. Установка формирователя десны",
		descriptionRu: "Второй хирургический этап: раскрытие имплантата, удаление винта-заглушки и фиксация ФДМ.",
		stage: "one_stage_healing_abutment",
		defaultTorqueNcm: 15,
		defaultIsq: 76,
		isImmediateLoading: false,
		boneGraftRequired: false,
		membraneRequired: false,
	},
];

export interface ImplantWarrantyPassportData {
	readonly passportId: string;
	readonly toothFdi: number | null;
	readonly systemId: CanonicalImplantSystemId;
	readonly brandName: string;
	readonly lineName: string;
	readonly catalogArticle: string;
	readonly diameterMm: number;
	readonly lengthMm: number;
	readonly insertionTorqueNcm: number;
	readonly isqValue: number;
	readonly boneDensity: MischBoneDensity;
	readonly stage: ImplantStageType;
	readonly lotNumber: string;
	readonly serialNumber: string;
	readonly patientName: string;
	readonly patientId: string;
	readonly doctorName: string;
	readonly doctorId: string;
	readonly surgeryDateIso: string;
	readonly expectedOsteointegrationDateIso: string;
	readonly implantCostKopecks: bigint;
	readonly patientPriceKopecks: bigint;
	readonly verificationQrPayload: string;
}

function resolveOptionalKopecks(
	value: bigint | number | undefined,
	fallback: bigint,
	fieldName: string,
): bigint {
	if (value === undefined) return fallback;
	if (typeof value === "bigint") {
		if (value < 0n) {
			throw new RangeError(`Поле ${fieldName} не может быть отрицательным: ${String(value)}`);
		}
		return value;
	}
	if (!Number.isFinite(value) || !Number.isSafeInteger(value) || value < 0) {
		throw new RangeError(`Поле ${fieldName} должно быть неотрицательным целым числом копеек: ${String(value)}`);
	}
	return BigInt(value);
}

export function generateWarrantyPassportRecord(params: {
	toothFdi?: number | null | undefined;
	systemId: CanonicalImplantSystemId;
	passportId?: string | undefined;
	diameterMm?: number | undefined;
	lengthMm?: number | undefined;
	torqueNcm?: number | undefined;
	isq?: number | undefined;
	stage?: ImplantStageType | undefined;
	patientName?: string | undefined;
	patientId?: string | undefined;
	doctorName?: string | undefined;
	doctorId?: string | undefined;
	lotNumber?: string | undefined;
	serialNumber?: string | undefined;
	surgeryDateIso?: string | undefined;
	implantCostKopecks?: bigint | number | undefined;
	patientPriceKopecks?: bigint | number | undefined;
	clinicTimezone?: string | undefined;
	referenceDate?: Date | string | number | undefined;
}): ImplantWarrantyPassportData {
	const sys = Object.hasOwn(CANONICAL_IMPLANT_SYSTEMS, params.systemId)
		? CANONICAL_IMPLANT_SYSTEMS[params.systemId]
		: null;
	if (!sys) {
		throw new RangeError(`Неизвестная система имплантации: ${String(params.systemId)}`);
	}
	const diameterMm = params.diameterMm ?? sys.defaultDiameterMm;
	const lengthMm = params.lengthMm ?? sys.defaultLengthMm;
	const torqueNcm = params.torqueNcm ?? sys.defaultTorqueNcm;
	const isqValue = params.isq ?? 72;
	const stage = params.stage ?? "one_stage_healing_abutment";
	const toothFdi = normalizePermanentToothFdi(params.toothFdi);
	const boneDensity = getBoneDensityByToothFdi(toothFdi);
	const candidateTz = params.clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const now = params.referenceDate !== undefined ? new Date(params.referenceDate) : new Date();
	const hasValidNow = !Number.isNaN(now.getTime());
	const surgeryDateIso = params.surgeryDateIso ?? (hasValidNow ? getClinicTodayYmd(resolvedTz, now) : "");

	const osteoMonths = toothFdi !== null && toothFdi >= 11 && toothFdi <= 28 ? 5 : 3;
	const surgeryYmd = surgeryDateIso ? resolveCalendarYmdInClinicTz(surgeryDateIso, resolvedTz) : "";
	const expectedDateIso =
		toothFdi !== null && surgeryYmd
			? addCalendarMonthsYmd(surgeryYmd, osteoMonths)
			: "";

	const dateDigits = surgeryDateIso.replace(/\D/g, "");
	const trimmedPatientId = params.patientId?.trim() || "";
	const serialTag = trimmedPatientId ? formatShortEntityCode(trimmedPatientId, 6) : dateDigits;
	const passportIdTag = trimmedPatientId ? formatShortEntityCode(trimmedPatientId, 8) : dateDigits;
	const lotNumber =
		params.lotNumber?.trim() ||
		(isDemoShowcaseMode() && dateDigits
			? `LOT-${sys.id.toUpperCase().slice(0, 3)}-${dateDigits}`
			: "");
	const serialNumber =
		params.serialNumber?.trim() ||
		(isDemoShowcaseMode() && serialTag
			? ["SN", ...(toothFdi !== null ? [String(toothFdi)] : []), serialTag].join("-")
			: "");
	const passportId =
		params.passportId?.trim() ||
		["PASS-IMP", ...(toothFdi !== null ? [String(toothFdi)] : []), ...(passportIdTag ? [passportIdTag] : [])].join("-");
	const article = sys.defaultArticlePrefix
		? `${sys.defaultArticlePrefix}-${Math.round(diameterMm * 10)}${Math.round(lengthMm * 10)}`
		: "";

	const verificationUrl = buildWarrantyPortalUrl(passportId);
	const verificationQrPayload = JSON.stringify({
		passportId,
		toothFdi,
		brand: sys.brandName,
		article,
		lot: lotNumber,
		sn: serialNumber,
		date: surgeryDateIso,
		osteoDate: expectedDateIso,
		warranty: "Гарантия производителя и клиники по договору",
		verificationUrl,
	});

	const demoRefPrice = getImplantDemoReferencePrice(sys.id);
	const implantCostKopecks = resolveOptionalKopecks(
		params.implantCostKopecks,
		demoRefPrice ? demoRefPrice.implantCostKopecks : 0n,
		"implantCostKopecks",
	);
	const patientPriceKopecks = resolveOptionalKopecks(
		params.patientPriceKopecks,
		demoRefPrice ? demoRefPrice.patientPriceKopecks : 0n,
		"patientPriceKopecks",
	);

	return {
		passportId,
		toothFdi,
		systemId: sys.id,
		brandName: sys.brandName,
		lineName: sys.lineName,
		catalogArticle: article,
		diameterMm,
		lengthMm,
		insertionTorqueNcm: torqueNcm,
		isqValue,
		boneDensity,
		stage,
		lotNumber,
		serialNumber,
		patientName: params.patientName?.trim() || "",
		patientId: trimmedPatientId,
		doctorName: params.doctorName?.trim() || "",
		doctorId: params.doctorId?.trim() || "",
		surgeryDateIso,
		expectedOsteointegrationDateIso: expectedDateIso,
		implantCostKopecks,
		patientPriceKopecks,
		verificationQrPayload,
	};
}

export function buildSoapSurgeryDiaryText(params: {
	toothFdi: number | null | undefined;
	boneDensity: MischBoneDensity;
	brandName: string;
	lineName: string;
	diameterMm: number;
	lengthMm: number;
	torqueNcm: number;
	isqValue: number;
	screwdriverAliasRu: string;
	stage: ImplantStageType;
	isGbrPerformed: boolean;
	anesthesiaNote?: string | undefined;
}): string {
	const validToothFdi = normalizePermanentToothFdi(params.toothFdi);
	const locationText = validToothFdi !== null ? `зуб ${validToothFdi}` : "область не указана";
	const trimmedAnesthesia = params.anesthesiaNote?.trim() || "";
	const anesthesiaText = trimmedAnesthesia
		? trimmedAnesthesia.endsWith(".")
			? trimmedAnesthesia
			: `${trimmedAnesthesia}.`
		: "анестезия не указана.";
	const stageText = params.stage === "one_stage_healing_abutment" ? "установка формирователя десны (ФДМ)" : "винт-заглушка с ушиванием наглухо";
	const gbrText = params.isGbrPerformed ? "Проведена костная пластика (GBR) с фиксацией коллагеновой мембраны." : "Без аугментации.";
	return `Дневник хирургического приёма: операция дентальной имплантации
Локализация: ${locationText} (Плотность костной ткани по Misch: ${params.boneDensity}).
Протокол вмешательства: ${anesthesiaText}
Разрез по гребню, отслаивание слизисто-надкостничного лоскута.
Формирование костного ложа под обильным стерильным охлаждением 0.9% NaCl.
Установлен имплантат: ${params.brandName} ${params.lineName} Ø ${params.diameterMm} мм × ${params.lengthMm} мм.
Первичная торсионная стабильность: ${params.torqueNcm} Н·см. Коэффициент ISQ: ${params.isqValue}.
Отвертка: ${params.screwdriverAliasRu}.
Этап: ${stageText}. ${gbrText}
Ушивание раны узловыми швами. Гемостаз полный. Пациенту выдан гарантийный паспорт имплантата.`;
}

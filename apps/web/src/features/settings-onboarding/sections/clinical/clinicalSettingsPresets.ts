import type { SettingScopeType } from "@dental/shared/settings";

export interface AnestheticPackageItem {
	readonly id: string;
	readonly name: string;
	readonly quantity: number;
	readonly unit: string;
}

export type ClinicalInformedConsentPreset =
	| "simplified_ambulatory"
	| "standard_clinic"
	| "implant_extended";

export type ClinicalFiscalizationMode =
	| "lan_kkt"
	| "cloud_cashier"
	| "training_receipts";

export type ClinicalPresetId = "solo" | "standard" | "network";

export interface Icd10ProtocolTemplate {
	readonly code: string;
	readonly diagnosisTitle: string;
	readonly category: "therapy" | "endo" | "surgery" | "ortho" | "hygiene";
	readonly physiologicalNormSnippet: string;
	readonly recommendedAutoclaveMode: "134C_5min" | "121C_20min" | "134C_18min";
	readonly defaultWarrantyMonths: number;
}

export interface ClinicalAutonomySettings {
	// 1. Клинические протоколы и согласия
	readonly requireThermalTests: boolean;
	readonly requirePercussionData: boolean;
	readonly requireProbingDepth: boolean;
	readonly autofillSoapNormalByDefault: boolean;
	readonly informedConsentTemplate: ClinicalInformedConsentPreset;

	// 2. Рентген и архив снимков
	readonly xrayRetentionPeriodYears: number;
	readonly autoCompressDicomAfterYears: number;

	// 3. Склад и списание по техкарте (Soft Negative Stock всегда включён — 8v)
	readonly autoDeductAnestheticsPackage: boolean;
	readonly autoDeductSutureMaterials: boolean;
	readonly anestheticPackageItems: readonly AnestheticPackageItem[];
	readonly criticalStockThresholdCartridges: number;
	readonly criticalStockThresholdGloves: number;
	readonly autoDraftSupplierOrderOnLowStock: boolean;
	readonly allowSoftNegativeStock: boolean;

	// 4. Интерком кабинетов и быстрые вызовы
	readonly intercomEnabled: boolean;
	readonly intercomRooms: readonly string[];
	readonly quickAssistantCallPresets: readonly string[];
	readonly soundVolume: number;

	// 5. Касса и автономия врача
	readonly simplifiedCashierWithoutInn: boolean;
	readonly maxDoctorDiscountPercent: number;
	readonly enableFamilyWalletSharedBalance: boolean;
	readonly defaultFiscalizationMode: ClinicalFiscalizationMode;
}

export const INFORMED_CONSENT_TEMPLATES: ReadonlyArray<{
	readonly key: ClinicalInformedConsentPreset;
	readonly title: string;
	readonly desc: string;
}> = [
	{
		key: "simplified_ambulatory",
		title: "Базовое согласие приёма",
		desc: "Компактный бланк на осмотр, рентген-диагностику и терапевтическое лечение.",
	},
	{
		key: "standard_clinic",
		title: "Полное согласие на лечение",
		desc: "Стандартный бланк клиники для первичного медицинского вмешательства.",
	},
	{
		key: "implant_extended",
		title: "Хирургия и имплантация",
		desc: "Расширенный протокол этапов лечения, сроков приживления и гарантий.",
	},
];

export const DEFAULT_ICD10_PROTOCOL_TEMPLATES: readonly Icd10ProtocolTemplate[] = [
	{
		code: "K02.1",
		diagnosisTitle: "Кариес дентина (средний и глубокий)",
		category: "therapy",
		physiologicalNormSnippet:
			"Слизистая оболочка бледно-розовая, умеренно увлажнена. Перкуссия безболезненна, термопроба кратковременная.",
		recommendedAutoclaveMode: "134C_5min",
		defaultWarrantyMonths: 12,
	},
	{
		code: "K04.0",
		diagnosisTitle: "Пульпит (обратимый и необратимый)",
		category: "endo",
		physiologicalNormSnippet:
			"Болезненность на температурный раздражитель с сохранением реакции. Проведена механическая и медикаментозная обработка каналов.",
		recommendedAutoclaveMode: "134C_18min",
		defaultWarrantyMonths: 12,
	},
	{
		code: "K04.5",
		diagnosisTitle: "Хронический апикальный периодонтит",
		category: "endo",
		physiologicalNormSnippet:
			"Переходная складка без отёка и инфильтрации. Свищевые ходы отсутствуют, перкуссия чувствительная.",
		recommendedAutoclaveMode: "134C_18min",
		defaultWarrantyMonths: 12,
	},
	{
		code: "K08.1",
		diagnosisTitle: "Частичная потеря зубов / подготовка к имплантации",
		category: "surgery",
		physiologicalNormSnippet:
			"Альвеолярный гребень достаточного объёма, слизистая без признаков воспаления, гемостаз стабильный.",
		recommendedAutoclaveMode: "134C_18min",
		defaultWarrantyMonths: 24,
	},
];

export const DEFAULT_CLINICAL_AUTONOMY_SETTINGS: ClinicalAutonomySettings = {
	requireThermalTests: false,
	requirePercussionData: false,
	requireProbingDepth: false,
	autofillSoapNormalByDefault: true,
	informedConsentTemplate: "standard_clinic",
	xrayRetentionPeriodYears: 5,
	autoCompressDicomAfterYears: 2,
	autoDeductAnestheticsPackage: true,
	autoDeductSutureMaterials: true,
	anestheticPackageItems: [
		{ id: "pkg-carpule", name: "Карпула анестетика", quantity: 1, unit: "шт" },
		{ id: "pkg-needle", name: "Игла карпульная стерильная", quantity: 1, unit: "шт" },
		{ id: "pkg-gloves", name: "Перчатки смотровые", quantity: 1, unit: "пара" },
	],
	criticalStockThresholdCartridges: 15,
	criticalStockThresholdGloves: 10,
	autoDraftSupplierOrderOnLowStock: true,
	allowSoftNegativeStock: true,
	intercomEnabled: true,
	intercomRooms: ["Кабинет 1", "Регистратура", "Стерилизационная"],
	quickAssistantCallPresets: [
		"Подойдите в кабинет",
		"Подготовьте анестезию",
		"Заберите инструменты в стерилизацию",
		"Оформите расчёт на кассе",
	],
	soundVolume: 65,
	simplifiedCashierWithoutInn: true,
	maxDoctorDiscountPercent: 100,
	enableFamilyWalletSharedBalance: true,
	defaultFiscalizationMode: "lan_kkt",
};

export const SOLO_DOCTOR_CLINICAL_PRESET: ClinicalAutonomySettings = {
	...DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	requireThermalTests: false,
	requirePercussionData: false,
	requireProbingDepth: false,
	autofillSoapNormalByDefault: true,
	informedConsentTemplate: "simplified_ambulatory",
	autoDeductAnestheticsPackage: true,
	autoDeductSutureMaterials: false,
	autoDraftSupplierOrderOnLowStock: false,
	allowSoftNegativeStock: true,
	intercomEnabled: false,
	simplifiedCashierWithoutInn: true,
	maxDoctorDiscountPercent: 100,
};

export const STANDARD_CLINIC_CLINICAL_PRESET: ClinicalAutonomySettings = {
	...DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	informedConsentTemplate: "standard_clinic",
	criticalStockThresholdCartridges: 20,
	allowSoftNegativeStock: true,
	intercomEnabled: true,
	simplifiedCashierWithoutInn: true,
	maxDoctorDiscountPercent: 25,
};

export const NETWORK_CLINIC_CLINICAL_PRESET: ClinicalAutonomySettings = {
	...DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	requireThermalTests: true,
	requirePercussionData: true,
	requireProbingDepth: true,
	autofillSoapNormalByDefault: true,
	informedConsentTemplate: "implant_extended",
	criticalStockThresholdCartridges: 50,
	criticalStockThresholdGloves: 30,
	autoDraftSupplierOrderOnLowStock: true,
	allowSoftNegativeStock: true,
	intercomEnabled: true,
	simplifiedCashierWithoutInn: false,
	maxDoctorDiscountPercent: 15,
};

export function applyClinicalScalePreset(
	presetId: ClinicalPresetId,
): ClinicalAutonomySettings {
	if (presetId === "solo") return SOLO_DOCTOR_CLINICAL_PRESET;
	if (presetId === "standard") return STANDARD_CLINIC_CLINICAL_PRESET;
	return NETWORK_CLINIC_CLINICAL_PRESET;
}

export const CLINICAL_V2_KEYS = {
	requireThermalTests: "clinical.autonomy.require_thermal_tests",
	requirePercussionData: "clinical.autonomy.require_percussion_data",
	requireProbingDepth: "clinical.autonomy.require_probing_depth",
	autofillSoapNormalByDefault: "clinical.autonomy.autofill_physiological_norm",
	informedConsentTemplate: "clinical.documents.informed_consent_preset",
	xrayRetentionPeriodYears: "clinical.imaging.xray_retention_years",
	autoCompressDicomAfterYears: "clinical.imaging.auto_compress_after_years",
	autoDeductAnestheticsPackage: "clinical.warehouse.auto_deduct_by_techcard",
	autoDeductSutureMaterials: "clinical.warehouse.auto_deduct_suture_materials",
	anestheticPackageItems: "clinical.warehouse.anesthetic_package_items",
	criticalStockThresholdCartridges: "clinical.warehouse.low_stock_alert_threshold_units",
	criticalStockThresholdGloves: "clinical.warehouse.critical_stock_threshold_gloves",
	autoDraftSupplierOrderOnLowStock: "clinical.warehouse.auto_draft_supplier_order",
	allowSoftNegativeStock: "clinical.warehouse.allow_soft_negative_stock",
	intercomEnabled: "clinical.intercom.enabled",
	intercomRooms: "clinical.intercom.rooms",
	quickAssistantCallPresets: "clinical.intercom.quick_assistant_call_presets",
	soundVolume: "profile.notifications.volume_percent",
	simplifiedCashierWithoutInn: "finance.cashbox.simplified_walkin_without_inn",
	maxDoctorDiscountPercent: "finance.discounts.max_doctor_discount_percent",
	enableFamilyWalletSharedBalance: "finance.cashbox.enable_family_wallet",
	defaultFiscalizationMode: "finance.cashbox.fiscalization_mode",
} as const;

function readResolvedEntryValue(resolvedMap: unknown, key: string): unknown {
	if (typeof resolvedMap !== "object" || resolvedMap === null) return undefined;
	const entry = Reflect.get(resolvedMap, key);
	if (typeof entry !== "object" || entry === null) return undefined;
	return Reflect.get(entry, "value");
}

function readBool(resolvedMap: unknown, key: string, fallback: boolean): boolean {
	const v = readResolvedEntryValue(resolvedMap, key);
	return typeof v === "boolean" ? v : fallback;
}

function readNumber(resolvedMap: unknown, key: string, fallback: number): number {
	const v = readResolvedEntryValue(resolvedMap, key);
	return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function readStringArray(
	resolvedMap: unknown,
	key: string,
	fallback: readonly string[],
): readonly string[] {
	const v = readResolvedEntryValue(resolvedMap, key);
	if (!Array.isArray(v)) return fallback;
	const cleaned = v.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
	return cleaned.length > 0 ? cleaned : fallback;
}

function readPackageItems(
	resolvedMap: unknown,
	key: string,
	fallback: readonly AnestheticPackageItem[],
): readonly AnestheticPackageItem[] {
	const v = readResolvedEntryValue(resolvedMap, key);
	if (!Array.isArray(v)) return fallback;
	const parsed: AnestheticPackageItem[] = [];
	for (const rawItem of v) {
		if (typeof rawItem !== "object" || rawItem === null) continue;
		const id = Reflect.get(rawItem, "id");
		const name = Reflect.get(rawItem, "name");
		const quantity = Reflect.get(rawItem, "quantity");
		const unit = Reflect.get(rawItem, "unit");
		if (
			typeof id === "string" &&
			typeof name === "string" &&
			typeof quantity === "number" &&
			typeof unit === "string"
		) {
			parsed.push({ id, name, quantity, unit });
		}
	}
	return parsed.length > 0 ? parsed : fallback;
}

export function hydrateClinicalSettingsFromResolved(
	resolvedMap: unknown,
): ClinicalAutonomySettings {
	const d = DEFAULT_CLINICAL_AUTONOMY_SETTINGS;
	const rawConsent = readResolvedEntryValue(
		resolvedMap,
		CLINICAL_V2_KEYS.informedConsentTemplate,
	);
	const informedConsentTemplate: ClinicalInformedConsentPreset =
		rawConsent === "simplified_ambulatory" ||
		rawConsent === "standard_clinic" ||
		rawConsent === "implant_extended"
			? rawConsent
			: rawConsent === "standard_1051n"
				? "standard_clinic"
				: d.informedConsentTemplate;

	const rawFiscal = readResolvedEntryValue(
		resolvedMap,
		CLINICAL_V2_KEYS.defaultFiscalizationMode,
	);
	const defaultFiscalizationMode: ClinicalFiscalizationMode =
		rawFiscal === "lan_kkt" ||
		rawFiscal === "cloud_cashier" ||
		rawFiscal === "training_receipts"
			? rawFiscal
			: d.defaultFiscalizationMode;

	return {
		requireThermalTests: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.requireThermalTests,
			d.requireThermalTests,
		),
		requirePercussionData: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.requirePercussionData,
			d.requirePercussionData,
		),
		requireProbingDepth: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.requireProbingDepth,
			d.requireProbingDepth,
		),
		autofillSoapNormalByDefault: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.autofillSoapNormalByDefault,
			d.autofillSoapNormalByDefault,
		),
		informedConsentTemplate,
		xrayRetentionPeriodYears: readNumber(
			resolvedMap,
			CLINICAL_V2_KEYS.xrayRetentionPeriodYears,
			d.xrayRetentionPeriodYears,
		),
		autoCompressDicomAfterYears: readNumber(
			resolvedMap,
			CLINICAL_V2_KEYS.autoCompressDicomAfterYears,
			d.autoCompressDicomAfterYears,
		),
		autoDeductAnestheticsPackage: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.autoDeductAnestheticsPackage,
			d.autoDeductAnestheticsPackage,
		),
		autoDeductSutureMaterials: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.autoDeductSutureMaterials,
			d.autoDeductSutureMaterials,
		),
		anestheticPackageItems: readPackageItems(
			resolvedMap,
			CLINICAL_V2_KEYS.anestheticPackageItems,
			d.anestheticPackageItems,
		),
		criticalStockThresholdCartridges: readNumber(
			resolvedMap,
			CLINICAL_V2_KEYS.criticalStockThresholdCartridges,
			d.criticalStockThresholdCartridges,
		),
		criticalStockThresholdGloves: readNumber(
			resolvedMap,
			CLINICAL_V2_KEYS.criticalStockThresholdGloves,
			d.criticalStockThresholdGloves,
		),
		autoDraftSupplierOrderOnLowStock: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.autoDraftSupplierOrderOnLowStock,
			d.autoDraftSupplierOrderOnLowStock,
		),
		allowSoftNegativeStock: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.allowSoftNegativeStock,
			d.allowSoftNegativeStock,
		),
		intercomEnabled: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.intercomEnabled,
			d.intercomEnabled,
		),
		intercomRooms: readStringArray(
			resolvedMap,
			CLINICAL_V2_KEYS.intercomRooms,
			d.intercomRooms,
		),
		quickAssistantCallPresets: readStringArray(
			resolvedMap,
			CLINICAL_V2_KEYS.quickAssistantCallPresets,
			d.quickAssistantCallPresets,
		),
		soundVolume: readNumber(resolvedMap, CLINICAL_V2_KEYS.soundVolume, d.soundVolume),
		simplifiedCashierWithoutInn: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.simplifiedCashierWithoutInn,
			d.simplifiedCashierWithoutInn,
		),
		maxDoctorDiscountPercent: readNumber(
			resolvedMap,
			CLINICAL_V2_KEYS.maxDoctorDiscountPercent,
			d.maxDoctorDiscountPercent,
		),
		enableFamilyWalletSharedBalance: readBool(
			resolvedMap,
			CLINICAL_V2_KEYS.enableFamilyWalletSharedBalance,
			d.enableFamilyWalletSharedBalance,
		),
		defaultFiscalizationMode,
	};
}

export function mapClinicalSettingsToBatchItems(
	settings: ClinicalAutonomySettings,
	scopeType: SettingScopeType = "org",
	scopeId?: string | null,
): Array<{
	readonly scopeType: SettingScopeType;
	readonly scopeId?: string | null | undefined;
	readonly key: string;
	readonly value: unknown;
}> {
	const entries: ReadonlyArray<readonly [string, unknown]> = [
		[CLINICAL_V2_KEYS.requireThermalTests, settings.requireThermalTests],
		[CLINICAL_V2_KEYS.requirePercussionData, settings.requirePercussionData],
		[CLINICAL_V2_KEYS.requireProbingDepth, settings.requireProbingDepth],
		[CLINICAL_V2_KEYS.autofillSoapNormalByDefault, settings.autofillSoapNormalByDefault],
		[CLINICAL_V2_KEYS.informedConsentTemplate, settings.informedConsentTemplate],
		[CLINICAL_V2_KEYS.xrayRetentionPeriodYears, settings.xrayRetentionPeriodYears],
		[CLINICAL_V2_KEYS.autoCompressDicomAfterYears, settings.autoCompressDicomAfterYears],
		[CLINICAL_V2_KEYS.autoDeductAnestheticsPackage, settings.autoDeductAnestheticsPackage],
		[CLINICAL_V2_KEYS.autoDeductSutureMaterials, settings.autoDeductSutureMaterials],
		[CLINICAL_V2_KEYS.anestheticPackageItems, settings.anestheticPackageItems],
		[
			CLINICAL_V2_KEYS.criticalStockThresholdCartridges,
			settings.criticalStockThresholdCartridges,
		],
		[CLINICAL_V2_KEYS.criticalStockThresholdGloves, settings.criticalStockThresholdGloves],
		[
			CLINICAL_V2_KEYS.autoDraftSupplierOrderOnLowStock,
			settings.autoDraftSupplierOrderOnLowStock,
		],
		[CLINICAL_V2_KEYS.allowSoftNegativeStock, settings.allowSoftNegativeStock],
		[CLINICAL_V2_KEYS.intercomEnabled, settings.intercomEnabled],
		[CLINICAL_V2_KEYS.intercomRooms, settings.intercomRooms],
		[CLINICAL_V2_KEYS.quickAssistantCallPresets, settings.quickAssistantCallPresets],
		[CLINICAL_V2_KEYS.soundVolume, settings.soundVolume],
		[CLINICAL_V2_KEYS.simplifiedCashierWithoutInn, settings.simplifiedCashierWithoutInn],
		[CLINICAL_V2_KEYS.maxDoctorDiscountPercent, settings.maxDoctorDiscountPercent],
		[
			CLINICAL_V2_KEYS.enableFamilyWalletSharedBalance,
			settings.enableFamilyWalletSharedBalance,
		],
		[CLINICAL_V2_KEYS.defaultFiscalizationMode, settings.defaultFiscalizationMode],
	];

	return entries.map(([key, value]) => ({
		scopeType,
		...(scopeId ? { scopeId } : {}),
		key,
		value,
	}));
}

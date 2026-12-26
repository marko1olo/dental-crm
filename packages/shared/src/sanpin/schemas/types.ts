import { z } from "zod";

// ─────────────────────────────────────────────────────────────────────────────
// SanPiN 3.3686-21 & 2.1.3684-21 REGULATORY CONSTANTS & TYPES
// ─────────────────────────────────────────────────────────────────────────────

export const SANPIN_REGULATORY_AUTHORITIES = {
	sanpin33686_21: {
		title: "СанПиН 3.3686-21",
		fullName:
			"Санитарно-эпидемиологические требования по профилактике инфекционных болезней",
		issuedBy: "Главный государственный санитарный врач РФ",
	},
	sanpin213684_21: {
		title: "СанПиН 2.1.3684-21",
		fullName:
			"Санитарно-эпидемиологические требования к обращению с медицинскими отходами",
		issuedBy: "Главный государственный санитарный врач РФ",
	},
	order706n: {
		title: "Приказ Минздравсоцразвития РФ № 706н",
		fullName: "Об утверждении Правил хранения лекарственных средств",
		issuedBy: "Минздравсоцразвития РФ",
	},
	order646n: {
		title: "Приказ Минздрава РФ № 646н",
		fullName:
			"Об утверждении Правил надлежащей практики хранения и перевозки лекарственных препаратов для медицинского применения",
		issuedBy: "Минздрав РФ",
	},
	guideline1904_04: {
		title: "Руководство Р 3.5.1904-04",
		fullName:
			"Использование ультрафиолетового бактерицидного излучения для обеззараживания воздуха в помещениях",
		issuedBy: "Минздрав России",
	},
} as const;

// ─── 1. Legacy pre-sterilization cleaning enums (schema types) ───────────────

export const psoTestTypeEnumSchema = z.enum([
	"azopyram",
	"phenolphthalein",
	"both",
	"sudan_iii",
	"all",
]);
export type PsoTestTypeEnum = z.infer<typeof psoTestTypeEnumSchema>;

// ─── 2. Журнал контроля работы стерилизаторов (автоклавирование) enums ───────

export const sterilizationDeviceTypeSchema = z.enum([
	"autoclave_steam",
	"dry_heat",
	"plasma",
	"gas_eo",
]);
export type SterilizationDeviceType = z.infer<typeof sterilizationDeviceTypeSchema>;

export const sterilizerPackagingTypeSchema = z.enum([
	"kraft_heat_sealed",
	"kraft_self_adhesive",
	"laminated_heat_sealed",
	"metal_cassette",
	"bix_filter",
	"unpacked",
]);
export type SterilizerPackagingType = z.infer<typeof sterilizerPackagingTypeSchema>;

export const sterilizerIndicatorClassSchema = z.enum([
	"class4_multivariable",
	"class5_integrating",
	"class6_emulating",
	"biological",
	"bowie_dick",
	"helix",
]);
export type SterilizerIndicatorClass = z.infer<typeof sterilizerIndicatorClassSchema>;

// ─── 2.1. Парк стерилизаторов и автоклавов enums & presets ─────────────────

export const sterilizerDeviceClassSchema = z.enum([
	"autoclave_class_b",
	"autoclave_class_s",
	"autoclave_class_n",
	"dry_heat_air",
	"plasma",
]);
export type SterilizerDeviceClass = z.infer<typeof sterilizerDeviceClassSchema>;

export const sterilizerEquipmentStatusSchema = z.enum([
	"active",
	"in_maintenance",
	"decommissioned",
]);
export type SterilizerEquipmentStatus = z.infer<typeof sterilizerEquipmentStatusSchema>;

export interface PopularSterilizerBrandPreset {
	readonly id: string;
	readonly brandModel: string;
	readonly manufacturerRu: string;
	readonly deviceType: SterilizationDeviceType;
	readonly deviceClass: SterilizerDeviceClass;
	readonly chamberVolumeLiters: number;
	readonly descriptionRu: string;
	readonly recommendedNameRu: string;
}

export const POPULAR_STERILIZER_BRAND_PRESETS: readonly PopularSterilizerBrandPreset[] = [
	{
		id: "autoclave_class_b_22",
		brandModel: "Паровой автоклав класса B (22 л)",
		manufacturerRu: "Стандарт EN 13060 (класс B)",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 22,
		descriptionRu: "Паровой автоклав класса B с фракционированным вакуумом (22 л)",
		recommendedNameRu: "Основной автоклав класса B (22 л)",
	},
	{
		id: "autoclave_class_b_24",
		brandModel: "Паровой автоклав класса B (24 л)",
		manufacturerRu: "Стандарт EN 13060 (класс B)",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 24,
		descriptionRu: "Вместительный паровой автоклав класса B с вакуумной сушкой (24 л)",
		recommendedNameRu: "Автоклав класса B (24 л)",
	},
	{
		id: "autoclave_class_b_17",
		brandModel: "Паровой автоклав класса B (17 л)",
		manufacturerRu: "Стандарт EN 13060 (класс B)",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 17,
		descriptionRu: "Компактный паровой автоклав класса B для одного-двух кресел (17 л)",
		recommendedNameRu: "Компактный автоклав класса B (17 л)",
	},
	{
		id: "autoclave_class_b_20",
		brandModel: "Паровой автоклав класса B (20 л)",
		manufacturerRu: "Стандарт EN 13060 (класс B)",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_b",
		chamberVolumeLiters: 20,
		descriptionRu: "Универсальный паровой автоклав класса B для стоматологических лотков (20 л)",
		recommendedNameRu: "Автоклав класса B (20 л)",
	},
	{
		id: "autoclave_class_s_6",
		brandModel: "Автоклав класса S для наконечников (6 л)",
		manufacturerRu: "Стандарт EN 13060 (класс S)",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_s",
		chamberVolumeLiters: 6,
		descriptionRu: "Комбинированный стерилизатор класса S для обработки и смазки наконечников (6 л)",
		recommendedNameRu: "Автоклав для наконечников (класс S, 6 л)",
	},
	{
		id: "autoclave_class_n_18",
		brandModel: "Паровой автоклав класса N (18 л)",
		manufacturerRu: "Стандарт EN 13060 (класс N)",
		deviceType: "autoclave_steam",
		deviceClass: "autoclave_class_n",
		chamberVolumeLiters: 18,
		descriptionRu: "Гравитационный паровой стерилизатор класса N для сплошных изделий (18 л)",
		recommendedNameRu: "Автоклав класса N (18 л)",
	},
	{
		id: "air_sterilizer_20",
		brandModel: "Воздушный стерилизатор (20 л)",
		manufacturerRu: "Воздушная стерилизация 180 °C",
		deviceType: "dry_heat",
		deviceClass: "dry_heat_air",
		chamberVolumeLiters: 20,
		descriptionRu: "Воздушный стерилизатор 180 °C (20 л) для цельнометаллических инструментов",
		recommendedNameRu: "Воздушный стерилизатор (20 л)",
	},
];

// ─── 3. Бактерицидные установки и рециркуляторы enums ───────────────────────

export const bactericidalDeviceTypeSchema = z.enum([
	"recirculator_closed",
	"irradiator_open",
	"combined",
]);
export type BactericidalDeviceType = z.infer<typeof bactericidalDeviceTypeSchema>;

export const bactericidalLampStatusSchema = z.enum([
	"normal",
	"warning_replace_soon",
	"expired_replace_now",
]);
export type BactericidalLampStatus = z.infer<typeof bactericidalLampStatusSchema>;

export const bactericidalOperatingModeSchema = z.enum([
	"continuous_presence",
	"intermittent",
	"pre_op_preparation",
	"post_cleaning",
]);
export type BactericidalOperatingMode = z.infer<typeof bactericidalOperatingModeSchema>;

// ─── 4. Генеральные уборки и текущая дезинфекция enums ──────────────────────

export const cleaningTypeSchema = z.enum(["general", "current_routine"]);
export type CleaningType = z.infer<typeof cleaningTypeSchema>;

export const cleaningApplicationMethodSchema = z.enum([
	"wiping",
	"spraying",
	"immersion",
	"combined",
]);
export type CleaningApplicationMethod = z.infer<typeof cleaningApplicationMethodSchema>;

export const cleaningStatusSchema = z.enum([
	"completed",
	"verified_by_inspector",
	"rescheduled",
]);
export type CleaningStatus = z.infer<typeof cleaningStatusSchema>;

// ─── 5. Медицинские отходы классов А, Б, В, Г enums ──────────────────────────

export const medicalWasteClassSchema = z.enum([
	"class_A",
	"class_B",
	"class_V",
	"class_G",
]);
export type MedicalWasteClass = z.infer<typeof medicalWasteClassSchema>;

export const medicalWasteOperationTypeSchema = z.enum([
	"accumulation",
	"disinfection_on_site",
	"transfer_to_disposal_company",
]);
export type MedicalWasteOperationType = z.infer<typeof medicalWasteOperationTypeSchema>;

export const medicalWastePackageTypeSchema = z.enum([
	"white_bag",
	"yellow_bag",
	"yellow_sharps_container",
	"red_bag",
	"hazard_g_container",
]);
export type MedicalWastePackageType = z.infer<typeof medicalWastePackageTypeSchema>;

export const medicalWasteDisinfectionMethodSchema = z.enum([
	"chemical_soaking",
	"steam_autoclave",
	"microwave",
	"none_centralized",
]);
export type MedicalWasteDisinfectionMethod = z.infer<typeof medicalWasteDisinfectionMethodSchema>;

// ─── 6. Аварийные ситуации (Аптечка «Анти-ВИЧ») enums ────────────────────────

export const biohazardInjuryTypeSchema = z.enum([
	"needle_stick",
	"bur_cut",
	"scalpel_cut",
	"splash_skin_intact",
	"splash_skin_damaged",
	"splash_mucosa_eye",
	"splash_mucosa_mouth",
	"other",
]);
export type BiohazardInjuryType = z.infer<typeof biohazardInjuryTypeSchema>;

// ─── 7. Температурный режим и влажность enums ────────────────────────────────

export const temperatureEquipmentTypeSchema = z.enum([
	"storage_room",
	"medicine_cabinet",
	"refrigerator_cold",
	"refrigerator_cool",
	"freezer",
]);
export type TemperatureEquipmentType = z.infer<typeof temperatureEquipmentTypeSchema>;

export const temperatureMeasurementPeriodSchema = z.enum(["morning", "evening"]);
export type TemperatureMeasurementPeriod = z.infer<typeof temperatureMeasurementPeriodSchema>;

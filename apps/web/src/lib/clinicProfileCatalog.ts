/**
 * apps/web/src/lib/clinicProfileCatalog.ts
 *
 * Единый SSOT стартовых профилей клиники (Batch528 / 08U).
 * Пресет — только удобный стартовый шаблон: число кресел, роли, ассистент,
 * направления приёма, график, оплата и модули настраиваются независимо в любой момент.
 *
 * Защита контрактов: сохраняются канонические ID
 *  - SovereignScalePresetId: "solo_doctor" | "standard_clinic" | "network_center"
 *  - WorkspacePresetId:      "solo_therapist" | "family_clinic" | "enterprise"
 *  - ClinicMode:             "solo_doctor" | "one_chair" | "small_clinic" | "network_clinic"
 */

import type { ClinicOperationalMode, SovereignScalePresetId } from "@dental/shared";

export type CanonicalWorkspacePresetId =
	| "solo_therapist"
	| "family_clinic"
	| "enterprise";

export type OwnershipFormatTag =
	| "own_room"
	| "room_rental"
	| "chair_sublease"
	| "residency_training"
	| "multisite_entity"
	| null;

export type TaxProfileTag =
	| "self_employed"
	| "sole_proprietor"
	| "llc"
	| "custom"
	| null;

export interface PresetScheduleDefaults {
	readonly workdayStart: string;
	readonly workdayEnd: string;
	readonly workingDays: readonly number[];
	readonly defaultVisitMinutes: number;
	readonly appointmentBufferMinutes: number;
}

export interface PresetModuleFlagsSubset {
	hasAssistants: boolean;
	hasMultipleChairs: boolean;
	hasDentalLab: boolean;
	hasInsuranceCoPay: boolean;
	hasInstallments: boolean;
	hasOrthodontics: boolean;
	hasGnathology: boolean;
	hasTasks: boolean;
	hasReclamations: boolean;
	hasPediatricMode: boolean;
	hasPayrollModule: boolean;
	hasMarketingModule: boolean;
	hasAnalyticsModule: boolean;
	hasInventoryModule: boolean;
	hasCsoScanner: boolean;
	hasLeadsKanban: boolean;
	hasOmnichannel: boolean;
	hasClinicalRules: boolean;
	hasEngineeringStatus: boolean;
}

export type PresetModuleFlagKey = keyof PresetModuleFlagsSubset;

export const PRESET_MODULE_LABELS_RU: Readonly<Record<PresetModuleFlagKey, string>> = {
	hasAssistants: "Ассистенты",
	hasMultipleChairs: "Несколько кресел",
	hasDentalLab: "Зуботехническая лаборатория",
	hasInsuranceCoPay: "ДМС и страховые",
	hasInstallments: "Рассрочки",
	hasOrthodontics: "Ортодонтия",
	hasGnathology: "Гнатология",
	hasTasks: "Задачи клиники",
	hasReclamations: "Рекламации",
	hasPediatricMode: "Детский приём",
	hasPayrollModule: "Зарплаты и комиссии",
	hasMarketingModule: "Маркетинг",
	hasAnalyticsModule: "Аналитика",
	hasInventoryModule: "Склад и остатки",
	hasCsoScanner: "Стерилизация",
	hasLeadsKanban: "Обращения",
	hasOmnichannel: "Каналы связи",
	hasClinicalRules: "Правила приёма",
	hasEngineeringStatus: "Статус системы",
};

export interface ClinicProfileArchetypeMeta {
	readonly scaleId: SovereignScalePresetId;
	readonly clinicMode: ClinicOperationalMode;
	readonly workspacePresetId: CanonicalWorkspacePresetId;
	readonly title: string;
	readonly mobileLabel: string;
	readonly subtitle: string;
	readonly badge: string;
	readonly chairsRangeLabel: string;
	readonly modeDescription: string;
	readonly recommendationText: string;
	readonly recommendedSchedule: PresetScheduleDefaults;
	readonly recommendedModules: readonly PresetModuleFlagKey[];
}

export const CLINIC_PROFILE_FLEXIBILITY_NOTE =
	"Профиль задаёт только стартовые настройки. Число кресел, роли, оплату и модули можно менять в любой момент.";

export const CLINIC_PROFILE_ARCHETYPES: Readonly<
	Record<SovereignScalePresetId, ClinicProfileArchetypeMeta>
> = {
	solo_doctor: {
		scaleId: "solo_doctor",
		clinicMode: "solo_doctor",
		workspacePresetId: "solo_therapist",
		title: "Личная практика",
		mobileLabel: "Личная практика",
		subtitle: "1–3 кресла · один врач",
		badge: "Быстрый старт",
		chairsRangeLabel: "1–3 кресла · один врач",
		modeDescription:
			"Подходит для частного кабинета, аренды и ординатуры. Кресла, роли и модули меняются отдельно.",
		recommendationText:
			"Подходит для частного кабинета, аренды и ординатуры. Кресла, роли и модули меняются отдельно.",
		recommendedSchedule: {
			workdayStart: "09:00",
			workdayEnd: "18:00",
			workingDays: [1, 2, 3, 4, 5],
			defaultVisitMinutes: 30,
			appointmentBufferMinutes: 10,
		},
		recommendedModules: ["hasInstallments"],
	},
	standard_clinic: {
		scaleId: "standard_clinic",
		clinicMode: "small_clinic",
		workspacePresetId: "family_clinic",
		title: "Небольшая клиника",
		mobileLabel: "Клиника",
		subtitle: "Несколько кабинетов и команда",
		badge: "Оптимум для команды",
		chairsRangeLabel: "Несколько кабинетов и команда",
		modeDescription:
			"Несколько кабинетов, врачи, ассистенты и администратор. Число кресел и модули настраиваются отдельно.",
		recommendationText:
			"Несколько кабинетов, врачи, ассистенты и администратор. Число кресел и модули настраиваются отдельно.",
		recommendedSchedule: {
			workdayStart: "08:30",
			workdayEnd: "20:30",
			workingDays: [1, 2, 3, 4, 5, 6],
			defaultVisitMinutes: 45,
			appointmentBufferMinutes: 15,
		},
		recommendedModules: [
			"hasAssistants",
			"hasMultipleChairs",
			"hasDentalLab",
			"hasInsuranceCoPay",
			"hasInstallments",
			"hasOrthodontics",
			"hasTasks",
			"hasReclamations",
			"hasPediatricMode",
			"hasPayrollModule",
			"hasMarketingModule",
			"hasAnalyticsModule",
			"hasInventoryModule",
			"hasOmnichannel",
			"hasClinicalRules",
		],
	},
	network_center: {
		scaleId: "network_center",
		clinicMode: "network_clinic",
		workspacePresetId: "enterprise",
		title: "Клиника или сеть",
		mobileLabel: "Сеть",
		subtitle: "Филиалы и общий контакт-центр",
		badge: "Полный масштаб",
		chairsRangeLabel: "Филиалы и общий контакт-центр",
		modeDescription:
			"Филиалы, общий контакт-центр, лаборатория и раздельный учёт. Любой модуль можно включить или скрыть отдельно.",
		recommendationText:
			"Филиалы, общий контакт-центр, лаборатория и раздельный учёт. Любой модуль можно включить или скрыть отдельно.",
		recommendedSchedule: {
			workdayStart: "08:00",
			workdayEnd: "21:00",
			workingDays: [1, 2, 3, 4, 5, 6, 7],
			defaultVisitMinutes: 60,
			appointmentBufferMinutes: 15,
		},
		recommendedModules: [
			"hasAssistants",
			"hasMultipleChairs",
			"hasDentalLab",
			"hasInsuranceCoPay",
			"hasInstallments",
			"hasOrthodontics",
			"hasGnathology",
			"hasTasks",
			"hasReclamations",
			"hasPediatricMode",
			"hasPayrollModule",
			"hasMarketingModule",
			"hasAnalyticsModule",
			"hasInventoryModule",
			"hasCsoScanner",
			"hasLeadsKanban",
			"hasOmnichannel",
			"hasClinicalRules",
			"hasEngineeringStatus",
		],
	},
} as const;

export const CLINIC_PROFILE_ARCHETYPE_LIST: readonly ClinicProfileArchetypeMeta[] = [
	CLINIC_PROFILE_ARCHETYPES.solo_doctor,
	CLINIC_PROFILE_ARCHETYPES.standard_clinic,
	CLINIC_PROFILE_ARCHETYPES.network_center,
];

export const LEGACY_DEFAULT_CLINIC_NAMES: ReadonlySet<string> = new Set([
	"Частный кабинет врача",
	"Автономный кабинет врача",
	"Стоматологическая клиника (1–3 кресла)",
	"Стоматологическая клиника",
	"Многопрофильный центр и сеть",
	"Автономный кабинет врача DENTE",
	"Стоматологическая клиника DENTE (1–3 кресла)",
	"Многопрофильный центр и сеть DENTE",
	"Клиника DENTE",
]);

export function isLegacyDefaultClinicName(name: string): boolean {
	const trimmed = name.trim();
	return trimmed.length === 0 || LEGACY_DEFAULT_CLINIC_NAMES.has(trimmed);
}

export function getClinicProfileLabelByScaleId(
	scaleId: SovereignScalePresetId,
): string {
	return CLINIC_PROFILE_ARCHETYPES[scaleId].title;
}

export function getClinicProfileLabelByMode(
	mode: string | null | undefined,
): string {
	if (mode === "one_chair") {
		return "Один кабинет";
	}
	if (
		mode === "solo_doctor" ||
		mode === "solo" ||
		mode === "solo_therapist"
	) {
		return CLINIC_PROFILE_ARCHETYPES.solo_doctor.title;
	}
	if (
		mode === "network_clinic" ||
		mode === "network_center" ||
		mode === "network" ||
		mode === "enterprise"
	) {
		return CLINIC_PROFILE_ARCHETYPES.network_center.title;
	}
	return CLINIC_PROFILE_ARCHETYPES.standard_clinic.title;
}

/** Справочные теги площадки и налогового режима (08U §2): НЕ влияют на права, кресла и модули. */
export const OWNERSHIP_FORMAT_TAG_OPTIONS: ReadonlyArray<{
	readonly value: Exclude<OwnershipFormatTag, null>;
	readonly label: string;
}> = [
	{ value: "own_room", label: "Свой кабинет" },
	{ value: "room_rental", label: "Аренда кабинета" },
	{ value: "chair_sublease", label: "Почасовая аренда" },
	{ value: "residency_training", label: "Ординатура" },
	{ value: "multisite_entity", label: "Несколько филиалов" },
];

export const TAX_PROFILE_TAG_OPTIONS: ReadonlyArray<{
	readonly value: Exclude<TaxProfileTag, null>;
	readonly label: string;
}> = [
	{ value: "self_employed", label: "Самозанятость" },
	{ value: "sole_proprietor", label: "ИП" },
	{ value: "llc", label: "ООО" },
	{ value: "custom", label: "Свой режим" },
];

export interface NonDestructivePresetOptions {
	readonly applySchedule?: boolean | undefined;
	readonly hideUnlistedModules?: boolean | undefined;
}

export interface NonDestructivePresetPlan {
	readonly scaleId: SovereignScalePresetId;
	readonly clinicMode: ClinicOperationalMode;
	readonly workspacePresetId: CanonicalWorkspacePresetId;
	readonly schedulePatch: PresetScheduleDefaults | null;
	readonly flagPatch: Partial<PresetModuleFlagsSubset> & {
		workspacePreset: CanonicalWorkspacePresetId;
	};
	readonly modulesToHide: readonly PresetModuleFlagKey[];
	readonly modulesKeptEnabled: readonly PresetModuleFlagKey[];
	readonly changedItems: readonly string[];
	readonly untouchedItems: readonly string[];
}

const ALL_PRESET_MODULE_KEYS: readonly PresetModuleFlagKey[] = Object.keys(
	PRESET_MODULE_LABELS_RU,
) as PresetModuleFlagKey[];

/**
 * Единый расчёт diff для окна подтверждения и неразрушающего применения пресета.
 * По умолчанию (`applySchedule: false, hideUnlistedModules: false`) сохраняет
 * текущий график, штат, активные кресла и ВСЕ уже включённые модули.
 */
export function buildNonDestructivePresetPlan(
	currentFlags: Partial<PresetModuleFlagsSubset>,
	scaleId: SovereignScalePresetId,
	options?: NonDestructivePresetOptions,
): NonDestructivePresetPlan {
	const meta = CLINIC_PROFILE_ARCHETYPES[scaleId];
	const applySchedule = options?.applySchedule === true;
	const hideUnlistedModules = options?.hideUnlistedModules === true;
	const recommendedSet = new Set<PresetModuleFlagKey>(meta.recommendedModules);

	const modulesToHide: PresetModuleFlagKey[] = [];
	const modulesKeptEnabled: PresetModuleFlagKey[] = [];
	const flagPatch: Partial<PresetModuleFlagsSubset> & {
		workspacePreset: CanonicalWorkspacePresetId;
	} = {
		workspacePreset: meta.workspacePresetId,
	};

	for (const key of ALL_PRESET_MODULE_KEYS) {
		const isCurrentlyOn = currentFlags[key] === true;
		if (!isCurrentlyOn) continue;
		if (recommendedSet.has(key)) {
			modulesKeptEnabled.push(key);
		} else if (hideUnlistedModules) {
			modulesToHide.push(key);
			flagPatch[key] = false;
		} else {
			modulesKeptEnabled.push(key);
		}
	}

	const changedItems: string[] = [`Стартовый профиль: «${meta.title}»`];
	if (applySchedule) {
		changedItems.push(
			`График: ${meta.recommendedSchedule.workdayStart}–${meta.recommendedSchedule.workdayEnd}, приём ${meta.recommendedSchedule.defaultVisitMinutes} мин`,
		);
	}
	if (hideUnlistedModules && modulesToHide.length > 0) {
		changedItems.push(
			`Скроются разделы (данные сохранятся): ${modulesToHide.map((k) => PRESET_MODULE_LABELS_RU[k]).join(", ")}`,
		);
	}

	const untouchedItems: string[] = ["Число врачей и активные кресла"];
	if (!applySchedule) {
		untouchedItems.push("Текущий график и длительность приёма");
	}
	if (!hideUnlistedModules || modulesToHide.length === 0) {
		untouchedItems.push("Все уже включённые разделы и модули");
	}

	return {
		scaleId,
		clinicMode: meta.clinicMode,
		workspacePresetId: meta.workspacePresetId,
		schedulePatch: applySchedule ? meta.recommendedSchedule : null,
		flagPatch,
		modulesToHide,
		modulesKeptEnabled,
		changedItems,
		untouchedItems,
	};
}

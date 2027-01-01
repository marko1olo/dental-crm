import { clinicScheduleDefaultsSchema, type ClinicMode, type ClinicSettings, type SovereignScalePresetId } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import { applyClinicScalePreset as applyClinicScalePresetInMemory } from "../../sampleData.js";
import { type TenantDb, withTenantWriteCtx } from "../rls.js";
import * as schema from "../schema.js";
import { getClinicSettingsFromDb } from "./clinicProfileQueries.js";
import { useInMemory } from "./types.js";

export interface ApplyClinicScalePresetOptions {
	readonly confirmResetExtraChairs?: boolean | undefined;
	readonly applySchedule?: boolean | undefined;
	readonly hideUnlistedModules?: boolean | undefined;
	readonly deactivateExtraChairs?: boolean | undefined;
}

export interface ExtraChairRef {
	readonly id: string;
	readonly name: string;
}

export class ExtraChairsConfirmRequiredError extends Error {
	readonly code = "ExtraChairsConfirmRequired";
	readonly statusCode = 409;
	readonly activeChairsCount: number;
	readonly targetChairLimit: number;
	readonly extraChairs: readonly ExtraChairRef[];

	constructor(params: {
		activeChairsCount: number;
		targetChairLimit: number;
		extraChairs: readonly ExtraChairRef[];
	}) {
		super(
			`В клинике активно ${params.activeChairsCount} кресел (лимит шаблона — ${params.targetChairLimit}). Подтвердите скрытие лишних кресел (confirmResetExtraChairs: true), чтобы не потерять привязанные смены и расписание.`,
		);
		this.name = "ExtraChairsConfirmRequiredError";
		this.activeChairsCount = params.activeChairsCount;
		this.targetChairLimit = params.targetChairLimit;
		this.extraChairs = params.extraChairs;
	}
}

export interface ApplyClinicScalePresetResult {
	readonly settings: ClinicSettings;
	readonly warnings: readonly string[];
	readonly preservedExtraChairs: readonly ExtraChairRef[];
	readonly preservedSchedule: boolean;
	readonly preservedModules: readonly string[];
}

const SCALE_PRESET_SPECS: Record<
	SovereignScalePresetId,
	{
		mode: ClinicMode;
		flags: Record<string, unknown>;
		schedule: Record<string, unknown>;
	}
> = {
	solo_doctor: {
		mode: "solo_doctor",
		flags: {
			hasAssistants: false,
			hasMultipleChairs: false,
			hasDentalLab: false,
			hasInsuranceCoPay: false,
			hasInstallments: true,
			hasOrthodontics: false,
			hasTasks: false,
			hasReclamations: false,
			hasPediatricMode: false,
			isOmniRole: true,
			workspacePreset: "solo_therapist",
			onboardingCompleted: true,
			hasPayrollModule: false,
			hasMarketingModule: false,
			hasAnalyticsModule: false,
			hasInventoryModule: false,
			hasGnathology: false,
			hasCsoScanner: false,
			hasLeadsKanban: false,
			hasOmnichannel: false,
			hasEngineeringStatus: false,
			hasClinicalRules: false,
			hasReferralModule: false,
			hasBpmWorkflows: false,
			numberOfDoctors: 1,
			aiEnableTreatmentPlan: true,
			aiEnableRecommendations: true,
			aiEnableDocuments: true,
		},
		schedule: {
			workdayStart: "09:00",
			workdayEnd: "18:00",
			workingDays: [1, 2, 3, 4, 5],
			appointmentBufferMinutes: 10,
			defaultVisitMinutes: 30,
		},
	},
	standard_clinic: {
		mode: "small_clinic",
		flags: {
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			isOmniRole: false,
			workspacePreset: "family_clinic",
			onboardingCompleted: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasGnathology: false,
			hasCsoScanner: false,
			hasLeadsKanban: false,
			hasOmnichannel: true,
			hasEngineeringStatus: false,
			hasClinicalRules: true,
			hasReferralModule: true,
			hasBpmWorkflows: false,
			numberOfDoctors: 4,
			aiEnableTreatmentPlan: true,
			aiEnableRecommendations: true,
			aiEnableDocuments: true,
		},
		schedule: {
			workdayStart: "08:30",
			workdayEnd: "20:30",
			workingDays: [1, 2, 3, 4, 5, 6],
			appointmentBufferMinutes: 15,
			defaultVisitMinutes: 45,
		},
	},
	network_center: {
		mode: "network_clinic",
		flags: {
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasGnathology: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			isOmniRole: false,
			workspacePreset: "enterprise",
			onboardingCompleted: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasCsoScanner: true,
			hasLeadsKanban: true,
			hasOmnichannel: true,
			hasEngineeringStatus: true,
			hasClinicalRules: true,
			hasReferralModule: true,
			hasBpmWorkflows: true,
			numberOfDoctors: 10,
			aiEnableTreatmentPlan: true,
			aiEnableRecommendations: true,
			aiEnableDocuments: true,
		},
		schedule: {
			workdayStart: "08:00",
			workdayEnd: "21:00",
			workingDays: [0, 1, 2, 3, 4, 5, 6],
			appointmentBufferMinutes: 15,
			defaultVisitMinutes: 60,
		},
	},
};

const STANDARD_CHAIRS = [
	{ name: "Кабинет терапии (Кресло 1)", spec: "therapist", eq: "Кабинет: 1, рентген" },
	{ name: "Кабинет хирургии (Кресло 2)", spec: "surgeon", eq: "Кабинет: 2, хирургия, рентген" },
	{ name: "Кабинет ортопедии (Кресло 3)", spec: "orthopedist", eq: "Кабинет: 3, микроскоп" },
];

const NETWORK_CHAIRS = [
	{ name: "Кабинет терапии №1", spec: "therapist", eq: "Кабинет: 101, рентген" },
	{ name: "Кабинет терапии №2", spec: "therapist", eq: "Кабинет: 102, микроскоп" },
	{ name: "Хирургия и имплантация", spec: "surgeon", eq: "Кабинет: 103, хирургия, рентген" },
	{ name: "Ортопедия и гнатология", spec: "orthopedist", eq: "Кабинет: 104, микроскоп" },
	{ name: "Детское отделение", spec: "pediatric", eq: "Кабинет: 105, детство" },
];

const PRESERVABLE_MODULE_FLAG_KEYS = [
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
	"hasGnathology",
	"hasCsoScanner",
	"hasLeadsKanban",
	"hasOmnichannel",
	"hasEngineeringStatus",
	"hasClinicalRules",
	"hasReferralModule",
	"hasBpmWorkflows",
] as const;

function hasConfiguredSchedule(rawSchedule: Record<string, unknown>): boolean {
	if (Object.keys(rawSchedule).length === 0) return false;
	return (
		clinicScheduleDefaultsSchema.safeParse(rawSchedule).success ||
		typeof rawSchedule.workdayStart === "string" ||
		typeof rawSchedule.workdayEnd === "string" ||
		Array.isArray(rawSchedule.workingDays) ||
		typeof rawSchedule.defaultVisitMinutes === "number"
	);
}

/**
 * Неразрушающее атомарное применение стартового профиля клиники (08U §3.1).
 *
 * По умолчанию на работающей клинике НЕ деактивирует лишние кресла,
 * НЕ затирает настроенный график, реальный штат (numberOfDoctors) и уже включённые модули.
 * Любое сужение требует явного подтверждения флагами options.
 */
export async function applyClinicScalePresetInDbDetailed(
	organizationId: string,
	preset: SovereignScalePresetId,
	options?: ApplyClinicScalePresetOptions | boolean | undefined,
	externalTx?: TenantDb | undefined,
): Promise<ApplyClinicScalePresetResult> {
	const normalizedOptions: ApplyClinicScalePresetOptions =
		typeof options === "boolean"
			? { confirmResetExtraChairs: options, deactivateExtraChairs: options }
			: (options ?? {});

	if (useInMemory()) {
		return {
			settings: applyClinicScalePresetInMemory(preset),
			warnings: [],
			preservedExtraChairs: [],
			preservedSchedule: false,
			preservedModules: [],
		};
	}

	const spec = SCALE_PRESET_SPECS[preset] ?? SCALE_PRESET_SPECS.network_center;

	const run = async (tx: TenantDb): Promise<ApplyClinicScalePresetResult> => {
		const [org] = await tx
			.select()
			.from(schema.organizations)
			.where(eq(schema.organizations.id, organizationId))
			.limit(1);
		if (!org) {
			throw new Error("Организация не найдена в базе данных.");
		}

		const [clinic] = await tx
			.select()
			.from(schema.clinics)
			.where(eq(schema.clinics.organizationId, organizationId))
			.limit(1);

		const existingFlags = toPlainRecord(org.workspaceFeatureFlags);
		const existingSchedule = toPlainRecord(org.clinicSchedule);
		const currentChairs = await tx
			.select()
			.from(schema.chairs)
			.where(eq(schema.chairs.organizationId, organizationId))
			.orderBy(asc(schema.chairs.name), asc(schema.chairs.id));

		const activeChairs = currentChairs.filter((chair) => chair.isActive);
		const activeLimit = preset === "solo_doctor" ? 1 : preset === "standard_clinic" ? 3 : 5;
		const shouldDeactivateExtraChairs = normalizedOptions.deactivateExtraChairs === true;
		const confirmResetExtraChairs = normalizedOptions.confirmResetExtraChairs === true;

		if (
			shouldDeactivateExtraChairs &&
			preset !== "network_center" &&
			activeChairs.length > activeLimit &&
			!confirmResetExtraChairs
		) {
			const extraChairs = activeChairs
				.slice(activeLimit)
				.map((chair) => ({ id: chair.id, name: chair.name }));
			throw new ExtraChairsConfirmRequiredError({
				activeChairsCount: activeChairs.length,
				targetChairLimit: activeLimit,
				extraChairs,
			});
		}

		const warnings: string[] = [];
		const preservedModules: string[] = [];
		const isExistingClinic =
			existingFlags.onboardingCompleted === true ||
			currentChairs.length > 0 ||
			hasConfiguredSchedule(existingSchedule);

		const targetFlags: Record<string, unknown> = { ...existingFlags, ...spec.flags };

		if (isExistingClinic && normalizedOptions.hideUnlistedModules !== true) {
			for (const key of PRESERVABLE_MODULE_FLAG_KEYS) {
				if (existingFlags[key] === true && spec.flags[key] === false) {
					targetFlags[key] = true;
					preservedModules.push(key);
				}
			}
			if (preservedModules.length > 0) {
				warnings.push(
					`Сохранены уже включённые модули (${preservedModules.length}): скрытие не запрашивалось.`,
				);
			}
		}

		const hasExistingDoctorCount =
			typeof existingFlags.numberOfDoctors === "number" &&
			Number.isFinite(existingFlags.numberOfDoctors) &&
			existingFlags.numberOfDoctors > 0;
		if (isExistingClinic && hasExistingDoctorCount && normalizedOptions.hideUnlistedModules !== true) {
			targetFlags.numberOfDoctors = existingFlags.numberOfDoctors;
		}

		const shouldKeepExistingSchedule =
			hasConfiguredSchedule(existingSchedule) && normalizedOptions.applySchedule !== true;
		const nextSchedule = shouldKeepExistingSchedule ? existingSchedule : spec.schedule;
		if (shouldKeepExistingSchedule) {
			warnings.push(
				"Текущий график работы клиники сохранён без изменений.",
			);
		}

		let preservedExtraChairs: ExtraChairRef[] = [];
		const clinicId = clinic?.id;
		const presets = preset === "standard_clinic" ? STANDARD_CHAIRS : NETWORK_CHAIRS;

		if (shouldDeactivateExtraChairs && confirmResetExtraChairs && preset !== "network_center") {
			for (let i = 0; i < currentChairs.length; i++) {
				const chair = currentChairs[i];
				if (!chair) continue;
				const shouldActivate = i < activeLimit;
				if (chair.isActive !== shouldActivate) {
					await tx
						.update(schema.chairs)
						.set({ isActive: shouldActivate })
						.where(
							and(
								eq(schema.chairs.id, chair.id),
								eq(schema.chairs.organizationId, organizationId),
							),
						);
				}
			}
		} else {
			if (preset !== "network_center" && activeChairs.length > activeLimit) {
				preservedExtraChairs = activeChairs
					.slice(activeLimit)
					.map((chair) => ({ id: chair.id, name: chair.name }));
				targetFlags.hasMultipleChairs = true;
				warnings.push(
					`Активные кресла сверх лимита (${preservedExtraChairs.length}) сохранены без деактивации.`,
				);
			}
			// Do not auto-reactivate intentionally disabled chairs on an existing clinic;
			// only ensure missing default chairs are seeded on a fresh clinic below.
		}

		if (clinicId && preset === "solo_doctor" && currentChairs.length === 0) {
			await tx.insert(schema.chairs).values({
				organizationId,
				clinicId,
				name: "Основное кресло",
				specializations: "universal",
				equipment: "Кабинет: Кабинет 1, рентген",
				isActive: true,
			});
		} else if (clinicId && preset !== "solo_doctor" && currentChairs.length < activeLimit) {
			for (let i = currentChairs.length; i < activeLimit; i++) {
				const cfg = presets[i] ?? {
					name: `Кресло ${i + 1}`,
					spec: "universal",
					eq: `Кабинет: ${i + 1}`,
				};
				await tx.insert(schema.chairs).values({
					organizationId,
					clinicId,
					name: cfg.name,
					specializations: cfg.spec,
					equipment: cfg.eq,
					isActive: true,
				});
			}
		}

		await tx
			.update(schema.organizations)
			.set({
				clinicMode: spec.mode,
				workspaceFeatureFlags: targetFlags,
				clinicSchedule: nextSchedule,
				updatedAt: new Date(),
			})
			.where(eq(schema.organizations.id, organizationId));

		const settings = await getClinicSettingsFromDb(organizationId, tx);
		return {
			settings,
			warnings,
			preservedExtraChairs,
			preservedSchedule: shouldKeepExistingSchedule,
			preservedModules,
		};
	};

	return externalTx ? run(externalTx) : withTenantWriteCtx(organizationId, run);
}

/**
 * Совместимая обёртка: возвращает только `ClinicSettings`.
 */
export async function applyClinicScalePresetInDb(
	organizationId: string,
	preset: SovereignScalePresetId,
	options?: ApplyClinicScalePresetOptions | boolean | undefined,
	externalTx?: TenantDb | undefined,
): Promise<ClinicSettings> {
	const result = await applyClinicScalePresetInDbDetailed(
		organizationId,
		preset,
		options,
		externalTx,
	);
	return result.settings;
}

/**
 * configureClinicSetupTool.ts — Автономная экспресс-настройка клиники под ключ.
 * Поддерживает dryRun-превью, сохранение workspaceFeatureFlags (включая onboardingCompleted)
 * и реальный часовой пояс клиники.
 * Мандаты: 8b, 8e, 8n, 8x, 8bm.
 */

import { resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { eq } from "drizzle-orm";
import { clinics, organizations } from "../../../db/schema.js";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import {
	buildPlannedChairNames,
	countPlannedShiftDates,
	provisionChairs,
	provisionDoctorsAndShifts,
	provisionInitialServices,
	provisionKkm,
} from "./clinicSetupProvisioner.js";
import { STANDARD_INITIAL_SERVICES } from "./clinicSetupServices.js";
import { type ConfigureClinicSetupInput, configureClinicSetupSchema } from "./clinicSetupTypes.js";
import { withToolTenantDb } from "./dbTypes.js";
import { checkOwnerOrAdminPermission } from "./domainToolGuards.js";

export * from "./clinicSetupTypes.js";
export * from "./clinicSetupServices.js";

function toPlainFlagsRecord(raw: unknown): Record<string, unknown> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(raw)) {
		out[key] = val;
	}
	return out;
}

function toCanonicalClinicSchedule(schedule: {
	startHour: number;
	endHour: number;
	workDays: number[];
}) {
	const padHour = (h: number) => `${String(Math.max(0, Math.min(23, Math.trunc(h)))).padStart(2, "0")}:00`;
	return {
		workdayStart: padHour(schedule.startHour),
		workdayEnd: schedule.endHour >= 24 ? "23:59" : padHour(schedule.endHour),
		workingDays: schedule.workDays,
		appointmentBufferMinutes: 10,
	};
}

export async function handleConfigureClinicSetup(args: ConfigureClinicSetupInput, context: DentalToolContext) {
	const parsedArgs = configureClinicSetupSchema.parse(args);
	const denied = checkOwnerOrAdminPermission(context, "Настройка клиники");
	if (denied) return denied;
	const orgId = context.organizationId;
	const now = new Date();

	let calculatedMode = parsedArgs.clinicMode;
	if (!calculatedMode) {
		if (parsedArgs.chairsCount <= 1 && parsedArgs.doctors.length <= 1) calculatedMode = "solo_doctor";
		else if (parsedArgs.chairsCount === 1) calculatedMode = "one_chair";
		else if (parsedArgs.chairsCount <= 4) calculatedMode = "small_clinic";
		else calculatedMode = "network_clinic";
	}

	return await withToolTenantDb(context, async (tx) => {
		const [existingOrg] = await tx
			.select({
				id: organizations.id,
				workspaceFeatureFlags: organizations.workspaceFeatureFlags,
			})
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const existingClinics = await tx
			.select({ id: clinics.id, timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.limit(1);

		const resolvedTimezone = resolveValidIanaTimeZone(
			parsedArgs.schedule.timezone?.trim() || existingClinics[0]?.timezone || DEFAULT_CLINIC_TIMEZONE,
			DEFAULT_CLINIC_TIMEZONE,
		);
		const existingFlags = toPlainFlagsRecord(existingOrg?.workspaceFeatureFlags);
		const mergedFlags: Record<string, unknown> = {
			...existingFlags,
			schedule: true,
			emr: true,
			billing: true,
			imaging: true,
			kkm: true,
			inventory: true,
			analytics: true,
		};

		if (parsedArgs.dryRun) {
			const plannedChairNames = buildPlannedChairNames(parsedArgs.chairsCount, parsedArgs.chairNames);
			const plannedShiftDates = countPlannedShiftDates({ ...parsedArgs.schedule, timezone: resolvedTimezone });
			const selectedCodeSet = parsedArgs.selectedServiceCodes?.length
				? new Set(parsedArgs.selectedServiceCodes)
				: null;
			const plannedServicesCount = parsedArgs.activateStandardPricelist
				? (selectedCodeSet
					? STANDARD_INITIAL_SERVICES.filter((s) => selectedCodeSet.has(s.code)).length
					: STANDARD_INITIAL_SERVICES.length)
				: 0;
			return {
				success: true,
				dryRun: true,
				clinicName: parsedArgs.clinicName,
				clinicMode: calculatedMode,
				timezone: resolvedTimezone,
				chairsConfigured: plannedChairNames.length,
				plannedChairNames,
				doctorsRegistered: parsedArgs.doctors.length,
				shiftsScheduled: plannedShiftDates.length * parsedArgs.doctors.length,
				servicesActivated: plannedServicesCount,
				cashRegisterConfigured: {
					model: parsedArgs.kkmSettings.model ?? null,
					serialNumber: parsedArgs.kkmSettings.serialNumber ?? null,
					active: parsedArgs.kkmSettings.kkmActive,
					port: parsedArgs.kkmSettings.defaultPort ?? null,
				},
				workspaceFeatureFlags: mergedFlags,
				message: `Предпросмотр настройки клиники '${parsedArgs.clinicName}': ${plannedChairNames.length} кресел, ${parsedArgs.doctors.length} врачей, ${plannedShiftDates.length * parsedArgs.doctors.length} смен на 30 дней, ${plannedServicesCount} услуг (запись в БД не выполнялась).`,
			};
		}

		await tx
			.update(organizations)
			.set({
				name: parsedArgs.clinicName,
				legalAddress: parsedArgs.legalAddress ?? null,
				inn: parsedArgs.inn ?? null,
				kpp: parsedArgs.kpp ?? null,
				ogrn: parsedArgs.ogrn ?? null,
				email: parsedArgs.email ?? null,
				clinicMode: calculatedMode,
				clinicSchedule: toCanonicalClinicSchedule(parsedArgs.schedule),
				workspaceFeatureFlags: mergedFlags,
				updatedAt: now,
			})
			.where(eq(organizations.id, orgId));

		let targetClinicId: string;
		if (existingClinics.length > 0 && existingClinics[0]) {
			targetClinicId = existingClinics[0].id;
			await tx
				.update(clinics)
				.set({
					name: parsedArgs.clinicName,
					address: parsedArgs.legalAddress ?? null,
					phone: parsedArgs.phone ?? null,
					timezone: resolvedTimezone,
				})
				.where(eq(clinics.id, targetClinicId));
		} else {
			const [c] = await tx
				.insert(clinics)
				.values({
					organizationId: orgId,
					name: parsedArgs.clinicName,
					address: parsedArgs.legalAddress ?? null,
					phone: parsedArgs.phone ?? null,
					timezone: resolvedTimezone,
				})
				.returning({ id: clinics.id });
			if (!c) {
				throw new Error("Не удалось инициализировать профиль клиники");
			}
			targetClinicId = c.id;
		}

		const createdChairs = await provisionChairs(
			tx,
			orgId,
			targetClinicId,
			parsedArgs.chairsCount,
			parsedArgs.chairNames,
			parsedArgs.schedule,
		);
		const { createdDoctors, createdShifts } = await provisionDoctorsAndShifts(
			tx,
			orgId,
			parsedArgs.doctors,
			{ ...parsedArgs.schedule, timezone: resolvedTimezone },
			createdChairs,
		);

		let servicesAddedCount = 0;
		if (parsedArgs.activateStandardPricelist) {
			servicesAddedCount = await provisionInitialServices(tx, orgId, parsedArgs.selectedServiceCodes);
		}

		const configuredKkm = await provisionKkm(tx, orgId, parsedArgs.kkmSettings, now);

		return {
			success: true,
			dryRun: false,
			clinicName: parsedArgs.clinicName,
			clinicMode: calculatedMode,
			timezone: resolvedTimezone,
			chairsConfigured: createdChairs.length,
			doctorsRegistered: createdDoctors.length,
			doctorCredentials: createdDoctors.map((d) => ({
				id: d.id,
				fullName: d.fullName,
				createdNew: d.createdNew,
				oneTimePinIssued: d.oneTimePin !== null,
				inviteCreated: d.inviteToken !== null,
			})),
			shiftsScheduled: createdShifts.length,
			servicesActivated: servicesAddedCount,
			cashRegisterConfigured: {
				model: configuredKkm.model,
				serialNumber: configuredKkm.serialNumber,
				active: configuredKkm.active,
				port: parsedArgs.kkmSettings.defaultPort ?? null,
			},
			message: `Клиника «${parsedArgs.clinicName}» настроена: ${createdChairs.length} кресел, ${createdDoctors.length} врачей, ${createdShifts.length} смен на 30 дней, ${servicesAddedCount} новых услуг.`,
		};
	});
}

export const configureClinicSetupTool: DentalToolEntry<typeof configureClinicSetupSchema> = {
	name: "configure_clinic_setup",
	description: "Автономная настройка клиники под ключ: создание кабинетов и кресел, регистрация врачей, 30-дневное расписание смен, каталог услуг и касса (поддерживает dryRun).",
	schema: configureClinicSetupSchema,
	destructive: true,
	titleRu: "Автономная настройка клиники под ключ",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"configure_clinic_setup",
		"Автономная экспресс-настройка профиля клиники, кресел, врачей, смен, прайс-листа и кассы.",
		configureClinicSetupSchema,
	),
	handler: handleConfigureClinicSetup,
};

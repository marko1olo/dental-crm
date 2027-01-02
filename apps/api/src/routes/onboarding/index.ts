/**
 * apps/api/src/routes/onboarding/index.ts
 *
 * Fast Onboarding & Data Migration Routes.
 * DENTE Dental CRM — Mandates:
 * - Mandate 8e: Doctor Autonomy (Fast start <= 30 sec, skip in 1 click).
 * - Mandate 8n: Solo Doctor & Scale Sovereignty (Rapid setup, tenant isolation).
 * - Mandate 8z / 8wy: Zero Mocks — Real PostgreSQL transactions for imports & settings.
 */

import type { FastifyInstance } from "fastify";
import { and, asc, eq, sql } from "drizzle-orm";
import { clinicOperationalModeSchema } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { updateClinicProfileInDb } from "../../db/settings/clinicProfileQueries.js";
import {
	auditEvents,
	chairs,
	clinics,
	organizations,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { registerOnboardingV2Routes } from "./onboardingV2Routes.js";

function toJsonFlagsRecord(value: unknown): Record<string, unknown> {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		const record: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value)) {
			record[key] = entry;
		}
		return record;
	}
	return {};
}

const ONBOARDING_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const ONBOARDING_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
} as const;

const ONBOARDING_READ_PERMISSION = {
	anyOf: ["settings.read", "clinical.read"],
} as const;

const ONBOARDING_WRITE_PERMISSION = "settings.write" as const;

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

const onboardingCompleteBodySchema = z.object({
	profile: z.object({
		clinicName: z.string().optional(),
		phone: z.string().optional(),
		timezone: z.string().optional(),
		mode: clinicOperationalModeSchema.optional(),
	}).strict().optional(),
	chairs: z.array(
		z.object({
			id: z.string().optional(),
			name: z.string(),
			specialty: z.string().optional(),
			isDefault: z.boolean().optional(),
		}).strict(),
	).optional(),
	schedule: z.object({
		workdayStart: z.string().regex(hhmmRegex, "Формат времени ЧЧ:ММ").optional(),
		workdayEnd: z.string().regex(hhmmRegex, "Формат времени ЧЧ:ММ").optional(),
		workingDays: z.array(z.number().int().min(0).max(6)).min(1).optional(),
		defaultVisitMinutes: z.number().int().positive().optional(),
		appointmentBufferMinutes: z.number().int().nonnegative().optional(),
	}).strict().optional(),
	preset: clinicOperationalModeSchema.optional(),
}).strict();

export async function registerOnboardingRoutes(app: FastifyInstance): Promise<void> {
	/**
	 * GET /api/onboarding/status
	 * Returns current onboarding status, scale mode, and setup counts.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/onboarding/status",
		permission: ONBOARDING_READ_PERMISSION,
		authOptions: ONBOARDING_READ_AUTH,
		handler: async ({ organizationId, principal, tx }) => {
			const [org] = await tx
				.select()
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);

			const [clinic] = await tx
				.select()
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.limit(1);

			const [chairsAgg] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(chairs)
				.where(eq(chairs.organizationId, organizationId));

			const [servicesAgg] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, organizationId));

			const chairsCount = Number(chairsAgg?.count ?? 0);
			const servicesCount = Number(servicesAgg?.count ?? 0);
			const flags = toJsonFlagsRecord(org?.workspaceFeatureFlags);
			const isCompleted = Boolean(flags.onboardingCompleted);
			const isBareClinicToken = principal.authMode === "clinic_token";

			return {
				completed: isCompleted,
				mode: typeof org?.clinicMode === "string" && org.clinicMode ? org.clinicMode : "solo_doctor",
				clinicName: clinic?.name?.trim() || org?.name?.trim() || "",
				...(isBareClinicToken ? {} : { phone: clinic?.phone || "" }),
				timezone: clinic?.timezone || DEFAULT_CLINIC_TIMEZONE,
				schedule: isBareClinicToken ? null : (org?.clinicSchedule ?? null),
				defaultVisitMinutes:
					typeof flags.defaultVisitMinutes === "number" ? flags.defaultVisitMinutes : 30,
				chairsCount,
				servicesCount,
			};
		},
	});

	/**
	 * POST /api/onboarding/complete
	 * 1-Click Fast Launch: commits clinic profile, chairs, schedule, and scale preset to PostgreSQL.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/onboarding/complete",
		permission: ONBOARDING_WRITE_PERMISSION,
		authOptions: ONBOARDING_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId, principal, tx, request, reply }) => {
			const parsed = onboardingCompleteBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры быстрого запуска клиники.",
					issues: parsed.error.issues,
				});
			}
			const body = parsed.data;

			const [existingClinic] = await tx
				.select({
					id: clinics.id,
					name: clinics.name,
					timezone: clinics.timezone,
				})
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.limit(1);

			const hasExplicitPhone = body.profile?.phone !== undefined;
			const phone = hasExplicitPhone ? (body.profile?.phone?.trim() ?? "") : undefined;
			const timezone = body.profile?.timezone?.trim() || existingClinic?.timezone || DEFAULT_CLINIC_TIMEZONE;
			const mode = body.preset || body.profile?.mode || "solo_doctor";
			const now = new Date();

			// 1. Update organization & clinic profile
			const [currentOrg] = await tx
				.select()
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.orderBy(asc(organizations.id))
				.for("no key update")
				.limit(1);

			const hasExplicitClinicName = body.profile?.clinicName !== undefined;
			const explicitClinicName = hasExplicitClinicName
				? body.profile?.clinicName?.trim() ?? ""
				: "";
			if (hasExplicitClinicName && !explicitClinicName) {
				return reply.code(409).send({
					error: "ClinicNameRequired",
					reason: "clinic_name_required",
					message: "Укажите название клиники или кабинета.",
				});
			}
			const clinicName = hasExplicitClinicName
				? explicitClinicName
				: existingClinic?.name?.trim() || currentOrg?.name?.trim() || "";
			if (!clinicName) {
				return reply.code(409).send({
					error: "ClinicNameRequired",
					reason: "clinic_name_required",
					message: "Укажите название клиники или кабинета.",
				});
			}

			const isSolo = mode === "solo_doctor";
			const existingFlags = toJsonFlagsRecord(currentOrg?.workspaceFeatureFlags);
			const isAlreadyOnboarded = existingFlags.onboardingCompleted === true;

			const updatedFlags = {
				...existingFlags,
				onboardingCompleted: true,
				workspacePreset: mode,
				hasMultipleChairs:
					isAlreadyOnboarded && typeof existingFlags.hasMultipleChairs === "boolean"
						? existingFlags.hasMultipleChairs
						: (body.chairs?.length ?? 1) > 1,
				hasAssistants:
					isAlreadyOnboarded && typeof existingFlags.hasAssistants === "boolean"
						? existingFlags.hasAssistants
						: !isSolo,
				hasDentalLab:
					isAlreadyOnboarded && typeof existingFlags.hasDentalLab === "boolean"
						? existingFlags.hasDentalLab
						: !isSolo,
				hasPayrollModule:
					isAlreadyOnboarded && typeof existingFlags.hasPayrollModule === "boolean"
						? existingFlags.hasPayrollModule
						: !isSolo,
				hasMarketingModule:
					isAlreadyOnboarded && typeof existingFlags.hasMarketingModule === "boolean"
						? existingFlags.hasMarketingModule
						: !isSolo,
				hasAnalyticsModule:
					isAlreadyOnboarded && typeof existingFlags.hasAnalyticsModule === "boolean"
						? existingFlags.hasAnalyticsModule
						: !isSolo,
				hasInventoryModule:
					isAlreadyOnboarded && typeof existingFlags.hasInventoryModule === "boolean"
						? existingFlags.hasInventoryModule
						: true,
			};

			await tx
				.update(organizations)
				.set({
					...(hasExplicitClinicName ? { name: clinicName } : {}),
					clinicMode: mode,
					workspaceFeatureFlags: updatedFlags,
					updatedAt: now,
				})
				.where(eq(organizations.id, organizationId));

			if (body.schedule) {
				const existingSchedule = toJsonFlagsRecord(currentOrg?.clinicSchedule);
				const existingStart =
					typeof existingSchedule.workdayStart === "string" && hhmmRegex.test(existingSchedule.workdayStart)
						? existingSchedule.workdayStart
						: "09:00";
				const existingEnd =
					typeof existingSchedule.workdayEnd === "string" && hhmmRegex.test(existingSchedule.workdayEnd)
						? existingSchedule.workdayEnd
						: "18:00";
				const existingWorkingDays =
					Array.isArray(existingSchedule.workingDays) &&
					existingSchedule.workingDays.length > 0 &&
					existingSchedule.workingDays.every((d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6)
						? existingSchedule.workingDays
						: [1, 2, 3, 4, 5];
				const existingBuffer =
					typeof existingSchedule.appointmentBufferMinutes === "number" &&
					Number.isInteger(existingSchedule.appointmentBufferMinutes) &&
					existingSchedule.appointmentBufferMinutes >= 0
						? existingSchedule.appointmentBufferMinutes
						: 5;
				await updateClinicProfileInDb(
					organizationId,
					{
						scheduleDefaults: {
							workdayStart: body.schedule.workdayStart ?? existingStart,
							workdayEnd: body.schedule.workdayEnd ?? existingEnd,
							workingDays: body.schedule.workingDays ?? existingWorkingDays,
							appointmentBufferMinutes: body.schedule.appointmentBufferMinutes ?? existingBuffer,
						},
						...(body.schedule.defaultVisitMinutes !== undefined
							? { defaultVisitMinutes: body.schedule.defaultVisitMinutes }
							: {}),
					},
					tx,
				);
			}

			let clinicId: string;

			if (existingClinic) {
				clinicId = existingClinic.id;
				await tx
					.update(clinics)
					.set({
						...(hasExplicitClinicName ? { name: clinicName } : {}),
						...(hasExplicitPhone ? { phone: phone || null } : {}),
						timezone,
					})
					.where(eq(clinics.id, existingClinic.id));
			} else {
				const [insertedClinic] = await tx
					.insert(clinics)
					.values({
						organizationId,
						name: clinicName,
						phone: phone || null,
						timezone,
					})
					.returning({ id: clinics.id });
				if (!insertedClinic) {
					throw new Error("Не удалось создать профиль клиники при онбординге");
				}
				clinicId = insertedClinic.id;
			}

			// 3. Upsert chairs if provided (single SELECT + batched INSERT <= 250)
			if (body.chairs && body.chairs.length > 0) {
				const existingChairs = await tx
					.select({ name: chairs.name })
					.from(chairs)
					.where(eq(chairs.organizationId, organizationId));
				const existingChairNames = new Set(existingChairs.map((row) => row.name));
				const chairsToInsert: Array<typeof chairs.$inferInsert> = [];

				for (let i = 0; i < body.chairs.length; i++) {
					const c = body.chairs[i];
					if (!c) continue;
					const chairName = c.name?.trim() || `Кресло ${i + 1}`;
					if (existingChairNames.has(chairName)) continue;
					existingChairNames.add(chairName);
					chairsToInsert.push({
						organizationId,
						clinicId,
						name: chairName,
						isActive: true,
					});
				}

				const CHAIR_INSERT_BATCH_SIZE = 250;
				for (let i = 0; i < chairsToInsert.length; i += CHAIR_INSERT_BATCH_SIZE) {
					const chunk = chairsToInsert.slice(i, i + CHAIR_INSERT_BATCH_SIZE);
					await tx.insert(chairs).values(chunk);
				}
			}

			// 4. Audit trail (actorUserId FK references users.id — set only if user row exists in org)
			const actorUserExists = principal.userId
				? (
						await tx
							.select({ id: users.id })
							.from(users)
							.where(and(eq(users.id, principal.userId), eq(users.organizationId, organizationId)))
							.limit(1)
					).length > 0
				: false;
			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId: actorUserExists ? principal.userId : null,
				entityType: "clinic_profile",
				entityId: organizationId,
				action: "onboarding_completed",
				reason: `Быстрый запуск клиники: профиль «${clinicName}», режим «${mode}».`,
			});

			return {
				success: true,
				completedAt: now.toISOString(),
				mode,
				clinicName,
			};
		},
	});

	/**
	 * POST /api/onboarding/skip
	 * 1-Click Skip: marks onboarding as skipped without blocking doctor.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/onboarding/skip",
		permission: ONBOARDING_WRITE_PERMISSION,
		authOptions: ONBOARDING_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId, tx }) => {
			const now = new Date();
			const [org] = await tx
				.select({ flags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.orderBy(asc(organizations.id))
				.for("no key update")
				.limit(1);

			const existingFlags = toJsonFlagsRecord(org?.flags);

			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						...existingFlags,
						onboardingCompleted: true,
					},
					updatedAt: now,
				})
				.where(eq(organizations.id, organizationId));

			return {
				success: true,
				skippedAt: now.toISOString(),
			};
		},
	});

	// Legacy 2FP duplicate routes POST /api/onboarding/import/{upload,commit} removed (canonical: Omni-Migrator /api/migration/bundles/* & /api/imports/patients/*)
	await registerOnboardingV2Routes(app);
}

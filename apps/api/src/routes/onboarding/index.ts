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
import { clinicOperationalModeSchema, isValidUuid } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { z } from "zod";
import {
	defineStreamRoute,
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
import {
	importPatientsStream,
	importPricelistStream,
} from "../../services/import/streamingDataImporter.js";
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
	allowAdminSecretBypass: true,
} as const;

const ONBOARDING_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const ONBOARDING_READ_PERMISSION = {
	anyOf: ["settings.read", "clinical.read"],
} as const;

const ONBOARDING_WRITE_PERMISSION = "settings.write" as const;

const MAX_IMPORT_FILE_BYTES = 12 * 1024 * 1024;
const MAX_IMPORT_BASE64_CHARS = Math.ceil((MAX_IMPORT_FILE_BYTES * 4) / 3) + 4;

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

const onboardingImportBodySchema = z.object({
	type: z.enum(["patients", "pricelist"]).optional(),
	fileBase64: z.string().optional(),
	rawText: z.string().optional(),
	filename: z.string().optional(),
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
		handler: async ({ organizationId, tx }) => {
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

			return {
				completed: isCompleted,
				mode: typeof org?.clinicMode === "string" && org.clinicMode ? org.clinicMode : "solo_doctor",
				clinicName: clinic?.name || org?.name || "Стоматологический кабинет",
				phone: clinic?.phone || "",
				timezone: clinic?.timezone || DEFAULT_CLINIC_TIMEZONE,
				schedule: org?.clinicSchedule ?? null,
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
				.select({ id: clinics.id, timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.limit(1);

			const clinicName = body.profile?.clinicName?.trim() || "Стоматологический кабинет";
			const phone = body.profile?.phone?.trim() || "";
			const timezone = body.profile?.timezone?.trim() || existingClinic?.timezone || DEFAULT_CLINIC_TIMEZONE;
			const mode = body.preset || body.profile?.mode || "solo_doctor";
			const now = new Date();

			// 1. Update organization & clinic profile
			const [currentOrg] = await tx
				.select()
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.orderBy(asc(organizations.id))
				.for("update")
				.limit(1);

			const isSolo = mode === "solo_doctor" || mode === "one_chair";
			const existingFlags = toJsonFlagsRecord(currentOrg?.workspaceFeatureFlags);

			const updatedFlags = {
				...existingFlags,
				onboardingCompleted: true,
				workspacePreset: mode,
				hasMultipleChairs: (body.chairs?.length ?? 1) > 1,
				hasAssistants: !isSolo,
				hasDentalLab: !isSolo,
				hasPayrollModule: !isSolo,
				hasMarketingModule: !isSolo,
				hasAnalyticsModule: !isSolo,
				hasInventoryModule: true,
			};

			await tx
				.update(organizations)
				.set({
					name: clinicName,
					clinicMode: mode,
					workspaceFeatureFlags: updatedFlags,
					updatedAt: now,
				})
				.where(eq(organizations.id, organizationId));

			if (body.schedule) {
				await updateClinicProfileInDb(
					organizationId,
					{
						scheduleDefaults: {
							workdayStart: body.schedule.workdayStart ?? "09:00",
							workdayEnd: body.schedule.workdayEnd ?? "18:00",
							workingDays: body.schedule.workingDays ?? [1, 2, 3, 4, 5],
							appointmentBufferMinutes: body.schedule.appointmentBufferMinutes ?? 5,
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
						name: clinicName,
						phone: phone || null,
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

			// 3. Upsert chairs if provided
			if (body.chairs && body.chairs.length > 0) {
				for (let i = 0; i < body.chairs.length; i++) {
					const c = body.chairs[i];
					if (!c) continue;
					const chairName = c.name?.trim() || `Кресло ${i + 1}`;
					const existingChair = await tx
						.select({ id: chairs.id })
						.from(chairs)
						.where(
							and(
								eq(chairs.organizationId, organizationId),
								eq(chairs.name, chairName),
							),
						)
						.limit(1);

					if (existingChair.length === 0) {
						await tx.insert(chairs).values({
							organizationId,
							clinicId,
							name: chairName,
							isActive: true,
						});
					}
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
				.for("update")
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

	/**
	 * POST /api/onboarding/import/upload
	 * Streaming Preview of CSV/Excel Patients or Pricelist.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/onboarding/import/upload",
		permission: ONBOARDING_READ_PERMISSION,
		authOptions: ONBOARDING_AUTH,
		bodyLimit: 16 * 1024 * 1024,
		handler: async ({ organizationId, request, reply }) => {
			const parsed = onboardingImportBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры загрузки импорта.",
					issues: parsed.error.issues,
				});
			}
			const body = parsed.data;

			const importType = body.type || "patients";
			const filename = body.filename || (importType === "patients" ? "patients.csv" : "pricelist.csv");

			let bufferOrText: Buffer | string = "";
			if (body.fileBase64) {
				if (body.fileBase64.length > MAX_IMPORT_BASE64_CHARS) {
					return reply.code(413).send({
						error: "PayloadTooLarge",
						message: "Файл импорта превышает допустимый размер 12 МБ.",
					});
				}
				const decoded = Buffer.from(body.fileBase64, "base64");
				if (decoded.byteLength > MAX_IMPORT_FILE_BYTES) {
					return reply.code(413).send({
						error: "PayloadTooLarge",
						message: "Файл импорта превышает допустимый размер 12 МБ.",
					});
				}
				bufferOrText = decoded;
			} else if (body.rawText) {
				bufferOrText = body.rawText;
			} else {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Передайте файл (fileBase64) или текст таблицы (rawText).",
				});
			}

			if (importType === "patients") {
				const result = await importPatientsStream({
					organizationId,
					bufferOrText,
					filename,
					commit: false,
				});
				return result;
			}

			const result = await importPricelistStream({
				organizationId,
				bufferOrText,
				filename,
				commit: false,
			});
			return result;
		},
	});

	/**
	 * POST /api/onboarding/import/commit
	 * Real Execution & Database Transaction: commits parsed data into PostgreSQL!
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/onboarding/import/commit",
		permission: ONBOARDING_WRITE_PERMISSION,
		authOptions: ONBOARDING_AUTH,
		bodyLimit: 16 * 1024 * 1024,
		handler: async ({ organizationId, request, reply }) => {
			const rawIdemKey = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
			const idempotencyKey =
				typeof rawIdemKey === "string" && rawIdemKey.trim()
					? rawIdemKey.trim()
					: Array.isArray(rawIdemKey) && typeof rawIdemKey[0] === "string" && rawIdemKey[0].trim()
						? rawIdemKey[0].trim()
						: null;
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "InvalidIdempotencyKey",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				});
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			const parsed = onboardingImportBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры применения импорта.",
					issues: parsed.error.issues,
				});
			}
			const body = parsed.data;

			const importType = body.type || "patients";
			const filename = body.filename || (importType === "patients" ? "patients.csv" : "pricelist.csv");

			let bufferOrText: Buffer | string = "";
			if (body.fileBase64) {
				if (body.fileBase64.length > MAX_IMPORT_BASE64_CHARS) {
					return reply.code(413).send({
						error: "PayloadTooLarge",
						message: "Файл импорта превышает допустимый размер 12 МБ.",
					});
				}
				const decoded = Buffer.from(body.fileBase64, "base64");
				if (decoded.byteLength > MAX_IMPORT_FILE_BYTES) {
					return reply.code(413).send({
						error: "PayloadTooLarge",
						message: "Файл импорта превышает допустимый размер 12 МБ.",
					});
				}
				bufferOrText = decoded;
			} else if (body.rawText) {
				bufferOrText = body.rawText;
			} else {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Передайте файл (fileBase64) или текст таблицы (rawText).",
				});
			}

			if (importType === "patients") {
				const result = await importPatientsStream({
					organizationId,
					bufferOrText,
					filename,
					commit: true,
				});
				return result;
			}

			const result = await importPricelistStream({
				organizationId,
				bufferOrText,
				filename,
				commit: true,
			});
			return result;
		},
	});

	await registerOnboardingV2Routes(app);
}

/**
 * onboardingV2Routes.ts — Маршруты Onboarding v2:
 * - POST /api/onboarding/v2/ai-preview (READ ONLY dry-run предпросмотр)
 * - POST /api/onboarding/v2/complete (единая идемпотентная READ WRITE транзакция, только выбранные услуги в *Kopecks BIGINT)
 * - GET  /api/onboarding/v2/checklist (динамический чеклист запуска с учётом solo_doctor)
 * - POST / DELETE /api/onboarding/v2/training-sandbox (жизненный цикл песочницы)
 * - GET  / PATCH  /api/onboarding/v2/my-progress (прогресс сотрудника в user_onboarding_progress)
 */

import { randomInt, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, eq, sql } from "drizzle-orm";
import {
	onboardingV2AiPreviewBodySchema,
	onboardingV2CompleteBodySchema,
	onboardingV2MyProgressPatchSchema,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { updateClinicProfileInDb } from "../../db/settings/clinicProfileQueries.js";
import { executeIdempotentMutationTx } from "../../security/unifiedAuthPerimeter.js";
import {
	buildPlannedChairNames,
	countPlannedShiftDates,
	provisionChairs,
	provisionInitialServices,
	provisionKkm,
} from "../../ai/dentalTools/databaseModules/clinicSetupProvisioner.js";
import { STANDARD_INITIAL_SERVICES } from "../../ai/dentalTools/databaseModules/clinicSetupServices.js";
import {
	auditEvents,
	cashBoxes,
	chairs,
	clinics,
	organizations,
	patients,
	serviceCatalogItems,
	userInvitations,
	userOnboardingProgress,
	users,
} from "../../db/schema.js";
import { hashCredential } from "../../utils/cryptoHelper.js";
import { hashInviteToken } from "../auth/invitationManagementRoutes.js";
import {
	ensureTrainingSandboxInTx,
	purgeTrainingSandboxInTx,
} from "./trainingSandboxService.js";
import { z } from "zod";

const ONBOARDING_INSERT_BATCH_SIZE = 250;

const onboardingV2CompleteBodyWithOneChairSchema = onboardingV2CompleteBodySchema.extend({
	mode: z.enum(["solo_doctor", "one_chair", "small_clinic", "clinic"]).default("small_clinic"),
});

function toFlagsRecord(value: unknown): Record<string, unknown> {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		const record: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			record[k] = v;
		}
		return record;
	}
	return {};
}

/**
 * Strips one-time secrets (`pendingCredentials[].tempPin` and raw invite token URLs
 * in `pendingInvites[].inviteLink`) strictly from the idempotency cache copy stored
 * in PG18 `idempotency_keys.response_body` and RAM `BoundedTtlMap`.
 * The first HTTP response still delivers the one-time credentials directly to the caller.
 */
export function redactOnboardingV2CompleteResponse(response: unknown): unknown {
	if (typeof response !== "object" || response === null || Array.isArray(response)) {
		return null;
	}
	const out: Record<string, unknown> = { ...response };
	if (Array.isArray(out.pendingCredentials)) {
		out.pendingCredentials = out.pendingCredentials.map((entry: unknown) => {
			if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
				return { tempPin: null, redacted: true };
			}
			return {
				...entry,
				tempPin: null,
				redacted: true,
				note: "Временный PIN был показан один раз при первом ответе и не хранится в кэше повторов.",
			};
		});
	}
	if (Array.isArray(out.pendingInvites)) {
		out.pendingInvites = out.pendingInvites.map((entry: unknown) => {
			if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
				return { inviteLink: null, redacted: true };
			}
			return {
				...entry,
				inviteLink: null,
				redacted: true,
			};
		});
	}
	return out;
}

const V2_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const V2_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
} as const;

const V2_ADMIN_READ_PERMISSION = {
	anyOf: ["settings.read", "clinical.read"],
} as const;

const V2_ADMIN_WRITE_PERMISSION = "settings.write" as const;

const V2_STAFF_ANY_PERMISSION = {
	anyOf: ["patients.read", "settings.read"],
} as const;

function mergeUniqueStrings(existing: readonly string[] | null | undefined, incoming: readonly string[] | undefined): string[] {
	const result: string[] = [];
	const seen = new Set<string>();
	for (const item of existing ?? []) {
		if (!seen.has(item)) {
			seen.add(item);
			result.push(item);
		}
	}
	for (const item of incoming ?? []) {
		if (!seen.has(item)) {
			seen.add(item);
			result.push(item);
		}
	}
	return result;
}

class OnboardingV2RouteError extends Error {
	constructor(
		public readonly statusCode: 400 | 401 | 403 | 404 | 409,
		public readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "OnboardingV2RouteError";
	}
}

export async function registerOnboardingV2Routes(app: FastifyInstance): Promise<void> {
	/**
	 * POST /api/onboarding/v2/ai-preview
	 * Runs inside BEGIN READ ONLY — zero writes to PostgreSQL.
	 */
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/onboarding/v2/ai-preview",
		permission: V2_ADMIN_READ_PERMISSION,
		authOptions: V2_READ_AUTH,
		handler: async ({ organizationId, tx, request, reply }) => {
			const parsed = onboardingV2AiPreviewBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры предпросмотра настройки клиники.",
					issues: parsed.error.issues,
				});
			}
			const body = parsed.data;
			const [clinic] = await tx
				.select({ name: clinics.name, timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.limit(1);
			const [org] = await tx
				.select({
					name: organizations.name,
					clinicSchedule: organizations.clinicSchedule,
				})
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);

			const hasExplicitClinicName = body.clinicName !== undefined;
			const resolvedClinicName = hasExplicitClinicName
				? (typeof body.clinicName === "string" ? body.clinicName.trim() : "")
				: clinic?.name?.trim() || org?.name?.trim() || "";
			if (!resolvedClinicName) {
				return reply.code(409).send({
					error: "ClinicNameRequired",
					reason: "clinic_name_required",
					message: "Укажите название клиники или кабинета.",
				});
			}

			const resolvedTimezone = resolveValidIanaTimeZone(
				body.timezone?.trim() || clinic?.timezone || DEFAULT_CLINIC_TIMEZONE,
			);
			const explicitChairs = body.chairs?.map((c) => c.name) ?? [];
			const effectiveChairCount = body.chairs !== undefined ? body.chairs.length : body.chairsCount;
			const plannedChairNames = buildPlannedChairNames(effectiveChairCount, explicitChairs);
			const orgSchedule = toFlagsRecord(org?.clinicSchedule);
			const configuredWorkDays =
				Array.isArray(orgSchedule.workingDays) &&
				orgSchedule.workingDays.length > 0 &&
				orgSchedule.workingDays.every(
					(day): day is number =>
						typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 7,
				)
					? orgSchedule.workingDays
					: [1, 2, 3, 4, 5];
			const plannedShiftDates = countPlannedShiftDates({
				startHour: body.workStartHour,
				endHour: body.workEndHour,
				workDays: configuredWorkDays,
				timezone: resolvedTimezone,
			});

			const selectedSet = body.selectedServiceCodes?.length
				? new Set(body.selectedServiceCodes)
				: null;
			const previewServices = (
				selectedSet
					? STANDARD_INITIAL_SERVICES.filter((s) => selectedSet.has(s.code))
					: STANDARD_INITIAL_SERVICES
			).map((s) => ({
				code: s.code,
				title: s.title,
				category: s.category,
				specialty: s.specialty,
				basePriceKopecks: s.priceKopecks,
				durationMinutes: s.durationMinutes,
			}));

			const doctorsCount = body.doctors?.length ?? 1;
			return {
				dryRun: true,
				clinicName: resolvedClinicName,
				timezone: resolvedTimezone,
				chairsCount: plannedChairNames.length,
				chairs: plannedChairNames,
				doctorsCount,
				shifts30DaysCount: plannedShiftDates.length * doctorsCount,
				servicesCount: previewServices.length,
				services: previewServices,
			};
		},
	});

	/**
	 * POST /api/onboarding/v2/complete
	 * Uses defineStreamRoute so PIN hashing completes strictly outside PG18 TX / FOR UPDATE locks,
	 * then executes the entire onboarding write (including schedule + audit_events) inside a single
	 * atomic Idempotency-Key transaction via executeIdempotentMutationTx.
	 * Persists STRICTLY selected services in *Kopecks BIGINT.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/onboarding/v2/complete",
		permission: V2_ADMIN_WRITE_PERMISSION,
		authOptions: V2_AUTH,
		idempotencySelfManaged: true,
		handler: async ({ organizationId, principal, request, reply }) => {
			const parsed = onboardingV2CompleteBodyWithOneChairSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные данные завершения онбординга клиники.",
					issues: parsed.error.issues,
				});
			}
			const body = parsed.data;
			const now = new Date();

			// Pre-hash temporary 6-digit PINs strictly outside PostgreSQL transaction / FOR UPDATE locks
			const precomputedTempPins = body.staff.map(() => String(randomInt(100000, 1000000)));
			const precomputedPinHashes = await Promise.all(
				precomputedTempPins.map(async (tempPin) => hashCredential(tempPin)),
			);

			return executeIdempotentMutationTx({
				request,
				reply,
				organizationId,
				requireHeader: false,
				redactResponseForIdempotency: redactOnboardingV2CompleteResponse,
				execute: async (tx) => {
			const [org] = await tx
				.select()
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.orderBy(asc(organizations.id))
				.for("no key update")
				.limit(1);

			const [existingClinic] = await tx
				.select()
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.limit(1);

			const resolvedTimezone = resolveValidIanaTimeZone(
				body.profile.timezone?.trim() || existingClinic?.timezone || DEFAULT_CLINIC_TIMEZONE,
			);

			const resolvedMode =
				body.mode === "solo_doctor"
					? "solo_doctor"
					: body.mode === "one_chair"
						? "one_chair"
						: body.mode === "clinic" && body.chairs.length > 4
							? "network_clinic"
							: "small_clinic";
			const isSolo = resolvedMode === "solo_doctor";

			const existingFlags = toFlagsRecord(org?.workspaceFeatureFlags);
			const isAlreadyOnboarded = existingFlags.onboardingCompleted === true;
			const updatedFlags: Record<string, unknown> = {
				...existingFlags,
				onboardingCompleted: true,
				workspacePreset: resolvedMode,
				hasMultipleChairs:
					isAlreadyOnboarded && typeof existingFlags.hasMultipleChairs === "boolean"
						? existingFlags.hasMultipleChairs
						: body.chairs.length > 1,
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
					name: body.profile.name,
					inn: body.profile.inn ?? org?.inn ?? null,
					kpp: body.profile.kpp ?? org?.kpp ?? null,
					ogrn: body.profile.ogrn ?? org?.ogrn ?? null,
					legalAddress: body.profile.address ?? org?.legalAddress ?? null,
					clinicMode: resolvedMode,
					workspaceFeatureFlags: updatedFlags,
					updatedAt: now,
				})
				.where(eq(organizations.id, organizationId));

			if (body.schedule) {
				await updateClinicProfileInDb(
					organizationId,
					{
						scheduleDefaults: {
							workdayStart: body.schedule.workdayStart,
							workdayEnd: body.schedule.workdayEnd,
							workingDays: [...body.schedule.workingDays],
							appointmentBufferMinutes: body.schedule.appointmentBufferMinutes ?? 5,
						},
						defaultVisitMinutes: body.schedule.defaultVisitMinutes,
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
						name: body.profile.name,
						address: body.profile.address ?? existingClinic.address ?? null,
						phone: body.profile.phone ?? existingClinic.phone ?? null,
						timezone: resolvedTimezone,
						portalAccentHex: body.branding?.accentColor ?? existingClinic.portalAccentHex ?? null,
						brandLogoUrl: body.branding?.logoUrl ?? existingClinic.brandLogoUrl ?? null,
					})
					.where(eq(clinics.id, clinicId));
			} else {
				const [inserted] = await tx
					.insert(clinics)
					.values({
						organizationId,
						name: body.profile.name,
						address: body.profile.address ?? null,
						phone: body.profile.phone ?? null,
						timezone: resolvedTimezone,
						portalAccentHex: body.branding?.accentColor ?? null,
						brandLogoUrl: body.branding?.logoUrl ?? null,
					})
					.returning({ id: clinics.id });
				if (!inserted) {
					throw new Error("Не удалось создать карточку клиники");
				}
				clinicId = inserted.id;
			}

			const chairInputs = body.chairs.length > 0 ? body.chairs : [{ name: "Кабинет 1" }];
			const provisionedChairs = await provisionChairs(
				tx,
				organizationId,
				clinicId,
				chairInputs.length,
				chairInputs.map((c) => c.name),
			);

			let servicesCreatedCount = 0;
			if (body.selectedServices && body.selectedServices.length > 0) {
				const existingItems = await tx
					.select({ code: serviceCatalogItems.code })
					.from(serviceCatalogItems)
					.where(eq(serviceCatalogItems.organizationId, organizationId));
				const existingCodeSet = new Set(
					existingItems.map((row) => row.code.trim().toUpperCase()),
				);

				const isRussianClinic = (org?.countryCode ?? "RU").trim().toUpperCase() === "RU";
				const serviceRowsToInsert: Array<typeof serviceCatalogItems.$inferInsert> = [];
				for (const svc of body.selectedServices) {
					const normalizedCode = svc.code.trim().toUpperCase();
					if (existingCodeSet.has(normalizedCode)) continue;
					existingCodeSet.add(normalizedCode);
					serviceRowsToInsert.push({
						organizationId,
						code: svc.code,
						title: svc.title,
						category: svc.category,
						specialty: svc.specialty,
						basePriceKopecks: BigInt(svc.basePriceKopecks),
						priceKopecks: BigInt(svc.basePriceKopecks),
						salaryPriceKopecks:
							svc.salaryPriceKopecks !== undefined && svc.salaryPriceKopecks !== null
								? BigInt(svc.salaryPriceKopecks)
								: null,
						durationMinutes: svc.durationMinutes,
						order804nCode: isRussianClinic ? svc.code : null,
						taxDeductible: isRussianClinic,
						isActive: true,
					});
				}
				for (let i = 0; i < serviceRowsToInsert.length; i += ONBOARDING_INSERT_BATCH_SIZE) {
					const chunk = serviceRowsToInsert.slice(i, i + ONBOARDING_INSERT_BATCH_SIZE);
					await tx.insert(serviceCatalogItems).values(chunk);
				}
				servicesCreatedCount = serviceRowsToInsert.length;
			} else if (body.selectedServiceCodes && body.selectedServiceCodes.length > 0) {
				servicesCreatedCount = await provisionInitialServices(
					tx,
					organizationId,
					body.selectedServiceCodes,
				);
			}

			let staffCreatedCount = 0;
			const pendingInvites: Array<{
				email: string;
				role: string;
				inviteLink: string;
				expiresAt: string;
			}> = [];
			const pendingCredentials: Array<{
				fullName: string;
				role: string;
				tempPin: string;
				note: string;
			}> = [];
			if (body.staff.length > 0) {
				const existingStaff = await tx
					.select({ id: users.id, fullName: users.fullName, email: users.email })
					.from(users)
					.where(eq(users.organizationId, organizationId));
				const staffByName = new Set(existingStaff.map((u) => u.fullName.trim().toLowerCase()));
				const staffByEmail = new Set(
					existingStaff.map((u) => u.email?.trim().toLowerCase()).filter(Boolean),
				);
				const inviteExpiry = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
				const userRowsToInsert: Array<typeof users.$inferInsert> = [];
				const inviteRowsToInsert: Array<typeof userInvitations.$inferInsert> = [];

				for (let idx = 0; idx < body.staff.length; idx++) {
					const member = body.staff[idx];
					const tempPin = precomputedTempPins[idx];
					const pinCodeHash = precomputedPinHashes[idx];
					if (!member || !tempPin || !pinCodeHash) continue;
					const normName = member.fullName.trim().toLowerCase();
					const normEmail = member.email?.trim().toLowerCase();
					if (staffByName.has(normName) || (normEmail && staffByEmail.has(normEmail))) {
						continue;
					}
					staffByName.add(normName);
					userRowsToInsert.push({
						organizationId,
						fullName: member.fullName.trim(),
						role: member.role,
						phone: member.phone ?? null,
						email: normEmail ?? null,
						pinCodeHash,
						isActive: true,
					});
					if (normEmail) {
						staffByEmail.add(normEmail);
						const rawInviteToken = randomUUID();
						inviteRowsToInsert.push({
							organizationId,
							email: normEmail,
							role: member.role,
							inviteToken: hashInviteToken(rawInviteToken),
							expiresAt: inviteExpiry,
							status: "pending",
						});
						pendingInvites.push({
							email: normEmail,
							role: member.role,
							inviteLink: `/#/auth/accept-invite?token=${rawInviteToken}`,
							expiresAt: inviteExpiry.toISOString(),
						});
					} else {
						pendingCredentials.push({
							fullName: member.fullName.trim(),
							role: member.role,
							tempPin,
							note: "Временный PIN показывается один раз — передайте его сотруднику и попросите сменить после входа.",
						});
					}
				}

				for (let i = 0; i < userRowsToInsert.length; i += ONBOARDING_INSERT_BATCH_SIZE) {
					const chunk = userRowsToInsert.slice(i, i + ONBOARDING_INSERT_BATCH_SIZE);
					await tx.insert(users).values(chunk);
				}
				for (let i = 0; i < inviteRowsToInsert.length; i += ONBOARDING_INSERT_BATCH_SIZE) {
					const chunk = inviteRowsToInsert.slice(i, i + ONBOARDING_INSERT_BATCH_SIZE);
					await tx.insert(userInvitations).values(chunk);
				}
				staffCreatedCount = userRowsToInsert.length;
			}

			if (body.kkm) {
				await provisionKkm(
					tx,
					organizationId,
					{
						kkmActive: body.kkm.kkmActive,
						...(body.kkm.model !== undefined ? { model: body.kkm.model } : {}),
						...(body.kkm.serialNumber !== undefined ? { serialNumber: body.kkm.serialNumber } : {}),
					},
					now,
				);
			}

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
				action: "onboarding.v2.completed",
				reason: `Онбординг v2 завершён: «${body.profile.name}», кресел: ${provisionedChairs.length}, услуг: ${servicesCreatedCount}.`,
			});

			return {
				success: true,
				clinicId,
				mode: resolvedMode,
				timezone: resolvedTimezone,
				chairsCount: provisionedChairs.length,
				servicesCreatedCount,
				staffCreatedCount,
				...(pendingInvites.length > 0 ? { pendingInvites } : {}),
				...(pendingCredentials.length > 0 ? { pendingCredentials } : {}),
				onboardingCompleted: true,
			};
				},
			});
		},
	});

	/**
	 * GET /api/onboarding/v2/checklist
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/onboarding/v2/checklist",
		permission: V2_STAFF_ANY_PERMISSION,
		authOptions: V2_READ_AUTH,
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
			const [staffAgg] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(users)
				.where(and(eq(users.organizationId, organizationId), eq(users.isActive, true)));
			const [livePatientsAgg] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(patients)
				.where(and(eq(patients.organizationId, organizationId), eq(patients.isTrainingSandbox, false)));
			const [kkmRow] = await tx
				.select({ kkmActive: cashBoxes.kkmActive })
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, organizationId), eq(cashBoxes.type, "main")))
				.limit(1);

			const flags = toFlagsRecord(org?.workspaceFeatureFlags);
			const clinicMode =
				org?.clinicMode === "solo_doctor"
					? "solo_doctor"
					: org?.clinicMode === "one_chair"
						? "one_chair"
						: org?.clinicMode === "network_clinic"
							? "clinic"
							: "small_clinic";
			const isSolo = clinicMode === "solo_doctor";

			const items = [
				{
					key: "clinic_profile",
					title: "Реквизиты и часовой пояс клиники",
					completed: Boolean(clinic?.name && clinic.timezone),
					href: "/settings/clinic",
					required: true,
				},
				{
					key: "chairs_schedule",
					title: isSolo ? "График работы кабинета" : "Кабинеты, кресла и график",
					completed: Number(chairsAgg?.count ?? 0) > 0,
					href: "/settings/clinic",
					required: true,
				},
				{
					key: "pricelist",
					title: "Базовый прейскурант услуг",
					completed: Number(servicesAgg?.count ?? 0) > 0,
					href: "/settings/prices",
					required: true,
				},
				...(!isSolo
					? [
							{
								key: "team_invites",
								title: "Команда клиники и роли доступа",
								completed: Number(staffAgg?.count ?? 0) > 1,
								href: "/settings/staff",
								required: false,
							},
						]
					: []),
				{
					key: "first_patient",
					title: "Первый реальный пациент в картотеке",
					completed: Number(livePatientsAgg?.count ?? 0) > 0,
					href: "/patients",
					required: false,
				},
				{
					key: "cashbox_kkm",
					title: "Подключение кассы и приёма оплат",
					completed: Boolean(kkmRow?.kkmActive),
					href: "/settings/hardware",
					required: false,
				},
			];

			const completedCount = items.filter((item) => item.completed).length;
			const completionPercent = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

			return {
				clinicId: clinic?.id ?? null,
				onboardingCompleted: Boolean(flags.onboardingCompleted),
				clinicMode,
				completionPercent,
				items,
			};
		},
	});

	/**
	 * POST /api/onboarding/v2/training-sandbox
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/onboarding/v2/training-sandbox",
		permission: V2_ADMIN_WRITE_PERMISSION,
		authOptions: V2_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId, principal, tx }) => {
			return await ensureTrainingSandboxInTx(tx, organizationId, principal.userId ?? null);
		},
	});

	/**
	 * DELETE /api/onboarding/v2/training-sandbox
	 */
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/onboarding/v2/training-sandbox",
		permission: V2_ADMIN_WRITE_PERMISSION,
		authOptions: V2_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId, principal, tx }) => {
			return await purgeTrainingSandboxInTx(tx, organizationId, principal.userId ?? null);
		},
	});

	/**
	 * GET /api/onboarding/v2/my-progress
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/onboarding/v2/my-progress",
		permission: V2_STAFF_ANY_PERMISSION,
		authOptions: V2_READ_AUTH,
		handler: async ({ organizationId, principal, tx }) => {
			if (!principal.userId) {
				return {
					roleTrackId: null,
					status: "not_started" as const,
					completedStepsJson: [],
					checklistDismissedKeys: [],
					trainingSandboxPatientId: null,
					trainingSandboxExpiresAt: null,
					startedAt: null,
					completedAt: null,
				};
			}

			const [progress] = await tx
				.select()
				.from(userOnboardingProgress)
				.where(
					and(
						eq(userOnboardingProgress.organizationId, organizationId),
						eq(userOnboardingProgress.userId, principal.userId),
					),
				)
				.limit(1);

			if (!progress) {
				return {
					roleTrackId: principal.role ?? null,
					status: "not_started" as const,
					completedStepsJson: [],
					checklistDismissedKeys: [],
					trainingSandboxPatientId: null,
					trainingSandboxExpiresAt: null,
					startedAt: null,
					completedAt: null,
				};
			}

			return {
				roleTrackId: progress.roleTrackId,
				status: progress.status,
				completedStepsJson: progress.completedStepsJson ?? [],
				checklistDismissedKeys: progress.checklistDismissedKeys ?? [],
				trainingSandboxPatientId: progress.trainingSandboxPatientId ?? null,
				trainingSandboxExpiresAt: progress.trainingSandboxExpiresAt
					? progress.trainingSandboxExpiresAt.toISOString()
					: null,
				startedAt: progress.startedAt ? progress.startedAt.toISOString() : null,
				completedAt: progress.completedAt ? progress.completedAt.toISOString() : null,
			};
		},
	});

	/**
	 * PATCH /api/onboarding/v2/my-progress
	 */
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/onboarding/v2/my-progress",
		permission: V2_STAFF_ANY_PERMISSION,
		authOptions: V2_AUTH,
		idempotency: "optional_header",
		onHandlerError: (err, reply) => {
			if (err instanceof OnboardingV2RouteError) {
				reply.code(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		execute: async ({ organizationId, principal, tx, request, reply }) => {
			if (!principal.userId) {
				return reply.code(401).send({
					error: "StaffContextRequired",
					message: "Для сохранения личного прогресса обучения требуется сессия сотрудника.",
				});
			}

			const parsed = onboardingV2MyProgressPatchSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные данные прогресса обучения сотрудника.",
					issues: parsed.error.issues,
				});
			}
			const body = parsed.data;
			const now = new Date();

			const [existing] = await tx
				.select()
				.from(userOnboardingProgress)
				.where(
					and(
						eq(userOnboardingProgress.organizationId, organizationId),
						eq(userOnboardingProgress.userId, principal.userId),
					),
				)
				.orderBy(asc(userOnboardingProgress.id))
				.for("update")
				.limit(1);

			const nextRoleTrack = body.roleTrackId ?? existing?.roleTrackId ?? principal.role;
			if (!nextRoleTrack) {
				throw new OnboardingV2RouteError(
					400,
					"RoleTrackRequired",
					"Не удалось определить трек обучения для сотрудника. Укажите roleTrackId.",
				);
			}
			const nextStatus = body.status ?? existing?.status ?? "in_progress";
			const nextCompletedSteps = mergeUniqueStrings(
				existing?.completedStepsJson,
				body.completedStepsJson,
			);
			const nextDismissedKeys = mergeUniqueStrings(
				existing?.checklistDismissedKeys,
				body.checklistDismissedKeys,
			);
			const nextStartedAt = existing?.startedAt ?? now;
			const nextCompletedAt =
				nextStatus === "completed" ? (existing?.completedAt ?? now) : existing?.completedAt ?? null;

			const [saved] = await tx
				.insert(userOnboardingProgress)
				.values({
					organizationId,
					userId: principal.userId,
					roleTrackId: nextRoleTrack,
					status: nextStatus,
					completedStepsJson: nextCompletedSteps,
					checklistDismissedKeys: nextDismissedKeys,
					startedAt: nextStartedAt,
					completedAt: nextCompletedAt,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [userOnboardingProgress.organizationId, userOnboardingProgress.userId],
					set: {
						roleTrackId: nextRoleTrack,
						status: nextStatus,
						completedStepsJson: sql`(
							SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
							FROM jsonb_array_elements_text(
								COALESCE(${userOnboardingProgress.completedStepsJson}, '[]'::jsonb) ||
								COALESCE(EXCLUDED.completed_steps_json, '[]'::jsonb)
							) AS elem
						)`,
						checklistDismissedKeys: sql`(
							SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb)
							FROM jsonb_array_elements_text(
								COALESCE(${userOnboardingProgress.checklistDismissedKeys}, '[]'::jsonb) ||
								COALESCE(EXCLUDED.checklist_dismissed_keys, '[]'::jsonb)
							) AS elem
						)`,
						startedAt: nextStartedAt,
						completedAt: nextCompletedAt,
						updatedAt: now,
					},
				})
				.returning();

			return {
				roleTrackId: saved?.roleTrackId ?? nextRoleTrack,
				status: saved?.status ?? nextStatus,
				completedStepsJson: saved?.completedStepsJson ?? nextCompletedSteps,
				checklistDismissedKeys: saved?.checklistDismissedKeys ?? nextDismissedKeys,
				trainingSandboxPatientId: saved?.trainingSandboxPatientId ?? null,
				trainingSandboxExpiresAt: saved?.trainingSandboxExpiresAt
					? saved.trainingSandboxExpiresAt.toISOString()
					: null,
				startedAt: saved?.startedAt ? saved.startedAt.toISOString() : null,
				completedAt: saved?.completedAt ? saved.completedAt.toISOString() : null,
			};
		},
	});
}

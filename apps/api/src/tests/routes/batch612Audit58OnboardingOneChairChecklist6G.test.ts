/**
 * batch612Audit58OnboardingOneChairChecklist6G.test.ts
 *
 * Batch612 (Audit58-RO) real PG18 + Fastify integration tests:
 * 1. [F-15] POST /api/onboarding/complete preserves clinics.phone when profile.phone is omitted,
 *    and clears it only when profile.phone is explicitly "".
 * 2. [F-17] POST /api/onboarding/v2/complete returns one-time 6-digit tempPin in pendingCredentials
 *    for staff without email (verified against users.pinCodeHash, never logged in audit_events),
 *    and returns pendingInvites.inviteLink for staff with email.
 * 3. [F-23] POST /api/onboarding/v2/complete gates order804nCode/taxDeductible by organizations.countryCode;
 *    POST /api/onboarding/v2/ai-preview reads configured organizations.clinicSchedule.workingDays.
 * 4. [F-18] POST /api/workspace/preset/:name on an onboarded real non-demo clinic:
 *    - creates 0 phantom chairs (and seedDemoDataForPreset exits early without touching DB),
 *    - preserves already-enabled modules by default,
 *    - rejects hideUnlistedModules=true without confirmOverwrite=true with 409 PresetOverwriteConfirmRequired,
 *    - hides modules only when hideUnlistedModules=true && confirmOverwrite=true.
 * 5. [F-24] GET /api/onboarding/v2/checklist returns only canonical settings tab hrefs
 *    (/settings/clinic, /settings/prices, /settings/staff, /settings/hardware, /patients).
 * 6. [F-23] buildDefaultServerMarketingPromos emits relative future dates (not expired 2026 dates).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import {
	auditEvents,
	chairs,
	clinics,
	organizations,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { buildDefaultServerMarketingPromos } from "../../routes/marketingModules/promos/marketingPromoDefaults.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import {
	seedDemoDataForPreset,
	workspaceProfileRoutes,
} from "../../routes/workspaceProfileRoutes/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken, verifyCredential } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch612Audit58Onboarding6G_v2";
const ORG_RU_ID = fixtureUuid(NS, 1);
const ORG_KZ_ID = fixtureUuid(NS, 2);
const ORG_PRESET_ID = fixtureUuid(NS, 3);
const OWNER_RU_ID = fixtureUuid(NS, 11);
const OWNER_KZ_ID = fixtureUuid(NS, 12);
const OWNER_PRESET_ID = fixtureUuid(NS, 13);

const TEST_SECRET = "batch612-audit58-synthetic-secret-0123456789abcdef";

const onboardingV2CompleteRespSchema = z.object({
	success: z.boolean(),
	mode: z.string(),
	staffCreatedCount: z.number(),
	pendingInvites: z
		.array(
			z.object({
				email: z.string(),
				role: z.string(),
				inviteLink: z.string(),
				expiresAt: z.string(),
			}),
		)
		.optional(),
	pendingCredentials: z
		.array(
			z.object({
				fullName: z.string(),
				role: z.string(),
				tempPin: z.string(),
				note: z.string(),
			}),
		)
		.optional(),
});

const aiPreviewRespSchema = z.object({
	dryRun: z.boolean(),
	shifts30DaysCount: z.number(),
	chairsCount: z.number(),
});

const checklistRespSchema = z.object({
	items: z.array(
		z.object({
			key: z.string(),
			href: z.string(),
			completed: z.boolean(),
		}),
	),
});

const workspacePresetRespSchema = z.object({
	ok: z.boolean(),
	preset: z.string(),
	flags: z.object({
		workspacePreset: z.string(),
		hasDentalLab: z.boolean(),
		hasAnalyticsModule: z.boolean(),
		hasAssistants: z.boolean(),
	}),
});

const errorRespSchema = z.object({
	error: z.string(),
	reason: z.string().optional(),
});

describe("Batch612 (Audit58-RO): Onboarding phone/tempPin, Preset non-destructive, RU-gating, Checklist hrefs", () => {
	let app: FastifyInstance;
	let clinicRu = "";
	let ownerRu = "";
	let clinicKz = "";
	let ownerKz = "";
	let clinicPreset = "";
	let ownerPreset = "";

	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevDemoLogin = process.env.DENTE_ALLOW_DEMO_LOGIN;
	const prevDemoShowcase = process.env.DENTE_DEMO_SHOWCASE;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_ALLOW_DEMO_LOGIN = "1";
		process.env.DENTE_DEMO_SHOWCASE = "true";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_RU_ID, ORG_KZ_ID, ORG_PRESET_ID]);

		await withFixtureTenant(ORG_RU_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_RU_ID,
					name: "Клиника Тест РФ Б612",
					clinicMode: "small_clinic",
					countryCode: "RU",
					clinicSchedule: {
						workdayStart: "09:00",
						workdayEnd: "18:00",
						workingDays: [1, 3, 5],
						appointmentBufferMinutes: 10,
					},
					workspaceFeatureFlags: { onboardingCompleted: false },
				})
				.onConflictDoNothing();
			await tx.insert(clinics).values({
				organizationId: ORG_RU_ID,
				name: "Клиника Тест РФ Б612",
				phone: "+7 495 777-88-99",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_RU_ID,
				organizationId: ORG_RU_ID,
				fullName: "Владелец РФ Б612",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_KZ_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_KZ_ID,
				name: "Клиника Алматы Б612",
				clinicMode: "small_clinic",
				countryCode: "KZ",
				currencyCode: "KZT",
				workspaceFeatureFlags: { onboardingCompleted: false },
			});
			await tx.insert(clinics).values({
				organizationId: ORG_KZ_ID,
				name: "Клиника Алматы Б612",
				phone: "+7 727 555-11-22",
				timezone: "Asia/Almaty",
			});
			await tx.insert(users).values({
				id: OWNER_KZ_ID,
				organizationId: ORG_KZ_ID,
				fullName: "Владелец КЗ Б612",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_PRESET_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_PRESET_ID,
				name: "Рабочая Клиника Пресет Б612",
				clinicMode: "small_clinic",
				countryCode: "RU",
				workspaceFeatureFlags: {
					onboardingCompleted: true,
					workspacePreset: "family_clinic",
					hasDentalLab: true,
					hasAnalyticsModule: true,
					hasAssistants: true,
					hasMultipleChairs: true,
					hasInventoryModule: true,
				},
			});
			await tx.insert(clinics).values({
				organizationId: ORG_PRESET_ID,
				name: "Рабочая Клиника Пресет Б612",
				phone: "+7 495 100-20-30",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_PRESET_ID,
				organizationId: ORG_PRESET_ID,
				fullName: "Владелец Пресет Б612",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicRu = signToken({ organizationId: ORG_RU_ID }, secret);
		clinicKz = signToken({ organizationId: ORG_KZ_ID }, secret);
		clinicPreset = signToken({ organizationId: ORG_PRESET_ID }, secret);

		ownerRu = (
			await issueStaffSession({
				organizationId: ORG_RU_ID,
				user: {
					id: OWNER_RU_ID,
					fullName: "Владелец РФ Б612",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		ownerKz = (
			await issueStaffSession({
				organizationId: ORG_KZ_ID,
				user: {
					id: OWNER_KZ_ID,
					fullName: "Владелец КЗ Б612",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		ownerPreset = (
			await issueStaffSession({
				organizationId: ORG_PRESET_ID,
				user: {
					id: OWNER_PRESET_ID,
					fullName: "Владелец Пресет Б612",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = Fastify({ logger: false });
		await registerOnboardingRoutes(app);
		await workspaceProfileRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_RU_ID, ORG_KZ_ID, ORG_PRESET_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevDemoLogin === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
		else process.env.DENTE_ALLOW_DEMO_LOGIN = prevDemoLogin;
		if (prevDemoShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
		else process.env.DENTE_DEMO_SHOWCASE = prevDemoShowcase;
		resetAuthSecretCacheForTests();
	});

	test("1. [F-15] POST /api/onboarding/complete preserves clinics.phone when omitted and clears when explicitly empty", async () => {
		const keepRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicRu,
				[STAFF_TOKEN_HEADER]: ownerRu,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				profile: {
					clinicName: "Клиника Тест РФ Обновлённая",
					timezone: "Europe/Moscow",
				},
				preset: "small_clinic",
			},
		});
		assert.equal(keepRes.statusCode, 200, keepRes.body);

		await withFixtureTenant(ORG_RU_ID, async (tx) => {
			const [clinic] = await tx
				.select({ phone: clinics.phone, name: clinics.name })
				.from(clinics)
				.where(eq(clinics.organizationId, ORG_RU_ID));
			assert.equal(clinic?.name, "Клиника Тест РФ Обновлённая");
			assert.equal(clinic?.phone, "+7 495 777-88-99", "Omitted profile.phone must preserve existing phone");
		});

		const clearRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicRu,
				[STAFF_TOKEN_HEADER]: ownerRu,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				profile: { phone: "" },
			},
		});
		assert.equal(clearRes.statusCode, 200, clearRes.body);

		await withFixtureTenant(ORG_RU_ID, async (tx) => {
			const [clinic] = await tx
				.select({ phone: clinics.phone })
				.from(clinics)
				.where(eq(clinics.organizationId, ORG_RU_ID));
			assert.equal(clinic?.phone, null, "Explicit empty string must clear phone");
		});
	});

	test("2. [F-17 & F-23] onboarding/v2/complete issues tempPin for no-email staff, inviteLink for email staff, and gates RU tax fields", async () => {
		const ruRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicRu,
				[STAFF_TOKEN_HEADER]: ownerRu,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				profile: { name: "Клиника Тест РФ Б612", timezone: "Europe/Moscow" },
				mode: "one_chair",
				chairs: [{ name: "Кабинет 1" }],
				selectedServices: [
					{
						code: "SRV-RU-01",
						title: "Осмотр терапевта",
						category: "consultation",
						specialty: "therapist",
						basePriceKopecks: 150000,
						durationMinutes: 30,
					},
				],
				staff: [
					{
						fullName: "Соколова Елена Безпочты",
						role: "doctor",
						specialty: "therapist",
						phone: "+79001112233",
					},
					{
						fullName: "Морозов Игорь СПочтой",
						role: "administrator",
						specialty: "universal",
						email: "morozov.b612@clinic.example",
					},
				],
			},
		});
		assert.equal(ruRes.statusCode, 200, ruRes.body);
		const ruParsed = onboardingV2CompleteRespSchema.parse(ruRes.json());
		assert.equal(ruParsed.mode, "one_chair");
		assert.equal(ruParsed.staffCreatedCount, 2);
		assert.equal(ruParsed.pendingCredentials?.length, 1);
		assert.equal(ruParsed.pendingInvites?.length, 1);

		const cred = ruParsed.pendingCredentials?.[0];
		assert.ok(cred && /^\d{6}$/.test(cred.tempPin), "No-email staff must receive a 6-digit tempPin");
		assert.equal(cred.fullName, "Соколова Елена Безпочты");
		assert.match(ruParsed.pendingInvites?.[0]?.inviteLink ?? "", /^\/#\/auth\/accept-invite\?token=/);

		await withFixtureTenant(ORG_RU_ID, async (tx) => {
			const orgUsers = await tx
				.select({ fullName: users.fullName, pinCodeHash: users.pinCodeHash })
				.from(users)
				.where(eq(users.organizationId, ORG_RU_ID));
			const sokolova = orgUsers.find((u) => u.fullName === "Соколова Елена Безпочты");
			assert.ok(sokolova?.pinCodeHash);
			assert.equal(
				await verifyCredential(cred.tempPin, sokolova.pinCodeHash),
				true,
				"Returned tempPin must verify against stored PBKDF2 hash",
			);

			const events = await tx
				.select({ reason: auditEvents.reason })
				.from(auditEvents)
				.where(eq(auditEvents.organizationId, ORG_RU_ID));
			assert.equal(
				events.some((e) => (e.reason ?? "").includes(cred.tempPin)),
				false,
				"Plaintext tempPin must never be written into audit_events",
			);

			const [ruSvc] = await tx
				.select({
					order804nCode: serviceCatalogItems.order804nCode,
					taxDeductible: serviceCatalogItems.taxDeductible,
				})
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_RU_ID));
			assert.equal(ruSvc?.order804nCode, "SRV-RU-01");
			assert.equal(ruSvc?.taxDeductible, true);
		});

		const kzRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicKz,
				[STAFF_TOKEN_HEADER]: ownerKz,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				profile: { name: "Клиника Алматы Б612", timezone: "Asia/Almaty" },
				mode: "small_clinic",
				chairs: [{ name: "Кабинет 1" }],
				selectedServices: [
					{
						code: "SRV-KZ-01",
						title: "Консультация",
						category: "consultation",
						specialty: "therapist",
						basePriceKopecks: 500000,
						durationMinutes: 30,
					},
				],
				staff: [],
			},
		});
		assert.equal(kzRes.statusCode, 200, kzRes.body);

		await withFixtureTenant(ORG_KZ_ID, async (tx) => {
			const [kzSvc] = await tx
				.select({
					order804nCode: serviceCatalogItems.order804nCode,
					taxDeductible: serviceCatalogItems.taxDeductible,
				})
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_KZ_ID));
			assert.equal(kzSvc?.order804nCode, null, "Non-RU clinic must not stamp Russian order804nCode");
			assert.equal(kzSvc?.taxDeductible, false, "Non-RU clinic must not stamp RU taxDeductible=true");
		});
	});

	test("3. [F-23] onboarding/v2/ai-preview reads configured clinicSchedule.workingDays instead of hardcoded 6-day week", async () => {
		const ruPreview = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicRu,
				[STAFF_TOKEN_HEADER]: ownerRu,
			},
			payload: {
				clinicName: "Клиника Пн-Ср-Пт",
				chairsCount: 1,
				workStartHour: 9,
				workEndHour: 18,
			},
		});
		assert.equal(ruPreview.statusCode, 200, ruPreview.body);
		const ruData = aiPreviewRespSchema.parse(ruPreview.json());

		const kzPreview = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicKz,
				[STAFF_TOKEN_HEADER]: ownerKz,
			},
			payload: {
				clinicName: "Клиника Дефолт Пн-Пт",
				chairsCount: 1,
				workStartHour: 9,
				workEndHour: 18,
			},
		});
		assert.equal(kzPreview.statusCode, 200, kzPreview.body);
		const kzData = aiPreviewRespSchema.parse(kzPreview.json());

		assert.ok(
			ruData.shifts30DaysCount < kzData.shifts30DaysCount,
			`Configured 3-day schedule (${ruData.shifts30DaysCount}) must produce fewer shifts than default 5-day (${kzData.shifts30DaysCount})`,
		);
		assert.ok(
			kzData.shifts30DaysCount <= 23,
			`Default 5-day schedule over 30 days should be <=23 shifts (got ${kzData.shifts30DaysCount}, not hardcoded 6-day 25-27)`,
		);
	});

	test("4. [F-18] workspace/preset/:name preserves flags and creates 0 phantom chairs for real onboarded clinics", async () => {
		await seedDemoDataForPreset(ORG_PRESET_ID, "family_clinic", 4);
		await withFixtureTenant(ORG_PRESET_ID, async (tx) => {
			const seededChairs = await tx
				.select({ id: chairs.id })
				.from(chairs)
				.where(eq(chairs.organizationId, ORG_PRESET_ID));
			assert.equal(seededChairs.length, 0, "seedDemoDataForPreset must not insert chairs into non-demo org");
		});

		const nonDestructive = await app.inject({
			method: "POST",
			url: "/api/workspace/preset/solo_therapist",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicPreset,
				[STAFF_TOKEN_HEADER]: ownerPreset,
				"idempotency-key": generateUuidV7(),
			},
			payload: {},
		});
		assert.equal(nonDestructive.statusCode, 200, nonDestructive.body);
		const ndBody = workspacePresetRespSchema.parse(nonDestructive.json());
		assert.equal(ndBody.flags.workspacePreset, "solo_therapist");
		assert.equal(ndBody.flags.hasDentalLab, true, "Already-enabled hasDentalLab must survive preset switch");
		assert.equal(ndBody.flags.hasAnalyticsModule, true, "Already-enabled hasAnalyticsModule must survive");
		assert.equal(ndBody.flags.hasAssistants, true, "Already-enabled hasAssistants must survive");

		await withFixtureTenant(ORG_PRESET_ID, async (tx) => {
			const postChairs = await tx
				.select({ id: chairs.id })
				.from(chairs)
				.where(eq(chairs.organizationId, ORG_PRESET_ID));
			assert.equal(postChairs.length, 0, "POST /preset must not seed detached chairs into real org");
		});

		const unconfirmedHide = await app.inject({
			method: "POST",
			url: "/api/workspace/preset/solo_therapist",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicPreset,
				[STAFF_TOKEN_HEADER]: ownerPreset,
				"idempotency-key": generateUuidV7(),
			},
			payload: { hideUnlistedModules: true },
		});
		assert.equal(unconfirmedHide.statusCode, 409, unconfirmedHide.body);
		assert.equal(
			errorRespSchema.parse(unconfirmedHide.json()).error,
			"PresetOverwriteConfirmRequired",
		);

		const confirmedHide = await app.inject({
			method: "POST",
			url: "/api/workspace/preset/solo_therapist",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicPreset,
				[STAFF_TOKEN_HEADER]: ownerPreset,
				"idempotency-key": generateUuidV7(),
			},
			payload: { hideUnlistedModules: true, confirmOverwrite: true },
		});
		assert.equal(confirmedHide.statusCode, 200, confirmedHide.body);
		const chBody = workspacePresetRespSchema.parse(confirmedHide.json());
		assert.equal(chBody.flags.hasDentalLab, false);
		assert.equal(chBody.flags.hasAnalyticsModule, false);
	});

	test("5. [F-24] GET /api/onboarding/v2/checklist emits only canonical settings tab hrefs", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/onboarding/v2/checklist",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicKz,
				[STAFF_TOKEN_HEADER]: ownerKz,
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const parsed = checklistRespSchema.parse(res.json());
		const hrefByKey = new Map(parsed.items.map((i) => [i.key, i.href]));
		assert.equal(hrefByKey.get("clinic_profile"), "/settings/clinic");
		assert.equal(hrefByKey.get("chairs_schedule"), "/settings/clinic");
		assert.equal(hrefByKey.get("pricelist"), "/settings/prices");
		assert.equal(hrefByKey.get("team_invites"), "/settings/staff");
		assert.equal(hrefByKey.get("first_patient"), "/patients");
		assert.equal(hrefByKey.get("cashbox_kkm"), "/settings/hardware");
	});

	test("6. [F-23] buildDefaultServerMarketingPromos computes relative future dates instead of hardcoded expired 2026 dates", () => {
		const ref = new Date("2027-01-15T12:00:00.000Z");
		const promos = buildDefaultServerMarketingPromos(ref);
		const hygiene = promos.find((p) => p.id === "promo-hygiene-3500");
		const family = promos.find((p) => p.id === "promo-family-cert");
		assert.equal(hygiene?.validUntil, "14.02.2027");
		assert.equal(family?.validUntil, "01.03.2027");
	});
});

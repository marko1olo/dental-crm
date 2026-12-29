import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db, pool } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	clinicSettingsV2,
	clinics,
	organizations,
	patientPhotoProtocols,
	patients,
	portalBudgetTokens,
	staffSessions,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/index.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { registerSettingsRoutes } from "../../routes/settings/index.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { PortalBudgetService } from "../../services/portalBudgetService.js";
import {
	CLINIC_BRAND_PALETTES,
	getContrastRatioWithWhite,
	resolveClinicBrandingInTx,
} from "../../services/settings/clinicBrandingService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "waveF10bBrandingAndPublicBudget";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const DOCTOR_ID = fixtureUuid(NS, 4);
const PATIENT_ID = fixtureUuid(NS, 5);
const PLAN_ID = fixtureUuid(NS, 6);
const STAGE_1_ID = fixtureUuid(NS, 7);
const STAGE_2_ID = fixtureUuid(NS, 8);
const STAGE_3_ID = fixtureUuid(NS, 9);
const PROTOCOL_ID = fixtureUuid(NS, 10);
const SESSION_OWNER_ID = fixtureUuid(NS, 11);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 12);

describe("Wave F10-B: Clinic Branding Routes & Public Budget Showcase API (PG18 6G)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let ownerToken: string;
	let doctorToken: string;
	let budgetToken: string;

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = createTenantTestApp();
		await registerSettingsRoutes(app);
		await app.register(publicBudgetRoutes);
		await app.register(registerPublicBookingRoutes, { prefix: "/api/public/booking" });
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Эстетик Дент",
					legalAddress: "г. Москва, ул. Остоженка, д. 12",
					medicalLicenseNumber: "ЛО-77-01-019999",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Эстетик Дент",
					address: "г. Москва, ул. Остоженка, д. 12",
					phone: "+7 (495) 555-12-34",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Соколова Анна Игоревна",
						role: "owner",
						email: `owner_${ORG_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Волков Максим Петрович",
						role: "doctor",
						email: `doc_${ORG_ID.slice(0, 8)}@dente.test`,
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Орлова Елена Викторовна",
					phone: "+7 (999) 888-77-44",
				})
				.onConflictDoNothing();

			await tx
				.insert(treatmentPlans)
				.values({
					id: PLAN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					title: "Восстановление линии улыбки",
					name: "Восстановление линии улыбки",
					status: "Draft",
					totalPriceKopecks: 12000000n,
					alternativeTier: "optimum",
				})
				.onConflictDoNothing();

			await tx
				.insert(treatmentPlanStages)
				.values([
					{
						id: STAGE_1_ID,
						organizationId: ORG_ID,
						planId: PLAN_ID,
						stageOrder: 1,
						stageName: "Профессиональная гигиена и сканирование",
					},
					{
						id: STAGE_2_ID,
						organizationId: ORG_ID,
						planId: PLAN_ID,
						stageOrder: 2,
						stageName: "Бережное восстановление формы зубов",
					},
					{
						id: STAGE_3_ID,
						organizationId: ORG_ID,
						planId: PLAN_ID,
						stageOrder: 3,
						stageName: "Фиксация эстетических реставраций",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(treatmentPlanItemsNew)
				.values([
					{
						organizationId: ORG_ID,
						planId: PLAN_ID,
						stageId: STAGE_1_ID,
						toothNumber: 11,
						priceId: "hyg_complex",
						name: "Комплексная гигиена полости рта",
						quantity: 1,
						priceKopecks: 900000n,
						discountKopecks: 0n,
						phase: 1,
						doctorId: DOCTOR_ID,
					},
					{
						organizationId: ORG_ID,
						planId: PLAN_ID,
						stageId: STAGE_2_ID,
						toothNumber: 21,
						priceId: "mock_up_smile",
						name: "Цифровое моделирование формы улыбки",
						quantity: 1,
						priceKopecks: 1500000n,
						discountKopecks: 0n,
						phase: 2,
						doctorId: DOCTOR_ID,
					},
					{
						organizationId: ORG_ID,
						planId: PLAN_ID,
						stageId: STAGE_3_ID,
						toothNumber: 12,
						priceId: "veneer_ceramic",
						name: "Керамическая реставрация переднего зуба",
						quantity: 2,
						priceKopecks: 4800000n,
						discountKopecks: 0n,
						phase: 3,
						doctorId: DOCTOR_ID,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patientPhotoProtocols)
				.values({
					id: PROTOCOL_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					presetId: "express_6_slots",
					stage: "before",
					slots: {
						smile_before: {
							imageUrl: "https://cdn.example.test/photos/smile-before.jpg",
							stage: "before",
							label: "Улыбка до начала лечения",
							toothCode: "11,21",
							landmarks: {
								midlineTop: { x: 0.5, y: 0.2 },
								midlineBottom: { x: 0.5, y: 0.8 },
							},
						},
						smile_after: {
							imageUrl: "https://cdn.example.test/photos/smile-after.jpg",
							stage: "after",
							label: "Прогноз результата",
							toothCode: "11,12,21",
						},
						ignored_blob: {
							imageUrl: "blob:http://localhost:5173/temp-uuid",
							stage: "before",
						},
					},
				})
				.onConflictDoNothing();
		});

		clinicToken = signTokenWithKeyRing({ organizationId: ORG_ID }).token;
		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: SESSION_OWNER_ID,
				user: { id: OWNER_ID, fullName: "Соколова Анна Игоревна", role: "owner" },
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: SESSION_DOCTOR_ID,
				user: { id: DOCTOR_ID, fullName: "Волков Максим Петрович", role: "doctor" },
			})
		).staffToken;

		const issued = await PortalBudgetService.generateBudgetPortalToken({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			planId: PLAN_ID,
			clinicName: "Эстетик Дент",
			clinicPhone: "+7 (495) 555-12-34",
			clinicAddress: "г. Москва, ул. Остоженка, д. 12",
			doctorName: "Волков Максим Петрович",
			patientFirstName: "Елена",
			patientPhone: "+7 (999) 888-77-44",
			authMethod: "phone_last4",
		});
		budgetToken = issued.token;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
		await pool.end().catch(() => {});
	});

	test("1. All 5 brand palettes satisfy WCAG >= 4.5:1 contrast with white", () => {
		for (const palette of Object.values(CLINIC_BRAND_PALETTES)) {
			const ratio = getContrastRatioWithWhite(palette.primaryHex);
			assert.ok(ratio >= 4.5, `${palette.id} (${palette.primaryHex}) contrast ${ratio} < 4.5`);
		}
	});

	test("1b. Unconfigured clinic branding returns empty slogan (no boilerplate)", async () => {
		const branding = await withTenantWriteCtx(ORG_ID, (tx) =>
			resolveClinicBrandingInTx(tx, ORG_ID),
		);
		assert.equal(branding.slogan, "");
	});

	test("2. GET/PATCH /api/settings/branding enforces staff RBAC, strict Zod, and persists across org/clinic/settingsV2", async () => {
		// Unauthenticated -> 401
		const unauthRes = await app.inject({ method: "GET", url: "/api/settings/branding" });
		assert.equal(unauthRes.statusCode, 401);

		// Clinic-only token without staff token cannot mutate -> 401/403
		const clinicOnlyMut = await app.inject({
			method: "PATCH",
			url: "/api/settings/branding",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { clinicName: "Взлом" },
		});
		assert.ok(clinicOnlyMut.statusCode === 401 || clinicOnlyMut.statusCode === 403);

		// Doctor role lacks settings.write -> 403
		const doctorMut = await app.inject({
			method: "PATCH",
			url: "/api/settings/branding",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { slogan: "Незаконно" },
		});
		assert.equal(doctorMut.statusCode, 403);

		// Unknown field rejected by Zod .strict() -> 400
		const badPayloadRes = await app.inject({
			method: "PATCH",
			url: "/api/settings/branding",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { slogan: "Ок", unexpectedHackField: true },
		});
		assert.equal(badPayloadRes.statusCode, 400);

		// Valid owner PATCH persists
		const patchRes = await app.inject({
			method: "PATCH",
			url: "/api/settings/branding",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				clinicName: "Клиника Смайл Арт",
				slogan: "Эстетика улыбки без компромиссов",
				logoUrl: "https://cdn.example.test/logos/smile-art.png",
				brandAccentColor: "medical_navy",
				portalAccentHex: "#1e3a8a",
				headerStyle: "centered_crest",
				showClinicLogo: true,
			},
		});
		assert.equal(patchRes.statusCode, 200);
		const patchedBody = patchRes.json();
		assert.equal(patchedBody.branding.clinicName, "Клиника Смайл Арт");
		assert.equal(patchedBody.branding.slogan, "Эстетика улыбки без компромиссов");
		assert.equal(patchedBody.branding.brandAccentColor, "medical_navy");
		assert.equal(patchedBody.branding.palette.primaryHex, "#1e3a8a");

		// GET reads back persisted branding
		const getRes = await app.inject({
			method: "GET",
			url: "/api/settings/branding",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
			},
		});
		assert.equal(getRes.statusCode, 200);
		const got = getRes.json();
		assert.equal(got.branding.logoUrl, "https://cdn.example.test/logos/smile-art.png");
		assert.equal(got.branding.headerStyle, "centered_crest");

		// Check DB sync into clinics & clinic_settings_v2
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			const [c] = await tx.select().from(clinics).where(eq(clinics.id, CLINIC_ID)).limit(1);
			assert.equal(c?.brandLogoUrl, "https://cdn.example.test/logos/smile-art.png");
			assert.equal(c?.portalAccentHex, "#1e3a8a");

			const [s] = await tx
				.select()
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, ORG_ID),
						eq(clinicSettingsV2.settingKey, "clinic.brand.portal_accent_hex"),
					),
				)
				.limit(1);
			assert.equal(s?.valueJson, "#1e3a8a");
		});
	});

	test("3. Public budget route returns branding before verification (zero PII leak) and full photos/timeline/branding after verification", async () => {
		// Unverified GET returns branding, zero items/photos/timeline
		const unverifiedRes = await app.inject({
			method: "GET",
			url: `/api/v1/public/budgets/${budgetToken}`,
		});
		assert.equal(unverifiedRes.statusCode, 200);
		const unverifiedBody = unverifiedRes.json();
		assert.equal(unverifiedBody.isVerified, false);
		assert.equal(unverifiedBody.items, undefined);
		assert.equal(unverifiedBody.beforeAfterPhotos, undefined);
		assert.equal(unverifiedBody.timelineVisits, undefined);
		assert.equal(unverifiedBody.branding.clinicName, "Клиника Смайл Арт");
		assert.equal(unverifiedBody.branding.palette.primaryHex, "#1e3a8a");

		// Verify phone last4 -> "7744"
		const verifyRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "7744" },
		});
		assert.equal(verifyRes.statusCode, 200);
		const sessionToken = verifyRes.json().sessionToken as string;
		assert.ok(sessionToken);

		// Verified GET returns beforeAfterPhotos (blob excluded), timelineVisits, timelineSummary, guarantees, branding
		const verifiedRes = await app.inject({
			method: "GET",
			url: `/api/v1/public/budgets/${budgetToken}`,
			headers: { authorization: `Bearer ${sessionToken}` },
		});
		assert.equal(verifiedRes.statusCode, 200);
		const verified = verifiedRes.json();
		assert.equal(verified.isVerified, true);
		assert.equal(verified.branding.brandAccentColor, "medical_navy");
		assert.equal(verified.beforeAfterPhotos.length, 2, "Must exclude blob: URL and return 2 valid photos");
		assert.deepEqual(verified.beforeAfterPhotos[0]?.toothNumbers, ["11", "21"]);
		assert.equal(verified.timelineVisits.length, 3);
		assert.equal(verified.timelineSummary.totalVisits, 3);
		assert.ok(verified.timelineSummary.summaryText.includes("Всего 3 визита"));
		assert.ok(Array.isArray(verified.guarantees) && verified.guarantees.length >= 2);
	});

	test("4. GET /api/public/booking/:organizationId/clinic-info exposes public clinic branding", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_ID}/clinic-info`,
		});
		assert.equal(res.statusCode, 200);
		const body = res.json();
		assert.equal(body.branding.clinicName, "Клиника Смайл Арт");
		assert.equal(body.branding.logoUrl, "https://cdn.example.test/logos/smile-art.png");
		assert.equal(body.branding.palette.primaryHex, "#1e3a8a");
	});
});

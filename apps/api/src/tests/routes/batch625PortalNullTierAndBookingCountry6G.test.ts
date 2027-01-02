import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuthTokenSecret } from "../../accessGuard.js";
import { organizations, patients, treatmentPlans } from "../../db/schema.js";
import { portalRoutes } from "../../routes/portal/index.js";
import { evaluateSomaticHealthRisks } from "../../routes/portal/profile/portalProfileMedicalRecords.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/publicBookingHandlers.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "batch625PortalBooking";
const ORG_RU = fixtureUuid(FIXTURE, 1);
const ORG_DE = fixtureUuid(FIXTURE, 2);
const ORG_KZ = fixtureUuid(FIXTURE, 3);
const PATIENT_SINGLE = fixtureUuid(FIXTURE, 10);
const PATIENT_THREE_TIER = fixtureUuid(FIXTURE, 11);
const PLAN_SINGLE = fixtureUuid(FIXTURE, 20);
const PLAN_BASIC = fixtureUuid(FIXTURE, 21);
const PLAN_STANDARD = fixtureUuid(FIXTURE, 22);
const PLAN_PREMIUM = fixtureUuid(FIXTURE, 23);

const threeTierResponseSchema = z.object({
	plans: z.array(z.unknown()),
	threeTierModel: z
		.object({
			selectedTier: z.enum(["basic", "standard", "premium"]).nullable(),
			isCustomAlternatives: z.boolean(),
			tiers: z.array(
				z.object({
					tierId: z.enum(["basic", "standard", "premium"]),
				}),
			),
		})
		.nullable(),
});

const publicClinicInfoSchema = z.object({
	organizationId: z.string(),
	countryCode: z.string().nullable(),
});

describe("Batch625 — Portal null selectedTier, Booking countryCode, and calm 8y questionnaire", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let databaseAvailable = true;
	let singleToken = "";
	let threeTierToken = "";
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "batch625-portal-booking-secret-32-chars!";

		const secret = requireAuthTokenSecret();
		singleToken = signToken(
			{ sub: PATIENT_SINGLE, organizationId: ORG_RU, kind: "portal" },
			secret,
			3600,
		);
		threeTierToken = signToken(
			{ sub: PATIENT_THREE_TIER, organizationId: ORG_RU, kind: "portal" },
			secret,
			3600,
		);

		app = Fastify({ logger: false });
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await app.register(registerPublicBookingRoutes, { prefix: "/api/public/booking" });
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_RU, ORG_DE, ORG_KZ]);

			await withFixtureTenant(ORG_RU, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_RU,
					name: "Клиника РФ Тест",
					countryCode: "RU",
				});
				await tx.insert(patients).values([
					{
						id: PATIENT_SINGLE,
						organizationId: ORG_RU,
						fullName: "Пациент Без Выбора",
						phone: "+79990001122",
						administrativeProfile: {},
					},
					{
						id: PATIENT_THREE_TIER,
						organizationId: ORG_RU,
						fullName: "Пациент Три Тарифа",
						phone: "+79990003344",
						administrativeProfile: {},
					},
				]);
				await tx.insert(treatmentPlans).values([
					{
						id: PLAN_SINGLE,
						organizationId: ORG_RU,
						patientId: PATIENT_SINGLE,
						name: "Основной план",
						title: "План без альтернатив",
						status: "Active",
						totalPriceKopecks: 1500000n,
						totalPrice: "15000.00",
					},
					{
						id: PLAN_BASIC,
						organizationId: ORG_RU,
						patientId: PATIENT_THREE_TIER,
						name: "Эконом",
						title: "План эконом",
						status: "Active",
						isAlternative: true,
						alternativeTier: "basic",
						totalPriceKopecks: 1000000n,
						totalPrice: "10000.00",
					},
					{
						id: PLAN_STANDARD,
						organizationId: ORG_RU,
						patientId: PATIENT_THREE_TIER,
						name: "Оптимум",
						title: "План оптимум",
						status: "Active",
						isAlternative: true,
						alternativeTier: "standard",
						totalPriceKopecks: 2000000n,
						totalPrice: "20000.00",
					},
					{
						id: PLAN_PREMIUM,
						organizationId: ORG_RU,
						patientId: PATIENT_THREE_TIER,
						name: "Премиум",
						title: "План премиум",
						status: "Active",
						isAlternative: true,
						alternativeTier: "premium",
						totalPriceKopecks: 3000000n,
						totalPrice: "30000.00",
					},
				]);
			});

			await withFixtureTenant(ORG_DE, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_DE,
					name: "Zahnarztpraxis Berlin",
					countryCode: "DE",
				});
			});

			await withFixtureTenant(ORG_KZ, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_KZ,
					name: "Almaty Dental",
					countryCode: "KZ",
				});
			});
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			databaseAvailable = false;
		}
	});

	after(async () => {
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_RU, ORG_DE, ORG_KZ]);
		}
		await app?.close();
		process.env = originalEnv;
	});

	test("GET /api/portal/treatment-plans returns selectedTier: null when unselected or mismatched, and echoes chosen tier after POST", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const singleRes = await app.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${singleToken}` },
		});
		assert.equal(singleRes.statusCode, 200, singleRes.body);
		const singleBody = threeTierResponseSchema.parse(singleRes.json());
		assert.ok(singleBody.threeTierModel);
		assert.equal(singleBody.threeTierModel.tiers.length, 1);
		assert.equal(singleBody.threeTierModel.selectedTier, null);

		const threeRes = await app.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${threeTierToken}` },
		});
		assert.equal(threeRes.statusCode, 200, threeRes.body);
		const threeBody = threeTierResponseSchema.parse(threeRes.json());
		assert.ok(threeBody.threeTierModel);
		assert.equal(threeBody.threeTierModel.tiers.length, 3);
		assert.equal(threeBody.threeTierModel.selectedTier, null);

		const selectRes = await app.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_PREMIUM}/select-tier`,
			headers: { authorization: `Bearer ${threeTierToken}` },
			payload: { tierId: "premium" },
		});
		assert.equal(selectRes.statusCode, 200, selectRes.body);

		const afterSelectRes = await app.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${threeTierToken}` },
		});
		assert.equal(afterSelectRes.statusCode, 200, afterSelectRes.body);
		const afterSelectBody = threeTierResponseSchema.parse(afterSelectRes.json());
		assert.equal(afterSelectBody.threeTierModel?.selectedTier, "premium");

		await withFixtureTenant(ORG_RU, async (tx) => {
			await tx
				.update(patients)
				.set({ administrativeProfile: { selectedTreatmentTier: "premium" } })
				.where(eq(patients.id, PATIENT_SINGLE));
		});
		const mismatchedRes = await app.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${singleToken}` },
		});
		assert.equal(mismatchedRes.statusCode, 200, mismatchedRes.body);
		const mismatchedBody = threeTierResponseSchema.parse(mismatchedRes.json());
		assert.equal(mismatchedBody.threeTierModel?.selectedTier, null);
	});

	test("Public booking /default-clinic and /:orgId/clinic-info return real countryCode (DE/KZ/RU)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		for (const [orgId, expectedCountry] of [
			[ORG_DE, "DE"],
			[ORG_KZ, "KZ"],
			[ORG_RU, "RU"],
		] as const) {
			const defaultRes = await app.inject({
				method: "GET",
				url: `/api/public/booking/default-clinic?organizationId=${orgId}`,
			});
			assert.equal(defaultRes.statusCode, 200, defaultRes.body);
			const defaultBody = publicClinicInfoSchema.parse(defaultRes.json());
			assert.equal(defaultBody.organizationId, orgId);
			assert.equal(defaultBody.countryCode, expectedCountry);

			const infoRes = await app.inject({
				method: "GET",
				url: `/api/public/booking/${orgId}/clinic-info`,
			});
			assert.equal(infoRes.statusCode, 200, infoRes.body);
			const infoBody = publicClinicInfoSchema.parse(infoRes.json());
			assert.equal(infoBody.organizationId, orgId);
			assert.equal(infoBody.countryCode, expectedCountry);
		}
	});

	test("POST /treatment-plans/:planId/approve rejects invalid tier and missing tier on multi-alternative group before burning OTP", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const GROUP_ID = fixtureUuid(FIXTURE, 99);
		const GROUP_PLAN_A = fixtureUuid(FIXTURE, 100);
		const GROUP_PLAN_B = fixtureUuid(FIXTURE, 101);
		try {
			await withFixtureTenant(ORG_RU, async (tx) => {
				await tx.insert(treatmentPlans).values([
					{
						id: GROUP_PLAN_A,
						organizationId: ORG_RU,
						patientId: PATIENT_THREE_TIER,
						planGroupId: GROUP_ID,
						name: "Вариант А",
						title: "План А",
						status: "Active",
						isAlternative: true,
						alternativeTier: null,
						totalPriceKopecks: 1000000n,
						totalPrice: "10000.00",
					},
					{
						id: GROUP_PLAN_B,
						organizationId: ORG_RU,
						patientId: PATIENT_THREE_TIER,
						planGroupId: GROUP_ID,
						name: "Вариант Б",
						title: "План Б",
						status: "Active",
						isAlternative: true,
						alternativeTier: null,
						totalPriceKopecks: 2000000n,
						totalPrice: "20000.00",
					},
				]);
			});

			const badTierRes = await app.inject({
				method: "POST",
				url: `/api/portal/treatment-plans/${GROUP_PLAN_A}/approve`,
				headers: { authorization: `Bearer ${threeTierToken}` },
				payload: { pepCode: "123456", selectedTier: "enterprise" },
			});
			assert.equal(badTierRes.statusCode, 400, badTierRes.body);
			assert.equal(badTierRes.json().error, "InvalidTier");

			const missingTierRes = await app.inject({
				method: "POST",
				url: `/api/portal/treatment-plans/${GROUP_PLAN_A}/approve`,
				headers: { authorization: `Bearer ${threeTierToken}` },
				payload: { pepCode: "123456" },
			});
			assert.equal(missingTierRes.statusCode, 400, missingTierRes.body);
			assert.equal(missingTierRes.json().error, "TreatmentTierRequired");
		} finally {
			await withFixtureTenant(ORG_RU, async (tx) => {
				await tx.delete(treatmentPlans).where(eq(treatmentPlans.planGroupId, GROUP_ID));
			});
		}
	});

	test("evaluateSomaticHealthRisks records calm factual notes without epinephrine dosage math or ALL CAPS alarmism (8y)", () => {
		const res = evaluateSomaticHealthRisks({
			allergies: {
				hasAllergies: true,
				sulfiteAllergy: true,
				localAnestheticsAllergy: true,
				antibioticsAllergy: true,
				drugList: ["Амоксиклав"],
			},
			cardiovascular: { hasRisk: true, hypertension: true },
			coagulation: { hasBleedingDisorder: true, onAnticoagulants: true },
			diabetes: { hasDiabetes: true },
			pregnancy: { isPregnantOrLactating: true },
			respiratory: { bronchialAsthma: true },
		});

		assert.equal(res.riskLevel, "high");
		assert.equal(res.alerts.length, 7);
		assert.ok(res.drugListToInsert.includes("Амоксиклав"));

		const combined = res.alerts
			.map((a) => `${a.title} | ${a.message} | ${a.recommendedAction}`)
			.join("\n");
		assert.equal(/0\.04\s*мг|карпул|категорически противопоказан|обязательный гемостаз/i.test(combined), false, combined);
		assert.equal(/АЛЛЕРГОАНАМНЕЗ:|КАРДИОВАСКУЛЯРНЫЙ РИСК:|ГЕМОСТАЗ:|АКУШЕРСКИЙ СТАТУС:|ЭНДОКРИНОЛОГИЯ:/.test(combined), false, combined);
		const penicillin = res.alerts.find((a) => a.id === "alert_penicillin_allergy");
		assert.ok(penicillin);
		assert.equal(penicillin.severity, "danger");
		assert.ok(penicillin.title.includes("пенициллин"));
	});
});

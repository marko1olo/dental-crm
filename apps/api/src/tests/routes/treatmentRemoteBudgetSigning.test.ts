/**
 * DENTE CRM — Treatment Remote Budget Signing Test Suite
 *
 * Mandate 8b / 8zi Sweet-Spot Module.
 * Verifies:
 * 1. GET /api/v1/public/budgets/:token — ZERO data leaks prior to phone 4-digits verification.
 * 2. POST /api/v1/public/budgets/:token/verify — 3 attempts brute-force lockout protection.
 * 3. POST /api/v1/public/budgets/:token/sign — remote digital signature approves treatment plan with legal audit trail.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
	clinics,
	organizations,
	patients,
	portalBudgetTokens,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { PortalBudgetService } from "../../services/portalBudgetService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "remoteBudgetSigningTest";
const TEST_SECRET = "remote-budget-signing-secret----".padEnd(48, "b");
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 4);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 5);
const PATIENT_ID = fixtureUuid(NAMESPACE, 2);
const PLAN_1_ID = fixtureUuid(NAMESPACE, 3);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);
const OTHER_PATIENT_ID = fixtureUuid(NAMESPACE, 104);

describe("Treatment Remote Budget Signing & Verification Security", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let budgetToken = "";
	let bareBudgetToken = "";
	let clinicToken = "";
	let staffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";

	function orgHeaders(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
		};
	}

	function otherHeaders(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
			...(spoofOrgId
				? {
						[ORGANIZATION_HEADER]: spoofOrgId,
						organizationid: spoofOrgId,
						"x-dente-organization-id": spoofOrgId,
					}
				: {}),
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await app.register(publicBudgetRoutes);
		await app.register(treatmentPlanRoutes);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника ДЕНТЕ Тест",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал удалённого подписания",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Д-р Кузнецов",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Соколов Дмитрий Сергеевич",
					phone: "+7 (999) 456-78-90",
				})
				.onConflictDoNothing();

			await tx.delete(treatmentPlans).where(eq(treatmentPlans.id, PLAN_1_ID));
			await tx.insert(treatmentPlans).values({
				id: PLAN_1_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				name: "План терапевтического лечения",
				title: "План терапевтического лечения",
				status: "Draft",
				totalPrice: "13500.00",
				totalPriceKopecks: 1_350_000n,
				planDiscountKopecks: 150_000n,
			});
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника удалённого подписания",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал смет",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Смет",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Пациент Смет",
					phone: "+7 (999) 000-78-90",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{ organizationId: OTHER_ORG_ID, clinicId: OTHER_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Д-р Кузнецов",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Чужой Врач Смет",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		// Generate public budget token for Plan 1
		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_1_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			patientPhone: "+7 (999) 456-78-90",
			patientFirstName: "Дмитрий",
			clinicName: "Клиника ДЕНТЕ Тест",
			doctorName: "Д-р Кузнецов",
			authMethod: "phone_last4",
			items: [
				{
					title: "Лечение глубокого кариеса",
					toothNumber: 46,
					priceRub: 7500,
				},
				{
					title: "Художественная реставрация",
					toothNumber: 46,
					priceRub: 7500,
					discountRub: 1500,
				},
			],
			totalPriceRub: 15000,
			discountRub: 1500,
		});
		budgetToken = gen.token;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		} finally {
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	test("1. GET /api/v1/public/budgets/:token — ZERO data leaks prior to phone 4-digits verification", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/v1/public/budgets/${budgetToken}`,
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.payload);

		// Verified metadata must be present
		assert.equal(body.token, budgetToken);
		assert.equal(body.clinicName, "Клиника ДЕНТЕ Тест");
		assert.equal(body.requiresVerification, true);
		assert.equal(body.isVerified, false);
		assert.equal(body.maskedPhone, "+7 *** *** 78-90");

		// ZERO LEAKS: items, prices, doctor name, patient name MUST NOT be exposed!
		assert.equal(body.items, undefined, "items must not be exposed prior to verification");
		assert.equal(body.totalPriceRub, undefined, "totalPriceRub must not be exposed");
		assert.equal(body.netTotalRub, undefined, "netTotalRub must not be exposed");
		assert.equal(body.doctorName, undefined, "doctorName must not be exposed");
		assert.equal(body.patientFirstName, undefined, "patientFirstName must not be exposed");
	});

	test("2. POST /api/v1/public/budgets/:token/verify — 5 attempts brute-force lockout protection", async () => {
		// Attempt 1: wrong phone digits (401)
		const fail1 = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "0000" },
		});
		assert.equal(fail1.statusCode, 401);
		const b1 = JSON.parse(fail1.payload);
		assert.equal(b1.remainingAttempts, 4);

		// Attempt 2: wrong phone digits (401)
		const fail2 = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "1111" },
		});
		assert.equal(fail2.statusCode, 401);
		const b2 = JSON.parse(fail2.payload);
		assert.equal(b2.remainingAttempts, 3);

		// Attempt 3: wrong phone digits (401)
		const fail3 = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "2222" },
		});
		assert.equal(fail3.statusCode, 401);
		const b3 = JSON.parse(fail3.payload);
		assert.equal(b3.remainingAttempts, 2);

		// Attempt 4: wrong phone digits (401)
		const fail4 = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "3333" },
		});
		assert.equal(fail4.statusCode, 401);
		const b4 = JSON.parse(fail4.payload);
		assert.equal(b4.remainingAttempts, 1);

		// Attempt 5: wrong phone digits -> triggers 429 lockout!
		const fail5 = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "4444" },
		});
		assert.equal(fail5.statusCode, 429);
		const b5 = JSON.parse(fail5.payload);
		assert.equal(b5.isLocked, true);
		assert.equal(b5.remainingAttempts, 0);

		// Subsequent attempt while locked -> 429
		const failLocked = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "7890" },
		});
		assert.equal(failLocked.statusCode, 429);

		// Manually reset lockout in DB to simulate lockout expiry and test successful verification
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(portalBudgetTokens)
				.set({ failedAttempts: 0, isLocked: false, lockedUntil: null })
				.where(eq(portalBudgetTokens.token, budgetToken));
		});

		// Correct verification with 7890 -> 200 + sessionToken
		const success = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "7890" },
		});
		assert.equal(success.statusCode, 200);
		const bSuccess = JSON.parse(success.payload);
		assert.equal(bSuccess.success, true);
		assert.equal(bSuccess.isVerified, true);
		assert.ok(bSuccess.sessionToken);

		// Now GET with sessionToken reveals full items and pricing breakdown
		const verifiedGet = await app.inject({
			method: "GET",
			url: `/api/v1/public/budgets/${budgetToken}`,
			headers: { authorization: `Bearer ${bSuccess.sessionToken}` },
		});
		assert.equal(verifiedGet.statusCode, 200);
		const vBody = JSON.parse(verifiedGet.payload);
		assert.equal(vBody.isVerified, true);
		assert.equal(vBody.patientFirstName, "Дмитрий");
		assert.equal(vBody.totalPriceRub, 15000);
		assert.equal(vBody.discountRub, 1500);
		assert.equal(vBody.netTotalRub, 13500);
		assert.ok(Array.isArray(vBody.items));
		assert.equal(vBody.items.length, 2);
	});

	test("3. POST /api/v1/public/budgets/:token/sign — remote digital signature approves treatment plan", async () => {
		// First verify to get session
		const verifyRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phoneDigits: "7890" },
		});
		assert.equal(verifyRes.statusCode, 200, verifyRes.payload);
		const sessionToken = z
			.object({ sessionToken: z.string().min(1) })
			.parse(JSON.parse(verifyRes.payload)).sessionToken;

		const fakeSignature =
			"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

		const signRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/sign`,
			headers: {
				authorization: `Bearer ${sessionToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				signaturePng: fakeSignature,
				signerName: "Соколов Д.С.",
			},
		});

		assert.equal(signRes.statusCode, 200);
		const signBody = JSON.parse(signRes.payload);
		assert.equal(signBody.success, true);
		assert.equal(signBody.status, "accepted");
		assert.ok(signBody.signedAt);
		assert.ok(signBody.documentHash);
		assert.equal(signBody.signerName, "Соколов Д.С.");

		// Verify linked treatment_plans was updated to 'Approved'
		const [updatedPlan] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ status: treatmentPlans.status, approvedAt: treatmentPlans.approvedAt })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_1_ID)),
		);

		assert.equal(updatedPlan?.status, "Approved");
		assert.ok(updatedPlan?.approvedAt);
	});

	test("4. generateBudgetPortalToken without clinic fields writes empty/null instead of fake DENTE/Moscow/495 to PG18", async () => {
		const bare = await PortalBudgetService.generateBudgetPortalToken({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			authMethod: "phone_last4",
			patientPhone: "+7 (999) 456-78-90",
			items: [{ title: "Осмотр", priceRub: 1000 }],
			totalPriceRub: 1000,
		});
		bareBudgetToken = bare.token;
		const [row] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					clinicName: portalBudgetTokens.clinicName,
					clinicPhone: portalBudgetTokens.clinicPhone,
					clinicAddress: portalBudgetTokens.clinicAddress,
				})
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, bare.token)),
		);
		assert.ok(row);
		assert.equal(row.clinicName, "");
		assert.equal(row.clinicPhone, null);
		assert.equal(row.clinicAddress, null);
	});

	test("5. [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		assert.ok(bareBudgetToken);
		const fakeSignature =
			"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

		for (const req of [
			{ method: "GET" as const, url: "/api/treatment-plans" },
			{ method: "GET" as const, url: `/api/treatment-plans/${PLAN_1_ID}` },
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${PLAN_1_ID}/create-budget-link`,
			},
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${PLAN_1_ID}/approve`,
			},
			{
				method: "POST" as const,
				url: `/api/v1/public/budgets/${bareBudgetToken}/sign`,
				payload: { signaturePng: fakeSignature, signerName: "Подмена" },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					"x-dente-organization-id": ORG_ID,
					...(req.method === "POST" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
		}

		const ownLinkRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_1_ID}/create-budget-link`,
			headers: orgHeaders(true),
		});
		assert.equal(ownLinkRes.statusCode, 200, ownLinkRes.body);
		const ownLinkBody = z
			.object({ success: z.boolean(), token: z.string().min(1) })
			.parse(JSON.parse(ownLinkRes.body));
		assert.equal(ownLinkBody.success, true);

		const foreignList = await app.inject({
			method: "GET",
			url: "/api/treatment-plans",
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignList.statusCode, 200, foreignList.body);
		const foreignListBody = z
			.object({ success: z.boolean(), plans: z.array(z.unknown()) })
			.parse(JSON.parse(foreignList.body));
		assert.equal(foreignListBody.plans.length, 0);

		for (const req of [
			{ method: "GET" as const, url: `/api/treatment-plans/${PLAN_1_ID}` },
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${PLAN_1_ID}/create-budget-link`,
			},
			{
				method: "POST" as const,
				url: `/api/treatment-plans/${PLAN_1_ID}/approve`,
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: otherHeaders(req.method === "POST", ORG_ID),
			});
			assert.equal(res.statusCode, 404, `${req.method} ${req.url}: ${res.body}`);
		}

		const foreignPublicGet = await app.inject({
			method: "GET",
			url: `/api/v1/public/budgets/${ownLinkBody.token}`,
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignPublicGet.statusCode, 200, foreignPublicGet.body);
		const foreignPublicBody = z
			.object({
				requiresVerification: z.boolean(),
				isVerified: z.boolean(),
				items: z.unknown().optional(),
				totalPriceRub: z.unknown().optional(),
				patientFirstName: z.unknown().optional(),
			})
			.parse(JSON.parse(foreignPublicGet.payload));
		assert.equal(foreignPublicBody.requiresVerification, true);
		assert.equal(foreignPublicBody.isVerified, false);
		assert.equal(foreignPublicBody.items, undefined);
		assert.equal(foreignPublicBody.totalPriceRub, undefined);
		assert.equal(foreignPublicBody.patientFirstName, undefined);

		const foreignPublicSign = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${ownLinkBody.token}/sign`,
			headers: otherHeaders(true, ORG_ID),
			payload: { signaturePng: fakeSignature, signerName: "Чужой подписант" },
		});
		assert.equal(foreignPublicSign.statusCode, 401, foreignPublicSign.body);

		const tables = ["patients", "treatment_plans", "portal_budget_tokens"];

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ token: portalBudgetTokens.token }).from(portalBudgetTokens).where(eq(portalBudgetTokens.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID))).length, 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 1);
				assert.equal((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID))).length, 1);
				assert.ok((await tx.select({ token: portalBudgetTokens.token }).from(portalBudgetTokens).where(eq(portalBudgetTokens.organizationId, ORG_ID))).length >= 2);
			},
		);
	});
});

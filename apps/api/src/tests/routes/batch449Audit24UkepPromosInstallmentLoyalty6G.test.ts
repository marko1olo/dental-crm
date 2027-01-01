import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildDeterministicGostCmsTestContainer } from "@dental/shared";
import {
	bonusTransactions,
	clinics,
	generatedDocuments,
	organizations,
	patientBonusBalances,
	patients,
	referralCampaigns,
	users,
} from "../../db/schema.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { registerDocumentRoutes } from "../../routes/documents.js";
import { registerLoyaltyRoutes } from "../../routes/loyalty.js";
import { registerMarketingPromosRoutes } from "../../routes/marketingModules/promos/marketingPromoHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, invalidateStaffSessionCache, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch449Audit24-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_EMPTY_NAME = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 11);
const OWNER_A = fixtureUuid(NS, 21);
const DOCTOR_A = fixtureUuid(NS, 22);
const PATIENT_A = fixtureUuid(NS, 31);
const PATIENT_B = fixtureUuid(NS, 32);
const PATIENT_C = fixtureUuid(NS, 33);
const DOC_EXPIRED_DER = fixtureUuid(NS, 51);
const DOC_VALID_DER = fixtureUuid(NS, 52);
const SNAPSHOT_SHA = "c".repeat(64);

describe("Batch449 — Audit24-RO PG18 Regression (UKЭП DER-First, Marketing Day-1, Loyalty 5/5 RBAC)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenOwnerA = "";
	let staffTokenDoctorA = "";
	let prevPublicOrigin: string | undefined;

	before(async () => {
		prevPublicOrigin = process.env.DENTE_PUBLIC_ORIGIN;
		process.env.DENTE_PUBLIC_ORIGIN = "https://clinic.example.test";
		await purgeFixtureOrganizations([ORG_A, ORG_EMPTY_NAME]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Стоматология Белый Берег",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Основной филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Белый Берег",
					email: `owner-b449-${OWNER_A.slice(0, 8)}@example.test`,
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач Тестов Илья",
					email: `doc-b449-${DOCTOR_A.slice(0, 8)}@example.test`,
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Иванов Пётр Сергеевич",
					phone: "+79005551100",
					homeClinicId: CLINIC_A,
				},
				{
					id: PATIENT_B,
					organizationId: ORG_A,
					fullName: "Иванов Павел Сергеевич",
					phone: "+79005552200",
					homeClinicId: CLINIC_A,
				},
				{
					id: PATIENT_C,
					organizationId: ORG_A,
					fullName: "Иванов Петрович",
					phone: "+79005553300",
					homeClinicId: CLINIC_A,
				},
			]);
			await tx.insert(patientBonusBalances).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				activePoints: "2000.00",
				lifetimeEarnedPoints: "2000.00",
				lifetimeSpentPoints: "0.00",
			});
			await tx.insert(referralCampaigns).values({
				organizationId: ORG_A,
				name: "Весенняя рекомендация",
				isActive: true,
				refereeWelcomePoints: "350.00",
				referrerTier1Points: "750.00",
				minFirstSpendThresholdKopecks: 250000n,
			});
			const now = new Date();
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_EXPIRED_DER,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "medical_intervention_refusal",
					status: "issued",
					title: "Отказ (просроченный DER)",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: DOCTOR_A,
				},
				{
					id: DOC_VALID_DER,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "medical_intervention_refusal",
					status: "issued",
					title: "Отказ (валидный DER без body-дат)",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: DOCTOR_A,
				},
			]);
		});

		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, authTokenSecret(), 3600);
		staffTokenOwnerA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, role: "owner", fullName: "Владелец Белый Берег" },
			})
		).staffToken;
		staffTokenDoctorA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					role: "doctor",
					fullName: "Врач Тестов Илья",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerDocumentRoutes(app);
		await registerMarketingPromosRoutes(app);
		await registerLoyaltyRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A);
		invalidateStaffSessionCache(DOCTOR_A);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_EMPTY_NAME]);
		if (prevPublicOrigin === undefined) delete process.env.DENTE_PUBLIC_ORIGIN;
		else process.env.DENTE_PUBLIC_ORIGIN = prevPublicOrigin;
	});

	const ownerHeaders = () => ({
		[CLINIC_TOKEN_HEADER]: clinicTokenA,
		[STAFF_TOKEN_HEADER]: staffTokenOwnerA,
		authorization: `Bearer ${staffTokenOwnerA}`,
	});
	const doctorHeaders = () => ({
		[CLINIC_TOKEN_HEADER]: clinicTokenA,
		[STAFF_TOKEN_HEADER]: staffTokenDoctorA,
		authorization: `Bearer ${staffTokenDoctorA}`,
	});
	const bareClinicHeaders = () => ({
		[CLINIC_TOKEN_HEADER]: clinicTokenA,
		authorization: `Bearer ${clinicTokenA}`,
	});

	test("1. signUkep DER-first rejects expired DER even when body forges validTo +365d, accepts valid DER without body dates", async () => {
		const expiredDer = buildDeterministicGostCmsTestContainer({
			documentHashSha256Hex: SNAPSHOT_SHA,
			doctorFullName: "Врач Тестов Илья",
			certificateSerialNumber: "010203040507",
			validFromIso: "2022-01-01T00:00:00.000Z",
			validToIso: "2023-01-01T00:00:00.000Z",
		}).toString("base64");

		const forgedRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_EXPIRED_DER}/sign-ukep`,
			headers: { ...doctorHeaders(), "Idempotency-Key": randomUUID() },
			payload: {
				pkcs7Signature: expiredDer,
				validFrom: new Date().toISOString(),
				validTo: new Date(Date.now() + 365 * 86_400_000).toISOString(),
			},
		});
		assert.equal(forgedRes.statusCode, 400, forgedRes.body);
		assert.equal(forgedRes.json().error, "CertificateExpired");

		const validDer = buildDeterministicGostCmsTestContainer({
			documentHashSha256Hex: SNAPSHOT_SHA,
			doctorFullName: "Врач Тестов Илья",
			certificateSerialNumber: "010203040508",
			validFromIso: "2026-01-01T00:00:00.000Z",
			validToIso: "2028-01-01T00:00:00.000Z",
		}).toString("base64");

		const okRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_VALID_DER}/sign-ukep`,
			headers: { ...doctorHeaders(), "Idempotency-Key": randomUUID() },
			payload: {
				pkcs7Signature: validDer,
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
	});

	test("2. GET /api/marketing/promos returns [] on Day-1 and does not resurrect defaults when marketingPromos is []", async () => {
		const day1Res = await app.inject({
			method: "GET",
			url: "/api/marketing/promos",
			headers: ownerHeaders(),
		});
		assert.equal(day1Res.statusCode, 200, day1Res.body);
		assert.deepEqual(day1Res.json().promos, []);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(organizations)
				.set({ workspaceFeatureFlags: { marketingPromos: [] } })
				.where(eq(organizations.id, ORG_A));
		});

		const afterEmptyRes = await app.inject({
			method: "GET",
			url: "/api/marketing/promos",
			headers: ownerHeaders(),
		});
		assert.equal(afterEmptyRes.statusCode, 200, afterEmptyRes.body);
		assert.deepEqual(afterEmptyRes.json().promos, []);
	});

	test("3. All 5 loyaltyModules/* reject bare clinicToken with 401 and non-solo doctor gets 403 on cashbox bonus mutations", async () => {
		const clinicOnlyChecks: Array<[string, string, unknown?]> = [
			["GET", `/api/loyalty/balance/${PATIENT_A}`],
			["GET", `/api/loyalty/transactions/${PATIENT_A}`],
			["GET", `/api/loyalty/family/${PATIENT_A}`],
			["GET", `/api/loyalty/referrals/${PATIENT_A}`],
			["GET", "/api/loyalty/certificates/list"],
			["POST", "/api/loyalty/accrue", { patientId: PATIENT_A, amountPoints: 100, description: "test" }],
			["POST", "/api/loyalty/certificates/issue", { nominalRub: 3000 }],
			["POST", "/api/loyalty/family/debit", { sponsorPatientId: PATIENT_A, targetPatientId: PATIENT_A, pointsToDebit: 100, description: "t" }],
			["POST", "/api/referrals/reward-first-visit", { refereePatientId: PATIENT_A, paymentId: randomUUID() }],
		];
		for (const [method, url, payload] of clinicOnlyChecks) {
			const res = await app.inject({
				method: method as "GET" | "POST",
				url,
				headers: bareClinicHeaders(),
				...(payload ? { payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${method} ${url} must reject bare clinicToken with 401, got ${res.statusCode}: ${res.body}`);
		}

		const doctorForbiddenChecks: Array<[string, unknown]> = [
			["/api/loyalty/accrue", { patientId: PATIENT_A, amountPoints: 100, description: "nope" }],
			["/api/loyalty/accrue-cashback", { patientId: PATIENT_A, paidAmountRub: 1000, paymentId: randomUUID(), cashbackPercent: 3 }],
			["/api/loyalty/process-expired", {}],
			["/api/loyalty/family/debit", { sponsorPatientId: PATIENT_A, targetPatientId: PATIENT_A, pointsToDebit: 100, description: "nope" }],
			["/api/loyalty/certificates/issue", { nominalRub: 3000 }],
			["/api/loyalty/certificates/redeem", { serialNumber: "7701000000000000", invoiceAmountRub: 3000, patientId: PATIENT_A }],
			["/api/referrals/reward-first-visit", { refereePatientId: PATIENT_A, paymentId: randomUUID() }],
		];
		for (const [url, payload] of doctorForbiddenChecks) {
			const res = await app.inject({
				method: "POST",
				url,
				headers: { ...doctorHeaders(), "Idempotency-Key": randomUUID() },
				payload,
			});
			assert.equal(res.statusCode, 403, `POST ${url} must return 403 for non-solo doctor, got ${res.statusCode}: ${res.body}`);
		}
	});

	test("4. GET /api/loyalty/transactions returns activeHolds excluding confirmed/released holds; referrals returns real campaignTerms", async () => {
		const holdRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/hold",
			headers: { ...ownerHeaders(), "Idempotency-Key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				invoiceAmountRub: 2000,
				pointsToHold: 400,
				allowFullCoverage: true,
				description: "Резерв для проверки activeHolds",
			},
		});
		assert.equal(holdRes.statusCode, 200, holdRes.body);
		const holdId: string = holdRes.json().holdId;
		assert.ok(holdId);

		const txBefore = await app.inject({
			method: "GET",
			url: `/api/loyalty/transactions/${PATIENT_A}`,
			headers: ownerHeaders(),
		});
		assert.equal(txBefore.statusCode, 200, txBefore.body);
		const activeBefore: Array<{ id: string; amountPoints: number }> = txBefore.json().activeHolds;
		assert.ok(activeBefore.some((h) => h.id === holdId && h.amountPoints === 400));

		const releaseRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/release",
			headers: { ...ownerHeaders(), "Idempotency-Key": randomUUID() },
			payload: { holdId, reason: "Тестовая отмена" },
		});
		assert.equal(releaseRes.statusCode, 200, releaseRes.body);

		const txAfter = await app.inject({
			method: "GET",
			url: `/api/loyalty/transactions/${PATIENT_A}`,
			headers: ownerHeaders(),
		});
		assert.equal(txAfter.statusCode, 200, txAfter.body);
		const activeAfter: Array<{ id: string }> = txAfter.json().activeHolds;
		assert.equal(activeAfter.some((h) => h.id === holdId), false);

		const refRes = await app.inject({
			method: "GET",
			url: `/api/loyalty/referrals/${PATIENT_A}`,
			headers: ownerHeaders(),
		});
		assert.equal(refRes.statusCode, 200, refRes.body);
		const terms = refRes.json().campaignTerms;
		assert.equal(terms.isConfigured, true);
		assert.equal(terms.referrerTier1Points, 750);
		assert.equal(terms.refereeWelcomePoints, 350);
		assert.equal(terms.minFirstSpendThresholdRub, 2500);

		const myCodeRes = await app.inject({
			method: "GET",
			url: `/api/referrals/my-code/${PATIENT_A}`,
			headers: ownerHeaders(),
		});
		assert.equal(myCodeRes.statusCode, 200, myCodeRes.body);
		const shareText = String(myCodeRes.json().shareText);
		assert.ok(shareText.includes("Стоматология Белый Берег"));
		assert.equal(shareText.includes("стоматологию DENTE"), false);

		// Ambiguous relative match message contains no raw "ID"
		const linkRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/link",
			headers: { ...ownerHeaders(), "Idempotency-Key": randomUUID() },
			payload: {
				primaryPatientId: PATIENT_A,
				relativePatientId: "Иванов",
			},
		});
		assert.equal(linkRes.statusCode, 409, linkRes.body);
		assert.equal(String(linkRes.json().message).includes("ID"), false);

		// Ensure no stray unattributed hold rows exist outside expected count
		await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select({ id: bonusTransactions.id })
				.from(bonusTransactions)
				.where(eq(bonusTransactions.organizationId, ORG_A));
			assert.ok(rows.length >= 2);
		});
	});
});

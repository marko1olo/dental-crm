/**
 * batch507BlastRadiusTails6G.test.ts
 *
 * Real PostgreSQL 18 + Fastify + direct TS-source 6G regression suite for Batch507:
 *  1. Byte-identical `pg_advisory_xact_lock(hashtextextended(orgId || ':retail_placeholder_patient', 0))`
 *     across `acquireLockAndResolvePatient` and `ensureRetailPatientInDb` serializes concurrent
 *     lookup/create so exactly one `"Розничный покупатель"` patient row exists per organization.
 *  2. `POST /api/cryptopro/native/sign` uses `idempotencySelfManaged: true` (zero manual
 *     `request._idempotencyContext`): with `idempotencyPlugin` active it avoids self-409,
 *     executes `signDetached` exactly once across retries, replays cached signature, and rejects
 *     payload collision with 409.
 *  3. `handleDemoRoleSwitch`, `issueStaffSessionToken`, and `handleUniversalLogin` always emit
 *     explicit boolean `isMedicalWorker` (`true`/`false`, never `undefined`), honoring real DB
 *     values for `owner_non_medical` and `accountant`.
 *  4. `calculatePartialRefund` (+ `generateThermalRefundReceiptText`),
 *     `generateStatutoryEstimateA4Html`, and `calculateStagePaymentDistribution` format via SSOT
 *     `formatMinorMoney` and respect `KWD` (3 decimals, dot separator), `EUR` (`de-DE`), and `RUB`.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import {
	calculatePartialRefund,
	generateThermalRefundReceiptText,
	type PartialRefundCalculationInput,
} from "../../../../../packages/shared/src/finance/partialRefundEngine.js";
import {
	generateStatutoryEstimateA4Html,
	type TreatmentBudgetRecord,
} from "../../../../../packages/shared/src/finance/treatmentBudgetEngine.js";
import { calculateStagePaymentDistribution } from "../../../../../packages/shared/src/finance/treatmentPlanStages.js";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import type { CryptoProCertInfo } from "../../crypto/cryptoProCliEngine.js";
import { ensureRetailPatientInDb } from "../../db/billing/billingLookups.js";
import { endPool, transactionStorage } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	generatedDocuments,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import {
	clearInMemoryIdempotencyCache,
	idempotencyPlugin,
} from "../../plugins/idempotencyPlugin.js";
import {
	handleDemoRoleSwitch,
	issueStaffSessionToken,
	resolveIsMedicalWorkerFlag,
} from "../../routes/auth/loginModules/pin/staffPinSessionTokens.js";
import { handleUniversalLogin } from "../../routes/auth/loginModules/universalLoginHandlers.js";
import { acquireLockAndResolvePatient } from "../../routes/cashbox/paymentStages/acquireLockAndReplayStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { registerCryptoProNativeRoutes } from "../../routes/cryptoProNativeRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { verifyTokenWithKeyRing } from "../../security/keyRing.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	DEMO_ADMIN_ID,
	DEMO_DOCTOR_1_ID,
	DEMO_OWNER_ID,
	DEMO_SHOWCASE_ORG_ID,
} from "../../services/demo/deepDemoSeeder.js";
import { hashCredential, signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `b507_${randomUUID().slice(0, 8)}`;
const ORG_RETAIL = fixtureUuid(NS, 1);
const ORG_CRYPTO = fixtureUuid(NS, 2);
const ORG_AUTH = fixtureUuid(NS, 3);

const DOCTOR_CRYPTO = fixtureUuid(NS, 11);
const PATIENT_CRYPTO = fixtureUuid(NS, 21);
const DOC_CRYPTO = fixtureUuid(NS, 31);

const OWNER_NON_MED = fixtureUuid(NS, 41);
const ACCOUNTANT_USER = fixtureUuid(NS, 42);
const DOCTOR_AUTH = fixtureUuid(NS, 43);

const TEST_SECRET = "batch507-auth-secret-32chars-min!!".padEnd(48, "x");
const TEST_THUMBPRINT = "B1C2D3E4F5061728394A5B6C7D8E9F0123456789";
const DOCTOR_SNILS = "98765432101";

function makeCert(): CryptoProCertInfo {
	return {
		thumbprint: TEST_THUMBPRINT,
		serialNumber: "00998877665544332211",
		subjectName: `CN=Врач Б507, SNILS=${DOCTOR_SNILS}`,
		doctorFullName: "Врач Б507",
		doctorSnils: DOCTOR_SNILS,
		ogrn: null,
		ogrnip: null,
		inn: null,
		organizationName: null,
		issuerName: "CN=Тестовый УЦ",
		validFrom: "2024-01-01T00:00:00.000Z",
		validTo: "2030-01-01T00:00:00.000Z",
		hasPrivateKey: true,
		isValid: true,
	};
}

function makePaymentContext(orgId: string, mutationId: string): PaymentProcessingContext {
	return {
		orgId,
		body: {
			amountRub: 500,
			method: "cash",
			clientMutationId: mutationId,
		},
		effectiveMutationId: mutationId,
		isWarrantyPayment: false,
		totalKopecks: 50_000n,
		amountRubNumber: 500,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: null,
		resolvedPatientId: "",
		patientName: "",
		patientRow: null,
		lockedTopupFamilyGroup: null,
		topupPrevBalKop: 0n,
		topupNewBalKop: 0n,
		lockedFamilyGroup: null,
		advanceRows: [],
		familyBalanceKop: 0n,
		isPersonalDepositSpend: false,
		lockedBonusBalance: null,
		pointsToDeductKop: 0n,
		newActiveBonusKop: 0n,
		lockedCertificate: null,
		certAmountToDeductKop: 0n,
		newCertBalanceRub: "0.00",
		lockedDmsLetter: null,
		dmsAmountToDeductKop: 0n,
		newDmsUsedKopecks: 0n,
		newDmsUsedRub: 0,
		isDmsExhausted: false,
		isEmergencyLetterAlias: false,
		effectiveVisitId: null,
		lockedInvoice: null,
		resolvedCashKop: 50_000,
		resolvedCardKop: 0,
		resolvedSbpKop: 0,
		resolvedElecKop: 0,
		splitTenderCount: 1,
		receiptNumber: null,
		issuedAt: null,
		createdPaymentIds: [],
		enqueuedReceiptId: null,
	};
}

function decodeJwtPayload(token: string): Record<string, unknown> {
	const verified = verifyTokenWithKeyRing(token);
	assert.ok(verified, "Token must verify with KeyRing");
	return verified;
}

describe("Batch507: B497 & B500 Blast-Radius Tails (PG18 + Fastify + Shared)", { concurrency: 1 }, () => {
	const savedEnv: Record<string, string | undefined> = {};
	const envKeys = [
		"NODE_ENV",
		"AUTH_TOKEN_SECRET",
		"DENTE_ALLOW_DEMO_LOGIN",
		"DENTAL_STATE_PERSISTENCE",
		"DENTE_STATE_PERSISTENCE",
	];

	let cryptoApp: FastifyInstance;
	let authApp: FastifyInstance;
	let cryptoClinicToken = "";
	let cryptoDoctorToken = "";
	let signCallCount = 0;
	let signSawOpenTx = false;
	const testPassword = "Batch507Login!2027";
	let testPasswordHash = "";
	let ownerNonMedRow: typeof users.$inferSelect;
	let accountantRow: typeof users.$inferSelect;
	let doctorAuthRow: typeof users.$inferSelect;

	before(async () => {
		for (const k of envKeys) savedEnv[k] = process.env[k];
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_ALLOW_DEMO_LOGIN = "1";
		process.env.DENTAL_STATE_PERSISTENCE = "database";
		process.env.DENTE_STATE_PERSISTENCE = "database";
		resetAuthSecretCacheForTests();
		clearInMemoryIdempotencyCache();

		testPasswordHash = await hashCredential(testPassword);
		await purgeFixtureOrganizations([ORG_RETAIL, ORG_CRYPTO, ORG_AUTH]);

		await withFixtureTenant(ORG_RETAIL, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RETAIL,
				name: "B507 Retail Clinic",
				clinicMode: "small_clinic",
			});
		});

		await withFixtureTenant(ORG_CRYPTO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CRYPTO,
				name: "B507 CryptoPro Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: DOCTOR_CRYPTO,
				organizationId: ORG_CRYPTO,
				fullName: "Врач Б507",
				role: "doctor",
				snils: DOCTOR_SNILS,
				isActive: true,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_CRYPTO,
				organizationId: ORG_CRYPTO,
				fullName: "Пациент Крипто Б507",
				status: "active",
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_CRYPTO,
				organizationId: ORG_CRYPTO,
				patientId: PATIENT_CRYPTO,
				kind: "dental_medical_card_043u",
				title: "Медкарта Б507",
				status: "draft",
			});
		});

		await withFixtureTenant(ORG_AUTH, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_AUTH,
				name: "B507 Auth Clinic",
				clinicMode: "small_clinic",
			});
			const insertedUsers = await tx
				.insert(users)
				.values([
					{
						id: OWNER_NON_MED,
						organizationId: ORG_AUTH,
						fullName: "Владелец Инвестор Б507",
						role: "owner",
						email: `owner-inv-${NS}@test.local`,
						passwordHash: testPasswordHash,
						isActive: true,
						isMedicalWorker: false,
						canSignMedicalRecords: false,
					},
					{
						id: ACCOUNTANT_USER,
						organizationId: ORG_AUTH,
						fullName: "Бухгалтер Б507",
						role: "accountant",
						email: `acct-${NS}@test.local`,
						passwordHash: testPasswordHash,
						isActive: true,
						isMedicalWorker: false,
						canSignMedicalRecords: false,
					},
					{
						id: DOCTOR_AUTH,
						organizationId: ORG_AUTH,
						fullName: "Врач Авторизация Б507",
						role: "doctor",
						email: `doc-${NS}@test.local`,
						passwordHash: testPasswordHash,
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				])
				.returning();
			const ownerRow = insertedUsers.find((u) => u.id === OWNER_NON_MED);
			const acctRow = insertedUsers.find((u) => u.id === ACCOUNTANT_USER);
			const docRow = insertedUsers.find((u) => u.id === DOCTOR_AUTH);
			assert.ok(ownerRow && acctRow && docRow);
			ownerNonMedRow = ownerRow;
			accountantRow = acctRow;
			doctorAuthRow = docRow;
		});

		cryptoClinicToken = signToken({ organizationId: ORG_CRYPTO }, authTokenSecret(), 3600);
		cryptoDoctorToken = (
			await issueStaffSession({
				organizationId: ORG_CRYPTO,
				user: {
					id: DOCTOR_CRYPTO,
					fullName: "Врач Б507",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		cryptoApp = Fastify({ logger: false });
		await cryptoApp.register(idempotencyPlugin);
		await registerCryptoProNativeRoutes(cryptoApp, {
			isInstalled: async () => true,
			listCertificates: async () => [makeCert()],
			signDetached: async (buf) => {
				signCallCount += 1;
				if (transactionStorage.getStore() !== undefined) {
					signSawOpenTx = true;
				}
				return Buffer.from(`B507-CMS:${buf.toString("utf8")}`, "utf8");
			},
		});
		await cryptoApp.ready();

		authApp = Fastify({ logger: false });
		authApp.post("/api/auth/login", async (request, reply) => {
			await handleUniversalLogin(request, reply);
		});
		authApp.post("/api/test/issue-pin-session", async (request, reply) => {
			const rawBody = request.body;
			const userId =
				typeof rawBody === "object" &&
				rawBody !== null &&
				"userId" in rawBody &&
				typeof rawBody.userId === "string"
					? rawBody.userId
					: "";
			const target =
				userId === OWNER_NON_MED
					? ownerNonMedRow
					: userId === ACCOUNTANT_USER
						? accountantRow
						: doctorAuthRow;
			const result = await issueStaffSessionToken({
				orgId: ORG_AUTH,
				user: target,
				request,
				actionType: "unlock",
			});
			return reply.send(result);
		});
		await authApp.ready();
	});

	after(async () => {
		clearInMemoryIdempotencyCache();
		invalidateStaffSessionCache(DOCTOR_CRYPTO, ORG_CRYPTO);
		invalidateStaffSessionCache(OWNER_NON_MED, ORG_AUTH);
		invalidateStaffSessionCache(ACCOUNTANT_USER, ORG_AUTH);
		invalidateStaffSessionCache(DOCTOR_AUTH, ORG_AUTH);
		await cryptoApp?.close();
		await authApp?.close();
		await purgeFixtureOrganizations([ORG_RETAIL, ORG_CRYPTO, ORG_AUTH]);
		for (const k of envKeys) {
			const val = savedEnv[k];
			if (val === undefined) delete process.env[k];
			else process.env[k] = val;
		}
		resetAuthSecretCacheForTests();
		await endPool();
	});

	it("1. Concurrent acquireLockAndResolvePatient + ensureRetailPatientInDb share byte-identical advisory lock and create exactly one 'Розничный покупатель' row per org", async () => {
		const ctx1 = makePaymentContext(ORG_RETAIL, generateUuidV7());
		const ctx2 = makePaymentContext(ORG_RETAIL, generateUuidV7());

		// Deterministic lock-key parity proof: holding the canonical lock key from refundExecutionEngine
		// MUST block both ensureRetailPatientInDb and acquireLockAndResolvePatient with PG 55P03.
		const getPgCode = (err: unknown): string | undefined => {
			if (typeof err !== "object" || err === null) return undefined;
			if ("code" in err && typeof err.code === "string") return err.code;
			if ("cause" in err && typeof err.cause === "object" && err.cause !== null && "code" in err.cause && typeof err.cause.code === "string") {
				return err.cause.code;
			}
			return undefined;
		};
		let releaseLock: (() => void) | undefined;
		let lockHeld: (() => void) | undefined;
		const lockHeldPromise = new Promise<void>((resolve) => {
			lockHeld = resolve;
		});
		const lockReleasePromise = new Promise<void>((resolve) => {
			releaseLock = resolve;
		});
		const holder = withTenantWriteCtx(ORG_RETAIL, async (tx) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${ORG_RETAIL} || ':retail_placeholder_patient', 0))`,
			);
			lockHeld?.();
			await lockReleasePromise;
		});
		await lockHeldPromise;
		try {
			await assert.rejects(
				() =>
					withTenantWriteCtx(ORG_RETAIL, async (tx) => {
						await tx.execute(sql`SET LOCAL lock_timeout = '150ms'`);
						return ensureRetailPatientInDb(ORG_RETAIL, tx);
					}),
				(err: unknown) => getPgCode(err) === "55P03",
				"ensureRetailPatientInDb must block on byte-identical :retail_placeholder_patient lock",
			);
			await assert.rejects(
				() =>
					withTenantWriteCtx(ORG_RETAIL, async (tx) => {
						await tx.execute(sql`SET LOCAL lock_timeout = '150ms'`);
						return acquireLockAndResolvePatient(tx, makePaymentContext(ORG_RETAIL, generateUuidV7()));
					}),
				(err: unknown) => getPgCode(err) === "55P03",
				"acquireLockAndResolvePatient must block on byte-identical :retail_placeholder_patient lock",
			);
		} finally {
			releaseLock?.();
			await holder;
		}

		const [stageRes1, stageRes2, lookupRes1, lookupRes2] = await Promise.all([
			withTenantWriteCtx(ORG_RETAIL, (tx) => acquireLockAndResolvePatient(tx, ctx1)),
			withTenantWriteCtx(ORG_RETAIL, (tx) => acquireLockAndResolvePatient(tx, ctx2)),
			ensureRetailPatientInDb(ORG_RETAIL),
			ensureRetailPatientInDb(ORG_RETAIL),
		]);

		assert.equal("success" in stageRes1 && stageRes1.success, true);
		assert.equal("success" in stageRes2 && stageRes2.success, true);
		assert.ok(lookupRes1?.id);
		assert.ok(lookupRes2?.id);

		const uniqueIds = new Set([
			ctx1.resolvedPatientId,
			ctx2.resolvedPatientId,
			lookupRes1.id,
			lookupRes2.id,
		]);
		assert.equal(uniqueIds.size, 1, `Expected 1 shared retail patient id, got ${Array.from(uniqueIds).join(",")}`);

		const rows = await withTenantReadCtx(ORG_RETAIL, (tx) =>
			tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_RETAIL),
						eq(patients.fullName, "Розничный покупатель"),
					),
				),
		);
		assert.equal(rows.length, 1, `Expected exactly 1 retail placeholder row, found ${rows.length}`);
	});

	it("2. cryptoProNativeRoutes uses idempotencySelfManaged: no self-409, single signDetached execution, replay & 409 collision", async () => {
		clearInMemoryIdempotencyCache();
		signCallCount = 0;
		signSawOpenTx = false;

		const idemKey = generateUuidV7();
		const payload = {
			data: "<ClinicalDocument id='b507-crypto'/>",
			thumbprint: TEST_THUMBPRINT,
			documentId: DOC_CRYPTO,
		};
		const headers = {
			[CLINIC_TOKEN_HEADER]: cryptoClinicToken,
			[STAFF_TOKEN_HEADER]: cryptoDoctorToken,
			"idempotency-key": idemKey,
		};

		const first = await cryptoApp.inject({
			method: "POST",
			url: "/api/cryptopro/native/sign",
			headers,
			payload,
		});
		assert.equal(first.statusCode, 200, first.body);
		assert.equal(signCallCount, 1);
		assert.equal(signSawOpenTx, false, "CryptoPro signDetached must run outside PG TX");
		const firstSig = first.json<{ signatureBase64: string }>().signatureBase64;
		assert.equal(
			Buffer.from(firstSig, "base64").toString("utf8"),
			"B507-CMS:<ClinicalDocument id='b507-crypto'/>",
		);

		// Collision with different body must return 409 without re-signing
		const collision = await cryptoApp.inject({
			method: "POST",
			url: "/api/cryptopro/native/sign",
			headers,
			payload: { ...payload, data: "<ClinicalDocument id='tampered'/>" },
		});
		assert.equal(collision.statusCode, 409, collision.body);
		assert.equal(signCallCount, 1);

		// Cold-cache DB replay returns identical signature without invoking signDetached again
		clearInMemoryIdempotencyCache();
		const replay = await cryptoApp.inject({
			method: "POST",
			url: "/api/cryptopro/native/sign",
			headers,
			payload,
		});
		assert.equal(replay.statusCode, 200, replay.body);
		assert.equal(replay.headers["idempotency-replayed"], "true");
		assert.equal(signCallCount, 1);
		assert.equal(replay.json<{ signatureBase64: string }>().signatureBase64, firstSig);
	});

	it("3. Auth JWT & response users always include explicit boolean isMedicalWorker (owner_non_medical=false, accountant=false, doctor=true)", async () => {
		assert.equal(resolveIsMedicalWorkerFlag("owner", false), false);
		assert.equal(resolveIsMedicalWorkerFlag("doctor", false), false);
		assert.equal(resolveIsMedicalWorkerFlag("accountant", undefined), false);
		assert.equal(resolveIsMedicalWorkerFlag("doctor", undefined), true);

		// Demo role switch with and without DB override
		const demoDoctor = handleDemoRoleSwitch({
			orgId: DEMO_SHOWCASE_ORG_ID,
			targetRole: "doctor",
			targetUserId: DEMO_DOCTOR_1_ID,
		});
		assert.ok(demoDoctor);
		assert.equal(demoDoctor.user.isMedicalWorker, true);
		assert.equal(decodeJwtPayload(demoDoctor.staffToken).isMedicalWorker, true);

		const demoAdmin = handleDemoRoleSwitch({
			orgId: DEMO_SHOWCASE_ORG_ID,
			targetRole: "administrator",
			targetUserId: DEMO_ADMIN_ID,
		});
		assert.ok(demoAdmin);
		assert.equal(demoAdmin.user.isMedicalWorker, false);
		assert.equal(decodeJwtPayload(demoAdmin.staffToken).isMedicalWorker, false);

		const demoNonMedOwner = handleDemoRoleSwitch({
			orgId: DEMO_SHOWCASE_ORG_ID,
			targetRole: "owner",
			targetUserId: DEMO_OWNER_ID,
			dbIsMedicalWorker: false,
		});
		assert.ok(demoNonMedOwner);
		assert.equal(demoNonMedOwner.user.isMedicalWorker, false);
		assert.equal(decodeJwtPayload(demoNonMedOwner.staffToken).isMedicalWorker, false);

		// Universal login against real PG18 rows
		for (const expected of [
			{ email: `owner-inv-${NS}@test.local`, isMedicalWorker: false },
			{ email: `acct-${NS}@test.local`, isMedicalWorker: false },
			{ email: `doc-${NS}@test.local`, isMedicalWorker: true },
		]) {
			const loginRes = await authApp.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: { identifier: expected.email, password: testPassword },
			});
			assert.equal(loginRes.statusCode, 200, loginRes.body);
			const loginJson = loginRes.json<{
				staffToken: string;
				user: { isMedicalWorker: boolean };
			}>();
			assert.equal(typeof loginJson.user.isMedicalWorker, "boolean");
			assert.equal(loginJson.user.isMedicalWorker, expected.isMedicalWorker);
			assert.equal(
				decodeJwtPayload(loginJson.staffToken).isMedicalWorker,
				expected.isMedicalWorker,
			);
		}

		// issueStaffSessionToken directly via route
		const pinOwner = await authApp.inject({
			method: "POST",
			url: "/api/test/issue-pin-session",
			payload: { userId: OWNER_NON_MED },
		});
		assert.equal(pinOwner.statusCode, 200, pinOwner.body);
		assert.equal(pinOwner.json<{ user: { isMedicalWorker: boolean } }>().user.isMedicalWorker, false);
		assert.equal(decodeJwtPayload(pinOwner.json<{ staffToken: string }>().staffToken).isMedicalWorker, false);
	});

	it("4. partialRefundEngine, treatmentBudgetEngine & treatmentPlanStages honor KWD (3dp dot), EUR (de-DE), and RUB via formatMinorMoney", () => {
		const refundInputBase: PartialRefundCalculationInput = {
			invoiceId: "inv-507",
			invoiceNumber: "INV-507",
			patientId: "pat-507",
			patientName: "Тест Пациент",
			cashierFullName: "Кассир",
			paymentMethod: "card",
			reasonCategory: "patient_refusal",
			items: [
				{
					id: "it-1",
					name: "Процедура",
					unitPriceKop: 12345,
					quantity: 1,
					grossAmountKop: 12345,
					netAmountKop: 12345,
					commissionPct: 20,
				},
			],
			refundRequests: [{ itemId: "it-1", quantityToRefund: 1 }],
		};

		const kwdRefund = calculatePartialRefund({ ...refundInputBase, currencyCode: "KWD" });
		assert.equal(kwdRefund.totalRefundRubFormatted.includes("12.345"), true, kwdRefund.totalRefundRubFormatted);
		assert.equal(kwdRefund.totalRefundRubFormatted.includes(","), false, kwdRefund.totalRefundRubFormatted);
		assert.equal(kwdRefund.totalRefundRubFormatted.includes("₽"), false);
		assert.equal(kwdRefund.doctorClawbacks[0]?.clawbackRubFormatted.includes("2.469"), true);

		const eurRefund = calculatePartialRefund({
			...refundInputBase,
			currencyCode: "EUR",
			locale: "de-DE",
		});
		assert.equal(eurRefund.totalRefundRubFormatted.replace(/\u00a0/g, " "), "123,45 €");
		assert.equal(eurRefund.doctorClawbacks[0]?.clawbackRubFormatted.replace(/\u00a0/g, " "), "24,69 €");

		const rubRefund = calculatePartialRefund(refundInputBase);
		assert.equal(rubRefund.totalRefundRubFormatted.replace(/\u00a0/g, " "), "123,45 ₽");

		const receiptDe = generateThermalRefundReceiptText(eurRefund, {
			name: "DENTE",
			inn: "7701234567",
			locale: "de-DE",
		});
		assert.equal(receiptDe.includes("Дата: "), true);

		const budget: TreatmentBudgetRecord = {
			id: "b1111111-2222-3333-4444-555555555555",
			clinicId: "c1111111-2222-3333-4444-555555555555",
			patientId: "d1111111-2222-3333-4444-555555555555",
			budgetNumber: "EST-507",
			version: 1,
			parentBudgetId: null,
			title: "План Б507",
			status: "proposed",
			clinic: { name: "DENTE" },
			patient: { fullName: "Тест Пациент" },
			stages: [
				{
					id: "e1111111-2222-3333-4444-555555555555",
					stageNumber: 1,
					category: "therapeutic",
					title: "Этап 1",
					status: "proposed",
					paymentType: "stage_prepay",
					subtotalKopecks: 12345,
					discountKopecks: 0,
					totalPriceKopecks: 12345,
					items: [
						{
							id: "f1111111-2222-3333-4444-555555555555",
							name: "Услуга",
							surfaces: [],
							quantity: 1,
							unitPriceKopecks: 12345,
							discountPercent: 0,
							discountKopecks: 0,
							totalPriceKopecks: 12345,
						},
					],
				},
			],
			paymentType: "postpay",
			globalDiscountType: "none",
			globalDiscountValue: 0,
			subtotalKopecks: 12345,
			totalDiscountKopecks: 0,
			grandTotalKopecks: 12345,
			createdAt: "2026-11-25T10:00:00.000Z",
		};

		const kwdBudgetHtml = generateStatutoryEstimateA4Html(budget, { currencyCode: "KWD" });
		assert.equal(kwdBudgetHtml.includes("12.345"), true, kwdBudgetHtml);
		assert.equal(kwdBudgetHtml.includes("12,345"), false, kwdBudgetHtml);
		assert.equal(kwdBudgetHtml.includes("Сумма к оплате прописью"), false);
		assert.equal(kwdBudgetHtml.includes(" руб."), false);

		const eurBudgetHtml = generateStatutoryEstimateA4Html(budget, {
			currencyCode: "EUR",
			locale: "de-DE",
		});
		assert.equal(eurBudgetHtml.replace(/\u00a0/g, " ").includes("123,45 €"), true);
		assert.equal(eurBudgetHtml.includes("Сумма к оплате прописью"), false);

		const rubBudgetHtml = generateStatutoryEstimateA4Html(budget);
		assert.equal(rubBudgetHtml.replace(/\u00a0/g, " ").includes("123,45 ₽"), true);
		assert.equal(rubBudgetHtml.includes("Сумма к оплате прописью:"), true);

		const kwdStages = calculateStagePaymentDistribution(12345, [50, 50], ["A", "B"], {
			currencyCode: "KWD",
		});
		assert.equal(kwdStages.isPennyExact, true);
		assert.equal(kwdStages.stageAllocations[0]?.allocatedRublesFormatted.includes("6.172"), true);
		assert.equal(kwdStages.stageAllocations[1]?.allocatedRublesFormatted.includes("6.173"), true);
		assert.equal(kwdStages.stageAllocations[0]?.allocatedRublesFormatted.includes(","), false);

		const eurStages = calculateStagePaymentDistribution(10000, [1, 1, 1], ["A", "B", "C"], {
			currencyCode: "EUR",
			locale: "de-DE",
		});
		assert.equal(eurStages.stageAllocations[0]?.allocatedRublesFormatted.replace(/\u00a0/g, " "), "33,33 €");
		assert.equal(eurStages.stageAllocations[2]?.allocatedRublesFormatted.replace(/\u00a0/g, " "), "33,34 €");

		const rubStages = calculateStagePaymentDistribution(10000, [1, 1, 1]);
		assert.equal(rubStages.stageAllocations[0]?.allocatedRublesFormatted.replace(/\u00a0/g, " "), "33,33 ₽");
		assert.equal(rubStages.stageAllocations[2]?.allocatedRublesFormatted.replace(/\u00a0/g, " "), "33,34 ₽");
	});
});

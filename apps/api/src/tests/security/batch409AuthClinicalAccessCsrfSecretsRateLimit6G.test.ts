/**
 * batch409AuthClinicalAccessCsrfSecretsRateLimit6G.test.ts
 *
 * Регрессионные 6Г-тесты Batch409 (Audit02: F-01, F-03, F-06, F-09, F-10, F-11, F-13):
 * 1. `evaluateClinicalAccess`: fail-closed `isMedicalWorker === false` для admin/curator/manager/owner + allowlist `specialties`.
 * 2. `publicGapOfferRoutes`: безусловный CSRF-nonce + проверка `Origin` на `POST /api/g/:shortCode(/claim)`.
 * 3. `publicBudgetRoutes`: обезличенное имя cookie (SHA-256), `Secure` без `NODE_ENV` sniffing, `Origin` check на cookie `sign`,
 *    запрет перезаписи/повторного подписания `accepted` (кроме replay с тем же `Idempotency-Key`) и `410` на истёкшей ссылке.
 * 4. `cryptoProNativeRoutes` + `cryptoProCliEngine`: `403`/`404` строго ДО `isCryptoProInstalled()`, `isMedicalWorker`+`specialties`,
 *    реальное заполнение `allowedSnils` из `users.snils`, запрет коллизии однофамильцев по 1 букве имени, приватная `mkdtemp` директория.
 * 5. `recoveryRoutes`: при ошибке расшифровки GCM `chatTransportRef` шифротекст `v1.*` не отправляется в Telegram Bot API.
 * 6. `loginRateLimiter`: `resetAllPinRateLimitsForUser` не сбрасывает IP-блокировки других сотрудников/терминалов организации.
 * 7. `corsAndSecurity`: `x-organization-id` отсутствует в CORS `Access-Control-Allow-Headers` вне dev-режима с явным флагом.
 */

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	appointments,
	chairs,
	clinics,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	generatedDocuments,
	organizations,
	patients,
	portalBudgetTokens,
	treatmentPlans,
	users,
	waitlistSlotOfferClaims,
	waitlistSlotOffers,
} from "../../db/schema.js";
import {
	buildIsolatedTempSignPaths,
	createIsolatedTempSignDir,
	isCryptoProInstalled,
	type CryptoProCertInfo,
} from "../../crypto/cryptoProCliEngine.js";
import {
	checkStaffPinRateLimit,
	clearAllStaffPinRateLimitsForTesting,
	getStaffPinRateLimitKey,
	getStaffPinUserRateLimitKey,
	recordStaffPinFailureForUser,
	resetAllPinRateLimitsForUser,
} from "../../routes/auth/loginModules/loginRateLimiter.js";
import {
	clearRecoveryRateLimitsForTesting,
	registerRecoveryRoutes,
} from "../../routes/auth/recoveryRoutes.js";
import {
	getTenantCryptoContext,
	isCertificateAllowedForTenant,
	registerCryptoProNativeRoutes,
	type TenantCryptoContext,
} from "../../routes/cryptoProNativeRoutes.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { registerPublicGapOfferRoutes } from "../../routes/publicGapOfferRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { registerCorsAndSecurity } from "../../serverModules/corsAndSecurity.js";
import { PortalBudgetService } from "../../services/portalBudgetService.js";
import { createOrGetWaitlistOfferInTx } from "../../services/revenue/gapFiller/gapFillerWaveService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { encryptTelegramChatId } from "../../utils/telegramChatRef.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const RUN_TAG = randomUUID().slice(0, 12);
const NS = `batch409-${RUN_TAG}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CHAIR_A = fixtureUuid(NS, 4);
const OWNER_NON_MED_A = fixtureUuid(NS, 10);
const DOCTOR_A = fixtureUuid(NS, 11);
const INACTIVE_DOC_A = fixtureUuid(NS, 12);
const RECOVERY_USER_BAD_GCM = fixtureUuid(NS, 13);
const RECOVERY_USER_GOOD_GCM = fixtureUuid(NS, 14);
const DOCTOR_B = fixtureUuid(NS, 20);
const PATIENT_A = fixtureUuid(NS, 30);
const PATIENT_B = fixtureUuid(NS, 31);
const PLAN_A = fixtureUuid(NS, 40);
const DOC_CLINICAL_A = fixtureUuid(NS, 50);
const DOC_CLINICAL_B = fixtureUuid(NS, 51);
const APPT_CANCELLED_A = fixtureUuid(NS, 60);

const TEST_SECRET = "batch409-test-auth-secret-material-".padEnd(48, "s");
const TEST_TG_ENC_KEY =
	"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const TINY_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const BAD_GCM_EMAIL = `bad.gcm.${RUN_TAG}@dente-test.local`;
const GOOD_GCM_EMAIL = `good.gcm.${RUN_TAG}@dente-test.local`;

function extractCookiePair(setCookieHeader: string | string[] | undefined): {
	raw: string;
	name: string;
	value: string;
	pair: string;
} {
	const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
	assert.ok(first, "Expected Set-Cookie header");
	const pair = first.split(";")[0]?.trim() ?? "";
	const eqIdx = pair.indexOf("=");
	assert.ok(eqIdx > 0, `Invalid Set-Cookie pair: ${pair}`);
	return {
		raw: first,
		name: pair.slice(0, eqIdx),
		value: pair.slice(eqIdx + 1),
		pair,
	};
}

function makeSampleCert(overrides: Partial<CryptoProCertInfo> = {}): CryptoProCertInfo {
	return {
		thumbprint: "38F8B1029384756A1029384756A1029384756A10",
		serialNumber: "4B28DF892019A87C",
		subjectName: "CN=Иванов Алексей Петрович",
		doctorFullName: "Иванов Алексей Петрович",
		doctorSnils: null,
		ogrn: null,
		ogrnip: null,
		inn: null,
		organizationName: null,
		issuerName: "УЦ Тест",
		validFrom: "2025-01-01T00:00:00.000Z",
		validTo: "2028-01-01T00:00:00.000Z",
		hasPrivateKey: true,
		isValid: true,
		...overrides,
	};
}

describe("Batch409: Auth, ClinicalAccess, CSRF, CryptoPro, Recovery, RateLimit & CORS (PG18 6G)", () => {
	const savedEnv = { ...process.env };
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerNonMedTokenA = "";
	let doctorTokenA = "";
	let gapShortCode = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.WEB_ORIGIN = "http://127.0.0.1:5173";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY = TEST_TG_ENC_KEY;
		delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		delete process.env.TRUST_PROXY;
		delete process.env.DENTE_TRUST_PROXY;
		resetAuthSecretCacheForTests();
		clearRecoveryRateLimitsForTesting();
		clearAllStaffPinRateLimitsForTesting();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		const slotStart = new Date(Date.now() + 48 * 3_600_000);
		const slotEnd = new Date(slotStart.getTime() + 45 * 60_000);
		gapShortCode = `B409${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch409 A",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Batch409 A",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: OWNER_NON_MED_A,
					organizationId: ORG_A,
					fullName: "Владелец Инвестор 409",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Иванов Алексей Петрович",
					role: "doctor",
					snils: "123-456-789 01",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: INACTIVE_DOC_A,
					organizationId: ORG_A,
					fullName: "Уволенный Смирнов Олег",
					role: "doctor",
					snils: "999-888-777 66",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: false,
				},
				{
					id: RECOVERY_USER_BAD_GCM,
					organizationId: ORG_A,
					fullName: "Пользователь Битый GCM",
					role: "doctor",
					email: BAD_GCM_EMAIL,
					isActive: true,
				},
				{
					id: RECOVERY_USER_GOOD_GCM,
					organizationId: ORG_A,
					fullName: "Пользователь Валидный GCM",
					role: "doctor",
					email: GOOD_GCM_EMAIL,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент Batch409 A",
				phone: "+7 (999) 111-22-40",
				status: "active",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				name: "План Batch409",
				status: "Draft",
				totalPrice: "5000.00",
				totalPriceKopecks: 500_000n,
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_CLINICAL_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				kind: "dental_medical_card_043u",
				title: "Медицинская карта приёма 409",
				status: "issued",
				payloadJson: JSON.stringify({ note: "clinical" }),
			});
			await tx.insert(denteTelegramBotConfigs).values({
				organizationId: ORG_A,
				botConfigId: "b409-bot",
				mode: "clinic_owned_bot",
				tokenSecretRef: "123456:synthetic-bot-token-for-b409",
				isActive: true,
			});
			const validEncChatId = encryptTelegramChatId("777888999");
			assert.ok(validEncChatId);
			await tx.insert(denteTelegramChatLinks).values([
				{
					organizationId: ORG_A,
					subjectType: "staff",
					subjectId: RECOVERY_USER_BAD_GCM,
					chatFingerprint: `fp-bad-${RUN_TAG}`,
					chatTransportRef: "v1.AAAAAAAAAAAA.BBBBBBBBBBBBBBBB.CCCC",
					status: "active",
				},
				{
					organizationId: ORG_A,
					subjectType: "staff",
					subjectId: RECOVERY_USER_GOOD_GCM,
					chatFingerprint: `fp-good-${RUN_TAG}`,
					chatTransportRef: validEncChatId,
					status: "active",
				},
			]);
			await tx.insert(appointments).values({
				id: APPT_CANCELLED_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A,
				status: "cancelled",
				startsAt: slotStart,
				endsAt: slotEnd,
			});
			const offer = await createOrGetWaitlistOfferInTx(tx, {
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				sourceAppointmentId: APPT_CANCELLED_A,
				cancelledPatientId: PATIENT_A,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A,
				slotStartsAt: slotStart,
				slotEndsAt: slotEnd,
				sourceTrigger: "crm_mutation",
			});
			await tx
				.update(waitlistSlotOffers)
				.set({ status: "open", currentWave: 1 })
				.where(eq(waitlistSlotOffers.id, offer.id));
			await tx.insert(waitlistSlotOfferClaims).values({
				organizationId: ORG_A,
				offerId: offer.id,
				patientId: PATIENT_A,
				candidatePool: "waitlist",
				priorityScore: 100,
				waveNumber: 1,
				shortCode: gapShortCode,
				channel: "telegram",
				status: "sent",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Batch409 B",
			});
			await tx.insert(users).values({
				id: DOCTOR_B,
				organizationId: ORG_B,
				fullName: "Врач Чужой 409",
				role: "doctor",
				snils: "555-666-777 88",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Пациент Чужой 409",
				phone: "+7 (999) 000-00-40",
				status: "active",
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_CLINICAL_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				kind: "dental_medical_card_043u",
				title: "Чужая медкарта 409",
				status: "issued",
				payloadJson: JSON.stringify({ note: "foreign" }),
			});
		});

		clinicTokenA = signToken({ organizationId: ORG_A, type: "clinic" }, authTokenSecret(), 3600);
		ownerNonMedTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_NON_MED_A,
					fullName: "Владелец Инвестор 409",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;
		doctorTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Иванов Алексей Петрович",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = createTenantTestApp();
		await registerPublicGapOfferRoutes(app);
		await app.register(publicBudgetRoutes);
		await registerCryptoProNativeRoutes(app);
		registerRecoveryRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		clearRecoveryRateLimitsForTesting();
		clearAllStaffPinRateLimitsForTesting();
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		} finally {
			await app?.close();
			for (const key of Object.keys(process.env)) {
				if (!(key in savedEnv)) {
					Reflect.deleteProperty(process.env, key);
				}
			}
			Object.assign(process.env, savedEnv);
			resetAuthSecretCacheForTests();
		}
	});

	test("1. evaluateClinicalAccess blocks isMedicalWorker:false and non-clinical specialties across admin/curator/manager/owner", () => {
		for (const role of ["admin", "curator", "manager"] as const) {
			assert.equal(
				evaluateClinicalAccess(role, {
					isMedicalWorker: false,
					canSignMedicalRecords: true,
					clinicalRole: "doctor",
					specialties: ["therapist"],
				}).hasClinicalAccess,
				false,
				`${role} with isMedicalWorker:false must be denied`,
			);
			for (const badSpec of ["менеджер", "маркетинг", "universal", "admin", "owner", "   "]) {
				assert.equal(
					evaluateClinicalAccess(role, {
						specialties: [badSpec],
					}).hasClinicalAccess,
					false,
					`${role} with specialty "${badSpec}" must be denied`,
				);
			}
			assert.equal(
				evaluateClinicalAccess(role, {
					specialties: ["therapist"],
				}).hasClinicalAccess,
				true,
				`${role} with clinical specialty "therapist" should be allowed`,
			);
			assert.equal(
				evaluateClinicalAccess(role, {
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				}).hasClinicalAccess,
				true,
			);
		}

		const ownerNonMed = evaluateClinicalAccess("owner", { isMedicalWorker: false });
		assert.equal(ownerNonMed.hasClinicalAccess, false);
		assert.equal(ownerNonMed.normalizedRole, "owner_non_medical");
		assert.equal(evaluateClinicalAccess("doctor").hasClinicalAccess, true);
		assert.equal(evaluateClinicalAccess("senior_nurse").hasClinicalAccess, true);
	});

	test("2. publicGapOfferRoutes enforces CSRF nonce unconditionally and blocks cross-origin POST", async () => {
		// Missing nonce (JSON) -> 403 invalid_nonce
		const noNonceJson = await app.inject({
			method: "POST",
			url: `/api/g/${gapShortCode}/claim`,
			headers: { accept: "application/json", "content-type": "application/json" },
			payload: { action: "claim" },
		});
		assert.equal(noNonceJson.statusCode, 403, noNonceJson.body);
		assert.equal(noNonceJson.json<{ outcome: string }>().outcome, "invalid_nonce");

		// Alias POST /api/g/:shortCode without nonce -> 403
		const noNonceAlias = await app.inject({
			method: "POST",
			url: `/api/g/${gapShortCode}`,
			headers: { accept: "application/json", "content-type": "application/json" },
			payload: {},
		});
		assert.equal(noNonceAlias.statusCode, 403, noNonceAlias.body);

		// Forged nonce -> 403
		const forgedNonce = await app.inject({
			method: "POST",
			url: `/api/g/${gapShortCode}/claim`,
			headers: { accept: "application/json", "content-type": "application/json" },
			payload: { action: "claim", nonce: "9999999999999.forgedsignature" },
		});
		assert.equal(forgedNonce.statusCode, 403, forgedNonce.body);

		// Offer must still be open after rejected attempts
		const [offerBefore] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ status: waitlistSlotOffers.status })
				.from(waitlistSlotOffers)
				.where(eq(waitlistSlotOffers.sourceAppointmentId, APPT_CANCELLED_A))
				.limit(1),
		);
		assert.equal(offerBefore?.status, "open");

		// Fetch genuine nonce from GET preview
		const previewRes = await app.inject({
			method: "GET",
			url: `/api/g/${gapShortCode}`,
		});
		assert.equal(previewRes.statusCode, 200);
		const nonceMatch = previewRes.body.match(/name="nonce"\s+value="([^"]+)"/);
		assert.ok(nonceMatch?.[1], "Expected CSRF nonce in HTML form");
		const realNonce = nonceMatch[1];

		// Cross-site Origin rejected even with real nonce
		for (const badOrigin of ["https://evil.example", "null"]) {
			const badOriginRes = await app.inject({
				method: "POST",
				url: `/api/g/${gapShortCode}/claim`,
				headers: {
					accept: "application/json",
					"content-type": "application/json",
					origin: badOrigin,
					host: "clinic.example",
				},
				payload: { action: "claim", nonce: realNonce },
			});
			assert.equal(badOriginRes.statusCode, 403, `Origin ${badOrigin} must be rejected`);
			assert.equal(badOriginRes.json<{ error: string }>().error, "OriginForbidden");
		}

		// Valid nonce + matching same-origin succeeds
		const okRes = await app.inject({
			method: "POST",
			url: `/api/g/${gapShortCode}/claim`,
			headers: {
				accept: "application/json",
				"content-type": "application/json",
				origin: "http://clinic.example",
				host: "clinic.example",
			},
			payload: { action: "claim", nonce: realNonce },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(okRes.json<{ outcome: string }>().outcome, "won");
	});

	test("3. publicBudgetRoutes anonymizes cookie name, respects trustProxy/namedDevelopmentModeActive for Secure, checks Origin on cookie sign, and enforces accepted/expired guards", async () => {
		const issued = await PortalBudgetService.generateBudgetPortalToken({
			organizationId: ORG_A,
			patientId: PATIENT_A,
			planId: PLAN_A,
			patientPhone: "+7 (999) 111-22-40",
			patientFirstName: "Алексей",
			clinicName: "Клиника Batch409 A",
			doctorName: "Иванов Алексей Петрович",
			authMethod: "phone_last4",
			items: [{ title: "Осмотр", priceRub: 1000 }],
			totalPriceRub: 1000,
		});
		const expectedDigest = createHash("sha256")
			.update(issued.token)
			.digest("hex")
			.slice(0, 16);

		// 3a. Untrusted x-forwarded-proto in test mode does NOT set Secure
		process.env.NODE_ENV = "test";
		delete process.env.TRUST_PROXY;
		const untrustedRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${issued.token}/verify`,
			headers: { "x-forwarded-proto": "https" },
			payload: { phoneDigits: "2240" },
		});
		assert.equal(untrustedRes.statusCode, 200, untrustedRes.body);
		const untrustedCookie = extractCookiePair(untrustedRes.headers["set-cookie"]);
		assert.equal(untrustedCookie.name, `pub_bdg_session_${expectedDigest}`);
		assert.equal(untrustedCookie.raw.includes(issued.token), false, "Raw secret token must NOT appear in cookie name");
		assert.equal(/;\s*Secure\b/i.test(untrustedCookie.raw), false);

		// 3b. Trusted proxy x-forwarded-proto: https sets Secure
		process.env.TRUST_PROXY = "1";
		const trustedRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${issued.token}/verify`,
			headers: { "x-forwarded-proto": "https" },
			payload: { phoneDigits: "2240" },
		});
		assert.equal(trustedRes.statusCode, 200, trustedRes.body);
		assert.equal(/;\s*Secure\b/i.test(extractCookiePair(trustedRes.headers["set-cookie"]).raw), true);

		// 3c. Empty NODE_ENV (not named dev/test) sets Secure even over http without proxy header
		delete process.env.TRUST_PROXY;
		process.env.NODE_ENV = "";
		const emptyEnvRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${issued.token}/verify`,
			payload: { phoneDigits: "2240" },
		});
		assert.equal(emptyEnvRes.statusCode, 200, emptyEnvRes.body);
		const cookie = extractCookiePair(emptyEnvRes.headers["set-cookie"]);
		assert.equal(/;\s*Secure\b/i.test(cookie.raw), true);
		assert.equal(/HttpOnly/i.test(cookie.raw), true);
		assert.equal(/SameSite=Strict/i.test(cookie.raw), true);
		process.env.NODE_ENV = "test";

		// 3d. GET accepts anonymized cookie
		const getAuthed = await app.inject({
			method: "GET",
			url: `/api/v1/public/budgets/${issued.token}`,
			headers: { cookie: cookie.pair },
		});
		assert.equal(getAuthed.statusCode, 200);
		assert.equal(getAuthed.json<{ isVerified: boolean }>().isVerified, true);

		// 3e. Cookie-authenticated POST /sign rejects missing, null, or foreign Origin
		for (const headers of [
			{ cookie: cookie.pair },
			{ cookie: cookie.pair, origin: "https://evil.example", host: "clinic.example" },
			{ cookie: cookie.pair, origin: "null", host: "clinic.example" },
		]) {
			const blockedSign = await app.inject({
				method: "POST",
				url: `/api/v1/public/budgets/${issued.token}/sign`,
				headers,
				payload: { signaturePng: TINY_PNG, signerName: "Алексей" },
			});
			assert.equal(blockedSign.statusCode, 403, `Expected 403 for ${JSON.stringify(headers)}`);
			assert.equal(blockedSign.json<{ error: string }>().error, "OriginForbidden");
		}

		// 3f. Same-origin cookie POST /sign succeeds
		const idemKey = randomUUID();
		const signedOk = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${issued.token}/sign`,
			headers: {
				cookie: cookie.pair,
				origin: "http://clinic.example",
				host: "clinic.example",
				"idempotency-key": idemKey,
			},
			payload: { signaturePng: TINY_PNG, signerName: "Алексей" },
		});
		assert.equal(signedOk.statusCode, 200, signedOk.body);

		// 3g. POST /view on accepted budget -> 409 AlreadyAccepted
		const viewAccepted = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${issued.token}/view`,
		});
		assert.equal(viewAccepted.statusCode, 409, viewAccepted.body);
		assert.equal(viewAccepted.json<{ error: string }>().error, "AlreadyAccepted");

		// 3h. POST /sign on accepted budget with different Idempotency-Key -> 409; same key -> 200 replay
		const signAgainDiffKey = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${issued.token}/sign`,
			headers: {
				cookie: cookie.pair,
				origin: "http://clinic.example",
				host: "clinic.example",
				"idempotency-key": randomUUID(),
			},
			payload: { signaturePng: TINY_PNG, signerName: "Другой" },
		});
		assert.equal(signAgainDiffKey.statusCode, 409, signAgainDiffKey.body);

		const signReplay = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${issued.token}/sign`,
			headers: {
				cookie: cookie.pair,
				origin: "http://clinic.example",
				host: "clinic.example",
				"idempotency-key": idemKey,
			},
			payload: { signaturePng: TINY_PNG, signerName: "Алексей" },
		});
		assert.equal(signReplay.statusCode, 200, signReplay.body);
		assert.equal(signReplay.headers["idempotency-replayed"], "true");

		// 3i. POST /view on expired budget -> 410 BudgetLinkExpired
		const expired = await PortalBudgetService.generateBudgetPortalToken({
			organizationId: ORG_A,
			patientId: PATIENT_A,
			patientPhone: "+7 (999) 111-22-40",
			authMethod: "none",
			validUntil: new Date(Date.now() - 5_000).toISOString(),
			items: [{ title: "Осмотр", priceRub: 1000 }],
			totalPriceRub: 1000,
		});
		const expiredView = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${expired.token}/view`,
		});
		assert.equal(expiredView.statusCode, 410, expiredView.body);
		assert.equal(expiredView.json<{ error: string }>().error, "BudgetLinkExpired");
	});

	test("4. cryptoProNativeRoutes checks RBAC/ownership BEFORE isCryptoProInstalled, populates allowedSnils, rejects 1-letter homonyms, and isolates temp dirs", async () => {
		const validThumbprint = "38F8B1029384756A1029384756A1029384756A10";

		// Non-medical owner attempting to sign clinical doc -> 403 PermissionDenied BEFORE 503 CSP_NOT_INSTALLED
		const ownerNonMedSign = await app.inject({
			method: "POST",
			url: "/api/cryptopro/native/sign",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerNonMedTokenA,
			},
			payload: {
				data: "<ClinicalDocument/>",
				thumbprint: validThumbprint,
				documentId: DOC_CLINICAL_A,
			},
		});
		assert.equal(ownerNonMedSign.statusCode, 403, ownerNonMedSign.body);
		assert.equal(ownerNonMedSign.json<{ code: string }>().code, "PermissionDenied");

		// Non-medical owner passing clinical documentKind without documentId -> 403 BEFORE 503
		const ownerNonMedKind = await app.inject({
			method: "POST",
			url: "/api/cryptopro/native/sign",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerNonMedTokenA,
			},
			payload: {
				data: "<ClinicalDocument/>",
				thumbprint: validThumbprint,
				documentKind: "dental_medical_card_043u",
			},
		});
		assert.equal(ownerNonMedKind.statusCode, 403, ownerNonMedKind.body);
		assert.equal(ownerNonMedKind.json<{ code: string }>().code, "PermissionDenied");

		// Foreign documentId -> 404 DOCUMENT_NOT_FOUND BEFORE 503 CSP_NOT_INSTALLED (under FORCE RLS)
		const foreignDocSign = await app.inject({
			method: "POST",
			url: "/api/cryptopro/native/sign",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
			payload: {
				data: "<ClinicalDocument/>",
				thumbprint: validThumbprint,
				documentId: DOC_CLINICAL_B,
			},
		});
		assert.equal(foreignDocSign.statusCode, 404, foreignDocSign.body);
		assert.equal(foreignDocSign.json<{ code: string }>().code, "DOCUMENT_NOT_FOUND");

		// Real medical doctor with own document passes RBAC (reaches 503 when CSP not installed)
		if (!(await isCryptoProInstalled())) {
			const docSign = await app.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
				},
				payload: {
					data: "<ClinicalDocument/>",
					thumbprint: validThumbprint,
					documentId: DOC_CLINICAL_A,
				},
			});
			assert.equal(docSign.statusCode, 503, docSign.body);
		}

		// Homonym collision: "Иванов А." MUST NOT match "Иванов Алексей Петрович"
		const context: TenantCryptoContext = {
			organizationId: ORG_A,
			clinicInn: null,
			clinicOgrn: null,
			clinicName: null,
			clinicLegalName: null,
			allowedDoctorNames: ["иванов алексей петрович"],
			allowedSnils: ["12345678901"],
			isBypass: false,
		};
		assert.equal(
			isCertificateAllowedForTenant(makeSampleCert({ doctorFullName: "Иванов А." }), context),
			false,
		);
		assert.equal(
			isCertificateAllowedForTenant(
				makeSampleCert({ doctorFullName: "Иванов Андрей Сергеевич" }),
				context,
			),
			false,
		);
		assert.equal(
			isCertificateAllowedForTenant(
				makeSampleCert({ doctorFullName: "Иванов Алексей Петрович" }),
				context,
			),
			true,
		);

		// getTenantCryptoContext populates allowedSnils from active PG18 users.snils only
		const fakeReq = {
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
			log: app.log,
		} as Parameters<typeof getTenantCryptoContext>[0];
		const loadedCtx = await getTenantCryptoContext(fakeReq, ORG_A);
		assert.deepEqual(loadedCtx.allowedSnils, ["12345678901"]);
		assert.equal(
			isCertificateAllowedForTenant(
				makeSampleCert({ doctorFullName: "Совершенно Другое ФИО", doctorSnils: "123-456-789 01" }),
				loadedCtx,
			),
			true,
		);
		assert.equal(
			isCertificateAllowedForTenant(
				makeSampleCert({ doctorFullName: "Совершенно Другое ФИО", doctorSnils: "999-888-777 66" }),
				loadedCtx,
			),
			false,
			"Inactive staff SNILS must not be allowed",
		);
		assert.equal(
			isCertificateAllowedForTenant(
				makeSampleCert({ doctorFullName: "Совершенно Другое ФИО", doctorSnils: "555-666-777 88" }),
				loadedCtx,
			),
			false,
			"Foreign tenant SNILS must not be allowed",
		);

		// Private mkdtemp dir isolation & cleanup
		const previewPaths = buildIsolatedTempSignPaths("req-409");
		assert.notEqual(previewPaths.tmpDir, os.tmpdir());
		assert.equal(previewPaths.tmpFile, path.join(previewPaths.tmpDir, "payload.dat"));

		const created = await createIsolatedTempSignDir("req-409");
		try {
			assert.notEqual(created.tmpDir, os.tmpdir());
			const dirStat = await fs.promises.stat(created.tmpDir);
			assert.equal(dirStat.isDirectory(), true);
			await fs.promises.writeFile(created.tmpFile, Buffer.from("secret"), { mode: 0o600 });
			if (process.platform !== "win32") {
				assert.equal(dirStat.mode & 0o077, 0);
				const fileStat = await fs.promises.stat(created.tmpFile);
				assert.equal(fileStat.mode & 0o077, 0);
			}
		} finally {
			await fs.promises.rm(created.tmpDir, { recursive: true, force: true });
		}
		assert.equal(fs.existsSync(created.tmpDir), false);
	});

	test("5. recoveryRoutes never sends encrypted v1.* chatTransportRef to Telegram when GCM decryption fails", async () => {
		const originalFetch = globalThis.fetch;
		const tgCalls: Array<{ url: string; body: string }> = [];
		globalThis.fetch = async (input: URL | RequestInfo, init?: RequestInit): Promise<Response> => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("api.telegram.org")) {
				tgCalls.push({
					url,
					body: typeof init?.body === "string" ? init.body : "",
				});
				return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return originalFetch(input, init);
		};

		try {
			const badRes = await app.inject({
				method: "POST",
				url: "/api/auth/recovery/request",
				remoteAddress: "10.40.9.1",
				payload: { identifier: BAD_GCM_EMAIL, channel: "auto" },
			});
			assert.equal(badRes.statusCode, 200, badRes.body);
			await new Promise((resolve) => setTimeout(resolve, 150));
			assert.equal(tgCalls.length, 0, `Ciphertext must NEVER be sent to Telegram: ${JSON.stringify(tgCalls)}`);

			const goodRes = await app.inject({
				method: "POST",
				url: "/api/auth/recovery/request",
				remoteAddress: "10.40.9.2",
				payload: { identifier: GOOD_GCM_EMAIL, channel: "auto" },
			});
			assert.equal(goodRes.statusCode, 200, goodRes.body);
			const deadline = Date.now() + 2000;
			while (tgCalls.length === 0 && Date.now() < deadline) {
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
			assert.equal(tgCalls.length, 1, "Valid encrypted chat ID must still deliver recovery message");
			assert.equal(tgCalls[0]?.body.includes('"chat_id":"777888999"'), true, tgCalls[0]?.body);
			assert.equal(tgCalls[0]?.body.includes("v1."), false);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("6. loginRateLimiter resetAllPinRateLimitsForUser clears only target user/tracked IPs, never other users' lockouts", () => {
		clearAllStaffPinRateLimitsForTesting();
		const org = "org-409-rl";
		const userA = "user-a";
		const userB = "user-b";
		const ipA = "10.40.9.10";
		const ipB = "10.40.9.20";

		// Lock user A on ipA and user B on ipB
		for (let i = 0; i < 5; i++) {
			recordStaffPinFailureForUser(org, userA, ipA);
			recordStaffPinFailureForUser(org, userB, ipB);
		}
		assert.equal(checkStaffPinRateLimit(getStaffPinRateLimitKey(org, userA, ipA)).allowed, false);
		assert.equal(checkStaffPinRateLimit(getStaffPinUserRateLimitKey(org, userA)).allowed, false);
		assert.equal(checkStaffPinRateLimit(getStaffPinRateLimitKey(org, userB, ipB)).allowed, false);
		assert.equal(checkStaffPinRateLimit(getStaffPinUserRateLimitKey(org, userB)).allowed, false);

		// Admin unlock for user A clears A and ipA, keeps B and ipB strictly locked
		resetAllPinRateLimitsForUser(org, userA);
		assert.equal(checkStaffPinRateLimit(getStaffPinRateLimitKey(org, userA, ipA)).allowed, true);
		assert.equal(checkStaffPinRateLimit(getStaffPinUserRateLimitKey(org, userA)).allowed, true);
		assert.equal(checkStaffPinRateLimit(getStaffPinRateLimitKey(org, userB, ipB)).allowed, false);
		assert.equal(checkStaffPinRateLimit(getStaffPinUserRateLimitKey(org, userB)).allowed, false);

		// Password login (clearTrackedIps: false) must NOT wipe a shared IP locked by brute-forcing user B
		recordStaffPinFailureForUser(org, userA, ipB);
		resetAllPinRateLimitsForUser(org, userA, { clearTrackedIps: false });
		assert.equal(checkStaffPinRateLimit(getStaffPinUserRateLimitKey(org, userA)).allowed, true);
		assert.equal(checkStaffPinRateLimit(getStaffPinRateLimitKey(org, userB, ipB)).allowed, false);
		assert.equal(checkStaffPinRateLimit(getStaffPinUserRateLimitKey(org, userB)).allowed, false);
	});

	test("7. corsAndSecurity excludes x-organization-id outside explicit dev mode + DENTE_DEV_ALLOW_HEADER_ORG=1", async () => {
		const scenarios: Array<{
			nodeEnv: string | undefined;
			devFlag: string | undefined;
			expectHeaderAllowed: boolean;
		}> = [
			{ nodeEnv: "production", devFlag: "1", expectHeaderAllowed: false },
			{ nodeEnv: "production", devFlag: "0", expectHeaderAllowed: false },
			{ nodeEnv: "", devFlag: "1", expectHeaderAllowed: false },
			{ nodeEnv: "development", devFlag: "0", expectHeaderAllowed: false },
			{ nodeEnv: "development", devFlag: "1", expectHeaderAllowed: true },
		];

		for (const scenario of scenarios) {
			if (scenario.nodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = scenario.nodeEnv;
			if (scenario.devFlag === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
			else process.env.DENTE_DEV_ALLOW_HEADER_ORG = scenario.devFlag;
			process.env.WEB_ORIGIN = "https://app.clinic.example";

			const probeApp = Fastify({ logger: false });
			await registerCorsAndSecurity(probeApp);
			probeApp.post("/api/cors-check", async () => ({ ok: true }));
			await probeApp.ready();

			try {
				const res = await probeApp.inject({
					method: "OPTIONS",
					url: "/api/cors-check",
					headers: {
						origin: "https://app.clinic.example",
						"access-control-request-method": "POST",
						"access-control-request-headers": "x-organization-id, content-type",
					},
				});
				assert.equal(res.statusCode, 204);
				const allowed = String(res.headers["access-control-allow-headers"] ?? "").toLowerCase();
				assert.equal(
					allowed.includes("x-organization-id"),
					scenario.expectHeaderAllowed,
					`Scenario ${JSON.stringify(scenario)}: got ${allowed}`,
				);
			} finally {
				await probeApp.close();
			}
		}

		// Restore env
		process.env.NODE_ENV = "test";
		process.env.WEB_ORIGIN = "http://127.0.0.1:5173";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
	});

	test("8. FORCE RLS isolation proof under NOSUPERUSER NOBYPASSRLS for generated_documents and users", async () => {
		const crossRows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["generated_documents", "users"] },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				const foreignDocs = await tx
					.select({ id: generatedDocuments.id })
					.from(generatedDocuments)
					.where(eq(generatedDocuments.id, DOC_CLINICAL_B));
				const foreignUsers = await tx
					.select({ id: users.id })
					.from(users)
					.where(eq(users.id, DOCTOR_B));
				return { foreignDocs: foreignDocs.length, foreignUsers: foreignUsers.length };
			},
		);
		assert.deepEqual(crossRows, { foreignDocs: 0, foreignUsers: 0 });
	});
});

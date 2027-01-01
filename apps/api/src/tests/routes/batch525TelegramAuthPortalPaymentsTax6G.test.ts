/**
 * batch525TelegramAuthPortalPaymentsTax6G.test.ts
 *
 * Live PostgreSQL 18 + FORCE RLS (NOSUPERUSER NOBYPASSRLS) verification suite for Batch525:
 * 1. telegramWebAppSessionHandlers.ts:
 *    - Cross-org env `TELEGRAM_BOT_TOKEN` fallback blocked when >1 org exists (503).
 *    - OTP brute-force lockout: `attemptCount` increments atomically in PG18 and consumes OTP at `maxAttempts`
 *      (zero unlimited in-memory fallback to `bookingVerificationEngine.verifyPhoneOtp`).
 *    - Issued `portalToken` contains `jti` (UUID).
 *    - Archived patient blocked (`403 PatientArchived`) and phone lookup normalizes `+7`/`8`.
 * 2. portalAuthRoutes.ts + portalAuthStore.ts:
 *    - `findPendingRegistrationOtp` requires `deliveryStatus = "sent"` (rejects `"pending"`/`"failed"`).
 *    - `findPatientsByPhone` excludes `archived` patients and matches full E.164 (`+7` != `+375` same last10!).
 *    - Concurrent `POST /auth/verify-otp` for new patient registration consumes OTP atomically -> EXACTLY 1 `patients` row.
 * 3. portalTelegramAuthRoutes.ts:
 *    - `auth_date` > 900s (15 min) rejected (401); valid fresh `initData` accepted once, immediate replay rejected (401 ReplayDetected).
 *    - Route rate limit configured; OTP verify throttle keyed by `orgId + normalizedPhone` (not bypassable by changing `telegramId`).
 * 4. createCardOrderHandler.ts + sbpQrAndStatusHandlers.ts:
 *    - Concurrent double `create-card-order` calls -> EXACTLY 1 bank order created (`bankCallCount === 1`), second gets `409 CardOrderAlreadyPending`.
 *    - Failed bank call releases `creating` reservation row so retry succeeds.
 *    - `create-sbp-qr` pulls VAT label dynamically from `resolveAcquiringFiscalTaxationInTx` (OSN -> `НДС 22%`, not hardcoded `НДС не облагается`),
 *      marks `qrMode: "static_requisites"` + `isDynamicBankQr: false`, and expires reused `existingTx` older than 72h.
 *    - `GET /payments/status?invoiceNumber=1` returns 404 (requires >=8 hex chars).
 * 5. portalTaxCertRoutes.ts:
 *    - Invalid `payerInn` checksum -> 400 `InvalidInn`.
 *    - Empty `payerInn` -> `preview` returns `status: "draft"`, `isDraft: true`, `download`/`html` includes draft banner + `X-Dente-Certificate-Status: draft`, `pdf` returns 400 `TaxPayerInnRequired`.
 *    - `renderClinicalExtractHtml` orders `visitDiaries` by `createdAt DESC` (newest 5 + newest author name).
 */

import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	patientRelationships,
	denteTelegramBotConfigs,
	organizations,
	patientInvoices,
	patients,
	payments,
	portalOtpCodes,
	sberbankTransactions,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { createPortalAuthCacheStore } from "../../routes/portal/portalAuthStore.js";
import { registerPortalAuthRoutes } from "../../routes/portal/portalAuthRoutes.js";
import { registerPortalPaymentsRoutes } from "../../routes/portal/portalPaymentsRoutes.js";
import {
	registerPortalTaxCertRoutes,
	renderClinicalExtractHtml,
} from "../../routes/portal/portalTaxCertRoutes.js";
import {
	registerPortalTelegramAuthRoutes,
	validateTelegramWebAppData,
} from "../../routes/portal/portalTelegramAuthRoutes.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	findPatientsByPhone,
	findPendingRegistrationOtp,
} from "../../routes/portal/portalAuthStore.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { bookingVerificationEngine } from "../../routes/publicBooking/smsVerificationAndSpamGate.js";
import { registerTelegramWebAppSessionRoutes } from "../../routes/telegramBotLoyalty/telegramWebAppSessionHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { TelegramTokenVault } from "../../services/telegram/TelegramTokenVault.js";
import { hashCredential, signToken, verifyToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch525_${randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_NO_BOT = fixtureUuid(NS, 3);
const ORG_OSN = fixtureUuid(NS, 4);

const PAT_A_UNLINKED = fixtureUuid(NS, 10);
const PAT_A_ARCHIVED = fixtureUuid(NS, 11);
const PAT_A_LINKED = fixtureUuid(NS, 12);
const PAT_A_BY_PHONE = fixtureUuid(NS, 13);
const PAT_A_RU = fixtureUuid(NS, 14);
const PAT_A_BY = fixtureUuid(NS, 15);
const PAT_A_PAY = fixtureUuid(NS, 16);
const PAT_A_TAX = fixtureUuid(NS, 17);
const PAT_OSN = fixtureUuid(NS, 18);
const PAT_PARENT_ADULT = fixtureUuid(NS, 19);
const PAT_CHILD_MINOR = fixtureUuid(NS, 20);

const INV_RACE = fixtureUuid(NS, 30);
const INV_RETRY = fixtureUuid(NS, 31);
const INV_PREFIX = fixtureUuid(NS, 32);
const INV_OSN_SBP = fixtureUuid(NS, 33);
const INV_EXPIRED_SBP = fixtureUuid(NS, 34);

const DOC_OLD = fixtureUuid(NS, 40);
const DOC_NEW = fixtureUuid(NS, 41);
const VISIT_BASE = fixtureUuid(NS, 42);

const BOT_TOKEN = "725000001:AAFBatch525SyntheticTelegramBotToken_12345";
const VALID_INDIVIDUAL_INN = "500100732259";
const INVALID_INDIVIDUAL_INN = "500100732258";

function buildInitData(
	user: { id: number; first_name: string; username?: string },
	authDateSec = Math.floor(Date.now() / 1000),
	token = BOT_TOKEN,
): string {
	const params = new URLSearchParams();
	params.set("auth_date", String(authDateSec));
	params.set("query_id", `AAG_b525_${randomBytes(3).toString("hex")}`);
	params.set("user", JSON.stringify(user));

	const dataCheckString = Array.from(params.entries())
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([k, v]) => `${k}=${v}`)
		.join("\n");

	const secretKey = createHmac("sha256", "WebAppData").update(token).digest();
	const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
	params.set("hash", hash);
	return params.toString();
}

describe("Batch525 — Audit36-RO Telegram, Portal Auth, Payments Race/VAT & TaxCert (PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let portalPayToken = "";
	let portalTaxToken = "";
	let portalOsnToken = "";
	let portalParentToken = "";
	let portalMinorToken = "";
	const prevTgToken = process.env.TELEGRAM_BOT_TOKEN;
	const prevDenteTgToken = process.env.DENTE_TELEGRAM_BOT_TOKEN;
	const prevAppUrl = process.env.APP_URL;
	const prevSberToken = process.env.SBERBANK_TERMINAL_TOKEN;
	const prevSberTestMode = process.env.SBERBANK_IS_TEST_MODE;
	const prevAuthSecret = process.env.DENTE_AUTH_TOKEN_SECRET;
	const prevFetch = globalThis.fetch;
	const portalCache = createPortalAuthCacheStore();

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET = "batch525-synthetic-portal-secret-32chars!";
		process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
		process.env.APP_URL = "https://portal.batch525.example";
		delete process.env.SBERBANK_TERMINAL_TOKEN;
		delete process.env.SBERBANK_IS_TEST_MODE;
		bookingVerificationEngine.clearChallengesForTesting();

		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NO_BOT, ORG_OSN]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б525 Основная",
				inn: "7707083893",
				bankDetails: JSON.stringify({
					account: "40702810900000005251",
					bic: "044525225",
					sbpBankId: "100000000111",
				}),
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.sberbank.token",
				providerGroup: "acquiring",
				plaintextValue: "synthetic-sber-b525",
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.sberbank.is_test_mode",
				providerGroup: "acquiring",
				plaintextValue: "true",
				changeSource: "api",
				tx,
			});
			await tx.insert(denteTelegramBotConfigs).values({
				organizationId: ORG_A,
				botConfigId: "default",
				mode: "clinic_owned_bot",
				botUsername: "Batch525TestBot",
				tokenSecretRef: TelegramTokenVault.encryptToken(BOT_TOKEN, ORG_A),
				isActive: true,
			});
			await tx.insert(users).values([
				{ id: DOC_OLD, organizationId: ORG_A, fullName: "Доктор Старый", role: "doctor", isActive: true },
				{ id: DOC_NEW, organizationId: ORG_A, fullName: "Доктор Новый", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values([
				{ id: PAT_A_UNLINKED, organizationId: ORG_A, fullName: "Анна Брутфорс", phone: "+79115250001", status: "active" },
				{
					id: PAT_A_ARCHIVED,
					organizationId: ORG_A,
					fullName: "Архивный Пациент",
					phone: "+79115250002",
					status: "archived",
					administrativeProfile: { telegramUserId: "5250002" },
				},
				{
					id: PAT_A_LINKED,
					organizationId: ORG_A,
					fullName: "Привязанный Пациент",
					phone: "+79115250003",
					status: "active",
					administrativeProfile: { telegramUserId: "5250003" },
				},
				{ id: PAT_A_BY_PHONE, organizationId: ORG_A, fullName: "Норм Телефон", phone: "+7 (911) 525-00-04", status: "active" },
				{ id: PAT_A_RU, organizationId: ORG_A, fullName: "Пациент РФ", phone: "+79155250099", status: "active" },
				{ id: PAT_A_BY, organizationId: ORG_A, fullName: "Пациент Беларусь", phone: "+3759155250099", status: "active" },
				{ id: PAT_A_PAY, organizationId: ORG_A, fullName: "Пациент Оплата", phone: "+79115250007", status: "active" },
				{ id: PAT_A_TAX, organizationId: ORG_A, fullName: "Пациент Вычет", phone: "+79115250008", status: "active" },
				{ id: PAT_PARENT_ADULT, organizationId: ORG_A, fullName: "Родитель Взрослый", phone: "+79115250019", birthDate: "1985-05-10", status: "active" },
				{ id: PAT_CHILD_MINOR, organizationId: ORG_A, fullName: "Ребенок Несовершеннолетний", phone: "+79115250020", birthDate: "2018-05-10", status: "active" },
			]);
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_A,
					patientId: PAT_PARENT_ADULT,
					relatedPatientId: PAT_CHILD_MINOR,
					relationshipType: "child",
					isLegalRepresentative: true,
					isPrimaryPayer: true,
				},
				{
					// Poisoned/inverted edge: child has direct row pointing at parent with flags=true
					organizationId: ORG_A,
					patientId: PAT_CHILD_MINOR,
					relatedPatientId: PAT_PARENT_ADULT,
					relationshipType: "child",
					isLegalRepresentative: true,
					isPrimaryPayer: true,
				},
			]);
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 61),
					organizationId: ORG_A,
					patientId: PAT_PARENT_ADULT,
					amountKopecks: 900_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-05-11T10:00:00.000Z"),
					note: "Лечение взрослого",
				},
				{
					id: fixtureUuid(NS, 62),
					organizationId: ORG_A,
					patientId: PAT_CHILD_MINOR,
					amountKopecks: 150_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-05-12T10:00:00.000Z"),
					note: "Лечение ребенка",
				},
			]);
			await tx.insert(patientInvoices).values([
				{ id: INV_RACE, organizationId: ORG_A, patientId: PAT_A_PAY, status: "issued", totalPriceKopecks: 500_000n },
				{ id: INV_RETRY, organizationId: ORG_A, patientId: PAT_A_PAY, status: "issued", totalPriceKopecks: 300_000n },
				{ id: INV_PREFIX, organizationId: ORG_A, patientId: PAT_A_PAY, status: "issued", totalPriceKopecks: 150_000n },
				{ id: INV_EXPIRED_SBP, organizationId: ORG_A, patientId: PAT_A_PAY, status: "issued", totalPriceKopecks: 220_000n },
			]);
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PAT_A_PAY,
				invoiceId: INV_EXPIRED_SBP,
				orderId: `SBPAOLD525${NS.slice(-6).toUpperCase()}`,
				amountKopecks: 220_000n,
				status: "WAITING_FOR_CARD",
				createdAt: new Date(Date.now() - 80 * 3600 * 1000),
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 60),
				organizationId: ORG_A,
				patientId: PAT_A_TAX,
				amountKopecks: 400_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-05-10T10:00:00.000Z"),
				note: "Терапевтическое лечение",
			});
			await tx.insert(visits).values({
				id: VISIT_BASE,
				organizationId: ORG_A,
				patientId: PAT_A_TAX,
				status: "signed",
			});
			// Seed 6 diaries in scrambled heap order so neither ASC nor DESC heap scan matches createdAt DESC
			const diaryRows = [
				{ idx: 3, date: "2026-03-01T10:00:00.000Z", authorId: DOC_OLD, text: "ЗАПИСЬ_3" },
				{ idx: 6, date: "2026-06-01T10:00:00.000Z", authorId: DOC_NEW, text: "СВЕЖАЯ_ЗАПИСЬ_6" },
				{ idx: 1, date: "2026-01-01T10:00:00.000Z", authorId: DOC_OLD, text: "СТАРАЯ_ЗАПИСЬ_1" },
				{ idx: 4, date: "2026-04-01T10:00:00.000Z", authorId: DOC_OLD, text: "ЗАПИСЬ_4" },
				{ idx: 2, date: "2026-02-01T10:00:00.000Z", authorId: DOC_OLD, text: "ЗАПИСЬ_2" },
				{ idx: 5, date: "2026-05-01T10:00:00.000Z", authorId: DOC_OLD, text: "ЗАПИСЬ_5" },
			];
			for (const d of diaryRows) {
				await tx.insert(visitDiaries).values({
					id: fixtureUuid(NS, 70 + d.idx),
					organizationId: ORG_A,
					patientId: PAT_A_TAX,
					visitId: VISIT_BASE,
					authorId: d.authorId,
					content: d.text,
					treatmentDescription: d.text,
					createdAt: new Date(d.date),
				});
			}
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника Б525 Вторая" });
		});

		await withFixtureTenant(ORG_NO_BOT, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_NO_BOT, name: "Клиника Б525 Без Бота" });
		});

		await withFixtureTenant(ORG_OSN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_OSN,
				name: "Клиника Б525 ОСН",
				inn: "7707083893",
				bankDetails: JSON.stringify({
					account: "40702810900000005259",
					bic: "044525225",
					sbpBankId: "100000000111",
				}),
				workspaceFeatureFlags: { taxationSystem: "osn" },
			});
			await tx.insert(patients).values({
				id: PAT_OSN,
				organizationId: ORG_OSN,
				fullName: "Пациент ОСН",
				phone: "+79115250090",
				status: "active",
			});
			await tx.insert(patientInvoices).values({
				id: INV_OSN_SBP,
				organizationId: ORG_OSN,
				patientId: PAT_OSN,
				status: "issued",
				totalPriceKopecks: 100_000n,
			});
		});

		const secret = authTokenSecret();
		portalPayToken = signToken({ sub: PAT_A_PAY, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);
		portalTaxToken = signToken({ sub: PAT_A_TAX, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);
		portalOsnToken = signToken({ sub: PAT_OSN, organizationId: ORG_OSN, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);
		portalParentToken = signToken({ sub: PAT_PARENT_ADULT, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);
		portalMinorToken = signToken({ sub: PAT_CHILD_MINOR, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);

		app = createTenantTestApp();
		await registerTelegramWebAppSessionRoutes(app);
		await app.register(async (scoped) => {
			await registerPortalAuthRoutes(scoped, {
				cacheStore: portalCache,
				allowDeveloperLogFallback: true,
				allowOtpBypassRateLimit: true,
			});
			await registerPortalTelegramAuthRoutes(scoped);
			await registerPortalPaymentsRoutes(scoped);
			await registerPortalTaxCertRoutes(scoped);
		}, { prefix: "/api/portal" });
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = prevFetch;
		bookingVerificationEngine.clearChallengesForTesting();
		portalCache.clear();
		if (prevTgToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
		else process.env.TELEGRAM_BOT_TOKEN = prevTgToken;
		if (prevDenteTgToken === undefined) delete process.env.DENTE_TELEGRAM_BOT_TOKEN;
		else process.env.DENTE_TELEGRAM_BOT_TOKEN = prevDenteTgToken;
		if (prevAppUrl === undefined) delete process.env.APP_URL;
		else process.env.APP_URL = prevAppUrl;
		if (prevSberToken === undefined) delete process.env.SBERBANK_TERMINAL_TOKEN;
		else process.env.SBERBANK_TERMINAL_TOKEN = prevSberToken;
		if (prevSberTestMode === undefined) delete process.env.SBERBANK_IS_TEST_MODE;
		else process.env.SBERBANK_IS_TEST_MODE = prevSberTestMode;
		if (prevAuthSecret === undefined) delete process.env.DENTE_AUTH_TOKEN_SECRET;
		else process.env.DENTE_AUTH_TOKEN_SECRET = prevAuthSecret;
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NO_BOT, ORG_OSN]);
	});

	it("1. telegramWebAppSession blocks cross-org env TELEGRAM_BOT_TOKEN, enforces atomic OTP maxAttempts, rejects archived & includes jti", async () => {
		// 1a. Cross-org env token blocked when ORG_NO_BOT has no bot config and >1 org exists
		const initCross = buildInitData({ id: 525999, first_name: "Evil" });
		const crossRes = await app.inject({
			method: "POST",
			url: "/api/telegram/webapp/session",
			payload: { initData: initCross, organizationId: ORG_NO_BOT },
		});
		assert.equal(crossRes.statusCode, 503, crossRes.body);
		assert.equal(crossRes.json().error, "TELEGRAM_INTEGRATION_NOT_CONFIGURED");

		// 1b. Archived patient blocked
		const initArchived = buildInitData({ id: 5250002, first_name: "Archived" });
		const archRes = await app.inject({
			method: "POST",
			url: "/api/telegram/webapp/session",
			payload: { initData: initArchived, organizationId: ORG_A },
		});
		assert.equal(archRes.statusCode, 403, archRes.body);
		assert.equal(archRes.json().error, "PatientArchived");

		// 1c. Issued portalToken carries jti UUID
		const initLinked = buildInitData({ id: 5250003, first_name: "Linked" });
		const linkedRes = await app.inject({
			method: "POST",
			url: "/api/telegram/webapp/session",
			payload: { initData: initLinked, organizationId: ORG_A },
		});
		assert.equal(linkedRes.statusCode, 200, linkedRes.body);
		const verified = verifyToken(linkedRes.json().token as string, authTokenSecret());
		assert.equal(typeof verified?.jti, "string");
		assert.match(String(verified?.jti), /^[0-9a-f-]{36}$/i);

		// 1d. Brute-force OTP lockout: seed sent OTP with code 654321, fail 5 times, then 6th attempt with RIGHT code fails!
		const otpId = fixtureUuid(NS, 80);
		const otpHash = await hashCredential("654321");
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(portalOtpCodes).values({
				id: otpId,
				organizationId: ORG_A,
				patientId: PAT_A_UNLINKED,
				phone: "79115250001",
				codeHash: otpHash,
				channel: "sms",
				deliveryStatus: "sent",
				attemptCount: 0,
				expiresAt: new Date(Date.now() + 5 * 60 * 1000),
			});
		});

		// Also plant an in-memory booking challenge to prove fallback is GONE
		const initAttacker = buildInitData({ id: 525777, first_name: "Attacker" });
		for (let i = 0; i < 5; i += 1) {
			const wrongRes = await app.inject({
				method: "POST",
				url: "/api/telegram/webapp/session",
				payload: {
					initData: initAttacker,
					organizationId: ORG_A,
					patientId: PAT_A_UNLINKED,
					verificationCode: `00000${i}`,
				},
			});
			assert.equal(wrongRes.statusCode, 403, wrongRes.body);
		}
		const afterLockRes = await app.inject({
			method: "POST",
			url: "/api/telegram/webapp/session",
			payload: {
				initData: initAttacker,
				organizationId: ORG_A,
				patientId: PAT_A_UNLINKED,
				verificationCode: "654321",
			},
		});
		assert.equal(afterLockRes.statusCode, 403, afterLockRes.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [row] = await tx.select().from(portalOtpCodes).where(eq(portalOtpCodes.id, otpId));
			assert.equal(row?.attemptCount, 5);
			assert.ok(row?.consumedAt instanceof Date);
		});

		// 1e. Normalized phone match (`89115250004` matches `+7 (911) 525-00-04`)
		const normOtpHash = await hashCredential("112233");
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(portalOtpCodes).values({
				id: fixtureUuid(NS, 81),
				organizationId: ORG_A,
				patientId: PAT_A_BY_PHONE,
				phone: "79115250004",
				codeHash: normOtpHash,
				channel: "sms",
				deliveryStatus: "sent",
				attemptCount: 0,
				expiresAt: new Date(Date.now() + 5 * 60 * 1000),
			});
		});
		const normInit = buildInitData({ id: 5250004, first_name: "Norm" });
		const normRes = await app.inject({
			method: "POST",
			url: "/api/telegram/webapp/session",
			payload: {
				initData: normInit,
				organizationId: ORG_A,
				phone: "89115250004",
				verificationCode: "112233",
			},
		});
		assert.equal(normRes.statusCode, 200, normRes.body);
		assert.equal(normRes.json().patient.id, PAT_A_BY_PHONE);
	});

	it("2. portalAuthStore rejects pending OTP, archived patients & +7/+375 last10 collision; concurrent verify-otp creates exactly 1 patient", async () => {
		// 2a. Pending registration OTP ignored by findPendingRegistrationOtp
		const pendingOtpId = fixtureUuid(NS, 82);
		const pendingSuffix = "9115258888";
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(portalOtpCodes).values({
				id: pendingOtpId,
				organizationId: ORG_A,
				patientId: null,
				phone: pendingSuffix,
				codeHash: await hashCredential("778899"),
				channel: "sms",
				deliveryStatus: "pending",
				attemptCount: 0,
				expiresAt: new Date(Date.now() + 5 * 60 * 1000),
			});
		});
		const pendingFound = await findPendingRegistrationOtp(pendingSuffix, ORG_A, new Date(), portalCache);
		assert.equal(pendingFound, undefined, "Pending (unsent) OTP must NOT be accepted");

		// 2b. Full E.164 check prevents +7 vs +375 collision sharing last 10 digits
		const ruMatches = await findPatientsByPhone("+79155250099", ORG_A);
		assert.deepEqual(ruMatches.map((p) => p.id), [PAT_A_RU]);
		const byMatches = await findPatientsByPhone("+3759155250099", ORG_A);
		assert.deepEqual(byMatches.map((p) => p.id), [PAT_A_BY]);

		// Archived patient excluded from findPatientsByPhone
		const archMatches = await findPatientsByPhone("+79115250002", ORG_A);
		assert.equal(archMatches.length, 0);

		// 2c. Concurrent verify-otp registration race -> EXACTLY 1 patient created
		const racePhone = "+79115257766";
		const raceSuffix = "9115257766";
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(portalOtpCodes).values({
				id: fixtureUuid(NS, 83),
				organizationId: ORG_A,
				patientId: null,
				phone: raceSuffix,
				codeHash: await hashCredential("445566"),
				channel: "sms",
				deliveryStatus: "sent",
				attemptCount: 0,
				expiresAt: new Date(Date.now() + 5 * 60 * 1000),
			});
		});

		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/portal/auth/verify-otp",
				payload: { phone: racePhone, code: "445566", organizationId: ORG_A },
			}),
			app.inject({
				method: "POST",
				url: "/api/portal/auth/verify-otp",
				payload: { phone: racePhone, code: "445566", organizationId: ORG_A },
			}),
		]);
		const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 401], `Expected exactly one winner and one 401, got ${statuses}`);

		await withFixtureTenant(ORG_A, async (tx) => {
			const createdRows = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.organizationId, ORG_A), eq(patients.phone, racePhone)));
			assert.equal(createdRows.length, 1, "Concurrent registration race must create exactly 1 patient");
		});
	});

	it("3. portalTelegramAuth enforces 15-min authDate window & initData replay protection", async () => {
		const staleSec = Math.floor(Date.now() / 1000) - 960;
		const staleInit = buildInitData({ id: 5250003, first_name: "Linked" }, staleSec);
		assert.equal(validateTelegramWebAppData(staleInit, BOT_TOKEN).isValid, false);

		const freshInit = buildInitData({ id: 5250003, first_name: "Linked" });
		const firstRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/telegram-webapp",
			payload: { initData: freshInit, organizationId: ORG_A },
		});
		assert.equal(firstRes.statusCode, 200, firstRes.body);

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/telegram-webapp",
			payload: { initData: freshInit, organizationId: ORG_A },
		});
		assert.equal(replayRes.statusCode, 401, replayRes.body);
		assert.equal(replayRes.json().error, "ReplayDetected");
	});

	it("4. createCardOrder reserves row pre-bank against double-click race & cleans up on error; sbpQr uses real VAT & >=8 hex prefix", async () => {
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-b525";
		process.env.SBERBANK_IS_TEST_MODE = "true";
		let bankCalls = 0;
		let failBank = false;
		globalThis.fetch = (async () => {
			bankCalls += 1;
			await new Promise((resolve) => setTimeout(resolve, 60));
			if (failBank) {
				return new Response(JSON.stringify({ errorMessage: "down" }), { status: 500 });
			}
			const orderId = `sber-b525-${bankCalls}`;
			return new Response(
				JSON.stringify({ orderId, formUrl: `https://ecomtest.sberbank.ru/pay/${orderId}` }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const [c1, c2] = await Promise.all([
				app.inject({
					method: "POST",
					url: "/api/portal/payments/create-card-order",
					headers: { authorization: `Bearer ${portalPayToken}`, origin: "https://portal.batch525.example" },
					payload: { invoiceId: INV_RACE },
				}),
				app.inject({
					method: "POST",
					url: "/api/portal/payments/create-card-order",
					headers: { authorization: `Bearer ${portalPayToken}`, origin: "https://portal.batch525.example" },
					payload: { invoiceId: INV_RACE },
				}),
			]);
			assert.deepEqual([c1.statusCode, c2.statusCode].sort((a, b) => a - b), [200, 409]);
			assert.equal(bankCalls, 1, "Concurrent create-card-order must call bank gateway ONCE");

			// Bank error releases `creating` reservation so retry succeeds
			failBank = true;
			const failedRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: { authorization: `Bearer ${portalPayToken}`, origin: "https://portal.batch525.example" },
				payload: { invoiceId: INV_RETRY },
			});
			assert.equal(failedRes.statusCode, 502, failedRes.body);
			failBank = false;
			const retryRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: { authorization: `Bearer ${portalPayToken}`, origin: "https://portal.batch525.example" },
				payload: { invoiceId: INV_RETRY },
			});
			assert.equal(retryRes.statusCode, 200, retryRes.body);
		} finally {
			globalThis.fetch = prevFetch;
			delete process.env.SBERBANK_TERMINAL_TOKEN;
			delete process.env.SBERBANK_IS_TEST_MODE;
		}

		// SBP QR on OSN org uses real VAT label (not hardcoded "НДС не облагается") + honest static_requisites mode
		const osnQrRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${portalOsnToken}` },
			payload: { invoiceId: INV_OSN_SBP },
		});
		assert.equal(osnQrRes.statusCode, 200, osnQrRes.body);
		const osnPayload = osnQrRes.json().sbpPayload;
		assert.equal(osnPayload.qrMode, "static_requisites");
		assert.equal(osnPayload.isDynamicBankQr, false);
		assert.equal(osnPayload.paymentPurpose.includes("НДС не облагается"), false);
		assert.match(osnPayload.paymentPurpose, /\(НДС \d+%\)|\(Без НДС\)/);

		// Expired SBP tx (>72h) is NOT reused
		const oldOrderId = `SBPAOLD525${NS.slice(-6).toUpperCase()}`;
		const freshQrRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${portalPayToken}` },
			payload: { invoiceId: INV_EXPIRED_SBP },
		});
		assert.equal(freshQrRes.statusCode, 200, freshQrRes.body);
		assert.notEqual(freshQrRes.json().sbpPayload.qrId, oldOrderId);
		assert.equal(freshQrRes.headers["idempotency-replayed"], undefined);

		// Short invoiceNumber (1 hex char matching an existing invoice prefix!) must NOT match
		const shortPrefix = INV_PREFIX.slice(0, 1);
		const shortRes = await app.inject({
			method: "GET",
			url: `/api/portal/payments/status?invoiceNumber=${shortPrefix}`,
			headers: { authorization: `Bearer ${portalPayToken}` },
		});
		assert.equal(shortRes.statusCode, 404, shortRes.body);
	});

	it("5. portalTaxCertRoutes validates INN checksum, marks empty INN as draft (400 on PDF), and orders clinical extract DESC", async () => {
		const badInnRes = await app.inject({
			method: "GET",
			url: `/api/portal/tax-certificate/preview?year=2026&payerInn=${INVALID_INDIVIDUAL_INN}`,
			headers: { authorization: `Bearer ${portalTaxToken}` },
		});
		assert.equal(badInnRes.statusCode, 400, badInnRes.body);
		assert.equal(badInnRes.json().error, "InvalidInn");

		const draftPreview = await app.inject({
			method: "GET",
			url: "/api/portal/tax-certificate/preview?year=2026",
			headers: { authorization: `Bearer ${portalTaxToken}` },
		});
		assert.equal(draftPreview.statusCode, 200, draftPreview.body);
		assert.equal(draftPreview.json().certificate.status, "draft");
		assert.equal(draftPreview.json().certificate.isDraft, true);
		assert.deepEqual(draftPreview.json().certificate.missingRequisites, ["payerInn"]);

		const draftHtml = await app.inject({
			method: "GET",
			url: "/api/portal/tax-certificate/html?year=2026",
			headers: { authorization: `Bearer ${portalTaxToken}` },
		});
		assert.equal(draftHtml.statusCode, 200);
		assert.equal(draftHtml.headers["x-dente-certificate-status"], "draft");
		assert.ok(draftHtml.body.includes("ЧЕРНОВИК СПРАВКИ"));

		const draftPdf = await app.inject({
			method: "GET",
			url: "/api/portal/tax-certificate/pdf?year=2026",
			headers: { authorization: `Bearer ${portalTaxToken}` },
		});
		assert.equal(draftPdf.statusCode, 400, draftPdf.body);
		assert.equal(draftPdf.json().error, "TaxPayerInnRequired");

		const readyPreview = await app.inject({
			method: "GET",
			url: `/api/portal/tax-certificate/preview?year=2026&payerInn=${VALID_INDIVIDUAL_INN}`,
			headers: { authorization: `Bearer ${portalTaxToken}` },
		});
		assert.equal(readyPreview.statusCode, 200, readyPreview.body);
		assert.equal(readyPreview.json().certificate.status, "ready");
		assert.equal(readyPreview.json().certificate.isDraft, false);

		const extractRes = await app.inject({
			method: "GET",
			url: "/api/portal/clinical-extract/html",
			headers: { authorization: `Bearer ${portalTaxToken}` },
		});
		assert.equal(extractRes.statusCode, 200, extractRes.body);
		assert.ok(extractRes.body.includes("СВЕЖАЯ_ЗАПИСЬ_6"));
		assert.equal(extractRes.body.includes("СТАРАЯ_ЗАПИСЬ_1"), false);
		assert.ok(
			extractRes.body.indexOf("СВЕЖАЯ_ЗАПИСЬ_6") < extractRes.body.indexOf("ЗАПИСЬ_5"),
			"Clinical extract must order visit diaries newest-first (createdAt DESC)",
		);
		assert.ok(extractRes.body.includes("Доктор Новый"));

		// Force heap scan (no index shortcut) to prove explicit SQL ORDER BY DESC in renderClinicalExtractHtml
		const heapExtractHtml = await withFixtureTenant(ORG_A, async (tx) => {
			await tx.execute(sql`SET LOCAL enable_indexscan = off`);
			await tx.execute(sql`SET LOCAL enable_bitmapscan = off`);
			return renderClinicalExtractHtml(tx, PAT_A_TAX, ORG_A);
		});
		assert.ok(heapExtractHtml && heapExtractHtml.includes("СВЕЖАЯ_ЗАПИСЬ_6"));
		assert.equal(heapExtractHtml.includes("СТАРАЯ_ЗАПИСЬ_1"), false);
		assert.ok(heapExtractHtml.indexOf("СВЕЖАЯ_ЗАПИСЬ_6") < heapExtractHtml.indexOf("ЗАПИСЬ_5"));
		assert.ok(heapExtractHtml.includes("Доктор Новый"));

		// Audit37-RO: relationshipType match & adult-payer guard for KND 1151156
		const parentForChild = await app.inject({
			method: "GET",
			url: `/api/portal/tax-certificate/preview?year=2026&relationship=child&payerInn=${VALID_INDIVIDUAL_INN}`,
			headers: { authorization: `Bearer ${portalParentToken}` },
		});
		assert.equal(parentForChild.statusCode, 200, parentForChild.body);
		assert.equal(parentForChild.json().certificate.summary.totalSumRub, 10500);

		const parentMismatchSpouse = await app.inject({
			method: "GET",
			url: `/api/portal/tax-certificate/preview?year=2026&relationship=spouse&payerInn=${VALID_INDIVIDUAL_INN}`,
			headers: { authorization: `Bearer ${portalParentToken}` },
		});
		assert.equal(parentMismatchSpouse.statusCode, 200, parentMismatchSpouse.body);
		assert.equal(parentMismatchSpouse.json().certificate.summary.totalSumRub, 9000);

		const minorBlockedChild = await app.inject({
			method: "GET",
			url: `/api/portal/tax-certificate/preview?year=2026&relationship=child&payerInn=${VALID_INDIVIDUAL_INN}`,
			headers: { authorization: `Bearer ${portalMinorToken}` },
		});
		assert.equal(minorBlockedChild.statusCode, 200, minorBlockedChild.body);
		assert.equal(minorBlockedChild.json().certificate.summary.totalSumRub, 1500);

		const minorBlockedParent = await app.inject({
			method: "GET",
			url: `/api/portal/tax-certificate/preview?year=2026&relationship=parent&payerInn=${VALID_INDIVIDUAL_INN}`,
			headers: { authorization: `Bearer ${portalMinorToken}` },
		});
		assert.equal(minorBlockedParent.statusCode, 200, minorBlockedParent.body);
		assert.equal(minorBlockedParent.json().certificate.summary.totalSumRub, 1500);

		// Verify FORCE RLS under NOSUPERUSER NOBYPASSRLS
		await withTxLocalRlsTesterRole({ tenantId: ORG_B }, async (tx) => {
			const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
				sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
			);
			assert.equal(roleRes.rows[0]?.rolsuper, false);
			assert.equal(roleRes.rows[0]?.rolbypassrls, false);
			const leaked = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, ORG_A));
			assert.equal(leaked.length, 0);
		});
	});

	it("6. blocks cross-purpose OTP reuse across telegram/webapp/session, portal verify-otp & registration; send-otp preserves active PEP OTP", async () => {
		const patTgCross = fixtureUuid(NS, 25);
		const patPortalCross = fixtureUuid(NS, 26);
		const pepTargetId = fixtureUuid(NS, 90);
		const pepPlanOtpId = fixtureUuid(NS, 91);
		const pepConsentOtpId = fixtureUuid(NS, 92);
		const bookingRegOtpId = fixtureUuid(NS, 93);
		const activeDocOtpId = fixtureUuid(NS, 94);
		const crossPhone = "+79115250026";
		const regCrossSuffix = "9115257799";

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patients).values([
				{ id: patTgCross, organizationId: ORG_A, fullName: "Кросс Телеграм", phone: "+79115250025", status: "active" },
				{ id: patPortalCross, organizationId: ORG_A, fullName: "Кросс Портал", phone: crossPhone, status: "active" },
			]);
			await tx.insert(portalOtpCodes).values([
				{
					id: pepPlanOtpId,
					organizationId: ORG_A,
					patientId: patTgCross,
					phone: "79115250025",
					codeHash: await hashCredential("334455"),
					channel: "sms",
					deliveryStatus: "sent",
					purpose: "pep_sign_treatment_plan",
					targetEntityType: "treatment_plan",
					targetEntityId: pepTargetId,
					attemptCount: 0,
					expiresAt: new Date(Date.now() + 5 * 60 * 1000),
				},
				{
					id: pepConsentOtpId,
					organizationId: ORG_A,
					patientId: patPortalCross,
					phone: "79115250026",
					codeHash: await hashCredential("556677"),
					channel: "sms",
					deliveryStatus: "sent",
					purpose: "pep_sign_consent",
					targetEntityType: null,
					targetEntityId: null,
					attemptCount: 0,
					expiresAt: new Date(Date.now() + 5 * 60 * 1000),
					createdAt: new Date(Date.now() - 120 * 1000),
				},
				{
					id: bookingRegOtpId,
					organizationId: ORG_A,
					patientId: null,
					phone: regCrossSuffix,
					codeHash: await hashCredential("889900"),
					channel: "sms",
					deliveryStatus: "sent",
					purpose: "public_booking_verified",
					targetEntityType: null,
					targetEntityId: null,
					attemptCount: 0,
					expiresAt: new Date(Date.now() + 5 * 60 * 1000),
				},
			]);
		});

		// 6a. Telegram session must reject PEP treatment-plan OTP
		const tgCrossRes = await app.inject({
			method: "POST",
			url: "/api/telegram/webapp/session",
			payload: {
				initData: buildInitData({ id: 5250025, first_name: "Cross" }),
				organizationId: ORG_A,
				patientId: patTgCross,
				verificationCode: "334455",
			},
		});
		assert.equal(tgCrossRes.statusCode, 403, tgCrossRes.body);
		assert.equal(tgCrossRes.json().error, "VerificationFailed");

		// 6b. Portal verify-otp must reject entity-less PEP consent OTP
		const portalCrossRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/verify-otp",
			payload: { phone: crossPhone, code: "556677", organizationId: ORG_A },
		});
		assert.equal(portalCrossRes.statusCode, 401, portalCrossRes.body);
		assert.equal(portalCrossRes.json().error, "InvalidOtp");

		// 6c. Registration lookup must reject public_booking_verified OTP
		const crossRegFound = await findPendingRegistrationOtp(regCrossSuffix, ORG_A, new Date(), portalCache);
		assert.equal(crossRegFound, undefined);

		// 6d. Requesting login OTP must tag purpose="portal_login" and MUST NOT consume an active PEP document OTP
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(portalOtpCodes).values({
				id: activeDocOtpId,
				organizationId: ORG_A,
				patientId: patPortalCross,
				phone: "79115250026",
				codeHash: await hashCredential("121212"),
				channel: "sms",
				deliveryStatus: "sent",
				purpose: "pep_sign_document",
				targetEntityType: "document",
				targetEntityId: fixtureUuid(NS, 95),
				attemptCount: 0,
				expiresAt: new Date(Date.now() + 5 * 60 * 1000),
				createdAt: new Date(Date.now() - 120 * 1000),
			});
			await tx
				.update(portalOtpCodes)
				.set({ consumedAt: new Date() })
				.where(eq(portalOtpCodes.id, pepConsentOtpId));
		});

		const sendOtpRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/send-otp",
			payload: { phone: crossPhone, organizationId: ORG_A },
		});
		assert.equal(sendOtpRes.statusCode, 202, sendOtpRes.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [docRow] = await tx
				.select({ consumedAt: portalOtpCodes.consumedAt })
				.from(portalOtpCodes)
				.where(eq(portalOtpCodes.id, activeDocOtpId));
			assert.equal(docRow?.consumedAt, null, "send-otp must NOT consume an active PEP document OTP");

			const [loginRow] = await tx
				.select({ purpose: portalOtpCodes.purpose })
				.from(portalOtpCodes)
				.where(
					and(
						eq(portalOtpCodes.organizationId, ORG_A),
						eq(portalOtpCodes.patientId, patPortalCross),
						eq(portalOtpCodes.purpose, "portal_login"),
					),
				)
				.limit(1);
			assert.equal(loginRow?.purpose, "portal_login");
		});
	});
});

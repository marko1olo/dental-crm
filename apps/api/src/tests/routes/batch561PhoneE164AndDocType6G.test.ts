/**
 * batch561PhoneE164AndDocType6G.test.ts
 *
 * Regression & adversarial 6G suite for Batch561:
 * 1. ROT-AUDIT43-08: SSOT `packages/shared/src/telephony/phoneNormalization.ts` E.164 safety
 *    - `normalizePhone` / `normalizePhoneToE164` require explicit RU opt-in before coercing 10-digit or 8-prefix numbers to +7.
 *    - `fuzzyMatchPhone` never collides across countries (+1-916 vs +7-916, +375 vs +7).
 *    - `sanitizeTelHref` preserves explicit `+...` E.164 numbers and never blindly prepends `+7` to bare 10-digit foreign numbers.
 *    - `isValidRussianPhone` still validates RU mobile/ABC/DEF urban numbers.
 * 2. ROT-AUDIT43-08: Live PG18 + FORCE RLS auth/portal/family/staff/booking/rate-limit/bots/search E.164 isolation
 *    - `portalAuthStore.findPatientsByPhone` + `portalFamilyRoutes` + `universalLoginHandlers` + `bookingMutationService`
 *      + `patientSearchCore` + `rateLimit` + `resolveTelephonyClinicOrganizationByPhone` + `BotPatientStateStorage` + `BotOutboundDelivery`.
 * 3. ROT-AUDIT44-08: `fioMatcher.ts` hardening
 *    - `phonesMatchForFioBinding` rejects bare 10-digit tail match for non-RU/KZ clinic and rejects foreign E.164 mismatch.
 *    - 2-token FIO + birth year only (`+15`) stays `pending_review` (requires full `YYYY-MM-DD` DOB `+30` for `auto_bound`).
 *    - Common family phone + weak FIO (70%..89%) stays `pending_review` (`phone_and_weak_fio_pending_review`).
 *    - Gender/ending surname mismatch ("Александров Владимир" vs "Александрова Владимир") never rounds to 100 or `auto_bound`.
 * 4. ROT-AUDIT43-04: Zero silent `docTypeCode: "21"` coercion
 *    - `taxDeductionPayer.pure.ts` (`parseIdentityDocString` + `readExplicitIdentityDocTypeCode`),
 *      `taxDeductionXmlBuilder.pure.ts` (`buildFnsPayloadForSubmission` rejects ambiguous docs with 409),
 *      `familyFnsTaxService.ts` (`generateFnsTaxCertificatesForFamilyLogic` preserves code "10"/"12" and rejects ambiguous with 422).
 *    (Web helpers `documentsTaxCertificate.ts` / `taxCertificateEngine.ts` / `useFnsTaxState.ts` are tested in apps/web Vitest/node runner separately without CSS imports in apps/api.)
 */

import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import {
	fuzzyMatchPhone,
	isValidRussianPhone,
	normalizePhone,
	normalizePhoneRu,
	normalizePhoneToE164,
	sanitizeTelHref,
} from "../../../../../packages/shared/src/telephony/phoneNormalization.js";
import {
	familyGroups,
	organizations,
	patientRelationships,
	patients,
	payments,
	portalOtpCodes,
	users,
} from "../../db/schema.js";
import { getPatientsFromDb } from "../../db/patientsQueryModules/patientSearchCore.js";
import { handleUniversalLogin } from "../../routes/auth/loginModules/universalLoginHandlers.js";
import {
	evaluatePatientMatchCandidates,
} from "../../routes/imaging/fioBinding/bindingOrchestrator.js";
import { calculateMatchScore, compareFioTokens } from "../../routes/imaging/fioBinding/fioMatcher.js";
import { cleanDicomName } from "../../routes/imaging/fioBinding/translitUtils.js";
import {
	defaultPortalAuthCacheStore,
	findPatientsByPhone,
	findPendingRegistrationOtp,
	getPortalPhoneLookupKey,
	normalizePortalPhoneToE164,
} from "../../routes/portal/portalAuthStore.js";
import { registerPortalFamilyRoutes } from "../../routes/portal/portalFamilyRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { executeBookingTransaction } from "../../routes/publicBooking/bookingMutationService.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { deletePublicRouteIndex, upsertPublicRouteIndex } from "../../security/publicRouteIndex.js";
import { resolveTelephonyClinicOrganizationByPhone } from "../../security/publicTokenResolver.js";
import { resolveRateLimitRuleForUrl } from "../../security/rateLimit.js";
import { BotPatientStateStorage } from "../../services/bots/omnichannel/botPatientStateStorage.js";
import { generateFnsTaxCertificatesForFamilyLogic } from "../../services/familyWallet/familyFnsTaxService.js";
import {
	parseIdentityDocString,
	readExplicitIdentityDocTypeCode,
} from "../../services/medlegal/taxDeductionModules/taxDeductionPayer.pure.js";
import { buildFnsPayloadForSubmission } from "../../services/medlegal/taxDeductionModules/taxDeductionXmlBuilder.pure.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/types.js";
import { hashCredential, signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch561_${randomBytes(4).toString("hex")}`;
const ORG_RU = fixtureUuid(NS, 1);
const ORG_DE = fixtureUuid(NS, 2);
const DOC_RU = fixtureUuid(NS, 10);
const USER_RU = fixtureUuid(NS, 11);
const USER_US = fixtureUuid(NS, 12);
const PAT_RU = fixtureUuid(NS, 21);
const PAT_US = fixtureUuid(NS, 22);
const PAT_DE = fixtureUuid(NS, 23);
const PAT_FAM_HEAD = fixtureUuid(NS, 24);
const PAT_FAM_FOREIGN = fixtureUuid(NS, 25);
const FAM_ID = fixtureUuid(NS, 30);

const SHARED_TAIL_10 = `916561${String(randomInt(1000, 9999))}`;
const PHONE_RU = `+7${SHARED_TAIL_10}`;
const PHONE_US = `+1${SHARED_TAIL_10}`;
const PHONE_DE = `+49${SHARED_TAIL_10}`;
const PHONE_GB = `+44${SHARED_TAIL_10}`;

describe("Batch561 — E.164 Phone SSOT, fioMatcher Audit44, and docTypeCode Hardening (6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_RU, ORG_DE]);
		const pwHash = await hashCredential("Batch561TestPass!1");

		await withFixtureTenant(ORG_RU, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RU,
				name: "Клиника Тест РФ 561",
				countryCode: "RU",
				currencyCode: "RUB",
				defaultLocale: "ru-RU",
			});
			await tx.insert(users).values([
				{
					id: DOC_RU,
					organizationId: ORG_RU,
					fullName: "Тестовый Врач Стоматолог",
					email: `doc_${NS}@example.test`,
					phone: `+79160000561`,
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				},
				{
					id: USER_RU,
					organizationId: ORG_RU,
					fullName: "Вход РФ",
					email: `ru_${NS}@example.test`,
					phone: PHONE_RU,
					passwordHash: pwHash,
					role: "registrar",
					isMedicalWorker: false,
					isActive: true,
				},
				{
					id: USER_US,
					organizationId: ORG_RU,
					fullName: "Вход США",
					email: `us_${NS}@example.test`,
					phone: PHONE_US,
					passwordHash: pwHash,
					role: "registrar",
					isMedicalWorker: false,
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PAT_RU,
					organizationId: ORG_RU,
					fullName: "Иванов Сергей Петрович",
					phone: PHONE_RU,
					birthDate: "1990-05-12",
					status: "active",
				},
				{
					id: PAT_US,
					organizationId: ORG_RU,
					fullName: "Smith John",
					phone: PHONE_US,
					birthDate: "1988-07-04",
					status: "active",
				},
				{
					id: PAT_DE,
					organizationId: ORG_RU,
					fullName: "Müller Hans",
					phone: PHONE_DE,
					birthDate: "1984-03-19",
					status: "active",
				},
			]);
			await tx.insert(familyGroups).values({
				id: FAM_ID,
				organizationId: ORG_RU,
				name: "Семья Тест 561",
				groupName: "Семья Тест 561",
				headPatientId: PAT_FAM_HEAD,
				primaryPatientId: PAT_FAM_HEAD,
				balance: "0.00",
				balanceKopecks: 0n,
			});
			await tx.insert(patients).values([
				{
					id: PAT_FAM_HEAD,
					organizationId: ORG_RU,
					familyGroupId: FAM_ID,
					fullName: "Петров Алексей Иванович",
					phone: `+79165619901`,
					birthDate: "1982-01-15",
					status: "active",
					administrativeProfile: {
						identityDocument: "Паспорт иностранного гражданина AA 1234567",
						identityDocumentType: "10",
					},
				},
				{
					id: PAT_FAM_FOREIGN,
					organizationId: ORG_RU,
					familyGroupId: FAM_ID,
					fullName: "Петрова Мария Алексеевна",
					phone: `+79165619902`,
					birthDate: "2010-06-20",
					status: "active",
					administrativeProfile: {
						identityDocument: "123456-UNKNOWN-DOC",
					},
				},
			]);
			await tx.insert(patientRelationships).values({
				organizationId: ORG_RU,
				patientId: PAT_FAM_HEAD,
				relatedPatientId: PAT_FAM_FOREIGN,
				relationshipType: "child",
				isLegalRepresentative: true,
				canViewMedicalRecord: true,
				canSignConsents: true,
				canSpendFamilyWallet: false,
				isPrimaryPayer: true,
				canViewRecords: true,
			});
		});

		await withFixtureTenant(ORG_DE, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_DE,
				name: "Praxis Test DE 561",
				countryCode: "DE",
				currencyCode: "EUR",
				defaultLocale: "de-DE",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_RU, ORG_DE]);
	});

	describe("1. SSOT phoneNormalization.ts (E.164 safety)", () => {
		it("does not coerce bare 10-digit or leading-8 numbers to +7 without RU opt-in", () => {
			assert.equal(normalizePhone("9161234567"), null);
			assert.equal(normalizePhone("89161234567"), null);
			assert.equal(normalizePhone("9161234567", "US"), "+19161234567");
			assert.equal(normalizePhone("03012345678", "DE"), "+493012345678");
			assert.equal(normalizePhone("9161234567", "RU"), "+79161234567");
			assert.equal(
				normalizePhone("9161234567", { assumeRussiaForLocalDigits: true }),
				"+79161234567",
			);
			assert.equal(normalizePhone("8 (916) 123-45-67", "RU"), "+79161234567");
			assert.equal(normalizePhoneRu("8 (916) 123-45-67"), "+79161234567");
			assert.equal(normalizePhone("+1 (916) 123-45-67", "RU"), "+19161234567");
			assert.equal(normalizePhone("0049 30 12345678", "RU"), "+493012345678");
			assert.equal(normalizePhoneToE164("+49 30 12345678"), "+493012345678");
		});

		it("prevents cross-country collisions in fuzzyMatchPhone", () => {
			assert.equal(fuzzyMatchPhone("+1 916 555 1234", "+7 916 555 1234"), false);
			assert.equal(fuzzyMatchPhone("+375 916 555 1234", "+7 916 555 1234"), false);
			assert.equal(fuzzyMatchPhone("+49 30 1234567", "+7 495 1234567"), false);
			assert.equal(fuzzyMatchPhone("8 (916) 555-12-34", "+79165551234", "RU"), true);
			assert.equal(fuzzyMatchPhone("9165551234", "+79165551234", "RU"), true);
			assert.equal(fuzzyMatchPhone("555-12-34", "5551234"), true);
			assert.equal(fuzzyMatchPhone("+1 555 1234", "+7 555 1234"), false);
		});

		it("sanitizeTelHref preserves international prefixes and avoids blind +7", () => {
			assert.equal(sanitizeTelHref("+1 (916) 555-1234"), "tel:+19165551234");
			assert.equal(sanitizeTelHref("+49 30 12345678"), "tel:+493012345678");
			assert.equal(sanitizeTelHref("9165551234"), "tel:9165551234");
			assert.equal(sanitizeTelHref("9165551234", "RU"), "tel:+79165551234");
			assert.equal(sanitizeTelHref("00493012345678"), "tel:+493012345678");
			assert.equal(sanitizeTelHref("javascript:alert(1)"), null);
			assert.equal(sanitizeTelHref("+7+9161234567"), null);
			assert.equal(isValidRussianPhone("+7 (916) 123-45-67"), true);
			assert.equal(isValidRussianPhone("+1 (916) 123-45-67"), false);
		});
	});

	describe("2. Live PG18 cross-country phone isolation (portal/auth/staff/booking/bots/search)", () => {
		it("isolates +7 vs +1 vs +49 sharing identical last 10 digits across lookup, rate limit, search, and bots", async () => {
			// portalAuthStore
			const ruFound = await findPatientsByPhone(PHONE_RU, ORG_RU);
			const usFound = await findPatientsByPhone(PHONE_US, ORG_RU);
			const deFound = await findPatientsByPhone(PHONE_DE, ORG_RU);
			assert.deepEqual(ruFound.map((p) => p.id), [PAT_RU]);
			assert.deepEqual(usFound.map((p) => p.id), [PAT_US]);
			assert.deepEqual(deFound.map((p) => p.id), [PAT_DE]);
			assert.notEqual(
				getPortalPhoneLookupKey(PHONE_RU),
				getPortalPhoneLookupKey(PHONE_US),
			);
			assert.equal(normalizePortalPhoneToE164("+19165617788", "RU"), "+19165617788");

			// rateLimit keyGenerator tested against real FastifyRequest instances (zero fake double-casts)
			const otpRule = resolveRateLimitRuleForUrl("/api/portal/auth/send-otp");
			assert.ok(otpRule?.keyGenerator);
			const keyGen = otpRule.keyGenerator;
			const rlApp = createTenantTestApp();
			const capturedKeys: string[] = [];
			rlApp.post("/api/portal/auth/send-otp", async (req: FastifyRequest) => {
				capturedKeys.push(String(await keyGen(req)));
				return { ok: true };
			});
			try {
				await rlApp.inject({
					method: "POST",
					url: "/api/portal/auth/send-otp",
					payload: { phone: PHONE_RU },
				});
				await rlApp.inject({
					method: "POST",
					url: "/api/portal/auth/send-otp",
					payload: { phone: PHONE_US },
				});
			} finally {
				await rlApp.close();
			}
			assert.equal(capturedKeys.length, 2);
			assert.notEqual(capturedKeys[0], capturedKeys[1]);

			// 2c. publicTokenResolver ignores Russian 10-digit DID fallback for foreign E.164
			await upsertPublicRouteIndex({
				kind: "clinic_phone",
				rawToken: SHARED_TAIL_10,
				organizationId: ORG_RU,
			});
			try {
				const ruDidOrg = await resolveTelephonyClinicOrganizationByPhone(PHONE_RU, SHARED_TAIL_10);
				assert.equal(ruDidOrg, ORG_RU, "RU +7 must still resolve clinic 10-digit DID");
				const foreignOrg = await resolveTelephonyClinicOrganizationByPhone(PHONE_US, SHARED_TAIL_10);
				assert.equal(foreignOrg, null, "Foreign +1 must never fall back to RU clinic 10-digit DID");
			} finally {
				await deletePublicRouteIndex("clinic_phone", SHARED_TAIL_10, ORG_RU);
			}

			// patientSearchCore preserves foreign country code when searching +1 / +49 / 0049
			const searchUs = await getPatientsFromDb(ORG_RU, { search: PHONE_US });
			assert.deepEqual(searchUs.map((p) => p.id), [PAT_US]);
			const searchDe = await getPatientsFromDb(ORG_RU, { search: PHONE_DE });
			assert.deepEqual(searchDe.map((p) => p.id), [PAT_DE]);
			const searchDe00 = await getPatientsFromDb(ORG_RU, { search: `0049${SHARED_TAIL_10}` });
			assert.deepEqual(searchDe00.map((p) => p.id), [PAT_DE]);
			// RU +7 / 8 queries still find PAT_RU (note: duplicateFuzzyMetrics.ts tail-10 needle is flagged in RATCHET)
			const searchRuPlus7 = await getPatientsFromDb(ORG_RU, { search: PHONE_RU });
			assert.ok(searchRuPlus7.some((p) => p.id === PAT_RU));
			const searchRu8 = await getPatientsFromDb(ORG_RU, { search: `8${SHARED_TAIL_10}` });
			assert.ok(searchRu8.some((p) => p.id === PAT_RU));

			// BotPatientStateStorage WhatsApp inbound never links +1 sender to +7 patient
			const inboundUs = await BotPatientStateStorage.persistInboundEvent(
				{
					organizationId: ORG_RU,
					channel: "whatsapp",
					senderId: PHONE_US,
					messageId: `wa-us-${NS}`,
					text: "Hello from US",
				},
				false,
			);
			assert.equal(inboundUs.patientId, PAT_US);

			// findPendingRegistrationOtp permits legacy bare 10-digit row strictly for +7 11-digit RU/KZ lookups
			const legacyTail10 = `911561${String(randomInt(1000, 9999))}`;
			const legacyOtpId = fixtureUuid(NS, 70);
			await withFixtureTenant(ORG_RU, async (tx) => {
				await tx.insert(portalOtpCodes).values({
					id: legacyOtpId,
					organizationId: ORG_RU,
					patientId: null,
					phone: legacyTail10,
					codeHash: await hashCredential("654321"),
					channel: "sms",
					deliveryStatus: "sent",
					purpose: "portal_registration",
					attemptCount: 0,
					expiresAt: new Date(Date.now() + 5 * 60 * 1000),
				});
			});
			const foreignOtp = await findPendingRegistrationOtp(
				`+1${legacyTail10}`,
				ORG_RU,
				new Date(),
				defaultPortalAuthCacheStore,
			);
			assert.equal(foreignOtp, undefined, "Foreign +1 must never match bare 10-digit OTP row");
			const ruLegacyOtp = await findPendingRegistrationOtp(
				`+7${legacyTail10}`,
				ORG_RU,
				new Date(),
				defaultPortalAuthCacheStore,
			);
			assert.equal(ruLegacyOtp?.id, legacyOtpId, "RU +7 must still match legacy bare 10-digit OTP row");
		});

		it("portalFamilyRoutes does not trigger LinkVerificationRequired across +1 vs +7 sharing last 10 digits", async () => {
			const app = createTenantTestApp();
			await app.register(registerPortalFamilyRoutes, { prefix: "/api/portal" });
			try {
				const token = signToken(
					{
						sub: PAT_RU,
						organizationId: ORG_RU,
						kind: PORTAL_TOKEN_KIND,
						jti: `jti-${NS}`,
					},
					authTokenSecret(),
					600,
				);
				const res = await app.inject({
					method: "POST",
					url: "/api/portal/family/members",
					headers: { authorization: `Bearer ${token}` },
					payload: {
						fullName: "Foreign Sibling",
						relationship: "brother",
						phone: PHONE_GB,
					},
				});
				assert.equal(res.statusCode, 200);
				const conflictRes = await app.inject({
					method: "POST",
					url: "/api/portal/family/members",
					headers: { authorization: `Bearer ${token}` },
					payload: {
						fullName: "Duplicate RU",
						relationship: "spouse",
						phone: PHONE_US,
					},
				});
				assert.equal(conflictRes.statusCode, 409);
			} finally {
				await app.close();
			}
		});

		it("universalLoginHandlers logs into the exact country account without 409 AmbiguousAccount collision", async () => {
			const app = createTenantTestApp();
			app.post("/api/auth/login", async (request, reply) => {
				await handleUniversalLogin(request, reply);
			});
			try {
				const resUs = await app.inject({
					method: "POST",
					url: "/api/auth/login",
					payload: {
						identifier: PHONE_US,
						password: "Batch561TestPass!1",
					},
				});
				assert.equal(resUs.statusCode, 200, resUs.body);
				const bodyUs = resUs.json() as { user?: { id?: string } };
				assert.equal(bodyUs.user?.id, USER_US);

				const resRu = await app.inject({
					method: "POST",
					url: "/api/auth/login",
					payload: {
						identifier: PHONE_RU,
						password: "Batch561TestPass!1",
					},
				});
				assert.equal(resRu.statusCode, 200, resRu.body);
				const bodyRu = resRu.json() as { user?: { id?: string } };
				assert.equal(bodyRu.user?.id, USER_RU);
			} finally {
				await app.close();
			}
		});

		it("bookingMutationService does not attach +1 patientId to +7 card sharing last 10 digits", async () => {
			const startDate = new Date("2027-06-15T10:00:00.000Z");
			const endDate = new Date("2027-06-15T10:30:00.000Z");
			const result = await withFixtureTenant(ORG_RU, async (tx) =>
				executeBookingTransaction(tx, {
					organizationId: ORG_RU,
					doctorId: DOC_RU,
					startDate,
					endDate,
					patientName: "Smith John",
					patientPhone: PHONE_US,
					patientId: PAT_RU,
				}),
			);
			assert.equal(result.conflict, false);
			assert.ok(!("blocked" in result && result.blocked));
			if (!("blocked" in result && result.blocked) && !result.conflict) {
				assert.notEqual(result.patientId, PAT_RU);
				assert.equal(result.patientId, PAT_US);
			}
		});
	});

	describe("3. Audit44 fioMatcher.ts hardening", () => {
		it("prevents surname gender mismatch rounding to 100 while preserving translit y/i variants", () => {
			const score = compareFioTokens("Александров Владимир", "Александрова Владимир");
			assert.ok(score < 90, `Expected gender ending conflict < 90, got ${score}`);
			// Ensure directSim check itself doesn't round to 100 (even before fallback cap)
			const scoreLongSurname = compareFioTokens("Константинопольский Владимир", "Константинопольская Владимир");
			assert.ok(scoreLongSurname < 90, `Expected long surname gender ending conflict < 90, got ${scoreLongSurname}`);

			const match = calculateMatchScore(
				{ dicomPatientName: "Александров Владимир", dicomBirthDate: "19850510" },
				{ id: PAT_RU, fullName: "Александрова Владимир", birthDate: "1985-05-10" },
			);
			assert.equal(match.status, "pending_review");
			assert.notEqual(match.status, "auto_bound");

			// Translit y/i variants MUST still match at 100 (zero false-positive from gender check)
			assert.equal(compareFioTokens("Sergey Ivanov", "Sergei Ivanov"), 100);
			assert.equal(compareFioTokens("Alexey Petrov", "Alexei Petrov"), 100);
			assert.equal(compareFioTokens("Dmitry Sokolov", "Dmitri Sokolov"), 100);
			// Translit canonicalization must never merge different given names with same surname (incl. y/i names)
			assert.ok(compareFioTokens("Sergey Ivanov", "Semen Ivanov") < 90);
			assert.ok(compareFioTokens("Alexey Petrov", "Alexander Petrov") < 90);
			assert.ok(compareFioTokens("Vasily Ivanov", "Valery Ivanov") < 90);
			assert.ok(compareFioTokens("Dmitry Ivanov", "Vitaly Ivanov") < 90);
			const yiHomonymCollision = evaluatePatientMatchCandidates(
				{ dicomPatientName: "Sergey Ivanov", dicomBirthDate: null },
				[
					{ id: PAT_RU, fullName: "Sergey Ivanov", birthDate: "1990-05-12", mergedIntoPatientId: null },
					{ id: PAT_US, fullName: "Sergei Ivanov", birthDate: "1988-07-04", mergedIntoPatientId: null },
				],
				"Sergey Ivanov",
			);
			assert.equal(yiHomonymCollision.status, "pending_review");
			assert.equal(yiHomonymCollision.matchMethod, "homonym_collision_pending_review");
			// Unicode letters (Kazakh/German) survive cleanDicomName/compareFioTokens (with non-ASCII tail so stripping fails)
			assert.equal(cleanDicomName("Қайрат Нұрлан"), "Қайрат Нұрлан");
			assert.equal(cleanDicomName("Қасымов Азамат"), "Қасымов Азамат");
			assert.equal(cleanDicomName("Müller Hans"), "Müller Hans");
			assert.equal(cleanDicomName("Əлібек"), "Əлібек");
			assert.equal(compareFioTokens("Қайрат Нұрлан", "Қайрат Нұрлан"), 100);
			assert.equal(compareFioTokens("Müller Hans", "Müller Hans"), 100);
			// Negative Unicode checks: zero false merge on gender ending or distinct given names
			assert.ok(compareFioTokens("Қасымов Азамат", "Қасымова Азамат") < 90);
			assert.ok(compareFioTokens("Қасымов Азамат", "Қалымбетов Азамат") < 90);
			assert.ok(compareFioTokens("Müller Hans", "Müller Klaus") < 90);
			// Different token counts must not compare unrelated tokens by index
			const diffLenMatch = calculateMatchScore(
				{ dicomPatientName: "Ivan Petrov", dicomBirthDate: "19900512" },
				{ id: PAT_RU, fullName: "Ivan Alekseevich Petrov", birthDate: "1990-05-12" },
			);
			assert.equal(diffLenMatch.status, "auto_bound");
		});

		it("requires exact full DOB (+30) for 2-token FIO auto_bound (year-only +15 stays pending_review)", () => {
			const yearOnly = calculateMatchScore(
				{ dicomPatientName: "Иванов Сергей", dicomBirthDate: "1990" },
				{ id: PAT_RU, fullName: "Иванов Сергей Петрович", birthDate: "1990-05-12" },
			);
			assert.equal(yearOnly.status, "pending_review");
			assert.equal(yearOnly.confidence, 85);

			const exactDob = calculateMatchScore(
				{ dicomPatientName: "Иванов Сергей", dicomBirthDate: "19900512" },
				{ id: PAT_RU, fullName: "Иванов Сергей Петрович", birthDate: "1990-05-12" },
			);
			assert.equal(exactDob.status, "auto_bound");
		});

		it("keeps phone + weak FIO (70%..89%) in pending_review and enforces E.164 country code", () => {
			const weakFioPhone = calculateMatchScore(
				{ dicomPatientName: "Иванов", dicomBirthDate: null },
				{ id: PAT_RU, fullName: "Иванов Сергей Петрович", birthDate: "1990-05-12", phone: PHONE_RU },
				{
					filenamePhoneE164: PHONE_RU,
					patientPhone: PHONE_RU,
					defaultCountryCode: "RU",
				},
			);
			assert.equal(weakFioPhone.status, "pending_review");
			assert.equal(weakFioPhone.matchMethod, "phone_and_weak_fio_pending_review");
			assert.ok(weakFioPhone.rawScore < 90, `Expected weak FIO phone rawScore < 90, got ${weakFioPhone.rawScore}`);

			const foreignPhoneMismatch = calculateMatchScore(
				{ dicomPatientName: "Иванов Сергей", dicomBirthDate: null },
				{ id: PAT_RU, fullName: "Иванов Сергей Петрович", birthDate: "1990-05-12", phone: PHONE_US },
				{
					filenamePhoneLast10: SHARED_TAIL_10,
					patientPhone: PHONE_US,
					defaultCountryCode: "DE",
				},
			);
			assert.equal(foreignPhoneMismatch.status, "pending_review");
			assert.notEqual(foreignPhoneMismatch.matchMethod, "phone_and_fio_match");
		});
	});

	describe("4. ROT-AUDIT43-04 — docTypeCode consolidation (no silent '21' coercion)", () => {
		it("parses explicit and recognizable codes, rejects unknown/ambiguous docs", () => {
			assert.deepEqual(parseIdentityDocString("AA 123456", "10"), {
				docTypeCode: "10",
				seriesAndNumber: "AA 123456",
			});
			assert.deepEqual(parseIdentityDocString("ВНЖ 82 1234567"), {
				docTypeCode: "12",
				seriesAndNumber: "ВНЖ 82 1234567",
			});
			assert.deepEqual(parseIdentityDocString("4510 123456"), {
				docTypeCode: "21",
				seriesAndNumber: "4510 123456",
			});
			assert.deepEqual(parseIdentityDocString("4510123456"), {
				docTypeCode: "21",
				seriesAndNumber: "4510123456",
			});
			assert.equal(parseIdentityDocString("UNCLASSIFIED-999"), undefined);
			assert.equal(parseIdentityDocString("4510 123456", "99"), undefined);
			assert.equal(
				readExplicitIdentityDocTypeCode({ identityDocumentType: "10" }, [
					"identityDocumentType",
					"docTypeCode",
				]),
				"10",
			);

			assert.throws(
				() =>
					buildFnsPayloadForSubmission({
						certificateNumber: "1",
						issuedDateIso: "2026-05-01",
						taxYear: 2026,
						taxInspectionCode: "7701",
						certificateKind: "1",
						correctionNumber: 0,
						clinicProfile: {
							clinicName: "Тест Клиника",
							legalName: "ООО Тест Клиника",
							inn: "7707083893",
							kpp: "770701001",
							ogrn: "1027700132195",
							signatoryName: "Иванов Иван Иванович",
							medicalLicenseNumber: "Л041-01137-77/00000001",
							medicalLicenseIssuedAt: "2024-01-10",
							timezone: "Europe/Moscow",
						},
						payerFullName: "Петров Алексей Иванович",
						payerInn: null,
						payerBirthDate: "1982-01-15",
						payerIdentityDocument: "DOC-AMBIGUOUS-XYZ",
						patientKinshipCode: "1",
						patientFullName: "Петров Алексей Иванович",
						patientBirthDate: "1982-01-15",
						patientInn: null,
						patientIdentityDocument: null,
						code1Kopecks: 100_000,
						code2Kopecks: 0,
					}),
				(err: unknown) =>
					err instanceof MedLegalDomainError &&
					err.statusCode === 409 &&
					err.code === "AmbiguousIdentityDocumentType",
			);
		});

		it("familyFnsTaxService throws 422 on ambiguous doc and preserves explicit code 10", async () => {
			await withFixtureTenant(ORG_RU, async (tx) => {
				await tx.insert(payments).values({
					id: fixtureUuid(NS, 40),
					organizationId: ORG_RU,
					patientId: PAT_FAM_FOREIGN,
					amountKopecks: 500_000n,
					status: "paid",
					method: "card",
					taxDeductionCode: "1",
					paidAt: new Date("2026-06-01T10:00:00Z"),
				});
				await tx.insert(payments).values({
					id: fixtureUuid(NS, 41),
					organizationId: ORG_RU,
					patientId: PAT_FAM_HEAD,
					amountKopecks: 300_000n,
					status: "paid",
					method: "card",
					taxDeductionCode: "1",
					paidAt: new Date("2026-06-02T10:00:00Z"),
				});
			});

			await assert.rejects(
				() =>
					generateFnsTaxCertificatesForFamilyLogic({
						organizationId: ORG_RU,
						familyGroupId: FAM_ID,
						taxYear: "2026",
						clinic: {
							name: "ООО Тест Клиника",
							inn: "7707083893",
							kpp: "770701001",
							ogrn: "1027700132195",
						},
						signatory: {
							signatoryRole: "1",
							fullName: { family: "Иванов", given: "Иван" },
						},
					}),
				(err: unknown) =>
					err instanceof Error &&
					"code" in err &&
					err.code === "AMBIGUOUS_IDENTITY_DOCUMENT_TYPE",
			);

			// Clear ambiguous doc on child and confirm parent's explicit code 10 passes through
			await withFixtureTenant(ORG_RU, async (tx) => {
				await tx
					.update(patients)
					.set({ administrativeProfile: { identityDocument: null } })
					.where(eq(patients.id, PAT_FAM_FOREIGN));
			});

			const certs = await generateFnsTaxCertificatesForFamilyLogic({
				organizationId: ORG_RU,
				familyGroupId: FAM_ID,
				taxYear: "2026",
				clinic: {
					name: "ООО Тест Клиника",
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
				},
				signatory: {
					signatoryRole: "1",
					fullName: { family: "Иванов", given: "Иван" },
				},
			});
			assert.equal(certs.length, 2);
			for (const cert of certs) {
				assert.ok(cert.xmlPayload.includes('КодВидДок="10"'));
				assert.ok(!cert.xmlPayload.includes('КодВидДок="21"'));
			}
		});
	});
});

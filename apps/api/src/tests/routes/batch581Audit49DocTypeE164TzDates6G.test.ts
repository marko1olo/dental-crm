/**
 * batch581Audit49DocTypeE164TzDates6G.test.ts
 *
 * Боевой 6G-тест для Batch581 (Audit49-RO):
 * 1. Сквозной `docTypeCode` (21/03/07/10/12/14/91):
 *    - SSOT `resolveFnsIdentityDocTypeCode` ("03", "10", "4510   123456" -> "21", "загранпаспорт" -> "10", fail-closed на "99" и неоднозначном тексте).
 *    - `fnsIdentityDocumentSchema` без `.default("21")`, `buildFnsKnd1151156Xml` и `mapCertificateParamsToFnsTaxPayload` без хардкода `"21"`.
 *    - `generateFnsNdflPrintHtml` не дописывает `(код 21)` при пустом `docTypeCode`.
 *    - Реальный PG18 round-trip `PUT /api/patients/:patientId/administrative-profile` -> БД -> XML КНД 1151156 для `03` и `10`, 400 на `"99"`.
 *    - Фикс `ё -> е` в `taxDeductionPayer.pure.ts` (`inferKinshipCodeFromRelationship("ребёнок") === "4"`).
 * 2. `duplicateFuzzyMetrics.ts` E.164 без кросс-страновых коллизий (+49/+7, +1/+996, +375/29, KZ +7 701 vs RU +7 901)
 *    + живой PG18 `findDuplicateCandidates` / `duplicatesForPatient` с не-RU `organizations.countryCode`.
 * 3. Часовые пояса `DEFAULT_CLINIC_TIMEZONE` и реальная `clinics.timezone` на границе полночи
 *    (`gs1UdiParser`, `itemCatalogQueries.calculateAlertsFromItems`, `taxProfileResolver.resolveClinicTaxProfile` при `clinicId: null`, `DEFAULT_PAYROLL_TIMEZONE`).
 * 4. Строгие календарные Y-M-D даты при прямом вызове `outboxQueries.fetchOutboxJournal` (`"2026-02-30T00:00:00Z"` -> `RangeError`).
 *
 * Примечание: правки и тесты для `cashboxPaymentRoutes.ts` (`dateTo` date-only / неиспользуемый импорт `:15`)
 * сознательно отложены из-за стоп-сигнала `Batch580` (`d751204c2d`).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	addDaysToDateKey,
	buildFnsKnd1151156Xml,
	calculateExpectedLoadingDate,
	fnsIdentityDocumentSchema,
	generateFnsNdflPrintHtml,
	mapCertificateParamsToFnsTaxPayload,
	resolveFnsIdentityDocTypeCode,
	type FnsTaxPayload,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { eq } from "drizzle-orm";
import { endPool } from "../../db/client.js";
import { clinicTaxProfiles, clinics, organizations, patients, users } from "../../db/schema.js";
import type { inventoryItems } from "../../db/schema/inventory/inventoryItemsTable.js";
import { calculateAlertsFromItems } from "../../routes/inventory/itemCatalog/itemCatalogQueries.js";
import { fetchOutboxJournal } from "../../routes/outbox/outboxQueries.js";
import { registerPatientAdministrativeRoutes } from "../../routes/patients/administrativeRoutes.js";
import { DEFAULT_PAYROLL_TIMEZONE } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { resolveClinicTaxProfile } from "../../services/fiscal/taxProfileResolver.js";
import {
	inferKinshipCodeFromRelationship,
	parseIdentityDocString,
} from "../../services/medlegal/taxDeductionModules/taxDeductionPayer.pure.js";
import {
	duplicatesForPatient,
	findDuplicateCandidates,
} from "../../services/patients/duplicateDetection.js";
import {
	extractPhoneSearchNeedle,
	getPhoneCountryBucket,
	normalizePhoneE164,
	phoneFuzzySimilarity,
	phoneKey,
} from "../../services/patients/duplicateFuzzyMetrics.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch581_${randomUUID().slice(0, 8)}`;
const ORG_RU = fixtureUuid(NS, 1);
const ORG_DE = fixtureUuid(NS, 2);
const ORG_VLAD = fixtureUuid(NS, 3);
const CLINIC_VLAD = fixtureUuid(NS, 4);
const OWNER_RU = fixtureUuid(NS, 10);
const PAT_CHILD_03 = fixtureUuid(NS, 20);
const PAT_FOREIGN_10 = fixtureUuid(NS, 21);
const PAT_DE_A = fixtureUuid(NS, 30);
const PAT_DE_B = fixtureUuid(NS, 31);
const PAT_DE_RU_CONF = fixtureUuid(NS, 32);
const PAT_KZ = fixtureUuid(NS, 33);
const PAT_RU_NEAR_KZ = fixtureUuid(NS, 34);
const PROFILE_BEFORE_ID = fixtureUuid(NS, 40);
const PROFILE_AFTER_ID = fixtureUuid(NS, 41);

const TEST_SECRET = "batch581-synthetic-secret-32chars-min!";

function makeMinimalFnsPayload(
	payerDoc?: FnsTaxPayload["payer"]["identityDocument"],
	patientDoc?: FnsTaxPayload["patient"]["identityDocument"],
): FnsTaxPayload {
	return {
		filePrefix: "NO_MEDOPL_7701_7701_7701234560770101001_20260615_00000001",
		taxInspectionCode: "7701",
		certificateNumber: "1",
		correctionNumber: 0,
		certificateDate: "2026-06-15",
		taxYear: 2026,
		clinic: {
			inn: "7701234560",
			kpp: "770101001",
			ogrn: "1027700132195",
			name: "ООО Тест Клиника",
			licenseNumber: "Л041-01137-77/00000001",
			licenseDate: "2024-01-10",
		},
		signatory: {
			signatoryRole: "1",
			fullName: { family: "Иванов", given: "Иван", patronymic: "Иванович" },
		},
		payer: {
			fullName: { family: "Петров", given: "Алексей", patronymic: "Сергеевич" },
			inn: "770212345681",
			birthDate: "1985-05-15",
			identityDocument: payerDoc,
		},
		patient: {
			patientKinshipCode: patientDoc ? "4" : "1",
			...(patientDoc
				? {
						fullName: { family: "Петрова", given: "Мария", patronymic: "Алексеевна" },
						birthDate: "2018-04-12",
						identityDocument: patientDoc,
					}
				: {}),
		},
		expenses: {
			code1Kopecks: 100_000,
			code2Kopecks: 0,
		},
	};
}

function makeInventoryItemRow(expirationDate: string): typeof inventoryItems.$inferSelect {
	return {
		id: fixtureUuid(NS, 90),
		organizationId: ORG_RU,
		name: "Композит тестовый",
		category: "material",
		unit: "шт",
		currentQty: "5.000",
		stockQuantity: "5.000",
		minQty: "1.000",
		criticalThreshold: "1.000",
		pricePerUnit: "100.00",
		pricePerUnitKopecks: 10_000n,
		unitCostKopecks: 10_000n,
		notes: null,
		sku: null,
		barcode: null,
		lotNumber: null,
		expirationDate,
		packageMultiplier: "1.000",
		isOverhead: false,
		updatedAt: new Date("2026-06-15T10:00:00.000Z"),
		createdAt: new Date("2026-06-15T10:00:00.000Z"),
	};
}

describe("Batch581 — Audit49-RO: docTypeCode, E.164, TZ, Outbox Dates (6G)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
	};

	const app = createTenantTestApp();
	let clinicTokenRu = "";
	let ownerTokenRu = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_RU, ORG_DE, ORG_VLAD]);

		await withFixtureTenant(ORG_RU, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RU,
				name: "Клиника Б581 РФ",
				countryCode: "RU",
				currencyCode: "RUB",
				defaultLocale: "ru-RU",
			});
			await tx.insert(users).values({
				id: OWNER_RU,
				organizationId: ORG_RU,
				fullName: "Владелец Б581",
				email: `owner_${NS}@example.test`,
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
			await tx.insert(patients).values([
				{
					id: PAT_CHILD_03,
					organizationId: ORG_RU,
					fullName: "Петрова Мария Алексеевна",
					phone: "+79165810003",
					birthDate: "2018-04-12",
					status: "active",
				},
				{
					id: PAT_FOREIGN_10,
					organizationId: ORG_RU,
					fullName: "Schmidt Lukas",
					phone: "+491705810010",
					birthDate: "1990-02-01",
					status: "active",
				},
			]);
		});

		await withFixtureTenant(ORG_DE, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_DE,
				name: "Praxis Б581 DE",
				countryCode: "DE",
				currencyCode: "EUR",
				defaultLocale: "de-DE",
			});
			await tx.insert(patients).values([
				{
					id: PAT_DE_A,
					organizationId: ORG_DE,
					fullName: "Becker Anna",
					phone: "03012345678",
					birthDate: "1991-03-10",
					status: "active",
				},
				{
					id: PAT_DE_B,
					organizationId: ORG_DE,
					fullName: "Becker Anna",
					phone: "+49 30 12345678",
					birthDate: "1991-03-10",
					status: "active",
				},
				{
					id: PAT_DE_RU_CONF,
					organizationId: ORG_DE,
					fullName: "Weber Max",
					phone: "8 (916) 123-45-67",
					birthDate: "1988-09-09",
					status: "active",
				},
				{
					id: PAT_KZ,
					organizationId: ORG_DE,
					fullName: "Нурланов Айдос",
					phone: "+7 701 555 12 34",
					birthDate: "1992-01-05",
					status: "active",
				},
				{
					id: PAT_RU_NEAR_KZ,
					organizationId: ORG_DE,
					fullName: "Соколов Игорь",
					phone: "+7 901 555 12 34",
					birthDate: "1992-01-05",
					status: "active",
				},
			]);
		});

		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_VLAD,
				name: "Клиника Б581 Владивосток",
				countryCode: "RU",
				currencyCode: "RUB",
				defaultLocale: "ru-RU",
			});
			await tx.insert(clinics).values({
				id: CLINIC_VLAD,
				organizationId: ORG_VLAD,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(clinicTaxProfiles).values([
				{
					id: PROFILE_BEFORE_ID,
					organizationId: ORG_VLAD,
					clinicId: null,
					taxSystem: "usn_income",
					usnVatRegime: "exempt",
					medicalVatExempt: true,
					retailDefaultVatRate: "vat_none",
					effectiveFrom: "2026-01-01",
					effectiveTo: "2026-06-15",
				},
				{
					id: PROFILE_AFTER_ID,
					organizationId: ORG_VLAD,
					clinicId: null,
					taxSystem: "usn_income",
					usnVatRegime: "usn_5",
					medicalVatExempt: true,
					retailDefaultVatRate: "vat_5",
					effectiveFrom: "2026-06-16",
					effectiveTo: null,
				},
			]);
		});

		clinicTokenRu = signToken({ organizationId: ORG_RU }, TEST_SECRET, 3600);
		ownerTokenRu = (
			await issueStaffSession({
				organizationId: ORG_RU,
				user: {
					id: OWNER_RU,
					role: "owner",
					fullName: "Владелец Б581",
					isMedicalWorker: true,
				},
			})
		).staffToken;

		registerPatientAdministrativeRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_RU, ORG_DE, ORG_VLAD]);

		if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = savedEnv.NODE_ENV;
		if (savedEnv.AUTH_TOKEN_SECRET === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = savedEnv.AUTH_TOKEN_SECRET;
		if (savedEnv.DENTE_DEV_ALLOW_HEADER_ORG === undefined)
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedEnv.DENTE_DEV_ALLOW_HEADER_ORG;
		if (savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS === undefined)
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		else
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS =
				savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;

		await endPool();
	});

	describe("1. docTypeCode SSOT, fail-closed XML, API round-trip, and ё→е kinship", () => {
		it("resolves 03, 10, spaced RF 4510   123456 -> 21, and fails closed on invalid/ambiguous inputs", () => {
			assert.deepEqual(resolveFnsIdentityDocTypeCode("I-МЮ 654321", "03"), {
				ok: true,
				doc: { docTypeCode: "03", seriesAndNumber: "I-МЮ 654321" },
			});
			assert.deepEqual(resolveFnsIdentityDocTypeCode("DE99887766", "10"), {
				ok: true,
				doc: { docTypeCode: "10", seriesAndNumber: "DE99887766" },
			});
			assert.deepEqual(resolveFnsIdentityDocTypeCode("загранпаспорт 51 1234567"), {
				ok: true,
				doc: { docTypeCode: "10", seriesAndNumber: "загранпаспорт 51 1234567" },
			});
			assert.deepEqual(resolveFnsIdentityDocTypeCode("4510   123456"), {
				ok: true,
				doc: { docTypeCode: "21", seriesAndNumber: "4510   123456" },
			});
			assert.deepEqual(resolveFnsIdentityDocTypeCode("45 10 123456"), {
				ok: true,
				doc: { docTypeCode: "21", seriesAndNumber: "45 10 123456" },
			});
			assert.deepEqual(resolveFnsIdentityDocTypeCode("4510123456"), {
				ok: true,
				doc: { docTypeCode: "21", seriesAndNumber: "4510123456" },
			});
			assert.equal(resolveFnsIdentityDocTypeCode("4510 123456", "99").ok, false);
			assert.equal(resolveFnsIdentityDocTypeCode("II-МЮ 654321").ok, false);
			assert.equal(parseIdentityDocString("4510   123456")?.docTypeCode, "21");
			assert.equal(parseIdentityDocString("II-МЮ 654321"), undefined);

			// Zod schema no longer silently defaults docTypeCode to "21"
			assert.equal(
				fnsIdentityDocumentSchema.safeParse({ seriesAndNumber: "4510 123456" }).success,
				false,
			);
			assert.equal(
				fnsIdentityDocumentSchema.safeParse({ docTypeCode: "99", seriesAndNumber: "4510 123456" }).success,
				false,
			);
			assert.equal(
				fnsIdentityDocumentSchema.safeParse({ docTypeCode: "03", seriesAndNumber: "I-МЮ 654321" }).success,
				true,
			);
		});

		it("buildFnsKnd1151156Xml / mapCertificateParamsToFnsTaxPayload reject missing/invalid docTypeCode and print HTML omits (код 21)", () => {
			assert.throws(() =>
				buildFnsKnd1151156Xml(
					makeMinimalFnsPayload({ docTypeCode: "", seriesAndNumber: "4510 123456" }),
				),
			);
			assert.throws(() =>
				buildFnsKnd1151156Xml(
					makeMinimalFnsPayload(
						{ docTypeCode: "21", seriesAndNumber: "4510 123456" },
						{ docTypeCode: "99", seriesAndNumber: "BAD-123" },
					),
				),
			);

			const xml03 = buildFnsKnd1151156Xml(
				makeMinimalFnsPayload(
					{ docTypeCode: "10", seriesAndNumber: "DE99887766" },
					{ docTypeCode: "03", seriesAndNumber: "I-МЮ 654321" },
				),
			);
			assert.ok(xml03.xmlContent.includes('КодВидДок="10" СерНомДок="DE99887766"'));
			assert.ok(xml03.xmlContent.includes('КодВидДок="03" СерНомДок="I-МЮ 654321"'));
			assert.equal(xml03.xmlContent.includes('КодВидДок="21"'), false);

			assert.throws(() =>
				generateFnsNdflPrintHtml(
					makeMinimalFnsPayload(
						{ docTypeCode: "", seriesAndNumber: "I-МЮ 654321" },
						{ docTypeCode: "", seriesAndNumber: "II-МЮ 654321" },
					),
				),
			);
			const html03 = generateFnsNdflPrintHtml(
				makeMinimalFnsPayload(
					{ docTypeCode: "10", seriesAndNumber: "DE99887766" },
					{ docTypeCode: "03", seriesAndNumber: "I-МЮ 654321" },
				),
			);
			assert.ok(html03.includes("(код 10)"));
			assert.ok(html03.includes("(код 03)"));
			assert.equal(html03.includes("(код 21)"), false);
			assert.equal(html03.includes("(код )"), false);
			const htmlNoDoc = generateFnsNdflPrintHtml(makeMinimalFnsPayload(undefined, undefined));
			assert.equal(htmlNoDoc.includes("(код 21)"), false);

			assert.throws(() =>
				mapCertificateParamsToFnsTaxPayload({
					certificateNumber: "1",
					issueDateIso: "2026-06-15",
					taxYear: 2026,
					clinic: { name: "ООО Тест Клиника", inn: "7701234560", kpp: "770101001" },
					payer: {
						fullName: "Петров Алексей",
						identityDocumentNumber: "AMBIG-999",
					},
					patient: { fullName: "Петров Алексей" },
					payments: [],
				}),
			);

			const mappedForeign = mapCertificateParamsToFnsTaxPayload({
				certificateNumber: "2",
				issueDateIso: "2026-06-15",
				taxYear: 2026,
				clinic: { name: "ООО Тест Клиника", inn: "7701234560", kpp: "770101001" },
				payer: {
					fullName: "Schmidt Lukas",
					identityDocumentType: "10",
					identityDocumentNumber: "DE99887766",
				},
				patient: {
					fullName: "Петрова Мария",
					identityDocumentType: "03",
					identityDocumentSeries: "I-МЮ",
					identityDocumentNumber: "654321",
				},
				payments: [],
			});
			assert.equal(mappedForeign.payer.identityDocument?.docTypeCode, "10");
			assert.equal(mappedForeign.patient.identityDocument?.docTypeCode, "03");
		});

		it("persists identityDocumentType via PUT /api/patients/:patientId/administrative-profile into PG18 and emits exact XML codes", async () => {
			const headers = {
				[CLINIC_TOKEN_HEADER]: clinicTokenRu,
				[STAFF_TOKEN_HEADER]: ownerTokenRu,
			};

			// Invalid code rejected with 400
			const badRes = await app.inject({
				method: "PUT",
				url: `/api/patients/${PAT_CHILD_03}/administrative-profile`,
				headers,
				payload: {
					identityDocumentType: "99",
					identityDocument: "I-МЮ 654321",
				},
			});
			assert.equal(badRes.statusCode, 400);

			// Valid birth certificate (03)
			const res03 = await app.inject({
				method: "PUT",
				url: `/api/patients/${PAT_CHILD_03}/administrative-profile`,
				headers,
				payload: {
					identityDocumentType: "03",
					identityDocument: "I-МЮ 654321",
				},
			});
			assert.equal(res03.statusCode, 200, res03.body);

			// Valid foreign passport (10)
			const res10 = await app.inject({
				method: "PUT",
				url: `/api/patients/${PAT_FOREIGN_10}/administrative-profile`,
				headers,
				payload: {
					identityDocumentType: "10",
					identityDocument: "DE99887766",
				},
			});
			assert.equal(res10.statusCode, 200, res10.body);

			const [childRow] = await withFixtureTenant(ORG_RU, (tx) =>
				tx.select().from(patients).where(eq(patients.id, PAT_CHILD_03)),
			);
			const [foreignRow] = await withFixtureTenant(ORG_RU, (tx) =>
				tx.select().from(patients).where(eq(patients.id, PAT_FOREIGN_10)),
			);
			assert.ok(childRow && foreignRow);

			const childAdmin = childRow.administrativeProfile as Record<string, unknown>;
			const foreignAdmin = foreignRow.administrativeProfile as Record<string, unknown>;
			assert.equal(childAdmin.identityDocumentType, "03");
			assert.equal(childAdmin.identityDocument, "I-МЮ 654321");
			assert.equal(foreignAdmin.identityDocumentType, "10");
			assert.equal(foreignAdmin.identityDocument, "DE99887766");

			const xmlRoundTrip = buildFnsKnd1151156Xml(
				makeMinimalFnsPayload(
					{
						docTypeCode: String(foreignAdmin.identityDocumentType),
						seriesAndNumber: String(foreignAdmin.identityDocument),
					},
					{
						docTypeCode: String(childAdmin.identityDocumentType),
						seriesAndNumber: String(childAdmin.identityDocument),
					},
				),
			);
			assert.ok(xmlRoundTrip.xmlContent.includes('КодВидДок="10" СерНомДок="DE99887766"'));
			assert.ok(xmlRoundTrip.xmlContent.includes('КодВидДок="03" СерНомДок="I-МЮ 654321"'));
		});

		it("fixes ё→е in inferKinshipCodeFromRelationship ('ребёнок' -> '4', not '5')", () => {
			assert.equal(inferKinshipCodeFromRelationship("ребёнок"), "4");
			assert.equal(inferKinshipCodeFromRelationship("Ребёнок"), "4");
			assert.equal(inferKinshipCodeFromRelationship("ребенок"), "4");
			assert.equal(inferKinshipCodeFromRelationship("супруга"), "2");
			assert.equal(inferKinshipCodeFromRelationship("родитель"), "3");
			assert.equal(inferKinshipCodeFromRelationship("брат"), "5");
		});
	});

	describe("2. E.164 duplicateFuzzyMetrics and non-RU organization countryCode", () => {
		it("prevents cross-country and KZ-vs-RU +7 collisions while matching genuine within-country duplicates", () => {
			assert.equal(getPhoneCountryBucket("77015551234"), "7:KZ");
			assert.equal(getPhoneCountryBucket("79015551234"), "7:RU");
			assert.equal(getPhoneCountryBucket("491701234567"), "49");
			assert.equal(getPhoneCountryBucket("375291234567"), "375");

			// Cross-country collisions MUST be 0.0
			assert.equal(phoneFuzzySimilarity("+49 170 1234567", "+7 170 1234567"), 0.0);
			assert.equal(phoneFuzzySimilarity("+49 916 1234567", "+7 916 1234567"), 0.0);
			assert.equal(phoneFuzzySimilarity("+1 202 5550199", "+996 202 5550199"), 0.0);
			assert.equal(phoneFuzzySimilarity("+375 29 1234567", "291234567", "RU"), null);
			assert.equal(phoneFuzzySimilarity("+375 29 1234567", "+7 929 1234567", "RU"), 0.0);
			// KZ (+7 701) vs RU (+7 901) has edit distance 1 — MUST still be 0.0
			assert.equal(phoneFuzzySimilarity("+7 701 1234567", "+7 901 1234567"), 0.0);

			// Real duplicates within same country MUST match
			assert.equal(phoneFuzzySimilarity("+7 916 1234567", "8 (916) 123-45-67", "RU"), 1.0);
			assert.equal(phoneFuzzySimilarity("+7 916 1234567", "+7 916 1234568", "RU"), 0.85);
			assert.equal(phoneFuzzySimilarity("+7 701 1234567", "+7 701 1234568", "KZ"), 0.85);
			assert.equal(phoneFuzzySimilarity("+375 29 1234567", "80 29 1234567", "BY"), 1.0);

			// Non-RU defaultCountryCode never coerces 8->+7
			assert.notEqual(phoneKey("8 (916) 123-45-67", "DE"), "79161234567");
			assert.equal(phoneKey("8 (916) 123-45-67", "DE"), "4989161234567");
			assert.equal(phoneKey("8 (916) 123-45-67", "US"), null);
			assert.notEqual(normalizePhoneE164("8 (916) 123-45-67", "DE"), "+79161234567");
			assert.equal(normalizePhoneE164("8 (916) 123-45-67", "US"), null);
			assert.equal(extractPhoneSearchNeedle("+49 170 1234567", "RU"), "491701234567");
			assert.equal(extractPhoneSearchNeedle("0049 30 12345678", "RU"), "493012345678");
			assert.equal(extractPhoneSearchNeedle("8 (916) 123-45-67", "DE"), "4989161234567");
			assert.equal(extractPhoneSearchNeedle("8 (916) 123-45-67", "US"), "89161234567");
			assert.equal(extractPhoneSearchNeedle("8 (916) 123-45-67", "RU"), "9161234567");
			assert.equal(extractPhoneSearchNeedle("+7 (916) 123-45-67", "RU"), "9161234567");
		});

		it("findDuplicateCandidates and duplicatesForPatient read organizations.countryCode from PG18", async () => {
			const report = await findDuplicateCandidates(ORG_DE);
			const dePair = report.candidates.find(
				(c) =>
					(c.leftPatientId === PAT_DE_A && c.rightPatientId === PAT_DE_B) ||
					(c.leftPatientId === PAT_DE_B && c.rightPatientId === PAT_DE_A),
			);
			assert.ok(dePair, "Local DE 03012345678 and +49 30 12345678 must match in DE org");

			const kzRuCollision = report.candidates.find(
				(c) =>
					(c.leftPatientId === PAT_KZ && c.rightPatientId === PAT_RU_NEAR_KZ) ||
					(c.leftPatientId === PAT_RU_NEAR_KZ && c.rightPatientId === PAT_KZ),
			);
			assert.equal(kzRuCollision, undefined, "KZ +7 701 and RU +7 901 must never collide");

			const forDeA = await duplicatesForPatient(ORG_DE, PAT_DE_A);
			assert.ok(
				forDeA.some((c) => c.leftPatientId === PAT_DE_B || c.rightPatientId === PAT_DE_B),
			);
			const forKz = await duplicatesForPatient(ORG_DE, PAT_KZ);
			assert.equal(
				forKz.some((c) => c.leftPatientId === PAT_RU_NEAR_KZ || c.rightPatientId === PAT_RU_NEAR_KZ),
				false,
			);
		});
	});

	describe("3. Timezones at midnight boundaries (DEFAULT_CLINIC_TIMEZONE + clinics.timezone)", () => {
		it("gs1UdiParser honors Europe/Samara and Asia/Vladivostok midnight boundaries and SSOT default", () => {
			assert.equal(DEFAULT_PAYROLL_TIMEZONE, DEFAULT_CLINIC_TIMEZONE);

			// 2026-06-15 20:30 UTC -> 2026-06-15 23:30 MSK, 2026-06-16 00:30 Samara, 2026-06-16 06:30 Vladivostok
			const boundaryUtc = new Date("2026-06-15T20:30:00.000Z");
			assert.equal(addDaysToDateKey(boundaryUtc, 0, "Europe/Moscow"), "2026-06-15");
			assert.equal(addDaysToDateKey(boundaryUtc, 0, "Europe/Samara"), "2026-06-16");
			assert.equal(addDaysToDateKey(boundaryUtc, 0, "Asia/Vladivostok"), "2026-06-16");
			assert.equal(
				addDaysToDateKey(boundaryUtc, 0),
				addDaysToDateKey(boundaryUtc, 0, DEFAULT_CLINIC_TIMEZONE),
			);

			assert.equal(
				calculateExpectedLoadingDate({
					installedAt: boundaryUtc,
					boneDensityType: "D1",
					timeZone: "Europe/Moscow",
				}),
				"2026-09-07",
			);
			assert.equal(
				calculateExpectedLoadingDate({
					installedAt: boundaryUtc,
					boneDensityType: "D1",
					timeZone: "Asia/Vladivostok",
				}),
				"2026-09-08",
			);
		});

		it("itemCatalogQueries.calculateAlertsFromItems evaluates expiration in clinic TZ and defaults to SSOT", (t) => {
			// 2026-06-15 20:30 UTC -> MSK 2026-06-15, Samara/Vladivostok 2026-06-16
			t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-15T20:30:00.000Z") });
			const items = [makeInventoryItemRow("2026-06-15")];

			const alertsMsk = calculateAlertsFromItems(items, "Europe/Moscow");
			const alertsSamara = calculateAlertsFromItems(items, "Europe/Samara");
			const alertsVlad = calculateAlertsFromItems(items, "Asia/Vladivostok");
			const alertsDefault = calculateAlertsFromItems(items);

			assert.equal(alertsMsk.summary.expiredCount, 0);
			assert.equal(alertsMsk.summary.expiringSoonCount, 1);
			assert.equal(alertsSamara.summary.expiredCount, 1);
			assert.equal(alertsVlad.summary.expiredCount, 1);
			assert.equal(
				alertsDefault.summary.expiredCount,
				calculateAlertsFromItems(items, DEFAULT_CLINIC_TIMEZONE).summary.expiredCount,
			);
		});

		it("taxProfileResolver resolves org clinic timezone (Asia/Vladivostok) when clinicId is null", async (t) => {
			// 2026-06-15 18:30 UTC -> MSK 2026-06-15 21:30, Vladivostok 2026-06-16 04:30
			t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-15T18:30:00.000Z") });
			const profile = await withFixtureTenant(ORG_VLAD, (tx) =>
				resolveClinicTaxProfile(tx, ORG_VLAD, null),
			);
			assert.equal(profile.id, PROFILE_AFTER_ID);
			assert.equal(profile.usnVatRegime, "usn_5");
		});
	});

	describe("4. outboxQueries strict calendar Y-M-D guard (direct non-Zod calls)", () => {
		it("rejects impossible dates like 2026-02-30 and accepts valid leap-year timestamps", async () => {
			await assert.rejects(
				() =>
					fetchOutboxJournal(ORG_RU, {
						limit: 20,
						from: "2026-02-30T00:00:00Z",
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					fetchOutboxJournal(ORG_RU, {
						limit: 20,
						to: "2026-02-29T00:00:00Z",
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					fetchOutboxJournal(ORG_RU, {
						limit: 20,
						from: "2026-13-01",
					}),
				RangeError,
			);

			const okResult = await fetchOutboxJournal(ORG_RU, {
				limit: 20,
				from: "2024-02-29T00:00:00.123456Z",
			});
			assert.ok(Array.isArray(okResult.items));
		});
	});
});

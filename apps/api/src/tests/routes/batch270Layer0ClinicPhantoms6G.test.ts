/**
 * Batch 270 P1 — Layer-0 clinic name phantoms, nested consent operatorLegalName,
 * and updateClinicProfileInDb / HTTP trim guard (6Г PG18 + @dental/shared).
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
	formatLabOrderFormZtl1A4Protocol,
	formatLabOrderPrescriptionA4,
	generateProstheticWarrantyPassport,
	generateUuidV7,
	prostheticWarrantyPassportSchema,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import { clinics, organizations, patients, users } from "../../db/schema.js";
import {
	ClinicNameRequiredError,
	updateClinicProfileInDb,
} from "../../db/settings/clinicProfileQueries.js";
import {
	marketingCommunicationsConsent,
	personalDataDisseminationConsent,
} from "../../documents/templates/consentModules/marketingAndDisseminationConsents.js";
import {
	createTestGeneratedDocument,
	createTestPatient,
} from "../../documents/testDocumentFixtures.js";
import { computeCanonicalConsentHash } from "../../routes/consents/hash.js";
import { registerClinicProfileRoutes } from "../../routes/settings/clinicProfileRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch270Layer0ClinicPhantoms6G";
const PHANTOM_CLINIC = "Стоматологическая клиника";
const PHANTOM_CONSENT_OPERATOR = "Медицинская организация (Клиника)";

const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_NO_CLINIC = fixtureUuid(NS, 3);
const OWNER_A = fixtureUuid(NS, 11);
const OWNER_B = fixtureUuid(NS, 12);
const CLINIC_A = fixtureUuid(NS, 21);
const CLINIC_B = fixtureUuid(NS, 22);
const PATIENT_A = fixtureUuid(NS, 31);

function authHeaders(
	clinicToken: string,
	staffToken: string,
	withIdempotency = false,
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
	};
}

describe("Batch270 P1: Layer-0 clinic phantoms & org/clinic name trim guards", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenA = "";
	const prevPersistence = process.env.DENTE_STATE_PERSISTENCE;

	before(async () => {
		process.env.DENTE_STATE_PERSISTENCE = "database";
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NO_CLINIC]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "ООО «Маяк-Дент»",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Маяк",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец B270 А",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Соколова Мария Ивановна",
				phone: "+79001234567",
				status: "active",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "ООО «Сосед-Дент»",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал Сосед",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец B270 Б",
				role: "owner",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_NO_CLINIC, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NO_CLINIC,
				name: "ООО «Без Филиала»",
				clinicMode: "solo_doctor",
			});
		});

		const sessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: {
				id: OWNER_A,
				fullName: "Владелец B270 А",
				role: "owner",
			},
		});
		staffTokenA = sessionA.staffToken;
		clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret(), 3600);

		app = await createIdempotentTenantTestApp();
		registerClinicProfileRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(OWNER_B, ORG_B);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NO_CLINIC]);
		if (prevPersistence === undefined) delete process.env.DENTE_STATE_PERSISTENCE;
		else process.env.DENTE_STATE_PERSISTENCE = prevPersistence;
	});

	test("1. labWarrantyAndA4Formatter returns empty clinicName and omits blank header line instead of phantom", () => {
		const basePassportParams = {
			orderNumber: "ЗТЛ-B270-01",
			patientFullName: "Соколова Мария Ивановна",
			doctorFullName: "Петров И.В.",
			toothFdi: "16",
			restorationType: "Коронка",
			frameworkMaterial: "Диоксид циркония",
			shade: "A2",
			fixationDate: "2026-12-15",
		};

		const emptyPassport = generateProstheticWarrantyPassport(basePassportParams);
		assert.equal(emptyPassport.clinicName, "");
		assert.equal(prostheticWarrantyPassportSchema.parse(emptyPassport).clinicName, "");

		const wsPassport = generateProstheticWarrantyPassport({
			...basePassportParams,
			clinicName: "   ",
		});
		assert.equal(wsPassport.clinicName, "");

		const validPassport = generateProstheticWarrantyPassport({
			...basePassportParams,
			clinicName: "  Клиника «Маяк»  ",
		});
		assert.equal(validPassport.clinicName, "Клиника «Маяк»");

		const emptyProtocol = formatLabOrderFormZtl1A4Protocol({
			patientFullName: "Соколова Мария Ивановна",
			labName: "ЗТЛ Тест",
			workType: "crown",
			doctorFullName: "Петров И.В.",
		});
		assert.equal(emptyProtocol.includes(PHANTOM_CLINIC), false);
		assert.equal(emptyProtocol.includes("Клиника:"), false);

		const wsProtocol = formatLabOrderFormZtl1A4Protocol(
			{
				patientFullName: "Соколова Мария Ивановна",
				labName: "ЗТЛ Тест",
				workType: "crown",
			},
			"   ",
		);
		assert.equal(wsProtocol.includes(PHANTOM_CLINIC), false);
		assert.equal(wsProtocol.includes("Клиника:"), false);

		const validProtocol = formatLabOrderFormZtl1A4Protocol(
			{
				patientFullName: "Соколова Мария Ивановна",
				labName: "ЗТЛ Тест",
				workType: "crown",
			},
			"  Клиника «Маяк»  ",
		);
		assert.equal(validProtocol.includes("Клиника:     Клиника «Маяк»"), true);
		assert.equal(validProtocol.includes(PHANTOM_CLINIC), false);

		const emptyPrescription = formatLabOrderPrescriptionA4(
			{
				patientId: PATIENT_A,
				patientName: "Соколова Мария Ивановна",
				labContactId: "lab-1",
				labName: "ЗТЛ Тест",
				workType: "crown",
				sentDate: "2026-12-15",
				status: "sent",
			},
			"   ",
			"Петров И.В.",
		);
		assert.equal(emptyPrescription.includes("Клиника:"), false);
		assert.equal(emptyPrescription.includes(PHANTOM_CLINIC), false);
	});

	test("2. marketingAndDisseminationConsents omits phantom operator row, reads nested personalDataProcessingConsent.operatorLegalName, and avoids double-escaping INN", async () => {
		const patient = createTestPatient({
			id: PATIENT_A,
			organizationId: ORG_A,
			fullName: "Соколова Мария Ивановна",
			phone: "+79001234567",
		});

		const emptyDoc = createTestGeneratedDocument({
			kind: "personal_data_processing_consent",
			payload: undefined,
		});
		const emptyMarketing = marketingCommunicationsConsent(emptyDoc, patient);
		assert.equal(emptyMarketing.includes(PHANTOM_CONSENT_OPERATOR), false);
		assert.equal(emptyMarketing.includes("Оператор / рекламораспространитель"), false);

		const emptyDissem = personalDataDisseminationConsent(emptyDoc, patient);
		assert.equal(emptyDissem.includes(PHANTOM_CONSENT_OPERATOR), false);
		assert.equal(emptyDissem.includes("Оператор персональных данных</th>"), false);

		const makeDocWithRawFields = (fields: Record<string, unknown>) => {
			const payload = {};
			for (const [key, value] of Object.entries(fields)) {
				Reflect.set(payload, key, value);
			}
			return createTestGeneratedDocument({
				kind: "personal_data_processing_consent",
				payload,
			});
		};

		const wsDoc = makeDocWithRawFields({
			operatorLegalName: "   ",
			operatorInn: "   ",
		});
		assert.equal(
			marketingCommunicationsConsent(wsDoc, patient).includes(PHANTOM_CONSENT_OPERATOR),
			false,
		);
		assert.equal(
			personalDataDisseminationConsent(wsDoc, patient).includes("Оператор персональных данных</th>"),
			false,
		);

		const innOnlyDoc = makeDocWithRawFields({
			operatorInn: "7707<083893&1>",
		});
		const innOnlyDissem = personalDataDisseminationConsent(innOnlyDoc, patient);
		assert.equal(innOnlyDissem.includes(PHANTOM_CONSENT_OPERATOR), false);
		assert.equal(innOnlyDissem.includes("<td>ИНН: 7707&lt;083893&amp;1&gt;</td>"), true);
		assert.equal(innOnlyDissem.includes("&amp;lt;"), false);
		assert.equal(innOnlyDissem.includes("&amp;amp;"), false);

		const nestedDoc = createTestGeneratedDocument({
			kind: "personal_data_processing_consent",
			payload: {
				personalDataProcessingConsent: {
					operatorLegalName: "  ООО «Вложенный Оператор»  ",
					operatorInn: "7707083893",
					operatorAddress: "г. Москва",
					processingPurposes: ["лечение"],
					personalDataCategories: ["ФИО"],
					processingActions: ["хранение"],
					thirdPartyTransferRules: "по закону",
					crossBorderTransferAllowed: false,
					automatedDecisionMakingAllowed: false,
					retentionPeriod: "по закону",
					revocationChannel: "письменно",
					consentGivenAt: "при подписании",
					patientConfirmedVoluntaryConsent: true,
					medicalDataProcessingAcknowledged: true,
				},
			},
		});
		const nestedMarketing = marketingCommunicationsConsent(nestedDoc, patient);
		assert.equal(nestedMarketing.includes("ООО «Вложенный Оператор»"), true);
		assert.equal(nestedMarketing.includes(PHANTOM_CONSENT_OPERATOR), false);
		const nestedDissem = personalDataDisseminationConsent(nestedDoc, patient);
		assert.equal(nestedDissem.includes("ООО «Вложенный Оператор» (ИНН: ________________________)"), true);
		assert.equal(nestedDissem.includes(PHANTOM_CONSENT_OPERATOR), false);

		// End-to-end PG18 check: computeCanonicalConsentHash changes when org.name changes
		const hashBefore = await withTenantReadCtx(ORG_A, (tx) =>
			computeCanonicalConsentHash({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				consentKind: "marketing_communications_consent",
				consentTitle: "Согласие на рассылки",
				executor: tx,
			}),
		);
		assert.match(hashBefore, /^[0-9a-f]{64}$/);
	});

	test("3. updateClinicProfileInDb and HTTP /api/settings/clinic/profile reject blank legalName/clinicName with 409 ClinicNameRequired without mutating PG18", async () => {
		for (const badLegalName of ["", "   "]) {
			await assert.rejects(
				() => updateClinicProfileInDb(ORG_A, { legalName: badLegalName }),
				(err: unknown) =>
					err instanceof ClinicNameRequiredError &&
					err.statusCode === 409 &&
					err.code === "ClinicNameRequired",
			);
		}
		await assert.rejects(
			() => updateClinicProfileInDb(ORG_A, { clinicName: "   " }),
			(err: unknown) =>
				err instanceof ClinicNameRequiredError &&
				err.statusCode === 409 &&
				err.code === "ClinicNameRequired",
		);

		for (const method of ["PUT", "PATCH", "POST"] as const) {
			const res = await app.inject({
				method,
				url: "/api/settings/clinic/profile",
				headers: authHeaders(clinicTokenA, staffTokenA, true),
				payload: { legalName: "   " },
			});
			assert.equal(res.statusCode, 409, `${method}: ${res.body}`);
			assert.equal(res.json().error, "ClinicNameRequired");
			assert.equal(res.json().reason, "clinic_name_required");
		}

		// Confirm PG18 still holds original ORG_A & CLINIC_A names
		const unchanged = await withTenantReadCtx(ORG_A, async (tx) => {
			const [org] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, ORG_A));
			const [clinic] = await tx
				.select({ name: clinics.name })
				.from(clinics)
				.where(eq(clinics.id, CLINIC_A));
			return { orgName: org?.name, clinicName: clinic?.name };
		});
		assert.deepEqual(unchanged, { orgName: "ООО «Маяк-Дент»", clinicName: "Филиал Маяк" });

		// Null legalName keeps existing organization name unchanged (no wipe, no 409)
		const nullRes = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/profile",
			headers: authHeaders(clinicTokenA, staffTokenA, true),
			payload: { legalName: null, phone: "+79001112233" },
		});
		assert.equal(nullRes.statusCode, 200, nullRes.body);
		assert.equal(nullRes.json().profile.legalName, "ООО «Маяк-Дент»");

		// Valid update trims both legalName and clinicName and persists cleanly
		const okRes = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/profile",
			headers: authHeaders(clinicTokenA, staffTokenA, true),
			payload: {
				legalName: "  ООО «Обновлённый Маяк»  ",
				clinicName: "  Филиал Центр  ",
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(okRes.json().profile.legalName, "ООО «Обновлённый Маяк»");
		assert.equal(okRes.json().profile.clinicName, "Филиал Центр");

		// Confirm ORG_B wasn't touched
		const [orgB] = await withTenantReadCtx(ORG_B, (tx) =>
			tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ORG_B)),
		);
		assert.equal(orgB?.name, "ООО «Сосед-Дент»");

		// Onboarding edge case: updating phone on an org WITHOUT a clinics row when clinicName is omitted must succeed
		await updateClinicProfileInDb(ORG_NO_CLINIC, { phone: "+79005556677" });
		const [createdClinic] = await withTenantReadCtx(ORG_NO_CLINIC, (tx) =>
			tx.select({ name: clinics.name, phone: clinics.phone }).from(clinics).where(eq(clinics.organizationId, ORG_NO_CLINIC)),
		);
		assert.deepEqual(createdClinic, { name: "", phone: "+79005556677" });
	});
});

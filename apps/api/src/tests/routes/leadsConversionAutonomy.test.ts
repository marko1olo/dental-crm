/**
 * leadsConversionAutonomy.test.ts
 *
 * MANDATE 8e (Doctor Autonomy) & MANDATE 8n (Solo Doctor / Small Clinic Scale Sovereignty)
 *
 * Tests autonomous conversion of CRM leads in /api/leads/:id/convert:
 * 1. Non-UUID doctorId/chairId rejected with 400; omitted values resolve active doctor/chair with 200 OK.
 * 2. Omitted doctorId and chairId resolve defaults and create appointment with 200 OK.
 * 3. Zero Dead-Ends: Solo clinic with 0 configured chairs creates appointment with nullable chairId.
 * 4. FORCE RLS & spoofed x-organization-id isolation proofs across CRM leads, patients, appointments, consents.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	clinics,
	crmLeads,
	organizations,
	patientCommunicationConsents,
	patients,
	users,
} from "../../db/schema.js";
import { registerLeadsRoutes } from "../../routes/leads.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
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
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "leadsConversionAutonomy";
const TEST_SECRET = "c".repeat(48);

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 3);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);

const LEAD_1_ID = fixtureUuid(NAMESPACE, 10);
const LEAD_2_ID = fixtureUuid(NAMESPACE, 11);
const LEAD_3_ID = fixtureUuid(NAMESPACE, 12);
const LEAD_4_ID = fixtureUuid(NAMESPACE, 13);
const LEAD_5_ID = fixtureUuid(NAMESPACE, 14);

describe("LEADS CONVERSION SOLO DOCTOR & FALLBACK AUTONOMY (MANDATES 8e & 8n)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicToken: string;
	let staffToken: string;
	let otherClinicToken: string;
	let otherStaffToken: string;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		app = createTenantTestApp();
		await registerLeadsRoutes(app);
		await app.ready();

		const secret = authTokenSecret();

		clinicToken = signToken(
			{
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				type: "clinic",
			},
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{
				organizationId: OTHER_ORG_ID,
				clinicId: OTHER_CLINIC_ID,
				type: "clinic",
			},
			secret,
			3600,
		);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Стоматология Соло Доктор",
			});

			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Кабинет врача",
			});

			await tx.insert(users).values({
				id: DOCTOR_USER_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Айболит Соло",
				role: "doctor",
				isActive: true,
			});

			await tx.insert(crmLeads).values([
				{
					id: LEAD_1_ID,
					organizationId: ORG_ID,
					name: "Иван Смирнов (Лид 1)",
					phone: "+79991112233",
					source: "yandex_direct",
					status: "new",
					notes: "Пациент с острой болью",
				},
				{
					id: LEAD_2_ID,
					organizationId: ORG_ID,
					name: "Ольга Кузнецова (Лид 2)",
					phone: "+79994445566",
					source: "vkontakte",
					status: "new",
					notes: "Консультация ортодонта",
				},
				{
					id: LEAD_3_ID,
					organizationId: ORG_ID,
					name: "Сергей Васильев (Лид 3)",
					phone: "+79997778899",
					source: "https://dente.ru/?utm_source=yandex&utm_medium=cpc&utm_campaign=implant_sale&utm_content=banner2&utm_term=zub",
					status: "new",
					notes: "Хочет имплантацию под ключ",
				},
				{
					id: LEAD_4_ID,
					organizationId: ORG_ID,
					name: "Марина Петрова (Лид 4)",
					phone: "+79998889900",
					source: "vk_target [utm_source=vk&utm_medium=target&utm_campaign=spring_smile]",
					status: "new",
					notes: "Установка виниров",
				},
				{
					id: LEAD_5_ID,
					organizationId: ORG_ID,
					name: "Анна Согласина (Лид 5)",
					phone: "+79990001122",
					source: "yandex_maps",
					status: "new",
					notes: "Согласие на рассылки",
				},
			]);
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: OTHER_ORG_ID,
				name: "Чужая клиника лидов",
			});
			await tx.insert(clinics).values({
				id: OTHER_CLINIC_ID,
				organizationId: OTHER_ORG_ID,
				name: "Чужой кабинет",
			});
			await tx.insert(users).values({
				id: OTHER_DOCTOR_ID,
				organizationId: OTHER_ORG_ID,
				fullName: "Врач Чужой Клиники",
				role: "doctor",
				isActive: true,
			});
		});

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_USER_ID,
					fullName: "Доктор Айболит Соло",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Врач Чужой Клиники",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	it(
		"[W16-BK-09] Rejects non-UUID doctorId/chairId with 400 and resolves active doctor/chair when omitted",
		async () => {
			const startIso = "2026-09-10T10:00:00.000Z";
			const endIso = "2026-09-10T11:00:00.000Z";

			const badDoctorRes = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_1_ID}/convert`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {
					appointmentStart: startIso,
					appointmentEnd: endIso,
					doctorId: "default-doctor",
					chairId: "default-chair",
				},
			});
			assert.equal(badDoctorRes.statusCode, 400, badDoctorRes.body);
			assert.equal(badDoctorRes.json().error, "DoctorIdInvalid");

			const badChairRes = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_1_ID}/convert`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {
					appointmentStart: startIso,
					appointmentEnd: endIso,
					doctorId: DOCTOR_USER_ID,
					chairId: "default-chair",
				},
			});
			assert.equal(badChairRes.statusCode, 400, badChairRes.body);
			assert.equal(badChairRes.json().error, "ChairIdInvalid");

			const response = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_1_ID}/convert`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {
					appointmentStart: startIso,
					appointmentEnd: endIso,
				},
			});

			assert.equal(response.statusCode, 200, response.body);
			const result = JSON.parse(response.body);

			assert.ok(result.patient, "Patient should be returned");
			assert.equal(result.patient.fullName, "Иван Смирнов (Лид 1)");
			assert.equal(result.patient.phone, "+79991112233");

			assert.ok(result.appointment, "Appointment should be returned");
			assert.equal(result.appointment.doctorUserId, DOCTOR_USER_ID);
			assert.equal(result.appointment.status, "planned");
			assert.equal(
				new Date(result.appointment.startsAt).toISOString(),
				startIso,
			);
			assert.equal(new Date(result.appointment.endsAt).toISOString(), endIso);

			await withFixtureTenant(ORG_ID, async (tx) => {
				const [updatedLead] = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_1_ID))
					.limit(1);
				assert.equal(updatedLead?.status, "consult_booked");
			});
		},
	);

	it(
		"Converting lead with omitted doctorId and chairId resolves defaults and creates appointment with 200 OK",
		async () => {
			const startIso = "2026-09-10T12:00:00.000Z";
			const endIso = "2026-09-10T13:00:00.000Z";

			const response = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_2_ID}/convert`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {
					appointmentStart: startIso,
					appointmentEnd: endIso,
				},
			});

			assert.equal(response.statusCode, 200, response.body);
			const result = JSON.parse(response.body);

			assert.ok(result.patient, "Patient should be returned");
			assert.equal(result.patient.fullName, "Ольга Кузнецова (Лид 2)");
			assert.equal(result.patient.phone, "+79994445566");

			assert.ok(result.appointment, "Appointment should be returned");
			assert.equal(result.appointment.doctorUserId, DOCTOR_USER_ID);
			assert.equal(result.appointment.status, "planned");
			assert.equal(
				new Date(result.appointment.startsAt).toISOString(),
				startIso,
			);
			assert.equal(new Date(result.appointment.endsAt).toISOString(), endIso);

			await withFixtureTenant(ORG_ID, async (tx) => {
				const [updatedLead] = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_2_ID))
					.limit(1);
				assert.equal(updatedLead?.status, "consult_booked");
			});
		},
	);

	it(
		"PATCH /api/leads/:id partially updates lead fields and status in PostgreSQL",
		async () => {
			const response = await app.inject({
				method: "PATCH",
				url: `/api/leads/${LEAD_1_ID}`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {
					name: "Иван Смирнов (Обновлен)",
					expectedRevenue: "45000.00",
					status: "showed_up",
					notes: "Пациент явился на консультацию",
				},
			});

			assert.equal(response.statusCode, 200, response.body);
			const result = JSON.parse(response.body);
			assert.equal(result.name, "Иван Смирнов (Обновлен)");
			assert.equal(result.status, "showed_up");
			assert.equal(Number(result.expectedRevenue), 45000);
			assert.equal(result.notes, "Пациент явился на консультацию");

			await withFixtureTenant(ORG_ID, async (tx) => {
				const [updatedLead] = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_1_ID))
					.limit(1);
				assert.equal(updatedLead?.name, "Иван Смирнов (Обновлен)");
				assert.equal(updatedLead?.status, "showed_up");
				assert.equal(Number(updatedLead?.expectedRevenue), 45000);
			});
		},
	);

	it(
		"Converting lead without appointment dates (mode: patient_only) creates patient card with UTM tags and updates lead status to 'converted' without appointment slot",
		async () => {
			const response = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_3_ID}/convert`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {
					comment: "Карта заведена без принудительной записи",
				},
			});

			assert.equal(response.statusCode, 200, response.body);
			const result = JSON.parse(response.body);

			assert.ok(result.patient, "Patient should be returned");
			assert.equal(result.patient.fullName, "Сергей Васильев (Лид 3)");
			assert.equal(result.patient.phone, "+79997778899");
			assert.equal(result.appointment, null, "Appointment must be null when dates omitted");

			const adminProfile = result.patient.administrativeProfile;
			assert.ok(adminProfile, "administrativeProfile should exist");
			assert.equal(adminProfile.utmSource, "yandex");
			assert.equal(adminProfile.utmMedium, "cpc");
			assert.equal(adminProfile.utmCampaign, "implant_sale");
			assert.equal(adminProfile.utmContent, "banner2");
			assert.equal(adminProfile.utmTerm, "zub");

			await withFixtureTenant(ORG_ID, async (tx) => {
				const [updatedLead] = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_3_ID))
					.limit(1);
				assert.equal(updatedLead?.status, "converted");
			});
		},
	);

	it(
		"Direct patient creation via /api/leads/:id/create-patient sets lead status to 'converted' and persists UTM parameters in patient administrativeProfile",
		async () => {
			const response = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_4_ID}/create-patient`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {},
			});

			assert.equal(response.statusCode, 201, response.body);
			const result = JSON.parse(response.body);

			assert.equal(result.success, true);
			assert.ok(result.patient, "Patient should be returned");
			assert.equal(result.patient.fullName, "Марина Петрова (Лид 4)");
			assert.equal(result.patient.phone, "+79998889900");

			const adminProfile = result.patient.administrativeProfile;
			assert.ok(adminProfile, "administrativeProfile should exist");
			assert.equal(adminProfile.utmSource, "vk");
			assert.equal(adminProfile.utmMedium, "target");
			assert.equal(adminProfile.utmCampaign, "spring_smile");

			await withFixtureTenant(ORG_ID, async (tx) => {
				const [updatedLead] = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_4_ID))
					.limit(1);
				assert.equal(updatedLead?.status, "converted");
			});
		},
	);

	it(
		"Persists patientCommunicationConsents in PostgreSQL upon lead conversion with consentMedical and consentMarketing flags",
		async () => {
			const startIso = "2026-09-15T14:00:00.000Z";
			const endIso = "2026-09-15T14:30:00.000Z";

			const response = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_5_ID}/convert`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				payload: {
					appointmentStart: startIso,
					appointmentEnd: endIso,
					consentMedical: true,
					consentMarketing: false,
					reason: "Первичный приём",
				},
			});

			assert.equal(response.statusCode, 200, response.body);
			const result = JSON.parse(response.body);
			const patientId = result.patient.id;

			await withFixtureTenant(ORG_ID, async (tx) => {
				const consents = await tx
					.select()
					.from(patientCommunicationConsents)
					.where(eq(patientCommunicationConsents.patientId, patientId));

				assert.ok(consents.length >= 2, "Consents should be recorded in database");
				const serviceConsent = consents.find((c) => c.scope === "service" && c.channel === "sms");
				const marketingConsent = consents.find((c) => c.scope === "marketing" && c.channel === "sms");

				assert.ok(serviceConsent, "Service SMS consent should exist");
				assert.equal(serviceConsent.state, "granted");
				assert.equal(serviceConsent.source, "lead_conversion");

				assert.ok(marketingConsent, "Marketing SMS consent should exist");
				assert.equal(marketingConsent.state, "revoked");
				assert.equal(marketingConsent.source, "lead_conversion");
			});
		},
	);

	it(
		"FORCE RLS & spoofed x-organization-id isolation for lead conversion and create-patient",
		async () => {
			for (const req of [
				{ method: "POST" as const, url: `/api/leads/${LEAD_1_ID}/convert`, payload: {} },
				{ method: "POST" as const, url: `/api/leads/${LEAD_1_ID}/create-patient`, payload: {} },
				{ method: "PATCH" as const, url: `/api/leads/${LEAD_1_ID}`, payload: { status: "trash" } },
			]) {
				const unauth = await app.inject({
					method: req.method,
					url: req.url,
					headers: {
						"content-type": "application/json",
						"idempotency-key": randomUUID(),
						"x-organization-id": ORG_ID,
						organizationid: ORG_ID,
					},
					payload: req.payload,
				});
				assert.equal(unauth.statusCode, 401, `${req.method} ${req.url} -> ${unauth.body}`);
			}

			const spoofHeaders = {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherStaffToken,
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			};

			const crossConvert = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_1_ID}/convert`,
				headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
				payload: { comment: "Spoof convert" },
			});
			assert.equal(crossConvert.statusCode, 404, crossConvert.body);

			const crossCreatePatient = await app.inject({
				method: "POST",
				url: `/api/leads/${LEAD_1_ID}/create-patient`,
				headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
				payload: {},
			});
			assert.equal(crossCreatePatient.statusCode, 404, crossCreatePatient.body);

			const crossPatch = await app.inject({
				method: "PATCH",
				url: `/api/leads/${LEAD_1_ID}`,
				headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
				payload: { status: "trash" },
			});
			assert.equal(crossPatch.statusCode, 404, crossPatch.body);

			await withTxLocalRlsTesterRole(
				{
					tenantId: OTHER_ORG_ID,
					selectTables: [
						"crm_leads",
						"patients",
						"appointments",
						"patient_communication_consents",
					],
				},
				async (tx) => {
					const leakedLeads = await tx
						.select({ id: crmLeads.id })
						.from(crmLeads)
						.where(eq(crmLeads.id, LEAD_1_ID));
					assert.equal(leakedLeads.length, 0);

					const leakedPatients = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(eq(patients.organizationId, ORG_ID));
					assert.equal(leakedPatients.length, 0);

					const leakedAppointments = await tx
						.select({ id: appointments.id })
						.from(appointments)
						.where(eq(appointments.organizationId, ORG_ID));
					assert.equal(leakedAppointments.length, 0);

					const leakedConsents = await tx
						.select({ id: patientCommunicationConsents.id })
						.from(patientCommunicationConsents)
						.where(eq(patientCommunicationConsents.organizationId, ORG_ID));
					assert.equal(leakedConsents.length, 0);
				},
			);

			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_ID,
					selectTables: ["crm_leads"],
				},
				async (tx) => {
					const mineLead = await tx
						.select({ id: crmLeads.id })
						.from(crmLeads)
						.where(eq(crmLeads.id, LEAD_1_ID));
					assert.equal(mineLead.length, 1);
				},
			);
		},
	);
});

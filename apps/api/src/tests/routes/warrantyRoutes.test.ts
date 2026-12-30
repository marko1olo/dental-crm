/**
 * WARRANTY & RECLAMATIONS ROUTES TEST SUITE
 * Проверка роутов гарантийных сертификатов, публичной верификации QR, структурированных рекламаций
 * и изоляции арендаторов (FORCE RLS + spoofed x-organization-id).
 * Mandates 8e, 8bf, 8bg, 8bm.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	organizations,
	patientRecalls,
	patientReclamations,
	patients,
	users,
	warrantyCertificates,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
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

const NAMESPACE = "warrantyRoutes";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const PATIENT_ID = fixtureUuid(NAMESPACE, 3);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 4);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);
const TEST_SECRET = "warranty-route-test-secret-key-".padEnd(48, "w");

describe("Warranty & Quality Control Routes Suite", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicToken = "";
	let doctorStaffToken = "";
	let otherClinicToken = "";
	let otherDoctorStaffToken = "";
	let createdCertId = "";

	function doctorHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorStaffToken,
		};
	}

	function otherDoctorHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherDoctorStaffToken,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Гарантии Тест",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Кабинет гарантии",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Гарантийного Контроля",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Гарантии",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника гарантии",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой кабинет гарантии",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Гарантии",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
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
			{
				organizationId: OTHER_ORG_ID,
				clinicId: OTHER_CLINIC_ID,
				type: "clinic",
			},
			secret,
			3600,
		);
		doctorStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач Гарантийного Контроля",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		otherDoctorStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Чужой Врач Гарантии",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;

		app = createTenantTestApp();
		await app.register(registerWarrantyRoutes);
		registerPatientReclamationRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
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

	it("GET /api/public/warranty/:certificateNumber without number returns 404 CertificateNotFound", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/public/warranty/NON_EXISTENT_CERT_12345",
		});
		assert.equal(res.statusCode, 404);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "CertificateNotFound");
		assert.ok(json.message.includes("NON_EXISTENT_CERT_12345"));
	});

	it("POST /api/warranty/certificates without auth returns 401 AuthRequired", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
			},
			payload: {
				certificateNumber: "WAR-2026-TEST",
				patientId: PATIENT_ID,
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				status: "active",
				items: [],
				integritySha256: "0".repeat(64),
			},
		});
		assert.equal(res.statusCode, 401);
	});

	it("POST /api/warranty/certificates with invalid schema returns 400 ValidationError", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...doctorHeaders(),
			},
			payload: {
				certificateNumber: "",
			},
		});
		assert.equal(res.statusCode, 400, res.body);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
	});

	it("GET /api/warranty/certificates/:patientId validates UUID parameter", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/warranty/certificates/invalid-uuid",
			headers: doctorHeaders(),
		});
		assert.equal(res.statusCode, 400, res.body);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
	});

	it("POST /api/warranty/certificates creates certificate and GET lists it", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...doctorHeaders(),
			},
			payload: {
				certificateNumber: "WAR-2026-ISO-01",
				patientId: PATIENT_ID,
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				status: "active",
				items: [
					{
						name: "Реставрация зуба 1.6",
						toothNumber: 16,
						category: "therapy",
					},
				],
				integritySha256: "a".repeat(64),
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = JSON.parse(createRes.body);
		assert.equal(created.success, true);
		assert.ok(created.certificate?.id);
		createdCertId = String(created.certificate.id);

		const listRes = await app.inject({
			method: "GET",
			url: `/api/warranty/certificates/${PATIENT_ID}`,
			headers: doctorHeaders(),
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const listed = JSON.parse(listRes.body);
		assert.equal(listed.success, true);
		assert.ok(
			listed.certificates.some((c: { id: string }) => c.id === createdCertId),
		);
	});

	it("POST /api/patients/:patientId/reclamations persists structured toothNumber, defectType, warrantyCertificateId", async () => {
		assert.ok(createdCertId, "Certificate must exist before creating reclamation");

		const res = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...doctorHeaders(),
			},
			payload: {
				complicationDetails: "Скол композитной реставрации 1.6",
				proposedAction: "Бесплатная гарантийная переделка",
				doctorId: DOCTOR_ID,
				toothNumber: 16,
				defectType: "filling_loss",
				warrantyCertificateId: createdCertId,
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		const json = JSON.parse(res.body);
		assert.equal(json.toothNumber, 16);
		assert.equal(json.defectType, "filling_loss");
		assert.equal(json.warrantyCertificateId, createdCertId);
	});

	it("POST /api/patients/:patientId/reclamations rejects empty complicationDetails", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...doctorHeaders(),
			},
			payload: {
				complicationDetails: "   ",
				doctorId: DOCTOR_ID,
			},
		});
		assert.equal(res.statusCode, 400, res.body);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
	});

	it("FORCE RLS & spoofed x-organization-id isolation for warranty and reclamations", async () => {
		assert.ok(createdCertId, "Certificate must exist before RLS check");

		for (const probe of [
			{
				method: "GET" as const,
				url: `/api/warranty/certificates/${PATIENT_ID}`,
			},
			{
				method: "POST" as const,
				url: "/api/warranty/certificates",
				payload: {
					certificateNumber: "WAR-SPOOF-01",
					patientId: PATIENT_ID,
					warrantyMonths: 12,
					serviceLifeMonths: 24,
					status: "active",
					items: [],
					integritySha256: "b".repeat(64),
				},
			},
			{
				method: "GET" as const,
				url: `/api/patients/${PATIENT_ID}/reclamations`,
			},
			{
				method: "POST" as const,
				url: `/api/patients/${PATIENT_ID}/reclamations`,
				payload: { complicationDetails: "Spoof", doctorId: DOCTOR_ID },
			},
		]) {
			const unauth = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					"x-organization-id": ORG_ID,
					organizationid: ORG_ID,
					...(probe.payload
						? {
								"content-type": "application/json",
								"idempotency-key": randomUUID(),
							}
						: {}),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${probe.method} ${probe.url} -> ${unauth.body}`);
		}

		const spoofHeaders = {
			...otherDoctorHeaders(),
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const crossGetCerts = await app.inject({
			method: "GET",
			url: `/api/warranty/certificates/${PATIENT_ID}`,
			headers: spoofHeaders,
		});
		assert.equal(crossGetCerts.statusCode, 200, crossGetCerts.body);
		assert.deepEqual(JSON.parse(crossGetCerts.body).certificates, []);

		const crossGetRecs = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: spoofHeaders,
		});
		assert.equal(crossGetRecs.statusCode, 404, crossGetRecs.body);
		assert.equal(JSON.parse(crossGetRecs.body).error, "PatientNotFound");

		const crossPostRec = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...spoofHeaders,
			},
			payload: {
				complicationDetails: "Попытка чужой записи",
				doctorId: OTHER_DOCTOR_ID,
			},
		});
		assert.equal(crossPostRec.statusCode, 404, crossPostRec.body);
		assert.equal(JSON.parse(crossPostRec.body).error, "PatientNotFound");

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: [
					"warranty_certificates",
					"patient_recalls",
					"warranty_checkup_cycles",
					"patient_reclamations",
				],
			},
			async (tx) => {
				const leakedCerts = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.organizationId, ORG_ID));
				assert.equal(leakedCerts.length, 0);

				const leakedRecalls = await tx
					.select({ id: patientRecalls.id })
					.from(patientRecalls)
					.where(eq(patientRecalls.organizationId, ORG_ID));
				assert.equal(leakedRecalls.length, 0);

				const leakedCycles = await tx
					.select({ id: warrantyCheckupCycles.id })
					.from(warrantyCheckupCycles)
					.where(eq(warrantyCheckupCycles.organizationId, ORG_ID));
				assert.equal(leakedCycles.length, 0);

				const leakedReclamations = await tx
					.select({ id: patientReclamations.id })
					.from(patientReclamations)
					.where(eq(patientReclamations.organizationId, ORG_ID));
				assert.equal(leakedReclamations.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: [
					"warranty_certificates",
					"patient_recalls",
					"warranty_checkup_cycles",
					"patient_reclamations",
				],
			},
			async (tx) => {
				const ownCerts = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.id, createdCertId));
				assert.equal(ownCerts.length, 1);

				const ownRecalls = await tx
					.select({ id: patientRecalls.id })
					.from(patientRecalls)
					.where(eq(patientRecalls.organizationId, ORG_ID));
				assert.equal(ownRecalls.length, 1);

				const ownCycles = await tx
					.select({ id: warrantyCheckupCycles.id })
					.from(warrantyCheckupCycles)
					.where(eq(warrantyCheckupCycles.organizationId, ORG_ID));
				assert.equal(ownCycles.length, 1);

				const ownReclamations = await tx
					.select({ id: patientReclamations.id })
					.from(patientReclamations)
					.where(eq(patientReclamations.organizationId, ORG_ID));
				assert.equal(ownReclamations.length, 1);
			},
		);
	});
});

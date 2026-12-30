/**
 * Batch257 6G PG18 Regression Suite:
 * 1. POST /api/warranty/certificates BOLA defense (foreign/missing patientId and visitId -> 404, 0 recalls, 0 cycles, 0 WS).
 * 2. findPrescribingDoctor / POST /api/prescriptions zero silent .limit(1) fallback (strict active clinical user in org).
 * 3. POST /api/patients/:patientId/reclamations explicit doctorId: null vs omitted (undefined).
 *
 * Uses real PostgreSQL 18, signed issueStaffSession, FORCE RLS, and NOSUPERUSER NOBYPASSRLS checks.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	electronicPrescriptionItems,
	electronicPrescriptions,
	organizations,
	patientRecalls,
	patientReclamations,
	patients,
	users,
	visits,
	warrantyCertificates,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { registerPrescriptionRoutes } from "../../routes/prescriptions.js";
import { findPrescribingDoctor } from "../../routes/prescriptions/prescriptionNumberHelper.js";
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
import { wsBroker } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch257WarrantyBolaPrescriptionLimit16G";
const ORG_A = fixtureUuid(NS, 1);
const CLINIC_A = fixtureUuid(NS, 2);
const DOCTOR_A = fixtureUuid(NS, 3);
const HEAD_DOCTOR_A = fixtureUuid(NS, 12);
const RECEPTIONIST_A = fixtureUuid(NS, 4);
const ADMIN_NON_CLINICAL_A = fixtureUuid(NS, 5);
const INACTIVE_DOCTOR_A = fixtureUuid(NS, 6);
const DOCTOR_NON_MED_A = fixtureUuid(NS, 7);
const PATIENT_A = fixtureUuid(NS, 8);
const PATIENT_A2 = fixtureUuid(NS, 9);
const VISIT_A = fixtureUuid(NS, 10);
const VISIT_A2 = fixtureUuid(NS, 11);

const ORG_B = fixtureUuid(NS, 101);
const CLINIC_B = fixtureUuid(NS, 102);
const DOCTOR_B = fixtureUuid(NS, 103);
const PATIENT_B = fixtureUuid(NS, 104);
const VISIT_B = fixtureUuid(NS, 105);

const MISSING_ID = fixtureUuid(NS, 999);
const TEST_SECRET = "batch257-test-secret-key-32chars!".padEnd(48, "b");

const VALID_RX_ITEM = {
	innLatin: "Nimesulide",
	dosageFormLatin: "granules",
	dosageDoseConcentration: "100 mg",
	dispenseInstructionLatin: "D.t.d. N 10 in gran.",
	signatureDirectionRussian: "По 1 пакетику 2 раза в день после еды",
	quantityPackages: 1,
} as const;

describe("Batch257 Warranty BOLA, Prescription limit(1), Reclamation doctorId: null (PG18 + FORCE RLS)", () => {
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
	let clinicTokenA = "";
	let doctorStaffTokenA = "";
	let headDoctorStaffTokenA = "";
	let createdCertId = "";
	let createdRxId = "";
	let nullDoctorRecId = "";
	let omittedDoctorRecId = "";

	function doctorHeadersA(extra: Record<string, string> = {}) {
		return {
			"content-type": "application/json",
			"idempotency-key": randomUUID(),
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: doctorStaffTokenA,
			...extra,
		};
	}

	function headDoctorHeadersA(extra: Record<string, string> = {}) {
		return {
			"content-type": "application/json",
			"idempotency-key": randomUUID(),
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: headDoctorStaffTokenA,
			...extra,
		};
	}

	function clinicOnlyHeadersA(extra: Record<string, string> = {}) {
		return {
			"content-type": "application/json",
			"idempotency-key": randomUUID(),
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			...extra,
		};
	}

	function captureWsBroadcasts() {
		const events: Array<{ organizationId: string; message: object }> = [];
		const original = wsBroker.broadcastToOrganization.bind(wsBroker);
		wsBroker.broadcastToOrganization = (organizationId, message, branchId) => {
			events.push({ organizationId, message });
			original(organizationId, message, branchId);
		};
		return {
			events,
			restore: () => {
				wsBroker.broadcastToOrganization = original;
			},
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
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(HEAD_DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_B, ORG_B);

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника Б257 А",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал А",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			// Intentionally insert RECEPTIONIST_A first so a broken .limit(1) picks it.
			await tx
				.insert(users)
				.values([
					{
						id: RECEPTIONIST_A,
						organizationId: ORG_A,
						fullName: "Регистратор Первый",
						role: "receptionist",
						isMedicalWorker: true,
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: ADMIN_NON_CLINICAL_A,
						organizationId: ORG_A,
						fullName: "Админ Без Клинической Роли",
						role: "admin",
						isMedicalWorker: true,
						canSignMedicalRecords: false,
						specialties: null,
						isActive: true,
					},
					{
						id: INACTIVE_DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Уволенный Врач",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: false,
					},
					{
						id: DOCTOR_NON_MED_A,
						organizationId: ORG_A,
						fullName: "Немедработник С Ролью Врача",
						role: "doctor",
						isMedicalWorker: false,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Действующий Врач А",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: HEAD_DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Главный Врач А",
						role: "head_doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_A,
						organizationId: ORG_A,
						fullName: "Пациент А Первый",
						birthDate: "1990-01-15",
					},
					{
						id: PATIENT_A2,
						organizationId: ORG_A,
						fullName: "Пациент А Второй",
						birthDate: "1992-02-20",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values([
					{
						id: VISIT_A,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						status: "draft",
					},
					{
						id: VISIT_A2,
						organizationId: ORG_A,
						patientId: PATIENT_A2,
						status: "draft",
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника Б257 Б",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал Б",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Чужой Врач Б",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Чужой Пациент Б",
					birthDate: "1988-06-10",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_B,
					organizationId: ORG_B,
					patientId: PATIENT_B,
					status: "draft",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken(
			{ organizationId: ORG_A, clinicId: CLINIC_A, type: "clinic" },
			secret,
			3600,
		);
		doctorStaffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Действующий Врач А",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		headDoctorStaffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: HEAD_DOCTOR_A,
					fullName: "Главный Врач А",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;

		app = createTenantTestApp();
		await app.register(registerWarrantyRoutes);
		await registerPrescriptionRoutes(app);
		registerPatientReclamationRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(HEAD_DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_B, ORG_B);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	it("1. POST /api/warranty/certificates rejects foreign and missing patientId with 404 PatientNotFound and zero side effects", async () => {
		const ws = captureWsBroadcasts();
		try {
			for (const badCase of [
				{ label: "foreign patientId (ORG_B)", patientId: PATIENT_B, certNo: "WAR-B257-FOREIGN-PT" },
				{ label: "missing patientId", patientId: MISSING_ID, certNo: "WAR-B257-MISSING-PT" },
			]) {
				const res = await app.inject({
					method: "POST",
					url: "/api/warranty/certificates",
					headers: doctorHeadersA({
						"x-organization-id": ORG_B,
						organizationid: ORG_B,
					}),
					payload: {
						certificateNumber: badCase.certNo,
						patientId: badCase.patientId,
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						status: "active",
						items: [{ name: "Пломба зуба 1.6", toothNumber: 16, category: "therapy" }],
						integritySha256: "a".repeat(64),
					},
				});

				assert.equal(res.statusCode, 404, `${badCase.label}: ${res.body}`);
				assert.equal(res.json<{ error?: string }>().error, "PatientNotFound", badCase.label);
			}
		} finally {
			ws.restore();
		}

		assert.equal(ws.events.length, 0, "No WS recall broadcast may fire on rejected certificate");

		await withFixtureTenant(ORG_A, async (tx) => {
			assert.equal(
				(await tx.select({ id: warrantyCertificates.id }).from(warrantyCertificates).where(eq(warrantyCertificates.organizationId, ORG_A))).length,
				0,
			);
			assert.equal(
				(await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.organizationId, ORG_A))).length,
				0,
			);
			assert.equal(
				(await tx.select({ id: warrantyCheckupCycles.id }).from(warrantyCheckupCycles).where(eq(warrantyCheckupCycles.organizationId, ORG_A))).length,
				0,
			);
		});
	});

	it("2. POST /api/warranty/certificates rejects foreign, cross-patient, and missing visitId with 404 VisitNotFound and zero side effects", async () => {
		const ws = captureWsBroadcasts();
		try {
			for (const badCase of [
				{ label: "foreign org visitId", visitId: VISIT_B, certNo: "WAR-B257-FOREIGN-VIS" },
				{ label: "other patient visitId in same org", visitId: VISIT_A2, certNo: "WAR-B257-CROSS-PT-VIS" },
				{ label: "missing visitId", visitId: MISSING_ID, certNo: "WAR-B257-MISSING-VIS" },
			]) {
				const res = await app.inject({
					method: "POST",
					url: "/api/warranty/certificates",
					headers: doctorHeadersA(),
					payload: {
						certificateNumber: badCase.certNo,
						patientId: PATIENT_A,
						visitId: badCase.visitId,
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						status: "active",
						items: [{ name: "Пломба зуба 1.6", toothNumber: 16, category: "therapy" }],
						integritySha256: "b".repeat(64),
					},
				});

				assert.equal(res.statusCode, 404, `${badCase.label}: ${res.body}`);
				assert.equal(res.json<{ error?: string }>().error, "VisitNotFound", badCase.label);
			}
		} finally {
			ws.restore();
		}

		assert.equal(ws.events.length, 0, "No WS recall broadcast may fire on rejected visitId");

		await withFixtureTenant(ORG_A, async (tx) => {
			assert.equal(
				(await tx.select({ id: warrantyCertificates.id }).from(warrantyCertificates).where(eq(warrantyCertificates.organizationId, ORG_A))).length,
				0,
			);
			assert.equal(
				(await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.organizationId, ORG_A))).length,
				0,
			);
		});
	});

	it("3. POST /api/warranty/certificates accepts valid own patientId and visitId (201) and emits WS recall event", async () => {
		const ws = captureWsBroadcasts();
		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/warranty/certificates",
				headers: doctorHeadersA(),
				payload: {
					certificateNumber: "WAR-B257-VALID-01",
					patientId: PATIENT_A,
					visitId: VISIT_A,
					warrantyMonths: 24,
					serviceLifeMonths: 60,
					status: "active",
					items: [{ name: "Реставрация зуба 1.6", toothNumber: 16, category: "therapy" }],
					integritySha256: "c".repeat(64),
				},
			});

			assert.equal(res.statusCode, 201, res.body);
			const parsed = res.json<{ success?: boolean; certificate?: { id: string } }>();
			assert.equal(parsed.success, true);
			assert.ok(parsed.certificate?.id);
			createdCertId = parsed.certificate.id;
		} finally {
			ws.restore();
		}

		assert.equal(ws.events.length, 1);
		assert.equal(ws.events[0]?.organizationId, ORG_A);
		assert.equal(Reflect.get(ws.events[0]?.message ?? {}, "type"), "PATIENT_RECALL_UPDATED");
	});

	it("4. findPrescribingDoctor never falls back to firstOrgUser or ineligible users", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			assert.equal(await findPrescribingDoctor(ORG_A, DOCTOR_B, null, tx), null, "foreign doctorId");
			assert.equal(await findPrescribingDoctor(ORG_A, DOCTOR_B, DOCTOR_A, tx), null, "explicit foreign doctorId must not fall back to currentUserId");
			assert.equal(await findPrescribingDoctor(ORG_A, MISSING_ID, DOCTOR_A, tx), null, "explicit missing doctorId must not fall back to currentUserId");
			assert.equal(await findPrescribingDoctor(ORG_A, RECEPTIONIST_A, null, tx), null, "receptionist with default isMedicalWorker=true must be rejected");
			assert.equal(await findPrescribingDoctor(ORG_A, ADMIN_NON_CLINICAL_A, null, tx), null, "non-clinical admin must be rejected");
			assert.equal(await findPrescribingDoctor(ORG_A, INACTIVE_DOCTOR_A, null, tx), null, "inactive doctor must be rejected");
			assert.equal(await findPrescribingDoctor(ORG_A, DOCTOR_NON_MED_A, null, tx), null, "doctor with isMedicalWorker=false must be rejected");
			assert.equal(await findPrescribingDoctor(ORG_A, null, RECEPTIONIST_A, tx), null, "non-medical currentUserId must be rejected");
			assert.equal(await findPrescribingDoctor(ORG_A, null, null, tx), null, "missing doctorId and currentUserId");
			assert.equal(await findPrescribingDoctor(ORG_A, "not-a-uuid", null, tx), null, "malformed UUID must return null");

			const explicitValid = await findPrescribingDoctor(ORG_A, DOCTOR_A, null, tx);
			assert.equal(explicitValid?.id, DOCTOR_A);

			const fallbackSelf = await findPrescribingDoctor(ORG_A, null, DOCTOR_A, tx);
			assert.equal(fallbackSelf?.id, DOCTOR_A);
		});
	});

	it("5. POST /api/prescriptions rejects foreign/ineligible prescribingDoctorId (404) and creates valid Rx (201)", async () => {
		for (const bad of [
			{ label: "foreign DOCTOR_B", prescribingDoctorId: DOCTOR_B },
			{ label: "missing doctor id", prescribingDoctorId: MISSING_ID },
			{ label: "RECEPTIONIST_A", prescribingDoctorId: RECEPTIONIST_A },
			{ label: "ADMIN_NON_CLINICAL_A", prescribingDoctorId: ADMIN_NON_CLINICAL_A },
			{ label: "INACTIVE_DOCTOR_A", prescribingDoctorId: INACTIVE_DOCTOR_A },
			{ label: "DOCTOR_NON_MED_A", prescribingDoctorId: DOCTOR_NON_MED_A },
		]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/prescriptions",
				headers: doctorHeadersA(),
				payload: {
					patientId: PATIENT_A,
					prescribingDoctorId: bad.prescribingDoctorId,
					formType: "form_107_1_u",
					validityPeriod: "days_60",
					items: [VALID_RX_ITEM],
				},
			});
			assert.equal(res.statusCode, 404, `${bad.label}: ${res.body}`);
			assert.equal(res.json<{ error?: string }>().error, "DoctorNotFound", bad.label);
		}

		await withFixtureTenant(ORG_A, async (tx) => {
			assert.equal(
				(await tx.select({ id: electronicPrescriptions.id }).from(electronicPrescriptions).where(eq(electronicPrescriptions.organizationId, ORG_A))).length,
				0,
			);
		});

		const okRes = await app.inject({
			method: "POST",
			url: "/api/prescriptions",
			headers: doctorHeadersA(),
			payload: {
				patientId: PATIENT_A,
				formType: "form_107_1_u",
				validityPeriod: "days_60",
				items: [VALID_RX_ITEM],
			},
		});
		assert.equal(okRes.statusCode, 201, okRes.body);
		const okBody = okRes.json<{
			success?: boolean;
			prescription?: { id: string; prescribingDoctorId: string };
		}>();
		assert.equal(okBody.success, true);
		assert.equal(okBody.prescription?.prescribingDoctorId, DOCTOR_A);
		assert.ok(okBody.prescription?.id);
		createdRxId = okBody.prescription.id;
	});

	it("6. POST /api/patients/:patientId/reclamations preserves explicit doctorId: null and substitutes principal.userId only when omitted", async () => {
		const explicitNullRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A}/reclamations`,
			headers: headDoctorHeadersA(),
			payload: {
				complicationDetails: "Обращение без привязки к врачу",
				doctorId: null,
			},
		});
		assert.equal(explicitNullRes.statusCode, 201, explicitNullRes.body);
		const explicitNullBody = explicitNullRes.json<{ id: string; doctorId: string | null }>();
		assert.equal(explicitNullBody.doctorId, null, "explicit doctorId: null must stay null");
		nullDoctorRecId = explicitNullBody.id;

		const omittedWithStaffRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A}/reclamations`,
			headers: headDoctorHeadersA(),
			payload: {
				complicationDetails: "Обращение с автором из сессии",
			},
		});
		assert.equal(omittedWithStaffRes.statusCode, 201, omittedWithStaffRes.body);
		const omittedWithStaffBody = omittedWithStaffRes.json<{ id: string; doctorId: string | null }>();
		assert.equal(omittedWithStaffBody.doctorId, HEAD_DOCTOR_A, "omitted doctorId should default to principal.userId");
		omittedDoctorRecId = omittedWithStaffBody.id;

		const omittedClinicOnlyRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A}/reclamations`,
			headers: clinicOnlyHeadersA(),
			payload: {
				complicationDetails: "Обращение без staff и без doctorId",
			},
		});
		assert.equal(omittedClinicOnlyRes.statusCode, 400, omittedClinicOnlyRes.body);
		assert.equal(omittedClinicOnlyRes.json<{ error?: string }>().error, "ValidationError");

		const nullClinicOnlyRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A}/reclamations`,
			headers: clinicOnlyHeadersA(),
			payload: {
				complicationDetails: "Обращение без staff с явным null",
				doctorId: null,
			},
		});
		assert.equal(nullClinicOnlyRes.statusCode, 201, nullClinicOnlyRes.body);
		assert.equal(nullClinicOnlyRes.json<{ doctorId: string | null }>().doctorId, null);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [nullRow] = await tx
				.select({ doctorId: patientReclamations.doctorId })
				.from(patientReclamations)
				.where(and(eq(patientReclamations.organizationId, ORG_A), eq(patientReclamations.id, nullDoctorRecId)));
			assert.equal(nullRow?.doctorId, null);

			const [omittedRow] = await tx
				.select({ doctorId: patientReclamations.doctorId })
				.from(patientReclamations)
				.where(and(eq(patientReclamations.organizationId, ORG_A), eq(patientReclamations.id, omittedDoctorRecId)));
			assert.equal(omittedRow?.doctorId, HEAD_DOCTOR_A);
		});
	});

	it("7. FORCE RLS confirms ORG_B sees 0 rows created by ORG_A", async () => {
		assert.ok(createdCertId && createdRxId && nullDoctorRecId && omittedDoctorRecId);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: [
					"warranty_certificates",
					"patient_recalls",
					"warranty_checkup_cycles",
					"electronic_prescriptions",
					"electronic_prescription_items",
					"patient_reclamations",
				],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: warrantyCertificates.id }).from(warrantyCertificates).where(eq(warrantyCertificates.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: warrantyCheckupCycles.id }).from(warrantyCheckupCycles).where(eq(warrantyCheckupCycles.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: electronicPrescriptions.id }).from(electronicPrescriptions).where(eq(electronicPrescriptions.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: electronicPrescriptionItems.id }).from(electronicPrescriptionItems).where(eq(electronicPrescriptionItems.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_A))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: [
					"warranty_certificates",
					"patient_recalls",
					"warranty_checkup_cycles",
					"electronic_prescriptions",
					"electronic_prescription_items",
					"patient_reclamations",
				],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: warrantyCertificates.id }).from(warrantyCertificates).where(eq(warrantyCertificates.id, createdCertId))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: electronicPrescriptions.id }).from(electronicPrescriptions).where(eq(electronicPrescriptions.id, createdRxId))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_A))).length,
					3,
				);
			},
		);
	});
});

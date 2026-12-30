import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	DENTAL_PRESCRIPTION_DRUG_CATALOG,
	PRESCRIPTION_ADMINISTRATION_ROUTES_CATALOG,
	PRESCRIPTION_DOSAGE_FORMS_CATALOG,
	PRESCRIPTION_VALIDITY_RULES,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	electronicPrescriptionItems,
	electronicPrescriptions,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerPrescriptionRoutes } from "../../routes/prescriptions.js";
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

const FIXTURE_NS = "prescriptionsRouteTest";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const CLINIC_ID = fixtureUuid(FIXTURE_NS, 2);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 3);
const DOCTOR_ID = fixtureUuid(FIXTURE_NS, 4);
const RECEPTIONIST_ID = fixtureUuid(FIXTURE_NS, 5);
const OTHER_ORG_ID = fixtureUuid(FIXTURE_NS, 101);
const OTHER_CLINIC_ID = fixtureUuid(FIXTURE_NS, 102);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE_NS, 103);
const TEST_SECRET = "prescription-test-secret-key-32ch!".padEnd(48, "p");

describe("API Prescriptions Routes & Fastify Real Injects (Order 1094n)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
	};

	let app: FastifyInstance;
	let clinicToken = "";
	let doctorToken = "";
	let receptionistToken = "";
	let otherClinicToken = "";
	let otherDoctorToken = "";
	let createdPrescriptionId = "";

	function doctorHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorToken,
		};
	}

	function receptionistHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: receptionistToken,
		};
	}

	function otherDoctorHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherDoctorToken,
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
		invalidateStaffSessionCache(RECEPTIONIST_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Рецепты Тест" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Клиника Рецепты Тест" },
				});
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Кабинет рецептов",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: { organizationId: ORG_ID, name: "Кабинет рецептов" },
				});
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Петров Пётр Петрович",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					specialties: null,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						organizationId: ORG_ID,
						fullName: "Петров Пётр Петрович",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						specialties: null,
					},
				});
			await tx
				.insert(users)
				.values({
					id: RECEPTIONIST_ID,
					organizationId: ORG_ID,
					fullName: "Сидорова Анна Ивановна",
					role: "receptionist",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
					specialties: null,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						organizationId: ORG_ID,
						fullName: "Сидорова Анна Ивановна",
						role: "receptionist",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
						specialties: null,
					},
				});
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Иванов Иван Иванович",
					birthDate: "1985-05-15",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						organizationId: ORG_ID,
						fullName: "Иванов Иван Иванович",
						birthDate: "1985-05-15",
					},
				});
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника рецептов" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Чужая клиника рецептов" },
				});
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой кабинет рецептов",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						organizationId: OTHER_ORG_ID,
						name: "Чужой кабинет рецептов",
					},
				});
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Врач Чужой Клиники",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					specialties: null,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						organizationId: OTHER_ORG_ID,
						fullName: "Врач Чужой Клиники",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						specialties: null,
					},
				});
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

		doctorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Петров Пётр Петрович",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		receptionistToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: RECEPTIONIST_ID,
					fullName: "Сидорова Анна Ивановна",
					role: "receptionist",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		otherDoctorToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Врач Чужой Клиники",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;

		app = createTenantTestApp();
		await registerPrescriptionRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(RECEPTIONIST_ID, ORG_ID);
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

	it("1. Statutory Reference Catalog and Dictionaries Integrity", () => {
		assert.ok(PRESCRIPTION_DOSAGE_FORMS_CATALOG.length >= 10);
		assert.ok(PRESCRIPTION_ADMINISTRATION_ROUTES_CATALOG.length >= 4);
		assert.ok(DENTAL_PRESCRIPTION_DRUG_CATALOG.length >= 15);
		assert.equal(PRESCRIPTION_VALIDITY_RULES["148-1u-88"].defaultValidityPeriod, "15");
		assert.equal(PRESCRIPTION_VALIDITY_RULES["107-1u"].defaultValidityPeriod, "60");
	});

	it("2. GET /api/prescriptions without auth returns 401 and returns empty list for valid doctor", async () => {
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/prescriptions",
		});
		assert.equal(unauthRes.statusCode, 401);

		const authRes = await app.inject({
			method: "GET",
			url: `/api/prescriptions?patientId=${PATIENT_ID}`,
			headers: doctorHeaders(),
		});
		assert.equal(authRes.statusCode, 200);
		const json = JSON.parse(authRes.body);
		assert.equal(json.success, true);
		assert.ok(Array.isArray(json.prescriptions));
	});

	it("3. GET /api/prescriptions rejects non-clinical roles (403 PermissionDenied)", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/prescriptions",
			headers: receptionistHeaders(),
		});

		assert.equal(res.statusCode, 403);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "PermissionDenied");
		assert.equal(json.permission, "clinical.prescription.read");
	});

	it("4. POST /api/prescriptions rejects creation with Schedule II/III narcotic analgesics", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/prescriptions",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...doctorHeaders(),
			},
			payload: {
				patientId: PATIENT_ID,
				formType: "form_148_1_u_88",
				validityPeriod: "days_15",
				items: [
					{
						innLatin: "Morphine hydrochloride",
						tradeName: "Морфин",
						dosageFormLatin: "solutio",
						dosageDoseConcentration: "10 mg/ml",
						dispenseInstructionLatin: "D.t.d. N 5 in amp.",
						signatureDirectionRussian: "По 1 мл п/к при сильных болях",
						quantityPackages: 1,
					},
				],
			},
		});

		assert.equal(res.statusCode, 400);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
		assert.ok(json.message.includes("Некорректные параметры рецепта"));
	});

	it("5. POST /api/prescriptions rejects non-clinical roles (403 PermissionDenied)", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/prescriptions",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...receptionistHeaders(),
			},
			payload: {
				patientId: PATIENT_ID,
				formType: "form_107_1_u",
				validityPeriod: "days_60",
				items: [
					{
						innLatin: "Nimesulide",
						tradeName: "Нимесил",
						dosageFormLatin: "granules",
						dosageDoseConcentration: "100 mg",
						dispenseInstructionLatin: "D.t.d. N 10 in gran.",
						signatureDirectionRussian: "По 1 пакетику 2 раза в день",
						quantityPackages: 1,
					},
				],
			},
		});

		assert.equal(res.statusCode, 403);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "PermissionDenied");
		assert.equal(json.permission, "clinical.prescription.write");
	});

	it("6. POST /api/prescriptions creates a valid prescription and GET /api/prescriptions returns it", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/prescriptions",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...doctorHeaders(),
			},
			payload: {
				patientId: PATIENT_ID,
				formType: "form_107_1_u",
				validityPeriod: "days_60",
				items: [
					{
						innLatin: "Nimesulide",
						dosageFormLatin: "granules",
						dosageDoseConcentration: "100 mg",
						dispenseInstructionLatin: "D.t.d. N 10 in gran.",
						signatureDirectionRussian: "По 1 пакетику 2 раза в день после еды",
						quantityPackages: 1,
					},
				],
			},
		});

		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = JSON.parse(createRes.body);
		assert.equal(created.success, true);
		assert.ok(created.prescription?.id);
		assert.equal(created.prescription.prescribingDoctorId, DOCTOR_ID);
		createdPrescriptionId = String(created.prescription.id);

		const listRes = await app.inject({
			method: "GET",
			url: `/api/prescriptions?patientId=${PATIENT_ID}`,
			headers: doctorHeaders(),
		});
		assert.equal(listRes.statusCode, 200);
		const listed = JSON.parse(listRes.body);
		assert.ok(
			listed.prescriptions.some((p: { id: string }) => p.id === createdPrescriptionId),
		);
	});

	it("7. Removed dead prescription routes return HTTP 404 (ROT-061 W3.1)", async () => {
		const removedChecks: Array<{
			method: "GET" | "POST";
			url: string;
			payload?: Record<string, unknown> | undefined;
		}> = [
			{ method: "GET", url: "/api/prescriptions/reference-catalog" },
			{ method: "POST", url: "/api/prescriptions/preview-html", payload: { formNumber: "107-1/у" } },
			{ method: "POST", url: "/api/prescriptions/validate", payload: { formType: "107-1u", items: [] } },
			{ method: "POST", url: `/api/prescriptions/${PATIENT_ID}/verify`, payload: {} },
			{ method: "GET", url: `/api/prescriptions/${PATIENT_ID}` },
			{ method: "GET", url: `/api/prescriptions/${PATIENT_ID}/print-html` },
			{ method: "POST", url: `/api/prescriptions/${PATIENT_ID}/sign-ukep`, payload: {} },
		];

		for (const check of removedChecks) {
			const res = await app.inject({
				method: check.method,
				url: check.url,
				headers: {
					...(check.payload !== undefined
						? {
								"content-type": "application/json",
								"idempotency-key": randomUUID(),
							}
						: {}),
					...doctorHeaders(),
				},
				...(check.payload !== undefined ? { payload: check.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				404,
				`Expected 404 for removed route ${check.method} ${check.url}, got ${res.statusCode}`,
			);
		}
	});

	it("8. Rejects bare x-dente-admin-secret without valid staff session (401/403) in production", async () => {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevAdminSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
		const adminSecret = "prescription-admin-secret-regression-0123456789";
		process.env.NODE_ENV = "production";
		process.env.DENTE_CLINICAL_ADMIN_SECRET = adminSecret;
		try {
			const payload = {
				patientId: PATIENT_ID,
				formType: "form_107_1_u",
				validityPeriod: "days_60",
				items: [
					{
						innLatin: "Nimesulide",
						dosageFormLatin: "granules",
						dosageDoseConcentration: "100 mg",
						dispenseInstructionLatin: "D.t.d. N 10 in gran.",
						signatureDirectionRussian: "По 1 пакетику 2 раза в день после еды",
						quantityPackages: 1,
					},
				],
			};

			for (const probe of [
				{ method: "GET" as const, url: "/api/prescriptions" },
				{ method: "POST" as const, url: "/api/prescriptions", payload },
			]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						"x-dente-admin-secret": adminSecret,
						...(probe.payload
							? {
									"content-type": "application/json",
									"idempotency-key": randomUUID(),
								}
							: {}),
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.ok(
					res.statusCode === 401 || res.statusCode === 403,
					`Expected 401/403 for bare adminSecret on ${probe.method} ${probe.url}, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(
					res.body.includes("OrgRequired"),
					false,
					`adminSecret must not bypass AuthRequired into OrgRequired on ${probe.method} ${probe.url}`,
				);
			}

			const clinicAdminGet = await app.inject({
				method: "GET",
				url: `/api/prescriptions?patientId=${PATIENT_ID}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": adminSecret,
				},
			});
			assert.equal(clinicAdminGet.statusCode, 403, clinicAdminGet.body);
			assert.equal(JSON.parse(clinicAdminGet.body).error, "PermissionDenied");

			const clinicAdminPost = await app.inject({
				method: "POST",
				url: "/api/prescriptions",
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": adminSecret,
				},
				payload,
			});
			assert.equal(clinicAdminPost.statusCode, 401, clinicAdminPost.body);
			assert.equal(JSON.parse(clinicAdminPost.body).error, "StaffAuthRequired");

			const recepAdminPost = await app.inject({
				method: "POST",
				url: "/api/prescriptions",
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					...receptionistHeaders(),
					"x-dente-admin-secret": adminSecret,
				},
				payload,
			});
			assert.equal(recepAdminPost.statusCode, 403, recepAdminPost.body);
		} finally {
			if (prevNodeEnv === undefined) {
				Reflect.deleteProperty(process.env, "NODE_ENV");
			} else {
				process.env.NODE_ENV = prevNodeEnv;
			}
			if (prevAdminSecret === undefined) {
				Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
			} else {
				process.env.DENTE_CLINICAL_ADMIN_SECRET = prevAdminSecret;
			}
		}
	});

	it("9. FORCE RLS & spoofed x-organization-id isolation for prescriptions", async () => {
		assert.ok(createdPrescriptionId, "Test 6 must create a prescription before RLS check");

		const unauthGet = await app.inject({
			method: "GET",
			url: `/api/prescriptions?patientId=${PATIENT_ID}`,
			headers: {
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
		});
		assert.equal(unauthGet.statusCode, 401, unauthGet.body);

		const unauthPost = await app.inject({
			method: "POST",
			url: "/api/prescriptions",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
			payload: {
				patientId: PATIENT_ID,
				formType: "form_107_1_u",
				validityPeriod: "days_60",
				items: [
					{
						innLatin: "Nimesulide",
						dosageFormLatin: "granules",
						dosageDoseConcentration: "100 mg",
						dispenseInstructionLatin: "D.t.d. N 10 in gran.",
						signatureDirectionRussian: "По 1 пакетику 2 раза в день после еды",
						quantityPackages: 1,
					},
				],
			},
		});
		assert.equal(unauthPost.statusCode, 401, unauthPost.body);

		const spoofHeaders = {
			...otherDoctorHeaders(),
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const crossGetFiltered = await app.inject({
			method: "GET",
			url: `/api/prescriptions?patientId=${PATIENT_ID}`,
			headers: spoofHeaders,
		});
		assert.equal(crossGetFiltered.statusCode, 200, crossGetFiltered.body);
		assert.deepEqual(JSON.parse(crossGetFiltered.body).prescriptions, []);

		const crossGetAll = await app.inject({
			method: "GET",
			url: "/api/prescriptions",
			headers: spoofHeaders,
		});
		assert.equal(crossGetAll.statusCode, 200, crossGetAll.body);
		assert.equal(
			JSON.parse(crossGetAll.body).prescriptions.some(
				(p: { id: string }) => p.id === createdPrescriptionId,
			),
			false,
		);

		const crossPost = await app.inject({
			method: "POST",
			url: "/api/prescriptions",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				...spoofHeaders,
			},
			payload: {
				patientId: PATIENT_ID,
				formType: "form_107_1_u",
				validityPeriod: "days_60",
				items: [
					{
						innLatin: "Nimesulide",
						dosageFormLatin: "granules",
						dosageDoseConcentration: "100 mg",
						dispenseInstructionLatin: "D.t.d. N 10 in gran.",
						signatureDirectionRussian: "По 1 пакетику 2 раза в день после еды",
						quantityPackages: 1,
					},
				],
			},
		});
		assert.equal(crossPost.statusCode, 404, crossPost.body);
		assert.equal(JSON.parse(crossPost.body).error, "PatientNotFound");

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: [
					"electronic_prescriptions",
					"electronic_prescription_items",
					"patients",
				],
			},
			async (tx) => {
				const leakedPrescriptions = await tx
					.select({ id: electronicPrescriptions.id })
					.from(electronicPrescriptions)
					.where(eq(electronicPrescriptions.organizationId, ORG_ID));
				assert.equal(leakedPrescriptions.length, 0);

				const leakedItems = await tx
					.select({ id: electronicPrescriptionItems.id })
					.from(electronicPrescriptionItems)
					.where(eq(electronicPrescriptionItems.organizationId, ORG_ID));
				assert.equal(leakedItems.length, 0);

				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.organizationId, ORG_ID));
				assert.equal(leakedPatients.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: [
					"electronic_prescriptions",
					"electronic_prescription_items",
					"patients",
				],
			},
			async (tx) => {
				const ownPrescriptions = await tx
					.select({
						id: electronicPrescriptions.id,
						prescribingDoctorId: electronicPrescriptions.prescribingDoctorId,
					})
					.from(electronicPrescriptions)
					.where(eq(electronicPrescriptions.id, createdPrescriptionId));
				assert.equal(ownPrescriptions.length, 1);
				assert.equal(ownPrescriptions[0]?.prescribingDoctorId, DOCTOR_ID);

				const ownItems = await tx
					.select({ id: electronicPrescriptionItems.id })
					.from(electronicPrescriptionItems)
					.where(eq(electronicPrescriptionItems.prescriptionId, createdPrescriptionId));
				assert.equal(ownItems.length, 1);

				const ownPatient = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_ID));
				assert.equal(ownPatient.length, 1);
			},
		);
	});
});

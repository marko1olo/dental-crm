import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import {
	DENTAL_PRESCRIPTION_DRUG_CATALOG,
	PRESCRIPTION_ADMINISTRATION_ROUTES_CATALOG,
	PRESCRIPTION_DOSAGE_FORMS_CATALOG,
	PRESCRIPTION_VALIDITY_RULES,
} from "@dental/shared";
import { registerPrescriptionRoutes } from "../../routes/prescriptions.js";
import { organizations, patients, users } from "../../db/schema.js";
import { CLINIC_TOKEN_HEADER, invalidateStaffSessionCache, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE_NS = "prescriptionsRouteTest";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE_NS, 3);
const RECEPTIONIST_ID = fixtureUuid(FIXTURE_NS, 4);
const TEST_SECRET = "prescription-test-secret-key-32ch!".padEnd(48, "p");

describe("API Prescriptions Routes & Fastify Real Injects (Order 1094n)", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;
	let clinicToken = "";
	let doctorToken = "";
	let receptionistToken = "";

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

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(RECEPTIONIST_ID, ORG_ID);

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Рецепты Тест" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Петров Пётр Петрович",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: RECEPTIONIST_ID,
						organizationId: ORG_ID,
						fullName: "Сидорова Анна Ивановна",
						role: "receptionist",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Иванов Иван Иванович",
					birthDate: "1985-05-15",
				})
				.onConflictDoNothing();
		});

		clinicToken = signToken({ organizationId: ORG_ID, type: "clinic" }, TEST_SECRET, 3600);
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

		app = Fastify({ logger: false });
		await registerPrescriptionRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(RECEPTIONIST_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		process.env = { ...originalEnv };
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

		const listRes = await app.inject({
			method: "GET",
			url: `/api/prescriptions?patientId=${PATIENT_ID}`,
			headers: doctorHeaders(),
		});
		assert.equal(listRes.statusCode, 200);
		const listed = JSON.parse(listRes.body);
		assert.ok(
			listed.prescriptions.some((p: { id: string }) => p.id === created.prescription.id),
		);
	});

	it("7. Removed dead prescription routes return HTTP 404 (ROT-061 W3.1)", async () => {
		const removedChecks: Array<{ method: "GET" | "POST"; url: string; payload?: Record<string, unknown> | undefined }> = [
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
					...(check.payload !== undefined ? { "content-type": "application/json" } : {}),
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

			// Bare adminSecret without any clinic/staff token -> 401/403 (never OrgRequired/200/201)
			for (const probe of [
				{ method: "GET" as const, url: "/api/prescriptions" },
				{ method: "POST" as const, url: "/api/prescriptions", payload },
			]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						"x-dente-admin-secret": adminSecret,
						...(probe.payload ? { "content-type": "application/json" } : {}),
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

			// Valid clinicToken + valid adminSecret WITHOUT staffToken:
			// GET must NOT execute as admin_secret (fails closed at evaluateClinicalAccess -> 403 PermissionDenied),
			// POST must fail with 401 StaffAuthRequired.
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
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": adminSecret,
				},
				payload,
			});
			assert.equal(clinicAdminPost.statusCode, 401, clinicAdminPost.body);
			assert.equal(JSON.parse(clinicAdminPost.body).error, "StaffAuthRequired");

			// Valid clinicToken + receptionist staffToken + valid adminSecret -> still 403 PermissionDenied
			const recepAdminPost = await app.inject({
				method: "POST",
				url: "/api/prescriptions",
				headers: {
					"content-type": "application/json",
					...receptionistHeaders(),
					"x-dente-admin-secret": adminSecret,
				},
				payload,
			});
			assert.equal(recepAdminPost.statusCode, 403, recepAdminPost.body);
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevAdminSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevAdminSecret;
		}
	});
});

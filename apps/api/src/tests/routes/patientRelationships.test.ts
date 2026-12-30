/**
 * ═══════════════════════════════════════════════════════════════════════════
 * PATIENT RELATIONSHIPS & LEGAL REPRESENTATION HTTP ROUTES TEST SUITE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Tests:
 * - GET    /api/patients/:patientId/relationships (UUID check, dynamic inversion contract)
 * - POST   /api/patients/:patientId/relationships (self-link rejection, RF legal fields validation)
 * - PATCH  /api/patients/:patientId/relationships/:id (permissions update, validation)
 * - DELETE /api/patients/:patientId/relationships/:id (UUID check, deletion validation)
 * - Dynamic reciprocal inversion assertions (parent <-> child, guardian <-> ward, trustee -> ward)
 * - Family wallet & legal representative rights checks
 * - Signed sessions, spoofed x-organization-id rejection & FORCE RLS isolation
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	invertRelationshipKind,
	type PatientRelationshipKind,
	validateConsentSignatureAuthorization,
	validateFamilyWalletSpend,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	organizations,
	patientRelationships,
	patients,
	users,
} from "../../db/schema.js";
import { registerPatientRelationshipsRoutes } from "../../routes/patientRelationships.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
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

const NAMESPACE = "patientRelationships";
const TEST_SECRET = "patient-relationships-route-secret-".padEnd(48, "r");

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const STAFF_USER_ID = fixtureUuid(NAMESPACE, 3);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_STAFF_USER_ID = fixtureUuid(NAMESPACE, 103);
const PATIENT_ID = fixtureUuid(NAMESPACE, 10);
const RELATED_PATIENT_ID = fixtureUuid(NAMESPACE, 20);
const RELATION_ID = fixtureUuid(NAMESPACE, 30);

describe("Patient Relationships Canonical Routes & Legal Engine (/api/patients/...)", () => {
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
	let staffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";

	function authHeaders(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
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

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{ organizationId: OTHER_ORG_ID, clinicId: OTHER_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника родственных связей" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Кабинет" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: STAFF_USER_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Связей",
					role: "administrator",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx.insert(patients).values([
				{
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Родитель Тестов",
					birthDate: "1985-03-10",
					phone: "+79994000010",
				},
				{
					id: RELATED_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Ребёнок Тестов",
					birthDate: "2018-07-15",
					phone: "+79994000010",
				},
			]);
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника связей" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: OTHER_CLINIC_ID, organizationId: OTHER_ORG_ID, name: "Чужой кабинет" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_STAFF_USER_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Администратор",
					role: "administrator",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: STAFF_USER_ID,
					fullName: "Администратор Связей",
					role: "administrator",
					canSignMedicalRecords: false,
					isMedicalWorker: false,
				},
			})
		).staffToken;

		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_STAFF_USER_ID,
					fullName: "Чужой Администратор",
					role: "administrator",
					canSignMedicalRecords: false,
					isMedicalWorker: false,
				},
			})
		).staffToken;

		app = createTenantTestApp();
		await registerPatientRelationshipsRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(STAFF_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_STAFF_USER_ID, OTHER_ORG_ID);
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

	describe("GET /api/patients/:patientId/relationships", () => {
		it("rejects non-UUID patient ID with 400 Bad Request", async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/patients/invalid-patient-uuid/relationships",
				headers: authHeaders(),
			});

			assert.strictEqual(res.statusCode, 400);
			const json = JSON.parse(res.body);
			assert.strictEqual(json.error, "Bad Request");
			assert.match(json.message, /Некорректный ID пациента/);
		});

		it("requires authentication token (401 without staff token)", async () => {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/relationships`,
			});

			assert.strictEqual(res.statusCode, 401);
		});

		it("rejects forged/non-existent staff session token with 401 invalid_session", async () => {
			const ghostStaffToken = signToken(
				{
					organizationId: ORG_ID,
					userId: fixtureUuid(NAMESPACE, 99),
					role: "admin",
				},
				authTokenSecret(),
			);
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/relationships`,
				headers: {
					[STAFF_TOKEN_HEADER]: ghostStaffToken,
				},
			});

			assert.strictEqual(res.statusCode, 401);
			const json = JSON.parse(res.body);
			assert.strictEqual(json.error, "invalid_session");
		});
	});

	describe("POST /api/patients/:patientId/relationships", () => {
		it("rejects self-linking with 400 Bad Request", async () => {
			const res = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/relationships`,
				headers: {
					...authHeaders(true),
					"content-type": "application/json",
				},
				payload: {
					relatedPatientId: PATIENT_ID,
					relationshipType: "parent",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const json = JSON.parse(res.body);
			assert.match(json.message, /Пациент не может быть связан сам с собой/);
		});

		it("rejects invalid relationship type enum with 400 Validation Error", async () => {
			const res = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/relationships`,
				headers: {
					...authHeaders(true),
					"content-type": "application/json",
				},
				payload: {
					relatedPatientId: RELATED_PATIENT_ID,
					relationshipType: "alien_relative",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const json = JSON.parse(res.body);
			assert.strictEqual(json.error, "Validation Error");
		});

		it("rejects invalid UUID in relatedPatientId with 400 Validation Error", async () => {
			const res = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/relationships`,
				headers: {
					...authHeaders(true),
					"content-type": "application/json",
				},
				payload: {
					relatedPatientId: "malformed-uuid",
					relationshipType: "parent",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const json = JSON.parse(res.body);
			assert.strictEqual(json.error, "Validation Error");
		});
	});

	describe("PATCH /api/patients/:patientId/relationships/:id", () => {
		it("validates UUID parameters format", async () => {
			const res = await app.inject({
				method: "PATCH",
				url: `/api/patients/${PATIENT_ID}/relationships/not-a-valid-uuid`,
				headers: {
					...authHeaders(true),
					"content-type": "application/json",
				},
				payload: {
					isLegalRepresentative: true,
				},
			});

			assert.strictEqual(res.statusCode, 400);
		});

		it("rejects invalid schema payload with 400 Validation Error", async () => {
			const res = await app.inject({
				method: "PATCH",
				url: `/api/patients/${PATIENT_ID}/relationships/${RELATION_ID}`,
				headers: {
					...authHeaders(true),
					"content-type": "application/json",
				},
				payload: {
					relationshipType: "invalid_type",
				},
			});

			assert.strictEqual(res.statusCode, 400);
			const json = JSON.parse(res.body);
			assert.strictEqual(json.error, "Validation Error");
		});
	});

	describe("DELETE /api/patients/:patientId/relationships/:id", () => {
		it("validates relationId UUID parameter format", async () => {
			const res = await app.inject({
				method: "DELETE",
				url: `/api/patients/${PATIENT_ID}/relationships/not-a-uuid`,
				headers: authHeaders(true),
			});

			assert.strictEqual(res.statusCode, 400);
		});
	});

	describe("FORCE RLS & spoofed x-organization-id isolation", () => {
		it("creates, inverts, isolates across tenants, and enforces FORCE RLS", async () => {
			const createdRes = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/relationships`,
				headers: {
					...authHeaders(true),
					"content-type": "application/json",
				},
				payload: {
					relatedPatientId: RELATED_PATIENT_ID,
					relationshipType: "parent",
					isLegalRepresentative: true,
					canSignConsents: true,
					canSpendFamilyWallet: true,
				},
			});
			assert.strictEqual(createdRes.statusCode, 201, createdRes.body);
			const createdJson = JSON.parse(createdRes.body) as {
				relationship: { id: string };
			};
			const createdRelId = createdJson.relationship.id;

			const inverseGet = await app.inject({
				method: "GET",
				url: `/api/patients/${RELATED_PATIENT_ID}/relationships`,
				headers: authHeaders(),
			});
			assert.strictEqual(inverseGet.statusCode, 200, inverseGet.body);
			const inverseJson = JSON.parse(inverseGet.body) as {
				count: number;
				relationships: Array<{ relationshipType: string; isInverse: boolean }>;
			};
			assert.strictEqual(inverseJson.count, 1);
			assert.strictEqual(inverseJson.relationships[0]?.relationshipType, "child");
			assert.strictEqual(inverseJson.relationships[0]?.isInverse, true);

			for (const probe of [
				{ method: "GET" as const, url: `/api/patients/${PATIENT_ID}/relationships` },
				{
					method: "POST" as const,
					url: `/api/patients/${PATIENT_ID}/relationships`,
					payload: { relatedPatientId: RELATED_PATIENT_ID, relationshipType: "parent" },
				},
				{
					method: "PATCH" as const,
					url: `/api/patients/${PATIENT_ID}/relationships/${createdRelId}`,
					payload: { isLegalRepresentative: false },
				},
				{
					method: "DELETE" as const,
					url: `/api/patients/${PATIENT_ID}/relationships/${createdRelId}`,
				},
			]) {
				const unauth = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						[ORGANIZATION_HEADER]: ORG_ID,
						organizationid: ORG_ID,
						...(probe.method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.strictEqual(
					unauth.statusCode,
					401,
					`${probe.method} ${probe.url}: ${unauth.body}`,
				);
			}

			const otherHeaders: Record<string, string> = {
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherStaffToken,
				[ORGANIZATION_HEADER]: ORG_ID,
				organizationid: ORG_ID,
			};

			const foreignGet = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/relationships`,
				headers: otherHeaders,
			});
			assert.strictEqual(foreignGet.statusCode, 404, foreignGet.body);

			// Реальный контракт POST /relationships для отсутствующих/чужих пациентов — 400 Bad Request
			const foreignPost = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/relationships`,
				headers: {
					...otherHeaders,
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
				},
				payload: {
					relatedPatientId: RELATED_PATIENT_ID,
					relationshipType: "parent",
				},
			});
			assert.strictEqual(foreignPost.statusCode, 400, foreignPost.body);
			assert.match(foreignPost.body, /не найдены в базе данных клиники/);

			const foreignPatch = await app.inject({
				method: "PATCH",
				url: `/api/patients/${PATIENT_ID}/relationships/${createdRelId}`,
				headers: {
					...otherHeaders,
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
				},
				payload: { isLegalRepresentative: false },
			});
			assert.strictEqual(foreignPatch.statusCode, 404, foreignPatch.body);

			const foreignDelete = await app.inject({
				method: "DELETE",
				url: `/api/patients/${PATIENT_ID}/relationships/${createdRelId}`,
				headers: { ...otherHeaders, "idempotency-key": randomUUID() },
			});
			assert.strictEqual(foreignDelete.statusCode, 404, foreignDelete.body);

			await withTxLocalRlsTesterRole(
				{
					tenantId: OTHER_ORG_ID,
					selectTables: ["patients", "patient_relationships"],
				},
				async (tx) => {
					assert.strictEqual(
						(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
						0,
					);
					assert.strictEqual(
						(await tx.select({ id: patientRelationships.id }).from(patientRelationships).where(eq(patientRelationships.organizationId, ORG_ID))).length,
						0,
					);
				},
			);

			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_ID,
					selectTables: ["patients", "patient_relationships"],
				},
				async (tx) => {
					assert.strictEqual(
						(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
						2,
					);
					assert.strictEqual(
						(await tx.select({ id: patientRelationships.id }).from(patientRelationships).where(eq(patientRelationships.organizationId, ORG_ID))).length,
						1,
					);
				},
			);
		});
	});

	describe("Domain Logic Verification: Dynamic Inversion & Legal Rights", () => {
		it("proves dynamic reciprocal inversion for all statutory roles", () => {
			const cases: [PatientRelationshipKind, PatientRelationshipKind][] = [
				["parent", "child"],
				["child", "parent"],
				["guardian", "ward"],
				["ward", "guardian"],
				["trustee", "ward"],
				["spouse", "spouse"],
				["sibling", "sibling"],
				["other", "other"],
			];

			for (const [direct, expectedInverse] of cases) {
				const calculated = invertRelationshipKind(direct);
				assert.strictEqual(
					calculated,
					expectedInverse,
					`Failed inversion for ${direct} -> expected ${expectedInverse}, got ${calculated}`,
				);
			}
		});

		it("proves RF legal representative consent rights under FZ-323 Art. 20 & 54", () => {
			const minorChildAge = 8;
			const adolescentAge = 16;

			const minorSelf = validateConsentSignatureAuthorization({
				patientAgeYears: minorChildAge,
				signerPatientId: "child-id",
				subjectPatientId: "child-id",
			});
			assert.strictEqual(minorSelf.isAuthorized, false);
			assert.strictEqual(minorSelf.requiresLegalRepresentative, true);

			const motherSigning = validateConsentSignatureAuthorization({
				patientAgeYears: minorChildAge,
				signerPatientId: "mother-id",
				subjectPatientId: "child-id",
				relationship: {
					relationshipType: "parent",
					isLegalRepresentative: true,
					documentProofNumber: "Свид. о рождении VII-МЮ 123456",
				},
			});
			assert.strictEqual(motherSigning.isAuthorized, true);
			assert.match(motherSigning.justificationRu, /VII-МЮ 123456/);

			const adolescentSelf = validateConsentSignatureAuthorization({
				patientAgeYears: adolescentAge,
				signerPatientId: "ado-id",
				subjectPatientId: "ado-id",
			});
			assert.strictEqual(adolescentSelf.isAuthorized, true);
			assert.strictEqual(adolescentSelf.requiresLegalRepresentative, false);
		});

		it("proves family wallet spend permission and balance authorization", () => {
			const depositBalance = 75000;
			const procedureCost = 45000;

			const parentSpend = validateFamilyWalletSpend({
				spenderPatientId: "parent-id",
				walletOwnerPatientId: "parent-id",
				requiredAmountKopecks: procedureCost,
				currentBalanceKopecks: depositBalance,
			});
			assert.strictEqual(parentSpend.isAuthorized, true);
			assert.strictEqual(parentSpend.remainingBalanceKopecks, 30000);

			const spouseSpend = validateFamilyWalletSpend({
				spenderPatientId: "spouse-id",
				walletOwnerPatientId: "head-id",
				requiredAmountKopecks: procedureCost,
				currentBalanceKopecks: depositBalance,
				relationship: {
					relationshipType: "spouse",
					canSpendFamilyWallet: true,
				},
			});
			assert.strictEqual(spouseSpend.isAuthorized, true);
			assert.strictEqual(spouseSpend.remainingBalanceKopecks, 30000);

			const unauthorizedSpend = validateFamilyWalletSpend({
				spenderPatientId: "sibling-id",
				walletOwnerPatientId: "head-id",
				requiredAmountKopecks: procedureCost,
				currentBalanceKopecks: depositBalance,
				relationship: {
					relationshipType: "sibling",
					canSpendFamilyWallet: false,
					isLegalRepresentative: false,
				},
			});
			assert.strictEqual(unauthorizedSpend.isAuthorized, false);
			assert.ok(unauthorizedSpend.failureReason);
			assert.match(unauthorizedSpend.failureReason, /не имеет полномочий/);
		});
	});
});

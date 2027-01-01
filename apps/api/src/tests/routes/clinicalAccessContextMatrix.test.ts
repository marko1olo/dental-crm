import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import {
	electronicPrescriptions,
	generatedDocuments,
	organizations,
	patients,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { registerAiAnalysisRoutes } from "../../routes/imaging/aiAnalysisRoutes.js";
import { registerStudiesRoutes } from "../../routes/imaging/studiesRoutes.js";
import { registerPrescriptionRoutes } from "../../routes/prescriptions.js";
import { registerDiaryRoutes } from "../../routes/diary.js";
import { registerPatientCrudRoutes } from "../../routes/patients/crudRoutes.js";
import { register as registerDocumentsVoid } from "../../routes/documents/void.js";
import { registerOutpatientRoutes } from "../../routes/outpatient.js";
import { registerTemplateAndSettingsRoutes } from "../../routes/outbox/templateAndSettingsRoutes.js";
import { registerPatientImplantsRoute } from "../../routes/clinicalImplants/patientImplantsRoute.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import {
	verifyPlanReadAccess,
	verifyPlanWriteAccess,
} from "../../routes/odontogram/planHelpers.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import {
	issueStaffSession,
	type IssuedStaffSession,
} from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE_NS = "clinicalAccessContextMatrix";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const OTHER_ORG_ID = fixtureUuid(FIXTURE_NS, 101);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 2);
const VISIT_ID = fixtureUuid(FIXTURE_NS, 3);
const PRESCRIPTION_ID = fixtureUuid(FIXTURE_NS, 4);
const CLINICAL_DOC_ID = fixtureUuid(FIXTURE_NS, 5);
const PLAN_ID = fixtureUuid(FIXTURE_NS, 6);

const USER_OWNER_INVESTOR_ID = fixtureUuid(FIXTURE_NS, 11);
const USER_OWNER_DOCTOR_ID = fixtureUuid(FIXTURE_NS, 12);
const USER_DOCTOR_ID = fixtureUuid(FIXTURE_NS, 13);
const USER_ADMIN_ID = fixtureUuid(FIXTURE_NS, 14);
const USER_CURATOR_ID = fixtureUuid(FIXTURE_NS, 15);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE_NS, 113);
const FAKE_VERIFY_ID = fixtureUuid(FIXTURE_NS, 99);

const TEST_SECRET = "clinical-access-matrix-secret-32c!".padEnd(48, "x");

interface TokenOverrides {
	clinicalRole?: string | null;
	canSignMedicalRecords?: boolean;
	isMedicalWorker?: boolean;
	specialties?: string[];
}

const issuedSessions = new Map<string, IssuedStaffSession>();

function makeHeaders(
	userId: string,
	role: string,
	extra?: TokenOverrides,
	orgId = ORG_ID,
): Record<string, string> {
	const session = issuedSessions.get(userId);
	if (!session) {
		throw new Error(`Missing issued staff session for user ${userId}`);
	}
	const clinicToken = signToken({ organizationId: orgId }, TEST_SECRET, 3600);
	if (!extra) {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: session.staffToken,
		};
	}
	const { token } = signTokenWithKeyRing(
		{
			organizationId: orgId,
			userId,
			role,
			type: "staff",
			sessionId: session.sessionId,
			...extra,
		},
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: token,
	};
}

function makeClinicOnlyHeaders(): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
	};
}

describe("Clinical Access Context Matrix (2-arg evaluateClinicalAccess & env-sniff ban)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
	};
	let app: FastifyInstance;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Clinical Matrix Test Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: USER_OWNER_INVESTOR_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Инвестор",
						email: "owner-investor@matrix-b225.local",
						passwordHash: "synthetic-hash",
						role: "owner",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: USER_OWNER_DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Врач",
						email: "owner-doctor@matrix-b225.local",
						passwordHash: "synthetic-hash",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: USER_DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Тестовый",
						email: "doctor@matrix-b225.local",
						passwordHash: "synthetic-hash",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: USER_ADMIN_ID,
						organizationId: ORG_ID,
						fullName: "Администратор Тестовый",
						email: "admin@matrix-b225.local",
						passwordHash: "synthetic-hash",
						role: "admin",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: USER_CURATOR_ID,
						organizationId: ORG_ID,
						fullName: "Куратор Тестовый",
						email: "curator@matrix-b225.local",
						passwordHash: "synthetic-hash",
						role: "curator",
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
					fullName: "Матрица Пациент Тестович",
					phone: "+79000000001",
					birthDate: "1990-05-10",
					status: "active",
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
				})
				.onConflictDoNothing();

			await tx
				.insert(electronicPrescriptions)
				.values({
					id: PRESCRIPTION_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					prescribingDoctorId: USER_DOCTOR_ID,
					doctorFullName: "Врач Тестовый",
					patientFullName: "Матрица Пациент Тестович",
					patientBirthDate: "1990-05-10",
					patientCardNumber: "CARD-MATRIX-001",
					prescriptionNumber: "RX-MATRIX-001",
					formType: "form_107_1_u",
					validityPeriod: "days_60",
					expiresAt: new Date(Date.now() + 60 * 86400_000),
					status: "draft",
				})
				.onConflictDoNothing();

			await tx
				.insert(generatedDocuments)
				.values({
					id: CLINICAL_DOC_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					kind: "dental_medical_card_043u",
					title: "Медицинская карта приёма",
					status: "issued",
					payloadJson: JSON.stringify({ clinical: true }),
				})
				.onConflictDoNothing();

			await tx
				.insert(treatmentPlans)
				.values({
					id: PLAN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Тестовый план лечения",
					status: "Draft",
					totalPrice: "10000.00",
					totalPriceKopecks: 1000000n,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Clinical Matrix Other Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Врач Чужой Клиники",
					email: "other-doctor@matrix-b225.local",
					passwordHash: "synthetic-hash",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		issuedSessions.clear();
		for (const seed of [
			{
				orgId: ORG_ID,
				id: USER_OWNER_INVESTOR_ID,
				fullName: "Владелец Инвестор",
				role: "owner",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
			{
				orgId: ORG_ID,
				id: USER_OWNER_DOCTOR_ID,
				fullName: "Владелец Врач",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
			{
				orgId: ORG_ID,
				id: USER_DOCTOR_ID,
				fullName: "Врач Тестовый",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
			{
				orgId: ORG_ID,
				id: USER_ADMIN_ID,
				fullName: "Администратор Тестовый",
				role: "admin",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
			{
				orgId: ORG_ID,
				id: USER_CURATOR_ID,
				fullName: "Куратор Тестовый",
				role: "curator",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
			{
				orgId: OTHER_ORG_ID,
				id: OTHER_DOCTOR_ID,
				fullName: "Врач Чужой Клиники",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		]) {
			issuedSessions.set(
				seed.id,
				await issueStaffSession({
					organizationId: seed.orgId,
					user: {
						id: seed.id,
						fullName: seed.fullName,
						role: seed.role,
						isMedicalWorker: seed.isMedicalWorker,
						canSignMedicalRecords: seed.canSignMedicalRecords,
					},
				}),
			);
		}

		app = createTenantTestApp();
		await registerAiAnalysisRoutes(app);
		await registerStudiesRoutes(app);
		await registerPrescriptionRoutes(app);
		await registerDiaryRoutes(app);
		await registerPatientCrudRoutes(app);
		await registerDocumentsVoid(app);
		await registerOutpatientRoutes(app);
		await registerTemplateAndSettingsRoutes(app);
		await registerPatientImplantsRoute(app);
		await app.register(treatmentPlanRoutes);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(USER_OWNER_INVESTOR_ID, ORG_ID);
		invalidateStaffSessionCache(USER_OWNER_DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(USER_DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(USER_ADMIN_ID, ORG_ID);
		invalidateStaffSessionCache(USER_CURATOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		issuedSessions.clear();
		await app.close();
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

	test("1. aiAnalysisRoutes & studiesQueryHandler: DENTAL_STATE_PERSISTENCE=off MUST NOT spoof role='doctor'", async () => {
		const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
		process.env.DENTAL_STATE_PERSISTENCE = "off";
		try {
			const clinicOnlyAi = await app.inject({
				method: "POST",
				url: "/api/imaging/ai-analysis",
				headers: {
					...makeClinicOnlyHeaders(),
					"content-type": "application/json",
				},
				payload: { imageBase64: "data:image/png;base64,AA==" },
			});
			assert.equal(
				clinicOnlyAi.statusCode,
				401,
				`Expected 401 StaffAuthRequired without staff token even with DENTAL_STATE_PERSISTENCE=off, got ${clinicOnlyAi.statusCode}: ${clinicOnlyAi.body}`,
			);
			assert.equal(clinicOnlyAi.json<{ error?: string }>().error, "StaffAuthRequired");

			const nonMedicalAi = await app.inject({
				method: "POST",
				url: "/api/imaging/ai-analysis",
				headers: {
					...makeHeaders(USER_ADMIN_ID, "admin"),
					"content-type": "application/json",
				},
				payload: { imageBase64: "data:image/png;base64,AA==" },
			});
			assert.equal(
				nonMedicalAi.statusCode,
				403,
				`Expected 403 PermissionDenied for non-medical staff token on /api/imaging/ai-analysis, got ${nonMedicalAi.statusCode}: ${nonMedicalAi.body}`,
			);

			const clinicOnlyStudies = await app.inject({
				method: "GET",
				url: "/api/imaging/studies",
				headers: makeClinicOnlyHeaders(),
			});
			assert.equal(
				clinicOnlyStudies.statusCode,
				401,
				`Expected 401 StaffAuthRequired on GET /api/imaging/studies without staff token even with DENTAL_STATE_PERSISTENCE=off, got ${clinicOnlyStudies.statusCode}`,
			);
			assert.equal(clinicOnlyStudies.json<{ error?: string }>().error, "StaffAuthRequired");

			const nonMedicalStudies = await app.inject({
				method: "GET",
				url: "/api/imaging/studies",
				headers: makeHeaders(USER_ADMIN_ID, "admin"),
			});
			assert.equal(
				nonMedicalStudies.statusCode,
				403,
				`Expected 403 PermissionDenied for non-medical staff token on GET /api/imaging/studies, got ${nonMedicalStudies.statusCode}`,
			);

			const doctorAi = await app.inject({
				method: "POST",
				url: "/api/imaging/ai-analysis",
				headers: {
					...makeHeaders(USER_DOCTOR_ID, "doctor"),
					"content-type": "application/json",
				},
				payload: {},
			});
			assert.equal(
				doctorAi.statusCode,
				400,
				`Expected real doctor token to pass auth and hit validation (400), got ${doctorAi.statusCode}`,
			);
		} finally {
			if (prevPersistence === undefined) delete process.env.DENTAL_STATE_PERSISTENCE;
			else process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
		}
	});

	test("2. verifyPlanReadAccess / verifyPlanWriteAccess block investor-owner (isMedicalWorker: false) and allow medical/solo owner", () => {
		assert.equal(verifyPlanReadAccess("owner", { isMedicalWorker: false }).allowed, false);
		assert.equal(verifyPlanWriteAccess("owner", { isMedicalWorker: false }).allowed, false);
		assert.equal(verifyPlanReadAccess("OWNER", { isMedicalWorker: false }).allowed, false);
		assert.equal(verifyPlanWriteAccess("OWNER", { isMedicalWorker: false }).allowed, false);

		assert.equal(verifyPlanReadAccess("owner").allowed, true);
		assert.equal(verifyPlanReadAccess("owner", { isMedicalWorker: true }).allowed, true);
		assert.equal(verifyPlanWriteAccess("owner").allowed, true);
		assert.equal(verifyPlanWriteAccess("owner", { isMedicalWorker: true }).allowed, true);
	});

	test("3. Investor-owner (owner + isMedicalWorker: false) gets 403 across P0 clinical endpoints", async () => {
		const investorHeaders = makeHeaders(USER_OWNER_INVESTOR_ID, "owner", {
			isMedicalWorker: false,
			canSignMedicalRecords: false,
		});

		const checks: Array<{ name: string; method: "GET" | "POST" | "PUT"; url: string; payload?: Record<string, unknown> | undefined }> = [
			{ name: "GET prescriptions", method: "GET", url: "/api/prescriptions" },
			{
				name: "POST prescriptions",
				method: "POST",
				url: "/api/prescriptions",
				payload: { patientId: PATIENT_ID },
			},
			{
				name: "GET diary visit",
				method: "GET",
				url: `/api/diaries/visit/${VISIT_ID}`,
			},
			{
				name: "POST diary",
				method: "POST",
				url: "/api/diaries",
				payload: { visitId: VISIT_ID, patientId: PATIENT_ID },
			},
			{
				name: "PUT outpatient verify",
				method: "PUT",
				url: `/api/outpatient/verify/${FAKE_VERIFY_ID}/status`,
				payload: { status: "approved" },
			},
			{
				name: "GET patients clinical search",
				method: "GET",
				url: "/api/patients?search=K04.0",
			},
			{
				name: "GET patient records",
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/records`,
			},
			{
				name: "POST documents void (clinical)",
				method: "POST",
				url: `/api/documents/${CLINICAL_DOC_ID}/void`,
				payload: {
					voidAttestation: {
						reason: "Проверка прав",
						confirmedByUserId: USER_OWNER_INVESTOR_ID,
					},
				},
			},
			{
				name: "GET patient treatment-plans",
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/treatment-plans`,
			},
			{
				name: "GET treatment-plan by id",
				method: "GET",
				url: `/api/treatment-plans/${PLAN_ID}`,
			},
			{
				name: "POST patient treatment-plans",
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/treatment-plans`,
				payload: { name: "План инвестора", items: [] },
			},
		];

		for (const check of checks) {
			const res = await app.inject({
				method: check.method,
				url: check.url,
				headers: {
					...investorHeaders,
					...(check.payload !== undefined ? { "content-type": "application/json" } : {}),
				},
				...(check.payload !== undefined ? { payload: check.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				403,
				`${check.name}: investor-owner must receive 403, got ${res.statusCode}: ${res.body}`,
			);
		}
	});

	test("4. Solo/medical owner (isMedicalWorker: true or omitted) keeps full clinical access", async () => {
		for (const extra of [
			{ isMedicalWorker: true, canSignMedicalRecords: true },
			undefined,
		]) {
			const headers = makeHeaders(USER_OWNER_DOCTOR_ID, "owner", extra);

			const rxRes = await app.inject({
				method: "GET",
				url: "/api/prescriptions",
				headers,
			});
			assert.equal(rxRes.statusCode, 200, `owner prescriptions failed: ${rxRes.body}`);

			const diaryRes = await app.inject({
				method: "GET",
				url: `/api/diaries/visit/${VISIT_ID}`,
				headers,
			});
			assert.equal(diaryRes.statusCode, 200, `owner diary failed: ${diaryRes.body}`);

			const searchRes = await app.inject({
				method: "GET",
				url: "/api/patients?search=K04.0",
				headers,
			});
			assert.equal(searchRes.statusCode, 200, `owner clinical search failed: ${searchRes.body}`);

			const recordsRes = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/records`,
				headers,
			});
			assert.equal(recordsRes.statusCode, 200, `owner patient records failed: ${recordsRes.body}`);

			const plansRes = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_ID}/treatment-plans`,
				headers,
			});
			assert.equal(plansRes.statusCode, 200, `owner treatment plans failed: ${plansRes.body}`);
		}
	});

	test("5. Clinical admin/curator (clinicalRole='doctor' or canSignMedicalRecords=true) succeed; plain admin/curator get 403", async () => {
		const plainAdmin = makeHeaders(USER_ADMIN_ID, "admin");
		const clinicalAdmin = makeHeaders(USER_ADMIN_ID, "admin", {
			clinicalRole: "doctor",
		});
		const signingAdmin = makeHeaders(USER_ADMIN_ID, "admin", {
			canSignMedicalRecords: true,
		});
		const plainCurator = makeHeaders(USER_CURATOR_ID, "curator");
		const clinicalCurator = makeHeaders(USER_CURATOR_ID, "curator", {
			clinicalRole: "doctor",
		});
		const signingCurator = makeHeaders(USER_CURATOR_ID, "curator", {
			canSignMedicalRecords: true,
		});

		// Prescriptions
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/prescriptions", headers: plainCurator })).statusCode,
			403,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/prescriptions", headers: clinicalCurator })).statusCode,
			200,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/prescriptions", headers: plainAdmin })).statusCode,
			403,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/prescriptions", headers: signingAdmin })).statusCode,
			200,
		);

		// Diary GET
		assert.equal(
			(await app.inject({ method: "GET", url: `/api/diaries/visit/${VISIT_ID}`, headers: plainAdmin })).statusCode,
			403,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: `/api/diaries/visit/${VISIT_ID}`, headers: clinicalAdmin })).statusCode,
			200,
		);

		// Patient records
		assert.equal(
			(await app.inject({ method: "GET", url: `/api/patients/${PATIENT_ID}/records`, headers: plainCurator })).statusCode,
			403,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: `/api/patients/${PATIENT_ID}/records`, headers: signingCurator })).statusCode,
			200,
		);

		// Clinical search
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/patients?search=K04.0", headers: plainAdmin })).statusCode,
			403,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/patients?search=K04.0", headers: clinicalAdmin })).statusCode,
			200,
		);

		// Outpatient verify: plain admin -> 403; clinical admin passes auth gate (404 on non-existent id, not 403)
		assert.equal(
			(
				await app.inject({
					method: "PUT",
					url: `/api/outpatient/verify/${FAKE_VERIFY_ID}/status`,
					headers: { ...plainAdmin, "content-type": "application/json" },
					payload: { status: "approved" },
				})
			).statusCode,
			403,
		);
		const clinVerifyRes = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${FAKE_VERIFY_ID}/status`,
			headers: { ...clinicalAdmin, "content-type": "application/json" },
			payload: { status: "approved" },
		});
		assert.notEqual(clinVerifyRes.statusCode, 403, `clinical admin should pass verify gate: ${clinVerifyRes.body}`);

		// Documents void (clinical): plain admin -> 403; signing admin passes clinical gate (400/200, not 403 PermissionDenied)
		const plainVoidRes = await app.inject({
			method: "POST",
			url: `/api/documents/${CLINICAL_DOC_ID}/void`,
			headers: { ...plainAdmin, "content-type": "application/json" },
			payload: { voidAttestation: { reason: "Тест" } },
		});
		assert.equal(plainVoidRes.statusCode, 403);
		const signingVoidRes = await app.inject({
			method: "POST",
			url: `/api/documents/${CLINICAL_DOC_ID}/void`,
			headers: { ...signingAdmin, "content-type": "application/json" },
			payload: { voidAttestation: { reason: "Тест" } },
		});
		assert.notEqual(signingVoidRes.statusCode, 403, `signing admin should pass clinical void gate: ${signingVoidRes.body}`);

		// Outbox PHI template preview
		const phiPayload = {
			channel: "sms",
			body: "Здравствуйте, {Пациент}!",
			values: { Пациент: "Иван" },
			allowPhi: true,
		};
		assert.equal(
			(
				await app.inject({
					method: "POST",
					url: "/api/communications/templates/preview",
					headers: { ...plainAdmin, "content-type": "application/json" },
					payload: phiPayload,
				})
			).statusCode,
			403,
		);
		assert.equal(
			(
				await app.inject({
					method: "POST",
					url: "/api/communications/templates/preview",
					headers: { ...clinicalAdmin, "content-type": "application/json" },
					payload: phiPayload,
				})
			).statusCode,
			200,
		);

		// Clinical implants
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/clinical/implants", headers: plainAdmin })).statusCode,
			403,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/clinical/implants", headers: signingAdmin })).statusCode,
			200,
		);
	});

	test("6. FORCE RLS & spoofed x-organization-id isolate clinical records across tenants", async () => {
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/prescriptions",
			headers: {
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		const spoofHeaders = {
			...makeHeaders(OTHER_DOCTOR_ID, "doctor", undefined, OTHER_ORG_ID),
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const rxSpoof = await app.inject({
			method: "GET",
			url: "/api/prescriptions",
			headers: spoofHeaders,
		});
		assert.equal(rxSpoof.statusCode, 200, rxSpoof.body);
		assert.equal(rxSpoof.body.includes(PRESCRIPTION_ID), false);
		assert.equal(rxSpoof.body.includes("RX-MATRIX-001"), false);

		const recordsSpoof = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/records`,
			headers: spoofHeaders,
		});
		assert.ok(recordsSpoof.statusCode === 404 || recordsSpoof.statusCode === 200, recordsSpoof.body);
		assert.equal(recordsSpoof.body.includes(PATIENT_ID), false);
		assert.equal(recordsSpoof.body.includes(VISIT_ID), false);

		const planSpoof = await app.inject({
			method: "GET",
			url: `/api/treatment-plans/${PLAN_ID}`,
			headers: spoofHeaders,
		});
		assert.equal(planSpoof.statusCode, 404, planSpoof.body);

		const voidSpoof = await app.inject({
			method: "POST",
			url: `/api/documents/${CLINICAL_DOC_ID}/void`,
			headers: { ...spoofHeaders, "content-type": "application/json" },
			payload: { voidAttestation: { reason: "Межтенантная проверка" } },
		});
		assert.equal(voidSpoof.statusCode, 404, voidSpoof.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: [
					"electronic_prescriptions",
					"generated_documents",
					"treatment_plans",
					"patients",
					"visits",
				],
			},
			async (tx) => {
				assert.equal(
					(
						await tx
							.select({ id: electronicPrescriptions.id })
							.from(electronicPrescriptions)
							.where(eq(electronicPrescriptions.id, PRESCRIPTION_ID))
					).length,
					0,
				);
				assert.equal(
					(
						await tx
							.select({ id: generatedDocuments.id })
							.from(generatedDocuments)
							.where(eq(generatedDocuments.id, CLINICAL_DOC_ID))
					).length,
					0,
				);
				assert.equal(
					(
						await tx
							.select({ id: treatmentPlans.id })
							.from(treatmentPlans)
							.where(eq(treatmentPlans.id, PLAN_ID))
					).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_ID)))
						.length,
					0,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.id, VISIT_ID))).length,
					0,
				);
			},
		);
	});
});

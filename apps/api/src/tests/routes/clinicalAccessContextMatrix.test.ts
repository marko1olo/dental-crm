import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { dbRaw } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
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
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";

const ORG_ID = "d4110000-0000-4000-8000-000000000001";
const PATIENT_ID = "d4110000-0000-4000-8000-000000000002";
const VISIT_ID = "d4110000-0000-4000-8000-000000000003";
const PRESCRIPTION_ID = "d4110000-0000-4000-8000-000000000004";
const CLINICAL_DOC_ID = "d4110000-0000-4000-8000-000000000005";
const PLAN_ID = "d4110000-0000-4000-8000-000000000006";

const USER_OWNER_INVESTOR_ID = "d4110000-0000-4000-8000-000000000011";
const USER_OWNER_DOCTOR_ID = "d4110000-0000-4000-8000-000000000012";
const USER_DOCTOR_ID = "d4110000-0000-4000-8000-000000000013";
const USER_ADMIN_ID = "d4110000-0000-4000-8000-000000000014";
const USER_CURATOR_ID = "d4110000-0000-4000-8000-000000000015";
const FAKE_VERIFY_ID = "d4110000-0000-4000-8000-000000000099";

const TEST_SECRET = "clinical-access-matrix-secret-32c!".padEnd(48, "x");

interface TokenOverrides {
	clinicalRole?: string | null;
	canSignMedicalRecords?: boolean;
	isMedicalWorker?: boolean;
	specialties?: string[];
}

function makeHeaders(
	userId: string,
	role: string,
	extra?: TokenOverrides,
): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{
				organizationId: ORG_ID,
				userId,
				role,
				type: "staff",
				...(extra ?? {}),
			},
			secret,
			3600,
		),
	};
}

function makeClinicOnlyHeaders(): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, secret, 3600),
	};
}

describe("Clinical Access Context Matrix (2-arg evaluateClinicalAccess & env-sniff ban)", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		resetAuthSecretCacheForTests();

		await dbRaw
			.insert(organizations)
			.values({ id: ORG_ID, name: "Clinical Matrix Test Clinic" })
			.onConflictDoNothing();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(users)
				.values([
					{
						id: USER_OWNER_INVESTOR_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Инвестор",
						email: "owner-investor@matrix.local",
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
						email: "owner-doctor@matrix.local",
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
						email: "doctor@matrix.local",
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
						email: "admin@matrix.local",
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
						email: "curator@matrix.local",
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

		app = Fastify({ logger: false });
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
		await app.close();
		// audit_events is append-only (FSTEC #21 trigger blocks DELETE), so we clean
		// mutable test fixtures while leaving synthetic users/org intact if referenced.
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.delete(electronicPrescriptions).where(eq(electronicPrescriptions.organizationId, ORG_ID));
			await tx.delete(generatedDocuments).where(eq(generatedDocuments.organizationId, ORG_ID));
			await tx.delete(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID));
			await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
			await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));
		});
		process.env = { ...originalEnv };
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
				403,
				`Expected 403 without staff role even with DENTAL_STATE_PERSISTENCE=off, got ${clinicOnlyAi.statusCode}: ${clinicOnlyAi.body}`,
			);

			const clinicOnlyStudies = await app.inject({
				method: "GET",
				url: "/api/imaging/studies",
				headers: makeClinicOnlyHeaders(),
			});
			assert.equal(
				clinicOnlyStudies.statusCode,
				403,
				`Expected 403 on GET /api/imaging/studies without staff role even with DENTAL_STATE_PERSISTENCE=off, got ${clinicOnlyStudies.statusCode}`,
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

		const checks: Array<{ name: string; method: "GET" | "POST" | "PUT"; url: string; payload?: unknown }> = [
			{ name: "GET prescriptions", method: "GET", url: "/api/prescriptions" },
			{
				name: "POST prescriptions",
				method: "POST",
				url: "/api/prescriptions",
				payload: { patientId: PATIENT_ID },
			},
			{
				name: "POST prescription sign-ukep",
				method: "POST",
				url: `/api/prescriptions/${PRESCRIPTION_ID}/sign-ukep`,
				payload: { pkcs7Signature: "dummy" },
			},
			{
				name: "GET prescription print-html",
				method: "GET",
				url: `/api/prescriptions/${PRESCRIPTION_ID}/print-html`,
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
});

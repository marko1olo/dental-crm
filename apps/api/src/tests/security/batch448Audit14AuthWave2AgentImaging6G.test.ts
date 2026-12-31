import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { isForeignUserSession } from "../../ai/session/copilotSessionTypes.js";
import { clinics, organizations, patients, users } from "../../db/schema.js";
import { registerAgentSessionRoutes } from "../../routes/agentSessionRoutes.js";
import { registerAgentChatRoutes } from "../../routes/agent/agentChatRoutes.js";
import { registerAgentToolsAndActionRoutes } from "../../routes/agent/agentToolsAndActionRoutes.js";
import { registerAgentV2V5BrainRoutes } from "../../routes/agent/agentV2V5BrainRoutes.js";
import { registerRecognitionRoutes } from "../../routes/ai/recognitionRoutes.js";
import { registerDiagnocatAnalyticsRoutes } from "../../routes/analytics/diagnocatRoutes.js";
import { registerTemplateCrudRoutes } from "../../routes/documentTemplatesModules/templateCrudRoutes.js";
import { registerFilesRoutes } from "../../routes/files.js";
import { registerImagingRoutes } from "../../routes/imaging.js";
import { registerImagingPlanningRoutes } from "../../routes/imaging_planning.js";
import { registerIngestionRoutes } from "../../routes/ingestion.js";
import { registerDiagnocatIntegrationRoutes } from "../../routes/integrations/diagnocat.js";
import { registerIntraoralScansRoutes } from "../../routes/intraoralScansRoutes.js";
import { registerOutpatientRoutes } from "../../routes/outpatient.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { registerPatientRecallRoutes } from "../../routes/patientRecall.js";
import { registerPatientRelationshipsRoutes } from "../../routes/patientRelationships.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { registerPrescriptionRoutes } from "../../routes/prescriptions.js";
import { registerRadiologyDicomRoutes } from "../../routes/radiology/dicomReceiverRoutes.js";
import { registerRadiology3dRoutes } from "../../routes/radiology3dRoutes.js";
import registerTemplateRoutes from "../../routes/templates.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "batch448Audit14AuthWave2";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const OWNER_ID = fixtureUuid(NAMESPACE, 3);
const DOCTOR_1_ID = fixtureUuid(NAMESPACE, 4);
const DOCTOR_2_ID = fixtureUuid(NAMESPACE, 5);
const MARKETER_ID = fixtureUuid(NAMESPACE, 6);
const PATIENT_ID = fixtureUuid(NAMESPACE, 10);
const MISSING_UUID = fixtureUuid(NAMESPACE, 99);
const TEST_SECRET = "batch448-audit14-auth-wave2-secret-".padEnd(48, "k");

type ProbeMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RouteProbe {
	readonly group: "agent" | "imaging" | "core";
	readonly method: ProbeMethod;
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const BARE_CLINIC_TOKEN_PROBES: readonly RouteProbe[] = [
	// Group 1 — Agent sessions, chat, tools, undo/style/ambient
	{ group: "agent", method: "GET", url: "/api/agent/sessions" },
	{ group: "agent", method: "POST", url: "/api/agent/sessions", payload: { title: "B448 test" } },
	{ group: "agent", method: "GET", url: `/api/agent/sessions/${MISSING_UUID}` },
	{ group: "agent", method: "PATCH", url: `/api/agent/sessions/${MISSING_UUID}`, payload: { title: "x" } },
	{ group: "agent", method: "DELETE", url: `/api/agent/sessions/${MISSING_UUID}` },
	{ group: "agent", method: "GET", url: `/api/agent/sessions/${MISSING_UUID}/messages` },
	{ group: "agent", method: "GET", url: `/api/agent/sessions/${MISSING_UUID}/events?afterSeq=0` },
	{ group: "agent", method: "POST", url: `/api/agent/sessions/${MISSING_UUID}/runs/${MISSING_UUID}/stop`, payload: {} },
	{ group: "agent", method: "POST", url: "/api/agent/chat", payload: { messages: [{ role: "user", content: "hi" }] } },
	{ group: "agent", method: "GET", url: "/api/agent/tools" },
	{ group: "agent", method: "GET", url: `/api/agent/undo/${MISSING_UUID}` },
	{ group: "agent", method: "POST", url: `/api/agent/undo/${MISSING_UUID}`, payload: {} },
	{ group: "agent", method: "GET", url: "/api/agent/style-profile" },
	{ group: "agent", method: "PUT", url: "/api/agent/style-profile", payload: {} },
	{ group: "agent", method: "POST", url: "/api/agent/style-profile/recompute", payload: {} },
	{ group: "agent", method: "GET", url: `/api/agent/ambient-evidence?visitId=${MISSING_UUID}` },

	// Group 2 — Imaging / CBCT / PACS / AI Recognition
	{ group: "imaging", method: "POST", url: "/api/imaging/ai-analysis", payload: {} },
	{ group: "imaging", method: "POST", url: `/api/imaging/studies/${MISSING_UUID}/analyze`, payload: {} },
	{ group: "imaging", method: "POST", url: "/api/imaging/cbct/implant-critic", payload: {} },
	{ group: "imaging", method: "POST", url: "/api/imaging/ai-feedback", payload: {} },
	{ group: "imaging", method: "GET", url: "/api/imaging/dicom/workbench-bundles" },
	{ group: "imaging", method: "POST", url: "/api/imaging/chunks/init", payload: {} },
	{ group: "imaging", method: "GET", url: `/api/imaging/chunks/${MISSING_UUID}` },
	{ group: "imaging", method: "GET", url: "/api/imaging/daemon/status" },
	{ group: "imaging", method: "POST", url: "/api/imaging/daemon/start", payload: {} },
	{ group: "imaging", method: "GET", url: "/api/imaging/cold-media/status" },
	{ group: "imaging", method: "GET", url: "/api/imaging/studies" },
	{ group: "imaging", method: "POST", url: "/api/imaging/imports/preview", payload: {} },
	{ group: "imaging", method: "POST", url: "/api/imaging/upload", payload: {} },
	{ group: "imaging", method: "GET", url: `/api/imaging/planning/load?studyUid=1.2.3&patientId=${PATIENT_ID}` },
	{ group: "imaging", method: "POST", url: "/api/imaging/planning/save", payload: {} },
	{ group: "imaging", method: "POST", url: "/api/imaging/cbct/initial-scout", payload: {} },
	{ group: "imaging", method: "GET", url: `/api/v1/scans/sessions/patient/${PATIENT_ID}` },
	{ group: "imaging", method: "GET", url: `/api/imaging/cbct/${MISSING_UUID}/digital-plan` },
	{ group: "imaging", method: "GET", url: "/api/radiology/dicom/server/status" },
	{ group: "imaging", method: "GET", url: "/api/radiology/dicom/ae-routes" },
	{ group: "imaging", method: "GET", url: "/api/ai/recognition-jobs" },
	{ group: "imaging", method: "GET", url: "/api/analytics/ai-diagnostics" },
	{ group: "imaging", method: "GET", url: `/api/clinical-ai/reports/${PATIENT_ID}` },
	{ group: "imaging", method: "GET", url: `/api/integrations/diagnocat/reports/${PATIENT_ID}` },

	// Group 3 — Files, patients, recalls, outpatient, prescriptions, ingestion, plans, templates, warranty
	{ group: "core", method: "GET", url: `/api/attachments/${MISSING_UUID}/download` },
	{ group: "core", method: "GET", url: `/api/patients/${PATIENT_ID}/attachments` },
	{ group: "core", method: "GET", url: `/api/files/visits/${MISSING_UUID}/attachments` },
	{ group: "core", method: "GET", url: "/api/patients" },
	{ group: "core", method: "GET", url: `/api/patients/${PATIENT_ID}/visits/recent-summary` },
	{ group: "core", method: "GET", url: "/api/patients/duplicates" },
	{ group: "core", method: "GET", url: `/api/patients/${PATIENT_ID}/relationships` },
	{ group: "core", method: "GET", url: "/api/recalls/candidates" },
	{ group: "core", method: "POST", url: "/api/recalls/invite", payload: {} },
	{ group: "core", method: "PATCH", url: `/api/recalls/${PATIENT_ID}/status`, payload: {} },
	{ group: "core", method: "GET", url: "/api/outpatient/verify" },
	{ group: "core", method: "GET", url: `/api/outpatient/verify/visit/${MISSING_UUID}/lock-status` },
	{ group: "core", method: "GET", url: "/api/prescriptions" },
	{ group: "core", method: "POST", url: "/api/prescriptions", payload: {} },
	{ group: "core", method: "POST", url: "/api/ingestion/extract", payload: {} },
	{ group: "core", method: "GET", url: "/api/treatment-plans" },
	{ group: "core", method: "POST", url: "/api/treatment-plans", payload: {} },
	{ group: "core", method: "GET", url: "/api/document-templates/variables" },
	{ group: "core", method: "GET", url: "/api/document-templates" },
	{ group: "core", method: "GET", url: "/api/templates" },
	{ group: "core", method: "POST", url: "/api/templates", payload: { title: "B448" } },
	{ group: "core", method: "POST", url: "/api/warranty/certificates", payload: {} },
	{ group: "core", method: "GET", url: `/api/warranty/certificates/${PATIENT_ID}` },
	{ group: "core", method: "GET", url: `/api/warranty/patient/${PATIENT_ID}` },
];

describe("Batch448 — Audit14 Auth Wave 2 (requireStaffToken + isForeignUserSession)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let bareClinicToken = "";
	let ownerStaffToken = "";
	let doctor1StaffToken = "";
	let doctor2StaffToken = "";
	let marketerStaffToken = "";

	function staffHeaders(staffToken: string, extra?: Record<string, string>): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: bareClinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			authorization: `Bearer ${staffToken}`,
			...extra,
		};
	}

	function bareClinicHeaders(extra?: Record<string, string>): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: bareClinicToken,
			authorization: `Bearer ${bareClinicToken}`,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Batch448 Auth Wave2 Clinic", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Main Branch" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Тест",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: DOCTOR_1_ID,
						organizationId: ORG_ID,
						fullName: "Врач Первый Тест",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: DOCTOR_2_ID,
						organizationId: ORG_ID,
						fullName: "Врач Второй Тест",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: MARKETER_ID,
						organizationId: ORG_ID,
						fullName: "Маркетолог Тест",
						role: "marketer",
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
					fullName: "Тестовый Пациент Волны",
					birthDate: "1991-04-15",
					phone: "+79994480001",
				})
				.onConflictDoNothing();
		});

		bareClinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);

		ownerStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: OWNER_ID,
					fullName: "Владелец Тест",
					role: "owner",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		doctor1StaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_1_ID,
					fullName: "Врач Первый Тест",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		doctor2StaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_2_ID,
					fullName: "Врач Второй Тест",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		marketerStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: MARKETER_ID,
					fullName: "Маркетолог Тест",
					role: "marketer",
					canSignMedicalRecords: false,
					isMedicalWorker: false,
				},
			})
		).staffToken;

		app = createTenantTestApp();
		await registerAgentSessionRoutes(app);
		await registerAgentChatRoutes(app);
		await registerAgentToolsAndActionRoutes(app);
		await registerAgentV2V5BrainRoutes(app);
		await registerImagingRoutes(app);
		await registerImagingPlanningRoutes(app);
		await registerIntraoralScansRoutes(app);
		await registerRadiology3dRoutes(app);
		await registerRadiologyDicomRoutes(app);
		await registerRecognitionRoutes(app);
		await registerDiagnocatAnalyticsRoutes(app);
		await registerDiagnocatIntegrationRoutes(app);
		await registerFilesRoutes(app);
		await registerPatientRoutes(app);
		await registerPatientDuplicateRoutes(app);
		await registerPatientRelationshipsRoutes(app);
		await registerPatientRecallRoutes(app);
		await registerOutpatientRoutes(app);
		await registerPrescriptionRoutes(app);
		await registerIngestionRoutes(app);
		await app.register(treatmentPlanRoutes);
		await registerTemplateCrudRoutes(app);
		await registerTemplateRoutes(app);
		await registerWarrantyRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(DOCTOR_1_ID, ORG_ID);
		invalidateStaffSessionCache(DOCTOR_2_ID, ORG_ID);
		invalidateStaffSessionCache(MARKETER_ID, ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("1. SSOT isForeignUserSession fails closed when principalUserId is missing for an owned session", () => {
		assert.equal(isForeignUserSession(DOCTOR_1_ID, null), true);
		assert.equal(isForeignUserSession(DOCTOR_1_ID, undefined), true);
		assert.equal(isForeignUserSession(DOCTOR_1_ID, DOCTOR_2_ID), true);
		assert.equal(isForeignUserSession(DOCTOR_1_ID, DOCTOR_1_ID), false);
		assert.equal(isForeignUserSession(null, DOCTOR_1_ID), false);
	});

	test("2. All 64 protected endpoints reject bare clinicToken with 401 StaffAuthRequired", async () => {
		for (const probe of BARE_CLINIC_TOKEN_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: bareClinicHeaders(
					probe.method === "GET" || probe.method === "DELETE"
						? undefined
						: { "idempotency-key": randomUUID() },
				),
				...(probe.payload !== undefined ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`[${probe.group}] ${probe.method} ${probe.url} must reject bare clinicToken with 401, got ${res.statusCode}: ${res.body}`,
			);
			const json = res.json() as { error?: unknown };
			assert.equal(
				json.error,
				"StaffAuthRequired",
				`[${probe.group}] ${probe.method} ${probe.url} expected StaffAuthRequired, got ${res.body}`,
			);
		}
	});

	test("3. Agent sessions enforce staff ownership (doctor2 gets 403, doctor1 gets 200)", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/agent/sessions",
			headers: staffHeaders(doctor1StaffToken, { "idempotency-key": randomUUID() }),
			payload: { title: "Личная сессия врача 1" },
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const sessionId = (createRes.json() as { id: string }).id;
		assert.ok(sessionId);

		for (const probe of [
			{ method: "GET" as const, url: `/api/agent/sessions/${sessionId}` },
			{ method: "PATCH" as const, url: `/api/agent/sessions/${sessionId}`, payload: { title: "Hijack" } },
			{ method: "DELETE" as const, url: `/api/agent/sessions/${sessionId}` },
			{ method: "GET" as const, url: `/api/agent/sessions/${sessionId}/messages` },
			{ method: "GET" as const, url: `/api/agent/sessions/${sessionId}/events?afterSeq=0` },
			{
				method: "POST" as const,
				url: `/api/agent/sessions/${sessionId}/runs/${randomUUID()}/stop`,
				payload: {},
			},
		]) {
			const hijackRes = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: staffHeaders(doctor2StaffToken, { "idempotency-key": randomUUID() }),
				...(probe.payload !== undefined ? { payload: probe.payload } : {}),
			});
			assert.equal(
				hijackRes.statusCode,
				403,
				`doctor2 must get 403 on ${probe.method} ${probe.url}, got ${hijackRes.statusCode}: ${hijackRes.body}`,
			);
		}

		const ownerGetRes = await app.inject({
			method: "GET",
			url: `/api/agent/sessions/${sessionId}`,
			headers: staffHeaders(doctor1StaffToken),
		});
		assert.equal(ownerGetRes.statusCode, 200, ownerGetRes.body);

		const ownerDelRes = await app.inject({
			method: "DELETE",
			url: `/api/agent/sessions/${sessionId}`,
			headers: staffHeaders(doctor1StaffToken, { "idempotency-key": randomUUID() }),
		});
		assert.equal(ownerDelRes.statusCode, 200, ownerDelRes.body);
	});

	test("4. Valid staffToken succeeds across Agent, Imaging, Files, Patients, Templates, Warranty", async () => {
		const okUrls = [
			"/api/agent/sessions",
			"/api/agent/tools",
			"/api/agent/style-profile",
			"/api/imaging/dicom/workbench-bundles",
			"/api/imaging/daemon/status",
			"/api/imaging/cold-media/status",
			"/api/imaging/studies",
			`/api/v1/scans/sessions/patient/${PATIENT_ID}`,
			"/api/radiology/dicom/server/status",
			"/api/radiology/dicom/ae-routes",
			"/api/ai/recognition-jobs",
			"/api/analytics/ai-diagnostics",
			`/api/clinical-ai/reports/${PATIENT_ID}`,
			`/api/patients/${PATIENT_ID}/attachments`,
			"/api/patients",
			`/api/patients/${PATIENT_ID}/visits/recent-summary`,
			"/api/patients/duplicates",
			`/api/patients/${PATIENT_ID}/relationships`,
			"/api/recalls/candidates",
			"/api/outpatient/verify",
			"/api/prescriptions",
			"/api/treatment-plans",
			"/api/document-templates/variables",
			"/api/templates",
			`/api/warranty/certificates/${PATIENT_ID}`,
			`/api/warranty/patient/${PATIENT_ID}`,
		];

		for (const url of okUrls) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: staffHeaders(ownerStaffToken),
			});
			assert.equal(
				res.statusCode,
				200,
				`owner staffToken expected 200 on GET ${url}, got ${res.statusCode}: ${res.body}`,
			);
		}
	});

	test("5. Non-clinical marketer staffToken gets 403 on imaging studies and clinical AI reports", async () => {
		for (const url of [
			"/api/imaging/studies",
			`/api/clinical-ai/reports/${PATIENT_ID}`,
		]) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: staffHeaders(marketerStaffToken),
			});
			assert.equal(
				res.statusCode,
				403,
				`marketer must get 403 on GET ${url}, got ${res.statusCode}: ${res.body}`,
			);
		}
	});

	test("6. Public dictionary, warranty check, and webhook routes remain unaffected by requireStaffToken", async () => {
		const teethRes = await app.inject({ method: "GET", url: "/api/catalogs/teeth" });
		assert.equal(teethRes.statusCode, 200, teethRes.body);

		const templatesRes = await app.inject({ method: "GET", url: "/api/outpatient/templates" });
		assert.equal(templatesRes.statusCode, 200, templatesRes.body);

		const warrantyNoToken = await app.inject({
			method: "GET",
			url: "/api/public/warranty/check?certNumber=MISSING-B448",
		});
		assert.equal(warrantyNoToken.statusCode, 404, warrantyNoToken.body);
		assert.equal((warrantyNoToken.json() as { error?: string }).error, "CertificateNotFound");

		const warrantyBareClinic = await app.inject({
			method: "GET",
			url: "/api/public/warranty/MISSING-B448",
			headers: bareClinicHeaders(),
		});
		assert.equal(warrantyBareClinic.statusCode, 404, warrantyBareClinic.body);
		assert.equal((warrantyBareClinic.json() as { error?: string }).error, "CertificateNotFound");

		const webhookRes = await app.inject({
			method: "POST",
			url: "/api/clinical-ai/webhook",
			payload: { patientId: PATIENT_ID },
		});
		assert.notEqual(
			(webhookRes.json() as { error?: string }).error,
			"StaffAuthRequired",
			`webhook must stay on defineWebhookRoute, got ${webhookRes.body}`,
		);
	});
});

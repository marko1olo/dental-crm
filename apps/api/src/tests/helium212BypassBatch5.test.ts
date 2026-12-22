import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { imagingStudies, organizations, patients, users } from "../db/schema.js";
import { dicomCrawlerDaemon } from "../services/dicom/DicomCrawlerDaemon.js";
import { registerAiAnalysisRoutes } from "../routes/imaging/aiAnalysisRoutes.js";
import { registerCbctCriticAndFeedbackRoutes } from "../routes/imaging/cbctCriticAndFeedbackRoutes.js";
import { registerCbctRoutes } from "../routes/imaging/cbctRoutes.js";
import { registerDicomRoutes } from "../routes/imaging/dicomRoutes.js";
import { registerStudiesRoutes } from "../routes/imaging/modules/studiesRegistration.js";
import { registerPacsRoutes } from "../routes/imaging/pacsRoutes.js";
import { registerSensorOfflineRoutes } from "../routes/imaging/sensorOfflineRoutes.js";
import { registerSanpinBactericidalRoutes } from "../routes/sanpin/bactericidalRoutes.js";
import { registerSanpinCleaningRoutes } from "../routes/sanpin/cleaningRoutes.js";
import { registerSanpinPsoRoutes } from "../routes/sanpin/psoRoutes.js";
import { registerSanpinRegulatoryExportAndShiftCloseRoutes } from "../routes/sanpin/regulatoryExportAndShiftCloseRoutes.js";
import { registerSanpinShiftAutofillRoutes } from "../routes/sanpin/shiftAutofillRoutes.js";
import { registerSanpinSterilizationRoutes } from "../routes/sanpin/sterilizationRoutes.js";
import { registerSanpinSummaryRoutes } from "../routes/sanpin/summaryRoutes.js";
import { registerSanpinTemperatureRoutes } from "../routes/sanpin/temperatureRoutes.js";
import { registerSanpinWasteAndBiohazardRoutes } from "../routes/sanpin/wasteAndBiohazardRoutes.js";
import { registerVisitConsumablesRoutes } from "../routes/visits/visitConsumablesRoutes.js";
import { registerVisitDraftRoutes } from "../routes/visits/visitDraftRoutes.js";
import { registerVisitOpenRoutes } from "../routes/visits/visitOpenRoutes.js";
import { registerVisitQualityRoutes } from "../routes/visits/visitQualityRoutes.js";
import { registerVisitQuickRoutes } from "../routes/visits/visitQuickRoutes.js";
import { registerVisitWorkOrderRoutes } from "../routes/visits/visitWorkOrderRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";

const FIXTURE_NS = `h212-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 5);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 6);
const OWNER_SESSION_ID = randomUUID();
const FOREIGN_OWNER_SESSION_ID = randomUUID();
const REVOKED_SESSION_ID = randomUUID();
const DUMMY_UUID = "00000000-0000-4000-8000-000000000212";
const ADMIN_SECRET = "h212-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h212-prod-auth-token-secret-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// imaging/aiAnalysisRoutes.ts
	{ label: "imaging ai-analysis", method: "POST", url: "/api/imaging/ai-analysis", payload: {} },
	{ label: "imaging study analyze", method: "POST", url: `/api/imaging/studies/${DUMMY_UUID}/analyze`, payload: {} },
	// imaging/cbctCriticAndFeedbackRoutes.ts
	{ label: "cbct implant-critic", method: "POST", url: "/api/imaging/cbct/implant-critic", payload: {} },
	{ label: "imaging ai-feedback", method: "POST", url: "/api/imaging/ai-feedback", payload: {} },
	// imaging/cbctRoutes.ts
	{ label: "dicom series-preview", method: "POST", url: "/api/imaging/dicom/series-preview", payload: {} },
	{ label: "dicom viewer-tool-state", method: "POST", url: "/api/imaging/dicom/viewer-tool-state", payload: {} },
	{ label: "dicom render-cache-plan", method: "POST", url: "/api/imaging/dicom/render-cache-plan", payload: {} },
	{ label: "dicom workstation-readiness", method: "POST", url: "/api/imaging/dicom/workstation-readiness", payload: {} },
	{ label: "dicom workbench-manifest", method: "POST", url: "/api/imaging/dicom/viewer-workbench-manifest", payload: {} },
	{ label: "dicom workbench-bundles post", method: "POST", url: "/api/imaging/dicom/workbench-bundles", payload: {} },
	{ label: "dicom workbench-bundles get", method: "GET", url: "/api/imaging/dicom/workbench-bundles" },
	{ label: "dicom local-folder-discovery", method: "POST", url: "/api/imaging/dicom/local-folder-discovery", payload: {} },
	{ label: "local-organizer scan-preview", method: "POST", url: "/api/imaging/local-organizer/scan-preview", payload: {} },
	{ label: "dicom folder-series-preview", method: "POST", url: "/api/imaging/dicom/folder-series-preview", payload: {} },
	{ label: "dicom first-frame-preview", method: "POST", url: "/api/imaging/dicom/first-frame-preview", payload: {} },
	{ label: "dicom folder-workup-plan", method: "POST", url: "/api/imaging/dicom/folder-workup-plan", payload: {} },
	// imaging/dicomRoutes.ts
	{ label: "dicom daemon status", method: "GET", url: "/api/imaging/daemon/status" },
	{ label: "dicom daemon start", method: "POST", url: "/api/imaging/daemon/start", payload: {} },
	{ label: "dicom daemon stop", method: "POST", url: "/api/imaging/daemon/stop", payload: {} },
	{ label: "dicom daemon scan-now", method: "POST", url: "/api/imaging/daemon/scan-now", payload: { __probe: true } },
	{ label: "dicom daemon config", method: "POST", url: "/api/imaging/daemon/config", payload: { __probe: true } },
	{ label: "dicom daemon pending", method: "GET", url: "/api/imaging/daemon/pending" },
	{ label: "dicom daemon bind-patient", method: "POST", url: "/api/imaging/daemon/bind-patient", payload: {} },
	{ label: "dicom daemon dismiss", method: "POST", url: "/api/imaging/daemon/dismiss", payload: {} },
	// imaging/modules/studiesRegistration.ts
	{ label: "imaging studies list", method: "GET", url: "/api/imaging/studies" },
	{ label: "imaging study get", method: "GET", url: `/api/imaging/studies/${DUMMY_UUID}` },
	{ label: "imaging viewer-session get", method: "GET", url: `/api/imaging/studies/${DUMMY_UUID}/viewer-session` },
	{ label: "imaging viewer-session put", method: "PUT", url: `/api/imaging/studies/${DUMMY_UUID}/viewer-session`, payload: {} },
	{ label: "imaging measurements get", method: "GET", url: `/api/imaging/studies/${DUMMY_UUID}/measurements` },
	{ label: "imaging measurements put", method: "PUT", url: `/api/imaging/studies/${DUMMY_UUID}/measurements`, payload: {} },
	{ label: "imaging study patch", method: "PATCH", url: `/api/imaging/studies/${DUMMY_UUID}`, payload: {} },
	{ label: "imaging study delete", method: "DELETE", url: `/api/imaging/studies/${DUMMY_UUID}` },
	{ label: "imaging preview svg", method: "GET", url: `/api/imaging/studies/${DUMMY_UUID}/preview.svg` },
	{ label: "imaging file stream", method: "GET", url: `/api/imaging/studies/${DUMMY_UUID}/file` },
	{ label: "imaging bind-patient", method: "POST", url: `/api/imaging/studies/${DUMMY_UUID}/bind-patient`, payload: {} },
	{ label: "imaging bind-visit", method: "POST", url: `/api/imaging/studies/${DUMMY_UUID}/bind-visit`, payload: {} },
	{ label: "imaging unbind-patient", method: "POST", url: `/api/imaging/studies/${DUMMY_UUID}/unbind-patient`, payload: {} },
	{ label: "imaging auto-bind-scan", method: "POST", url: "/api/imaging/studies/auto-bind-scan", payload: {} },
	{ label: "cbct-tuner patients", method: "GET", url: "/api/cbct-tuner/patients" },
	{ label: "cbct-tuner volume-binary", method: "GET", url: "/api/cbct-tuner/volume-binary" },
	// imaging/modules/coldMediaRoutes.ts
	{ label: "cold-media status list", method: "GET", url: "/api/imaging/cold-media/status" },
	{ label: "cold-media study status", method: "GET", url: `/api/imaging/studies/${DUMMY_UUID}/cold-status` },
	{ label: "cold-media study hydrate", method: "POST", url: `/api/imaging/studies/${DUMMY_UUID}/hydrate`, payload: {} },
	// imaging/pacsRoutes.ts
	{ label: "pacs imports preview", method: "POST", url: "/api/imaging/imports/preview", payload: {} },
	{ label: "pacs dicomweb check", method: "POST", url: "/api/imaging/dicomweb/check", payload: {} },
	{ label: "pacs dicom-server ping", method: "POST", url: "/api/integrations/dicom-server/ping", payload: {} },
	{ label: "pacs viewer-launch-manifest", method: "POST", url: "/api/imaging/dicom/viewer-launch-manifest", payload: {} },
	{ label: "pacs launch-external-viewer", method: "POST", url: "/api/imaging/launch-external-viewer", payload: {} },
	{ label: "pacs imports commit", method: "POST", url: "/api/imaging/imports/commit", payload: {} },
	{ label: "pacs folders scan-preview", method: "POST", url: "/api/imaging/folders/scan-preview", payload: {} },
	// imaging/sensorOfflineRoutes.ts & chunkedUploadRoutes.ts
	{ label: "sensor imaging upload", method: "POST", url: "/api/imaging/upload", payload: {} },
	{ label: "chunks init", method: "POST", url: "/api/imaging/chunks/init", payload: {} },
	{ label: "chunks get", method: "GET", url: `/api/imaging/chunks/${DUMMY_UUID}` },
	{ label: "chunks part put", method: "PUT", url: `/api/imaging/chunks/${DUMMY_UUID}/part`, payload: {} },
	{ label: "chunks complete", method: "POST", url: `/api/imaging/chunks/${DUMMY_UUID}/complete`, payload: {} },
	// visits/* (8 files)
	{ label: "visit consumables get", method: "GET", url: `/api/visits/${DUMMY_UUID}/consumables` },
	{ label: "visit consumables post", method: "POST", url: `/api/visits/${DUMMY_UUID}/consumables`, payload: {} },
	{ label: "visit draft autosave get", method: "GET", url: `/api/visits/${DUMMY_UUID}/draft/autosave` },
	{ label: "visit draft autosave put", method: "PUT", url: `/api/visits/${DUMMY_UUID}/draft/autosave`, payload: {} },
	{ label: "visit draft autosave post", method: "POST", url: `/api/visits/${DUMMY_UUID}/draft/autosave`, payload: {} },
	{ label: "visit draft accept", method: "POST", url: `/api/visits/${DUMMY_UUID}/draft/accept`, payload: {} },
	{ label: "visit complete", method: "POST", url: `/api/visits/${DUMMY_UUID}/complete`, payload: {} },
	{ label: "visit complete v1", method: "POST", url: `/api/v1/visits/${DUMMY_UUID}/complete`, payload: {} },
	{ label: "visit hygiene latest", method: "GET", url: `/api/patients/${DUMMY_UUID}/hygiene-indices/latest` },
	{ label: "visit hygiene post", method: "POST", url: `/api/visits/${DUMMY_UUID}/hygiene-indices`, payload: {} },
	{ label: "visit open get", method: "GET", url: `/api/appointments/${DUMMY_UUID}/visit` },
	{ label: "visit open post", method: "POST", url: `/api/appointments/${DUMMY_UUID}/visit`, payload: {} },
	{ label: "visit perio get", method: "GET", url: `/api/visits/${DUMMY_UUID}/perio` },
	{ label: "visit perio post", method: "POST", url: `/api/visits/${DUMMY_UUID}/perio`, payload: {} },
	{ label: "visit quality-control get", method: "GET", url: "/api/visits/quality-control" },
	{ label: "visit quality-control put", method: "PUT", url: `/api/visits/${DUMMY_UUID}/quality-control`, payload: {} },
	{ label: "visit quick post", method: "POST", url: "/api/visits/quick", payload: {} },
	{ label: "visit apply-plan-items", method: "POST", url: `/api/visits/${DUMMY_UUID}/apply-plan-items`, payload: {} },
	{ label: "visit complete-work-order", method: "POST", url: `/api/visits/${DUMMY_UUID}/complete-work-order`, payload: {} },
	// sanpin/sterilizationRoutes.ts + shared SANPIN_AUTH_OPTIONS callers
	{ label: "sanpin sterilization get", method: "GET", url: "/api/sanpin/sterilization" },
	{ label: "sanpin sterilization post", method: "POST", url: "/api/sanpin/sterilization", payload: {} },
	{ label: "sanpin sterilization quick-norm", method: "POST", url: "/api/sanpin/sterilization/quick-norm", payload: {} },
	{ label: "sanpin daily-tests get", method: "GET", url: "/api/sanpin/sterilization/daily-tests" },
	{ label: "sanpin equipments get", method: "GET", url: "/api/sanpin/sterilization/equipments" },
	{ label: "sanpin autoclave-import", method: "POST", url: "/api/sanpin/sterilization/autoclave-import", payload: {} },
	{ label: "sanpin summary", method: "GET", url: "/api/registers/summary" },
	{ label: "sanpin cleaning get", method: "GET", url: "/api/registers/cleaning" },
	{ label: "sanpin pso get", method: "GET", url: "/api/registers/pso" },
	{ label: "sanpin bactericidal equipments", method: "GET", url: "/api/registers/bactericidal/equipments" },
	{ label: "sanpin temperature equipments", method: "GET", url: "/api/registers/temperature-humidity/equipments" },
	{ label: "sanpin medical-waste get", method: "GET", url: "/api/registers/medical-waste" },
	{ label: "sanpin regulatory-export", method: "GET", url: "/api/registers/regulatory-export" },
	{ label: "sanpin autofill-shift", method: "POST", url: "/api/registers/autofill-shift", payload: {} },
];

describe("Helium-212 allowAdminSecretBypass Batch 5 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		await dbRaw.insert(organizations).values([
			{ id: ORG_ID, name: "Helium-212 Batch 5 Clinic", inn: "7700000212" },
			{ id: FOREIGN_ORG_ID, name: "Helium-212 Foreign Clinic", inn: "7700000213" },
		]);
		await dbRaw.insert(users).values([
			{
				id: OWNER_USER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Тестовый Б5",
				role: "owner",
				loginId: `h212-owner-${OWNER_USER_ID.slice(0, 8)}`,
				currentSessionId: OWNER_SESSION_ID,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			},
			{
				id: FOREIGN_OWNER_ID,
				organizationId: FOREIGN_ORG_ID,
				fullName: "Чужой Владелец Б5",
				role: "owner",
				loginId: `h212-fowner-${FOREIGN_OWNER_ID.slice(0, 8)}`,
				currentSessionId: FOREIGN_OWNER_SESSION_ID,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			},
			{
				id: REVOKED_USER_ID,
				organizationId: ORG_ID,
				fullName: "Отозванная Сессия Б5",
				role: "owner",
				loginId: `h212-revoked-${REVOKED_USER_ID.slice(0, 8)}`,
				currentSessionId: randomUUID(),
				isActive: true,
			},
		]);
		await dbRaw.insert(patients).values({
			id: FOREIGN_PATIENT_ID,
			organizationId: FOREIGN_ORG_ID,
			fullName: "Чужой Пациент Б5",
			status: "active",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		staffToken = signToken(
			{
				userId: OWNER_USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: OWNER_SESSION_ID,
			},
			authTokenSecret(),
		);
		revokedStaffToken = signToken(
			{
				userId: REVOKED_USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				sessionId: REVOKED_SESSION_ID,
			},
			authTokenSecret(),
		);

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerAiAnalysisRoutes(app);
		await registerCbctCriticAndFeedbackRoutes(app);
		await registerCbctRoutes(app);
		await registerStudiesRoutes(app);
		await registerPacsRoutes(app);
		await registerSensorOfflineRoutes(app);
		await registerDicomRoutes(app);
		registerVisitQuickRoutes(app);
		registerVisitOpenRoutes(app);
		registerVisitDraftRoutes(app);
		registerVisitQualityRoutes(app);
		registerVisitWorkOrderRoutes(app);
		registerVisitConsumablesRoutes(app);
		registerSanpinSterilizationRoutes(app);
		registerSanpinSummaryRoutes(app);
		registerSanpinPsoRoutes(app);
		registerSanpinBactericidalRoutes(app);
		registerSanpinCleaningRoutes(app);
		registerSanpinWasteAndBiohazardRoutes(app);
		registerSanpinTemperatureRoutes(app);
		registerSanpinShiftAutofillRoutes(app);
		registerSanpinRegulatoryExportAndShiftCloseRoutes(app);
		await app.ready();
	});

	after(async () => {
		dicomCrawlerDaemon.stop();
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		await dbRaw.delete(imagingStudies).where(eq(imagingStudies.organizationId, ORG_ID));
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with forged/valid x-dente-admin-secret returns 401/403 on every route", async () => {
		for (const probe of HARDENED_PROBES) {
			for (const secretHeader of ["forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						"x-dente-admin-secret": secretHeader,
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode === 401 || res.statusCode === 403,
					true,
					`${probe.label} (${secretHeader}): expected 401/403, got ${res.statusCode} (${res.body})`,
				);
				assert.equal(
					res.body.includes("OrgRequired"),
					false,
					`${probe.label}: admin secret bypassed AuthRequired into OrgRequired`,
				);
			}
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 on hardened imaging, visits, and sanpin routes", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "imaging ai-analysis", method: "POST", url: "/api/imaging/ai-analysis", payload: {} },
			{ label: "imaging studies list", method: "GET", url: "/api/imaging/studies" },
			{ label: "dicom daemon status", method: "GET", url: "/api/imaging/daemon/status" },
			{ label: "cold-media status", method: "GET", url: "/api/imaging/cold-media/status" },
			{ label: "chunks init", method: "POST", url: "/api/imaging/chunks/init", payload: {} },
			{ label: "visit consumables", method: "GET", url: `/api/visits/${DUMMY_UUID}/consumables` },
			{ label: "visit open get", method: "GET", url: `/api/appointments/${DUMMY_UUID}/visit` },
			{ label: "visit quality-control", method: "GET", url: "/api/visits/quality-control" },
			{ label: "sanpin sterilization", method: "GET", url: "/api/sanpin/sterilization" },
			{ label: "sanpin summary", method: "GET", url: "/api/registers/summary" },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: revoked session must return 401, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: foreign organizationId header and foreign patient are rejected (403/404)", async () => {
		const foreignOrgToken = signToken(
			{
				userId: OWNER_USER_ID,
				organizationId: FOREIGN_ORG_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: OWNER_SESSION_ID,
			},
			authTokenSecret(),
		);
		const mismatchRes = await app.inject({
			method: "GET",
			url: "/api/imaging/studies",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: foreignOrgToken,
				"x-organization-id": FOREIGN_ORG_ID,
			},
		});
		assert.equal(
			mismatchRes.statusCode === 401 || mismatchRes.statusCode === 403,
			true,
			`expected 401/403 on mismatched org session, got ${mismatchRes.statusCode} (${mismatchRes.body})`,
		);

		const chunkRes = await app.inject({
			method: "POST",
			url: "/api/imaging/chunks/init",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: {
				patientId: FOREIGN_PATIENT_ID,
				fileName: "scan.dcm",
				fileSizeBytes: 1024,
				totalChunks: 1,
				chunkSizeBytes: 1024,
				fileSha256: "a".repeat(64),
			},
		});
		assert.equal(
			chunkRes.statusCode === 403 || chunkRes.statusCode === 404,
			true,
			`foreign patient chunks/init expected 403/404, got ${chunkRes.statusCode} (${chunkRes.body})`,
		);

		const uploadRes = await app.inject({
			method: "POST",
			url: `/api/imaging/upload?patientId=${FOREIGN_PATIENT_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
				"x-organization-id": FOREIGN_ORG_ID,
			},
		});
		assert.equal(
			uploadRes.statusCode === 403 || uploadRes.statusCode === 404,
			true,
			`foreign patient upload expected 403/404, got ${uploadRes.statusCode} (${uploadRes.body})`,
		);
	});

	test("NODE_ENV=production: active staffToken + clinicToken pass authentication on every hardened route", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000212",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid active staffToken returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit AuthRequired`,
			);
		}
	});
});

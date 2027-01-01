import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	users,
} from "../db/schema.js";
import { registerCbctInitialScoutRoutes } from "../routes/cbctInitialScoutRoutes.js";
import { registerClinicWorkflowsRoutes } from "../routes/clinicWorkflows.js";
import { registerClinicalProtocolRoutes } from "../routes/clinicalRoutes/clinicalProtocolHandlers.js";
import { registerClinicalTreatmentRoutes } from "../routes/clinicalRoutes/clinicalTreatmentHandlers.js";
import { registerImagingPlanningRoutes } from "../routes/imaging_planning.js";
import { registerImportRoutes } from "../routes/imports.js";
import { registerIngestionRoutes } from "../routes/ingestion.js";
import { registerClaimApprovalRoutes } from "../routes/insuranceRoutes/claimApprovalHandlers.js";
import { registerDmsRegistryRoutes } from "../routes/insuranceRoutes/dmsRegistries/index.js";
import { registerGuaranteeLetterQueryRoutes } from "../routes/insuranceRoutes/guaranteeLetterModules/guaranteeLetterQueryHandlers.js";
import { registerInsuranceAnalyticsRoutes } from "../routes/insuranceRoutes/insuranceAnalyticsHandlers.js";
import { registerPolicyQueryRoutes } from "../routes/insuranceRoutes/policyModules/policyQueryHandlers.js";
import { registerAggregatorsRouteEndpoints } from "../routes/integrations/aggregators/aggregatorsRoutes.js";
import { registerCalendarSyncRoutes } from "../routes/integrations/calendarSyncRoutes.js";
import { registerProdoctorovRouteEndpoints } from "../routes/integrations/prodoctorov/prodoctorovRouteHandlers.js";
import { registerIntraoralScansRoutes } from "../routes/intraoralScansRoutes.js";
import { registerLeadBatchOperationsRoutes } from "../routes/leadsModules/leadBatchOperationsRoutes.js";
import { registerLeadConversionRoutes } from "../routes/leadsModules/leadConversionRoutes.js";
import { registerLeadLifecycleRoutes } from "../routes/leadsModules/leadLifecycleRoutes.js";
import { registerLeadSourceAnalyticsRoutes } from "../routes/leadsModules/leadSourceAnalyticsRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import { resetKeyRingCacheForTests } from "../security/keyRing.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession, revokeAllStaffSessionsForUser } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE_NS = "helium223BypassBatch10";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 5);
const SOLO_DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 6);
const REGISTRAR_USER_ID = fixtureUuid(FIXTURE_NS, 7);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 8);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000223";
const ADMIN_SECRET = "h223-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h223-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h223-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// insuranceRoutes (5 files, 8 flags)
	{
		label: "insurance split-invoice",
		method: "POST",
		url: "/api/insurance/split-invoice",
		payload: { items: [] },
	},
	{
		label: "insurance claims transition-status",
		method: "POST",
		url: "/api/insurance/claims/transition-status",
		payload: { letterId: DUMMY_UUID, status: "active" },
	},
	{
		label: "insurance pre-auth request",
		method: "POST",
		url: "/api/insurance/pre-auth/request",
		payload: { patientId: DUMMY_UUID, estimatedCostKopecks: 10000 },
	},
	{ label: "dms registries list", method: "GET", url: "/api/insurance/dms-registries" },
	{ label: "dms registry detail", method: "GET", url: `/api/insurance/dms-registries/${DUMMY_UUID}` },
	{ label: "guarantee letters list", method: "GET", url: "/api/insurance/guarantee-letters" },
	{ label: "guarantee letter detail", method: "GET", url: `/api/insurance/guarantee-letters/${DUMMY_UUID}` },
	{ label: "insurance registry", method: "GET", url: "/api/insurance/registry" },
	{ label: "insurance contracts", method: "GET", url: "/api/insurance/contracts" },
	{ label: "insurance insurers", method: "GET", url: "/api/insurance/insurers" },
	{ label: "insurance contract detail", method: "GET", url: `/api/insurance/contracts/${DUMMY_UUID}` },
	{
		label: "insurance calculate-coverage",
		method: "POST",
		url: `/api/insurance/contracts/${DUMMY_UUID}/calculate-coverage`,
		payload: { items: [] },
	},
	// integrations (3 files, 3 flags)
	{ label: "aggregators settings get", method: "GET", url: "/api/integrations/aggregators/settings" },
	{
		label: "aggregators settings put",
		method: "PUT",
		url: "/api/integrations/aggregators/settings",
		payload: { channel: "yandex_maps", isEnabled: false },
	},
	{ label: "aggregators roi", method: "GET", url: "/api/integrations/aggregators/roi" },
	{ label: "calendar-sync config get", method: "GET", url: "/api/integrations/calendar-sync/config" },
	{ label: "calendar-sync feed-url get", method: "GET", url: "/api/integrations/calendar-sync/feed-url" },
	{ label: "calendar-sync push", method: "POST", url: "/api/integrations/calendar-sync/push", payload: {} },
	{ label: "medflex settings get", method: "GET", url: "/api/integrations/medflex/settings" },
	{ label: "medflex settings put", method: "PUT", url: "/api/integrations/medflex/settings", payload: {} },
	{ label: "medflex doctor-mappings get", method: "GET", url: "/api/integrations/medflex/doctor-mappings" },
	{ label: "medflex webhook-logs get", method: "GET", url: "/api/integrations/medflex/webhook-logs" },
	{ label: "prodoctorov pricelist (no clinicExternalId)", method: "GET", url: "/api/integrations/prodoctorov/pricelist.xml" },
	{ label: "prodoctorov slots (no clinicExternalId)", method: "GET", url: "/api/integrations/prodoctorov/slots" },
	// intraoralScansRoutes (1 file, 1 flag)
	{ label: "intraoral scans session post", method: "POST", url: "/api/v1/scans/session", payload: {} },
	{ label: "intraoral scans patient list", method: "GET", url: `/api/v1/scans/sessions/patient/${DUMMY_UUID}` },
	{ label: "intraoral scans session get", method: "GET", url: `/api/v1/scans/sessions/${DUMMY_UUID}` },
	{ label: "intraoral scans file get", method: "GET", url: `/api/v1/scans/files/${DUMMY_UUID}/upper.stl` },
	// imports, ingestion, imaging_planning, cbctInitialScout, clinicWorkflows (5 files, 6 flags)
	{ label: "imports patients intake", method: "POST", url: "/api/imports/patients/intake", payload: {} },
	{ label: "imports patients commit", method: "POST", url: "/api/imports/patients/commit", payload: {} },
	{ label: "ingestion extract", method: "POST", url: "/api/ingestion/extract", payload: {} },
	{ label: "imaging planning save", method: "POST", url: "/api/imaging/planning/save", payload: {} },
	{
		label: "imaging planning load",
		method: "GET",
		url: `/api/imaging/planning/load?patientId=${DUMMY_UUID}&studyUid=1.2.3`,
	},
	{ label: "cbct initial-scout", method: "POST", url: "/api/imaging/cbct/initial-scout", payload: {} },
	{ label: "cbct opg-multimodal-batch", method: "POST", url: "/api/imaging/cbct/opg-multimodal-batch", payload: {} },
	{ label: "cbct background-slicer-propose", method: "POST", url: "/api/imaging/cbct/background-slicer-propose", payload: {} },
	{ label: "clinic workflows list", method: "GET", url: "/api/clinic/workflows" },
	{ label: "clinic workflows create", method: "POST", url: "/api/clinic/workflows", payload: {} },
	{ label: "clinic workflows toggle", method: "POST", url: `/api/clinic/workflows/${DUMMY_UUID}/toggle`, payload: {} },
	{ label: "clinic workflows delete", method: "DELETE", url: `/api/clinic/workflows/${DUMMY_UUID}` },
	// clinicalRoutes (2 files, 2 flags)
	{ label: "clinical rules evaluate", method: "POST", url: "/api/clinical/rules/evaluate", payload: {} },
	{ label: "clinical rules list", method: "GET", url: "/api/clinical/rules" },
	{ label: "clinical rules create", method: "POST", url: "/api/clinical/rules", payload: {} },
	{ label: "clinical rules patch", method: "PATCH", url: `/api/clinical/rules/${DUMMY_UUID}`, payload: {} },
	{ label: "clinical rules delete", method: "DELETE", url: `/api/clinical/rules/${DUMMY_UUID}` },
	{ label: "clinical tasks list", method: "GET", url: "/api/clinical/tasks" },
	// leadsModules (4 files, 5 flags)
	{ label: "leads batch-stage", method: "POST", url: "/api/leads/batch-stage", payload: {} },
	{ label: "leads convert", method: "POST", url: `/api/leads/${DUMMY_UUID}/convert`, payload: {} },
	{ label: "leads create-patient", method: "POST", url: `/api/leads/${DUMMY_UUID}/create-patient`, payload: {} },
	{ label: "leads list", method: "GET", url: "/api/leads" },
	{ label: "leads create", method: "POST", url: "/api/leads", payload: {} },
	{ label: "leads stage patch", method: "PATCH", url: `/api/leads/${DUMMY_UUID}/stage`, payload: {} },
	{ label: "leads stage-history", method: "GET", url: `/api/leads/${DUMMY_UUID}/stage-history` },
	{ label: "leads status patch", method: "PATCH", url: `/api/leads/${DUMMY_UUID}/status`, payload: {} },
	{ label: "leads pipeline-metrics", method: "GET", url: "/api/leads/pipeline-metrics" },
];

const STAFF_REQUIRED_PROBES: readonly RouteProbe[] = [
	{ label: "insurance claims transition-status", method: "POST", url: "/api/insurance/claims/transition-status", payload: { letterId: DUMMY_UUID, status: "active" } },
	{ label: "guarantee letters list", method: "GET", url: "/api/insurance/guarantee-letters" },
	{ label: "calendar-sync config get", method: "GET", url: "/api/integrations/calendar-sync/config" },
	{ label: "imports patients intake", method: "POST", url: "/api/imports/patients/intake", payload: {} },
	{ label: "imports patients commit", method: "POST", url: "/api/imports/patients/commit", payload: {} },
	{ label: "leads batch-stage", method: "POST", url: "/api/leads/batch-stage", payload: {} },
	{ label: "leads convert", method: "POST", url: `/api/leads/${DUMMY_UUID}/convert`, payload: {} },
	{ label: "leads create", method: "POST", url: "/api/leads", payload: {} },
];

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{ label: "foreign imaging planning load", method: "GET", url: `/api/imaging/planning/load?patientId=${FOREIGN_PATIENT_ID}&studyUid=1.2.3` },
	{
		label: "foreign imaging planning save",
		method: "POST",
		url: "/api/imaging/planning/save",
		payload: { patientId: FOREIGN_PATIENT_ID, studyInstanceUid: "1.2.3" },
	},
	{
		label: "foreign insurance pre-auth",
		method: "POST",
		url: "/api/insurance/pre-auth/request",
		payload: { patientId: FOREIGN_PATIENT_ID, estimatedCostKopecks: 10000 },
	},
	{
		label: "foreign leads create with patientId",
		method: "POST",
		url: "/api/leads",
		payload: { name: "Чужой лид", patientId: FOREIGN_PATIENT_ID },
	},
];

describe("Helium-223 allowAdminSecretBypass Batch 10 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let soloDoctorToken = "";
	let registrarToken = "";
	let ownerSessionId = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevClinicEncKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevClinicEncKeys = process.env.CLINIC_ENCRYPTION_KEYS;
	const prevEncKeysJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-223 Batch 10 Clinic", inn: "7700000223", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_USER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Тестовый Б10",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: SOLO_DOCTOR_USER_ID,
						organizationId: ORG_ID,
						fullName: "Соло Врач Б10",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: REGISTRAR_USER_ID,
						organizationId: ORG_ID,
						fullName: "Регистратор Б10",
						role: "registrar",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: REVOKED_USER_ID,
						organizationId: ORG_ID,
						fullName: "Отозванная Сессия Б10",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Helium-223 Foreign Clinic", inn: "7700000224", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Б10",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: FOREIGN_PATIENT_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Пациент Б10",
					phone: "+79000000223",
					status: "active",
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_USER_ID,
				fullName: "Владелец Тестовый Б10",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		staffToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		const soloIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: SOLO_DOCTOR_USER_ID,
				fullName: "Соло Врач Б10",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		soloDoctorToken = soloIssued.staffToken;

		const regIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: REGISTRAR_USER_ID,
				fullName: "Регистратор Б10",
				role: "registrar",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		registrarToken = regIssued.staffToken;

		const revokedIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: REVOKED_USER_ID,
				fullName: "Отозванная Сессия Б10",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		revokedStaffToken = revokedIssued.staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h223_regression_revoked_probe",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});

		await registerClaimApprovalRoutes(app);
		await registerDmsRegistryRoutes(app);
		registerGuaranteeLetterQueryRoutes(app);
		await registerInsuranceAnalyticsRoutes(app);
		await registerPolicyQueryRoutes(app);
		await registerAggregatorsRouteEndpoints(app);
		await registerCalendarSyncRoutes(app);
		await registerProdoctorovRouteEndpoints(app);
		await registerIntraoralScansRoutes(app);
		await registerImportRoutes(app);
		await registerIngestionRoutes(app);
		await registerImagingPlanningRoutes(app);
		await registerCbctInitialScoutRoutes(app);
		await registerClinicWorkflowsRoutes(app);
		await registerClinicalProtocolRoutes(app);
		await registerClinicalTreatmentRoutes(app);
		await registerLeadBatchOperationsRoutes(app);
		await registerLeadConversionRoutes(app);
		await registerLeadLifecycleRoutes(app);
		await registerLeadSourceAnalyticsRoutes(app);

		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(SOLO_DOCTOR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(REGISTRAR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevClinicEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncKey;
		if (prevClinicEncKeys === undefined) delete process.env.CLINIC_ENCRYPTION_KEYS;
		else process.env.CLINIC_ENCRYPTION_KEYS = prevClinicEncKeys;
		if (prevEncKeysJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevEncKeysJson;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with missing/forged/valid x-dente-admin-secret returns 401/403 (no OrgRequired)", async () => {
		for (const probe of HARDENED_PROBES) {
			for (const secretHeader of ["", "forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						...(secretHeader ? { "x-dente-admin-secret": secretHeader } : {}),
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode === 401 || res.statusCode === 403,
					true,
					`${probe.label} (${secretHeader || "none"}): expected 401/403, got ${res.statusCode} (${res.body})`,
				);
				assert.equal(
					res.body.includes("OrgRequired"),
					false,
					`${probe.label}: admin secret bypassed AuthRequired into OrgRequired`,
				);
			}
		}
	});

	test("NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken never grants admin_secret privilege", async () => {
		for (const probe of STAFF_REQUIRED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 401 || res.statusCode === 403,
				true,
				`${probe.label}: clinicToken + adminSecret must return 401/403, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "insurance registry", method: "GET", url: "/api/insurance/registry" },
			{ label: "guarantee letters", method: "GET", url: "/api/insurance/guarantee-letters" },
			{ label: "aggregators settings", method: "GET", url: "/api/integrations/aggregators/settings" },
			{ label: "calendar-sync config", method: "GET", url: "/api/integrations/calendar-sync/config" },
			{ label: "medflex settings", method: "GET", url: "/api/integrations/medflex/settings" },
			{ label: "intraoral scans list", method: "GET", url: `/api/v1/scans/sessions/patient/${DUMMY_UUID}` },
			{ label: "imports intake", method: "POST", url: "/api/imports/patients/intake", payload: {} },
			{ label: "ingestion extract", method: "POST", url: "/api/ingestion/extract", payload: {} },
			{ label: "imaging planning load", method: "GET", url: `/api/imaging/planning/load?patientId=${DUMMY_UUID}&studyUid=1.2.3` },
			{ label: "cbct initial-scout", method: "POST", url: "/api/imaging/cbct/initial-scout", payload: {} },
			{ label: "clinic workflows", method: "GET", url: "/api/clinic/workflows" },
			{ label: "clinical rules", method: "GET", url: "/api/clinical/rules" },
			{ label: "clinical tasks", method: "GET", url: "/api/clinical/tasks" },
			{ label: "leads list", method: "GET", url: "/api/leads" },
			{ label: "leads pipeline-metrics", method: "GET", url: "/api/leads/pipeline-metrics" },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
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

	test("NODE_ENV=production: foreign tenant session and foreign tenant resources are rejected (401/403/404)", async () => {
		const foreignOrgToken = signToken(
			{
				userId: OWNER_USER_ID,
				organizationId: FOREIGN_ORG_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: ownerSessionId,
			},
			authTokenSecret(),
		);
		for (const url of [
			"/api/insurance/registry",
			"/api/integrations/aggregators/settings",
			"/api/clinical/rules",
			"/api/leads/pipeline-metrics",
		]) {
			const mismatchRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[STAFF_TOKEN_HEADER]: foreignOrgToken,
					"x-organization-id": FOREIGN_ORG_ID,
				},
			});
			assert.equal(
				mismatchRes.statusCode === 401 || mismatchRes.statusCode === 403,
				true,
				`${url}: expected 401/403 on mismatched org staffToken, got ${mismatchRes.statusCode} (${mismatchRes.body})`,
			);
		}

		for (const probe of FOREIGN_TENANT_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign resource, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: active owner/solo doctor pass auth and RBAC denies registrar on clinical/analytics-only endpoints", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid active owner staffToken returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active owner staffToken hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active owner staffToken hit AuthRequired`,
			);
		}

		// Solo doctor checks (clinical + insurance + leads pipeline)
		for (const probe of [
			{ label: "solo insurance registry", method: "GET" as const, url: "/api/insurance/registry" },
			{ label: "solo clinical rules", method: "GET" as const, url: "/api/clinical/rules" },
			{ label: "solo clinical tasks", method: "GET" as const, url: "/api/clinical/tasks" },
			{ label: "solo leads pipeline-metrics", method: "GET" as const, url: "/api/leads/pipeline-metrics" },
			{ label: "solo imaging planning load", method: "GET" as const, url: `/api/imaging/planning/load?patientId=${DUMMY_UUID}&studyUid=1.2.3` },
		]) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: soloDoctorToken,
				},
			});
			assert.equal(
				res.statusCode !== 401 && res.statusCode !== 403,
				true,
				`${probe.label}: expected doctor access, got ${res.statusCode} (${res.body})`,
			);
		}

		// Registrar (non-clinical) must be denied on clinical rules/tasks/scans/webhook-logs
		for (const probe of [
			{ label: "registrar clinical rules", method: "GET" as const, url: "/api/clinical/rules" },
			{ label: "registrar clinical tasks", method: "GET" as const, url: "/api/clinical/tasks" },
			{ label: "registrar intraoral scans", method: "GET" as const, url: `/api/v1/scans/sessions/patient/${DUMMY_UUID}` },
			{ label: "registrar medflex webhook-logs", method: "GET" as const, url: "/api/integrations/medflex/webhook-logs" },
		]) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: registrarToken,
				},
			});
			assert.equal(
				res.statusCode,
				403,
				`${probe.label}: expected 403 for non-clinical registrar, got ${res.statusCode} (${res.body})`,
			);
		}
	});
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { clinics, generatedDocuments, organizations, patients, users } from "../db/schema.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";
import { registerAppointmentsRoutes } from "../routes/appointments/appointmentsMutationRoutes.js";
import { register as registerDocumentsAuditFacts } from "../routes/documents/auditFacts.js";
import { register as registerDocumentsHtml } from "../routes/documents/html.js";
import { register as registerDocumentsNdfl } from "../routes/documents/ndflCalculator.js";
import { register as registerDocumentsPdf } from "../routes/documents/pdf.js";
import { registerQuery as registerDocumentsQuery } from "../routes/documents/query.js";
import { register as registerDocumentsStatutory } from "../routes/documents/statutoryForms.js";
import { register as registerDocumentsTaxXml } from "../routes/documents/taxXml.js";
import { registerLoyaltyBalanceRoutes } from "../routes/loyaltyModules/loyaltyBalanceRoutes.js";
import { registerLoyaltyCertificateRoutes } from "../routes/loyaltyModules/loyaltyCertificateRoutes.js";
import { registerLoyaltyFamilyRoutes } from "../routes/loyaltyModules/loyaltyFamilyRoutes.js";
import { registerLoyaltyLedgerRoutes } from "../routes/loyaltyModules/loyaltyLedgerRoutes.js";
import { registerLoyaltyReferralRoutes } from "../routes/loyaltyModules/loyaltyReferralRoutes.js";
import { registerMdlpRoutes } from "../routes/mdlp.js";
import { registerPatientRecentVisitsRoutes } from "../routes/patients/recentVisitsRoutes.js";
import { registerBranchesRoutes } from "../routes/settings/branchesRoutes.js";
import { registerBrandingRoutes } from "../routes/settings/brandingRoutes.js";
import { registerChairsRoutes } from "../routes/settings/chairsRoutes.js";
import { registerClinicProfileRoutes } from "../routes/settings/clinicProfileRoutes.js";
import { registerProtocolTemplatesRoutes } from "../routes/settings/protocolTemplatesRoutes.js";
import { registerServiceCatalogRoutes } from "../routes/settings/serviceCatalogRoutes.js";
import { registerUiPreferencesRoutes } from "../routes/settings/uiPreferencesRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";

const FIXTURE_NS = `h210-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const OWNER_SESSION_ID = randomUUID();
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_SESSION_ID = randomUUID();
const FOREIGN_CLINIC_ID = fixtureUuid(FIXTURE_NS, 5);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 6);
const FOREIGN_DOC_ID = fixtureUuid(FIXTURE_NS, 7);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000210";
const ADMIN_SECRET = "h210-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h210-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h210-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// documents/ (7 files / 7 flags)
	{ label: "documents audit-facts", method: "GET", url: `/api/documents/${DUMMY_UUID}/audit-facts` },
	{ label: "documents html", method: "GET", url: `/api/documents/${DUMMY_UUID}/html` },
	{ label: "documents ndfl preview", method: "GET", url: `/api/documents/tax-deduction/preview/${DUMMY_UUID}` },
	{ label: "documents ndfl xml", method: "POST", url: "/api/documents/tax-deduction/xml", payload: {} },
	{ label: "documents pdf", method: "GET", url: `/api/documents/${DUMMY_UUID}/pdf` },
	{ label: "documents list", method: "GET", url: "/api/documents" },
	{ label: "documents get", method: "GET", url: `/api/documents/${DUMMY_UUID}` },
	{ label: "documents pdn get", method: "GET", url: `/api/documents/statutory/pdn-consent/${DUMMY_UUID}` },
	{ label: "documents pdn post", method: "POST", url: `/api/documents/statutory/pdn-consent/${DUMMY_UUID}`, payload: {} },
	{ label: "documents egisz-refusal get", method: "GET", url: `/api/documents/statutory/egisz-refusal/${DUMMY_UUID}` },
	{ label: "documents egisz-refusal post", method: "POST", url: `/api/documents/statutory/egisz-refusal/${DUMMY_UUID}`, payload: {} },
	{ label: "documents cis-fiscal-codes get", method: "GET", url: "/api/documents/cis-fiscal-codes" },
	{ label: "documents cis-fiscal-codes put", method: "PUT", url: "/api/documents/cis-fiscal-codes", payload: {} },
	{ label: "documents tax-xml", method: "GET", url: `/api/documents/${DUMMY_UUID}/tax-xml` },
	// settings/ (7 files / 10 flags)
	{ label: "branches list", method: "GET", url: "/api/branches" },
	{ label: "branches create", method: "POST", url: "/api/branches", payload: {} },
	{ label: "branches patch", method: "PATCH", url: `/api/branches/${DUMMY_UUID}`, payload: {} },
	{ label: "branding get", method: "GET", url: "/api/settings/branding" },
	{ label: "branding patch", method: "PATCH", url: "/api/settings/branding", payload: {} },
	{ label: "chairs list", method: "GET", url: "/api/settings/chairs" },
	{ label: "chairs create", method: "POST", url: "/api/settings/chairs", payload: {} },
	{ label: "chairs working-hours", method: "PUT", url: `/api/settings/chairs/${DUMMY_UUID}/working-hours`, payload: {} },
	{ label: "chairs put", method: "PUT", url: `/api/settings/chairs/${DUMMY_UUID}`, payload: {} },
	{ label: "chairs delete", method: "DELETE", url: `/api/settings/chairs/${DUMMY_UUID}` },
	{ label: "clinic get", method: "GET", url: "/api/settings/clinic" },
	{ label: "clinic profile get", method: "GET", url: "/api/settings/clinic/profile" },
	{ label: "clinic fiscal get", method: "GET", url: "/api/settings/clinic/fiscal" },
	{ label: "clinic fiscal put", method: "PUT", url: "/api/settings/clinic/fiscal", payload: {} },
	{ label: "clinic mode post", method: "POST", url: "/api/settings/clinic/mode", payload: {} },
	{ label: "clinic scale-preset patch", method: "PATCH", url: "/api/settings/clinic/scale-preset", payload: {} },
	{ label: "clinic profile put", method: "PUT", url: "/api/settings/clinic/profile", payload: {} },
	{ label: "clinic profile patch", method: "PATCH", url: "/api/settings/clinic/profile", payload: {} },
	{ label: "clinic profile post", method: "POST", url: "/api/settings/clinic/profile", payload: {} },
	{ label: "protocols create", method: "POST", url: "/api/settings/protocols", payload: {} },
	{ label: "protocols put", method: "PUT", url: `/api/settings/protocols/${DUMMY_UUID}`, payload: {} },
	{ label: "protocols delete", method: "DELETE", url: `/api/settings/protocols/${DUMMY_UUID}` },
	{ label: "catalog create", method: "POST", url: "/api/settings/catalog", payload: {} },
	{ label: "catalog put", method: "PUT", url: `/api/settings/catalog/${DUMMY_UUID}`, payload: {} },
	{ label: "catalog delete", method: "DELETE", url: `/api/settings/catalog/${DUMMY_UUID}` },
	{ label: "preferences get", method: "GET", url: "/api/settings/preferences" },
	{ label: "preferences put", method: "PUT", url: "/api/settings/preferences", payload: {} },
	// appointments/appointmentsMutationRoutes.ts (1 flag)
	{ label: "appointments list", method: "GET", url: "/api/appointments" },
	{ label: "appointments next-free-slots", method: "GET", url: "/api/appointments/next-free-slots" },
	{ label: "appointments get", method: "GET", url: `/api/appointments/${DUMMY_UUID}` },
	{ label: "appointments create", method: "POST", url: "/api/appointments", payload: {} },
	{ label: "appointments next-stage", method: "POST", url: `/api/appointments/${DUMMY_UUID}/next-stage`, payload: {} },
	{ label: "appointments patch", method: "PATCH", url: `/api/appointments/${DUMMY_UUID}`, payload: {} },
	// patients/recentVisitsRoutes.ts (1 flag)
	{ label: "patient recent visits", method: "GET", url: `/api/patients/${DUMMY_UUID}/visits/recent-summary` },
	// mdlp.ts (2 flags; /api/mdlp/queue* and /api/mdlp/disposal-act removed in ROT-061 Wave 2 / 8v/8aa)
	{ label: "mdlp status", method: "GET", url: "/api/mdlp/status" },
	{ label: "mdlp scan", method: "POST", url: "/api/mdlp/scan", payload: {} },
	{ label: "mdlp batch-disposal", method: "POST", url: "/api/mdlp/batch-disposal", payload: {} },
	{ label: "mdlp items", method: "GET", url: "/api/mdlp/items" },
];

const STAFF_REQUIRED_PROBES: readonly RouteProbe[] = [
	// loyaltyModules/ (5 files — all strictly requireStaffToken: true per Batch449 / Audit25-RO)
	{ label: "loyalty balance", method: "GET", url: `/api/loyalty/balance/${DUMMY_UUID}` },
	{ label: "loyalty accrue", method: "POST", url: "/api/loyalty/accrue", payload: {} },
	{ label: "loyalty accrue-cashback", method: "POST", url: "/api/loyalty/accrue-cashback", payload: {} },
	{ label: "loyalty process-expired", method: "POST", url: "/api/loyalty/process-expired", payload: {} },
	{ label: "loyalty cert issue", method: "POST", url: "/api/loyalty/certificates/issue", payload: {} },
	{ label: "loyalty cert validate", method: "POST", url: "/api/loyalty/certificates/validate", payload: {} },
	{ label: "loyalty cert redeem", method: "POST", url: "/api/loyalty/certificates/redeem", payload: {} },
	{ label: "loyalty cert list", method: "GET", url: "/api/loyalty/certificates/list" },
	{ label: "loyalty family get", method: "GET", url: `/api/loyalty/family/${DUMMY_UUID}` },
	{ label: "loyalty family debit", method: "POST", url: "/api/loyalty/family/debit", payload: {} },
	{ label: "loyalty family link", method: "POST", url: "/api/loyalty/family/link", payload: {} },
	{ label: "loyalty transactions", method: "GET", url: `/api/loyalty/transactions/${DUMMY_UUID}` },
	{ label: "loyalty redeem", method: "POST", url: "/api/loyalty/redeem", payload: {} },
	{ label: "loyalty hold", method: "POST", url: "/api/loyalty/hold", payload: {} },
	{ label: "loyalty confirm", method: "POST", url: "/api/loyalty/confirm", payload: {} },
	{ label: "loyalty release", method: "POST", url: "/api/loyalty/release", payload: {} },
	{ label: "loyalty referrals get", method: "GET", url: `/api/loyalty/referrals/${DUMMY_UUID}` },
	{ label: "loyalty referrals register", method: "POST", url: "/api/loyalty/referrals/register", payload: {} },
	{ label: "referrals my-code", method: "GET", url: `/api/referrals/my-code/${DUMMY_UUID}` },
	{ label: "referrals attribute", method: "POST", url: "/api/referrals/attribute", payload: {} },
	{ label: "referrals reward-first-visit", method: "POST", url: "/api/referrals/reward-first-visit", payload: {} },
	{ label: "documents tax-xml", method: "GET", url: `/api/documents/${DUMMY_UUID}/tax-xml` },
	{ label: "branches create", method: "POST", url: "/api/branches", payload: {} },
	{ label: "branches patch", method: "PATCH", url: `/api/branches/${DUMMY_UUID}`, payload: {} },
	{ label: "branding patch", method: "PATCH", url: "/api/settings/branding", payload: {} },
	{ label: "chairs create", method: "POST", url: "/api/settings/chairs", payload: {} },
	{ label: "chairs working-hours", method: "PUT", url: `/api/settings/chairs/${DUMMY_UUID}/working-hours`, payload: {} },
	{ label: "chairs put", method: "PUT", url: `/api/settings/chairs/${DUMMY_UUID}`, payload: {} },
	{ label: "chairs delete", method: "DELETE", url: `/api/settings/chairs/${DUMMY_UUID}` },
	{ label: "clinic fiscal put", method: "PUT", url: "/api/settings/clinic/fiscal", payload: {} },
	{ label: "clinic mode post", method: "POST", url: "/api/settings/clinic/mode", payload: {} },
	{ label: "clinic scale-preset patch", method: "PATCH", url: "/api/settings/clinic/scale-preset", payload: {} },
	{ label: "clinic profile put", method: "PUT", url: "/api/settings/clinic/profile", payload: {} },
	{ label: "clinic profile patch", method: "PATCH", url: "/api/settings/clinic/profile", payload: {} },
	{ label: "protocols create", method: "POST", url: "/api/settings/protocols", payload: {} },
	{ label: "protocols put", method: "PUT", url: `/api/settings/protocols/${DUMMY_UUID}`, payload: {} },
	{ label: "protocols delete", method: "DELETE", url: `/api/settings/protocols/${DUMMY_UUID}` },
	{ label: "preferences put", method: "PUT", url: "/api/settings/preferences", payload: {} },
];

const FOREIGN_TENANT_RESOURCE_PROBES: readonly RouteProbe[] = [
	{ label: "foreign document get", method: "GET", url: `/api/documents/${FOREIGN_DOC_ID}` },
	{ label: "foreign document audit-facts", method: "GET", url: `/api/documents/${FOREIGN_DOC_ID}/audit-facts` },
	{ label: "foreign document html", method: "GET", url: `/api/documents/${FOREIGN_DOC_ID}/html` },
	{ label: "foreign document pdf", method: "GET", url: `/api/documents/${FOREIGN_DOC_ID}/pdf` },
	{ label: "foreign document tax-xml", method: "GET", url: `/api/documents/${FOREIGN_DOC_ID}/tax-xml` },
	{ label: "foreign branch patch", method: "PATCH", url: `/api/branches/${FOREIGN_CLINIC_ID}`, payload: { name: "Attempted" } },
	{ label: "foreign patient recent visits", method: "GET", url: `/api/patients/${FOREIGN_PATIENT_ID}/visits/recent-summary` },
	{ label: "foreign patient ndfl preview", method: "GET", url: `/api/documents/tax-deduction/preview/${FOREIGN_PATIENT_ID}` },
	{ label: "foreign patient loyalty balance", method: "GET", url: `/api/loyalty/balance/${FOREIGN_PATIENT_ID}` },
	{ label: "foreign patient family", method: "GET", url: `/api/loyalty/family/${FOREIGN_PATIENT_ID}` },
	{ label: "foreign patient referral code", method: "GET", url: `/api/referrals/my-code/${FOREIGN_PATIENT_ID}` },
];

describe("Helium-210 allowAdminSecretBypass Batch 3 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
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

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		await dbRaw.insert(organizations).values([
			{ id: ORG_ID, name: "Helium-210 Batch 3 Clinic", inn: "7700000210" },
			{ id: FOREIGN_ORG_ID, name: "Helium-210 Foreign Clinic", inn: "7700000211" },
		]);
		await dbRaw.insert(clinics).values([
			{
				id: FOREIGN_CLINIC_ID,
				organizationId: FOREIGN_ORG_ID,
				name: "Чужой филиал Б3",
			},
		]);
		await dbRaw.insert(patients).values([
			{
				id: FOREIGN_PATIENT_ID,
				organizationId: FOREIGN_ORG_ID,
				fullName: "Пациент Чужой Клиники Б3",
				phone: "+79000000210",
			},
		]);
		await dbRaw.insert(generatedDocuments).values([
			{
				id: FOREIGN_DOC_ID,
				organizationId: FOREIGN_ORG_ID,
				patientId: FOREIGN_PATIENT_ID,
				kind: "treatment_plan",
				status: "draft",
				title: "План чужой клиники Б3",
				payloadJson: JSON.stringify({ bodyMarkdown: "Тестовое содержание документа" }),
			},
		]);
		await dbRaw.insert(users).values([
			{
				id: OWNER_USER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Тестовый Б3",
				role: "owner",
				currentSessionId: OWNER_SESSION_ID,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			},
			{
				id: REVOKED_USER_ID,
				organizationId: ORG_ID,
				fullName: "Отозванная Сессия Б3",
				role: "owner",
				currentSessionId: randomUUID(),
				isActive: true,
			},
		]);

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
		await registerDocumentsAuditFacts(app);
		await registerDocumentsHtml(app);
		await registerDocumentsNdfl(app);
		await registerDocumentsPdf(app);
		await registerDocumentsQuery(app);
		await registerDocumentsStatutory(app);
		await registerDocumentsTaxXml(app);
		registerBranchesRoutes(app);
		registerBrandingRoutes(app);
		registerChairsRoutes(app);
		registerClinicProfileRoutes(app);
		registerProtocolTemplatesRoutes(app);
		registerServiceCatalogRoutes(app);
		registerUiPreferencesRoutes(app);
		await registerAppointmentsRoutes(app);
		registerPatientRecentVisitsRoutes(app);
		await registerMdlpRoutes(app);
		await registerLoyaltyBalanceRoutes(app);
		await registerLoyaltyCertificateRoutes(app);
		await registerLoyaltyFamilyRoutes(app);
		await registerLoyaltyLedgerRoutes(app);
		await registerLoyaltyReferralRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		await dbRaw.delete(generatedDocuments).where(eq(generatedDocuments.organizationId, FOREIGN_ORG_ID));
		await dbRaw.delete(patients).where(eq(patients.organizationId, FOREIGN_ORG_ID));
		await dbRaw.delete(clinics).where(eq(clinics.organizationId, FOREIGN_ORG_ID));
		await dbRaw.delete(users).where(eq(users.organizationId, ORG_ID));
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

	test("NODE_ENV=production: clinicToken + x-dente-admin-secret without staffToken returns 401 StaffAuthRequired on staff-required routes", async () => {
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
				res.statusCode,
				401,
				`${probe.label}: expected 401 StaffAuthRequired, got ${res.statusCode} (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				true,
				`${probe.label}: expected StaffAuthRequired body, got ${res.body}`,
			);
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 across hardened domains", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "documents list", method: "GET", url: "/api/documents" },
			{ label: "documents audit-facts", method: "GET", url: `/api/documents/${DUMMY_UUID}/audit-facts` },
			{ label: "documents html", method: "GET", url: `/api/documents/${DUMMY_UUID}/html` },
			{ label: "documents pdf", method: "GET", url: `/api/documents/${DUMMY_UUID}/pdf` },
			{ label: "documents tax-xml", method: "GET", url: `/api/documents/${DUMMY_UUID}/tax-xml` },
			{ label: "branches list", method: "GET", url: "/api/branches" },
			{ label: "branding patch", method: "PATCH", url: "/api/settings/branding", payload: {} },
			{ label: "chairs list", method: "GET", url: "/api/settings/chairs" },
			{ label: "clinic profile put", method: "PUT", url: "/api/settings/clinic/profile", payload: {} },
			{ label: "protocols create", method: "POST", url: "/api/settings/protocols", payload: {} },
			{ label: "catalog create", method: "POST", url: "/api/settings/catalog", payload: {} },
			{ label: "preferences put", method: "PUT", url: "/api/settings/preferences", payload: {} },
			{ label: "appointments list", method: "GET", url: "/api/appointments" },
			{ label: "patient recent visits", method: "GET", url: `/api/patients/${DUMMY_UUID}/visits/recent-summary` },
			{ label: "mdlp items", method: "GET", url: "/api/mdlp/items" },
			{ label: "loyalty balance", method: "GET", url: `/api/loyalty/balance/${DUMMY_UUID}` },
			{ label: "loyalty cert list", method: "GET", url: "/api/loyalty/certificates/list" },
			{ label: "loyalty referrals", method: "GET", url: `/api/loyalty/referrals/${DUMMY_UUID}` },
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

	test("NODE_ENV=production: foreign organizationId resources return 403 or 404", async () => {
		for (const probe of FOREIGN_TENANT_RESOURCE_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000210",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign tenant resource, got ${res.statusCode} (${res.body})`,
			);
		}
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
					"idempotency-key": "01940000-0000-7000-8000-000000000211",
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

	test("Removed 2FP aliases and ROT-061 Wave 2 MDLP queue/disposal-act routes return 404", async () => {
		for (const removed of [
			{ method: "POST" as const, url: "/api/settings/clinic", payload: {} },
			{ method: "GET" as const, url: `/api/branches/${DUMMY_UUID}` },
			{ method: "GET" as const, url: "/api/mdlp/queue" },
			{ method: "POST" as const, url: "/api/mdlp/queue/add", payload: {} },
			{ method: "POST" as const, url: "/api/mdlp/queue/remove", payload: {} },
			{ method: "POST" as const, url: "/api/mdlp/queue/clear", payload: {} },
			{ method: "POST" as const, url: "/api/mdlp/disposal-act", payload: {} },
		]) {
			const res = await app.inject({
				method: removed.method,
				url: removed.url,
				headers: {
					...(removed.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
				...(removed.payload ? { payload: removed.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				404,
				`${removed.method} ${removed.url} must not be registered, got ${res.statusCode}`,
			);
		}
	});
});
